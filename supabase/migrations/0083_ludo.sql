-- 0083: Ludo online. Run this once in the Supabase SQL editor, after 0082. Safe to run twice.
--
-- For the app (Flutter) only. The web app and app versions before this can't show a Ludo game, so nothing they ask for
-- has one in it: they pass no p_games (the games this copy can play) and get answers without Ludo, and joining a Ludo
-- room says to use the app. Everything they call works as before.
--
-- 2 to 4 players each for themselves, or 4 in two teams with partners across. The rules are those of
-- packages/game_engines/lib/src/ludo in game-night-app, and its contract tests play whole games through both.
--
-- A turn is a roll and then a pick, each a 'roll' event: a pick has data.mv (the piece). A piece counts its own steps:
-- -1 in the yard, 0 on its start square, up to 50 on the shared squares, then its lane, 56 at home.
-- game_rooms.state is {by: seat on turn, die: what was rolled while a piece has to be chosen, sixes: in a row}, and
-- {win: the side} at the end. room_players.state is {corner, pos: [step of each piece],
-- results: [{n: rolls, six: sixes, cut: pieces sent back, lost: own pieces sent back}], place: at the end}.
-- score is the pieces that are home; partners share it.
-- Rules: {teams: true|false, pieces: 4|2, timer: 0|10|15|20|30}.
-- In friends' rooms (with bots and coin tables) and quick match for 2. Not in tournaments and clubs yet.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check check (game in ('double_six', 'snakes', 'carrom', 'kat', 'ludo'));

update public.bot_config set games = array_append(games, 'ludo') where id = 1 and not ('ludo' = any(games));

-- Games that only a copy that names them may see: p_games is the list of games that copy can play.
create or replace function private.shows_game(p_game text, p_games text[])
returns boolean language sql immutable set search_path = '' as $$
  select p_game <> 'ludo' or coalesce(p_game = any (p_games), false) $$;
revoke all on function private.shows_game(text, text[]) from public, anon, authenticated;

-- ---------- rules ----------
-- Same as 0056, plus Ludo.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare d int; r int; t int; x int; v int; q int; k text;
begin
  if p_game = 'kat' then
    v := case when p_rules ->> 'v' in ('3', '6', '9', '12') then (p_rules ->> 'v')::int else 9 end;
    t := coalesce((p_rules ->> 'timer')::int, 30);
    if t not in (0, 20, 30, 45, 60) then raise exception 'Choose a move timer of 20, 30, 45 or 60 seconds, or Off'; end if;
    q := coalesce((p_rules ->> 'quiet')::int, 50);
    if q not in (0, 30, 50, 100) then raise exception 'Choose 30, 50 or 100 moves, or Off'; end if;
    k := coalesce(p_rules ->> 'take', 'protect');
    if k not in ('protect', 'always', 'strict') then k := 'protect'; end if;
    return jsonb_build_object('v', v,
      'fly', case when v = 3 then false else coalesce((p_rules ->> 'fly')::boolean, v <> 6) end,
      'take', case when v = 3 then 'protect' else k end,
      'dbl', case when v <> 3 and p_rules ->> 'dbl' = '2' then 2 else 1 end,
      'quiet', q, 'timer', t);
  end if;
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
    k := coalesce(p_rules ->> 'level', 'hard');
    if k not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'level', k,
      'timer', t);
  end if;
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'players')::int, 2);
    x := coalesce((p_rules ->> 'to')::int, 0);
    if r not in (2, 4) then raise exception 'Carrom is for 2 players (singles) or 4 (doubles)'; end if;
    if x not in (0, 12, 25) then raise exception 'Play one board, or to 12 or 25 points'; end if;
    return jsonb_build_object('players', r, 'to', x, 'timer', t);
  end if;
  if p_game = 'ludo' then
    r := coalesce((p_rules ->> 'pieces')::int, 4);
    if r not in (2, 4) then raise exception 'Play with 4 pieces each, or 2 for a quick game'; end if;
    return jsonb_build_object('teams', coalesce((p_rules ->> 'teams')::boolean, false), 'pieces', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

create or replace function private.game_title(p_game text)
returns text language sql immutable set search_path = '' as $$
  select case p_game when 'double_six' then 'Double six dice' when 'snakes' then 'Snakes and ladders' when 'carrom' then 'Carrom'
    when 'kat' then 'Kat' when 'ludo' then 'Ludo' else p_game end $$;

insert into public.game_settings (game, modes, free_table, tables, quick_rules, ranked_rules)
select 'ludo', '{"room": true, "quick": true, "ranked": false, "cpu": true, "tournament": false}', false,
  (select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'on', true) order by l.coins), '[]') from public.table_looks l),
  private.clean_rules('ludo', '{}'), private.clean_rules('ludo', '{}')
on conflict (game) do nothing;

-- app_config: 'games' stays as it was, and a game that older copies don't know is in 'newGames', in the same form.
create or replace function private.games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.game, jsonb_build_object(
    'modes', s.modes, 'free', s.free_table,
    'tables', (select coalesce(jsonb_agg((t ->> 'coins')::numeric::bigint order by (t ->> 'coins')::numeric), '[]')
               from jsonb_array_elements(s.tables) t where coalesce((t ->> 'on')::boolean, true)),
    'quick', s.quick_rules, 'ranked', s.ranked_rules,
    'tfree', s.tfree, 'tsplit', (select coalesce(e.prize_first_pct, 70) from public.economy_config e limit 1),
    'tfees', (select coalesce(jsonb_agg((t ->> 'coins')::numeric::bigint order by (t ->> 'coins')::numeric), '[]')
              from jsonb_array_elements(s.tfees) t where coalesce((t ->> 'on')::boolean, true)))), '{}')
  from public.game_settings s where private.shows_game(s.game, null) $$;

create or replace function private.new_games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.game, jsonb_build_object(
    'modes', s.modes, 'free', s.free_table,
    'tables', (select coalesce(jsonb_agg((t ->> 'coins')::numeric::bigint order by (t ->> 'coins')::numeric), '[]')
               from jsonb_array_elements(s.tables) t where coalesce((t ->> 'on')::boolean, true)),
    'quick', s.quick_rules, 'ranked', s.ranked_rules,
    'tfree', s.tfree, 'tsplit', (select coalesce(e.prize_first_pct, 70) from public.economy_config e limit 1),
    'tfees', (select coalesce(jsonb_agg((t ->> 'coins')::numeric::bigint order by (t ->> 'coins')::numeric), '[]')
              from jsonb_array_elements(s.tfees) t where coalesce((t ->> 'on')::boolean, true)))), '{}')
  from public.game_settings s where not private.shows_game(s.game, null) $$;
revoke all on function private.new_games_json() from public, anon, authenticated;

create or replace function public.app_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.app_control;
begin
  select * into c from public.app_control where id;
  return jsonb_build_object(
    'maintenance', case when coalesce(c.maintenance, false) and (c.maintenance_until is null or c.maintenance_until > now())
      then jsonb_build_object('title', c.maintenance_title, 'message', c.maintenance_message, 'until', c.maintenance_until) end,
    'features', (select coalesce(jsonb_object_agg(k, private.feature_on(k)), '{}') from jsonb_object_keys(private.feature_names()) k),
    'announcements', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'tone', a.tone,
        'ctaLabel', a.cta_label, 'ctaHref', a.cta_href) order by a.starts_at desc), '[]')
      from (select * from public.app_announcements a where a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
            order by a.starts_at desc limit 3) a),
    'text', jsonb_build_object(
      'en', (select coalesce(jsonb_object_agg(t.key, t.en), '{}') from public.app_text t where t.en is not null),
      'ur', (select coalesce(jsonb_object_agg(t.key, t.ur), '{}') from public.app_text t where t.ur is not null)),
    'games', private.games_json(), 'newGames', private.new_games_json(),
    'looks', private.looks_json(),
    'staff', (select auth.uid()) is not null and private.admin_can('dashboard.view'),
    'at', now());
end;
$$;

-- ---------- the board ----------
-- The shared square (0 to 51) under a piece of a corner, null in the yard, in the lane and at home.
create or replace function private.ludo_square(p_corner int, p_step int)
returns int language sql immutable set search_path = '' as $$
  select case when p_step between 0 and 50 then (p_corner * 13 + p_step) % 52 end $$;

-- Nobody is sent back from a start square, a star, the lane or home.
create or replace function private.ludo_safe(p_corner int, p_step int)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(private.ludo_square(p_corner, p_step) % 13 in (0, 8), true) $$;

-- Where a face takes a piece, null when it can't go.
create or replace function private.ludo_after(p_step int, p_face int)
returns int language sql immutable set search_path = '' as $$
  select case when p_step = -1 then case when p_face = 6 then 0 end
              when p_step < 56 and p_step + p_face <= 56 then p_step + p_face end $$;

create or replace function private.ludo_side(p_rules jsonb, p_corner int)
returns int language sql immutable set search_path = '' as $$
  select case when coalesce((p_rules ->> 'teams')::boolean, false) then p_corner % 2 else p_corner end $$;

create or replace function private.ludo_done(p_pos jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select not exists (select 1 from jsonb_array_elements_text(p_pos) x where x <> '56') $$;

-- The pieces that can go, by their number from 0.
create or replace function private.ludo_choices(p_pos jsonb, p_face int)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(o - 1 order by o), '[]') from jsonb_array_elements_text(p_pos) with ordinality u(x, o)
  where private.ludo_after(x::int, p_face) is not null $$;

-- Whose pieces a seat moves: its own, or its partner's once its own are all home.
create or replace function private.ludo_mover(p_room uuid, p_seat int)
returns smallint language sql stable security definer set search_path = '' as $$
  select coalesce(case when private.ludo_done(p.state -> 'pos') then
      (select o.seat from public.room_players o where o.room_id = p_room and o.seat <> p.seat
         and private.ludo_side(r.rules, (o.state ->> 'corner')::int) = private.ludo_side(r.rules, (p.state ->> 'corner')::int)
       order by o.seat limit 1) end, p.seat)
  from public.room_players p join public.game_rooms r on r.id = p.room_id where p.room_id = p_room and p.seat = p_seat $$;

-- ---------- the turn ----------
-- Every side has the same number of pieces to bring home. When a partner leaves, theirs don't have to come any more.
create or replace function private.ludo_score(p_room uuid)
returns void language sql security definer set search_path = '' as $$
  update public.room_players p set score = s.score
  from (select a.user_id, (r.rules ->> 'pieces')::int * case when (r.rules ->> 'teams')::boolean then 2 else 1 end
          - (select count(*) from public.room_players b, jsonb_array_elements_text(b.state -> 'pos') x
             where b.room_id = p_room and x <> '56'
               and private.ludo_side(r.rules, (b.state ->> 'corner')::int) = private.ludo_side(r.rules, (a.state ->> 'corner')::int)) as score
        from public.room_players a join public.game_rooms r on r.id = a.room_id where a.room_id = p_room) s
  where p.room_id = p_room and p.user_id = s.user_id and p.score is distinct from s.score $$;

-- The first side home wins. The other team is second; others for themselves rank by how far they came.
create or replace function private.ludo_finish(p_room uuid, p_win int)
returns void language plpgsql security definer set search_path = '' as $$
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
end;
$$;

-- The next player rolls. What someone rolled goes with them when they are skipped or leave.
create or replace function private.ludo_next_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or r.status <> 'playing' then return; end if;
  select coalesce(min(seat) filter (where seat > r.turn_seat), min(seat)) into v_next from public.room_players where room_id = p_room;
  update public.game_rooms set turn_seat = v_next, state = jsonb_build_object('by', v_next), updated_at = now() where id = p_room;
end;
$$;

-- The die, for p_uid (who has to be on turn).
create or replace function private.ludo_roll_for(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; v_d int; v_sixes int; v_void boolean; v_can jsonb; v_again boolean; v_data jsonb; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'ludo' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  if r.state ? 'die' then raise exception 'Choose a piece first'; end if;

  v_d := 1 + floor(random() * 6)::int;
  v_sixes := case when v_d = 6 then coalesce((r.state ->> 'sixes')::int, 0) + 1 else 0 end;
  v_void := v_sixes = 3;
  v_can := case when v_void then '[]'::jsonb else
    private.ludo_choices((select state -> 'pos' from public.room_players where room_id = p_room and seat = private.ludo_mover(p_room, p.seat)), v_d) end;
  v_again := v_d = 6 and not v_void and v_can = '[]'::jsonb;

  update public.room_players set state = jsonb_set(state, '{results,0}', (state #> '{results,0}') || jsonb_build_object(
    'n', (state #>> '{results,0,n}')::int + 1, 'six', (state #>> '{results,0,six}')::int + case when v_d = 6 then 1 else 0 end))
  where room_id = p_room and user_id = p_uid;
  v_data := jsonb_build_object('dice', jsonb_build_array(v_d), 'can', v_can, 'void', v_void, 'again', v_again, 'auto', p_auto, 'name', p.name);
  insert into public.room_events (room_id, user_id, seat, round, kind, data) values (p_room, p_uid, p.seat, r.round, 'roll', v_data)
  returning id into v_event;

  if v_can <> '[]'::jsonb or v_again then
    update public.game_rooms set updated_at = now(), state = jsonb_build_object('by', p.seat)
      || case when v_can <> '[]'::jsonb then jsonb_build_object('die', v_d) else '{}'::jsonb end
      || case when v_sixes > 0 then jsonb_build_object('sixes', v_sixes) else '{}'::jsonb end
    where id = p_room;
    -- Whoever didn't roll in time isn't there to choose a piece either, so nobody waits a whole turn for that.
    if p_auto then
      update public.game_rooms set turn_deadline = least(turn_deadline, now() + interval '3 seconds') where id = p_room;
    end if;
  else
    perform private.ludo_next_turn(p_room);
  end if;
  return v_data || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', p_uid);
end;
$$;

-- The piece that goes, 0 to 3, for p_uid (who has to be on turn and to have rolled).
create or replace function private.ludo_pick_for(p_room uuid, p_uid uuid, p_piece int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; m public.room_players; o record; v_d int; v_from int; v_to int; v_corner int; v_side int;
  v_cut jsonb := '[]'; v_hit int; v_pos jsonb; v_again boolean; v_end boolean; v_data jsonb; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'ludo' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  if not r.state ? 'die' then raise exception 'Roll the die first'; end if;
  v_d := (r.state ->> 'die')::int;
  select * into m from public.room_players where room_id = p_room and seat = private.ludo_mover(p_room, p.seat);
  if p_piece is null or not private.ludo_choices(m.state -> 'pos', v_d) @> to_jsonb(p_piece) then
    raise exception 'That piece can''t go';
  end if;
  v_corner := (m.state ->> 'corner')::int;
  v_side := private.ludo_side(r.rules, v_corner);
  v_from := (m.state #>> array['pos', p_piece::text])::int;
  v_to := private.ludo_after(v_from, v_d);
  update public.room_players set state = jsonb_set(state, array['pos', p_piece::text], to_jsonb(v_to)) where room_id = p_room and seat = m.seat;

  if not private.ludo_safe(v_corner, v_to) then
    for o in select q.seat, q.state from public.room_players q where q.room_id = p_room
        and private.ludo_side(r.rules, (q.state ->> 'corner')::int) <> v_side order by q.seat loop
      select coalesce(jsonb_agg(case when hit then -1 else x end order by n), '[]'), count(*) filter (where hit),
             v_cut || coalesce(jsonb_agg(jsonb_build_array(o.seat, n - 1, x) order by n) filter (where hit), '[]')
        into v_pos, v_hit, v_cut
      from (select x::int as x, n, coalesce(private.ludo_square((o.state ->> 'corner')::int, x::int) = private.ludo_square(v_corner, v_to), false) as hit
            from jsonb_array_elements_text(o.state -> 'pos') with ordinality u(x, n)) y;
      if v_hit > 0 then
        update public.room_players set state = jsonb_set(jsonb_set(state, '{pos}', v_pos), '{results,0,lost}',
          to_jsonb((state #>> '{results,0,lost}')::int + v_hit)) where room_id = p_room and seat = o.seat;
      end if;
    end loop;
    if v_cut <> '[]'::jsonb then
      update public.room_players set state = jsonb_set(state, '{results,0,cut}',
        to_jsonb((state #>> '{results,0,cut}')::int + jsonb_array_length(v_cut))) where room_id = p_room and seat = p.seat;
    end if;
  end if;
  perform private.ludo_score(p_room);
  v_end := not exists (select 1 from public.room_players q where q.room_id = p_room
    and private.ludo_side(r.rules, (q.state ->> 'corner')::int) = v_side and not private.ludo_done(q.state -> 'pos'));
  v_again := not v_end and (v_d = 6 or v_cut <> '[]'::jsonb or v_to = 56);

  v_data := jsonb_build_object('dice', jsonb_build_array(v_d), 'of', m.seat, 'mv', p_piece, 'from', v_from, 'to', v_to, 'cut', v_cut,
    'again', v_again, 'won', v_end, 'auto', p_auto, 'name', p.name);
  insert into public.room_events (room_id, user_id, seat, round, kind, data) values (p_room, p_uid, p.seat, r.round, 'roll', v_data)
  returning id into v_event;
  if v_end then
    perform private.ludo_finish(p_room, v_side);
  elsif v_again then
    update public.game_rooms set state = r.state - 'die', updated_at = now() where id = p_room;
  else
    perform private.ludo_next_turn(p_room);
  end if;
  return v_data || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', p_uid);
end;
$$;

-- The next step of a bot's turn, or of a player whose time ran out: roll, or choose a piece. It looks for a piece that gets
-- home, sends someone back, comes out or gets out of danger, and otherwise takes the one that is furthest and lands safely.
create or replace function private.ludo_auto(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; m public.room_players; v_d int; c int; v_corner int; v_from int; v_to int; v_worth numeric; v_best numeric := -1000; v_pick int;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not r.state ? 'die' then return private.ludo_roll_for(p_room, p_uid, p_auto); end if;
  v_d := (r.state ->> 'die')::int;
  select * into m from public.room_players where room_id = p_room and seat = private.ludo_mover(p_room, r.turn_seat);
  v_corner := (m.state ->> 'corner')::int;
  for c in select x::int from jsonb_array_elements_text(private.ludo_choices(m.state -> 'pos', v_d)) x loop
    v_from := (m.state #>> array['pos', c::text])::int;
    v_to := private.ludo_after(v_from, v_d);
    v_worth := random() * 4 + v_from / 10.0
      + case when v_to = 56 then 40 when v_to > 50 and v_from <= 50 then 20 else 0 end
      + case when v_from = -1 then 25 else 0 end
      + case when private.ludo_near(p_room, m.seat, v_from) then 15 else 0 end
      - case when private.ludo_near(p_room, m.seat, v_to) then 15 else 0 end
      + case when not private.ludo_safe(v_corner, v_to) and exists (
          select 1 from public.room_players q, jsonb_array_elements_text(q.state -> 'pos') x where q.room_id = p_room
            and private.ludo_side(r.rules, (q.state ->> 'corner')::int) <> private.ludo_side(r.rules, v_corner)
            and private.ludo_square((q.state ->> 'corner')::int, x::int) = private.ludo_square(v_corner, v_to)) then 50 else 0 end;
    if v_worth > v_best then v_best := v_worth; v_pick := c; end if;
  end loop;
  return private.ludo_pick_for(p_room, p_uid, v_pick, p_auto);
end;
$$;

-- An opponent is 1 to 6 squares behind a piece of p_seat on p_step, where it can be sent back.
create or replace function private.ludo_near(p_room uuid, p_seat int, p_step int)
returns boolean language sql stable security definer set search_path = '' as $$
  select not private.ludo_safe((m.state ->> 'corner')::int, p_step) and exists (
    select 1 from public.room_players q, jsonb_array_elements_text(q.state -> 'pos') x
    where q.room_id = p_room and private.ludo_side(r.rules, (q.state ->> 'corner')::int) <> private.ludo_side(r.rules, (m.state ->> 'corner')::int)
      and (private.ludo_square((m.state ->> 'corner')::int, p_step) - private.ludo_square((q.state ->> 'corner')::int, x::int) + 52) % 52 between 1 and 6)
  from public.room_players m join public.game_rooms r on r.id = m.room_id where m.room_id = p_room and m.seat = p_seat $$;

revoke all on function private.ludo_square(int, int), private.ludo_safe(int, int), private.ludo_after(int, int), private.ludo_side(jsonb, int),
  private.ludo_done(jsonb), private.ludo_choices(jsonb, int), private.ludo_mover(uuid, int), private.ludo_score(uuid), private.ludo_finish(uuid, int),
  private.ludo_next_turn(uuid), private.ludo_roll_for(uuid, uuid, boolean), private.ludo_pick_for(uuid, uuid, int, boolean),
  private.ludo_auto(uuid, uuid, boolean), private.ludo_near(uuid, int, int) from public, anon, authenticated;

-- ---------- what the app calls ----------
create or replace function public.ludo_roll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.ludo_roll_for(p_room, (select auth.uid()), false);
end;
$$;

create or replace function public.ludo_pick(p_room uuid, p_piece int, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.ludo_pick_for(p_room, (select auth.uid()), p_piece, false);
end;
$$;
revoke all on function public.ludo_roll(uuid, bigint), public.ludo_pick(uuid, int, bigint) from public, anon;
grant execute on function public.ludo_roll(uuid, bigint), public.ludo_pick(uuid, int, bigint) to authenticated;

-- ---------- starting and leaving ----------
-- Everyone gets a corner in the order of the seats (two sit across from each other) and their pieces in the yard. The first
-- turn goes round from game to game. Runs after the shared triggers (by name), which give a quick room its rules.
create or replace function private.ludo_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if new.game <> 'ludo' then return new; end if;
  new.max_players := case when new.kind = 'casual' then 4 else 2 end;
  if new.kind <> 'casual' then new.rules := new.rules || '{"teams": false}'; end if;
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
$$;
revoke all on function private.ludo_room() from public, anon, authenticated;
drop trigger if exists ludo_room on public.game_rooms;
create trigger ludo_room before insert or update on public.game_rooms for each row execute function private.ludo_room();

-- Whoever leaves takes their pieces with them. A side that is left alone has won.
create or replace function private.ludo_left()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_win int; v_sides int;
begin
  select * into r from public.game_rooms where id = old.room_id;
  if not found or r.game <> 'ludo' or r.status <> 'playing' then return null; end if;
  perform private.ludo_score(r.id);
  select count(distinct s), min(s) into v_sides, v_win
  from (select private.ludo_side(r.rules, (state ->> 'corner')::int) as s from public.room_players where room_id = r.id) x;
  if v_sides = 1 then perform private.ludo_finish(r.id, v_win); end if;
  return null;
end;
$$;
revoke all on function private.ludo_left() from public, anon, authenticated;
drop trigger if exists room_players_ludo_left on public.room_players;
create trigger room_players_ludo_left after delete on public.room_players for each row execute function private.ludo_left();

-- ---------- the shared functions, with Ludo added ----------
-- Same as 0055, plus Ludo.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int; v_uid uuid;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'kat' then
    select user_id into v_uid from public.room_players where room_id = p_room and seat = r.turn_seat;
    if v_uid is not null then perform private.kat_auto(p_room, v_uid, true); end if;
    return;
  end if;
  if r.game = 'ludo' then perform private.ludo_next_turn(p_room); return; end if;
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

-- Same as 0055, plus Ludo.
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
    if r.game = 'ludo' then return private.ludo_auto(p_room, p.user_id, false); end if;
    if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, false); end if;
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
  if r.game = 'ludo' then return private.ludo_auto(p_room, p.user_id, true); end if;
  if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, true); end if;
  if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, true); end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$$;

-- Same as 0058: Ludo players rank by their place too.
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
    case when r.game in ('snakes', 'ludo') then coalesce((pl.state ->> 'place')::int, 1000) end, pl.score desc) as rk from public.room_players pl where pl.room_id = p_room) p;
end;
$$;

-- Same as 0023. A Ludo pick tells the die again, and it is counted once.
create or replace function private.count_dice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_game text; v_faces smallint[];
begin
  if new.kind <> 'roll' or new.data ? 'mv' or jsonb_typeof(new.data -> 'dice') <> 'array' then return null; end if;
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

-- Same as 0072, plus Ludo.
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake bigint default 0, p_level text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake bigint := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom', 'ludo') then raise exception 'Unknown game'; end if;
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

-- Same as 0075: Ludo for teams has places to choose too.
create or replace function private.team_room(r public.game_rooms)
returns boolean language sql immutable set search_path = '' as $$
  select r.kind = 'casual' and r.match_id is null and case r.game when 'carrom' then coalesce(r.rules ->> 'players', '2') = '4'
    when 'ludo' then coalesce((r.rules ->> 'teams')::boolean, false) else false end;
$$;

create or replace function private.team_lobby(p_room uuid)
returns public.game_rooms language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if not exists (select 1 from public.room_players where room_id = p_room and user_id = v_uid) then raise exception 'You are not in this room'; end if;
  if not private.team_room(r) then raise exception 'Teams are for Carrom and Ludo rooms with 4 players'; end if;
  if r.status <> 'lobby' then raise exception 'Choose teams in the lobby, before the game starts'; end if;
  if exists (select 1 from public.room_players where room_id = p_room and seat > 3) then
    update public.room_players set seat = seat + 1000 where room_id = p_room;
    update public.room_players p set seat = o.k
    from (select user_id, row_number() over (order by seat) - 1 as k from public.room_players where room_id = p_room) o
    where p.room_id = p_room and p.user_id = o.user_id;
  end if;
  return r;
end;
$$;

-- ---------- what each copy gets to see ----------
-- p_games is new and optional: the games this copy can play. Without it the answer is as before, with no Ludo in it.
drop function if exists public.room_join(text);
create or replace function public.room_join(p_code text, p_games text[] default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_seat smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Room not found. Check the code.'; end if;
  if exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then return r.code; end if;
  if not private.shows_game(r.game, p_games) then
    raise exception 'This room plays Ludo, which is only in the newest Game Night app. Update the app to join.';
  end if;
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

drop function if exists public.my_rooms(text[], int);
create or replace function public.my_rooms(p_status text[] default null, p_limit int default 20, p_games text[] default null)
returns table (id uuid, code text, name text, game text, status text, rules jsonb, updated_at timestamptz,
  host_id uuid, match_id uuid, players int, kind text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.code, r.name, r.game, r.status, r.rules, r.updated_at, r.host_id, r.match_id,
    (select count(*)::int from public.room_players x where x.room_id = r.id), r.kind
  from public.game_rooms r
  where exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = (select auth.uid()))
    and private.shows_game(r.game, p_games)
    and (p_status is null or r.status = any (p_status))
  order by r.updated_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

drop function if exists public.room_watch_list();
create or replace function public.room_watch_list(p_games text[] default null)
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
  where r.status = 'playing' and private.shows_game(r.game, p_games) and private.can_friend_watch(r.id)
  order by r.updated_at desc
  limit 20;
$$;

drop function if exists public.public_rooms(text, integer);
CREATE OR REPLACE FUNCTION public.public_rooms(p_game text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_games text[] DEFAULT NULL)
 RETURNS TABLE(id uuid, code text, name text, game text, host_id uuid, host text, players integer, max_players integer, stake bigint, rules jsonb, created_at timestamp with time zone, mine boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    and private.shows_game(r.game, p_games)
    and (p_game is null or r.game = p_game)
  order by n.players desc, r.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$function$;

revoke all on function public.room_join(text, text[]), public.my_rooms(text[], int, text[]), public.room_watch_list(text[]),
  public.public_rooms(text, integer, text[]) from public, anon;
grant execute on function public.room_join(text, text[]), public.my_rooms(text[], int, text[]), public.room_watch_list(text[]),
  public.public_rooms(text, integer, text[]) to authenticated, service_role;
notify pgrst, 'reload schema';
