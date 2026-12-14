-- 0012: Double six becomes a chase, like cricket. Run this once in the Supabase SQL editor, after 0001-0011.
--
-- 1. The first player rolls all their rolls and sets the target.
-- 2. Each later player chases the highest total so far. Their turn ends the moment their total passes it,
--    without rolling the rest. If they run out of rolls first, they haven't passed it.
-- 3. A tie at the top after everyone has played goes to a super over: each tied player gets one more roll
--    (a double six still rolls again, and three in a row still score 0). The super over is added to their
--    total, and it repeats until one player is ahead. So a game, and a tournament match, always has one winner.
--
-- The rules keep the key "results" (the number of rolls each), so saved games, tournaments and the
-- leaderboard filter work unchanged. Only the wording on screen says "rolls".
-- While a super over is on, game_rooms.state is {so: <number>, tied: [seats]} (plus chain while a double six chain is going).
-- A super over roll is saved in the player's results with "so": <number>.

create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int;
begin
  t := coalesce((p_rules ->> 'timer')::int, 15);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t);
  end if;
  if p_game = 'snakes' then
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- The score to pass for the player in p_seat: the highest total of the players who rolled before them
-- (in a super over, only the tied players who already rolled in it). Null for the first player.
create or replace function private.chase_target(p_room uuid, p_seat smallint, p_state jsonb)
returns integer language sql stable set search_path = '' as $$
  select max(p.score) from public.room_players p
  where p.room_id = p_room and p.seat < p_seat
    and (not (p_state ? 'so') or (p_state -> 'tied') @> to_jsonb(p.seat));
$$;

-- One roll for one player (the player tapped Roll, or their timer ran out).
create or replace function private.roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_dice int[]; v_chain jsonb; v_six boolean; v_outcome text; v_value int;
  v_results jsonb; v_target int; v_event bigint; v_so int; v_chase int; v_score int;
  v_passed boolean := false; v_end boolean := false; v_left int;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'double_six' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  v_target := (r.rules ->> 'results')::int;
  v_so := coalesce((r.state ->> 'so')::int, 0);
  v_chase := private.chase_target(p_room, p.seat, r.state);
  v_dice := array(select 1 + floor(random() * 6)::int from generate_series(1, (r.rules ->> 'dice')::int));
  v_chain := coalesce(r.state -> 'chain', '[]'::jsonb) || jsonb_build_array(to_jsonb(v_dice));
  v_six := (select bool_and(d = 6) from unnest(v_dice) d);
  v_results := coalesce(p.state -> 'results', '[]'::jsonb);
  v_score := p.score;

  if v_six and jsonb_array_length(v_chain) >= 3 then
    v_outcome := 'cancel'; v_value := 0;
  elsif v_six then
    v_outcome := 'again';
  else
    v_outcome := 'result';
    select sum(x::int) into v_value
    from jsonb_array_elements(v_chain) c, jsonb_array_elements_text(c) x;
  end if;

  -- Each roll, chain rolls included, gets its own countdown.
  if v_outcome = 'again' then
    update public.game_rooms set state = (r.state - 'chain') || jsonb_build_object('chain', v_chain), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules) where id = p_room;
  else
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'rolls', v_chain, 'value', v_value, 'cancelled', v_outcome = 'cancel')
      || case when v_so > 0 then jsonb_build_object('so', v_so) else '{}'::jsonb end);
    v_score := v_score + v_value;
    update public.room_players set state = jsonb_build_object('results', v_results), score = v_score
    where room_id = p_room and user_id = p_uid;
    update public.game_rooms set state = r.state - 'chain', updated_at = now(),
      turn_deadline = private.next_deadline(r.rules) where id = p_room;
    v_passed := v_chase is not null and v_score > v_chase;
    -- A super over is one roll. Otherwise the turn ends when the rolls run out or the target is passed.
    v_end := v_so > 0 or v_passed or jsonb_array_length(v_results) >= v_target;
  end if;

  v_left := case when v_so > 0 then case when v_end then 0 else 1 end
    else greatest(v_target - jsonb_array_length(v_results), 0) end;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', to_jsonb(v_dice), 'outcome', v_outcome, 'value', v_value, 'chain', v_chain,
    'done', jsonb_array_length(v_results), 'target', v_target, 'name', p.name, 'auto', p_auto,
    'chase', v_chase, 'score', v_score, 'passed', v_passed, 'left', v_left, 'so', v_so))
  returning id into v_event;

  if v_end then perform private.advance_turn(p_room); end if;

  return jsonb_build_object('id', v_event, 'dice', to_jsonb(v_dice), 'outcome', v_outcome,
    'value', v_value, 'chain', v_chain, 'done', jsonb_array_length(v_results), 'target', v_target,
    'auto', p_auto, 'seat', p.seat, 'name', p.name, 'user_id', p_uid,
    'chase', v_chase, 'score', v_score, 'passed', v_passed, 'left', v_left, 'so', v_so);
end;
$$;

-- The next player, or the end of the game. Snakes and ladders is the same as 0009.
-- In Double six, a tie at the top starts a super over for the tied players (one roll each),
-- and another one if they tie again.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  v_so := coalesce((r.state ->> 'so')::int, 0);

  select min(p.seat) into v_next from public.room_players p
  where p.room_id = p_room and p.seat > r.turn_seat
    and (v_so = 0 or (r.state -> 'tied') @> to_jsonb(p.seat));
  if v_next is not null then
    update public.game_rooms set turn_seat = v_next, updated_at = now(),
      state = case when v_so > 0 then jsonb_build_object('so', v_so, 'tied', r.state -> 'tied') else '{}'::jsonb end
    where id = p_room;
    return;
  end if;

  -- Everyone has rolled. Tied at the top? Super over.
  if r.game = 'double_six' then
    select max(score) into v_top from public.room_players where room_id = p_room;
    select jsonb_agg(seat order by seat), jsonb_agg(name order by seat), count(*) into v_tied, v_names, v_n
    from public.room_players where room_id = p_room and score = v_top;
    if v_n >= 2 then
      update public.game_rooms set updated_at = now(),
        turn_seat = (select min(seat) from public.room_players where room_id = p_room and score = v_top),
        state = jsonb_build_object('so', v_so + 1, 'tied', v_tied)
      where id = p_room;
      insert into public.room_events (room_id, round, kind, data)
      values (p_room, r.round, 'superover', jsonb_build_object('so', v_so + 1, 'score', v_top, 'seats', v_tied, 'names', v_names));
      return;
    end if;
  end if;

  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
  where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;

revoke all on function private.chase_target(uuid, smallint, jsonb) from public, anon, authenticated;
