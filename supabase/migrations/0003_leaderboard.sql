-- Leaderboard: totals for every player across saved games.
-- Only games with 2 or more players count, so solo games can't pad the wins.
-- p_scope 'all' = everyone, 'mine' = only games the caller played in.

create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all')
returns table (name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  group by pl.uid
  order by 3 desc, 5 desc, 2 desc
  limit 200;
$$;

revoke all on function public.leaderboard(text, timestamptz, text) from public, anon;
grant execute on function public.leaderboard(text, timestamptz, text) to authenticated;
