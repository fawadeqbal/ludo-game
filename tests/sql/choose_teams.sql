-- Choosing teams in a 4-player Carrom room (0075), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/choose_teams.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
create or replace function pg_temp.as_user(c uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.seats(r uuid) returns text language sql as $$
  select string_agg(name || seat, ' ' order by seat) from public.room_players where room_id = r $$;
create or replace function pg_temp.fails(q text, want text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'should have failed: %', q;
exception when others then
  if sqlerrm not like want then raise exception 'wanted "%", got "%"', want, sqlerrm; end if;
end $$;
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); d uuid := gen_random_uuid(); e uuid := gen_random_uuid();
  v_code text; rid uuid; g public.game_rooms; begin
  insert into auth.users (id, raw_user_meta_data) values (a, '{"name":"a"}'), (b, '{"name":"b"}'), (c, '{"name":"c"}'), (d, '{"name":"d"}'), (e, '{"name":"e"}');

  perform pg_temp.as_user(a); v_code := public.room_create('carrom', 'Doubles', '{"players":4,"to":0,"timer":0}');
  select id into rid from public.game_rooms where code = v_code;
  perform pg_temp.as_user(b); perform public.room_join(v_code);
  if pg_temp.seats(rid) <> 'a0 b1' then raise exception 'joining: %', pg_temp.seats(rid); end if;

  -- A player moves to a free place, and the next one to join fills the gap.
  perform public.room_take_seat(rid, 2);
  if pg_temp.seats(rid) <> 'a0 b2' then raise exception 'moving: %', pg_temp.seats(rid); end if;
  perform pg_temp.as_user(c); perform public.room_join(v_code);
  perform pg_temp.as_user(d); perform public.room_join(v_code);
  if pg_temp.seats(rid) <> 'a0 c1 b2 d3' then raise exception 'filling the gaps: %', pg_temp.seats(rid); end if;

  -- Only the host moves others or swaps.
  perform pg_temp.fails(format('select public.room_take_seat(%L, 0)', rid), 'That place is taken%');
  perform pg_temp.fails(format('select public.room_take_seat(%L, 0, %L)', rid, b), 'Only the host can move%');
  perform pg_temp.fails(format('select public.room_shuffle_teams(%L)', rid), 'Only the host can do that');
  perform pg_temp.fails(format('select public.room_take_seat(%L, 4)', rid), 'Choose a place%');
  perform pg_temp.as_user(e); perform pg_temp.fails(format('select public.room_take_seat(%L, 1)', rid), 'You are not in this room');
  perform pg_temp.as_user(a); perform public.room_take_seat(rid, 2, d);
  if pg_temp.seats(rid) <> 'a0 c1 d2 b3' then raise exception 'swapping: %', pg_temp.seats(rid); end if;

  -- The game uses the teams that were chosen: a and d against c and b.
  perform public.room_start(rid);
  select * into g from public.game_rooms where id = rid;
  if (g.state -> 'tm') <> '{"0":0,"1":1,"2":0,"3":1}'::jsonb then raise exception 'teams in the game: %', g.state -> 'tm'; end if;
  perform pg_temp.fails(format('select public.room_take_seat(%L, 1, %L)', rid, d), 'Choose teams in the lobby%');
  raise notice 'choose teams: moving, swapping and starting: ok';

  -- Shuffling keeps everyone on places 0 to 3.
  update public.game_rooms set status = 'lobby' where id = rid;
  perform public.room_shuffle_teams(rid);
  if (select array_agg(seat order by seat) from public.room_players where room_id = rid) <> array[0, 1, 2, 3]::smallint[] then raise exception 'shuffle: %', pg_temp.seats(rid); end if;

  -- Seats with gaps from before are closed up in the same order, so nobody changes team by surprise.
  update public.room_players set seat = seat + 1000 where room_id = rid;
  update public.room_players p set seat = v.s from (values (a, 0), (b, 2), (c, 5), (d, 7)) v(u, s) where p.room_id = rid and p.user_id = v.u;
  perform public.room_take_seat(rid, 0, a);
  if pg_temp.seats(rid) <> 'a0 b1 c2 d3' then raise exception 'closing up: %', pg_temp.seats(rid); end if;
  raise notice 'choose teams: shuffle and old seats: ok';

  -- Other rooms are untouched.
  v_code := public.room_create('carrom', 'Singles', '{"players":2,"to":0,"timer":0}'); select id into rid from public.game_rooms where code = v_code;
  perform pg_temp.fails(format('select public.room_take_seat(%L, 1)', rid), 'Teams are for%');
  v_code := public.room_create('double_six', 'Dice', '{}'); select id into rid from public.game_rooms where code = v_code;
  update public.room_players set seat = 3 where room_id = rid;
  perform pg_temp.as_user(b); perform public.room_join(v_code);
  if pg_temp.seats(rid) <> 'a3 b4' then raise exception 'other games seat as before: %', pg_temp.seats(rid); end if;
  raise notice 'choose teams: other rooms as before: ok';
end $$;
