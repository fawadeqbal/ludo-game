-- 0029: The stash, activities, the shop and gem re-rolls. Run this once in the Supabase SQL editor, after 0001-0028.
-- Safe to run twice.
--
-- * Stash: rewards that are earned away from a Claim button (season and tournament rewards, level-up gems,
--   finished daily challenges) wait in public.stash until the player claims them. private.pay sends those
--   reasons there instead of straight into the wallet.
-- * Activities: daily and weekly missions and milestones in tiers (public.activity_defs). Progress is counted
--   from saved games and the wallet log, so it can't be faked. A finished activity stays locked until the
--   player claims it, once per day, week or for good.
-- * Shop: coin packs (for gems), gem packs (for coins, a few a day), items, bundles, three daily deals on looks
--   at 30% off and a free gift every 4 hours.
-- * Gem re-rolls in Double six: a room rule (Off, 1 or 3 per player). Spend 5 gems, or a re-roll token, to throw
--   your last roll away and roll it again while you still have rolls left. Never in ranked games.
-- * Carrom stays out of coin tables (room_set_stake now says so).
--
-- Coins and gems are play money. Nothing here costs real money.

-- ---------- settings the admin panel can change later ----------
create table if not exists public.economy_config (
  id boolean primary key default true check (id),
  reroll_gems int not null default 5 check (reroll_gems between 0 and 100),
  gift_coins int not null default 50 check (gift_coins between 0 and 1000),
  gift_hours int not null default 4 check (gift_hours between 1 and 48),
  deal_off int not null default 30 check (deal_off between 0 and 90)
);
insert into public.economy_config (id) values (true) on conflict (id) do nothing;
alter table public.economy_config enable row level security;
drop policy if exists "economy config is public" on public.economy_config;
create policy "economy config is public" on public.economy_config for select to authenticated using (true);

alter table public.player_progress add column if not exists gift_at timestamptz;

-- ---------- the stash ----------
create table if not exists public.stash (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  source text not null,                -- the reason, as in wallet_log.why: 'season:2026-11:gold', 'level:5', ...
  coins integer not null default 0 check (coins >= 0),
  gems integer not null default 0 check (gems >= 0),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  claimed_at timestamptz
);
create index if not exists stash_user_idx on public.stash (user_id, claimed_at, id desc);
alter table public.stash enable row level security;
drop policy if exists "players read their stash" on public.stash;
create policy "players read their stash" on public.stash for select to authenticated using (user_id = (select auth.uid()));

create or replace function private.to_stash(p_user uuid, p_source text, p_coins int, p_gems int, p_item text default null, p_qty int default 0)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_coins, 0) <= 0 and coalesce(p_gems, 0) <= 0 and coalesce(p_qty, 0) <= 0 then return; end if;
  insert into public.stash (user_id, source, coins, gems, item, qty)
  values (p_user, p_source, greatest(coalesce(p_coins, 0), 0), greatest(coalesce(p_gems, 0), 0), p_item, greatest(coalesce(p_qty, 0), 0));
end;
$$;

-- Rewards for these reasons go to the stash. Everything else (games, pots, refunds, buying) stays immediate.
create or replace function private.stash_reason(p_why text)
returns boolean language sql immutable set search_path = '' as $$
  select split_part(coalesce(p_why, ''), ':', 1) in ('season', 'all_challenges', 'challenge', 'champion', 'prize', 'level', 'gift_box');
$$;

-- Same as 0019, plus the stash.
create or replace function private.pay(p_user uuid, p_coins int, p_gems int, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c int; v_g int;
begin
  if p_coins >= 0 and p_gems >= 0 and (p_coins > 0 or p_gems > 0) and private.stash_reason(p_why) then
    perform private.to_stash(p_user, p_why, p_coins, p_gems);
    return;
  end if;
  perform private.ensure_progress(p_user);
  select coins, gems into v_c, v_g from public.player_progress where user_id = p_user for update;
  if v_c + p_coins < 0 then raise exception 'You need % more coins', -(v_c + p_coins); end if;
  if v_g + p_gems < 0 then raise exception 'You need % more gems', -(v_g + p_gems); end if;
  perform private.why(p_why);
  update public.player_progress set coins = coins + p_coins, gems = gems + p_gems, updated_at = now() where user_id = p_user;
end;
$$;

-- Same as 0019, except a finished challenge's coins wait in the stash (its XP still counts straight away).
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
          update public.player_progress set bonus_xp = bonus_xp + c.xp, updated_at = now() where user_id = v_uid;
          perform private.to_stash(v_uid, 'challenge:' || c.cid, c.coins, 0);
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

-- ---------- activities: missions and milestones ----------
create table if not exists public.activity_defs (
  id text primary key,
  kind text not null check (kind in ('daily', 'weekly', 'milestone')),
  metric text not null,
  goal integer not null check (goal > 0),
  tier smallint not null default 1,
  title text not null,
  icon text not null default '🎯',
  coins integer not null default 0 check (coins >= 0),
  gems integer not null default 0 check (gems >= 0),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  sort integer not null default 0,
  active boolean not null default true
);
alter table public.activity_defs enable row level security;
drop policy if exists "activities are public" on public.activity_defs;
create policy "activities are public" on public.activity_defs for select to authenticated using (true);

insert into public.activity_defs (id, kind, metric, goal, tier, title, icon, coins, gems, item, qty, sort) values
  ('d_play2',     'daily',  'games',   2,  1, 'Play 2 games with friends',        '🎲', 40, 0, null, 0, 10),
  ('d_win1',      'daily',  'wins',    1,  1, 'Win a game',                        '🏆', 50, 1, null, 0, 20),
  ('d_dsix',      'daily',  'dsix',    1,  1, 'Roll a double six',                 '🎯', 30, 0, null, 0, 30),
  ('d_stake',     'daily',  'stakes',  1,  1, 'Play a coin table',                 '🪙', 60, 0, null, 0, 40),
  ('d_daily',     'daily',  'daily',   1,  1, 'Claim your daily reward',           '🎁', 20, 0, null, 0, 50),
  ('w_play15',    'weekly', 'games',   15, 1, 'Play 15 games',                     '🎲', 150, 3, null, 0, 10),
  ('w_win7',      'weekly', 'wins',    7,  1, 'Win 7 games',                       '🏆', 200, 5, null, 0, 20),
  ('w_dsix10',    'weekly', 'dsix',    10, 1, 'Roll 10 double sixes',              '🎯', 120, 3, null, 0, 30),
  ('w_snakes3',   'weekly', 'snakes',  3,  1, 'Play 3 games of Snakes and ladders', '🪜', 100, 2, null, 0, 40),
  ('w_stake5',    'weekly', 'stakes',  5,  1, 'Play 5 coin tables',                '🪙', 250, 0, 'dice_reroll', 1, 50),
  ('w_daily5',    'weekly', 'daily',   5,  1, 'Claim the daily reward 5 times',    '🎁', 0, 5, 'freeze', 1, 60),
  ('w_lucky5',    'weekly', 'lucky',   5,  1, 'Play Lucky dice 5 times',           '🍀', 80, 1, null, 0, 70),
  ('m_games_1',   'milestone', 'games', 10,   1, 'Play 10 games',    '🎲', 100, 2, null, 0, 10),
  ('m_games_2',   'milestone', 'games', 50,   2, 'Play 50 games',    '🎲', 300, 5, null, 0, 10),
  ('m_games_3',   'milestone', 'games', 100,  3, 'Play 100 games',   '🎲', 500, 10, 'dice_reroll', 2, 10),
  ('m_games_4',   'milestone', 'games', 250,  4, 'Play 250 games',   '🎲', 1000, 20, null, 0, 10),
  ('m_games_5',   'milestone', 'games', 500,  5, 'Play 500 games',   '🎲', 2000, 40, null, 0, 10),
  ('m_games_6',   'milestone', 'games', 1000, 6, 'Play 1000 games',  '🎲', 5000, 100, null, 0, 10),
  ('m_wins_1',    'milestone', 'wins', 5,     1, 'Win 5 games',      '🏆', 100, 2, null, 0, 20),
  ('m_wins_2',    'milestone', 'wins', 25,    2, 'Win 25 games',     '🏆', 300, 5, null, 0, 20),
  ('m_wins_3',    'milestone', 'wins', 100,   3, 'Win 100 games',    '🏆', 800, 15, 'boost', 1, 20),
  ('m_wins_4',    'milestone', 'wins', 250,   4, 'Win 250 games',    '🏆', 1500, 30, null, 0, 20),
  ('m_wins_5',    'milestone', 'wins', 500,   5, 'Win 500 games',    '🏆', 3000, 60, null, 0, 20),
  ('m_dsix_1',    'milestone', 'dsix', 10,    1, 'Roll 10 double sixes',  '🎯', 100, 2, null, 0, 30),
  ('m_dsix_2',    'milestone', 'dsix', 50,    2, 'Roll 50 double sixes',  '🎯', 300, 5, null, 0, 30),
  ('m_dsix_3',    'milestone', 'dsix', 200,   3, 'Roll 200 double sixes', '🎯', 800, 15, 'dice_reroll', 3, 30),
  ('m_dsix_4',    'milestone', 'dsix', 500,   4, 'Roll 500 double sixes', '🎯', 2000, 40, null, 0, 30),
  ('m_level_1',   'milestone', 'level', 5,    1, 'Reach level 5',    '⭐', 150, 3, null, 0, 40),
  ('m_level_2',   'milestone', 'level', 10,   2, 'Reach level 10',   '⭐', 300, 5, null, 0, 40),
  ('m_level_3',   'milestone', 'level', 20,   3, 'Reach level 20',   '⭐', 700, 10, null, 0, 40),
  ('m_level_4',   'milestone', 'level', 30,   4, 'Reach level 30',   '⭐', 1200, 20, null, 0, 40),
  ('m_level_5',   'milestone', 'level', 50,   5, 'Reach level 50',   '⭐', 2500, 50, null, 0, 40),
  ('m_friends_1', 'milestone', 'friends', 1,  1, 'Make a friend',    '🤝', 50, 1, null, 0, 50),
  ('m_friends_2', 'milestone', 'friends', 5,  2, 'Make 5 friends',   '🤝', 200, 3, null, 0, 50),
  ('m_friends_3', 'milestone', 'friends', 10, 3, 'Make 10 friends',  '🤝', 400, 5, null, 0, 50),
  ('m_friends_4', 'milestone', 'friends', 25, 4, 'Make 25 friends',  '🤝', 800, 10, null, 0, 50),
  ('m_pots_1',    'milestone', 'pots', 1,     1, 'Win a coin table',     '💰', 100, 1, null, 0, 60),
  ('m_pots_2',    'milestone', 'pots', 10,    2, 'Win 10 coin tables',   '💰', 400, 5, null, 0, 60),
  ('m_pots_3',    'milestone', 'pots', 50,    3, 'Win 50 coin tables',   '💰', 1500, 20, null, 0, 60),
  ('m_titles_1',  'milestone', 'titles', 1,   1, 'Win a tournament',     '👑', 300, 10, null, 0, 70),
  ('m_titles_2',  'milestone', 'titles', 3,   2, 'Win 3 tournaments',    '👑', 800, 20, null, 0, 70),
  ('m_titles_3',  'milestone', 'titles', 10,  3, 'Win 10 tournaments',   '👑', 2500, 50, null, 0, 70),
  ('m_snakes_1',  'milestone', 'snakes', 10,  1, 'Play 10 games of Snakes and ladders', '🪜', 150, 2, null, 0, 80),
  ('m_snakes_2',  'milestone', 'snakes', 50,  2, 'Play 50 games of Snakes and ladders', '🪜', 500, 8, null, 0, 80),
  ('m_carrom_1',  'milestone', 'carrom', 10,  1, 'Play 10 games of Carrom',             '🎯', 150, 2, null, 0, 90),
  ('m_carrom_2',  'milestone', 'carrom', 50,  2, 'Play 50 games of Carrom',             '🎯', 500, 8, null, 0, 90),
  ('m_streak_1',  'milestone', 'streak', 7,   1, 'Keep a 7-day daily streak',  '🔥', 200, 5, null, 0, 100),
  ('m_streak_2',  'milestone', 'streak', 30,  2, 'Keep a 30-day daily streak', '🔥', 1000, 25, null, 0, 100)
on conflict (id) do update set kind = excluded.kind, metric = excluded.metric, goal = excluded.goal, tier = excluded.tier,
  title = excluded.title, icon = excluded.icon, coins = excluded.coins, gems = excluded.gems, item = excluded.item,
  qty = excluded.qty, sort = excluded.sort;

create table if not exists public.activity_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_id text not null references public.activity_defs(id) on delete cascade,
  period text not null,                -- 'd:2026-12-15', 'w:2026-12-14' (the Monday) or 'all'
  claimed_at timestamptz not null default now(),
  primary key (user_id, activity_id, period)
);
alter table public.activity_claims enable row level security;
drop policy if exists "players read their claims" on public.activity_claims;
create policy "players read their claims" on public.activity_claims for select to authenticated using (user_id = (select auth.uid()));

-- How far a player is on one measure since a moment (Pakistan time periods are worked out by the caller).
create or replace function private.activity_metric(p_user uuid, p_metric text, p_from timestamptz)
returns int language plpgsql stable security definer set search_path = '' as $$
declare v bigint := 0;
begin
  if p_metric in ('games', 'wins', 'snakes', 'carrom', 'dice', 'dsix') then
    select case p_metric
        when 'games' then count(*)
        when 'wins' then count(*) filter (where (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false))
        when 'snakes' then count(*) filter (where g.game = 'snakes')
        when 'carrom' then count(*) filter (where g.game = 'carrom')
        when 'dice' then count(*) filter (where g.game = 'double_six')
        else coalesce(sum(case when g.game = 'double_six' then (
          select count(*) from jsonb_array_elements(coalesce(x -> 'results', '[]'::jsonb)) r,
            jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
          where jsonb_typeof(t) = 'array' and jsonb_array_length(t) = 2 and t = '[6, 6]'::jsonb) else 0 end), 0) end
    into v
    from public.game_results g, jsonb_array_elements(g.players) x
    where g.player_ids @> array[p_user] and jsonb_array_length(g.players) >= 2 and g.finished_at >= p_from
      and (x ->> 'user_id')::uuid = p_user;
  elsif p_metric = 'stakes' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'stake:%';
  elsif p_metric = 'pots' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'pot:%';
  elsif p_metric = 'daily' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why = 'daily';
  elsif p_metric = 'lucky' then
    select count(*) into v from public.lucky_plays where user_id = p_user and created_at >= p_from;
  elsif p_metric = 'level' then
    v := 1 + private.xp_of(p_user) / 100;
  elsif p_metric = 'friends' then
    select count(*) into v from public.friendships where status = 'accepted' and (requester_id = p_user or addressee_id = p_user);
  elsif p_metric = 'titles' then
    select count(*) into v from public.tournaments where champion_id = p_user and status = 'finished';
  elsif p_metric = 'streak' then
    select coalesce(best_streak, 0) into v from public.player_progress where user_id = p_user;
  end if;
  return least(coalesce(v, 0), 2000000000)::int;
end;
$$;

-- Every active activity with the player's progress, its period and whether it's been claimed.
create or replace function private.activities_of(p_user uuid)
returns table (id text, kind text, metric text, goal int, tier smallint, title text, icon text, coins int, gems int,
  item text, qty int, sort int, progress int, period text, claimed boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_day date := private.today(); v_week date := date_trunc('week', private.today())::date;
begin
  return query
  with d as (select * from public.activity_defs a where a.active),
  m as (select distinct d.kind, d.metric from d),
  v as (select m.kind, m.metric, private.activity_metric(p_user, m.metric,
          case m.kind when 'daily' then (v_day::timestamp at time zone 'Asia/Karachi')
                      when 'weekly' then (v_week::timestamp at time zone 'Asia/Karachi')
                      else '-infinity'::timestamptz end) as val from m)
  select d.id, d.kind, d.metric, d.goal, d.tier, d.title, d.icon, d.coins, d.gems, d.item, d.qty, d.sort,
    least(v.val, d.goal), p.period, c.user_id is not null
  from d join v on v.kind = d.kind and v.metric = d.metric
  cross join lateral (select case d.kind when 'daily' then 'd:' || v_day when 'weekly' then 'w:' || v_week else 'all' end as period) p
  left join public.activity_claims c on c.user_id = p_user and c.activity_id = d.id and c.period = p.period;
end;
$$;

-- The Activities screen. Times are for the countdowns: when today and this week end.
create or replace function public.activity_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(a) order by a.kind, a.sort, a.tier) from private.activities_of(v_uid) a), '[]'::jsonb),
    'day_ends', ((v_day + 1)::timestamp at time zone 'Asia/Karachi'),
    'week_ends', ((date_trunc('week', v_day)::date + 7)::timestamp at time zone 'Asia/Karachi'));
end;
$$;

-- Claims one finished activity: pays it straight into the wallet.
create or replace function private.claim_activity(p_user uuid, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record;
begin
  select * into a from private.activities_of(p_user) x where x.id = p_id;
  if not found then raise exception 'That activity isn''t running'; end if;
  if a.claimed then raise exception 'Already claimed'; end if;
  if a.progress < a.goal then raise exception 'Finish it first: % of %', a.progress, a.goal; end if;
  if a.kind = 'milestone' and exists (select 1 from public.activity_defs d where d.metric = a.metric and d.kind = 'milestone'
      and d.tier < a.tier and d.active and not exists (select 1 from public.activity_claims c where c.user_id = p_user and c.activity_id = d.id)) then
    raise exception 'Claim the earlier tier first';
  end if;
  insert into public.activity_claims (user_id, activity_id, period) values (p_user, p_id, a.period) on conflict do nothing;
  if not found then raise exception 'Already claimed'; end if;
  if a.coins > 0 or a.gems > 0 then perform private.pay(p_user, a.coins, a.gems, 'activity:' || p_id); end if;
  if a.item is not null and a.qty > 0 then perform private.give_item(p_user, a.item, a.qty); end if;
  return jsonb_build_object('id', p_id, 'coins', a.coins, 'gems', a.gems, 'item', a.item, 'qty', a.qty);
end;
$$;

create or replace function public.activity_claim(p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;   -- one claim at a time per player
  return private.claim_activity(v_uid, p_id);
end;
$$;

-- ---------- the stash: list and claim ----------
create or replace function public.stash_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.at, 'source', s.source, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty) order by s.id desc)
      from public.stash s where s.user_id = v_uid and s.claimed_at is null), '[]'::jsonb),
    'ready', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'icon', a.icon, 'tier', a.tier, 'coins', a.coins, 'gems', a.gems, 'item', a.item, 'qty', a.qty) order by a.kind, a.sort, a.tier)
      from private.activities_of(v_uid) a where not a.claimed and a.progress >= a.goal
        and (a.kind <> 'milestone' or not exists (select 1 from private.activities_of(v_uid) b where b.metric = a.metric and b.kind = 'milestone' and b.tier < a.tier and not b.claimed))), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(r order by r ->> 'claimed_at' desc) from (
      select jsonb_build_object('id', s.id, 'at', s.at, 'claimed_at', s.claimed_at, 'source', s.source, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty) r
      from public.stash s where s.user_id = v_uid and s.claimed_at is not null order by s.claimed_at desc limit 20) z), '[]'::jsonb));
end;
$$;

create or replace function private.claim_stash_row(p_user uuid, p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.stash;
begin
  update public.stash set claimed_at = now() where id = p_id and user_id = p_user and claimed_at is null returning * into s;
  if not found then raise exception 'Already claimed'; end if;
  if s.coins > 0 or s.gems > 0 then perform private.pay(p_user, s.coins, s.gems, 'stash:' || s.source); end if;
  if s.item is not null and s.qty > 0 then perform private.give_item(p_user, s.item, s.qty); end if;
  return jsonb_build_object('id', s.id, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty);
end;
$$;

create or replace function public.stash_claim(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  return private.claim_stash_row(v_uid, p_id);
end;
$$;

-- Everything in the stash and every finished activity, in one go. Returns the totals.
create or replace function public.stash_claim_all()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s record; a record; r jsonb; v_c int := 0; v_g int := 0; v_n int := 0; v_items jsonb := '{}'::jsonb; v_more boolean := true;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  for s in select id from public.stash where user_id = v_uid and claimed_at is null order by id loop
    r := private.claim_stash_row(v_uid, s.id);
    v_c := v_c + (r ->> 'coins')::int; v_g := v_g + (r ->> 'gems')::int; v_n := v_n + 1;
    if r ->> 'item' is not null then v_items := jsonb_set(v_items, array[r ->> 'item'], to_jsonb(coalesce((v_items ->> (r ->> 'item'))::int, 0) + (r ->> 'qty')::int)); end if;
  end loop;
  -- Milestones go tier by tier, so loop until nothing more is ready (at most a few rounds).
  for k in 1..8 loop
    exit when not v_more;
    v_more := false;
    for a in select x.id from private.activities_of(v_uid) x where not x.claimed and x.progress >= x.goal order by x.kind, x.sort, x.tier loop
      begin
        r := private.claim_activity(v_uid, a.id);
        v_c := v_c + (r ->> 'coins')::int; v_g := v_g + (r ->> 'gems')::int; v_n := v_n + 1; v_more := true;
        if r ->> 'item' is not null then v_items := jsonb_set(v_items, array[r ->> 'item'], to_jsonb(coalesce((v_items ->> (r ->> 'item'))::int, 0) + (r ->> 'qty')::int)); end if;
      exception when others then null;   -- a later tier waits for the round after its earlier one
      end;
    end loop;
  end loop;
  return jsonb_build_object('claimed', v_n, 'coins', v_c, 'gems', v_g, 'items', v_items);
end;
$$;

-- Counts for the red dots on the home screen.
create or replace function public.inbox_counts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_ready int;
begin
  if v_uid is null then return jsonb_build_object('stash', 0, 'activities', 0); end if;
  select count(*) into v_ready from private.activities_of(v_uid) a where not a.claimed and a.progress >= a.goal;
  return jsonb_build_object('stash', (select count(*) from public.stash where user_id = v_uid and claimed_at is null), 'activities', v_ready);
end;
$$;

-- ---------- the shop ----------
-- Items you use up, now with dice re-roll tokens (gems only). Same as 0019 otherwise.
create or replace function private.consumables()
returns table (item text, coins int, gems int)
language sql immutable set search_path = '' as $$
  values ('reroll', 100, 5), ('freeze', null::int, 10), ('boost', 150, 8), ('dice_reroll', null::int, 5);
$$;

-- Everything on the shop's shelves. cost_*: what you pay. coins/gems/item/qty: what you get.
-- per_day: how many a day (null = no limit). once: only ever once.
create or replace function private.store_offers()
returns table (id text, sect text, title text, icon text, cost_coins int, cost_gems int, coins int, gems int,
  item text, qty int, items jsonb, per_day int, once boolean, tag text, sort int)
language sql immutable set search_path = '' as $$
  values
    ('coins_s',  'coins',   'Pile of coins',    '🪙', 0,    10,  300,  0,  null::text, 0, null::jsonb, null::int, false, null::text, 10),
    ('coins_m',  'coins',   'Bag of coins',     '💰', 0,    30,  1000, 0,  null, 0, null, null, false, 'Popular', 20),
    ('coins_l',  'coins',   'Chest of coins',   '🧰', 0,    100, 3600, 0,  null, 0, null, null, false, 'Best value', 30),
    ('gems_s',   'gems',    'Handful of gems',  '💎', 600,  0,   0,    5,  null, 0, null, 3,    false, null, 10),
    ('gems_m',   'gems',    'Pouch of gems',    '💎', 1100, 0,   0,    10, null, 0, null, 2,    false, 'Popular', 20),
    ('gems_l',   'gems',    'Crate of gems',    '💎', 2800, 0,   0,    30, null, 0, null, 1,    false, 'Best value', 30),
    ('reroll_1', 'items',   'Dice re-roll',     '🎲', 0,    5,   0,    0,  'dice_reroll', 1, null, null, false, null, 10),
    ('reroll_5', 'items',   '5 dice re-rolls',  '🎲', 0,    20,  0,    0,  'dice_reroll', 5, null, null, false, 'Save 20%', 20),
    ('boost_1',  'items',   'Coin boost',       '🚀', 150,  0,   0,    0,  'boost', 1, null, null, false, null, 30),
    ('swap_1',   'items',   'Challenge swap',   '🔄', 100,  0,   0,    0,  'reroll', 1, null, null, false, null, 40),
    ('freeze_1', 'items',   'Streak freeze',    '🧊', 0,    10,  0,    0,  'freeze', 1, null, null, false, null, 50),
    ('starter',  'bundles', 'Starter pack',     '🎁', 0,    20,  1500, 0,  null, 0, '{"dice_reroll": 3, "boost": 1}'::jsonb, null, true, 'One time only', 10),
    ('pro',      'bundles', 'Pro pack',         '👑', 0,    60,  4000, 0,  null, 0, '{"dice_reroll": 5, "boost": 2, "freeze": 1}'::jsonb, 1, false, 'Once a day', 20);
$$;

-- Today's deals: the same 4 looks for everyone, picked by the date, at a discount.
create or replace function private.store_deals(p_day date)
returns table (kind text, id text, price int, was int)
language sql stable set search_path = '' as $$
  select s.kind, s.id, (greatest(5, round(s.price * (100 - c.deal_off) / 100.0 / 5) * 5))::int, s.price
  from private.shop_items() s, public.economy_config c
  where s.price > 0 and s.kind in ('dice', 'theme', 'frame', 'title', 'sound')
  order by md5(p_day::text || s.kind || s.id)
  limit 4;
$$;

create table if not exists public.store_buys (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  offer text not null,
  at timestamptz not null default now()
);
create index if not exists store_buys_user_idx on public.store_buys (user_id, offer, at desc);
alter table public.store_buys enable row level security;

create or replace function public.store()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today(); v_from timestamptz; p public.player_progress; c public.economy_config;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  v_from := v_day::timestamp at time zone 'Asia/Karachi';
  select * into p from public.player_progress where user_id = v_uid;
  select * into c from public.economy_config limit 1;
  return jsonb_build_object(
    'offers', (select jsonb_agg(jsonb_build_object('id', o.id, 'sect', o.sect, 'title', o.title, 'icon', o.icon,
        'cost_coins', o.cost_coins, 'cost_gems', o.cost_gems, 'coins', o.coins, 'gems', o.gems, 'item', o.item, 'qty', o.qty,
        'items', o.items, 'per_day', o.per_day, 'once', o.once, 'tag', o.tag,
        'left', case when o.once then case when exists (select 1 from public.store_buys b where b.user_id = v_uid and b.offer = o.id) then 0 else 1 end
                     when o.per_day is not null then greatest(0, o.per_day - (select count(*) from public.store_buys b where b.user_id = v_uid and b.offer = o.id and b.at >= v_from))::int
                     else null end) order by o.sect, o.sort)
      from private.store_offers() o),
    'deals', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'id', d.id, 'price', d.price, 'was', d.was,
        'owned', private.item_unlocked(v_uid, d.kind, d.id)))
      from private.store_deals(v_day) d), '[]'::jsonb),
    'deals_end', ((v_day + 1)::timestamp at time zone 'Asia/Karachi'),
    'gift', jsonb_build_object('coins', c.gift_coins, 'ready_at', coalesce(p.gift_at + make_interval(hours => c.gift_hours), now() - interval '1 second')),
    'reroll_gems', c.reroll_gems);
end;
$$;

-- Buy an offer, or a deal ('deal:<kind>:<id>'). Returns the player's progress, like the other shop calls.
create or replace function public.store_buy(p_offer text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); o record; d record; v_from timestamptz := private.today()::timestamp at time zone 'Asia/Karachi'; k text; v_have int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  if p_offer like 'deal:%' then
    select * into d from private.store_deals(private.today()) x where 'deal:' || x.kind || ':' || x.id = p_offer;
    if not found then raise exception 'That deal has ended. See today''s deals'; end if;
    if private.item_unlocked(v_uid, d.kind, d.id) then raise exception 'You already have this'; end if;
    perform private.pay(v_uid, -d.price, 0, 'buy:' || d.kind || ':' || d.id);
    update public.player_progress set owned = array_append(owned, d.kind || ':' || d.id) where user_id = v_uid;
    insert into public.store_buys (user_id, offer) values (v_uid, p_offer);
    return public.my_progress();
  end if;
  select * into o from private.store_offers() x where x.id = p_offer;
  if not found then raise exception 'That isn''t in the shop'; end if;
  if o.once and exists (select 1 from public.store_buys b where b.user_id = v_uid and b.offer = o.id) then raise exception 'You already bought this one'; end if;
  if o.per_day is not null and (select count(*) from public.store_buys b where b.user_id = v_uid and b.offer = o.id and b.at >= v_from) >= o.per_day then
    raise exception 'That''s the most for today. More tomorrow!';
  end if;
  if o.item is not null then
    select coalesce((select qty from public.player_items where user_id = v_uid and item = o.item), 0) into v_have;
    if v_have + o.qty > 20 then raise exception 'You can hold up to 20 of these'; end if;
  end if;
  -- Pay first (fails if there isn't enough), then hand over what was bought.
  if o.cost_coins > 0 or o.cost_gems > 0 then perform private.pay(v_uid, -o.cost_coins, -o.cost_gems, 'shop:' || o.id); end if;
  if o.coins > 0 or o.gems > 0 then perform private.pay(v_uid, o.coins, o.gems, 'shop:' || o.id); end if;
  if o.item is not null and o.qty > 0 then perform private.give_item(v_uid, o.item, o.qty); end if;
  if o.items is not null then
    for k in select jsonb_object_keys(o.items) loop
      perform private.give_item(v_uid, k, least(20 - coalesce((select qty from public.player_items where user_id = v_uid and item = k), 0), (o.items ->> k)::int));
    end loop;
  end if;
  insert into public.store_buys (user_id, offer) values (v_uid, o.id);
  return public.my_progress();
end;
$$;

-- The free gift: coins every few hours, straight into the wallet.
create or replace function public.store_gift()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.economy_config; v_at timestamptz;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select gift_at into v_at from public.player_progress where user_id = v_uid for update;
  select * into c from public.economy_config limit 1;
  if v_at is not null and v_at + make_interval(hours => c.gift_hours) > now() then raise exception 'Your next gift isn''t ready yet'; end if;
  update public.player_progress set gift_at = now() where user_id = v_uid;
  perform private.pay(v_uid, c.gift_coins, 0, 'gift');
  return public.my_progress();
end;
$$;

-- ---------- Double six: the gem re-roll rule ----------
-- Same as 0028, plus reroll (0, 1 or 3 a player) for Double six. Missing means 0, so older rooms and tournaments don't change.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int; x int;
begin
  t := coalesce((p_rules ->> 'timer')::int, case when p_game = 'carrom' then 20 else 15 end);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    x := coalesce((p_rules ->> 'reroll')::int, 0);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    if x not in (0, 1, 3) then raise exception 'Gem re-rolls are Off, 1 or 3 for each player'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t) || case when x > 0 then jsonb_build_object('reroll', x) else '{}'::jsonb end;
  end if;
  if p_game = 'snakes' then
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'timer', t);
  end if;
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'turns')::int, 8);
    if r not in (5, 8, 12, 15) then raise exception 'Choose 5, 8, 12 or 15 turns'; end if;
    return jsonb_build_object('turns', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- Throw your last roll away and roll again. Only on your turn, between rolls (not in a double six chain or a
-- super over), while you still have rolls left, up to the room's limit. Uses a re-roll token if you have one,
-- otherwise gems. The old roll is kept in a 'reroll' event so the replay can show it.
create or replace function public.dice_reroll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; v_results jsonb; v_main int; v_last jsonb;
  v_used int; v_max int; v_cost int; v_token boolean := false;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'double_six' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  if r.kind = 'ranked' then raise exception 'No re-rolls in ranked games'; end if;
  v_max := coalesce((r.rules ->> 'reroll')::int, 0);
  if v_max <= 0 then raise exception 'Re-rolls are off in this room'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  if coalesce((r.state ->> 'so')::int, 0) > 0 then raise exception 'No re-rolls in a super over'; end if;
  if jsonb_array_length(coalesce(r.state -> 'chain', '[]'::jsonb)) > 0 then raise exception 'Finish this roll first'; end if;
  v_results := coalesce(p.state -> 'results', '[]'::jsonb);
  select count(*) into v_main from jsonb_array_elements(v_results) e where not (e ? 'so');
  if v_main = 0 then raise exception 'Roll first, then you can re-roll it'; end if;
  if v_main >= (r.rules ->> 'results')::int then raise exception 'That was your last roll'; end if;
  select count(*) into v_used from public.room_events where room_id = p_room and round = r.round and kind = 'reroll' and user_id = v_uid;
  if v_used >= v_max then raise exception 'No re-rolls left this game'; end if;

  -- Pay: a token first, else gems.
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = 'dice_reroll' and qty > 0;
  v_token := found;
  if not v_token then
    select reroll_gems into v_cost from public.economy_config limit 1;
    perform private.pay(v_uid, 0, -coalesce(v_cost, 5), 'reroll:' || r.code);
  end if;

  v_last := v_results -> (jsonb_array_length(v_results) - 1);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}', v_results - (jsonb_array_length(v_results) - 1)),
    score = score - coalesce((v_last ->> 'value')::int, 0)
  where room_id = p_room and user_id = v_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'reroll', jsonb_build_object('name', p.name, 'old', v_last, 'token', v_token, 'left', v_max - v_used - 1));
  return private.roll_for(p_room, v_uid, false) || jsonb_build_object('rerolled', v_last -> 'value', 'reroll_left', v_max - v_used - 1, 'token', v_token);
end;
$$;

-- ---------- coin tables: not for Carrom yet ----------
-- Same as 0019, plus the Carrom check.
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
  if p_stake > 0 and r.game = 'carrom' then raise exception 'Coin tables for Carrom come after the beta'; end if;
  update public.game_rooms set stake = p_stake, updated_at = now() where id = p_room;
  insert into public.room_events (room_id, user_id, round, kind, data) values (p_room, v_uid, r.round, 'stake', jsonb_build_object('stake', p_stake));
end;
$$;

-- ---------- who can call what ----------
revoke all on function private.to_stash(uuid, text, int, int, text, int), private.stash_reason(text), private.activity_metric(uuid, text, timestamptz),
  private.activities_of(uuid), private.claim_activity(uuid, text), private.claim_stash_row(uuid, bigint), private.store_offers(),
  private.store_deals(date) from public, anon, authenticated;
revoke all on function public.activity_list(), public.activity_claim(text), public.stash_list(), public.stash_claim(bigint), public.stash_claim_all(),
  public.inbox_counts(), public.store(), public.store_buy(text), public.store_gift(), public.dice_reroll(uuid) from public, anon;
grant execute on function public.activity_list(), public.activity_claim(text), public.stash_list(), public.stash_claim(bigint), public.stash_claim_all(),
  public.inbox_counts(), public.store(), public.store_buy(text), public.store_gift(), public.dice_reroll(uuid) to authenticated;
grant select on public.economy_config, public.activity_defs, public.stash, public.activity_claims to authenticated;
