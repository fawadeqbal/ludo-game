-- 0014: Quick match with random players, ranked mode with tiers (Bronze, Silver, Gold, Diamond)
-- and monthly seasons with a fresh leaderboard and badges for the top 3. Run this once in the
-- Supabase SQL editor, after 0001-0013.

-- ---------- what kind of room it is ----------
-- casual: made by a player and shared by link (all rooms so far). quick and ranked: made by quick match.
alter table public.game_rooms add column if not exists kind text not null default 'casual';
alter table public.game_rooms drop constraint if exists game_rooms_kind_check;
alter table public.game_rooms add constraint game_rooms_kind_check check (kind in ('casual', 'quick', 'ranked'));
create index if not exists game_rooms_open_quick_idx on public.game_rooms (kind, game, created_at) where status = 'lobby' and kind <> 'casual';

-- ---------- ranked points, one row per player per season (a month, Pakistan time) ----------
create table if not exists public.rank_points (
  season text not null check (season ~ '^\d{4}-\d{2}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Player',
  points integer not null default 0 check (points >= 0),
  games integer not null default 0,
  wins integer not null default 0,
  best integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (season, user_id)
);
create index if not exists rank_points_board_idx on public.rank_points (season, points desc, wins desc);

-- The top 3 of every finished season, kept for good.
create table if not exists public.season_awards (
  season text not null,
  place smallint not null check (place between 1 and 3),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  points integer not null,
  primary key (season, place)
);

alter table public.rank_points enable row level security;
alter table public.season_awards enable row level security;
drop policy if exists "Signed-in players can see ranked points" on public.rank_points;
create policy "Signed-in players can see ranked points" on public.rank_points for select to authenticated using (true);
drop policy if exists "Signed-in players can see season awards" on public.season_awards;
create policy "Signed-in players can see season awards" on public.season_awards for select to authenticated using (true);

-- ---------- helpers ----------
create or replace function private.season_now()
returns text language sql stable set search_path = '' as $$
  select to_char(private.today(), 'YYYY-MM');
$$;

create or replace function private.tier_of(p_points int)
returns text language sql immutable set search_path = '' as $$
  select case when p_points >= 1200 then 'diamond' when p_points >= 700 then 'gold' when p_points >= 300 then 'silver' else 'bronze' end;
$$;

-- When a season is over, its top 3 get their badges. Runs whenever someone opens ranked.
create or replace function private.close_seasons()
returns void language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  for s in select distinct season from public.rank_points
           where season < private.season_now() and season not in (select season from public.season_awards)
  loop
    insert into public.season_awards (season, place, user_id, name, points)
    select s, rn, user_id, name, points from (
      select user_id, name, points, row_number() over (order by points desc, wins desc, games desc, updated_at) as rn
      from public.rank_points where season = s and games > 0
    ) x where rn <= 3
    on conflict do nothing;
  end loop;
end;
$$;

-- ---------- quick match ----------
-- Joins the oldest open quick (or ranked) room for this game that someone made in the last 3 minutes,
-- and starts the game straight away. With nobody waiting, it opens one and waits there. Returns the room code.
-- To stop waiting, leave the room (room_leave); the room goes away because you made it.
create or replace function public.quick_match(p_game text, p_ranked boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes') then raise exception 'Unknown game'; end if;
  -- Already waiting? Go back to that room.
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  -- Old waiting rooms nobody joined go away.
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.created_at > now() - interval '3 minutes'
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
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind)
  values (v_code, p_game, case when p_ranked then 'Ranked match' else 'Quick match' end, v_uid,
          private.clean_rules(p_game, '{}'::jsonb), 2, v_kind)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

-- How many players are waiting for each kind of quick match right now (shown on the quick match screen).
create or replace function public.quick_waiting()
returns table (game text, kind text, waiting int)
language sql stable security definer set search_path = '' as $$
  select g.game, g.kind, count(*)::int from public.game_rooms g
  where (select auth.uid()) is not null and g.kind in ('quick', 'ranked') and g.status = 'lobby'
    and g.created_at > now() - interval '3 minutes' and g.host_id <> (select auth.uid())
  group by g.game, g.kind;
$$;

-- ---------- ranked points after each ranked game ----------
-- A win gives 25 points, a loss takes 15 (never below 0), a tie gives 5 each.
-- Against the same player, only the first 5 ranked games each day count, so friends can't trade points.
create or replace function private.rank_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_season text := private.season_now(); e jsonb; v_top int; v_n int; v_delta int; v_pair int;
begin
  if new.room_id is null then return new; end if;
  select kind into v_kind from public.game_rooms where id = new.room_id;
  if v_kind is distinct from 'ranked' or jsonb_array_length(new.players) <> 2 then return new; end if;
  select count(*) into v_pair from public.game_results r
  where r.id <> new.id and r.player_ids @> new.player_ids and r.player_ids <@ new.player_ids
    and r.room_id in (select id from public.game_rooms where kind = 'ranked')
    and (r.finished_at at time zone 'Asia/Karachi')::date = private.today();
  if v_pair >= 5 then return new; end if;
  select min((x ->> 'rank')::int), count(*) filter (where (x ->> 'rank')::int = 1) into v_top, v_n from jsonb_array_elements(new.players) x;
  for e in select * from jsonb_array_elements(new.players) loop
    v_delta := case when v_n > 1 then 5 when (e ->> 'rank')::int = 1 then 25 else -15 end;
    insert into public.rank_points as rp (season, user_id, name, points, games, wins, best)
    values (v_season, (e ->> 'user_id')::uuid, e ->> 'name', greatest(v_delta, 0), 1,
            case when v_n = 1 and (e ->> 'rank')::int = 1 then 1 else 0 end, greatest(v_delta, 0))
    on conflict (season, user_id) do update set
      name = excluded.name, points = greatest(rp.points + v_delta, 0), games = rp.games + 1, wins = rp.wins + excluded.wins,
      best = greatest(rp.best, greatest(rp.points + v_delta, 0)), updated_at = now();
  end loop;
  return new;
end;
$$;

drop trigger if exists rank_game on public.game_results;
create trigger rank_game after insert on public.game_results for each row execute function private.rank_game();

-- ---------- what the app reads ----------
-- Your season: points, tier, place, the points to the next tier, days left, and your season badges.
create or replace function public.my_ranked()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_season text := private.season_now(); rp public.rank_points; v_place int; v_end date;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  select * into rp from public.rank_points where season = v_season and user_id = v_uid;
  if found and rp.games > 0 then
    select count(*) + 1 into v_place from public.rank_points
    where season = v_season and games > 0 and (points > rp.points or (points = rp.points and wins > rp.wins));
  end if;
  v_end := (date_trunc('month', private.today()) + interval '1 month')::date;
  return jsonb_build_object(
    'season', v_season, 'days_left', v_end - private.today(),
    'points', coalesce(rp.points, 0), 'games', coalesce(rp.games, 0), 'wins', coalesce(rp.wins, 0), 'best', coalesce(rp.best, 0),
    'tier', private.tier_of(coalesce(rp.points, 0)), 'place', v_place,
    'players', (select count(*) from public.rank_points where season = v_season and games > 0),
    'awards', coalesce((select jsonb_agg(jsonb_build_object('season', season, 'place', place) order by season desc)
                        from public.season_awards where user_id = v_uid), '[]'::jsonb));
end;
$$;

-- A season's leaderboard: the top 50, plus you if you're further down.
create or replace function public.season_board(p_season text default null)
returns table (place int, user_id uuid, name text, points int, tier text, games int, wins int, is_me boolean)
language plpgsql security definer set search_path = '' as $$
declare v_s text := coalesce(p_season, private.season_now());
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  return query
  with b as (
    select (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as pl,
      r.user_id as uid, r.name as nm, r.points as pts, r.games as gs, r.wins as ws
    from public.rank_points r where r.season = v_s and r.games > 0
  )
  select b.pl, b.uid, b.nm, b.pts, private.tier_of(b.pts), b.gs, b.ws, b.uid = (select auth.uid())
  from b where b.pl <= 50 or b.uid = (select auth.uid()) order by b.pl;
end;
$$;

-- Frames and titles, now with each player's ranked tier this season and their season badges.
drop function if exists public.profile_cosmetics(uuid[]);
create or replace function public.profile_cosmetics(p_ids uuid[])
returns table (user_id uuid, frame text, title text, dice text, champs int, level int, tier text, medals jsonb)
language sql stable security definer set search_path = '' as $$
  select u.id, coalesce(p.frame, 'none'), coalesce(p.title, 'none'), coalesce(p.dice, 'classic'),
    (select count(*)::int from public.tournaments t where t.champion_id = u.id and t.status = 'finished'),
    1 + private.xp_of(u.id) / 100,
    (select private.tier_of(r.points) from public.rank_points r where r.user_id = u.id and r.season = private.season_now() and r.games > 0),
    coalesce((select jsonb_agg(jsonb_build_object('season', a.season, 'place', a.place) order by a.season desc)
              from public.season_awards a where a.user_id = u.id), '[]'::jsonb)
  from unnest(p_ids[1:300]) as u(id)
  left join public.player_progress p on p.user_id = u.id
  where (select auth.uid()) is not null
    and (p.user_id is not null or exists (select 1 from public.rank_points r where r.user_id = u.id)
         or exists (select 1 from public.season_awards a where a.user_id = u.id));
$$;

revoke all on function private.season_now(), private.tier_of(int), private.close_seasons(), private.rank_game() from public, anon, authenticated;
revoke all on function public.quick_match(text, boolean), public.quick_waiting(), public.my_ranked(), public.season_board(text),
  public.profile_cosmetics(uuid[]) from public, anon;
grant execute on function public.quick_match(text, boolean), public.quick_waiting(), public.my_ranked(), public.season_board(text),
  public.profile_cosmetics(uuid[]) to authenticated;
