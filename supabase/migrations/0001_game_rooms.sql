-- Game Night: rooms that work for any game, plus the Double six dice game.
-- Every write goes through the functions below; clients can only read rooms they are in.

create schema if not exists private;

-- ---------- tables ----------
create table public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  game text not null check (game in ('double_six')),
  name text not null check (char_length(name) between 1 and 40),
  host_id uuid not null references auth.users(id) on delete cascade,
  rules jsonb not null default '{}'::jsonb,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  turn_seat smallint,
  state jsonb not null default '{}'::jsonb,
  round integer not null default 0,
  max_players smallint not null default 8 check (max_players between 2 and 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index game_rooms_host_idx on public.game_rooms (host_id);

create table public.room_players (
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  seat smallint not null,
  score integer not null default 0,
  state jsonb not null default '{}'::jsonb,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id),
  unique (room_id, seat)
);
create index room_players_user_idx on public.room_players (user_id);

create table public.room_events (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  seat smallint,
  round integer not null,
  kind text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index room_events_room_idx on public.room_events (room_id, id);
create index room_events_user_idx on public.room_events (user_id);

-- ---------- helpers (private schema is not exposed by the API) ----------
create or replace function private.is_room_member(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.room_players
    where room_id = p_room and user_id = (select auth.uid())
  );
$$;

create or replace function private.player_name()
returns text language sql stable security definer set search_path = '' as $$
  select left(coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(u.email, '@', 1), ''),
    'Player'), 24)
  from auth.users u where u.id = (select auth.uid());
$$;

create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int;
begin
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Results must be between 1 and 50'; end if;
    return jsonb_build_object('dice', d, 'results', r);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- Move the turn to the next seat, or finish the game after the last player.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint; v_round int;
begin
  select turn_seat, round into v_cur, v_round from public.game_rooms where id = p_room;
  select min(seat) into v_next from public.room_players where room_id = p_room and seat > v_cur;
  if v_next is null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
    insert into public.room_events (room_id, round, kind) values (p_room, v_round, 'finish');
  else
    update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
  end if;
end;
$$;

create or replace function private.host_room(p_room uuid)
returns public.game_rooms language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> (select auth.uid()) then raise exception 'Only the host can do that'; end if;
  return r;
end;
$$;

-- ---------- row level security ----------
alter table public.game_rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.room_events enable row level security;

create policy "Members can see their rooms" on public.game_rooms
  for select to authenticated using ((select private.is_room_member(id)));
create policy "Members can see players in their rooms" on public.room_players
  for select to authenticated using ((select private.is_room_member(room_id)));
create policy "Members can see events in their rooms" on public.room_events
  for select to authenticated using ((select private.is_room_member(room_id)));

-- ---------- room functions (shared by every game) ----------
create or replace function public.room_create(p_game text, p_name text, p_rules jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_code text; v_id uuid; v_rules jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  v_rules := private.clean_rules(p_game, p_rules);
  if (select count(*) from public.game_rooms where host_id = v_uid and status <> 'finished') >= 20 then
    raise exception 'You already host 20 open rooms. Close some first.';
  end if;
  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
      into v_code from generate_series(1, 6);
    exit when not exists (select 1 from public.game_rooms where code = v_code);
  end loop;
  insert into public.game_rooms (code, game, name, host_id, rules)
  values (v_code, p_game, left(coalesce(nullif(trim(p_name), ''), 'Game room'), 40), v_uid, v_rules)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

create or replace function public.room_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object(
    'code', r.code, 'game', r.game, 'name', r.name, 'rules', r.rules, 'status', r.status,
    'max_players', r.max_players,
    'players', (select count(*) from public.room_players where room_id = r.id),
    'host', (select name from public.room_players where room_id = r.id and user_id = r.host_id),
    'member', exists (select 1 from public.room_players where room_id = r.id and user_id = (select auth.uid()))
  );
end;
$$;

create or replace function public.room_join(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_seat smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Room not found. Check the code.'; end if;
  if exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then return r.code; end if;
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

create or replace function public.room_leave(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then return; end if;
  if r.host_id = v_uid then
    delete from public.game_rooms where id = p_room;  -- the host closes the room for everyone
    return;
  end if;
  if r.status = 'playing' and r.turn_seat = p.seat then
    perform private.advance_turn(p_room);
  end if;
  delete from public.room_players where room_id = p_room and user_id = v_uid;
  insert into public.room_events (room_id, seat, round, kind, data)
  values (p_room, p.seat, r.round, 'leave', jsonb_build_object('name', p.name));
  update public.game_rooms set updated_at = now() where id = p_room;
end;
$$;

create or replace function public.room_update_rules(p_room uuid, p_rules jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  if r.status = 'playing' then raise exception 'Rules can only change between games'; end if;
  update public.game_rooms set rules = private.clean_rules(r.game, p_rules), updated_at = now() where id = p_room;
end;
$$;

create or replace function public.room_rename(p_room uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.host_room(p_room);
  update public.game_rooms set name = left(coalesce(nullif(trim(p_name), ''), 'Game room'), 40), updated_at = now()
  where id = p_room;
end;
$$;

create or replace function public.room_start(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  if r.status = 'playing' then raise exception 'The game is already running'; end if;
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms
  set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = p_room)
  where id = p_room;
  insert into public.room_events (room_id, round, kind) values (p_room, r.round + 1, 'start');
end;
$$;

-- Back to the lobby after a game so new friends can join and the rules can change.
create or replace function public.room_reopen(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms set status = 'lobby', turn_seat = null, state = '{}'::jsonb, updated_at = now()
  where id = p_room;
end;
$$;

-- The host can skip a player who has gone quiet; their results so far stay.
create or replace function public.room_skip_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
  perform private.advance_turn(p_room);
end;
$$;

-- ---------- Double six dice ----------
-- Dice are rolled here on the server, so nobody can fake a roll.
-- 2 dice: 6+6 rolls again and adds up; a third 6+6 in a row cancels the result (0, still used).
-- 1 die: a 6 rolls again in the same way.
create or replace function public.dice_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  r public.game_rooms; p public.room_players;
  v_dice int[]; v_chain jsonb; v_six boolean; v_outcome text; v_value int;
  v_results jsonb; v_target int; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'double_six' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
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

  if v_outcome = 'again' then
    update public.game_rooms set state = jsonb_build_object('chain', v_chain), updated_at = now() where id = p_room;
  else
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'rolls', v_chain, 'value', v_value, 'cancelled', v_outcome = 'cancel'));
    update public.room_players set state = jsonb_build_object('results', v_results), score = score + v_value
    where room_id = p_room and user_id = v_uid;
    update public.game_rooms set state = '{}'::jsonb, updated_at = now() where id = p_room;
  end if;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', to_jsonb(v_dice), 'outcome', v_outcome, 'value', v_value, 'chain', v_chain,
    'done', jsonb_array_length(v_results), 'target', v_target, 'name', p.name))
  returning id into v_event;

  if v_outcome <> 'again' and jsonb_array_length(v_results) >= v_target then
    perform private.advance_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'dice', to_jsonb(v_dice), 'outcome', v_outcome,
    'value', v_value, 'chain', v_chain, 'done', jsonb_array_length(v_results), 'target', v_target);
end;
$$;

-- ---------- privileges ----------
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.is_room_member(uuid) to authenticated;

revoke all on function public.room_create(text, text, jsonb), public.room_preview(text), public.room_join(text),
  public.room_leave(uuid), public.room_update_rules(uuid, jsonb), public.room_rename(uuid, text),
  public.room_start(uuid), public.room_reopen(uuid), public.room_skip_turn(uuid), public.dice_roll(uuid)
  from public, anon;
grant execute on function public.room_create(text, text, jsonb), public.room_preview(text), public.room_join(text),
  public.room_leave(uuid), public.room_update_rules(uuid, jsonb), public.room_rename(uuid, text),
  public.room_start(uuid), public.room_reopen(uuid), public.room_skip_turn(uuid), public.dice_roll(uuid)
  to authenticated;

revoke all on public.game_rooms, public.room_players, public.room_events from anon;
revoke insert, update, delete, truncate on public.game_rooms, public.room_players, public.room_events from authenticated;

-- ---------- live updates ----------
alter publication supabase_realtime add table public.game_rooms, public.room_players, public.room_events;
