-- 0054: Carrom by the real rules. Run once in the Supabase SQL editor, after 0001-0053. Safe to run twice.
--
-- Until now Carrom was a points game: any colour for anyone, white 20, black 10, the queen 50, a set number of turns.
-- This plays it the way the International Carrom Federation's laws do (js/games/carrom-rules.js explains each rule):
-- singles (2 players, opposite each other) or doubles (4 players, partners opposite), white and black sides, the
-- break, the queen and her cover, fouls with penalty and due pieces, board points and games of 1 board or to 12 or 25.
--
-- private.carrom_rule is a line-for-line copy of stroke() and pass() in js/games/carrom-rules.js. The shooter's phone
-- still works out the shot itself (physics) and sends what happened on the board: the pieces that went in, the
-- striker in a pocket, whether it touched a piece and whether its first hit was on a piece on or behind the
-- shooter's baseline. The server applies the rules, checks the board the phone sends back has exactly the pieces
-- the rules leave (in real, free spots), keeps the score and decides who shoots next.
--
-- The game lives in game_rooms.state (set when the game starts):
--   v 2, sd {seat: side}, tm {seat: team 0|1}, to (0, 12 or 25), n board number, bk breaker seat, w team playing white,
--   br break made, tr break tries, b ids on the board, pos [[id, x, y], ...], qp team waiting to cover the queen (-1),
--   qc team that covered her (-1), due [team 0, team 1], gp game points [team 0, team 1], bs [{n, t, pts, q}],
--   again strokes in a row, f the id of the event that left this board (0 for a fresh rack).
-- room_players.score is the player's side's game points. room_players.state.results lists each stroke
-- {c colours pocketed, f foul, i illegal pocket, q queen, nb failed break, pass, auto} and each board won {bw, pts}.
-- Rules: {players: 2|4, to: 0|12|25, timer: 0|10|15|20|30}.

-- ---------- rules ----------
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
    r := coalesce((p_rules ->> 'players')::int, 2);
    x := coalesce((p_rules ->> 'to')::int, 0);
    if r not in (2, 4) then raise exception 'Carrom is for 2 players (singles) or 4 (doubles)'; end if;
    if x not in (0, 12, 25) then raise exception 'Play one board, or to 12 or 25 points'; end if;
    return jsonb_build_object('players', r, 'to', x, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$$;

-- The room holds as many as the rules say: 2 for singles, 4 for doubles.
create or replace function private.carrom_max_players()
returns trigger language plpgsql set search_path = '' as $$
declare v_n int; v_want int;
begin
  if new.game <> 'carrom' then return new; end if;
  v_want := case when coalesce((new.rules ->> 'players')::int, 2) = 4 then 4 else 2 end;
  if new.match_id is not null then v_want := 2; end if;
  if tg_op = 'UPDATE' and new.status = 'lobby' then
    select count(*) into v_n from public.room_players where room_id = new.id;
    if v_n > v_want then raise exception 'There are % players in the room. Doubles is for 4, singles for 2', v_n; end if;
  end if;
  new.max_players := v_want;
  return new;
end;
$$;
drop trigger if exists game_rooms_carrom_max on public.game_rooms;
create trigger game_rooms_carrom_max before insert or update of game, max_players, rules on public.game_rooms
  for each row execute function private.carrom_max_players();

-- ---------- the board ----------
create or replace function private.carrom_ids(p_c text)
returns int[] language sql immutable set search_path = '' as $$
  select array_agg(i order by i) from generate_series(1, 18) i where private.carrom_color(i) = p_c;
$$;
create or replace function private.carrom_next(p_seats int[], p_seat int)
returns int language sql immutable set search_path = '' as $$
  select coalesce((select min(s) from unnest(p_seats) s where s > p_seat), (select min(s) from unnest(p_seats) s));
$$;
create or replace function private.carrom_sort(p_ids int[])
returns int[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(x order by x), '{}') from (select distinct x from unnest(p_ids) x) d;
$$;
-- Pieces that come back go in the centre, or the nearest free spot in rings around it (same as placeBack in carrom.js).
create or replace function private.carrom_place(p_pos jsonb, p_ids int[])
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_out jsonb := p_pos; id int; ring int; k int; n int; a float8; x float8; y float8; done boolean; e jsonb; free boolean;
begin
  foreach id in array coalesce(p_ids, '{}') loop
    done := false;
    for ring in 0 .. 8 loop
      exit when done;
      n := case when ring = 0 then 1 else ring * 6 end;
      for k in 0 .. n - 1 loop
        exit when done;
        a := k::float8 / n * pi() * 2;
        x := round((500 + ring * 54 * cos(a))::numeric, 1)::float8; y := round((500 + ring * 54 * sin(a))::numeric, 1)::float8;
        free := true;
        for e in select * from jsonb_array_elements(v_out) loop
          if ((e ->> 1)::float8 - x) ^ 2 + ((e ->> 2)::float8 - y) ^ 2 < 53 * 53 then free := false; exit; end if;
        end loop;
        if free then v_out := v_out || jsonb_build_array(jsonb_build_array(id, x, y)); done := true; end if;
      end loop;
    end loop;
  end loop;
  return v_out;
end;
$$;

-- A new game: seats around the table, teams, board 1 with the first seat breaking and playing white.
create or replace function private.carrom_init(p_room uuid, p_rules jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_sd jsonb := '{}'; v_tm jsonb := '{}'; v_n int; v_bk int; rec record;
begin
  select count(*), min(seat) into v_n, v_bk from public.room_players where room_id = p_room;
  for rec in select seat, (row_number() over (order by seat) - 1)::int as k from public.room_players where room_id = p_room order by seat loop
    v_sd := v_sd || jsonb_build_object(rec.seat::text, case when v_n = 2 then (array[0, 2])[rec.k + 1] else (array[0, 3, 2, 1])[rec.k % 4 + 1] end);
    v_tm := v_tm || jsonb_build_object(rec.seat::text, rec.k % 2);
  end loop;
  return jsonb_build_object('v', 2, 'sd', v_sd, 'tm', v_tm, 'to', coalesce((p_rules ->> 'to')::int, 0), 'n', 1, 'bk', v_bk,
    'w', v_tm -> v_bk::text, 'br', 0, 'tr', 0, 'b', (select jsonb_agg(x -> 0 order by (x ->> 0)::int) from jsonb_array_elements(private.carrom_rack()) x),
    'pos', private.carrom_rack(), 'qp', -1, 'qc', -1, 'due', '[0, 0]'::jsonb, 'gp', '[0, 0]'::jsonb, 'bs', '[]'::jsonb, 'again', 0, 'f', 0);
end;
$$;

-- Starting (or a rematch): 2 or 4 players, and the game state.
create or replace function private.carrom_start()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if new.game <> 'carrom' or new.status <> 'playing' or old.status = 'playing' then return new; end if;
  select count(*) into v_n from public.room_players where room_id = new.id;
  if v_n not in (2, 4) then raise exception 'Carrom is played by 2 players, or 4 as two teams of two'; end if;
  new.state := private.carrom_init(new.id, new.rules);
  return new;
end;
$$;
drop trigger if exists game_rooms_carrom_start on public.game_rooms;
create trigger game_rooms_carrom_start before update of status on public.game_rooms
  for each row execute function private.carrom_start();

-- ---------- the rules (a copy of stroke() and pass() in js/games/carrom-rules.js) ----------
-- p_st: {p: ids pocketed in order, sk: striker pocketed, t: striker touched a piece, bh: first hit on a piece on or
-- behind the shooter's baseline}. p_seats: seats still playing. Returns what stroke() returns, with the new state in s.
create or replace function private.carrom_rule(p_s jsonb, p_seat int, p_st jsonb, p_seats int[], p_pass boolean default false)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  T int; my text; op text; on0 int[]; P int[] := '{}'; id int; v_on int[]; own int[]; opp int[]; q_in boolean; sk boolean; bh boolean;
  own_before int; pend_before boolean; ret int[] := '{}'; penalty boolean := false; on2 int[]; k int; ok boolean; v_left int;
  o_foul text := ''; o_ill text := ''; o_q text := ''; o_pen int := -1; o_due int := 0; o_paid int[] := '{}'; o_again boolean := false;
  o_nobreak boolean := false; o_win int := -1; o_pts int := 0; o_qpts int := 0; o_over boolean := false; o_newb boolean := false;
  o_next int; o_left int[]; o_ret int[];
  n_br int; n_tr int; n_qp int; n_qc int; s_qc int; n_due int[]; s_due int[]; n_gp int[]; s_gp int[]; n_bs jsonb; n_b int[]; n_n int; n_bk int; n_w int;
  n_again int; v_to int; v_mb int; op_left int;
begin
  T := coalesce((p_s -> 'tm' ->> p_seat::text)::int, 0);
  my := case when T = (p_s ->> 'w')::int then 'w' else 'b' end;
  op := case when my = 'w' then 'b' else 'w' end;
  on0 := array(select (x #>> '{}')::int from jsonb_array_elements(p_s -> 'b') x);
  n_br := (p_s ->> 'br')::int; n_tr := (p_s ->> 'tr')::int; n_qp := (p_s ->> 'qp')::int; n_qc := (p_s ->> 'qc')::int; s_qc := n_qc;
  s_due := array[(p_s -> 'due' ->> 0)::int, (p_s -> 'due' ->> 1)::int]; n_due := s_due;
  s_gp := array[(p_s -> 'gp' ->> 0)::int, (p_s -> 'gp' ->> 1)::int]; n_gp := s_gp;
  n_bs := coalesce(p_s -> 'bs', '[]'::jsonb); n_b := on0; n_n := (p_s ->> 'n')::int; n_bk := (p_s ->> 'bk')::int; n_w := (p_s ->> 'w')::int;
  v_to := coalesce((p_s ->> 'to')::int, 0);
  sk := coalesce((p_st ->> 'sk')::boolean, false); bh := coalesce((p_st ->> 'bh')::boolean, false);

  if p_pass then
    if n_br = 0 then n_tr := 0; end if;
  elsif n_br = 0 and not coalesce((p_st ->> 't')::boolean, false) then
    -- The break has to touch a piece: three tries, then the turn passes.
    n_tr := n_tr + 1; o_nobreak := true;
    if sk then o_foul := 'striker'; end if;
    if not sk and n_tr < 3 then o_again := true; else n_br := 1; end if;
    n_b := on0;
  else
    n_br := 1;
    for id in select (x #>> '{}')::int from jsonb_array_elements(coalesce(p_st -> 'p', '[]'::jsonb)) x loop
      if id = any(on0) and not id = any(P) then P := P || id; end if;
    end loop;
    v_on := array(select x from unnest(on0) with ordinality u(x, o) where not x = any(P) order by o);
    own := array(select x from unnest(P) with ordinality u(x, o) where private.carrom_color(x) = my order by o);
    opp := array(select x from unnest(P) with ordinality u(x, o) where private.carrom_color(x) = op order by o);
    q_in := 0 = any(P);
    select count(*) into own_before from unnest(private.carrom_ids(my)) x where not x = any(on0);
    pend_before := (p_s ->> 'qp')::int = T;
    if sk or bh then
      o_foul := case when sk then 'striker' else 'back' end;
      if q_in or pend_before then ret := ret || 0; o_q := 'back'; n_qp := -1; end if;
      foreach id in array own loop if not id = any(ret) then ret := ret || id; end if; end loop;
      penalty := true;
    else
      if s_due[T + 1] > 0 and cardinality(own) > 0 then
        k := least(s_due[T + 1], cardinality(own));
        o_paid := own[1:k];
        foreach id in array o_paid loop if not id = any(ret) then ret := ret || id; end if; end loop;
        n_due[T + 1] := s_due[T + 1] - k;
      end if;
      if q_in then
        ok := (own_before > 0 or cardinality(own) > 0) and s_due[T + 1] = 0;
        if not ok then if not 0 = any(ret) then ret := ret || 0; end if; o_q := 'early';
        elsif cardinality(own) > 0 then n_qc := T; n_qp := -1; o_q := 'cover';
        else n_qp := T; o_q := 'pend';
        end if;
      elsif pend_before then
        if cardinality(own) > 0 then n_qc := T; n_qp := -1; o_q := 'cover';
        else if not 0 = any(ret) then ret := ret || 0; end if; n_qp := -1; o_q := 'back';
        end if;
      end if;
      o_again := cardinality(own) > 0 or o_q = 'pend';
    end if;
    on2 := v_on || array(select x from unnest(ret) with ordinality u(x, o) where not x = any(v_on) order by o);
    select count(*) into v_left from unnest(on2) x where private.carrom_color(x) = my;
    if v_left = 0 and s_qc = -1 then
      o_ill := 'last';
      if cardinality(own) > 0 and not own[cardinality(own)] = any(ret) then ret := ret || own[cardinality(own)]; end if;
      if o_q in ('cover', 'pend') then
        if not 0 = any(ret) then ret := ret || 0; end if;
        n_qc := s_qc; n_qp := -1; o_q := 'back';
      end if;
      penalty := true;
    end if;
    select count(*) into v_left from unnest(on2) x where private.carrom_color(x) = op;
    if v_left = 0 then
      o_ill := coalesce(nullif(o_ill, ''), 'opp');
      if cardinality(opp) > 0 and not opp[cardinality(opp)] = any(ret) then ret := ret || opp[cardinality(opp)]; end if;
      penalty := true;
    end if;
    if o_ill <> '' then o_again := false; end if;
    on2 := v_on || array(select x from unnest(ret) with ordinality u(x, o) where not x = any(v_on) order by o);
    if penalty then
      select min(x) into o_pen from unnest(private.carrom_ids(my)) x where not x = any(on2) and not x = any(ret);
      if o_pen is not null then ret := ret || o_pen; else o_pen := -1; n_due[T + 1] := n_due[T + 1] + 1; o_due := 1; end if;
      o_again := false;
    end if;
    on2 := v_on || array(select x from unnest(ret) with ordinality u(x, o) where not x = any(v_on) order by o);
    n_b := private.carrom_sort(on2);
    -- The board is won when the shooter's side has no pieces left.
    if o_foul = '' and o_ill = '' and not exists (select 1 from unnest(n_b) x where private.carrom_color(x) = my) then
      select count(*) into op_left from unnest(n_b) x where private.carrom_color(x) = op;
      o_win := T; o_qpts := case when n_qc = T and s_gp[T + 1] < 22 then 3 else 0 end; o_pts := op_left + o_qpts;
      n_gp[T + 1] := s_gp[T + 1] + o_pts;
      n_bs := n_bs || jsonb_build_array(jsonb_build_object('n', n_n, 't', T, 'pts', o_pts, 'q', case when o_qpts > 0 then 1 else 0 end));
      v_mb := case v_to when 25 then 8 when 12 then 4 else 1 end;
      o_over := v_to = 0 or n_gp[T + 1] >= v_to or (n_n >= v_mb and n_gp[1] <> n_gp[2]);
      o_again := false;
    end if;
  end if;

  -- finishTurn: a queen still waiting for cover goes back; then the next shooter, or a fresh board.
  if not o_again and n_qp = T then
    n_qp := -1;
    if not 0 = any(n_b) then n_b := private.carrom_sort(n_b || 0); ret := ret || 0; end if;
    o_q := coalesce(nullif(o_q, ''), 'back');
  end if;
  o_left := n_b;
  if o_win >= 0 and not o_over then
    n_bk := private.carrom_next(p_seats, n_bk);
    n_n := n_n + 1; n_w := coalesce((p_s -> 'tm' ->> n_bk::text)::int, 0); n_br := 0; n_tr := 0;
    n_b := array(select i from generate_series(0, 18) i); n_qp := -1; n_qc := -1; n_due := array[0, 0];
    o_newb := true; o_next := n_bk;
  else
    o_next := case when o_over then -1 when o_again then p_seat else private.carrom_next(p_seats, p_seat) end;
  end if;
  n_again := case when o_again then coalesce((p_s ->> 'again')::int, 0) + 1 else 0 end;
  return jsonb_build_object('ret', to_jsonb(ret), 'foul', o_foul, 'ill', o_ill, 'q', o_q, 'pen', o_pen, 'due', o_due, 'paid', to_jsonb(o_paid),
    'again', o_again, 'nobreak', o_nobreak, 'win', o_win, 'pts', o_pts, 'qpts', o_qpts, 'over', o_over, 'newb', o_newb, 'next', o_next,
    'left', to_jsonb(o_left),
    's', p_s || jsonb_build_object('br', n_br, 'tr', n_tr, 'qp', n_qp, 'qc', n_qc, 'due', to_jsonb(n_due), 'gp', to_jsonb(n_gp), 'bs', n_bs,
      'b', to_jsonb(n_b), 'n', n_n, 'bk', n_bk, 'w', n_w, 'again', n_again))
    || case when p_pass then '{"pass": true}'::jsonb else '{}'::jsonb end;
end;
$$;

-- ---------- applying a stroke or a pass to the room ----------
-- Seats still playing.
create or replace function private.carrom_seats(p_room uuid)
returns int[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(seat::int order by seat), '{}') from public.room_players where room_id = p_room and not forfeit;
$$;
-- Both sides still have someone at the table.
create or replace function private.carrom_two_sides(p_room uuid, p_s jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select count(distinct coalesce((p_s -> 'tm' ->> seat::text)::int, 0)) >= 2 from public.room_players where room_id = p_room and not forfeit;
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

-- In doubles a player who leaves is out and their partner plays on. When nobody is left on one side, the game ends.
create or replace function private.carrom_left()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = old.room_id;
  if found and r.game = 'carrom' and r.status = 'playing' and coalesce((r.state ->> 'v')::int, 0) = 2
     and not private.carrom_two_sides(r.id, r.state) then
    perform private.carrom_finish(r.id);
  end if;
  return null;
end;
$$;
drop trigger if exists room_players_carrom_left on public.room_players;
create trigger room_players_carrom_left after delete on public.room_players
  for each row execute function private.carrom_left();

-- After the rules: scores, the board won, the next shooter or the end.
create or replace function private.carrom_apply(p_room uuid, p_o jsonb, p_pos jsonb, p_event bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_s jsonb := p_o -> 's'; v_t int;
begin
  select * into r from public.game_rooms where id = p_room;
  if (p_o ->> 'win')::int >= 0 then
    v_t := (p_o ->> 'win')::int;
    update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
      coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('bw', (p_o -> 's' -> 'bs' -> -1 ->> 'n')::int, 'pts', (p_o ->> 'pts')::int, 'q', (p_o ->> 'qpts')::int > 0)))
    where room_id = p_room and coalesce((v_s -> 'tm' ->> seat::text)::int, 0) = v_t;
  end if;
  update public.room_players set score = coalesce((v_s -> 'gp' ->> coalesce((v_s -> 'tm' ->> seat::text)::int, 0))::int, 0) where room_id = p_room;
  if (p_o ->> 'over')::boolean or not private.carrom_two_sides(p_room, v_s) then perform private.carrom_finish(p_room); return; end if;
  v_s := v_s || jsonb_build_object('pos', case when (p_o ->> 'newb')::boolean then private.carrom_rack() else p_pos end, 'f', p_event);
  update public.game_rooms set state = v_s, turn_seat = (p_o ->> 'next')::int, updated_at = now(), turn_deadline = private.next_deadline(rules)
  where id = p_room;
end;
$$;

-- The pieces on the board now (positions), and the id of the event that left them (0 for a fresh rack).
create or replace function private.carrom_board(p_room uuid, p_round int, out board jsonb, out from_id bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  select r.state -> 'pos', coalesce((r.state ->> 'f')::bigint, 0) into board, from_id from public.game_rooms r where r.id = p_room;
  if board is null then board := private.carrom_rack(); from_id := 0; end if;
end;
$$;

-- No stroke this turn (time ran out, or a bot's turn): the turn passes, and a queen waiting for cover goes back.
create or replace function private.carrom_pass(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; v_o jsonb; v_pos jsonb; v_event bigint;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if coalesce((r.state ->> 'v')::int, 0) <> 2 then r.state := private.carrom_init(p_room, r.rules); end if;
  v_o := private.carrom_rule(r.state, p.seat, '{}'::jsonb, private.carrom_seats(p_room), true);
  v_pos := private.carrom_place(coalesce(r.state -> 'pos', private.carrom_rack()), array(select (x #>> '{}')::int from jsonb_array_elements(v_o -> 'ret') x));
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
    coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('pass', true, 'auto', p_auto, 'q', v_o ->> 'q')))
  where room_id = p_room and user_id = p_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', jsonb_build_object('pass', true, 'before', r.state -> 'pos', 'board', v_pos, 'potted', '[]'::jsonb,
    'q', v_o ->> 'q', 'ret', v_o -> 'ret', 'next', v_o -> 'next', 'n', r.state -> 'n', 'auto', p_auto, 'name', p.name, 'score', p.score))
  returning id into v_event;
  perform private.carrom_apply(p_room, v_o, v_pos, v_event);
  return jsonb_build_object('id', v_event, 'pass', true, 'before', r.state -> 'pos', 'board', v_pos, 'potted', '[]'::jsonb, 'q', v_o ->> 'q',
    'ret', v_o -> 'ret', 'next', v_o -> 'next', 'n', r.state -> 'n', 'auto', p_auto, 'seat', p.seat, 'name', p.name, 'user_id', p_uid, 'score', p.score);
end;
$$;

-- A skip, or the shooter left: the turn passes (the skip or forfeit event is already written).
create or replace function private.carrom_end_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; v_o jsonb; v_pos jsonb; v_seats int[];
begin
  select * into r from public.game_rooms where id = p_room;
  if r.status <> 'playing' then return; end if;
  if coalesce((r.state ->> 'v')::int, 0) <> 2 then r.state := private.carrom_init(p_room, r.rules); end if;
  v_seats := private.carrom_seats(p_room);
  if cardinality(v_seats) = 0 then return; end if;
  v_o := private.carrom_rule(r.state, coalesce(r.turn_seat, v_seats[1]), '{}'::jsonb, v_seats, true);
  v_pos := private.carrom_place(coalesce(r.state -> 'pos', private.carrom_rack()), array(select (x #>> '{}')::int from jsonb_array_elements(v_o -> 'ret') x));
  perform private.carrom_apply(p_room, v_o, v_pos, coalesce((r.state ->> 'f')::bigint, 0));
end;
$$;

-- One stroke. p_shot: {x, y, vx, vy, from, p: [ids pocketed in order], sk, t, bh, board: [[id, x, y], ...]}.
create or replace function public.carrom_shot(p_room uuid, p_shot jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; b record; v_s jsonb; v_o jsonb;
  v_x float8; v_y float8; v_vx float8; v_vy float8; v_lx float8; v_ly float8; v_fy float8; v_sp float8; v_side int;
  v_after jsonb; v_want int[]; v_got int[]; v_c text; v_event bigint; e jsonb; f jsonb; i int; j int; v_st jsonb; v_res jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'carrom' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  v_s := r.state;
  if coalesce((v_s ->> 'v')::int, 0) <> 2 then raise exception 'This game started before the new Carrom rules. Start a new game'; end if;

  select * into b from private.carrom_board(p_room, r.round);
  if coalesce((p_shot ->> 'from')::bigint, 0) <> b.from_id then raise exception 'The board changed. Try again'; end if;

  -- The striker: on the shooter's own baseline, not on a piece, going up the board, not too hard.
  v_x := (p_shot ->> 'x')::float8; v_y := (p_shot ->> 'y')::float8; v_vx := (p_shot ->> 'vx')::float8; v_vy := (p_shot ->> 'vy')::float8;
  if v_x is null or v_y is null or v_vx is null or v_vy is null then raise exception 'That shot is missing something'; end if;
  v_side := coalesce((v_s -> 'sd' ->> p.seat::text)::int, 0);
  v_lx := case v_side when 1 then v_y when 2 then 1000 - v_x when 3 then 1000 - v_y else v_x end;
  v_ly := case v_side when 1 then 1000 - v_x when 2 then 1000 - v_y when 3 then v_x else v_y end;
  v_fy := case v_side when 1 then -v_vx when 2 then -v_vy when 3 then v_vx else v_vy end;
  v_sp := sqrt(v_vx * v_vx + v_vy * v_vy);
  if abs(v_ly - 860) > 1 or v_lx < 199 or v_lx > 801 then raise exception 'Put the striker on your baseline'; end if;
  if v_sp > 2601 then raise exception 'That shot is too hard'; end if;
  if v_sp < 1 or v_fy > -0.02 * v_sp then raise exception 'Shots go up the board, away from you'; end if;
  for e in select * from jsonb_array_elements(b.board) loop
    if sqrt(((e ->> 1)::float8 - v_x) ^ 2 + ((e ->> 2)::float8 - v_y) ^ 2) < 58 then raise exception 'Move the striker off the piece first'; end if;
  end loop;

  -- The rules decide what stays down, what comes back and who shoots next.
  v_st := jsonb_build_object('p', coalesce(p_shot -> 'p', '[]'::jsonb), 'sk', coalesce((p_shot ->> 'sk')::boolean, false),
    't', coalesce((p_shot ->> 't')::boolean, false), 'bh', coalesce((p_shot ->> 'bh')::boolean, false));
  if jsonb_typeof(v_st -> 'p') <> 'array' then raise exception 'That shot does not fit the board'; end if;
  if exists (select 1 from jsonb_array_elements(v_st -> 'p') x where jsonb_typeof(x) <> 'number'
             or not (v_s -> 'b') @> jsonb_build_array(x)) then raise exception 'That shot does not fit the board'; end if;
  v_o := private.carrom_rule(v_s, p.seat, v_st, private.carrom_seats(p_room));

  -- The board the phone sends back: exactly the pieces the rules leave, on the surface, not in a pocket, not on top of each other.
  v_after := coalesce(p_shot -> 'board', '[]'::jsonb);
  if jsonb_typeof(v_after) <> 'array' then raise exception 'That shot does not fit the board'; end if;
  v_want := array(select (x #>> '{}')::int from jsonb_array_elements(v_o -> 'left') x order by 1);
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

  -- The shooter's line in the scorecard.
  select coalesce(string_agg(private.carrom_color((x #>> '{}')::int), '' order by o), '') into v_c
  from jsonb_array_elements(v_st -> 'p') with ordinality u(x, o);
  v_res := jsonb_build_object('c', v_c, 'b', (v_s ->> 'n')::int) || case when v_o ->> 'foul' <> '' then jsonb_build_object('f', v_o ->> 'foul') else '{}'::jsonb end
    || case when v_o ->> 'ill' <> '' then jsonb_build_object('i', v_o ->> 'ill') else '{}'::jsonb end
    || case when v_o ->> 'q' <> '' then jsonb_build_object('q', v_o ->> 'q') else '{}'::jsonb end
    || case when (v_o ->> 'nobreak')::boolean then jsonb_build_object('nb', true) else '{}'::jsonb end;
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}', coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(v_res))
  where room_id = p_room and user_id = v_uid;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'shot', jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy), 'before', b.board, 'board', v_after, 'potted', v_st -> 'p',
    'sk', v_st -> 'sk', 'bh', v_st -> 'bh', 'n', v_s -> 'n', 'auto', false, 'name', p.name)
    || (v_o - 's' - 'left') || jsonb_build_object('gp', v_o -> 's' -> 'gp', 'bs', v_o -> 's' -> 'bs', 'qc', v_o -> 's' -> 'qc', 'qp', v_o -> 's' -> 'qp',
      'due2', v_o -> 's' -> 'due'))
  returning id into v_event;

  perform private.carrom_apply(p_room, v_o, v_after, v_event);

  select data into v_res from public.room_events where id = v_event;
  return v_res || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', v_uid,
    'score', (select score from public.room_players where room_id = p_room and user_id = v_uid));
end;
$$;

-- ---------- tidy up rooms made before this ----------
update public.game_rooms set rules = private.clean_rules('carrom', rules - 'turns' ||
    jsonb_build_object('players', case when (select count(*) from public.room_players p where p.room_id = game_rooms.id) > 2 then 4 else 2 end))
  where game = 'carrom' and status <> 'playing';
update public.tournaments set rules = private.clean_rules('carrom', rules - 'turns') where game = 'carrom';

-- ---------- privileges ----------
revoke all on function private.carrom_ids(text), private.carrom_next(int[], int), private.carrom_sort(int[]), private.carrom_place(jsonb, int[]),
  private.carrom_init(uuid, jsonb), private.carrom_start(), private.carrom_left(), private.carrom_rule(jsonb, int, jsonb, int[], boolean), private.carrom_seats(uuid),
  private.carrom_two_sides(uuid, jsonb), private.carrom_apply(uuid, jsonb, jsonb, bigint), private.carrom_max_players(), private.carrom_finish(uuid),
  private.carrom_board(uuid, int), private.carrom_pass(uuid, uuid, boolean), private.carrom_end_turn(uuid)
  from public, anon, authenticated;
revoke all on function public.carrom_shot(uuid, jsonb) from public, anon;
grant execute on function public.carrom_shot(uuid, jsonb) to authenticated;
