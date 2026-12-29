-- 0092: Carrom by the official laws where it still differed. Run once in the Supabase SQL editor, after 0091. Safe to run twice.
--
-- Checked against the Laws of Carrom of the International Carrom Federation; the numbers are theirs. What changes:
--   1. Your last piece may cover the queen, also when both go in at once, and wins the board (52, 102, 104).
--   2. Your last piece before the queen, or the other side's last piece, loses you the board (103, 105 to 112). Until now
--      the piece came back with a penalty.
--   3. The striker in a pocket together with a piece of your own, or with the queen once you have a piece down: they come
--      back with one more, and you go on (73, 75, 98, 99, 101). The striker alone still costs a piece and the turn.
--   4. A toss decides who breaks the first game in a room, and after that the players take turns (39, 49).
--   5. No foul for hitting a piece at your own baseline, and a shot may go any way: the laws have neither rule.
--   6. The colours take turns round the outer ring of the rack too (41). The same places, only who lies where.
--   And the small ones: the queen with a single piece while all nine were on the board still has to be covered (97b), taking
--   her while you owe a piece costs the turn (95b), having had a piece down once is enough to take her (95c), and after
--   three failed tries at the break the next player has to make it (45b).
-- Left out: the extra point the other side may ask for when the striker goes in with a last piece (108 to 112).
--
-- Apps from before this keep working. They come to another board after some shots, and carrom_shot now sets that right
-- instead of refusing it. Events carry 'law': 2 from here on and 'w', the side with white, so that replays can tell the
-- old rack from the new one.
--
-- tests/carrom-laws.js has the rules once more, and tests/carrom_rules.mjs plays thousands of strokes through both.

-- ---------- the rack ----------
create or replace function private.carrom_rack()
returns jsonb language sql immutable set search_path = '' as $$
  select '[[0,500,500],[1,500,447.4],[2,545.6,473.7],[3,545.6,526.3],[4,500,552.6],[5,454.4,526.3],[6,454.4,473.7],[7,545.6,421.1],[8,591.1,447.4],[9,545.6,578.9],[10,500,605.2],[11,408.9,500],[12,408.9,447.4],[13,500,394.8],[14,591.1,500],[15,591.1,552.6],[16,454.4,578.9],[17,408.9,552.6],[18,454.4,421.1]]'::jsonb;
$$;

-- ---------- a new game ----------
-- p_breaker breaks and plays white. State has one thing more than before: pk [team 0, team 1], 1 once a side has properly
-- pocketed a piece of its own on this board.
drop function if exists private.carrom_init(uuid, jsonb);
create or replace function private.carrom_init(p_room uuid, p_rules jsonb, p_breaker int default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_sd jsonb := '{}'; v_tm jsonb := '{}'; v_n int; v_bk int; rec record;
begin
  select count(*), coalesce(p_breaker, min(seat)) into v_n, v_bk from public.room_players where room_id = p_room;
  for rec in select seat, (row_number() over (order by seat) - 1)::int as k from public.room_players where room_id = p_room order by seat loop
    v_sd := v_sd || jsonb_build_object(rec.seat::text, case when v_n = 2 then (array[0, 2])[rec.k + 1] else (array[0, 3, 2, 1])[rec.k % 4 + 1] end);
    v_tm := v_tm || jsonb_build_object(rec.seat::text, rec.k % 2);
  end loop;
  return jsonb_build_object('v', 2, 'sd', v_sd, 'tm', v_tm, 'to', coalesce((p_rules ->> 'to')::int, 0), 'n', 1, 'bk', v_bk,
    'w', v_tm -> v_bk::text, 'br', 0, 'tr', 0, 'b', (select jsonb_agg(x -> 0 order by (x ->> 0)::int) from jsonb_array_elements(private.carrom_rack()) x),
    'pos', private.carrom_rack(), 'qp', -1, 'qc', -1, 'due', '[0, 0]'::jsonb, 'pk', '[0, 0]'::jsonb, 'gp', '[0, 0]'::jsonb, 'bs', '[]'::jsonb, 'again', 0, 'f', 0);
end;
$$;

-- Starting (or a rematch): 2 or 4 players, who breaks, and the game state.
create or replace function private.carrom_start()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_seats int[]; v_last int;
begin
  if new.game <> 'carrom' or new.status <> 'playing' or old.status = 'playing' then return new; end if;
  select array_agg(seat::int order by seat) into v_seats from public.room_players where room_id = new.id;
  if coalesce(cardinality(v_seats), 0) not in (2, 4) then raise exception 'Carrom is played by 2 players, or 4 as two teams of two'; end if;
  -- Whoever had the first turn of the game before broke it, and now it is the next one's turn. Without one: a toss.
  select seat into v_last from public.room_events
    where room_id = new.id and round = old.round and kind in ('roll', 'skip') and seat is not null order by id limit 1;
  new.turn_seat := case when v_last is null then v_seats[1 + floor(random() * cardinality(v_seats))::int] else private.carrom_next(v_seats, v_last) end;
  new.state := private.carrom_init(new.id, new.rules, new.turn_seat);
  return new;
end;
$$;

-- ---------- the rules ----------
-- p_st: {p: ids pocketed in order, sk: striker pocketed, t: striker touched a piece}. p_seats: seats still playing.
-- Returns what happened: ret the pieces that come back, foul '' or 'striker', ill the last piece that lost the board ('last' their own
-- before the queen, 'opp' the other side's), q the queen, pen, due, paid, again, nobreak, win the team that won the board, pts and
-- qpts for it, over, newb, next, left the pieces on the board, and s the new state.
create or replace function private.carrom_rule(p_s jsonb, p_seat int, p_st jsonb, p_seats int[], p_pass boolean default false)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  T int; v_other int; my text; op text; on0 int[]; P int[] := '{}'; id int; v_on int[]; own int[]; opp int[]; q_in boolean; sk boolean;
  v_down int; v_took boolean; v_owes int; v_covering boolean; my_last boolean; opp_last boolean; is_open boolean; is_queen boolean; ret int[] := '{}';
  o_foul text := ''; o_ill text := ''; o_q text := ''; o_pen int := -1; o_due int := 0; o_paid int[] := '{}'; o_again boolean := false;
  o_nobreak boolean := false; o_win int := -1; o_pts int := 0; o_qpts int := 0; o_over boolean := false; o_newb boolean := false; o_next int; o_left int[];
  n_br int; n_tr int; n_qp int; n_qc int; n_due int[]; n_pk int[]; n_gp int[]; n_bs jsonb; n_b int[]; n_n int; n_bk int; n_w int; n_again int; v_to int;
begin
  T := coalesce((p_s -> 'tm' ->> p_seat::text)::int, 0); v_other := 1 - T;
  my := case when T = (p_s ->> 'w')::int then 'w' else 'b' end;
  op := case when my = 'w' then 'b' else 'w' end;
  on0 := array(select (x #>> '{}')::int from jsonb_array_elements(p_s -> 'b') x);
  n_br := (p_s ->> 'br')::int; n_tr := (p_s ->> 'tr')::int; n_qp := (p_s ->> 'qp')::int; n_qc := (p_s ->> 'qc')::int;
  n_due := array[(p_s -> 'due' ->> 0)::int, (p_s -> 'due' ->> 1)::int];
  -- A game that was going on when this came in has no pk yet.
  n_pk := array[coalesce((p_s -> 'pk' ->> 0)::int, 0), coalesce((p_s -> 'pk' ->> 1)::int, 0)];
  n_gp := array[(p_s -> 'gp' ->> 0)::int, (p_s -> 'gp' ->> 1)::int];
  n_bs := coalesce(p_s -> 'bs', '[]'::jsonb); n_b := on0; n_n := (p_s ->> 'n')::int; n_bk := (p_s ->> 'bk')::int; n_w := (p_s ->> 'w')::int;
  v_to := coalesce((p_s ->> 'to')::int, 0);
  sk := not p_pass and coalesce((p_st ->> 'sk')::boolean, false);
  if sk then o_foul := 'striker'; end if;

  if p_pass then
    if n_br = 0 then n_tr := 0; end if;
  elsif n_br = 0 and not coalesce((p_st ->> 't')::boolean, false) then
    -- The break has to touch a piece: three tries, then the next player breaks.
    o_nobreak := true;
    o_again := not sk and n_tr + 1 < 3;
    n_tr := case when o_again then n_tr + 1 else 0 end;
  else
    n_br := 1;
    for id in select (x #>> '{}')::int from jsonb_array_elements(coalesce(p_st -> 'p', '[]'::jsonb)) x loop
      if id = any(on0) and not id = any(P) then P := P || id; end if;
    end loop;
    v_on := array(select x from unnest(on0) with ordinality u(x, o) where not x = any(P) order by o);
    own := array(select x from unnest(P) with ordinality u(x, o) where private.carrom_color(x) = my order by o);
    opp := array(select x from unnest(P) with ordinality u(x, o) where private.carrom_color(x) = op order by o);
    q_in := 0 = any(P);
    select count(*) into v_down from unnest(private.carrom_ids(my)) x where not x = any(on0);
    v_took := v_down > 0 or n_pk[T + 1] = 1;
    v_owes := n_due[T + 1];
    v_covering := n_qp = T;
    if cardinality(own) > 0 and not sk then n_pk[T + 1] := 1; end if;

    -- A side has no pieces left: that ends the board, for one or the other.
    my_last := cardinality(own) > 0 and not exists (select 1 from unnest(v_on) x where private.carrom_color(x) = my);
    opp_last := cardinality(opp) > 0 and not exists (select 1 from unnest(v_on) x where private.carrom_color(x) = op);
    is_open := n_qc = -1 and not v_covering and not q_in;   -- the queen is still on the board
    if opp_last and (sk or not my_last) then o_win := v_other; o_ill := 'opp';
    elsif my_last and is_open then o_win := v_other; o_ill := 'last';
    elsif my_last and not sk then o_win := T;
    end if;

    if o_win >= 0 then
      if not sk and (v_covering or q_in) and cardinality(own) > 0 and not (q_in and (v_owes > 0 or (v_down = 0 and cardinality(own) = 1))) then
        n_qc := T; o_q := 'cover';
      end if;
      n_qp := -1;
      n_b := private.carrom_sort(v_on);
      -- The queen counts for whoever wins, unless the other side covered her, and no more from 22 points on. A board is worth 1 at least.
      is_queen := (case when o_win = T then n_qc = T else n_qc <> T end) and n_gp[o_win + 1] < 22;
      o_qpts := case when is_queen then 3 else 0 end;
      select greatest(1, count(*) + o_qpts) into o_pts from unnest(n_b) x where private.carrom_color(x) = case when o_win = T then op else my end;
      n_gp[o_win + 1] := n_gp[o_win + 1] + o_pts;
      n_bs := n_bs || jsonb_build_array(jsonb_build_object('n', n_n, 't', o_win, 'pts', o_pts, 'q', case when is_queen then 1 else 0 end));
      o_over := v_to = 0 or n_gp[o_win + 1] >= v_to or (n_n >= case v_to when 25 then 8 when 12 then 4 else 1 end and n_gp[1] <> n_gp[2]);
    elsif sk then
      -- What went in comes back with one more. The turn goes on when a piece of theirs, or the queen when she was theirs to take, went in too.
      if q_in or (v_covering and cardinality(own) = 0) then ret := ret || 0; o_q := 'back'; n_qp := -1;
      elsif v_covering then o_q := 'pend';
      end if;
      ret := ret || own;
      o_again := case when q_in then v_owes = 0 and (v_down > 0 or cardinality(own) > 0) else cardinality(own) > 0 end;
      select min(x) into o_pen from unnest(private.carrom_ids(my)) x where not x = any(v_on) and not x = any(ret);
      if o_pen is not null then ret := ret || o_pen; else o_pen := -1; n_due[T + 1] := v_owes + 1; o_due := 1; end if;
      n_b := private.carrom_sort(v_on || ret);
    else
      o_paid := own[1:v_owes];
      ret := ret || o_paid;
      n_due[T + 1] := v_owes - cardinality(o_paid);
      if q_in and (v_owes > 0 or not (v_took or cardinality(own) > 0)) then ret := ret || 0; o_q := 'early';
      elsif cardinality(own) > 0 and (v_covering or (q_in and (v_down > 0 or cardinality(own) > 1))) then n_qc := T; n_qp := -1; o_q := 'cover';
      elsif q_in then n_qp := T; o_q := 'pend';
      elsif v_covering then ret := ret || 0; n_qp := -1; o_q := 'back';
      end if;
      o_again := o_q = 'pend' or (cardinality(own) > 0 and not (q_in and v_owes > 0));
      n_b := private.carrom_sort(v_on || ret);
    end if;
  end if;

  -- A queen still waiting for cover goes back; then the next shooter, or a fresh board.
  if not o_again and n_qp = T then
    n_qp := -1;
    if not 0 = any(n_b) then n_b := private.carrom_sort(n_b || 0); ret := ret || 0; end if;
    o_q := coalesce(nullif(o_q, ''), 'back');
  end if;
  o_left := n_b;
  if o_win >= 0 and not o_over then
    n_bk := private.carrom_next(p_seats, n_bk);
    n_n := n_n + 1; n_w := coalesce((p_s -> 'tm' ->> n_bk::text)::int, 0); n_br := 0; n_tr := 0;
    n_b := array(select i from generate_series(0, 18) i); n_qp := -1; n_qc := -1; n_due := array[0, 0]; n_pk := array[0, 0];
    o_newb := true; o_next := n_bk;
  else
    o_next := case when o_over then -1 when o_again then p_seat else private.carrom_next(p_seats, p_seat) end;
  end if;
  n_again := case when o_again then coalesce((p_s ->> 'again')::int, 0) + 1 else 0 end;
  return jsonb_build_object('ret', to_jsonb(ret), 'foul', o_foul, 'ill', o_ill, 'q', o_q, 'pen', o_pen, 'due', o_due, 'paid', to_jsonb(o_paid),
    'again', o_again, 'nobreak', o_nobreak, 'win', o_win, 'pts', o_pts, 'qpts', o_qpts, 'over', o_over, 'newb', o_newb, 'next', o_next,
    'left', to_jsonb(o_left),
    's', p_s || jsonb_build_object('br', n_br, 'tr', n_tr, 'qp', n_qp, 'qc', n_qc, 'due', to_jsonb(n_due), 'pk', to_jsonb(n_pk), 'gp', to_jsonb(n_gp),
      'bs', n_bs, 'b', to_jsonb(n_b), 'n', n_n, 'bk', n_bk, 'w', n_w, 'again', n_again))
    || case when p_pass then '{"pass": true}'::jsonb else '{}'::jsonb end;
end;
$$;

-- ---------- a stroke ----------
-- One stroke. p_shot: {x, y, vx, vy, from, p: [ids pocketed in order], sk, t, board: [[id, x, y], ...]}.
create or replace function public.carrom_shot(p_room uuid, p_shot jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; b record; v_s jsonb; v_o jsonb;
  v_x float8; v_y float8; v_vx float8; v_vy float8; v_lx float8; v_ly float8; v_sp float8; v_side int;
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

  -- The striker: on the shooter's own baseline, not on a piece, not too hard. It may go any way.
  v_x := (p_shot ->> 'x')::float8; v_y := (p_shot ->> 'y')::float8; v_vx := (p_shot ->> 'vx')::float8; v_vy := (p_shot ->> 'vy')::float8;
  if v_x is null or v_y is null or v_vx is null or v_vy is null then raise exception 'That shot is missing something'; end if;
  v_side := coalesce((v_s -> 'sd' ->> p.seat::text)::int, 0);
  v_lx := case v_side when 1 then v_y when 2 then 1000 - v_x when 3 then 1000 - v_y else v_x end;
  v_ly := case v_side when 1 then 1000 - v_x when 2 then 1000 - v_y when 3 then v_x else v_y end;
  v_sp := sqrt(v_vx * v_vx + v_vy * v_vy);
  if abs(v_ly - 860) > 1 or v_lx < 199 or v_lx > 801 then raise exception 'Put the striker on your baseline'; end if;
  if v_sp > 2601 then raise exception 'That shot is too hard'; end if;
  if v_sp < 1 then raise exception 'Pull the striker further back'; end if;
  for e in select * from jsonb_array_elements(b.board) loop
    if sqrt(((e ->> 1)::float8 - v_x) ^ 2 + ((e ->> 2)::float8 - v_y) ^ 2) < 58 then raise exception 'Move the striker off the piece first'; end if;
  end loop;

  -- The rules decide what stays down, what comes back and who shoots next.
  v_st := jsonb_build_object('p', coalesce(p_shot -> 'p', '[]'::jsonb), 'sk', coalesce((p_shot ->> 'sk')::boolean, false),
    't', coalesce((p_shot ->> 't')::boolean, false));
  if jsonb_typeof(v_st -> 'p') <> 'array' then raise exception 'That shot does not fit the board'; end if;
  if exists (select 1 from jsonb_array_elements(v_st -> 'p') x where jsonb_typeof(x) <> 'number'
             or not (v_s -> 'b') @> jsonb_build_array(x)) then raise exception 'That shot does not fit the board'; end if;
  v_o := private.carrom_rule(v_s, p.seat, v_st, private.carrom_seats(p_room));

  -- The board the phone sends back: the pieces the rules leave, on the surface, not in a pocket, not on top of each other.
  v_after := coalesce(p_shot -> 'board', '[]'::jsonb);
  if jsonb_typeof(v_after) <> 'array' then raise exception 'That shot does not fit the board'; end if;
  v_want := array(select (x #>> '{}')::int from jsonb_array_elements(v_o -> 'left') x order by 1);
  select coalesce(array_agg((x ->> 0)::int order by (x ->> 0)::int), '{}') into v_got from jsonb_array_elements(v_after) x;
  if v_got is distinct from v_want then
    -- An app from before 0092 brings back other pieces than these rules do. Whatever didn't go in has to be there; the
    -- pieces that did stay in a pocket or come back as the rules say, not as that app does.
    if cardinality(v_got) <> (select count(distinct g) from unnest(v_got) g)
       or exists (select 1 from unnest(v_got) g where not (v_s -> 'b') @> to_jsonb(g))
       or exists (select 1 from jsonb_array_elements(v_s -> 'b') x where not (v_st -> 'p') @> x and not (x #>> '{}')::int = any (v_got)) then
      raise exception 'That shot does not fit the board';
    end if;
    select coalesce(jsonb_agg(x order by o), '[]') into v_after from jsonb_array_elements(v_after) with ordinality u(x, o) where (x ->> 0)::int = any (v_want);
    v_after := private.carrom_place(v_after, array(select w from unnest(v_want) w where not w = any (v_got) order by w));
  end if;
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
    'sk', v_st -> 'sk', 'n', v_s -> 'n', 'law', 2, 'auto', false, 'name', p.name)
    || (v_o - 's' - 'left') || jsonb_build_object('gp', v_o -> 's' -> 'gp', 'bs', v_o -> 's' -> 'bs', 'qc', v_o -> 's' -> 'qc', 'qp', v_o -> 's' -> 'qp',
      'due2', v_o -> 's' -> 'due', 'w', v_o -> 's' -> 'w'))
  returning id into v_event;

  perform private.carrom_apply(p_room, v_o, v_after, v_event);

  select data into v_res from public.room_events where id = v_event;
  return v_res || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', v_uid,
    'score', (select score from public.room_players where room_id = p_room and user_id = v_uid));
end;
$$;

-- ---------- training and the Daily Shot ----------
-- As 0090, without the baseline foul and with shots any way.
create or replace function private.training_stars_for(c public.training_challenges, p_shots jsonb)
returns int language plpgsql immutable set search_path = '' as $$
declare v_board jsonb := c.pieces; s jsonb; r record; v_n int; v_x float8; v_y float8; v_vx float8; v_vy float8; v_sp float8;
  v_open boolean := false; v_white boolean; v_queen boolean;     -- open: the queen still has to be covered
  c_white constant int[] := array[1, 3, 5, 8, 10, 12, 13, 15, 17];
begin
  if jsonb_typeof(p_shots) is distinct from 'array' then return null; end if;
  v_n := jsonb_array_length(p_shots);
  if v_n < 1 or v_n > c.par + 2 then return null; end if;
  for s in select * from jsonb_array_elements(p_shots) loop
    v_x := (s ->> 'x')::float8; v_y := (s ->> 'y')::float8; v_vx := (s ->> 'vx')::float8; v_vy := (s ->> 'vy')::float8;
    v_sp := sqrt(v_vx * v_vx + v_vy * v_vy);
    -- On the baseline, not too hard, and not on top of a piece: as in every game.
    if v_x is null or v_y is null or v_sp is null or v_y <> 860 or v_x < 200 or v_x > 800 or v_sp > 2601 or v_sp < 1
      or exists (select 1 from jsonb_array_elements(v_board) p
                 where ((p ->> 1)::float8 - v_x) ^ 2 + ((p ->> 2)::float8 - v_y) ^ 2 < 59 * 59) then return null; end if;
    r := private.carrom_run(v_board, v_x, v_y, v_vx, v_vy);
    v_white := false; v_queen := false;
    if not (r.striker_in or not r.pocketed <@ (0 || c_white)
      or (exists (select 1 from jsonb_array_elements(r.board) p where (p ->> 0)::int = 0)
          and not exists (select 1 from jsonb_array_elements(r.board) p where (p ->> 0)::int = any (c_white)))) then
      v_board := r.board; v_white := r.pocketed && c_white; v_queen := 0 = any (r.pocketed);
    end if;
    if v_open and not v_white and not v_queen then v_board := private.carrom_place(v_board, array[0]); end if;
    v_open := v_queen and not v_white;
  end loop;
  if v_open or exists (select 1 from jsonb_array_elements(v_board) p where (p ->> 0)::int = any (0 || c_white)) then return null; end if;
  return 3 - greatest(0, v_n - c.par);
exception when invalid_text_representation or numeric_value_out_of_range or floating_point_exception then
  return null;
end $$;
revoke all on function private.training_stars_for(public.training_challenges, jsonb) from public, anon, authenticated;

revoke all on function private.carrom_rack(), private.carrom_init(uuid, jsonb, int), private.carrom_start(), private.carrom_rule(jsonb, int, jsonb, int[], boolean)
  from public, anon, authenticated;
revoke all on function public.carrom_shot(uuid, jsonb) from public, anon;
grant execute on function public.carrom_shot(uuid, jsonb) to authenticated;
