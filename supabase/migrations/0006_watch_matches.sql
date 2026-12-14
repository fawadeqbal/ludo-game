-- Game Night: watch tournament matches live.
-- Anyone in a tournament can open any of its match rooms read-only and see every roll as it happens.
-- Watching only adds read access: rolling, starting and every other action still go through the
-- functions from earlier migrations, which only let the two players play.
-- Run this once in the Supabase SQL Editor after 0001-0005.

-- True when the signed-in player is in the tournament this match room belongs to.
create or replace function private.can_watch_room(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.game_rooms r
    join public.tournament_matches m on m.id = r.match_id
    join public.tournament_players tp on tp.tournament_id = m.tournament_id and tp.user_id = (select auth.uid())
    where r.id = p_room
  );
$$;

drop policy if exists "Tournament members can watch match rooms" on public.game_rooms;
create policy "Tournament members can watch match rooms" on public.game_rooms
  for select to authenticated using (match_id is not null and private.can_watch_room(id));

drop policy if exists "Tournament members can watch match players" on public.room_players;
create policy "Tournament members can watch match players" on public.room_players
  for select to authenticated using (private.can_watch_room(room_id));

drop policy if exists "Tournament members can watch match rolls" on public.room_events;
create policy "Tournament members can watch match rolls" on public.room_events
  for select to authenticated using (private.can_watch_room(room_id));

-- Rooms you play in, newest first. Lists use this so that matches you can only watch
-- don't show up as "your" rooms.
create or replace function public.my_rooms(p_status text[] default null, p_limit int default 20)
returns table (id uuid, code text, name text, game text, status text, rules jsonb, updated_at timestamptz,
  host_id uuid, match_id uuid, players int)
language sql stable security definer set search_path = '' as $$
  select r.id, r.code, r.name, r.game, r.status, r.rules, r.updated_at, r.host_id, r.match_id,
    (select count(*)::int from public.room_players x where x.room_id = r.id)
  from public.game_rooms r
  where exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = (select auth.uid()))
    and (p_status is null or r.status = any (p_status))
  order by r.updated_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

revoke all on function private.can_watch_room(uuid) from public, anon;
grant execute on function private.can_watch_room(uuid) to authenticated;
revoke all on function public.my_rooms(text[], int) from public, anon;
grant execute on function public.my_rooms(text[], int) to authenticated;
