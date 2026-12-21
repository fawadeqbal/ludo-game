-- 0068: anyone signed in can see a player's coins, gems and wealth rank on their profile.
-- public.player_wallet(p_user) returns {coins, gems, rank, players, ranked, owned}:
--   rank     1 = the richest player (more coins than everyone else), counting real players only (no bots)
--   players  how many real players have a wallet, so the app can say "Top 5%"
--   ranked   this season's ranked points (null if they haven't played ranked this season)
--   owned    how many looks they own
-- Only balances and counts. Nothing private (email, phone, sign-in) is returned.

create or replace function public.player_wallet(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when (select auth.uid()) is null or p_user is null then null else jsonb_build_object(
    'coins', coalesce(p.coins, 0),
    'gems', coalesce(p.gems, 0),
    'rank', 1 + (select count(*) from public.player_progress o
                 where o.coins > coalesce(p.coins, 0) and not exists (select 1 from public.bot_settings b where b.user_id = o.user_id)),
    'players', (select count(*) from public.player_progress o where not exists (select 1 from public.bot_settings b where b.user_id = o.user_id)),
    'ranked', (select r.points from public.rank_points r where r.user_id = p_user and r.season = private.season_now() and r.games > 0),
    'owned', coalesce(cardinality(p.owned), 0)
  ) end
  from (select p_user as id) u
  left join public.player_progress p on p.user_id = u.id;
$$;

revoke all on function public.player_wallet(uuid) from public, anon;
grant execute on function public.player_wallet(uuid) to authenticated;
