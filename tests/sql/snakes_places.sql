-- Snakes with 3 or more players plays on after the first player reaches 100 (0058), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/snakes_places.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "snakes places: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
-- A started Snakes room with n players (a, b, c...). "Any roll" finishes, so a pawn on 99 always reaches 100.
create or replace function pg_temp.room(n int) returns uuid language plpgsql as $$
declare v_code text; v_rid uuid; i int;
begin
  perform pg_temp.as_user('a');
  v_code := public.room_create('snakes', 'Race test', '{"exact": false, "six": true, "timer": 0}'::jsonb);
  select id into v_rid from public.game_rooms where code = v_code;
  for i in 1 .. n - 1 loop perform pg_temp.as_user(chr(97 + i)); perform public.room_join(v_code); end loop;
  perform pg_temp.as_user('a'); perform public.room_start(v_rid);
  update public.game_rooms set load_until = null where load_until is not null; -- boards loaded (0073)
  return v_rid;
end $$;
-- Rolls for whoever's turn it is until the turn moves on (a 6 rolls again) or the game ends. Returns the last roll.
create or replace function pg_temp.turn(rid uuid) returns jsonb language plpgsql as $$
declare r public.game_rooms; o jsonb;
begin
  loop
    select * into r from public.game_rooms where id = rid;
    o := private.snakes_roll_for(rid, (select user_id from public.room_players where room_id = rid and seat = r.turn_seat), false);
    exit when not (o ->> 'again')::boolean;
  end loop;
  return o;
end $$;
create or replace function pg_temp.at99(rid uuid, s int) returns void language sql as $$
  update public.room_players set state = state || '{"pos": 99}', score = 99 where room_id = rid and seat = s $$;
create or replace function pg_temp.at(rid uuid, s int, n int) returns void language sql as $$
  update public.room_players set state = state || jsonb_build_object('pos', n), score = n where room_id = rid and seat = s $$;

insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || c)::uuid, c || '@x' from unnest(array['a', 'b', 'c', 'd']) c on conflict do nothing;

-- Three players: seat 0 reaches 100 first, the others play on; seat 1 is 2nd and seat 2 is placed 3rd by itself.
select pg_temp.room(3) as rid \gset
select pg_temp.at99(:'rid', 0);
select pg_temp.turn(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'won')::boolean and (:'o'::jsonb ->> 'place')::int = 1 and not (:'o'::jsonb ->> 'end')::boolean, 'seat 0 is 1st and the game goes on');
select pg_temp.ok(status = 'playing' and turn_seat = 1, 'seat 1 plays next') from public.game_rooms where id = :'rid';
select pg_temp.at(:'rid', 1, 3); select pg_temp.at(:'rid', 2, 5);
select pg_temp.turn(:'rid'); select pg_temp.turn(:'rid');
select pg_temp.ok(status = 'playing' and turn_seat = 1, 'the turn skips seat 0, who finished') from public.game_rooms where id = :'rid';
select pg_temp.at99(:'rid', 1);
select pg_temp.turn(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'place')::int = 2 and (:'o'::jsonb ->> 'end')::boolean, 'seat 1 is 2nd and that ends it');
select pg_temp.ok(status = 'finished', 'one player left: the game ends') from public.game_rooms where id = :'rid';
select pg_temp.ok(array_agg((state ->> 'place')::int order by seat) = '{1,2,3}', 'places 1, 2, 3') from public.room_players where room_id = :'rid';
select pg_temp.ok((select array_agg((e ->> 'seat')::int || ':' || (e ->> 'rank')) from jsonb_array_elements(players) e) = '{0:1,1:2,2:3}', 'saved result ranks seat 0, 1, 2 by place')
  from public.game_results where room_id = :'rid';
select pg_temp.ok(array_length(winner_names, 1) = 1, 'one winner') from public.game_results where room_id = :'rid';

-- Two players: unchanged, the first to 100 wins and the game ends.
select pg_temp.room(2) as rid \gset
select pg_temp.at99(:'rid', 0);
select pg_temp.turn(:'rid') as o \gset
select pg_temp.ok((:'o'::jsonb ->> 'place')::int = 1 and (:'o'::jsonb ->> 'end')::boolean, '2 players: first to 100 ends it');
select pg_temp.ok(status = 'finished', '2 players: finished') from public.game_rooms where id = :'rid';
select pg_temp.ok((players -> 0 ->> 'seat')::int = 0 and (players -> 0 ->> 'rank')::int = 1 and (players -> 1 ->> 'rank')::int = 2, '2 players: saved ranks') from public.game_results where room_id = :'rid';

-- Four players, leaving: a finished player who leaves keeps their place; when only one racer is left, it ends.
select pg_temp.room(4) as rid \gset
select pg_temp.at99(:'rid', 0);
select pg_temp.turn(:'rid');
select private.forfeit(:'rid', '00000000-0000-0000-0000-00000000000a', 'left');
select pg_temp.ok(count(*) = 4 and bool_or(seat = 0 and state ->> 'place' = '1' and not forfeit), 'seat 0 left after finishing and keeps 1st') from public.room_players where room_id = :'rid';
select pg_temp.ok(status = 'playing' and turn_seat = 1, 'the race goes on') from public.game_rooms where id = :'rid';
select private.forfeit(:'rid', '00000000-0000-0000-0000-00000000000c', 'left');
select pg_temp.ok(status = 'playing' and turn_seat = 1, 'seat 2 left, two racers still going') from public.game_rooms where id = :'rid';
select private.forfeit(:'rid', '00000000-0000-0000-0000-00000000000d', 'left');
select pg_temp.ok(status = 'finished', 'seat 3 left too: only seat 1 is racing, so the game ends') from public.game_rooms where id = :'rid';
select pg_temp.ok((players -> 0 ->> 'seat')::int = 0 and (players -> 1 ->> 'seat')::int = 1 and (players -> 1 ->> 'rank')::int = 2, 'seat 0 1st, seat 1 2nd') from public.game_results where room_id = :'rid';

select 'snakes places: ok';
