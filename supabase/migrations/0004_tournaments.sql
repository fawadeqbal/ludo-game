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
