-- Quick match: two players who search for the same table at the same moment always meet, and a long search stays findable.
-- 1. Before 0072 two players arriving together could each see no open table and each open their own, then wait apart.
--    Now the search at one table (kind, game, entry, board) takes a short lock, so the second waits a moment for the first
--    and then joins the table the first one opened.
-- 2. Before 0072 a table was only offered for its first 3 minutes, so anyone searching longer could not be found.
--    Now the search screen says "still here" every 20 seconds (quick_alive), and a table is offered while that keeps
--    coming (within 45 seconds), however long the search. A table whose player closed the app stops being offered
--    within 45 seconds, so nobody is matched with an empty chair. Unused tables are cleared 10 minutes after the last
--    "still here" instead of 10 minutes after they opened.
-- Same function as live (0071), only the lock, the freshness check and the clean-up changed.
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake bigint default 0, p_level text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake bigint := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom') then raise exception 'Unknown game'; end if;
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
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and updated_at < now() - interval '10 minutes';
  -- One search at a time per table, so two players arriving together can't both open a table and wait apart.
  perform pg_advisory_xact_lock(hashtextextended('quick_match:' || v_kind || ':' || p_game || ':' || v_stake || ':' || coalesce(v_level, ''), 0));
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.updated_at > now() - interval '45 seconds'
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
revoke all on function public.quick_match(text, boolean, bigint, text) from public, anon;
grant execute on function public.quick_match(text, boolean, bigint, text) to authenticated;

-- "Still here": the search screen calls this every 20 seconds. False when the table is gone or already playing.
create or replace function public.quick_alive(p_room uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.game_rooms g set updated_at = now()
  where g.id = p_room and g.status = 'lobby' and g.kind in ('quick', 'ranked')
    and exists (select 1 from public.room_players p where p.room_id = g.id and p.user_id = (select auth.uid()));
  return found;
end;
$$;
revoke all on function public.quick_alive(uuid) from public, anon;
grant execute on function public.quick_alive(uuid) to authenticated;
