-- Every match starts only when every player's board is on screen.
-- Before 0073 the turn clock started the moment a room went to "playing", while the phones were still showing
-- Player found, the coins and Get ready, or still loading the board. The first player's time ran out (or the
-- computer rolled for them) before they could see the board, and the other phone missed the first roll.
-- Now, whichever way a match starts (Quick match, a friends' room, a coin table, a rematch, a tournament or club
-- match), the room starts in a short "loading" wait:
--   * nobody can roll or shoot, and no turn clock runs, until each player's phone says its board is ready
--     (room_loaded); computer players count as ready;
--   * when the last one is ready the clock starts for the first player and a 'go' event goes out;
--   * if someone's board isn't ready within 30 seconds, or a player leaves during the wait, the match doesn't
--     start: every coin taken for it goes back, and a 'nostart' event says who didn't load.
--     Quick match: the player who didn't load is taken out and the other goes back to looking for a player.
--     Friends' rooms: everyone goes back to the room's lobby. Tournament and club matches: back to the match
--     lobby, where both press Ready again.
alter table public.game_rooms
  add column if not exists load_until timestamptz,
  add column if not exists loaded uuid[] not null default '{}';

-- A room that goes to "playing" starts waiting for the boards. Runs before game_rooms_turn_deadline (names in order).
create or replace function private.load_wait()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing') then
    new.loaded := '{}'; new.load_until := now() + interval '30 seconds';
  elsif new.status <> 'playing' then
    new.loaded := '{}'; new.load_until := null;
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_load_wait on public.game_rooms;
create trigger game_rooms_load_wait before insert or update of status on public.game_rooms
  for each row execute function private.load_wait();

-- No turn clock (and no computer turn) while the boards load; the clock starts when the wait ends.
-- Same as before (0024) otherwise.
create or replace function private.set_turn_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_m smallint; v_bot_at timestamptz;
begin
  if new.status = 'playing' and new.load_until is not null then
    new.turn_deadline := null;
    return new;
  end if;
  if new.status <> 'playing' or new.turn_seat is null then
    new.turn_deadline := null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status or old.turn_seat is distinct from new.turn_seat
     or old.round is distinct from new.round or old.state is distinct from new.state
     or old.load_until is distinct from new.load_until then
    new.turn_deadline := private.next_deadline(new.rules);
    if tg_op = 'UPDATE' and new.turn_deadline is not null and new.round = old.round and old.load_until is not distinct from new.load_until then
      select missed into v_m from public.room_players where room_id = new.id and seat = new.turn_seat;
      if v_m >= 3 then new.turn_deadline := least(new.turn_deadline, now() + interval '4 seconds'); end if;
    end if;
  end if;
  if new.status = 'playing' and new.turn_seat is not null and exists (select 1 from public.room_players p
       join public.bot_settings b on b.user_id = p.user_id where p.room_id = new.id and p.seat = new.turn_seat) then
    v_bot_at := now() + make_interval(secs => coalesce((select delay_ms from public.bot_config where id = 1), 1400) / 1000.0);
    if new.turn_deadline is null or new.turn_deadline > v_bot_at then new.turn_deadline := v_bot_at; end if;
  end if;
  return new;
end;
$$;

-- No roll, move or shot while the boards load, whichever game.
create or replace function private.no_move_while_loading()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.game_rooms where id = new.room_id and status = 'playing' and load_until is not null) then
    raise exception 'Wait a moment, the game is starting' using errcode = 'P0001', hint = 'room_loading';
  end if;
  return new;
end;
$$;
drop trigger if exists room_events_loading on public.room_events;
create trigger room_events_loading before insert on public.room_events
  for each row when (new.kind = 'roll') execute function private.no_move_while_loading();

-- The match didn't start: give back every coin taken for it and put the room back where it was before.
-- p_gone: the players whose board never loaded, or who left during the wait.
create or replace function private.start_failed(p_room uuid, p_gone uuid[], p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p record; v_sum bigint := 0; v_names jsonb; v_host uuid;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' or r.load_until is null then return; end if;
  select coalesce(jsonb_agg(name order by seat), '[]'::jsonb) into v_names
  from public.room_players where room_id = p_room and user_id = any(p_gone);
  for p in select * from public.room_players where room_id = p_room and staked > 0 order by seat loop
    perform private.pay(p.user_id, p.staked, 0, 'refund:' || r.code);
    v_sum := v_sum + p.staked;
  end loop;
  update public.room_players set staked = 0, score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms set status = 'lobby', state = '{}'::jsonb, pot = greatest(0, pot - v_sum), updated_at = now()
  where id = p_room;
  if r.match_id is not null then
    update public.tournament_matches set status = 'ready', updated_at = now() where id = r.match_id and status = 'playing';
  elsif r.kind in ('quick', 'ranked') then
    delete from public.room_players where room_id = p_room and user_id = any(p_gone);
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return;
    end if;
    if r.host_id = any(p_gone) then
      select user_id into v_host from public.room_players where room_id = p_room order by private.is_bot(user_id), seat limit 1;
      update public.game_rooms set host_id = v_host where id = p_room;
    end if;
  end if;
  insert into public.room_events (room_id, round, kind, data)
  values (p_room, r.round, 'nostart', jsonb_build_object('names', v_names, 'why', p_why, 'refund', r.stake > 0 and v_sum > 0,
    'users', to_jsonb(p_gone)));
end;
$$;
revoke all on function private.start_failed(uuid, uuid[], text) from public, anon, authenticated;

-- A player's board is on screen. Returns 'go' (play), 'wait' (others still loading), 'cancelled' (too slow:
-- the match didn't start and the coins went back), or the room's status when it isn't starting.
create or replace function public.room_loaded(p_room uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_loaded uuid[]; v_missing uuid[];
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then return 'gone'; end if;
  if r.status <> 'playing' then return r.status; end if;
  if r.load_until is null then return 'go'; end if;
  if not exists (select 1 from public.room_players where room_id = p_room and user_id = v_uid) then
    raise exception 'You are not in this room';
  end if;
  v_loaded := case when v_uid = any(r.loaded) then r.loaded else array_append(r.loaded, v_uid) end;
  update public.room_players set seen_at = now() where room_id = p_room and user_id = v_uid;
  select coalesce(array_agg(user_id), '{}') into v_missing from public.room_players
  where room_id = p_room and not forfeit and not private.is_bot(user_id) and not (user_id = any(v_loaded));
  if cardinality(v_missing) = 0 then
    update public.game_rooms set loaded = v_loaded, load_until = null, updated_at = now() where id = p_room;
    insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'go');
    return 'go';
  end if;
  if r.load_until < now() then
    perform private.start_failed(p_room, v_missing, 'slow');
    return 'cancelled';
  end if;
  if v_loaded is distinct from r.loaded then
    update public.game_rooms set loaded = v_loaded where id = p_room;
  end if;
  return 'wait';
end;
$$;
revoke all on function public.room_loaded(uuid) from public, anon;
grant execute on function public.room_loaded(uuid) to authenticated;

-- Leaving, or giving up, while the boards load: the match never started, so nobody wins or loses coins.
-- Same as before (0024) otherwise.
create or replace function public.room_leave(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; v_next public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then return; end if;
  if r.status = 'playing' and r.load_until is not null then
    perform private.start_failed(p_room, array[v_uid], 'left');
    select * into r from public.game_rooms where id = p_room for update;
    if not found then return; end if;
    select * into p from public.room_players where room_id = p_room and user_id = v_uid;
    if not found then return; end if;
    if r.match_id is not null then return; end if;
  end if;
  if r.status = 'playing' and not p.forfeit then perform private.forfeit(p_room, v_uid, 'left'); return; end if;
  if r.match_id is not null then raise exception 'Tournament match rooms stay open. Go back to the tournament instead.'; end if;
  delete from public.room_players where room_id = p_room and user_id = v_uid;
  if not exists (select 1 from public.room_players o where o.room_id = p_room and not private.is_bot(o.user_id)) then
    delete from public.game_rooms where id = p_room;
    return;
  end if;
  insert into public.room_events (room_id, seat, round, kind, data)
  values (p_room, p.seat, r.round, 'leave', jsonb_build_object('name', p.name));
  if r.host_id = v_uid then
    select * into v_next from public.room_players where room_id = p_room order by private.is_bot(user_id), seat limit 1;
    update public.game_rooms set host_id = v_next.user_id, updated_at = now() where id = p_room;
    insert into public.room_events (room_id, user_id, seat, round, kind, data)
    values (p_room, v_next.user_id, v_next.seat, r.round, 'host', jsonb_build_object('name', v_next.name));
  else
    update public.game_rooms set updated_at = now() where id = p_room;
  end if;
end;
$$;

create or replace function public.room_forfeit(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room;
  if not found then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game isn''t running'; end if;
  if not exists (select 1 from public.room_players where room_id = p_room and user_id = v_uid and not forfeit) then
    raise exception 'You aren''t playing in this game';
  end if;
  if r.load_until is not null then perform private.start_failed(p_room, array[v_uid], 'left'); return; end if;
  perform private.forfeit(p_room, v_uid, 'left');
end;
$$;
revoke all on function public.room_forfeit(uuid), public.room_leave(uuid) from public, anon;
grant execute on function public.room_forfeit(uuid), public.room_leave(uuid) to authenticated;

-- The minute clock also ends waits nobody is left to end (both phones closed). Same as live otherwise.
create or replace function private.tick_rooms()
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid; i int; v_round int; v_missing uuid[];
begin
  for v_id in select id from public.game_rooms where status = 'playing' and load_until < now() - interval '5 seconds' limit 100 loop
    begin
      select coalesce(array_agg(p.user_id), '{}') into v_missing from public.room_players p join public.game_rooms g on g.id = p.room_id
      where p.room_id = v_id and not p.forfeit and not private.is_bot(p.user_id) and not (p.user_id = any(g.loaded));
      perform private.start_failed(v_id, v_missing, 'slow');
    exception when others then raise notice 'tick_rooms load %: %', v_id, sqlerrm;
    end;
  end loop;
  for v_id in select id from public.game_rooms where status = 'playing' and turn_deadline < now() - interval '45 seconds'
              order by turn_deadline limit 100 loop
    begin
      select round into v_round from public.game_rooms where id = v_id;
      for i in 1..12 loop
        perform private.auto_roll(v_id, true);
        exit when not exists (select 1 from public.game_rooms where id = v_id and status = 'playing' and round = v_round);
      end loop;
    exception when others then raise notice 'tick_rooms %: %', v_id, sqlerrm;
    end;
  end loop;
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  delete from public.game_rooms where kind = 'casual' and match_id is null and status = 'lobby' and updated_at < now() - interval '2 days';
  delete from public.game_rooms where kind = 'casual' and match_id is null and status = 'finished' and updated_at < now() - interval '15 minutes';
  delete from public.game_rooms where kind in ('quick', 'ranked') and match_id is null and status = 'finished' and updated_at < now() - interval '5 minutes';
  delete from public.game_rooms r where r.match_id is not null and r.status = 'finished' and r.updated_at < now() - interval '1 hour'
    and exists (select 1 from public.tournament_matches m where m.id = r.match_id and m.status = 'done');
end;
$$;
revoke all on function private.tick_rooms() from public, anon, authenticated;

-- Rooms already playing when this runs carry on as before (no wait).
update public.game_rooms set load_until = null, loaded = '{}' where load_until is not null;
