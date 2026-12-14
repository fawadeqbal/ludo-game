-- Game Night: Snakes and ladders, the second game.
-- Same rooms, invites, tournaments, history, leaderboard and watching as Double six. Only the game is new.
-- Run this after 0008. The die is rolled here on the server, and the server moves the pawns,
-- so nobody can fake a roll or a position.
--
-- A player's room_players.state is {pos, results: [{d, from, land, to, via, over}]} and their score is their square,
-- so the first player to reach 100 has the top score: history, the leaderboard and tournaments work unchanged.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check check (game in ('double_six', 'snakes'));
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check check (game in ('double_six', 'snakes'));

-- Rules for each game. The double_six branch is the same as in 0008.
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
    if r < 1 or r > 50 then raise exception 'Results must be between 1 and 50'; end if;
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

-- ---------- the board ----------
-- Snakes (head to tail) and ladders (foot to top). Must match js/games/snakes.js.
create or replace function private.snakes_jump(p_square int)
returns int language sql immutable set search_path = '' as $$
  select coalesce((('{"17":7,"49":11,"56":33,"62":19,"64":42,"87":24,"95":72,"99":54,'
                   '"2":23,"8":34,"20":77,"32":68,"41":79,"74":88,"82":98}')::jsonb ->> p_square::text)::int, p_square);
$$;

-- Next player, round and round, until someone reaches 100.
create or replace function private.snakes_next_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint;
begin
  select turn_seat into v_cur from public.game_rooms where id = p_room;
  select coalesce(
    (select min(seat) from public.room_players where room_id = p_room and seat > v_cur),
    (select min(seat) from public.room_players where room_id = p_room)) into v_next;
  update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now(),
    turn_deadline = private.next_deadline(rules)
  where id = p_room;
end;
$$;

-- Snakes and ladders never ends because everyone has had a turn: a skip or a player leaving moves to the next player.
-- The rest is the same as 0004.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint; v_round int; v_match uuid; v_game text;
begin
  select turn_seat, round, match_id, game into v_cur, v_round, v_match, v_game from public.game_rooms where id = p_room;
  if v_game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  select min(seat) into v_next from public.room_players where room_id = p_room and seat > v_cur;
  if v_next is null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, v_round, 'finish');
    if v_match is not null then perform private.match_finished(p_room); end if;
  else
    update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
  end if;
end;
$$;

-- One roll for the player whose turn it is. p_auto is true when the turn timer rolled for them.
-- A 6 rolls again (if the rules say so), but three 6s in a row end the turn.
-- With the exact rule, a roll past 100 leaves the pawn where it is.
create or replace function private.snakes_roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_d int; v_from int; v_land int; v_to int; v_via text; v_over boolean := false;
  v_sixes int; v_won boolean; v_again boolean; v_results jsonb; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'snakes' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  v_d := 1 + floor(random() * 6)::int;
  v_from := coalesce((p.state ->> 'pos')::int, 0);
  v_land := v_from + v_d;
  if v_land > 100 then
    if coalesce((r.rules ->> 'exact')::boolean, true) then v_land := v_from; v_over := true; else v_land := 100; end if;
  end if;
  v_to := private.snakes_jump(v_land);
  v_via := case when v_to > v_land then 'ladder' when v_to < v_land then 'snake' end;
  v_sixes := case when v_d = 6 then coalesce((r.state ->> 'sixes')::int, 0) + 1 else 0 end;
  v_won := v_to = 100;
  v_again := not v_won and v_d = 6 and coalesce((r.rules ->> 'six')::boolean, true) and v_sixes < 3;

  v_results := coalesce(p.state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'd', v_d, 'from', v_from, 'land', v_land, 'to', v_to, 'via', v_via, 'over', v_over, 'auto', p_auto));
  update public.room_players set state = jsonb_build_object('pos', v_to, 'results', v_results), score = v_to
  where room_id = p_room and user_id = p_uid;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', jsonb_build_array(v_d), 'from', v_from, 'land', v_land, 'to', v_to, 'via', v_via, 'over', v_over,
    'again', v_again, 'won', v_won, 'sixes', v_sixes, 'auto', p_auto, 'name', p.name))
  returning id into v_event;

  if v_won then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
    if r.match_id is not null then perform private.match_finished(p_room); end if;
  elsif v_again then
    update public.game_rooms set state = jsonb_build_object('sixes', v_sixes), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules)
    where id = p_room;
  else
    perform private.snakes_next_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'dice', jsonb_build_array(v_d), 'from', v_from, 'land', v_land, 'to', v_to,
    'via', v_via, 'over', v_over, 'again', v_again, 'won', v_won, 'sixes', v_sixes, 'auto', p_auto,
    'seat', p.seat, 'name', p.name, 'user_id', p_uid);
end;
$$;

-- Same as 0008, but the automatic roll uses each game's own roll.
create or replace function public.room_auto_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_player uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not private.is_room_member(p_room) and not private.can_watch_room(p_room) then raise exception 'Room not found'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.status <> 'playing' or r.turn_deadline is null or now() < r.turn_deadline then return null; end if;
  select user_id into v_player from public.room_players where room_id = p_room and seat = r.turn_seat;
  if v_player is null then
    insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
    perform private.advance_turn(p_room);
    return null;
  end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, v_player, true); end if;
  return private.roll_for(p_room, v_player, true);
end;
$$;

create or replace function public.snakes_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  return private.snakes_roll_for(p_room, (select auth.uid()), false);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.snakes_jump(int), private.snakes_next_turn(uuid), private.snakes_roll_for(uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.snakes_roll(uuid) from public, anon;
grant execute on function public.snakes_roll(uuid) to authenticated;
