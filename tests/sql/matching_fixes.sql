-- Quick match finds long searches and players who search together (0072), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/matching_fixes.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
create or replace function pg_temp.as_user(c uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false)::text is not null $$;
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); ca text; cb text; cc text; begin
  insert into auth.users (id) values (a), (b), (c);
  perform private.ensure_progress(a); perform private.ensure_progress(b); perform private.ensure_progress(c);
  update public.player_progress set coins = 1000 where user_id in (a, b, c);
  perform pg_temp.as_user(a); ca := public.quick_match('kat', false, 100);
  -- A closed the app a minute ago: no "still here", so B is not put with an empty chair.
  update public.game_rooms set updated_at = now() - interval '60 seconds' where code = ca;
  perform pg_temp.as_user(b); cb := public.quick_match('kat', false, 100);
  if cb = ca then raise exception 'matched with a table nobody is at'; end if;
  -- A is still searching after 5 minutes and says so: C meets A, the longest wait first.
  update public.game_rooms set created_at = now() - interval '5 minutes' where code = ca;
  perform pg_temp.as_user(a); if not public.quick_alive((select id from public.game_rooms where code = ca)) then raise exception 'still here refused'; end if;
  perform pg_temp.as_user(c); cc := public.quick_match('kat', false, 100);
  if cc <> ca or (select status from public.game_rooms where code = ca) <> 'playing' then raise exception 'a 5-minute search was not found: % %', cc, ca; end if;
  perform pg_temp.as_user(a); if public.quick_alive((select id from public.game_rooms where code = ca)) then raise exception 'still here on a game that started'; end if;
  raise notice 'matching fixes: ok';
end $$;
