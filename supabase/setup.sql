-- Game Night: full database setup in one file.
-- Paste all of this into Supabase > SQL Editor > New query, and press Run.
-- It is the 30 files in supabase/migrations, in order. Already set up? Run only the newer files you haven't run (latest: 0030_referrals_lucky_boxes.sql).

-- ===== 0001_game_rooms.sql =====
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

-- ===== 0002_game_history.sql =====
-- Game history: every finished game is saved with each player's results and rolls.
-- Players keep their history even after they leave the room or the host closes it.

create table public.game_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.game_rooms(id) on delete set null,
  room_code text not null,
  room_name text not null,
  game text not null,
  round integer not null,
  rules jsonb not null,
  players jsonb not null,          -- [{user_id, name, seat, score, rank, results}] best first
  player_ids uuid[] not null,
  winner_names text[] not null,
  top_score integer not null,
  started_at timestamptz,
  finished_at timestamptz not null default now()
);
create index game_results_player_ids_idx on public.game_results using gin (player_ids);
create index game_results_room_idx on public.game_results (room_id, finished_at desc);

alter table public.game_results enable row level security;
create policy "Players can see games they played" on public.game_results
  for select to authenticated using ((select auth.uid()) = any (player_ids));

revoke all on public.game_results from anon;
revoke insert, update, delete, truncate on public.game_results from authenticated;

create or replace function private.save_result(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at)
  select r.id, r.code, r.name, r.game, r.round, r.rules,
    jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score, 'rank', p.rk,
      'results', coalesce(p.state -> 'results', '[]'::jsonb)) order by p.rk, p.seat),
    array_agg(p.user_id order by p.seat),
    array_agg(p.name order by p.seat) filter (where p.rk = 1),
    max(p.score),
    (select max(e.created_at) from public.room_events e where e.room_id = r.id and e.round = r.round and e.kind = 'start')
  from (select pl.*, rank() over (order by pl.score desc) as rk from public.room_players pl where pl.room_id = p_room) p;
end;
$$;

-- Same as before, plus saving the finished game.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint; v_round int;
begin
  select turn_seat, round into v_cur, v_round from public.game_rooms where id = p_room;
  select min(seat) into v_next from public.room_players where room_id = p_room and seat > v_cur;
  if v_next is null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, v_round, 'finish');
  else
    update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
  end if;
end;
$$;

revoke all on function private.save_result(uuid) from public, anon, authenticated;

-- ===== 0003_leaderboard.sql =====
-- Leaderboard: totals for every player across saved games.
-- Only games with 2 or more players count, so solo games can't pad the wins.
-- p_scope 'all' = everyone, 'mine' = only games the caller played in.

create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all')
returns table (name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  group by pl.uid
  order by 3 desc, 5 desc, 2 desc
  limit 200;
$$;

revoke all on function public.leaderboard(text, timestamptz, text) from public, anon;
grant execute on function public.leaderboard(text, timestamptz, text) to authenticated;

-- ===== 0004_tournaments.sql =====
-- Tournaments: knockout brackets with stages (Round 1 ... Semi-final, Final).
-- Players join with a code or link, the organiser starts it, matches get their own rooms,
-- winners move on automatically, ties are replayed, and the organiser can award walkovers.

-- ---------- tables ----------
create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  name text not null check (char_length(name) between 1 and 40),
  game text not null check (game in ('double_six')),
  rules jsonb not null,
  host_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'registration' check (status in ('registration', 'playing', 'finished')),
  max_players smallint not null default 16 check (max_players between 2 and 32),
  rounds smallint,
  champion_id uuid references auth.users(id) on delete set null,
  champion_name text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
create index tournaments_host_idx on public.tournaments (host_id);
create index tournaments_champion_idx on public.tournaments (champion_id);

create table public.tournament_players (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  out_round smallint,
  joined_at timestamptz not null default now(),
  primary key (tournament_id, user_id)
);
create index tournament_players_user_idx on public.tournament_players (user_id);

create table public.tournament_matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  round smallint not null,
  slot smallint not null,
  p1_id uuid references auth.users(id) on delete set null,
  p1_name text,
  p2_id uuid references auth.users(id) on delete set null,
  p2_name text,
  p1_score integer,
  p2_score integer,
  winner_id uuid references auth.users(id) on delete set null,
  winner_name text,
  status text not null default 'waiting' check (status in ('waiting', 'ready', 'playing', 'done', 'bye')),
  room_id uuid references public.game_rooms(id) on delete set null,
  replays smallint not null default 0,
  walkover boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (tournament_id, round, slot)
);
create index tournament_matches_room_idx on public.tournament_matches (room_id);
create index tournament_matches_p1_idx on public.tournament_matches (p1_id);
create index tournament_matches_p2_idx on public.tournament_matches (p2_id);
create index tournament_matches_winner_idx on public.tournament_matches (winner_id);

alter table public.game_rooms add column match_id uuid references public.tournament_matches(id) on delete set null;
create index game_rooms_match_idx on public.game_rooms (match_id);

-- ---------- helpers ----------
create or replace function private.is_tournament_member(p_t uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tournament_players where tournament_id = p_t and user_id = (select auth.uid()));
$$;

-- A code no room or tournament uses, so one join box works for both.
create or replace function private.new_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v text;
begin
  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') into v from generate_series(1, 6);
    exit when not exists (select 1 from public.game_rooms where code = v) and not exists (select 1 from public.tournaments where code = v);
  end loop;
  return v;
end;
$$;

create or replace function private.stage_name(p_rounds int, p_round int)
returns text language sql immutable set search_path = '' as $$
  select case p_rounds - p_round when 0 then 'Final' when 1 then 'Semi-final' when 2 then 'Quarter-final' else 'Round ' || p_round end;
$$;

-- Put a match winner into the next round, or crown the champion after the final.
create or replace function private.advance_winner(p_match uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.tournament_matches; t public.tournaments; v_loser uuid; nxt public.tournament_matches;
begin
  select * into m from public.tournament_matches where id = p_match;
  select * into t from public.tournaments where id = m.tournament_id for update;
  v_loser := case when m.winner_id = m.p1_id then m.p2_id else m.p1_id end;
  if v_loser is not null then
    update public.tournament_players set out_round = m.round where tournament_id = t.id and user_id = v_loser;
  end if;
  if m.round >= t.rounds then
    update public.tournaments set status = 'finished', champion_id = m.winner_id, champion_name = m.winner_name,
      finished_at = now(), updated_at = now() where id = t.id;
    return;
  end if;
  if m.slot % 2 = 0 then
    update public.tournament_matches set p1_id = m.winner_id, p1_name = m.winner_name, updated_at = now()
    where tournament_id = t.id and round = m.round + 1 and slot = m.slot / 2 returning * into nxt;
  else
    update public.tournament_matches set p2_id = m.winner_id, p2_name = m.winner_name, updated_at = now()
    where tournament_id = t.id and round = m.round + 1 and slot = m.slot / 2 returning * into nxt;
  end if;
  if nxt.p1_id is not null and nxt.p2_id is not null and nxt.status = 'waiting' then
    update public.tournament_matches set status = 'ready', updated_at = now() where id = nxt.id;
  end if;
  update public.tournaments set updated_at = now() where id = t.id;
end;
$$;

-- Called when a match room's game ends: decide the match, or ask for a replay on a tie.
create or replace function private.match_finished(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; m public.tournament_matches; s1 int; s2 int;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into m from public.tournament_matches where id = r.match_id for update;
  if not found or m.status in ('done', 'bye') then return; end if;
  select coalesce(max(score) filter (where user_id = m.p1_id), 0), coalesce(max(score) filter (where user_id = m.p2_id), 0)
    into s1, s2 from public.room_players where room_id = p_room;
  if s1 = s2 then
    update public.tournament_matches set p1_score = s1, p2_score = s2, replays = replays + 1, status = 'playing', updated_at = now() where id = m.id;
    insert into public.room_events (room_id, round, kind, data) values (p_room, r.round, 'tie', jsonb_build_object('score', s1));
    return;
  end if;
  update public.tournament_matches set p1_score = s1, p2_score = s2, status = 'done', updated_at = now(),
    winner_id = case when s1 > s2 then m.p1_id else m.p2_id end,
    winner_name = case when s1 > s2 then m.p1_name else m.p2_name end
  where id = m.id;
  perform private.advance_winner(m.id);
end;
$$;

-- ---------- row level security ----------
alter table public.tournaments enable row level security;
alter table public.tournament_players enable row level security;
alter table public.tournament_matches enable row level security;
create policy "Members can see their tournaments" on public.tournaments
  for select to authenticated using ((select private.is_tournament_member(id)));
create policy "Members can see tournament players" on public.tournament_players
  for select to authenticated using ((select private.is_tournament_member(tournament_id)));
create policy "Members can see tournament matches" on public.tournament_matches
  for select to authenticated using ((select private.is_tournament_member(tournament_id)));

-- ---------- tournament functions ----------
create or replace function public.tournament_create(p_name text, p_game text, p_rules jsonb, p_max integer)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_code text; v_id uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_max < 2 or p_max > 32 then raise exception 'Choose between 2 and 32 players'; end if;
  if (select count(*) from public.tournaments where host_id = v_uid and status <> 'finished') >= 10 then
    raise exception 'You already run 10 open tournaments. Finish or delete some first.';
  end if;
  v_code := private.new_code();
  insert into public.tournaments (code, name, game, rules, host_id, max_players)
  values (v_code, left(coalesce(nullif(trim(p_name), ''), 'Tournament'), 40), p_game, private.clean_rules(p_game, p_rules), v_uid, p_max)
  returning id into v_id;
  insert into public.tournament_players (tournament_id, user_id, name) values (v_id, v_uid, private.player_name());
  return v_code;
end;
$$;

create or replace function public.tournament_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status,
    'max_players', t.max_players, 'champion', t.champion_name,
    'players', (select count(*) from public.tournament_players where tournament_id = t.id),
    'host', (select name from public.tournament_players where tournament_id = t.id and user_id = t.host_id),
    'member', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = (select auth.uid())));
end;
$$;

create or replace function public.tournament_join(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Tournament not found. Check the code.'; end if;
  if exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = v_uid) then return t.code; end if;
  if t.status <> 'registration' then raise exception 'This tournament has already started'; end if;
  if (select count(*) from public.tournament_players where tournament_id = t.id) >= t.max_players then raise exception 'This tournament is full'; end if;
  insert into public.tournament_players (tournament_id, user_id, name) values (t.id, v_uid, private.player_name());
  update public.tournaments set updated_at = now() where id = t.id;
  return t.code;
end;
$$;

create or replace function public.tournament_leave(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then return; end if;
  if t.host_id = v_uid then
    delete from public.game_rooms where match_id in (select id from public.tournament_matches where tournament_id = p_t) and status <> 'finished';
    delete from public.tournaments where id = p_t;  -- the organiser deletes the tournament
    return;
  end if;
  if t.status <> 'registration' then raise exception 'You can''t leave once the tournament has started'; end if;
  delete from public.tournament_players where tournament_id = p_t and user_id = v_uid;
  update public.tournaments set updated_at = now() where id = p_t;
end;
$$;

create or replace function public.tournament_kick(p_t uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'Players can only be removed before the start'; end if;
  if p_user = t.host_id then raise exception 'The organiser can''t be removed'; end if;
  delete from public.tournament_players where tournament_id = p_t and user_id = p_user;
  update public.tournaments set updated_at = now() where id = p_t;
end;
$$;

create or replace function public.tournament_update(p_t uuid, p_name text, p_rules jsonb, p_max integer)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'Settings can only change before the start'; end if;
  if p_max < 2 or p_max > 32 then raise exception 'Choose between 2 and 32 players'; end if;
  if p_max < (select count(*) from public.tournament_players where tournament_id = p_t) then raise exception 'More players have already joined'; end if;
  update public.tournaments set name = left(coalesce(nullif(trim(p_name), ''), t.name), 40), rules = private.clean_rules(t.game, p_rules),
    max_players = p_max, updated_at = now() where id = p_t;
end;
$$;

create or replace function public.tournament_start(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; v_ids uuid[]; v_names text[]; n int; v_size int; v_rounds int; r int; s int; v_mid uuid;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  select array_agg(user_id order by o), array_agg(name order by o) into v_ids, v_names
  from (select user_id, name, random() as o from public.tournament_players where tournament_id = p_t) x;
  n := coalesce(array_length(v_ids, 1), 0);
  if n < 2 then raise exception 'At least 2 players are needed'; end if;
  v_size := 2; v_rounds := 1;
  while v_size < n loop v_size := v_size * 2; v_rounds := v_rounds + 1; end loop;
  for r in 1..v_rounds loop
    for s in 0..(v_size / (2 ^ r)::int) - 1 loop
      insert into public.tournament_matches (tournament_id, round, slot) values (p_t, r, s);
    end loop;
  end loop;
  update public.tournaments set status = 'playing', rounds = v_rounds, started_at = now(), updated_at = now() where id = p_t;
  -- Round 1: the first half of the shuffled list meets the second half; missing opponents are byes.
  for s in 0..(v_size / 2) - 1 loop
    if s + 1 + v_size / 2 <= n then
      update public.tournament_matches set p1_id = v_ids[s + 1], p1_name = v_names[s + 1], p2_id = v_ids[s + 1 + v_size / 2],
        p2_name = v_names[s + 1 + v_size / 2], status = 'ready' where tournament_id = p_t and round = 1 and slot = s;
    else
      update public.tournament_matches set p1_id = v_ids[s + 1], p1_name = v_names[s + 1], status = 'bye',
        winner_id = v_ids[s + 1], winner_name = v_names[s + 1] where tournament_id = p_t and round = 1 and slot = s
      returning id into v_mid;
      perform private.advance_winner(v_mid);
    end if;
  end loop;
end;
$$;

-- Open (or create) the room for a match. Only its two players can.
create or replace function public.tournament_match_room(p_match uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); m public.tournament_matches; t public.tournaments; v_code text; v_room uuid; v_stage text;
begin
  select * into m from public.tournament_matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if v_uid is distinct from m.p1_id and v_uid is distinct from m.p2_id then raise exception 'Only the two players can open this match'; end if;
  if m.room_id is not null then return (select code from public.game_rooms where id = m.room_id); end if;
  if m.status not in ('ready', 'playing') then raise exception 'This match isn''t ready yet'; end if;
  select * into t from public.tournaments where id = m.tournament_id;
  v_stage := private.stage_name(t.rounds, m.round);
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, match_id, max_players)
  values (v_code, t.game, left(t.name, 37 - char_length(v_stage)) || ' · ' || v_stage, m.p1_id, t.rules, m.id, 2)
  returning id into v_room;
  insert into public.room_players (room_id, user_id, name, seat) values (v_room, m.p1_id, m.p1_name, 0), (v_room, m.p2_id, m.p2_name, 1);
  update public.tournament_matches set room_id = v_room, updated_at = now() where id = m.id;
  return v_code;
end;
$$;

-- The organiser can decide a match without playing it, for example when someone doesn't show up.
create or replace function public.tournament_award(p_match uuid, p_winner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.tournament_matches; t public.tournaments;
begin
  select * into m from public.tournament_matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  select * into t from public.tournaments where id = m.tournament_id;
  if t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if m.status not in ('ready', 'playing') then raise exception 'This match can''t be awarded now'; end if;
  if p_winner is distinct from m.p1_id and p_winner is distinct from m.p2_id then raise exception 'Pick one of the two players'; end if;
  update public.tournament_matches set winner_id = p_winner, winner_name = case when p_winner = m.p1_id then m.p1_name else m.p2_name end,
    status = 'done', walkover = true, updated_at = now() where id = m.id;
  if m.room_id is not null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = m.room_id and status <> 'finished';
  end if;
  perform private.advance_winner(m.id);
end;
$$;

-- ---------- room functions that know about tournament matches ----------
create or replace function public.room_join(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_seat smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Room not found. Check the code.'; end if;
  if exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then return r.code; end if;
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

create or replace function public.room_leave(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then return; end if;
  if r.match_id is not null then raise exception 'Tournament match rooms stay open. Go back to the tournament instead.'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then return; end if;
  if r.host_id = v_uid then
    delete from public.game_rooms where id = p_room;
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
  if r.match_id is not null then raise exception 'Tournament rules are fixed'; end if;
  if r.status = 'playing' then raise exception 'Rules can only change between games'; end if;
  update public.game_rooms set rules = private.clean_rules(r.game, p_rules), updated_at = now() where id = p_room;
end;
$$;

create or replace function public.room_start(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_ms text;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.match_id is null then
    if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
  else
    -- In a match room either player can start (or replay after a tie).
    if not exists (select 1 from public.room_players where room_id = p_room and user_id = v_uid) then raise exception 'Only the two players can start this match'; end if;
    select status into v_ms from public.tournament_matches where id = r.match_id for update;
    if v_ms in ('done', 'bye') then raise exception 'This match is already decided'; end if;
    update public.tournament_matches set status = 'playing', updated_at = now() where id = r.match_id;
  end if;
  if r.status = 'playing' then raise exception 'The game is already running'; end if;
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms
  set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = p_room)
  where id = p_room;
  insert into public.room_events (room_id, round, kind) values (p_room, r.round + 1, 'start');
end;
$$;

create or replace function public.room_reopen(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  if r.match_id is not null then raise exception 'Tournament matches don''t have a lobby'; end if;
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms set status = 'lobby', turn_seat = null, state = '{}'::jsonb, updated_at = now()
  where id = p_room;
end;
$$;

create or replace function public.room_skip_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  r := private.host_room(p_room);
  if r.match_id is not null then raise exception 'In a tournament, the organiser can award the match instead'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
  perform private.advance_turn(p_room);
end;
$$;

create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint; v_round int; v_match uuid;
begin
  select turn_seat, round, match_id into v_cur, v_round, v_match from public.game_rooms where id = p_room;
  select min(seat) into v_next from public.room_players where room_id = p_room and seat > v_cur;
  if v_next is null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, v_round, 'finish');
    if v_match is not null then perform private.match_finished(p_room); end if;
  else
    update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
  end if;
end;
$$;

-- ---------- privileges ----------
revoke all on function private.is_tournament_member(uuid), private.new_code(), private.stage_name(int, int),
  private.advance_winner(uuid), private.match_finished(uuid) from public, anon, authenticated;
grant execute on function private.is_tournament_member(uuid) to authenticated;

revoke all on function public.tournament_create(text, text, jsonb, integer), public.tournament_preview(text), public.tournament_join(text),
  public.tournament_leave(uuid), public.tournament_kick(uuid, uuid), public.tournament_update(uuid, text, jsonb, integer),
  public.tournament_start(uuid), public.tournament_match_room(uuid), public.tournament_award(uuid, uuid) from public, anon;
grant execute on function public.tournament_create(text, text, jsonb, integer), public.tournament_preview(text), public.tournament_join(text),
  public.tournament_leave(uuid), public.tournament_kick(uuid, uuid), public.tournament_update(uuid, text, jsonb, integer),
  public.tournament_start(uuid), public.tournament_match_room(uuid), public.tournament_award(uuid, uuid) to authenticated;

revoke all on public.tournaments, public.tournament_players, public.tournament_matches from anon;
revoke insert, update, delete, truncate on public.tournaments, public.tournament_players, public.tournament_matches from authenticated;

alter publication supabase_realtime add table public.tournaments, public.tournament_players, public.tournament_matches;

-- ===== 0005_friends_and_photos.sql =====
-- Friends and profile photos: search players, send and accept friend requests, invite friends into rooms
-- and tournaments, and upload a profile photo that is shown as your avatar everywhere.

-- ---------- tables ----------
-- One public card per player: the name friends see and a code to share.
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  friend_code text not null unique check (friend_code ~ '^[A-Z0-9]{6}$'),
  avatar_path text check (avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_name_idx on public.profiles (lower(name) text_pattern_ops);

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  addressee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> addressee_id)
);
create unique index friendships_pair_idx on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index friendships_requester_idx on public.friendships (requester_id);
create index friendships_addressee_idx on public.friendships (addressee_id);

create table public.game_invites (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  from_name text not null,
  kind text not null check (kind in ('room', 'tournament')),
  code text not null,
  title text not null,
  created_at timestamptz not null default now(),
  unique (from_id, to_id, code)
);
create index game_invites_to_idx on public.game_invites (to_id, created_at desc);

-- ---------- helpers ----------
create or replace function private.new_friend_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v text;
begin
  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') into v from generate_series(1, 6);
    exit when not exists (select 1 from public.profiles where friend_code = v);
  end loop;
  return v;
end;
$$;

create or replace function private.name_from(p_meta jsonb, p_email text)
returns text language sql immutable set search_path = '' as $$
  select left(coalesce(nullif(trim(p_meta ->> 'name'), ''), nullif(split_part(p_email, '@', 1), ''), 'Player'), 24);
$$;

-- Keep each player's profile in step with their account (new sign-ups and name changes).
create or replace function private.sync_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text := private.name_from(new.raw_user_meta_data, new.email);
begin
  if exists (select 1 from public.profiles where user_id = new.id) then
    update public.profiles set name = v_name, updated_at = now() where user_id = new.id and name is distinct from v_name;
  else
    insert into public.profiles (user_id, name, friend_code) values (new.id, v_name, private.new_friend_code());
  end if;
  return new;
end;
$$;
create trigger on_auth_user_profile after insert or update of raw_user_meta_data, email on auth.users
  for each row execute function private.sync_profile();

-- Profiles for everyone who signed up before this migration.
do $$
declare u record;
begin
  for u in select id, email, raw_user_meta_data from auth.users where id not in (select user_id from public.profiles) loop
    insert into public.profiles (user_id, name, friend_code) values (u.id, private.name_from(u.raw_user_meta_data, u.email), private.new_friend_code());
  end loop;
end $$;

-- 'friend', 'sent' (I asked them), 'received' (they asked me) or 'none'.
create or replace function private.relation(p_me uuid, p_other uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select case when f.status = 'accepted' then 'friend' when f.requester_id = p_me then 'sent' else 'received' end
    from public.friendships f
    where least(f.requester_id, f.addressee_id) = least(p_me, p_other) and greatest(f.requester_id, f.addressee_id) = greatest(p_me, p_other)), 'none');
$$;

create or replace function private.are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.relation(p_a, p_b) = 'friend';
$$;

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.game_invites enable row level security;
create policy "Players can see their own profile" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Players can see their own friendships" on public.friendships
  for select to authenticated using ((select auth.uid()) in (requester_id, addressee_id));
create policy "Players can see invites to or from them" on public.game_invites
  for select to authenticated using ((select auth.uid()) in (from_id, to_id));

-- ---------- functions ----------
create or replace function public.my_profile()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.profiles;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where user_id = v_uid;
  if not found then
    insert into public.profiles (user_id, name, friend_code)
    select u.id, private.name_from(u.raw_user_meta_data, u.email), private.new_friend_code() from auth.users u where u.id = v_uid
    returning * into p;
  end if;
  return jsonb_build_object('user_id', p.user_id, 'name', p.name, 'friend_code', p.friend_code, 'avatar_path', p.avatar_path);
end;
$$;

-- ---------- profile photos ----------
-- Photos live in the public "avatars" bucket, in a folder named after the player's id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Players upload their own photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players replace their own photo" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players delete their own photo" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Point your profile at an uploaded photo, or pass null to go back to your initial.
create or replace function public.profile_set_avatar(p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> v_uid::text then raise exception 'That photo isn''t yours'; end if;
  perform public.my_profile();
  update public.profiles set avatar_path = p_path, updated_at = now() where user_id = v_uid;
end;
$$;

-- Photos for a set of players, so any screen can show them.
create or replace function public.profile_avatars(p_ids uuid[])
returns table (user_id uuid, avatar_path text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.avatar_path from public.profiles p
  where (select auth.uid()) is not null and p.user_id = any (p_ids[1:300]) and p.avatar_path is not null;
$$;

-- The leaderboard now includes each player's id, so it can show their photo.
drop function if exists public.leaderboard(text, timestamptz, text);
create function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all')
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

-- Find players by name (2+ letters) or by their exact friend code.
create or replace function public.player_search(p_q text)
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_q text := lower(trim(coalesce(p_q, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if char_length(v_q) < 2 then return; end if;
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  return query
  select p.user_id, p.name, private.relation(v_uid, p.user_id),
    (select count(*)::int from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids))
  from public.profiles p
  where p.user_id <> v_uid and (lower(p.name) like '%' || v_q || '%' or p.friend_code = upper(trim(p_q)))
  order by (p.friend_code = upper(trim(p_q))) desc, (lower(p.name) like v_q || '%') desc,
    (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)) desc, p.name
  limit 20;
end;
$$;

-- Your friends, requests waiting for you, and requests you sent.
create or replace function public.friends_list()
returns table (friendship_id uuid, user_id uuid, name text, relation text, since timestamptz, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return query
  select f.id, o.uid, coalesce(p.name, 'Player'),
    case when f.status = 'accepted' then 'friend' when f.requester_id = v_uid then 'sent' else 'received' end,
    coalesce(f.responded_at, f.created_at),
    (select count(*)::int from public.game_results g where v_uid = any(g.player_ids) and o.uid = any(g.player_ids))
  from public.friendships f
  cross join lateral (select case when f.requester_id = v_uid then f.addressee_id else f.requester_id end as uid) o
  left join public.profiles p on p.user_id = o.uid
  where v_uid in (f.requester_id, f.addressee_id)
  order by p.name;
end;
$$;

-- People you've played with who aren't friends yet.
create or replace function public.friend_suggestions()
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return query
  select x.uid, coalesce(p.name, x.nm), 'none'::text, x.n::int
  from (
    select (e ->> 'user_id')::uuid as uid, max(e ->> 'name') as nm, count(*) as n, max(g.finished_at) as last
    from public.game_results g cross join lateral jsonb_array_elements(g.players) e
    where v_uid = any(g.player_ids) and (e ->> 'user_id')::uuid <> v_uid
    group by 1
  ) x
  left join public.profiles p on p.user_id = x.uid
  where private.relation(v_uid, x.uid) = 'none' and exists (select 1 from auth.users u where u.id = x.uid)
  order by x.last desc
  limit 10;
end;
$$;

-- Send a request. If they already asked you, this accepts it. Returns the new relation.
create or replace function public.friend_request(p_user uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); f public.friendships;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_user is null or p_user = v_uid then raise exception 'You can''t add yourself'; end if;
  if not exists (select 1 from public.profiles where user_id = p_user) then raise exception 'Player not found'; end if;
  select * into f from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, p_user) and greatest(requester_id, addressee_id) = greatest(v_uid, p_user) for update;
  if found then
    if f.status = 'accepted' then return 'friend'; end if;
    if f.requester_id = v_uid then return 'sent'; end if;
    update public.friendships set status = 'accepted', responded_at = now() where id = f.id;
    return 'friend';
  end if;
  if (select count(*) from public.friendships where requester_id = v_uid and status = 'pending') >= 50 then
    raise exception 'You have 50 requests waiting. Wait for some answers first.';
  end if;
  insert into public.friendships (requester_id, addressee_id) values (v_uid, p_user);
  return 'sent';
end;
$$;

create or replace function public.friend_request_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where friend_code = upper(trim(p_code));
  if not found then raise exception 'No player has that friend code'; end if;
  return jsonb_build_object('user_id', p.user_id, 'name', p.name, 'relation', public.friend_request(p.user_id));
end;
$$;

-- Look up a friend code without sending anything (for shared "add me" links).
create or replace function public.friend_code_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.profiles;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where friend_code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('user_id', p.user_id, 'name', p.name, 'me', p.user_id = v_uid,
    'relation', case when p.user_id = v_uid then 'me' else private.relation(v_uid, p.user_id) end,
    'games_together', (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)));
end;
$$;

create or replace function public.friend_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); f public.friendships;
begin
  select * into f from public.friendships where id = p_id for update;
  if not found or f.addressee_id is distinct from v_uid or f.status <> 'pending' then raise exception 'Request not found'; end if;
  if p_accept then update public.friendships set status = 'accepted', responded_at = now() where id = p_id;
  else delete from public.friendships where id = p_id; end if;
end;
$$;

-- Cancel a request you sent, or remove a friend.
create or replace function public.friend_remove(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  delete from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, p_user) and greatest(requester_id, addressee_id) = greatest(v_uid, p_user);
  delete from public.game_invites where (from_id = v_uid and to_id = p_user) or (from_id = p_user and to_id = v_uid);
end;
$$;

-- Invite a friend into a room lobby or a tournament that's still taking sign-ups.
create or replace function public.invite_friend(p_to uuid, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_code text := upper(trim(p_code)); r public.game_rooms; t public.tournaments;
  v_kind text; v_title text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not private.are_friends(v_uid, p_to) then raise exception 'You can only invite friends'; end if;
  select * into r from public.game_rooms where code = v_code;
  if found then
    if r.match_id is not null then raise exception 'Tournament match rooms are just for their two players'; end if;
    if not exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then raise exception 'Join the room first'; end if;
    if exists (select 1 from public.room_players where room_id = r.id and user_id = p_to) then raise exception 'Already in this room'; end if;
    v_kind := 'room'; v_title := r.name;
  else
    select * into t from public.tournaments where code = v_code;
    if not found then raise exception 'Room or tournament not found'; end if;
    if not exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = v_uid) then raise exception 'Join the tournament first'; end if;
    if t.status <> 'registration' then raise exception 'This tournament has already started'; end if;
    if exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = p_to) then raise exception 'Already in this tournament'; end if;
    v_kind := 'tournament'; v_title := t.name;
  end if;
  insert into public.game_invites (from_id, to_id, from_name, kind, code, title)
  values (v_uid, p_to, coalesce((select name from public.profiles where user_id = v_uid), 'A friend'), v_kind, v_code, v_title)
  on conflict (from_id, to_id, code) do update set created_at = now(), title = excluded.title, from_name = excluded.from_name;
end;
$$;

create or replace function public.invite_dismiss(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.game_invites where id = p_id and to_id = (select auth.uid());
end;
$$;

-- ---------- privileges ----------
revoke all on function private.new_friend_code(), private.name_from(jsonb, text), private.sync_profile(),
  private.relation(uuid, uuid), private.are_friends(uuid, uuid) from public, anon, authenticated;

revoke all on function public.my_profile(), public.player_search(text), public.friends_list(), public.friend_suggestions(),
  public.friend_request(uuid), public.friend_request_code(text), public.friend_code_preview(text), public.friend_respond(uuid, boolean),
  public.friend_remove(uuid), public.invite_friend(uuid, text), public.invite_dismiss(uuid),
  public.profile_set_avatar(text), public.profile_avatars(uuid[]), public.leaderboard(text, timestamptz, text) from public, anon;
grant execute on function public.my_profile(), public.player_search(text), public.friends_list(), public.friend_suggestions(),
  public.friend_request(uuid), public.friend_request_code(text), public.friend_code_preview(text), public.friend_respond(uuid, boolean),
  public.friend_remove(uuid), public.invite_friend(uuid, text), public.invite_dismiss(uuid),
  public.profile_set_avatar(text), public.profile_avatars(uuid[]), public.leaderboard(text, timestamptz, text) to authenticated;

revoke all on public.profiles, public.friendships, public.game_invites from anon;
revoke insert, update, delete, truncate on public.profiles, public.friendships, public.game_invites from authenticated;

alter publication supabase_realtime add table public.friendships, public.game_invites;

-- ===== 0006_watch_matches.sql =====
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

-- ===== 0007_invite_cleanup.sql =====
-- Game Night: invites that tidy themselves up.
-- * An invite disappears as soon as you join that room or tournament (however you joined).
-- * Tournament invites disappear when the tournament starts, ends or is deleted; room invites when the room closes.
-- * An invite pops up on the home screen once. After it has been shown (or you tap ×) it's marked as seen
--   and only listed on the Tournaments or Rooms page, until you join or decline it.
-- Run this once in the Supabase SQL Editor after 0001-0006.

alter table public.game_invites add column if not exists dismissed_at timestamptz;

-- ---------- clean up automatically ----------
create or replace function private.invites_on_join()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'tournament_players' then
    delete from public.game_invites i using public.tournaments t
    where t.id = new.tournament_id and i.kind = 'tournament' and i.code = t.code and i.to_id = new.user_id;
  else
    delete from public.game_invites i using public.game_rooms r
    where r.id = new.room_id and i.kind = 'room' and i.code = r.code and i.to_id = new.user_id;
  end if;
  return new;
end;
$$;

create or replace function private.invites_on_close()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.game_invites
    where code = old.code and kind = case when tg_table_name = 'tournaments' then 'tournament' else 'room' end;
    return old;
  end if;
  if new.status <> 'registration' then
    delete from public.game_invites where code = new.code and kind = 'tournament';
  end if;
  return new;
end;
$$;

drop trigger if exists tournament_players_clear_invites on public.tournament_players;
create trigger tournament_players_clear_invites after insert on public.tournament_players
  for each row execute function private.invites_on_join();
drop trigger if exists room_players_clear_invites on public.room_players;
create trigger room_players_clear_invites after insert on public.room_players
  for each row execute function private.invites_on_join();
drop trigger if exists tournaments_clear_invites on public.tournaments;
create trigger tournaments_clear_invites after update of status or delete on public.tournaments
  for each row execute function private.invites_on_close();
drop trigger if exists game_rooms_clear_invites on public.game_rooms;
create trigger game_rooms_clear_invites after delete on public.game_rooms
  for each row execute function private.invites_on_close();

-- Tidy the invites already sent.
delete from public.game_invites i using public.tournaments t
where i.kind = 'tournament' and i.code = t.code
  and (t.status <> 'registration'
       or exists (select 1 from public.tournament_players p where p.tournament_id = t.id and p.user_id = i.to_id));
delete from public.game_invites i
where i.kind = 'tournament' and not exists (select 1 from public.tournaments t where t.code = i.code);
delete from public.game_invites i using public.game_rooms r
where i.kind = 'room' and i.code = r.code
  and exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = i.to_id);
delete from public.game_invites i
where i.kind = 'room' and not exists (select 1 from public.game_rooms r where r.code = i.code);

-- ---------- dismiss and decline ----------
-- Seen on the home screen (or ×): don't pop it up again, keep it listed on the Tournaments or Rooms page.
create or replace function public.invite_dismiss(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.game_invites set dismissed_at = coalesce(dismissed_at, now())
  where id = p_id and to_id = (select auth.uid());
end;
$$;

-- Decline: remove it for good.
create or replace function public.invite_decline(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.game_invites where id = p_id and to_id = (select auth.uid());
end;
$$;

revoke all on function private.invites_on_join(), private.invites_on_close() from public, anon, authenticated;
revoke all on function public.invite_dismiss(uuid), public.invite_decline(uuid) from public, anon;
grant execute on function public.invite_dismiss(uuid), public.invite_decline(uuid) to authenticated;

-- ===== 0008_roll_timer.sql =====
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

-- ===== 0009_snakes_and_ladders.sql =====
-- Game Night: Snakes and ladders, the second game.
-- Same rooms, invites, tournaments, history, leaderboard and watching as Double six. Only the game is new.
-- Run this after 0008. The die is rolled here on the server, and the server moves the pawns,
-- so nobody can fake a roll or a position.
--
-- A player's room_players.state is {pos, results: [{d, from, land, to, via, over}]} and their score is their square,
-- so the first player to reach 100 has the top score: history, the leaderboard and tournaments work unchanged.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check check (game in ('double_six', 'snakes'));
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check check (game in ('double_six', 'snakes'));

-- Rules for each game. The double_six branch is the same as in 0008.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int;
begin
  t := coalesce((p_rules ->> 'timer')::int, 15);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Results must be between 1 and 50'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t);
  end if;
  if p_game = 'snakes' then
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- ---------- the board ----------
-- Snakes (head to tail) and ladders (foot to top). Must match js/games/snakes.js.
create or replace function private.snakes_jump(p_square int)
returns int language sql immutable set search_path = '' as $$
  select coalesce((('{"17":7,"49":11,"56":33,"62":19,"64":42,"87":24,"95":72,"99":54,'
                   '"2":23,"8":34,"20":77,"32":68,"41":79,"74":88,"82":98}')::jsonb ->> p_square::text)::int, p_square);
$$;

-- Next player, round and round, until someone reaches 100.
create or replace function private.snakes_next_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint;
begin
  select turn_seat into v_cur from public.game_rooms where id = p_room;
  select coalesce(
    (select min(seat) from public.room_players where room_id = p_room and seat > v_cur),
    (select min(seat) from public.room_players where room_id = p_room)) into v_next;
  update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now(),
    turn_deadline = private.next_deadline(rules)
  where id = p_room;
end;
$$;

-- Snakes and ladders never ends because everyone has had a turn: a skip or a player leaving moves to the next player.
-- The rest is the same as 0004.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint; v_round int; v_match uuid; v_game text;
begin
  select turn_seat, round, match_id, game into v_cur, v_round, v_match, v_game from public.game_rooms where id = p_room;
  if v_game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  select min(seat) into v_next from public.room_players where room_id = p_room and seat > v_cur;
  if v_next is null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, v_round, 'finish');
    if v_match is not null then perform private.match_finished(p_room); end if;
  else
    update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
  end if;
end;
$$;

-- One roll for the player whose turn it is. p_auto is true when the turn timer rolled for them.
-- A 6 rolls again (if the rules say so), but three 6s in a row end the turn.
-- With the exact rule, a roll past 100 leaves the pawn where it is.
create or replace function private.snakes_roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_d int; v_from int; v_land int; v_to int; v_via text; v_over boolean := false;
  v_sixes int; v_won boolean; v_again boolean; v_results jsonb; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'snakes' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  v_d := 1 + floor(random() * 6)::int;
  v_from := coalesce((p.state ->> 'pos')::int, 0);
  v_land := v_from + v_d;
  if v_land > 100 then
    if coalesce((r.rules ->> 'exact')::boolean, true) then v_land := v_from; v_over := true; else v_land := 100; end if;
  end if;
  v_to := private.snakes_jump(v_land);
  v_via := case when v_to > v_land then 'ladder' when v_to < v_land then 'snake' end;
  v_sixes := case when v_d = 6 then coalesce((r.state ->> 'sixes')::int, 0) + 1 else 0 end;
  v_won := v_to = 100;
  v_again := not v_won and v_d = 6 and coalesce((r.rules ->> 'six')::boolean, true) and v_sixes < 3;

  v_results := coalesce(p.state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'd', v_d, 'from', v_from, 'land', v_land, 'to', v_to, 'via', v_via, 'over', v_over, 'auto', p_auto));
  update public.room_players set state = jsonb_build_object('pos', v_to, 'results', v_results), score = v_to
  where room_id = p_room and user_id = p_uid;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', jsonb_build_array(v_d), 'from', v_from, 'land', v_land, 'to', v_to, 'via', v_via, 'over', v_over,
    'again', v_again, 'won', v_won, 'sixes', v_sixes, 'auto', p_auto, 'name', p.name))
  returning id into v_event;

  if v_won then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
    if r.match_id is not null then perform private.match_finished(p_room); end if;
  elsif v_again then
    update public.game_rooms set state = jsonb_build_object('sixes', v_sixes), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules)
    where id = p_room;
  else
    perform private.snakes_next_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'dice', jsonb_build_array(v_d), 'from', v_from, 'land', v_land, 'to', v_to,
    'via', v_via, 'over', v_over, 'again', v_again, 'won', v_won, 'sixes', v_sixes, 'auto', p_auto,
    'seat', p.seat, 'name', p.name, 'user_id', p_uid);
end;
$$;

-- Same as 0008, but the automatic roll uses each game's own roll.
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
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, v_player, true); end if;
  return private.roll_for(p_room, v_player, true);
end;
$$;

create or replace function public.snakes_roll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  return private.snakes_roll_for(p_room, (select auth.uid()), false);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.snakes_jump(int), private.snakes_next_turn(uuid), private.snakes_roll_for(uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.snakes_roll(uuid) from public, anon;
grant execute on function public.snakes_roll(uuid) to authenticated;

-- ===== 0010_achievements.sql =====
-- 0010: achievements, public player profiles, and a leaderboard you can filter by results per player.
-- Run this once in the Supabase SQL editor, after the earlier files.

-- ---------- player profiles anyone signed in can open ----------
-- One call returns everything the profile page shows: name, photo, level, stats, tournament titles,
-- runner-up and semi-final finishes, dice records for the badges, and the last few games.
-- Stats and badges count games with 2 or more players, the same as the leaderboard.
-- It never returns an email address or the friend code.
-- Every saved game a player finished, with their own row from that game.
create or replace function private.pp_games(p_user uuid)
returns table (game text, finished_at timestamptz, n int, score int, rk int, results jsonb)
language sql stable security definer set search_path = '' as $$
  select r.game, r.finished_at, jsonb_array_length(r.players), (x ->> 'score')::int, (x ->> 'rank')::int,
         coalesce(x -> 'results', '[]'::jsonb)
  from public.game_results r cross join lateral jsonb_array_elements(r.players) x
  where p_user = any (r.player_ids) and (x ->> 'user_id')::uuid = p_user;
$$;

create or replace function public.player_profile(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.profiles;
  v_stats jsonb; v_by jsonb; v_all jsonb; v_dice jsonb; v_streak int; v_recent jsonb; v_t jsonb; v_together int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where user_id = p_user;
  if not found then return null; end if;

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1)) into v_all from private.pp_games(p_user);

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1), 'last_played', max(finished_at))
    into v_stats from private.pp_games(p_user) where n >= 2;

  -- Scores mean different things in each game (dice points, or the square reached in Snakes and ladders),
  -- so best, average and points are kept per game.
  select coalesce(jsonb_object_agg(game, s), '{}'::jsonb) into v_by from (
    select game, jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1),
      'best', max(score), 'avg', round(avg(score), 1), 'points', sum(score)) as s
    from private.pp_games(p_user) where n >= 2 group by game) z;

  -- Dice records from every result rolled in Double six games.
  select jsonb_build_object(
      'best_result', coalesce(max((x ->> 'value')::int) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
      'chains', count(*) filter (where jsonb_array_length(x -> 'rolls') > 1 and not coalesce((x ->> 'cancelled')::boolean, false)),
      'longest_chain', coalesce(max(jsonb_array_length(x -> 'rolls')) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
      'cancels', count(*) filter (where coalesce((x ->> 'cancelled')::boolean, false)),
      'results', count(*))
    into v_dice
  from private.pp_games(p_user) g cross join lateral jsonb_array_elements(g.results) x
  where g.game = 'double_six' and g.n >= 2 and jsonb_typeof(x -> 'rolls') = 'array';

  -- Longest run of wins in a row.
  select coalesce(max(c), 0) into v_streak from (
    select count(*) as c from (
      select rk = 1 as win, count(*) filter (where rk <> 1) over (order by finished_at rows unbounded preceding) as grp
      from private.pp_games(p_user) where n >= 2) s
    where win group by grp) z;

  select coalesce(jsonb_agg(jsonb_build_object('game', game, 'rank', rk, 'players', n, 'score', score, 'at', finished_at) order by finished_at desc), '[]'::jsonb)
    into v_recent from (select * from private.pp_games(p_user) where n >= 2 order by finished_at desc limit 8) l;

  -- Tournaments: titles won, finals lost, semi-finals reached, and how many were played.
  select jsonb_build_object(
      'played', count(*) filter (where t.status <> 'registration'),
      'titles', coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id))
                   order by t.finished_at desc) filter (where t.status = 'finished' and t.champion_id = p_user), '[]'::jsonb),
      'finals', coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id), 'champion', t.champion_name)
                   order by t.finished_at desc) filter (where t.status = 'finished' and tp.out_round = t.rounds and t.champion_id is distinct from p_user), '[]'::jsonb),
      'semis', count(*) filter (where t.rounds >= 2 and tp.out_round = t.rounds - 1))
    into v_t
  from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
  where tp.user_id = p_user;

  select count(*)::int into v_together from public.game_results r where v_uid = any (r.player_ids) and p_user = any (r.player_ids) and v_uid <> p_user;

  return jsonb_build_object(
    'user_id', p.user_id, 'name', p.name, 'avatar_path', p.avatar_path, 'since', p.created_at,
    'me', p_user = v_uid,
    'relation', case when p_user = v_uid then 'me' else private.relation(v_uid, p_user) end,
    'games_together', v_together,
    'all', v_all, 'stats', v_stats, 'by_game', v_by, 'dice', coalesce(v_dice, '{}'::jsonb), 'streak', v_streak,
    'recent', v_recent, 'tournaments', v_t);
end;
$$;

-- ---------- leaderboard: filter by results per player ----------
-- A game of 10 results scores far more than a game of 3, so total points only compare fairly
-- between games with the same number of results. p_results picks one setting; null keeps every game.
drop function if exists public.leaderboard(text, timestamptz, text);
create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all', p_results integer default null)
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
      and (p_results is null or r.rules ->> 'results' = p_results::text)
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

-- Which "results per player" settings have been played, so the filter only offers real choices.
create or replace function public.leaderboard_results(p_game text default 'double_six')
returns table (results integer, games integer)
language sql stable security definer set search_path = '' as $$
  select (r.rules ->> 'results')::int, count(*)::int
  from public.game_results r
  where (select auth.uid()) is not null and r.game = p_game and jsonb_array_length(r.players) >= 2
    and jsonb_typeof(r.rules -> 'results') = 'number'
  group by 1 order by 1;
$$;

-- ---------- privileges ----------
revoke all on function private.pp_games(uuid) from public, anon, authenticated;
revoke all on function public.player_profile(uuid), public.leaderboard(text, timestamptz, text, integer),
  public.leaderboard_results(text) from public, anon;
grant execute on function public.player_profile(uuid), public.leaderboard(text, timestamptz, text, integer),
  public.leaderboard_results(text) to authenticated;

-- ===== 0011_profile_details.sql =====
-- 0011: everything on a profile opens its details. Badges show which games or tournaments earned them,
-- tournaments open a summary with every match, and games open their scorecard.
-- Run this once in the Supabase SQL editor, after 0010_achievements.sql.

-- ---------- a player's saved games, now with each game's id ----------
drop function if exists private.pp_games(uuid);
create function private.pp_games(p_user uuid)
returns table (id uuid, game text, room_name text, finished_at timestamptz, n int, score int, rk int, results jsonb, winners text[])
language sql stable security definer set search_path = '' as $$
  select r.id, r.game, r.room_name, r.finished_at, jsonb_array_length(r.players), (x ->> 'score')::int, (x ->> 'rank')::int,
         coalesce(x -> 'results', '[]'::jsonb), r.winner_names
  from public.game_results r cross join lateral jsonb_array_elements(r.players) x
  where p_user = any (r.player_ids) and (x ->> 'user_id')::uuid = p_user;
$$;

-- Dice facts for one game's results (Double six only).
create or replace function private.dice_facts(p_game text, p_results jsonb)
returns table (best_result int, longest_chain int, chains int, cancels int)
language sql immutable set search_path = '' as $$
  select coalesce(max((x ->> 'value')::int) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
         coalesce(max(jsonb_array_length(x -> 'rolls')) filter (where not coalesce((x ->> 'cancelled')::boolean, false)), 0),
         (count(*) filter (where jsonb_array_length(x -> 'rolls') > 1 and not coalesce((x ->> 'cancelled')::boolean, false)))::int,
         (count(*) filter (where coalesce((x ->> 'cancelled')::boolean, false)))::int
  from jsonb_array_elements(case when p_game = 'double_six' and jsonb_typeof(p_results) = 'array' then p_results else '[]'::jsonb end) x
  where jsonb_typeof(x -> 'rolls') = 'array';
$$;

-- ---------- the profile, with ids so every item can be opened ----------
create or replace function public.player_profile(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.profiles;
  v_stats jsonb; v_by jsonb; v_all jsonb; v_dice jsonb; v_streak int; v_streak_ids jsonb; v_recent jsonb; v_t jsonb; v_together int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where user_id = p_user;
  if not found then return null; end if;

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1)) into v_all from private.pp_games(p_user);

  select jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1), 'last_played', max(finished_at))
    into v_stats from private.pp_games(p_user) where n >= 2;

  -- Per game: best, average and points, plus the id of the best game.
  select coalesce(jsonb_object_agg(game, s), '{}'::jsonb) into v_by from (
    select game, jsonb_build_object('games', count(*), 'wins', count(*) filter (where rk = 1),
      'best', max(score), 'avg', round(avg(score), 1), 'points', sum(score),
      'best_id', (array_agg(id order by score desc, finished_at))[1]) as s
    from private.pp_games(p_user) where n >= 2 group by game) z;

  select jsonb_build_object(
      'best_result', coalesce(max(f.best_result), 0),
      'best_result_id', (array_agg(g.id order by f.best_result desc, g.finished_at) filter (where f.best_result > 0))[1],
      'chains', coalesce(sum(f.chains), 0), 'longest_chain', coalesce(max(f.longest_chain), 0), 'cancels', coalesce(sum(f.cancels), 0))
    into v_dice
  from private.pp_games(p_user) g cross join lateral private.dice_facts(g.game, g.results) f
  where g.n >= 2 and g.game = 'double_six';

  -- Longest run of wins in a row, and which games made it.
  with s as (
    select id, finished_at, rk = 1 as win, count(*) filter (where rk <> 1) over (order by finished_at rows unbounded preceding) as grp
    from private.pp_games(p_user) where n >= 2
  ), runs as (
    select grp, count(*) as c, min(finished_at) as first_at, jsonb_agg(id order by finished_at) as ids from s where win group by grp
  )
  select c, ids into v_streak, v_streak_ids from runs order by c desc, first_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'game', game, 'rank', rk, 'players', n, 'score', score, 'at', finished_at) order by finished_at desc), '[]'::jsonb)
    into v_recent from (select * from private.pp_games(p_user) where n >= 2 order by finished_at desc limit 8) l;

  select jsonb_build_object(
      'played', count(*) filter (where t.status <> 'registration'),
      'titles', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id))
                   order by t.finished_at desc) filter (where t.status = 'finished' and t.champion_id = p_user), '[]'::jsonb),
      'finals', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', t.finished_at, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id), 'champion', t.champion_name)
                   order by t.finished_at desc) filter (where t.status = 'finished' and tp.out_round = t.rounds and t.champion_id is distinct from p_user), '[]'::jsonb),
      'semis', count(*) filter (where t.rounds >= 2 and tp.out_round = t.rounds - 1),
      'semi_list', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', coalesce(t.finished_at, t.started_at), 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id), 'champion', t.champion_name)
                   order by t.started_at desc) filter (where t.rounds >= 2 and tp.out_round = t.rounds - 1), '[]'::jsonb),
      'list', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'at', coalesce(t.finished_at, t.started_at), 'status', t.status, 'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id),
                     'champion', t.champion_name, 'out_round', tp.out_round, 'rounds', t.rounds)
                   order by t.started_at desc) filter (where t.status <> 'registration'), '[]'::jsonb))
    into v_t
  from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
  where tp.user_id = p_user;

  select count(*)::int into v_together from public.game_results r where v_uid = any (r.player_ids) and p_user = any (r.player_ids) and v_uid <> p_user;

  return jsonb_build_object(
    'user_id', p.user_id, 'name', p.name, 'avatar_path', p.avatar_path, 'since', p.created_at,
    'me', p_user = v_uid,
    'relation', case when p_user = v_uid then 'me' else private.relation(v_uid, p_user) end,
    'games_together', v_together,
    'all', v_all, 'stats', v_stats, 'by_game', v_by, 'dice', coalesce(v_dice, '{}'::jsonb),
    'streak', coalesce(v_streak, 0), 'streak_ids', coalesce(v_streak_ids, '[]'::jsonb),
    'recent', v_recent, 'tournaments', v_t);
end;
$$;

-- ---------- a player's games, for the lists behind badges and stats ----------
create or replace function public.player_games(p_user uuid, p_limit integer default 60)
returns table (id uuid, game text, room_name text, finished_at timestamptz, rank integer, score integer, players integer,
               winners text[], best_result integer, longest_chain integer, chains integer, cancels integer)
language sql stable security definer set search_path = '' as $$
  select g.id, g.game, g.room_name, g.finished_at, g.rk, g.score, g.n, g.winners, f.best_result, f.longest_chain, f.chains, f.cancels
  from private.pp_games(p_user) g cross join lateral private.dice_facts(g.game, g.results) f
  where (select auth.uid()) is not null and g.n >= 2
  order by g.finished_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
$$;

-- ---------- a scorecard for any game with 2 or more players ----------
-- Players of the game see everything, as before. Others see the scorecard without the room code.
create or replace function public.game_card(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'room_name', r.room_name, 'game', r.game, 'round', r.round, 'rules', r.rules,
    'players', r.players, 'player_ids', to_jsonb(r.player_ids), 'winner_names', to_jsonb(r.winner_names), 'top_score', r.top_score,
    'started_at', r.started_at, 'finished_at', r.finished_at,
    'room_code', case when (select auth.uid()) = any (r.player_ids) then r.room_code end,
    'match', (select jsonb_build_object('tournament_id', m.tournament_id, 'tournament', t.name, 'round', m.round, 'rounds', t.rounds)
              from public.tournament_matches m join public.tournaments t on t.id = m.tournament_id where m.room_id = r.room_id and r.room_id is not null limit 1))
  from public.game_results r
  where r.id = p_id and (select auth.uid()) is not null
    and (jsonb_array_length(r.players) >= 2 or (select auth.uid()) = any (r.player_ids));
$$;

-- ---------- a tournament summary anyone signed in can open, once it has started ----------
-- Members also get the code, so they can open the full tournament page.
create or replace function public.tournament_card(p_t uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; v_member boolean;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where id = p_t;
  if not found then return null; end if;
  v_member := exists (select 1 from public.tournament_players where tournament_id = p_t and user_id = v_uid);
  if t.status = 'registration' and not v_member then return null; end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status, 'rounds', t.rounds,
    'champion_id', t.champion_id, 'champion_name', t.champion_name, 'started_at', t.started_at, 'finished_at', t.finished_at,
    'member', v_member, 'code', case when v_member then t.code end,
    'players', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name', x.name, 'out_round', x.out_round) order by x.out_round desc nulls first, x.name)
                         from public.tournament_players x where x.tournament_id = p_t), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('round', m.round, 'slot', m.slot, 'p1_id', m.p1_id, 'p1_name', m.p1_name, 'p2_id', m.p2_id, 'p2_name', m.p2_name,
                           'p1_score', m.p1_score, 'p2_score', m.p2_score, 'winner_id', m.winner_id, 'status', m.status, 'walkover', m.walkover, 'replays', m.replays,
                           'game_id', (select g.id from public.game_results g where g.room_id = m.room_id and m.room_id is not null order by g.finished_at desc limit 1))
                         order by m.round, m.slot)
                         from public.tournament_matches m where m.tournament_id = p_t), '[]'::jsonb));
end;
$$;

-- ---------- privileges ----------
revoke all on function private.pp_games(uuid), private.dice_facts(text, jsonb) from public, anon, authenticated;
revoke all on function public.player_profile(uuid), public.player_games(uuid, integer), public.game_card(uuid), public.tournament_card(uuid) from public, anon;
grant execute on function public.player_profile(uuid), public.player_games(uuid, integer), public.game_card(uuid), public.tournament_card(uuid) to authenticated;

-- ===== 0012_double_six_chase.sql =====
-- 0012: Double six becomes a chase, like cricket. Run this once in the Supabase SQL editor, after 0001-0011.
--
-- 1. The first player rolls all their rolls and sets the target.
-- 2. Each later player chases the highest total so far. Their turn ends the moment their total passes it,
--    without rolling the rest. If they run out of rolls first, they haven't passed it.
-- 3. A tie at the top after everyone has played goes to a super over: each tied player gets one more roll
--    (a double six still rolls again, and three in a row still score 0). The super over is added to their
--    total, and it repeats until one player is ahead. So a game, and a tournament match, always has one winner.
--
-- The rules keep the key "results" (the number of rolls each), so saved games, tournaments and the
-- leaderboard filter work unchanged. Only the wording on screen says "rolls".
-- While a super over is on, game_rooms.state is {so: <number>, tied: [seats]} (plus chain while a double six chain is going).
-- A super over roll is saved in the player's results with "so": <number>.

create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int;
begin
  t := coalesce((p_rules ->> 'timer')::int, 15);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t);
  end if;
  if p_game = 'snakes' then
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- The score to pass for the player in p_seat: the highest total of the players who rolled before them
-- (in a super over, only the tied players who already rolled in it). Null for the first player.
create or replace function private.chase_target(p_room uuid, p_seat smallint, p_state jsonb)
returns integer language sql stable set search_path = '' as $$
  select max(p.score) from public.room_players p
  where p.room_id = p_room and p.seat < p_seat
    and (not (p_state ? 'so') or (p_state -> 'tied') @> to_jsonb(p.seat));
$$;

-- One roll for one player (the player tapped Roll, or their timer ran out).
create or replace function private.roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_dice int[]; v_chain jsonb; v_six boolean; v_outcome text; v_value int;
  v_results jsonb; v_target int; v_event bigint; v_so int; v_chase int; v_score int;
  v_passed boolean := false; v_end boolean := false; v_left int;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'double_six' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  v_target := (r.rules ->> 'results')::int;
  v_so := coalesce((r.state ->> 'so')::int, 0);
  v_chase := private.chase_target(p_room, p.seat, r.state);
  v_dice := array(select 1 + floor(random() * 6)::int from generate_series(1, (r.rules ->> 'dice')::int));
  v_chain := coalesce(r.state -> 'chain', '[]'::jsonb) || jsonb_build_array(to_jsonb(v_dice));
  v_six := (select bool_and(d = 6) from unnest(v_dice) d);
  v_results := coalesce(p.state -> 'results', '[]'::jsonb);
  v_score := p.score;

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
    update public.game_rooms set state = (r.state - 'chain') || jsonb_build_object('chain', v_chain), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules) where id = p_room;
  else
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'rolls', v_chain, 'value', v_value, 'cancelled', v_outcome = 'cancel')
      || case when v_so > 0 then jsonb_build_object('so', v_so) else '{}'::jsonb end);
    v_score := v_score + v_value;
    update public.room_players set state = jsonb_build_object('results', v_results), score = v_score
    where room_id = p_room and user_id = p_uid;
    update public.game_rooms set state = r.state - 'chain', updated_at = now(),
      turn_deadline = private.next_deadline(r.rules) where id = p_room;
    v_passed := v_chase is not null and v_score > v_chase;
    -- A super over is one roll. Otherwise the turn ends when the rolls run out or the target is passed.
    v_end := v_so > 0 or v_passed or jsonb_array_length(v_results) >= v_target;
  end if;

  v_left := case when v_so > 0 then case when v_end then 0 else 1 end
    else greatest(v_target - jsonb_array_length(v_results), 0) end;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', to_jsonb(v_dice), 'outcome', v_outcome, 'value', v_value, 'chain', v_chain,
    'done', jsonb_array_length(v_results), 'target', v_target, 'name', p.name, 'auto', p_auto,
    'chase', v_chase, 'score', v_score, 'passed', v_passed, 'left', v_left, 'so', v_so))
  returning id into v_event;

  if v_end then perform private.advance_turn(p_room); end if;

  return jsonb_build_object('id', v_event, 'dice', to_jsonb(v_dice), 'outcome', v_outcome,
    'value', v_value, 'chain', v_chain, 'done', jsonb_array_length(v_results), 'target', v_target,
    'auto', p_auto, 'seat', p.seat, 'name', p.name, 'user_id', p_uid,
    'chase', v_chase, 'score', v_score, 'passed', v_passed, 'left', v_left, 'so', v_so);
end;
$$;

-- The next player, or the end of the game. Snakes and ladders is the same as 0009.
-- In Double six, a tie at the top starts a super over for the tied players (one roll each),
-- and another one if they tie again.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  v_so := coalesce((r.state ->> 'so')::int, 0);

  select min(p.seat) into v_next from public.room_players p
  where p.room_id = p_room and p.seat > r.turn_seat
    and (v_so = 0 or (r.state -> 'tied') @> to_jsonb(p.seat));
  if v_next is not null then
    update public.game_rooms set turn_seat = v_next, updated_at = now(),
      state = case when v_so > 0 then jsonb_build_object('so', v_so, 'tied', r.state -> 'tied') else '{}'::jsonb end
    where id = p_room;
    return;
  end if;

  -- Everyone has rolled. Tied at the top? Super over.
  if r.game = 'double_six' then
    select max(score) into v_top from public.room_players where room_id = p_room;
    select jsonb_agg(seat order by seat), jsonb_agg(name order by seat), count(*) into v_tied, v_names, v_n
    from public.room_players where room_id = p_room and score = v_top;
    if v_n >= 2 then
      update public.game_rooms set updated_at = now(),
        turn_seat = (select min(seat) from public.room_players where room_id = p_room and score = v_top),
        state = jsonb_build_object('so', v_so + 1, 'tied', v_tied)
      where id = p_room;
      insert into public.room_events (room_id, round, kind, data)
      values (p_room, r.round, 'superover', jsonb_build_object('so', v_so + 1, 'score', v_top, 'seats', v_tied, 'names', v_names));
      return;
    end if;
  end if;

  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
  where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;

revoke all on function private.chase_target(uuid, smallint, jsonb) from public, anon, authenticated;

-- ===== 0013_rewards.sql =====
-- 0013: Coins, daily reward and streaks, daily challenges, dice skins, board themes, profile frames and titles,
-- head-to-head records and quick rematch. Run this once in the Supabase SQL editor, after 0001-0012.
--
-- Coins are not real money. They are earned by playing and spent on looks:
--   * every game with 2 or more players pays 10 coins, and a win 15 more;
--   * the daily reward pays coins every day you claim it, with a bigger bonus on day 7 of a streak;
--   * each day has 3 challenges ("Hit 2 double sixes today") that pay XP and coins when done.
-- Everything is worked out here on the server, so nobody can give themselves coins, XP or an item.
-- "Today" is the date in Pakistan (Asia/Karachi). Change private.today() to use another time zone.

-- ---------- tables ----------
create table if not exists public.player_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  coins integer not null default 0 check (coins >= 0),
  bonus_xp integer not null default 0,          -- XP from the daily reward and challenges, on top of games
  streak integer not null default 0,            -- days in a row the daily reward was claimed
  best_streak integer not null default 0,
  last_claim date,
  owned text[] not null default '{}',           -- items bought with coins
  dice text not null default 'classic',
  theme text not null default 'classic',
  frame text not null default 'none',
  title text not null default 'none',
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_challenges (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  cid text not null,
  progress integer not null default 0,
  goal integer not null,
  done_at timestamptz,
  primary key (user_id, day, cid)
);

alter table public.player_progress enable row level security;
alter table public.daily_challenges enable row level security;
drop policy if exists "Players can see their own progress" on public.player_progress;
create policy "Players can see their own progress" on public.player_progress
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Players can see their own challenges" on public.daily_challenges;
create policy "Players can see their own challenges" on public.daily_challenges
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.player_progress, public.daily_challenges from anon;
revoke insert, update, delete, truncate on public.player_progress, public.daily_challenges from authenticated;

-- ---------- helpers ----------
create or replace function private.today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Karachi')::date;
$$;

create or replace function private.ensure_progress(p_user uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.player_progress (user_id) values (p_user) on conflict (user_id) do nothing;
$$;

-- Games and wins. "all" counts every game (this is what XP and levels have always used);
-- "vs" counts only games with 2 or more players (what badges use).
create or replace function private.game_counts(p_user uuid)
returns table (games int, wins int, games_vs int, wins_vs int)
language sql stable security definer set search_path = '' as $$
  select count(*)::int,
         (count(*) filter (where x.rk = 1))::int,
         (count(*) filter (where x.n >= 2))::int,
         (count(*) filter (where x.n >= 2 and x.rk = 1))::int
  from (
    select jsonb_array_length(r.players) as n,
           (select (e ->> 'rank')::int from jsonb_array_elements(r.players) e where e ->> 'user_id' = p_user::text limit 1) as rk
    from public.game_results r where p_user = any (r.player_ids)
  ) x;
$$;

-- XP: 20 for each game, 30 more for each win (as before), plus bonus XP. Every 100 XP is a level.
create or replace function private.xp_of(p_user uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select c.games * 20 + c.wins * 30 + coalesce((select bonus_xp from public.player_progress where user_id = p_user), 0)
  from private.game_counts(p_user) c;
$$;

-- The shop. kind: dice, theme, frame or title. price: coins to buy it (null = can't be bought).
-- lvl: unlocked free at this level (null = no). need: unlocked free by an achievement (null = no).
create or replace function private.shop_items()
returns table (id text, kind text, price int, lvl int, need text)
language sql immutable set search_path = '' as $$
  values
    ('classic',   'dice',  0,    null::int, null::text),
    ('ruby',      'dice',  150,  null, null),
    ('ocean',     'dice',  150,  null, null),
    ('marble',    'dice',  200,  null, null),
    ('midnight',  'dice',  250,  null, null),
    ('neon',      'dice',  300,  null, null),
    ('gold',      'dice',  600,  10,   null),
    ('classic',   'theme', 0,    null, null),
    ('emerald',   'theme', 100,  null, null),
    ('ocean',     'theme', 100,  null, null),
    ('midnight',  'theme', 200,  null, null),
    ('royal',     'theme', 250,  null, null),
    ('wood',      'theme', 300,  5,    null),
    ('none',      'frame', 0,    null, null),
    ('silver',    'frame', 150,  3,    null),
    ('neon',      'frame', 300,  null, null),
    ('gold',      'frame', 500,  10,   null),
    ('fire',      'frame', null, null, 'w10'),
    ('loyal',     'frame', null, null, 'loyal'),
    ('champion',  'frame', null, null, 'champ'),
    ('none',      'title', 0,    null, null),
    ('rookie',    'title', 0,    null, null),
    ('regular',   'title', null, null, 'g25'),
    ('veteran',   'title', null, null, 'g100'),
    ('winner',    'title', null, null, 'w10'),
    ('royalty',   'title', null, null, 'w50'),
    ('loyal',     'title', null, null, 'loyal'),
    ('finalist',  'title', null, null, 'final'),
    ('champion',  'title', null, null, 'champ'),
    ('roller',    'title', 400,  null, null);
$$;

-- Has the player earned this achievement?
create or replace function private.has_need(p_user uuid, p_need text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  if p_need is null then return false; end if;
  select * into c from private.game_counts(p_user);
  return case p_need
    when 'w10' then c.wins_vs >= 10
    when 'w50' then c.wins_vs >= 50
    when 'g25' then c.games_vs >= 25
    when 'g100' then c.games_vs >= 100
    when 'loyal' then coalesce((select best_streak from public.player_progress where user_id = p_user), 0) >= 7
    when 'champ' then exists (select 1 from public.tournaments t where t.champion_id = p_user and t.status = 'finished')
    when 'final' then exists (select 1 from public.tournaments t where t.status = 'finished' and t.champion_id = p_user)
                   or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                              where tp.user_id = p_user and t.status = 'finished' and tp.out_round = t.rounds)
    else false end;
end;
$$;

create or replace function private.item_unlocked(p_user uuid, p_kind text, p_id text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare i record; v_owned text[];
begin
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then return false; end if;
  if i.price = 0 then return true; end if;
  select owned into v_owned from public.player_progress where user_id = p_user;
  if (p_kind || ':' || p_id) = any (coalesce(v_owned, '{}')) then return true; end if;
  if i.lvl is not null and 1 + private.xp_of(p_user) / 100 >= i.lvl then return true; end if;
  return private.has_need(p_user, i.need);
end;
$$;

-- Today's 3 challenges. The same 3 for everyone, and a new 3 each day.
create or replace function private.challenges_for(p_day date)
returns table (cid text, goal int, xp int, coins int)
language sql immutable set search_path = '' as $$
  select c.cid, c.goal, c.xp, c.coins from (values
    ('play3', 3, 40, 20), ('win2', 2, 60, 30), ('dsix2', 2, 50, 25), ('lastroll', 1, 80, 40),
    ('chain1', 1, 50, 25), ('score20', 1, 50, 25), ('ladders3', 3, 40, 20), ('snakewin', 1, 60, 30)
  ) c(cid, goal, xp, coins)
  order by md5(p_day::text || c.cid) limit 3;
$$;

-- How much one finished game moves one challenge for one player (x is the player's entry in g.players).
create or replace function private.challenge_step(p_cid text, g public.game_results, x jsonb)
returns integer language plpgsql stable set search_path = '' as $$
declare v_rk int := (x ->> 'rank')::int; v_rs jsonb := coalesce(x -> 'results', '[]'::jsonb); v_n int;
begin
  if p_cid = 'play3' then return 1; end if;
  if p_cid = 'win2' then return (v_rk = 1)::int; end if;
  if g.game = 'double_six' then
    if p_cid = 'dsix2' then   -- a double six (or a six with 1 die) anywhere in a roll, chains included
      select count(*) into v_n from jsonb_array_elements(v_rs) r, jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
      where not exists (select 1 from jsonb_array_elements_text(t) v where v::int <> 6);
      return v_n;
    end if;
    if p_cid = 'chain1' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r
      where jsonb_array_length(coalesce(r -> 'rolls', '[]'::jsonb)) >= 2 and not coalesce((r ->> 'cancelled')::boolean, false);
      return v_n;
    end if;
    if p_cid = 'score20' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r
      where coalesce((r ->> 'value')::int, 0) >= 20 and not coalesce((r ->> 'cancelled')::boolean, false);
      return least(v_n, 1);
    end if;
    if p_cid = 'lastroll' then  -- won a chase on the very last of your rolls (not the player who set the target)
      if v_rk <> 1 or (x ->> 'seat')::int = (select min((e ->> 'seat')::int) from jsonb_array_elements(g.players) e) then return 0; end if;
      select count(*) into v_n from jsonb_array_elements(v_rs) r where not r ? 'so';
      return (v_n = coalesce((g.rules ->> 'results')::int, 0) and not exists (select 1 from jsonb_array_elements(v_rs) r where r ? 'so'))::int;
    end if;
  end if;
  if g.game = 'snakes' then
    if p_cid = 'ladders3' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r where r ->> 'via' = 'ladder';
      return v_n;
    end if;
    if p_cid = 'snakewin' then return (v_rk = 1)::int; end if;
  end if;
  return 0;
end;
$$;

-- Every saved game with 2 or more players pays coins and moves today's challenges.
create or replace function private.reward_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    update public.player_progress
    set coins = coins + 10 + case when (x ->> 'rank')::int = 1 then 15 else 0 end, updated_at = now()
    where user_id = v_uid;
    for c in select * from private.challenges_for(v_day) loop
      v_step := private.challenge_step(c.cid, new, x);
      if v_step > 0 then
        insert into public.daily_challenges as d (user_id, day, cid, progress, goal)
        values (v_uid, v_day, c.cid, least(v_step, c.goal), c.goal)
        on conflict (user_id, day, cid) do update set progress = least(d.goal, d.progress + v_step)
        returning progress, done_at into v_prog, v_done;
        if v_prog >= c.goal and v_done is null then
          update public.daily_challenges set done_at = now() where user_id = v_uid and day = v_day and cid = c.cid;
          update public.player_progress set bonus_xp = bonus_xp + c.xp, coins = coins + c.coins, updated_at = now()
          where user_id = v_uid;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;

drop trigger if exists game_results_reward on public.game_results;
create trigger game_results_reward after insert on public.game_results
  for each row execute function private.reward_game();

-- ---------- what the app calls ----------
-- Everything the menu, the daily reward, challenges and the locker need, in one call.
create or replace function public.my_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_xp int; v_today date := private.today();
  v_streak int; v_next int; c record; v_ch jsonb; v_unl jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid;
  v_xp := private.xp_of(v_uid);
  -- A streak survives only if yesterday (or today) was claimed.
  v_streak := case when p.last_claim >= v_today - 1 then p.streak else 0 end;
  v_next := case when p.last_claim = v_today then null else (v_streak % 7) + 1 end;
  select coalesce(jsonb_agg(jsonb_build_object('id', c2.cid, 'goal', c2.goal, 'xp', c2.xp, 'coins', c2.coins,
      'progress', coalesce(d.progress, 0), 'done', d.done_at is not null)), '[]'::jsonb)
    into v_ch
  from private.challenges_for(v_today) c2
  left join public.daily_challenges d on d.user_id = v_uid and d.day = v_today and d.cid = c2.cid;
  select coalesce(jsonb_agg(s.kind || ':' || s.id), '[]'::jsonb) into v_unl
  from private.shop_items() s where private.item_unlocked(v_uid, s.kind, s.id);
  return jsonb_build_object('coins', p.coins, 'xp', v_xp, 'level', 1 + v_xp / 100, 'into', v_xp % 100,
    'streak', v_streak, 'best_streak', p.best_streak, 'claimed_today', p.last_claim = v_today, 'next_day', v_next,
    'challenges', v_ch, 'unlocked', v_unl,
    'equipped', jsonb_build_object('dice', p.dice, 'theme', p.theme, 'frame', p.frame, 'title', p.title),
    'today', v_today);
end;
$$;

-- The daily reward. Day 1 to 6 pay a few more coins each day, day 7 pays a big bonus, then it starts again.
create or replace function public.claim_daily()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_today date := private.today();
  v_streak int; v_day int; v_coins int; v_xp int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.last_claim = v_today then raise exception 'You already claimed today''s reward. Come back tomorrow!'; end if;
  v_streak := case when p.last_claim = v_today - 1 then p.streak + 1 else 1 end;
  v_day := ((v_streak - 1) % 7) + 1;
  v_coins := (array[20, 25, 30, 35, 40, 50, 150])[v_day];
  v_xp := case when v_day = 7 then 100 else 10 end;
  update public.player_progress
  set coins = coins + v_coins, bonus_xp = bonus_xp + v_xp, streak = v_streak, best_streak = greatest(best_streak, v_streak),
      last_claim = v_today, updated_at = now()
  where user_id = v_uid;
  return jsonb_build_object('day', v_day, 'coins', v_coins, 'xp', v_xp, 'streak', v_streak);
end;
$$;

-- Buy an item with coins.
create or replace function public.shop_buy(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); i record; v_coins int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then raise exception 'That item isn''t in the shop'; end if;
  if i.price is null then raise exception 'This one can''t be bought. Earn it instead!'; end if;
  perform private.ensure_progress(v_uid);
  if private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You already have this'; end if;
  select coins into v_coins from public.player_progress where user_id = v_uid for update;
  if v_coins < i.price then raise exception 'You need % more coins', i.price - v_coins; end if;
  update public.player_progress set coins = coins - i.price, owned = array_append(owned, p_kind || ':' || p_id), updated_at = now()
  where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Use an item you have (dice skin, board theme, frame or title).
create or replace function public.shop_equip(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('dice', 'theme', 'frame', 'title') then raise exception 'Unknown item'; end if;
  perform private.ensure_progress(v_uid);
  if not private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You haven''t unlocked this yet'; end if;
  update public.player_progress set
    dice = case when p_kind = 'dice' then p_id else dice end,
    theme = case when p_kind = 'theme' then p_id else theme end,
    frame = case when p_kind = 'frame' then p_id else frame end,
    title = case when p_kind = 'title' then p_id else title end,
    updated_at = now()
  where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Frames, titles and dice skins of other players, to show next to their names and when they roll.
create or replace function public.profile_cosmetics(p_ids uuid[])
returns table (user_id uuid, frame text, title text, dice text, champs int, level int)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.frame, p.title, p.dice,
    (select count(*)::int from public.tournaments t where t.champion_id = p.user_id and t.status = 'finished'),
    1 + private.xp_of(p.user_id) / 100
  from public.player_progress p
  where (select auth.uid()) is not null and p.user_id = any (p_ids[1:300]);
$$;

-- You against another player: games you both played (2 or more players), and who finished ahead.
create or replace function public.head_to_head(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with g as (
    select (select (e ->> 'rank')::int from jsonb_array_elements(r.players) e where e ->> 'user_id' = (select auth.uid())::text limit 1) as mine,
           (select (e ->> 'rank')::int from jsonb_array_elements(r.players) e where e ->> 'user_id' = p_user::text limit 1) as theirs
    from public.game_results r
    where (select auth.uid()) is not null and (select auth.uid()) <> p_user
      and (select auth.uid()) = any (r.player_ids) and p_user = any (r.player_ids) and jsonb_array_length(r.players) >= 2
  )
  select jsonb_build_object('games', count(*), 'me', count(*) filter (where mine < theirs),
    'them', count(*) filter (where theirs < mine), 'level', count(*) filter (where mine = theirs)) from g;
$$;

-- Quick rematch. In a casual room, after a game: the host's tap starts the next game straight away.
-- Anyone else's tap asks for one; it starts by itself once every player in the room has asked.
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
  if r.host_id <> v_uid and exists (select 1 from public.room_players where room_id = p_room and not v_want ? user_id::text) then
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

-- ---------- privileges ----------
revoke all on function private.today(), private.ensure_progress(uuid), private.game_counts(uuid), private.xp_of(uuid),
  private.shop_items(), private.has_need(uuid, text), private.item_unlocked(uuid, text, text), private.challenges_for(date),
  private.challenge_step(text, public.game_results, jsonb), private.reward_game() from public, anon, authenticated;
revoke all on function public.my_progress(), public.claim_daily(), public.shop_buy(text, text), public.shop_equip(text, text),
  public.profile_cosmetics(uuid[]), public.head_to_head(uuid), public.room_rematch(uuid) from public, anon;
grant execute on function public.my_progress(), public.claim_daily(), public.shop_buy(text, text), public.shop_equip(text, text),
  public.profile_cosmetics(uuid[]), public.head_to_head(uuid), public.room_rematch(uuid) to authenticated;

-- ===== 0014_ranked_seasons.sql =====
-- 0014: Quick match with random players, ranked mode with tiers (Bronze, Silver, Gold, Diamond)
-- and monthly seasons with a fresh leaderboard and badges for the top 3. Run this once in the
-- Supabase SQL editor, after 0001-0013.

-- ---------- what kind of room it is ----------
-- casual: made by a player and shared by link (all rooms so far). quick and ranked: made by quick match.
alter table public.game_rooms add column if not exists kind text not null default 'casual';
alter table public.game_rooms drop constraint if exists game_rooms_kind_check;
alter table public.game_rooms add constraint game_rooms_kind_check check (kind in ('casual', 'quick', 'ranked'));
create index if not exists game_rooms_open_quick_idx on public.game_rooms (kind, game, created_at) where status = 'lobby' and kind <> 'casual';

-- ---------- ranked points, one row per player per season (a month, Pakistan time) ----------
create table if not exists public.rank_points (
  season text not null check (season ~ '^\d{4}-\d{2}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Player',
  points integer not null default 0 check (points >= 0),
  games integer not null default 0,
  wins integer not null default 0,
  best integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (season, user_id)
);
create index if not exists rank_points_board_idx on public.rank_points (season, points desc, wins desc);

-- The top 3 of every finished season, kept for good.
create table if not exists public.season_awards (
  season text not null,
  place smallint not null check (place between 1 and 3),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  points integer not null,
  primary key (season, place)
);

alter table public.rank_points enable row level security;
alter table public.season_awards enable row level security;
drop policy if exists "Signed-in players can see ranked points" on public.rank_points;
create policy "Signed-in players can see ranked points" on public.rank_points for select to authenticated using (true);
drop policy if exists "Signed-in players can see season awards" on public.season_awards;
create policy "Signed-in players can see season awards" on public.season_awards for select to authenticated using (true);

-- ---------- helpers ----------
create or replace function private.season_now()
returns text language sql stable set search_path = '' as $$
  select to_char(private.today(), 'YYYY-MM');
$$;

create or replace function private.tier_of(p_points int)
returns text language sql immutable set search_path = '' as $$
  select case when p_points >= 1200 then 'diamond' when p_points >= 700 then 'gold' when p_points >= 300 then 'silver' else 'bronze' end;
$$;

-- When a season is over, its top 3 get their badges. Runs whenever someone opens ranked.
create or replace function private.close_seasons()
returns void language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  for s in select distinct season from public.rank_points
           where season < private.season_now() and season not in (select season from public.season_awards)
  loop
    insert into public.season_awards (season, place, user_id, name, points)
    select s, rn, user_id, name, points from (
      select user_id, name, points, row_number() over (order by points desc, wins desc, games desc, updated_at) as rn
      from public.rank_points where season = s and games > 0
    ) x where rn <= 3
    on conflict do nothing;
  end loop;
end;
$$;

-- ---------- quick match ----------
-- Joins the oldest open quick (or ranked) room for this game that someone made in the last 3 minutes,
-- and starts the game straight away. With nobody waiting, it opens one and waits there. Returns the room code.
-- To stop waiting, leave the room (room_leave); the room goes away because you made it.
create or replace function public.quick_match(p_game text, p_ranked boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes') then raise exception 'Unknown game'; end if;
  -- Already waiting? Go back to that room.
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  -- Old waiting rooms nobody joined go away.
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.created_at > now() - interval '3 minutes'
    and g.host_id <> v_uid and (select count(*) from public.room_players p where p.room_id = g.id) < g.max_players
  order by g.created_at limit 1 for update skip locked;
  if found then
    insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(),
      (select coalesce(max(seat) + 1, 0) from public.room_players where room_id = r.id));
    insert into public.room_events (room_id, user_id, round, kind) values (r.id, v_uid, r.round, 'join');
    update public.room_players set score = 0, state = '{}'::jsonb where room_id = r.id;
    update public.game_rooms set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = r.id)
    where id = r.id;
    insert into public.room_events (room_id, round, kind) values (r.id, r.round + 1, 'start');
    return r.code;
  end if;
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind)
  values (v_code, p_game, case when p_ranked then 'Ranked match' else 'Quick match' end, v_uid,
          private.clean_rules(p_game, '{}'::jsonb), 2, v_kind)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

-- How many players are waiting for each kind of quick match right now (shown on the quick match screen).
create or replace function public.quick_waiting()
returns table (game text, kind text, waiting int)
language sql stable security definer set search_path = '' as $$
  select g.game, g.kind, count(*)::int from public.game_rooms g
  where (select auth.uid()) is not null and g.kind in ('quick', 'ranked') and g.status = 'lobby'
    and g.created_at > now() - interval '3 minutes' and g.host_id <> (select auth.uid())
  group by g.game, g.kind;
$$;

-- ---------- ranked points after each ranked game ----------
-- A win gives 25 points, a loss takes 15 (never below 0), a tie gives 5 each.
-- Against the same player, only the first 5 ranked games each day count, so friends can't trade points.
create or replace function private.rank_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_season text := private.season_now(); e jsonb; v_top int; v_n int; v_delta int; v_pair int;
begin
  if new.room_id is null then return new; end if;
  select kind into v_kind from public.game_rooms where id = new.room_id;
  if v_kind is distinct from 'ranked' or jsonb_array_length(new.players) <> 2 then return new; end if;
  select count(*) into v_pair from public.game_results r
  where r.id <> new.id and r.player_ids @> new.player_ids and r.player_ids <@ new.player_ids
    and r.room_id in (select id from public.game_rooms where kind = 'ranked')
    and (r.finished_at at time zone 'Asia/Karachi')::date = private.today();
  if v_pair >= 5 then return new; end if;
  select min((x ->> 'rank')::int), count(*) filter (where (x ->> 'rank')::int = 1) into v_top, v_n from jsonb_array_elements(new.players) x;
  for e in select * from jsonb_array_elements(new.players) loop
    v_delta := case when v_n > 1 then 5 when (e ->> 'rank')::int = 1 then 25 else -15 end;
    insert into public.rank_points as rp (season, user_id, name, points, games, wins, best)
    values (v_season, (e ->> 'user_id')::uuid, e ->> 'name', greatest(v_delta, 0), 1,
            case when v_n = 1 and (e ->> 'rank')::int = 1 then 1 else 0 end, greatest(v_delta, 0))
    on conflict (season, user_id) do update set
      name = excluded.name, points = greatest(rp.points + v_delta, 0), games = rp.games + 1, wins = rp.wins + excluded.wins,
      best = greatest(rp.best, greatest(rp.points + v_delta, 0)), updated_at = now();
  end loop;
  return new;
end;
$$;

drop trigger if exists rank_game on public.game_results;
create trigger rank_game after insert on public.game_results for each row execute function private.rank_game();

-- ---------- what the app reads ----------
-- Your season: points, tier, place, the points to the next tier, days left, and your season badges.
create or replace function public.my_ranked()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_season text := private.season_now(); rp public.rank_points; v_place int; v_end date;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  select * into rp from public.rank_points where season = v_season and user_id = v_uid;
  if found and rp.games > 0 then
    select count(*) + 1 into v_place from public.rank_points
    where season = v_season and games > 0 and (points > rp.points or (points = rp.points and wins > rp.wins));
  end if;
  v_end := (date_trunc('month', private.today()) + interval '1 month')::date;
  return jsonb_build_object(
    'season', v_season, 'days_left', v_end - private.today(),
    'points', coalesce(rp.points, 0), 'games', coalesce(rp.games, 0), 'wins', coalesce(rp.wins, 0), 'best', coalesce(rp.best, 0),
    'tier', private.tier_of(coalesce(rp.points, 0)), 'place', v_place,
    'players', (select count(*) from public.rank_points where season = v_season and games > 0),
    'awards', coalesce((select jsonb_agg(jsonb_build_object('season', season, 'place', place) order by season desc)
                        from public.season_awards where user_id = v_uid), '[]'::jsonb));
end;
$$;

-- A season's leaderboard: the top 50, plus you if you're further down.
create or replace function public.season_board(p_season text default null)
returns table (place int, user_id uuid, name text, points int, tier text, games int, wins int, is_me boolean)
language plpgsql security definer set search_path = '' as $$
declare v_s text := coalesce(p_season, private.season_now());
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  return query
  with b as (
    select (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as pl,
      r.user_id as uid, r.name as nm, r.points as pts, r.games as gs, r.wins as ws
    from public.rank_points r where r.season = v_s and r.games > 0
  )
  select b.pl, b.uid, b.nm, b.pts, private.tier_of(b.pts), b.gs, b.ws, b.uid = (select auth.uid())
  from b where b.pl <= 50 or b.uid = (select auth.uid()) order by b.pl;
end;
$$;

-- Frames and titles, now with each player's ranked tier this season and their season badges.
drop function if exists public.profile_cosmetics(uuid[]);
create or replace function public.profile_cosmetics(p_ids uuid[])
returns table (user_id uuid, frame text, title text, dice text, champs int, level int, tier text, medals jsonb)
language sql stable security definer set search_path = '' as $$
  select u.id, coalesce(p.frame, 'none'), coalesce(p.title, 'none'), coalesce(p.dice, 'classic'),
    (select count(*)::int from public.tournaments t where t.champion_id = u.id and t.status = 'finished'),
    1 + private.xp_of(u.id) / 100,
    (select private.tier_of(r.points) from public.rank_points r where r.user_id = u.id and r.season = private.season_now() and r.games > 0),
    coalesce((select jsonb_agg(jsonb_build_object('season', a.season, 'place', a.place) order by a.season desc)
              from public.season_awards a where a.user_id = u.id), '[]'::jsonb)
  from unnest(p_ids[1:300]) as u(id)
  left join public.player_progress p on p.user_id = u.id
  where (select auth.uid()) is not null
    and (p.user_id is not null or exists (select 1 from public.rank_points r where r.user_id = u.id)
         or exists (select 1 from public.season_awards a where a.user_id = u.id));
$$;

revoke all on function private.season_now(), private.tier_of(int), private.close_seasons(), private.rank_game() from public, anon, authenticated;
revoke all on function public.quick_match(text, boolean), public.quick_waiting(), public.my_ranked(), public.season_board(text),
  public.profile_cosmetics(uuid[]) from public, anon;
grant execute on function public.quick_match(text, boolean), public.quick_waiting(), public.my_ranked(), public.season_board(text),
  public.profile_cosmetics(uuid[]) to authenticated;

-- ===== 0015_chat_voice.sql =====
-- 0015: Chat, quick emotes and stickers in rooms and matches, and the relay (TURN) settings for
-- live voice chat. Run this once in the Supabase SQL editor, after 0001-0014.
--
-- Voice itself goes phone to phone (WebRTC); the room's live channel only carries the set-up messages.
-- When two phones can't reach each other directly (common on mobile data), the audio goes through a
-- relay server. Put your relay's address and shared secret in private.voice_config (see docs/voice-relay.md).
-- The secret never reaches the app: public.voice_ice() hands out passwords that expire after a few hours.

create extension if not exists pgcrypto with schema extensions;

-- ---------- chat ----------
create table if not exists public.room_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('text', 'emote', 'sticker')),
  body text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists room_messages_room_idx on public.room_messages (room_id, id desc);
create index if not exists room_messages_user_idx on public.room_messages (user_id, created_at desc);

alter table public.room_messages enable row level security;
drop policy if exists "Players and watchers can read the room chat" on public.room_messages;
create policy "Players and watchers can read the room chat" on public.room_messages
  for select to authenticated using ((select private.is_room_member(room_id)) or private.can_watch_room(room_id));

-- Send a chat line, an emote or a sticker. Players can always talk; tournament members watching a
-- match can too. At most 8 messages in 10 seconds, so nobody floods the room.
create or replace function public.room_say(p_room uuid, p_kind text, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text; v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
  if v_name is null then
    if not private.can_watch_room(p_room) then raise exception 'Join the room to chat'; end if;
    v_name := private.player_name();
  end if;
  if p_kind = 'emote' and v_body not in ('😂', '🔥', '👏', '😮', '😡', '🎉', '😭', '🙏') then raise exception 'Unknown emote'; end if;
  if p_kind = 'sticker' and v_body not in ('gg', 'lucky', 'toogood', 'nexttime', 'haha', 'ouch', 'hurry', 'wow') then raise exception 'Unknown sticker'; end if;
  if p_kind not in ('text', 'emote', 'sticker') then raise exception 'Unknown message kind'; end if;
  if v_body = '' then raise exception 'Type a message first'; end if;
  if char_length(v_body) > 200 then raise exception 'Keep it under 200 characters'; end if;
  if (select count(*) from public.room_messages where user_id = v_uid and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'Slow down a little';
  end if;
  insert into public.room_messages (room_id, user_id, name, kind, body) values (p_room, v_uid, v_name, p_kind, v_body) returning id into v_id;
  return v_id;
end;
$$;

-- Old chat goes away after a week.
create or replace function private.trim_chat()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if random() < 0.02 then delete from public.room_messages where created_at < now() - interval '7 days'; end if;
  return new;
end;
$$;
drop trigger if exists trim_chat on public.room_messages;
create trigger trim_chat after insert on public.room_messages for each row execute function private.trim_chat();

do $$ begin
  alter publication supabase_realtime add table public.room_messages;
exception when duplicate_object then null; end $$;

-- ---------- voice relay settings ----------
-- One row, filled in by you after the relay server is running, for example:
--   insert into private.voice_config (id, turn_urls, secret)
--   values (1, array['turn:turn.example.com:3478?transport=udp', 'turn:turn.example.com:3478?transport=tcp', 'turns:turn.example.com:5349?transport=tcp'], 'the-same-secret-as-static-auth-secret')
--   on conflict (id) do update set turn_urls = excluded.turn_urls, secret = excluded.secret;
create table if not exists private.voice_config (
  id int primary key default 1 check (id = 1),
  turn_urls text[] not null default '{}',
  secret text not null,
  stun_urls text[] not null default array['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']
);
revoke all on private.voice_config from public, anon, authenticated;

-- The servers a phone uses to connect voice. With a relay set up, it gets a user name and password that
-- work for 6 hours, made the way coturn expects with use-auth-secret (an HMAC of the user name).
create or replace function public.voice_ice()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c private.voice_config; v_user text; v_pass text; v_out jsonb;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into c from private.voice_config where id = 1;
  if not found then
    return jsonb_build_array(jsonb_build_object('urls', jsonb_build_array('stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302')));
  end if;
  v_out := jsonb_build_array(jsonb_build_object('urls', to_jsonb(c.stun_urls)));
  if array_length(c.turn_urls, 1) > 0 then
    v_user := (extract(epoch from now())::bigint + 6 * 3600)::text || ':' || (select auth.uid())::text;
    v_pass := encode(extensions.hmac(v_user, c.secret, 'sha1'), 'base64');
    v_out := v_out || jsonb_build_array(jsonb_build_object('urls', to_jsonb(c.turn_urls), 'username', v_user, 'credential', v_pass));
  end if;
  return v_out;
end;
$$;

revoke all on function private.trim_chat() from public, anon, authenticated;
revoke all on function public.room_say(uuid, text, text), public.voice_ice() from public, anon;
grant execute on function public.room_say(uuid, text, text), public.voice_ice() to authenticated;

-- ===== 0016_clubs_leagues.sql =====
-- Clubs and new tournament formats.
-- Clubs: make one or join one with a code (one club each, up to 30 members). Members' games earn
-- the club points every month (3 for a win, 1 for playing), and clubs are ranked on a monthly board.
-- Formats: knockout (as before), round robin (everyone plays everyone once), league (home and away)
-- and club vs club (every player of one club meets every player of the other).
-- In the new formats a tie is a draw, a win is worth 3 points and a draw 1, and the table decides the champion.

-- ---------- clubs ----------
create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  name text not null check (char_length(name) between 2 and 24),
  tag text not null unique check (tag ~ '^[A-Z0-9]{2,4}$'),
  emblem text not null default 'shield' check (emblem in ('shield', 'crown', 'star', 'fire', 'bolt', 'rocket', 'lion', 'eagle')),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index clubs_owner_idx on public.clubs (owner_id);

create table public.club_members (
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

-- Points each member earned for the club in a month ('YYYY-MM', Pakistan time).
create table public.club_points (
  month text not null,
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  points integer not null default 0,
  games integer not null default 0,
  wins integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (month, club_id, user_id)
);
create index club_points_club_idx on public.club_points (club_id, month);
create index club_points_user_idx on public.club_points (user_id);

-- Everything goes through the functions below.
alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.club_points enable row level security;
revoke all on public.clubs, public.club_members, public.club_points from anon, authenticated;

-- ---------- tournament formats ----------
alter table public.tournaments
  add column format text not null default 'knockout' check (format in ('knockout', 'round_robin', 'league', 'clubs')),
  add column club_a uuid references public.clubs(id) on delete set null,
  add column club_b uuid references public.clubs(id) on delete set null,
  add column club_a_name text,
  add column club_b_name text,
  add column winner_club uuid references public.clubs(id) on delete set null;
create index tournaments_club_a_idx on public.tournaments (club_a);
create index tournaments_club_b_idx on public.tournaments (club_b);
create index tournaments_winner_club_idx on public.tournaments (winner_club);
alter table public.tournament_players add column club_id uuid references public.clubs(id) on delete set null;
create index tournament_players_club_idx on public.tournament_players (club_id);

-- ---------- helpers ----------
create or replace function private.my_club_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select club_id from public.club_members where user_id = (select auth.uid());
$$;

create or replace function private.club_label(p_club uuid)
returns text language sql stable security definer set search_path = '' as $$
  select name || ' [' || tag || ']' from public.clubs where id = p_club;
$$;

-- Codes are unique across rooms, tournaments and clubs, so one join box can open any of them.
create or replace function private.new_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v text;
begin
  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') into v from generate_series(1, 6);
    exit when not exists (select 1 from public.game_rooms where code = v) and not exists (select 1 from public.tournaments where code = v)
      and not exists (select 1 from public.clubs where code = v);
  end loop;
  return v;
end;
$$;

create or replace function private.max_for(p_format text)
returns int language sql immutable set search_path = '' as $$
  select case p_format when 'knockout' then 32 when 'clubs' then 12 else 12 end;
$$;

create or replace function private.stage_label(p_format text, p_rounds int, p_round int)
returns text language sql immutable set search_path = '' as $$
  select case when coalesce(p_format, 'knockout') = 'knockout' then private.stage_name(p_rounds, p_round) else 'Matchday ' || p_round end;
$$;

-- Members' games earn club points: 3 for a win, 1 for playing. Only games with at least two players count,
-- a game where everyone is in the same club earns nothing, and each player counts at most 20 games a day.
create or replace function private.club_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare e jsonb; v_club uuid; v_month text := to_char(private.today(), 'YYYY-MM'); v_top int; v_n int; v_win boolean; v_today int;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  if (select count(distinct coalesce(m.club_id::text, x ->> 'user_id'))
      from jsonb_array_elements(new.players) x left join public.club_members m on m.user_id = (x ->> 'user_id')::uuid) < 2 then
    return new;
  end if;
  select min((x ->> 'rank')::int), count(*) filter (where (x ->> 'rank')::int = 1) into v_top, v_n from jsonb_array_elements(new.players) x;
  for e in select * from jsonb_array_elements(new.players) loop
    select club_id into v_club from public.club_members where user_id = (e ->> 'user_id')::uuid;
    continue when v_club is null;
    select count(*) into v_today from public.game_results r
    where r.player_ids @> array[(e ->> 'user_id')::uuid] and (r.finished_at at time zone 'Asia/Karachi')::date = private.today();
    continue when v_today > 20;
    v_win := (e ->> 'rank')::int = 1 and v_n = 1;
    insert into public.club_points as cp (month, club_id, user_id, points, games, wins)
    values (v_month, v_club, (e ->> 'user_id')::uuid, case when v_win then 3 else 1 end, 1, case when v_win then 1 else 0 end)
    on conflict (month, club_id, user_id) do update set points = cp.points + excluded.points, games = cp.games + 1,
      wins = cp.wins + excluded.wins, updated_at = now();
  end loop;
  return new;
end;
$$;
drop trigger if exists club_game on public.game_results;
create trigger club_game after insert on public.game_results for each row execute function private.club_game();

-- ---------- club functions ----------
create or replace function public.club_create(p_name text, p_tag text, p_emblem text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_code text; v_id uuid; v_tag text := upper(trim(coalesce(p_tag, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.club_members where user_id = v_uid) then raise exception 'You are already in a club. Leave it first.'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Give the club a name of at least 2 letters'; end if;
  if v_tag !~ '^[A-Z0-9]{2,4}$' then raise exception 'The tag is 2 to 4 letters or numbers'; end if;
  if exists (select 1 from public.clubs where tag = v_tag) then raise exception 'Another club already uses that tag'; end if;
  v_code := private.new_code();
  insert into public.clubs (code, name, tag, emblem, owner_id)
  values (v_code, left(trim(p_name), 24), v_tag,
          case when p_emblem in ('shield', 'crown', 'star', 'fire', 'bolt', 'rocket', 'lion', 'eagle') then p_emblem else 'shield' end, v_uid)
  returning id into v_id;
  insert into public.club_members (club_id, user_id, name, role) values (v_id, v_uid, private.player_name(), 'owner');
  return v_code;
end;
$$;

create or replace function public.club_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.clubs;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into c from public.clubs where code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'tag', c.tag, 'emblem', c.emblem,
    'members', (select count(*) from public.club_members where club_id = c.id),
    'member', exists (select 1 from public.club_members where club_id = c.id and user_id = (select auth.uid())),
    'in_club', exists (select 1 from public.club_members where user_id = (select auth.uid())));
end;
$$;

create or replace function public.club_join(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.clubs; v_mine uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into c from public.clubs where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Club not found. Check the code.'; end if;
  select club_id into v_mine from public.club_members where user_id = v_uid;
  if v_mine = c.id then return c.code; end if;
  if v_mine is not null then raise exception 'You are already in a club. Leave it first.'; end if;
  if (select count(*) from public.club_members where club_id = c.id) >= 30 then raise exception 'This club is full'; end if;
  insert into public.club_members (club_id, user_id, name) values (c.id, v_uid, private.player_name());
  return c.code;
end;
$$;

-- Leaving: if the owner leaves, the longest-standing member takes over; the last one out closes the club.
create or replace function public.club_leave()
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); m public.club_members; v_next uuid;
begin
  select * into m from public.club_members where user_id = v_uid;
  if not found then return; end if;
  perform 1 from public.clubs where id = m.club_id for update;
  delete from public.club_members where club_id = m.club_id and user_id = v_uid;
  if m.role = 'owner' then
    select user_id into v_next from public.club_members where club_id = m.club_id order by joined_at limit 1;
    if v_next is null then
      delete from public.clubs where id = m.club_id;
    else
      update public.club_members set role = 'owner' where club_id = m.club_id and user_id = v_next;
      update public.clubs set owner_id = v_next where id = m.club_id;
    end if;
  end if;
end;
$$;

create or replace function public.club_kick(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_club uuid := private.my_club_id();
begin
  if v_club is null or not exists (select 1 from public.clubs where id = v_club and owner_id = (select auth.uid())) then
    raise exception 'Only the club owner can do that';
  end if;
  if p_user = (select auth.uid()) then raise exception 'Leave the club instead'; end if;
  delete from public.club_members where club_id = v_club and user_id = p_user;
end;
$$;

-- The owner can hand the club to another member.
create or replace function public.club_transfer(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_club uuid := private.my_club_id();
begin
  if v_club is null or not exists (select 1 from public.clubs where id = v_club and owner_id = v_uid) then
    raise exception 'Only the club owner can do that';
  end if;
  if not exists (select 1 from public.club_members where club_id = v_club and user_id = p_user) then raise exception 'Pick a member of the club'; end if;
  update public.club_members set role = 'member' where club_id = v_club and user_id = v_uid;
  update public.club_members set role = 'owner' where club_id = v_club and user_id = p_user;
  update public.clubs set owner_id = p_user where id = v_club;
end;
$$;

-- A club's page. Members also get the join code and the club's events (with their codes).
create or replace function public.club_card(p_club uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.clubs; v_month text := to_char(private.today(), 'YYYY-MM');
  v_member boolean; v_place int; v_pts int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into c from public.clubs where id = coalesce(p_club, private.my_club_id());
  if not found then return null; end if;
  v_member := exists (select 1 from public.club_members where club_id = c.id and user_id = v_uid);
  select coalesce(sum(points), 0) into v_pts from public.club_points where club_id = c.id and month = v_month;
  select count(*) + 1 into v_place from (
    select club_id, sum(points) s from public.club_points where month = v_month group by club_id) x where x.s > v_pts;
  return jsonb_build_object('id', c.id, 'name', c.name, 'tag', c.tag, 'emblem', c.emblem, 'owner_id', c.owner_id,
    'member', v_member, 'code', case when v_member then c.code end, 'month', v_month,
    'points', v_pts, 'place', case when v_pts > 0 then v_place end,
    'my_club', private.my_club_id(),
    'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.name, 'role', m.role,
                 'points', coalesce(p.points, 0), 'games', coalesce(p.games, 0), 'wins', coalesce(p.wins, 0))
                 order by m.role = 'owner' desc, coalesce(p.points, 0) desc, m.joined_at)
               from public.club_members m left join public.club_points p on p.club_id = c.id and p.user_id = m.user_id and p.month = v_month
               where m.club_id = c.id), '[]'::jsonb),
    'events', case when v_member then coalesce((select jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'status', t.status,
                 'club_a', t.club_a_name, 'club_b', t.club_b_name, 'winner_club', t.winner_club, 'mine', t.club_a = c.id) order by t.created_at desc)
               from (select * from public.tournaments where (club_a = c.id or club_b = c.id) order by created_at desc limit 10) t), '[]'::jsonb)
               else '[]'::jsonb end,
    'trophies', (select count(*) from public.tournaments where winner_club = c.id and status = 'finished'));
end;
$$;

-- The monthly club board.
create or replace function public.club_board(p_month text default null)
returns table (place bigint, club_id uuid, name text, tag text, emblem text, members bigint, points bigint, games bigint, wins bigint)
language sql stable security definer set search_path = '' as $$
  select row_number() over (order by sum(p.points) desc, sum(p.wins) desc, c.created_at), c.id, c.name, c.tag, c.emblem,
    (select count(*) from public.club_members m where m.club_id = c.id), sum(p.points), sum(p.games), sum(p.wins)
  from public.club_points p join public.clubs c on c.id = p.club_id
  where p.month = coalesce(p_month, to_char(private.today(), 'YYYY-MM')) and (select auth.uid()) is not null
  group by c.id
  order by 1
  limit 50;
$$;

-- Find clubs to look at or challenge.
create or replace function public.club_search(p_q text)
returns table (club_id uuid, name text, tag text, emblem text, members bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.tag, c.emblem, (select count(*) from public.club_members m where m.club_id = c.id)
  from public.clubs c
  where (select auth.uid()) is not null and char_length(trim(coalesce(p_q, ''))) >= 2
    and (c.name ilike '%' || replace(replace(trim(p_q), '%', ''), '_', '') || '%' or c.tag = upper(trim(p_q)))
  order by c.name
  limit 20;
$$;

-- Club vs club: the owner of one club challenges another. Members of both clubs join with the code
-- (up to 6 a side), and every player meets every player of the other club.
create or replace function public.club_challenge(p_club uuid, p_name text, p_game text, p_rules jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_mine uuid := private.my_club_id(); v_code text; v_id uuid; a public.clubs; b public.clubs;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into a from public.clubs where id = v_mine;
  if not found or a.owner_id <> v_uid then raise exception 'Only a club owner can challenge another club'; end if;
  select * into b from public.clubs where id = p_club;
  if not found then raise exception 'Club not found'; end if;
  if b.id = a.id then raise exception 'Pick another club'; end if;
  if p_game not in ('double_six', 'snakes') then raise exception 'Unknown game'; end if;
  if (select count(*) from public.tournaments where host_id = v_uid and status <> 'finished') >= 10 then
    raise exception 'You already run 10 open tournaments. Finish or delete some first.';
  end if;
  v_code := private.new_code();
  insert into public.tournaments (code, name, game, rules, host_id, max_players, format, club_a, club_b, club_a_name, club_b_name)
  values (v_code, left(coalesce(nullif(trim(p_name), ''), a.tag || ' vs ' || b.tag), 40), p_game, private.clean_rules(p_game, p_rules),
          v_uid, 12, 'clubs', a.id, b.id, private.club_label(a.id), private.club_label(b.id))
  returning id into v_id;
  insert into public.tournament_players (tournament_id, user_id, name, club_id) values (v_id, v_uid, private.player_name(), a.id);
  return v_code;
end;
$$;

-- ---------- tournaments with a format ----------
create or replace function public.tournament_new(p_name text, p_game text, p_rules jsonb, p_max integer, p_format text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if coalesce(p_format, 'knockout') not in ('knockout', 'round_robin', 'league') then
    raise exception 'Pick knockout, round robin or league. Club matches start from your club page.';
  end if;
  if p_max > private.max_for(p_format) then raise exception 'Choose up to % players for this format', private.max_for(p_format); end if;
  v_code := public.tournament_create(p_name, p_game, p_rules, p_max);
  update public.tournaments set format = coalesce(p_format, 'knockout') where code = v_code;
  return v_code;
end;
$$;

create or replace function public.tournament_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.tournaments; v_club uuid := private.my_club_id();
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status,
    'max_players', t.max_players, 'champion', t.champion_name, 'format', t.format,
    'club_a', t.club_a_name, 'club_b', t.club_b_name,
    'can_join', t.format <> 'clubs' or (v_club is not null and v_club in (t.club_a, t.club_b)),
    'players', (select count(*) from public.tournament_players where tournament_id = t.id),
    'host', (select name from public.tournament_players where tournament_id = t.id and user_id = t.host_id),
    'member', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = (select auth.uid())));
end;
$$;

create or replace function public.tournament_join(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; v_club uuid := private.my_club_id();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Tournament not found. Check the code.'; end if;
  if exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = v_uid) then return t.code; end if;
  if t.status <> 'registration' then raise exception 'This tournament has already started'; end if;
  if (select count(*) from public.tournament_players where tournament_id = t.id) >= t.max_players then raise exception 'This tournament is full'; end if;
  if t.format = 'clubs' then
    if v_club is null or v_club not in (t.club_a, t.club_b) then raise exception 'Only members of the two clubs can join this match'; end if;
    if (select count(*) from public.tournament_players where tournament_id = t.id and club_id = v_club) >= 6 then
      raise exception 'Your club already has 6 players in this match';
    end if;
  else
    v_club := null;
  end if;
  insert into public.tournament_players (tournament_id, user_id, name, club_id) values (t.id, v_uid, private.player_name(), v_club);
  update public.tournaments set updated_at = now() where id = t.id;
  return t.code;
end;
$$;

create or replace function public.tournament_update(p_t uuid, p_name text, p_rules jsonb, p_max integer)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'Settings can only change before the start'; end if;
  if t.format = 'clubs' then p_max := 12; end if;
  if p_max < 2 or p_max > private.max_for(t.format) then raise exception 'Choose between 2 and % players', private.max_for(t.format); end if;
  if p_max < (select count(*) from public.tournament_players where tournament_id = p_t) then raise exception 'More players have already joined'; end if;
  update public.tournaments set name = left(coalesce(nullif(trim(p_name), ''), t.name), 40), rules = private.clean_rules(t.game, p_rules),
    max_players = p_max, updated_at = now() where id = p_t;
end;
$$;

-- When every match of a table format is played, finish it: the top of the table is champion
-- (3 for a win, 1 for a draw, then score difference, then score). Club matches go to the club with more points.
create or replace function private.table_check(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; v_top record; a int; b int;
begin
  select * into t from public.tournaments where id = p_t for update;
  if t.status <> 'playing' then return; end if;
  if exists (select 1 from public.tournament_matches where tournament_id = p_t and status not in ('done', 'bye')) then
    update public.tournaments set updated_at = now() where id = p_t;
    return;
  end if;
  if t.format = 'clubs' then
    select coalesce(sum(case when m.winner_id is null then 1 when w.club_id = t.club_a then 3 else 0 end), 0),
           coalesce(sum(case when m.winner_id is null then 1 when w.club_id = t.club_b then 3 else 0 end), 0)
      into a, b
    from public.tournament_matches m left join public.tournament_players w on w.tournament_id = p_t and w.user_id = m.winner_id
    where m.tournament_id = p_t and m.status = 'done';
    update public.tournaments set status = 'finished', finished_at = now(), updated_at = now(),
      winner_club = case when a > b then t.club_a when b > a then t.club_b end,
      champion_name = case when a > b then t.club_a_name when b > a then t.club_b_name else 'Draw' end
    where id = p_t;
    return;
  end if;
  select * into v_top from private.table_rows(p_t) limit 1;
  update public.tournaments set status = 'finished', finished_at = now(), updated_at = now(),
    champion_id = v_top.user_id, champion_name = v_top.name where id = p_t;
end;
$$;

create or replace function private.table_rows(p_t uuid)
returns table (user_id uuid, name text, played int, won int, drawn int, lost int, score_for int, score_against int, points int)
language sql stable security definer set search_path = '' as $$
  with g as (
    select m.p1_id as uid, m.p1_score as sf, m.p2_score as sa, m.winner_id, m.walkover from public.tournament_matches m where m.tournament_id = p_t and m.status = 'done'
    union all
    select m.p2_id, m.p2_score, m.p1_score, m.winner_id, m.walkover from public.tournament_matches m where m.tournament_id = p_t and m.status = 'done'
  )
  select p.user_id, p.name, count(g.uid)::int,
    count(*) filter (where g.winner_id = p.user_id)::int,
    count(*) filter (where g.uid is not null and g.winner_id is null)::int,
    count(*) filter (where g.uid is not null and g.winner_id is not null and g.winner_id <> p.user_id)::int,
    coalesce(sum(g.sf), 0)::int, coalesce(sum(g.sa), 0)::int,
    (3 * count(*) filter (where g.winner_id = p.user_id) + count(*) filter (where g.uid is not null and g.winner_id is null))::int as points
  from public.tournament_players p left join g on g.uid = p.user_id
  where p.tournament_id = p_t
  group by p.user_id, p.name, p.joined_at
  order by points desc, coalesce(sum(g.sf), 0) - coalesce(sum(g.sa), 0) desc, coalesce(sum(g.sf), 0) desc, p.joined_at;
$$;

-- Knockouts move the winner on; table formats check whether everything is played.
create or replace function private.advance_winner(p_match uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.tournament_matches; t public.tournaments; v_loser uuid; nxt public.tournament_matches;
begin
  select * into m from public.tournament_matches where id = p_match;
  select * into t from public.tournaments where id = m.tournament_id for update;
  if t.format <> 'knockout' then
    perform private.table_check(t.id);
    return;
  end if;
  v_loser := case when m.winner_id = m.p1_id then m.p2_id else m.p1_id end;
  if v_loser is not null then
    update public.tournament_players set out_round = m.round where tournament_id = t.id and user_id = v_loser;
  end if;
  if m.round >= t.rounds then
    update public.tournaments set status = 'finished', champion_id = m.winner_id, champion_name = m.winner_name,
      finished_at = now(), updated_at = now() where id = t.id;
    return;
  end if;
  if m.slot % 2 = 0 then
    update public.tournament_matches set p1_id = m.winner_id, p1_name = m.winner_name, updated_at = now()
    where tournament_id = t.id and round = m.round + 1 and slot = m.slot / 2 returning * into nxt;
  else
    update public.tournament_matches set p2_id = m.winner_id, p2_name = m.winner_name, updated_at = now()
    where tournament_id = t.id and round = m.round + 1 and slot = m.slot / 2 returning * into nxt;
  end if;
  if nxt.p1_id is not null and nxt.p2_id is not null and nxt.status = 'waiting' then
    update public.tournament_matches set status = 'ready', updated_at = now() where id = nxt.id;
  end if;
  update public.tournaments set updated_at = now() where id = t.id;
end;
$$;

-- A tie is replayed in a knockout and counts as a draw everywhere else.
create or replace function private.match_finished(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; m public.tournament_matches; s1 int; s2 int; v_format text;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into m from public.tournament_matches where id = r.match_id for update;
  if not found or m.status in ('done', 'bye') then return; end if;
  select format into v_format from public.tournaments where id = m.tournament_id;
  select coalesce(max(score) filter (where user_id = m.p1_id), 0), coalesce(max(score) filter (where user_id = m.p2_id), 0)
    into s1, s2 from public.room_players where room_id = p_room;
  if s1 = s2 and v_format = 'knockout' then
    update public.tournament_matches set p1_score = s1, p2_score = s2, replays = replays + 1, status = 'playing', updated_at = now() where id = m.id;
    insert into public.room_events (room_id, round, kind, data) values (p_room, r.round, 'tie', jsonb_build_object('score', s1));
    return;
  end if;
  update public.tournament_matches set p1_score = s1, p2_score = s2, status = 'done', updated_at = now(),
    winner_id = case when s1 > s2 then m.p1_id when s2 > s1 then m.p2_id end,
    winner_name = case when s1 > s2 then m.p1_name when s2 > s1 then m.p2_name end
  where id = m.id;
  perform private.advance_winner(m.id);
end;
$$;

create or replace function public.tournament_start(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; v_ids uuid[]; v_names text[]; n int; v_size int; v_rounds int; r int; s int; v_mid uuid;
  v_a uuid[]; v_an text[]; v_b uuid[]; v_bn text[]; na int; nb int; k int; d int; i int; j int; x int; y int; v_slot int;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  select array_agg(user_id order by o), array_agg(name order by o) into v_ids, v_names
  from (select user_id, name, random() as o from public.tournament_players where tournament_id = p_t) z;
  n := coalesce(array_length(v_ids, 1), 0);

  if t.format = 'knockout' then
    if n < 2 then raise exception 'At least 2 players are needed'; end if;
    v_size := 2; v_rounds := 1;
    while v_size < n loop v_size := v_size * 2; v_rounds := v_rounds + 1; end loop;
    for r in 1..v_rounds loop
      for s in 0..(v_size / (2 ^ r)::int) - 1 loop
        insert into public.tournament_matches (tournament_id, round, slot) values (p_t, r, s);
      end loop;
    end loop;
    update public.tournaments set status = 'playing', rounds = v_rounds, started_at = now(), updated_at = now() where id = p_t;
    for s in 0..(v_size / 2) - 1 loop
      if s + 1 + v_size / 2 <= n then
        update public.tournament_matches set p1_id = v_ids[s + 1], p1_name = v_names[s + 1], p2_id = v_ids[s + 1 + v_size / 2],
          p2_name = v_names[s + 1 + v_size / 2], status = 'ready' where tournament_id = p_t and round = 1 and slot = s;
      else
        update public.tournament_matches set p1_id = v_ids[s + 1], p1_name = v_names[s + 1], status = 'bye',
          winner_id = v_ids[s + 1], winner_name = v_names[s + 1] where tournament_id = p_t and round = 1 and slot = s
        returning id into v_mid;
        perform private.advance_winner(v_mid);
      end if;
    end loop;
    return;
  end if;

  if t.format = 'clubs' then
    select array_agg(user_id order by o), array_agg(name order by o) into v_a, v_an
    from (select user_id, name, random() as o from public.tournament_players where tournament_id = p_t and club_id = t.club_a) z;
    select array_agg(user_id order by o), array_agg(name order by o) into v_b, v_bn
    from (select user_id, name, random() as o from public.tournament_players where tournament_id = p_t and club_id = t.club_b) z;
    na := coalesce(array_length(v_a, 1), 0); nb := coalesce(array_length(v_b, 1), 0);
    if na = 0 or nb = 0 then raise exception 'Each club needs at least one player'; end if;
    -- Every A player meets every B player. On matchday d, A[k] meets B[(k + d) mod nb] (sides swapped if A is bigger),
    -- so nobody plays twice on one matchday.
    if na <= nb then
      for d in 0..nb - 1 loop
        for k in 0..na - 1 loop
          insert into public.tournament_matches (tournament_id, round, slot, p1_id, p1_name, p2_id, p2_name, status)
          values (p_t, d + 1, k, v_a[k + 1], v_an[k + 1], v_b[(k + d) % nb + 1], v_bn[(k + d) % nb + 1], 'ready');
        end loop;
      end loop;
      v_rounds := nb;
    else
      for d in 0..na - 1 loop
        for k in 0..nb - 1 loop
          insert into public.tournament_matches (tournament_id, round, slot, p1_id, p1_name, p2_id, p2_name, status)
          values (p_t, d + 1, k, v_a[(k + d) % na + 1], v_an[(k + d) % na + 1], v_b[k + 1], v_bn[k + 1], 'ready');
        end loop;
      end loop;
      v_rounds := na;
    end if;
    update public.tournaments set status = 'playing', rounds = v_rounds, started_at = now(), updated_at = now() where id = p_t;
    return;
  end if;

  -- Round robin and league: the circle method. With an odd count one player rests each matchday.
  if n < 2 then raise exception 'At least 2 players are needed'; end if;
  v_size := n + n % 2;
  v_rounds := v_size - 1;
  for r in 0..v_rounds - 1 loop
    v_slot := 0;
    for i in 0..v_size / 2 - 1 loop
      -- Position 0 stays put and the others turn one place each matchday; position i meets position size-1-i.
      x := case when i = 0 then 0 else (i - 1 + r) % (v_size - 1) + 1 end;
      y := (v_size - 2 - i + r) % (v_size - 1) + 1;
      if x + 1 > n or y + 1 > n then continue; end if;   -- the resting player
      -- Swap sides on alternate matchdays so the first player isn't always "home".
      if (r + i) % 2 = 1 then j := x; x := y; y := j; end if;
      insert into public.tournament_matches (tournament_id, round, slot, p1_id, p1_name, p2_id, p2_name, status)
      values (p_t, r + 1, v_slot, v_ids[x + 1], v_names[x + 1], v_ids[y + 1], v_names[y + 1], 'ready');
      if t.format = 'league' then
        insert into public.tournament_matches (tournament_id, round, slot, p1_id, p1_name, p2_id, p2_name, status)
        values (p_t, r + 1 + v_rounds, v_slot, v_ids[y + 1], v_names[y + 1], v_ids[x + 1], v_names[x + 1], 'ready');
      end if;
      v_slot := v_slot + 1;
    end loop;
  end loop;
  update public.tournaments set status = 'playing', started_at = now(), updated_at = now(),
    rounds = case when t.format = 'league' then 2 * v_rounds else v_rounds end where id = p_t;
end;
$$;

-- Same as before, with "Matchday N" in the room name for the table formats.
create or replace function public.tournament_match_room(p_match uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); m public.tournament_matches; t public.tournaments; v_code text; v_room uuid; v_stage text;
begin
  select * into m from public.tournament_matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if v_uid is distinct from m.p1_id and v_uid is distinct from m.p2_id then raise exception 'Only the two players can open this match'; end if;
  if m.room_id is not null then return (select code from public.game_rooms where id = m.room_id); end if;
  if m.status not in ('ready', 'playing') then raise exception 'This match isn''t ready yet'; end if;
  select * into t from public.tournaments where id = m.tournament_id;
  v_stage := private.stage_label(t.format, t.rounds, m.round);
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, match_id, max_players)
  values (v_code, t.game, left(t.name, 37 - char_length(v_stage)) || ' · ' || v_stage, m.p1_id, t.rules, m.id, 2)
  returning id into v_room;
  insert into public.room_players (room_id, user_id, name, seat) values (v_room, m.p1_id, m.p1_name, 0), (v_room, m.p2_id, m.p2_name, 1);
  update public.tournament_matches set room_id = v_room, updated_at = now() where id = m.id;
  return v_code;
end;
$$;

-- The tournament summary also says which format it is and, for clubs, which clubs.
create or replace function public.tournament_card(p_t uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; v_member boolean;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where id = p_t;
  if not found then return null; end if;
  v_member := exists (select 1 from public.tournament_players where tournament_id = p_t and user_id = v_uid);
  if t.status = 'registration' and not v_member then return null; end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status, 'rounds', t.rounds,
    'format', t.format, 'club_a', t.club_a, 'club_b', t.club_b, 'club_a_name', t.club_a_name, 'club_b_name', t.club_b_name, 'winner_club', t.winner_club,
    'champion_id', t.champion_id, 'champion_name', t.champion_name, 'started_at', t.started_at, 'finished_at', t.finished_at,
    'member', v_member, 'code', case when v_member then t.code end,
    'players', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name', x.name, 'out_round', x.out_round, 'club_id', x.club_id) order by x.out_round desc nulls first, x.name)
                         from public.tournament_players x where x.tournament_id = p_t), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('round', m.round, 'slot', m.slot, 'p1_id', m.p1_id, 'p1_name', m.p1_name, 'p2_id', m.p2_id, 'p2_name', m.p2_name,
                           'p1_score', m.p1_score, 'p2_score', m.p2_score, 'winner_id', m.winner_id, 'status', m.status, 'walkover', m.walkover, 'replays', m.replays,
                           'game_id', (select g.id from public.game_results g where g.room_id = m.room_id and m.room_id is not null order by g.finished_at desc limit 1))
                         order by m.round, m.slot)
                         from public.tournament_matches m where m.tournament_id = p_t), '[]'::jsonb));
end;
$$;

-- The club tag shows next to names, like titles do.
drop function if exists public.profile_cosmetics(uuid[]);
create or replace function public.profile_cosmetics(p_ids uuid[])
returns table (user_id uuid, frame text, title text, dice text, champs int, level int, tier text, medals jsonb, club text)
language sql stable security definer set search_path = '' as $$
  select u.id, coalesce(p.frame, 'none'), coalesce(p.title, 'none'), coalesce(p.dice, 'classic'),
    (select count(*)::int from public.tournaments t where t.champion_id = u.id and t.status = 'finished'),
    1 + private.xp_of(u.id) / 100,
    (select private.tier_of(r.points) from public.rank_points r where r.user_id = u.id and r.season = private.season_now() and r.games > 0),
    coalesce((select jsonb_agg(jsonb_build_object('season', a.season, 'place', a.place) order by a.season desc)
              from public.season_awards a where a.user_id = u.id), '[]'::jsonb),
    (select c.tag from public.club_members m join public.clubs c on c.id = m.club_id where m.user_id = u.id)
  from unnest(p_ids[1:300]) as u(id)
  left join public.player_progress p on p.user_id = u.id
  where (select auth.uid()) is not null
    and (p.user_id is not null or exists (select 1 from public.rank_points r where r.user_id = u.id)
         or exists (select 1 from public.season_awards a where a.user_id = u.id)
         or exists (select 1 from public.club_members m where m.user_id = u.id));
$$;

-- ---------- privileges ----------
revoke all on function private.my_club_id(), private.club_label(uuid), private.max_for(text),
  private.stage_label(text, int, int), private.club_game(), private.table_check(uuid), private.table_rows(uuid) from public, anon, authenticated;
revoke all on function public.club_create(text, text, text), public.club_preview(text), public.club_join(text), public.club_leave(),
  public.club_kick(uuid), public.club_transfer(uuid), public.club_card(uuid), public.club_board(text), public.club_search(text),
  public.club_challenge(uuid, text, text, jsonb), public.tournament_new(text, text, jsonb, integer, text),
  public.profile_cosmetics(uuid[]) from public, anon;
grant execute on function public.club_create(text, text, text), public.club_preview(text), public.club_join(text), public.club_leave(),
  public.club_kick(uuid), public.club_transfer(uuid), public.club_card(uuid), public.club_board(text), public.club_search(text),
  public.club_challenge(uuid, text, text, jsonb), public.tournament_new(text, text, jsonb, integer, text),
  public.profile_cosmetics(uuid[]) to authenticated;

-- ===== 0017_push.sql =====
-- Push notifications: "Your turn", "Your match is ready", "Ali invited you", and
-- "Tournament starts in 10 minutes" for tournaments with a start time.
--
-- Phones subscribe from the app (public.push_subscribe). When something happens, the database sends
-- the message and the subscriptions to the send-push Edge Function (supabase/functions/send-push),
-- which delivers it with the VAPID keys. Nothing here can stop a game: if the function or pg_net
-- isn't set up yet, the database simply skips sending.
--
-- Setup (see docs/push-notifications.md): deploy the function, then fill in private.push_config.
-- The 10-minute reminders need the pg_cron extension; this file turns it on when it can.

do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net is not available: %', sqlerrm; end $$;
do $$ begin create extension if not exists pg_cron; exception when others then raise notice 'pg_cron is not available: %', sqlerrm; end $$;

-- ---------- tables ----------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) < 1000),
  p256dh text not null check (char_length(p256dh) < 200),
  auth text not null check (char_length(auth) < 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- Where to send, and the secret the function checks. Only the database can read it.
create table if not exists private.push_config (
  id int primary key default 1 check (id = 1),
  function_url text not null,
  hook_secret text not null
);
revoke all on private.push_config from public, anon, authenticated;

-- When each person last got each kind of message, so a fast game doesn't buzz their phone every few seconds.
create table if not exists private.push_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  tag text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, tag)
);
revoke all on private.push_log from public, anon, authenticated;

alter table public.tournaments add column if not exists starts_at timestamptz, add column if not exists reminded boolean not null default false;

-- ---------- sending ----------
-- Sends one message to some players. p_gap: skip anyone who got a message with the same tag this recently.
create or replace function private.push(p_users uuid[], p_title text, p_body text, p_url text, p_tag text, p_gap interval default interval '0')
returns void language plpgsql security definer set search_path = '' as $$
declare c private.push_config; v_users uuid[]; v_subs jsonb;
begin
  select * into c from private.push_config where id = 1;
  if not found or p_users is null then return; end if;
  select array_agg(u) into v_users from unnest(p_users) u
  where u is not null and u is distinct from (select auth.uid())
    and exists (select 1 from public.push_subscriptions s where s.user_id = u)
    and not exists (select 1 from private.push_log l where l.user_id = u and l.tag = p_tag and l.sent_at > now() - p_gap);
  if v_users is null then return; end if;
  insert into private.push_log (user_id, tag) select u, p_tag from unnest(v_users) u
  on conflict (user_id, tag) do update set sent_at = now();
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth)))
    into v_subs from public.push_subscriptions where user_id = any (v_users);
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 4000)'
    using c.function_url,
          jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_tag, 'subscriptions', v_subs),
          jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', c.hook_secret);
exception when others then
  raise warning 'push skipped: %', sqlerrm;
end;
$$;

-- Your turn in a room (at most one every 2 minutes per room).
create or replace function private.push_turn()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if new.status = 'playing' and new.turn_seat is not null and new.turn_seat is distinct from old.turn_seat then
    select user_id into v_uid from public.room_players where room_id = new.id and seat = new.turn_seat;
    perform private.push(array[v_uid], 'Your turn', 'Roll the dice in ' || new.name, '#/room/' || new.code, 'turn:' || new.id, interval '2 minutes');
  end if;
  return new;
end;
$$;
drop trigger if exists push_turn on public.game_rooms;
create trigger push_turn after update of turn_seat, status on public.game_rooms for each row execute function private.push_turn();

-- Your tournament match is ready (at most one every 10 minutes per tournament, since a league draws them all at once).
create or replace function private.push_match()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status is distinct from 'ready') and new.p1_id is not null and new.p2_id is not null then
    select * into t from public.tournaments where id = new.tournament_id;
    perform private.push(array[new.p1_id], 'Your match is ready', private.stage_label(t.format, t.rounds, new.round) || ' in ' || t.name || ' against ' || new.p2_name,
      '#/t/' || t.code, 'match:' || t.id, interval '10 minutes');
    perform private.push(array[new.p2_id], 'Your match is ready', private.stage_label(t.format, t.rounds, new.round) || ' in ' || t.name || ' against ' || new.p1_name,
      '#/t/' || t.code, 'match:' || t.id, interval '10 minutes');
  end if;
  return new;
end;
$$;
drop trigger if exists push_match on public.tournament_matches;
create trigger push_match after insert or update of status on public.tournament_matches for each row execute function private.push_match();

-- A friend invited you to a room or tournament (an invite sent again updates created_at, so it counts too).
create or replace function private.push_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.push(array[new.to_id], new.from_name || ' invited you',
    case when new.kind = 'tournament' then 'Join the tournament ' else 'Join the room ' end || new.title,
    case when new.kind = 'tournament' then '#/t/' else '#/join/' end || new.code, 'invite:' || new.code, interval '1 minute');
  return new;
end;
$$;
drop trigger if exists push_invite on public.game_invites;
create trigger push_invite after insert or update of created_at on public.game_invites for each row execute function private.push_invite();

-- ---------- tournament start times ----------
-- The organiser can set when the tournament starts. Everyone in it gets a reminder 10 minutes before.
create or replace function public.tournament_schedule(p_t uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if p_at is not null and (p_at < now() or p_at > now() + interval '60 days') then raise exception 'Pick a time in the next 60 days'; end if;
  update public.tournaments set starts_at = p_at, reminded = false, updated_at = now() where id = p_t;
end;
$$;

-- Runs every minute (pg_cron).
create or replace function private.push_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  for t in select * from public.tournaments where status = 'registration' and not reminded
             and starts_at is not null and starts_at <= now() + interval '10 minutes' and starts_at > now() - interval '5 minutes'
  loop
    update public.tournaments set reminded = true where id = t.id;
    perform private.push(array(select user_id from public.tournament_players where tournament_id = t.id),
      t.name || ' starts in 10 minutes', 'Get ready. The organiser makes the draw soon.', '#/t/' || t.code, 'start:' || t.id);
  end loop;
end;
$$;

do $$ begin
  perform cron.unschedule('game-night-reminders') where exists (select 1 from cron.job where jobname = 'game-night-reminders');
  perform cron.schedule('game-night-reminders', '* * * * *', 'select private.push_reminders()');
exception when others then raise notice 'Reminders are not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- what the app calls ----------
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Unknown push address'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = v_uid, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- Keep the 10 newest devices per person.
  delete from public.push_subscriptions where user_id = v_uid and id not in
    (select id from public.push_subscriptions where user_id = v_uid order by created_at desc limit 10);
end;
$$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = (select auth.uid());
$$;

-- ---------- privileges ----------
revoke all on function private.push(uuid[], text, text, text, text, interval), private.push_turn(), private.push_match(),
  private.push_invite(), private.push_reminders() from public, anon, authenticated;
revoke all on function public.push_subscribe(text, text, text), public.push_unsubscribe(text), public.tournament_schedule(uuid, timestamptz) from public, anon;
grant execute on function public.push_subscribe(text, text, text), public.push_unsubscribe(text), public.tournament_schedule(uuid, timestamptz) to authenticated;

-- ===== 0018_game_actions.sql =====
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

-- ===== 0019_economy.sql =====
-- 0019: Gems, a wallet with full history, table stakes and tournament entry fees, a free top-up when you're
-- low, items you can use (challenge swaps, streak freezes, coin boosts), the Lucky dice mini-game, sound and
-- sticker packs, and more dice and boards. Run this once in the Supabase SQL editor, after 0001-0018.
--
-- Coins and gems are play money. Nobody can buy them with real money or cash them out.
-- Every change to a balance happens here on the server, inside one transaction, and is written to
-- public.wallet_log, so nobody can give themselves coins, gems or items, and nothing is paid twice.

-- ---------- columns and tables ----------
alter table public.player_progress
  add column if not exists gems integer not null default 0,
  add column if not exists gem_level integer not null default 1,     -- the highest level already paid in gems
  add column if not exists last_topup date,
  add column if not exists reroll_day date,
  add column if not exists rerolls integer not null default 0,       -- challenge swaps used on reroll_day
  add column if not exists sound text not null default 'classic',
  add column if not exists boost_games integer not null default 0,   -- games left that pay double coins
  add column if not exists lucky_day date,
  add column if not exists lucky_plays integer not null default 0;   -- Lucky dice plays used on lucky_day
alter table public.player_progress drop constraint if exists player_progress_gems_check;
alter table public.player_progress add constraint player_progress_gems_check check (gems >= 0);

alter table public.game_rooms
  add column if not exists stake integer not null default 0,         -- coins each player puts in when a game starts
  add column if not exists pot integer not null default 0;           -- coins held until the game ends
alter table public.game_rooms drop constraint if exists game_rooms_stake_check;
alter table public.game_rooms add constraint game_rooms_stake_check check (stake in (0, 25, 50, 100, 250, 500) and pot >= 0);
alter table public.room_players add column if not exists staked integer not null default 0;

alter table public.tournaments
  add column if not exists entry_fee integer not null default 0,
  add column if not exists pot integer not null default 0;
alter table public.tournaments drop constraint if exists tournaments_fee_check;
alter table public.tournaments add constraint tournaments_fee_check check (entry_fee in (0, 25, 50, 100, 250, 500) and pot >= 0);
alter table public.tournament_players add column if not exists paid integer not null default 0;

-- Every coin and gem that comes in or goes out.
create table if not exists public.wallet_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  coins integer not null default 0,
  gems integer not null default 0,
  coins_after integer not null,
  gems_after integer not null,
  why text not null
);
create index if not exists wallet_log_user_idx on public.wallet_log (user_id, id desc);

-- Items you can use: challenge swaps, streak freezes and coin boosts.
create table if not exists public.player_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  item text not null,
  qty integer not null default 0 check (qty between 0 and 99),
  primary key (user_id, item)
);

-- A daily challenge you swapped for another one.
create table if not exists public.daily_swaps (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  slot smallint not null,
  cid text not null,
  primary key (user_id, day, slot)
);

-- One play of Lucky dice: the dice live here, so the app can't pick its own.
create table if not exists public.lucky_plays (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  dice smallint[] not null,
  rerolls smallint not null default 2,
  done boolean not null default false,
  prize jsonb,
  created_at timestamptz not null default now()
);
create index if not exists lucky_plays_user_idx on public.lucky_plays (user_id, day);

alter table public.wallet_log enable row level security;
alter table public.player_items enable row level security;
alter table public.daily_swaps enable row level security;
alter table public.lucky_plays enable row level security;
drop policy if exists "Players can see their own wallet" on public.wallet_log;
create policy "Players can see their own wallet" on public.wallet_log for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Players can see their own items" on public.player_items;
create policy "Players can see their own items" on public.player_items for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.wallet_log, public.player_items, public.daily_swaps, public.lucky_plays from anon;
revoke insert, update, delete, truncate on public.wallet_log, public.player_items, public.daily_swaps, public.lucky_plays from authenticated;
revoke select on public.daily_swaps, public.lucky_plays from authenticated;

-- ---------- the wallet ----------
-- Why the next change to a balance happens (written into wallet_log).
create or replace function private.why(p text)
returns void language sql set search_path = '' as $$ select set_config('gn.why', p, true) $$;

create or replace function private.log_wallet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.coins is distinct from old.coins or new.gems is distinct from old.gems then
    insert into public.wallet_log (user_id, coins, gems, coins_after, gems_after, why)
    values (new.user_id, new.coins - old.coins, new.gems - old.gems, new.coins, new.gems,
            coalesce(nullif(current_setting('gn.why', true), ''), 'other'));
  end if;
  return new;
end;
$$;
drop trigger if exists player_progress_log on public.player_progress;
create trigger player_progress_log after update of coins, gems on public.player_progress
  for each row execute function private.log_wallet();

-- Adds (or with negative numbers takes) coins and gems. Never lets a balance go below zero.
create or replace function private.pay(p_user uuid, p_coins int, p_gems int, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c int; v_g int;
begin
  perform private.ensure_progress(p_user);
  select coins, gems into v_c, v_g from public.player_progress where user_id = p_user for update;
  if v_c + p_coins < 0 then raise exception 'You need % more coins', -(v_c + p_coins); end if;
  if v_g + p_gems < 0 then raise exception 'You need % more gems', -(v_g + p_gems); end if;
  perform private.why(p_why);
  update public.player_progress set coins = coins + p_coins, gems = gems + p_gems, updated_at = now() where user_id = p_user;
end;
$$;

create or replace function private.give_item(p_user uuid, p_item text, p_qty int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.player_items as i (user_id, item, qty) values (p_user, p_item, greatest(0, p_qty))
  on conflict (user_id, item) do update set qty = i.qty + p_qty;
end;
$$;

-- ---------- the shop ----------
-- kind: dice, theme, frame, title, sound or stickers. price: coins (null = not for coins).
-- lvl: free at this level. need: free with an achievement ("gems" = only for gems, see gem_price).
create or replace function private.shop_items()
returns table (id text, kind text, price int, lvl int, need text)
language sql immutable set search_path = '' as $$
  values
    ('classic',   'dice',  0,    null::int, null::text),
    ('ruby',      'dice',  150,  null, null),
    ('ocean',     'dice',  150,  null, null),
    ('emerald',   'dice',  150,  null, null),
    ('marble',    'dice',  200,  null, null),
    ('ice',       'dice',  250,  null, null),
    ('midnight',  'dice',  250,  null, null),
    ('candy',     'dice',  250,  null, null),
    ('neon',      'dice',  300,  null, null),
    ('wood',      'dice',  350,  null, null),
    ('gold',      'dice',  600,  10,   null),
    ('galaxy',    'dice',  null, null, 'gems'),
    ('lava',      'dice',  null, null, 'gems'),
    ('classic',   'theme', 0,    null, null),
    ('emerald',   'theme', 100,  null, null),
    ('ocean',     'theme', 100,  null, null),
    ('midnight',  'theme', 200,  null, null),
    ('sunset',    'theme', 200,  null, null),
    ('royal',     'theme', 250,  null, null),
    ('sakura',    'theme', 250,  null, null),
    ('desert',    'theme', 250,  null, null),
    ('arctic',    'theme', 300,  null, null),
    ('wood',      'theme', 300,  5,    null),
    ('galaxy',    'theme', null, null, 'gems'),
    ('arcade',    'theme', null, null, 'gems'),
    ('none',      'frame', 0,    null, null),
    ('silver',    'frame', 150,  3,    null),
    ('ice',       'frame', 250,  null, null),
    ('neon',      'frame', 300,  null, null),
    ('gold',      'frame', 500,  10,   null),
    ('rainbow',   'frame', null, null, 'gems'),
    ('fire',      'frame', null, null, 'w10'),
    ('loyal',     'frame', null, null, 'loyal'),
    ('champion',  'frame', null, null, 'champ'),
    ('none',      'title', 0,    null, null),
    ('rookie',    'title', 0,    null, null),
    ('regular',   'title', null, null, 'g25'),
    ('veteran',   'title', null, null, 'g100'),
    ('winner',    'title', null, null, 'w10'),
    ('royalty',   'title', null, null, 'w50'),
    ('loyal',     'title', null, null, 'loyal'),
    ('finalist',  'title', null, null, 'final'),
    ('champion',  'title', null, null, 'champ'),
    ('collector', 'title', null, null, 'own12'),
    ('roller',    'title', 400,  null, null),
    ('legend',    'title', null, null, 'gems'),
    ('classic',   'sound', 0,    null, null),
    ('arcade',    'sound', 150,  null, null),
    ('chimes',    'sound', 200,  null, null),
    ('party',     'stickers', 200, null, null),
    ('royal',     'stickers', null, null, 'gems');
$$;

create or replace function private.gem_price(p_kind text, p_id text)
returns int language sql immutable set search_path = '' as $$
  select g from (values ('dice', 'galaxy', 40), ('dice', 'lava', 60), ('theme', 'galaxy', 40), ('theme', 'arcade', 60),
    ('frame', 'rainbow', 50), ('title', 'legend', 80), ('stickers', 'royal', 25)) v(k, i, g)
  where k = p_kind and i = p_id;
$$;

-- Items you use up. coins or gems: what one costs (null = not sold that way).
create or replace function private.consumables()
returns table (item text, coins int, gems int)
language sql immutable set search_path = '' as $$
  values ('reroll', 100, 5), ('freeze', null::int, 10), ('boost', 150, 8);
$$;

create or replace function private.has_need(p_user uuid, p_need text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  if p_need is null or p_need = 'gems' then return false; end if;
  if p_need = 'own12' then
    return coalesce((select cardinality(owned) from public.player_progress where user_id = p_user), 0) >= 12;
  end if;
  select * into c from private.game_counts(p_user);
  return case p_need
    when 'w10' then c.wins_vs >= 10
    when 'w50' then c.wins_vs >= 50
    when 'g25' then c.games_vs >= 25
    when 'g100' then c.games_vs >= 100
    when 'loyal' then coalesce((select best_streak from public.player_progress where user_id = p_user), 0) >= 7
    when 'champ' then exists (select 1 from public.tournaments t where t.champion_id = p_user and t.status = 'finished')
    when 'final' then exists (select 1 from public.tournaments t where t.status = 'finished' and t.champion_id = p_user)
                   or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                              where tp.user_id = p_user and t.status = 'finished' and tp.out_round = t.rounds)
    else false end;
end;
$$;

create or replace function public.shop_buy(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); i record;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then raise exception 'That item isn''t in the shop'; end if;
  if i.price is null then
    if private.gem_price(p_kind, p_id) is not null then raise exception 'This one costs gems'; end if;
    raise exception 'This one can''t be bought. Earn it instead!';
  end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  if private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You already have this'; end if;
  perform private.pay(v_uid, -i.price, 0, 'buy:' || p_kind || ':' || p_id);
  update public.player_progress set owned = array_append(owned, p_kind || ':' || p_id) where user_id = v_uid;
  return public.my_progress();
end;
$$;

create or replace function public.shop_buy_gems(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_g int := private.gem_price(p_kind, p_id);
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if v_g is null then raise exception 'That item isn''t sold for gems'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  if private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You already have this'; end if;
  perform private.pay(v_uid, 0, -v_g, 'buy:' || p_kind || ':' || p_id);
  update public.player_progress set owned = array_append(owned, p_kind || ':' || p_id) where user_id = v_uid;
  return public.my_progress();
end;
$$;

create or replace function public.shop_equip(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('dice', 'theme', 'frame', 'title', 'sound') then raise exception 'Unknown item'; end if;
  perform private.ensure_progress(v_uid);
  if not private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You haven''t unlocked this yet'; end if;
  update public.player_progress set
    dice = case when p_kind = 'dice' then p_id else dice end,
    theme = case when p_kind = 'theme' then p_id else theme end,
    frame = case when p_kind = 'frame' then p_id else frame end,
    title = case when p_kind = 'title' then p_id else title end,
    sound = case when p_kind = 'sound' then p_id else sound end,
    updated_at = now()
  where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Buy items you use up, with coins or gems, 1 to 5 at a time.
create or replace function public.item_buy(p_item text, p_with text, p_qty int default 1)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c record; v_have int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_qty is null or p_qty not between 1 and 5 then raise exception 'Buy 1 to 5 at a time'; end if;
  select * into c from private.consumables() x where x.item = p_item;
  if not found then raise exception 'That item isn''t in the shop'; end if;
  select coalesce((select qty from public.player_items where user_id = v_uid and item = p_item), 0) into v_have;
  if v_have + p_qty > 20 then raise exception 'You can hold up to 20 of these'; end if;
  if p_with = 'gems' and c.gems is not null then perform private.pay(v_uid, 0, -c.gems * p_qty, 'item:' || p_item);
  elsif p_with = 'coins' and c.coins is not null then perform private.pay(v_uid, -c.coins * p_qty, 0, 'item:' || p_item);
  else raise exception 'This item can''t be bought that way'; end if;
  perform private.give_item(v_uid, p_item, p_qty);
  return public.my_progress();
end;
$$;

-- Use an item. Swaps and streak freezes are used for you when they're needed.
create or replace function public.item_use(p_item text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_left int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_item <> 'boost' then raise exception 'This one is used for you when you need it'; end if;
  perform private.ensure_progress(v_uid);
  if (select boost_games from public.player_progress where user_id = v_uid for update) >= 9 then
    raise exception 'You already have 9 boosted games waiting';
  end if;
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = p_item and qty > 0 returning qty into v_left;
  if not found then raise exception 'You don''t have one of these'; end if;
  update public.player_progress set boost_games = boost_games + 3, updated_at = now() where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- ---------- daily challenges, now with swaps ----------
create or replace function private.challenge_pool()
returns table (cid text, goal int, xp int, coins int)
language sql immutable set search_path = '' as $$
  values ('play3', 3, 40, 20), ('win2', 2, 60, 30), ('dsix2', 2, 50, 25), ('lastroll', 1, 80, 40),
    ('chain1', 1, 50, 25), ('score20', 1, 50, 25), ('ladders3', 3, 40, 20), ('snakewin', 1, 60, 30);
$$;

create or replace function private.challenges_for(p_day date)
returns table (cid text, goal int, xp int, coins int)
language sql immutable set search_path = '' as $$
  select c.cid, c.goal, c.xp, c.coins from private.challenge_pool() c order by md5(p_day::text || c.cid) limit 3;
$$;

-- One player's 3 challenges for a day: the day's 3, with any swaps they made.
create or replace function private.challenges_of(p_user uuid, p_day date)
returns table (slot int, cid text, goal int, xp int, coins int)
language sql stable security definer set search_path = '' as $$
  with base as (select row_number() over () as slot, b.cid from private.challenges_for(p_day) b)
  select b.slot::int, p.cid, p.goal, p.xp, p.coins
  from base b
  left join public.daily_swaps s on s.user_id = p_user and s.day = p_day and s.slot = b.slot
  join private.challenge_pool() p on p.cid = coalesce(s.cid, b.cid)
  order by b.slot;
$$;

-- Swap one of today's challenges for another. The first swap each day is free; after that it uses a
-- swap item, or 5 gems. Up to 3 swaps a day. A finished challenge can't be swapped.
create or replace function public.challenge_reroll(p_cid text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today(); p public.player_progress; v_slot int; v_new text; v_used int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  v_used := case when p.reroll_day = v_day then p.rerolls else 0 end;
  if v_used >= 3 then raise exception 'That''s 3 swaps today. New challenges come tomorrow.'; end if;
  select c.slot into v_slot from private.challenges_of(v_uid, v_day) c where c.cid = p_cid;
  if v_slot is null then raise exception 'That isn''t one of today''s challenges'; end if;
  if exists (select 1 from public.daily_challenges where user_id = v_uid and day = v_day and cid = p_cid and done_at is not null) then
    raise exception 'That one is already done';
  end if;
  select c.cid into v_new from private.challenge_pool() c
  where c.cid not in (select x.cid from private.challenges_of(v_uid, v_day) x)
  order by md5(v_day::text || c.cid || v_uid::text || v_used) limit 1;
  if v_new is null then raise exception 'No other challenge to swap in'; end if;
  if v_used > 0 then
    if exists (select 1 from public.player_items where user_id = v_uid and item = 'reroll' and qty > 0) then
      update public.player_items set qty = qty - 1 where user_id = v_uid and item = 'reroll';
    else
      perform private.pay(v_uid, 0, -5, 'swap');
    end if;
  end if;
  delete from public.daily_challenges where user_id = v_uid and day = v_day and cid = p_cid and done_at is null;
  insert into public.daily_swaps (user_id, day, slot, cid) values (v_uid, v_day, v_slot, v_new)
  on conflict (user_id, day, slot) do update set cid = excluded.cid;
  update public.player_progress set reroll_day = v_day, rerolls = v_used + 1 where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Every saved game with 2 or more players pays coins (double with a boost) and moves the player's challenges.
-- Finishing all 3 challenges in a day pays 5 gems.
create or replace function private.reward_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date; v_pay int; v_boost int;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    select boost_games into v_boost from public.player_progress where user_id = v_uid for update;
    v_pay := 10 + case when (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false) then 15 else 0 end;
    perform private.why(case when v_boost > 0 then 'game_boost:' else 'game:' end || new.room_code);
    update public.player_progress
    set coins = coins + v_pay * case when v_boost > 0 then 2 else 1 end, boost_games = greatest(0, boost_games - 1), updated_at = now()
    where user_id = v_uid;
    for c in select * from private.challenges_of(v_uid, v_day) loop
      v_step := private.challenge_step(c.cid, new, x);
      if v_step > 0 then
        insert into public.daily_challenges as d (user_id, day, cid, progress, goal)
        values (v_uid, v_day, c.cid, least(v_step, c.goal), c.goal)
        on conflict (user_id, day, cid) do update set progress = least(d.goal, d.progress + v_step)
        returning progress, done_at into v_prog, v_done;
        if v_prog >= c.goal and v_done is null then
          update public.daily_challenges set done_at = now() where user_id = v_uid and day = v_day and cid = c.cid;
          perform private.why('challenge:' || c.cid);
          update public.player_progress set bonus_xp = bonus_xp + c.xp, coins = coins + c.coins, updated_at = now() where user_id = v_uid;
          if (select count(*) from private.challenges_of(v_uid, v_day) a
              join public.daily_challenges d on d.user_id = v_uid and d.day = v_day and d.cid = a.cid and d.done_at is not null) = 3 then
            perform private.pay(v_uid, 0, 5, 'all_challenges');
          end if;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;

-- ---------- daily reward, with streak freezes ----------
-- Days missed since the last claim that freezes would have to cover (0 = the streak is fine).
create or replace function private.missed_days(p public.player_progress)
returns int language sql stable set search_path = '' as $$
  select case when p.last_claim is null then 0 else greatest(0, private.today() - p.last_claim - 1) end;
$$;

create or replace function public.claim_daily()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_today date := private.today();
  v_streak int; v_day int; v_coins int; v_xp int; v_miss int; v_frz int; v_used int := 0; v_gems int := 0;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.last_claim = v_today then raise exception 'You already claimed today''s reward. Come back tomorrow!'; end if;
  v_miss := private.missed_days(p);
  v_frz := coalesce((select qty from public.player_items where user_id = v_uid and item = 'freeze'), 0);
  if p.last_claim is null then v_streak := 1;
  elsif v_miss = 0 then v_streak := p.streak + 1;
  elsif v_miss <= 3 and v_frz >= v_miss and p.streak > 0 then
    v_used := v_miss; v_streak := p.streak + 1;
    update public.player_items set qty = qty - v_miss where user_id = v_uid and item = 'freeze';
  else v_streak := 1; end if;
  v_day := ((v_streak - 1) % 7) + 1;
  v_coins := (array[20, 25, 30, 35, 40, 50, 150])[v_day];
  v_xp := case when v_day = 7 then 100 else 10 end;
  if v_day = 7 then v_gems := 10; end if;
  perform private.why('daily');
  update public.player_progress
  set coins = coins + v_coins, gems = gems + v_gems, bonus_xp = bonus_xp + v_xp, streak = v_streak, best_streak = greatest(best_streak, v_streak),
      last_claim = v_today, updated_at = now()
  where user_id = v_uid;
  return jsonb_build_object('day', v_day, 'coins', v_coins, 'gems', v_gems, 'xp', v_xp, 'streak', v_streak, 'freezes_used', v_used);
end;
$$;

-- ---------- money in and out ----------
-- Low on coins? Once a day, a player with fewer than 100 coins is topped up to 200.
create or replace function public.claim_topup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.coins >= 100 then raise exception 'The top-up is for when you have fewer than 100 coins'; end if;
  if p.last_topup = private.today() then raise exception 'You''ve had today''s top-up. Come back tomorrow!'; end if;
  update public.player_progress set last_topup = private.today() where user_id = v_uid;
  perform private.pay(v_uid, 200 - p.coins, 0, 'topup');
  return public.my_progress();
end;
$$;

-- Swap gems for coins: 10 gems for 300 coins, 1 to 10 packs at a time.
create or replace function public.gems_to_coins(p_packs int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_packs is null or p_packs not between 1 and 10 then raise exception 'Pick 1 to 10 packs'; end if;
  perform private.pay(v_uid, 0, -10 * p_packs, 'exchange');
  perform private.pay(v_uid, 300 * p_packs, 0, 'exchange');
  return public.my_progress();
end;
$$;

-- The latest 50 lines of your wallet, older ones with p_before.
create or replace function public.wallet_history(p_before bigint default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'at', w.at, 'coins', w.coins, 'gems', w.gems,
      'coins_after', w.coins_after, 'gems_after', w.gems_after, 'why', w.why) order by w.id desc), '[]'::jsonb)
  from (select * from public.wallet_log where user_id = (select auth.uid()) and (p_before is null or id < p_before)
        order by id desc limit 50) w;
$$;

-- ---------- table stakes ----------
-- The host of a friends' room picks the stake in the lobby. 0 is a free table.
create or replace function public.room_set_stake(p_room uuid, p_stake int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Stakes are for friends'' rooms and quick matches'; end if;
  if r.status = 'playing' then raise exception 'Change the stake between games'; end if;
  if p_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  update public.game_rooms set stake = p_stake, updated_at = now() where id = p_room;
  insert into public.room_events (room_id, user_id, round, kind, data) values (p_room, v_uid, r.round, 'stake', jsonb_build_object('stake', p_stake));
end;
$$;

-- When a game with a stake starts, every player puts the stake in the pot. If anyone can't, it doesn't start.
create or replace function private.take_stakes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record; v_c int; v_n int := 0;
begin
  if new.status <> 'playing' or old.status = 'playing' or coalesce(new.stake, 0) = 0 or new.match_id is not null then return new; end if;
  for p in select * from public.room_players where room_id = new.id order by seat loop
    perform private.ensure_progress(p.user_id);
    select coins into v_c from public.player_progress where user_id = p.user_id for update;
    if v_c < new.stake then raise exception '% doesn''t have % coins for this table', p.name, new.stake; end if;
  end loop;
  for p in select * from public.room_players where room_id = new.id order by seat loop
    perform private.pay(p.user_id, -new.stake, 0, 'stake:' || new.code);
    update public.room_players set staked = new.stake where room_id = new.id and user_id = p.user_id;
    v_n := v_n + 1;
  end loop;
  new.pot := coalesce(old.pot, 0) + new.stake * v_n;
  return new;
end;
$$;
drop trigger if exists game_rooms_take_stakes on public.game_rooms;
create trigger game_rooms_take_stakes before update of status on public.game_rooms
  for each row execute function private.take_stakes();

-- When the game is saved, the winner takes the pot (a tie splits it). A player who left gets nothing back.
create or replace function private.pay_pot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_win uuid[]; v_share int; v_rest int; k int;
begin
  if new.room_id is null then return new; end if;
  select * into r from public.game_rooms where id = new.room_id for update;
  if not found or r.pot <= 0 then return new; end if;
  select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win
  from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1 and not coalesce((e ->> 'forfeit')::boolean, false);
  if v_win is null then
    select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1;
  end if;
  if v_win is not null then
    v_share := r.pot / cardinality(v_win); v_rest := r.pot - v_share * cardinality(v_win);
    for k in 1 .. cardinality(v_win) loop
      perform private.pay(v_win[k], v_share + case when k = 1 then v_rest else 0 end, 0, 'pot:' || r.code);
    end loop;
    insert into public.room_events (room_id, round, kind, data) values (r.id, r.round, 'pot',
      jsonb_build_object('pot', r.pot, 'each', v_share, 'names', (select jsonb_agg(e ->> 'name') from jsonb_array_elements(new.players) e where (e ->> 'user_id')::uuid = any (v_win))));
  end if;
  update public.game_rooms set pot = 0 where id = r.id;
  update public.room_players set staked = 0 where room_id = r.id;
  return new;
end;
$$;
drop trigger if exists game_results_pay_pot on public.game_results;
create trigger game_results_pay_pot after insert on public.game_results
  for each row execute function private.pay_pot();

-- A room that goes away mid-game gives every stake back, and shares out what players who left put in.
create or replace function private.refund_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record; v_n int; v_left int; v_share int; k int := 0;
begin
  if old.pot <= 0 then return old; end if;
  select count(*) into v_n from public.room_players where room_id = old.id and staked > 0;
  v_left := old.pot - coalesce((select sum(staked) from public.room_players where room_id = old.id), 0);
  v_share := case when v_n > 0 then v_left / v_n else 0 end;
  for p in select * from public.room_players where room_id = old.id and staked > 0 order by seat loop
    k := k + 1;
    perform private.pay(p.user_id, p.staked + v_share + case when k = 1 then v_left - v_share * v_n else 0 end, 0, 'refund:' || old.code);
  end loop;
  update public.room_players set staked = 0 where room_id = old.id;
  return old;
end;
$$;
drop trigger if exists game_rooms_refund on public.game_rooms;
create trigger game_rooms_refund before delete on public.game_rooms
  for each row execute function private.refund_room();

-- A player who leaves a game in play loses their stake (it stays in the pot). Anywhere else, it comes back.
create or replace function private.refund_player()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_st text; v_code text;
begin
  if old.staked <= 0 then return old; end if;
  select status, code into v_st, v_code from public.game_rooms where id = old.room_id;
  if v_st = 'playing' then return old; end if;
  perform private.pay(old.user_id, old.staked, 0, 'refund:' || coalesce(v_code, 'room'));
  update public.game_rooms set pot = greatest(0, pot - old.staked) where id = old.room_id;
  return old;
end;
$$;
drop trigger if exists room_players_refund on public.room_players;
create trigger room_players_refund before delete on public.room_players
  for each row execute function private.refund_player();

-- Quick match, now with an optional stake. Only players at the same stake are matched. Ranked is always free.
drop function if exists public.quick_match(text, boolean);
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake int default 0)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake int := coalesce(p_stake, 0);
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes') then raise exception 'Unknown game'; end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if v_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  perform private.ensure_progress(v_uid);
  if v_stake > 0 and (select coins from public.player_progress where user_id = v_uid) < v_stake then
    raise exception 'You need % coins for this table', v_stake;
  end if;
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.created_at > now() - interval '3 minutes'
    and g.host_id <> v_uid and (select count(*) from public.room_players p where p.room_id = g.id) < g.max_players
  order by g.created_at limit 1 for update skip locked;
  if found then
    insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(),
      (select coalesce(max(seat) + 1, 0) from public.room_players where room_id = r.id));
    insert into public.room_events (room_id, user_id, round, kind) values (r.id, v_uid, r.round, 'join');
    update public.room_players set score = 0, state = '{}'::jsonb where room_id = r.id;
    update public.game_rooms set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = r.id)
    where id = r.id;
    insert into public.room_events (room_id, round, kind) values (r.id, r.round + 1, 'start');
    return r.code;
  end if;
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind, stake)
  values (v_code, p_game, case when p_ranked then 'Ranked match' when v_stake > 0 then 'Quick match · ' || v_stake || ' coins' else 'Quick match' end,
          v_uid, private.clean_rules(p_game, '{}'::jsonb), 2, v_kind, v_stake)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

-- ---------- tournament entry fees ----------
-- The organiser sets a fee before anyone else joins. Everyone pays it when they join; the champion takes
-- 70% of the pot and the other finalist 30% (all of it when there is no final). Leaving before the start,
-- or the tournament being deleted before it ends, gives the fee back.
create or replace function public.tournament_set_fee(p_t uuid, p_fee int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; p record;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.host_id <> v_uid then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if t.format = 'clubs' then raise exception 'Club matches are free to play'; end if;
  if p_fee not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  if exists (select 1 from public.tournament_players where tournament_id = p_t and user_id <> t.host_id) then
    raise exception 'Set the fee before anyone else joins';
  end if;
  for p in select * from public.tournament_players where tournament_id = p_t loop
    if p.paid > 0 then perform private.pay(p.user_id, p.paid, 0, 'refund:' || t.code); end if;
    if p_fee > 0 then perform private.pay(p.user_id, -p_fee, 0, 'fee:' || t.code); end if;
    update public.tournament_players set paid = p_fee where tournament_id = p_t and user_id = p.user_id;
  end loop;
  update public.tournaments set entry_fee = p_fee, pot = p_fee * (select count(*) from public.tournament_players where tournament_id = p_t), updated_at = now()
  where id = p_t;
end;
$$;

create or replace function private.take_fee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = new.tournament_id for update;
  if not found or t.entry_fee <= 0 then return new; end if;
  perform private.pay(new.user_id, -t.entry_fee, 0, 'fee:' || t.code);
  new.paid := t.entry_fee;
  update public.tournaments set pot = pot + t.entry_fee where id = t.id;
  return new;
end;
$$;
drop trigger if exists tournament_players_fee on public.tournament_players;
create trigger tournament_players_fee before insert on public.tournament_players
  for each row execute function private.take_fee();

create or replace function private.refund_fee()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if old.paid <= 0 then return old; end if;
  select * into t from public.tournaments where id = old.tournament_id;
  if found and t.status <> 'registration' then return old; end if;
  perform private.pay(old.user_id, old.paid, 0, 'refund:' || coalesce(t.code, 'tournament'));
  if found then update public.tournaments set pot = greatest(0, pot - old.paid) where id = t.id; end if;
  return old;
end;
$$;
drop trigger if exists tournament_players_refund on public.tournament_players;
create trigger tournament_players_refund before delete on public.tournament_players
  for each row execute function private.refund_fee();

create or replace function private.refund_tournament()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  if old.status = 'finished' then return old; end if;
  for p in select * from public.tournament_players where tournament_id = old.id and paid > 0 loop
    perform private.pay(p.user_id, p.paid, 0, 'refund:' || old.code);
  end loop;
  update public.tournament_players set paid = 0 where tournament_id = old.id;
  return old;
end;
$$;
drop trigger if exists tournaments_refund on public.tournaments;
create trigger tournaments_refund before delete on public.tournaments
  for each row execute function private.refund_tournament();

-- A finished tournament: the prize money, and 25 gems for the champion.
create or replace function private.tournament_prize()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ru uuid; v_first int;
begin
  if new.status <> 'finished' or old.status = 'finished' then return new; end if;
  if new.champion_id is not null then perform private.pay(new.champion_id, 0, 25, 'champion:' || new.code); end if;
  if new.pot > 0 and new.champion_id is not null then
    if coalesce(new.format, 'knockout') = 'knockout' then
      select user_id into v_ru from public.tournament_players
      where tournament_id = new.id and user_id <> new.champion_id and out_round = new.rounds limit 1;
    end if;
    v_first := case when v_ru is null then new.pot else (new.pot * 7) / 10 end;
    perform private.pay(new.champion_id, v_first, 0, 'prize:' || new.code);
    if v_ru is not null then perform private.pay(v_ru, new.pot - v_first, 0, 'prize:' || new.code); end if;
    update public.tournaments set pot = 0 where id = new.id;
    update public.tournament_players set paid = 0 where tournament_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists tournaments_prize on public.tournaments;
create trigger tournaments_prize after update of status on public.tournaments
  for each row execute function private.tournament_prize();

-- What someone sees before joining now includes the fee.
create or replace function public.tournament_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.tournaments; v_club uuid := private.my_club_id();
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'rules', t.rules, 'status', t.status,
    'max_players', t.max_players, 'champion', t.champion_name, 'format', t.format,
    'club_a', t.club_a_name, 'club_b', t.club_b_name, 'fee', t.entry_fee, 'pot', t.pot,
    'can_join', t.format <> 'clubs' or (v_club is not null and v_club in (t.club_a, t.club_b)),
    'players', (select count(*) from public.tournament_players where tournament_id = t.id),
    'host', (select name from public.tournament_players where tournament_id = t.id and user_id = t.host_id),
    'member', exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = (select auth.uid())));
end;
$$;

-- ---------- gems for seasons ----------
create or replace function private.season_gems()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.pay(new.user_id, 0, (array[50, 30, 20])[new.place], 'season:' || new.season);
  return new;
end;
$$;
drop trigger if exists season_awards_gems on public.season_awards;
create trigger season_awards_gems after insert on public.season_awards
  for each row when (new.place between 1 and 3) execute function private.season_gems();

-- ---------- sticker packs ----------
create or replace function private.sticker_ok(p_user uuid, p_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_id in ('gg', 'lucky', 'toogood', 'nexttime', 'haha', 'ouch', 'hurry', 'wow')
    or (p_id in ('party', 'clutch', 'gl', 'oops') and private.item_unlocked(p_user, 'stickers', 'party'))
    or (p_id in ('crown', 'bow', 'boss', 'gem') and private.item_unlocked(p_user, 'stickers', 'royal'));
$$;

create or replace function public.room_say(p_room uuid, p_kind text, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text; v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
  if v_name is null then
    if not private.can_watch_room(p_room) then raise exception 'Join the room to chat'; end if;
    v_name := private.player_name();
  end if;
  if p_kind = 'emote' and v_body not in ('😂', '🔥', '👏', '😮', '😡', '🎉', '😭', '🙏') then raise exception 'Unknown emote'; end if;
  if p_kind = 'sticker' and not private.sticker_ok(v_uid, v_body) then raise exception 'Unlock this sticker pack in the locker first'; end if;
  if p_kind not in ('text', 'emote', 'sticker') then raise exception 'Unknown message kind'; end if;
  if v_body = '' then raise exception 'Type a message first'; end if;
  if char_length(v_body) > 200 then raise exception 'Keep it under 200 characters'; end if;
  if (select count(*) from public.room_messages where user_id = v_uid and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'Slow down a little';
  end if;
  insert into public.room_messages (room_id, user_id, name, kind, body) values (p_room, v_uid, v_name, p_kind, v_body) returning id into v_id;
  return v_id;
end;
$$;

-- ---------- Lucky dice ----------
-- A free mini-game: 3 plays a day. Roll 3 dice, keep any, roll the rest up to 2 more times, then cash in.
-- The server rolls every die and works out the prize.
create or replace function private.lucky_prize(d smallint[])
returns jsonb language plpgsql immutable set search_path = '' as $$
declare s int[] := array(select x from unnest(d) x order by x);
begin
  if s[1] = 6 and s[3] = 6 then return jsonb_build_object('kind', 'sixes', 'coins', 150, 'gems', 3); end if;
  if s[1] = s[3] then return jsonb_build_object('kind', 'triple', 'coins', 80, 'gems', 2); end if;
  if s[2] = s[1] + 1 and s[3] = s[2] + 1 then return jsonb_build_object('kind', 'straight', 'coins', 60, 'gems', 0, 'item', true); end if;
  if s[1] = s[2] or s[2] = s[3] then return jsonb_build_object('kind', 'pair', 'coins', 30, 'gems', 0); end if;
  return jsonb_build_object('kind', 'none', 'coins', s[1] + s[2] + s[3], 'gems', 0);
end;
$$;

create or replace function private.lucky_json(l public.lucky_plays, p_left int)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', l.id, 'dice', to_jsonb(l.dice), 'rerolls', l.rerolls, 'done', l.done, 'prize', l.prize,
    'preview', private.lucky_prize(l.dice), 'plays_left', p_left);
$$;

create or replace function public.lucky_start()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today(); p public.player_progress; l public.lucky_plays; v_used int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  v_used := case when p.lucky_day = v_day then p.lucky_plays else 0 end;
  select * into l from public.lucky_plays where user_id = v_uid and day = v_day and not done order by created_at desc limit 1;
  if found then return private.lucky_json(l, 3 - v_used); end if;
  if v_used >= 3 then raise exception 'That''s your 3 plays today. Come back tomorrow!'; end if;
  update public.player_progress set lucky_day = v_day, lucky_plays = v_used + 1 where user_id = v_uid;
  insert into public.lucky_plays (user_id, day, dice)
  values (v_uid, v_day, array[1 + floor(random() * 6), 1 + floor(random() * 6), 1 + floor(random() * 6)]::smallint[])
  returning * into l;
  delete from public.lucky_plays where user_id = v_uid and day < v_day - 7;
  return private.lucky_json(l, 2 - v_used);
end;
$$;

create or replace function public.lucky_reroll(p_id uuid, p_keep boolean[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l public.lucky_plays; k int; v_left int;
begin
  select * into l from public.lucky_plays where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'Start a play first'; end if;
  if l.done then raise exception 'This play is over'; end if;
  if l.rerolls <= 0 then raise exception 'No rolls left. Cash in!'; end if;
  if coalesce(cardinality(p_keep), 0) <> 3 then raise exception 'Say which dice to keep'; end if;
  if p_keep[1] and p_keep[2] and p_keep[3] then raise exception 'Let go of at least one die to roll'; end if;
  for k in 1 .. 3 loop
    if not coalesce(p_keep[k], false) then l.dice[k] := (1 + floor(random() * 6))::smallint; end if;
  end loop;
  update public.lucky_plays set dice = l.dice, rerolls = rerolls - 1 where id = p_id returning * into l;
  select 3 - case when lucky_day = private.today() then lucky_plays else 0 end into v_left from public.player_progress where user_id = v_uid;
  return private.lucky_json(l, v_left);
end;
$$;

create or replace function public.lucky_cash(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l public.lucky_plays; v_p jsonb; v_item text; v_left int;
begin
  select * into l from public.lucky_plays where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'Start a play first'; end if;
  if l.done then raise exception 'This play is already cashed in'; end if;
  v_p := private.lucky_prize(l.dice);
  if (v_p ->> 'item')::boolean then
    v_item := (array['reroll', 'freeze', 'boost'])[1 + floor(random() * 3)::int];
    perform private.give_item(v_uid, v_item, 1);
    v_p := v_p || jsonb_build_object('item', v_item);
  else
    v_p := v_p - 'item';
  end if;
  perform private.pay(v_uid, (v_p ->> 'coins')::int, (v_p ->> 'gems')::int, 'lucky');
  update public.lucky_plays set done = true, prize = v_p where id = p_id returning * into l;
  select 3 - case when lucky_day = private.today() then lucky_plays else 0 end into v_left from public.player_progress where user_id = v_uid;
  return private.lucky_json(l, v_left);
end;
$$;

-- ---------- everything the app shows, in one call ----------
-- Each new level pays 5 gems the first time you reach it.
create or replace function public.my_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_xp int; v_today date := private.today();
  v_streak int; v_next int; v_ch jsonb; v_unl jsonb; v_lvl int; v_items jsonb; v_miss int; v_frz int; v_used int; v_lucky jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  v_xp := private.xp_of(v_uid);
  v_lvl := 1 + v_xp / 100;
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.gem_level < v_lvl then
    update public.player_progress set gem_level = v_lvl where user_id = v_uid;
    perform private.pay(v_uid, 0, 5 * (v_lvl - p.gem_level), 'level:' || v_lvl);
    select * into p from public.player_progress where user_id = v_uid;
  end if;
  select coalesce(jsonb_object_agg(item, qty), '{}'::jsonb) into v_items from public.player_items where user_id = v_uid and qty > 0;
  v_frz := coalesce((v_items ->> 'freeze')::int, 0);
  v_miss := private.missed_days(p);
  -- A streak survives if yesterday (or today) was claimed, or freezes cover up to 3 missed days.
  v_streak := case when v_miss = 0 or (v_miss <= 3 and v_frz >= v_miss) then p.streak else 0 end;
  v_next := case when p.last_claim = v_today then null else (v_streak % 7) + 1 end;
  select coalesce(jsonb_agg(jsonb_build_object('id', c2.cid, 'goal', c2.goal, 'xp', c2.xp, 'coins', c2.coins,
      'progress', coalesce(d.progress, 0), 'done', d.done_at is not null) order by c2.slot), '[]'::jsonb)
    into v_ch
  from private.challenges_of(v_uid, v_today) c2
  left join public.daily_challenges d on d.user_id = v_uid and d.day = v_today and d.cid = c2.cid;
  select coalesce(jsonb_agg(s.kind || ':' || s.id), '[]'::jsonb) into v_unl
  from private.shop_items() s where private.item_unlocked(v_uid, s.kind, s.id);
  v_used := case when p.reroll_day = v_today then p.rerolls else 0 end;
  select private.lucky_json(l, 3 - case when p.lucky_day = v_today then p.lucky_plays else 0 end) into v_lucky
  from public.lucky_plays l where l.user_id = v_uid and l.day = v_today and not l.done order by l.created_at desc limit 1;
  return jsonb_build_object('coins', p.coins, 'gems', p.gems, 'xp', v_xp, 'level', v_lvl, 'into', v_xp % 100,
    'streak', v_streak, 'best_streak', p.best_streak, 'claimed_today', p.last_claim = v_today, 'next_day', v_next,
    'freeze_needed', case when v_miss > 0 and v_streak > 0 then v_miss else 0 end,
    'challenges', v_ch, 'unlocked', v_unl, 'items', v_items, 'boost_games', p.boost_games,
    'swaps_used', v_used, 'swap_cost', case when v_used = 0 then 'free' when coalesce((v_items ->> 'reroll')::int, 0) > 0 then 'item' else 'gems' end,
    'topup', p.coins < 100 and p.last_topup is distinct from v_today,
    'lucky_left', 3 - case when p.lucky_day = v_today then p.lucky_plays else 0 end, 'lucky', v_lucky,
    'equipped', jsonb_build_object('dice', p.dice, 'theme', p.theme, 'frame', p.frame, 'title', p.title, 'sound', p.sound),
    'today', v_today);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.why(text), private.log_wallet(), private.pay(uuid, int, int, text), private.give_item(uuid, text, int),
  private.gem_price(text, text), private.consumables(), private.challenge_pool(), private.challenges_of(uuid, date),
  private.missed_days(public.player_progress), private.take_stakes(), private.pay_pot(), private.refund_room(), private.refund_player(),
  private.take_fee(), private.refund_fee(), private.refund_tournament(), private.tournament_prize(), private.season_gems(),
  private.sticker_ok(uuid, text), private.lucky_prize(smallint[]), private.lucky_json(public.lucky_plays, int)
  from public, anon, authenticated;
revoke all on function public.shop_buy_gems(text, text), public.item_buy(text, text, int), public.item_use(text), public.challenge_reroll(text),
  public.claim_topup(), public.gems_to_coins(int), public.wallet_history(bigint), public.room_set_stake(uuid, int),
  public.quick_match(text, boolean, int), public.tournament_set_fee(uuid, int), public.lucky_start(), public.lucky_reroll(uuid, boolean[]),
  public.lucky_cash(uuid) from public, anon;
grant execute on function public.shop_buy_gems(text, text), public.item_buy(text, text, int), public.item_use(text), public.challenge_reroll(text),
  public.claim_topup(), public.gems_to_coins(int), public.wallet_history(bigint), public.room_set_stake(uuid, int),
  public.quick_match(text, boolean, int), public.tournament_set_fee(uuid, int), public.lucky_start(), public.lucky_reroll(uuid, boolean[]),
  public.lucky_cash(uuid) to authenticated;

-- ===== 0020_guests.sql =====
-- 0020: Play as a guest. Run this once in the Supabase SQL editor, after 0001-0019. It is safe to run again.
--
-- Guests sign in with Supabase's anonymous sign-in (turn it on under Authentication > Sign In / Providers).
-- A guest can play the computer, join friends' rooms by link or code, play quick casual matches, chat and talk.
-- A guest can't play ranked, put coins on a table, enter tournaments, join clubs, add friends, upload a photo
-- or spend gems, and doesn't show on the leaderboard or in player search. Saving progress (adding an email)
-- turns the guest into a normal account with everything kept, and these limits go away by themselves.
-- Guests who haven't opened the app for 30 days are deleted once a day.
--
-- The limits are checked here on the server, on the tables themselves, so no app or script can get round them.

-- ---------- who is a guest ----------
create or replace function private.is_guest(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.is_anonymous from auth.users u where u.id = p_user), false);
$$;

-- ---------- what guests can't join ----------
create or replace function private.guest_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_table_name = 'tournament_players' then
    if private.is_guest(new.user_id) then raise exception 'Save your progress to play tournaments'; end if;
  elsif tg_table_name = 'club_members' then
    if private.is_guest(new.user_id) then raise exception 'Save your progress to join a club'; end if;
  elsif tg_table_name = 'friendships' then
    if private.is_guest(new.requester_id) then raise exception 'Save your progress to add friends'; end if;
    if private.is_guest(new.addressee_id) then raise exception 'That player is a guest, so they can''t be added as a friend yet'; end if;
  elsif tg_table_name = 'room_players' then
    if private.is_guest(new.user_id) then
      select g.kind, g.stake into r from public.game_rooms g where g.id = new.room_id;
      if r.kind = 'ranked' then raise exception 'Save your progress to play ranked'; end if;
      if coalesce(r.stake, 0) > 0 then raise exception 'Guests play at free tables. Save your progress to play for coins'; end if;
    end if;
  elsif tg_table_name = 'game_rooms' then
    if new.stake > 0 and new.stake is distinct from old.stake then
      select p.name into r from public.room_players p where p.room_id = new.id and private.is_guest(p.user_id) limit 1;
      if found then raise exception '% is a guest, so this table stays free', r.name; end if;
    end if;
  elsif tg_table_name = 'player_progress' then
    if new.gems < old.gems and private.is_guest(new.user_id) then raise exception 'Save your progress to spend gems'; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guest_guard on public.tournament_players;
create trigger guest_guard before insert on public.tournament_players for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.club_members;
create trigger guest_guard before insert on public.club_members for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.friendships;
create trigger guest_guard before insert on public.friendships for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.room_players;
create trigger guest_guard before insert on public.room_players for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.game_rooms;
create trigger guest_guard before update of stake on public.game_rooms for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.player_progress;
create trigger guest_guard before update of gems on public.player_progress for each row execute function private.guest_guard();

-- ---------- photos: saved accounts only ----------
drop policy if exists "Players upload their own photo" on storage.objects;
create policy "Players upload their own photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Players replace their own photo" on storage.objects;
create policy "Players replace their own photo" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false);

create or replace function private.avatar_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.avatar_path is not null and new.avatar_path is distinct from old.avatar_path and private.is_guest(new.user_id) then
    raise exception 'Save your progress to add a photo';
  end if;
  return new;
end;
$$;
drop trigger if exists avatar_guard on public.profiles;
create trigger avatar_guard before update of avatar_path on public.profiles for each row execute function private.avatar_guard();

-- ---------- leaderboard and search: saved accounts only ----------
create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all', p_results integer default null)
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
      and (p_results is null or r.rules ->> 'results' = p_results::text)
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  where exists (select 1 from auth.users u where u.id = pl.uid and not coalesce(u.is_anonymous, false))
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

create or replace function public.player_search(p_q text)
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_q text := lower(trim(coalesce(p_q, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if char_length(v_q) < 2 then return; end if;
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  return query
  select p.user_id, p.name, private.relation(v_uid, p.user_id),
    (select count(*)::int from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids))
  from public.profiles p
  where p.user_id <> v_uid and (lower(p.name) like '%' || v_q || '%' or p.friend_code = upper(trim(p_q)))
    and not private.is_guest(p.user_id)
  order by (p.friend_code = upper(trim(p_q))) desc, (lower(p.name) like v_q || '%') desc,
    (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)) desc, p.name
  limit 20;
end;
$$;

create or replace function public.friend_suggestions()
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if private.is_guest(v_uid) then return; end if;
  return query
  select x.uid, coalesce(p.name, x.nm), 'none'::text, x.n::int
  from (
    select (e ->> 'user_id')::uuid as uid, max(e ->> 'name') as nm, count(*) as n, max(g.finished_at) as last
    from public.game_results g cross join lateral jsonb_array_elements(g.players) e
    where v_uid = any(g.player_ids) and (e ->> 'user_id')::uuid <> v_uid
    group by 1
  ) x
  left join public.profiles p on p.user_id = x.uid
  where private.relation(v_uid, x.uid) = 'none'
    and exists (select 1 from auth.users u where u.id = x.uid and not coalesce(u.is_anonymous, false))
  order by x.last desc
  limit 10;
end;
$$;

-- ---------- last seen, and clearing out old guests ----------
alter table public.player_progress add column if not exists last_seen timestamptz;

-- The app calls this when it opens. It returns true for a guest.
create or replace function public.seen()
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  update public.player_progress set last_seen = now()
  where user_id = v_uid and (last_seen is null or last_seen < now() - interval '10 minutes');
  return private.is_guest(v_uid);
end;
$$;

-- Deletes guests who haven't opened the app for 30 days. Everything they had goes with them.
create or replace function private.clean_guests()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer := 0; v_id uuid;
begin
  for v_id in
    select u.id from auth.users u
    left join public.player_progress p on p.user_id = u.id
    where u.is_anonymous and u.created_at < now() - interval '30 days'
      and coalesce(p.last_seen, u.created_at) < now() - interval '30 days'
    order by u.created_at
    limit 500
  loop
    begin
      delete from auth.users where id = v_id;
      v_n := v_n + 1;
    exception when others then
      raise notice 'Guest % was not removed: %', v_id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

do $$
begin
  perform cron.unschedule('game-night-guests') where exists (select 1 from cron.job where jobname = 'game-night-guests');
  perform cron.schedule('game-night-guests', '17 3 * * *', 'select private.clean_guests()');
exception when others then raise notice 'Guest clean-up is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- privileges ----------
revoke all on function private.is_guest(uuid), private.guest_guard(), private.avatar_guard(), private.clean_guests()
  from public, anon, authenticated;
revoke all on function public.seen(), public.leaderboard(text, timestamptz, text, integer), public.player_search(text),
  public.friend_suggestions() from public, anon;
grant execute on function public.seen(), public.leaderboard(text, timestamptz, text, integer), public.player_search(text),
  public.friend_suggestions() to authenticated;

-- ===== 0021_guest_cleanup_guard.sql =====
-- 0021: Make sure the nightly guest clean-up can never touch a saved account. Run this once in the Supabase
-- SQL editor, after 0001-0020. It is safe to run again.
--
-- A guest who saves their progress stops being anonymous, so 0020 already skipped them. This adds two more
-- checks so a saved account is never removed even if a flag were wrong: the account has no email, and no
-- sign-in (email or Google) is linked to it. Each delete checks again, inside the same statement.

create or replace function private.clean_guests()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer := 0; v_id uuid;
begin
  for v_id in
    select u.id from auth.users u
    left join public.player_progress p on p.user_id = u.id
    where u.is_anonymous and u.email is null
      and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'anonymous')
      and u.created_at < now() - interval '30 days'
      and coalesce(p.last_seen, u.created_at) < now() - interval '30 days'
    order by u.created_at
    limit 500
  loop
    begin
      delete from auth.users u where u.id = v_id and u.is_anonymous and u.email is null
        and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'anonymous');
      if found then v_n := v_n + 1; end if;
    exception when others then
      raise notice 'Guest % was not removed: %', v_id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

revoke all on function private.clean_guests() from public, anon, authenticated;

-- ===== 0022_client_errors.sql =====
-- 0022: Crash reports. Run this once in the Supabase SQL editor, after 0001-0021. It is safe to run again.
--
-- When the app hits an error on a player's phone, it sends a short report here: the message, where it
-- happened, the browser and the app version. Nothing else about the player is kept besides their user id.
-- Players can only send reports, never read them. To look at them: SQL Editor >
--   select at, message, source, line, url, agent from public.client_errors order by at desc limit 50;
-- Reports older than 30 days are removed every night.

create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  message text not null,
  source text,
  line integer,
  col integer,
  stack text,
  url text,
  agent text,
  app_version text
);
create index if not exists client_errors_at on public.client_errors (at desc);
create index if not exists client_errors_user_at on public.client_errors (user_id, at desc);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from public, anon, authenticated;

-- Sends one report. At most 20 per player per hour; anything over that is dropped without an error.
create or replace function public.log_client_error(
  p_message text, p_source text default null, p_line integer default null, p_col integer default null,
  p_stack text default null, p_url text default null, p_agent text default null, p_version text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_msg text := left(btrim(coalesce(p_message, '')), 500);
  -- keep the address and the app's screen (#/room/...), never a query or any other #part, which can carry sign-in tokens
  v_url text := split_part(coalesce(p_url, ''), '?', 1);
begin
  if position('#' in v_url) > 0 and substr(v_url, position('#' in v_url) + 1, 1) <> '/' then v_url := split_part(v_url, '#', 1); end if;
  if v_uid is null or v_msg = '' then return false; end if;
  if (select count(*) from public.client_errors e where e.user_id = v_uid and e.at > now() - interval '1 hour') >= 20 then
    return false;
  end if;
  insert into public.client_errors (user_id, message, source, line, col, stack, url, agent, app_version)
  values (v_uid, v_msg,
    nullif(left(btrim(coalesce(p_source, '')), 300), ''),
    case when p_line between 0 and 10000000 then p_line end,
    case when p_col between 0 and 10000000 then p_col end,
    nullif(left(coalesce(p_stack, ''), 2000), ''),
    nullif(left(v_url, 300), ''),
    nullif(left(btrim(coalesce(p_agent, '')), 300), ''),
    nullif(left(btrim(coalesce(p_version, '')), 40), ''));
  return true;
end;
$$;

create or replace function private.clean_client_errors()
returns integer language sql security definer set search_path = '' as $$
  with d as (delete from public.client_errors where at < now() - interval '30 days' returning 1)
  select count(*)::integer from d;
$$;

do $$
begin
  perform cron.unschedule('game-night-errors') where exists (select 1 from cron.job where jobname = 'game-night-errors');
  perform cron.schedule('game-night-errors', '37 3 * * *', 'select private.clean_client_errors()');
exception when others then raise notice 'Crash report clean-up is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

revoke all on function private.clean_client_errors() from public, anon, authenticated;
revoke all on function public.log_client_error(text, text, integer, integer, text, text, text, text) from public, anon;
grant execute on function public.log_client_error(text, text, integer, integer, text, text, text, text) to authenticated;

-- ===== 0023_fair_play.sql =====
-- 0023: Fair dice check and the emote list. Run this once in the Supabase SQL editor, after 0001-0022.
-- It is safe to run again.
--
-- Every roll in an online game is already made on the server (dice_roll, snakes_roll and the automatic
-- roll all call random() inside the database, with the room locked and the turn checked). No phone sends
-- a number, and nobody sees a roll before it is saved. This file adds a way for players to see that:
--   * dice_tally keeps a running count of every face rolled in online games, per day and game, and
--     player_dice_tally the same per player. A trigger on room_events fills both, so the counts stay
--     even after old rooms are cleared.
--   * dice_stats(p_game, p_days) returns the counts for everyone, and your own, for the Fair dice page.
-- It also adds emote_sets, the quick emojis and phrases players can send during a game (step 4), kept in a
-- table so an admin panel can change them later.

-- ---------- dice tallies ----------
create table if not exists public.dice_tally (
  day date not null,
  game text not null,
  face smallint not null check (face between 1 and 6),
  n bigint not null default 0,
  primary key (day, game, face)
);
create table if not exists public.player_dice_tally (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null,
  face smallint not null check (face between 1 and 6),
  n bigint not null default 0,
  primary key (user_id, game, face)
);
alter table public.dice_tally enable row level security;
alter table public.player_dice_tally enable row level security;
revoke all on public.dice_tally, public.player_dice_tally from public, anon, authenticated;

create or replace function private.count_dice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_game text; v_faces smallint[];
begin
  if new.kind <> 'roll' or jsonb_typeof(new.data -> 'dice') <> 'array' then return null; end if;
  select r.game into v_game from public.game_rooms r where r.id = new.room_id;
  v_faces := array(select x::smallint from jsonb_array_elements_text(new.data -> 'dice') x where x ~ '^[1-6]$');
  if v_game is null or cardinality(v_faces) = 0 then return null; end if;
  insert into public.dice_tally as t (day, game, face, n)
  select (new.created_at at time zone 'utc')::date, v_game, f, count(*) from unnest(v_faces) f group by f
  on conflict (day, game, face) do update set n = t.n + excluded.n;
  if new.user_id is not null then
    insert into public.player_dice_tally as t (user_id, game, face, n)
    select new.user_id, v_game, f, count(*) from unnest(v_faces) f group by f
    on conflict (user_id, game, face) do update set n = t.n + excluded.n;
  end if;
  return null;
end;
$$;

drop trigger if exists room_events_count_dice on public.room_events;
create trigger room_events_count_dice after insert on public.room_events
  for each row when (new.kind = 'roll') execute function private.count_dice();

-- Count the rolls already saved, once (only when the tallies are still empty).
do $$
begin
  if not exists (select 1 from public.dice_tally) then
    insert into public.dice_tally (day, game, face, n)
    select (e.created_at at time zone 'utc')::date, r.game, x::smallint, count(*)
    from public.room_events e join public.game_rooms r on r.id = e.room_id,
         jsonb_array_elements_text(case when jsonb_typeof(e.data -> 'dice') = 'array' then e.data -> 'dice' else '[]'::jsonb end) x
    where e.kind = 'roll' and x ~ '^[1-6]$'
    group by 1, 2, 3;
    insert into public.player_dice_tally (user_id, game, face, n)
    select e.user_id, r.game, x::smallint, count(*)
    from public.room_events e join public.game_rooms r on r.id = e.room_id,
         jsonb_array_elements_text(case when jsonb_typeof(e.data -> 'dice') = 'array' then e.data -> 'dice' else '[]'::jsonb end) x
    where e.kind = 'roll' and e.user_id is not null and x ~ '^[1-6]$'
      and exists (select 1 from auth.users u where u.id = e.user_id)
    group by 1, 2, 3;
  end if;
end $$;

-- Faces rolled in online games: everyone over the last p_days days (1-365), and you over all time.
-- p_game: 'double_six', 'snakes' or null for both.
create or replace function public.dice_stats(p_game text default null, p_days integer default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  with f as (select g as face from generate_series(1, 6) g),
  a as (select t.face, sum(t.n)::bigint n from public.dice_tally t
        where (p_game is null or t.game = p_game)
          and t.day >= (now() at time zone 'utc')::date - (least(greatest(coalesce(p_days, 30), 1), 365) - 1)
        group by t.face),
  m as (select t.face, sum(t.n)::bigint n from public.player_dice_tally t
        where t.user_id = (select auth.uid()) and (p_game is null or t.game = p_game)
        group by t.face)
  select jsonb_build_object(
    'all', (select jsonb_agg(coalesce(a.n, 0) order by f.face) from f left join a on a.face = f.face),
    'mine', (select jsonb_agg(coalesce(m.n, 0) order by f.face) from f left join m on m.face = f.face),
    'days', least(greatest(coalesce(p_days, 30), 1), 365),
    'game', p_game);
$$;

-- ---------- quick emotes and phrases (used from step 4) ----------
create table if not exists public.emote_sets (
  id text primary key,
  kind text not null check (kind in ('emoji', 'phrase')),
  value text not null check (char_length(value) between 1 and 40),
  sort integer not null default 0,
  active boolean not null default true
);
alter table public.emote_sets enable row level security;
revoke all on public.emote_sets from public, anon, authenticated;
grant select on public.emote_sets to authenticated;
drop policy if exists "Everyone signed in can see the emotes" on public.emote_sets;
create policy "Everyone signed in can see the emotes" on public.emote_sets for select to authenticated using (active);

insert into public.emote_sets (id, kind, value, sort) values
  ('e_clap', 'emoji', '👏', 1), ('e_fire', 'emoji', '🔥', 2), ('e_wow', 'emoji', '😮', 3),
  ('e_luck', 'emoji', '🍀', 4), ('e_laugh', 'emoji', '😂', 5), ('e_cry', 'emoji', '😭', 6),
  ('p_nice', 'phrase', 'Nice roll!', 1), ('p_gg', 'phrase', 'Good game', 2),
  ('p_close', 'phrase', 'So close!', 3), ('p_turn', 'phrase', 'Your turn', 4)
on conflict (id) do nothing;

-- ---------- privileges ----------
revoke all on function private.count_dice() from public, anon, authenticated;
revoke all on function public.dice_stats(text, integer) from public, anon;
grant execute on function public.dice_stats(text, integer) to authenticated;

-- ===== 0024_room_bots.sql =====
-- 0024: Bots in friendly rooms. Run this once in the Supabase SQL editor, after 0001-0023. It is safe to run again.
--
-- The host of a friendly room (not quick, ranked or tournament, and a free table) can add bots before the game
-- starts. In a game that has a bot, a bot also takes over the seat (and score) of a player who leaves, so the game
-- goes on for the others. Bots roll on their own about a second
-- and a half into their turn. A game with a bot in it plays like practice: it isn't saved to history, the
-- leaderboard, ranked, coins, gems, clubs or badges.
--
-- Bots are six fixed accounts with no email and no password, so nobody can sign in as one. Their names and the
-- settings (on or off, how fast they roll, which games, how many per room) are in bot_settings and bot_config, so an
-- admin panel can change them later.

-- ---------- settings ----------
create table if not exists public.bot_config (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  delay_ms integer not null default 1400 check (delay_ms between 300 and 10000),
  games text[] not null default array['double_six', 'snakes'],
  max_per_room smallint not null default 3 check (max_per_room between 1 and 7)
);
insert into public.bot_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.bot_settings (
  user_id uuid primary key,
  name text not null check (char_length(name) between 1 and 24),
  sort integer not null default 0,
  active boolean not null default true
);

-- The bot accounts. Only columns that exist are filled, and the text columns Supabase's sign-in server reads are
-- set to '' rather than left empty, so the Users list in the dashboard keeps working.
do $$
declare
  b record; v_cols text[]; v_names text := ''; v_vals text := ''; c text;
  v_text text[] := array['encrypted_password', 'confirmation_token', 'recovery_token', 'email_change_token_new',
    'email_change', 'email_change_token_current', 'phone_change', 'phone_change_token', 'reauthentication_token'];
begin
  select array_agg(column_name::text) into v_cols from information_schema.columns where table_schema = 'auth' and table_name = 'users';
  for b in select * from (values
      ('b0700000-0000-4000-8000-000000000001'::uuid, 'Bot Ali', 1), ('b0700000-0000-4000-8000-000000000002'::uuid, 'Bot Zara', 2),
      ('b0700000-0000-4000-8000-000000000003'::uuid, 'Bot Raza', 3), ('b0700000-0000-4000-8000-000000000004'::uuid, 'Bot Hina', 4),
      ('b0700000-0000-4000-8000-000000000005'::uuid, 'Bot Faiz', 5), ('b0700000-0000-4000-8000-000000000006'::uuid, 'Bot Mehr', 6)) t(id, name, sort)
  loop
    if not exists (select 1 from auth.users where id = b.id) then
      v_names := 'id, raw_user_meta_data'; v_vals := format('%L::uuid, %L::jsonb', b.id, jsonb_build_object('name', b.name, 'bot', true));
      if 'raw_app_meta_data' = any(v_cols) then v_names := v_names || ', raw_app_meta_data'; v_vals := v_vals || ', ''{"provider":"bot","providers":[]}''::jsonb'; end if;
      if 'aud' = any(v_cols) then v_names := v_names || ', aud'; v_vals := v_vals || ', ''authenticated'''; end if;
      if 'role' = any(v_cols) then v_names := v_names || ', role'; v_vals := v_vals || ', ''authenticated'''; end if;
      if 'instance_id' = any(v_cols) then v_names := v_names || ', instance_id'; v_vals := v_vals || ', ''00000000-0000-0000-0000-000000000000''::uuid'; end if;
      if 'is_anonymous' = any(v_cols) then v_names := v_names || ', is_anonymous'; v_vals := v_vals || ', false'; end if;
      if 'created_at' = any(v_cols) then v_names := v_names || ', created_at'; v_vals := v_vals || ', now()'; end if;
      if 'updated_at' = any(v_cols) then v_names := v_names || ', updated_at'; v_vals := v_vals || ', now()'; end if;
      foreach c in array v_text loop
        if c = any(v_cols) then v_names := v_names || ', ' || quote_ident(c); v_vals := v_vals || ', '''''; end if;
      end loop;
      execute format('insert into auth.users (%s) values (%s)', v_names, v_vals);
    end if;
    insert into public.bot_settings (user_id, name, sort) values (b.id, b.name, b.sort) on conflict (user_id) do nothing;
  end loop;
end $$;

alter table public.bot_config enable row level security;
alter table public.bot_settings enable row level security;
revoke all on public.bot_config, public.bot_settings from public, anon, authenticated;
grant select on public.bot_config, public.bot_settings to authenticated;
drop function if exists public.room_bot_takeover(uuid, uuid);
drop policy if exists "Everyone signed in can see the bot settings" on public.bot_config;
create policy "Everyone signed in can see the bot settings" on public.bot_config for select to authenticated using (true);
drop policy if exists "Everyone signed in can see the bots" on public.bot_settings;
create policy "Everyone signed in can see the bots" on public.bot_settings for select to authenticated using (true);

create or replace function private.is_bot(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bot_settings b where b.user_id = p_uid);
$$;
create or replace function private.has_bots(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_players p join public.bot_settings b on b.user_id = p.user_id where p.room_id = p_room);
$$;

-- ---------- adding and removing bots ----------
create or replace function private.free_bot(p_room uuid)
returns public.bot_settings language sql stable security definer set search_path = '' as $$
  select b.* from public.bot_settings b
  where b.active and not exists (select 1 from public.room_players p where p.room_id = p_room and p.user_id = b.user_id)
  order by random() limit 1;
$$;

create or replace function public.room_add_bot(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; c public.bot_config; b public.bot_settings; v_seat int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into c from public.bot_config where id = 1;
  if not found or not c.enabled then raise exception 'Bots are turned off right now'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can add a bot'; end if;
  if r.kind <> 'casual' or r.match_id is not null then raise exception 'Bots can only join friendly rooms'; end if;
  if r.status <> 'lobby' then raise exception 'Add bots before the game starts'; end if;
  if r.stake > 0 then raise exception 'Bots only play at free tables'; end if;
  if not (r.game = any(c.games)) then raise exception 'Bots don''t play this game yet'; end if;
  if (select count(*) from public.room_players where room_id = p_room) >= r.max_players then raise exception 'The room is full'; end if;
  if (select count(*) from public.room_players p where p.room_id = p_room and private.is_bot(p.user_id)) >= c.max_per_room then
    raise exception 'This room has enough bots'; end if;
  b := private.free_bot(p_room);
  if b.user_id is null then raise exception 'No bot is free right now'; end if;
  select min(s) into v_seat from generate_series(0, r.max_players - 1) s
    where not exists (select 1 from public.room_players p where p.room_id = p_room and p.seat = s);
  insert into public.room_players (room_id, user_id, name, seat) values (p_room, b.user_id, b.name, v_seat);
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, b.user_id, v_seat, r.round, 'join', jsonb_build_object('name', b.name, 'bot', true));
  update public.game_rooms set updated_at = now() where id = p_room;
  return jsonb_build_object('user_id', b.user_id, 'name', b.name, 'seat', v_seat);
end;
$$;

create or replace function public.room_remove_bot(p_room uuid, p_bot uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can remove a bot'; end if;
  if r.status <> 'lobby' then raise exception 'Bots stay until the game ends'; end if;
  if not private.is_bot(p_bot) then raise exception 'That player isn''t a bot'; end if;
  delete from public.room_players where room_id = p_room and user_id = p_bot returning * into p;
  if not found then return false; end if;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, null, p.seat, r.round, 'leave', jsonb_build_object('name', p.name, 'bot', true));
  update public.game_rooms set updated_at = now() where id = p_room;
  return true;
end;
$$;

-- ---------- bots roll on their own ----------
-- Same as 0018, plus: on a bot's turn the deadline is only a moment away (it never moves later).
create or replace function private.set_turn_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_m smallint; v_bot_at timestamptz;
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
  if new.status = 'playing' and new.turn_seat is not null and exists (select 1 from public.room_players p
       join public.bot_settings b on b.user_id = p.user_id where p.room_id = new.id and p.seat = new.turn_seat) then
    v_bot_at := now() + make_interval(secs => coalesce((select delay_ms from public.bot_config where id = 1), 1400) / 1000.0);
    if new.turn_deadline is null or new.turn_deadline > v_bot_at then new.turn_deadline := v_bot_at; end if;
  end if;
  return new;
end;
$$;

-- Same as 0018, plus: a bot rolls as itself (not as "rolled for an away player"), and a game left with only bots ends.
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
  if private.is_bot(p.user_id) then
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return null;
    end if;
    if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, false); end if;
    return private.roll_for(p_room, p.user_id, false);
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

-- ---------- bot games don't count ----------
-- Same as 0018, but a game with a bot in it isn't saved (so no history, leaderboard, ranked, coins, clubs or badges).
create or replace function private.save_result(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  if private.has_bots(p_room) then return; end if;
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

-- ---------- leaving a game with bots ----------
-- Same as 0018, plus: in a friendly game that has a bot, a player who leaves is replaced by a free bot that keeps
-- their seat and score, as long as another person is still playing. The host is never handed to a bot.
create or replace function private.forfeit(p_room uuid, p_uid uuid, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; n int; m public.tournament_matches; v_next uuid; b public.bot_settings;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid for update;
  if not found or p.forfeit then return; end if;
  select count(*) into n from public.room_players where room_id = p_room and not forfeit;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'forfeit', jsonb_build_object('name', p.name, 'why', p_why));

  if r.kind = 'casual' and r.match_id is null and r.stake = 0 and private.has_bots(p_room) and not private.is_bot(p_uid)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p_uid and not o.forfeit and not private.is_bot(o.user_id))
     and coalesce((select enabled from public.bot_config where id = 1), false) then
    b := private.free_bot(p_room);
    if b.user_id is not null then
      update public.room_players set user_id = b.user_id, name = b.name, forfeit = false, missed = 0, seen_at = now()
      where room_id = p_room and user_id = p_uid;
      insert into public.room_events (room_id, user_id, seat, round, kind, data)
      values (p_room, b.user_id, p.seat, r.round, 'join', jsonb_build_object('name', b.name, 'bot', true, 'for', p.name));
      if r.host_id = p_uid then
        select user_id into v_next from public.room_players where room_id = p_room and not private.is_bot(user_id) and not forfeit order by seat limit 1;
        update public.game_rooms set host_id = v_next where id = p_room;
      end if;
      -- turn_deadline null lets the bot roll in a moment if it's that seat's turn
      update public.game_rooms set updated_at = now(), turn_deadline = case when turn_seat = p.seat then null else turn_deadline end where id = p_room;
      return;
    end if;
  end if;

  if n > 2 and r.match_id is null then
    -- Three or more players: they're out, and the others play on.
    delete from public.room_players where room_id = p_room and user_id = p_uid;
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return;
    end if;
    if r.host_id = p_uid then
      select user_id into v_next from public.room_players where room_id = p_room order by private.is_bot(user_id), seat limit 1;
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

-- Same as 0018, plus: a room left with only bots closes, and the host is never handed to a bot.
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

-- ---------- guards ----------
create or replace function private.bot_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'friendships' then
    if private.is_bot(new.requester_id) or private.is_bot(new.addressee_id) then raise exception 'Bots can''t be added as friends'; end if;
  elsif tg_table_name = 'game_rooms' then
    if new.stake > 0 and new.stake is distinct from old.stake and private.has_bots(new.id) then
      raise exception 'Remove the bots to play for coins'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists bot_guard on public.friendships;
create trigger bot_guard before insert on public.friendships for each row execute function private.bot_guard();
drop trigger if exists bot_guard on public.game_rooms;
create trigger bot_guard before update of stake on public.game_rooms for each row execute function private.bot_guard();

-- Same as 0020, without bots.
create or replace function public.player_search(p_q text)
returns table(user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_q text := lower(trim(coalesce(p_q, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if char_length(v_q) < 2 then return; end if;
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  return query
  select p.user_id, p.name, private.relation(v_uid, p.user_id),
    (select count(*)::int from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids))
  from public.profiles p
  where p.user_id <> v_uid and (lower(p.name) like '%' || v_q || '%' or p.friend_code = upper(trim(p_q)))
    and not private.is_guest(p.user_id) and not private.is_bot(p.user_id)
  order by (p.friend_code = upper(trim(p_q))) desc, (lower(p.name) like v_q || '%') desc,
    (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)) desc, p.name
  limit 20;
end;
$$;

-- ---------- privileges ----------
revoke all on function private.is_bot(uuid), private.has_bots(uuid), private.free_bot(uuid), private.bot_guard()
  from public, anon, authenticated;
revoke all on function public.room_add_bot(uuid), public.room_remove_bot(uuid, uuid) from public, anon;
grant execute on function public.room_add_bot(uuid), public.room_remove_bot(uuid, uuid) to authenticated;
revoke all on function public.player_search(text) from public, anon;
grant execute on function public.player_search(text) to authenticated;

-- ===== 0025_watch_friends.sql =====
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

-- ===== 0026_tier_rewards.sql =====
-- Game Night: season standings and rewards for every tier.
-- When a monthly ranked season ends, every player who played enough ranked games that season gets
-- coins and gems for the best tier they reached (on top of the gems the top 3 already get, from 0019).
-- The new season then starts with a quarter of last season's points (at most 300), not from 0.
-- Rewards and these numbers live in tables, so they can be changed later without code.
-- Also: the full standings for a season (with a friends filter), and past seasons with their final results.
-- Run this once in the Supabase SQL Editor after 0025. Safe to run again.
-- Seasons that ended before this file was run are not paid out; the first payout is for the season running now.

-- ---------- settings ----------
create table if not exists public.season_rewards (
  tier text primary key check (tier in ('bronze', 'silver', 'gold', 'diamond')),
  coins integer not null default 0 check (coins >= 0),
  gems integer not null default 0 check (gems >= 0),
  badge text not null default '',
  sort smallint not null default 0
);
insert into public.season_rewards (tier, coins, gems, badge, sort) values
  ('bronze', 100, 0, '🥉', 1), ('silver', 200, 5, '🥈', 2), ('gold', 400, 10, '🥇', 3), ('diamond', 1000, 30, '💎', 4)
on conflict (tier) do nothing;

create table if not exists public.season_config (
  id smallint primary key default 1 check (id = 1),
  min_games integer not null default 5 check (min_games >= 0),   -- ranked games needed in a season for its reward
  carry_pct integer not null default 25 check (carry_pct between 0 and 100),  -- share of last season's points to start with
  carry_max integer not null default 300 check (carry_max >= 0),
  rewards_from text not null default to_char((now() at time zone 'Asia/Karachi')::date, 'YYYY-MM') check (rewards_from ~ '^\d{4}-\d{2}$')
);
insert into public.season_config (id) values (1) on conflict (id) do nothing;

-- ---------- what was paid ----------
-- One row per player per finished season: their final place, best tier and what they got.
create table if not exists public.season_results (
  season text not null check (season ~ '^\d{4}-\d{2}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  place integer not null,
  points integer not null,
  tier text not null,
  games integer not null,
  wins integer not null,
  coins integer not null default 0,
  gems integer not null default 0,
  seen boolean not null default false,
  at timestamptz not null default now(),
  primary key (season, user_id)
);
create index if not exists season_results_user_idx on public.season_results (user_id, season desc);

-- Seasons whose rewards and carry-over are done.
create table if not exists public.season_closed (
  season text primary key,
  closed_at timestamptz not null default now()
);

alter table public.season_rewards enable row level security;
alter table public.season_config enable row level security;
alter table public.season_results enable row level security;
alter table public.season_closed enable row level security;
drop policy if exists "Signed-in players can see season rewards" on public.season_rewards;
create policy "Signed-in players can see season rewards" on public.season_rewards for select to authenticated using (true);
drop policy if exists "Signed-in players can see season settings" on public.season_config;
create policy "Signed-in players can see season settings" on public.season_config for select to authenticated using (true);
drop policy if exists "Players can see their own season results" on public.season_results;
create policy "Players can see their own season results" on public.season_results for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.season_rewards, public.season_config, public.season_results, public.season_closed from anon, authenticated;

-- ---------- closing a season ----------
-- Same as 0014 (the top 3 get their badges, and 0019's gems), plus: everyone who played enough gets the
-- reward for their best tier, and the next season starts with some of their points. Each season is done
-- once: a lock stops two callers at the same moment, and season_closed and season_results stop repeats.
create or replace function private.close_seasons()
returns void language plpgsql security definer set search_path = '' as $$
declare s text; v_now text := private.season_now(); c public.season_config; v_next text; v_new int;
begin
  -- Cheap check first: nothing to do most of the time.
  if not exists (select 1 from public.rank_points where season < v_now
                   and (season not in (select season from public.season_awards) or season not in (select season from public.season_closed))) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('game-night-close-seasons'));
  for s in select distinct season from public.rank_points
           where season < v_now and season not in (select season from public.season_awards)
  loop
    insert into public.season_awards (season, place, user_id, name, points)
    select s, rn, user_id, name, points from (
      select user_id, name, points, row_number() over (order by points desc, wins desc, games desc, updated_at) as rn
      from public.rank_points where season = s and games > 0
    ) x where rn <= 3
    on conflict do nothing;
  end loop;

  select * into c from public.season_config where id = 1;
  if not found then return; end if;
  for s in select distinct season from public.rank_points
           where season < v_now and season not in (select season from public.season_closed) order by 1
  loop
    insert into public.season_closed (season) values (s) on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then continue; end if;
    if s >= c.rewards_from then
      -- Final standings and rewards, for everyone who played at least one ranked game.
      with b as (
        select r.*, (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as pl
        from public.rank_points r where r.season = s and r.games > 0
      ), ins as (
        insert into public.season_results (season, user_id, name, place, points, tier, games, wins, coins, gems)
        select s, b.user_id, b.name, b.pl, b.points, private.tier_of(b.best), b.games, b.wins,
          case when b.games >= c.min_games then coalesce(w.coins, 0) else 0 end,
          case when b.games >= c.min_games then coalesce(w.gems, 0) else 0 end
        from b left join public.season_rewards w on w.tier = private.tier_of(b.best)
        on conflict (season, user_id) do nothing
        returning user_id, coins, gems, tier
      )
      select count(*) into v_new from (
        select private.pay(i.user_id, i.coins, i.gems, 'season:' || s || ':' || i.tier) from ins i where i.coins > 0 or i.gems > 0
      ) p;
    end if;
    -- The next season starts with a share of this season's points.
    v_next := to_char(to_date(s || '-01', 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM');
    if v_next = v_now and c.carry_pct > 0 then
      insert into public.rank_points as rp (season, user_id, name, points, games, wins, best)
      select v_next, r.user_id, r.name, least(r.points * c.carry_pct / 100, c.carry_max), 0, 0, least(r.points * c.carry_pct / 100, c.carry_max)
      from public.rank_points r where r.season = s and r.games > 0 and least(r.points * c.carry_pct / 100, c.carry_max) > 0
      on conflict (season, user_id) do update set points = rp.points + excluded.points, best = greatest(rp.best, rp.points + excluded.points);
    end if;
  end loop;
end;
$$;

-- ---------- what the app reads ----------
-- A season's full standings: place, tier, points, games and wins. With p_friends, only you and your friends
-- (with their places in the whole season). Places count players who played at least one ranked game.
create or replace function public.season_standings(p_season text default null, p_friends boolean default false, p_limit int default 100)
returns table (place int, user_id uuid, name text, points int, tier text, games int, wins int, is_me boolean, is_friend boolean)
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_s text := coalesce(nullif(p_season, ''), private.season_now());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if v_s !~ '^\d{4}-\d{2}$' then raise exception 'Unknown season'; end if;
  perform private.close_seasons();
  return query
  with b as (
    select (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as pl,
      r.user_id as uid, r.name as nm, r.points as pts, r.games as gs, r.wins as ws
    from public.rank_points r where r.season = v_s and r.games > 0
  ), f as (
    select b.*, b.uid = v_uid as me, private.are_friends(v_uid, b.uid) as fr from b
  )
  select f.pl, f.uid, f.nm, f.pts, private.tier_of(f.pts), f.gs, f.ws, f.me, f.fr
  from f
  where (not coalesce(p_friends, false) and (f.pl <= least(greatest(coalesce(p_limit, 100), 1), 200) or f.me))
     or (coalesce(p_friends, false) and (f.me or f.fr))
  order by f.pl;
end;
$$;

-- Past seasons, newest first: how many played, the top 3, and your own final place, tier and reward.
create or replace function public.season_history(p_limit int default 12)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_now text := private.season_now();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  return coalesce((
    select jsonb_agg(x order by x ->> 'season' desc) from (
      select jsonb_build_object(
        'season', s.season,
        'players', (select count(*) from public.rank_points r where r.season = s.season and r.games > 0),
        'top', coalesce((select jsonb_agg(jsonb_build_object('place', a.place, 'user_id', a.user_id, 'name', a.name, 'points', a.points) order by a.place)
                          from public.season_awards a where a.season = s.season), '[]'::jsonb),
        'mine', (select jsonb_build_object('place', m.place, 'points', m.points, 'tier', m.tier, 'games', m.games, 'wins', m.wins, 'coins', m.coins, 'gems', m.gems)
                 from public.season_results m where m.season = s.season and m.user_id = v_uid),
        'me', (select jsonb_build_object('points', r.points, 'games', r.games, 'wins', r.wins, 'tier', private.tier_of(r.best))
               from public.rank_points r where r.season = s.season and r.user_id = v_uid and r.games > 0)
      ) as x
      from (select distinct season from public.rank_points where season < v_now order by season desc
            limit least(greatest(coalesce(p_limit, 12), 1), 36)) s
    ) y
  ), '[]'::jsonb);
end;
$$;

-- Season rewards you haven't seen yet (for the "Season rewards" sheet). Reading them marks them seen.
create or replace function public.season_news()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.close_seasons();
  select coalesce(jsonb_agg(jsonb_build_object('season', season, 'place', place, 'points', points, 'tier', tier, 'games', games,
           'coins', coins, 'gems', gems) order by season desc), '[]'::jsonb)
    into v from public.season_results where user_id = v_uid and not seen;
  update public.season_results set seen = true where user_id = v_uid and not seen;
  return v;
end;
$$;

-- Seasons close at midnight Pakistan time on the 1st, even if nobody opens Ranked.
do $$
begin
  perform cron.unschedule('game-night-seasons') where exists (select 1 from cron.job where jobname = 'game-night-seasons');
  perform cron.schedule('game-night-seasons', '5 19 * * *', 'select private.close_seasons()');
exception when others then raise notice 'Season close is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

revoke all on function private.close_seasons() from public, anon, authenticated;
revoke all on function public.season_standings(text, boolean, int), public.season_history(int), public.season_news() from public, anon;
grant execute on function public.season_standings(text, boolean, int), public.season_history(int), public.season_news() to authenticated;

-- ===== 0027_leaderboard_friends.sql =====
-- Game Night: a Friends view on the leaderboard.
-- The leaderboard takes p_scope 'friends': you and your friends, ranked against each other.
-- Before this file, the app asks for 'friends', gets everyone, and keeps only your friends itself,
-- which can miss a friend who isn't in the top 200. This file makes the list complete.
-- Run this once in the Supabase SQL Editor after 0026. Safe to run again.

create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all', p_results integer default null)
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
      and (p_results is null or r.rules ->> 'results' = p_results::text)
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  where exists (select 1 from auth.users u where u.id = pl.uid and not coalesce(u.is_anonymous, false))
    and (p_scope <> 'friends' or pl.uid = (select auth.uid()) or private.are_friends((select auth.uid()), pl.uid))
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

revoke all on function public.leaderboard(text, timestamptz, text, integer) from public, anon;
grant execute on function public.leaderboard(text, timestamptz, text, integer) to authenticated;

-- ===== 0028_carrom.sql =====
-- 0028: Carrom (beta), the third game. Run this once in the Supabase SQL editor, after 0001-0027. Safe to run twice.
--
-- Same rooms, invites, watching, tournaments, history and leaderboard as the other games. Not in quick match,
-- ranked, clubs or bots yet: their checks still list only Double six and Snakes and ladders.
--
-- How a shot works: the shooter's phone runs the shot on a fixed-step physics model (js/games/carrom.js), plays it,
-- and sends the shot and its outcome here. This function checks that it's their turn, that the striker sits on
-- their own line, that the shot isn't harder than the game allows and that the board it sends back is a real board
-- (the right discs, on the surface, not in a pocket, not on top of each other). It keeps the score itself. Every
-- other phone replays the same shot from the board stored here, so everyone sees the same thing.
-- The physics itself is not re-run on the server (Postgres can't run the game's JavaScript), which is why
-- Carrom stays out of coin stakes and ranked for now.
--
-- The board is kept in the newest 'roll' event of the round (data.board, a list of [id, x, y]); no event yet means
-- the starting rack. room_players.state is {turns, results: [{c: colours pocketed, f: foul, pts, pass, auto}]}
-- and score is the points, so history, the leaderboard and tournaments work unchanged.
-- Rules: {turns: 5|8|12|15, timer: 0|10|15|20|30}.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check check (game in ('double_six', 'snakes', 'carrom'));
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check check (game in ('double_six', 'snakes', 'carrom'));

-- At most four players around a carrom board.
create or replace function private.carrom_max_players()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.game = 'carrom' and new.max_players > 4 then new.max_players := 4; end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_carrom_max on public.game_rooms;
create trigger game_rooms_carrom_max before insert or update of game, max_players on public.game_rooms
  for each row execute function private.carrom_max_players();

-- Rules for each game. double_six and snakes are the same as 0012.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int;
begin
  t := coalesce((p_rules ->> 'timer')::int, case when p_game = 'carrom' then 20 else 15 end);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t);
  end if;
  if p_game = 'snakes' then
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'timer', t);
  end if;
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'turns')::int, 8);
    if r not in (5, 8, 12, 15) then raise exception 'Choose 5, 8, 12 or 15 turns'; end if;
    return jsonb_build_object('turns', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- ---------- the board (must match js/games/carrom.js) ----------
-- The starting rack: the queen (0) in the middle, 9 white and 9 black around her.
create or replace function private.carrom_rack()
returns jsonb language sql immutable set search_path = '' as $$
  select '[[0,500,500],[1,500,447.4],[2,545.6,473.7],[3,545.6,526.3],[4,500,552.6],[5,454.4,526.3],[6,454.4,473.7],[7,500,394.8],[8,591.1,447.4],[9,591.1,552.6],[10,500,605.2],[11,408.9,552.6],[12,408.9,447.4],[13,545.6,421.1],[14,591.1,500],[15,545.6,578.9],[16,454.4,578.9],[17,408.9,500],[18,454.4,421.1]]'::jsonb;
$$;
create or replace function private.carrom_color(p_id int)
returns text language sql immutable set search_path = '' as $$
  select case when p_id = 0 then 'q' when p_id in (1, 3, 5, 8, 10, 12, 13, 15, 17) then 'w' else 'b' end;
$$;
create or replace function private.carrom_points(p_id int)
returns int language sql immutable set search_path = '' as $$
  select case private.carrom_color(p_id) when 'q' then 50 when 'w' then 20 else 10 end;
$$;

-- The board now, and the id of the shot that left it (0 for the starting rack).
create or replace function private.carrom_board(p_room uuid, p_round int, out board jsonb, out from_id bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  select e.data -> 'board', e.id into board, from_id from public.room_events e
  where e.room_id = p_room and e.round = p_round and e.kind = 'roll' and jsonb_typeof(e.data -> 'board') = 'array'
  order by e.id desc limit 1;
  if board is null then board := private.carrom_rack(); from_id := 0; end if;
end;
$$;

-- Which side a player shoots from (0 bottom, 1 left, 2 top, 3 right), by their place at the table.
create or replace function private.carrom_side(p_room uuid, p_seat smallint)
returns int language sql stable security definer set search_path = '' as $$
  with o as (select seat, row_number() over (order by seat) - 1 as k, count(*) over () as n from public.room_players where room_id = p_room)
  select case when n = 2 then (k * 2)::int else (k % 4)::int end from o where seat = p_seat;
$$;

-- The game is over: save it like any other game.
create or replace function private.carrom_finish(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;

-- A turn is over (a miss, a foul, the timer, a skip or the player left): count it, then the next player,
-- or the end once everyone still playing has had all their turns.
create or replace function private.carrom_end_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  v_n := coalesce((r.rules ->> 'turns')::int, 8);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{turns}', to_jsonb(coalesce((state ->> 'turns')::int, 0) + 1))
  where room_id = p_room and seat = r.turn_seat;
  if not exists (select 1 from public.room_players where room_id = p_room and not forfeit and coalesce((state ->> 'turns')::int, 0) < v_n) then
    perform private.carrom_finish(p_room);
    return;
  end if;
  select coalesce(
    (select min(seat) from public.room_players where room_id = p_room and seat > r.turn_seat and not forfeit),
    (select min(seat) from public.room_players where room_id = p_room and not forfeit)) into v_next;
  update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now(),
    turn_deadline = private.next_deadline(rules)
  where id = p_room;
end;
$$;

-- Time ran out (or a bot's turn): the turn passes with no shot.
create or replace function private.carrom_pass(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; b record; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  select * into b from private.carrom_board(p_room, r.round);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
    coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('pass', true, 'pts', 0, 'auto', p_auto)))
  where room_id = p_room and user_id = p_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object('pass', true, 'board', b.board, 'potted', '[]'::jsonb,
    'pts', 0, 'auto', p_auto, 'name', p.name, 'score', p.score))
  returning id into v_event;
  perform private.carrom_end_turn(p_room);
  return jsonb_build_object('id', v_event, 'pass', true, 'board', b.board, 'potted', '[]'::jsonb, 'pts', 0, 'auto', p_auto,
    'seat', p.seat, 'name', p.name, 'user_id', p_uid, 'score', p.score);
end;
$$;

-- One shot. p_shot: {x, y, vx, vy, from, potted: [ids], foul, board: [[id, x, y], ...]}.
create or replace function public.carrom_shot(p_room uuid, p_shot jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; b record;
  v_x float8; v_y float8; v_vx float8; v_vy float8; v_lx float8; v_ly float8; v_side int;
  v_potted jsonb; v_after jsonb; v_foul boolean; v_ids int[]; v_want int[]; v_got int[]; v_pot int[];
  v_pts int; v_again boolean; v_clear boolean; v_score int; v_c text; v_event bigint; e jsonb; f jsonb; i int; j int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'carrom' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;

  select * into b from private.carrom_board(p_room, r.round);
  if coalesce((p_shot ->> 'from')::bigint, 0) <> b.from_id then raise exception 'The board changed. Try again'; end if;

  -- The striker: on the shooter's own line, not on a disc, not too hard.
  v_x := (p_shot ->> 'x')::float8; v_y := (p_shot ->> 'y')::float8; v_vx := (p_shot ->> 'vx')::float8; v_vy := (p_shot ->> 'vy')::float8;
  if v_x is null or v_y is null or v_vx is null or v_vy is null then raise exception 'That shot is missing something'; end if;
  v_side := private.carrom_side(p_room, p.seat);
  v_lx := case v_side when 1 then v_y when 2 then 1000 - v_x when 3 then 1000 - v_y else v_x end;
  v_ly := case v_side when 1 then 1000 - v_x when 2 then 1000 - v_y when 3 then v_x else v_y end;
  if abs(v_ly - 860) > 1 or v_lx < 199 or v_lx > 801 then raise exception 'Put the striker on your line'; end if;
  if sqrt(v_vx * v_vx + v_vy * v_vy) > 2601 then raise exception 'That shot is too hard'; end if;
  for e in select * from jsonb_array_elements(b.board) loop
    if sqrt(((e ->> 1)::float8 - v_x) ^ 2 + ((e ->> 2)::float8 - v_y) ^ 2) < 58 then raise exception 'Move the striker off the disc first'; end if;
  end loop;

  -- What went in, and the board it left.
  select array_agg((x ->> 0)::int) into v_ids from jsonb_array_elements(b.board) x;
  v_potted := coalesce(p_shot -> 'potted', '[]'::jsonb);
  v_after := coalesce(p_shot -> 'board', '[]'::jsonb);
  v_foul := coalesce((p_shot ->> 'foul')::boolean, false);
  if jsonb_typeof(v_potted) <> 'array' or jsonb_typeof(v_after) <> 'array' then raise exception 'That shot does not fit the board'; end if;
  select coalesce(array_agg(distinct (x #>> '{}')::int), '{}') into v_pot from jsonb_array_elements(v_potted) x;
  if cardinality(v_pot) <> jsonb_array_length(v_potted) or not (v_pot <@ v_ids) then raise exception 'That shot does not fit the board'; end if;
  select coalesce(array_agg(x order by x), '{}') into v_want from unnest(v_ids) x where v_foul or not x = any(v_pot);
  select coalesce(array_agg((x ->> 0)::int order by (x ->> 0)::int), '{}') into v_got from jsonb_array_elements(v_after) x;
  if v_got is distinct from v_want then raise exception 'That shot does not fit the board'; end if;
  for i in 0 .. jsonb_array_length(v_after) - 1 loop
    e := v_after -> i;
    if jsonb_array_length(e) <> 3 or (e ->> 1)::float8 < 25 or (e ->> 1)::float8 > 975 or (e ->> 2)::float8 < 25 or (e ->> 2)::float8 > 975
       or least(sqrt(((e ->> 1)::float8 - 40) ^ 2 + ((e ->> 2)::float8 - 40) ^ 2), sqrt(((e ->> 1)::float8 - 960) ^ 2 + ((e ->> 2)::float8 - 40) ^ 2),
                sqrt(((e ->> 1)::float8 - 40) ^ 2 + ((e ->> 2)::float8 - 960) ^ 2), sqrt(((e ->> 1)::float8 - 960) ^ 2 + ((e ->> 2)::float8 - 960) ^ 2)) < 43.5 then
      raise exception 'That shot does not fit the board';
    end if;
    for j in i + 1 .. jsonb_array_length(v_after) - 1 loop
      f := v_after -> j;
      if sqrt(((e ->> 1)::float8 - (f ->> 1)::float8) ^ 2 + ((e ->> 2)::float8 - (f ->> 2)::float8) ^ 2) < 46 then
        raise exception 'That shot does not fit the board';
      end if;
    end loop;
  end loop;

  -- The score: white 20, black 10, the queen 50. The striker in a pocket is a foul: -10 (never below 0).
  if v_foul then v_pts := -10; v_c := '';
  else
    select coalesce(sum(private.carrom_points(x)), 0), coalesce(string_agg(private.carrom_color(x), '' order by o), '') into v_pts, v_c
    from unnest(v_pot) with ordinality u(x, o);
  end if;
  v_clear := jsonb_array_length(v_after) = 0;
  v_again := not v_foul and cardinality(v_pot) > 0 and not v_clear;
  v_score := greatest(0, p.score + v_pts);
  update public.room_players set score = v_score,
    state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
      coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('c', v_c, 'f', v_foul, 'pts', v_pts)))
  where room_id = p_room and user_id = v_uid;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'shot', jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy), 'before', b.board, 'board', v_after,
    'potted', v_potted, 'foul', v_foul, 'pts', v_pts, 'again', v_again, 'clear', v_clear, 'score', v_score,
    'auto', false, 'name', p.name))
  returning id into v_event;

  if v_clear then perform private.carrom_finish(p_room);
  elsif v_again then
    update public.game_rooms set state = jsonb_build_object('again', coalesce((state ->> 'again')::int, 0) + 1), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules)
    where id = p_room;
  else perform private.carrom_end_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'shot', jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy), 'before', b.board,
    'board', v_after, 'potted', v_potted, 'foul', v_foul, 'pts', v_pts, 'again', v_again, 'clear', v_clear, 'score', v_score,
    'auto', false, 'seat', p.seat, 'name', p.name, 'user_id', v_uid);
end;
$$;

-- ---------- the shared turn functions, with Carrom added ----------
-- Same as 0012, plus Carrom.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  if r.game = 'carrom' then perform private.carrom_end_turn(p_room); return; end if;
  v_so := coalesce((r.state ->> 'so')::int, 0);

  select min(p.seat) into v_next from public.room_players p
  where p.room_id = p_room and p.seat > r.turn_seat
    and (v_so = 0 or (r.state -> 'tied') @> to_jsonb(p.seat));
  if v_next is not null then
    update public.game_rooms set turn_seat = v_next, updated_at = now(),
      state = case when v_so > 0 then jsonb_build_object('so', v_so, 'tied', r.state -> 'tied') else '{}'::jsonb end
    where id = p_room;
    return;
  end if;

  if r.game = 'double_six' then
    select max(score) into v_top from public.room_players where room_id = p_room;
    select jsonb_agg(seat order by seat), jsonb_agg(name order by seat), count(*) into v_tied, v_names, v_n
    from public.room_players where room_id = p_room and score = v_top;
    if v_n >= 2 then
      update public.game_rooms set updated_at = now(),
        turn_seat = (select min(seat) from public.room_players where room_id = p_room and score = v_top),
        state = jsonb_build_object('so', v_so + 1, 'tied', v_tied)
      where id = p_room;
      insert into public.room_events (room_id, round, kind, data)
      values (p_room, r.round, 'superover', jsonb_build_object('so', v_so + 1, 'score', v_top, 'seats', v_tied, 'names', v_names));
      return;
    end if;
  end if;

  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
  where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;

-- Same as 0024, plus Carrom: when time runs out the turn passes (there's no shot to take for them).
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
  if private.is_bot(p.user_id) then
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return null;
    end if;
    if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, false); end if;
    if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, false); end if;
    return private.roll_for(p_room, p.user_id, false);
  end if;
  if p.missed >= 8 and (r.kind in ('quick', 'ranked') or r.match_id is not null)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p.user_id
                 and not o.forfeit and o.seen_at > now() - interval '45 seconds') then
    perform private.forfeit(p_room, p.user_id, 'away');
    return null;
  end if;
  if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, true); end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.carrom_max_players(), private.carrom_rack(), private.carrom_color(int), private.carrom_points(int),
  private.carrom_board(uuid, int), private.carrom_side(uuid, smallint), private.carrom_finish(uuid), private.carrom_end_turn(uuid),
  private.carrom_pass(uuid, uuid, boolean), private.advance_turn(uuid), private.auto_roll(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.carrom_shot(uuid, jsonb) from public, anon;
grant execute on function public.carrom_shot(uuid, jsonb) to authenticated;

-- ===== 0029_stash_activities_shop.sql =====
-- 0029: The stash, activities, the shop and gem re-rolls. Run this once in the Supabase SQL editor, after 0001-0028.
-- Safe to run twice.
--
-- * Stash: rewards that are earned away from a Claim button (season and tournament rewards, level-up gems,
--   finished daily challenges) wait in public.stash until the player claims them. private.pay sends those
--   reasons there instead of straight into the wallet.
-- * Activities: daily and weekly missions and milestones in tiers (public.activity_defs). Progress is counted
--   from saved games and the wallet log, so it can't be faked. A finished activity stays locked until the
--   player claims it, once per day, week or for good.
-- * Shop: coin packs (for gems), gem packs (for coins, a few a day), items, bundles, three daily deals on looks
--   at 30% off and a free gift every 4 hours.
-- * Gem re-rolls in Double six: a room rule (Off, 1 or 3 per player). Spend 5 gems, or a re-roll token, to throw
--   your last roll away and roll it again while you still have rolls left. Never in ranked games.
-- * Carrom stays out of coin tables (room_set_stake now says so).
--
-- Coins and gems are play money. Nothing here costs real money.

-- ---------- settings the admin panel can change later ----------
create table if not exists public.economy_config (
  id boolean primary key default true check (id),
  reroll_gems int not null default 5 check (reroll_gems between 0 and 100),
  gift_coins int not null default 50 check (gift_coins between 0 and 1000),
  gift_hours int not null default 4 check (gift_hours between 1 and 48),
  deal_off int not null default 30 check (deal_off between 0 and 90)
);
insert into public.economy_config (id) values (true) on conflict (id) do nothing;
alter table public.economy_config enable row level security;
drop policy if exists "economy config is public" on public.economy_config;
create policy "economy config is public" on public.economy_config for select to authenticated using (true);

alter table public.player_progress add column if not exists gift_at timestamptz;

-- ---------- the stash ----------
create table if not exists public.stash (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  source text not null,                -- the reason, as in wallet_log.why: 'season:2026-11:gold', 'level:5', ...
  coins integer not null default 0 check (coins >= 0),
  gems integer not null default 0 check (gems >= 0),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  claimed_at timestamptz
);
create index if not exists stash_user_idx on public.stash (user_id, claimed_at, id desc);
alter table public.stash enable row level security;
drop policy if exists "players read their stash" on public.stash;
create policy "players read their stash" on public.stash for select to authenticated using (user_id = (select auth.uid()));

create or replace function private.to_stash(p_user uuid, p_source text, p_coins int, p_gems int, p_item text default null, p_qty int default 0)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_coins, 0) <= 0 and coalesce(p_gems, 0) <= 0 and coalesce(p_qty, 0) <= 0 then return; end if;
  insert into public.stash (user_id, source, coins, gems, item, qty)
  values (p_user, p_source, greatest(coalesce(p_coins, 0), 0), greatest(coalesce(p_gems, 0), 0), p_item, greatest(coalesce(p_qty, 0), 0));
end;
$$;

-- Rewards for these reasons go to the stash. Everything else (games, pots, refunds, buying) stays immediate.
create or replace function private.stash_reason(p_why text)
returns boolean language sql immutable set search_path = '' as $$
  select split_part(coalesce(p_why, ''), ':', 1) in ('season', 'all_challenges', 'challenge', 'champion', 'prize', 'level', 'gift_box');
$$;

-- Same as 0019, plus the stash.
create or replace function private.pay(p_user uuid, p_coins int, p_gems int, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c int; v_g int;
begin
  if p_coins >= 0 and p_gems >= 0 and (p_coins > 0 or p_gems > 0) and private.stash_reason(p_why) then
    perform private.to_stash(p_user, p_why, p_coins, p_gems);
    return;
  end if;
  perform private.ensure_progress(p_user);
  select coins, gems into v_c, v_g from public.player_progress where user_id = p_user for update;
  if v_c + p_coins < 0 then raise exception 'You need % more coins', -(v_c + p_coins); end if;
  if v_g + p_gems < 0 then raise exception 'You need % more gems', -(v_g + p_gems); end if;
  perform private.why(p_why);
  update public.player_progress set coins = coins + p_coins, gems = gems + p_gems, updated_at = now() where user_id = p_user;
end;
$$;

-- Same as 0019, except a finished challenge's coins wait in the stash (its XP still counts straight away).
create or replace function private.reward_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date; v_pay int; v_boost int;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    select boost_games into v_boost from public.player_progress where user_id = v_uid for update;
    v_pay := 10 + case when (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false) then 15 else 0 end;
    perform private.why(case when v_boost > 0 then 'game_boost:' else 'game:' end || new.room_code);
    update public.player_progress
    set coins = coins + v_pay * case when v_boost > 0 then 2 else 1 end, boost_games = greatest(0, boost_games - 1), updated_at = now()
    where user_id = v_uid;
    for c in select * from private.challenges_of(v_uid, v_day) loop
      v_step := private.challenge_step(c.cid, new, x);
      if v_step > 0 then
        insert into public.daily_challenges as d (user_id, day, cid, progress, goal)
        values (v_uid, v_day, c.cid, least(v_step, c.goal), c.goal)
        on conflict (user_id, day, cid) do update set progress = least(d.goal, d.progress + v_step)
        returning progress, done_at into v_prog, v_done;
        if v_prog >= c.goal and v_done is null then
          update public.daily_challenges set done_at = now() where user_id = v_uid and day = v_day and cid = c.cid;
          update public.player_progress set bonus_xp = bonus_xp + c.xp, updated_at = now() where user_id = v_uid;
          perform private.to_stash(v_uid, 'challenge:' || c.cid, c.coins, 0);
          if (select count(*) from private.challenges_of(v_uid, v_day) a
              join public.daily_challenges d on d.user_id = v_uid and d.day = v_day and d.cid = a.cid and d.done_at is not null) = 3 then
            perform private.pay(v_uid, 0, 5, 'all_challenges');
          end if;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;

-- ---------- activities: missions and milestones ----------
create table if not exists public.activity_defs (
  id text primary key,
  kind text not null check (kind in ('daily', 'weekly', 'milestone')),
  metric text not null,
  goal integer not null check (goal > 0),
  tier smallint not null default 1,
  title text not null,
  icon text not null default '🎯',
  coins integer not null default 0 check (coins >= 0),
  gems integer not null default 0 check (gems >= 0),
  item text,
  qty integer not null default 0 check (qty between 0 and 20),
  sort integer not null default 0,
  active boolean not null default true
);
alter table public.activity_defs enable row level security;
drop policy if exists "activities are public" on public.activity_defs;
create policy "activities are public" on public.activity_defs for select to authenticated using (true);

insert into public.activity_defs (id, kind, metric, goal, tier, title, icon, coins, gems, item, qty, sort) values
  ('d_play2',     'daily',  'games',   2,  1, 'Play 2 games with friends',        '🎲', 40, 0, null, 0, 10),
  ('d_win1',      'daily',  'wins',    1,  1, 'Win a game',                        '🏆', 50, 1, null, 0, 20),
  ('d_dsix',      'daily',  'dsix',    1,  1, 'Roll a double six',                 '🎯', 30, 0, null, 0, 30),
  ('d_stake',     'daily',  'stakes',  1,  1, 'Play a coin table',                 '🪙', 60, 0, null, 0, 40),
  ('d_daily',     'daily',  'daily',   1,  1, 'Claim your daily reward',           '🎁', 20, 0, null, 0, 50),
  ('w_play15',    'weekly', 'games',   15, 1, 'Play 15 games',                     '🎲', 150, 3, null, 0, 10),
  ('w_win7',      'weekly', 'wins',    7,  1, 'Win 7 games',                       '🏆', 200, 5, null, 0, 20),
  ('w_dsix10',    'weekly', 'dsix',    10, 1, 'Roll 10 double sixes',              '🎯', 120, 3, null, 0, 30),
  ('w_snakes3',   'weekly', 'snakes',  3,  1, 'Play 3 games of Snakes and ladders', '🪜', 100, 2, null, 0, 40),
  ('w_stake5',    'weekly', 'stakes',  5,  1, 'Play 5 coin tables',                '🪙', 250, 0, 'dice_reroll', 1, 50),
  ('w_daily5',    'weekly', 'daily',   5,  1, 'Claim the daily reward 5 times',    '🎁', 0, 5, 'freeze', 1, 60),
  ('w_lucky5',    'weekly', 'lucky',   5,  1, 'Play Lucky dice 5 times',           '🍀', 80, 1, null, 0, 70),
  ('m_games_1',   'milestone', 'games', 10,   1, 'Play 10 games',    '🎲', 100, 2, null, 0, 10),
  ('m_games_2',   'milestone', 'games', 50,   2, 'Play 50 games',    '🎲', 300, 5, null, 0, 10),
  ('m_games_3',   'milestone', 'games', 100,  3, 'Play 100 games',   '🎲', 500, 10, 'dice_reroll', 2, 10),
  ('m_games_4',   'milestone', 'games', 250,  4, 'Play 250 games',   '🎲', 1000, 20, null, 0, 10),
  ('m_games_5',   'milestone', 'games', 500,  5, 'Play 500 games',   '🎲', 2000, 40, null, 0, 10),
  ('m_games_6',   'milestone', 'games', 1000, 6, 'Play 1000 games',  '🎲', 5000, 100, null, 0, 10),
  ('m_wins_1',    'milestone', 'wins', 5,     1, 'Win 5 games',      '🏆', 100, 2, null, 0, 20),
  ('m_wins_2',    'milestone', 'wins', 25,    2, 'Win 25 games',     '🏆', 300, 5, null, 0, 20),
  ('m_wins_3',    'milestone', 'wins', 100,   3, 'Win 100 games',    '🏆', 800, 15, 'boost', 1, 20),
  ('m_wins_4',    'milestone', 'wins', 250,   4, 'Win 250 games',    '🏆', 1500, 30, null, 0, 20),
  ('m_wins_5',    'milestone', 'wins', 500,   5, 'Win 500 games',    '🏆', 3000, 60, null, 0, 20),
  ('m_dsix_1',    'milestone', 'dsix', 10,    1, 'Roll 10 double sixes',  '🎯', 100, 2, null, 0, 30),
  ('m_dsix_2',    'milestone', 'dsix', 50,    2, 'Roll 50 double sixes',  '🎯', 300, 5, null, 0, 30),
  ('m_dsix_3',    'milestone', 'dsix', 200,   3, 'Roll 200 double sixes', '🎯', 800, 15, 'dice_reroll', 3, 30),
  ('m_dsix_4',    'milestone', 'dsix', 500,   4, 'Roll 500 double sixes', '🎯', 2000, 40, null, 0, 30),
  ('m_level_1',   'milestone', 'level', 5,    1, 'Reach level 5',    '⭐', 150, 3, null, 0, 40),
  ('m_level_2',   'milestone', 'level', 10,   2, 'Reach level 10',   '⭐', 300, 5, null, 0, 40),
  ('m_level_3',   'milestone', 'level', 20,   3, 'Reach level 20',   '⭐', 700, 10, null, 0, 40),
  ('m_level_4',   'milestone', 'level', 30,   4, 'Reach level 30',   '⭐', 1200, 20, null, 0, 40),
  ('m_level_5',   'milestone', 'level', 50,   5, 'Reach level 50',   '⭐', 2500, 50, null, 0, 40),
  ('m_friends_1', 'milestone', 'friends', 1,  1, 'Make a friend',    '🤝', 50, 1, null, 0, 50),
  ('m_friends_2', 'milestone', 'friends', 5,  2, 'Make 5 friends',   '🤝', 200, 3, null, 0, 50),
  ('m_friends_3', 'milestone', 'friends', 10, 3, 'Make 10 friends',  '🤝', 400, 5, null, 0, 50),
  ('m_friends_4', 'milestone', 'friends', 25, 4, 'Make 25 friends',  '🤝', 800, 10, null, 0, 50),
  ('m_pots_1',    'milestone', 'pots', 1,     1, 'Win a coin table',     '💰', 100, 1, null, 0, 60),
  ('m_pots_2',    'milestone', 'pots', 10,    2, 'Win 10 coin tables',   '💰', 400, 5, null, 0, 60),
  ('m_pots_3',    'milestone', 'pots', 50,    3, 'Win 50 coin tables',   '💰', 1500, 20, null, 0, 60),
  ('m_titles_1',  'milestone', 'titles', 1,   1, 'Win a tournament',     '👑', 300, 10, null, 0, 70),
  ('m_titles_2',  'milestone', 'titles', 3,   2, 'Win 3 tournaments',    '👑', 800, 20, null, 0, 70),
  ('m_titles_3',  'milestone', 'titles', 10,  3, 'Win 10 tournaments',   '👑', 2500, 50, null, 0, 70),
  ('m_snakes_1',  'milestone', 'snakes', 10,  1, 'Play 10 games of Snakes and ladders', '🪜', 150, 2, null, 0, 80),
  ('m_snakes_2',  'milestone', 'snakes', 50,  2, 'Play 50 games of Snakes and ladders', '🪜', 500, 8, null, 0, 80),
  ('m_carrom_1',  'milestone', 'carrom', 10,  1, 'Play 10 games of Carrom',             '🎯', 150, 2, null, 0, 90),
  ('m_carrom_2',  'milestone', 'carrom', 50,  2, 'Play 50 games of Carrom',             '🎯', 500, 8, null, 0, 90),
  ('m_streak_1',  'milestone', 'streak', 7,   1, 'Keep a 7-day daily streak',  '🔥', 200, 5, null, 0, 100),
  ('m_streak_2',  'milestone', 'streak', 30,  2, 'Keep a 30-day daily streak', '🔥', 1000, 25, null, 0, 100)
on conflict (id) do update set kind = excluded.kind, metric = excluded.metric, goal = excluded.goal, tier = excluded.tier,
  title = excluded.title, icon = excluded.icon, coins = excluded.coins, gems = excluded.gems, item = excluded.item,
  qty = excluded.qty, sort = excluded.sort;

create table if not exists public.activity_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_id text not null references public.activity_defs(id) on delete cascade,
  period text not null,                -- 'd:2026-12-15', 'w:2026-12-14' (the Monday) or 'all'
  claimed_at timestamptz not null default now(),
  primary key (user_id, activity_id, period)
);
alter table public.activity_claims enable row level security;
drop policy if exists "players read their claims" on public.activity_claims;
create policy "players read their claims" on public.activity_claims for select to authenticated using (user_id = (select auth.uid()));

-- How far a player is on one measure since a moment (Pakistan time periods are worked out by the caller).
create or replace function private.activity_metric(p_user uuid, p_metric text, p_from timestamptz)
returns int language plpgsql stable security definer set search_path = '' as $$
declare v bigint := 0;
begin
  if p_metric in ('games', 'wins', 'snakes', 'carrom', 'dice', 'dsix') then
    select case p_metric
        when 'games' then count(*)
        when 'wins' then count(*) filter (where (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false))
        when 'snakes' then count(*) filter (where g.game = 'snakes')
        when 'carrom' then count(*) filter (where g.game = 'carrom')
        when 'dice' then count(*) filter (where g.game = 'double_six')
        else coalesce(sum(case when g.game = 'double_six' then (
          select count(*) from jsonb_array_elements(coalesce(x -> 'results', '[]'::jsonb)) r,
            jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
          where jsonb_typeof(t) = 'array' and jsonb_array_length(t) = 2 and t = '[6, 6]'::jsonb) else 0 end), 0) end
    into v
    from public.game_results g, jsonb_array_elements(g.players) x
    where g.player_ids @> array[p_user] and jsonb_array_length(g.players) >= 2 and g.finished_at >= p_from
      and (x ->> 'user_id')::uuid = p_user;
  elsif p_metric = 'stakes' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'stake:%';
  elsif p_metric = 'pots' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'pot:%';
  elsif p_metric = 'daily' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why = 'daily';
  elsif p_metric = 'lucky' then
    select count(*) into v from public.lucky_plays where user_id = p_user and created_at >= p_from;
  elsif p_metric = 'level' then
    v := 1 + private.xp_of(p_user) / 100;
  elsif p_metric = 'friends' then
    select count(*) into v from public.friendships where status = 'accepted' and (requester_id = p_user or addressee_id = p_user);
  elsif p_metric = 'titles' then
    select count(*) into v from public.tournaments where champion_id = p_user and status = 'finished';
  elsif p_metric = 'streak' then
    select coalesce(best_streak, 0) into v from public.player_progress where user_id = p_user;
  end if;
  return least(coalesce(v, 0), 2000000000)::int;
end;
$$;

-- Every active activity with the player's progress, its period and whether it's been claimed.
create or replace function private.activities_of(p_user uuid)
returns table (id text, kind text, metric text, goal int, tier smallint, title text, icon text, coins int, gems int,
  item text, qty int, sort int, progress int, period text, claimed boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_day date := private.today(); v_week date := date_trunc('week', private.today())::date;
begin
  return query
  with d as (select * from public.activity_defs a where a.active),
  m as (select distinct d.kind, d.metric from d),
  v as (select m.kind, m.metric, private.activity_metric(p_user, m.metric,
          case m.kind when 'daily' then (v_day::timestamp at time zone 'Asia/Karachi')
                      when 'weekly' then (v_week::timestamp at time zone 'Asia/Karachi')
                      else '-infinity'::timestamptz end) as val from m)
  select d.id, d.kind, d.metric, d.goal, d.tier, d.title, d.icon, d.coins, d.gems, d.item, d.qty, d.sort,
    least(v.val, d.goal), p.period, c.user_id is not null
  from d join v on v.kind = d.kind and v.metric = d.metric
  cross join lateral (select case d.kind when 'daily' then 'd:' || v_day when 'weekly' then 'w:' || v_week else 'all' end as period) p
  left join public.activity_claims c on c.user_id = p_user and c.activity_id = d.id and c.period = p.period;
end;
$$;

-- The Activities screen. Times are for the countdowns: when today and this week end.
create or replace function public.activity_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(a) order by a.kind, a.sort, a.tier) from private.activities_of(v_uid) a), '[]'::jsonb),
    'day_ends', ((v_day + 1)::timestamp at time zone 'Asia/Karachi'),
    'week_ends', ((date_trunc('week', v_day)::date + 7)::timestamp at time zone 'Asia/Karachi'));
end;
$$;

-- Claims one finished activity: pays it straight into the wallet.
create or replace function private.claim_activity(p_user uuid, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record;
begin
  select * into a from private.activities_of(p_user) x where x.id = p_id;
  if not found then raise exception 'That activity isn''t running'; end if;
  if a.claimed then raise exception 'Already claimed'; end if;
  if a.progress < a.goal then raise exception 'Finish it first: % of %', a.progress, a.goal; end if;
  if a.kind = 'milestone' and exists (select 1 from public.activity_defs d where d.metric = a.metric and d.kind = 'milestone'
      and d.tier < a.tier and d.active and not exists (select 1 from public.activity_claims c where c.user_id = p_user and c.activity_id = d.id)) then
    raise exception 'Claim the earlier tier first';
  end if;
  insert into public.activity_claims (user_id, activity_id, period) values (p_user, p_id, a.period) on conflict do nothing;
  if not found then raise exception 'Already claimed'; end if;
  if a.coins > 0 or a.gems > 0 then perform private.pay(p_user, a.coins, a.gems, 'activity:' || p_id); end if;
  if a.item is not null and a.qty > 0 then perform private.give_item(p_user, a.item, a.qty); end if;
  return jsonb_build_object('id', p_id, 'coins', a.coins, 'gems', a.gems, 'item', a.item, 'qty', a.qty);
end;
$$;

create or replace function public.activity_claim(p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;   -- one claim at a time per player
  return private.claim_activity(v_uid, p_id);
end;
$$;

-- ---------- the stash: list and claim ----------
create or replace function public.stash_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.at, 'source', s.source, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty) order by s.id desc)
      from public.stash s where s.user_id = v_uid and s.claimed_at is null), '[]'::jsonb),
    'ready', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'icon', a.icon, 'tier', a.tier, 'coins', a.coins, 'gems', a.gems, 'item', a.item, 'qty', a.qty) order by a.kind, a.sort, a.tier)
      from private.activities_of(v_uid) a where not a.claimed and a.progress >= a.goal
        and (a.kind <> 'milestone' or not exists (select 1 from private.activities_of(v_uid) b where b.metric = a.metric and b.kind = 'milestone' and b.tier < a.tier and not b.claimed))), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(r order by r ->> 'claimed_at' desc) from (
      select jsonb_build_object('id', s.id, 'at', s.at, 'claimed_at', s.claimed_at, 'source', s.source, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty) r
      from public.stash s where s.user_id = v_uid and s.claimed_at is not null order by s.claimed_at desc limit 20) z), '[]'::jsonb));
end;
$$;

create or replace function private.claim_stash_row(p_user uuid, p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.stash;
begin
  update public.stash set claimed_at = now() where id = p_id and user_id = p_user and claimed_at is null returning * into s;
  if not found then raise exception 'Already claimed'; end if;
  if s.coins > 0 or s.gems > 0 then perform private.pay(p_user, s.coins, s.gems, 'stash:' || s.source); end if;
  if s.item is not null and s.qty > 0 then perform private.give_item(p_user, s.item, s.qty); end if;
  return jsonb_build_object('id', s.id, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty);
end;
$$;

create or replace function public.stash_claim(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  return private.claim_stash_row(v_uid, p_id);
end;
$$;

-- Everything in the stash and every finished activity, in one go. Returns the totals.
create or replace function public.stash_claim_all()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s record; a record; r jsonb; v_c int := 0; v_g int := 0; v_n int := 0; v_items jsonb := '{}'::jsonb; v_more boolean := true;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  for s in select id from public.stash where user_id = v_uid and claimed_at is null order by id loop
    r := private.claim_stash_row(v_uid, s.id);
    v_c := v_c + (r ->> 'coins')::int; v_g := v_g + (r ->> 'gems')::int; v_n := v_n + 1;
    if r ->> 'item' is not null then v_items := jsonb_set(v_items, array[r ->> 'item'], to_jsonb(coalesce((v_items ->> (r ->> 'item'))::int, 0) + (r ->> 'qty')::int)); end if;
  end loop;
  -- Milestones go tier by tier, so loop until nothing more is ready (at most a few rounds).
  for k in 1..8 loop
    exit when not v_more;
    v_more := false;
    for a in select x.id from private.activities_of(v_uid) x where not x.claimed and x.progress >= x.goal order by x.kind, x.sort, x.tier loop
      begin
        r := private.claim_activity(v_uid, a.id);
        v_c := v_c + (r ->> 'coins')::int; v_g := v_g + (r ->> 'gems')::int; v_n := v_n + 1; v_more := true;
        if r ->> 'item' is not null then v_items := jsonb_set(v_items, array[r ->> 'item'], to_jsonb(coalesce((v_items ->> (r ->> 'item'))::int, 0) + (r ->> 'qty')::int)); end if;
      exception when others then null;   -- a later tier waits for the round after its earlier one
      end;
    end loop;
  end loop;
  return jsonb_build_object('claimed', v_n, 'coins', v_c, 'gems', v_g, 'items', v_items);
end;
$$;

-- Counts for the red dots on the home screen.
create or replace function public.inbox_counts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_ready int;
begin
  if v_uid is null then return jsonb_build_object('stash', 0, 'activities', 0); end if;
  select count(*) into v_ready from private.activities_of(v_uid) a where not a.claimed and a.progress >= a.goal;
  return jsonb_build_object('stash', (select count(*) from public.stash where user_id = v_uid and claimed_at is null), 'activities', v_ready);
end;
$$;

-- ---------- the shop ----------
-- Items you use up, now with dice re-roll tokens (gems only). Same as 0019 otherwise.
create or replace function private.consumables()
returns table (item text, coins int, gems int)
language sql immutable set search_path = '' as $$
  values ('reroll', 100, 5), ('freeze', null::int, 10), ('boost', 150, 8), ('dice_reroll', null::int, 5);
$$;

-- Everything on the shop's shelves. cost_*: what you pay. coins/gems/item/qty: what you get.
-- per_day: how many a day (null = no limit). once: only ever once.
create or replace function private.store_offers()
returns table (id text, sect text, title text, icon text, cost_coins int, cost_gems int, coins int, gems int,
  item text, qty int, items jsonb, per_day int, once boolean, tag text, sort int)
language sql immutable set search_path = '' as $$
  values
    ('coins_s',  'coins',   'Pile of coins',    '🪙', 0,    10,  300,  0,  null::text, 0, null::jsonb, null::int, false, null::text, 10),
    ('coins_m',  'coins',   'Bag of coins',     '💰', 0,    30,  1000, 0,  null, 0, null, null, false, 'Popular', 20),
    ('coins_l',  'coins',   'Chest of coins',   '🧰', 0,    100, 3600, 0,  null, 0, null, null, false, 'Best value', 30),
    ('gems_s',   'gems',    'Handful of gems',  '💎', 600,  0,   0,    5,  null, 0, null, 3,    false, null, 10),
    ('gems_m',   'gems',    'Pouch of gems',    '💎', 1100, 0,   0,    10, null, 0, null, 2,    false, 'Popular', 20),
    ('gems_l',   'gems',    'Crate of gems',    '💎', 2800, 0,   0,    30, null, 0, null, 1,    false, 'Best value', 30),
    ('reroll_1', 'items',   'Dice re-roll',     '🎲', 0,    5,   0,    0,  'dice_reroll', 1, null, null, false, null, 10),
    ('reroll_5', 'items',   '5 dice re-rolls',  '🎲', 0,    20,  0,    0,  'dice_reroll', 5, null, null, false, 'Save 20%', 20),
    ('boost_1',  'items',   'Coin boost',       '🚀', 150,  0,   0,    0,  'boost', 1, null, null, false, null, 30),
    ('swap_1',   'items',   'Challenge swap',   '🔄', 100,  0,   0,    0,  'reroll', 1, null, null, false, null, 40),
    ('freeze_1', 'items',   'Streak freeze',    '🧊', 0,    10,  0,    0,  'freeze', 1, null, null, false, null, 50),
    ('starter',  'bundles', 'Starter pack',     '🎁', 0,    20,  1500, 0,  null, 0, '{"dice_reroll": 3, "boost": 1}'::jsonb, null, true, 'One time only', 10),
    ('pro',      'bundles', 'Pro pack',         '👑', 0,    60,  4000, 0,  null, 0, '{"dice_reroll": 5, "boost": 2, "freeze": 1}'::jsonb, 1, false, 'Once a day', 20);
$$;

-- Today's deals: the same 4 looks for everyone, picked by the date, at a discount.
create or replace function private.store_deals(p_day date)
returns table (kind text, id text, price int, was int)
language sql stable set search_path = '' as $$
  select s.kind, s.id, (greatest(5, round(s.price * (100 - c.deal_off) / 100.0 / 5) * 5))::int, s.price
  from private.shop_items() s, public.economy_config c
  where s.price > 0 and s.kind in ('dice', 'theme', 'frame', 'title', 'sound')
  order by md5(p_day::text || s.kind || s.id)
  limit 4;
$$;

create table if not exists public.store_buys (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  offer text not null,
  at timestamptz not null default now()
);
create index if not exists store_buys_user_idx on public.store_buys (user_id, offer, at desc);
alter table public.store_buys enable row level security;

create or replace function public.store()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := private.today(); v_from timestamptz; p public.player_progress; c public.economy_config;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  v_from := v_day::timestamp at time zone 'Asia/Karachi';
  select * into p from public.player_progress where user_id = v_uid;
  select * into c from public.economy_config limit 1;
  return jsonb_build_object(
    'offers', (select jsonb_agg(jsonb_build_object('id', o.id, 'sect', o.sect, 'title', o.title, 'icon', o.icon,
        'cost_coins', o.cost_coins, 'cost_gems', o.cost_gems, 'coins', o.coins, 'gems', o.gems, 'item', o.item, 'qty', o.qty,
        'items', o.items, 'per_day', o.per_day, 'once', o.once, 'tag', o.tag,
        'left', case when o.once then case when exists (select 1 from public.store_buys b where b.user_id = v_uid and b.offer = o.id) then 0 else 1 end
                     when o.per_day is not null then greatest(0, o.per_day - (select count(*) from public.store_buys b where b.user_id = v_uid and b.offer = o.id and b.at >= v_from))::int
                     else null end) order by o.sect, o.sort)
      from private.store_offers() o),
    'deals', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'id', d.id, 'price', d.price, 'was', d.was,
        'owned', private.item_unlocked(v_uid, d.kind, d.id)))
      from private.store_deals(v_day) d), '[]'::jsonb),
    'deals_end', ((v_day + 1)::timestamp at time zone 'Asia/Karachi'),
    'gift', jsonb_build_object('coins', c.gift_coins, 'ready_at', coalesce(p.gift_at + make_interval(hours => c.gift_hours), now() - interval '1 second')),
    'reroll_gems', c.reroll_gems);
end;
$$;

-- Buy an offer, or a deal ('deal:<kind>:<id>'). Returns the player's progress, like the other shop calls.
create or replace function public.store_buy(p_offer text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); o record; d record; v_from timestamptz := private.today()::timestamp at time zone 'Asia/Karachi'; k text; v_have int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  if p_offer like 'deal:%' then
    select * into d from private.store_deals(private.today()) x where 'deal:' || x.kind || ':' || x.id = p_offer;
    if not found then raise exception 'That deal has ended. See today''s deals'; end if;
    if private.item_unlocked(v_uid, d.kind, d.id) then raise exception 'You already have this'; end if;
    perform private.pay(v_uid, -d.price, 0, 'buy:' || d.kind || ':' || d.id);
    update public.player_progress set owned = array_append(owned, d.kind || ':' || d.id) where user_id = v_uid;
    insert into public.store_buys (user_id, offer) values (v_uid, p_offer);
    return public.my_progress();
  end if;
  select * into o from private.store_offers() x where x.id = p_offer;
  if not found then raise exception 'That isn''t in the shop'; end if;
  if o.once and exists (select 1 from public.store_buys b where b.user_id = v_uid and b.offer = o.id) then raise exception 'You already bought this one'; end if;
  if o.per_day is not null and (select count(*) from public.store_buys b where b.user_id = v_uid and b.offer = o.id and b.at >= v_from) >= o.per_day then
    raise exception 'That''s the most for today. More tomorrow!';
  end if;
  if o.item is not null then
    select coalesce((select qty from public.player_items where user_id = v_uid and item = o.item), 0) into v_have;
    if v_have + o.qty > 20 then raise exception 'You can hold up to 20 of these'; end if;
  end if;
  -- Pay first (fails if there isn't enough), then hand over what was bought.
  if o.cost_coins > 0 or o.cost_gems > 0 then perform private.pay(v_uid, -o.cost_coins, -o.cost_gems, 'shop:' || o.id); end if;
  if o.coins > 0 or o.gems > 0 then perform private.pay(v_uid, o.coins, o.gems, 'shop:' || o.id); end if;
  if o.item is not null and o.qty > 0 then perform private.give_item(v_uid, o.item, o.qty); end if;
  if o.items is not null then
    for k in select jsonb_object_keys(o.items) loop
      perform private.give_item(v_uid, k, least(20 - coalesce((select qty from public.player_items where user_id = v_uid and item = k), 0), (o.items ->> k)::int));
    end loop;
  end if;
  insert into public.store_buys (user_id, offer) values (v_uid, o.id);
  return public.my_progress();
end;
$$;

-- The free gift: coins every few hours, straight into the wallet.
create or replace function public.store_gift()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.economy_config; v_at timestamptz;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select gift_at into v_at from public.player_progress where user_id = v_uid for update;
  select * into c from public.economy_config limit 1;
  if v_at is not null and v_at + make_interval(hours => c.gift_hours) > now() then raise exception 'Your next gift isn''t ready yet'; end if;
  update public.player_progress set gift_at = now() where user_id = v_uid;
  perform private.pay(v_uid, c.gift_coins, 0, 'gift');
  return public.my_progress();
end;
$$;

-- ---------- Double six: the gem re-roll rule ----------
-- Same as 0028, plus reroll (0, 1 or 3 a player) for Double six. Missing means 0, so older rooms and tournaments don't change.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int; x int;
begin
  t := coalesce((p_rules ->> 'timer')::int, case when p_game = 'carrom' then 20 else 15 end);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    x := coalesce((p_rules ->> 'reroll')::int, 0);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    if x not in (0, 1, 3) then raise exception 'Gem re-rolls are Off, 1 or 3 for each player'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t) || case when x > 0 then jsonb_build_object('reroll', x) else '{}'::jsonb end;
  end if;
  if p_game = 'snakes' then
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'timer', t);
  end if;
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'turns')::int, 8);
    if r not in (5, 8, 12, 15) then raise exception 'Choose 5, 8, 12 or 15 turns'; end if;
    return jsonb_build_object('turns', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- Throw your last roll away and roll again. Only on your turn, between rolls (not in a double six chain or a
-- super over), while you still have rolls left, up to the room's limit. Uses a re-roll token if you have one,
-- otherwise gems. The old roll is kept in a 'reroll' event so the replay can show it.
create or replace function public.dice_reroll(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; v_results jsonb; v_main int; v_last jsonb;
  v_used int; v_max int; v_cost int; v_token boolean := false;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'double_six' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  if r.kind = 'ranked' then raise exception 'No re-rolls in ranked games'; end if;
  v_max := coalesce((r.rules ->> 'reroll')::int, 0);
  if v_max <= 0 then raise exception 'Re-rolls are off in this room'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  if coalesce((r.state ->> 'so')::int, 0) > 0 then raise exception 'No re-rolls in a super over'; end if;
  if jsonb_array_length(coalesce(r.state -> 'chain', '[]'::jsonb)) > 0 then raise exception 'Finish this roll first'; end if;
  v_results := coalesce(p.state -> 'results', '[]'::jsonb);
  select count(*) into v_main from jsonb_array_elements(v_results) e where not (e ? 'so');
  if v_main = 0 then raise exception 'Roll first, then you can re-roll it'; end if;
  if v_main >= (r.rules ->> 'results')::int then raise exception 'That was your last roll'; end if;
  select count(*) into v_used from public.room_events where room_id = p_room and round = r.round and kind = 'reroll' and user_id = v_uid;
  if v_used >= v_max then raise exception 'No re-rolls left this game'; end if;

  -- Pay: a token first, else gems.
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = 'dice_reroll' and qty > 0;
  v_token := found;
  if not v_token then
    select reroll_gems into v_cost from public.economy_config limit 1;
    perform private.pay(v_uid, 0, -coalesce(v_cost, 5), 'reroll:' || r.code);
  end if;

  v_last := v_results -> (jsonb_array_length(v_results) - 1);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}', v_results - (jsonb_array_length(v_results) - 1)),
    score = score - coalesce((v_last ->> 'value')::int, 0)
  where room_id = p_room and user_id = v_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'reroll', jsonb_build_object('name', p.name, 'old', v_last, 'token', v_token, 'left', v_max - v_used - 1));
  return private.roll_for(p_room, v_uid, false) || jsonb_build_object('rerolled', v_last -> 'value', 'reroll_left', v_max - v_used - 1, 'token', v_token);
end;
$$;

-- ---------- coin tables: not for Carrom yet ----------
-- Same as 0019, plus the Carrom check.
create or replace function public.room_set_stake(p_room uuid, p_stake int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Stakes are for friends'' rooms and quick matches'; end if;
  if r.status = 'playing' then raise exception 'Change the stake between games'; end if;
  if p_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
  if p_stake > 0 and r.game = 'carrom' then raise exception 'Coin tables for Carrom come after the beta'; end if;
  update public.game_rooms set stake = p_stake, updated_at = now() where id = p_room;
  insert into public.room_events (room_id, user_id, round, kind, data) values (p_room, v_uid, r.round, 'stake', jsonb_build_object('stake', p_stake));
end;
$$;

-- ---------- who can call what ----------
revoke all on function private.to_stash(uuid, text, int, int, text, int), private.stash_reason(text), private.activity_metric(uuid, text, timestamptz),
  private.activities_of(uuid), private.claim_activity(uuid, text), private.claim_stash_row(uuid, bigint), private.store_offers(),
  private.store_deals(date) from public, anon, authenticated;
revoke all on function public.activity_list(), public.activity_claim(text), public.stash_list(), public.stash_claim(bigint), public.stash_claim_all(),
  public.inbox_counts(), public.store(), public.store_buy(text), public.store_gift(), public.dice_reroll(uuid) from public, anon;
grant execute on function public.activity_list(), public.activity_claim(text), public.stash_list(), public.stash_claim(bigint), public.stash_claim_all(),
  public.inbox_counts(), public.store(), public.store_buy(text), public.store_gift(), public.dice_reroll(uuid) to authenticated;
grant select on public.economy_config, public.activity_defs, public.stash, public.activity_claims to authenticated;

-- ===== 0030_referrals_lucky_boxes.sql =====
-- 0030: Invite friends (referrals) and lucky boxes. Run this once in the Supabase SQL editor, after 0001-0029.
-- Safe to run twice.
--
-- * Referrals: every player's friend code is also their invite code. A new player (first 14 days, not a guest)
--   enters it once, by opening an invite link or typing it. Both players are made friends, and both get
--   rewards in three steps: when the new player joins, after their 3rd game and when they reach level 5.
--   Rewards land in the stash. Inviting more friends who play their 3 games unlocks referral milestones
--   (on the Activities screen). One player can bring in up to 100 friends.
-- * Lucky boxes: three kinds (Lucky, Golden, Diamond) kept in the inventory as items. Opening one picks a
--   prize here on the server from a table anyone can see (coins, gems, items or a look you don't own yet).
--   Boxes come from referrals, activities and milestones, and the shop sells them for gems or coins.
--
-- Coins and gems are play money. Nothing here costs real money.

-- ---------- referrals ----------
create table if not exists public.referrals (
  invitee_id uuid primary key references auth.users(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  played_at timestamptz,   -- the new player finished their 3rd game
  level_at timestamptz,    -- the new player reached level 5
  check (invitee_id <> inviter_id)
);
create index if not exists referrals_inviter_idx on public.referrals (inviter_id, at desc);
alter table public.referrals enable row level security;
drop policy if exists "players see their referrals" on public.referrals;
create policy "players see their referrals" on public.referrals for select to authenticated
  using (inviter_id = (select auth.uid()) or invitee_id = (select auth.uid()));
revoke insert, update, delete, truncate on public.referrals from authenticated;
revoke all on public.referrals from anon;

-- What each step pays. inviter_*: the player who shared the code. invitee_*: the new player.
create or replace function private.referral_steps()
returns table (step text, sort int, title text, inviter_coins int, inviter_gems int, inviter_box text,
  invitee_coins int, invitee_gems int, invitee_box text)
language sql immutable set search_path = '' as $$
  values
    ('join',  1, 'Joins with your code', 200,  0,  'box_lucky', 500, 10, 'box_lucky'),
    ('play',  2, 'Plays 3 games',        500,  10, 'box_gold',  300, 5,  null::text),
    ('level', 3, 'Reaches level 5',      1000, 25, 'box_gold',  500, 10, 'box_gold');
$$;

-- Puts one step's rewards in both players' stashes.
create or replace function private.referral_pay(p_inviter uuid, p_invitee uuid, p_step text)
returns void language plpgsql security definer set search_path = '' as $$
declare s record; v_ic text; v_nc text;
begin
  select * into s from private.referral_steps() x where x.step = p_step;
  if not found then return; end if;
  select friend_code into v_ic from public.profiles where user_id = p_inviter;
  select friend_code into v_nc from public.profiles where user_id = p_invitee;
  -- The source names the other player's code, so the stash can say who the reward is for.
  perform private.to_stash(p_inviter, 'referral:' || p_step || ':' || coalesce(v_nc, ''), s.inviter_coins, s.inviter_gems,
    s.inviter_box, case when s.inviter_box is null then 0 else 1 end);
  perform private.to_stash(p_invitee, 'invited:' || p_step || ':' || coalesce(v_ic, ''), s.invitee_coins, s.invitee_gems,
    s.invitee_box, case when s.invitee_box is null then 0 else 1 end);
end;
$$;

-- Moves a new player's referral on when they've done the next thing. Safe to call any time.
create or replace function private.referral_check(p_invitee uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.referrals;
begin
  select * into r from public.referrals where invitee_id = p_invitee for update;
  if not found or (r.played_at is not null and r.level_at is not null) then return; end if;
  if r.played_at is null and private.activity_metric(p_invitee, 'games', '-infinity'::timestamptz) >= 3 then
    update public.referrals set played_at = now() where invitee_id = p_invitee;
    perform private.referral_pay(r.inviter_id, p_invitee, 'play');
  end if;
  if r.level_at is null and 1 + private.xp_of(p_invitee) / 100 >= 5 then
    update public.referrals set level_at = now() where invitee_id = p_invitee;
    perform private.referral_pay(r.inviter_id, p_invitee, 'level');
  end if;
end;
$$;

-- After every saved game, check the players who were invited.
create or replace function private.referral_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  for v in select r.invitee_id from public.referrals r
           where r.invitee_id = any (new.player_ids) and (r.played_at is null or r.level_at is null) loop
    perform private.referral_check(v);
  end loop;
  return new;
end;
$$;
drop trigger if exists referral_game on public.game_results;
create trigger referral_game after insert on public.game_results for each row execute function private.referral_game();

-- Use an invite code. Once per player, in their first 14 days, not as a guest.
create or replace function public.referral_redeem(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_inv uuid; v_made timestamptz; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if private.is_guest(v_uid) then raise exception 'Save your progress first, then your invite gift is waiting'; end if;
  if exists (select 1 from public.referrals where invitee_id = v_uid) then raise exception 'You''ve already used an invite code'; end if;
  select user_id into v_inv from public.profiles where friend_code = v_code;
  if not found then raise exception 'No player has the invite code %', v_code; end if;
  if v_inv = v_uid then raise exception 'That''s your own code. Share it with friends instead'; end if;
  if private.is_guest(v_inv) then raise exception 'That player is a guest, so their code can''t be used yet'; end if;
  select created_at into v_made from auth.users where id = v_uid;
  if v_made < now() - interval '14 days' then raise exception 'Invite codes are for new players, in their first 14 days'; end if;
  if exists (select 1 from public.referrals where invitee_id = v_inv and inviter_id = v_uid) then
    raise exception 'You invited this player, so they can''t invite you back';
  end if;
  if (select count(*) from public.referrals where inviter_id = v_inv) >= 100 then raise exception 'That code has brought in 100 friends already'; end if;

  insert into public.referrals (invitee_id, inviter_id) values (v_uid, v_inv) on conflict (invitee_id) do nothing;
  if not found then raise exception 'You''ve already used an invite code'; end if;

  -- Make them friends.
  update public.friendships set status = 'accepted', responded_at = coalesce(responded_at, now())
  where least(requester_id, addressee_id) = least(v_uid, v_inv) and greatest(requester_id, addressee_id) = greatest(v_uid, v_inv);
  if not found then
    insert into public.friendships (requester_id, addressee_id, status, responded_at) values (v_inv, v_uid, 'accepted', now());
  end if;

  perform private.referral_pay(v_inv, v_uid, 'join');
  perform private.referral_check(v_uid);
  return public.referral_info();
end;
$$;

-- The Invite friends screen: your code, the reward steps, who you've brought in and whether you can still use a code.
create or replace function public.referral_info()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_made timestamptz; v uuid; v_by jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  -- Catch up anyone whose progress moved without a game (a level from challenges, say).
  perform private.referral_check(v_uid);
  for v in select invitee_id from public.referrals where inviter_id = v_uid and (played_at is null or level_at is null) limit 100 loop
    perform private.referral_check(v);
  end loop;
  select created_at into v_made from auth.users where id = v_uid;
  select jsonb_build_object('user_id', r.inviter_id, 'name', p.name, 'code', p.friend_code, 'at', r.at, 'played', r.played_at is not null, 'leveled', r.level_at is not null)
    into v_by from public.referrals r join public.profiles p on p.user_id = r.inviter_id where r.invitee_id = v_uid;
  return jsonb_build_object(
    'code', (select friend_code from public.profiles where user_id = v_uid),
    'guest', private.is_guest(v_uid),
    'invited_by', v_by,
    'can_redeem', v_by is null and not private.is_guest(v_uid) and v_made >= now() - interval '14 days',
    'redeem_until', v_made + interval '14 days',
    'steps', (select jsonb_agg(to_jsonb(s) order by s.sort) from private.referral_steps() s),
    'friends', coalesce((select jsonb_agg(jsonb_build_object('user_id', r.invitee_id, 'name', p.name, 'at', r.at,
        'games', least(3, private.activity_metric(r.invitee_id, 'games', '-infinity'::timestamptz)),
        'level', 1 + private.xp_of(r.invitee_id) / 100,
        'played', r.played_at is not null, 'leveled', r.level_at is not null) order by r.at desc)
      from public.referrals r join public.profiles p on p.user_id = r.invitee_id where r.inviter_id = v_uid), '[]'::jsonb),
    'joined', (select count(*) from public.referrals where inviter_id = v_uid),
    'qualified', (select count(*) from public.referrals where inviter_id = v_uid and played_at is not null),
    'max', 100);
end;
$$;

-- ---------- activities: referral milestones, and boxes as rewards ----------
-- Same as 0029, plus 'referrals': friends you invited who have played their 3 games.
create or replace function private.activity_metric(p_user uuid, p_metric text, p_from timestamptz)
returns int language plpgsql stable security definer set search_path = '' as $$
declare v bigint := 0;
begin
  if p_metric in ('games', 'wins', 'snakes', 'carrom', 'dice', 'dsix') then
    select case p_metric
        when 'games' then count(*)
        when 'wins' then count(*) filter (where (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false))
        when 'snakes' then count(*) filter (where g.game = 'snakes')
        when 'carrom' then count(*) filter (where g.game = 'carrom')
        when 'dice' then count(*) filter (where g.game = 'double_six')
        else coalesce(sum(case when g.game = 'double_six' then (
          select count(*) from jsonb_array_elements(coalesce(x -> 'results', '[]'::jsonb)) r,
            jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
          where jsonb_typeof(t) = 'array' and jsonb_array_length(t) = 2 and t = '[6, 6]'::jsonb) else 0 end), 0) end
    into v
    from public.game_results g, jsonb_array_elements(g.players) x
    where g.player_ids @> array[p_user] and jsonb_array_length(g.players) >= 2 and g.finished_at >= p_from
      and (x ->> 'user_id')::uuid = p_user;
  elsif p_metric = 'stakes' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'stake:%';
  elsif p_metric = 'pots' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'pot:%';
  elsif p_metric = 'daily' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why = 'daily';
  elsif p_metric = 'lucky' then
    select count(*) into v from public.lucky_plays where user_id = p_user and created_at >= p_from;
  elsif p_metric = 'level' then
    v := 1 + private.xp_of(p_user) / 100;
  elsif p_metric = 'friends' then
    select count(*) into v from public.friendships where status = 'accepted' and (requester_id = p_user or addressee_id = p_user);
  elsif p_metric = 'titles' then
    select count(*) into v from public.tournaments where champion_id = p_user and status = 'finished';
  elsif p_metric = 'streak' then
    select coalesce(best_streak, 0) into v from public.player_progress where user_id = p_user;
  elsif p_metric = 'referrals' then
    select count(*) into v from public.referrals where inviter_id = p_user and played_at is not null;
  end if;
  return least(coalesce(v, 0), 2000000000)::int;
end;
$$;

insert into public.activity_defs (id, kind, metric, goal, tier, title, icon, coins, gems, item, qty, sort) values
  ('m_refer_1', 'milestone', 'referrals', 1,  1, 'Bring in a friend',   '💌', 300,  5,   'box_lucky',   1, 5),
  ('m_refer_2', 'milestone', 'referrals', 3,  2, 'Bring in 3 friends',  '💌', 800,  15,  'box_gold',    1, 5),
  ('m_refer_3', 'milestone', 'referrals', 5,  3, 'Bring in 5 friends',  '💌', 1500, 30,  'box_gold',    2, 5),
  ('m_refer_4', 'milestone', 'referrals', 10, 4, 'Bring in 10 friends', '💌', 3000, 60,  'box_diamond', 1, 5),
  ('m_refer_5', 'milestone', 'referrals', 25, 5, 'Bring in 25 friends', '💌', 8000, 150, 'box_diamond', 3, 5),
  ('w_play15',  'weekly',    'games',     15, 1, 'Play 15 games',       '🎲', 150,  3,   'box_lucky',   1, 10),
  ('m_games_2', 'milestone', 'games',     50, 2, 'Play 50 games',       '🎲', 300,  5,   'box_gold',    1, 10),
  ('m_wins_2',  'milestone', 'wins',      25, 2, 'Win 25 games',        '🏆', 300,  5,   'box_gold',    1, 20)
on conflict (id) do update set kind = excluded.kind, metric = excluded.metric, goal = excluded.goal, tier = excluded.tier,
  title = excluded.title, icon = excluded.icon, coins = excluded.coins, gems = excluded.gems, item = excluded.item,
  qty = excluded.qty, sort = excluded.sort;

-- ---------- lucky boxes ----------
-- What can come out of each box, and how often (weight out of the box's total). 'look' is a dice, board,
-- frame, title, sound or sticker pack you don't own yet; if you own them all you get look_coins instead.
create or replace function private.box_loot(p_box text)
returns table (prize text, weight int, coins int, gems int, item text, qty int)
language sql immutable set search_path = '' as $$
  select l.prize, l.weight, l.coins, l.gems, l.item, l.qty from (values
    ('box_lucky',   'coins_s', 40, 100,  0,  null::text,     0),
    ('box_lucky',   'coins_m', 25, 250,  0,  null,           0),
    ('box_lucky',   'gems',    12, 0,    3,  null,           0),
    ('box_lucky',   'reroll',  10, 0,    0,  'dice_reroll',  1),
    ('box_lucky',   'boost',   6,  0,    0,  'boost',        1),
    ('box_lucky',   'freeze',  4,  0,    0,  'freeze',       1),
    ('box_lucky',   'look',    3,  300,  0,  null,           0),
    ('box_gold',    'coins_s', 35, 400,  0,  null,           0),
    ('box_gold',    'coins_m', 20, 800,  0,  null,           0),
    ('box_gold',    'gems',    15, 0,    10, null,           0),
    ('box_gold',    'gems_l',  2,  0,    25, null,           0),
    ('box_gold',    'reroll',  12, 0,    0,  'dice_reroll',  3),
    ('box_gold',    'boost',   8,  0,    0,  'boost',        2),
    ('box_gold',    'look',    8,  1000, 0,  null,           0),
    ('box_diamond', 'coins_s', 30, 1500, 0,  null,           0),
    ('box_diamond', 'coins_m', 15, 3000, 0,  null,           0),
    ('box_diamond', 'gems',    20, 0,    30, null,           0),
    ('box_diamond', 'gems_l',  8,  0,    60, null,           0),
    ('box_diamond', 'reroll',  12, 0,    0,  'dice_reroll',  5),
    ('box_diamond', 'look',    15, 3000, 0,  null,           0)
  ) l(box, prize, weight, coins, gems, item, qty)
  where l.box = p_box;
$$;

create table if not exists public.box_opens (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  box text not null,
  prize jsonb not null,
  at timestamptz not null default now()
);
create index if not exists box_opens_user_idx on public.box_opens (user_id, id desc);
alter table public.box_opens enable row level security;
drop policy if exists "players see their box opens" on public.box_opens;
create policy "players see their box opens" on public.box_opens for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete, truncate on public.box_opens from authenticated;
revoke all on public.box_opens from anon;

-- The odds, for the box screen. Every box shows exactly what it can give.
create or replace function public.box_odds()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(b, (select jsonb_agg(jsonb_build_object('prize', z.prize, 'pct', round(z.weight * 100.0 / z.total, 1),
      'coins', case when z.prize = 'look' then 0 else z.coins end, 'gems', z.gems, 'item', z.item, 'qty', z.qty) order by z.weight desc)
    from (select l.*, sum(l.weight) over () as total from private.box_loot(b) l) z))
  from unnest(array['box_lucky', 'box_gold', 'box_diamond']) b;
$$;

-- Open one box. The prize is picked here and paid straight away.
create or replace function public.box_open(p_box text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l record; v_look record; v_have int; v_prize jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_box not in ('box_lucky', 'box_gold', 'box_diamond') then raise exception 'That isn''t a box'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;   -- one box at a time
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = p_box and qty > 0;
  if not found then raise exception 'You don''t have one of these'; end if;

  -- Weighted pick: the smallest -ln(random) / weight wins.
  select * into l from private.box_loot(p_box) x order by -ln(1 - random()) / x.weight limit 1;

  if l.prize = 'look' then
    select s.kind, s.id into v_look from private.shop_items() s
    where (s.price > 0 or s.need = 'gems') and (p_box <> 'box_lucky' or (s.price between 1 and 300))
      and not private.item_unlocked(v_uid, s.kind, s.id)
    order by (p_box = 'box_diamond' and coalesce(s.need, '') = 'gems') desc, random() limit 1;
    if found then
      update public.player_progress set owned = array_append(coalesce(owned, '{}'), v_look.kind || ':' || v_look.id) where user_id = v_uid;
      v_prize := jsonb_build_object('prize', 'look', 'kind', v_look.kind, 'id', v_look.id);
    else
      v_prize := jsonb_build_object('prize', 'coins', 'coins', l.coins, 'note', 'You own every look, so you get coins');
    end if;
  elsif l.item is not null then
    select coalesce((select qty from public.player_items where user_id = v_uid and item = l.item), 0) into v_have;
    if v_have + l.qty > 20 then
      v_prize := jsonb_build_object('prize', 'coins', 'coins', 200 * l.qty, 'note', 'Your bag of these is full, so you get coins');
    else
      perform private.give_item(v_uid, l.item, l.qty);
      v_prize := jsonb_build_object('prize', l.prize, 'item', l.item, 'qty', l.qty);
    end if;
  else
    v_prize := jsonb_build_object('prize', l.prize, 'coins', l.coins, 'gems', l.gems);
  end if;
  if coalesce((v_prize ->> 'coins')::int, 0) > 0 or coalesce((v_prize ->> 'gems')::int, 0) > 0 then
    perform private.pay(v_uid, coalesce((v_prize ->> 'coins')::int, 0), coalesce((v_prize ->> 'gems')::int, 0), 'box:' || p_box);
  end if;
  insert into public.box_opens (user_id, box, prize) values (v_uid, p_box, v_prize);
  delete from public.box_opens where user_id = v_uid and id < (select min(id) from (select id from public.box_opens where user_id = v_uid order by id desc limit 50) z);
  return jsonb_build_object('box', p_box, 'prize', v_prize, 'progress', public.my_progress());
end;
$$;

-- ---------- the shop: boxes ----------
-- Same as 0029, plus boxes.
create or replace function private.store_offers()
returns table (id text, sect text, title text, icon text, cost_coins int, cost_gems int, coins int, gems int,
  item text, qty int, items jsonb, per_day int, once boolean, tag text, sort int)
language sql immutable set search_path = '' as $$
  values
    ('coins_s',  'coins',   'Pile of coins',    '🪙', 0,    10,  300,  0,  null::text, 0, null::jsonb, null::int, false, null::text, 10),
    ('coins_m',  'coins',   'Bag of coins',     '💰', 0,    30,  1000, 0,  null, 0, null, null, false, 'Popular', 20),
    ('coins_l',  'coins',   'Chest of coins',   '🧰', 0,    100, 3600, 0,  null, 0, null, null, false, 'Best value', 30),
    ('gems_s',   'gems',    'Handful of gems',  '💎', 600,  0,   0,    5,  null, 0, null, 3,    false, null, 10),
    ('gems_m',   'gems',    'Pouch of gems',    '💎', 1100, 0,   0,    10, null, 0, null, 2,    false, 'Popular', 20),
    ('gems_l',   'gems',    'Crate of gems',    '💎', 2800, 0,   0,    30, null, 0, null, 1,    false, 'Best value', 30),
    ('box_lc',   'boxes',   'Lucky box',        '🎁', 500,  0,   0,    0,  'box_lucky', 1, null, 2, false, '2 a day', 5),
    ('box_l1',   'boxes',   'Lucky box',        '🎁', 0,    15,  0,    0,  'box_lucky', 1, null, null, false, null, 10),
    ('box_l5',   'boxes',   '5 Lucky boxes',    '🎁', 0,    60,  0,    0,  'box_lucky', 5, null, null, false, 'Save 20%', 20),
    ('box_g1',   'boxes',   'Golden box',       '🎁', 0,    40,  0,    0,  'box_gold', 1, null, null, false, null, 30),
    ('box_d1',   'boxes',   'Diamond box',      '🎁', 0,    100, 0,    0,  'box_diamond', 1, null, null, false, 'Rare looks', 40),
    ('reroll_1', 'items',   'Dice re-roll',     '🎲', 0,    5,   0,    0,  'dice_reroll', 1, null, null, false, null, 10),
    ('reroll_5', 'items',   '5 dice re-rolls',  '🎲', 0,    20,  0,    0,  'dice_reroll', 5, null, null, false, 'Save 20%', 20),
    ('boost_1',  'items',   'Coin boost',       '🚀', 150,  0,   0,    0,  'boost', 1, null, null, false, null, 30),
    ('swap_1',   'items',   'Challenge swap',   '🔄', 100,  0,   0,    0,  'reroll', 1, null, null, false, null, 40),
    ('freeze_1', 'items',   'Streak freeze',    '🧊', 0,    10,  0,    0,  'freeze', 1, null, null, false, null, 50),
    ('starter',  'bundles', 'Starter pack',     '🎁', 0,    20,  1500, 0,  null, 0, '{"dice_reroll": 3, "boost": 1, "box_gold": 1}'::jsonb, null, true, 'One time only', 10),
    ('pro',      'bundles', 'Pro pack',         '👑', 0,    60,  4000, 0,  null, 0, '{"dice_reroll": 5, "boost": 2, "freeze": 1, "box_lucky": 2}'::jsonb, 1, false, 'Once a day', 20);
$$;

-- ---------- who can call what ----------
revoke all on function private.referral_steps(), private.referral_pay(uuid, uuid, text), private.referral_check(uuid), private.referral_game(),
  private.box_loot(text) from public, anon, authenticated;
revoke all on function public.referral_redeem(text), public.referral_info(), public.box_odds(), public.box_open(text) from public, anon;
grant execute on function public.referral_redeem(text), public.referral_info(), public.box_odds(), public.box_open(text) to authenticated;
grant select on public.referrals, public.box_opens to authenticated;

-- ===== 0031_roll_lock.sql =====
-- 0031: one tap, one roll. Run this once in the Supabase SQL editor, after 0001-0030. Safe to run twice.
--
-- The server already turns down a roll from a player whose turn it isn't. This adds a second check for
-- repeat taps: the phone now sends the id of the newest roll it has shown (p_seen). If a newer roll exists,
-- the phone is tapping on an old screen (a double tap, a tap while the last roll was still landing, or the
-- same player on two phones), so the roll is turned down. A chain roll on a 6 still works: by then the phone
-- has shown the 6, so its p_seen is up to date.
--
-- The gem re-roll in Double six (0029) gets the same check, so a double tap can never spend gems twice.
--
-- Older copies of the app that don't send p_seen still roll as before (the check is skipped).
-- The automatic roll when the timer runs out and bots don't go through these two functions, so they're unchanged.

-- The old one-argument versions go, so that the app's call (with or without p_seen) has exactly one match.
drop function if exists public.dice_roll(uuid);
drop function if exists public.snakes_roll(uuid);

create or replace function private.check_roll_seen(p_room uuid, p_seen bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Wait for anyone else's roll on this room to finish first, so the check sees it.
  perform 1 from public.game_rooms where id = p_room for update;
  if p_seen is not null and exists (
    select 1 from public.room_events e where e.room_id = p_room and e.kind = 'roll' and e.id > p_seen
  ) then
    raise exception 'Wait for the last roll to land' using errcode = 'P0001', hint = 'roll_stale';
  end if;
end;
$$;

create or replace function public.dice_roll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.roll_for(p_room, (select auth.uid()), false);
end;
$$;

create or replace function public.snakes_roll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.snakes_roll_for(p_room, (select auth.uid()), false);
end;
$$;

-- The gem re-roll: 0029's function moves to private.dice_reroll_core unchanged, and the app's call goes
-- through the same check first. (Run after 0029; if 0029 is run again later, run this file again too.)
do $$
begin
  if to_regprocedure('public.dice_reroll(uuid)') is not null then
    drop function if exists private.dice_reroll_core(uuid);
    alter function public.dice_reroll(uuid) rename to dice_reroll_core;
    alter function public.dice_reroll_core(uuid) set schema private;
  end if;
end $$;

create or replace function public.dice_reroll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.dice_reroll_core(p_room);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.dice_reroll_core(uuid) from public, anon, authenticated;
revoke all on function public.dice_reroll(uuid, bigint) from public, anon;
grant execute on function public.dice_reroll(uuid, bigint) to authenticated;
revoke all on function private.check_roll_seen(uuid, bigint) from public, anon, authenticated;
revoke all on function public.dice_roll(uuid, bigint), public.snakes_roll(uuid, bigint) from public, anon;
grant execute on function public.dice_roll(uuid, bigint), public.snakes_roll(uuid, bigint) to authenticated;

-- Tell the API about the new arguments straight away.
notify pgrst, 'reload schema';

-- ===== 0032_public_rooms.sql =====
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
