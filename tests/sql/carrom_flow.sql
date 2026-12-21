-- Carrom by the real rules, through the real functions: a doubles game on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/carrom_flow.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "carrom flow: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.fails(q text, what text) returns void language plpgsql as $$
begin execute q; raise exception 'FAILED (no error): %', what; exception when others then if sqlerrm like 'FAILED%' then raise; end if; end $$;
-- A shot by the player whose turn it is: the striker at x along their baseline, straight up their board, pocketing p.
create or replace function pg_temp.shot(rid uuid, p int[], extra jsonb default '{}') returns jsonb language plpgsql as $$
declare r public.game_rooms; v_side int; v_x float8 := 500; v_y float8 := 860; v_vx float8 := 0; v_vy float8 := -1500; o jsonb; v_left jsonb; v_board jsonb;
begin
  select * into r from public.game_rooms where id = rid;
  perform pg_temp.as_user(chr(97 + r.turn_seat));
  v_side := (r.state -> 'sd' ->> r.turn_seat::text)::int;
  select case v_side when 1 then 1000 - 860 when 2 then 500 when 3 then 860 else 500 end, case v_side when 1 then 500 when 2 then 1000 - 860 when 3 then 500 else 860 end,
         case v_side when 1 then 1500 when 3 then -1500 else 0 end, case v_side when 0 then -1500 when 2 then 1500 else 0 end
    into v_x, v_y, v_vx, v_vy;
  -- The rules say what stays on the board; returned pieces go in free spots around the centre.
  o := private.carrom_rule(r.state, r.turn_seat, jsonb_build_object('p', to_jsonb(p), 't', true) || extra, private.carrom_seats(rid));
  select coalesce(jsonb_agg(e), '[]') into v_board from jsonb_array_elements(r.state -> 'pos') e where (o -> 'left') @> jsonb_build_array(e -> 0);
  v_board := private.carrom_place(v_board, array(select (x #>> '{}')::int from jsonb_array_elements(o -> 'left') x where not exists
    (select 1 from jsonb_array_elements(v_board) e where (e ->> 0)::int = (x #>> '{}')::int)));
  return public.carrom_shot(rid, jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy, 'from', coalesce((r.state ->> 'f')::bigint, 0), 'p', to_jsonb(p), 't', true, 'board', v_board) || extra);
end $$;

insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || c)::uuid, c || '@x' from unnest(array['a', 'b', 'c', 'd', 'e']) c on conflict do nothing;
select pg_temp.as_user('a');
select public.room_create('carrom', 'Carrom test', '{"players": 4, "to": 25, "turns": 8}'::jsonb) as code \gset
select id as rid from public.game_rooms where code = :'code' \gset
select pg_temp.ok(max_players = 4 and rules = '{"to": 25, "timer": 20, "players": 4}', 'doubles room holds 4') from public.game_rooms where id = :'rid';
select pg_temp.fails($$ select public.room_update_rules('$$ || :'rid' || $$', '{"players": 3}') $$, '3 players is not a carrom game');
select pg_temp.as_user('b'); select public.room_join(:'code') is not null;
select pg_temp.as_user('c'); select public.room_join(:'code') is not null;
select pg_temp.as_user('a');
select pg_temp.fails($$ select public.room_start('$$ || :'rid' || $$') $$, 'carrom will not start with 3 players');
select pg_temp.as_user('d'); select public.room_join(:'code') is not null;
select pg_temp.as_user('e');
select pg_temp.fails($$ select public.room_join('$$ || :'code' || $$') $$, 'a fifth player cannot join doubles');
select pg_temp.as_user('a'); select 1 from (select public.room_start(:'rid')) x;
update public.game_rooms set load_until = null where load_until is not null; -- boards loaded (0073)
select pg_temp.ok(status = 'playing' and turn_seat = 0 and state ->> 'v' = '2' and state -> 'tm' = '{"0": 0, "1": 1, "2": 0, "3": 1}'
  and state -> 'sd' = '{"0": 0, "1": 3, "2": 2, "3": 1}' and jsonb_array_length(state -> 'pos') = 19 and (state ->> 'w')::int = 0, 'doubles game starts') from public.game_rooms where id = :'rid';

-- The break: seat 0 (white) pockets a white piece and shoots again.
select pg_temp.ok(pg_temp.shot(:'rid', '{1}') -> 'again' = 'true', 'shot gives again true');
select pg_temp.ok(turn_seat = 0 and not (state -> 'b') @> '[1]' and jsonb_array_length(state -> 'pos') = 18, 'own piece: shoot again') from public.game_rooms where id = :'rid';
-- Shots must go up the board, from the baseline, against the right board.
select pg_temp.as_user('a');
select pg_temp.fails($$ select public.carrom_shot('$$ || :'rid' || $$', '{"x": 500, "y": 860, "vx": 0, "vy": 1500, "from": $$ || (select state ->> 'f' from public.game_rooms where id = :'rid') || $$, "p": [], "t": true, "board": []}') $$, 'a backward shot is refused');
select pg_temp.fails($$ select public.carrom_shot('$$ || :'rid' || $$', '{"x": 500, "y": 700, "vx": 0, "vy": -1500, "from": $$ || (select state ->> 'f' from public.game_rooms where id = :'rid') || $$, "p": [], "t": true, "board": []}') $$, 'off the baseline is refused');
select pg_temp.fails($$ select public.carrom_shot('$$ || :'rid' || $$', '{"x": 500, "y": 860, "vx": 0, "vy": -1500, "from": 0, "p": [], "t": true, "board": []}') $$, 'an old board is refused');
select pg_temp.fails($$ select public.carrom_shot('$$ || :'rid' || $$', '{"x": 500, "y": 860, "vx": 0, "vy": -1500, "from": $$ || (select state ->> 'f' from public.game_rooms where id = :'rid') || $$, "p": [], "t": true, "board": [[0, 500, 500]]}') $$, 'a board missing pieces is refused');
select pg_temp.as_user('b');
select pg_temp.fails($$ select public.carrom_shot('$$ || :'rid' || $$', '{"x": 500, "y": 860, "vx": 0, "vy": -1500, "from": 0, "p": [], "t": true, "board": []}') $$, 'not your turn');
-- A black piece: it stays down and the turn passes to the right (seat 1, black, on side 3).
select pg_temp.ok(pg_temp.shot(:'rid', '{2}') -> 'next' = '1', 'shot gives next 1');
select pg_temp.ok(turn_seat = 1 and not (state -> 'b') @> '[2]', 'opponent piece ends the turn') from public.game_rooms where id = :'rid';
-- Seat 1 pockets the striker with a black: the black comes back, plus a penalty black? None of theirs is down except the one seat 0 sank.
select pg_temp.ok(pg_temp.shot(:'rid', '{4}', '{"sk": true}') ->> 'foul' = 'striker', 'shot gives foul striker');
select pg_temp.ok(turn_seat = 2 and (state -> 'b') @> '[4, 2]' and state -> 'due' = '[0, 0]', 'striker foul: piece back plus a penalty piece') from public.game_rooms where id = :'rid';
-- Seat 2 (white, partner of seat 0) sinks the queen with a white: covered.
select pg_temp.ok(pg_temp.shot(:'rid', '{0, 3}') ->> 'q' = 'cover', 'shot gives q cover');
select pg_temp.ok(turn_seat = 2 and (state ->> 'qc')::int = 0, 'queen covered by team 0') from public.game_rooms where id = :'rid';
-- Team 0 clears the rest of the whites: board won, 1 point per black left + 3 for the queen.
select pg_temp.ok(pg_temp.shot(:'rid', '{5, 8, 12, 13, 15, 17}') -> 'again' = 'true', 'shot gives again true');
select pg_temp.ok((select count(*) from jsonb_array_elements(state -> 'b') x where private.carrom_color((x #>> '{}')::int) = 'w') = 1, 'one white left') from public.game_rooms where id = :'rid';
select pg_temp.ok(pg_temp.shot(:'rid', '{10}') ->> 'win' = '0', 'shot gives win 0');
select pg_temp.ok(state ->> 'n' = '2' and turn_seat = 1 and state ->> 'bk' = '1' and (state ->> 'w')::int = 1 and state -> 'gp' = '[12, 0]'
  and state -> 'pos' = private.carrom_rack(), 'board 2: next breaker, 12 points to team 0') from public.game_rooms where id = :'rid';
select pg_temp.ok(array_agg(score order by seat) = '{12,0,12,0}', 'partners share the score') from public.room_players where room_id = :'rid';
select pg_temp.ok(count(*) = 2, 'board win in both partners'' results') from public.room_players, jsonb_array_elements(state -> 'results') x where room_id = :'rid' and x ? 'bw';
-- Time runs out: the turn passes.
select private.carrom_end_turn(:'rid');
select pg_temp.ok(turn_seat = 2, 'skip passes the turn') from public.game_rooms where id = :'rid';
-- Both players of team 1 leave: the game ends and team 0 wins.
select pg_temp.as_user('b'); select public.room_forfeit(:'rid');
select pg_temp.ok(status = 'playing', 'one player leaving doubles: game goes on') from public.game_rooms where id = :'rid';
select pg_temp.as_user('d'); select public.room_forfeit(:'rid');
select pg_temp.ok(status = 'finished' and state = '{}', 'a side with nobody left: game over') from public.game_rooms where id = :'rid';
-- A rematch with the two who stayed: a fresh singles game, one on each side.
select pg_temp.as_user('a'); select 1 from (select public.room_rematch(:'rid')) x;
update public.game_rooms set load_until = null where load_until is not null; -- boards loaded (0073)
select pg_temp.ok(status = 'playing' and state -> 'tm' = '{"0": 0, "2": 1}' and state -> 'sd' = '{"0": 0, "2": 2}' and state -> 'gp' = '[0, 0]', 'rematch starts a new game')
  from public.game_rooms where id = :'rid';
\echo carrom flow: ok
