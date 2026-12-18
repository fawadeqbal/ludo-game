-- 0055: Kat (کاٹ), the game the world calls Nine Men's Morris (Mill, Merels, Mühle). Run this once in the Supabase SQL
-- editor, after 0001-0054. Safe to run twice.
--
-- Two players, Light and Dark. Light moves first; the colours swap every game in the same room. The server plays every
-- move through the same rules engine as the app (js/games/kat.js; tests/kat-parity.js plays random games through both
-- and fails on any difference), so a move the rules don't allow is refused here.
--
-- The position is kept in the newest 'roll' event of the round (data.b: one character a point, '0' empty, '1' light,
-- '2' dark; data.h: [light in hand, dark in hand]; data.t: whose move, 1 or 2; data.q: moves without a capture;
-- data.n: moves made; data.k: the position key for the threefold repetition draw). No event yet means the empty board.
-- game_rooms.state is {w: the seat playing Light, draw: the seat offering a draw, d: {seat: offers made}}.
-- room_players.state.results lists each move ({f, t, x, m, fly, auto}) and score is 2 for a win, 1 for a draw
-- and 0 for a loss.
-- Rules: {v: 3|6|9|12 pieces, fly: true|false, take: protect|always|strict, dbl: 1|2, quiet: 0|30|50|100,
--         timer: 0|20|30|45|60}.
-- In rooms, quick match, ranked, coin tables, tournaments, clubs and with bots.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check check (game in ('double_six', 'snakes', 'carrom', 'kat'));
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check check (game in ('double_six', 'snakes', 'carrom', 'kat'));

alter table public.bot_config alter column games set default array['double_six', 'snakes', 'kat'];
update public.bot_config set games = array_append(games, 'kat') where id = 1 and not ('kat' = any(games));

-- ---------- rules ----------
-- Same as 0054_carrom_rules, plus Kat (checked before the shared timer, because Kat has its own move timers).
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

-- ---------- the boards (the same tables js/games/kat.js builds) ----------
-- n: points, p: pieces each, adj: the points next to each point, mills: every line of three.
create or replace function private.kat_board(p_v int)
returns jsonb language sql immutable set search_path = '' as $$
  select case p_v
    when 3 then '{"n":9,"p":3,"adj":[[1,3,4],[0,2,4],[1,4,5],[0,4,6],[0,1,2,3,5,6,7,8],[2,4,8],[3,4,7],[4,6,8],[4,5,7]],"mills":[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]}'::jsonb
    when 6 then '{"n":16,"p":6,"adj":[[1,7],[0,2,9],[1,3],[2,4,11],[3,5],[4,6,13],[5,7],[0,6,15],[9,15],[1,8,10],[9,11],[3,10,12],[11,13],[5,12,14],[13,15],[7,8,14]],"mills":[[0,1,2],[2,3,4],[4,5,6],[6,7,0],[8,9,10],[10,11,12],[12,13,14],[14,15,8]]}'::jsonb
    when 12 then '{"n":24,"p":12,"adj":[[1,7,8],[0,2,9],[1,3,10],[2,4,11],[3,5,12],[4,6,13],[5,7,14],[0,6,15],[0,9,15,16],[1,8,10,17],[2,9,11,18],[3,10,12,19],[4,11,13,20],[5,12,14,21],[6,13,15,22],[7,8,14,23],[8,17,23],[9,16,18],[10,17,19],[11,18,20],[12,19,21],[13,20,22],[14,21,23],[15,16,22]],"mills":[[0,1,2],[2,3,4],[4,5,6],[6,7,0],[8,9,10],[10,11,12],[12,13,14],[14,15,8],[16,17,18],[18,19,20],[20,21,22],[22,23,16],[0,8,16],[1,9,17],[2,10,18],[3,11,19],[4,12,20],[5,13,21],[6,14,22],[7,15,23]]}'::jsonb
    else '{"n":24,"p":9,"adj":[[1,7],[0,2,9],[1,3],[2,4,11],[3,5],[4,6,13],[5,7],[0,6,15],[9,15],[1,8,10,17],[9,11],[3,10,12,19],[11,13],[5,12,14,21],[13,15],[7,8,14,23],[17,23],[9,16,18],[17,19],[11,18,20],[19,21],[13,20,22],[21,23],[15,16,22]],"mills":[[0,1,2],[2,3,4],[4,5,6],[6,7,0],[8,9,10],[10,11,12],[12,13,14],[14,15,8],[16,17,18],[18,19,20],[20,21,22],[22,23,16],[1,9,17],[3,11,19],[5,13,21],[7,15,23]]}'::jsonb
  end;
$$;

-- What is on point i (0-based): '0', '1' or '2'.
create or replace function private.kat_at(p_b text, p_i int)
returns text language sql immutable set search_path = '' as $$ select substr(p_b, p_i + 1, 1); $$;

create or replace function private.kat_set(p_b text, p_i int, p_c text)
returns text language sql immutable set search_path = '' as $$ select overlay(p_b placing p_c from p_i + 1 for 1); $$;

create or replace function private.kat_count(p_b text, p_c text)
returns int language sql immutable set search_path = '' as $$ select length(p_b) - length(replace(p_b, p_c, '')); $$;

-- How many mills of colour c run through point i.
create or replace function private.kat_mills_at(g jsonb, p_b text, p_i int, p_c text)
returns int language sql immutable set search_path = '' as $$
  select count(*)::int from jsonb_array_elements(g -> 'mills') m
  where m @> to_jsonb(p_i)
    and substr(p_b, (m ->> 0)::int + 1, 1) = p_c and substr(p_b, (m ->> 1)::int + 1, 1) = p_c and substr(p_b, (m ->> 2)::int + 1, 1) = p_c;
$$;

-- The pieces of colour c that a mill may take now (protect: not from a mill unless all are in mills; always: any;
-- strict: never from a mill).
create or replace function private.kat_takeable(g jsonb, p_b text, p_c text, p_take text)
returns int[] language plpgsql immutable set search_path = '' as $$
declare v_all int[] := '{}'; v_free int[] := '{}'; i int;
begin
  for i in 0 .. (g ->> 'n')::int - 1 loop
    if substr(p_b, i + 1, 1) = p_c then
      v_all := v_all || i;
      if private.kat_mills_at(g, p_b, i, p_c) = 0 then v_free := v_free || i; end if;
    end if;
  end loop;
  if p_take = 'always' then return v_all; end if;
  if cardinality(v_free) > 0 or p_take = 'strict' then return v_free; end if;
  return v_all;
end;
$$;

create or replace function private.kat_flying(r jsonb, p_b text, p_h jsonb, p_c int)
returns boolean language sql immutable set search_path = '' as $$
  select (r ->> 'v')::int <> 3 and coalesce((r ->> 'fly')::boolean, false) and (p_h ->> (p_c - 1))::int = 0
    and private.kat_count(p_b, p_c::text) = 3;
$$;

-- Every legal step for the player to move in position p ({b, h, t, q, n}). f is -1 when placing. No takes yet.
create or replace function private.kat_steps(r jsonb, p jsonb)
returns table (f int, t int) language plpgsql immutable set search_path = '' as $$
declare g jsonb := private.kat_board((r ->> 'v')::int); v_b text := p ->> 'b'; v_t int := (p ->> 't')::int;
  v_c text := (p ->> 't'); v_n int := (g ->> 'n')::int; v_fly boolean; i int; j int;
begin
  if ((p -> 'h') ->> (v_t - 1))::int > 0 then
    for i in 0 .. v_n - 1 loop
      if substr(v_b, i + 1, 1) = '0' and not ((r ->> 'v')::int = 3 and (p ->> 'n')::int = 0 and i = 4) then
        f := -1; t := i; return next;
      end if;
    end loop;
    return;
  end if;
  v_fly := private.kat_flying(r, v_b, p -> 'h', v_t);
  for i in 0 .. v_n - 1 loop
    continue when substr(v_b, i + 1, 1) <> v_c;
    if v_fly then
      for j in 0 .. v_n - 1 loop
        if substr(v_b, j + 1, 1) = '0' then f := i; t := j; return next; end if;
      end loop;
    else
      for j in select (x #>> '{}')::int from jsonb_array_elements((g -> 'adj') -> i) x loop
        if substr(v_b, j + 1, 1) = '0' then f := i; t := j; return next; end if;
      end loop;
    end if;
  end loop;
end;
$$;

-- Play move mv ({f, t, x: [points taken]}) on position p. Same as E.play in js/games/kat.js.
-- The threefold repetition count comes from this round's moves when p_room is given, otherwise from p_hist
-- ({key: times seen}, for the tests). Returns {p: {b, h, t, q, n}, m: mills closed, x: pieces taken, end, win, key}.
create or replace function private.kat_play(r jsonb, p jsonb, mv jsonb, p_room uuid default null, p_round int default null,
  p_hist jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare g jsonb := private.kat_board((r ->> 'v')::int); v_n int; c int := (p ->> 't')::int; o int; v_cs text; v_os text;
  v_b text := p ->> 'b'; v_h jsonb := p -> 'h'; v_t int; v_f int; v_mills int; v_want int; v_xs int[]; v_took int[] := '{}';
  v_can int[]; k int; v_end text; v_win int := 0; v_moving boolean; v_np jsonb; v_key text; v_seen int; v_q int;
begin
  v_n := (g ->> 'n')::int; o := 3 - c; v_cs := c::text; v_os := o::text;
  begin
    v_t := (mv ->> 't')::int;
    v_f := case when mv -> 'f' is null or jsonb_typeof(mv -> 'f') = 'null' then -1 else (mv ->> 'f')::int end;
    select coalesce(array_agg((x #>> '{}')::int order by o2), '{}') into v_xs
    from jsonb_array_elements(case when jsonb_typeof(mv -> 'x') = 'array' then mv -> 'x' else '[]'::jsonb end) with ordinality y(x, o2);
  exception when others then raise exception 'Choose an empty point';
  end;
  if v_t is null or v_t < 0 or v_t >= v_n or substr(v_b, v_t + 1, 1) <> '0' then raise exception 'Choose an empty point'; end if;
  if (v_h ->> (c - 1))::int > 0 then
    if v_f <> -1 then raise exception 'Place all your pieces first'; end if;
    if (r ->> 'v')::int = 3 and (p ->> 'n')::int = 0 and v_t = 4 then raise exception 'The first piece can''t go in the middle'; end if;
    v_h := jsonb_set(v_h, array[(c - 1)::text], to_jsonb((v_h ->> (c - 1))::int - 1));
  else
    if v_f < 0 or v_f >= v_n or substr(v_b, v_f + 1, 1) <> v_cs then raise exception 'Choose one of your pieces'; end if;
    if not private.kat_flying(r, v_b, p -> 'h', c) and not ((g -> 'adj') -> v_f) @> to_jsonb(v_t) then
      raise exception 'Move along a line to the next point';
    end if;
    v_b := private.kat_set(v_b, v_f, '0');
  end if;
  v_b := private.kat_set(v_b, v_t, v_cs);
  v_mills := private.kat_mills_at(g, v_b, v_t, v_cs);
  if (r ->> 'v')::int = 3 then
    if v_mills > 0 then v_end := 'mill3'; v_win := c; end if;
  else
    v_want := case when v_mills = 0 then 0 when (r ->> 'dbl')::int = 2 then v_mills else 1 end;
    for k in 1 .. v_want loop
      v_can := private.kat_takeable(g, v_b, v_os, r ->> 'take');
      exit when cardinality(v_can) = 0;
      if v_xs[k] is null or not (v_xs[k] = any(v_can)) then
        raise exception '%', case when k > 1 then 'Choose another piece to take' else 'Choose a piece to take' end;
      end if;
      v_b := private.kat_set(v_b, v_xs[k], '0');
      v_took := v_took || v_xs[k];
    end loop;
    if cardinality(v_xs) <> cardinality(v_took) then raise exception 'That takes too many pieces'; end if;
  end if;
  v_moving := ((p -> 'h') ->> 0)::int = 0 and ((p -> 'h') ->> 1)::int = 0;
  v_q := case when cardinality(v_took) > 0 then 0 when v_moving then coalesce((p ->> 'q')::int, 0) + 1 else 0 end;
  v_np := jsonb_build_object('b', v_b, 'h', v_h, 't', o, 'q', v_q, 'n', coalesce((p ->> 'n')::int, 0) + 1);
  if (v_h ->> 0)::int = 0 and (v_h ->> 1)::int = 0 then v_key := v_b || v_os; end if;
  if v_end is null then
    if (r ->> 'v')::int <> 3 and private.kat_count(v_b, v_os) + (v_h ->> (o - 1))::int < 3 then v_end := 'two'; v_win := c;
    elsif (v_h ->> 0)::int = 0 and (v_h ->> 1)::int = 0 and position('0' in v_b) = 0 then v_end := 'full';
    elsif not exists (select 1 from private.kat_steps(r, v_np)) then v_end := 'block'; v_win := c;
    else
      if v_key is not null then
        if p_room is not null then
          select count(*) into v_seen from public.room_events e
          where e.room_id = p_room and e.round = p_round and e.kind = 'roll' and e.data ->> 'k' = v_key;
        else v_seen := coalesce((p_hist ->> v_key)::int, 0);
        end if;
      end if;
      if v_key is not null and v_seen + 1 >= 3 then v_end := 'rep';
      elsif coalesce((r ->> 'quiet')::int, 0) > 0 and v_q >= (r ->> 'quiet')::int then v_end := 'quiet';
      end if;
    end if;
  end if;
  return jsonb_build_object('p', v_np, 'm', v_mills, 'x', to_jsonb(v_took), 'end', v_end, 'win', v_win, 'key', v_key);
end;
$$;

-- The position now: the newest move of this round, or the empty board. Also the id of that move (0 for none),
-- which a move must name so that two phones can't both move on the same position.
create or replace function private.kat_pos(p_room uuid, out pos jsonb, out from_id bigint)
language plpgsql stable set search_path = '' as $$
declare r public.game_rooms; e public.room_events; g jsonb;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into e from public.room_events x where x.room_id = p_room and x.round = r.round and x.kind = 'roll' and x.data ? 'b'
  order by x.id desc limit 1;
  if found then
    pos := jsonb_build_object('b', e.data -> 'b', 'h', e.data -> 'h', 't', e.data -> 't', 'q', e.data -> 'q', 'n', e.data -> 'n');
    from_id := e.id;
  else
    g := private.kat_board(coalesce((r.rules ->> 'v')::int, 9));
    pos := jsonb_build_object('b', repeat('0', (g ->> 'n')::int), 'h', jsonb_build_array((g ->> 'p')::int, (g ->> 'p')::int), 't', 1, 'q', 0, 'n', 0);
    from_id := 0;
  end if;
end;
$$;

-- The seat playing colour c (1 Light, 2 Dark).
create or replace function private.kat_seat(p_room uuid, p_c int)
returns smallint language sql stable set search_path = '' as $$
  select case when p_c = 1 then coalesce((r.state ->> 'w')::smallint, r.turn_seat)
    else (select p.seat from public.room_players p where p.room_id = r.id and p.seat <> coalesce((r.state ->> 'w')::smallint, -1)
          order by p.seat limit 1) end
  from public.game_rooms r where r.id = p_room;
$$;

-- The game is over: the winner scores 2 and the loser 0; a draw (p_win null) is 1 each.
create or replace function private.kat_finish(p_room uuid, p_win smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  update public.room_players set score = case when p_win is null then 1 when seat = p_win then 2 else 0 end where room_id = p_room;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$$;

-- Play a move for p_uid (already checked to be on turn) and pass the turn, or end the game.
create or replace function private.kat_apply(p_room uuid, p_uid uuid, p_mv jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; pl public.room_players; s record; o jsonb; np jsonb; v_event bigint; v_data jsonb; v_win smallint;
  v_fly boolean; v_st jsonb; v_next smallint;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into pl from public.room_players where room_id = p_room and user_id = p_uid;
  select * into s from private.kat_pos(p_room);
  v_fly := (((s.pos -> 'h') ->> ((s.pos ->> 't')::int - 1))::int = 0)
    and private.kat_flying(r.rules, s.pos ->> 'b', s.pos -> 'h', (s.pos ->> 't')::int);
  o := private.kat_play(r.rules, s.pos, p_mv, p_room, r.round);
  np := o -> 'p';
  v_win := case when (o ->> 'win')::int > 0 then private.kat_seat(p_room, (o ->> 'win')::int) end;
  v_data := np || jsonb_build_object('w', coalesce((r.state ->> 'w')::int, r.turn_seat),
    'mv', jsonb_build_object('f', coalesce((p_mv ->> 'f')::int, -1), 't', (p_mv ->> 't')::int, 'x', o -> 'x'),
    'm', o -> 'm', 'end', o -> 'end', 'win', (o ->> 'win')::int, 'k', o -> 'key', 'fly', v_fly,
    'name', pl.name, 'auto', p_auto, 'score', pl.score);
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}',
    coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('f', coalesce((p_mv ->> 'f')::int, -1),
      't', (p_mv ->> 't')::int, 'x', o -> 'x', 'm', o -> 'm', 'fly', v_fly, 'auto', p_auto)))
  where room_id = p_room and user_id = p_uid;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, pl.seat, r.round, 'roll', v_data)
  returning id into v_event;
  if o ->> 'end' is not null then
    perform private.kat_finish(p_room, v_win);
  else
    -- A move answers the other player's draw offer with a no. The offer of the player who moved stays.
    v_st := r.state;
    if v_st ? 'draw' and (v_st ->> 'draw')::smallint <> pl.seat then v_st := v_st - 'draw'; end if;
    v_next := private.kat_seat(p_room, (np ->> 't')::int);
    update public.game_rooms set turn_seat = v_next, state = v_st, updated_at = now() where id = p_room;
  end if;
  return v_data || jsonb_build_object('id', v_event, 'seat', pl.seat, 'user_id', p_uid);
end;
$$;

-- A move for a player whose time ran out, or for a bot: close a mill when it can, else block one of theirs, else any
-- move; it takes pieces that are one step from a mill first.
create or replace function private.kat_auto(p_room uuid, p_uid uuid, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; g jsonb; s record; v_c int; v_o text; v_cs text; st record; v_b text; v_best int := -1;
  v_score int; v_f int; v_t int; v_xs int[] := '{}'; v_can int[]; v_want int; v_mills int; k int; i int; v_pick int; v_ps int;
  m jsonb; a int; z int; e int; v_blk text;
begin
  select * into r from public.game_rooms where id = p_room;
  g := private.kat_board((r.rules ->> 'v')::int);
  select * into s from private.kat_pos(p_room);
  v_c := (s.pos ->> 't')::int; v_cs := v_c::text; v_o := (3 - v_c)::text;
  -- Points where the other player has two in a line and the third is empty.
  v_blk := '';
  for m in select * from jsonb_array_elements(g -> 'mills') loop
    a := 0; z := 0; e := -1;
    for i in 0 .. 2 loop
      if substr(s.pos ->> 'b', (m ->> i)::int + 1, 1) = v_o then z := z + 1;
      elsif substr(s.pos ->> 'b', (m ->> i)::int + 1, 1) = '0' then e := (m ->> i)::int;
      end if;
    end loop;
    if z = 2 and e >= 0 then v_blk := v_blk || ',' || e || ','; end if;
  end loop;
  for st in select * from private.kat_steps(r.rules, s.pos) loop
    v_b := s.pos ->> 'b';
    if st.f >= 0 then v_b := private.kat_set(v_b, st.f, '0'); end if;
    v_b := private.kat_set(v_b, st.t, v_cs);
    v_score := (random() * 10)::int
      + 100 * private.kat_mills_at(g, v_b, st.t, v_cs)
      + case when position(',' || st.t || ',' in v_blk) > 0 then 50 else 0 end;
    if v_score > v_best then v_best := v_score; v_f := st.f; v_t := st.t; end if;
  end loop;
  if v_t is null then return null; end if;
  v_b := s.pos ->> 'b';
  if v_f >= 0 then v_b := private.kat_set(v_b, v_f, '0'); end if;
  v_b := private.kat_set(v_b, v_t, v_cs);
  if (r.rules ->> 'v')::int <> 3 then
    v_mills := private.kat_mills_at(g, v_b, v_t, v_cs);
    v_want := case when v_mills = 0 then 0 when (r.rules ->> 'dbl')::int = 2 then v_mills else 1 end;
    for k in 1 .. v_want loop
      v_can := private.kat_takeable(g, v_b, v_o, r.rules ->> 'take');
      exit when cardinality(v_can) = 0;
      v_pick := null; v_best := -1;
      foreach i in array v_can loop
        -- Prefer a piece that sits in a line with another of theirs and an empty point.
        v_ps := (random() * 5)::int;
        for m in select * from jsonb_array_elements(g -> 'mills') x where x @> to_jsonb(i) loop
          a := 0; e := 0;
          for z in 0 .. 2 loop
            if substr(v_b, (m ->> z)::int + 1, 1) = v_o then a := a + 1; elsif substr(v_b, (m ->> z)::int + 1, 1) = '0' then e := e + 1; end if;
          end loop;
          if a = 2 and e = 1 then v_ps := v_ps + 20; end if;
        end loop;
        if v_ps > v_best then v_best := v_ps; v_pick := i; end if;
      end loop;
      v_b := private.kat_set(v_b, v_pick, '0');
      v_xs := v_xs || v_pick;
    end loop;
  end if;
  return private.kat_apply(p_room, p_uid, jsonb_build_object('f', v_f, 't', v_t, 'x', to_jsonb(v_xs)), p_auto);
end;
$$;

-- ---------- moves, draws and resigning ----------
-- One move. p_move: {f: from (-1 or missing when placing), t: to, x: [points taken], from: the id of the move it follows}.
create or replace function public.kat_move(p_room uuid, p_move jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; s record;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'kat' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  select * into s from private.kat_pos(p_room);
  if p_move ? 'from' and coalesce((p_move ->> 'from')::bigint, 0) <> s.from_id then raise exception 'The board changed. Try again'; end if;
  return private.kat_apply(p_room, v_uid, p_move, false);
end;
$$;

-- p_act: offer (after 10 moves, up to 3 times a game), accept or decline (the other player's offer).
create or replace function public.kat_draw(p_room uuid, p_act text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; s record; v_made int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'kat' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found or p.forfeit then raise exception 'You are not in this room'; end if;
  if p_act = 'offer' then
    if r.state ? 'draw' then raise exception 'A draw is already offered'; end if;
    select * into s from private.kat_pos(p_room);
    if (s.pos ->> 'n')::int < 10 then raise exception 'You can offer a draw after 10 moves'; end if;
    v_made := coalesce(((r.state -> 'd') ->> p.seat::text)::int, 0);
    if v_made >= 3 then raise exception 'You''ve offered a draw 3 times this game'; end if;
    update public.game_rooms set updated_at = now(),
      state = r.state || jsonb_build_object('draw', p.seat, 'd', coalesce(r.state -> 'd', '{}'::jsonb) || jsonb_build_object(p.seat::text, v_made + 1))
    where id = p_room;
    insert into public.room_events (room_id, user_id, seat, round, kind, data)
    values (p_room, v_uid, p.seat, r.round, 'draw', jsonb_build_object('act', 'offer', 'name', p.name));
  elsif p_act in ('accept', 'decline') then
    if not (r.state ? 'draw') or (r.state ->> 'draw')::smallint = p.seat then raise exception 'There''s no draw offer to answer'; end if;
    insert into public.room_events (room_id, user_id, seat, round, kind, data)
    values (p_room, v_uid, p.seat, r.round, 'draw', jsonb_build_object('act', p_act, 'name', p.name));
    if p_act = 'accept' then
      insert into public.room_events (room_id, round, kind, data)
      values (p_room, r.round, 'roll', (select pos from private.kat_pos(p_room))
        || jsonb_build_object('w', r.state -> 'w', 'end', 'agree', 'win', 0, 'mv', null, 'name', p.name, 'auto', false));
      perform private.kat_finish(p_room, null);
    else
      update public.game_rooms set state = r.state - 'draw', updated_at = now() where id = p_room;
    end if;
  else raise exception 'Unknown answer';
  end if;
end;
$$;

-- Give up: the other player wins.
create or replace function public.kat_resign(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; v_win smallint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'kat' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found or p.forfeit then raise exception 'You are not in this room'; end if;
  select seat into v_win from public.room_players where room_id = p_room and seat <> p.seat order by seat limit 1;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'roll', (select pos from private.kat_pos(p_room))
    || jsonb_build_object('w', r.state -> 'w', 'end', 'resign', 'win', case when private.kat_seat(p_room, 1) = v_win then 1 else 2 end,
       'mv', null, 'name', p.name, 'auto', false));
  perform private.kat_finish(p_room, v_win);
end;
$$;

-- ---------- starting a game ----------
-- Two players exactly. Light moves first, and the colours swap every game in the room.
create or replace function private.kat_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int; v_lo smallint; v_hi smallint;
begin
  if new.game <> 'kat' then return new; end if;
  if new.max_players > 2 then new.max_players := 2; end if;
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select count(*), min(seat), max(seat) into v_n, v_lo, v_hi from public.room_players where room_id = new.id;
    if v_n <> 2 then raise exception 'Kat needs two players'; end if;
    new.turn_seat := case when new.round % 2 = 1 then v_lo else v_hi end;
    new.state := jsonb_build_object('w', new.turn_seat);
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_kat on public.game_rooms;
create trigger game_rooms_kat before insert or update on public.game_rooms
  for each row execute function private.kat_room();

-- ---------- the shared turn functions, with Kat added ----------
-- Same as 0028, plus Kat: skipping a turn plays a move for them (a turn can't be passed in Kat).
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

-- Same as 0028, plus Kat: when time runs out a move is played for them, and bots move.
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
  if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, true); end if;
  if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, true); end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$$;

-- ---------- quick match, ranked and clubs ----------
-- Same as 0019, plus Kat.
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake int default 0)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake int := coalesce(p_stake, 0);
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat') then raise exception 'Unknown game'; end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if v_stake not in (0, 25, 50, 100, 250, 500) then raise exception 'Pick 0, 25, 50, 100, 250 or 500 coins'; end if;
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
          v_uid, private.clean_rules(p_game, '{}'::jsonb), 2, v_kind, v_stake)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$$;

-- Same as 0016, plus Kat.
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
  if p_game not in ('double_six', 'snakes', 'kat') then raise exception 'Unknown game'; end if;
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

-- ---------- privileges ----------
revoke all on function private.kat_board(int), private.kat_at(text, int), private.kat_set(text, int, text), private.kat_count(text, text),
  private.kat_mills_at(jsonb, text, int, text), private.kat_takeable(jsonb, text, text, text), private.kat_flying(jsonb, text, jsonb, int),
  private.kat_steps(jsonb, jsonb), private.kat_play(jsonb, jsonb, jsonb, uuid, int, jsonb), private.kat_pos(uuid), private.kat_seat(uuid, int),
  private.kat_finish(uuid, smallint), private.kat_apply(uuid, uuid, jsonb, boolean), private.kat_auto(uuid, uuid, boolean),
  private.kat_room(), private.advance_turn(uuid), private.auto_roll(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.kat_move(uuid, jsonb), public.kat_draw(uuid, text), public.kat_resign(uuid),
  public.quick_match(text, boolean, int), public.club_challenge(uuid, text, text, jsonb) from public, anon;
grant execute on function public.kat_move(uuid, jsonb), public.kat_draw(uuid, text), public.kat_resign(uuid),
  public.quick_match(text, boolean, int), public.club_challenge(uuid, text, text, jsonb) to authenticated;
