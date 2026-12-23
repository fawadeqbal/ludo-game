-- For the Flutter app: which phones the players use, for the admin panel.
-- The app says it once per start, after signing in. It is what the phone tells every app: maker, model, system, app
-- version, language, time zone, screen and memory. No advertising id, serial number, phone name, phone number, IP
-- address or place. The install id is random, made by the app, and gone when the app is deleted.
-- A device goes 12 months after its last start, or with the account.
-- Additive: no function or table the web app uses changes.

create table if not exists public.app_devices (
  user_id uuid not null references auth.users (id) on delete cascade,
  install_id uuid not null,
  platform text not null check (platform in ('android', 'ios')),
  brand text,
  model text,
  os_version text,
  app_version text,
  app_build text,
  language text,
  time_zone text,
  screen text,                 -- '1080 × 2400'
  memory_mb int check (memory_mb between 1 and 1000000),
  tablet boolean not null default false,
  emulator boolean not null default false,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, install_id)
);
create index if not exists app_devices_seen on public.app_devices (last_seen desc);
create index if not exists app_devices_install on public.app_devices (install_id);
alter table public.app_devices enable row level security;  -- only through the functions below
revoke all on public.app_devices from anon, authenticated;

-- The app of the caller started on this phone. p: platform, brand, model, os, version, build, language, zone, screen,
-- memory, tablet, emulator. Missing or odd values are left out, so an old or new app never fails here.
create or replace function public.device_seen(p_install uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_memory numeric;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_install is null or p ->> 'platform' is null or p ->> 'platform' not in ('android', 'ios') then return; end if;
  if p ->> 'memory' ~ '^[0-9]{1,6}$' then v_memory := nullif((p ->> 'memory')::int, 0); end if;
  insert into public.app_devices as d (user_id, install_id, platform, brand, model, os_version, app_version, app_build,
    language, time_zone, screen, memory_mb, tablet, emulator)
  values (v_uid, p_install, p ->> 'platform', private.device_text(p, 'brand'), private.device_text(p, 'model'),
    private.device_text(p, 'os'), private.device_text(p, 'version'), private.device_text(p, 'build'),
    private.device_text(p, 'language'), private.device_text(p, 'zone'), private.device_text(p, 'screen'), v_memory,
    coalesce(p -> 'tablet' = 'true', false), coalesce(p -> 'emulator' = 'true', false))
  on conflict (user_id, install_id) do update set
    platform = excluded.platform, brand = excluded.brand, model = excluded.model, os_version = excluded.os_version,
    app_version = excluded.app_version, app_build = excluded.app_build, language = excluded.language,
    time_zone = excluded.time_zone, screen = excluded.screen, memory_mb = excluded.memory_mb,
    tablet = excluded.tablet, emulator = excluded.emulator, last_seen = now();
  -- The 10 used last per player.
  delete from public.app_devices d where d.user_id = v_uid and d.install_id in (
    select x.install_id from public.app_devices x where x.user_id = v_uid order by x.last_seen desc, x.install_id offset 10);
end $$;

create or replace function private.device_text(p jsonb, p_key text)
returns text language sql immutable set search_path = '' as $$
  select nullif(left(btrim(case when jsonb_typeof(p -> p_key) = 'string' then p ->> p_key end), 60), '')
$$;

create or replace function private.device_json(d public.app_devices)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('installId', d.install_id, 'platform', d.platform, 'brand', d.brand, 'model', d.model,
    'os', d.os_version, 'version', d.app_version, 'build', d.app_build, 'language', d.language, 'zone', d.time_zone,
    'screen', d.screen, 'memory', d.memory_mb, 'tablet', d.tablet, 'emulator', d.emulator,
    'firstSeen', d.first_seen, 'lastSeen', d.last_seen,
    -- Others who play on the same phone.
    'others', (select count(*) from public.app_devices o where o.install_id = d.install_id and o.user_id <> d.user_id))
$$;

-- ---------- admin ----------
-- One player's phones with the app, and the browsers they are signed in on.
create or replace function public.admin_player_devices(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('players.view');
  return jsonb_build_object(
    'phones', (select coalesce(jsonb_agg(private.device_json(d) order by d.last_seen desc), '[]')
               from public.app_devices d where d.user_id = p_id),
    'browsers', (select coalesce(jsonb_agg(jsonb_build_object('userAgent', b.agent, 'signedInAt', b.since, 'lastUsedAt', b.last)
                   order by b.last desc), '[]')
                 from (select s.user_agent as agent, min(s.created_at) as since,
                              max(coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at)) as last
                       from auth.sessions s where s.user_id = p_id and s.user_agent like 'Mozilla/%'
                       group by 1 order by 3 desc limit 10) b));
end $$;

-- Every phone, used last first. Cursor: the offset of the next page.
create or replace function public.admin_devices_list(p_cursor text default null, p_limit integer default 30, p_q text default '',
  p_platform text default '', p_version text default '')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_off int := coalesce(nullif(p_cursor, '')::int, 0); v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := lower(replace(replace(btrim(coalesce(p_q, '')), '%', ''), '_', '')); v jsonb; v_n int;
begin
  perform private.admin_require('players.view');
  select coalesce(jsonb_agg(z.j order by z.last_seen desc, z.user_id), '[]'), count(*) into v, v_n from (
    select d.last_seen, d.user_id, private.device_json(d) || jsonb_build_object('player', jsonb_build_object(
      'id', d.user_id, 'name', coalesce(p.name, 'Guest'), 'avatarPath', p.avatar_path)) as j
    from public.app_devices d left join public.profiles p on p.user_id = d.user_id
    where (coalesce(p_platform, '') = '' or d.platform = p_platform)
      and (coalesce(p_version, '') = '' or d.app_version = p_version)
      and (v_q = '' or lower(concat_ws(' ', d.brand, d.model, p.name)) like '%' || v_q || '%')
    order by d.last_seen desc, d.user_id offset v_off limit v_lim + 1) z;
  if v_n > v_lim then v := v - v_lim; end if;
  return jsonb_build_object('items', v, 'nextCursor', case when v_n > v_lim then (v_off + v_lim)::text end);
end $$;

-- What the phones of the last p_days are. A phone that two players use counts once.
create or replace function public.admin_devices_overview(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_from timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  perform private.admin_require('players.view');
  return (
    with d as (
      select distinct on (x.install_id) x.* from public.app_devices x
      where x.last_seen >= v_from order by x.install_id, x.last_seen desc),
    parts as (
      select 'platforms' as part, platform as name from d
      union all select 'systems', case platform when 'ios' then 'iOS ' else 'Android ' end || split_part(coalesce(os_version, '?'), '.', 1) from d
      union all select 'versions', coalesce(app_version, '?') from d
      union all select 'models', case when model is null then coalesce(brand, '?')
        when brand is null or brand = 'Apple' or starts_with(lower(model), lower(brand)) then model
        else upper(left(brand, 1)) || substr(brand, 2) || ' ' || model end from d
      union all select 'languages', coalesce(split_part(language, '-', 1), '?') from d
      union all select 'memory', case when memory_mb is null then '?' when memory_mb <= 3072 then 'Up to 3 GB'
        when memory_mb <= 6144 then '3 to 6 GB' else 'More than 6 GB' end from d),
    counted as (
      select part, name, count(*) as n, row_number() over (partition by part order by count(*) desc, name) as place
      from parts group by 1, 2)
    select jsonb_build_object(
      'phones', (select count(*) from d),
      'players', (select count(distinct x.user_id) from public.app_devices x where x.last_seen >= v_from),
      'new', (select count(*) from (select 1 from public.app_devices x group by x.install_id having min(x.first_seen) >= v_from) n),
      'today', (select count(*) from d where last_seen >= now() - interval '24 hours'),
      'splits', coalesce((select jsonb_object_agg(s.part, s.list) from (
        select part, jsonb_agg(jsonb_build_object('name', name, 'phones', n) order by place) as list
        from counted where place <= 10 group by part) s), '{}'::jsonb)));
end $$;

-- ---------- tidy ----------
create or replace function private.devices_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from public.app_devices where last_seen < now() - interval '12 months'
$$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('game-night-devices', '37 3 * * *', 'select private.devices_tidy()');
  end if;
end $$;

revoke all on function private.device_text(jsonb, text), private.device_json(public.app_devices), private.devices_tidy(),
  public.device_seen(uuid, jsonb), public.admin_player_devices(uuid),
  public.admin_devices_list(text, integer, text, text, text), public.admin_devices_overview(integer) from public, anon, authenticated;
grant execute on function public.device_seen(uuid, jsonb), public.admin_player_devices(uuid),
  public.admin_devices_list(text, integer, text, text, text), public.admin_devices_overview(integer) to authenticated;
