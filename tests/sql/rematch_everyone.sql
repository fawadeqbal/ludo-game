-- A rematch starts only when every player has said yes (0069), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/rematch_everyone.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false)::text is not null $$;
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); rid uuid; r text; st text; begin
  insert into auth.users (id) values (a), (b);
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind, stake, status, round)
  values ('RMTST1', 'double_six', 'Quick match', a, private.clean_rules('double_six','{}'::jsonb), 2, 'quick', 0, 'finished', 1) returning id into rid;
  insert into public.room_players (room_id, user_id, name, seat) values (rid, a, 'A', 0), (rid, b, 'B', 1);
  perform pg_temp.as_user(a::text);
  r := public.room_rematch(rid); select status into st from public.game_rooms where id = rid;
  if r <> 'asked' or st <> 'finished' then raise exception 'host press alone started it: % %', r, st; end if;
  perform pg_temp.as_user(b::text);
  r := public.room_rematch(rid); select status into st from public.game_rooms where id = rid;
  if r <> 'started' or st <> 'playing' then raise exception 'both yes did not start: % %', r, st; end if;
  raise notice 'rematch everyone: ok';
end $$;
