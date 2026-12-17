-- 0053: who played in each game on a profile, so the profile's Games list can show the same game card as Your games
-- (result, game, "vs" opponent with their picture, both scores). Run this once in the Supabase SQL editor, after
-- 0001-0052. Safe to run twice. Until it runs, the profile's list still works: other players' cards just leave out
-- the opponent.
--
-- Returns the same games as player_games (2 or more players, newest first) with each player's name, seat, score and
-- rank, but none of their rolls. Anyone signed in can already open each of these games' scorecards (game_card),
-- so this shows nothing new, only less of it, in one call.

create or replace function public.player_game_people(p_user uuid, p_limit integer default 200)
returns table (id uuid, people jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id,
         (select coalesce(jsonb_agg(jsonb_build_object('user_id', x -> 'user_id', 'name', x -> 'name', 'seat', x -> 'seat',
                                                       'score', x -> 'score', 'rank', x -> 'rank')), '[]'::jsonb)
          from jsonb_array_elements(r.players) x)
  from public.game_results r
  where (select auth.uid()) is not null
    and p_user = any (r.player_ids)
    and jsonb_array_length(r.players) >= 2
  order by r.finished_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 200);
$$;

revoke all on function public.player_game_people(uuid, integer) from public, anon;
grant execute on function public.player_game_people(uuid, integer) to authenticated;
