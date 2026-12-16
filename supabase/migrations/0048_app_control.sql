-- 0048: run the app from the admin panel: feature switches, maintenance mode, announcements, push messages and app text.
-- Run this once in the Supabase SQL editor, after 0001-0047. Safe to run twice.
--
-- * Feature switches: turn tournaments, clubs, ranked, quick match, open rooms, chat, the store, lucky dice, lucky boxes,
--   the monthly calendar or invites off and on. The game hides the way in, and the database refuses anything new
--   (a new tournament, club, ranked or quick room, chat line, store buy, lucky dice play, box opening, calendar claim
--   or invite). What's already going on (a tournament in play, a game in a room) carries on.
-- * Maintenance mode: the game shows a "back soon" screen with your message. Staff still get in, to check things.
-- * Announcements: cards on the game's home screen, with a start and end time and an optional button to a screen.
-- * Push messages: send a notification to every player with notifications on, players active lately, or one player.
-- * App text: change any English line on screen, or its Urdu translation, without an app update.
-- The game reads all of this from public.app_config() when it opens and every few minutes.

-- ---------- settings ----------
create table if not exists public.app_control (
  id boolean primary key default true check (id),
  maintenance boolean not null default false,
  maintenance_title text not null default 'Back soon' check (char_length(maintenance_title) between 1 and 60),
  maintenance_message text not null default 'We''re making Game Night better. Try again in a few minutes.' check (char_length(maintenance_message) between 1 and 300),
  maintenance_until timestamptz,
  features jsonb not null default '{}'::jsonb,   -- {"tournaments": false} switches tournaments off; anything missing is on
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.app_control (id) values (true) on conflict do nothing;

create table if not exists public.app_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  body text not null default '' check (char_length(body) <= 400),
  tone text not null default 'info' check (tone in ('info', 'good', 'warn')),
  cta_label text check (char_length(cta_label) between 1 and 30),
  cta_href text check (cta_href ~ '^#/[A-Za-z0-9/_-]*$'),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index if not exists app_announcements_live_idx on public.app_announcements (active, starts_at desc);

-- One line of the app. key: the English words exactly as they show on screen.
create table if not exists public.app_text (
  key text primary key check (char_length(key) between 1 and 300),
  en text check (char_length(en) between 1 and 300),
  ur text check (char_length(ur) between 1 and 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (en is not null or ur is not null)
);

create table if not exists public.admin_push_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by_id uuid references auth.users(id) on delete set null,
  audience text not null,
  title text not null,
  body text not null,
  url text,
  players int not null,
  devices int not null
);

alter table public.app_control enable row level security;
alter table public.app_announcements enable row level security;
alter table public.app_text enable row level security;
alter table public.admin_push_log enable row level security;
revoke all on public.app_control, public.app_announcements, public.app_text, public.admin_push_log from public, anon, authenticated;

-- ---------- feature switches ----------
create or replace function private.feature_names()
returns jsonb language sql immutable set search_path = '' as $$
  select '{"tournaments": "Tournaments", "clubs": "Clubs", "ranked": "Ranked", "quick": "Quick match", "open_rooms": "Open rooms",
    "chat": "Room chat", "store": "Store", "lucky": "Lucky dice", "boxes": "Lucky boxes", "calendar": "Monthly calendar", "invite": "Invite friends"}'::jsonb
$$;

create or replace function private.feature_on(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select (c.features ->> p_key)::boolean from public.app_control c where c.id), true)
$$;

-- Refuses new things for a feature that's off. TG_ARGV[0]: the feature.
create or replace function private.feature_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_key text := tg_argv[0];
begin
  if tg_table_name = 'game_rooms' then
    v_key := case when new.match_id is not null then null when new.kind = 'ranked' then 'ranked' when new.kind = 'quick' then 'quick' end;
    if v_key is null and new.is_public and (tg_op = 'INSERT' or not coalesce(old.is_public, false)) then v_key := 'open_rooms'; end if;
  end if;
  if v_key is not null and not private.feature_on(v_key) then
    raise exception '% is switched off for now. Try again later.', coalesce(private.feature_names() ->> v_key, v_key) using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$ declare t text[]; begin
  foreach t slice 1 in array array[
    array['tournaments', 'tournaments', 'insert'], array['clubs', 'clubs', 'insert'], array['club_members', 'clubs', 'insert'],
    array['game_rooms', 'rooms', 'insert or update of is_public'], array['store_buys', 'store', 'insert'], array['lucky_plays', 'lucky', 'insert'],
    array['box_opens', 'boxes', 'insert'], array['calendar_claims', 'calendar', 'insert or update'], array['referrals', 'invite', 'insert']]
  loop
    execute format('drop trigger if exists feature_guard on public.%I', t[1]);
    execute format('create trigger feature_guard before %s on public.%I for each row execute function private.feature_guard(%L)', t[3], t[1], t[2]);
  end loop;
end $$;

-- Chat: muted, banned, or chat switched off.
create or replace function private.chat_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz;
begin
  if not private.feature_on('chat') then
    raise exception 'Room chat is switched off for now' using errcode = 'P0001';
  end if;
  select m.until into v_until from public.player_mutes m where m.user_id = new.user_id and m.until > now();
  if v_until is not null then
    raise exception 'You''re muted in chat until %', to_char(v_until at time zone 'Asia/Karachi', 'DD Mon, HH12:MI AM')
      using errcode = 'P0001';
  end if;
  if exists (select 1 from auth.users u where u.id = new.user_id and u.banned_until > now()) then
    raise exception 'This account is banned' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ---------- what the game reads ----------
-- Anyone may call it, signed in or not: it holds nothing private. staff: the caller can use the admin panel,
-- so maintenance mode lets them in.
create or replace function public.app_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.app_control;
begin
  select * into c from public.app_control where id;
  return jsonb_build_object(
    'maintenance', case when coalesce(c.maintenance, false) and (c.maintenance_until is null or c.maintenance_until > now())
      then jsonb_build_object('title', c.maintenance_title, 'message', c.maintenance_message, 'until', c.maintenance_until) end,
    'features', (select coalesce(jsonb_object_agg(k, private.feature_on(k)), '{}') from jsonb_object_keys(private.feature_names()) k),
    'announcements', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'tone', a.tone,
        'ctaLabel', a.cta_label, 'ctaHref', a.cta_href) order by a.starts_at desc), '[]')
      from (select * from public.app_announcements a where a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
            order by a.starts_at desc limit 3) a),
    'text', jsonb_build_object(
      'en', (select coalesce(jsonb_object_agg(t.key, t.en), '{}') from public.app_text t where t.en is not null),
      'ur', (select coalesce(jsonb_object_agg(t.key, t.ur), '{}') from public.app_text t where t.ur is not null)),
    'staff', (select auth.uid()) is not null and private.admin_can('dashboard.view'),
    'at', now());
end;
$$;

-- ---------- admin: settings ----------
create or replace function private.admin_control_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('maintenance', c.maintenance, 'maintenanceTitle', c.maintenance_title, 'maintenanceMessage', c.maintenance_message,
    'maintenanceUntil', c.maintenance_until,
    'features', (select jsonb_agg(jsonb_build_object('key', k, 'name', private.feature_names() ->> k, 'on', private.feature_on(k))
                 order by private.feature_names() ->> k) from jsonb_object_keys(private.feature_names()) k),
    'updatedAt', c.updated_at, 'updatedBy', case when c.updated_by is null then null else private.admin_name(c.updated_by) end)
  from public.app_control c where c.id
$$;

create or replace function public.admin_app_control()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can('ops.settings') then perform private.admin_require('dashboard.view'); end if;
  return private.admin_control_json();
end;
$$;

-- p: {maintenance, maintenanceTitle, maintenanceMessage, maintenanceUntil, features: {key: bool}}. Only the keys given change.
create or replace function public.admin_app_control_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.app_control; v_old jsonb; v_feat jsonb; k text; v_changes text[] := '{}'; v_title text; v_msg text; v_until timestamptz;
begin
  perform private.admin_require('ops.settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  select * into c from public.app_control where id for update;
  v_old := private.admin_control_json();
  v_feat := c.features;
  if p ? 'features' then
    if jsonb_typeof(p -> 'features') <> 'object' then raise exception 'Features must be a list of switches' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(p -> 'features') loop
      if not private.feature_names() ? k then raise exception 'Unknown feature: %', k using errcode = '22023'; end if;
      if jsonb_typeof(p -> 'features' -> k) <> 'boolean' then raise exception 'Switch % on or off', k using errcode = '22023'; end if;
      if private.feature_on(k) is distinct from (p -> 'features' ->> k)::boolean then
        v_changes := v_changes || ((private.feature_names() ->> k) || case when (p -> 'features' ->> k)::boolean then ' on' else ' off' end);
      end if;
      v_feat := case when (p -> 'features' ->> k)::boolean then v_feat - k else v_feat || jsonb_build_object(k, false) end;
    end loop;
  end if;
  v_title := case when p ? 'maintenanceTitle' then nullif(btrim(p ->> 'maintenanceTitle'), '') else c.maintenance_title end;
  v_msg := case when p ? 'maintenanceMessage' then nullif(btrim(p ->> 'maintenanceMessage'), '') else c.maintenance_message end;
  if v_title is null or char_length(v_title) > 60 then raise exception 'The heading needs 1 to 60 characters' using errcode = '22023'; end if;
  if v_msg is null or char_length(v_msg) > 300 then raise exception 'The message needs 1 to 300 characters' using errcode = '22023'; end if;
  v_until := case when p ? 'maintenanceUntil' then nullif(p ->> 'maintenanceUntil', '')::timestamptz else c.maintenance_until end;
  if p ? 'maintenance' and jsonb_typeof(p -> 'maintenance') = 'boolean' and (p ->> 'maintenance')::boolean <> c.maintenance then
    v_changes := v_changes || case when (p ->> 'maintenance')::boolean then 'Maintenance mode on' else 'Maintenance mode off' end;
  end if;
  update public.app_control set
    maintenance = case when p ? 'maintenance' and jsonb_typeof(p -> 'maintenance') = 'boolean' then (p ->> 'maintenance')::boolean else maintenance end,
    maintenance_title = v_title, maintenance_message = v_msg, maintenance_until = v_until,
    features = v_feat, updated_at = now(), updated_by = (select auth.uid())
  where id;
  if v_title is distinct from c.maintenance_title or v_msg is distinct from c.maintenance_message or v_until is distinct from c.maintenance_until then
    v_changes := v_changes || 'Maintenance message'::text;
  end if;
  if cardinality(v_changes) > 0 then
    perform private.admin_log('app.control', 'settings', 'app', left(array_to_string(v_changes, ', '), 300), p_reason,
      jsonb_build_object('old', v_old, 'new', private.admin_control_json()));
  end if;
  return private.admin_control_json();
end;
$$;

-- ---------- admin: announcements ----------
create or replace function private.admin_announcement_json(a public.app_announcements)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'tone', a.tone, 'ctaLabel', a.cta_label, 'ctaHref', a.cta_href,
    'startsAt', a.starts_at, 'endsAt', a.ends_at, 'active', a.active,
    'state', case when not a.active then 'off' when a.starts_at > now() then 'scheduled' when a.ends_at is not null and a.ends_at <= now() then 'ended' else 'live' end,
    'createdAt', a.created_at, 'createdBy', case when a.created_by is null then null else private.admin_name(a.created_by) end, 'updatedAt', a.updated_at)
$$;

create or replace function public.admin_announcements()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can('content.edit') then perform private.admin_require('dashboard.view'); end if;
  return (select coalesce(jsonb_agg(private.admin_announcement_json(a) order by a.starts_at desc), '[]') from public.app_announcements a);
end;
$$;

-- p_id null: a new one. p: {title, body, tone, ctaLabel, ctaHref, startsAt, endsAt, active}.
create or replace function public.admin_announcement_save(p_id uuid, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.app_announcements; v_old jsonb; v_title text := nullif(btrim(p ->> 'title'), ''); v_body text := btrim(coalesce(p ->> 'body', ''));
  v_tone text := coalesce(nullif(p ->> 'tone', ''), 'info'); v_label text := nullif(btrim(coalesce(p ->> 'ctaLabel', '')), '');
  v_href text := nullif(btrim(coalesce(p ->> 'ctaHref', '')), ''); v_start timestamptz; v_end timestamptz;
begin
  perform private.admin_require('content.edit');
  if v_title is null or char_length(v_title) > 80 then raise exception 'The title needs 1 to 80 characters' using errcode = '22023'; end if;
  if char_length(v_body) > 400 then raise exception 'Keep the text to 400 characters' using errcode = '22023'; end if;
  if v_tone not in ('info', 'good', 'warn') then raise exception 'Unknown style' using errcode = '22023'; end if;
  if (v_label is null) <> (v_href is null) then raise exception 'A button needs both its words and the screen it opens' using errcode = '22023'; end if;
  if v_label is not null and char_length(v_label) > 30 then raise exception 'Keep the button to 30 characters' using errcode = '22023'; end if;
  if v_href is not null and v_href !~ '^#/[A-Za-z0-9/_-]*$' then raise exception 'The button can only open a screen of the game, like #/tournaments' using errcode = '22023'; end if;
  begin
    v_start := coalesce(nullif(p ->> 'startsAt', '')::timestamptz, now());
    v_end := nullif(p ->> 'endsAt', '')::timestamptz;
  exception when others then raise exception 'Check the start and end times' using errcode = '22023';
  end;
  if v_end is not null and v_end <= v_start then raise exception 'It has to end after it starts' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.app_announcements (title, body, tone, cta_label, cta_href, starts_at, ends_at, active, created_by)
    values (v_title, v_body, v_tone, v_label, v_href, v_start, v_end, coalesce((p ->> 'active')::boolean, true), (select auth.uid()))
    returning * into a;
    perform private.admin_log('announcement.create', 'announcement', a.id::text, 'Posted announcement "' || a.title || '"', p_reason, private.admin_announcement_json(a));
  else
    select * into a from public.app_announcements where id = p_id for update;
    if not found then raise exception 'Announcement not found' using errcode = 'P0002'; end if;
    v_old := private.admin_announcement_json(a);
    update public.app_announcements set title = v_title, body = v_body, tone = v_tone, cta_label = v_label, cta_href = v_href,
      starts_at = v_start, ends_at = v_end, active = coalesce((p ->> 'active')::boolean, active), updated_at = now()
    where id = p_id returning * into a;
    perform private.admin_log('announcement.update', 'announcement', a.id::text, 'Edited announcement "' || a.title || '"', p_reason,
      jsonb_build_object('old', v_old, 'new', private.admin_announcement_json(a)));
  end if;
  return private.admin_announcement_json(a);
end;
$$;

create or replace function public.admin_announcement_delete(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.app_announcements;
begin
  perform private.admin_require('content.edit');
  delete from public.app_announcements where id = p_id returning * into a;
  if not found then raise exception 'Announcement not found' using errcode = 'P0002'; end if;
  perform private.admin_log('announcement.delete', 'announcement', a.id::text, 'Deleted announcement "' || a.title || '"', p_reason, private.admin_announcement_json(a));
end;
$$;

-- ---------- admin: app text ----------
create or replace function public.admin_app_text()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can('content.edit') then perform private.admin_require('dashboard.view'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('key', t.key, 'en', t.en, 'ur', t.ur, 'updatedAt', t.updated_at,
      'updatedBy', case when t.updated_by is null then null else private.admin_name(t.updated_by) end) order by t.key), '[]') from public.app_text t);
end;
$$;

-- Saves one line. Empty en and ur: back to the app's own words.
create or replace function public.admin_app_text_save(p_key text, p_en text, p_ur text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_key text := btrim(coalesce(p_key, '')); v_en text := nullif(btrim(coalesce(p_en, '')), ''); v_ur text := nullif(btrim(coalesce(p_ur, '')), '');
  t public.app_text; v_old public.app_text;
begin
  perform private.admin_require('content.edit');
  if v_key = '' or char_length(v_key) > 300 then raise exception 'Type the English words as they show in the app' using errcode = '22023'; end if;
  if char_length(coalesce(v_en, '')) > 300 or char_length(coalesce(v_ur, '')) > 300 then raise exception 'Keep each line to 300 characters' using errcode = '22023'; end if;
  if v_en = v_key then v_en := null; end if;
  select * into v_old from public.app_text where key = v_key;
  if v_en is null and v_ur is null then
    delete from public.app_text where key = v_key;
    if v_old.key is not null then
      perform private.admin_log('text.reset', 'text', left(v_key, 100), 'Put back the app''s own words for "' || left(v_key, 80) || '"', p_reason,
        jsonb_build_object('old', jsonb_build_object('en', v_old.en, 'ur', v_old.ur)));
    end if;
    return null;
  end if;
  insert into public.app_text as x (key, en, ur, updated_at, updated_by) values (v_key, v_en, v_ur, now(), (select auth.uid()))
  on conflict (key) do update set en = excluded.en, ur = excluded.ur, updated_at = now(), updated_by = excluded.updated_by
  returning * into t;
  if v_old.key is null or v_old.en is distinct from t.en or v_old.ur is distinct from t.ur then
    perform private.admin_log('text.save', 'text', left(v_key, 100), 'Changed the words for "' || left(v_key, 80) || '"', p_reason,
      jsonb_build_object('old', jsonb_build_object('en', v_old.en, 'ur', v_old.ur), 'new', jsonb_build_object('en', t.en, 'ur', t.ur)));
  end if;
  return jsonb_build_object('key', t.key, 'en', t.en, 'ur', t.ur, 'updatedAt', t.updated_at);
end;
$$;

-- ---------- admin: push messages ----------
-- p_audience: 'all' (everyone with notifications on), 'active7' (played or opened the game in the last 7 days), 'player'.
create or replace function private.admin_push_users(p_audience text, p_user uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct s.user_id), '{}') from public.push_subscriptions s
  where not private.admin_is_bot(s.user_id)
    and case p_audience
      when 'player' then s.user_id = p_user
      when 'active7' then exists (select 1 from public.player_progress g where g.user_id = s.user_id and g.last_seen > now() - interval '7 days')
      else true end
$$;

create or replace function public.admin_push_info()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can('ops.push') then perform private.admin_require('dashboard.view'); end if;
  return jsonb_build_object(
    'ready', exists (select 1 from private.push_config),
    'all', cardinality(private.admin_push_users('all', null)),
    'active7', cardinality(private.admin_push_users('active7', null)),
    'devices', (select count(*) from public.push_subscriptions s where not private.admin_is_bot(s.user_id)),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'by', case when l.by_id is null then null else private.admin_name(l.by_id) end,
        'audience', l.audience, 'title', l.title, 'body', l.body, 'url', l.url, 'players', l.players, 'devices', l.devices) order by l.at desc), '[]')
      from (select * from public.admin_push_log order by at desc limit 50) l));
end;
$$;

create or replace function public.admin_push_send(p_audience text, p_title text, p_body text, p_url text default null, p_user uuid default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_users uuid[]; v_title text := nullif(btrim(coalesce(p_title, '')), ''); v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_url text := coalesce(nullif(btrim(coalesce(p_url, '')), ''), '#/'); v_devices int; v_id bigint; v_who text;
  v_me uuid := (select auth.uid()); v_claims text; v_sub text;
begin
  perform private.admin_require('ops.push');
  if p_audience not in ('all', 'active7', 'player') then raise exception 'Pick who gets it' using errcode = '22023'; end if;
  if p_audience = 'player' and p_user is null then raise exception 'Pick the player' using errcode = '22023'; end if;
  if v_title is null or char_length(v_title) > 60 then raise exception 'The title needs 1 to 60 characters' using errcode = '22023'; end if;
  if v_body is null or char_length(v_body) > 180 then raise exception 'The message needs 1 to 180 characters' using errcode = '22023'; end if;
  if v_url !~ '^#/[A-Za-z0-9/_-]*$' then raise exception 'It can only open a screen of the game, like #/tournaments' using errcode = '22023'; end if;
  if not exists (select 1 from private.push_config) then raise exception 'Push notifications aren''t set up yet (see docs/push-notifications.md)' using errcode = '22023'; end if;
  if p_audience <> 'player' and exists (select 1 from public.admin_push_log l where l.audience <> 'player' and l.at > now() - interval '10 minutes') then
    raise exception 'A message went to many players in the last 10 minutes. Wait a little before sending another.' using errcode = '22023';
  end if;
  v_users := private.admin_push_users(p_audience, p_user);
  if cardinality(v_users) = 0 then
    raise exception '%', case when p_audience = 'player' then 'This player hasn''t turned notifications on' else 'Nobody in this group has notifications on' end using errcode = '22023';
  end if;
  select count(*) into v_devices from public.push_subscriptions s where s.user_id = any (v_users);
  insert into public.admin_push_log (by_id, audience, title, body, url, players, devices)
  values ((select auth.uid()), p_audience, v_title, v_body, v_url, cardinality(v_users), v_devices) returning id into v_id;
  -- private.push sends to everyone but the caller; a test message to yourself goes too.
  perform private.push(v_users, v_title, v_body, v_url, 'news:' || v_id);
  if v_me = any (v_users) then
    v_claims := current_setting('request.jwt.claims', true);
    v_sub := current_setting('request.jwt.claim.sub', true);
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform private.push(array[v_me], v_title, v_body, v_url, 'news:' || v_id);
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  end if;
  v_who := case p_audience when 'player' then private.admin_name(p_user) when 'active7' then 'players active in the last 7 days' else 'every player with notifications on' end;
  perform private.admin_log('push.send', case when p_audience = 'player' then 'player' else 'push' end, coalesce(p_user::text, v_id::text),
    'Sent "' || v_title || '" to ' || v_who || ' (' || cardinality(v_users) || case when cardinality(v_users) = 1 then ' player)' else ' players)' end,
    p_reason, jsonb_build_object('body', v_body, 'url', v_url, 'devices', v_devices));
  return jsonb_build_object('id', v_id, 'players', cardinality(v_users), 'devices', v_devices);
end;
$$;

-- ---------- access ----------
revoke all on function private.feature_names() from public, anon, authenticated;
revoke all on function private.feature_on(text) from public, anon, authenticated;
revoke all on function private.admin_control_json() from public, anon, authenticated;
revoke all on function private.admin_announcement_json(public.app_announcements) from public, anon, authenticated;
revoke all on function private.admin_push_users(text, uuid) from public, anon, authenticated;

revoke all on function public.app_config() from public;
grant execute on function public.app_config() to anon, authenticated;

do $$ declare f text; begin
  foreach f in array array[
    'public.admin_app_control()', 'public.admin_app_control_save(jsonb, text)',
    'public.admin_announcements()', 'public.admin_announcement_save(uuid, jsonb, text)', 'public.admin_announcement_delete(uuid, text)',
    'public.admin_app_text()', 'public.admin_app_text_save(text, text, text, text)',
    'public.admin_push_info()', 'public.admin_push_send(text, text, text, text, uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
