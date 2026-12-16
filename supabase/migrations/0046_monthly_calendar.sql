-- Game Night: the monthly rewards calendar.
-- Run this once in the Supabase SQL Editor after 0045. Safe to run again.
--
-- Every month has a calendar of rewards, one for each day of the month. Each day a player opens the
-- game they can claim the next reward on it. Missed days aren't lost: the next claim is simply the
-- next reward, so someone who plays 20 days this month gets the first 20. The calendar starts over on
-- the 1st. Days 7, 14, 21 and 28 (and the last day) are rare rewards: a look from the shop, gems and
-- boxes. If a player already owns the look, they get gems instead.
-- Staff edit every day's reward in the admin panel (Economy > Monthly calendar).

create table if not exists public.calendar_days (
  day smallint primary key check (day between 1 and 31),
  coins integer not null default 0 check (coins between 0 and 1000000),
  gems integer not null default 0 check (gems between 0 and 100000),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  look text check (look ~ '^[a-z]+:[a-z0-9_]+$'),
  dupe_gems integer not null default 0 check (dupe_gems between 0 and 100000),   -- given instead of a look they already own
  rare boolean not null default false,
  check ((item is null) = (qty = 0)),
  check (coins > 0 or gems > 0 or item is not null or look is not null)
);
alter table public.calendar_days enable row level security;

create table if not exists public.calendar_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  claims smallint not null default 0,
  last_claim date,
  primary key (user_id, month)
);
alter table public.calendar_claims enable row level security;
drop policy if exists "players read their calendar" on public.calendar_claims;
create policy "players read their calendar" on public.calendar_claims for select to authenticated using (user_id = (select auth.uid()));

insert into public.calendar_days (day, coins, gems, item, qty, look, dupe_gems, rare) values
  ( 1, 100,  0, null,          0, null,              0,  false),
  ( 2,   0,  0, 'reroll',      1, null,              0,  false),
  ( 3, 150,  0, null,          0, null,              0,  false),
  ( 4,   0,  5, null,          0, null,              0,  false),
  ( 5,   0,  0, 'freeze',      1, null,              0,  false),
  ( 6, 200,  0, null,          0, null,              0,  false),
  ( 7,   0, 10, null,          0, 'stickers:royal',  25, true),
  ( 8, 150,  0, null,          0, null,              0,  false),
  ( 9,   0,  0, 'dice_reroll', 2, null,              0,  false),
  (10,   0, 10, null,          0, null,              0,  false),
  (11, 250,  0, null,          0, null,              0,  false),
  (12,   0,  0, 'box_lucky',   1, null,              0,  false),
  (13, 300,  0, null,          0, null,              0,  false),
  (14, 300,  0, null,          0, 'dice:galaxy',     40, true),
  (15,   0, 15, null,          0, null,              0,  false),
  (16,   0,  0, 'boost',       1, null,              0,  false),
  (17, 350,  0, null,          0, null,              0,  false),
  (18,   0,  0, 'freeze',      2, null,              0,  false),
  (19, 400,  0, null,          0, null,              0,  false),
  (20,   0, 20, null,          0, null,              0,  false),
  (21,   0,  0, 'box_gold',    1, 'frame:rainbow',   50, true),
  (22, 400,  0, null,          0, null,              0,  false),
  (23,   0,  0, 'reroll',      2, null,              0,  false),
  (24,   0, 25, null,          0, null,              0,  false),
  (25, 500,  0, null,          0, null,              0,  false),
  (26,   0,  0, 'box_gold',    1, null,              0,  false),
  (27,   0, 30, null,          0, null,              0,  false),
  (28,   0, 50, 'box_diamond', 1, 'title:legend',    80, true),
  (29, 500,  0, null,          0, null,              0,  false),
  (30,   0, 30, null,          0, null,              0,  false),
  (31,   0, 50, 'box_diamond', 1, null,              0,  true)
on conflict (day) do nothing;

-- This month in the player's calendar, as "2026-12", and how many days it has.
create or replace function private.cal_month()
returns text language sql stable set search_path = '' as $$ select to_char(private.today(), 'YYYY-MM') $$;

create or replace function private.cal_days_in_month()
returns int language sql stable set search_path = '' as $$
  select extract(day from (date_trunc('month', private.today()) + interval '1 month - 1 day'))::int
$$;

-- One day's reward, as the game and the panel show it.
create or replace function private.cal_day_json(d public.calendar_days)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('day', d.day, 'coins', d.coins, 'gems', d.gems, 'item', d.item, 'qty', d.qty,
    'look', d.look, 'dupeGems', d.dupe_gems, 'rare', d.rare);
$$;

create or replace function public.my_calendar()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.calendar_claims; v_n int := private.cal_days_in_month();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into c from public.calendar_claims where user_id = v_uid and month = private.cal_month();
  return jsonb_build_object(
    'month', private.cal_month(),
    'daysInMonth', v_n,
    'today', extract(day from private.today())::int,
    'claims', coalesce(c.claims, 0),
    'claimedToday', c.last_claim is not distinct from private.today() and c.last_claim is not null,
    'days', (select coalesce(jsonb_agg(private.cal_day_json(d) || jsonb_build_object('owned',
        d.look is not null and private.item_unlocked(v_uid, split_part(d.look, ':', 1), split_part(d.look, ':', 2))) order by d.day), '[]')
      from public.calendar_days d where d.day <= v_n));
end;
$$;

create or replace function public.calendar_claim()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_month text := private.cal_month(); v_today date := private.today();
  c public.calendar_claims; d public.calendar_days; v_n int; v_gems int; v_look boolean := false;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  insert into public.calendar_claims (user_id, month) values (v_uid, v_month) on conflict do nothing;
  select * into c from public.calendar_claims where user_id = v_uid and month = v_month for update;
  if c.last_claim = v_today then raise exception 'You already claimed today''s calendar reward. Come back tomorrow!'; end if;
  v_n := c.claims + 1;
  if v_n > private.cal_days_in_month() then raise exception 'You''ve collected every reward this month. A new calendar starts on the 1st.'; end if;
  select * into d from public.calendar_days where day = v_n;
  if not found then raise exception 'This day has no reward yet'; end if;

  v_gems := d.gems;
  if d.look is not null then
    if private.item_unlocked(v_uid, split_part(d.look, ':', 1), split_part(d.look, ':', 2)) then
      v_gems := v_gems + d.dupe_gems;
    else
      update public.player_progress set owned = array_append(owned, d.look), updated_at = now() where user_id = v_uid;
      v_look := true;
    end if;
  end if;
  if d.coins > 0 or v_gems > 0 then perform private.pay(v_uid, d.coins, v_gems, 'calendar:' || v_month || ':' || v_n); end if;
  if d.item is not null and d.qty > 0 then perform private.give_item(v_uid, d.item, d.qty); end if;
  update public.calendar_claims set claims = v_n, last_claim = v_today where user_id = v_uid and month = v_month;
  return jsonb_build_object('day', v_n, 'coins', d.coins, 'gems', v_gems, 'item', d.item, 'qty', d.qty,
    'look', case when v_look then d.look end, 'dupe', d.look is not null and not v_look, 'rare', d.rare);
end;
$$;

-- ---------- admin ----------
create or replace function public.admin_calendar()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month text := private.cal_month();
begin
  perform private.admin_require('economy.view');
  return jsonb_build_object(
    'month', v_month,
    'daysInMonth', private.cal_days_in_month(),
    'today', extract(day from private.today())::int,
    'players', (select count(*) from public.calendar_claims c where c.month = v_month and c.claims > 0 and not private.admin_is_bot(c.user_id)),
    'claimedToday', (select count(*) from public.calendar_claims c where c.month = v_month and c.last_claim = private.today() and not private.admin_is_bot(c.user_id)),
    'days', (select coalesce(jsonb_agg(private.cal_day_json(d) || jsonb_build_object('reached',
        (select count(*) from public.calendar_claims c where c.month = v_month and c.claims >= d.day and not private.admin_is_bot(c.user_id))) order by d.day), '[]')
      from public.calendar_days d),
    'items', to_jsonb(private.admin_item_ids()),
    'looks', (select coalesce(jsonb_agg(l.kind || ':' || l.id order by l.kind, l.sort), '[]') from public.shop_looks l where not l.locked));
end;
$$;

create or replace function public.admin_calendar_day_save(p_day int, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.calendar_days; v_old jsonb; v_new jsonb; v_item text; v_look text;
begin
  perform private.admin_require('economy.edit');
  select * into d from public.calendar_days where day = p_day for update;
  if not found then raise exception 'Calendar days go from 1 to 31' using errcode = '22023'; end if;
  v_old := private.cal_day_json(d);

  if p ? 'item' then
    v_item := nullif(btrim(coalesce(p ->> 'item', '')), '');
    if v_item is not null and not (v_item = any (private.admin_item_ids())) then raise exception 'Unknown item: %', v_item using errcode = '22023'; end if;
    d.item := v_item;
    if v_item is null then d.qty := 0; end if;
  end if;
  if d.item is not null then d.qty := coalesce(private.admin_num(p, 'qty', 1, 20, 'How many'), nullif(d.qty, 0), 1); end if;
  if p ? 'look' then
    v_look := nullif(btrim(coalesce(p ->> 'look', '')), '');
    if v_look is not null and not exists (select 1 from public.shop_looks l where l.kind || ':' || l.id = v_look and not l.locked) then
      raise exception 'Unknown look: %', v_look using errcode = '22023';
    end if;
    d.look := v_look;
  end if;
  d.coins := coalesce(private.admin_num(p, 'coins', 0, 1000000, 'Coins'), d.coins);
  d.gems := coalesce(private.admin_num(p, 'gems', 0, 100000, 'Gems'), d.gems);
  d.dupe_gems := coalesce(private.admin_num(p, 'dupeGems', 0, 100000, 'Gems if they own the look'), d.dupe_gems);
  if d.look is null then d.dupe_gems := 0; end if;
  if p ? 'rare' then d.rare := coalesce((p ->> 'rare')::boolean, false); end if;
  if d.coins = 0 and d.gems = 0 and d.item is null and d.look is null then
    raise exception 'Each day needs a reward: coins, gems, an item or a look' using errcode = '22023';
  end if;

  update public.calendar_days set coins = d.coins, gems = d.gems, item = d.item, qty = d.qty, look = d.look, dupe_gems = d.dupe_gems, rare = d.rare
  where day = p_day returning * into d;
  v_new := private.cal_day_json(d);
  if v_new is distinct from v_old then
    perform private.admin_econ_log('calendar.day', 'calendar:' || p_day, 'Changed calendar day ' || p_day, p_reason, v_old - 'day', v_new - 'day');
  end if;
  return v_new;
end;
$$;

-- ---------- grants ----------
revoke all on function private.cal_month(), private.cal_days_in_month(), private.cal_day_json(public.calendar_days) from public, anon, authenticated;
revoke all on function public.my_calendar(), public.calendar_claim(), public.admin_calendar(), public.admin_calendar_day_save(int, jsonb, text) from public, anon;
grant execute on function public.my_calendar(), public.calendar_claim(), public.admin_calendar(), public.admin_calendar_day_save(int, jsonb, text) to authenticated;
