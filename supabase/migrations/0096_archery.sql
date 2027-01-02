-- 0096: Archery online. Run this once in the Supabase SQL editor, after 0095. Safe to run twice.
--
-- For the app (Flutter) only, the way Ludo came in 0083: the web app and app versions before this don't name it in
-- p_games, so nothing they ask for has it, and joining a room with it says to update the app. Everything they call
-- works as before.
--
-- 2 to 4 players shoot one arrow in turn, three times round, and then the target moves further back. 10 points in the
-- middle down to 1 at the edge. Equals in the first place shoot one more arrow each and the closest wins; after three
-- tries that are just as close they share the first place.
--
-- A phone sends only what its player did with the bow: where it pointed, for how long and how far the string was drawn.
-- The sway of the hands, the wind, the way of the arrow and the points are worked out here, so a changed app can't claim
-- any. Everyone who shoots the same arrow has the same wind and the same sway. The numbers are those of
-- packages/game_engines/lib/src/archery in game-night-app: only plain sums and square roots of doubles in the same order,
-- which come out the same to the last bit, and its contract tests play whole games through both.
--
-- game_rooms.state is {r: round, a: arrow of the round or try between equals, f: seat that shoots first, so: [seats that
-- decide the first place], seed, w, wy: wind across and along in tenths of m/s, wait: seconds the last arrow needs on the
-- screens}.
-- An arrow is a 'roll' event with {mv: {x, y, t, pull} | null, seed, w, wy, n: arrow, r, d: metres, p: points, i: in the
-- small ring, x, z: tenths of a millimetre from the middle, auto, so, next: {seed, w, wy}, r2, a2, f2: what comes next}.
-- room_players.state is {results: [{r, d, p, i, x, z, auto, so}], place}, and score is the sum of the points.
-- Rules: {range: 'short' | 'long', rounds: 3 | 6, timer: 0|15|20|30}.
--
-- Coin tables and the coins for a game are as in the other games. Ranked matches and tournaments start switched off.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check
  check (game in ('double_six', 'snakes', 'carrom', 'kat', 'ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery'));

update public.bot_config set games = array_append(games, 'archery') where id = 1 and not ('archery' = any(games));

create or replace function private.shows_game(p_game text, p_games text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_game not in ('ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery') or coalesce(p_game = any (p_games), false) $function$;

create or replace function private.game_title(p_game text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_game when 'double_six' then 'Double six dice' when 'snakes' then 'Snakes and ladders' when 'carrom' then 'Carrom'
    when 'kat' then 'Kat' when 'ludo' then 'Ludo' when 'tic_tac_toe' then 'Tic tac toe' when 'rung' then 'Rung'
    when 'call_break' then 'Call Break' when 'bluff' then 'Bluff' when 'archery' then 'Archery' else p_game end $function$;

-- ---------- rules ----------
-- Same as 0095, plus archery.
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
  t := coalesce((p_rules ->> 'timer')::int, case when p_game in ('carrom', 'archery') or private.is_card_game(p_game) then 20 else 15 end);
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
  if p_game = 'rung' then
    r := coalesce((p_rules ->> 'sir')::int, 1);
    x := coalesce((p_rules ->> 'to')::int, 0);
    if r not in (1, 2) then raise exception 'Play single sir or double sir'; end if;
    if x not in (0, 5, 10) then raise exception 'Play one hand, or to 5 or 10 points'; end if;
    return jsonb_build_object('sir', r, 'to', x, 'timer', t);
  end if;
  if p_game = 'call_break' then
    r := coalesce((p_rules ->> 'hands')::int, 5);
    if r not in (1, 3, 5) then raise exception 'Play 1, 3 or 5 hands'; end if;
    return jsonb_build_object('hands', r, 'timer', t);
  end if;
  if p_game = 'bluff' then return jsonb_build_object('timer', t); end if;
  if p_game = 'archery' then
    k := coalesce(p_rules ->> 'range', 'short');
    r := coalesce((p_rules ->> 'rounds')::int, 3);
    if k not in ('short', 'long') then raise exception 'Choose the short or the long range'; end if;
    if r not in (3, 6) then raise exception 'Shoot 3 or 6 rounds'; end if;
    -- Drawing and holding the bow takes up to 9 seconds.
    if t = 10 then raise exception 'Choose a shot timer of 15, 20 or 30 seconds, or Off'; end if;
    return jsonb_build_object('range', k, 'rounds', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$function$;

insert into public.game_settings (game, modes, free_table, tables, quick_rules, ranked_rules)
select 'archery', '{"room": true, "quick": true, "ranked": false, "cpu": true, "tournament": false}', false,
  (select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'on', true) order by l.coins), '[]') from public.table_looks l),
  private.clean_rules('archery', '{}'), private.clean_rules('archery', '{}')
on conflict (game) do nothing;

-- ---------- the range ----------
-- How far away the target is in a round, in metres. Three rounds take every other distance of six.
create or replace function private.archery_distance(p_rules jsonb, p_round int)
returns int language sql immutable set search_path = '' as $$
  select (case when p_rules ->> 'range' = 'long' then array[40, 50, 60, 70, 80, 90] else array[10, 15, 20, 25, 30, 35] end)
    [case when (p_rules ->> 'rounds')::int > 3 then least(greatest(p_round, 1), 6) else least(greatest(p_round, 1), 3) * 2 end] $$;

-- New wind and a new sway. Within a round the wind only changes a little from p_before.
create or replace function private.archery_air(p_rules jsonb, p_before jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare v_most int := case when p_rules ->> 'range' = 'long' then 32 else 50 end; w int;
begin
  w := case when p_before is null then floor(random() * (v_most * 2 + 1))::int - v_most
    else least(greatest((p_before ->> 'w')::int + floor(random() * 13)::int - 6, -v_most), v_most) end;
  return jsonb_build_object('seed', 1 + floor(random() * 2147483000)::bigint, 'w', w, 'wy', floor(random() * 21)::int - 10);
end;
$$;

-- A height from -1 to 1 for a step of a wave of the sway.
create or replace function private.archery_height(p_seed bigint, p_line int, p_step int)
returns float8 language sql immutable set search_path = '' as $$
  select (((((p_seed % 2147483646 + p_line * 7919::bigint + p_step * 104729::bigint) % 2147483646 + 1)
    * 48271 % 2147483647) * 48271 % 2147483647) * 48271 % 2147483647 % 20001)::float8 / 10000 - 1 $$;

create or replace function private.archery_wave(p_seed bigint, p_line int, p_ms int, p_period int)
returns float8 language plpgsql immutable set search_path = '' as $$
declare v_step int := p_ms / p_period; t float8; a float8; b float8;
begin
  t := (p_ms - v_step * p_period)::float8 / p_period;
  a := private.archery_height(p_seed, p_line, v_step);
  b := private.archery_height(p_seed, p_line, v_step + 1);
  return a + (b - a) * (t * t * (3 - 2 * t));
end;
$$;

-- How far the hands have moved p_ms after the draw began, in millionths of the distance. p_axis: 0 right, 1 up.
create or replace function private.archery_sway(p_seed bigint, p_axis int, p_ms int)
returns bigint language plpgsql immutable set search_path = '' as $$
declare v_much float8;
begin
  v_much := case when p_ms < 900 then 2600 - 1300 * (p_ms::float8 / 900) when p_ms < 3600 then 1300
    else 1300 + 3200 * ((p_ms - 3600)::float8 / 5400) end;
  return floor((private.archery_wave(p_seed, p_axis * 2 + 1, p_ms, 1050) * '.82'::float8
    + private.archery_wave(p_seed, p_axis * 2 + 2, p_ms, 310) * '.18'::float8) * v_much + '.5'::float8);
end;
$$;

-- Whether p_shot is something that can be done with the bow.
create or replace function private.archery_possible(p_shot jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_shot) = 'object' and (select bool_and(coalesce(case when jsonb_typeof(p_shot -> k) = 'number'
      then (p_shot ->> k)::numeric = trunc((p_shot ->> k)::numeric) and abs((p_shot ->> k)::numeric) <= 60000 end, false))
    from unnest(array['x', 'y', 't', 'pull']) k), false)
    and (p_shot ->> 't')::numeric between 0 and 9000 and (p_shot ->> 'pull')::numeric between 350 and 1000 $$;

-- The way of an arrow. Returns {x, z} in tenths of a millimetre from the middle of the face, or {} when it fell short,
-- and time in hundredths of a second.
create or replace function private.archery_flight(p_shot jsonb, p_distance int, p_air jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_seed bigint := (p_air ->> 'seed')::bigint; v_held int := (p_shot ->> 't')::int;
  v_lift int; slope_x float8; slope_z float8; speed float8; ahead float8;
  x float8 := 0; y float8 := 0; z float8 := '1.62'::float8 - '.12'::float8;
  vx float8; vy float8; vz float8; wx float8 := (p_air ->> 'w')::float8 / 10; wy float8 := (p_air ->> 'wy')::float8 / 10;
  ax float8; ay float8; drag float8; nx float8; ny float8; nz float8; part float8; n int := 0;
  step constant float8 := 1::float8 / 250; c_drag constant float8 := '.0022'; c_gravity constant float8 := '9.81';
  c_middle constant float8 := '1.3';
begin
  -- How much the bow points over the eye's line at this distance, in millionths.
  v_lift := case p_distance when 10 then 27149 when 15 then 30719 when 20 then 36411 when 25 then 43029 when 30 then 50179
    when 35 then 57694 when 40 then 65496 when 50 then 81814 when 60 then 98992 when 70 then 117017 when 80 then 135928
    when 90 then 155800 end;
  slope_x := ((p_shot ->> 'x')::bigint + private.archery_sway(v_seed, 0, v_held))::float8 / 1000000;
  slope_z := ((p_shot ->> 'y')::bigint + private.archery_sway(v_seed, 1, v_held) + v_lift)::float8 / 1000000
    + (c_middle - '1.62'::float8) / p_distance;
  speed := 18 + 40 * ((p_shot ->> 'pull')::float8 / 1000);
  ahead := speed / sqrt(1 + slope_x * slope_x + slope_z * slope_z);
  vx := ahead * slope_x; vy := ahead; vz := ahead * slope_z;
  loop
    n := n + 1;
    ax := vx - wx; ay := vy - wy;
    drag := c_drag * sqrt(ax * ax + ay * ay + vz * vz);
    vx := vx - drag * ax * step;
    vy := vy - drag * ay * step;
    vz := vz - (drag * vz + c_gravity) * step;
    nx := x + vx * step; ny := y + vy * step; nz := z + vz * step;
    if ny >= p_distance then
      part := (p_distance - y) / (ny - y);
      x := x + (nx - x) * part;
      z := z + (nz - z) * part;
      return jsonb_build_object('x', floor(x * 10000 + '.5'::float8)::bigint,
        'z', floor((z - c_middle) * 10000 + '.5'::float8)::bigint, 'time', n * 2 / 5);
    end if;
    x := nx; y := ny; z := nz;
    if z <= 0 then return jsonb_build_object('time', n * 2 / 5); end if;
  end loop;
end;
$$;

-- How far {x, z} is from the middle, in tenths of a millimetre.
create or replace function private.archery_off(p_arrow jsonb)
returns float8 language sql immutable set search_path = '' as $$
  select sqrt(((p_arrow ->> 'x')::bigint * (p_arrow ->> 'x')::bigint + (p_arrow ->> 'z')::bigint * (p_arrow ->> 'z')::bigint)::float8) $$;

-- The points at a distance, and whether it is in the small ring in the ten. An arrow that touches the line has the
-- better ring: it is 5.4 mm thick.
create or replace function private.archery_points(p_arrow jsonb, p_distance int)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_off float8 := private.archery_off(p_arrow) - 27; v_ring float8; v_rings float8;
begin
  if v_off is null then return '{"p": 0, "i": false}'; end if;
  v_ring := case when p_distance < 40 then '.03'::float8 else '.061'::float8 end * 10000;
  v_rings := ceil(v_off / v_ring);
  return jsonb_build_object('p', case when v_off <= 0 then 10 when v_rings > 10 then 0 else 11 - v_rings::int end,
    'i', v_off <= v_ring / 2);
end;
$$;

-- ---------- a game ----------
-- The first one shoots in the first game, the next one in the next, and so on.
create or replace function private.archery_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_seats int[];
begin
  if new.game <> 'archery' then return new; end if;
  new.max_players := least(greatest(new.max_players, 2), 4);
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select array_agg(seat::int order by seat) into v_seats from public.room_players where room_id = new.id;
    if coalesce(cardinality(v_seats), 0) not between 2 and 4 then raise exception 'Archery is for 2 to 4 players'; end if;
    new.turn_seat := v_seats[(new.round - 1) % cardinality(v_seats) + 1];
    new.state := jsonb_build_object('r', 1, 'a', 1, 'f', new.turn_seat) || private.archery_air(new.rules, null);
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_archery on public.game_rooms;
-- By its name it runs before game_rooms_turn_deadline, which needs the turn.
create trigger game_rooms_archery before insert or update on public.game_rooms
  for each row execute function private.archery_room();

-- Everyone watches an arrow fly and land before the next one's time starts.
create or replace function private.archery_wait()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.game = 'archery' and new.status = 'playing' and new.turn_deadline is not null and new.state ? 'wait'
     and (new.state is distinct from old.state or new.turn_seat is distinct from old.turn_seat) then
    new.turn_deadline := new.turn_deadline + make_interval(secs => (new.state ->> 'wait')::int);
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_wait_archery on public.game_rooms;
create trigger game_rooms_wait_archery before update on public.game_rooms
  for each row execute function private.archery_wait();

-- How many of the arrows that count now a player has shot.
create or replace function private.archery_shot(p_state jsonb, p_round int, p_deciding boolean)
returns int language sql immutable set search_path = '' as $$
  select count(*)::int from jsonb_array_elements(coalesce(p_state -> 'results', '[]'::jsonb)) a
  where case when p_deciding then a ? 'so' else not a ? 'so' and (a ->> 'r')::int = p_round end $$;

-- Who shoots next, and at what, once the seat p_from is done. p_air is for the next arrow, if it is a new one. Returns what
-- room.state keeps of it, or null when the game is over.
create or replace function private.archery_next(p_room uuid, p_from int, p_air jsonb, p_wait int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; s jsonb; v_seats int[]; v_here int[]; v_next int; v_best float8; v_win int; v_so boolean;
  v_state jsonb; v_over boolean := false;
begin
  select * into r from public.game_rooms where id = p_room;
  s := (r.state - 'wait') || jsonb_build_object('wait', p_wait);
  v_so := r.state ? 'so';
  select array_agg(seat::int order by seat) into v_seats from public.room_players where room_id = p_room;
  select array_agg(x order by x) into v_here from unnest(v_seats) x where not v_so or r.state -> 'so' @> to_jsonb(x);
  p_air := coalesce(p_air, jsonb_build_object('seed', s -> 'seed', 'w', s -> 'w', 'wy', s -> 'wy'));

  -- Whoever comes after the last one and hasn't shot this arrow yet. The last one left of equals has won.
  select p.seat into v_next from public.room_players p where p.room_id = p_room and p.seat = any (v_here)
    and private.archery_shot(p.state, (s ->> 'r')::int, v_so) < (s ->> 'a')::int and not (v_so and cardinality(v_here) < 2)
  order by p.seat <= p_from, p.seat limit 1;
  if v_next is not null then v_state := s;
  elsif v_so then
    if coalesce(cardinality(v_here), 0) <= 1 then
      v_over := true; v_win := v_here[1];
    else
      select min(coalesce(private.archery_off(p.state -> 'results' -> -1), 'infinity')) into v_best
      from public.room_players p where p.room_id = p_room and p.seat = any (v_here);
      select case when count(*) = 1 then min(p.seat) end into v_win from public.room_players p
      where p.room_id = p_room and p.seat = any (v_here) and v_best < 'infinity'
        and private.archery_off(p.state -> 'results' -> -1) = v_best;
      if v_win is not null or (s ->> 'a')::int >= 3 then v_over := true;
      else
        v_state := s || p_air || jsonb_build_object('a', (s ->> 'a')::int + 1);
        v_next := private.archery_from(v_here, (s ->> 'f')::int);
      end if;
    end if;
  elsif (s ->> 'a')::int < 3 then
    v_state := s || p_air || jsonb_build_object('a', (s ->> 'a')::int + 1);
    v_next := private.archery_from(v_here, (s ->> 'f')::int);
  elsif (s ->> 'r')::int < (r.rules ->> 'rounds')::int then
    -- Everyone begins a round in turn.
    v_next := private.archery_from(v_seats, (s ->> 'f')::int + 1);
    v_state := s || p_air || jsonb_build_object('r', (s ->> 'r')::int + 1, 'a', 1, 'f', v_next);
  else
    select array_agg(p.seat::int order by p.seat) into v_here from public.room_players p
    where p.room_id = p_room and p.score = (select max(score) from public.room_players where room_id = p_room);
    if cardinality(v_here) < 2 then v_over := true;
    else
      v_state := s || p_air || jsonb_build_object('a', 1, 'so', v_here);
      v_next := private.archery_from(v_here, (s ->> 'f')::int);
    end if;
  end if;

  if not v_over then
    update public.game_rooms set turn_seat = v_next, state = v_state, updated_at = now() where id = p_room;
    return v_state;
  end if;
  -- The places: by points, and whoever was closest goes before the others that were level in the first one.
  update public.room_players p set state = p.state || jsonb_build_object('place', case when x.k = 1 and p.seat <> v_win then 2 else x.k end)
  from (select seat, rank() over (order by score desc) as k from public.room_players where room_id = p_room) x
  where p.room_id = p_room and p.seat = x.seat;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
  return null;
end;
$$;

-- p_seat if it is one of p_seats, or the next one that is.
create or replace function private.archery_from(p_seats int[], p_seat int)
returns int language sql immutable set search_path = '' as $$
  select x from unnest(p_seats) x order by x < p_seat, x limit 1 $$;

-- An arrow of p_uid, or a lost one when p_shot is null. Who calls it has locked the room and checked that the game runs.
create or replace function private.archery_shoot_for(p_room uuid, p_uid uuid, p_shot jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; v_d int; v_land jsonb; v_arrow jsonb; v_air jsonb; v_data jsonb; v_event bigint;
  v_after jsonb; v_so boolean; v_mv jsonb;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if p_shot is not null then
    if not private.archery_possible(p_shot) then raise exception 'That shot isn''t possible'; end if;
    v_mv := jsonb_build_object('x', (p_shot ->> 'x')::int, 'y', (p_shot ->> 'y')::int, 't', (p_shot ->> 't')::int, 'pull', (p_shot ->> 'pull')::int);
  end if;
  v_so := r.state ? 'so';
  v_d := private.archery_distance(r.rules, (r.state ->> 'r')::int);
  v_land := case when v_mv is null then '{}'::jsonb else private.archery_flight(v_mv, v_d, r.state) end;
  v_arrow := jsonb_build_object('r', (r.state ->> 'r')::int, 'd', v_d, 'x', v_land -> 'x', 'z', v_land -> 'z', 'auto', p_auto)
    || private.archery_points(v_land, v_d) || case when v_so then '{"so": true}'::jsonb else '{}'::jsonb end;
  v_air := private.archery_air(r.rules, case when v_so or (r.state ->> 'a')::int < 3 then r.state end);
  update public.room_players set score = score + case when v_so then 0 else (v_arrow ->> 'p')::int end,
    state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}', coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(v_arrow))
  where room_id = p_room and user_id = p_uid;
  v_data := v_arrow || jsonb_build_object('mv', v_mv, 'seed', r.state -> 'seed', 'w', r.state -> 'w', 'wy', r.state -> 'wy',
    'n', r.state -> 'a', 'name', p.name);
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', v_data) returning id into v_event;
  -- The flight, and a look at where it landed.
  v_after := coalesce(private.archery_next(p_room, p.seat, v_air, case when v_mv is null then 1 else 3 + (v_land ->> 'time')::int / 100 end),
    r.state);
  v_data := v_data || jsonb_build_object('next', jsonb_build_object('seed', v_after -> 'seed', 'w', v_after -> 'w', 'wy', v_after -> 'wy'),
    'r2', v_after -> 'r', 'a2', v_after -> 'a', 'f2', v_after -> 'f');
  update public.room_events set data = v_data where id = v_event;
  return v_data || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', p_uid);
end;
$$;

-- How the computer shoots: it knows the wind and its own hands, and is mostly off by 2.5 rings, as the medium one in the app.
create or replace function private.archery_bot_shot(r public.game_rooms)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare v_d int := private.archery_distance(r.rules, (r.state ->> 'r')::int); v_plain jsonb; v_shot jsonb; v_ring float8; v_bell float8; k text;
begin
  v_ring := case when v_d < 40 then 300 else 610 end;
  v_shot := jsonb_build_object('x', 0, 'y', 0, 't', 1400 + floor(random() * 1900)::int, 'pull', 1000);
  v_plain := private.archery_flight(v_shot, v_d, r.state);
  foreach k in array array['x', 'z'] loop
    select (sum(random()) - 6) * .72 into v_bell from generate_series(1, 12);
    v_shot := jsonb_set(v_shot, array[case k when 'x' then 'x' else 'y' end], to_jsonb(least(greatest(
      round((v_bell * 2.5 * v_ring - coalesce((v_plain ->> k)::int, 0)) * 100 / v_d)::int, -60000), 60000)));
  end loop;
  return v_shot;
end;
$$;

-- An arrow by who is signed in. It lives here, out of reach of the API, so that what the API calls needs no more rights
-- than its caller has.
create or replace function private.archery_shoot_mine(p_room uuid, p_shot jsonb, p_seen bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'archery' then raise exception 'Room not found'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  if p_shot is null or not private.archery_possible(p_shot) then raise exception 'That shot isn''t possible'; end if;
  return private.archery_shoot_for(p_room, v_uid, p_shot, false);
end;
$$;

-- p_shot is {x, y: where the ring is from the middle, in millionths of the distance, t: milliseconds from the start of
-- the draw, pull: how far the string is drawn, in thousandths}. With p_seen, the newest arrow this copy shows, a shot on
-- top of one it hasn't shown yet is refused.
create or replace function public.archery_shoot(p_room uuid, p_shot jsonb, p_seen bigint default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.archery_shoot_mine(p_room, p_shot, p_seen) $$;

-- ---------- where every game is named ----------
-- The same functions as in 0095 (quick_match: 0094), with archery added.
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
  if r.game = 'archery' then
    select user_id into v_uid from public.room_players where room_id = p_room and seat = r.turn_seat;
    -- The host skipped someone who is away: that arrow is lost. Otherwise whoever had the turn has left.
    if v_uid is not null then perform private.archery_shoot_for(p_room, v_uid, null, true);
    else perform private.archery_next(p_room, r.turn_seat, null, 0); end if;
    return;
  end if;
  if r.game = 'ludo' then perform private.ludo_next_turn(p_room); return; end if;
  if private.is_card_game(r.game) then
    -- The host skipped someone who is away: their card is played for them. Otherwise whoever had the turn has left.
    if r.status = 'playing' and (select e.kind from public.room_events e where e.room_id = p_room order by e.id desc limit 1) = 'skip' then
      perform private.card_do(p_room, r.turn_seat, private.card_choice(p_room, r.turn_seat, true), true);
    else
      perform private.card_go(p_room);
    end if;
    return;
  end if;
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
    if private.is_card_game(r.game) then return private.card_do(p_room, p.seat, private.card_choice(p_room, p.seat, false), false); end if;
    if r.game = 'archery' then return private.archery_shoot_for(p_room, p.user_id, private.archery_bot_shot(r), false); end if;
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
  if private.is_card_game(r.game) then return private.card_do(p_room, p.seat, private.card_choice(p_room, p.seat, true), true); end if;
  if r.game = 'archery' then return private.archery_shoot_for(p_room, p.user_id, null, true); end if;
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
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom', 'ludo', 'tic_tac_toe', 'archery') then raise exception 'Unknown game'; end if;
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
    perform private.push(array[v_uid], 'Your turn', case when new.game = 'tic_tac_toe' then 'Place your mark in ' when private.is_card_game(new.game) then 'Play your cards in ' when new.game = 'archery' then 'Shoot your arrow in ' else 'Roll the dice in ' end || new.name, '#/room/' || new.code, 'turn:' || new.id, interval '2 minutes');
  end if;
  return new;
end;
$function$;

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
    case when r.game in ('snakes', 'ludo', 'bluff', 'archery') then coalesce((pl.state ->> 'place')::int, 1000) end, pl.score desc) as rk,
    r.game = 'tic_tac_toe' and pl.score = 1 and not bool_or(pl.forfeit) over () as drawn from public.room_players pl where pl.room_id = p_room) p;
end;
$function$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname like 'archery\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
revoke all on function public.archery_shoot(uuid, jsonb, bigint) from public, anon;
grant execute on function public.archery_shoot(uuid, jsonb, bigint), private.archery_shoot_mine(uuid, jsonb, bigint)
  to authenticated, service_role;
notify pgrst, 'reload schema';
