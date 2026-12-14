-- 0010: achievements, public player profiles, and a leaderboard you can filter by results per player.
-- Run this once in the Supabase SQL editor, after the earlier files.

-- ---------- player profiles anyone signed in can open ----------
-- One call returns everything the profile page shows: name, photo, level, stats, tournament titles,
-- runner-up and semi-final finishes, dice records for the badges, and the last few games.
-- Stats and badges count games with 2 or more players, the same as the leaderboard.
-- It never returns an email address or the friend code.
-- Every saved game a player finished, with their own row from that game.
create or replace function private.pp_games(p_user uuid)
returns table (game text, finished_at timestamptz, n int, score int, rk int, results jsonb)
language sql stable security definer set search_path = '' as $$
  select r.game, r.finished_at, jsonb_array_length(r.players), (x ->> 'score')::int, (x ->> 'rank')::int,
         coalesce(x -> 'results', '[]'::jsonb)
  from public.game_results r cross join lateral jsonb_array_elements(r.players) x
  where p_user = any (r.player_ids) and (x ->> 'user_id')::uuid = p_user;
$$;

create or replace function public.player_profile(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.profiles;
  v_stats jsonb; v_by jsonb; v_all jsonb; v_dice jsonb; v_streak int; v_recent jsonb; v_t jsonb; v_together int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where user_id = p_user;
  if not found then return null; end if;

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1)) into v_all from private.pp_games(p_user);

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1), 'last_played', max(finished_at))
    into v_stats from private.pp_games(p_user) where n >= 2;

  -- Scores mean different things in each game (dice points, or the square reached in Snakes and ladders),
  -- so best, average and points are kept per game.
  select coalesce(jsonb_object_agg(game, s), '{}'::jsonb) into v_by from (
    select game, jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1),
      'best', max(score), 'avg', round(avg(score), 1), 'points', sum(score)) as s
    from private.pp_games(p_user) where n >= 2 group by game) z;

  -- Dice records from every result rolled in Double six games.
  select jsonb_build_object(
      'best_result', coalesce(max((x ->> 'value')::int) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
      'chains', count(*) filter (where jsonb_array_length(x -> 'rolls') > 1 and not coalesce((x ->> 'cancelled')::boolean, false)),
      'longest_chain', coalesce(max(jsonb_array_length(x -> 'rolls')) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
      'cancels', count(*) filter (where coalesce((x ->> 'cancelled')::boolean, false)),
      'results', count(*))
    into v_dice
  from private.pp_games(p_user) g cross join lateral jsonb_array_elements(g.results) x
  where g.game = 'double_six' and g.n >= 2 and jsonb_typeof(x -> 'rolls') = 'array';

  -- Longest run of wins in a row.
  select coalesce(max(c), 0) into v_streak from (
    select count(*) as c from (
      select rk = 1 as win, count(*) filter (where rk <> 1) over (order by finished_at rows unbounded preceding) as grp
      from private.pp_games(p_user) where n >= 2) s
    where win group by grp) z;

  select coalesce(jsonb_agg(jsonb_build_object('game', game, 'rank', rk, 'players', n, 'score', score, 'at', finished_at) order by finished_at desc), '[]'::jsonb)
    into v_recent from (select * from private.pp_games(p_user) where n >= 2 order by finished_at desc limit 8) l;

  -- Tournaments: titles won, finals lost, semi-finals reached, and how many were played.
  select jsonb_build_object(
      'played', count(*) filter (where t.status <> 'registration'),
      'titles', coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id))
                   order by t.finished_at desc) filter (where t.status = 'finished' and t.champion_id = p_user), '[]'::jsonb),
      'finals', coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id), 'champion', t.champion_name)
                   order by t.finished_at desc) filter (where t.status = 'finished' and tp.out_round = t.rounds and t.champion_id is distinct from p_user), '[]'::jsonb),
      'semis', count(*) filter (where t.rounds >= 2 and tp.out_round = t.rounds - 1))
    into v_t
  from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
  where tp.user_id = p_user;

  select count(*)::int into v_together from public.game_results r where v_uid = any (r.player_ids) and p_user = any (r.player_ids) and v_uid <> p_user;

  return jsonb_build_object(
    'user_id', p.user_id, 'name', p.name, 'avatar_path', p.avatar_path, 'since', p.created_at,
    'me', p_user = v_uid,
    'relation', case when p_user = v_uid then 'me' else private.relation(v_uid, p_user) end,
    'games_together', v_together,
    'all', v_all, 'stats', v_stats, 'by_game', v_by, 'dice', coalesce(v_dice, '{}'::jsonb), 'streak', v_streak,
    'recent', v_recent, 'tournaments', v_t);
end;
$$;

-- ---------- leaderboard: filter by results per player ----------
-- A game of 10 results scores far more than a game of 3, so total points only compare fairly
-- between games with the same number of results. p_results picks one setting; null keeps every game.
drop function if exists public.leaderboard(text, timestamptz, text);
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
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

-- Which "results per player" settings have been played, so the filter only offers real choices.
create or replace function public.leaderboard_results(p_game text default 'double_six')
returns table (results integer, games integer)
language sql stable security definer set search_path = '' as $$
  select (r.rules ->> 'results')::int, count(*)::int
  from public.game_results r
  where (select auth.uid()) is not null and r.game = p_game and jsonb_array_length(r.players) >= 2
    and jsonb_typeof(r.rules -> 'results') = 'number'
  group by 1 order by 1;
$$;

-- ---------- privileges ----------
revoke all on function private.pp_games(uuid) from public, anon, authenticated;
revoke all on function public.player_profile(uuid), public.leaderboard(text, timestamptz, text, integer),
  public.leaderboard_results(text) from public, anon;
grant execute on function public.player_profile(uuid), public.leaderboard(text, timestamptz, text, integer),
  public.leaderboard_results(text) to authenticated;
