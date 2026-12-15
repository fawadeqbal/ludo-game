-- 0028: Carrom (beta), the third game. Run this once in the Supabase SQL editor, after 0001-0027. Safe to run twice.
--
-- Same rooms, invites, watching, tournaments, history and leaderboard as the other games. Not in quick match,
-- ranked, clubs or bots yet: their checks still list only Double six and Snakes and ladders.
--
-- How a shot works: the shooter's phone runs the shot on a fixed-step physics model (js/games/carrom.js), plays it,
-- and sends the shot and its outcome here. This function checks that it's their turn, that the striker sits on
-- their own line, that the shot isn't harder than the game allows and that the board it sends back is a real board
-- (the right discs, on the surface, not in a pocket, not on top of each other). It keeps the score itself. Every
-- other phone replays the same shot from the board stored here, so everyone sees the same thing.
-- The physics itself is not re-run on the server (Postgres can't run the game's JavaScript), which is why
-- Carrom stays out of coin stakes and ranked for now.
--
-- The board is kept in the newest 'roll' event of the round (data.board, a list of [id, x, y]); no event yet means
-- the starting rack. room_players.state is {turns, results: [{c: colours pocketed, f: foul, pts, pass, auto}]}
-- and score is the points, so history, the leaderboard and tournaments work unchanged.
-- Rules: {turns: 5|8|12|15, timer: 0|10|15|20|30}.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check check (game in ('double_six', 'snakes', 'carrom'));
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check check (game in ('double_six', 'snakes', 'carrom'));

-- At most four players around a carrom board.
create or replace function private.carrom_max_players()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.game = 'carrom' and new.max_players > 4 then new.max_players := 4; end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_carrom_max on public.game_rooms;
create trigger game_rooms_carrom_max before insert or update of game, max_players on public.game_rooms
  for each row execute function private.carrom_max_players();

-- Rules for each game. double_six and snakes are the same as 0012.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int;
begin
  t := coalesce((p_rules ->> 'timer')::int, case when p_game = 'carrom' then 20 else 15 end);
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
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'turns')::int, 8);
    if r not in (5, 8, 12, 15) then raise exception 'Choose 5, 8, 12 or 15 turns'; end if;
    return jsonb_build_object('turns', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- ---------- the board (must match js/games/carrom.js) ----------
-- The starting rack: the queen (0) in the middle, 9 white and 9 black around her.
create or replace function private.carrom_rack()
returns jsonb language sql immutable set search_path = '' as $$
  select '[[0,500,500],[1,500,447.4],[2,545.6,473.7],[3,545.6,526.3],[4,500,552.6],[5,454.4,526.3],[6,454.4,473.7],[7,500,394.8],[8,591.1,447.4],[9,591.1,552.6],[10,500,605.2],[11,408.9,552.6],[12,408.9,447.4],[13,545.6,421.1],[14,591.1,500],[15,545.6,578.9],[16,454.4,578.9],[17,408.9,500],[18,454.4,421.1]]'::jsonb;
$$;
create or replace function private.carrom_color(p_id int)
returns text language sql immutable set search_path = '' as $$
  select case when p_id = 0 then 'q' when p_id in (1, 3, 5, 8, 10, 12, 13, 15, 17) then 'w' else 'b' end;
$$;
create or replace function private.carrom_points(p_id int)
returns int language sql immutable set search_path = '' as $$
  select case private.carrom_color(p_id) when 'q' then 50 when 'w' then 20 else 10 end;
$$;

-- The board now, and the id of the shot that left it (0 for the starting rack).
create or replace function private.carrom_board(p_room uuid, p_round int, out board jsonb, out from_id bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  select e.data -> 'board', e.id into board, from_id from public.room_events e
  where e.room_id = p_room and e.round = p_round and e.kind = 'roll' and jsonb_typeof(e.data -> 'board') = 'array'
  order by e.id desc limit 1;
  if board is null then board := private.carrom_rack(); from_id := 0; end if;
end;
$$;

-- Which side a player shoots from (0 bottom, 1 left, 2 top, 3 right), by their place at the table.
create or replace function private.carrom_side(p_room uuid, p_seat smallint)
returns int language sql stable security definer set search_path = '' as $$
  with o as (select seat, row_number() over (order by seat) - 1 as k, count(*) over () as n from public.room_players where room_id = p_room)
  select case when n = 2 then (k * 2)::int else (k % 4)::int end from o where seat = p_seat;
$$;

-- The game is over: save it like any other game.
create or replace function private.carrom_finish(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;

-- A turn is over (a miss, a foul, the timer, a skip or the player left): count it, then the next player,
-- or the end once everyone still playing has had all their turns.
create or replace function private.carrom_end_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  v_n := coalesce((r.rules ->> 'turns')::int, 8);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{turns}', to_jsonb(coalesce((state ->> 'turns')::int, 0) + 1))
  where room_id = p_room and seat = r.turn_seat;
  if not exists (select 1 from public.room_players where room_id = p_room and not forfeit and coalesce((state ->> 'turns')::int, 0) < v_n) then
    perform private.carrom_finish(p_room);
    return;
  end if;
  select coalesce(
    (select min(seat) from public.room_players where room_id = p_room and seat > r.turn_seat and not forfeit),
    (select min(seat) from public.room_players where room_id = p_room and not forfeit)) into v_next;
  update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now(),
    turn_deadline = private.next_deadline(rules)
  where id = p_room;
end;
$$;

-- Time ran out (or a bot's turn): the turn passes with no shot.
create or replace function private.carrom_pass(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; b record; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  select * into b from private.carrom_board(p_room, r.round);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
    coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('pass', true, 'pts', 0, 'auto', p_auto)))
  where room_id = p_room and user_id = p_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object('pass', true, 'board', b.board, 'potted', '[]'::jsonb,
    'pts', 0, 'auto', p_auto, 'name', p.name, 'score', p.score))
  returning id into v_event;
  perform private.carrom_end_turn(p_room);
  return jsonb_build_object('id', v_event, 'pass', true, 'board', b.board, 'potted', '[]'::jsonb, 'pts', 0, 'auto', p_auto,
    'seat', p.seat, 'name', p.name, 'user_id', p_uid, 'score', p.score);
end;
$$;

-- One shot. p_shot: {x, y, vx, vy, from, potted: [ids], foul, board: [[id, x, y], ...]}.
create or replace function public.carrom_shot(p_room uuid, p_shot jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; b record;
  v_x float8; v_y float8; v_vx float8; v_vy float8; v_lx float8; v_ly float8; v_side int;
  v_potted jsonb; v_after jsonb; v_foul boolean; v_ids int[]; v_want int[]; v_got int[]; v_pot int[];
  v_pts int; v_again boolean; v_clear boolean; v_score int; v_c text; v_event bigint; e jsonb; f jsonb; i int; j int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'carrom' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  select * into b from private.carrom_board(p_room, r.round);
  if coalesce((p_shot ->> 'from')::bigint, 0) <> b.from_id then raise exception 'The board changed. Try again'; end if;

  -- The striker: on the shooter's own line, not on a disc, not too hard.
  v_x := (p_shot ->> 'x')::float8; v_y := (p_shot ->> 'y')::float8; v_vx := (p_shot ->> 'vx')::float8; v_vy := (p_shot ->> 'vy')::float8;
  if v_x is null or v_y is null or v_vx is null or v_vy is null then raise exception 'That shot is missing something'; end if;
  v_side := private.carrom_side(p_room, p.seat);
  v_lx := case v_side when 1 then v_y when 2 then 1000 - v_x when 3 then 1000 - v_y else v_x end;
  v_ly := case v_side when 1 then 1000 - v_x when 2 then 1000 - v_y when 3 then v_x else v_y end;
  if abs(v_ly - 860) > 1 or v_lx < 199 or v_lx > 801 then raise exception 'Put the striker on your line'; end if;
  if sqrt(v_vx * v_vx + v_vy * v_vy) > 2601 then raise exception 'That shot is too hard'; end if;
  for e in select * from jsonb_array_elements(b.board) loop
    if sqrt(((e ->> 1)::float8 - v_x) ^ 2 + ((e ->> 2)::float8 - v_y) ^ 2) < 58 then raise exception 'Move the striker off the disc first'; end if;
  end loop;

  -- What went in, and the board it left.
  select array_agg((x ->> 0)::int) into v_ids from jsonb_array_elements(b.board) x;
  v_potted := coalesce(p_shot -> 'potted', '[]'::jsonb);
  v_after := coalesce(p_shot -> 'board', '[]'::jsonb);
  v_foul := coalesce((p_shot ->> 'foul')::boolean, false);
  if jsonb_typeof(v_potted) <> 'array' or jsonb_typeof(v_after) <> 'array' then raise exception 'That shot does not fit the board'; end if;
  select coalesce(array_agg(distinct (x #>> '{}')::int), '{}') into v_pot from jsonb_array_elements(v_potted) x;
  if cardinality(v_pot) <> jsonb_array_length(v_potted) or not (v_pot <@ v_ids) then raise exception 'That shot does not fit the board'; end if;
  select coalesce(array_agg(x order by x), '{}') into v_want from unnest(v_ids) x where v_foul or not x = any(v_pot);
  select coalesce(array_agg((x ->> 0)::int order by (x ->> 0)::int), '{}') into v_got from jsonb_array_elements(v_after) x;
  if v_got is distinct from v_want then raise exception 'That shot does not fit the board'; end if;
  for i in 0 .. jsonb_array_length(v_after) - 1 loop
    e := v_after -> i;
    if jsonb_array_length(e) <> 3 or (e ->> 1)::float8 < 25 or (e ->> 1)::float8 > 975 or (e ->> 2)::float8 < 25 or (e ->> 2)::float8 > 975
       or least(sqrt(((e ->> 1)::float8 - 40) ^ 2 + ((e ->> 2)::float8 - 40) ^ 2), sqrt(((e ->> 1)::float8 - 960) ^ 2 + ((e ->> 2)::float8 - 40) ^ 2),
                sqrt(((e ->> 1)::float8 - 40) ^ 2 + ((e ->> 2)::float8 - 960) ^ 2), sqrt(((e ->> 1)::float8 - 960) ^ 2 + ((e ->> 2)::float8 - 960) ^ 2)) < 43.5 then
      raise exception 'That shot does not fit the board';
    end if;
    for j in i + 1 .. jsonb_array_length(v_after) - 1 loop
      f := v_after -> j;
      if sqrt(((e ->> 1)::float8 - (f ->> 1)::float8) ^ 2 + ((e ->> 2)::float8 - (f ->> 2)::float8) ^ 2) < 46 then
        raise exception 'That shot does not fit the board';
      end if;
    end loop;
  end loop;

  -- The score: white 20, black 10, the queen 50. The striker in a pocket is a foul: -10 (never below 0).
  if v_foul then v_pts := -10; v_c := '';
  else
    select coalesce(sum(private.carrom_points(x)), 0), coalesce(string_agg(private.carrom_color(x), '' order by o), '') into v_pts, v_c
    from unnest(v_pot) with ordinality u(x, o);
  end if;
  v_clear := jsonb_array_length(v_after) = 0;
  v_again := not v_foul and cardinality(v_pot) > 0 and not v_clear;
  v_score := greatest(0, p.score + v_pts);
  update public.room_players set score = v_score,
    state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
      coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('c', v_c, 'f', v_foul, 'pts', v_pts)))
  where room_id = p_room and user_id = v_uid;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'shot', jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy), 'before', b.board, 'board', v_after,
    'potted', v_potted, 'foul', v_foul, 'pts', v_pts, 'again', v_again, 'clear', v_clear, 'score', v_score,
    'auto', false, 'name', p.name))
  returning id into v_event;

  if v_clear then perform private.carrom_finish(p_room);
  elsif v_again then
    update public.game_rooms set state = jsonb_build_object('again', coalesce((state ->> 'again')::int, 0) + 1), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules)
    where id = p_room;
  else perform private.carrom_end_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'shot', jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy), 'before', b.board,
    'board', v_after, 'potted', v_potted, 'foul', v_foul, 'pts', v_pts, 'again', v_again, 'clear', v_clear, 'score', v_score,
    'auto', false, 'seat', p.seat, 'name', p.name, 'user_id', v_uid);
end;
$$;

-- ---------- the shared turn functions, with Carrom added ----------
-- Same as 0012, plus Carrom.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  if r.game = 'carrom' then perform private.carrom_end_turn(p_room); return; end if;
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

-- Same as 0024, plus Carrom: when time runs out the turn passes (there's no shot to take for them).
create or replace function private.auto_roll(p_room uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' or r.turn_deadline is null then return null; end if;
  if now() < r.turn_deadline and not p_force then return null; end if;
  select * into p from public.room_players where room_id = p_room and seat = r.turn_seat;
  if not found then
    insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
    perform private.advance_turn(p_room);
    return null;
  end if;
  if private.is_bot(p.user_id) then
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return null;
    end if;
    if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, false); end if;
    if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, false); end if;
    return private.roll_for(p_room, p.user_id, false);
  end if;
  if p.missed >= 8 and (r.kind in ('quick', 'ranked') or r.match_id is not null)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p.user_id
                 and not o.forfeit and o.seen_at > now() - interval '45 seconds') then
    perform private.forfeit(p_room, p.user_id, 'away');
    return null;
  end if;
  if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, true); end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.carrom_max_players(), private.carrom_rack(), private.carrom_color(int), private.carrom_points(int),
  private.carrom_board(uuid, int), private.carrom_side(uuid, smallint), private.carrom_finish(uuid), private.carrom_end_turn(uuid),
  private.carrom_pass(uuid, uuid, boolean), private.advance_turn(uuid), private.auto_roll(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.carrom_shot(uuid, jsonb) from public, anon;
grant execute on function public.carrom_shot(uuid, jsonb) to authenticated;
