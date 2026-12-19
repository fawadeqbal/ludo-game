-- 0059: bigger coin tables, from 100 up to 5 million coins, for quick match and friends' rooms.
-- Run this once in the Supabase SQL editor, after 0058.
--
-- Before: a table's entry could be 25, 50, 100, 250 or 500 coins.
-- Now: 100, 500, 1K, 5K, 25K, 100K, 500K, 1M and 5M as well. The old 25, 50 and 250 stay allowed, so
-- phones still on the old app keep working. Tournament entry fees don't change.
-- New: public.quick_tables(game) tells the Quick match screen how many players wait and play at each table.

-- Every entry a room may have, free (0) included.
create or replace function private.stake_ok(p int)
returns boolean language sql immutable set search_path = '' as $$
  select p = any (array[0, 25, 50, 100, 250, 500, 1000, 5000, 25000, 100000, 500000, 1000000, 5000000]) $$;

alter table public.game_rooms drop constraint if exists game_rooms_stake_check;
alter table public.game_rooms add constraint game_rooms_stake_check check (private.stake_ok(stake) and pot >= 0);

create or replace function public.room_set_stake(p_room uuid, p_stake integer)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Stakes are for friends'' rooms and quick matches'; end if;
  if r.status = 'playing' then raise exception 'Change the stake between games'; end if;
  if not private.stake_ok(p_stake) then raise exception 'Pick one of the coin tables'; end if;
  if p_stake > 0 and r.game = 'carrom' then raise exception 'Coin tables for Carrom come after the beta'; end if;
  update public.game_rooms set stake = p_stake, updated_at = now() where id = p_room;
  insert into public.room_events (room_id, user_id, round, kind, data) values (p_room, v_uid, r.round, 'stake', jsonb_build_object('stake', p_stake));
end;
$$;

-- Same as 0056, with the new tables.
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake integer default 0, p_level text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake int := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat') then raise exception 'Unknown game'; end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if not private.stake_ok(v_stake) then raise exception 'Pick one of the coin tables'; end if;
  if v_level is not null and v_level not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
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
    and (v_level is null or coalesce(g.rules ->> 'level', 'hard') = v_level)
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
          v_uid, private.clean_rules(p_game, case when v_level is null then '{}'::jsonb else jsonb_build_object('level', v_level) end), 2, v_kind, v_stake)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

-- How busy each quick match table of a game is: players waiting for a match, and players in a game right now.
-- Counts only, no names. Snakes counts every board together.
create or replace function public.quick_tables(p_game text)
returns table (stake int, waiting int, playing int) language sql stable security definer set search_path = '' as $$
  select g.stake,
         count(*) filter (where g.status = 'lobby' and g.created_at > now() - interval '3 minutes')::int,
         count(*) filter (where g.status = 'playing' and g.updated_at > now() - interval '15 minutes')::int
  from public.game_rooms g join public.room_players p on p.room_id = g.id
  where g.kind = 'quick' and g.game = p_game and g.status in ('lobby', 'playing') and not coalesce(p.forfeit, false)
  group by g.stake $$;

revoke all on function private.stake_ok(int) from public, anon, authenticated;
revoke all on function public.room_set_stake(uuid, integer), public.quick_match(text, boolean, integer, text), public.quick_tables(text) from public, anon;
grant execute on function public.room_set_stake(uuid, integer), public.quick_match(text, boolean, integer, text), public.quick_tables(text) to authenticated;
