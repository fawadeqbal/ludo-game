-- Public and invite-only tournaments (0061), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/public_tournaments.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "public tournaments: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000030' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000030' || c)::uuid, c || '@pt' from unnest(array['a', 'b', 'c']) c on conflict do nothing;
do $$
declare v_code text; v_id uuid; v jsonb; v_e text;
begin
  perform pg_temp.as_user('a');
  v_code := public.tournament_create('Open Cup', 'snakes', '{}'::jsonb, 4);
  select id into v_id from public.tournaments where code = v_code;
  perform pg_temp.ok(not (select is_public from public.tournaments where id = v_id), 'new tournaments are invite only');
  perform pg_temp.as_user('b');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.public_tournaments()) e where e ->> 'code' = v_code), 'invite-only is not listed');
  v_e := pg_temp.err(format('select public.tournament_set_public(%L, true)', v_id));
  perform pg_temp.ok(v_e = 'Only the organiser can do that', 'only the organiser: ' || v_e);
  perform pg_temp.as_user('a'); perform public.tournament_set_public(v_id, true);
  perform pg_temp.as_user('b');
  v := (select e from jsonb_array_elements(public.public_tournaments('snakes')) e where e ->> 'code' = v_code);
  perform pg_temp.ok(v is not null and v ->> 'host' is not null and (v ->> 'players')::int = 1 and not (v ->> 'joined')::boolean, 'public is listed: ' || coalesce(v::text, 'missing'));
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.public_tournaments('kat')) e where e ->> 'code' = v_code), 'game filter');
  perform public.tournament_join(v_code);
  v := (select e from jsonb_array_elements(public.public_tournaments()) e where e ->> 'code' = v_code);
  perform pg_temp.ok((v ->> 'joined')::boolean and (v ->> 'players')::int = 2, 'joined flag');
  perform pg_temp.as_user('a'); perform public.tournament_start(v_id);
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.public_tournaments()) e where e ->> 'code' = v_code), 'started tournaments leave the list');
  v_e := pg_temp.err(format('select public.tournament_set_public(%L, false)', v_id));
  perform pg_temp.ok(v_e = 'This can only change before the draw', 'locked after the draw: ' || v_e);
  raise notice 'public tournaments: ok';
end $$;
