-- Game Night: a Friends view on the leaderboard.
-- The leaderboard takes p_scope 'friends': you and your friends, ranked against each other.
-- Before this file, the app asks for 'friends', gets everyone, and keeps only your friends itself,
-- which can miss a friend who isn't in the top 200. This file makes the list complete.
-- Run this once in the Supabase SQL Editor after 0026. Safe to run again.

create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all', p_results integer default null)
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
      and (p_results is null or r.rules ->> 'results' = p_results::text)
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  where exists (select 1 from auth.users u where u.id = pl.uid and not coalesce(u.is_anonymous, false))
    and (p_scope <> 'friends' or pl.uid = (select auth.uid()) or private.are_friends((select auth.uid()), pl.uid))
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

revoke all on function public.leaderboard(text, timestamptz, text, integer) from public, anon;
grant execute on function public.leaderboard(text, timestamptz, text, integer) to authenticated;
