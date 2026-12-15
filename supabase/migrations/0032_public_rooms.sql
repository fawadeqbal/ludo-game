-- 0032: public rooms and live counts. Run this once in the Supabase SQL editor, after 0001-0031. Safe to run twice.
--
-- A host can make a friends' room public: it's then listed under Open rooms, where anyone can find it and join
-- with one tap. Invite-only rooms (the default, and every room made before this file) stay hidden as before.
--
-- Who is online, and what each player is doing (in a game, searching, in a lobby), comes from the app's
-- Realtime presence channel, not the database. This file adds the two numbers presence can't give:
-- how many public rooms are open, and how many players are searching, for each game.

alter table public.game_rooms add column if not exists is_public boolean not null default false;
create index if not exists game_rooms_public_idx on public.game_rooms (game, updated_at desc)
  where is_public and status = 'lobby';

-- ---------- the host makes a room public or invite-only ----------
create or replace function public.room_set_public(p_room uuid, p_public boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id is distinct from v_uid then raise exception 'Only the host can do that'; end if;
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Only friends'' rooms can be public'; end if;
  update public.game_rooms set is_public = coalesce(p_public, false), updated_at = now() where id = p_room;
end;
$$;

-- ---------- open public rooms, for the Open rooms page ----------
-- Lobbies with a free seat, touched in the last 2 hours, without rooms the host removed you from.
-- Fullest first (they start soonest), then newest.
create or replace function public.public_rooms(p_game text default null, p_limit int default 50)
returns table (id uuid, code text, name text, game text, host_id uuid, host text, players int, max_players int,
  stake int, rules jsonb, created_at timestamptz, mine boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.code, r.name, r.game, r.host_id,
    (select p.name from public.room_players p where p.room_id = r.id and p.user_id = r.host_id),
    n.players, r.max_players::int, r.stake, r.rules, r.created_at,
    exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = (select auth.uid()))
  from public.game_rooms r
  cross join lateral (select count(*)::int as players from public.room_players x where x.room_id = r.id) n
  where (select auth.uid()) is not null
    and r.is_public and r.status = 'lobby' and r.kind = 'casual' and r.match_id is null
    and r.updated_at > now() - interval '2 hours'
    and n.players between 1 and r.max_players - 1
    and not ((select auth.uid()) = any (coalesce(r.kicked, '{}')))
    and (p_game is null or r.game = p_game)
  order by n.players desc, r.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

-- ---------- live numbers for each game ----------
-- open_rooms: public lobbies with a free seat (same rules as public_rooms).
-- searching:  players waiting in quick match or ranked right now (same window as quick_waiting in 0014).
create or replace function public.live_counts()
returns table (game text, open_rooms int, searching int)
language sql stable security definer set search_path = '' as $$
  select r.game,
    count(*) filter (where r.kind = 'casual' and r.is_public and r.match_id is null and r.updated_at > now() - interval '2 hours'
      and (select count(*) from public.room_players x where x.room_id = r.id) between 1 and r.max_players - 1)::int,
    count(*) filter (where r.kind in ('quick', 'ranked') and r.created_at > now() - interval '3 minutes')::int
  from public.game_rooms r
  where (select auth.uid()) is not null and r.status = 'lobby'
  group by r.game;
$$;

-- ---------- who can call what ----------
revoke all on function public.room_set_public(uuid, boolean), public.public_rooms(text, int), public.live_counts() from public, anon;
grant execute on function public.room_set_public(uuid, boolean), public.public_rooms(text, int), public.live_counts() to authenticated;

notify pgrst, 'reload schema';
