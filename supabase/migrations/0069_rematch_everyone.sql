-- A rematch starts only when every player in the room has said yes. Before, the host's press started it alone,
-- so the other player could be put into a new game (and, on a coin table, pay a new entry) without agreeing.
-- Bots always say yes. Same function as 0013, only the start check changed.
create or replace function public.room_rematch(p_room uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_name text; v_want jsonb;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.match_id is not null then raise exception 'Tournament matches can''t be replayed'; end if;
  select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if r.status <> 'finished' then raise exception 'The game isn''t finished yet'; end if;
  v_want := coalesce(r.state -> 'rematch', '[]'::jsonb);
  if not v_want ? v_uid::text then
    v_want := v_want || jsonb_build_array(v_uid::text);
    insert into public.room_events (room_id, user_id, round, kind, data)
    values (p_room, v_uid, r.round, 'rematch', jsonb_build_object('name', v_name));
  end if;
  if exists (select 1 from public.room_players p where p.room_id = p_room and not v_want ? p.user_id::text and not private.is_bot(p.user_id)) then
    update public.game_rooms set state = jsonb_build_object('rematch', v_want), updated_at = now() where id = p_room;
    return 'asked';
  end if;
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms
  set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = p_room)
  where id = p_room;
  insert into public.room_events (room_id, round, kind) values (p_room, r.round + 1, 'start');
  return 'started';
end;
$$;
revoke all on function public.room_rematch(uuid) from public, anon;
grant execute on function public.room_rematch(uuid) to authenticated;
