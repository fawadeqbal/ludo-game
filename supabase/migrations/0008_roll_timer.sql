-- 0008: a countdown for every roll, an automatic roll when it runs out,
-- and tournament matches that start only when both players press Start.
-- Run this once in the Supabase SQL editor, after 0001-0007.

-- ---------- when the current roll must happen ----------
alter table public.game_rooms add column if not exists turn_deadline timestamptz;

-- Rules now include "timer": seconds for each roll (0 = no timer). The default is 15.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int;
begin
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    t := coalesce((p_rules ->> 'timer')::int, 15);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Results must be between 1 and 50'; end if;
    if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- The time limit for the next roll: the timer plus 2 seconds for the dice animation and the network.
create or replace function private.next_deadline(p_rules jsonb)
returns timestamptz language sql stable set search_path = '' as $$
  select case when coalesce((p_rules ->> 'timer')::int, 15) > 0
    then now() + make_interval(secs => coalesce((p_rules ->> 'timer')::int, 15) + 2) end;
$$;

-- Every new turn (and every start) gets a fresh deadline. A roll sets its own (see roll_for).
create or replace function private.set_turn_deadline()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status <> 'playing' or new.turn_seat is null then
    new.turn_deadline := null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status or old.turn_seat is distinct from new.turn_seat
     or old.round is distinct from new.round or old.state is distinct from new.state then
    new.turn_deadline := private.next_deadline(new.rules);
  end if;
  return new;
end;
$$;

drop trigger if exists game_rooms_turn_deadline on public.game_rooms;
create trigger game_rooms_turn_deadline before insert or update on public.game_rooms
  for each row execute function private.set_turn_deadline();

-- ---------- double six dice ----------
-- One roll for one player. Used by dice_roll (the player taps Roll) and room_auto_roll (time ran out).
create or replace function private.roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_dice int[]; v_chain jsonb; v_six boolean; v_outcome text; v_value int;
  v_results jsonb; v_target int; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'double_six' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  v_target := (r.rules ->> 'results')::int;
  v_dice := array(select 1 + floor(random() * 6)::int from generate_series(1, (r.rules ->> 'dice')::int));
  v_chain := coalesce(r.state -> 'chain', '[]'::jsonb) || jsonb_build_array(to_jsonb(v_dice));
  v_six := (select bool_and(d = 6) from unnest(v_dice) d);
  v_results := coalesce(p.state -> 'results', '[]'::jsonb);

  if v_six and jsonb_array_length(v_chain) >= 3 then
    v_outcome := 'cancel'; v_value := 0;
  elsif v_six then
    v_outcome := 'again';
  else
    v_outcome := 'result';
    select sum(x::int) into v_value
    from jsonb_array_elements(v_chain) c, jsonb_array_elements_text(c) x;
  end if;

  -- Each roll, chain rolls included, gets its own countdown.
  if v_outcome = 'again' then
    update public.game_rooms set state = jsonb_build_object('chain', v_chain), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules) where id = p_room;
  else
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'rolls', v_chain, 'value', v_value, 'cancelled', v_outcome = 'cancel'));
    update public.room_players set state = jsonb_build_object('results', v_results), score = score + v_value
    where room_id = p_room and user_id = p_uid;
    update public.game_rooms set state = '{}'::jsonb, updated_at = now(),
      turn_deadline = private.next_deadline(r.rules) where id = p_room;
  end if;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', to_jsonb(v_dice), 'outcome', v_outcome, 'value', v_value, 'chain', v_chain,
    'done', jsonb_array_length(v_results), 'target', v_target, 'name', p.name, 'auto', p_auto))
  returning id into v_event;

  if v_outcome <> 'again' and jsonb_array_length(v_results) >= v_target then
    perform private.advance_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'dice', to_jsonb(v_dice), 'outcome', v_outcome,
    'value', v_value, 'chain', v_chain, 'done', jsonb_array_length(v_results), 'target', v_target,
    'auto', p_auto, 'seat', p.seat, 'name', p.name, 'user_id', p_uid);
end;
$$;

-- The player rolls.
create or replace function public.dice_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return private.roll_for(p_room, (select auth.uid()), false);
end;
$$;

-- Time ran out: anyone in the room (or watching the match) asks the server to roll for the current player.
-- The server checks the clock itself, so nobody can make it roll early. Returns null when it isn't time yet.
create or replace function public.room_auto_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_player uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not private.is_room_member(p_room) and not private.can_watch_room(p_room) then raise exception 'Room not found'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.status <> 'playing' or r.turn_deadline is null or now() < r.turn_deadline then return null; end if;
  select user_id into v_player from public.room_players where room_id = p_room and seat = r.turn_seat;
  if v_player is null then
    insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
    perform private.advance_turn(p_room);
    return null;
  end if;
  return private.roll_for(p_room, v_player, true);
end;
$$;

-- The server's clock, so every phone shows the same countdown.
create or replace function public.server_now()
returns timestamptz language sql stable set search_path = '' as $$ select now(); $$;

-- ---------- both players press Start in a tournament match ----------
-- Casual rooms: the host starts, as before.
-- Tournament matches (and replays after a tie): each player presses Start; the game begins when both have.
create or replace function public.room_start(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_ms text; v_name text; v_ready jsonb;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.match_id is null then
    if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
    if r.status = 'playing' then raise exception 'The game is already running'; end if;
  else
    select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
    if not found then raise exception 'Only the two players can start this match'; end if;
    select status into v_ms from public.tournament_matches where id = r.match_id for update;
    if v_ms in ('done', 'bye') then raise exception 'This match is already decided'; end if;
    if r.status = 'playing' then raise exception 'The game is already running'; end if;
    v_ready := coalesce(r.state -> 'ready', '[]'::jsonb);
    if not v_ready ? v_uid::text then
      v_ready := v_ready || jsonb_build_array(v_uid::text);
      insert into public.room_events (room_id, user_id, round, kind, data)
      values (p_room, v_uid, r.round, 'ready', jsonb_build_object('name', v_name));
    end if;
    if exists (select 1 from public.room_players where room_id = p_room and not v_ready ? user_id::text)
       or (select count(*) from public.room_players where room_id = p_room) < 2 then
      update public.game_rooms set state = jsonb_build_object('ready', v_ready), updated_at = now() where id = p_room;
      return;
    end if;
    update public.tournament_matches set status = 'playing', updated_at = now() where id = r.match_id;
  end if;
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms
  set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = p_room)
  where id = p_room;
  insert into public.room_events (room_id, round, kind) values (p_room, r.round + 1, 'start');
end;
$$;

-- Older rooms and tournaments get the default 15 second timer written into their rules,
-- and rooms already running get their first deadline now.
update public.game_rooms set rules = rules || '{"timer": 15}'::jsonb where not rules ? 'timer';
update public.tournaments set rules = rules || '{"timer": 15}'::jsonb where not rules ? 'timer';
update public.game_rooms set turn_deadline = private.next_deadline(rules)
where status = 'playing' and turn_seat is not null;

-- ---------- privileges ----------
revoke all on function private.next_deadline(jsonb), private.set_turn_deadline(),
  private.roll_for(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.room_auto_roll(uuid), public.server_now() from public, anon;
grant execute on function public.room_auto_roll(uuid), public.server_now() to authenticated;
