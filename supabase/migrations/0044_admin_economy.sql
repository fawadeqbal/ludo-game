-- Admin panel, part 3: the economy.
-- Run after 0043_admin_owner_wallet.sql. Safe to run again.
--
-- Prices, the shop, lucky boxes, daily challenges, activities and the main rewards used to be written into the
-- database functions. This moves them into tables, seeded with today's values, so the admin panel can change
-- them. Nothing changes for players until someone edits a value. Every change is written to the audit log.
--
-- * shop_looks: what each dice, board, frame, title, sound and sticker pack costs, and whether it's on sale.
-- * item_prices: what the items you use up cost (coin boost, streak freeze, ...).
-- * shop_offers: everything on the Shop page (coins, gems, boxes, items, bundles).
-- * box_prizes: what each lucky box can give, and how often.
-- * challenge_defs: the daily challenges' rewards, and which are in use.
-- * economy_config gains coins per game and per win, the daily reward calendar and the all-challenges bonus.
-- The game reads prices from public.game_prices(), so the app shows what the server charges.

-- ---------- settings ----------
alter table public.economy_config
  add column if not exists game_coins integer not null default 10 check (game_coins between 0 and 1000),
  add column if not exists win_coins integer not null default 15 check (win_coins between 0 and 1000),
  add column if not exists all_challenges_gems integer not null default 5 check (all_challenges_gems between 0 and 100),
  add column if not exists daily_coins integer[] not null default array[20, 25, 30, 35, 40, 50, 150]
    check (cardinality(daily_coins) = 7 and 0 <= all (daily_coins) and 100000 >= all (daily_coins)),
  add column if not exists day7_gems integer not null default 10 check (day7_gems between 0 and 1000);

-- ---------- tables, seeded from the values the game uses today ----------
create table if not exists public.shop_looks (
  kind text not null check (kind in ('dice', 'theme', 'frame', 'title', 'sound', 'stickers')),
  id text not null,
  price integer check (price between 0 and 1000000),       -- coins; null = not sold for coins
  lvl integer check (lvl between 1 and 1000),              -- free from this level
  need text,                                               -- how it's earned ('w10', 'champ', ...); 'gems' for gem looks
  gems integer check (gems between 1 and 100000),          -- null = not sold for gems
  on_sale boolean not null default true,                   -- off: can't be bought; people who own it keep it
  locked boolean not null default false,                   -- the free starter looks, which can't be changed
  sort integer not null default 0,
  primary key (kind, id)
);
insert into public.shop_looks (kind, id, price, lvl, need, gems, locked, sort)
select s.kind, s.id, s.price, s.lvl, s.need, private.gem_price(s.kind, s.id), coalesce(s.price = 0, false), (s.n * 10)::int
from private.shop_items() with ordinality s(id, kind, price, lvl, need, n)
on conflict (kind, id) do nothing;

create table if not exists public.item_prices (
  item text primary key,
  coins integer check (coins between 1 and 100000),
  gems integer check (gems between 1 and 10000),
  sort integer not null default 0
);
insert into public.item_prices (item, coins, gems, sort)
select c.item, c.coins, c.gems, (c.n * 10)::int from private.consumables() with ordinality c(item, coins, gems, n)
on conflict (item) do nothing;

create table if not exists public.shop_offers (
  id text primary key check (id ~ '^[a-z0-9_]{2,24}$'),
  sect text not null check (sect in ('boxes', 'coins', 'gems', 'bundles', 'items')),
  title text not null check (char_length(title) between 1 and 40),
  icon text not null default '🎁' check (char_length(icon) between 1 and 8),
  cost_coins integer not null default 0 check (cost_coins between 0 and 1000000),
  cost_gems integer not null default 0 check (cost_gems between 0 and 100000),
  coins integer not null default 0 check (coins between 0 and 1000000),
  gems integer not null default 0 check (gems between 0 and 100000),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  items jsonb,
  per_day integer check (per_day between 1 and 100),
  once boolean not null default false,
  tag text check (char_length(tag) <= 20),
  sort integer not null default 0,
  active boolean not null default true
);
insert into public.shop_offers (id, sect, title, icon, cost_coins, cost_gems, coins, gems, item, qty, items, per_day, once, tag, sort)
select o.id, o.sect, o.title, o.icon, o.cost_coins, o.cost_gems, o.coins, o.gems, o.item, o.qty, o.items, o.per_day, o.once, o.tag, o.sort
from private.store_offers() o
on conflict (id) do nothing;

create table if not exists public.box_prizes (
  box text not null check (box in ('box_lucky', 'box_gold', 'box_diamond')),
  prize text not null check (prize ~ '^[a-z0-9_]{1,20}$'),
  weight integer not null check (weight between 1 and 1000),
  coins integer not null default 0 check (coins between 0 and 1000000),   -- for 'look', what you get if you own every look
  gems integer not null default 0 check (gems between 0 and 100000),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  sort integer not null default 0,
  primary key (box, prize)
);
insert into public.box_prizes (box, prize, weight, coins, gems, item, qty, sort)
select b, l.prize, l.weight, l.coins, l.gems, l.item, l.qty, (l.n * 10)::int
from unnest(array['box_lucky', 'box_gold', 'box_diamond']) b, private.box_loot(b) with ordinality l(prize, weight, coins, gems, item, qty, n)
on conflict (box, prize) do nothing;

create table if not exists public.challenge_defs (
  cid text primary key,
  goal integer not null check (goal between 1 and 100),    -- fixed: the app's text says the number
  xp integer not null check (xp between 0 and 10000),
  coins integer not null check (coins between 0 and 100000),
  active boolean not null default true,
  sort integer not null default 0
);
insert into public.challenge_defs (cid, goal, xp, coins, sort)
select c.cid, c.goal, c.xp, c.coins, (c.n * 10)::int from private.challenge_pool() with ordinality c(cid, goal, xp, coins, n)
on conflict (cid) do nothing;

do $$ declare t text; begin
  foreach t in array array['shop_looks', 'item_prices', 'shop_offers', 'box_prizes', 'challenge_defs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------- the game's functions now read the tables ----------
-- An off-sale look keeps its row, so people who own it can still use it; it just has no price.
create or replace function private.shop_items()
returns table (id text, kind text, price int, lvl int, need text)
language sql stable security definer set search_path = '' as $$
  select l.id, l.kind,
    case when l.on_sale or l.price = 0 then l.price end,
    l.lvl,
    case when not l.on_sale and l.need = 'gems' then 'off' else l.need end
  from public.shop_looks l
  order by l.kind, l.sort, l.id;
$$;

create or replace function private.gem_price(p_kind text, p_id text)
returns int language sql stable security definer set search_path = '' as $$
  select l.gems from public.shop_looks l where l.kind = p_kind and l.id = p_id and l.on_sale;
$$;

create or replace function private.consumables()
returns table (item text, coins int, gems int)
language sql stable security definer set search_path = '' as $$
  select i.item, i.coins, i.gems from public.item_prices i order by i.sort, i.item;
$$;

create or replace function private.store_offers()
returns table (id text, sect text, title text, icon text, cost_coins int, cost_gems int, coins int, gems int,
  item text, qty int, items jsonb, per_day int, once boolean, tag text, sort int)
language sql stable security definer set search_path = '' as $$
  select o.id, o.sect, o.title, o.icon, o.cost_coins, o.cost_gems, o.coins, o.gems, o.item, o.qty, o.items, o.per_day, o.once, o.tag, o.sort
  from public.shop_offers o where o.active order by o.sect, o.sort, o.id;
$$;

create or replace function private.box_loot(p_box text)
returns table (prize text, weight int, coins int, gems int, item text, qty int)
language sql stable security definer set search_path = '' as $$
  select b.prize, b.weight, b.coins, b.gems, b.item, b.qty from public.box_prizes b where b.box = p_box order by b.sort, b.prize;
$$;

-- Only challenges in use are handed out; ones already handed out today still show until tomorrow.
create or replace function private.challenge_pool()
returns table (cid text, goal int, xp int, coins int)
language sql stable security definer set search_path = '' as $$
  select c.cid, c.goal, c.xp, c.coins from public.challenge_defs c where c.active order by c.sort, c.cid;
$$;

create or replace function private.challenges_for(p_day date)
returns table (cid text, goal int, xp int, coins int)
language sql stable set search_path = '' as $$
  select c.cid, c.goal, c.xp, c.coins from private.challenge_pool() c order by md5(p_day::text || c.cid) limit 3;
$$;

create or replace function private.challenges_of(p_user uuid, p_day date)
returns table (slot int, cid text, goal int, xp int, coins int)
language sql stable security definer set search_path = '' as $$
  with base as (select row_number() over () as slot, b.cid from private.challenges_for(p_day) b)
  select b.slot::int, p.cid, p.goal, p.xp, p.coins
  from base b
  left join public.daily_swaps s on s.user_id = p_user and s.day = p_day and s.slot = b.slot
  join public.challenge_defs p on p.cid = coalesce(s.cid, b.cid)
  order by b.slot;
$$;

-- Coins per game and per win, and the all-challenges bonus, now come from economy_config. Otherwise as in 0029.
create or replace function private.reward_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date; v_pay int; v_boost int;
  cfg public.economy_config;
begin
  select * into cfg from public.economy_config limit 1;
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    select boost_games into v_boost from public.player_progress where user_id = v_uid for update;
    v_pay := cfg.game_coins + case when (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false) then cfg.win_coins else 0 end;
    perform private.why(case when v_boost > 0 then 'game_boost:' else 'game:' end || new.room_code);
    update public.player_progress
    set coins = coins + v_pay * case when v_boost > 0 then 2 else 1 end, boost_games = greatest(0, boost_games - 1), updated_at = now()
    where user_id = v_uid;
    for c in select * from private.challenges_of(v_uid, v_day) loop
      v_step := private.challenge_step(c.cid, new, x);
      if v_step > 0 then
        insert into public.daily_challenges as d (user_id, day, cid, progress, goal)
        values (v_uid, v_day, c.cid, least(v_step, c.goal), c.goal)
        on conflict (user_id, day, cid) do update set progress = least(d.goal, d.progress + v_step)
        returning progress, done_at into v_prog, v_done;
        if v_prog >= c.goal and v_done is null then
          update public.daily_challenges set done_at = now() where user_id = v_uid and day = v_day and cid = c.cid;
          update public.player_progress set bonus_xp = bonus_xp + c.xp, updated_at = now() where user_id = v_uid;
          perform private.to_stash(v_uid, 'challenge:' || c.cid, c.coins, 0);
          if (select count(*) from private.challenges_of(v_uid, v_day) a
              join public.daily_challenges d on d.user_id = v_uid and d.day = v_day and d.cid = a.cid and d.done_at is not null) = 3 then
            if cfg.all_challenges_gems > 0 then perform private.pay(v_uid, 0, cfg.all_challenges_gems, 'all_challenges'); end if;
          end if;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;


-- The daily reward calendar and the day-7 gems now come from economy_config. Otherwise as in 0019.
create or replace function public.claim_daily()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_today date := private.today();
  v_streak int; v_day int; v_coins int; v_xp int; v_miss int; v_frz int; v_used int := 0; v_gems int := 0;
  cfg public.economy_config;
begin
  select * into cfg from public.economy_config limit 1;
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.last_claim = v_today then raise exception 'You already claimed today''s reward. Come back tomorrow!'; end if;
  v_miss := private.missed_days(p);
  v_frz := coalesce((select qty from public.player_items where user_id = v_uid and item = 'freeze'), 0);
  if p.last_claim is null then v_streak := 1;
  elsif v_miss = 0 then v_streak := p.streak + 1;
  elsif v_miss <= 3 and v_frz >= v_miss and p.streak > 0 then
    v_used := v_miss; v_streak := p.streak + 1;
    update public.player_items set qty = qty - v_miss where user_id = v_uid and item = 'freeze';
  else v_streak := 1; end if;
  v_day := ((v_streak - 1) % 7) + 1;
  v_coins := coalesce(cfg.daily_coins[v_day], 0);
  v_xp := case when v_day = 7 then 100 else 10 end;
  if v_day = 7 then v_gems := cfg.day7_gems; end if;
  perform private.why('daily');
  update public.player_progress
  set coins = coins + v_coins, gems = gems + v_gems, bonus_xp = bonus_xp + v_xp, streak = v_streak, best_streak = greatest(best_streak, v_streak),
      last_claim = v_today, updated_at = now()
  where user_id = v_uid;
  return jsonb_build_object('day', v_day, 'coins', v_coins, 'gems', v_gems, 'xp', v_xp, 'streak', v_streak, 'freezes_used', v_used);
end;
$$;

-- What the app needs to show the same prices the server charges. Safe for anyone: it's the price list.
create or replace function public.game_prices()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'looks', (select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'id', l.id,
        'price', case when l.on_sale or l.price = 0 then l.price end, 'lvl', l.lvl,
        'gems', case when l.on_sale then l.gems end, 'off', not l.on_sale and coalesce(l.price, 1) <> 0)), '[]') from public.shop_looks l),
    'items', (select coalesce(jsonb_object_agg(i.item, jsonb_build_object('coins', i.coins, 'gems', i.gems)), '{}') from public.item_prices i),
    'daily', (select to_jsonb(c.daily_coins) from public.economy_config c limit 1),
    'day7Gems', (select c.day7_gems from public.economy_config c limit 1),
    'gameCoins', (select c.game_coins from public.economy_config c limit 1),
    'winCoins', (select c.win_coins from public.economy_config c limit 1),
    'allChallengesGems', (select c.all_challenges_gems from public.economy_config c limit 1));
$$;

-- ---------- admin helpers ----------
-- A whole number from a JSON object, checked against a range. Missing key = null (keep the old value).
create or replace function private.admin_num(p jsonb, p_key text, p_min int, p_max int, p_label text, p_nullable boolean default false)
returns int language plpgsql immutable set search_path = '' as $$
declare v jsonb := p -> p_key; n numeric;
begin
  if v is null then return null; end if;
  if jsonb_typeof(v) = 'null' then
    if p_nullable then return null; end if;
    raise exception '% is needed', p_label using errcode = '22023';
  end if;
  begin n := (v #>> '{}')::numeric; exception when others then raise exception '% must be a number', p_label using errcode = '22023'; end;
  if n <> trunc(n) or n < p_min or n > p_max then
    raise exception '% must be a whole number from % to %', p_label, p_min, p_max using errcode = '22023';
  end if;
  return n::int;
end $$;

-- "price 150 → 200, gems none → 40" for the audit log.
create or replace function private.admin_diff(p_old jsonb, p_new jsonb)
returns text language sql immutable set search_path = '' as $$
  select coalesce(string_agg(format('%s %s → %s', k, coalesce(p_old ->> k, 'none'), coalesce(p_new ->> k, 'none')), ', ' order by k), 'nothing')
  from jsonb_object_keys(coalesce(p_new, '{}')) k where (p_old -> k) is distinct from (p_new -> k);
$$;

create or replace function private.admin_econ_log(p_action text, p_target text, p_what text, p_reason text, p_old jsonb, p_new jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_log(p_action, 'economy', p_target,
    left(p_what || case when p_old is null then '' else ': ' || private.admin_diff(p_old, p_new) end, 300),
    nullif(btrim(coalesce(p_reason, '')), ''), jsonb_build_object('before', p_old, 'after', p_new));
end $$;

create or replace function private.admin_settings_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('gameCoins', c.game_coins, 'winCoins', c.win_coins, 'dailyCoins', to_jsonb(c.daily_coins),
    'day7Gems', c.day7_gems, 'allChallengesGems', c.all_challenges_gems, 'giftCoins', c.gift_coins, 'giftHours', c.gift_hours,
    'dealOff', c.deal_off, 'rerollGems', c.reroll_gems)
  from public.economy_config c limit 1;
$$;

create or replace function private.admin_look_json(p_kind text, p_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('kind', l.kind, 'id', l.id, 'price', l.price, 'gems', l.gems, 'lvl', l.lvl, 'need', l.need,
    'onSale', l.on_sale, 'locked', l.locked, 'sort', l.sort)
  from public.shop_looks l where l.kind = p_kind and l.id = p_id;
$$;

create or replace function private.admin_offer_json(p_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'sect', o.sect, 'title', o.title, 'icon', o.icon, 'costCoins', o.cost_coins, 'costGems', o.cost_gems,
    'coins', o.coins, 'gems', o.gems, 'item', o.item, 'qty', o.qty, 'items', o.items, 'perDay', o.per_day, 'once', o.once,
    'tag', o.tag, 'sort', o.sort, 'active', o.active)
  from public.shop_offers o where o.id = p_id;
$$;

create or replace function private.admin_activity_json(p_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'metric', a.metric, 'goal', a.goal, 'tier', a.tier, 'title', a.title, 'icon', a.icon,
    'coins', a.coins, 'gems', a.gems, 'item', a.item, 'qty', a.qty, 'sort', a.sort, 'active', a.active)
  from public.activity_defs a where a.id = p_id;
$$;

create or replace function private.admin_metrics()
returns text[] language sql immutable set search_path = '' as $$
  select array['games', 'wins', 'dsix', 'snakes', 'carrom', 'dice', 'stakes', 'pots', 'daily', 'lucky', 'level', 'friends',
    'titles', 'streak', 'referrals'];
$$;

-- ---------- read everything ----------
create or replace function public.admin_economy()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_from timestamptz := private.today()::timestamp at time zone 'Asia/Karachi';
begin
  perform private.admin_require('economy.view');
  return jsonb_build_object(
    'settings', private.admin_settings_json(),
    'looks', (select coalesce(jsonb_agg(private.admin_look_json(l.kind, l.id) || jsonb_build_object('owners', coalesce(o.n, 0))
        order by l.kind, l.sort, l.id), '[]')
      from public.shop_looks l
      left join (select x, count(*) n from public.player_progress g, unnest(g.owned) x group by x) o on o.x = l.kind || ':' || l.id),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('item', i.item, 'coins', i.coins, 'gems', i.gems,
        'held', (select coalesce(sum(p.qty), 0) from public.player_items p where p.item = i.item)) order by i.sort, i.item), '[]')
      from public.item_prices i),
    'offers', (select coalesce(jsonb_agg(private.admin_offer_json(o.id) || jsonb_build_object(
        'sold', (select count(*) from public.store_buys b where b.offer = o.id),
        'soldToday', (select count(*) from public.store_buys b where b.offer = o.id and b.at >= v_from)) order by o.sect, o.sort, o.id), '[]')
      from public.shop_offers o),
    'boxes', (select jsonb_agg(jsonb_build_object('box', b,
        'opened', (select count(*) from public.box_opens x where x.box = b),
        'held', (select coalesce(sum(p.qty), 0) from public.player_items p where p.item = b),
        'prizes', (select coalesce(jsonb_agg(jsonb_build_object('prize', z.prize, 'weight', z.weight, 'coins', z.coins, 'gems', z.gems,
            'item', z.item, 'qty', z.qty) order by z.sort, z.prize), '[]') from public.box_prizes z where z.box = b))
      order by n) from unnest(array['box_lucky', 'box_gold', 'box_diamond']) with ordinality u(b, n)),
    'challenges', (select coalesce(jsonb_agg(jsonb_build_object('cid', c.cid, 'goal', c.goal, 'xp', c.xp, 'coins', c.coins, 'active', c.active)
        order by c.sort, c.cid), '[]') from public.challenge_defs c),
    'activities', (select coalesce(jsonb_agg(private.admin_activity_json(a.id) || jsonb_build_object(
        'claims', (select count(*) from public.activity_claims c where c.activity_id = a.id)) order by a.kind, a.sort, a.tier, a.id), '[]')
      from public.activity_defs a),
    'metrics', to_jsonb(private.admin_metrics()),
    'itemIds', to_jsonb(private.admin_item_ids()));
end $$;

-- ---------- settings ----------
create or replace function public.admin_economy_settings_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_days int[]; e jsonb;
begin
  perform private.admin_require('economy.edit');
  v_old := private.admin_settings_json();
  if p ? 'dailyCoins' then
    if jsonb_typeof(p -> 'dailyCoins') <> 'array' or jsonb_array_length(p -> 'dailyCoins') <> 7 then
      raise exception 'The daily calendar needs 7 days' using errcode = '22023';
    end if;
    v_days := '{}';
    for e in select * from jsonb_array_elements(p -> 'dailyCoins') loop
      v_days := v_days || private.admin_num(jsonb_build_object('v', e), 'v', 0, 100000, 'Each day''s coins');
    end loop;
  end if;
  update public.economy_config set
    game_coins = coalesce(private.admin_num(p, 'gameCoins', 0, 1000, 'Coins per game'), game_coins),
    win_coins = coalesce(private.admin_num(p, 'winCoins', 0, 1000, 'Extra coins for a win'), win_coins),
    daily_coins = coalesce(v_days, daily_coins),
    day7_gems = coalesce(private.admin_num(p, 'day7Gems', 0, 1000, 'Day 7 gems'), day7_gems),
    all_challenges_gems = coalesce(private.admin_num(p, 'allChallengesGems', 0, 100, 'All-challenges gems'), all_challenges_gems),
    gift_coins = coalesce(private.admin_num(p, 'giftCoins', 0, 1000, 'Free gift coins'), gift_coins),
    gift_hours = coalesce(private.admin_num(p, 'giftHours', 1, 48, 'Hours between gifts'), gift_hours),
    deal_off = coalesce(private.admin_num(p, 'dealOff', 0, 90, 'Deal discount'), deal_off),
    reroll_gems = coalesce(private.admin_num(p, 'rerollGems', 0, 100, 'Re-roll gems'), reroll_gems)
  where id;
  perform private.admin_econ_log('economy.settings', 'settings', 'Changed rewards', p_reason, v_old, private.admin_settings_json());
  return private.admin_settings_json();
end $$;

-- ---------- looks ----------
create or replace function public.admin_look_save(p_kind text, p_id text, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l public.shop_looks; v_old jsonb; v_new jsonb;
begin
  perform private.admin_require('economy.edit');
  select * into l from public.shop_looks x where x.kind = p_kind and x.id = p_id for update;
  if not found then raise exception 'That look isn''t in the shop' using errcode = 'P0002'; end if;
  if l.locked then raise exception 'Starter looks are free for everyone and can''t be changed' using errcode = '22023'; end if;
  v_old := private.admin_look_json(p_kind, p_id);
  update public.shop_looks set
    price = case when p ? 'price' then private.admin_num(p, 'price', 0, 1000000, 'Price in coins', true) else price end,
    gems = case when p ? 'gems' then private.admin_num(p, 'gems', 1, 100000, 'Price in gems', true) else gems end,
    lvl = case when p ? 'lvl' then private.admin_num(p, 'lvl', 1, 1000, 'Free from level', true) else lvl end,
    on_sale = coalesce((p ->> 'onSale')::boolean, on_sale)
  where kind = p_kind and id = p_id;
  v_new := private.admin_look_json(p_kind, p_id);
  perform private.admin_econ_log('economy.look', p_kind || ':' || p_id, 'Changed ' || p_kind || ' ' || p_id, p_reason, v_old, v_new);
  return v_new;
end $$;

-- ---------- items ----------
create or replace function public.admin_item_price_save(p_item text, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_new jsonb;
begin
  perform private.admin_require('economy.edit');
  select jsonb_build_object('coins', i.coins, 'gems', i.gems) into v_old from public.item_prices i where i.item = p_item for update;
  if v_old is null then raise exception 'That item isn''t sold' using errcode = 'P0002'; end if;
  update public.item_prices set
    coins = case when p ? 'coins' then private.admin_num(p, 'coins', 1, 100000, 'Price in coins', true) else coins end,
    gems = case when p ? 'gems' then private.admin_num(p, 'gems', 1, 10000, 'Price in gems', true) else gems end
  where item = p_item
  returning jsonb_build_object('coins', coins, 'gems', gems) into v_new;
  perform private.admin_econ_log('economy.item', p_item, 'Changed the price of ' || p_item, p_reason, v_old, v_new);
  return v_new || jsonb_build_object('item', p_item);
end $$;

-- ---------- shop offers ----------
create or replace function public.admin_offer_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id text := lower(btrim(coalesce(p ->> 'id', '')));
  v_old jsonb := private.admin_offer_json(v_id);
  o public.shop_offers;
  k text;
begin
  perform private.admin_require('economy.edit');
  if v_id !~ '^[a-z0-9_]{2,24}$' then
    raise exception 'The id needs 2 to 24 lowercase letters, numbers or _' using errcode = '22023';
  end if;
  o.id := v_id;
  o.sect := coalesce(p ->> 'sect', v_old ->> 'sect');
  if o.sect is null or o.sect not in ('boxes', 'coins', 'gems', 'bundles', 'items') then raise exception 'Choose a section' using errcode = '22023'; end if;
  o.title := btrim(coalesce(p ->> 'title', v_old ->> 'title', ''));
  if char_length(o.title) not between 1 and 40 then raise exception 'The name needs 1 to 40 characters' using errcode = '22023'; end if;
  o.icon := btrim(coalesce(p ->> 'icon', v_old ->> 'icon', '🎁'));
  if char_length(o.icon) not between 1 and 8 then raise exception 'The icon needs 1 emoji' using errcode = '22023'; end if;
  o.cost_coins := coalesce(private.admin_num(p, 'costCoins', 0, 1000000, 'Price in coins'), (v_old ->> 'costCoins')::int, 0);
  o.cost_gems := coalesce(private.admin_num(p, 'costGems', 0, 100000, 'Price in gems'), (v_old ->> 'costGems')::int, 0);
  if (o.cost_coins > 0) = (o.cost_gems > 0) then raise exception 'Give it a price in coins or in gems, not both' using errcode = '22023'; end if;
  o.coins := coalesce(private.admin_num(p, 'coins', 0, 1000000, 'Coins given'), (v_old ->> 'coins')::int, 0);
  o.gems := coalesce(private.admin_num(p, 'gems', 0, 100000, 'Gems given'), (v_old ->> 'gems')::int, 0);
  o.item := case when p ? 'item' then nullif(p ->> 'item', '') else v_old ->> 'item' end;
  o.qty := coalesce(private.admin_num(p, 'qty', 0, 20, 'How many'), (v_old ->> 'qty')::int, 0);
  if o.item is not null and not (o.item = any (private.admin_item_ids())) then raise exception 'Unknown item: %', o.item using errcode = '22023'; end if;
  if o.item is null then o.qty := 0; elsif o.qty = 0 then raise exception 'Choose how many to give' using errcode = '22023'; end if;
  o.items := nullif(case when p ? 'items' then p -> 'items' else v_old -> 'items' end, 'null'::jsonb);
  if o.items is not null then
    if jsonb_typeof(o.items) <> 'object' then raise exception 'The bundle''s items are not a list' using errcode = '22023'; end if;
    if o.items = '{}'::jsonb then o.items := null; end if;
    for k in select jsonb_object_keys(coalesce(o.items, '{}')) loop
      if not (k = any (private.admin_item_ids())) then raise exception 'Unknown item: %', k using errcode = '22023'; end if;
      perform private.admin_num(o.items, k, 1, 20, 'How many of each item');
    end loop;
  end if;
  if o.coins = 0 and o.gems = 0 and o.item is null and o.items is null then raise exception 'It needs to give something' using errcode = '22023'; end if;
  if o.cost_gems > 0 and o.gems > 0 then raise exception 'An offer paid in gems can''t give gems' using errcode = '22023'; end if;
  if o.cost_coins > 0 and o.coins > 0 then raise exception 'An offer paid in coins can''t give coins' using errcode = '22023'; end if;
  o.per_day := case when p ? 'perDay' then private.admin_num(p, 'perDay', 1, 100, 'A day', true) else (v_old ->> 'perDay')::int end;
  o.once := coalesce((p ->> 'once')::boolean, (v_old ->> 'once')::boolean, false);
  if o.once then o.per_day := null; end if;
  o.tag := case when p ? 'tag' then nullif(btrim(coalesce(p ->> 'tag', '')), '') else v_old ->> 'tag' end;
  if char_length(o.tag) > 20 then raise exception 'The label can have up to 20 characters' using errcode = '22023'; end if;
  o.sort := coalesce(private.admin_num(p, 'sort', 0, 10000, 'Order'), (v_old ->> 'sort')::int, 100);
  o.active := coalesce((p ->> 'active')::boolean, (v_old ->> 'active')::boolean, true);

  insert into public.shop_offers values (o.*)
  on conflict (id) do update set sect = excluded.sect, title = excluded.title, icon = excluded.icon, cost_coins = excluded.cost_coins,
    cost_gems = excluded.cost_gems, coins = excluded.coins, gems = excluded.gems, item = excluded.item, qty = excluded.qty,
    items = excluded.items, per_day = excluded.per_day, once = excluded.once, tag = excluded.tag, sort = excluded.sort, active = excluded.active;
  perform private.admin_econ_log(case when v_old is null then 'economy.offer_add' else 'economy.offer' end, v_id,
    case when v_old is null then 'Added ' else 'Changed ' end || o.title, p_reason, v_old, private.admin_offer_json(v_id));
  return private.admin_offer_json(v_id);
end $$;

create or replace function public.admin_offer_delete(p_id text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb := private.admin_offer_json(p_id);
begin
  perform private.admin_require('economy.edit');
  if v_old is null then raise exception 'That offer isn''t in the shop' using errcode = 'P0002'; end if;
  if exists (select 1 from public.store_buys b where b.offer = p_id) then
    raise exception 'People have bought this one, so turn it off instead' using errcode = '22023';
  end if;
  delete from public.shop_offers where id = p_id;
  perform private.admin_log('economy.offer_delete', 'economy', p_id, 'Deleted ' || (v_old ->> 'title'), nullif(btrim(coalesce(p_reason, '')), ''),
    jsonb_build_object('before', v_old));
end $$;

-- ---------- lucky boxes ----------
-- Replaces the whole prize list of one box.
create or replace function public.admin_box_save(p_box text, p_prizes jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; e jsonb; n int := 0; v_prize text; v_item text; v_qty int; v_coins int; v_gems int;
begin
  perform private.admin_require('economy.edit');
  if p_box not in ('box_lucky', 'box_gold', 'box_diamond') then raise exception 'That isn''t a box' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_prizes) <> 'array' or jsonb_array_length(p_prizes) not between 1 and 20 then
    raise exception 'A box needs 1 to 20 prizes' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('prize', prize, 'weight', weight, 'coins', coins, 'gems', gems, 'item', item, 'qty', qty) order by sort, prize)
    into v_old from public.box_prizes where box = p_box;
  delete from public.box_prizes where box = p_box;
  for e in select * from jsonb_array_elements(p_prizes) loop
    n := n + 1;
    v_prize := lower(btrim(coalesce(e ->> 'prize', '')));
    if v_prize !~ '^[a-z0-9_]{1,20}$' then raise exception 'Prize % needs a short name (letters, numbers, _)', n using errcode = '22023'; end if;
    v_item := nullif(e ->> 'item', '');
    v_qty := coalesce(private.admin_num(e, 'qty', 0, 20, 'How many'), 0);
    v_coins := coalesce(private.admin_num(e, 'coins', 0, 1000000, 'Coins'), 0);
    v_gems := coalesce(private.admin_num(e, 'gems', 0, 100000, 'Gems'), 0);
    if v_prize = 'look' then
      v_item := null; v_qty := 0; v_gems := 0;
      if v_coins = 0 then raise exception 'A look prize needs coins to give to people who own every look' using errcode = '22023'; end if;
    elsif v_item is not null then
      if not (v_item = any (private.admin_item_ids())) then raise exception 'Unknown item: %', v_item using errcode = '22023'; end if;
      if v_qty = 0 then raise exception 'Choose how many % to give', v_item using errcode = '22023'; end if;
      v_coins := 0; v_gems := 0;
    else
      v_qty := 0;
      if v_coins = 0 and v_gems = 0 then raise exception 'Prize % needs to give something', v_prize using errcode = '22023'; end if;
    end if;
    begin
      insert into public.box_prizes (box, prize, weight, coins, gems, item, qty, sort)
      values (p_box, v_prize, private.admin_num(e, 'weight', 1, 1000, 'Chance weight'), v_coins, v_gems, v_item, v_qty, n * 10);
    exception when unique_violation then raise exception 'Two prizes are called %', v_prize using errcode = '22023';
    end;
  end loop;
  perform private.admin_log('economy.box', 'economy', p_box, 'Changed the prizes in ' || replace(p_box, '_', ' '),
    nullif(btrim(coalesce(p_reason, '')), ''), jsonb_build_object('before', v_old, 'after', p_prizes));
  return (select jsonb_agg(jsonb_build_object('prize', prize, 'weight', weight, 'coins', coins, 'gems', gems, 'item', item, 'qty', qty) order by sort)
    from public.box_prizes where box = p_box);
end $$;

-- ---------- daily challenges ----------
create or replace function public.admin_challenge_save(p_cid text, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.challenge_defs; v_old jsonb; v_new jsonb;
begin
  perform private.admin_require('economy.edit');
  select * into c from public.challenge_defs where cid = p_cid for update;
  if not found then raise exception 'That challenge doesn''t exist' using errcode = 'P0002'; end if;
  v_old := jsonb_build_object('xp', c.xp, 'coins', c.coins, 'active', c.active);
  update public.challenge_defs set
    xp = coalesce(private.admin_num(p, 'xp', 0, 10000, 'XP'), xp),
    coins = coalesce(private.admin_num(p, 'coins', 0, 100000, 'Coins'), coins),
    active = coalesce((p ->> 'active')::boolean, active)
  where cid = p_cid
  returning jsonb_build_object('xp', xp, 'coins', coins, 'active', active) into v_new;
  if (select count(*) from public.challenge_defs where active) < 3 then
    raise exception 'Keep at least 3 challenges on: everyone gets 3 a day' using errcode = '22023';
  end if;
  perform private.admin_econ_log('economy.challenge', p_cid, 'Changed challenge ' || p_cid, p_reason, v_old, v_new);
  return v_new || jsonb_build_object('cid', p_cid, 'goal', c.goal);
end $$;

-- ---------- activities (missions and milestones) ----------
create or replace function public.admin_activity_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id text := lower(btrim(coalesce(p ->> 'id', '')));
  v_old jsonb := private.admin_activity_json(v_id);
  a public.activity_defs;
begin
  perform private.admin_require('economy.edit');
  if v_id !~ '^[a-z0-9_]{2,30}$' then raise exception 'The id needs 2 to 30 lowercase letters, numbers or _' using errcode = '22023'; end if;
  a.id := v_id;
  a.kind := coalesce(p ->> 'kind', v_old ->> 'kind');
  if a.kind is null or a.kind not in ('daily', 'weekly', 'milestone') then raise exception 'Choose daily, weekly or milestone' using errcode = '22023'; end if;
  a.metric := coalesce(p ->> 'metric', v_old ->> 'metric');
  if a.metric is null or not (a.metric = any (private.admin_metrics())) then raise exception 'Choose what it counts' using errcode = '22023'; end if;
  a.goal := coalesce(private.admin_num(p, 'goal', 1, 10000000, 'Goal'), (v_old ->> 'goal')::int);
  if a.goal is null then raise exception 'Goal is needed' using errcode = '22023'; end if;
  a.tier := coalesce(private.admin_num(p, 'tier', 1, 20, 'Tier'), (v_old ->> 'tier')::int, 1);
  a.title := btrim(coalesce(p ->> 'title', v_old ->> 'title', ''));
  if char_length(a.title) not between 1 and 60 then raise exception 'The name needs 1 to 60 characters' using errcode = '22023'; end if;
  a.icon := btrim(coalesce(p ->> 'icon', v_old ->> 'icon', '🎯'));
  if char_length(a.icon) not between 1 and 8 then raise exception 'The icon needs 1 emoji' using errcode = '22023'; end if;
  a.coins := coalesce(private.admin_num(p, 'coins', 0, 1000000, 'Coins'), (v_old ->> 'coins')::int, 0);
  a.gems := coalesce(private.admin_num(p, 'gems', 0, 100000, 'Gems'), (v_old ->> 'gems')::int, 0);
  a.item := case when p ? 'item' then nullif(p ->> 'item', '') else v_old ->> 'item' end;
  a.qty := coalesce(private.admin_num(p, 'qty', 0, 20, 'How many'), (v_old ->> 'qty')::int, 0);
  if a.item is not null and not (a.item = any (private.admin_item_ids())) then raise exception 'Unknown item: %', a.item using errcode = '22023'; end if;
  if a.item is null then a.qty := 0; elsif a.qty = 0 then raise exception 'Choose how many to give' using errcode = '22023'; end if;
  if a.coins = 0 and a.gems = 0 and a.item is null then raise exception 'It needs to give something' using errcode = '22023'; end if;
  a.sort := coalesce(private.admin_num(p, 'sort', 0, 10000, 'Order'), (v_old ->> 'sort')::int, 100);
  a.active := coalesce((p ->> 'active')::boolean, (v_old ->> 'active')::boolean, true);
  insert into public.activity_defs (id, kind, metric, goal, tier, title, icon, coins, gems, item, qty, sort, active)
  values (a.id, a.kind, a.metric, a.goal, a.tier, a.title, a.icon, a.coins, a.gems, a.item, a.qty, a.sort, a.active)
  on conflict (id) do update set kind = excluded.kind, metric = excluded.metric, goal = excluded.goal, tier = excluded.tier,
    title = excluded.title, icon = excluded.icon, coins = excluded.coins, gems = excluded.gems, item = excluded.item,
    qty = excluded.qty, sort = excluded.sort, active = excluded.active;
  perform private.admin_econ_log(case when v_old is null then 'economy.activity_add' else 'economy.activity' end, v_id,
    case when v_old is null then 'Added ' else 'Changed ' end || a.title, p_reason, v_old, private.admin_activity_json(v_id));
  return private.admin_activity_json(v_id);
end $$;

create or replace function public.admin_activity_delete(p_id text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb := private.admin_activity_json(p_id);
begin
  perform private.admin_require('economy.edit');
  if v_old is null then raise exception 'That activity doesn''t exist' using errcode = 'P0002'; end if;
  if exists (select 1 from public.activity_claims c where c.activity_id = p_id) then
    raise exception 'People have claimed this one, so turn it off instead' using errcode = '22023';
  end if;
  delete from public.activity_defs where id = p_id;
  perform private.admin_log('economy.activity_delete', 'economy', p_id, 'Deleted ' || (v_old ->> 'title'), nullif(btrim(coalesce(p_reason, '')), ''),
    jsonb_build_object('before', v_old));
end $$;

-- ---------- access ----------
revoke all on function private.shop_items(), private.gem_price(text, text), private.consumables(), private.store_offers(),
  private.box_loot(text), private.challenge_pool(), private.challenges_for(date), private.challenges_of(uuid, date),
  private.reward_game(), private.admin_num(jsonb, text, int, int, text, boolean), private.admin_diff(jsonb, jsonb),
  private.admin_econ_log(text, text, text, text, jsonb, jsonb), private.admin_settings_json(), private.admin_look_json(text, text),
  private.admin_offer_json(text), private.admin_activity_json(text), private.admin_metrics() from public, anon, authenticated;

revoke all on function public.game_prices() from public;
grant execute on function public.game_prices() to anon, authenticated;

do $$ declare f text; begin
  foreach f in array array[
    'public.admin_economy()', 'public.admin_economy_settings_save(jsonb, text)', 'public.admin_look_save(text, text, jsonb, text)',
    'public.admin_item_price_save(text, jsonb, text)', 'public.admin_offer_save(jsonb, text)', 'public.admin_offer_delete(text, text)',
    'public.admin_box_save(text, jsonb, text)', 'public.admin_challenge_save(text, jsonb, text)',
    'public.admin_activity_save(jsonb, text)', 'public.admin_activity_delete(text, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
