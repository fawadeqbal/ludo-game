-- Double six chase through the real functions on a local Postgres (0057: only the last player stops on passing).
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/double_six_chase.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "double six chase: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
-- One finished roll (a double six chain rolls on until it ends) for whoever's turn it is. Returns the last roll's data.
create or replace function pg_temp.roll(rid uuid) returns jsonb language plpgsql as $$
declare r public.game_rooms; o jsonb;
begin
  loop
    select * into r from public.game_rooms where id = rid;
    o := private.roll_for(rid, (select user_id from public.room_players where room_id = rid and seat = r.turn_seat), false);
    exit when o ->> 'outcome' <> 'again';
  end loop;
  return o;
end $$;
-- A room of double six with n players (a, b, c...), 3 rolls each, started.
create or replace function pg_temp.room(n int) returns uuid language plpgsql as $$
declare v_code text; v_rid uuid; i int;
begin
  perform pg_temp.as_user('a');
  v_code := public.room_create('double_six', 'Chase test', '{"dice": 2, "results": 3, "timer": 0}'::jsonb);
  select id into v_rid from public.game_rooms where code = v_code;
  for i in 1 .. n - 1 loop perform pg_temp.as_user(chr(97 + i)); perform public.room_join(v_code); end loop;
  perform pg_temp.as_user('a'); perform public.room_start(v_rid);
  update public.game_rooms set load_until = null where load_until is not null; -- boards loaded (0073)
  return v_rid;
end $$;

insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || c)::uuid, c || '@x' from unnest(array['a', 'b', 'c', 'd']) c on conflict do nothing;

-- Three players. Ali (seat 0) sets the target with all 3 rolls.
select pg_temp.room(3) as rid \gset
select pg_temp.ok(status = 'playing' and turn_seat = 0, '3-player game starts with seat 0') from public.game_rooms where id = :'rid';
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
select pg_temp.ok(turn_seat = 1, 'after 3 rolls seat 1 chases') from public.game_rooms where id = :'rid';
update public.room_players set score = 1 where room_id = :'rid' and seat = 0;   -- a target any roll passes
-- Seat 1 passes on the first roll but is not the last player: they keep rolling.
select pg_temp.roll(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'passed')::boolean and not (:'o'::jsonb ->> 'last')::boolean and (:'o'::jsonb ->> 'left')::int = 2, 'seat 1 passed, not last, 2 rolls left');
select pg_temp.ok(status = 'playing' and turn_seat = 1, 'seat 1 keeps rolling after passing') from public.game_rooms where id = :'rid';
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
select pg_temp.ok(turn_seat = 2 and status = 'playing', 'seat 1 used all 3 rolls, seat 2 chases') from public.game_rooms where id = :'rid';
select pg_temp.ok(jsonb_array_length(state -> 'results') = 3, 'seat 1 has 3 rolls') from public.room_players where room_id = :'rid' and seat = 1;
-- Seat 2 chases the highest so far (seat 1's total, not seat 0's).
select pg_temp.ok(private.chase_target(:'rid', 2::smallint, '{}') = (select score from public.room_players where room_id = :'rid' and seat = 1), 'seat 2 chases seat 1''s total');
update public.room_players set score = (select score from public.room_players where room_id = :'rid' and seat = 1) where room_id = :'rid' and seat = 2;   -- level: any roll passes
select pg_temp.roll(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'passed')::boolean and (:'o'::jsonb ->> 'last')::boolean, 'seat 2 passed as the last player');
select pg_temp.ok(status = 'finished', 'the last player passing ends the game') from public.game_rooms where id = :'rid';
select pg_temp.ok(jsonb_array_length(state -> 'results') = 1, 'seat 2 stopped after 1 roll') from public.room_players where room_id = :'rid' and seat = 2;
select pg_temp.ok((players -> 0 ->> 'seat')::int = 2 and (players -> 0 ->> 'rank')::int = 1 and (players -> 1 ->> 'seat')::int = 1 and (players -> 2 ->> 'seat')::int = 0,
  'saved result ranks seat 2, then seat 1, then seat 0') from public.game_results where room_id = :'rid';

-- Two players: unchanged, the chaser stops the moment they pass.
select pg_temp.room(2) as rid \gset
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
update public.room_players set score = 1 where room_id = :'rid' and seat = 0;
select pg_temp.roll(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'passed')::boolean and (:'o'::jsonb ->> 'last')::boolean, '2 players: chaser is the last player');
select pg_temp.ok(status = 'finished', '2 players: passing ends the game') from public.game_rooms where id = :'rid';

-- Three players, the last one leaves: the middle player is now last and stops on passing.
select pg_temp.room(3) as rid \gset
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
update public.room_players set score = 1 where room_id = :'rid' and seat = 0;
select private.forfeit(:'rid', '00000000-0000-0000-0000-00000000000c', 'left');
select pg_temp.ok(count(*) = 2, 'seat 2 left the game') from public.room_players where room_id = :'rid';
select pg_temp.roll(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'last')::boolean and status = 'finished', 'seat 1 is now last and passing ends it') from public.game_rooms where id = :'rid';

-- Four players: a middle player who passes keeps rolling; a later one who doesn't pass just uses their rolls.
select pg_temp.room(4) as rid \gset
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
update public.room_players set score = 1 where room_id = :'rid' and seat = 0;
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
select pg_temp.ok(turn_seat = 2, '4 players: seat 1 rolled all 3') from public.game_rooms where id = :'rid';
update public.room_players set score = -100 where room_id = :'rid' and seat = 2;   -- can't pass in 3 rolls
select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid'); select pg_temp.roll(:'rid');
select pg_temp.ok(turn_seat = 3 and status = 'playing', '4 players: seat 3 bats last') from public.game_rooms where id = :'rid';

-- Daily challenge "Win a chase on your last roll": only when the last roll is the one that passed the top score.
create or replace function pg_temp.lastroll(p jsonb) returns int language sql as $$
  select private.challenge_step('lastroll', jsonb_populate_record(null::public.game_results, jsonb_build_object('game', 'double_six', 'rules', '{"results": 3}'::jsonb, 'players', p)), p -> 1) $$;
select pg_temp.ok(pg_temp.lastroll('[{"seat": 0, "score": 20, "rank": 2, "results": []}, {"seat": 1, "score": 25, "rank": 1, "results": [{"value": 5}, {"value": 5}, {"value": 15}]}]') = 1, 'passed on the last roll counts');
select pg_temp.ok(pg_temp.lastroll('[{"seat": 0, "score": 20, "rank": 2, "results": []}, {"seat": 1, "score": 25, "rank": 1, "results": [{"value": 21}, {"value": 2}, {"value": 2}]}]') = 0, 'passed early and kept rolling does not count');

select 'double six chase: ok';
