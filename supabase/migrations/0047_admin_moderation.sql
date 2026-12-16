-- 0047: player reports, chat moderation, live rooms and crash reports for the admin panel.
-- Run this once in the Supabase SQL editor, after 0001-0046. Safe to run twice.
--
-- Players: a Report button on another player's profile (cheating, abusive chat, bad name or photo, spam, other).
--   One report per player about the same person a day, at most 10 a day.
-- Staff (admin panel):
--   * Reports: the queue of open reports, resolve or dismiss them (moderation.view / moderation.resolve).
--   * Chat: every room's chat, newest first, search it and delete lines (moderation.view / moderation.resolve).
--   * Live rooms: rooms open now, who is in them, and close one; stakes go back through the existing refund trigger (ops.live).
--   * Crash reports: errors from players' phones grouped by message, with every occurrence (ops.errors).
-- Bots never count as players here and can't be reported. Every change is written to the audit log.

-- ---------- player reports ----------
create table if not exists public.player_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references auth.users(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('cheating', 'abuse', 'name', 'photo', 'spam', 'other')),
  note text check (char_length(note) <= 300),
  room_code text check (room_code ~ '^[A-Z0-9]{6}$'),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  handled_note text check (char_length(handled_note) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists player_reports_status_idx on public.player_reports (status, created_at desc);
create index if not exists player_reports_user_idx on public.player_reports (user_id, created_at desc);
create index if not exists player_reports_reporter_idx on public.player_reports (reporter_id, created_at desc);
alter table public.player_reports enable row level security;
revoke all on public.player_reports from public, anon, authenticated;

-- What the app calls. Returns true when the report was saved, false when it was a repeat (the app says thanks either way).
create or replace function public.report_player(p_user uuid, p_reason text, p_note text default null, p_room text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_room text := upper(nullif(btrim(coalesce(p_room, '')), ''));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_user is null or p_user = v_uid then raise exception 'You can''t report yourself'; end if;
  if p_reason is null or p_reason not in ('cheating', 'abuse', 'name', 'photo', 'spam', 'other') then raise exception 'Pick a reason'; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then raise exception 'Player not found'; end if;
  if private.admin_is_bot(p_user) then return false; end if;
  if v_room is not null and v_room !~ '^[A-Z0-9]{6}$' then v_room := null; end if;
  if exists (select 1 from public.player_reports r where r.reporter_id = v_uid and r.user_id = p_user and r.created_at > now() - interval '1 day') then
    return false;
  end if;
  if (select count(*) from public.player_reports r where r.reporter_id = v_uid and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'You''ve sent a lot of reports today. Try again tomorrow.';
  end if;
  insert into public.player_reports (reporter_id, user_id, reason, note, room_code) values (v_uid, p_user, p_reason, v_note, v_room);
  return true;
end;
$$;

-- ---------- reports in the panel ----------
create or replace function private.admin_report_row(r public.player_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'userId', r.user_id, 'name', private.admin_name(r.user_id),
    'reporterId', r.reporter_id, 'reporterName', case when r.reporter_id is null then null else private.admin_name(r.reporter_id) end,
    'reason', r.reason, 'note', r.note, 'roomCode', r.room_code, 'status', r.status, 'createdAt', r.created_at,
    'handledBy', case when r.handled_by is null then null else private.admin_name(r.handled_by) end,
    'handledAt', r.handled_at, 'handledNote', r.handled_note,
    'openOnPlayer', (select count(*) from public.player_reports x where x.user_id = r.user_id and x.status = 'open'),
    'mutedUntil', (select m.until from public.player_mutes m where m.user_id = r.user_id and m.until > now()),
    'bannedUntil', (select u.banned_until from auth.users u where u.id = r.user_id and u.banned_until > now()))
$$;

-- p_status: 'open' (default), 'resolved', 'dismissed', 'all'. p_q: a player's name (reported or reporter).
create or replace function public.admin_reports_list(p_status text default 'open', p_reason text default null, p_q text default null, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_status text := coalesce(nullif(p_status, ''), 'open');
begin
  perform private.admin_require('moderation.view');
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
        'open', count(*) filter (where status = 'open'),
        'resolved', count(*) filter (where status = 'resolved'),
        'dismissed', count(*) filter (where status = 'dismissed'),
        'today', count(*) filter (where created_at > now() - interval '1 day')) from public.player_reports),
    'rows', (select coalesce(jsonb_agg(private.admin_report_row(r) order by r.created_at desc), '[]')
      from (select r.* from public.player_reports r
            where (v_status = 'all' or r.status = v_status)
              and (p_reason is null or p_reason = '' or r.reason = p_reason)
              and (v_q is null or private.admin_name(r.user_id) ilike '%' || v_q || '%'
                   or (r.reporter_id is not null and private.admin_name(r.reporter_id) ilike '%' || v_q || '%'))
            order by r.created_at desc limit least(greatest(coalesce(p_limit, 200), 1), 500)) r));
end;
$$;

-- Marks reports resolved or dismissed (or opens them again).
create or replace function public.admin_reports_handle(p_ids bigint[], p_status text, p_note text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int; v_note text := nullif(left(btrim(coalesce(p_note, '')), 200), ''); v_names text;
begin
  perform private.admin_require('moderation.resolve');
  if p_status not in ('open', 'resolved', 'dismissed') then raise exception 'Unknown status' using errcode = '22023'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'Pick at least one report' using errcode = '22023'; end if;
  select string_agg(distinct private.admin_name(r.user_id), ', ') into v_names from public.player_reports r where r.id = any (p_ids) and r.status <> p_status;
  update public.player_reports r set status = p_status,
    handled_by = case when p_status = 'open' then null else (select auth.uid()) end,
    handled_at = case when p_status = 'open' then null else now() end,
    handled_note = case when p_status = 'open' then null else v_note end
  where r.id = any (p_ids) and r.status <> p_status;
  get diagnostics v_n = row_count;
  if v_n = 0 then return 0; end if;
  perform private.admin_log('report.' || case p_status when 'open' then 'reopen' when 'resolved' then 'resolve' else 'dismiss' end, 'report',
    array_to_string(p_ids, ','),
    case p_status when 'open' then 'Opened ' when 'resolved' then 'Resolved ' else 'Dismissed ' end
      || v_n || case when v_n = 1 then ' report' else ' reports' end || coalesce(' about ' || v_names, ''),
    v_note, jsonb_build_object('ids', to_jsonb(p_ids)));
  return v_n;
end;
$$;

-- ---------- chat ----------
-- Every room's chat, newest first. p_cursor: the id to continue below. The game keeps chat for 7 days.
create or replace function public.admin_chat_list(p_q text default null, p_room text default null, p_user uuid default null,
  p_cursor bigint default null, p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_room text := upper(nullif(btrim(coalesce(p_room, '')), ''));
  v_lim int := least(greatest(coalesce(p_limit, 100), 1), 300); v_rows jsonb; v_n int;
begin
  perform private.admin_require('moderation.view');
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'roomId', m.room_id, 'roomCode', g.code, 'roomName', g.name, 'game', g.game,
      'userId', m.user_id, 'name', m.name, 'bot', private.admin_is_bot(m.user_id), 'kind', m.kind, 'body', m.body, 'createdAt', m.created_at,
      'mutedUntil', (select x.until from public.player_mutes x where x.user_id = m.user_id and x.until > now())) order by m.id desc), '[]'),
    count(*)
  into v_rows, v_n
  from (select m.* from public.room_messages m
        where (p_cursor is null or m.id < p_cursor)
          and (p_user is null or m.user_id = p_user)
          and (v_room is null or exists (select 1 from public.game_rooms g where g.id = m.room_id and g.code = v_room))
          and (v_q is null or m.body ilike '%' || v_q || '%' or m.name ilike '%' || v_q || '%')
        order by m.id desc limit v_lim) m
  left join public.game_rooms g on g.id = m.room_id;
  return jsonb_build_object('items', v_rows,
    'nextCursor', case when v_n = v_lim then (select min((r ->> 'id')::bigint) from jsonb_array_elements(v_rows) r)::text end);
end;
$$;

create or replace function public.admin_chat_delete(p_ids bigint[], p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int; v_gone jsonb;
begin
  perform private.admin_require('moderation.resolve');
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'Pick at least one message' using errcode = '22023'; end if;
  if cardinality(p_ids) > 200 then raise exception 'Delete at most 200 at a time' using errcode = '22023'; end if;
  with d as (delete from public.room_messages m where m.id = any (p_ids) returning m.id, m.user_id, m.name, m.body)
  select count(*), coalesce(jsonb_agg(jsonb_build_object('id', id, 'userId', user_id, 'name', name, 'body', body)), '[]') into v_n, v_gone from d;
  if v_n = 0 then raise exception 'Those messages are already gone' using errcode = 'P0002'; end if;
  perform private.admin_log('chat.delete', 'chat', array_to_string(p_ids, ','),
    'Deleted ' || v_n || case when v_n = 1 then ' chat message' else ' chat messages' end
      || coalesce(' from ' || (select string_agg(distinct x ->> 'name', ', ') from jsonb_array_elements(v_gone) x), ''),
    p_reason, jsonb_build_object('messages', v_gone));
  return v_n;
end;
$$;

-- ---------- live rooms ----------
create or replace function private.admin_room_row(r public.game_rooms)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'game', r.game, 'kind', r.kind, 'status', r.status,
    'isPublic', r.is_public, 'stake', r.stake, 'pot', r.pot, 'round', r.round, 'maxPlayers', r.max_players,
    'players', (select count(*) from public.room_players p where p.room_id = r.id),
    'bots', (select count(*) from public.room_players p where p.room_id = r.id and private.admin_is_bot(p.user_id)),
    'hostId', r.host_id, 'hostName', private.admin_name(r.host_id), 'tournament', r.match_id is not null,
    'createdAt', r.created_at, 'updatedAt', r.updated_at, 'turnDeadline', r.turn_deadline)
$$;

-- p_status: 'lobby', 'playing', 'finished' or '' for all. p_kind: 'casual', 'quick', 'ranked', 'tournament'.
create or replace function public.admin_rooms_list(p_status text default null, p_game text default null, p_kind text default null,
  p_q text default null, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform private.admin_require('ops.live');
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
        'lobby', count(*) filter (where status = 'lobby'),
        'playing', count(*) filter (where status = 'playing'),
        'finished', count(*) filter (where status = 'finished'),
        'staked', coalesce(sum(pot), 0),
        'playersInGames', (select count(distinct p.user_id) from public.room_players p join public.game_rooms g on g.id = p.room_id
                           where g.status = 'playing' and not private.admin_is_bot(p.user_id)))
      from public.game_rooms),
    'rows', (select coalesce(jsonb_agg(private.admin_room_row(r) order by case r.status when 'playing' then 0 when 'lobby' then 1 else 2 end, r.updated_at desc), '[]')
      from (select r.* from public.game_rooms r
            where (p_status is null or p_status = '' or r.status = p_status)
              and (p_game is null or p_game = '' or r.game = p_game)
              and (p_kind is null or p_kind = '' or (p_kind = 'tournament' and r.match_id is not null) or (r.match_id is null and r.kind = p_kind))
              and (v_q is null or r.code = upper(v_q) or r.name ilike '%' || v_q || '%'
                   or exists (select 1 from public.room_players p where p.room_id = r.id and p.name ilike '%' || v_q || '%'))
            order by case r.status when 'playing' then 0 when 'lobby' then 1 else 2 end, r.updated_at desc
            limit least(greatest(coalesce(p_limit, 200), 1), 500)) r));
end;
$$;

create or replace function public.admin_room_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  perform private.admin_require('ops.live');
  select * into r from public.game_rooms where id = p_id;
  if not found then raise exception 'This room has closed' using errcode = 'P0002'; end if;
  return private.admin_room_row(r) || jsonb_build_object(
    'rules', r.rules,
    'turnSeat', r.turn_seat,
    'players_list', (select coalesce(jsonb_agg(jsonb_build_object('userId', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score,
        'staked', p.staked, 'bot', private.admin_is_bot(p.user_id), 'joinedAt', p.joined_at) order by p.seat), '[]')
      from public.room_players p where p.room_id = r.id),
    'chat', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'userId', m.user_id, 'name', m.name, 'kind', m.kind, 'body', m.body,
        'createdAt', m.created_at) order by m.id desc), '[]')
      from (select * from public.room_messages m where m.room_id = r.id order by m.id desc limit 50) m),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'round', e.round,
        'name', case when e.user_id is null then null else private.admin_name(e.user_id) end, 'at', e.created_at) order by e.id desc), '[]')
      from (select * from public.room_events e where e.room_id = r.id order by e.id desc limit 30) e),
    'eventCount', (select count(*) from public.room_events e where e.room_id = r.id));
end;
$$;

-- Closes a room for everyone. A game in play gives every stake back (private.refund_room in 0019).
create or replace function public.admin_room_close(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform private.admin_require('ops.live');
  if v_reason is null or char_length(v_reason) < 3 then raise exception 'Say why you''re closing it' using errcode = '22023'; end if;
  select * into r from public.game_rooms where id = p_id for update;
  if not found then raise exception 'This room has already closed' using errcode = 'P0002'; end if;
  perform private.admin_log('room.close', 'room', r.id::text, 'Closed room ' || r.code || ' (' || r.name || ')', v_reason,
    jsonb_build_object('code', r.code, 'status', r.status, 'pot', r.pot,
      'players', (select coalesce(jsonb_agg(p.name order by p.seat), '[]') from public.room_players p where p.room_id = r.id)));
  delete from public.game_rooms where id = r.id;
end;
$$;

-- ---------- crash reports ----------
create or replace function private.admin_error_key(p_message text, p_source text, p_line int)
returns text language sql immutable set search_path = '' as $$
  select md5(coalesce(p_message, '') || '|' || coalesce(p_source, '') || '|' || coalesce(p_line::text, ''))
$$;

-- Grouped by message, file and line. p_days: 1-30 (the game keeps reports for 30 days).
create or replace function public.admin_errors(p_days int default 7, p_q text default null, p_version text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_days int := least(greatest(coalesce(p_days, 7), 1), 30); v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_ver text := nullif(btrim(coalesce(p_version, '')), '');
begin
  perform private.admin_require('ops.errors');
  return (with e as (
      select * from public.client_errors e
      where e.at > now() - make_interval(days => v_days)
        and (v_ver is null or e.app_version = v_ver)
        and (v_q is null or e.message ilike '%' || v_q || '%' or e.source ilike '%' || v_q || '%'))
    select jsonb_build_object(
      'days', v_days,
      'total', (select count(*) from e),
      'players', (select count(distinct user_id) from e),
      'byDay', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'count', d.n) order by d.day), '[]')
        from (select (gs at time zone 'Asia/Karachi')::date as day,
                (select count(*) from e where (e.at at time zone 'Asia/Karachi')::date = (gs at time zone 'Asia/Karachi')::date) as n
              from generate_series(now() - make_interval(days => v_days - 1), now(), interval '1 day') gs) d),
      'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'count', v.n) order by v.n desc), '[]')
        from (select coalesce(e.app_version, '') as version, count(*) as n from e group by 1) v),
      'groups', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'message', g.message, 'source', g.source, 'line', g.line,
          'count', g.n, 'players', g.players, 'first', g.first, 'last', g.last, 'versions', g.versions) order by g.last desc), '[]')
        from (select private.admin_error_key(e.message, e.source, e.line) as key, e.message, e.source, e.line,
                count(*) as n, count(distinct e.user_id) as players, min(e.at) as first, max(e.at) as last,
                array_agg(distinct e.app_version) filter (where e.app_version is not null) as versions
              from e group by e.message, e.source, e.line order by max(e.at) desc limit 200) g)));
end;
$$;

create or replace function public.admin_error_group(p_key text, p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.admin_require('ops.errors');
  select jsonb_build_object('key', p_key, 'message', min(e.message), 'source', min(e.source), 'line', min(e.line),
      'count', count(*), 'players', count(distinct e.user_id), 'first', min(e.at), 'last', max(e.at))
    into v from public.client_errors e where private.admin_error_key(e.message, e.source, e.line) = p_key;
  if v is null or (v ->> 'count')::int = 0 then raise exception 'These reports are gone (they''re kept for 30 days)' using errcode = 'P0002'; end if;
  return v || jsonb_build_object('occurrences', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'userId', e.user_id,
        'name', case when e.user_id is null then null else private.admin_name(e.user_id) end,
        'url', e.url, 'agent', e.agent, 'version', e.app_version, 'col', e.col, 'stack', e.stack) order by e.at desc), '[]')
      from (select * from public.client_errors e where private.admin_error_key(e.message, e.source, e.line) = p_key
            order by e.at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) e));
end;
$$;

-- Clears one group once it's fixed, so a new report shows it came back.
create or replace function public.admin_errors_clear(p_key text, p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int; v_msg text;
begin
  perform private.admin_require('ops.errors');
  select min(e.message) into v_msg from public.client_errors e where private.admin_error_key(e.message, e.source, e.line) = p_key;
  with d as (delete from public.client_errors e where private.admin_error_key(e.message, e.source, e.line) = p_key returning 1)
  select count(*) into v_n from d;
  if v_n = 0 then raise exception 'These reports are already gone' using errcode = 'P0002'; end if;
  perform private.admin_log('errors.clear', 'error', p_key, 'Cleared ' || v_n || case when v_n = 1 then ' crash report: ' else ' crash reports: ' end || left(v_msg, 120), p_reason);
  return v_n;
end;
$$;

-- ---------- sidebar counts ----------
-- Only what the caller may see; anything else is null.
create or replace function public.admin_badges()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can('dashboard.view') and not private.admin_can('moderation.view') and not private.admin_can('ops.errors') and not private.admin_can('ops.live') then
    perform private.admin_require('dashboard.view');
  end if;
  return jsonb_build_object(
    'reportsOpen', case when private.admin_can('moderation.view') then (select count(*) from public.player_reports where status = 'open') end,
    'errorsDay', case when private.admin_can('ops.errors') or private.admin_can('dashboard.view') then (select count(*) from public.client_errors where at > now() - interval '24 hours') end,
    'roomsPlaying', case when private.admin_can('ops.live') then (select count(*) from public.game_rooms where status = 'playing') end);
end;
$$;

-- ---------- access ----------
revoke all on function private.admin_report_row(public.player_reports) from public, anon, authenticated;
revoke all on function private.admin_room_row(public.game_rooms) from public, anon, authenticated;
revoke all on function private.admin_error_key(text, text, integer) from public, anon, authenticated;

revoke all on function public.report_player(uuid, text, text, text) from public, anon;
grant execute on function public.report_player(uuid, text, text, text) to authenticated;

do $$ declare f text; begin
  foreach f in array array[
    'public.admin_reports_list(text, text, text, integer)', 'public.admin_reports_handle(bigint[], text, text)',
    'public.admin_chat_list(text, text, uuid, bigint, integer)', 'public.admin_chat_delete(bigint[], text)',
    'public.admin_rooms_list(text, text, text, text, integer)', 'public.admin_room_get(uuid)', 'public.admin_room_close(uuid, text)',
    'public.admin_errors(integer, text, text)', 'public.admin_error_group(text, integer)', 'public.admin_errors_clear(text, text)',
    'public.admin_badges()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
