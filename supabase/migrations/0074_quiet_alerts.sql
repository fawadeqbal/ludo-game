-- No "Your turn" phone alert for a player who already has that game on screen.
-- Before 0074 the alert went out on every turn change, and the service worker was meant to drop it while the
-- app was open. Some phones (iPhone home-screen apps) still showed it on top of the game. Now the server knows
-- who is looking at the room and doesn't send it at all:
--   * while a player's room screen is showing, their app calls room_here every 15 seconds;
--   * when the app goes to the background or they leave the room, it calls room_here with p_on = false;
--   * push_turn skips anyone who said "here" in the last 40 seconds.
-- Players who closed the app, put it in the background or are on another screen still get the alert.
-- Kept in its own private table, so the heartbeat doesn't send a realtime update to everyone in the room.
create table if not exists private.room_here (
  room_id uuid not null references public.game_rooms (id) on delete cascade,
  user_id uuid not null,
  at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create or replace function public.room_here(p_room uuid, p_on boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or p_room is null then return; end if;
  if not coalesce(p_on, true) then
    delete from private.room_here where room_id = p_room and user_id = v_uid;
    return;
  end if;
  if not exists (select 1 from public.room_players where room_id = p_room and user_id = v_uid) then return; end if;
  -- One room on screen at a time, so the table stays at about one row per player.
  delete from private.room_here where user_id = v_uid and room_id <> p_room;
  insert into private.room_here (room_id, user_id, at) values (p_room, v_uid, now())
  on conflict (room_id, user_id) do update set at = now() where private.room_here.at < now() - interval '5 seconds';
end;
$$;
revoke all on function public.room_here(uuid, boolean) from public, anon;
grant execute on function public.room_here(uuid, boolean) to authenticated;

create or replace function private.push_turn()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if new.status = 'playing' and new.turn_seat is not null and new.turn_seat is distinct from old.turn_seat then
    select user_id into v_uid from public.room_players where room_id = new.id and seat = new.turn_seat;
    -- They have this game open right now: the board already shows it's their turn.
    if exists (select 1 from private.room_here h where h.room_id = new.id and h.user_id = v_uid and h.at > now() - interval '40 seconds') then
      return new;
    end if;
    perform private.push(array[v_uid], 'Your turn', 'Roll the dice in ' || new.name, '#/room/' || new.code, 'turn:' || new.id, interval '2 minutes');
  end if;
  return new;
end;
$$;
