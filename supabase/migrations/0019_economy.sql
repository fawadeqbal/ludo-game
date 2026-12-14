-- 0019: Gems, a wallet with full history, table stakes and tournament entry fees, a free top-up when you're
-- low, items you can use (challenge swaps, streak freezes, coin boosts), the Lucky dice mini-game, sound and
-- sticker packs, and more dice and boards. Run this once in the Supabase SQL editor, after 0001-0018.
--
-- Coins and gems are play money. Nobody can buy them with real money or cash them out.
-- Every change to a balance happens here on the server, inside one transaction, and is written to
-- public.wallet_log, so nobody can give themselves coins, gems or items, and nothing is paid twice.

-- ---------- columns and tables ----------
alter table public.player_progress
  add column if not exists gems integer not null default 0,
  add column if not exists gem_level integer not null default 1,     -- the highest level already paid in gems
  add column if not exists last_topup date,
  add column if not exists reroll_day date,
  add column if not exists rerolls integer not null default 0,       -- challenge swaps used on reroll_day
  add column if not exists sound text not null default 'classic',
  add column if not exists boost_games integer not null default 0,   -- games left that pay double coins
  add column if not exists lucky_day date,
  add column if not exists lucky_plays integer not null default 0;   -- Lucky dice plays used on lucky_day
alter table public.player_progress drop constraint if exists player_progress_gems_check;
alter table public.player_progress add constraint player_progress_gems_check check (gems >= 0);

alter table public.game_rooms
  add column if not exists stake integer not null default 0,         -- coins each player puts in when a game starts
  add column if not exists pot integer not null default 0;           -- coins held until the game ends
alter table public.game_rooms drop constraint if exists game_rooms_stake_check;
alter table public.game_rooms add constraint game_rooms_stake_check check (stake in (0, 25, 50, 100, 250, 500) and pot >= 0);
alter table public.room_players add column if not exists staked integer not null default 0;

alter table public.tournaments
  add column if not exists entry_fee integer not null default 0,
  add column if not exists pot integer not null default 0;
alter table public.tournaments drop constraint if exists tournaments_fee_check;
alter table public.tournaments add constraint tournaments_fee_check check (entry_fee in (0, 25, 50, 100, 250, 500) and pot >= 0);
alter table public.tournament_players add column if not exists paid integer not null default 0;

-- Every coin and gem that comes in or goes out.
create table if not exists public.wallet_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  coins integer not null default 0,
  gems integer not null default 0,
  coins_after integer not null,
  gems_after integer not null,
  why text not null
);
create index if not exists wallet_log_user_idx on public.wallet_log (user_id, id desc);

-- Items you can use: challenge swaps, streak freezes and coin boosts.
create table if not exists public.player_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  item text not null,
  qty integer not null default 0 check (qty between 0 and 99),
  primary key (user_id, item)
);

-- A daily challenge you swapped for another one.
create table if not exists public.daily_swaps (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  slot smallint not null,
  cid text not null,
  primary key (user_id, day, slot)
);

-- One play of Lucky dice: the dice live here, so the app can't pick its own.
create table if not exists public.lucky_plays (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  dice smallint[] not null,
  rerolls smallint not null default 2,
  done boolean not null default false,
  prize jsonb,
  created_at timestamptz not null default now()
);
create index if not exists lucky_plays_user_idx on public.lucky_plays (user_id, day);

alter table public.wallet_log enable row level security;
alter table public.player_items enable row level security;
alter table public.daily_swaps enable row level security;
alter table public.lucky_plays enable row level security;
drop policy if exists "Players can see their own wallet" on public.wallet_log;
create policy "Players can see their own wallet" on public.wallet_log for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Players can see their own items" on public.player_items;
create policy "Players can see their own items" on public.player_items for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.wallet_log, public.player_items, public.daily_swaps, public.lucky_plays from anon;
revoke insert, update, delete, truncate on public.wallet_log, public.player_items, public.daily_swaps, public.lucky_plays from authenticated;
revoke select on public.daily_swaps, public.lucky_plays from authenticated;

-- ---------- the wallet ----------
-- Why the next change to a balance happens (written into wallet_log).
create or replace function private.why(p text)
returns void language sql set search_path = '' as $$ select set_config('gn.why', p, true) $$;

create or replace function private.log_wallet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.coins is distinct from old.coins or new.gems is distinct from old.gems then
    insert into public.wallet_log (user_id, coins, gems, coins_after, gems_after, why)
    values (new.user_id, new.coins - old.coins, new.gems - old.gems, new.coins, new.gems,
            coalesce(nullif(current_setting('gn.why', true), ''), 'other'));
  end if;
  return new;
end;
$$;
drop trigger if exists player_progress_log on public.player_progress;
create trigger player_progress_log after update of coins, gems on public.player_progress
  for each row execute function private.log_wallet();

-- Adds (or with negative numbers takes) coins and gems. Never lets a balance go below zero.
create or replace function private.pay(p_user uuid, p_coins int, p_gems int, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c int; v_g int;
begin
  perform private.ensure_progress(p_user);
  select coins, gems into v_c, v_g from public.player_progress where user_id = p_user for update;
  if v_c + p_coins < 0 then raise exception 'You need % more coins', -(v_c + p_coins); end if;
  if v_g + p_gems < 0 then raise exception 'You need % more gems', -(v_g + p_gems); end if;
  perform private.why(p_why);
  update public.player_progress set coins = coins + p_coins, gems = gems + p_gems, updated_at = now() where user_id = p_user;
end;
$$;

create or replace function private.give_item(p_user uuid, p_item text, p_qty int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.player_items as i (user_id, item, qty) values (p_user, p_item, greatest(0, p_qty))
  on conflict (user_id, item) do update set qty = i.qty + p_qty;
end;
$$;

-- ---------- the shop ----------
-- kind: dice, theme, frame, title, sound or stickers. price: coins (null = not for coins).
-- lvl: free at this level. need: free with an achievement ("gems" = only for gems, see gem_price).
create or replace function private.shop_items()
returns table (id text, kind text, price int, lvl int, need text)
language sql immutable set search_path = '' as $$
  values
    ('classic',   'dice',  0,    null::int, null::text),
    ('ruby',      'dice',  150,  null, null),
    ('ocean',     'dice',  150,  null, null),
    ('emerald',   'dice',  150,  null, null),
    ('marble',    'dice',  200,  null, null),
    ('ice',       'dice',  250,  null, null),
    ('midnight',  'dice',  250,  null, null),
    ('candy',     'dice',  250,  null, null),
    ('neon',      'dice',  300,  null, null),
    ('wood',      'dice',  350,  null, null),
    ('gold',      'dice',  600,  10,   null),
    ('galaxy',    'dice',  null, null, 'gems'),
    ('lava',      'dice',  null, null, 'gems'),
    ('classic',   'theme', 0,    null, null),
    ('emerald',   'theme', 100,  null, null),
    ('ocean',     'theme', 100,  null, null),
    ('midnight',  'theme', 200,  null, null),
    ('sunset',    'theme', 200,  null, null),
    ('royal',     'theme', 250,  null, null),
    ('sakura',    'theme', 250,  null, null),
    ('desert',    'theme', 250,  null, null),
    ('arctic',    'theme', 300,  null, null),
    ('wood',      'theme', 300,  5,    null),
    ('galaxy',    'theme', null, null, 'gems'),
    ('arcade',    'theme', null, null, 'gems'),
    ('none',      'frame', 0,    null, null),
    ('silver',    'frame', 150,  3,    null),
    ('ice',       'frame', 250,  null, null),
    ('neon',      'frame', 300,  null, null),
    ('gold',      'frame', 500,  10,   null),
    ('rainbow',   'frame', null, null, 'gems'),
    ('fire',      'frame', null, null, 'w10'),
    ('loyal',     'frame', null, null, 'loyal'),
    ('champion',  'frame', null, null, 'champ'),
    ('none',      'title', 0,    null, null),
    ('rookie',    'title', 0,    null, null),
    ('regular',   'title', null, null, 'g25'),
    ('veteran',   'title', null, null, 'g100'),
    ('winner',    'title', null, null, 'w10'),
    ('royalty',   'title', null, null, 'w50'),
    ('loyal',     'title', null, null, 'loyal'),
    ('finalist',  'title', null, null, 'final'),
    ('champion',  'title', null, null, 'champ'),
    ('collector', 'title', null, null, 'own12'),
    ('roller',    'title', 400,  null, null),
    ('legend',    'title', null, null, 'gems'),
    ('classic',   'sound', 0,    null, null),
    ('arcade',    'sound', 150,  null, null),
    ('chimes',    'sound', 200,  null, null),
    ('party',     'stickers', 200, null, null),
    ('royal',     'stickers', null, null, 'gems');
$$;

create or replace function private.gem_price(p_kind text, p_id text)
returns int language sql immutable set search_path = '' as $$
  select g from (values ('dice', 'galaxy', 40), ('dice', 'lava', 60), ('theme', 'galaxy', 40), ('theme', 'arcade', 60),
    ('frame', 'rainbow', 50), ('title', 'legend', 80), ('stickers', 'royal', 25)) v(k, i, g)
  where k = p_kind and i = p_id;
$$;

-- Items you use up. coins or gems: what one costs (null = not sold that way).
create or replace function private.consumables()
returns table (item text, coins int, gems int)
language sql immutable set search_path = '' as $$
  values ('reroll', 100, 5), ('freeze', null::int, 10), ('boost', 150, 8);
$$;

create or replace function private.has_need(p_user uuid, p_need text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  if p_need is null or p_need = 'gems' then return false; end if;
  if p_need = 'own12' then
    return coalesce((select cardinality(owned) from public.player_progress where user_id = p_user), 0) >= 12;
  end if;
  select * into c from private.game_counts(p_user);
  return case p_need
    when 'w10' then c.wins_vs >= 10
    when 'w50' then c.wins_vs >= 50
    when 'g25' then c.games_vs >= 25
    when 'g100' then c.games_vs >= 100
    when 'loyal' then coalesce((select best_streak from public.player_progress where user_id = p_user), 0) >= 7
    when 'champ' then exists (select 1 from public.tournaments t where t.champion_id = p_user and t.status = 'finished')
    when 'final' then exists (select 1 from public.tournaments t where t.status = 'finished' and t.champion_id = p_user)
                   or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                              where tp.user_id = p_user and t.status = 'finished' and tp.out_round = t.rounds)
    else false end;
end;
$$;

create or replace function public.shop_buy(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); i record;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then raise exception 'That item isn''t in the shop'; end if;
  if i.price is null then
    if private.gem_price(p_kind, p_id) is not null then raise exception 'This one costs gems'; end if;
    raise exception 'This one can''t be bought. Earn it instead!';
  end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  if private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You already have this'; end if;
  perform private.pay(v_uid, -i.price, 0, 'buy:' || p_kind || ':' || p_id);
  update public.player_progress set owned = array_append(owned, p_kind || ':' || p_id) where user_id = v_uid;
  return public.my_progress();
end;
$$;

create or replace function public.shop_buy_gems(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_g int := private.gem_price(p_kind, p_id);
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if v_g is null then raise exception 'That item isn''t sold for gems'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  if private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You already have this'; end if;
  perform private.pay(v_uid, 0, -v_g, 'buy:' || p_kind || ':' || p_id);
  update public.player_progress set owned = array_append(owned, p_kind || ':' || p_id) where user_id = v_uid;
  return public.my_progress();
end;
$$;

create or replace function public.shop_equip(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('dice', 'theme', 'frame', 'title', 'sound') then raise exception 'Unknown item'; end if;
  perform private.ensure_progress(v_uid);
  if not private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You haven''t unlocked this yet'; end if;
  update public.player_progress set
    dice = case when p_kind = 'dice' then p_id else dice end,
    theme = case when p_kind = 'theme' then p_id else theme end,
    frame = case when p_kind = 'frame' then p_id else frame end,
    title = case when p_kind = 'title' then p_id else title end,
    sound = case when p_kind = 'sound' then p_id else sound end,
    updated_at = now()
  where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Buy items you use up, with coins or gems, 1 to 5 at a time.
create or replace function public.item_buy(p_item text, p_with text, p_qty int default 1)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c record; v_have int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_qty is null or p_qty not between 1 and 5 then raise exception 'Buy 1 to 5 at a time'; end if;
  select * into c from private.consumables() x where x.item = p_item;
  if not found then raise exception 'That item isn''t in the shop'; end if;
  select coalesce((select qty from public.player_items where user_id = v_uid and item = p_item), 0) into v_have;
  if v_have + p_qty > 20 then raise exception 'You can hold up to 20 of these'; end if;
  if p_with = 'gems' and c.gems is not null then perform private.pay(v_uid, 0, -c.gems * p_qty, 'item:' || p_item);
  elsif p_with = 'coins' and c.coins is not null then perform private.pay(v_uid, -c.coins * p_qty, 0, 'item:' || p_item);
  else raise exception 'This item can''t be bought that way'; end if;
  perform private.give_item(v_uid, p_item, p_qty);
  return public.my_progress();
end;
$$;

-- Use an item. Swaps and streak freezes are used for you when they're needed.
create or replace function public.item_use(p_item text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_left int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_item <> 'boost' then raise exception 'This one is used for you when you need it'; end if;
  perform private.ensure_progress(v_uid);
  if (select boost_games from public.player_progress where user_id = v_uid for update) >= 9 then
    raise exception 'You already have 9 boosted games waiting';
  end if;
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = p_item and qty > 0 returning qty into v_left;
  if not found then raise exception 'You don''t have one of these'; end if;
  update public.player_progress set boost_games = boost_games + 3, updated_at = now() where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- ---------- daily challenges, now with swaps ----------
create or replace function private.challenge_pool()
returns table (cid text, goal int, xp int, coins int)
language sql immutable set search_path = '' as $$
  values ('play3', 3, 40, 20), ('win2', 2, 60, 30), ('dsix2', 2, 50, 25), ('lastroll', 1, 80, 40),
    ('chain1', 1, 50, 25), ('score20', 1, 50, 25), ('ladders3', 3, 40, 20), ('snakewin', 1, 60, 30);
$$;

create or replace function private.challenges_for(p_day date)
returns table (cid text, goal int, xp int, coins int)
language sql immutable set search_path = '' as $$
  select c.cid, c.goal, c.xp, c.coins from private.challenge_pool() c order by md5(p_day::text || c.cid) limit 3;
$$;

-- One player's 3 challenges for a day: the day's 3, with any swaps they made.
create or replace function private.challenges_of(p_user uuid, p_day date)
returns table (slot int, cid text, goal int, xp int, coins int)
language sql stable security definer set search_path = '' as $$
  with base as (select row_number() over () as slot, b.cid from private.challenges_for(p_day) b)
  select b.slot::int, p.cid, p.goal, p.xp, p.coins
  from base b
  left join public.daily_swaps s on s.user_id = p_user and s.day = p_day and s.slot = b.slot
  join private.challenge_pool() p on p.cid = coalesce(s.cid, b.cid)
  order by b.slot;
$$;

-- Swap one of today's challenges for another. The first swap each day is free; after that it uses a
-- swap item, or 5 gems. Up to 3 swaps a day. A finished challenge can't be swapped.
create or replace function public.challenge_reroll(p_cid text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today(); p public.player_progress; v_slot int; v_new text; v_used int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  v_used := case when p.reroll_day = v_day then p.rerolls else 0 end;
  if v_used >= 3 then raise exception 'That''s 3 swaps today. New challenges come tomorrow.'; end if;
  select c.slot into v_slot from private.challenges_of(v_uid, v_day) c where c.cid = p_cid;
  if v_slot is null then raise exception 'That isn''t one of today''s challenges'; end if;
  if exists (select 1 from public.daily_challenges where user_id = v_uid and day = v_day and cid = p_cid and done_at is not null) then
    raise exception 'That one is already done';
  end if;
  select c.cid into v_new from private.challenge_pool() c
  where c.cid not in (select x.cid from private.challenges_of(v_uid, v_day) x)
  order by md5(v_day::text || c.cid || v_uid::text || v_used) limit 1;
  if v_new is null then raise exception 'No other challenge to swap in'; end if;
  if v_used > 0 then
    if exists (select 1 from public.player_items where user_id = v_uid and item = 'reroll' and qty > 0) then
      update public.player_items set qty = qty - 1 where user_id = v_uid and item = 'reroll';
    else
      perform private.pay(v_uid, 0, -5, 'swap');
    end if;
  end if;
  delete from public.daily_challenges where user_id = v_uid and day = v_day and cid = p_cid and done_at is null;
  insert into public.daily_swaps (user_id, day, slot, cid) values (v_uid, v_day, v_slot, v_new)
  on conflict (user_id, day, slot) do update set cid = excluded.cid;
  update public.player_progress set reroll_day = v_day, rerolls = v_used + 1 where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Every saved game with 2 or more players pays coins (double with a boost) and moves the player's challenges.
-- Finishing all 3 challenges in a day pays 5 gems.
create or replace function private.reward_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date; v_pay int; v_boost int;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    select boost_games into v_boost from public.player_progress where user_id = v_uid for update;
    v_pay := 10 + case when (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false) then 15 else 0 end;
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
          perform private.why('challenge:' || c.cid);
          update public.player_progress set bonus_xp = bonus_xp + c.xp, coins = coins + c.coins, updated_at = now() where user_id = v_uid;
          if (select count(*) from private.challenges_of(v_uid, v_day) a
              join public.daily_challenges d on d.user_id = v_uid and d.day = v_day and d.cid = a.cid and d.done_at is not null) = 3 then
            perform private.pay(v_uid, 0, 5, 'all_challenges');
          end if;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;

-- ---------- daily reward, with streak freezes ----------
-- Days missed since the last claim that freezes would have to cover (0 = the streak is fine).
create or replace function private.missed_days(p public.player_progress)
returns int language sql stable set search_path = '' as $$
  select case when p.last_claim is null then 0 else greatest(0, private.today() - p.last_claim - 1) end;
$$;

create or replace function public.claim_daily()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_today date := private.today();
  v_streak int; v_day int; v_coins int; v_xp int; v_miss int; v_frz int; v_used int := 0; v_gems int := 0;
begin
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
  v_coins := (array[20, 25, 30, 35, 40, 50, 150])[v_day];
  v_xp := case when v_day = 7 then 100 else 10 end;
  if v_day = 7 then v_gems := 10; end if;
  perform private.why('daily');
  update public.player_progress
  set coins = coins + v_coins, gems = gems + v_gems, bonus_xp = bonus_xp + v_xp, streak = v_streak, best_streak = greatest(best_streak, v_streak),
      last_claim = v_today, updated_at = now()
  where user_id = v_uid;
  return jsonb_build_object('day', v_day, 'coins', v_coins, 'gems', v_gems, 'xp', v_xp, 'streak', v_streak, 'freezes_used', v_used);
end;
$$;

-- ---------- money in and out ----------
-- Low on coins? Once a day, a player with fewer than 100 coins is topped up to 200.
create or replace function public.claim_topup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.coins >= 100 then raise exception 'The top-up is for when you have fewer than 100 coins'; end if;
  if p.last_topup = private.today() then raise exception 'You''ve had today''s top-up. Come back tomorrow!'; end if;
  update public.player_progress set last_topup = private.today() where user_id = v_uid;
  perform private.pay(v_uid, 200 - p.coins, 0, 'topup');
  return public.my_progress();
end;
$$;

-- Swap gems for coins: 10 gems for 300 coins, 1 to 10 packs at a time.
create or replace function public.gems_to_coins(p_packs int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_packs is null or p_packs not between 1 and 10 then raise exception 'Pick 1 to 10 packs'; end if;
  perform private.pay(v_uid, 0, -10 * p_packs, 'exchange');
  perform private.pay(v_uid, 300 * p_packs, 0, 'exchange');
  return public.my_progress();
end;
$$;

-- The latest 50 lines of your wallet, older ones with p_before.
create or replace function public.wallet_history(p_before bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'at', w.at, 'coins', w.coins, 'gems', w.gems,
      'coins_after', w.coins_after, 'gems_after', w.gems_after, 'why', w.why) order by w.id desc), '[]'::jsonb)
  from (select * from public.wallet_log where user_id = (select auth.uid()) and (p_before is null or id < p_before)
        order by id desc limit 50) w;
$$;

-- ---------- table stakes ----------
-- The host of a friends' room picks the stake in the lobby. 0 is a free table.
create or replace function public.room_set_stake(p_room uuid, p_stake int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Stakes are for friends'' rooms and quick matches'; end if;
  if r.status = 'playing' then raise exception 'Change the stake between games'; end if;
  if p_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  update public.game_rooms set stake = p_stake, updated_at = now() where id = p_room;
  insert into public.room_events (room_id, user_id, round, kind, data) values (p_room, v_uid, r.round, 'stake', jsonb_build_object('stake', p_stake));
end;
$$;

-- When a game with a stake starts, every player puts the stake in the pot. If anyone can't, it doesn't start.
create or replace function private.take_stakes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record; v_c int; v_n int := 0;
begin
  if new.status <> 'playing' or old.status = 'playing' or coalesce(new.stake, 0) = 0 or new.match_id is not null then return new; end if;
  for p in select * from public.room_players where room_id = new.id order by seat loop
    perform private.ensure_progress(p.user_id);
    select coins into v_c from public.player_progress where user_id = p.user_id for update;
    if v_c < new.stake then raise exception '% doesn''t have % coins for this table', p.name, new.stake; end if;
  end loop;
  for p in select * from public.room_players where room_id = new.id order by seat loop
    perform private.pay(p.user_id, -new.stake, 0, 'stake:' || new.code);
    update public.room_players set staked = new.stake where room_id = new.id and user_id = p.user_id;
    v_n := v_n + 1;
  end loop;
  new.pot := coalesce(old.pot, 0) + new.stake * v_n;
  return new;
end;
$$;
drop trigger if exists game_rooms_take_stakes on public.game_rooms;
create trigger game_rooms_take_stakes before update of status on public.game_rooms
  for each row execute function private.take_stakes();

-- When the game is saved, the winner takes the pot (a tie splits it). A player who left gets nothing back.
create or replace function private.pay_pot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_win uuid[]; v_share int; v_rest int; k int;
begin
  if new.room_id is null then return new; end if;
  select * into r from public.game_rooms where id = new.room_id for update;
  if not found or r.pot <= 0 then return new; end if;
  select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win
  from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1 and not coalesce((e ->> 'forfeit')::boolean, false);
  if v_win is null then
    select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1;
  end if;
  if v_win is not null then
    v_share := r.pot / cardinality(v_win); v_rest := r.pot - v_share * cardinality(v_win);
    for k in 1 .. cardinality(v_win) loop
      perform private.pay(v_win[k], v_share + case when k = 1 then v_rest else 0 end, 0, 'pot:' || r.code);
    end loop;
    insert into public.room_events (room_id, round, kind, data) values (r.id, r.round, 'pot',
      jsonb_build_object('pot', r.pot, 'each', v_share, 'names', (select jsonb_agg(e ->> 'name') from jsonb_array_elements(new.players) e where (e ->> 'user_id')::uuid = any (v_win))));
  end if;
  update public.game_rooms set pot = 0 where id = r.id;
  update public.room_players set staked = 0 where room_id = r.id;
  return new;
end;
$$;
drop trigger if exists game_results_pay_pot on public.game_results;
create trigger game_results_pay_pot after insert on public.game_results
  for each row execute function private.pay_pot();

-- A room that goes away mid-game gives every stake back, and shares out what players who left put in.
create or replace function private.refund_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record; v_n int; v_left int; v_share int; k int := 0;
begin
  if old.pot <= 0 then return old; end if;
  select count(*) into v_n from public.room_players where room_id = old.id and staked > 0;
  v_left := old.pot - coalesce((select sum(staked) from public.room_players where room_id = old.id), 0);
  v_share := case when v_n > 0 then v_left / v_n else 0 end;
  for p in select * from public.room_players where room_id = old.id and staked > 0 order by seat loop
    k := k + 1;
    perform private.pay(p.user_id, p.staked + v_share + case when k = 1 then v_left - v_share * v_n else 0 end, 0, 'refund:' || old.code);
  end loop;
  update public.room_players set staked = 0 where room_id = old.id;
  return old;
end;
$$;
drop trigger if exists game_rooms_refund on public.game_rooms;
create trigger game_rooms_refund before delete on public.game_rooms
  for each row execute function private.refund_room();

-- A player who leaves a game in play loses their stake (it stays in the pot). Anywhere else, it comes back.
create or replace function private.refund_player()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_st text; v_code text;
begin
  if old.staked <= 0 then return old; end if;
  select status, code into v_st, v_code from public.game_rooms where id = old.room_id;
  if v_st = 'playing' then return old; end if;
  perform private.pay(old.user_id, old.staked, 0, 'refund:' || coalesce(v_code, 'room'));
  update public.game_rooms set pot = greatest(0, pot - old.staked) where id = old.room_id;
  return old;
end;
$$;
drop trigger if exists room_players_refund on public.room_players;
create trigger room_players_refund before delete on public.room_players
  for each row execute function private.refund_player();

-- Quick match, now with an optional stake. Only players at the same stake are matched. Ranked is always free.
drop function if exists public.quick_match(text, boolean);
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake int default 0)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake int := coalesce(p_stake, 0);
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes') then raise exception 'Unknown game'; end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if v_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  perform private.ensure_progress(v_uid);
  if v_stake > 0 and (select coins from public.player_progress where user_id = v_uid) < v_stake then
    raise exception 'You need % coins for this table', v_stake;
  end if;
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.created_at > now() - interval '3 minutes'
    and g.host_id <> v_uid and (select count(*) from public.room_players p where p.room_id = g.id) < g.max_players
  order by g.created_at limit 1 for update skip locked;
  if found then
    insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(),
      (select coalesce(max(seat) + 1, 0) from public.room_players where room_id = r.id));
    insert into public.room_events (room_id, user_id, round, kind) values (r.id, v_uid, r.round, 'join');
    update public.room_players set score = 0, state = '{}'::jsonb where room_id = r.id;
    update public.game_rooms set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = r.id)
    where id = r.id;
    insert into public.room_events (room_id, round, kind) values (r.id, r.round + 1, 'start');
    return r.code;
  end if;
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind, stake)
  values (v_code, p_game, case when p_ranked then 'Ranked match' when v_stake > 0 then 'Quick match · ' || v_stake || ' coins' else 'Quick match' end,
          v_uid, private.clean_rules(p_game, '{}'::jsonb), 2, v_kind, v_stake)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

-- ---------- tournament entry fees ----------
-- The organiser sets a fee before anyone else joins. Everyone pays it when they join; the champion takes
-- 70% of the pot and the other finalist 30% (all of it when there is no final). Leaving before the start,
-- or the tournament being deleted before it ends, gives the fee back.
create or replace function public.tournament_set_fee(p_t uuid, p_fee int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; p record;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.host_id <> v_uid then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if t.format = 'clubs' then raise exception 'Club matches are free to play'; end if;
  if p_fee not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  if exists (select 1 from public.tournament_players where tournament_id = p_t and user_id <> t.host_id) then
    raise exception 'Set the fee before anyone else joins';
  end if;
  for p in select * from public.tournament_players where tournament_id = p_t loop
    if p.paid > 0 then perform private.pay(p.user_id, p.paid, 0, 'refund:' || t.code); end if;
    if p_fee > 0 then perform private.pay(p.user_id, -p_fee, 0, 'fee:' || t.code); end if;
    update public.tournament_players set paid = p_fee where tournament_id = p_t and user_id = p.user_id;
  end loop;
  update public.tournaments set entry_fee = p_fee, pot = p_fee * (select count(*) from public.tournament_players where tournament_id = p_t), updated_at = now()
  where id = p_t;
end;
$$;

create or replace function private.take_fee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = new.tournament_id for update;
  if not found or t.entry_fee <= 0 then return new; end if;
  perform private.pay(new.user_id, -t.entry_fee, 0, 'fee:' || t.code);
  new.paid := t.entry_fee;
  update public.tournaments set pot = pot + t.entry_fee where id = t.id;
  return new;
end;
$$;
drop trigger if exists tournament_players_fee on public.tournament_players;
create trigger tournament_players_fee before insert on public.tournament_players
  for each row execute function private.take_fee();

create or replace function private.refund_fee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if old.paid <= 0 then return old; end if;
  select * into t from public.tournaments where id = old.tournament_id;
  if found and t.status <> 'registration' then return old; end if;
  perform private.pay(old.user_id, old.paid, 0, 'refund:' || coalesce(t.code, 'tournament'));
  if found then update public.tournaments set pot = greatest(0, pot - old.paid) where id = t.id; end if;
  return old;
end;
$$;
drop trigger if exists tournament_players_refund on public.tournament_players;
create trigger tournament_players_refund before delete on public.tournament_players
  for each row execute function private.refund_fee();

create or replace function private.refund_tournament()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  if old.status = 'finished' then return old; end if;
  for p in select * from public.tournament_players where tournament_id = old.id and paid > 0 loop
    perform private.pay(p.user_id, p.paid, 0, 'refund:' || old.code);
  end loop;
  update public.tournament_players set paid = 0 where tournament_id = old.id;
  return old;
end;
$$;
drop trigger if exists tournaments_refund on public.tournaments;
create trigger tournaments_refund before delete on public.tournaments
  for each row execute function private.refund_tournament();

-- A finished tournament: the prize money, and 25 gems for the champion.
create or replace function private.tournament_prize()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ru uuid; v_first int;
begin
  if new.status <> 'finished' or old.status = 'finished' then return new; end if;
  if new.champion_id is not null then perform private.pay(new.champion_id, 0, 25, 'champion:' || new.code); end if;
  if new.pot > 0 and new.champion_id is not null then
    if coalesce(new.format, 'knockout') = 'knockout' then
      select user_id into v_ru from public.tournament_players
      where tournament_id = new.id and user_id <> new.champion_id and out_round = new.rounds limit 1;
    end if;
    v_first := case when v_ru is null then new.pot else (new.pot * 7) / 10 end;
    perform private.pay(new.champion_id, v_first, 0, 'prize:' || new.code);
    if v_ru is not null then perform private.pay(v_ru, new.pot - v_first, 0, 'prize:' || new.code); end if;
    update public.tournaments set pot = 0 where id = new.id;
    update public.tournament_players set paid = 0 where tournament_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists tournaments_prize on public.tournaments;
create trigger tournaments_prize after update of status on public.tournaments
  for each row execute function private.tournament_prize();

-- What someone sees before joining now includes the fee.
create or replace function public.tournament_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.tournaments; v_club uuid := private.my_club_id();
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status,
    'max_players', t.max_players, 'champion', t.champion_name, 'format', t.format,
    'club_a', t.club_a_name, 'club_b', t.club_b_name, 'fee', t.entry_fee, 'pot', t.pot,
    'can_join', t.format <> 'clubs' or (v_club is not null and v_club in (t.club_a, t.club_b)),
    'players', (select count(*) from public.tournament_players where tournament_id = t.id),
    'host', (select name from public.tournament_players where tournament_id = t.id and user_id = t.host_id),
    'member', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = (select auth.uid())));
end;
$$;

-- ---------- gems for seasons ----------
create or replace function private.season_gems()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.pay(new.user_id, 0, (array[50, 30, 20])[new.place], 'season:' || new.season);
  return new;
end;
$$;
drop trigger if exists season_awards_gems on public.season_awards;
create trigger season_awards_gems after insert on public.season_awards
  for each row when (new.place between 1 and 3) execute function private.season_gems();

-- ---------- sticker packs ----------
create or replace function private.sticker_ok(p_user uuid, p_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_id in ('gg', 'lucky', 'toogood', 'nexttime', 'haha', 'ouch', 'hurry', 'wow')
    or (p_id in ('party', 'clutch', 'gl', 'oops') and private.item_unlocked(p_user, 'stickers', 'party'))
    or (p_id in ('crown', 'bow', 'boss', 'gem') and private.item_unlocked(p_user, 'stickers', 'royal'));
$$;

create or replace function public.room_say(p_room uuid, p_kind text, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text; v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
  if v_name is null then
    if not private.can_watch_room(p_room) then raise exception 'Join the room to chat'; end if;
    v_name := private.player_name();
  end if;
  if p_kind = 'emote' and v_body not in ('😂', '🔥', '👏', '😮', '😡', '🎉', '😭', '🙏') then raise exception 'Unknown emote'; end if;
  if p_kind = 'sticker' and not private.sticker_ok(v_uid, v_body) then raise exception 'Unlock this sticker pack in the locker first'; end if;
  if p_kind not in ('text', 'emote', 'sticker') then raise exception 'Unknown message kind'; end if;
  if v_body = '' then raise exception 'Type a message first'; end if;
  if char_length(v_body) > 200 then raise exception 'Keep it under 200 characters'; end if;
  if (select count(*) from public.room_messages where user_id = v_uid and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'Slow down a little';
  end if;
  insert into public.room_messages (room_id, user_id, name, kind, body) values (p_room, v_uid, v_name, p_kind, v_body) returning id into v_id;
  return v_id;
end;
$$;

-- ---------- Lucky dice ----------
-- A free mini-game: 3 plays a day. Roll 3 dice, keep any, roll the rest up to 2 more times, then cash in.
-- The server rolls every die and works out the prize.
create or replace function private.lucky_prize(d smallint[])
returns jsonb language plpgsql immutable set search_path = '' as $$
declare s int[] := array(select x from unnest(d) x order by x);
begin
  if s[1] = 6 and s[3] = 6 then return jsonb_build_object('kind', 'sixes', 'coins', 150, 'gems', 3); end if;
  if s[1] = s[3] then return jsonb_build_object('kind', 'triple', 'coins', 80, 'gems', 2); end if;
  if s[2] = s[1] + 1 and s[3] = s[2] + 1 then return jsonb_build_object('kind', 'straight', 'coins', 60, 'gems', 0, 'item', true); end if;
  if s[1] = s[2] or s[2] = s[3] then return jsonb_build_object('kind', 'pair', 'coins', 30, 'gems', 0); end if;
  return jsonb_build_object('kind', 'none', 'coins', s[1] + s[2] + s[3], 'gems', 0);
end;
$$;

create or replace function private.lucky_json(l public.lucky_plays, p_left int)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', l.id, 'dice', to_jsonb(l.dice), 'rerolls', l.rerolls, 'done', l.done, 'prize', l.prize,
    'preview', private.lucky_prize(l.dice), 'plays_left', p_left);
$$;

create or replace function public.lucky_start()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today(); p public.player_progress; l public.lucky_plays; v_used int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  v_used := case when p.lucky_day = v_day then p.lucky_plays else 0 end;
  select * into l from public.lucky_plays where user_id = v_uid and day = v_day and not done order by created_at desc limit 1;
  if found then return private.lucky_json(l, 3 - v_used); end if;
  if v_used >= 3 then raise exception 'That''s your 3 plays today. Come back tomorrow!'; end if;
  update public.player_progress set lucky_day = v_day, lucky_plays = v_used + 1 where user_id = v_uid;
  insert into public.lucky_plays (user_id, day, dice)
  values (v_uid, v_day, array[1 + floor(random() * 6), 1 + floor(random() * 6), 1 + floor(random() * 6)]::smallint[])
  returning * into l;
  delete from public.lucky_plays where user_id = v_uid and day < v_day - 7;
  return private.lucky_json(l, 2 - v_used);
end;
$$;

create or replace function public.lucky_reroll(p_id uuid, p_keep boolean[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l public.lucky_plays; k int; v_left int;
begin
  select * into l from public.lucky_plays where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'Start a play first'; end if;
  if l.done then raise exception 'This play is over'; end if;
  if l.rerolls <= 0 then raise exception 'No rolls left. Cash in!'; end if;
  if coalesce(cardinality(p_keep), 0) <> 3 then raise exception 'Say which dice to keep'; end if;
  if p_keep[1] and p_keep[2] and p_keep[3] then raise exception 'Let go of at least one die to roll'; end if;
  for k in 1 .. 3 loop
    if not coalesce(p_keep[k], false) then l.dice[k] := (1 + floor(random() * 6))::smallint; end if;
  end loop;
  update public.lucky_plays set dice = l.dice, rerolls = rerolls - 1 where id = p_id returning * into l;
  select 3 - case when lucky_day = private.today() then lucky_plays else 0 end into v_left from public.player_progress where user_id = v_uid;
  return private.lucky_json(l, v_left);
end;
$$;

create or replace function public.lucky_cash(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l public.lucky_plays; v_p jsonb; v_item text; v_left int;
begin
  select * into l from public.lucky_plays where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'Start a play first'; end if;
  if l.done then raise exception 'This play is already cashed in'; end if;
  v_p := private.lucky_prize(l.dice);
  if (v_p ->> 'item')::boolean then
    v_item := (array['reroll', 'freeze', 'boost'])[1 + floor(random() * 3)::int];
    perform private.give_item(v_uid, v_item, 1);
    v_p := v_p || jsonb_build_object('item', v_item);
  else
    v_p := v_p - 'item';
  end if;
  perform private.pay(v_uid, (v_p ->> 'coins')::int, (v_p ->> 'gems')::int, 'lucky');
  update public.lucky_plays set done = true, prize = v_p where id = p_id returning * into l;
  select 3 - case when lucky_day = private.today() then lucky_plays else 0 end into v_left from public.player_progress where user_id = v_uid;
  return private.lucky_json(l, v_left);
end;
$$;

-- ---------- everything the app shows, in one call ----------
-- Each new level pays 5 gems the first time you reach it.
create or replace function public.my_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_xp int; v_today date := private.today();
  v_streak int; v_next int; v_ch jsonb; v_unl jsonb; v_lvl int; v_items jsonb; v_miss int; v_frz int; v_used int; v_lucky jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  v_xp := private.xp_of(v_uid);
  v_lvl := 1 + v_xp / 100;
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.gem_level < v_lvl then
    update public.player_progress set gem_level = v_lvl where user_id = v_uid;
    perform private.pay(v_uid, 0, 5 * (v_lvl - p.gem_level), 'level:' || v_lvl);
    select * into p from public.player_progress where user_id = v_uid;
  end if;
  select coalesce(jsonb_object_agg(item, qty), '{}'::jsonb) into v_items from public.player_items where user_id = v_uid and qty > 0;
  v_frz := coalesce((v_items ->> 'freeze')::int, 0);
  v_miss := private.missed_days(p);
  -- A streak survives if yesterday (or today) was claimed, or freezes cover up to 3 missed days.
  v_streak := case when v_miss = 0 or (v_miss <= 3 and v_frz >= v_miss) then p.streak else 0 end;
  v_next := case when p.last_claim = v_today then null else (v_streak % 7) + 1 end;
  select coalesce(jsonb_agg(jsonb_build_object('id', c2.cid, 'goal', c2.goal, 'xp', c2.xp, 'coins', c2.coins,
      'progress', coalesce(d.progress, 0), 'done', d.done_at is not null) order by c2.slot), '[]'::jsonb)
    into v_ch
  from private.challenges_of(v_uid, v_today) c2
  left join public.daily_challenges d on d.user_id = v_uid and d.day = v_today and d.cid = c2.cid;
  select coalesce(jsonb_agg(s.kind || ':' || s.id), '[]'::jsonb) into v_unl
  from private.shop_items() s where private.item_unlocked(v_uid, s.kind, s.id);
  v_used := case when p.reroll_day = v_today then p.rerolls else 0 end;
  select private.lucky_json(l, 3 - case when p.lucky_day = v_today then p.lucky_plays else 0 end) into v_lucky
  from public.lucky_plays l where l.user_id = v_uid and l.day = v_today and not l.done order by l.created_at desc limit 1;
  return jsonb_build_object('coins', p.coins, 'gems', p.gems, 'xp', v_xp, 'level', v_lvl, 'into', v_xp % 100,
    'streak', v_streak, 'best_streak', p.best_streak, 'claimed_today', p.last_claim = v_today, 'next_day', v_next,
    'freeze_needed', case when v_miss > 0 and v_streak > 0 then v_miss else 0 end,
    'challenges', v_ch, 'unlocked', v_unl, 'items', v_items, 'boost_games', p.boost_games,
    'swaps_used', v_used, 'swap_cost', case when v_used = 0 then 'free' when coalesce((v_items ->> 'reroll')::int, 0) > 0 then 'item' else 'gems' end,
    'topup', p.coins < 100 and p.last_topup is distinct from v_today,
    'lucky_left', 3 - case when p.lucky_day = v_today then p.lucky_plays else 0 end, 'lucky', v_lucky,
    'equipped', jsonb_build_object('dice', p.dice, 'theme', p.theme, 'frame', p.frame, 'title', p.title, 'sound', p.sound),
    'today', v_today);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.why(text), private.log_wallet(), private.pay(uuid, int, int, text), private.give_item(uuid, text, int),
  private.gem_price(text, text), private.consumables(), private.challenge_pool(), private.challenges_of(uuid, date),
  private.missed_days(public.player_progress), private.take_stakes(), private.pay_pot(), private.refund_room(), private.refund_player(),
  private.take_fee(), private.refund_fee(), private.refund_tournament(), private.tournament_prize(), private.season_gems(),
  private.sticker_ok(uuid, text), private.lucky_prize(smallint[]), private.lucky_json(public.lucky_plays, int)
  from public, anon, authenticated;
revoke all on function public.shop_buy_gems(text, text), public.item_buy(text, text, int), public.item_use(text), public.challenge_reroll(text),
  public.claim_topup(), public.gems_to_coins(int), public.wallet_history(bigint), public.room_set_stake(uuid, int),
  public.quick_match(text, boolean, int), public.tournament_set_fee(uuid, int), public.lucky_start(), public.lucky_reroll(uuid, boolean[]),
  public.lucky_cash(uuid) from public, anon;
grant execute on function public.shop_buy_gems(text, text), public.item_buy(text, text, int), public.item_use(text), public.challenge_reroll(text),
  public.claim_topup(), public.gems_to_coins(int), public.wallet_history(bigint), public.room_set_stake(uuid, int),
  public.quick_match(text, boolean, int), public.tournament_set_fee(uuid, int), public.lucky_start(), public.lucky_reroll(uuid, boolean[]),
  public.lucky_cash(uuid) to authenticated;
