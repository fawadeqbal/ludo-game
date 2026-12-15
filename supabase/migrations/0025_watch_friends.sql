-- Game Night: watch your friends' games live.
-- Before this, only tournament members could watch a match. Now a player can also watch a friendly
-- or quick-match game that one of their friends is playing, unless that friend turned off
-- "Friends can watch my games". Ranked games stay private, and lobbies can't be watched.
-- Watching only adds read access to the room, its players and its rolls. Room chat and voice stay
-- with the players (and tournament watchers, as before). Rolling still goes through the players' functions.
-- Run this once in the Supabase SQL Editor after 0024. Safe to run again.

alter table public.player_progress add column if not exists watchable boolean not null default true;

-- True when the signed-in player may watch this room because a friend is playing in it.
create or replace function private.can_friend_watch(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.game_rooms r
    join public.room_players p on p.room_id = r.id
    where r.id = p_room
      and r.status in ('playing', 'finished')
      and r.kind in ('casual', 'quick')
      and r.match_id is null
      and (select auth.uid()) is not null
      and p.user_id <> (select auth.uid())
      and not exists (select 1 from public.room_players me where me.room_id = r.id and me.user_id = (select auth.uid()))
      and private.are_friends((select auth.uid()), p.user_id)
      and coalesce((select pp.watchable from public.player_progress pp where pp.user_id = p.user_id), true)
  );
$$;

drop policy if exists "Friends can watch friendly games" on public.game_rooms;
create policy "Friends can watch friendly games" on public.game_rooms
  for select to authenticated using (match_id is null and status <> 'lobby' and kind <> 'ranked' and private.can_friend_watch(id));

drop policy if exists "Friends can watch friendly game players" on public.room_players;
create policy "Friends can watch friendly game players" on public.room_players
  for select to authenticated using (private.can_friend_watch(room_id));

drop policy if exists "Friends can watch friendly game rolls" on public.room_events;
create policy "Friends can watch friendly game rolls" on public.room_events
  for select to authenticated using (private.can_friend_watch(room_id));

-- Same as 0018, plus friends who are watching can ask for a roll when time runs out (this helps
-- when a player has closed the app, and on a bot's turn). The server still checks the clock.
create or replace function public.room_auto_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not private.is_room_member(p_room) and not private.can_watch_room(p_room) and not private.can_friend_watch(p_room) then
    raise exception 'Room not found';
  end if;
  update public.room_players set seen_at = now() where room_id = p_room and user_id = v_uid and seen_at < now() - interval '5 seconds';
  return private.auto_roll(p_room, false);
end;
$$;

-- Friends' games that are on right now and that you may watch, newest first.
create or replace function public.room_watch_list()
returns table (room_id uuid, code text, name text, game text, kind text, round int, started_at timestamptz,
  friend_ids uuid[], players jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.code, r.name, r.game, r.kind, r.round, r.updated_at,
    array(select p.user_id from public.room_players p where p.room_id = r.id
      and private.are_friends((select auth.uid()), p.user_id)
      and coalesce((select pp.watchable from public.player_progress pp where pp.user_id = p.user_id), true)),
    (select coalesce(jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat) order by p.seat), '[]')
       from public.room_players p where p.room_id = r.id)
  from public.game_rooms r
  where r.status = 'playing' and private.can_friend_watch(r.id)
  order by r.updated_at desc
  limit 20;
$$;

-- "Friends can watch my games": pass true or false to change it, or nothing to read it.
create or replace function public.watch_setting(p_on boolean default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v boolean;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_on is not null then
    insert into public.player_progress (user_id, watchable) values (v_uid, p_on)
      on conflict (user_id) do update set watchable = excluded.watchable, updated_at = now();
  end if;
  select watchable into v from public.player_progress where user_id = v_uid;
  return coalesce(v, true);
end;
$$;

revoke all on function private.can_friend_watch(uuid) from public, anon;
grant execute on function private.can_friend_watch(uuid) to authenticated;
revoke all on function public.room_auto_roll(uuid), public.room_watch_list(), public.watch_setting(boolean) from public, anon;
grant execute on function public.room_auto_roll(uuid), public.room_watch_list(), public.watch_setting(boolean) to authenticated;
