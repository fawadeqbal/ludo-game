-- 0077: the Android app on the website: the download link, set in the admin panel, and a count of downloads.
-- Run this once in the Supabase SQL Editor, after 0076. Safe to run twice.
--
-- Additive: site_config() and the admin_site_app functions are new. site_track() also keeps a new kind of event, 'download',
-- and site_totals() has two new numbers. Everything else about them is as in 0051.
--
-- The website asks site_config() where the app is. The link can be an APK file, or a GitHub "latest release" page
-- (https://github.com/OWNER/REPO/releases/latest): then the website always gives out the newest APK by itself.
-- Off by default, so the website says "coming soon" until staff add a link and switch it on.

-- ---------- settings ----------
create table if not exists public.site_settings (
  id boolean primary key default true check (id),
  android_on boolean not null default false,
  android_url text check (char_length(android_url) <= 500 and android_url ~ '^https://[^[:space:]<>"]+$'),
  android_version text check (char_length(android_version) between 1 and 30),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (not android_on or android_url is not null)
);
insert into public.site_settings (id) values (true) on conflict do nothing;
alter table public.site_settings enable row level security;
revoke all on public.site_settings from public, anon, authenticated;

-- What the website reads. Anyone may call it: it only holds what the website shows. android is null while it's off.
create or replace function public.site_config()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('android', (
    select jsonb_build_object('url', s.android_url, 'version', s.android_version, 'updatedAt', s.updated_at)
    from public.site_settings s where s.id and s.android_on))
$$;
revoke all on function public.site_config() from public;
grant execute on function public.site_config() to anon, authenticated;

-- ---------- counting downloads ----------
alter table public.site_visits add column if not exists downloads int not null default 0;
alter table public.site_events drop constraint if exists site_events_kind_check;
alter table public.site_events add constraint site_events_kind_check check (kind in ('view', 'click', 'download'));

create or replace function public.site_track(p_key text, p_events jsonb, p_info jsonb default '{}'::jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare
  e jsonb;
  n int := 0;
  v_id text; u_id text; k text; p text; b text; t text; s int;
  i jsonb := coalesce(p_info, '{}'::jsonb);
  txt constant text := '^[A-Za-z0-9_-]{8,40}$';
  cut text;
begin
  if p_key is null or p_key is distinct from (select x.key from private.site_key x) then return 0; end if;
  if jsonb_typeof(p_events) <> 'array' then return 0; end if;
  for e in select value from jsonb_array_elements(p_events) with ordinality as a(value, o) where o <= 10 loop
    v_id := e ->> 'v'; u_id := e ->> 'u'; k := e ->> 'k';
    if v_id is null or v_id !~ txt or u_id is null or u_id !~ txt then continue; end if;
    begin  -- one bad event is skipped; the rest are kept
    p := left(coalesce(nullif(e ->> 'p', ''), '/'), 200);
    b := case when (e ->> 'b') ~ '^[a-z0-9_]{1,40}$' then e ->> 'b' end;
    t := left(e ->> 't', 80);
    if k = 'view' then
      insert into public.site_visits as sv (id, visitor_id, landing_path, source, medium, campaign, referrer_host, country, region, city, device, os, browser, lang)
      values (v_id, u_id, p,
        left(coalesce(nullif(i ->> 'source', ''), 'direct'), 60), left(coalesce(nullif(i ->> 'medium', ''), 'direct'), 30),
        left(nullif(i ->> 'campaign', ''), 60), left(nullif(i ->> 'referrer_host', ''), 100),
        case when (i ->> 'country') ~ '^[A-Z]{2}$' then i ->> 'country' end, left(nullif(i ->> 'region', ''), 80), left(nullif(i ->> 'city', ''), 80),
        case when i ->> 'device' in ('phone', 'tablet', 'computer') then i ->> 'device' else 'computer' end,
        left(coalesce(nullif(i ->> 'os', ''), 'Other'), 30), left(coalesce(nullif(i ->> 'browser', ''), 'Other'), 30),
        case when (i ->> 'lang') ~ '^[a-z]{2}$' then i ->> 'lang' end)
      on conflict (id) do update set pages = sv.pages + 1, last_at = now();
      insert into public.site_events (visit_id, kind, path) values (v_id, 'view', p);
      n := n + 1;
    elsif k = 'click' then
      update public.site_visits set clicks = clicks + 1, last_button = b, last_at = now() where id = v_id;
      if found then
        insert into public.site_events (visit_id, kind, path, button, target) values (v_id, 'click', p, b, t);
        n := n + 1;
      end if;
    elsif k = 'download' then
      update public.site_visits set downloads = downloads + 1, last_at = now() where id = v_id;
      if found then
        insert into public.site_events (visit_id, kind, path, button, target) values (v_id, 'download', p, b, t);
        n := n + 1;
      end if;
    elsif k = 'leave' then
      s := least(greatest(coalesce((e ->> 's')::numeric, 0), 0), 3600)::int;
      update public.site_visits set seconds = s, last_at = now() where id = v_id and s > seconds;
      if found then n := n + 1; end if;
    end if;
    exception when others then null;
    end;
  end loop;
  -- Now and then, clear what's past keeping.
  if random() < 0.01 then
    delete from public.site_events where at < now() - interval '90 days';
    delete from public.site_visits where started_at < now() - interval '400 days';
  end if;
  return n;
end $$;

-- Downloading the app also makes a visit "engaged".
create or replace function private.site_totals(p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'visitors', count(distinct v.visitor_id),
    'visits', count(*),
    'pageViews', coalesce(sum(v.pages), 0),
    'engaged', count(*) filter (where v.pages >= 2 or v.seconds >= 10 or v.clicks > 0 or v.downloads > 0),
    'clicked', count(*) filter (where v.clicks > 0),
    'clicks', coalesce(sum(v.clicks), 0),
    'bounced', count(*) filter (where v.pages = 1 and v.clicks = 0 and v.downloads = 0),
    'downloaded', count(*) filter (where v.downloads > 0),
    'downloads', coalesce(sum(v.downloads), 0),
    'medianSeconds', coalesce(round(percentile_cont(0.5) within group (order by v.seconds) filter (where v.seconds > 0))::int, 0))
  from public.site_visits v where v.started_at >= p_from and v.started_at < p_to
$$;

-- ---------- admin panel → Website ----------
create or replace function private.admin_site_app_json(p_days int)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', s.android_on, 'url', s.android_url, 'version', s.android_version, 'updatedAt', s.updated_at,
    'updatedBy', case when s.updated_by is not null then private.admin_name(s.updated_by) end,
    'buttons', coalesce((
      select jsonb_agg(jsonb_build_object('button', x.button, 'path', x.path, 'downloads', x.n, 'visits', x.v) order by x.n desc, x.button, x.path)
      from (select coalesce(e.button, 'link') as button, e.path, count(*) as n, count(distinct e.visit_id) as v from public.site_events e
            where e.kind = 'download' and e.at >= now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
            group by 1, 2 order by 3 desc limit 20) x), '[]'::jsonb))
  from public.site_settings s where s.id
$$;
revoke all on function private.admin_site_app_json(int) from public, anon, authenticated;

create or replace function public.admin_site_app(p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('dashboard.view');
  return private.admin_site_app_json(p_days);
end $$;

-- p: any of {"on": true, "url": "https://...", "version": "1.2.0"}. An empty url or version clears it.
create or replace function public.admin_site_app_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.site_settings; v_on boolean; v_url text; v_ver text; v_changes text[] := '{}';
begin
  perform private.admin_require('content.edit');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  select * into s from public.site_settings where id for update;
  v_on := case when jsonb_typeof(p -> 'on') = 'boolean' then (p ->> 'on')::boolean else s.android_on end;
  v_url := case when p ? 'url' then nullif(btrim(p ->> 'url'), '') else s.android_url end;
  v_ver := case when p ? 'version' then nullif(btrim(p ->> 'version'), '') else s.android_version end;
  if v_url is not null and (char_length(v_url) > 500 or v_url !~ '^https://[^[:space:]<>"]+$') then
    raise exception 'The link must start with https:// and have no spaces' using errcode = '22023';
  end if;
  if char_length(v_ver) > 30 then raise exception 'The version can be up to 30 characters' using errcode = '22023'; end if;
  if v_on and v_url is null then raise exception 'Add the download link before you switch it on' using errcode = '22023'; end if;
  if v_on <> s.android_on then v_changes := v_changes || case when v_on then 'Android download on' else 'Android download off' end; end if;
  if v_url is distinct from s.android_url then v_changes := v_changes || 'Download link'::text; end if;
  if v_ver is distinct from s.android_version then v_changes := v_changes || 'Version'::text; end if;
  if cardinality(v_changes) > 0 then
    update public.site_settings set android_on = v_on, android_url = v_url, android_version = v_ver, updated_at = now(), updated_by = (select auth.uid()) where id;
    perform private.admin_log('site.app', 'settings', 'website', array_to_string(v_changes, ', '), p_reason,
      jsonb_build_object('old', jsonb_build_object('on', s.android_on, 'url', s.android_url, 'version', s.android_version),
                         'new', jsonb_build_object('on', v_on, 'url', v_url, 'version', v_ver)));
  end if;
  return private.admin_site_app_json(7);
end $$;

revoke all on function public.admin_site_app(int), public.admin_site_app_save(jsonb, text) from public, anon;
grant execute on function public.admin_site_app(int), public.admin_site_app_save(jsonb, text) to authenticated;
