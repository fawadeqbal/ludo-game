-- 0058: Snakes and ladders with 3 or more players plays on after the first player reaches 100.
-- Run this once in the Supabase SQL editor, after 0057.
--
-- Before: the first player to reach 100 won and the game ended there for everyone.
-- Now: reaching 100 gives you the next place (1st, 2nd, ...) and you sit out while the rest play on.
-- When only one player is left, the game ends by itself and they take the last place.
-- With 2 players nothing changes: the first to 100 wins.
-- The place is kept in room_players.state ->> 'place', and the saved result ranks Snakes by it.
-- The roll event that reaches 100 also has "place" and "end" (true when that roll ended the game).

-- The end of a Snakes game: everyone without a place gets the next places (furthest square first), then the
-- game is saved, like the old ending in snakes_roll_for.
create or replace function private.snakes_finish(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_n int;
begin
  select * into r from public.game_rooms where id = p_room;
  select count(*) into v_n from public.room_players where room_id = p_room and state ? 'place';
  update public.room_players p set state = coalesce(p.state, '{}'::jsonb) || jsonb_build_object('place', v_n + x.k)
  from (select user_id, row_number() over (order by score desc, seat) as k from public.room_players
        where room_id = p_room and not coalesce(state, '{}'::jsonb) ? 'place') x
  where p.room_id = p_room and p.user_id = x.user_id;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;
revoke all on function private.snakes_finish(uuid) from public, anon, authenticated;

-- Next player, round and round, skipping players who already reached 100. When only one player is left
-- (the others reached 100 or left the game), the game ends.
create or replace function private.snakes_next_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint;
begin
  select turn_seat into v_cur from public.game_rooms where id = p_room;
  if exists (select 1 from public.room_players where room_id = p_room and state ? 'place')
     and (select count(*) from public.room_players where room_id = p_room and not coalesce(state, '{}'::jsonb) ? 'place') <= 1 then
    perform private.snakes_finish(p_room);
    return;
  end if;
  select coalesce(
    (select min(seat) from public.room_players where room_id = p_room and seat > v_cur and not coalesce(state, '{}'::jsonb) ? 'place'),
    (select min(seat) from public.room_players where room_id = p_room and not coalesce(state, '{}'::jsonb) ? 'place')) into v_next;
  update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now(),
    turn_deadline = private.next_deadline(rules)
  where id = p_room;
end;
$$;

-- One roll (the rest is 0056's): reaching 100 gives a place; the game ends when one player is left.
create or replace function private.snakes_roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.game_rooms; p public.room_players;
  v_d int; v_from int; v_land int; v_to int; v_via text; v_over boolean := false;
  v_sixes int; v_won boolean; v_again boolean; v_results jsonb; v_event bigint; v_place int; v_end boolean := false;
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
  v_to := private.snakes_jump(v_land, coalesce(r.rules ->> 'level', 'hard'));
  v_via := case when v_to > v_land then 'ladder' when v_to < v_land then 'snake' end;
  v_sixes := case when v_d = 6 then coalesce((r.state ->> 'sixes')::int, 0) + 1 else 0 end;
  v_won := v_to = 100;
  v_again := not v_won and v_d = 6 and coalesce((r.rules ->> 'six')::boolean, true) and v_sixes < 3;

  v_results := coalesce(p.state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'd', v_d, 'from', v_from, 'land', v_land, 'to', v_to, 'via', v_via, 'over', v_over, 'auto', p_auto));
  update public.room_players set state = jsonb_build_object('pos', v_to, 'results', v_results), score = v_to
  where room_id = p_room and user_id = p_uid;
  -- Reaching 100 gives the next place. With 3 or more players the rest play on, until one is left.
  if v_won then
    v_place := 1 + (select count(*) from public.room_players where room_id = p_room and state ? 'place');
    update public.room_players set state = state || jsonb_build_object('place', v_place) where room_id = p_room and user_id = p_uid;
    v_end := (select count(*) from public.room_players where room_id = p_room and not state ? 'place') <= 1;
  end if;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'dice', jsonb_build_array(v_d), 'from', v_from, 'land', v_land, 'to', v_to, 'via', v_via, 'over', v_over,
    'again', v_again, 'won', v_won, 'sixes', v_sixes, 'auto', p_auto, 'name', p.name)
    || case when v_won then jsonb_build_object('place', v_place, 'end', v_end) else '{}'::jsonb end)
  returning id into v_event;

  if v_end then
    perform private.snakes_finish(p_room);
  elsif v_again then
    update public.game_rooms set state = jsonb_build_object('sixes', v_sixes), updated_at = now(),
      turn_deadline = private.next_deadline(r.rules)
    where id = p_room;
  else
    perform private.snakes_next_turn(p_room);
  end if;

  return jsonb_build_object('id', v_event, 'dice', jsonb_build_array(v_d), 'from', v_from, 'land', v_land, 'to', v_to,
    'via', v_via, 'over', v_over, 'again', v_again, 'won', v_won, 'sixes', v_sixes, 'auto', p_auto,
    'seat', p.seat, 'name', p.name, 'user_id', p_uid)
    || case when v_won then jsonb_build_object('place', v_place, 'end', v_end) else '{}'::jsonb end;
end;
$$;

-- The saved result (the rest is 0024's): Snakes players are ranked by the place they finished in.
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
  from (select pl.*, rank() over (order by pl.forfeit,
    case when r.game = 'snakes' then coalesce((pl.state ->> 'place')::int, 1000) end, pl.score desc) as rk from public.room_players pl where pl.room_id = p_room) p;
end;
$$;

-- Leaving a game (the rest is 0024's): a Snakes player who already reached 100 keeps their place, and when a
-- player leaves and only one player is left racing, the game ends.
create or replace function private.forfeit(p_room uuid, p_uid uuid, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; n int; m public.tournament_matches; v_next uuid; b public.bot_settings;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid for update;
  if not found or p.forfeit then return; end if;
  -- 0058: a Snakes player who already reached 100 keeps their place; leaving now changes nothing in the game.
  if r.game = 'snakes' and p.state ? 'place' then return; end if;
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
    -- 0058: in Snakes, if one player is left who hasn't reached 100, the game ends now.
    if r.turn_seat = p.seat or (r.game = 'snakes' and exists (select 1 from public.room_players where room_id = p_room and state ? 'place')
        and (select count(*) from public.room_players where room_id = p_room and not state ? 'place') <= 1) then
      perform private.advance_turn(p_room);
    end if;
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
