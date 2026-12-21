-- Snakes and ladders on Easy, Medium and Hard boards, through the real functions on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/snakes_levels.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "snakes levels: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000001' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.fails(q text, what text) returns void language plpgsql as $$
begin execute q; raise exception 'FAILED (no error): %', what; exception when others then if sqlerrm like 'FAILED%' then raise; end if; end $$;

-- The boards: same ladders everywhere, fewer snakes on the easier boards.
select pg_temp.ok(private.snakes_jump(99, 'hard') = 54 and private.snakes_jump(99, 'medium') = 99 and private.snakes_jump(99, 'easy') = 99, '99 bites on hard only');
select pg_temp.ok(private.snakes_jump(87, 'medium') = 24 and private.snakes_jump(87, 'easy') = 87, '87 bites on medium, not easy');
select pg_temp.ok(private.snakes_jump(95, 'easy') = 72 and private.snakes_jump(95, 'medium') = 95, '95 bites on easy, not medium');
select pg_temp.ok(bool_and(private.snakes_jump(s, l) = private.snakes_jump(s)), 'hard is the old board')
  from generate_series(1, 100) s, (values ('hard')) v(l);
select pg_temp.ok(bool_and(private.snakes_jump(s, l) = private.snakes_jump(s)), 'ladders the same on every board')
  from (values (2), (8), (20), (32), (41), (74), (82)) a(s), (values ('easy'), ('medium'), ('hard')) v(l);
select pg_temp.ok(count(*) filter (where private.snakes_jump(s, 'easy') < s) = 3 and count(*) filter (where private.snakes_jump(s, 'medium') < s) = 5
  and count(*) filter (where private.snakes_jump(s, 'hard') < s) = 8, '3, 5 and 8 snakes') from generate_series(1, 100) s;

-- Rules: no board means hard; anything else is refused.
select pg_temp.ok(private.clean_rules('snakes', '{}') ->> 'level' = 'hard', 'old rooms play hard');
select pg_temp.ok(private.clean_rules('snakes', '{"level": "easy"}') ->> 'level' = 'easy', 'easy kept');
select pg_temp.fails($$ select private.clean_rules('snakes', '{"level": "silly"}') $$, 'unknown board refused');
select pg_temp.ok(not (private.clean_rules('double_six', '{"level": "easy"}') ? 'level'), 'other games ignore the board');

insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000001' || c)::uuid, c || '@s' from unnest(array['a', 'b', 'c', 'd']) c on conflict do nothing;

-- A room on the easy board: every roll moves by the easy board.
select pg_temp.as_user('a');
select public.room_create('snakes', 'Easy test', '{"level": "easy"}'::jsonb) as code \gset
select id as rid from public.game_rooms where code = :'code' \gset
select pg_temp.ok(rules ->> 'level' = 'easy', 'room keeps easy') from public.game_rooms where id = :'rid';
select public.room_update_rules(:'rid', '{"level": "medium"}');
select pg_temp.ok(rules ->> 'level' = 'medium', 'host changes the board in the lobby') from public.game_rooms where id = :'rid';
select public.room_update_rules(:'rid', '{"level": "easy"}');
select pg_temp.as_user('b'); select public.room_join(:'code') is not null;
select pg_temp.as_user('a'); select 1 from (select public.room_start(:'rid')) x;
update public.game_rooms set load_until = null where load_until is not null; -- boards loaded (0073)
do $$
declare v_rid uuid := (select id from public.game_rooms where name = 'Easy test'); r public.game_rooms; o jsonb; n int := 0;
begin
  loop
    select * into r from public.game_rooms where id = v_rid;
    exit when r.status <> 'playing' or n > 2000;
    o := private.snakes_roll_for(v_rid, (select user_id from public.room_players where room_id = v_rid and seat = r.turn_seat), false);
    if (o ->> 'to')::int <> private.snakes_jump((o ->> 'land')::int, 'easy') then raise exception 'FAILED: roll % not on the easy board', o; end if;
    if (o ->> 'land')::int in (49, 62, 64, 87, 99) and o ->> 'via' = 'snake' then raise exception 'FAILED: a hard-only snake bit on easy'; end if;
    n := n + 1;
  end loop;
  if r.status <> 'finished' then raise exception 'FAILED: easy game never finished'; end if;
end $$;

-- Quick match: players only meet on the same board.
select pg_temp.as_user('a'); select public.quick_match('snakes', false, 0, 'easy') as qa \gset
select pg_temp.ok(rules ->> 'level' = 'easy', 'quick room on easy') from public.game_rooms where code = :'qa';
select pg_temp.as_user('b'); select public.quick_match('snakes', false, 0, 'hard') as qb \gset
select pg_temp.ok(:'qa' <> :'qb', 'hard player not put in the easy room');
select pg_temp.as_user('c'); select public.quick_match('snakes', false, 0, 'easy') as qc \gset
select pg_temp.ok(:'qa' = :'qc', 'two easy players meet');
select pg_temp.ok(status = 'playing', 'easy match starts') from public.game_rooms where code = :'qa';
select pg_temp.as_user('d'); select public.quick_match('snakes', false, 0) as qd \gset
select pg_temp.ok(:'qb' = :'qd', 'an older app (no board) meets hard players');
select pg_temp.fails($$ select public.quick_match('snakes', false, 0, 'silly') $$, 'unknown board refused in quick match');
select 'snakes levels: ok';
