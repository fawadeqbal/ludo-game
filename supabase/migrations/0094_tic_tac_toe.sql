-- 0094: Tic tac toe online. Run this once in the Supabase SQL editor, after 0093. Safe to run twice.
--
-- For the app (Flutter) only, the way Ludo came in 0083: the web app and app versions before this don't name it in
-- p_games, so nothing they ask for has it, and joining a room with it says to update the app. Everything they call
-- works as before.
--
-- 2 players on the classic 3 by 3 board. X goes first, and the marks swap with every game in a room. The first with three
-- in a row wins; a full board without one is a draw. The rules are those of packages/game_engines/lib/src/tic_tac_toe in
-- game-night-app, and its contract tests play whole games through both.
--
-- game_rooms.state is {x: seat of X, b: the board}: 9 characters from the top left, 0 empty, 1 X, 2 O.
-- A mark is a 'roll' event with {b: the board after it, x, mv: cell 0 to 8, end: 'row' | 'full' | null, win: 0 | 1 | 2}.
-- room_players.state.results is [{c: cell, auto}], and score is 2 for a win, 1 for a draw.
-- Rules: {timer: 0|10|15|20|30}.
--
-- Coin tables, ranked points and the coins for each game are as in the other games, with two differences, because a game
-- takes seconds and two people who know it always draw:
--  * In a draw nobody has the first place, so it isn't counted as a win anywhere, and everyone gets their entry back.
--  * The coins for a game and a win are paid for the first 5 games a day against the same player, the limit ranked
--    points have had since 0014, so two accounts can't play each other for coins all day.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check
  check (game in ('double_six', 'snakes', 'carrom', 'kat', 'ludo', 'tic_tac_toe'));

update public.bot_config set games = array_append(games, 'tic_tac_toe') where id = 1 and not ('tic_tac_toe' = any(games));

create or replace function private.shows_game(p_game text, p_games text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_game not in ('ludo', 'tic_tac_toe') or coalesce(p_game = any (p_games), false) $function$;

-- ---------- rules ----------
-- Same as 0083, plus tic tac toe.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
  if p_game = 'ludo' then
    r := coalesce((p_rules ->> 'pieces')::int, 4);
    if r not in (2, 4) then raise exception 'Play with 4 pieces each, or 2 for a quick game'; end if;
    return jsonb_build_object('teams', coalesce((p_rules ->> 'teams')::boolean, false), 'pieces', r, 'timer', t);
  end if;
  if p_game = 'tic_tac_toe' then return jsonb_build_object('timer', t); end if;
  raise exception 'Unknown game';
end;
$function$;

create or replace function private.game_title(p_game text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_game when 'double_six' then 'Double six dice' when 'snakes' then 'Snakes and ladders' when 'carrom' then 'Carrom'
    when 'kat' then 'Kat' when 'ludo' then 'Ludo' when 'tic_tac_toe' then 'Tic tac toe' else p_game end $function$;

insert into public.game_settings (game, modes, free_table, tables, quick_rules, ranked_rules)
select 'tic_tac_toe', '{"room": true, "quick": true, "ranked": false, "cpu": true, "tournament": false}', false,
  (select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'on', true) order by l.coins), '[]') from public.table_looks l),
  private.clean_rules('tic_tac_toe', '{}'), private.clean_rules('tic_tac_toe', '{}')
on conflict (game) do nothing;

-- ---------- a game ----------
-- Two players, and X for the one who goes first: the lower seat in the first game, then in turns.
create or replace function private.tic_tac_toe_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int; v_lo smallint; v_hi smallint;
begin
  if new.game <> 'tic_tac_toe' then return new; end if;
  new.max_players := 2;
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select count(*), min(seat), max(seat) into v_n, v_lo, v_hi from public.room_players where room_id = new.id;
    if v_n <> 2 then raise exception 'Tic tac toe needs two players'; end if;
    new.turn_seat := case when new.round % 2 = 1 then v_lo else v_hi end;
    new.state := jsonb_build_object('x', new.turn_seat, 'b', repeat('0', 9));
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_tic_tac_toe on public.game_rooms;
-- By its name it runs before game_rooms_turn_deadline, which needs the turn.
create trigger game_rooms_tic_tac_toe before insert or update on public.game_rooms
  for each row execute function private.tic_tac_toe_room();

-- Whether p_mark has three in a row on p_b.
create or replace function private.tic_tac_toe_row(p_b text, p_mark text)
returns boolean language sql immutable set search_path = '' as $$
  select exists (select 1 from unnest(array['123', '456', '789', '147', '258', '369', '159', '357']) l
    where substr(p_b, substr(l, 1, 1)::int, 1) = p_mark and substr(p_b, substr(l, 2, 1)::int, 1) = p_mark
      and substr(p_b, substr(l, 3, 1)::int, 1) = p_mark) $$;

-- The mark of p_uid in p_cell. Who calls it has locked the room and checked that the game runs.
create or replace function private.tic_tac_toe_mark_for(p_room uuid, p_uid uuid, p_cell int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; v_b text; v_mark text; v_end text; v_data jsonb; v_event bigint; v_won boolean;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  v_b := r.state ->> 'b';
  if p_cell is null or p_cell not between 0 and 8 or substr(v_b, p_cell + 1, 1) <> '0' then raise exception 'That square is taken'; end if;
  v_mark := case when p.seat = (r.state ->> 'x')::int then '1' else '2' end;
  v_b := overlay(v_b placing v_mark from p_cell + 1 for 1);
  v_won := private.tic_tac_toe_row(v_b, v_mark);
  v_end := case when v_won then 'row' when strpos(v_b, '0') = 0 then 'full' end;
  v_data := jsonb_build_object('b', v_b, 'x', (r.state ->> 'x')::int, 'mv', p_cell, 'end', v_end,
    'win', case when v_won then v_mark::int else 0 end, 'name', p.name, 'auto', p_auto);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
    coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('c', p_cell, 'auto', p_auto)))
  where room_id = p_room and user_id = p_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', v_data)
  returning id into v_event;
  if v_end is null then
    update public.game_rooms set state = r.state || jsonb_build_object('b', v_b), updated_at = now(),
      turn_seat = (select seat from public.room_players where room_id = p_room and seat <> p.seat)
    where id = p_room;
  else
    update public.room_players set score = case when not v_won then 1 when seat = p.seat then 2 else 0 end where room_id = p_room;
    update public.game_rooms set status = 'finished', turn_seat = null, updated_at = now(),
      state = r.state || jsonb_build_object('b', v_b) where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
    if r.match_id is not null then perform private.match_finished(p_room); end if;
  end if;
  return v_data || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', p_uid);
end;
$$;

-- For a bot, and for a player whose clock ran out: takes a row, stops one, and otherwise plays somewhere.
create or replace function private.tic_tac_toe_auto(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_b text; v_me text; v_cell int;
begin
  select * into r from public.game_rooms where id = p_room;
  v_b := r.state ->> 'b';
  v_me := case when r.turn_seat = (r.state ->> 'x')::int then '1' else '2' end;
  select c into v_cell from generate_series(0, 8) c where substr(v_b, c + 1, 1) = '0'
  order by private.tic_tac_toe_row(overlay(v_b placing v_me from c + 1 for 1), v_me) desc,
    private.tic_tac_toe_row(overlay(v_b placing translate(v_me, '12', '21') from c + 1 for 1), translate(v_me, '12', '21')) desc,
    (c = 4 and random() < .5) desc, random()
  limit 1;
  return private.tic_tac_toe_mark_for(p_room, p_uid, v_cell, p_auto);
end;
$$;

-- A mark by who is signed in. It lives here, out of reach of the API, so that what the API calls needs no more rights
-- than its caller has.
create or replace function private.tic_tac_toe_mark_mine(p_room uuid, p_cell int, p_seen bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'tic_tac_toe' then raise exception 'Room not found'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  return private.tic_tac_toe_mark_for(p_room, v_uid, p_cell, false);
end;
$$;

-- p_cell counts from 0 at the top left, row by row. With p_seen, the newest mark this copy shows, a mark it hasn't shown
-- yet is refused instead of played over.
create or replace function public.tic_tac_toe_mark(p_room uuid, p_cell int, p_seen bigint default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.tic_tac_toe_mark_mine(p_room, p_cell, p_seen) $$;

-- ---------- where every game is named ----------
-- The same functions as before, with tic tac toe added.

-- A seat that is empty on its turn can't happen with two players, but the turn must not go on by itself.
create or replace function private.advance_turn(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int; v_uid uuid;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'kat' then
    select user_id into v_uid from public.room_players where room_id = p_room and seat = r.turn_seat;
    if v_uid is not null then perform private.kat_auto(p_room, v_uid, true); end if;
    return;
  end if;
  if r.game = 'tic_tac_toe' then
    select user_id into v_uid from public.room_players where room_id = p_room and seat = r.turn_seat;
    if v_uid is not null then perform private.tic_tac_toe_auto(p_room, v_uid, true); end if;
    return;
  end if;
  if r.game = 'ludo' then perform private.ludo_next_turn(p_room); return; end if;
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
$function$;

create or replace function private.auto_roll(p_room uuid, p_force boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if r.game = 'tic_tac_toe' then return private.tic_tac_toe_auto(p_room, p.user_id, false); end if;
    if r.game = 'ludo' then return private.ludo_auto(p_room, p.user_id, false); end if;
    if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, false); end if;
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
  if r.game = 'tic_tac_toe' then return private.tic_tac_toe_auto(p_room, p.user_id, true); end if;
  if r.game = 'ludo' then return private.ludo_auto(p_room, p.user_id, true); end if;
  if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, true); end if;
  if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, true); end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$function$;

create or replace function public.quick_match(p_game text, p_ranked boolean DEFAULT false, p_stake bigint DEFAULT 0, p_level text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake bigint := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom', 'ludo', 'tic_tac_toe') then raise exception 'Unknown game'; end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if not private.stake_ok(v_stake) then raise exception 'Pick one of the coin tables'; end if;
  if v_level is not null and v_level not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  perform private.ensure_progress(v_uid);
  if v_stake > 0 and (select coins from public.player_progress where user_id = v_uid) < v_stake then
    raise exception 'You need % coins for this table', v_stake;
  end if;
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and updated_at < now() - interval '10 minutes';
  -- One search at a time per table, so two players arriving together can't both open a table and wait apart.
  perform pg_advisory_xact_lock(hashtextextended('quick_match:' || v_kind || ':' || p_game || ':' || v_stake || ':' || coalesce(v_level, ''), 0));
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.updated_at > now() - interval '45 seconds'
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
$function$;

create or replace function public.room_join(p_code text, p_games text[] DEFAULT NULL::text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_seat smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Room not found. Check the code.'; end if;
  if exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then return r.code; end if;
  if not private.shows_game(r.game, p_games) then
    raise exception 'This room plays %, which is only in the newest Game Night app. Update the app to join.', private.game_title(r.game);
  end if;
  if v_uid = any(r.kicked) then raise exception 'The host removed you from this room'; end if;
  if r.match_id is not null then raise exception 'This room is for a tournament match'; end if;
  if r.status <> 'lobby' then raise exception 'This game has already started. Ask the host to open the lobby again.'; end if;
  if (select count(*) from public.room_players where room_id = r.id) >= r.max_players then
    raise exception 'This room is full';
  end if;
  select coalesce(max(seat) + 1, 0) into v_seat from public.room_players where room_id = r.id;
  insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(), v_seat);
  insert into public.room_events (room_id, user_id, seat, round, kind) values (r.id, v_uid, v_seat, r.round, 'join');
  update public.game_rooms set updated_at = now() where id = r.id;
  return r.code;
end;
$function$;

create or replace function private.push_turn()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid;
begin
  if new.status = 'playing' and new.turn_seat is not null and new.turn_seat is distinct from old.turn_seat then
    select user_id into v_uid from public.room_players where room_id = new.id and seat = new.turn_seat;
    -- They have this game open right now: the board already shows it's their turn.
    if exists (select 1 from private.room_here h where h.room_id = new.id and h.user_id = v_uid and h.at > now() - interval '40 seconds') then
      return new;
    end if;
    perform private.push(array[v_uid], 'Your turn', case when new.game = 'tic_tac_toe' then 'Place your mark in ' else 'Roll the dice in ' end || new.name, '#/room/' || new.code, 'turn:' || new.id, interval '2 minutes');
  end if;
  return new;
end;
$function$;

-- In a draw both have the second place, and no name is in winner_names.
create or replace function private.save_result(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  if private.has_bots(p_room) then return; end if;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at)
  select r.id, r.code, r.name, r.game, r.round, r.rules,
    jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score, 'rank', case when p.drawn then 2 else p.rk end,
      'results', coalesce(p.state -> 'results', '[]'::jsonb)) || case when p.forfeit then jsonb_build_object('forfeit', true) else '{}'::jsonb end
      order by p.rk, p.seat),
    array_agg(p.user_id order by p.seat),
    coalesce(array_agg(p.name order by p.seat) filter (where p.rk = 1 and not p.drawn), '{}'),
    max(p.score),
    (select max(e.created_at) from public.room_events e where e.room_id = r.id and e.round = r.round and e.kind = 'start')
  from (select pl.*, rank() over (order by pl.forfeit,
    case when r.game in ('snakes', 'ludo') then coalesce((pl.state ->> 'place')::int, 1000) end, pl.score desc) as rk,
    r.game = 'tic_tac_toe' and pl.score = 1 and not bool_or(pl.forfeit) over () as drawn from public.room_players pl where pl.room_id = p_room) p;
end;
$function$;

-- Nobody with the first place, as in a draw: everyone gets their entry back, and it isn't a pot they won.
create or replace function private.pay_pot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; v_win uuid[]; v_share bigint; v_rest bigint; k int; v_why text := 'pot:';
begin
  if new.room_id is null then return new; end if;
  select * into r from public.game_rooms where id = new.room_id for update;
  if not found or r.pot <= 0 then return new; end if;
  select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win
  from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1 and not coalesce((e ->> 'forfeit')::boolean, false);
  if v_win is null then
    select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1;
  end if;
  if v_win is null then
    select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win from jsonb_array_elements(new.players) e;
    v_why := 'refund:';
  end if;
  if v_win is not null then
    v_share := r.pot / cardinality(v_win); v_rest := r.pot - v_share * cardinality(v_win);
    for k in 1 .. cardinality(v_win) loop
      perform private.pay(v_win[k], v_share + case when k = 1 then v_rest else 0 end, 0, v_why || r.code);
    end loop;
    insert into public.room_events (room_id, round, kind, data) values (r.id, r.round, 'pot',
      jsonb_build_object('pot', r.pot, 'each', v_share, 'names', (select jsonb_agg(e ->> 'name') from jsonb_array_elements(new.players) e where (e ->> 'user_id')::uuid = any (v_win))));
  end if;
  update public.game_rooms set pot = 0 where id = r.id;
  update public.room_players set staked = 0 where room_id = r.id;
  return new;
end;
$function$;

create or replace function private.rank_game()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_kind text; v_stake bigint; v_season text := private.season_now(); e jsonb; v_top int; v_n int; v_delta int; v_pair int;
begin
  if new.room_id is null then return new; end if;
  select kind, coalesce(stake, 0) into v_kind, v_stake from public.game_rooms where id = new.room_id;
  if not (v_kind = 'ranked' or (v_kind = 'quick' and v_stake > 0)) or jsonb_array_length(new.players) <> 2 then return new; end if;
  select count(*) into v_pair from public.game_results r
  where r.id <> new.id and r.player_ids @> new.player_ids and r.player_ids <@ new.player_ids
    and (r.mode = 'ranked' or r.room_id in (select id from public.game_rooms where kind = 'ranked' or (kind = 'quick' and coalesce(stake, 0) > 0)))
    and (r.finished_at at time zone 'Asia/Karachi')::date = private.today();
  if v_pair >= 5 then return new; end if;
  select min((x ->> 'rank')::int), count(*) filter (where (x ->> 'rank')::int = 1) into v_top, v_n from jsonb_array_elements(new.players) x;
  for e in select * from jsonb_array_elements(new.players) loop
    v_delta := case when v_n <> 1 then 5 when (e ->> 'rank')::int = 1 then 25 else -15 end;
    insert into public.rank_points as rp (season, user_id, name, points, games, wins, best)
    values (v_season, (e ->> 'user_id')::uuid, e ->> 'name', greatest(v_delta, 0), 1,
            case when v_n = 1 and (e ->> 'rank')::int = 1 then 1 else 0 end, greatest(v_delta, 0))
    on conflict (season, user_id) do update set
      name = excluded.name, points = greatest(rp.points + v_delta, 0), games = rp.games + 1, wins = rp.wins + excluded.wins,
      best = greatest(rp.best, greatest(rp.points + v_delta, 0)), updated_at = now();
  end loop;
  return new;
end;
$function$;

-- Tic tac toe pays the coins for a game and a win for the first 5 games a day of the same two players. After that it
-- leaves a double coins boost for a game that pays. Challenges count as in every game.
create or replace function private.reward_game()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date; v_pay int; v_boost int;
  cfg public.economy_config; v_pays boolean := true;
begin
  select * into cfg from public.economy_config limit 1;
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  if new.game = 'tic_tac_toe' then
    select count(*) < 5 into v_pays from public.game_results r
    where r.id <> new.id and r.game = new.game and r.player_ids @> new.player_ids and r.player_ids <@ new.player_ids
      and (r.finished_at at time zone 'Asia/Karachi')::date = v_day;
  end if;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    select boost_games into v_boost from public.player_progress where user_id = v_uid for update;
    v_pay := cfg.game_coins + case when (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false) then cfg.win_coins else 0 end;
    if v_pays then
      perform private.why(case when v_boost > 0 then 'game_boost:' else 'game:' end || new.room_code);
      update public.player_progress
      set coins = coins + v_pay * case when v_boost > 0 then 2 else 1 end, boost_games = greatest(0, boost_games - 1), updated_at = now()
      where user_id = v_uid;
    end if;
    for c in select * from private.challenges_of(v_uid, v_day) loop
      v_step := private.challenge_step(c.cid, new, x);
      if v_step > 0 then
        insert into public.daily_challenges as d (user_id, day, cid, progress, goal)
        values (v_uid, v_day, c.cid, least(v_step, c.goal), c.goal)
        on conflict (user_id, day, cid) do update set progress = least(d.goal, d.progress + v_step)
        returning progress, done_at into v_prog, v_done;
        if v_prog >= c.goal and v_done is null then
          update public.daily_challenges set done_at = now() where user_id = v_uid and day = v_day and cid = c.cid;
          update public.player_progress set bonus_xp = bonus_xp + c.xp, updated_at = now() where user_id = v_uid;
          perform private.to_stash(v_uid, 'challenge:' || c.cid, c.coins, 0);
          if (select count(*) from private.challenges_of(v_uid, v_day) a
              join public.daily_challenges d on d.user_id = v_uid and d.day = v_day and d.cid = a.cid and d.done_at is not null) = 3 then
            if cfg.all_challenges_gems > 0 then perform private.pay(v_uid, 0, cfg.all_challenges_gems, 'all_challenges'); end if;
          end if;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$function$;

revoke all on function private.tic_tac_toe_room(), private.tic_tac_toe_row(text, text),
  private.tic_tac_toe_mark_for(uuid, uuid, int, boolean), private.tic_tac_toe_auto(uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.tic_tac_toe_mark(uuid, int, bigint), private.tic_tac_toe_mark_mine(uuid, int, bigint) from public, anon;
grant execute on function public.tic_tac_toe_mark(uuid, int, bigint), private.tic_tac_toe_mark_mine(uuid, int, bigint)
  to authenticated, service_role;
notify pgrst, 'reload schema';
