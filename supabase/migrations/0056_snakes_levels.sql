-- 0056: Snakes and ladders on an Easy, Medium or Hard board.
-- Every board has the same 7 ladders. Hard is the board so far, with 8 snakes. Medium has 5 snakes and none
-- on the last row; Easy has 3 short ones. The room's rules carry 'level'; a room without it (every room so far,
-- and older copies of the app) plays Hard, so nothing changes for a game already running.
-- Quick match and ranked only pair players who picked the same board.
-- Run after 0055. clean_rules and quick_match below are 0055's, with the board added.

do $$ begin
  if not exists (select 1 from pg_proc where proname = 'kat_move') then
    raise exception 'Run 0055_kat.sql first: this file builds on its clean_rules and quick_match';
  end if;
end $$;

-- ---------- rules: snakes keep the board ----------
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int; x int; v int; q int; k text;
begin
  if p_game = 'kat' then
    v := case when p_rules ->> 'v' in ('3', '6', '9', '12') then (p_rules ->> 'v')::int else 9 end;
    t := coalesce((p_rules ->> 'timer')::int, 30);
    if t not in (0, 20, 30, 45, 60) then raise exception 'Choose a move timer of 20, 30, 45 or 60 seconds, or Off'; end if;
    q := coalesce((p_rules ->> 'quiet')::int, 50);
    if q not in (0, 30, 50, 100) then raise exception 'Choose 30, 50 or 100 moves, or Off'; end if;
    k := coalesce(p_rules ->> 'take', 'protect');
    if k not in ('protect', 'always', 'strict') then k := 'protect'; end if;
    return jsonb_build_object('v', v,
      'fly', case when v = 3 then false else coalesce((p_rules ->> 'fly')::boolean, v <> 6) end,
      'take', case when v = 3 then 'protect' else k end,
      'dbl', case when v <> 3 and p_rules ->> 'dbl' = '2' then 2 else 1 end,
      'quiet', q, 'timer', t);
  end if;
  t := coalesce((p_rules ->> 'timer')::int, case when p_game = 'carrom' then 20 else 15 end);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    x := coalesce((p_rules ->> 'reroll')::int, 0);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    if x not in (0, 1, 3) then raise exception 'Gem re-rolls are Off, 1 or 3 for each player'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t) || case when x > 0 then jsonb_build_object('reroll', x) else '{}'::jsonb end;
  end if;
  if p_game = 'snakes' then
    k := coalesce(p_rules ->> 'level', 'hard');
    if k not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'level', k,
      'timer', t);
  end if;
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'players')::int, 2);
    x := coalesce((p_rules ->> 'to')::int, 0);
    if r not in (2, 4) then raise exception 'Carrom is for 2 players (singles) or 4 (doubles)'; end if;
    if x not in (0, 12, 25) then raise exception 'Play one board, or to 12 or 25 points'; end if;
    return jsonb_build_object('players', r, 'to', x, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- ---------- the boards ----------
-- Snakes (head to tail) and ladders (foot to top). Must match BOARDS in js/games/snakes.js.
create or replace function private.snakes_jump(p_square int, p_level text)
returns int language sql immutable set search_path = '' as $$
  select coalesce(((case p_level
      when 'easy' then '{"17":7,"56":33,"95":72,'
      when 'medium' then '{"17":7,"49":11,"56":33,"64":42,"87":24,'
      else '{"17":7,"49":11,"56":33,"62":19,"64":42,"87":24,"95":72,"99":54,' end
    || '"2":23,"8":34,"20":77,"32":68,"41":79,"74":88,"82":98}')::jsonb ->> p_square::text)::int, p_square);
$$;
revoke all on function private.snakes_jump(int, text) from public, anon, authenticated;

-- ---------- a roll moves by the room's board (the rest is 0009's) ----------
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
  v_to := private.snakes_jump(v_land, coalesce(r.rules ->> 'level', 'hard'));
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

-- ---------- quick match and ranked: the same board only ----------
drop function if exists public.quick_match(text, boolean, int);
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake int default 0, p_level text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake int := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat') then raise exception 'Unknown game'; end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if v_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  if v_level is not null and v_level not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  perform private.ensure_progress(v_uid);
  if v_stake > 0 and (select coins from public.player_progress where user_id = v_uid) < v_stake then
    raise exception 'You need % coins for this table', v_stake;
  end if;
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.created_at > now() - interval '3 minutes'
    and (v_level is null or coalesce(g.rules ->> 'level', 'hard') = v_level)
    and g.host_id <> v_uid and (select count(*) from public.room_players p where p.room_id = g.id) < g.max_players
  order by g.created_at limit 1 for update skip locked;
  if found then
    insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(),
      (select coalesce(max(seat) + 1, 0) from public.room_players where room_id = r.id));
    insert into public.room_events (room_id, user_id, round, kind) values (r.id, v_uid, r.round, 'join');
    update public.room_players set score = 0, state = '{}'::jsonb where room_id = r.id;
    update public.game_rooms set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = r.id)
    where id = r.id;
    insert into public.room_events (room_id, round, kind) values (r.id, r.round + 1, 'start');
    return r.code;
  end if;
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind, stake)
  values (v_code, p_game, case when p_ranked then 'Ranked match' when v_stake > 0 then 'Quick match · ' || v_stake || ' coins' else 'Quick match' end,
          v_uid, private.clean_rules(p_game, case when v_level is null then '{}'::jsonb else jsonb_build_object('level', v_level) end), 2, v_kind, v_stake)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;
revoke all on function public.quick_match(text, boolean, int, text) from public, anon;
grant execute on function public.quick_match(text, boolean, int, text) to authenticated;
