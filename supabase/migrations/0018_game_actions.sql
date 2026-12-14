-- 0018: leaving and forfeiting, the host's controls, away players, and rooms nobody is in any more.
-- Run this once in the Supabase SQL editor, after 0001-0017. It is safe to run again.
--
-- What it adds:
--  * Forfeit. Leaving a one-on-one game in play (or any tournament, quick or ranked match) is a forfeit:
--    the other player wins, the game is saved with you last, and ranked points count as a loss.
--    In a game of three or more, the player who leaves is out and the others play on.
--  * A host who leaves a lobby passes the host to the next player instead of closing it for everyone.
--    Closing is its own action, and not while others are playing.
--  * The host of a friends' room can remove a player: in the lobby, or during a game while they're away.
--    A removed player can't come back into that room.
--  * Away players. After 3 automatic rolls in a row, the computer rolls for a player straight away so
--    nobody waits. In a tournament, quick or ranked match, a player who misses 8 rolls in a row (about a
--    minute) while the other player is there loses the match.
--  * Every minute the server rolls for games that nobody has moved on for 45 seconds, and clears out
--    match searches older than 10 minutes and friends' lobbies left alone for 2 days.

alter table public.room_players add column if not exists missed smallint not null default 0;
alter table public.room_players add column if not exists seen_at timestamptz not null default now();
alter table public.room_players add column if not exists forfeit boolean not null default false;
alter table public.game_rooms add column if not exists kicked uuid[] not null default '{}';

-- ---------- a new game starts clean ----------
-- Start, rematch and a tournament replay all move the room to a new round.
create or replace function private.reset_turn_flags()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.round is distinct from old.round then
    update public.room_players set missed = 0, forfeit = false, seen_at = now() where room_id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists game_rooms_reset_flags on public.game_rooms;
create trigger game_rooms_reset_flags after update of round on public.game_rooms
  for each row execute function private.reset_turn_flags();

-- ---------- results: a player who forfeited is ranked last ----------
create or replace function private.save_result(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at)
  select r.id, r.code, r.name, r.game, r.round, r.rules,
    jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score, 'rank', p.rk,
      'results', coalesce(p.state -> 'results', '[]'::jsonb)) || case when p.forfeit then jsonb_build_object('forfeit', true) else '{}'::jsonb end
      order by p.rk, p.seat),
    array_agg(p.user_id order by p.seat),
    array_agg(p.name order by p.seat) filter (where p.rk = 1),
    max(p.score),
    (select max(e.created_at) from public.room_events e where e.room_id = r.id and e.round = r.round and e.kind = 'start')
  from (select pl.*, rank() over (order by pl.forfeit, pl.score desc) as rk from public.room_players pl where pl.room_id = p_room) p;
end;
$$;

-- ---------- forfeit ----------
-- The server decides the winner; a player can only ever forfeit for themselves (or be timed out as away).
create or replace function private.forfeit(p_room uuid, p_uid uuid, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; n int; m public.tournament_matches; v_next uuid;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid for update;
  if not found or p.forfeit then return; end if;
  select count(*) into n from public.room_players where room_id = p_room and not forfeit;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'forfeit', jsonb_build_object('name', p.name, 'why', p_why));

  if n > 2 and r.match_id is null then
    -- Three or more players: they're out, and the others play on.
    delete from public.room_players where room_id = p_room and user_id = p_uid;
    if r.host_id = p_uid then
      select user_id into v_next from public.room_players where room_id = p_room order by seat limit 1;
      update public.game_rooms set host_id = v_next where id = p_room;
    end if;
    if r.turn_seat = p.seat then perform private.advance_turn(p_room); end if;
    update public.game_rooms set updated_at = now() where id = p_room;
    return;
  end if;

  -- One on one: the game ends now and the other player wins.
  update public.room_players set forfeit = true where room_id = p_room and user_id = p_uid;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then
    select * into m from public.tournament_matches where id = r.match_id for update;
    if found and m.status not in ('done', 'bye') and p_uid in (m.p1_id, m.p2_id) then
      update public.tournament_matches set status = 'done', updated_at = now(),
        p1_score = coalesce((select score from public.room_players where room_id = p_room and user_id = m.p1_id), 0),
        p2_score = coalesce((select score from public.room_players where room_id = p_room and user_id = m.p2_id), 0),
        winner_id = case when m.p1_id = p_uid then m.p2_id else m.p1_id end,
        winner_name = case when m.p1_id = p_uid then m.p2_name else m.p1_name end
      where id = m.id;
      perform private.advance_winner(m.id);
    end if;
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
  perform private.forfeit(p_room, v_uid, 'left');
end;
$$;

-- ---------- leaving ----------
-- In play it's a forfeit (above). In the lobby or after a game you just go; a host passes the host on,
-- and the room closes when the last player leaves.
create or replace function public.room_leave(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; v_next public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then return; end if;
  if r.status = 'playing' and not p.forfeit then perform private.forfeit(p_room, v_uid, 'left'); return; end if;
  if r.match_id is not null then raise exception 'Tournament match rooms stay open. Go back to the tournament instead.'; end if;
  delete from public.room_players where room_id = p_room and user_id = v_uid;
  if not exists (select 1 from public.room_players where room_id = p_room) then
    delete from public.game_rooms where id = p_room;
    return;
  end if;
  insert into public.room_events (room_id, seat, round, kind, data)
  values (p_room, p.seat, r.round, 'leave', jsonb_build_object('name', p.name));
  if r.host_id = v_uid then
    select * into v_next from public.room_players where room_id = p_room order by seat limit 1;
    update public.game_rooms set host_id = v_next.user_id, updated_at = now() where id = p_room;
    insert into public.room_events (room_id, user_id, seat, round, kind, data)
    values (p_room, v_next.user_id, v_next.seat, r.round, 'host', jsonb_build_object('name', v_next.name));
  else
    update public.game_rooms set updated_at = now() where id = p_room;
  end if;
end;
$$;

-- ---------- the host's controls ----------
-- Close the room for everyone: in the lobby, after a game, or while playing alone.
create or replace function public.room_close(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  if r.match_id is not null then raise exception 'Tournament match rooms can''t be closed'; end if;
  if r.status = 'playing' and (select count(*) from public.room_players where room_id = p_room and not forfeit) > 1 then
    raise exception 'The game is still on. Leave it instead, or close the room when it ends.';
  end if;
  delete from public.game_rooms where id = p_room;
end;
$$;

-- Remove a player from a friends' room: in the lobby or after a game, or during a game while they're away.
create or replace function public.room_kick(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players;
begin
  r := private.host_room(p_room);
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Only friends'' rooms have a host who can remove players'; end if;
  if p_user = r.host_id then raise exception 'You can''t remove yourself. Leave the room instead.'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_user;
  if not found then return; end if;
  update public.game_rooms set kicked = array_append(array_remove(kicked, p_user), p_user) where id = p_room;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_user, p.seat, r.round, 'kick', jsonb_build_object('name', p.name));
  if r.status = 'playing' and not p.forfeit then
    if p.missed < 3 then raise exception 'During a game you can remove a player only while they''re away'; end if;
    perform private.forfeit(p_room, p_user, 'removed');
    delete from public.room_players where room_id = p_room and user_id = p_user and
      (select status from public.game_rooms where id = p_room) = 'playing';
    return;
  end if;
  delete from public.room_players where room_id = p_room and user_id = p_user;
  update public.game_rooms set updated_at = now() where id = p_room;
end;
$$;

-- Joining refuses a player the host removed. The rest is the same as 0004.
create or replace function public.room_join(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_seat smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Room not found. Check the code.'; end if;
  if exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then return r.code; end if;
  if v_uid = any(r.kicked) then raise exception 'The host removed you from this room'; end if;
  if r.match_id is not null then raise exception 'This room is for a tournament match'; end if;
  if r.status <> 'lobby' then raise exception 'This game has already started. Ask the host to open the lobby again.'; end if;
  if (select count(*) from public.room_players where room_id = r.id) >= r.max_players then
    raise exception 'This room is full';
  end if;
  select coalesce(max(seat) + 1, 0) into v_seat from public.room_players where room_id = r.id;
  insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(), v_seat);
  insert into public.room_events (room_id, user_id, seat, round, kind) values (r.id, v_uid, v_seat, r.round, 'join');
  update public.game_rooms set updated_at = now() where id = r.id;
  return r.code;
end;
$$;

-- ---------- away players ----------
-- Count automatic rolls in a row. A roll of their own (or room_back) says they're here again.
create or replace function private.track_away()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_m smallint;
begin
  if new.kind <> 'roll' or new.user_id is null then return null; end if;
  if coalesce((new.data ->> 'auto')::boolean, false) then
    update public.room_players set missed = least(missed + 1, 100) where room_id = new.room_id and user_id = new.user_id
    returning missed into v_m;
    -- From the third in a row, the computer rolls for them straight away so nobody waits.
    if v_m >= 3 then
      update public.game_rooms set turn_deadline = least(turn_deadline, now() + interval '4 seconds')
      where id = new.room_id and status = 'playing' and turn_seat = new.seat and turn_deadline is not null;
    end if;
  else
    update public.room_players set missed = 0, seen_at = now() where room_id = new.room_id and user_id = new.user_id and (missed <> 0 or seen_at < now() - interval '5 seconds');
  end if;
  return null;
end;
$$;
drop trigger if exists room_events_track_away on public.room_events;
create trigger room_events_track_away after insert on public.room_events
  for each row execute function private.track_away();

-- A new turn for an away player gets the short countdown too. The rest is the same as 0008.
create or replace function private.set_turn_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_m smallint;
begin
  if new.status <> 'playing' or new.turn_seat is null then
    new.turn_deadline := null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status or old.turn_seat is distinct from new.turn_seat
     or old.round is distinct from new.round or old.state is distinct from new.state then
    new.turn_deadline := private.next_deadline(new.rules);
    if tg_op = 'UPDATE' and new.turn_deadline is not null and new.round = old.round then
      select missed into v_m from public.room_players where room_id = new.id and seat = new.turn_seat;
      if v_m >= 3 then new.turn_deadline := least(new.turn_deadline, now() + interval '4 seconds'); end if;
    end if;
  end if;
  return new;
end;
$$;

-- "I'm back": the app calls this when an away player opens the game again. Their next roll gets the
-- full countdown once; asking again doesn't add more time.
create or replace function public.room_back(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_seat smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  update public.room_players set missed = 0, seen_at = now()
  where room_id = p_room and user_id = v_uid and missed >= 3 and not forfeit
  returning seat into v_seat;
  if v_seat is null then
    update public.room_players set seen_at = now() where room_id = p_room and user_id = v_uid;
    return;
  end if;
  update public.game_rooms set turn_deadline = private.next_deadline(rules)
  where id = p_room and status = 'playing' and turn_seat = v_seat and turn_deadline is not null;
end;
$$;

-- One automatic roll when time has run out (or, from the server's own clock, when forced).
-- A player away for 8 rolls in a row in a tournament, quick or ranked match loses it, if the other player is here.
create or replace function private.auto_roll(p_room uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' or r.turn_deadline is null then return null; end if;
  if now() < r.turn_deadline and not p_force then return null; end if;
  select * into p from public.room_players where room_id = p_room and seat = r.turn_seat;
  if not found then
    insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
    perform private.advance_turn(p_room);
    return null;
  end if;
  if p.missed >= 8 and (r.kind in ('quick', 'ranked') or r.match_id is not null)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p.user_id
                 and not o.forfeit and o.seen_at > now() - interval '45 seconds') then
    perform private.forfeit(p_room, p.user_id, 'away');
    return null;
  end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$$;

-- The apps in the room ask for the roll when time runs out. Asking also shows that you're here.
create or replace function public.room_auto_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not private.is_room_member(p_room) and not private.can_watch_room(p_room) then raise exception 'Room not found'; end if;
  update public.room_players set seen_at = now() where room_id = p_room and user_id = v_uid and seen_at < now() - interval '5 seconds';
  return private.auto_roll(p_room, false);
end;
$$;

-- ---------- every minute: games nobody is moving on, and old waiting rooms ----------
create or replace function private.tick_rooms()
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid; i int; v_round int;
begin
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
end;
$$;

do $$ begin
  perform cron.unschedule('game-night-rooms') where exists (select 1 from cron.job where jobname = 'game-night-rooms');
  perform cron.schedule('game-night-rooms', '* * * * *', 'select private.tick_rooms()');
exception when others then raise notice 'Room clean-up is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- privileges ----------
revoke all on function private.reset_turn_flags(), private.forfeit(uuid, uuid, text), private.track_away(),
  private.auto_roll(uuid, boolean), private.tick_rooms(), private.save_result(uuid) from public, anon, authenticated;
revoke all on function public.room_forfeit(uuid), public.room_leave(uuid), public.room_close(uuid), public.room_kick(uuid, uuid),
  public.room_join(text), public.room_back(uuid), public.room_auto_roll(uuid) from public, anon;
grant execute on function public.room_forfeit(uuid), public.room_leave(uuid), public.room_close(uuid), public.room_kick(uuid, uuid),
  public.room_join(text), public.room_back(uuid), public.room_auto_roll(uuid) to authenticated;
