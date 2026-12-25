-- 0086: the team on the website: a Team page, and a page and photo for each person, all edited in the admin panel.
-- Run this once in the Supabase SQL Editor, after 0085. Safe to run twice.
--
-- Additive: a new table, a new private photo folder ("team" in Storage) and new functions. Nothing that exists changes.
--
-- The website reads site_team(): only people who are shown, and only what their page says.
-- Staff who can edit app content (content.edit) add, change, reorder, hide and remove people under Website team.
-- Photos are private too: a visitor can open a photo only while the person it belongs to is shown.

-- ---------- people ----------
create table if not exists public.site_team (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name text not null check (char_length(name) between 1 and 60),
  role text not null default '' check (char_length(role) <= 80),
  intro text not null default '' check (char_length(intro) <= 200),
  bio text not null default '' check (char_length(bio) <= 5000),
  links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  support boolean not null default false,
  photo_path text unique check (photo_path ~ '^[0-9a-f-]{36}\.jpg$'),
  published boolean not null default false,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.site_team enable row level security;
revoke all on public.site_team from public, anon, authenticated;

-- What the website reads. Anyone may call it: it holds only what the website shows.
create or replace function public.site_team()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name, 'role', t.role, 'intro', t.intro, 'bio', t.bio,
    'links', t.links, 'support', t.support, 'photo', t.photo_path, 'updatedAt', t.updated_at) order by t.sort, t.created_at), '[]'::jsonb)
  from public.site_team t where t.published
$$;
revoke all on function public.site_team() from public;
grant execute on function public.site_team() to anon, authenticated;

-- ---------- photos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team', 'team', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Is this the photo of someone who is shown?
create or replace function public.site_team_photo_shown(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.site_team t where t.published and t.photo_path = p_name)
$$;
revoke all on function public.site_team_photo_shown(text) from public;
grant execute on function public.site_team_photo_shown(text) to anon, authenticated;

-- Can the person signed in edit the team?
create or replace function public.site_team_can_edit()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.admin_can('content.edit')
$$;
revoke all on function public.site_team_can_edit() from public, anon;
grant execute on function public.site_team_can_edit() to authenticated;

drop policy if exists "Visitors see the photos of the team on the website" on storage.objects;
create policy "Visitors see the photos of the team on the website" on storage.objects for select to anon, authenticated
  using (bucket_id = 'team' and public.site_team_photo_shown(name));
drop policy if exists "Staff see team photos" on storage.objects;
create policy "Staff see team photos" on storage.objects for select to authenticated
  using (bucket_id = 'team' and (select public.site_team_can_edit()));
drop policy if exists "Staff add team photos" on storage.objects;
create policy "Staff add team photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'team' and name ~ '^[0-9a-f-]{36}\.jpg$' and (select public.site_team_can_edit()));
drop policy if exists "Staff delete team photos" on storage.objects;
create policy "Staff delete team photos" on storage.objects for delete to authenticated
  using (bucket_id = 'team' and (select public.site_team_can_edit()));

-- ---------- admin panel → Website team ----------
create or replace function private.site_team_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'role', t.role, 'intro', t.intro, 'bio', t.bio,
    'links', t.links, 'support', t.support, 'photo', t.photo_path, 'published', t.published, 'sort', t.sort, 'updatedAt', t.updated_at,
    'updatedBy', case when t.updated_by is not null then private.admin_name(t.updated_by) end) order by t.sort, t.created_at), '[]'::jsonb)
  from public.site_team t
$$;
revoke all on function private.site_team_json() from public, anon, authenticated;

-- "Haroon Iqbal" -> "haroon-iqbal". Null when no letter or number is left (a name in Urdu, say): then staff type the address.
create or replace function private.site_team_slug(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(left(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g'), 60), '-'), '')
$$;
revoke all on function private.site_team_slug(text) from public, anon, authenticated;

create or replace function public.admin_site_team()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('content.edit');
  return private.site_team_json();
end $$;

-- p: {"id": "..."} plus what changes; without an id it adds a person at the end of the list.
-- Any of name, slug, role, intro, bio, links ([{"label", "url"}]), support, photo (a file in Storage > team, or null), published.
create or replace function public.admin_site_team_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.site_team; o public.site_team; l jsonb; v_links jsonb := '[]'::jsonb; v_label text; v_url text;
  v_changes text[] := '{}'; v_new boolean; k text;
begin
  perform private.admin_require('content.edit');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  foreach k in array array['support', 'published'] loop
    if p ? k and jsonb_typeof(p -> k) <> 'boolean' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  end loop;
  v_new := nullif(p ->> 'id', '') is null;
  if v_new then
    -- One at a time, so two people added together don't get the same place in the list.
    perform pg_advisory_xact_lock(hashtext('site_team'));
    if (select count(*) from public.site_team) >= 60 then raise exception 'The team page holds up to 60 people' using errcode = '22023'; end if;
    t.id := gen_random_uuid(); t.role := ''; t.intro := ''; t.bio := ''; t.links := '[]'; t.support := false; t.published := false; t.created_at := now();
    t.sort := coalesce((select max(x.sort) from public.site_team x), 0) + 1;
  else
    select * into t from public.site_team x where x.id = (p ->> 'id')::uuid for update;
    if not found then raise exception 'That person isn''t on the team page any more' using errcode = 'P0002'; end if;
    o := t;
  end if;

  if p ? 'name' then t.name := btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')); end if;
  if p ? 'role' then t.role := btrim(regexp_replace(coalesce(p ->> 'role', ''), '\s+', ' ', 'g')); end if;
  if p ? 'intro' then t.intro := btrim(regexp_replace(coalesce(p ->> 'intro', ''), '\s+', ' ', 'g')); end if;
  if p ? 'bio' then t.bio := btrim(replace(coalesce(p ->> 'bio', ''), E'\r', ''), E' \n\t'); end if;
  if p ? 'support' then t.support := (p ->> 'support')::boolean; end if;
  if p ? 'published' then t.published := (p ->> 'published')::boolean; end if;
  if p ? 'photo' then t.photo_path := nullif(p ->> 'photo', ''); end if;
  if coalesce(t.name, '') = '' then raise exception 'Add a name' using errcode = '22023'; end if;
  if char_length(t.name) > 60 then raise exception 'The name can be up to 60 characters' using errcode = '22023'; end if;
  if char_length(t.role) > 80 then raise exception 'The role can be up to 80 characters' using errcode = '22023'; end if;
  if char_length(t.intro) > 200 then raise exception 'The short line can be up to 200 characters' using errcode = '22023'; end if;
  if char_length(t.bio) > 5000 then raise exception 'The text can be up to 5,000 characters' using errcode = '22023'; end if;

  if p ? 'slug' or v_new then
    t.slug := coalesce(nullif(btrim(lower(p ->> 'slug')), ''), private.site_team_slug(t.name));
    if t.slug is null or t.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(t.slug) > 60 then
      raise exception 'The page address can only have small letters, numbers and single dashes, like haroon-iqbal' using errcode = '22023';
    end if;
    if exists (select 1 from public.site_team x where x.slug = t.slug and x.id <> t.id) then
      raise exception 'Someone else on the team already has the address %', t.slug using errcode = '22023';
    end if;
  end if;

  if p ? 'links' then
    if jsonb_typeof(p -> 'links') <> 'array' or jsonb_array_length(p -> 'links') > 6 then raise exception 'Up to 6 links' using errcode = '22023'; end if;
    for l in select value from jsonb_array_elements(p -> 'links') loop
      v_label := btrim(coalesce(l ->> 'label', '')); v_url := btrim(coalesce(l ->> 'url', ''));
      if char_length(v_label) not between 1 and 30 then raise exception 'Give each link a name of up to 30 characters' using errcode = '22023'; end if;
      if char_length(v_url) > 300 or v_url !~ '^https://[^[:space:]<>"]+$' then
        raise exception 'Each link must start with https:// and have no spaces' using errcode = '22023';
      end if;
      v_links := v_links || jsonb_build_object('label', v_label, 'url', v_url);
    end loop;
    t.links := v_links;
  end if;

  if t.photo_path is not null and t.photo_path is distinct from o.photo_path then
    if t.photo_path !~ '^[0-9a-f-]{36}\.jpg$' or not exists (select 1 from storage.objects s where s.bucket_id = 'team' and s.name = t.photo_path) then
      raise exception 'That photo isn''t uploaded. Add it again.' using errcode = '22023';
    end if;
    if exists (select 1 from public.site_team x where x.photo_path = t.photo_path and x.id <> t.id) then
      raise exception 'That photo belongs to someone else on the team' using errcode = '22023';
    end if;
  end if;

  if v_new then
    insert into public.site_team (id, slug, name, role, intro, bio, links, support, photo_path, published, sort, updated_by)
    values (t.id, t.slug, t.name, t.role, t.intro, t.bio, t.links, t.support, t.photo_path, t.published, t.sort, (select auth.uid()));
    perform private.admin_log('site.team', 'team', t.id::text, 'Added ' || t.name || case when t.published then '' else ' (hidden)' end, p_reason, null);
  else
    if t.name <> o.name then v_changes := v_changes || 'name'::text; end if;
    if t.slug <> o.slug then v_changes := v_changes || 'page address'::text; end if;
    if t.role <> o.role then v_changes := v_changes || 'role'::text; end if;
    if t.intro <> o.intro then v_changes := v_changes || 'short line'::text; end if;
    if t.bio <> o.bio then v_changes := v_changes || 'text'::text; end if;
    if t.links <> o.links then v_changes := v_changes || 'links'::text; end if;
    if t.support <> o.support then v_changes := v_changes || case when t.support then 'support on' else 'support off' end; end if;
    if t.photo_path is distinct from o.photo_path then v_changes := v_changes || case when t.photo_path is null then 'photo removed' else 'photo' end; end if;
    if t.published <> o.published then v_changes := v_changes || case when t.published then 'shown' else 'hidden' end; end if;
    if cardinality(v_changes) > 0 then
      update public.site_team set slug = t.slug, name = t.name, role = t.role, intro = t.intro, bio = t.bio, links = t.links, support = t.support,
        photo_path = t.photo_path, published = t.published, updated_at = now(), updated_by = (select auth.uid()) where id = t.id;
      perform private.admin_log('site.team', 'team', t.id::text, t.name || ': ' || array_to_string(v_changes, ', '), p_reason, null);
    end if;
  end if;
  return private.site_team_json();
end $$;

-- p_ids: everyone, in the new order. Refused when someone was added or removed meanwhile, so nobody is lost.
create or replace function public.admin_site_team_order(p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_require('content.edit');
  perform pg_advisory_xact_lock(hashtext('site_team'));
  if (select array_agg(t.id order by t.id) from public.site_team t) is distinct from (select array_agg(x order by x) from unnest(p_ids) x) then
    raise exception 'The team changed meanwhile. Refresh and try again.' using errcode = '22023';
  end if;
  update public.site_team t set sort = n.o from unnest(p_ids) with ordinality as n(id, o) where t.id = n.id and t.sort <> n.o;
  if found then perform private.admin_log('site.team', 'team', 'order', 'Changed the order', null, null); end if;
  return private.site_team_json();
end $$;

-- Takes a person off for good. The panel then deletes the photo file.
create or replace function public.admin_site_team_delete(p_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  perform private.admin_require('content.edit');
  delete from public.site_team where id = p_id returning name into v_name;
  if v_name is null then raise exception 'That person isn''t on the team page any more' using errcode = 'P0002'; end if;
  perform private.admin_log('site.team', 'team', p_id::text, 'Removed ' || v_name, p_reason, null);
  return private.site_team_json();
end $$;

revoke all on function public.admin_site_team(), public.admin_site_team_save(jsonb, text), public.admin_site_team_order(uuid[]), public.admin_site_team_delete(uuid, text) from public, anon;
grant execute on function public.admin_site_team(), public.admin_site_team_save(jsonb, text), public.admin_site_team_order(uuid[]), public.admin_site_team_delete(uuid, text) to authenticated;

-- ---------- the first four ----------
-- In Fawad's words (25 December 2026). Only when nobody is there yet, so running this again never brings anyone back.
insert into public.site_team (slug, name, role, intro, bio, support, published, sort)
select * from (values
  ('fawad-iqbal', 'Fawad Iqbal', 'Owner, designer and developer', 'Fawad owns Game Night, and designed and developed everything in it.',
   E'Fawad is the owner of Game Night, and designed and developed all of it.\n\nThe idea came from Haroon, and Haroon, Mehtab and Ibad helped bring in new features and fix bugs along the way.', true, true, 1),
  ('haroon-iqbal', 'Haroon Iqbal', 'The idea, features and testing', 'Haroon had the idea for Game Night, and helped bring new features to it.',
   E'Game Night started with Haroon, who gave Fawad the idea for it.\n\nHaroon also helped bring new features to the game, and helped refine it and fix bugs by testing it in real time.', true, true, 2),
  ('mehtab-iqbal', 'Mehtab Iqbal', 'Features and testing', 'Mehtab helped bring new features to Game Night, and tested it in real time.',
   E'Mehtab helped a lot in bringing new features to Game Night.\n\nMehtab also helped refine the game and fix its bugs by testing it in real time.', true, true, 3),
  ('ibad-khan', 'Ibad Khan', 'Features and testing', 'Ibad helped add new features to Game Night, and find and fix its bugs.',
   E'Ibad helped a lot in bringing new features to Game Night.\n\nIbad also helped refine the game and fix its bugs by testing it in real time.', true, true, 4)
) as v(slug, name, role, intro, bio, support, published, sort)
where not exists (select 1 from public.site_team);
