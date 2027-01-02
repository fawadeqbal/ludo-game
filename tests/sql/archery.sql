-- Archery online (0096), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/archery.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "archery: ok". Whole games are checked against the app's
-- engine by the contract tests of game-night-app, and the flights below stand in its archery_flight_test.dart too.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000096' || c)::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.room(p_who text[], p_rules jsonb default '{"timer": 0}', p_stake bigint default 0) returns uuid language plpgsql as $$
declare v_code text; v_id uuid; c text;
begin
  perform pg_temp.as_user(p_who[1]);
  v_code := public.room_create('archery', 'Range', p_rules);
  select id into v_id from public.game_rooms where code = v_code;
  if p_stake > 0 then perform public.room_set_stake(v_id, p_stake); end if;
  foreach c in array p_who[2:] loop perform pg_temp.as_user(c); perform public.room_join(v_code, array['archery']); end loop;
  perform pg_temp.as_user(p_who[1]); perform public.room_start(v_id);
  foreach c in array p_who loop perform pg_temp.as_user(c); perform public.room_loaded(v_id); end loop;
  return v_id;
end $$;
create or replace function pg_temp.g(p_room uuid) returns public.game_rooms language sql as $$ select * from public.game_rooms where id = p_room $$;
create or replace function pg_temp.turn(p_room uuid) returns text language sql as $$
  select right(p.user_id::text, 1) from public.room_players p join public.game_rooms g on g.id = p.room_id and g.turn_seat = p.seat where g.id = p_room $$;
-- Whoever is on turn shoots, in still air and with the sway of seed 1, so that the same shot always lands the same. The
-- shot is aimed p_off millimetres to the right of the middle.
create or replace function pg_temp.shoot(p_room uuid, p_off int) returns jsonb language plpgsql as $$
declare r public.game_rooms; v_plain jsonb; v_d int; v_shot jsonb := '{"x": 0, "y": 0, "t": 1500, "pull": 1000}'; k text; i int;
begin
  update public.game_rooms set state = state || '{"seed": 1, "w": 0, "wy": 0}' where id = p_room;
  r := pg_temp.g(p_room);
  v_d := private.archery_distance(r.rules, (r.state ->> 'r')::int);
  for i in 1 .. 3 loop
    v_plain := private.archery_flight(v_shot, v_d, r.state);
    v_shot := v_shot || jsonb_build_object('x', (v_shot ->> 'x')::int + round((p_off * 10 - (v_plain ->> 'x')::int) * 100.0 / v_d)::int,
      'y', (v_shot ->> 'y')::int - round((v_plain ->> 'z')::int * 100.0 / v_d)::int);
  end loop;
  perform pg_temp.as_user(pg_temp.turn(p_room));
  return public.archery_shoot(p_room, v_shot);
end $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@archery' from unnest(array['a', 'b', 'c', 'd', 'e']) c on conflict do nothing;

-- The way of an arrow, the same to the last digit as in the app.
do $$
declare x record;
begin
  for x in select * from (values
    (10, 1, 0, 0, '{"x": 0, "y": 0, "t": 1500, "pull": 1000}'::jsonb, '{"x": 72, "z": 29}'),
    (35, 20270102, 50, -10, '{"x": -3000, "y": 1200, "t": 2750, "pull": 1000}', '{"x": 346, "z": 216}'),
    (50, 2147482999, -32, 10, '{"x": 2500, "y": -800, "t": 1180, "pull": 960}', '{"x": -66, "z": -3087}'),
    (90, 987654321, 32, 3, '{"x": -6000, "y": 2100, "t": 8999, "pull": 1000}', '{"x": -9, "z": 640}'),
    -- With the calm hands of 0097.
    (35, 20270102, 30, -10, '{"x": -3000, "y": 1200, "t": 2750, "pull": 1000, "h": 2}', '{"x": -243, "z": 313}'),
    (50, 2147482999, -18, 10, '{"x": 2500, "y": -800, "t": 480, "pull": 1000, "h": 2}', '{"x": 395, "z": -310}'),
    (90, 987654321, 18, 3, '{"x": -6000, "y": 2100, "t": 8999, "pull": 1000, "h": 2}', '{"x": -2389, "z": 1715}'),
    (70, 7, 11, -7, '{"x": 0, "y": 0, "t": 1000, "pull": 350}', '{}')
  ) v (d, seed, w, wy, mv, lands) loop
    perform pg_temp.ok(private.archery_flight(x.mv, x.d, jsonb_build_object('seed', x.seed, 'w', x.w, 'wy', x.wy)) - 'time' = x.lands::jsonb,
      format('the arrow at %s m: %s', x.d, private.archery_flight(x.mv, x.d, jsonb_build_object('seed', x.seed, 'w', x.w, 'wy', x.wy))));
  end loop;
  perform pg_temp.ok(private.archery_points('{"x": 0, "z": 177}', 20) = '{"p": 10, "i": true}', 'the small ring, touched');
  perform pg_temp.ok(private.archery_points('{"x": 0, "z": 178}', 20) = '{"p": 10, "i": false}', 'just outside it');
  perform pg_temp.ok(private.archery_points('{"x": -327, "z": 0}', 20) = '{"p": 10, "i": false}', 'on the line of the ten');
  perform pg_temp.ok(private.archery_points('{"x": -328, "z": 0}', 20) = '{"p": 9, "i": false}', 'the nine');
  perform pg_temp.ok(private.archery_points('{"x": 0, "z": -3027}', 20) = '{"p": 1, "i": false}', 'the last ring');
  perform pg_temp.ok(private.archery_points('{"x": 0, "z": -3028}', 20) = '{"p": 0, "i": false}', 'beside the face');
  perform pg_temp.ok(private.archery_points('{}', 20) = '{"p": 0, "i": false}', 'in the lawn');
  perform pg_temp.ok((select array_agg(private.archery_distance('{"range": "short", "rounds": 3}', n) order by n) from generate_series(1, 3) n) = '{15,25,35}', 'short distances');
  perform pg_temp.ok((select array_agg(private.archery_distance('{"range": "long", "rounds": 3}', n) order by n) from generate_series(1, 3) n) = '{50,70,90}', 'long distances');
  perform pg_temp.ok((select array_agg(private.archery_distance('{"range": "long", "rounds": 6}', n) order by n) from generate_series(1, 6) n) = '{40,50,60,70,80,90}', 'six long distances');
end $$;

-- Rules, and who sees the game.
do $$
begin
  perform pg_temp.ok(private.clean_rules('archery', '{}') = '{"range": "short", "rounds": 3, "timer": 20}', 'rules by default');
  perform pg_temp.ok(private.clean_rules('archery', '{"range": "long", "rounds": 6, "timer": 30}') = '{"range": "long", "rounds": 6, "timer": 30}', 'rules');
  perform pg_temp.ok(pg_temp.err('select private.clean_rules(''archery'', ''{"range": "moon"}'')') like 'Choose the short%', 'a wrong range');
  perform pg_temp.ok(pg_temp.err('select private.clean_rules(''archery'', ''{"rounds": 4}'')') like 'Shoot 3 or 6%', 'wrong rounds');
  perform pg_temp.ok(pg_temp.err('select private.clean_rules(''archery'', ''{"timer": 10}'')') like 'Choose a shot timer%', 'too short a timer');
  perform pg_temp.ok(not private.shows_game('archery', null) and private.shows_game('archery', array['archery']), 'only for apps that know it');
  perform pg_temp.ok(private.game_title('archery') = 'Archery', 'its name');
end $$;

-- Who may shoot, and what.
do $$
declare v uuid := pg_temp.room(array['a', 'b', 'c']); r public.game_rooms; v_ev jsonb; v_seen bigint; s text;
begin
  r := pg_temp.g(v);
  perform pg_temp.ok(r.max_players = 4 and r.turn_seat = 0 and r.state ->> 'r' = '1' and r.state ->> 'a' = '1' and r.state ->> 'f' = '0'
    and (r.state ->> 'w')::int between -30 and 30 and (r.state ->> 'wy')::int between -10 and 10 and (r.state ->> 'seed')::bigint > 0, 'the start: ' || r.state::text);
  perform pg_temp.as_user('b');
  s := format('select public.archery_shoot(%L, ''{"x": 0, "y": 0, "t": 1500, "pull": 1000}'')', v);
  perform pg_temp.ok(pg_temp.err(s) = 'It is not your turn', 'not their turn');
  perform pg_temp.as_user('e');
  perform pg_temp.ok(pg_temp.err(s) = 'You are not in this room', 'a stranger');
  perform pg_temp.as_user('a');
  foreach s in array array['null', '{}', '[]', '5', '{"x": 0, "y": 0, "t": 1500}', '{"x": 0, "y": 0, "t": 9001, "pull": 1000}', '{"x": 0, "y": 0, "t": -1, "pull": 1000}',
      '{"x": 60001, "y": 0, "t": 1500, "pull": 1000}', '{"x": 0.5, "y": 0, "t": 1500, "pull": 1000}', '{"x": "0", "y": 0, "t": 1500, "pull": 1000}',
      '{"x": 0, "y": 0, "t": 1500, "pull": 349}', '{"x": 0, "y": 0, "t": 1500, "pull": 1001}', '{"x": 1e300, "y": 0, "t": 1500, "pull": 1000}',
      '{"x": 0, "y": 0, "t": 1500, "pull": 1000, "h": 3}'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.archery_shoot(%L, %L)', v, s)) = 'That shot isn''t possible', 'refused: ' || s::text);
  end loop;
  perform pg_temp.ok(pg_temp.err(format('select public.archery_shoot(%L, null)', v)) = 'That shot isn''t possible', 'refused: nothing');
  -- What a changed app adds to its shot counts for nothing.
  update public.game_rooms set state = state || '{"seed": 1, "w": 0, "wy": 0}' where id = v;
  v_ev := public.archery_shoot(v, '{"x": 9000, "y": 0, "t": 1500, "pull": 1000, "p": 10, "z": 0, "seed": 4}');
  perform pg_temp.ok((v_ev ->> 'p')::int < 10 and v_ev -> 'mv' = '{"x": 9000, "y": 0, "t": 1500, "pull": 1000}' and v_ev ->> 'seed' = '1', 'a claimed score: ' || v_ev::text);
  perform pg_temp.ok((select score from public.room_players where room_id = v and user_id = pg_temp.id('a')) = (v_ev ->> 'p')::int, 'their score');
  perform pg_temp.ok(pg_temp.turn(v) = 'b' and v_ev -> 'next' = '{"seed": 1, "w": 0, "wy": 0}', 'b has the same air');
  -- A shot by a copy that hasn't shown the last arrow.
  perform pg_temp.as_user('b'); v_seen := (v_ev ->> 'id')::bigint;
  perform pg_temp.ok(pg_temp.err(format('select public.archery_shoot(%L, ''{"x": 0, "y": 0, "t": 1500, "pull": 1000}'', %s)', v, v_seen - 1)) like 'Wait for the last roll%', 'stale');
  perform public.archery_shoot(v, '{"x": 0, "y": 0, "t": 1500, "pull": 1000}', v_seen);
end $$;

-- A whole game of three. Everyone shoots three times at each distance, and another one begins each round.
do $$
declare v uuid := pg_temp.room(array['a', 'b', 'c']); v_ev jsonb; v_order text := ''; k int; c text; r public.game_rooms; v_res record;
begin
  for k in 1 .. 27 loop
    c := pg_temp.turn(v); v_order := v_order || c;
    v_ev := pg_temp.shoot(v, case c when 'a' then 0 when 'b' then 75 else 400 end);
    perform pg_temp.ok((v_ev ->> 'p')::int = case c when 'a' then 10 when 'b' then 8 else 0 end, 'the points of ' || c || ': ' || v_ev::text);
  end loop;
  perform pg_temp.ok(v_order = repeat('abc', 3) || repeat('bca', 3) || repeat('cab', 3), 'in turn: ' || v_order);
  r := pg_temp.g(v);
  perform pg_temp.ok(r.status = 'finished' and r.turn_seat is null and r.state = '{}', 'over');
  perform pg_temp.ok((select string_agg(right(user_id::text, 1) || score || ':' || (state ->> 'place') || ':' || jsonb_array_length(state -> 'results'), ' ' order by seat)
    from public.room_players where room_id = v) = 'a90:1:9 b72:2:9 c0:3:9', 'scores and places');
  select * into v_res from public.game_results where room_id = v;
  perform pg_temp.ok(v_res.top_score = 90 and cardinality(v_res.winner_names) = 1 and (select string_agg(e ->> 'rank', '' order by (e ->> 'seat')::int)
    from jsonb_array_elements(v_res.players) e) = '123', 'the result kept');
  -- The next game begins with b.
  perform pg_temp.as_user('a');
  perform public.room_start(v);
  perform pg_temp.ok(pg_temp.turn(v) = 'b' and (pg_temp.g(v)).state ->> 'f' = '1', 'b begins the next game: ' || coalesce(pg_temp.turn(v), 'nobody'));
end $$;

-- Equals shoot one more each, the closest wins, and the points stay.
do $$
declare v uuid := pg_temp.room(array['a', 'b', 'c']); v_ev jsonb; k int; c text; r public.game_rooms;
begin
  for k in 1 .. 27 loop v_ev := pg_temp.shoot(v, case when pg_temp.turn(v) = 'c' then 400 else 0 end); end loop;
  r := pg_temp.g(v);
  perform pg_temp.ok(r.status = 'playing' and r.state -> 'so' = '[0, 1]' and r.state ->> 'a' = '1' and r.state ->> 'r' = '3', 'a try between equals: ' || r.state::text);
  -- As close as each other: once more.
  v_ev := pg_temp.shoot(v, 50); v_ev := pg_temp.shoot(v, 50);
  r := pg_temp.g(v);
  perform pg_temp.ok(r.status = 'playing' and r.state ->> 'a' = '2' and v_ev ->> 'so' = 'true', 'level again: ' || r.state::text);
  c := pg_temp.turn(v);
  v_ev := pg_temp.shoot(v, 60); v_ev := pg_temp.shoot(v, 20);
  perform pg_temp.ok((pg_temp.g(v)).status = 'finished', 'decided');
  perform pg_temp.ok((select string_agg(right(user_id::text, 1) || score || ':' || (state ->> 'place'), ' ' order by seat) from public.room_players where room_id = v)
    = case c when 'a' then 'a90:2 b90:1 c0:3' else 'a90:1 b90:2 c0:3' end, 'the closest wins');
end $$;

-- Three tries that are as close: they share the first place, and the pot.
do $$
declare v uuid; v_ev jsonb; k int; v_was bigint[]; v_is bigint[];
begin
  insert into public.player_progress (user_id, coins) select pg_temp.id(c), 1000000 from unnest(array['a', 'b']) c on conflict (user_id) do update set coins = 1000000;
  v := pg_temp.room(array['a', 'b'], '{"timer": 0, "range": "long"}', (select min(coins) from public.table_looks where coins > 0));
  select array_agg(coins order by user_id) into v_was from public.player_progress where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  for k in 1 .. 24 loop v_ev := pg_temp.shoot(v, 0); end loop;
  perform pg_temp.ok((pg_temp.g(v)).status = 'finished', 'over after three tries');
  perform pg_temp.ok((select string_agg(state ->> 'place', '') from public.room_players where room_id = v) = '11', 'both first');
  select array_agg(coins order by user_id) into v_is from public.player_progress where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  perform pg_temp.ok(v_is[1] - v_was[1] = v_is[2] - v_was[2] and v_is[1] > v_was[1], format('the pot is shared: %s %s', v_was, v_is));
  -- And a winner gets all of it.
  v := pg_temp.room(array['a', 'b'], '{"timer": 0, "range": "long"}', (select min(coins) from public.table_looks where coins > 0));
  select array_agg(coins order by user_id) into v_was from public.player_progress where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  for k in 1 .. 18 loop v_ev := pg_temp.shoot(v, case when pg_temp.turn(v) = 'a' then 0 else 200 end); end loop;
  select array_agg(coins order by user_id) into v_is from public.player_progress where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  perform pg_temp.ok((pg_temp.g(v)).pot = 0 or v_is[1] - v_was[1] > v_is[2] - v_was[2], 'the winner gets the pot');
end $$;

-- Someone leaves.
do $$
declare v uuid := pg_temp.room(array['a', 'b', 'c', 'd']); v_ev jsonb; r public.game_rooms; k int;
begin
  v_ev := pg_temp.shoot(v, 0);
  perform private.forfeit(v, pg_temp.id('b'), 'left'); -- on turn
  r := pg_temp.g(v);
  perform pg_temp.ok(pg_temp.turn(v) = 'c' and r.state ->> 'a' = '1', 'c goes on');
  perform private.forfeit(v, pg_temp.id('a'), 'left'); -- who began
  perform pg_temp.ok(pg_temp.turn(v) = 'c', 'still c');
  v_ev := pg_temp.shoot(v, 0); v_ev := pg_temp.shoot(v, 0);
  r := pg_temp.g(v);
  perform pg_temp.ok(pg_temp.turn(v) = 'c' and r.state ->> 'a' = '2', 'the second arrow: ' || r.state::text);
  for k in 1 .. 16 loop v_ev := pg_temp.shoot(v, case when pg_temp.turn(v) = 'c' then 0 else 100 end); end loop;
  perform pg_temp.ok((pg_temp.g(v)).status = 'finished', 'over');
  -- The last of the round leaves on their turn, and then the one of two that decide.
  v := pg_temp.room(array['a', 'b', 'c']);
  v_ev := pg_temp.shoot(v, 0); v_ev := pg_temp.shoot(v, 0);
  perform private.forfeit(v, pg_temp.id('c'), 'left');
  perform pg_temp.ok(pg_temp.turn(v) = 'a' and (pg_temp.g(v)).state ->> 'a' = '2', 'the next arrow without c');
  v := pg_temp.room(array['a', 'b', 'c']);
  for k in 1 .. 27 loop v_ev := pg_temp.shoot(v, case when pg_temp.turn(v) = 'c' then 400 else 0 end); end loop;
  v_ev := to_jsonb(pg_temp.turn(v));
  perform private.forfeit(v, pg_temp.id(v_ev #>> '{}'), 'left');
  perform pg_temp.ok((pg_temp.g(v)).status = 'finished' and (select state ->> 'place' from public.room_players where room_id = v and user_id <> pg_temp.id('c')) = '1',
    'the other one of two equals wins');
end $$;

-- Time: an arrow that isn't shot is lost, and the next one's time starts when this one has landed.
do $$
declare v uuid := pg_temp.room(array['a', 'b'], '{"timer": 20}'); r public.game_rooms; v_ev jsonb;
begin
  update public.game_rooms set turn_deadline = now() - interval '1 second' where id = v;
  v_ev := private.auto_roll(v);
  perform pg_temp.ok(v_ev ->> 'auto' = 'true' and v_ev ->> 'p' = '0' and v_ev -> 'mv' = 'null' and v_ev -> 'x' = 'null', 'a lost arrow: ' || v_ev::text);
  r := pg_temp.g(v);
  perform pg_temp.ok(pg_temp.turn(v) = 'b' and r.turn_deadline = now() + interval '23 seconds', 'b has the turn ' || (r.turn_deadline - now()));
  v_ev := pg_temp.shoot(v, 0);
  r := pg_temp.g(v);
  perform pg_temp.ok(r.turn_deadline between now() + interval '25 seconds' and now() + interval '27 seconds', 'after the flight: ' || (r.turn_deadline - now()));
end $$;

-- The computer.
do $$
declare v uuid := pg_temp.room(array['a', 'b'], '{"timer": 0, "rounds": 6, "range": "long"}'); k int; v_sum numeric := 0; r public.game_rooms; s jsonb;
begin
  for k in 1 .. 200 loop
    r := pg_temp.g(v); r.state := r.state || private.archery_air(r.rules, null) || jsonb_build_object('r', k % 6 + 1);
    s := private.archery_bot_shot(r);
    perform pg_temp.ok(private.archery_possible(s), 'it can be done: ' || s::text);
    v_sum := v_sum + (private.archery_points(private.archery_flight(s, private.archery_distance(r.rules, k % 6 + 1), r.state),
      private.archery_distance(r.rules, k % 6 + 1)) ->> 'p')::int;
  end loop;
  perform pg_temp.ok(v_sum / 200 between 7 and 9.2, 'as good as a fair archer: ' || v_sum / 200);
end $$;

-- A quick match at a coin table.
do $$
declare v_code text; r public.game_rooms; v_table bigint := (select min(coins) from public.table_looks where coins > 0);
begin
  insert into public.player_progress (user_id, coins) select pg_temp.id(c), 1000000 from unnest(array['d', 'e']) c on conflict (user_id) do update set coins = 1000000;
  perform pg_temp.as_user('d'); v_code := public.quick_match('archery', false, v_table);
  perform pg_temp.as_user('e'); perform pg_temp.ok(public.quick_match('archery', false, v_table) = v_code, 'the same table');
  select * into r from public.game_rooms where code = v_code;
  perform pg_temp.ok(r.status = 'playing' and r.max_players = 2 and r.rules = '{"range": "short", "rounds": 3, "timer": 20}' and r.state ? 'seed', 'two strangers');
end $$;

-- What the API can reach.
do $$
declare v_fn text;
begin
  select string_agg(p.proname, ' ' order by p.proname) into v_fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname like 'archery%' and has_function_privilege('authenticated', p.oid, 'execute');
  perform pg_temp.ok(v_fn = 'archery_shoot_mine', 'only its own shot: ' || coalesce(v_fn, 'nothing'));
  perform pg_temp.ok(not has_function_privilege('anon', 'public.archery_shoot(uuid, jsonb, bigint)', 'execute'), 'not without signing in');
end $$;
select 'archery: ok';
