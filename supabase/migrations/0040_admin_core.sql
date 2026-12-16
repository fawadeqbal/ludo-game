-- 0040: Admin panel core. Run this once in the Supabase SQL editor, after 0001-0033. It is safe to run again.
--
-- The admin panel (admin/ on the site, source in admin-panel/) signs staff in with their normal Game Night account.
-- Who is staff, and what each person may do, lives here: roles are lists of permissions, staff are players with a role.
-- Every admin function checks the caller's permission itself, and every change is written to the audit log.
-- Players can't read or change any of these tables.
--
-- After running this file, make yourself the first owner (sign in to Game Night once with that e-mail first):
--   select private.admin_make_owner('you@example.com');

create schema if not exists private;

-- ---------- tables ----------
create table if not exists public.admin_roles (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9_-]{2,40}$'),
  name text not null check (char_length(name) between 2 and 40),
  description text not null default '' check (char_length(description) <= 200),
  permissions text[] not null default '{}',
  all_permissions boolean not null default false,
  system boolean not null default false,
  sort smallint not null default 100,
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role_id uuid not null references public.admin_roles(id),
  status text not null default 'active' check (status in ('active', 'disabled')),
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index if not exists admin_staff_role on public.admin_staff (role_id);

create table if not exists public.admin_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null default 'System',
  action text not null,
  target_type text,
  target_id text,
  summary text not null default '',
  reason text,
  details jsonb
);
create index if not exists admin_audit_at on public.admin_audit (id desc);
create index if not exists admin_audit_actor on public.admin_audit (actor_id, id desc);
create index if not exists admin_audit_target on public.admin_audit (target_type, target_id, id desc);

-- One row: panel-wide security settings.
create table if not exists public.admin_settings (
  id boolean primary key default true check (id),
  require_2fa boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.admin_settings (id) values (true) on conflict do nothing;

alter table public.admin_roles enable row level security;
alter table public.admin_staff enable row level security;
alter table public.admin_audit enable row level security;
alter table public.admin_settings enable row level security;
revoke all on public.admin_roles, public.admin_staff, public.admin_audit, public.admin_settings from public, anon, authenticated;

-- ---------- permissions ----------
-- The catalog: every permission the panel knows, grouped for the role editor. The panel's lib/permissions.ts copies these keys.
create or replace function private.admin_catalog()
returns jsonb language sql immutable set search_path = '' as $$
  select '[
    {"key":"overview","label":"Overview","permissions":[
      {"key":"dashboard.view","label":"See the dashboard","description":"Players, games, coins and live numbers."}]},
    {"key":"players","label":"Players","permissions":[
      {"key":"players.view","label":"See players","description":"Search players and open their profiles, games and history."},
      {"key":"players.pii","label":"See e-mail addresses","description":"Shows players'' sign-in e-mails instead of a masked one.","sensitive":true},
      {"key":"players.edit","label":"Edit players","description":"Rename, reset a photo, add notes."},
      {"key":"players.ban","label":"Ban and mute","description":"Ban from the game, mute in chat, sign out everywhere.","sensitive":true}]},
    {"key":"wallet","label":"Wallet","permissions":[
      {"key":"wallet.view","label":"See wallets","description":"Coins, gems, items and the wallet history."},
      {"key":"wallet.adjust","label":"Adjust wallets","description":"Give or take coins, gems and items.","sensitive":true}]},
    {"key":"moderation","label":"Moderation","permissions":[
      {"key":"moderation.view","label":"See chat","description":"Read room chat to check reports."},
      {"key":"moderation.resolve","label":"Remove messages","description":"Delete chat messages."}]},
    {"key":"economy","label":"Economy","permissions":[
      {"key":"economy.view","label":"See the economy","description":"Prices, shop, rewards and activities."},
      {"key":"economy.edit","label":"Edit the economy","description":"Change prices, shop items, rewards and activities.","sensitive":true}]},
    {"key":"competitive","label":"Competitive","permissions":[
      {"key":"competitive.view","label":"See seasons, tournaments and clubs","description":"Standings, brackets and club lists."},
      {"key":"seasons.edit","label":"Manage seasons","description":"Tier rewards, season rules and players'' points.","sensitive":true},
      {"key":"tournaments.manage","label":"Manage tournaments","description":"Cancel tournaments, award walkovers."},
      {"key":"clubs.manage","label":"Manage clubs","description":"Rename or close clubs, remove members."}]},
    {"key":"content","label":"Content","permissions":[
      {"key":"content.edit","label":"Edit app content","description":"App text, emotes, bots and announcements."}]},
    {"key":"ops","label":"Operations","permissions":[
      {"key":"ops.live","label":"Live rooms","description":"See rooms being played and close one."},
      {"key":"ops.settings","label":"App settings","description":"Feature switches, maintenance and sign-ups.","sensitive":true},
      {"key":"ops.push","label":"Send notifications","description":"Push notifications to players.","sensitive":true},
      {"key":"ops.errors","label":"Crash reports","description":"Errors from players'' phones."}]},
    {"key":"team","label":"Team","permissions":[
      {"key":"staff.view","label":"See staff","description":"Who can use this panel and their roles."},
      {"key":"staff.manage","label":"Manage staff","description":"Add people, change roles, disable access.","sensitive":true},
      {"key":"roles.manage","label":"Manage roles","description":"Create and edit custom roles.","sensitive":true},
      {"key":"audit.view","label":"See the audit log","description":"Every change made in this panel."}]}
  ]'::jsonb
$$;

create or replace function private.admin_all_perms()
returns text[] language sql immutable set search_path = '' as $$
  select array_agg(p ->> 'key') from jsonb_array_elements(private.admin_catalog()) g, jsonb_array_elements(g -> 'permissions') p
$$;

-- Built-in roles. Kept in step with each release (re-running this file updates them); custom roles are left alone.
insert into public.admin_roles (key, name, description, permissions, all_permissions, system, sort) values
  ('owner', 'Owner', 'Everything, including other owners.', '{}', true, true, 1),
  ('admin', 'Admin', 'Everything except managing owners.', '{}', true, true, 2),
  ('moderator', 'Moderator', 'Players, chat, bans and live rooms.',
    array['dashboard.view','players.view','players.edit','players.ban','wallet.view','moderation.view','moderation.resolve','ops.live','competitive.view','audit.view'], false, true, 3),
  ('designer', 'Game designer', 'Economy, seasons, tournaments and app content.',
    array['dashboard.view','players.view','wallet.view','economy.view','economy.edit','competitive.view','seasons.edit','tournaments.manage','clubs.manage','content.edit','ops.errors'], false, true, 4),
  ('support', 'Support', 'Help players: profiles, wallets and chat.',
    array['dashboard.view','players.view','players.pii','players.edit','wallet.view','wallet.adjust','moderation.view','competitive.view'], false, true, 5),
  ('viewer', 'Viewer', 'Can look at everything, change nothing.',
    array['dashboard.view','players.view','wallet.view','moderation.view','economy.view','competitive.view','ops.errors','staff.view','audit.view'], false, true, 6)
on conflict (key) do update set name = excluded.name, description = excluded.description, permissions = excluded.permissions,
  all_permissions = excluded.all_permissions, system = true, sort = excluded.sort, updated_at = now();

-- ---------- who is calling ----------
-- The caller's permissions right now: none unless they are active staff, and none until they enter their
-- authenticator code when they have one set up (or when the panel requires 2FA for everyone).
create or replace function private.admin_perms(p_user uuid default null)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.all_permissions then private.admin_all_perms() else r.permissions end
    from public.admin_staff s join public.admin_roles r on r.id = s.role_id
    where s.user_id = coalesce(p_user, (select auth.uid())) and s.status = 'active'
      and (p_user is not null
           or coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
           or not ((select a.require_2fa from public.admin_settings a)
                   or exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified')))
  ), '{}')
$$;

create or replace function private.admin_can(p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_perm = any(private.admin_perms())
$$;

-- Stops the calling function unless the caller has the permission.
create or replace function private.admin_require(p_perm text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can(p_perm) then
    raise exception 'You don''t have access to this' using errcode = '42501', hint = p_perm;
  end if;
end $$;

create or replace function private.admin_is_owner(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_staff s join public.admin_roles r on r.id = s.role_id
                 where s.user_id = p_user and s.status = 'active' and r.key = 'owner')
$$;

create or replace function private.admin_name(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select p.name from public.profiles p where p.user_id = p_user),
                  (select split_part(u.email, '@', 1) from auth.users u where u.id = p_user), 'Unknown')
$$;

-- Writes one audit entry as the caller.
create or replace function private.admin_log(p_action text, p_target_type text, p_target_id text, p_summary text,
  p_reason text default null, p_details jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.admin_audit (actor_id, actor_name, action, target_type, target_id, summary, reason, details)
  values ((select auth.uid()), private.admin_name((select auth.uid())), p_action, p_target_type, p_target_id,
          left(coalesce(p_summary, ''), 300), nullif(left(btrim(coalesce(p_reason, '')), 200), ''), p_details)
$$;

-- "fa***@gmail.com" for people without players.pii.
create or replace function private.admin_mask(p_email text)
returns text language sql immutable set search_path = '' as $$
  select case when p_email is null then null
              else left(split_part(p_email, '@', 1), 2) || '***@' || split_part(p_email, '@', 2) end
$$;

-- ---------- you ----------
create or replace function public.admin_me()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s public.admin_staff; r public.admin_roles; v_mfa boolean; v_req boolean; v_aal text;
begin
  if v_uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  select * into s from public.admin_staff x where x.user_id = v_uid;
  if not found or s.status <> 'active' then
    raise exception 'This account is not on the Game Night staff' using errcode = '42501', hint = 'not_staff';
  end if;
  select * into r from public.admin_roles x where x.id = s.role_id;
  v_mfa := exists (select 1 from auth.mfa_factors f where f.user_id = v_uid and f.status = 'verified');
  v_req := (select a.require_2fa from public.admin_settings a);
  v_aal := coalesce((select auth.jwt()) ->> 'aal', 'aal1');
  update public.admin_staff set last_seen_at = now() where user_id = v_uid and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  return jsonb_build_object(
    'id', v_uid,
    'email', (select u.email from auth.users u where u.id = v_uid),
    'name', private.admin_name(v_uid),
    'avatarPath', (select p.avatar_path from public.profiles p where p.user_id = v_uid),
    'role', jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name),
    'permissions', to_jsonb(private.admin_perms()),
    'twoFactorEnabled', v_mfa,
    'twoFactorRequired', v_req,
    'twoFactorSetupRequired', v_req and not v_mfa,
    'twoFactorChallengeRequired', v_mfa and v_aal <> 'aal2',
    'lastLoginAt', s.last_seen_at,
    'createdAt', s.created_at);
end $$;

create or replace function public.admin_permissions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.admin_staff s where s.user_id = (select auth.uid()) and s.status = 'active') then
    raise exception 'You don''t have access to this' using errcode = '42501';
  end if;
  return private.admin_catalog();
end $$;

-- ---------- roles ----------
create or replace function public.admin_roles_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.admin_can('staff.view') or private.admin_can('staff.manage')) then perform private.admin_require('staff.view'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'key', r.key, 'name', r.name, 'description', r.description,
      'permissions', to_jsonb(case when r.all_permissions then private.admin_all_perms() else r.permissions end),
      'allPermissions', r.all_permissions, 'system', r.system,
      'staffCount', (select count(*) from public.admin_staff s where s.role_id = r.id),
      'updatedAt', r.updated_at) order by r.sort, r.name)
    from public.admin_roles r), '[]');
end $$;

-- New role (p_id null) or edit a custom one. You can't give a role more than you have yourself.
create or replace function public.admin_role_save(p_id uuid, p_name text, p_description text, p_permissions text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_perms text[]; v_mine text[] := private.admin_perms(); r public.admin_roles; v_key text;
begin
  perform private.admin_require('roles.manage');
  select coalesce(array_agg(distinct x), '{}') into v_perms from unnest(coalesce(p_permissions, '{}')) x where x = any(private.admin_all_perms());
  if char_length(v_name) not between 2 and 40 then raise exception 'Give the role a name of 2 to 40 characters' using errcode = '22023'; end if;
  if cardinality(v_perms) = 0 then raise exception 'Pick at least one permission' using errcode = '22023'; end if;
  if not (v_perms <@ v_mine) then raise exception 'You can only give permissions you have yourself' using errcode = '42501'; end if;
  if p_id is null then
    v_key := 'custom-' || substr(md5(gen_random_uuid()::text), 1, 8);
    insert into public.admin_roles (key, name, description, permissions) values (v_key, v_name, left(btrim(coalesce(p_description, '')), 200), v_perms)
    returning * into r;
    perform private.admin_log('role.create', 'role', r.id::text, 'Created role ' || r.name, null, jsonb_build_object('permissions', v_perms));
  else
    select * into r from public.admin_roles x where x.id = p_id for update;
    if not found then raise exception 'That role no longer exists' using errcode = 'P0002'; end if;
    if r.system then raise exception 'Built-in roles can''t be changed' using errcode = '42501'; end if;
    update public.admin_roles set name = v_name, description = left(btrim(coalesce(p_description, '')), 200), permissions = v_perms, updated_at = now()
    where id = p_id;
    perform private.admin_log('role.update', 'role', p_id::text, 'Edited role ' || v_name, null,
      jsonb_build_object('before', to_jsonb(r.permissions), 'after', to_jsonb(v_perms)));
  end if;
  return jsonb_build_object('id', r.id);
end $$;

create or replace function public.admin_role_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare r public.admin_roles;
begin
  perform private.admin_require('roles.manage');
  select * into r from public.admin_roles x where x.id = p_id for update;
  if not found then return false; end if;
  if r.system then raise exception 'Built-in roles can''t be deleted' using errcode = '42501'; end if;
  if exists (select 1 from public.admin_staff s where s.role_id = p_id) then
    raise exception 'Move its people to another role first' using errcode = '23503';
  end if;
  delete from public.admin_roles where id = p_id;
  perform private.admin_log('role.delete', 'role', p_id::text, 'Deleted role ' || r.name);
  return true;
end $$;

-- ---------- staff ----------
create or replace function private.admin_staff_json(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.user_id, 'email', u.email, 'name', private.admin_name(s.user_id),
    'avatarPath', (select p.avatar_path from public.profiles p where p.user_id = s.user_id),
    'status', upper(s.status), 'role', jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name),
    'twoFactorEnabled', exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified'),
    'lastLoginAt', s.last_seen_at, 'lastSignInAt', u.last_sign_in_at, 'createdAt', s.created_at,
    'addedBy', case when s.added_by is null then null else jsonb_build_object('id', s.added_by, 'name', private.admin_name(s.added_by)) end)
  from public.admin_staff s join public.admin_roles r on r.id = s.role_id join auth.users u on u.id = s.user_id
  where s.user_id = p_user
$$;

create or replace function public.admin_staff_list(p_q text default '', p_status text default '', p_role uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := lower(btrim(coalesce(p_q, '')));
begin
  perform private.admin_require('staff.view');
  return coalesce((select jsonb_agg(private.admin_staff_json(s.user_id) order by r.sort, s.created_at)
    from public.admin_staff s join public.admin_roles r on r.id = s.role_id join auth.users u on u.id = s.user_id
    where (v_q = '' or lower(u.email) like '%' || v_q || '%' or lower(private.admin_name(s.user_id)) like '%' || v_q || '%')
      and (coalesce(p_status, '') = '' or upper(s.status) = upper(p_status))
      and (p_role is null or s.role_id = p_role)), '[]');
end $$;

create or replace function public.admin_staff_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if p_id <> (select auth.uid()) then perform private.admin_require('staff.view'); end if;
  v := private.admin_staff_json(p_id);
  if v is null then raise exception 'Not on the staff' using errcode = 'P0002'; end if;
  return v || jsonb_build_object('sessions', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'userAgent', x.user_agent, 'ip', host(x.ip), 'aal', x.aal::text, 'signedInAt', x.created_at,
      'lastUsedAt', coalesce(x.refreshed_at at time zone 'UTC', x.updated_at)) order by x.created_at desc), '[]')
    from auth.sessions x where x.user_id = p_id));
end $$;

-- Checks shared by every staff change: who may hand out which role.
create or replace function private.admin_check_role_grant(p_role uuid)
returns public.admin_roles language plpgsql stable security definer set search_path = '' as $$
declare r public.admin_roles; v_perms text[];
begin
  select * into r from public.admin_roles x where x.id = p_role;
  if not found then raise exception 'Pick a role' using errcode = '22023'; end if;
  if r.key = 'owner' and not private.admin_is_owner((select auth.uid())) then
    raise exception 'Only owners can make someone an owner' using errcode = '42501';
  end if;
  v_perms := case when r.all_permissions then private.admin_all_perms() else r.permissions end;
  if not (v_perms <@ private.admin_perms()) then
    raise exception 'You can only give a role with permissions you have yourself' using errcode = '42501';
  end if;
  return r;
end $$;

create or replace function private.admin_check_target(p_user uuid)
returns public.admin_staff language plpgsql stable security definer set search_path = '' as $$
declare s public.admin_staff;
begin
  select * into s from public.admin_staff x where x.user_id = p_user;
  if not found then raise exception 'Not on the staff' using errcode = 'P0002'; end if;
  if p_user = (select auth.uid()) then raise exception 'You can''t change your own access. Ask another owner.' using errcode = '42501'; end if;
  if private.admin_is_owner(p_user) and not private.admin_is_owner((select auth.uid())) then
    raise exception 'Only owners can change an owner' using errcode = '42501';
  end if;
  return s;
end $$;

-- Adds a player as staff. They must have signed in to Game Night with that e-mail at least once.
create or replace function public.admin_staff_add(p_email text, p_role uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; r public.admin_roles; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform private.admin_require('staff.manage');
  r := private.admin_check_role_grant(p_role);
  select u.id into v_uid from auth.users u where lower(u.email) = v_email and not coalesce(u.is_anonymous, false) limit 1;
  if v_uid is null then
    raise exception 'No Game Night account uses %. Ask them to sign in to the game once with it, then add them.', v_email using errcode = 'P0002';
  end if;
  if exists (select 1 from public.admin_staff s where s.user_id = v_uid) then
    raise exception '% is already on the staff', v_email using errcode = '23505';
  end if;
  insert into public.admin_staff (user_id, role_id, added_by) values (v_uid, r.id, (select auth.uid()));
  perform private.admin_log('staff.add', 'staff', v_uid::text, 'Added ' || private.admin_name(v_uid) || ' as ' || r.name);
  return private.admin_staff_json(v_uid);
end $$;

create or replace function public.admin_staff_set_role(p_id uuid, p_role uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.admin_staff; r public.admin_roles; v_old text;
begin
  perform private.admin_require('staff.manage');
  s := private.admin_check_target(p_id);
  r := private.admin_check_role_grant(p_role);
  select x.name into v_old from public.admin_roles x where x.id = s.role_id;
  update public.admin_staff set role_id = r.id where user_id = p_id;
  perform private.admin_log('staff.role', 'staff', p_id::text, private.admin_name(p_id) || ': ' || v_old || ' → ' || r.name);
  return private.admin_staff_json(p_id);
end $$;

create or replace function public.admin_staff_set_status(p_id uuid, p_active boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.admin_staff;
begin
  perform private.admin_require('staff.manage');
  s := private.admin_check_target(p_id);
  update public.admin_staff set status = case when p_active then 'active' else 'disabled' end where user_id = p_id;
  perform private.admin_log(case when p_active then 'staff.enable' else 'staff.disable' end, 'staff', p_id::text,
    case when p_active then 'Gave access back to ' else 'Disabled ' end || private.admin_name(p_id), p_reason);
  return private.admin_staff_json(p_id);
end $$;

create or replace function public.admin_staff_remove(p_id uuid, p_reason text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare s public.admin_staff; v_name text;
begin
  perform private.admin_require('staff.manage');
  s := private.admin_check_target(p_id);
  v_name := private.admin_name(p_id);
  delete from public.admin_staff where user_id = p_id;
  perform private.admin_log('staff.remove', 'staff', p_id::text, 'Removed ' || v_name || ' from the staff', p_reason);
  return true;
end $$;

-- Signs a staff member (or, from the Players pages later, a player) out of every device.
create or replace function public.admin_staff_sign_out(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_require('staff.manage');
  perform private.admin_check_target(p_id);
  delete from auth.sessions where user_id = p_id;
  perform private.admin_log('staff.sign_out', 'staff', p_id::text, 'Signed ' || private.admin_name(p_id) || ' out everywhere');
  return true;
end $$;

-- For a lost phone: removes their authenticator apps and signs them out, so they sign in with the e-mail code
-- and set two-factor up again.
create or replace function public.admin_staff_reset_2fa(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_require('staff.manage');
  perform private.admin_check_target(p_id);
  delete from auth.mfa_factors where user_id = p_id;
  delete from auth.sessions where user_id = p_id;
  perform private.admin_log('staff.reset_2fa', 'staff', p_id::text, 'Reset two-factor for ' || private.admin_name(p_id));
  return true;
end $$;

-- Your own sign-ins (Your account → Where you're signed in). Only your own sessions, never anyone else's.
create or replace function public.admin_my_sessions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_cur text := (select auth.jwt()) ->> 'session_id';
begin
  if not exists (select 1 from public.admin_staff s where s.user_id = v_uid and s.status = 'active') then
    raise exception 'You don''t have access to this' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'userAgent', x.user_agent, 'ip', host(x.ip), 'aal', x.aal::text,
      'signedInAt', x.created_at, 'lastUsedAt', coalesce(x.refreshed_at at time zone 'UTC', x.updated_at),
      'current', x.id::text = v_cur) order by x.created_at desc), '[]')
    from auth.sessions x where x.user_id = v_uid);
end $$;

-- Ends one of your own sessions (p_id null = every one except this browser).
create or replace function public.admin_my_session_end(p_id uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_cur text := (select auth.jwt()) ->> 'session_id'; v_n integer;
begin
  if not exists (select 1 from public.admin_staff s where s.user_id = v_uid and s.status = 'active') then
    raise exception 'You don''t have access to this' using errcode = '42501';
  end if;
  delete from auth.sessions x where x.user_id = v_uid
    and (case when p_id is null then x.id::text is distinct from v_cur else x.id = p_id end);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Panel security: require two-factor sign-in for every staff member.
create or replace function public.admin_security_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.admin_staff s where s.user_id = (select auth.uid()) and s.status = 'active') then
    raise exception 'You don''t have access to this' using errcode = '42501';
  end if;
  return (select jsonb_build_object('require2fa', a.require_2fa, 'updatedAt', a.updated_at) from public.admin_settings a);
end $$;

create or replace function public.admin_security_set(p_require_2fa boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_require('staff.manage');
  if p_require_2fa and not exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified') then
    raise exception 'Turn on two-factor for your own account first, or you''ll lock yourself out' using errcode = '22023';
  end if;
  update public.admin_settings set require_2fa = coalesce(p_require_2fa, false), updated_at = now(), updated_by = (select auth.uid());
  perform private.admin_log('settings.security', 'settings', 'require_2fa',
    case when p_require_2fa then 'Required two-factor sign-in for staff' else 'Made two-factor sign-in optional for staff' end);
  return public.admin_security_get();
end $$;

-- ---------- audit log ----------
create or replace function public.admin_audit_list(p_cursor bigint default null, p_limit integer default 50, p_q text default '',
  p_action text default '', p_actor uuid default null, p_target_type text default '', p_target_id text default '',
  p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lim int := least(greatest(coalesce(p_limit, 50), 1), 100); v_q text := lower(btrim(coalesce(p_q, ''))); v_items jsonb; v_n int;
begin
  -- Anyone may read the entries about a player they can see (the History tab); the full log needs audit.view.
  if not (private.admin_can('audit.view') or (coalesce(p_target_type, '') = 'player' and private.admin_can('players.view'))) then
    perform private.admin_require('audit.view');
  end if;
  with rows as (
    select a.* from public.admin_audit a
    where (p_cursor is null or a.id < p_cursor)
      and (v_q = '' or lower(a.summary) like '%' || v_q || '%' or lower(a.actor_name) like '%' || v_q || '%' or a.target_id = v_q)
      and (coalesce(p_action, '') = '' or a.action like p_action || '%')
      and (p_actor is null or a.actor_id = p_actor)
      and (coalesce(p_target_type, '') = '' or a.target_type = p_target_type)
      and (coalesce(p_target_id, '') = '' or a.target_id = p_target_id)
      and (p_from is null or a.at >= (p_from::timestamp at time zone 'Asia/Karachi'))
      and (p_to is null or a.at < ((p_to + 1)::timestamp at time zone 'Asia/Karachi'))
    order by a.id desc limit v_lim + 1)
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.at, 'actorId', r.actor_id, 'actorName', r.actor_name,
           'action', r.action, 'targetType', r.target_type, 'targetId', r.target_id, 'summary', r.summary,
           'reason', r.reason, 'details', r.details) order by r.id desc) filter (where rn <= v_lim), '[]'), count(*)
    into v_items, v_n
  from (select rows.*, row_number() over (order by rows.id desc) rn from rows) r;
  return jsonb_build_object('items', v_items,
    'nextCursor', case when v_n > v_lim then (v_items -> (v_lim - 1) ->> 'id') end);
end $$;

-- The kinds of change in the audit log, most common first (for the filter).
create or replace function public.admin_audit_actions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('audit.view');
  return (select coalesce(jsonb_agg(jsonb_build_object('action', z.action, 'count', z.n) order by z.n desc, z.action), '[]')
    from (select a.action, count(*) n from public.admin_audit a group by a.action) z);
end $$;

-- ---------- dashboard ----------
create or replace function public.admin_dashboard(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := least(greatest(coalesce(p_days, 7), 1), 90);
  v_today date := private.today();
  v_from date := v_today - (v_days - 1);           -- this window: v_from .. today (Karachi days)
  v_prev date := v_from - v_days;                  -- the window before: v_prev .. v_from - 1
  v_t0 timestamptz := v_from::timestamp at time zone 'Asia/Karachi';
  v_tp timestamptz := v_prev::timestamp at time zone 'Asia/Karachi';
  v_cur jsonb; v_old jsonb; v_rows jsonb;
begin
  perform private.admin_require('dashboard.view');

  -- Per day: games finished, players who finished one, new players, and of those new players how many
  -- finished a game the next day. Days are Karachi days; both windows at once.
  select coalesce(jsonb_agg(to_jsonb(d) order by d.day), '[]') into v_rows from (
    select g.day,
      (select count(*) from public.game_results r where (r.finished_at at time zone 'Asia/Karachi')::date = g.day) as games,
      (select count(distinct x) from public.game_results r, unnest(r.player_ids) x where (r.finished_at at time zone 'Asia/Karachi')::date = g.day) as active,
      (select count(*) from public.profiles p where (p.created_at at time zone 'Asia/Karachi')::date = g.day) as signups,
      (select count(*) from public.profiles p where (p.created_at at time zone 'Asia/Karachi')::date = g.day and g.day < v_today
         and exists (select 1 from public.game_results r where p.user_id = any (r.player_ids) and (r.finished_at at time zone 'Asia/Karachi')::date = g.day + 1)) as came_back,
      (select count(*) from public.profiles p where (p.created_at at time zone 'Asia/Karachi')::date = g.day and g.day < v_today) as eligible
    from (select (v_prev + i)::date as day from generate_series(0, v_days * 2 - 1) i) g) d;

  select jsonb_build_object('games', coalesce(sum((e ->> 'games')::int), 0), 'active', coalesce(round(avg((e ->> 'active')::int)), 0),
      'signups', coalesce(sum((e ->> 'signups')::int), 0), 'cameBack', coalesce(sum((e ->> 'came_back')::int), 0),
      'cameBackEligible', coalesce(sum((e ->> 'eligible')::int), 0),
      'players', (select count(distinct x) from public.game_results r, unnest(r.player_ids) x where r.finished_at >= v_t0))
    into v_cur from jsonb_array_elements(v_rows) e where (e ->> 'day')::date >= v_from;
  select jsonb_build_object('games', coalesce(sum((e ->> 'games')::int), 0), 'active', coalesce(round(avg((e ->> 'active')::int)), 0),
      'signups', coalesce(sum((e ->> 'signups')::int), 0), 'cameBack', coalesce(sum((e ->> 'came_back')::int), 0),
      'cameBackEligible', coalesce(sum((e ->> 'eligible')::int), 0),
      'players', (select count(distinct x) from public.game_results r, unnest(r.player_ids) x where r.finished_at >= v_tp and r.finished_at < v_t0))
    into v_old from jsonb_array_elements(v_rows) e where (e ->> 'day')::date < v_from;

  return jsonb_build_object(
    'generatedAt', now(),
    'days', v_days,
    'current', v_cur,
    'previous', v_old,
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', e ->> 'day', 'games', (e ->> 'games')::int, 'active', (e ->> 'active')::int,
        'signups', (e ->> 'signups')::int) order by e ->> 'day'), '[]')
      from jsonb_array_elements(v_rows) e where (e ->> 'day')::date >= v_from),
    'live', jsonb_build_object(
      'online', (select count(*) from public.player_progress g where g.last_seen >= now() - interval '5 minutes'),
      'playingNow', (select count(*) from public.game_rooms r where r.status = 'playing' and r.updated_at > now() - interval '10 minutes'),
      'lobbiesNow', (select count(*) from public.game_rooms r where r.status = 'lobby' and r.updated_at > now() - interval '30 minutes'),
      'staffOnline', (select count(*) from public.admin_staff s where s.last_seen_at > now() - interval '15 minutes')),
    'totals', jsonb_build_object(
      'players', (select count(*) from public.profiles p join auth.users u on u.id = p.user_id where not coalesce(u.is_anonymous, false)),
      'guests', (select count(*) from auth.users u where coalesce(u.is_anonymous, false)),
      'coins', (select coalesce(sum(g.coins), 0) from public.player_progress g),
      'gems', (select coalesce(sum(g.gems), 0) from public.player_progress g),
      'clubs', (select count(*) from public.clubs),
      'tournamentsOpen', (select count(*) from public.tournaments t where t.status in ('registration', 'playing'))),
    'errorsDay', (select count(*) from public.client_errors e where e.at > now() - interval '24 hours'),
    'byGame', (select coalesce(jsonb_agg(jsonb_build_object('game', z.game, 'games', z.n) order by z.n desc), '[]')
      from (select r.game, count(*) n from public.game_results r where r.finished_at >= v_t0 group by r.game) z),
    'recentGames', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'game', r.game, 'roomName', r.room_name, 'finishedAt', r.finished_at,
        'players', jsonb_array_length(r.players), 'winners', to_jsonb(r.winner_names)) order by r.finished_at desc), '[]')
      from (select * from public.game_results r order by r.finished_at desc limit 8) r),
    'newPlayers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.user_id, 'name', p.name, 'avatarPath', p.avatar_path, 'createdAt', p.created_at)
        order by p.created_at desc), '[]')
      from (select * from public.profiles p order by p.created_at desc limit 8) p));
end $$;

-- ---------- first owner ----------
-- Run from the SQL editor only (no player can call it): select private.admin_make_owner('you@example.com');
create or replace function private.admin_make_owner(p_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_role uuid;
begin
  select u.id into v_uid from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1;
  if v_uid is null then return 'No account with that e-mail yet. Sign in to Game Night with it once, then run this again.'; end if;
  select r.id into v_role from public.admin_roles r where r.key = 'owner';
  insert into public.admin_staff (user_id, role_id, status) values (v_uid, v_role, 'active')
  on conflict (user_id) do update set role_id = v_role, status = 'active';
  insert into public.admin_audit (actor_id, actor_name, action, target_type, target_id, summary)
  values (null, 'SQL editor', 'staff.owner', 'staff', v_uid::text, 'Made ' || private.admin_name(v_uid) || ' an owner');
  return 'Done: ' || lower(btrim(p_email)) || ' is an owner. Open the admin panel and sign in.';
end $$;

-- ---------- access ----------
revoke all on function private.admin_make_owner(text) from public, anon, authenticated;
revoke all on function private.admin_catalog(), private.admin_all_perms(), private.admin_perms(uuid), private.admin_can(text),
  private.admin_require(text), private.admin_is_owner(uuid), private.admin_name(uuid),
  private.admin_log(text, text, text, text, text, jsonb), private.admin_mask(text), private.admin_staff_json(uuid),
  private.admin_check_role_grant(uuid), private.admin_check_target(uuid) from public, anon, authenticated;

do $$ declare f text; begin
  foreach f in array array[
    'public.admin_me()', 'public.admin_permissions()', 'public.admin_roles_list()',
    'public.admin_role_save(uuid, text, text, text[])', 'public.admin_role_delete(uuid)',
    'public.admin_staff_list(text, text, uuid)', 'public.admin_staff_get(uuid)', 'public.admin_staff_add(text, uuid)',
    'public.admin_staff_set_role(uuid, uuid)', 'public.admin_staff_set_status(uuid, boolean, text)',
    'public.admin_staff_remove(uuid, text)', 'public.admin_staff_sign_out(uuid)', 'public.admin_staff_reset_2fa(uuid)',
    'public.admin_security_get()', 'public.admin_security_set(boolean)',
    'public.admin_my_sessions()', 'public.admin_my_session_end(uuid)',
    'public.admin_audit_list(bigint, integer, text, text, uuid, text, text, date, date)', 'public.admin_audit_actions()', 'public.admin_dashboard(integer)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
