-- 0060: game settings the admin panel can change at any time, for each game.
-- Run this once in the Supabase SQL editor, after 0059.
--
--  * Ways to play: show or hide a game in Friends' rooms, Quick match, Ranked and Vs computer.
--    A hidden way can't be started (the database refuses it), and the app hides its button.
--  * Coin tables: any amount from 1 coin to 100 million, each switched on or off, plus the free table.
--    Quick match and friends' rooms only take tables that are switched on.
--  * Quick match and ranked rules: the rules every quick or ranked game of that game is played with.
-- New games and tables apply to the next match. Games already being played keep what they started with.
-- The app reads the settings in app_config() -> 'games'. Staff with ops.settings change them in the admin panel.

create table if not exists public.game_settings (
  game text primary key,
  modes jsonb not null default '{"room": true, "quick": true, "ranked": true, "cpu": true}',
  free_table boolean not null default true,
  tables jsonb not null default '[]',          -- [{"coins": 100, "on": true}, ...], smallest first
  quick_rules jsonb not null default '{}',     -- cleaned by private.clean_rules
  ranked_rules jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.game_settings enable row level security;
revoke all on public.game_settings from anon, authenticated;

insert into public.game_settings (game, modes, tables, quick_rules, ranked_rules)
select g, case when g = 'carrom' then '{"room": true, "quick": false, "ranked": false, "cpu": true}'::jsonb else '{"room": true, "quick": true, "ranked": true, "cpu": true}'::jsonb end,
  case when g = 'carrom' then '[]'::jsonb else (select jsonb_agg(jsonb_build_object('coins', c, 'on', true) order by c)
    from unnest(array[100, 500, 1000, 5000, 25000, 100000, 500000, 1000000, 5000000]) c) end,
  private.clean_rules(g, '{}'), private.clean_rules(g, '{}')
from unnest(array['double_six', 'snakes', 'carrom', 'kat']) g
on conflict (game) do nothing;

-- The amount of any table: 1 coin up to 100 million (free is 0). Which tables are open is checked below.
create or replace function private.stake_ok(p int)
returns boolean language sql immutable set search_path = '' as $$ select p between 0 and 100000000 $$;

create or replace function private.game_mode_on(p_game text, p_mode text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.modes ->> p_mode)::boolean from public.game_settings s where s.game = p_game), true) $$;

create or replace function private.table_on(p_game text, p_coins int)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_settings s, jsonb_array_elements(s.tables) t
                 where s.game = p_game and (t ->> 'coins')::int = p_coins and coalesce((t ->> 'on')::boolean, true)) $$;

-- Every new friends', quick or ranked room, and every change of a table's entry: is that way to play and that table open?
-- Quick and ranked rooms also get the game's quick or ranked rules here (Snakes keeps the board the player picked).
create or replace function private.game_settings_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.game_settings; v_mode text;
begin
  if new.match_id is not null or new.kind not in ('casual', 'quick', 'ranked') then return new; end if;
  select * into s from public.game_settings where game = new.game;
  if not found then return new; end if;
  v_mode := case new.kind when 'casual' then 'room' else new.kind end;
  if tg_op = 'INSERT' then
    if not private.game_mode_on(new.game, v_mode) then
      raise exception '% is not open for % right now', private.game_title(new.game),
        case v_mode when 'room' then 'friends'' rooms' when 'quick' then 'quick match' else 'ranked' end;
    end if;
    if new.kind in ('quick', 'ranked') then
      new.rules := private.clean_rules(new.game, case when new.kind = 'ranked' then s.ranked_rules else s.quick_rules end
        || case when new.game = 'snakes' and new.rules ? 'level' then jsonb_build_object('level', new.rules ->> 'level') else '{}'::jsonb end);
    end if;
  end if;
  if (tg_op = 'INSERT' or new.stake is distinct from old.stake) and new.kind in ('casual', 'quick') then
    if coalesce(new.stake, 0) > 0 and not private.table_on(new.game, new.stake) then raise exception 'This table is closed. Pick another one'; end if;
    if new.kind = 'quick' and coalesce(new.stake, 0) = 0 and not s.free_table then raise exception 'The free table is closed. Pick a coin table'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists game_settings_guard on public.game_rooms;
create trigger game_settings_guard before insert or update of stake on public.game_rooms
  for each row execute function private.game_settings_guard();

create or replace function private.game_title(p_game text)
returns text language sql immutable set search_path = '' as $$
  select case p_game when 'double_six' then 'Double six dice' when 'snakes' then 'Snakes and ladders' when 'carrom' then 'Carrom'
    when 'kat' then 'Kat' else p_game end $$;

-- What the app needs: per game, its ways to play, open tables and quick and ranked rules.
create or replace function private.games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.game, jsonb_build_object(
    'modes', s.modes, 'free', s.free_table,
    'tables', (select coalesce(jsonb_agg((t ->> 'coins')::int order by (t ->> 'coins')::int), '[]')
               from jsonb_array_elements(s.tables) t where coalesce((t ->> 'on')::boolean, true)),
    'quick', s.quick_rules, 'ranked', s.ranked_rules)), '{}')
  from public.game_settings s $$;

-- Same as 0048, with 'games' added.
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
    'staff', (select auth.uid()) is not null and private.admin_can('dashboard.view'),
    'at', now());
end;
$$;

-- ---------- admin panel ----------
create or replace function private.admin_games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('game', s.game, 'title', private.game_title(s.game), 'modes', s.modes, 'free', s.free_table,
    'tables', s.tables, 'quickRules', s.quick_rules, 'rankedRules', s.ranked_rules, 'updatedAt', s.updated_at,
    'updatedBy', case when s.updated_by is null then null else private.admin_name(s.updated_by) end,
    'tableUse', (select coalesce(jsonb_object_agg(x.stake, x.n), '{}') from (select g.stake, count(*) n from public.game_rooms g
                  where g.game = s.game and g.stake > 0 and g.status in ('lobby', 'playing') group by g.stake) x))
    order by array_position(array['double_six', 'snakes', 'kat', 'carrom'], s.game)), '[]')
  from public.game_settings s $$;

create or replace function public.admin_game_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('ops.settings');
  return private.admin_games_json();
end;
$$;

-- p may hold: modes {room, quick, ranked, cpu: bool}, free bool, tables [{coins, on}], quickRules {}, rankedRules {}.
create or replace function public.admin_game_settings_save(p_game text, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.game_settings; v_old jsonb; v_modes jsonb; v_tables jsonb; v_changes text[] := '{}'; k text; t jsonb; v_c int; v_seen int[] := '{}';
  v_qr jsonb; v_rr jsonb; v_free boolean;
begin
  perform private.admin_require('ops.settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  select * into s from public.game_settings where game = p_game for update;
  if not found then raise exception 'Unknown game' using errcode = '22023'; end if;
  v_old := to_jsonb(s);
  v_modes := s.modes;
  if p ? 'modes' then
    if jsonb_typeof(p -> 'modes') <> 'object' then raise exception 'Ways to play must be a list of switches' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(p -> 'modes') loop
      if k not in ('room', 'quick', 'ranked', 'cpu') then raise exception 'Unknown way to play: %', k using errcode = '22023'; end if;
      if jsonb_typeof(p -> 'modes' -> k) <> 'boolean' then raise exception 'Switch % on or off', k using errcode = '22023'; end if;
      if p_game = 'carrom' and k in ('quick', 'ranked') and (p -> 'modes' ->> k)::boolean then raise exception 'Carrom has no quick match or ranked yet' using errcode = '22023'; end if;
      if (v_modes ->> k)::boolean is distinct from (p -> 'modes' ->> k)::boolean then
        v_changes := v_changes || (case k when 'room' then 'Friends'' rooms' when 'quick' then 'Quick match' when 'ranked' then 'Ranked' else 'Vs computer' end
          || case when (p -> 'modes' ->> k)::boolean then ' shown' else ' hidden' end);
      end if;
      v_modes := v_modes || jsonb_build_object(k, (p -> 'modes' ->> k)::boolean);
    end loop;
  end if;
  v_free := case when p ? 'free' and jsonb_typeof(p -> 'free') = 'boolean' then (p ->> 'free')::boolean else s.free_table end;
  if v_free <> s.free_table then v_changes := v_changes || case when v_free then 'Free table on' else 'Free table off' end; end if;
  v_tables := s.tables;
  if p ? 'tables' then
    if jsonb_typeof(p -> 'tables') <> 'array' then raise exception 'Tables must be a list' using errcode = '22023'; end if;
    if jsonb_array_length(p -> 'tables') > 20 then raise exception 'Keep it to 20 tables or fewer' using errcode = '22023'; end if;
    if p_game = 'carrom' and jsonb_array_length(p -> 'tables') > 0 then raise exception 'Coin tables for Carrom come after the beta' using errcode = '22023'; end if;
    for t in select * from jsonb_array_elements(p -> 'tables') loop
      if jsonb_typeof(t -> 'coins') <> 'number' then raise exception 'Every table needs an amount of coins' using errcode = '22023'; end if;
      v_c := (t ->> 'coins')::numeric::int;
      if v_c < 1 or v_c > 100000000 or (t ->> 'coins')::numeric <> v_c then raise exception 'A table is 1 to 100,000,000 coins' using errcode = '22023'; end if;
      if v_c = any (v_seen) then raise exception 'The % table is in the list twice', v_c using errcode = '22023'; end if;
      v_seen := v_seen || v_c;
    end loop;
    v_tables := (select coalesce(jsonb_agg(jsonb_build_object('coins', (e.value ->> 'coins')::numeric::int, 'on', coalesce((e.value ->> 'on')::boolean, true)) order by (e.value ->> 'coins')::numeric), '[]')
                 from jsonb_array_elements(p -> 'tables') e);
    if v_tables is distinct from s.tables then v_changes := v_changes || 'Tables'::text; end if;
  end if;
  v_qr := case when p ? 'quickRules' then private.clean_rules(p_game, coalesce(p -> 'quickRules', '{}')) else s.quick_rules end;
  v_rr := case when p ? 'rankedRules' then private.clean_rules(p_game, coalesce(p -> 'rankedRules', '{}') - 'reroll') else s.ranked_rules end;
  if v_qr is distinct from s.quick_rules then v_changes := v_changes || 'Quick match rules'::text; end if;
  if v_rr is distinct from s.ranked_rules then v_changes := v_changes || 'Ranked rules'::text; end if;
  update public.game_settings set modes = v_modes, free_table = v_free, tables = v_tables, quick_rules = v_qr, ranked_rules = v_rr,
    updated_at = now(), updated_by = (select auth.uid())
  where game = p_game;
  if cardinality(v_changes) > 0 then
    perform private.admin_log('game.settings', 'game', p_game, left(private.game_title(p_game) || ': ' || array_to_string(v_changes, ', '), 300), p_reason,
      jsonb_build_object('old', v_old, 'new', (select to_jsonb(g) from public.game_settings g where g.game = p_game)));
  end if;
  return private.admin_games_json();
end;
$$;

revoke all on function private.game_mode_on(text, text), private.table_on(text, int), private.game_settings_guard(), private.game_title(text),
  private.games_json(), private.admin_games_json() from public, anon, authenticated;
revoke all on function public.admin_game_settings(), public.admin_game_settings_save(text, jsonb, text) from public, anon;
grant execute on function public.admin_game_settings(), public.admin_game_settings_save(text, jsonb, text) to authenticated;
