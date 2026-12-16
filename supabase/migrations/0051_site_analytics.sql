-- 0051: visits to the website (play.fawadiqbal.dev), for the admin panel's Website page.
-- Run this once in the Supabase SQL Editor, after 0050. Safe to run twice.
--
-- The website counts its own traffic, like Vibe's marketing site: page views, "Play now" clicks and time on site.
-- No cookies and no third parties. The browser keeps a random visitor id and the current visit in local storage;
-- the website's server (site/api/e.js on Vercel) adds where the visit came from, the country, region and city
-- (from Vercel, by network; the IP address is never stored) and the kind of device, and drops bots.
-- Only the website's server can write here: public.site_track() needs the key kept in private.site_key,
-- which the server has as its SITE_TRACK_KEY setting. Raw events are kept 90 days, visits about 13 months.

-- ---------- tables ----------
create table if not exists private.site_key (
  id boolean primary key default true check (id),
  key text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
);
insert into private.site_key (id) values (true) on conflict do nothing;
revoke all on private.site_key from public, anon, authenticated;

create table if not exists public.site_visits (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{8,40}$'),
  visitor_id text not null check (visitor_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  landing_path text not null default '/',
  source text not null default 'direct',
  medium text not null default 'direct',
  campaign text,
  referrer_host text,
  country text,
  region text,
  city text,
  device text not null default 'computer',
  os text not null default 'Other',
  browser text not null default 'Other',
  lang text,
  pages int not null default 1,
  seconds int not null default 0,
  clicks int not null default 0,
  last_button text
);
create index if not exists site_visits_started_idx on public.site_visits (started_at desc);
create index if not exists site_visits_last_idx on public.site_visits (last_at desc);

create table if not exists public.site_events (
  id bigint generated always as identity primary key,
  visit_id text not null references public.site_visits(id) on delete cascade,
  kind text not null check (kind in ('view', 'click')),
  path text not null,
  button text,
  target text,
  at timestamptz not null default now()
);
create index if not exists site_events_at_idx on public.site_events (at desc);
create index if not exists site_events_visit_idx on public.site_events (visit_id);

alter table public.site_visits enable row level security;
alter table public.site_events enable row level security;
revoke all on public.site_visits, public.site_events from public, anon, authenticated;

-- ---------- writing (the website's server only) ----------
-- p_events: up to 10 of {k: view|click|leave, v: visit id, u: visitor id, p: path, b: button, t: target, s: seconds}.
-- p_info: what the server worked out for a new visit: source, medium, campaign, referrer_host, country, region, city,
-- device, os, browser, lang. Returns how many events were kept. A wrong key keeps nothing.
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
revoke all on function public.site_track(text, jsonb, jsonb) from public;
grant execute on function public.site_track(text, jsonb, jsonb) to anon, authenticated;

-- ---------- reading (admin panel → Website) ----------
-- A visit is "engaged" when it read 2+ pages, stayed 10+ seconds or pressed Play.
create or replace function private.site_totals(p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'visitors', count(distinct v.visitor_id),
    'visits', count(*),
    'pageViews', coalesce(sum(v.pages), 0),
    'engaged', count(*) filter (where v.pages >= 2 or v.seconds >= 10 or v.clicks > 0),
    'clicked', count(*) filter (where v.clicks > 0),
    'clicks', coalesce(sum(v.clicks), 0),
    'bounced', count(*) filter (where v.pages = 1 and v.clicks = 0),
    'medianSeconds', coalesce(round(percentile_cont(0.5) within group (order by v.seconds) filter (where v.seconds > 0))::int, 0))
  from public.site_visits v where v.started_at >= p_from and v.started_at < p_to
$$;
revoke all on function private.site_totals(timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.admin_site_analytics(p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d int := least(greatest(coalesce(p_days, 7), 1), 365);
  t_to timestamptz := now();
  t_from timestamptz;
  t_prev timestamptz;
  tz constant text := 'Asia/Karachi';
begin
  perform private.admin_require('dashboard.view');
  -- "Today" starts at midnight Pakistan time; other windows are the last N days.
  t_from := case when d = 1 then date_trunc('day', now() at time zone tz) at time zone tz else now() - make_interval(days => d) end;
  t_prev := t_from - (t_to - t_from);
  return jsonb_build_object(
    'days', d,
    'generatedAt', now(),
    'totals', private.site_totals(t_from, t_to),
    'previous', private.site_totals(t_prev, t_from),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', g.day, 'visitors', coalesce(x.visitors, 0), 'visits', coalesce(x.visits, 0), 'clicked', coalesce(x.clicked, 0)) order by g.day)
      from (select generate_series((t_from at time zone tz)::date, (t_to at time zone tz)::date, interval '1 day')::date as day) g
      left join (select (v.started_at at time zone tz)::date as day, count(distinct v.visitor_id) as visitors, count(*) as visits, count(*) filter (where v.clicks > 0) as clicked
                 from public.site_visits v where v.started_at >= t_from and v.started_at < t_to group by 1) x on x.day = g.day), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(r order by (r ->> 'visits')::int desc) from (
        select jsonb_build_object('source', v.source, 'medium', v.medium, 'visitors', count(distinct v.visitor_id), 'visits', count(*),
          'engaged', count(*) filter (where v.pages >= 2 or v.seconds >= 10 or v.clicks > 0), 'clicked', count(*) filter (where v.clicks > 0)) r
        from public.site_visits v where v.started_at >= t_from and v.started_at < t_to group by v.source, v.medium order by count(*) desc limit 20) s), '[]'::jsonb),
    'campaigns', coalesce((
      select jsonb_agg(r order by (r ->> 'visits')::int desc) from (
        select jsonb_build_object('campaign', v.campaign, 'source', v.source, 'visits', count(*), 'clicked', count(*) filter (where v.clicks > 0)) r
        from public.site_visits v where v.started_at >= t_from and v.started_at < t_to and v.campaign is not null group by v.campaign, v.source order by count(*) desc limit 20) s), '[]'::jsonb),
    'landing', coalesce((
      select jsonb_agg(r order by (r ->> 'visits')::int desc) from (
        select jsonb_build_object('path', v.landing_path, 'visits', count(*), 'clicked', count(*) filter (where v.clicks > 0),
          'bounced', count(*) filter (where v.pages = 1 and v.clicks = 0)) r
        from public.site_visits v where v.started_at >= t_from and v.started_at < t_to group by v.landing_path order by count(*) desc limit 20) s), '[]'::jsonb),
    'pages', coalesce((
      select jsonb_agg(r order by (r ->> 'views')::int desc) from (
        select jsonb_build_object('path', e.path, 'views', count(*), 'visits', count(distinct e.visit_id)) r
        from public.site_events e where e.kind = 'view' and e.at >= t_from and e.at < t_to group by e.path order by count(*) desc limit 20) s), '[]'::jsonb),
    'buttons', coalesce((
      select jsonb_agg(r order by (r ->> 'clicks')::int desc) from (
        select jsonb_build_object('button', coalesce(e.button, 'link'), 'target', max(e.target), 'clicks', count(*), 'visits', count(distinct e.visit_id)) r
        from public.site_events e where e.kind = 'click' and e.at >= t_from and e.at < t_to group by coalesce(e.button, 'link') order by count(*) desc limit 20) s), '[]'::jsonb),
    'countries', coalesce((
      select jsonb_agg(r order by (r ->> 'visitors')::int desc) from (
        select jsonb_build_object('country', coalesce(v.country, '??'), 'visitors', count(distinct v.visitor_id), 'visits', count(*)) r
        from public.site_visits v where v.started_at >= t_from and v.started_at < t_to group by coalesce(v.country, '??') order by count(distinct v.visitor_id) desc limit 15) s), '[]'::jsonb),
    'cities', coalesce((
      select jsonb_agg(r order by (r ->> 'visitors')::int desc) from (
        select jsonb_build_object('city', v.city, 'region', max(v.region), 'country', v.country, 'visitors', count(distinct v.visitor_id)) r
        from public.site_visits v where v.started_at >= t_from and v.started_at < t_to and v.city is not null group by v.city, v.country order by count(distinct v.visitor_id) desc limit 15) s), '[]'::jsonb),
    'devices', jsonb_build_object(
      'device', private.site_split('device', t_from, t_to),
      'os', private.site_split('os', t_from, t_to),
      'browser', private.site_split('browser', t_from, t_to),
      'lang', private.site_split('lang', t_from, t_to)),
    'live', jsonb_build_object(
      'now', (select count(*) from public.site_visits v where v.last_at >= now() - interval '5 minutes'),
      'recent', coalesce((
        select jsonb_agg(r order by r ->> 'at' desc) from (
          select jsonb_build_object('at', v.last_at, 'startedAt', v.started_at, 'country', v.country, 'region', v.region, 'city', v.city,
            'source', v.source, 'path', v.landing_path, 'device', v.device, 'os', v.os, 'browser', v.browser, 'pages', v.pages, 'seconds', v.seconds,
            'button', v.last_button,
            'did', case when v.clicks > 0 then 'clicked' when v.last_at >= now() - interval '5 minutes' then 'reading' else 'left' end) r
          from public.site_visits v order by v.last_at desc limit 15) s), '[]'::jsonb))
  );
end $$;

create or replace function private.site_split(p_col text, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if p_col not in ('device', 'os', 'browser', 'lang') then return '[]'::jsonb; end if;
  execute format($q$
    select coalesce(jsonb_agg(jsonb_build_object('name', name, 'visitors', n) order by n desc), '[]'::jsonb)
    from (select coalesce(v.%1$I, '?') as name, count(distinct v.visitor_id) as n from public.site_visits v
          where v.started_at >= $1 and v.started_at < $2 group by 1 order by 2 desc limit 8) s $q$, p_col)
  into r using p_from, p_to;
  return r;
end $$;
revoke all on function private.site_split(text, timestamptz, timestamptz) from public, anon, authenticated;

revoke all on function public.admin_site_analytics(int) from public, anon;
grant execute on function public.admin_site_analytics(int) to authenticated;
