-- Game Night: season standings and rewards for every tier.
-- When a monthly ranked season ends, every player who played enough ranked games that season gets
-- coins and gems for the best tier they reached (on top of the gems the top 3 already get, from 0019).
-- The new season then starts with a quarter of last season's points (at most 300), not from 0.
-- Rewards and these numbers live in tables, so they can be changed later without code.
-- Also: the full standings for a season (with a friends filter), and past seasons with their final results.
-- Run this once in the Supabase SQL Editor after 0025. Safe to run again.
-- Seasons that ended before this file was run are not paid out; the first payout is for the season running now.

-- ---------- settings ----------
create table if not exists public.season_rewards (
  tier text primary key check (tier in ('bronze', 'silver', 'gold', 'diamond')),
  coins integer not null default 0 check (coins >= 0),
  gems integer not null default 0 check (gems >= 0),
  badge text not null default '',
  sort smallint not null default 0
);
insert into public.season_rewards (tier, coins, gems, badge, sort) values
  ('bronze', 100, 0, '🥉', 1), ('silver', 200, 5, '🥈', 2), ('gold', 400, 10, '🥇', 3), ('diamond', 1000, 30, '💎', 4)
on conflict (tier) do nothing;

create table if not exists public.season_config (
  id smallint primary key default 1 check (id = 1),
  min_games integer not null default 5 check (min_games >= 0),   -- ranked games needed in a season for its reward
  carry_pct integer not null default 25 check (carry_pct between 0 and 100),  -- share of last season's points to start with
  carry_max integer not null default 300 check (carry_max >= 0),
  rewards_from text not null default to_char((now() at time zone 'Asia/Karachi')::date, 'YYYY-MM') check (rewards_from ~ '^\d{4}-\d{2}$')
);
insert into public.season_config (id) values (1) on conflict (id) do nothing;

-- ---------- what was paid ----------
-- One row per player per finished season: their final place, best tier and what they got.
create table if not exists public.season_results (
  season text not null check (season ~ '^\d{4}-\d{2}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  place integer not null,
  points integer not null,
  tier text not null,
  games integer not null,
  wins integer not null,
  coins integer not null default 0,
  gems integer not null default 0,
  seen boolean not null default false,
  at timestamptz not null default now(),
  primary key (season, user_id)
);
create index if not exists season_results_user_idx on public.season_results (user_id, season desc);

-- Seasons whose rewards and carry-over are done.
create table if not exists public.season_closed (
  season text primary key,
  closed_at timestamptz not null default now()
);

alter table public.season_rewards enable row level security;
alter table public.season_config enable row level security;
alter table public.season_results enable row level security;
alter table public.season_closed enable row level security;
drop policy if exists "Signed-in players can see season rewards" on public.season_rewards;
create policy "Signed-in players can see season rewards" on public.season_rewards for select to authenticated using (true);
drop policy if exists "Signed-in players can see season settings" on public.season_config;
create policy "Signed-in players can see season settings" on public.season_config for select to authenticated using (true);
drop policy if exists "Players can see their own season results" on public.season_results;
create policy "Players can see their own season results" on public.season_results for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.season_rewards, public.season_config, public.season_results, public.season_closed from anon, authenticated;

-- ---------- closing a season ----------
-- Same as 0014 (the top 3 get their badges, and 0019's gems), plus: everyone who played enough gets the
-- reward for their best tier, and the next season starts with some of their points. Each season is done
-- once: a lock stops two callers at the same moment, and season_closed and season_results stop repeats.
create or replace function private.close_seasons()
returns void language plpgsql security definer set search_path = '' as $$
declare s text; v_now text := private.season_now(); c public.season_config; v_next text; v_new int;
begin
  -- Cheap check first: nothing to do most of the time.
  if not exists (select 1 from public.rank_points where season < v_now
                   and (season not in (select season from public.season_awards) or season not in (select season from public.season_closed))) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('game-night-close-seasons'));
  for s in select distinct season from public.rank_points
           where season < v_now and season not in (select season from public.season_awards)
  loop
    insert into public.season_awards (season, place, user_id, name, points)
    select s, rn, user_id, name, points from (
      select user_id, name, points, row_number() over (order by points desc, wins desc, games desc, updated_at) as rn
      from public.rank_points where season = s and games > 0
    ) x where rn <= 3
    on conflict do nothing;
  end loop;

  select * into c from public.season_config where id = 1;
  if not found then return; end if;
  for s in select distinct season from public.rank_points
           where season < v_now and season not in (select season from public.season_closed) order by 1
  loop
    insert into public.season_closed (season) values (s) on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then continue; end if;
    if s >= c.rewards_from then
      -- Final standings and rewards, for everyone who played at least one ranked game.
      with b as (
        select r.*, (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as pl
        from public.rank_points r where r.season = s and r.games > 0
      ), ins as (
        insert into public.season_results (season, user_id, name, place, points, tier, games, wins, coins, gems)
        select s, b.user_id, b.name, b.pl, b.points, private.tier_of(b.best), b.games, b.wins,
          case when b.games >= c.min_games then coalesce(w.coins, 0) else 0 end,
          case when b.games >= c.min_games then coalesce(w.gems, 0) else 0 end
        from b left join public.season_rewards w on w.tier = private.tier_of(b.best)
        on conflict (season, user_id) do nothing
        returning user_id, coins, gems, tier
      )
      select count(*) into v_new from (
        select private.pay(i.user_id, i.coins, i.gems, 'season:' || s || ':' || i.tier) from ins i where i.coins > 0 or i.gems > 0
      ) p;
    end if;
    -- The next season starts with a share of this season's points.
    v_next := to_char(to_date(s || '-01', 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM');
    if v_next = v_now and c.carry_pct > 0 then
      insert into public.rank_points as rp (season, user_id, name, points, games, wins, best)
      select v_next, r.user_id, r.name, least(r.points * c.carry_pct / 100, c.carry_max), 0, 0, least(r.points * c.carry_pct / 100, c.carry_max)
      from public.rank_points r where r.season = s and r.games > 0 and least(r.points * c.carry_pct / 100, c.carry_max) > 0
      on conflict (season, user_id) do update set points = rp.points + excluded.points, best = greatest(rp.best, rp.points + excluded.points);
    end if;
  end loop;
end;
$$;

-- ---------- what the app reads ----------
-- A season's full standings: place, tier, points, games and wins. With p_friends, only you and your friends
-- (with their places in the whole season). Places count players who played at least one ranked game.
create or replace function public.season_standings(p_season text default null, p_friends boolean default false, p_limit int default 100)
returns table (place int, user_id uuid, name text, points int, tier text, games int, wins int, is_me boolean, is_friend boolean)
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_s text := coalesce(nullif(p_season, ''), private.season_now());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if v_s !~ '^\d{4}-\d{2}$' then raise exception 'Unknown season'; end if;
  perform private.close_seasons();
  return query
  with b as (
    select (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as pl,
      r.user_id as uid, r.name as nm, r.points as pts, r.games as gs, r.wins as ws
    from public.rank_points r where r.season = v_s and r.games > 0
  ), f as (
    select b.*, b.uid = v_uid as me, private.are_friends(v_uid, b.uid) as fr from b
  )
  select f.pl, f.uid, f.nm, f.pts, private.tier_of(f.pts), f.gs, f.ws, f.me, f.fr
  from f
  where (not coalesce(p_friends, false) and (f.pl <= least(greatest(coalesce(p_limit, 100), 1), 200) or f.me))
     or (coalesce(p_friends, false) and (f.me or f.fr))
  order by f.pl;
end;
$$;

-- Past seasons, newest first: how many played, the top 3, and your own final place, tier and reward.
create or replace function public.season_history(p_limit int default 12)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_now text := private.season_now();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  return coalesce((
    select jsonb_agg(x order by x ->> 'season' desc) from (
      select jsonb_build_object(
        'season', s.season,
        'players', (select count(*) from public.rank_points r where r.season = s.season and r.games > 0),
        'top', coalesce((select jsonb_agg(jsonb_build_object('place', a.place, 'user_id', a.user_id, 'name', a.name, 'points', a.points) order by a.place)
                          from public.season_awards a where a.season = s.season), '[]'::jsonb),
        'mine', (select jsonb_build_object('place', m.place, 'points', m.points, 'tier', m.tier, 'games', m.games, 'wins', m.wins, 'coins', m.coins, 'gems', m.gems)
                 from public.season_results m where m.season = s.season and m.user_id = v_uid),
        'me', (select jsonb_build_object('points', r.points, 'games', r.games, 'wins', r.wins, 'tier', private.tier_of(r.best))
               from public.rank_points r where r.season = s.season and r.user_id = v_uid and r.games > 0)
      ) as x
      from (select distinct season from public.rank_points where season < v_now order by season desc
            limit least(greatest(coalesce(p_limit, 12), 1), 36)) s
    ) y
  ), '[]'::jsonb);
end;
$$;

-- Season rewards you haven't seen yet (for the "Season rewards" sheet). Reading them marks them seen.
create or replace function public.season_news()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  select coalesce(jsonb_agg(jsonb_build_object('season', season, 'place', place, 'points', points, 'tier', tier, 'games', games,
           'coins', coins, 'gems', gems) order by season desc), '[]'::jsonb)
    into v from public.season_results where user_id = v_uid and not seen;
  update public.season_results set seen = true where user_id = v_uid and not seen;
  return v;
end;
$$;

-- Seasons close at midnight Pakistan time on the 1st, even if nobody opens Ranked.
do $$
begin
  perform cron.unschedule('game-night-seasons') where exists (select 1 from cron.job where jobname = 'game-night-seasons');
  perform cron.schedule('game-night-seasons', '5 19 * * *', 'select private.close_seasons()');
exception when others then raise notice 'Season close is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

revoke all on function private.close_seasons() from public, anon, authenticated;
revoke all on function public.season_standings(text, boolean, int), public.season_history(int), public.season_news() from public, anon;
grant execute on function public.season_standings(text, boolean, int), public.season_history(int), public.season_news() to authenticated;
