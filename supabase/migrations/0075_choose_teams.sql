-- Choose your team in a 4-player Carrom room (friends' rooms only).
-- Partners have always been the first and third seat against the second and fourth, in the order people joined.
-- Now a player can move to a free place, and the host can put anyone anywhere or shuffle the teams, in the lobby.
-- Additive: nothing that exists changes its meaning. Rooms where nobody chooses keep the teams they'd have had.

create or replace function private.team_room(r public.game_rooms)
returns boolean language sql immutable set search_path = '' as $$
  select r.game = 'carrom' and r.kind = 'casual' and r.match_id is null and coalesce(r.rules ->> 'players', '2') = '4';
$$;
revoke all on function private.team_room(public.game_rooms) from public, anon, authenticated;

-- In these rooms a newcomer takes the lowest free place (0 to 3), so an empty place in a team fills up.
-- room_join gives the seat after the highest one, which would leave gaps once people have moved.
create or replace function private.team_seat()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_free int;
begin
  select * into r from public.game_rooms where id = new.room_id;
  if found and r.status = 'lobby' and private.team_room(r) then
    select min(s) into v_free from generate_series(0, 3) s
    where not exists (select 1 from public.room_players p where p.room_id = new.room_id and p.seat = s);
    new.seat := coalesce(v_free, new.seat);
  end if;
  return new;
end;
$$;
revoke all on function private.team_seat() from public, anon, authenticated;
drop trigger if exists room_players_team_seat on public.room_players;
create trigger room_players_team_seat before insert on public.room_players for each row execute function private.team_seat();

-- The room, locked, when teams can be changed in it now by the caller. Seats left over from before this file, or from a
-- room that was switched to doubles, are closed up to 0 to 3 in the same order, so the teams don't change.
create or replace function private.team_lobby(p_room uuid)
returns public.game_rooms language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if not exists (select 1 from public.room_players where room_id = p_room and user_id = v_uid) then raise exception 'You are not in this room'; end if;
  if not private.team_room(r) then raise exception 'Teams are for Carrom rooms with 4 players'; end if;
  if r.status <> 'lobby' then raise exception 'Choose teams in the lobby, before the game starts'; end if;
  if exists (select 1 from public.room_players where room_id = p_room and seat > 3) then
    update public.room_players set seat = seat + 1000 where room_id = p_room;
    update public.room_players p set seat = o.k
    from (select user_id, row_number() over (order by seat) - 1 as k from public.room_players where room_id = p_room) o
    where p.room_id = p_room and p.user_id = o.user_id;
  end if;
  return r;
end;
$$;
revoke all on function private.team_lobby(uuid) from public, anon, authenticated;

-- Take place 0 to 3 (0 and 2 are partners, 1 and 3 are partners). Anyone can move to a free place.
-- The host can move any player, and when the place is taken the two change places.
create or replace function public.room_take_seat(p_room uuid, p_seat integer, p_user uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_who uuid := coalesce(p_user, v_uid); v_from smallint; v_other uuid;
begin
  r := private.team_lobby(p_room);
  if p_seat is null or p_seat not between 0 and 3 then raise exception 'Choose a place in one of the teams'; end if;
  if v_who <> v_uid and r.host_id <> v_uid then raise exception 'Only the host can move other players'; end if;
  select seat into v_from from public.room_players where room_id = p_room and user_id = v_who;
  if not found then raise exception 'That player isn''t in this room any more'; end if;
  if v_from = p_seat then return; end if;
  select user_id into v_other from public.room_players where room_id = p_room and seat = p_seat;
  if v_other is not null then
    if r.host_id <> v_uid then raise exception 'That place is taken. Ask the host to swap you.'; end if;
    update public.room_players set seat = 1000 where room_id = p_room and user_id = v_other;
  end if;
  update public.room_players set seat = p_seat where room_id = p_room and user_id = v_who;
  if v_other is not null then update public.room_players set seat = v_from where room_id = p_room and user_id = v_other; end if;
  update public.game_rooms set updated_at = now() where id = p_room;
end;
$$;
revoke all on function public.room_take_seat(uuid, integer, uuid) from public, anon;
grant execute on function public.room_take_seat(uuid, integer, uuid) to authenticated;

-- The host mixes the teams.
create or replace function public.room_shuffle_teams(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.team_lobby(p_room);
  if r.host_id <> (select auth.uid()) then raise exception 'Only the host can do that'; end if;
  update public.room_players set seat = seat + 1000 where room_id = p_room;
  update public.room_players p set seat = o.k
  from (select user_id, row_number() over (order by random()) - 1 as k from public.room_players where room_id = p_room) o
  where p.room_id = p_room and p.user_id = o.user_id;
  update public.game_rooms set updated_at = now() where id = p_room;
end;
$$;
revoke all on function public.room_shuffle_teams(uuid) from public, anon;
grant execute on function public.room_shuffle_teams(uuid) to authenticated;
