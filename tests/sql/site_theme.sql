-- The website's theme (0088), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/site_theme.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "site theme: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000088' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000088' || c)::uuid, c || '@th' from unnest(array['a', 'd', 'e']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000088d'::uuid, id from public.admin_roles where key = 'designer' on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000088e'::uuid, id from public.admin_roles where key = 'viewer' on conflict do nothing;
do $$
declare v jsonb; n int;
begin
  perform pg_temp.ok(public.site_config() -> 'theme' = '{"board": "classic", "mode": "light"}', 'as it was, until somebody chooses');
  perform pg_temp.ok(public.site_config() ? 'android', 'the app is still in there');
  perform pg_temp.ok(has_function_privilege('anon', 'public.site_config()', 'execute') and not has_function_privilege('anon', 'public.admin_site_theme()', 'execute')
    and not has_function_privilege('anon', 'public.admin_site_theme_save(text, text, text)', 'execute'), 'visitors only read');
  perform pg_temp.as_user('a');
  perform pg_temp.ok(pg_temp.err('select public.admin_site_theme()') like 'You don''t have access%', 'a player can''t look');
  perform pg_temp.as_user('e');
  perform pg_temp.ok(public.admin_site_theme() ->> 'board' = 'classic', 'a viewer can look');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_theme_save('midnight', 'dark')$q$) like 'You don''t have access%', 'and not change it');
  perform pg_temp.as_user('d');
  v := public.admin_site_theme_save('midnight', 'auto');
  perform pg_temp.ok(v ->> 'board' = 'midnight' and v ->> 'mode' = 'auto' and v ->> 'updatedAt' is not null, 'a designer changes it: ' || v::text);
  perform pg_temp.ok(public.site_config() -> 'theme' = '{"board": "midnight", "mode": "auto"}', 'and the website reads it');
  select count(*) into n from public.admin_audit where action = 'site.theme';
  perform public.admin_site_theme_save('midnight', 'auto');
  perform pg_temp.ok(n = 1 and (select count(*) from public.admin_audit where action = 'site.theme') = 1, 'logged once, and not when nothing changed');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_theme_save('plaid', 'dark')$q$) like 'The website doesn''t have%', 'no unknown board');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_theme_save('ocean', 'dim')$q$) like 'The website doesn''t have%', 'no unknown mode');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_theme_save(null, null)$q$) like 'The website doesn''t have%', 'nothing isn''t a theme');
  perform pg_temp.ok(public.site_config() -> 'theme' ->> 'board' = 'midnight', 'a refused one changes nothing');
end $$;
select 'site theme: ok';
