-- 0098: every new game in every way to play. Run this once in the Supabase SQL editor, after 0097. Safe to run twice.
--
-- Rung, Call Break and Bluff in Quick match, and all six new games (Ludo, Tic tac toe, Rung, Call Break, Bluff, Archery) in
-- tournaments, weekly cups and club matches. A match there is always one player against one other.
--
-- A card duel: two players sit at a table of four, and the computer plays the two other seats. In Rung each has a computer
-- partner, and in Call Break and Bluff a computer sits between them on either side. So nobody can bring a friend who shows
-- them cards, which is why 0095 left these games out of Quick match. The pot, the ranked points and the result are only
-- between the two players.
--
-- A computer's seat has no row in room_players, so entries, pots, results, points and leaving work as for any two players.
-- It is in the room's state: bots {"seat": the id of a bot} and gone {"seat": name}, where the names of those who left are
-- too, so apps from before this one show a name there.
--
-- Older apps: Rung and Call Break can be played in Quick match with the app as it is (1.19 and later). Bluff there, and the
-- new games in tournaments and club matches, are only for apps that name the game in p_games. Others are told to update,
-- and lists leave these out for them. Nothing else changes for them or for the web app.

-- ---------- the seats of the computer ----------
create or replace function private.card_duel(r public.game_rooms)
returns boolean language sql immutable set search_path = '' as $$
  select private.is_card_game(r.game) and (r.kind in ('quick', 'ranked') or r.match_id is not null) $$;

-- Every seat that plays, from the lowest.
create or replace function private.card_seats(p_room uuid)
returns int[] language sql stable security definer set search_path = '' as $$
  select array(select seat::int from public.room_players where room_id = p_room
    union select k::int from public.game_rooms g, jsonb_object_keys(coalesce(g.state -> 'bots', '{}')) k where g.id = p_room order by 1) $$;

create or replace function private.card_next(p_room uuid, p_seat int)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(min(s) filter (where s > p_seat), min(s)) from unnest(private.card_seats(p_room)) s $$;

-- Two accounts that were on one phone in the last 30 days.
create or replace function private.share_phone(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_devices x join public.app_devices y on y.install_id = x.install_id
    where x.user_id = a and y.user_id = b and x.last_seen > now() - interval '30 days' and y.last_seen > now() - interval '30 days') $$;

-- As in 0095, with the seats of a duel.
create or replace function private.card_room()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_n int; v_first int; v_counts int[]; v_duel boolean; v_step int := 1; v_bots jsonb; v_names jsonb;
begin
  if not private.is_card_game(new.game) then return new; end if;
  v_duel := private.card_duel(new);
  new.max_players := case when v_duel then 2 when new.game = 'bluff' then 6 else 4 end;
  -- Strangers could be two people who show each other their cards. Friends know who they play with.
  if new.stake > 0 and new.is_public then
    if tg_op = 'UPDATE' and not old.is_public then
      raise exception 'A card table for coins is by invitation only, so nobody brings a friend who shows them cards';
    end if;
    new.is_public := false;
  end if;
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select count(*) into v_n from public.room_players where room_id = new.id;
    if v_duel then
      if v_n <> 2 then raise exception '% needs two players here', private.game_title(new.game); end if;
    elsif new.game = 'bluff' and v_n not between 3 and 6 then raise exception 'Bluff is for 3 to 6 players';
    elsif new.game <> 'bluff' and v_n <> 4 then raise exception '% needs four players', private.game_title(new.game); end if;
    if new.stake > 0 and exists (select 1 from public.room_players a join public.room_players b on b.room_id = a.room_id and b.user_id > a.user_id
        where a.room_id = new.id and private.share_phone(a.user_id, b.user_id)) then
      raise exception 'Two players here use the same phone, so they can see each other''s cards. Play this one without coins';
    end if;
    -- Those who left the lobby may have left gaps.
    update public.room_players set seat = seat + 1000, score = 0 where room_id = new.id;
    -- In a duel of Rung the two sit side by side, each across from a computer. In the other games there is a computer after
    -- each of them, so nobody misses what it plays.
    if v_duel and new.game <> 'rung' then v_step := 2; end if;
    update public.room_players p set seat = s.k * v_step, state = case new.game
        when 'bluff' then '{"results": [{"p": 0, "c": 0, "r": 0, "x": 0}]}'::jsonb
        when 'rung' then '{"t": 0, "results": []}'::jsonb else '{"results": []}'::jsonb end
    from (select user_id, row_number() over (order by seat) - 1 as k from public.room_players where room_id = new.id) s
    where p.room_id = new.id and p.user_id = s.user_id;
    v_first := (new.round - 1) % v_n;
    if v_duel then
      -- Who begins is a toss in the first game, and then they take turns.
      v_first := (abs(hashtext(new.id::text) % 2) + new.round) % 2 * v_step;
      v_n := 4;
      select jsonb_object_agg(s.seat::text, b.user_id), jsonb_object_agg(s.seat::text, coalesce(b.name, 'Computer')) into v_bots, v_names
      from (select g.seat, row_number() over (order by g.seat) as k from generate_series(0, 3) g(seat)
            where not exists (select 1 from public.room_players p where p.room_id = new.id and p.seat = g.seat)) s
      left join (select user_id, name, row_number() over (order by active desc, random()) as k from public.bot_settings) b on b.k = s.k;
    end if;
    if new.game = 'bluff' then
      select array_agg(52 / v_n + case when (s - v_first + v_n) % v_n < 52 % v_n then 1 else 0 end order by s) into v_counts
      from generate_series(0, v_n - 1) s;
      new.state := jsonb_build_object('n', to_jsonb(v_counts), 'rank', null, 'by', null, 'last', 0, 'pile', 0, 'pass', 0);
      update public.room_players set score = v_counts[seat + 1] where room_id = new.id;
    else
      new.state := private.card_opening(new.game, 1, v_first, '[0, 0]');
      v_counts := private.nums(new.state -> 'n');
    end if;
    if v_duel then new.state := new.state || jsonb_build_object('bots', v_bots, 'gone', v_names); end if;
    new.turn_seat := v_first;
    perform private.card_deal(new.id, v_counts);
  elsif new.status <> 'playing' then
    delete from private.card_hands where room_id = new.id;
  end if;
  return new;
end;
$function$;

-- The end of a tournament match counts there as well.
create or replace function private.card_finish(p_room uuid, p_state jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms;
begin
  update public.game_rooms set status = 'finished', turn_seat = null, state = p_state - 'wait', updated_at = now()
  where id = p_room returning * into r;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$function$;

-- As in 0095. A new hand keeps the seats of the computer.
create or replace function private.card_play_for(r game_rooms, p_seat integer, p_card text, p_auto boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_rung boolean := r.game = 'rung'; v_trumps text := case when r.game = 'rung' then r.state ->> 'rung' else 'S' end;
  v_hand jsonb; s jsonb := r.state - 'wait'; v_trick jsonb; v_n int[]; v_won int[]; v_win int; v_team int; v_pile int; v_took int := 0;
  v_last boolean; v_over boolean; v_kot boolean; v_worth int; v_points int[]; v_line jsonb; v_lines jsonb; v_end boolean; v_next int;
  v_data jsonb; v jsonb; v_double boolean; v_to int;
begin
  if v_trumps is null then raise exception 'Choose the rung first'; end if;
  if not v_rung and s -> 'bids' @> '[null]' then raise exception 'Wait until everyone has called'; end if;
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = r.id;
  if p_card is null or not coalesce(v_hand ? p_card, false) then raise exception 'You don''t have that card'; end if;
  if not private.card_allowed(v_hand, s -> 'trick', v_trumps, not v_rung) ? p_card then
    if right(p_card, 1) <> right(s -> 'trick' ->> 0, 1)
       and exists (select 1 from jsonb_array_elements_text(v_hand) c where right(c, 1) = right(s -> 'trick' ->> 0, 1)) then
      raise exception 'Follow the suit that was led';
    end if;
    raise exception 'You have a card that takes this trick, so play it';
  end if;
  update private.card_hands set hands = jsonb_set(hands, array[p_seat::text], private.card_minus(v_hand, jsonb_build_array(p_card))) where room_id = r.id;
  v_trick := (s -> 'trick') || to_jsonb(p_card);
  v_n := private.nums(s -> 'n');
  v_n[p_seat + 1] := v_n[p_seat + 1] - 1;
  s := s || jsonb_build_object('n', to_jsonb(v_n));
  v_data := jsonb_build_object('t', 'play', 'c', p_card);

  if jsonb_array_length(v_trick) < 4 then
    v := private.card_tell(r, p_seat, v_data, p_auto);
    update public.game_rooms set updated_at = now(), turn_seat = (p_seat + 1) % 4, state = s || jsonb_build_object('trick', v_trick) where id = r.id;
    return v;
  end if;

  -- The trick is full.
  v_win := ((s ->> 'lead')::int + private.card_best(v_trick, v_trumps)) % 4;
  v_last := v_n = '{0,0,0,0}';
  v_won := private.nums(s -> 'won');
  v_data := v_data || jsonb_build_object('win', v_win);
  s := s || jsonb_build_object('trick', '[]'::jsonb, 'lead', v_win, 'seen', (s -> 'seen') || v_trick);
  if v_rung then
    v_double := (r.rules ->> 'sir')::int = 2;
    v_to := (r.rules ->> 'to')::int;
    v_team := v_win % 2;
    v_pile := (s ->> 'pile')::int + 1;
    if not v_double or (s ->> 'last')::int is not distinct from v_win or v_last then
      v_took := v_pile; v_pile := 0;
      v_won[v_team + 1] := v_won[v_team + 1] + v_took;
      s := s || '{"last": null}';
    else
      s := s || jsonb_build_object('last', v_win);
    end if;
    s := s || jsonb_build_object('pile', v_pile, 'won', to_jsonb(v_won));
    v_data := v_data || jsonb_build_object('took', v_took);
    update public.room_players set state = jsonb_set(state, '{t}', to_jsonb((state ->> 't')::int + 1)) where room_id = r.id and seat = v_win;
    if v_to = 0 then update public.room_players set score = v_won[seat % 2 + 1] where room_id = r.id; end if;
    v_over := v_last or greatest(v_won[1], v_won[2]) >= 7 and not (v_double and least(v_won[1], v_won[2]) = 0);
  else
    v_won[v_win + 1] := v_won[v_win + 1] + 1;
    s := s || jsonb_build_object('won', to_jsonb(v_won));
    v_over := v_last;
  end if;
  if not v_over then
    v := private.card_tell(r, p_seat, v_data, p_auto);
    update public.game_rooms set updated_at = now(), turn_seat = v_win, state = s || '{"wait": 2}' where id = r.id;
    return v;
  end if;

  -- The hand is over.
  if v_rung then
    v_team := case when v_won[1] > v_won[2] then 0 else 1 end;
    v_kot := v_won[2 - v_team] = 0;
    v_worth := case when v_team = (s ->> 'caller')::int % 2 then case when v_kot then 3 else 1 end else case when v_kot then 4 else 2 end end;
    v_points := private.nums(s -> 'pts');
    v_points[v_team + 1] := v_points[v_team + 1] + v_worth;
    v_line := jsonb_build_object('c', (s ->> 'caller')::int, 'r', v_trumps, 'w', to_jsonb(v_won),
      'p', case when v_team = 0 then jsonb_build_array(v_worth, 0) else jsonb_build_array(0, v_worth) end);
    v_end := v_to = 0 or v_points[v_team + 1] >= v_to;
    update public.room_players set score = case when v_to = 0 then score else v_points[seat % 2 + 1] end,
      state = jsonb_build_object('t', 0, 'results', (state -> 'results') || jsonb_build_array(v_line || jsonb_build_object('t', (state ->> 't')::int)))
    where room_id = r.id;
    s := s || jsonb_build_object('pts', to_jsonb(v_points));
    -- Whoever chose keeps choosing while their team wins, and after a kot their partner does.
    v_next := ((s ->> 'caller')::int + case when v_team <> (s ->> 'caller')::int % 2 then 1 when v_kot then 2 else 0 end) % 4;
    v_data := v_data || jsonb_build_object('hand', v_line);
  else
    select jsonb_agg(jsonb_build_object('b', b, 'w', w, 'p', case when w >= b then 10 * b + w - b else -10 * b end) order by i) into v_lines
    from (select i, (s -> 'bids' ->> i)::int as b, v_won[i + 1] as w from generate_series(0, 3) i) x;
    update public.room_players set score = score + (v_lines -> seat ->> 'p')::int,
      state = jsonb_build_object('results', (state -> 'results') || jsonb_build_array(v_lines -> seat))
    where room_id = r.id;
    v_end := (s ->> 'hand')::int >= (r.rules ->> 'hands')::int;
    v_next := ((s ->> 'first')::int + 1) % 4;
    v_data := v_data || jsonb_build_object('hand', v_lines);
  end if;
  if v_end then
    v := private.card_tell(r, p_seat, v_data || '{"end": true}', p_auto);
    perform private.card_finish(r.id, s);
    return v;
  end if;
  v := private.card_tell(r, p_seat, v_data, p_auto);
  s := private.card_opening(r.game, (s ->> 'hand')::int + 1, v_next, s -> 'pts')
    || (select coalesce(jsonb_object_agg(x.key, x.value), '{}') from jsonb_each(r.state) x where x.key in ('gone', 'bots')) || '{"wait": 6}';
  perform private.card_deal(r.id, private.nums(s -> 'n'));
  update public.game_rooms set updated_at = now(), turn_seat = v_next, state = s where id = r.id;
  return v;
end;
$function$;

create or replace function private.bluff_pass_for(r game_rooms, p_seat integer, p_auto boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v jsonb; s jsonb := r.state - 'wait'; v_by int := (r.state ->> 'by')::int; v_pass int := (r.state ->> 'pass')::int + 1;
begin
  if v_by is null then raise exception 'You start this round, so play a card'; end if;
  if v_pass < cardinality(private.card_seats(r.id)) - 1 then
    v := private.card_tell(r, p_seat, '{"t": "pass", "clear": false}', p_auto);
    update public.game_rooms set updated_at = now(), turn_seat = private.card_next(r.id, p_seat), state = s || jsonb_build_object('pass', v_pass) where id = r.id;
    return v;
  end if;
  -- Nobody called: the last cards were good, whatever they were.
  if (s -> 'n' ->> v_by)::int = 0 then
    v := private.card_tell(r, p_seat, jsonb_build_object('t', 'pass', 'clear', true, 'win', v_by, 'end', true), p_auto);
    perform private.bluff_win(r.id, s);
    return v;
  end if;
  v := private.card_tell(r, p_seat, '{"t": "pass", "clear": true}', p_auto);
  update private.card_hands set pile = '[]' where room_id = r.id;
  update public.game_rooms set updated_at = now(), turn_seat = v_by,
    state = s || '{"rank": null, "by": null, "last": 0, "pile": 0, "pass": 0, "wait": 2}' where id = r.id;
  return v;
end;
$function$;

create or replace function private.card_left()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; s jsonb; v_turn int; v_by int; v_seats int[]; v_new jsonb := '{"rank": null, "by": null, "last": 0, "pile": 0, "pass": 0}';
begin
  select * into r from public.game_rooms where id = old.room_id;
  if not found or not private.is_card_game(r.game) or r.status <> 'playing' or r.load_until is not null then return null; end if;
  select array_agg(seat::int order by seat) into v_seats from public.room_players where room_id = r.id;
  if v_seats is null then return null; end if;
  s := r.state || jsonb_build_object('gone', coalesce(r.state -> 'gone', '{}') || jsonb_build_object(old.seat::text, old.name));
  if r.game <> 'bluff' then
    if r.game = 'rung' and not exists (select 1 from public.room_players where room_id = r.id and seat % 2 = old.seat % 2) then
      perform private.card_finish(r.id, s);
    else
      update public.game_rooms set state = s where id = r.id;
    end if;
    return null;
  end if;
  s := jsonb_set(s, array['n', old.seat::text], '0');
  update private.card_hands set hands = hands - old.seat::text where room_id = r.id;
  v_turn := case when r.turn_seat = old.seat then private.card_next(r.id, old.seat) else r.turn_seat end;
  v_by := (s ->> 'by')::int;
  if v_by = old.seat then
    update private.card_hands set pile = '[]' where room_id = r.id;
    s := s || v_new;
  elsif v_by = v_turn then
    -- Only the one who left could still have called.
    if (s -> 'n' ->> v_by)::int = 0 then perform private.bluff_win(r.id, s); return null; end if;
    update private.card_hands set pile = '[]' where room_id = r.id;
    s := s || v_new;
  elsif v_by is not null then
    s := s || jsonb_build_object('pass', (select count(*) from unnest(private.card_seats(r.id)) x
      where case when v_by < v_turn then x > v_by and x < v_turn else x > v_by or x < v_turn end));
  end if;
  update public.game_rooms set state = s, turn_seat = v_turn where id = r.id;
  return null;
end;
$function$;

-- Plays for the seats that nobody sits at, until it is someone's turn: the computer's in a duel, and of those who left. The
-- phones show one card after the other, so whoever comes next gets that time on top of their own.
create or replace function private.card_go(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_bot boolean; v_wait int := 0; i int;
begin
  for i in 1 .. 400 loop
    select * into r from public.game_rooms where id = p_room;
    exit when not found or r.status <> 'playing' or exists (select 1 from public.room_players where room_id = p_room and seat = r.turn_seat);
    v_bot := coalesce((r.state -> 'bots') ? r.turn_seat::text, false);
    v_wait := v_wait + coalesce((r.state ->> 'wait')::int, 0) + 1;
    perform private.card_step(p_room, r.turn_seat, private.card_choice(p_room, r.turn_seat, not v_bot), not v_bot);
  end loop;
  if v_wait > 0 then
    update public.game_rooms set turn_deadline = turn_deadline + make_interval(secs => v_wait)
    where id = p_room and status = 'playing' and turn_deadline is not null;
  end if;
end;
$$;

-- ---------- Quick match ----------
-- As in 0096, plus the card games. p_games: what the app can play, as in room_join. Two accounts of one phone aren't put at
-- a card table together.
drop function if exists public.quick_match(text, boolean, bigint, text);
create or replace function public.quick_match(p_game text, p_ranked boolean DEFAULT false, p_stake bigint DEFAULT 0, p_level text DEFAULT NULL::text, p_games text[] DEFAULT NULL::text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake bigint := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom', 'ludo', 'tic_tac_toe', 'archery', 'rung', 'call_break', 'bluff') then
    raise exception 'Unknown game';
  end if;
  if p_game = 'bluff' and not private.shows_game(p_game, p_games) then
    raise exception 'Bluff in Quick match is only in the newest Game Night app. Update the app to play.';
  end if;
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
    and not (private.is_card_game(p_game) and exists (select 1 from public.room_players p where p.room_id = g.id and private.share_phone(p.user_id, v_uid)))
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
$function$;

-- ---------- tournaments, weekly cups and club matches ----------
-- Every game there is a room for.
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check
  check (game in ('double_six', 'snakes', 'carrom', 'kat', 'ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery'));

-- As in 0083. A match of a tournament is for two, whatever its rules say about teams, and its end counts there.
create or replace function private.ludo_room()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_n int; v_duel boolean := new.kind <> 'casual' or new.match_id is not null;
begin
  if new.game <> 'ludo' then return new; end if;
  new.max_players := case when v_duel then 2 else 4 end;
  if v_duel then new.rules := new.rules || '{"teams": false}'; end if;
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select count(*) into v_n from public.room_players where room_id = new.id;
    if (new.rules ->> 'teams')::boolean and v_n <> 4 then raise exception 'Two teams need 4 players'; end if;
    if v_n < 2 or v_n > 4 then raise exception 'Ludo is for 2 to 4 players'; end if;
    update public.room_players p set score = 0, state = jsonb_build_object('corner', case when v_n = 2 then 2 * s.k else s.k end,
      'pos', (select jsonb_agg(-1) from generate_series(1, (new.rules ->> 'pieces')::int)),
      'results', '[{"n": 0, "six": 0, "cut": 0, "lost": 0}]'::jsonb)
    from (select user_id, row_number() over (order by seat) - 1 as k from public.room_players where room_id = new.id) s
    where p.room_id = new.id and p.user_id = s.user_id;
    select seat into new.turn_seat from public.room_players where room_id = new.id order by seat offset (new.round - 1) % v_n limit 1;
    new.state := jsonb_build_object('by', new.turn_seat);
  end if;
  return new;
end;
$function$;

create or replace function private.ludo_finish(p_room uuid, p_win integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  with s as (
    select p.user_id, private.ludo_side(r.rules, (p.state ->> 'corner')::int) as side,
      (select sum(greatest(x::int, 0)) from jsonb_array_elements_text(p.state -> 'pos') x) as steps
    from public.room_players p where p.room_id = p_room)
  update public.room_players p set state = p.state || jsonb_build_object('place', case
      when s.side = p_win then 1 when (r.rules ->> 'teams')::boolean then 2
      else 2 + (select count(*) from s o where o.side <> p_win and o.steps > s.steps) end)
  from s where p.room_id = p_room and p.user_id = s.user_id;
  update public.game_rooms set status = 'finished', turn_seat = null, state = jsonb_build_object('win', p_win), updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$function$;

-- As before, with three things for the new games. In Ludo and Archery the place decides, as an arrow closer to the middle
-- does between equals. In Bluff a player's points are the cards the other one is left with, so more is better in every table.
-- And as good players always draw in Tic tac toe, a knockout match is drawn by lot after five draws.
create or replace function private.match_finished(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; m public.tournament_matches; s1 int; s2 int; v_format text; p1 int; p2 int; v_first int;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into m from public.tournament_matches where id = r.match_id for update;
  if not found or m.status in ('done', 'bye') then return; end if;
  select format into v_format from public.tournaments where id = m.tournament_id;
  select coalesce(max(score) filter (where user_id = m.p1_id), 0), coalesce(max(score) filter (where user_id = m.p2_id), 0)
    into s1, s2 from public.room_players where room_id = p_room;
  if r.game = 'bluff' then
    select s2, s1 into s1, s2;
  elsif r.game in ('ludo', 'archery') then
    select max((state ->> 'place')::int) filter (where user_id = m.p1_id), max((state ->> 'place')::int) filter (where user_id = m.p2_id)
      into p1, p2 from public.room_players where room_id = p_room;
  end if;
  v_first := case when p1 <> p2 then sign(p2 - p1) else sign(s1 - s2) end;
  if v_first = 0 and v_format = 'knockout' and r.game = 'tic_tac_toe' and m.replays >= 4 then
    v_first := case when random() < .5 then 1 else -1 end;
  end if;
  if v_first = 0 and v_format = 'knockout' then
    update public.tournament_matches set p1_score = s1, p2_score = s2, replays = replays + 1, status = 'playing', updated_at = now() where id = m.id;
    insert into public.room_events (room_id, round, kind, data) values (p_room, r.round, 'tie', jsonb_build_object('score', s1));
    return;
  end if;
  update public.tournament_matches set p1_score = s1, p2_score = s2, status = 'done', updated_at = now(),
    winner_id = case when v_first > 0 then m.p1_id when v_first < 0 then m.p2_id end,
    winner_name = case when v_first > 0 then m.p1_name when v_first < 0 then m.p2_name end
  where id = m.id;
  perform private.advance_winner(m.id);
end;
$function$;

-- p_games in the functions below: what the app can play. Without it the new games stay out.
drop function if exists public.tournament_new(text, text, jsonb, int, text);
create or replace function public.tournament_new(p_name text, p_game text, p_rules jsonb, p_max integer, p_format text, p_games text[] DEFAULT NULL::text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_code text;
begin
  if coalesce(p_format, 'knockout') not in ('knockout', 'round_robin', 'league') then
    raise exception 'Pick knockout, round robin or league. Club matches start from your club page.';
  end if;
  if p_max > private.max_for(p_format) then raise exception 'Choose up to % players for this format', private.max_for(p_format); end if;
  if not private.shows_game(p_game, p_games) then
    raise exception 'Tournaments of % are only in the newest Game Night app. Update the app to make one.', private.game_title(p_game);
  end if;
  v_code := public.tournament_create(p_name, p_game, p_rules, p_max);
  update public.tournaments set format = coalesce(p_format, 'knockout') where code = v_code;
  return v_code;
end;
$function$;

create or replace function private.weekly_open(p_cup uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w public.weekly_cups; v_code text; v_host text;
begin
  select * into w from public.weekly_cups where id = p_cup for update;
  perform private.act_as(w.host_id);
  v_code := public.tournament_new(w.name, w.game, w.rules, w.max_players, w.format, array[w.game]);
  perform private.act_as(null);
  update public.tournaments set starts_at = w.next_at, weekly_id = w.id where code = v_code;
  update public.weekly_cups set opened_for = w.next_at where id = w.id;
  select coalesce((select name from public.profiles where user_id = w.host_id), 'A friend') into v_host;
  insert into public.game_invites (from_id, to_id, from_name, kind, code, title)
  select w.host_id, x.user_id, v_host, 'tournament', v_code, w.name
  from (select p.user_id from public.weekly_cup_people p where p.cup_id = w.id
        union select m.user_id from public.club_members m where m.club_id = w.club_id) x
  where x.user_id <> w.host_id
    and not exists (select 1 from public.weekly_cup_people o where o.cup_id = w.id and o.user_id = x.user_id and o.is_out)
    and not exists (select 1 from public.player_blocks b
                    where (b.user_id = x.user_id and b.blocked_id = w.host_id) or (b.user_id = w.host_id and b.blocked_id = x.user_id))
  on conflict (from_id, to_id, code) do nothing;
  return v_code;
end;
$function$;

drop function if exists public.tournament_join(text);
create or replace function public.tournament_join(p_code text, p_games text[] DEFAULT NULL::text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); t public.tournaments; v_club uuid := private.my_club_id();
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Tournament not found. Check the code.'; end if;
  if exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = v_uid) then return t.code; end if;
  if not private.shows_game(t.game, p_games) then
    raise exception 'This tournament plays %, which is only in the newest Game Night app. Update the app to join.', private.game_title(t.game);
  end if;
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
$function$;

drop function if exists public.public_tournaments(text, int);
create or replace function public.public_tournaments(p_game text DEFAULT NULL::text, p_limit integer DEFAULT 30, p_games text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(x order by x ->> 'createdAt' desc), '[]') from (
    select jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'format', t.format, 'rules', t.rules,
      'max', t.max_players, 'players', (select count(*) from public.tournament_players p where p.tournament_id = t.id),
      'fee', t.entry_fee, 'startsAt', t.starts_at, 'createdAt', t.created_at, 'host', (select p.name from public.tournament_players p where p.tournament_id = t.id and p.user_id = t.host_id),
      'joined', exists (select 1 from public.tournament_players p where p.tournament_id = t.id and p.user_id = (select auth.uid()))) x
    from public.tournaments t
    where t.is_public and t.status = 'registration' and t.format <> 'clubs' and (p_game is null or t.game = p_game)
      and private.shows_game(t.game, p_games)
      and (select count(*) from public.tournament_players p where p.tournament_id = t.id) < t.max_players
    order by t.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 60)) s $function$;

drop function if exists public.club_challenge(uuid, text, text, jsonb);
create or replace function public.club_challenge(p_club uuid, p_name text, p_game text, p_rules jsonb, p_games text[] DEFAULT NULL::text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_mine uuid := private.my_club_id(); v_code text; v_id uuid; a public.clubs; b public.clubs;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into a from public.clubs where id = v_mine;
  if not found or a.owner_id <> v_uid then raise exception 'Only a club owner can challenge another club'; end if;
  select * into b from public.clubs where id = p_club;
  if not found then raise exception 'Club not found'; end if;
  if b.id = a.id then raise exception 'Pick another club'; end if;
  if not exists (select 1 from public.game_settings where game = p_game) then raise exception 'Unknown game'; end if;
  if not private.shows_game(p_game, p_games) then
    raise exception 'Club matches of % are only in the newest Game Night app. Update the app to make one.', private.game_title(p_game);
  end if;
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
$function$;

-- ---------- on ----------
-- Every way to play that the other games have. The entry fees are those of Snakes and ladders where none were set. Free
-- ranked matches stay off, as for every game: the coin tables of Quick match are ranked. All of it can be changed in the
-- admin panel.
update public.game_settings s set
  modes = s.modes || '{"cpu": true, "room": true, "quick": true, "tournament": true}',
  tfees = case when s.tfees = '[]' then (select o.tfees from public.game_settings o where o.game = 'snakes') else s.tfees end,
  updated_at = now()
where s.game in ('ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery')
  and not (s.modes @> '{"cpu": true, "room": true, "quick": true, "tournament": true}' and s.tfees <> '[]');

-- ---------- rights ----------
revoke all on function private.card_duel(public.game_rooms), private.card_seats(uuid), private.share_phone(uuid, uuid) from public, anon, authenticated;
revoke all on function public.quick_match(text, boolean, bigint, text, text[]), public.tournament_new(text, text, jsonb, int, text, text[]),
  public.tournament_join(text, text[]), public.public_tournaments(text, int, text[]), public.club_challenge(uuid, text, text, jsonb, text[])
  from public, anon;
grant execute on function public.quick_match(text, boolean, bigint, text, text[]), public.tournament_new(text, text, jsonb, int, text, text[]),
  public.tournament_join(text, text[]), public.public_tournaments(text, int, text[]), public.club_challenge(uuid, text, text, jsonb, text[])
  to authenticated, service_role;
notify pgrst, 'reload schema';
