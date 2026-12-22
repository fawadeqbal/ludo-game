-- The phones of the players (0081), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/devices.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "devices: ok". Nothing stays behind.
begin;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000081' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000081' || c)::uuid, c || '@dv' from unnest(array['a', 'b', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000081f'::uuid, id from public.admin_roles where key = 'owner' on conflict do nothing;
do $$
declare v jsonb; e text; a uuid := '00000000-0000-0000-0000-00000000081a'; phone uuid := gen_random_uuid(); n0 int;
  p jsonb := '{"platform": "android", "brand": "samsung", "model": "SM-A546E", "os": "16", "version": "1.4.1", "build": "38", "language": "ur-PK", "zone": "Asia/Karachi", "screen": "1080 × 2340", "memory": 7500, "tablet": false, "emulator": false}';
begin
  perform pg_temp.ok(not has_function_privilege('anon', 'public.device_seen(uuid, jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.admin_devices_overview(integer)', 'execute')
    and not has_table_privilege('authenticated', 'public.app_devices', 'select'), 'only through the functions, signed in');
  perform pg_temp.as_user('f');
  n0 := (public.admin_devices_overview(30) ->> 'phones')::int;
  perform pg_temp.as_user('a');
  perform public.device_seen(phone, p);
  update public.app_devices set first_seen = now() - interval '3 days', last_seen = now() - interval '2 days' where user_id = a;
  perform public.device_seen(phone, p || '{"version": "1.5.0"}');
  perform pg_temp.ok((select count(*) = 1 and max(app_version) = '1.5.0' and max(last_seen) = now() and max(first_seen) < now() - interval '2 days'
    from public.app_devices where user_id = a), 'one row per phone, kept up to date');
  -- Odd values never fail and never get in.
  perform public.device_seen(gen_random_uuid(), jsonb_build_object('platform', 'ios', 'model', repeat('x', 500), 'memory', 'lots', 'brand', array[1, 2], 'tablet', 'yes'));
  perform pg_temp.ok((select char_length(model) = 60 and memory_mb is null and brand is null and not tablet
    from public.app_devices where user_id = a and platform = 'ios'), 'odd values left out');
  perform public.device_seen(gen_random_uuid(), '{"platform": "toaster"}');
  perform public.device_seen(null, p);
  perform public.device_seen(gen_random_uuid(), null);
  perform pg_temp.ok((select count(*) from public.app_devices where user_id = a) = 2, 'nothing without a phone');
  for i in 1..12 loop perform public.device_seen(gen_random_uuid(), p); end loop;
  perform pg_temp.ok((select count(*) from public.app_devices where user_id = a) = 10, 'ten per player');
  delete from public.app_devices where user_id = a;
  perform public.device_seen(phone, p);
  perform pg_temp.as_user('b');
  perform public.device_seen(phone, p);
  -- Players can't look.
  foreach e in array array['admin_player_devices(''' || a || ''')', 'admin_devices_list()', 'admin_devices_overview()'] loop
    perform pg_temp.ok(pg_temp.err('select public.' || e) like 'You don''t have access%', 'players are refused: ' || e);
  end loop;
  insert into auth.sessions (user_id, user_agent) values (a, 'Mozilla/5.0 (Windows NT 10.0)'), (a, 'Mozilla/5.0 (Windows NT 10.0)'), (a, 'Dart/3.14 (dart:io)');
  perform pg_temp.as_user('f');
  v := public.admin_player_devices(a);
  perform pg_temp.ok(jsonb_array_length(v -> 'phones') = 1 and v -> 'phones' -> 0 ->> 'model' = 'SM-A546E' and v -> 'phones' -> 0 ->> 'others' = '1', 'the phone, and that someone else plays on it: ' || v::text);
  perform pg_temp.ok(jsonb_array_length(v -> 'browsers') = 1, 'browsers once each, without the app: ' || v::text);
  v := public.admin_devices_list(null, 1, 'sm-a546');
  perform pg_temp.ok(jsonb_array_length(v -> 'items') = 1 and v ->> 'nextCursor' = '1', 'pages: ' || v::text);
  perform pg_temp.ok(jsonb_array_length(public.admin_devices_list('0', 30, '', 'android', '1.4.1') -> 'items') >= 2
    and jsonb_array_length(public.admin_devices_list(null, 30, '', '', 'none') -> 'items') = 0, 'filters');
  v := public.admin_devices_overview(30);
  perform pg_temp.ok((v ->> 'phones')::int = n0 + 1 and (v ->> 'new')::int >= 1 and v -> 'splits' -> 'systems' @> '[{"name": "Android 16"}]'
    and v -> 'splits' -> 'models' @> '[{"name": "Samsung SM-A546E"}]' and v -> 'splits' -> 'languages' @> '[{"name": "ur"}]' and v -> 'splits' -> 'memory' @> '[{"name": "More than 6 GB"}]', 'totals count a shared phone once: ' || v::text);
  update public.app_devices set last_seen = now() - interval '13 months' where user_id = a;
  perform private.devices_tidy();
  perform pg_temp.ok(not exists (select 1 from public.app_devices where user_id = a), 'gone after a year');
  delete from auth.users where id = '00000000-0000-0000-0000-00000000081b';
  perform pg_temp.ok(not exists (select 1 from public.app_devices where install_id = phone), 'gone with the account');
end $$;
rollback;
\echo devices: ok
