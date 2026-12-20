-- Named tables and their looks (0066), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/table_looks.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "table looks: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000030' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000030' || c)::uuid, c || '@tl' from unnest(array['a', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000030f'::uuid, id from public.admin_roles where key = 'owner'
  on conflict do nothing;
do $$
declare v jsonb; v_e text; v_n int;
begin
  -- The starting set reaches every player in app_config, smallest entry first.
  perform pg_temp.as_user('a');
  v := public.app_config() -> 'looks';
  perform pg_temp.ok(jsonb_array_length(v) = 12, 'twelve starting looks: ' || jsonb_array_length(v));
  perform pg_temp.ok(v -> 0 ->> 'name' = 'Garden Café' and (v -> 0 ->> 'coins')::int = 50 and v -> 0 ->> 'c1' = '#4cc27a', 'first look is the Garden Café');
  perform pg_temp.ok(v -> 11 ->> 'name' = 'Emperor''s Throne', 'last look is the Emperor''s Throne');
  perform pg_temp.ok(app_config() ? 'games' and app_config() ? 'features', 'app_config still has games and features');
  -- Players can't read the admin list or save it.
  v_e := pg_temp.err('select public.admin_table_looks()');
  perform pg_temp.ok(v_e like '%don''t have access%', 'player cannot read the admin list: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":10,"name":"X","c1":"#000000","c2":"#000000"}]')$q$);
  perform pg_temp.ok(v_e like '%don''t have access%', 'player cannot save: ' || v_e);
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.table_looks', 'select') and not has_table_privilege('anon', 'public.table_looks', 'select'), 'no direct reads of the table');

  -- Staff: rename one, recolour it, add one, drop one.
  perform pg_temp.as_user('f');
  v := public.admin_table_looks();
  perform pg_temp.ok(jsonb_array_length(v) = 12 and v -> 0 ? 'updatedAt', 'staff see the list');
  v := (select jsonb_agg(case when (e ->> 'coins')::int = 100 then e || '{"name": "  Copper   Den ", "c1": "#ABCDEF"}'::jsonb else e end)
        from jsonb_array_elements(v) e where (e ->> 'coins')::int <> 250);
  v := v || '[{"coins": 2500, "name": "Rose Garden", "tagline": "New", "c1": "#ff0000", "c2": "#00ff00", "icon": "🌷"}]'::jsonb;
  v := public.admin_table_looks_save(v, 'Testing');
  perform pg_temp.ok(jsonb_array_length(v) = 12, 'one added, one removed: ' || jsonb_array_length(v));
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(v) e where e ->> 'name' = 'Copper Den' and e ->> 'c1' = '#abcdef'), 'name tidied, colour lower-cased');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(v) e where (e ->> 'coins')::int = 250), '250 look removed');
  perform pg_temp.ok((select e ->> 'updatedBy' from jsonb_array_elements(v) e where e ->> 'name' = 'Rose Garden') is not null, 'who changed it is kept');
  perform pg_temp.ok((select e ->> 'updatedBy' from jsonb_array_elements(v) e where e ->> 'name' = 'Marble Hall') is null, 'untouched looks keep no editor');
  select count(*) into v_n from public.admin_audit where action = 'tables.looks' and reason = 'Testing';
  perform pg_temp.ok(v_n = 1, 'the save is in the audit log');
  -- Saving the same list again logs nothing.
  perform public.admin_table_looks_save(v, null);
  select count(*) into v_n from public.admin_audit where action = 'tables.looks';
  perform pg_temp.ok(v_n = 1, 'no change, no log line');
  perform pg_temp.as_user('a');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(public.app_config() -> 'looks') e where e ->> 'name' = 'Rose Garden' and (e ->> 'coins')::int = 2500), 'players get the new look');

  -- What gets refused.
  perform pg_temp.as_user('f');
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[]')$q$);
  perform pg_temp.ok(v_e like '%at least one%', 'empty list refused: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":10,"name":"A","c1":"#000000","c2":"#000000"},{"coins":10,"name":"B","c1":"#000000","c2":"#000000"}]')$q$);
  perform pg_temp.ok(v_e like '%Two tables start at 10%', 'same entry twice refused: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":10,"name":"Hall","c1":"#000000","c2":"#000000"},{"coins":20,"name":"hall","c1":"#000000","c2":"#000000"}]')$q$);
  perform pg_temp.ok(v_e like '%Two tables are called%', 'same name twice refused: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":10,"name":"A","c1":"red","c2":"#000000"}]')$q$);
  perform pg_temp.ok(v_e like '%Pick both colours%', 'bad colour refused: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":0,"name":"A","c1":"#000000","c2":"#000000"}]')$q$);
  perform pg_temp.ok(v_e like '%1 to 100,000,000%', 'zero entry refused: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":10,"name":"","c1":"#000000","c2":"#000000"}]')$q$);
  perform pg_temp.ok(v_e like '%name of 1 to 24%', 'empty name refused: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_table_looks_save('[{"coins":10,"name":"A","c1":"#000000","c2":"#000000","icon":"<b>"}]')$q$);
  perform pg_temp.ok(v_e like '%one emoji%', 'markup in the emblem refused: ' || v_e);
  perform pg_temp.ok(jsonb_array_length(public.admin_table_looks()) = 12, 'refused saves changed nothing');
end $$;
select 'table looks: ok';
