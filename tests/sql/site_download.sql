-- The Android download on the website (0077), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/site_download.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "site download: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000077' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000077' || c)::uuid, c || '@sd' from unnest(array['a', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000077f'::uuid, id from public.admin_roles where key = 'owner' on conflict do nothing;
do $$
declare v jsonb; e text; k text := (select key from private.site_key); i jsonb := '{"source": "direct", "device": "phone", "os": "Android"}';
begin
  perform pg_temp.ok(public.site_config() - 'theme' = '{"android": null}', 'off by default');
  perform pg_temp.ok(has_function_privilege('anon', 'public.site_config()', 'execute') and not has_function_privilege('anon', 'public.admin_site_app_save(jsonb, text)', 'execute')
    and not has_table_privilege('anon', 'public.site_settings', 'select'), 'visitors can only read site_config');
  perform pg_temp.as_user('a');
  e := pg_temp.err($q$select public.admin_site_app_save('{"url": "https://x.co/a.apk"}')$q$); perform pg_temp.ok(e like 'You don''t have access%', 'players are refused: ' || e);
  e := pg_temp.err($q$select public.admin_site_app()$q$); perform pg_temp.ok(e like 'You don''t have access%', 'and can''t read it: ' || e);
  perform pg_temp.as_user('f');
  e := pg_temp.err($q$select public.admin_site_app_save('{"on": true}')$q$); perform pg_temp.ok(e like 'Add the download link%', 'on needs a link: ' || e);
  foreach e in array array['http://x.co/a.apk', 'javascript:alert(1)', 'https://x.co/a b', 'https://x.co/"><b>'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.admin_site_app_save(%L)', jsonb_build_object('url', e))) like 'The link must start%', 'bad link refused: ' || e);
  end loop;
  v := public.admin_site_app_save('{"on": true, "url": " https://github.com/o/r/releases/latest ", "version": ""}');
  perform pg_temp.ok((v ->> 'on')::boolean and v ->> 'url' = 'https://github.com/o/r/releases/latest' and v -> 'version' = 'null', 'saved: ' || v::text);
  perform pg_temp.ok(public.site_config() -> 'android' ->> 'url' = 'https://github.com/o/r/releases/latest', 'the website sees it');
  perform public.admin_site_app_save('{"on": true}');
  perform pg_temp.ok((select count(*) from public.admin_audit where action = 'site.app') = 1, 'one audit entry; saving no change adds none');
  -- Downloads are counted apart from Play.
  perform pg_temp.ok(public.site_track(k, '[{"k": "view", "v": "v_download1", "u": "u_download1", "p": "/"}, {"k": "download", "v": "v_download1", "u": "u_download1", "p": "/", "b": "header_apk", "t": "android"}]', i) = 2, 'events kept');
  perform pg_temp.ok(public.site_track('wrong', '[{"k": "download", "v": "v_download1", "u": "u_download1"}]', i) = 0, 'not with a wrong key');
  update public.site_visits set started_at = now() - interval '1 minute' where id = 'v_download1';
  v := public.admin_site_analytics(7) -> 'totals';
  perform pg_temp.ok(v ->> 'downloads' = '1' and v ->> 'downloaded' = '1' and v ->> 'clicked' = '0' and v ->> 'engaged' = '1' and v ->> 'bounced' = '0', 'totals: ' || v::text);
  v := public.admin_site_app(7) -> 'buttons' -> 0;
  perform pg_temp.ok(v ->> 'button' = 'header_apk' and v ->> 'downloads' = '1' and v ->> 'path' = '/', 'by button: ' || v::text);
  perform public.admin_site_app_save('{"on": false}');
  perform pg_temp.ok(public.site_config() - 'theme' = '{"android": null}', 'off hides the link');
end $$;
select 'site download: ok' as result;
