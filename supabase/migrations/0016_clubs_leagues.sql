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
