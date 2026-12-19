-- 0057: Double six chase with 3 or more players. Run this once in the Supabase SQL editor, after 0056.
--
-- Before: every chaser stopped the moment their total passed the highest score so far.
-- Now only the last player to roll stops when they pass it, because then the game is decided.
-- Anyone before them who passes it keeps rolling the rest of their rolls, and each later player
-- chases the highest total so far. With 2 players the chaser is the last player, so nothing changes there.
-- The roll event also says whether the roller is the last player ("last"), so the screen can say
-- "keep rolling". Same as 0012's roll_for otherwise.

-- One roll for one player (the player tapped Roll, or their timer ran out).
create or replace function private.roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_dice int[]; v_chain jsonb; v_six boolean; v_outcome text; v_value int;
  v_results jsonb; v_target int; v_event bigint; v_so int; v_chase int; v_score int;
  v_passed boolean := false; v_end boolean := false; v_left int; v_last boolean;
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
  -- The last player to roll: nobody sits after them (players who leave a 3+ game are removed).
  v_last := not exists (select 1 from public.room_players o where o.room_id = p_room and o.seat > p.seat);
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
    -- A super over is one roll. Otherwise the turn ends when the rolls run out, or when the last player
    -- passes the target. Anyone else who passes it keeps rolling to set a higher score for the rest.
    v_end := v_so > 0 or (v_passed and v_last) or jsonb_array_length(v_results) >= v_target;
  end if;

  v_left := case when v_so > 0 then case when v_end then 0 else 1 end
    else greatest(v_target - jsonb_array_length(v_results), 0) end;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', to_jsonb(v_dice), 'outcome', v_outcome, 'value', v_value, 'chain', v_chain,
    'done', jsonb_array_length(v_results), 'target', v_target, 'name', p.name, 'auto', p_auto,
    'chase', v_chase, 'score', v_score, 'passed', v_passed, 'last', v_last, 'left', v_left, 'so', v_so))
  returning id into v_event;

  if v_end then perform private.advance_turn(p_room); end if;

  return jsonb_build_object('id', v_event, 'dice', to_jsonb(v_dice), 'outcome', v_outcome,
    'value', v_value, 'chain', v_chain, 'done', jsonb_array_length(v_results), 'target', v_target,
    'auto', p_auto, 'seat', p.seat, 'name', p.name, 'user_id', p_uid,
    'chase', v_chase, 'score', v_score, 'passed', v_passed, 'last', v_last, 'left', v_left, 'so', v_so);
end;
$$;

-- The daily challenge "Win a chase on your last roll": same as 0013, but the last roll has to be the one that
-- passed the top score (a player who passed earlier and kept rolling doesn't count).
create or replace function private.challenge_step(p_cid text, g public.game_results, x jsonb)
returns integer language plpgsql stable set search_path = '' as $$
declare v_rk int := (x ->> 'rank')::int; v_rs jsonb := coalesce(x -> 'results', '[]'::jsonb); v_n int;
begin
  if p_cid = 'play3' then return 1; end if;
  if p_cid = 'win2' then return (v_rk = 1)::int; end if;
  if g.game = 'double_six' then
    if p_cid = 'dsix2' then   -- a double six (or a six with 1 die) anywhere in a roll, chains included
      select count(*) into v_n from jsonb_array_elements(v_rs) r, jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
      where not exists (select 1 from jsonb_array_elements_text(t) v where v::int <> 6);
      return v_n;
    end if;
    if p_cid = 'chain1' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r
      where jsonb_array_length(coalesce(r -> 'rolls', '[]'::jsonb)) >= 2 and not coalesce((r ->> 'cancelled')::boolean, false);
      return v_n;
    end if;
    if p_cid = 'score20' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r
      where coalesce((r ->> 'value')::int, 0) >= 20 and not coalesce((r ->> 'cancelled')::boolean, false);
      return least(v_n, 1);
    end if;
    if p_cid = 'lastroll' then  -- won a chase on the very last of your rolls (not the player who set the target)
      if v_rk <> 1 or (x ->> 'seat')::int = (select min((e ->> 'seat')::int) from jsonb_array_elements(g.players) e) then return 0; end if;
      select count(*) into v_n from jsonb_array_elements(v_rs) r where not r ? 'so';
      -- 0057: a player before the last one now keeps rolling after passing, so check that the last roll is the one that passed it.
      return (v_n = coalesce((g.rules ->> 'results')::int, 0) and not exists (select 1 from jsonb_array_elements(v_rs) r where r ? 'so')
        and coalesce((x ->> 'score')::int, 0) - coalesce((v_rs -> (jsonb_array_length(v_rs) - 1) ->> 'value')::int, 0)
          <= (select max((e ->> 'score')::int) from jsonb_array_elements(g.players) e where (e ->> 'seat')::int < (x ->> 'seat')::int))::int;
    end if;
  end if;
  if g.game = 'snakes' then
    if p_cid = 'ladders3' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r where r ->> 'via' = 'ladder';
      return v_n;
    end if;
    if p_cid = 'snakewin' then return (v_rk = 1)::int; end if;
  end if;
  return 0;
end;
$$;
