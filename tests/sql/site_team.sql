-- The team on the website (0086), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/site_team.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "site team: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000086' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000086' || c)::uuid, c || '@st' from unnest(array['a', 'd', 'e', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000086f'::uuid, id from public.admin_roles where key = 'owner' on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000086d'::uuid, id from public.admin_roles where key = 'designer' on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000086e'::uuid, id from public.admin_roles where key = 'viewer' on conflict do nothing;
do $$
declare v jsonb; e text; h uuid; x uuid; ph constant text := '11111111-1111-4111-8111-111111111111.jpg'; bad text;
begin
  v := public.site_team();
  perform pg_temp.ok(jsonb_array_length(v) = 4 and v -> 0 ->> 'slug' = 'haroon-iqbal' and v -> 3 ->> 'slug' = 'fawad-iqbal', 'the first four, in order: ' || v::text);
  perform pg_temp.ok(not (v -> 0) ? 'id' and not (v -> 0) ? 'updatedBy' and not (v -> 0) ? 'published', 'only public fields');
  perform pg_temp.ok(has_function_privilege('anon', 'public.site_team()', 'execute') and not has_function_privilege('anon', 'public.admin_site_team()', 'execute')
    and not has_function_privilege('anon', 'public.admin_site_team_save(jsonb, text)', 'execute') and not has_function_privilege('anon', 'public.admin_site_team_delete(uuid, text)', 'execute')
    and not has_function_privilege('anon', 'public.admin_site_team_order(uuid[])', 'execute') and not has_table_privilege('anon', 'public.site_team', 'select')
    and not has_table_privilege('authenticated', 'public.site_team', 'select, insert, update, delete'), 'visitors can only read site_team()');
  perform pg_temp.ok((select not public and file_size_limit = 1048576 and allowed_mime_types = array['image/jpeg'] from storage.buckets where id = 'team'), 'a private folder for photos');

  -- Who may edit: a player and a viewer may not, a game designer (content.edit) and the owner may.
  foreach e in array array['a', 'e'] loop
    perform pg_temp.as_user(e);
    foreach bad in array array['select public.admin_site_team()', $q$select public.admin_site_team_save('{"name": "X"}')$q$, $q$select public.admin_site_team_order('{}')$q$, 'select public.admin_site_team_delete(gen_random_uuid())'] loop
      perform pg_temp.ok(pg_temp.err(bad) like 'You don''t have access%', e || ' is refused: ' || bad);
    end loop;
    perform pg_temp.ok(not public.site_team_can_edit(), e || ' can''t touch photos');
  end loop;
  perform pg_temp.as_user('d');
  perform pg_temp.ok(jsonb_array_length(public.admin_site_team()) = 4 and public.site_team_can_edit(), 'a designer may');
  perform pg_temp.as_user('f');

  -- Adding: hidden until shown, at the end, with an address from the name.
  v := public.admin_site_team_save('{"name": "  Test   Person "}');
  perform pg_temp.ok(v -> 4 ->> 'name' = 'Test Person' and v -> 4 ->> 'slug' = 'test-person' and not (v -> 4 ->> 'published')::boolean, 'added: ' || (v -> 4)::text);
  perform pg_temp.ok(jsonb_array_length(public.site_team()) = 4, 'hidden from the website');
  x := (v -> 4 ->> 'id')::uuid; h := (v -> 0 ->> 'id')::uuid;
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_team_save('{"name": "Test person"}')$q$) like 'Someone else on the team already%', 'one address each');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_team_save('{"name": "فواد"}')$q$) like 'The page address can only%', 'a name with no Latin letters needs an address');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_site_team_save('{"name": " "}')$q$) = 'Add a name', 'a name is needed');
  foreach bad in array array['A B', '-a', 'a--b', '../x', 'a/b'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_save(%L)', jsonb_build_object('id', x, 'slug', bad))) like 'The page address can only%', 'bad address refused: ' || bad);
  end loop;
  foreach bad in array array['http://x.co', 'javascript:alert(1)', 'https://x.co/a b', 'https://x.co/"><b>'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_save(%L)', jsonb_build_object('id', x, 'links', jsonb_build_array(jsonb_build_object('label', 'L', 'url', bad))))) like 'Each link must start%', 'bad link refused: ' || bad);
  end loop;
  perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_save(%L)', jsonb_build_object('id', x, 'intro', repeat('x', 201)))) like 'The short line%', 'limits');
  perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_save(%L)', jsonb_build_object('id', x, 'published', 'yes'))) = 'Nothing to save', 'switches are true or false');
  v := public.admin_site_team_save(jsonb_build_object('id', x, 'role', 'Tester', 'bio', E'One\r\n\r\nTwo\n', 'links', '[{"label": "Site", "url": "https://x.co", "extra": 1}]'::jsonb)) -> 4;
  perform pg_temp.ok(v ->> 'bio' = E'One\n\nTwo' and v -> 'links' = '[{"label": "Site", "url": "https://x.co"}]' and v ->> 'slug' = 'test-person' and v ->> 'updatedBy' is not null, 'edited: ' || v::text);

  -- Photos: only an uploaded one, only one owner, and open to visitors only while the person is shown.
  perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_save(%L)', jsonb_build_object('id', x, 'photo', ph))) like 'That photo isn''t uploaded%', 'the file must be there');
  insert into storage.objects (bucket_id, name) values ('team', ph);
  perform public.admin_site_team_save(jsonb_build_object('id', x, 'photo', ph));
  perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_save(%L)', jsonb_build_object('id', h, 'photo', ph))) like 'That photo belongs to someone else%', 'one person each');
  perform pg_temp.ok(not public.site_team_photo_shown(ph), 'closed while hidden');
  perform public.admin_site_team_save(jsonb_build_object('id', x, 'published', true));
  perform pg_temp.ok(public.site_team_photo_shown(ph) and public.site_team() -> 4 ->> 'photo' = ph, 'open while shown');

  -- The order.
  v := public.admin_site_team();
  perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_order(%L)', array[x])) like 'The team changed meanwhile%', 'the order names everyone');
  v := public.admin_site_team_order(array[x] || (select array_agg((p ->> 'id')::uuid order by o) from jsonb_array_elements(v) with ordinality a(p, o) where (p ->> 'id')::uuid <> x));
  perform pg_temp.ok(v -> 0 ->> 'slug' = 'test-person' and v -> 1 ->> 'slug' = 'haroon-iqbal' and v -> 4 ->> 'slug' = 'fawad-iqbal', 'reordered');

  -- Every change is in the audit log, and saving no change adds nothing.
  select count(*)::text into e from public.admin_audit where action = 'site.team';
  perform public.admin_site_team_save(jsonb_build_object('id', x, 'role', 'Tester'));
  perform pg_temp.ok((select count(*)::text from public.admin_audit where action = 'site.team') = e and e = '5', 'audit: ' || e);
end $$;

-- What Storage itself allows, as each kind of visitor.
grant select, insert, delete on storage.objects to anon, authenticated;
insert into storage.objects (bucket_id, name) values ('team', '22222222-2222-4222-8222-222222222222.jpg');
set role anon;
select pg_temp.ok((select array_agg(name) from storage.objects where bucket_id = 'team') = array['11111111-1111-4111-8111-111111111111.jpg'], 'visitors: only the photo of someone shown');
select pg_temp.ok(pg_temp.err($q$insert into storage.objects (bucket_id, name) values ('team', '33333333-3333-4333-8333-333333333333.jpg')$q$) like '%row-level security%', 'visitors can''t upload');
reset role;
select pg_temp.as_user('a');
set role authenticated;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'team') = 1, 'players: the same');
select pg_temp.ok(pg_temp.err($q$insert into storage.objects (bucket_id, name) values ('team', '33333333-3333-4333-8333-333333333333.jpg')$q$) like '%row-level security%', 'players can''t upload');
with d as (delete from storage.objects where bucket_id = 'team' returning 1) select pg_temp.ok((select count(*) from d) = 0, 'players can''t delete');
reset role;
select pg_temp.as_user('d');
set role authenticated;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'team') = 2, 'staff see every photo');
select pg_temp.ok(pg_temp.err($q$insert into storage.objects (bucket_id, name) values ('team', '33333333-3333-4333-8333-333333333333.jpg')$q$) = 'none', 'staff can upload');
select pg_temp.ok(pg_temp.err($q$insert into storage.objects (bucket_id, name) values ('team', '../x.html')$q$) like '%row-level security%', 'only a photo''s name');
with d as (delete from storage.objects where bucket_id = 'team' and name like '3333%' returning 1) select pg_temp.ok((select count(*) from d) = 1, 'staff can delete');
reset role;
select pg_temp.as_user('f');
do $$
declare x uuid := (select id from public.site_team where slug = 'test-person');
begin
  perform public.admin_site_team_delete(x);
  perform pg_temp.ok(jsonb_array_length(public.site_team()) = 4 and not public.site_team_photo_shown('11111111-1111-4111-8111-111111111111.jpg'), 'removed, with the photo closed');
  perform pg_temp.ok(pg_temp.err(format('select public.admin_site_team_delete(%L)', x)) like 'That person isn''t%', 'once');
end $$;
select 'site team: ok' as result;
