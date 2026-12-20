-- 0066: one set of premium table names and looks for every coin table, set in the admin panel.
-- Run this once in the Supabase SQL editor, after 0065.
--
--  * public.table_looks: each row is a named table that starts at an entry (coins). Any table from that entry up to the
--    next named one gets its name, tagline, two colours and emblem, in every game, the room lobby and tournament fees.
--    So the 5K table looks the same in Double six, Snakes and Kat, and a new 2.5K table gets the look below it until you
--    give it its own.
--  * The app reads them in app_config() -> 'looks', and keeps its own copy of these starting looks until this is run.
--  * Staff with ops.settings change them on Games and tables in the admin panel. Every save goes in the audit log.
-- Nothing about coins, stakes or pots changes here.

create table if not exists public.table_looks (
  coins bigint primary key check (coins between 1 and 100000000),
  name text not null check (char_length(name) between 1 and 24),
  tagline text not null default '' check (char_length(tagline) <= 60),
  c1 text not null check (c1 ~ '^#[0-9a-f]{6}$'),
  c2 text not null check (c2 ~ '^#[0-9a-f]{6}$'),
  icon text not null default '' check (char_length(icon) <= 8),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.table_looks enable row level security;
revoke all on public.table_looks from anon, authenticated;

-- The starting set. Same as LOOKS0 in js/app.js.
insert into public.table_looks (coins, name, tagline, c1, c2, icon) values
  (50,       'Garden Café',      'Easy start, quick wins',      '#4cc27a', '#1d7444', '☕'),
  (100,      'Harbour Club',     'Your first real stakes',      '#3fc1a8', '#146e66', '⚓'),
  (250,      'Lantern Lounge',   'A cosy table, a warm pot',    '#f0a04b', '#9a4a12', '🏮'),
  (500,      'Marble Hall',      'Smooth tables, bigger pots',  '#9fb0c8', '#4a5873', '🏛️'),
  (1000,     'Velvet Room',      'Where the regulars play',     '#e2546f', '#85173a', '🌹'),
  (5000,     'Skyline Terrace',  'High above the city',         '#6f8cff', '#2f3fbd', '🌆'),
  (25000,    'Sapphire Suite',   'Only sharp players',          '#3fa9f5', '#123e8c', '💎'),
  (100000,   'Emerald Palace',   'A palace-sized pot',          '#2fd69a', '#0b6b4f', '🏰'),
  (500000,   'Golden Arena',     'Champions only',              '#ffc94d', '#a8620c', '🏆'),
  (1000000,  'Diamond Club',     'The millionaires'' table',    '#7fdcff', '#1f6f99', '💠'),
  (5000000,  'Royal Court',      'For kings and queens',        '#b26cff', '#4a1d8f', '👑'),
  (50000000, 'Emperor''s Throne', 'The biggest table there is', '#ffcc55', '#b8233f', '🐉')
on conflict (coins) do nothing;

create or replace function private.looks_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'name', l.name, 'tagline', l.tagline, 'c1', l.c1, 'c2', l.c2, 'icon', l.icon)
    order by l.coins), '[]') from public.table_looks l $$;

-- Same as 0060, with 'looks' added.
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
    'games', private.games_json(),
    'looks', private.looks_json(),
    'staff', (select auth.uid()) is not null and private.admin_can('dashboard.view'),
    'at', now());
end;
$$;

-- ---------- admin panel ----------
create or replace function private.admin_looks_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'name', l.name, 'tagline', l.tagline, 'c1', l.c1, 'c2', l.c2, 'icon', l.icon,
    'updatedAt', l.updated_at, 'updatedBy', case when l.updated_by is null then null else private.admin_name(l.updated_by) end)
    order by l.coins), '[]') from public.table_looks l $$;

create or replace function public.admin_table_looks()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('ops.settings');
  return private.admin_looks_json();
end;
$$;

-- p: the whole list, [{coins, name, tagline, c1, c2, icon}], 1 to 40 looks. Looks left out are removed; their tables take the look below.
create or replace function public.admin_table_looks_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb := private.looks_json(); t jsonb; v_c bigint; v_name text; v_tag text; v_c1 text; v_c2 text; v_icon text;
  v_seen bigint[] := '{}'; v_names text[] := '{}'; v_new jsonb;
begin
  perform private.admin_require('ops.settings');
  if p is null or jsonb_typeof(p) <> 'array' then raise exception 'The tables must be a list' using errcode = '22023'; end if;
  if jsonb_array_length(p) < 1 then raise exception 'Keep at least one named table' using errcode = '22023'; end if;
  if jsonb_array_length(p) > 40 then raise exception 'Keep it to 40 named tables or fewer' using errcode = '22023'; end if;
  create temp table if not exists _looks (coins bigint, name text, tagline text, c1 text, c2 text, icon text) on commit drop;
  truncate _looks;
  for t in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(t) <> 'object' or jsonb_typeof(t -> 'coins') <> 'number' then raise exception 'Every table needs an entry in coins' using errcode = '22023'; end if;
    if (t ->> 'coins')::numeric <> trunc((t ->> 'coins')::numeric) or (t ->> 'coins')::numeric not between 1 and 100000000 then
      raise exception 'A table''s entry is 1 to 100,000,000 coins' using errcode = '22023'; end if;
    v_c := (t ->> 'coins')::numeric::bigint;
    if v_c = any (v_seen) then raise exception 'Two tables start at % coins', v_c using errcode = '22023'; end if;
    v_seen := v_seen || v_c;
    v_name := btrim(regexp_replace(coalesce(t ->> 'name', ''), '\s+', ' ', 'g'));
    if char_length(v_name) not between 1 and 24 then raise exception 'Give the % table a name of 1 to 24 letters', v_c using errcode = '22023'; end if;
    if lower(v_name) = any (v_names) then raise exception 'Two tables are called %', v_name using errcode = '22023'; end if;
    v_names := v_names || lower(v_name);
    v_tag := btrim(regexp_replace(coalesce(t ->> 'tagline', ''), '\s+', ' ', 'g'));
    if char_length(v_tag) > 60 then raise exception 'Keep the % tagline to 60 letters', v_name using errcode = '22023'; end if;
    v_c1 := lower(coalesce(t ->> 'c1', '')); v_c2 := lower(coalesce(t ->> 'c2', ''));
    if v_c1 !~ '^#[0-9a-f]{6}$' or v_c2 !~ '^#[0-9a-f]{6}$' then raise exception 'Pick both colours for %', v_name using errcode = '22023'; end if;
    v_icon := btrim(coalesce(t ->> 'icon', ''));
    if char_length(v_icon) > 8 or v_icon ~ '[<>&"''\\]' then raise exception 'The emblem for % is one emoji', v_name using errcode = '22023'; end if;
    insert into _looks values (v_c, v_name, v_tag, v_c1, v_c2, v_icon);
  end loop;
  delete from public.table_looks l where not exists (select 1 from _looks x where x.coins = l.coins);
  insert into public.table_looks as l (coins, name, tagline, c1, c2, icon, updated_at, updated_by)
    select x.coins, x.name, x.tagline, x.c1, x.c2, x.icon, now(), (select auth.uid()) from _looks x
  on conflict (coins) do update set name = excluded.name, tagline = excluded.tagline, c1 = excluded.c1, c2 = excluded.c2, icon = excluded.icon,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by
    where (l.name, l.tagline, l.c1, l.c2, l.icon) is distinct from (excluded.name, excluded.tagline, excluded.c1, excluded.c2, excluded.icon);
  v_new := private.looks_json();
  if v_new is distinct from v_old then
    perform private.admin_log('tables.looks', 'tables', null,
      left('Table names and looks: ' || (select string_agg(x.name, ', ' order by x.coins) from _looks x), 300), p_reason,
      jsonb_build_object('old', v_old, 'new', v_new));
  end if;
  return private.admin_looks_json();
end;
$$;

revoke all on function private.looks_json(), private.admin_looks_json() from public, anon, authenticated;
revoke all on function public.admin_table_looks(), public.admin_table_looks_save(jsonb, text) from public, anon;
grant execute on function public.admin_table_looks(), public.admin_table_looks_save(jsonb, text) to authenticated;
