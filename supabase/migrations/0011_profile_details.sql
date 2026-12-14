-- 0011: everything on a profile opens its details. Badges show which games or tournaments earned them,
-- tournaments open a summary with every match, and games open their scorecard.
-- Run this once in the Supabase SQL editor, after 0010_achievements.sql.

-- ---------- a player's saved games, now with each game's id ----------
drop function if exists private.pp_games(uuid);
create function private.pp_games(p_user uuid)
returns table (id uuid, game text, room_name text, finished_at timestamptz, n int, score int, rk int, results jsonb, winners text[])
language sql stable security definer set search_path = '' as $$
  select r.id, r.game, r.room_name, r.finished_at, jsonb_array_length(r.players), (x ->> 'score')::int, (x ->> 'rank')::int,
         coalesce(x -> 'results', '[]'::jsonb), r.winner_names
  from public.game_results r cross join lateral jsonb_array_elements(r.players) x
  where p_user = any (r.player_ids) and (x ->> 'user_id')::uuid = p_user;
$$;

-- Dice facts for one game's results (Double six only).
create or replace function private.dice_facts(p_game text, p_results jsonb)
returns table (best_result int, longest_chain int, chains int, cancels int)
language sql immutable set search_path = '' as $$
  select coalesce(max((x ->> 'value')::int) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
         coalesce(max(jsonb_array_length(x -> 'rolls')) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
         (count(*) filter (where jsonb_array_length(x -> 'rolls') > 1 and not coalesce((x ->> 'cancelled')::boolean, false)))::int,
         (count(*) filter (where coalesce((x ->> 'cancelled')::boolean, false)))::int
  from jsonb_array_elements(case when p_game = 'double_six' and jsonb_typeof(p_results) = 'array' then p_results else '[]'::jsonb end) x
  where jsonb_typeof(x -> 'rolls') = 'array';
$$;

-- ---------- the profile, with ids so every item can be opened ----------
create or replace function public.player_profile(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.profiles;
  v_stats jsonb; v_by jsonb; v_all jsonb; v_dice jsonb; v_streak int; v_streak_ids jsonb; v_recent jsonb; v_t jsonb; v_together int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where user_id = p_user;
  if not found then return null; end if;

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1)) into v_all from private.pp_games(p_user);

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1), 'last_played', max(finished_at))
    into v_stats from private.pp_games(p_user) where n >= 2;

  -- Per game: best, average and points, plus the id of the best game.
  select coalesce(jsonb_object_agg(game, s), '{}'::jsonb) into v_by from (
    select game, jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1),
      'best', max(score), 'avg', round(avg(score), 1), 'points', sum(score),
      'best_id', (array_agg(id order by score desc, finished_at))[1]) as s
    from private.pp_games(p_user) where n >= 2 group by game) z;

  select jsonb_build_object(
      'best_result', coalesce(max(f.best_result), 0),
      'best_result_id', (array_agg(g.id order by f.best_result desc, g.finished_at) filter (where f.best_result > 0))[1],
      'chains', coalesce(sum(f.chains), 0), 'longest_chain', coalesce(max(f.longest_chain), 0), 'cancels', coalesce(sum(f.cancels), 0))
    into v_dice
  from private.pp_games(p_user) g cross join lateral private.dice_facts(g.game, g.results) f
  where g.n >= 2 and g.game = 'double_six';

  -- Longest run of wins in a row, and which games made it.
  with s as (
    select id, finished_at, rk = 1 as win, count(*) filter (where rk <> 1) over (order by finished_at rows unbounded preceding) as grp
    from private.pp_games(p_user) where n >= 2
  ), runs as (
    select grp, count(*) as c, min(finished_at) as first_at, jsonb_agg(id order by finished_at) as ids from s where win group by grp
  )
  select c, ids into v_streak, v_streak_ids from runs order by c desc, first_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'game', game, 'rank', rk, 'players', n, 'score', score, 'at', finished_at) order by finished_at desc), '[]'::jsonb)
    into v_recent from (select * from private.pp_games(p_user) where n >= 2 order by finished_at desc limit 8) l;

  select jsonb_build_object(
      'played', count(*) filter (where t.status <> 'registration'),
      'titles', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id))
                   order by t.finished_at desc) filter (where t.status = 'finished' and t.champion_id = p_user), '[]'::jsonb),
      'finals', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id), 'champion', t.champion_name)
                   order by t.finished_at desc) filter (where t.status = 'finished' and tp.out_round = t.rounds and t.champion_id is distinct from p_user), '[]'::jsonb),
      'semis', count(*) filter (where t.rounds >= 2 and tp.out_round = t.rounds - 1),
      'semi_list', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', coalesce(t.finished_at, t.started_at), 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id), 'champion', t.champion_name)
                   order by t.started_at desc) filter (where t.rounds >= 2 and tp.out_round = t.rounds - 1), '[]'::jsonb),
      'list', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', coalesce(t.finished_at, t.started_at), 'status', t.status, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id),
                     'champion', t.champion_name, 'out_round', tp.out_round, 'rounds', t.rounds)
                   order by t.started_at desc) filter (where t.status <> 'registration'), '[]'::jsonb))
    into v_t
  from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
  where tp.user_id = p_user;

  select count(*)::int into v_together from public.game_results r where v_uid = any (r.player_ids) and p_user = any (r.player_ids) and v_uid <> p_user;

  return jsonb_build_object(
    'user_id', p.user_id, 'name', p.name, 'avatar_path', p.avatar_path, 'since', p.created_at,
    'me', p_user = v_uid,
    'relation', case when p_user = v_uid then 'me' else private.relation(v_uid, p_user) end,
    'games_together', v_together,
    'all', v_all, 'stats', v_stats, 'by_game', v_by, 'dice', coalesce(v_dice, '{}'::jsonb),
    'streak', coalesce(v_streak, 0), 'streak_ids', coalesce(v_streak_ids, '[]'::jsonb),
    'recent', v_recent, 'tournaments', v_t);
end;
$$;

-- ---------- a player's games, for the lists behind badges and stats ----------
create or replace function public.player_games(p_user uuid, p_limit integer default 60)
returns table (id uuid, game text, room_name text, finished_at timestamptz, rank integer, score integer, players integer,
               winners text[], best_result integer, longest_chain integer, chains integer, cancels integer)
language sql stable security definer set search_path = '' as $$
  select g.id, g.game, g.room_name, g.finished_at, g.rk, g.score, g.n, g.winners, f.best_result, f.longest_chain, f.chains, f.cancels
  from private.pp_games(p_user) g cross join lateral private.dice_facts(g.game, g.results) f
  where (select auth.uid()) is not null and g.n >= 2
  order by g.finished_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
$$;

-- ---------- a scorecard for any game with 2 or more players ----------
-- Players of the game see everything, as before. Others see the scorecard without the room code.
create or replace function public.game_card(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'room_name', r.room_name, 'game', r.game, 'round', r.round, 'rules', r.rules,
    'players', r.players, 'player_ids', to_jsonb(r.player_ids), 'winner_names', to_jsonb(r.winner_names), 'top_score', r.top_score,
    'started_at', r.started_at, 'finished_at', r.finished_at,
    'room_code', case when (select auth.uid()) = any (r.player_ids) then r.room_code end,
    'match', (select jsonb_build_object('tournament_id', m.tournament_id, 'tournament', t.name, 'round', m.round, 'rounds', t.rounds)
              from public.tournament_matches m join public.tournaments t on t.id = m.tournament_id where m.room_id = r.room_id and r.room_id is not null limit 1))
  from public.game_results r
  where r.id = p_id and (select auth.uid()) is not null
    and (jsonb_array_length(r.players) >= 2 or (select auth.uid()) = any (r.player_ids));
$$;

-- ---------- a tournament summary anyone signed in can open, once it has started ----------
-- Members also get the code, so they can open the full tournament page.
create or replace function public.tournament_card(p_t uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; v_member boolean;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where id = p_t;
  if not found then return null; end if;
  v_member := exists (select 1 from public.tournament_players where tournament_id = p_t and user_id = v_uid);
  if t.status = 'registration' and not v_member then return null; end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status, 'rounds', t.rounds,
    'champion_id', t.champion_id, 'champion_name', t.champion_name, 'started_at', t.started_at, 'finished_at', t.finished_at,
    'member', v_member, 'code', case when v_member then t.code end,
    'players', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name', x.name, 'out_round', x.out_round) order by x.out_round desc nulls first, x.name)
                         from public.tournament_players x where x.tournament_id = p_t), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('round', m.round, 'slot', m.slot, 'p1_id', m.p1_id, 'p1_name', m.p1_name, 'p2_id', m.p2_id, 'p2_name', m.p2_name,
                           'p1_score', m.p1_score, 'p2_score', m.p2_score, 'winner_id', m.winner_id, 'status', m.status, 'walkover', m.walkover, 'replays', m.replays,
                           'game_id', (select g.id from public.game_results g where g.room_id = m.room_id and m.room_id is not null order by g.finished_at desc limit 1))
                         order by m.round, m.slot)
                         from public.tournament_matches m where m.tournament_id = p_t), '[]'::jsonb));
end;
$$;

-- ---------- privileges ----------
revoke all on function private.pp_games(uuid), private.dice_facts(text, jsonb) from public, anon, authenticated;
revoke all on function public.player_profile(uuid), public.player_games(uuid, integer), public.game_card(uuid), public.tournament_card(uuid) from public, anon;
grant execute on function public.player_profile(uuid), public.player_games(uuid, integer), public.game_card(uuid), public.tournament_card(uuid) to authenticated;
