-- A match only starts when every player's board has loaded (0073), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/board_ready.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
create or replace function pg_temp.as_user(c uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.coins(u uuid) returns bigint language sql as $$ select coins from public.player_progress where user_id = u $$;
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); d uuid := gen_random_uuid();
  e uuid := gen_random_uuid(); f uuid := gen_random_uuid();
  v_code text; rid uuid; g public.game_rooms; ok boolean; s text; n int; begin
  insert into auth.users (id) values (a), (b), (c), (d), (e), (f);
  perform private.ensure_progress(x) from unnest(array[a, b, c, d, e, f]) x;
  update public.player_progress set coins = 1000 where user_id in (a, b, c, d, e, f);

  -- 1. Quick match: the coins go into the pot at once, but nobody can roll and no clock runs until both boards load.
  perform pg_temp.as_user(a); v_code := public.quick_match('double_six', false, 100);
  perform pg_temp.as_user(b); perform public.quick_match('double_six', false, 100);
  select * into g from public.game_rooms where code = v_code; rid := g.id;
  if g.status <> 'playing' or g.load_until is null or g.turn_deadline is not null then raise exception 'start did not wait: % % %', g.status, g.load_until, g.turn_deadline; end if;
  if pg_temp.coins(a) <> 900 or pg_temp.coins(b) <> 900 or g.pot <> 200 then raise exception 'entry not taken: % % %', pg_temp.coins(a), pg_temp.coins(b), g.pot; end if;
  perform pg_temp.as_user(a);
  ok := false; begin perform public.dice_roll(rid, null); exception when others then ok := sqlerrm like 'Wait a moment%'; end;
  if not ok then raise exception 'a roll went through before the boards loaded'; end if;
  s := public.room_loaded(rid); if s <> 'wait' then raise exception 'first board: %', s; end if;
  s := public.room_loaded(rid); if s <> 'wait' then raise exception 'same board twice: %', s; end if;
  select * into g from public.game_rooms where id = rid;
  if g.turn_deadline is not null then raise exception 'clock started with one board'; end if;
  perform pg_temp.as_user(b); s := public.room_loaded(rid); if s <> 'go' then raise exception 'second board: %', s; end if;
  select * into g from public.game_rooms where id = rid;
  if g.load_until is not null or g.turn_deadline is null then raise exception 'clock did not start: % %', g.load_until, g.turn_deadline; end if;
  if not exists (select 1 from public.room_events where room_id = rid and kind = 'go') then raise exception 'no go event'; end if;
  perform pg_temp.as_user(a); perform public.dice_roll(rid, null);
  raise notice 'board ready: quick match waits for both boards: ok';

  -- 2. Quick match where one board never loads: no game, coins back, the other goes back to searching.
  perform pg_temp.as_user(c); v_code := public.quick_match('double_six', false, 100);
  perform pg_temp.as_user(d); perform public.quick_match('double_six', false, 100);
  select id into rid from public.game_rooms where code = v_code;
  perform pg_temp.as_user(c); perform public.room_loaded(rid);
  update public.game_rooms set load_until = now() - interval '1 second' where id = rid;
  s := public.room_loaded(rid); if s <> 'cancelled' then raise exception 'slow board not cancelled: %', s; end if;
  select * into g from public.game_rooms where id = rid;
  if g.status <> 'lobby' or g.pot <> 0 then raise exception 'room not back to searching: % %', g.status, g.pot; end if;
  if pg_temp.coins(c) <> 1000 or pg_temp.coins(d) <> 1000 then raise exception 'coins not back: % %', pg_temp.coins(c), pg_temp.coins(d); end if;
  select count(*) into n from public.room_players where room_id = rid;
  if n <> 1 or not exists (select 1 from public.room_players where room_id = rid and user_id = c) then raise exception 'wrong players left: %', n; end if;
  if not exists (select 1 from public.room_events where room_id = rid and kind = 'nostart' and data -> 'users' ? d::text and (data ->> 'refund')::boolean)
    then raise exception 'no nostart event'; end if;
  -- And the next searcher is matched with c at that table.
  perform pg_temp.as_user(d);
  if public.quick_match('double_six', false, 100) <> v_code then raise exception 'searcher not found again'; end if;
  raise notice 'board ready: slow board cancels with coins back: ok';

  -- 3. Friends' coin room: a player who leaves during the wait gets their coins back, and so does everyone else.
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind, stake)
  values ('BRTST1', 'double_six', 'Friends', e, private.clean_rules('double_six', '{}'::jsonb), 2, 'casual', 100) returning id into rid;
  insert into public.room_players (room_id, user_id, name, seat) values (rid, e, 'E', 0), (rid, f, 'F', 1);
  perform pg_temp.as_user(e); perform public.room_start(rid);
  if pg_temp.coins(e) <> 900 or pg_temp.coins(f) <> 900 then raise exception 'friends room entry not taken'; end if;
  perform pg_temp.as_user(f); perform public.room_leave(rid);
  select * into g from public.game_rooms where id = rid;
  if g.status <> 'lobby' or pg_temp.coins(e) <> 1000 or pg_temp.coins(f) <> 1000 then
    raise exception 'leave during wait: % % %', g.status, pg_temp.coins(e), pg_temp.coins(f); end if;
  if exists (select 1 from public.room_players where room_id = rid and user_id = f) then raise exception 'leaver still seated'; end if;
  raise notice 'board ready: leaving during the wait refunds everyone: ok';

  -- 4. Rematch waits for the boards again.
  insert into public.room_players (room_id, user_id, name, seat) values (rid, f, 'F', 1);
  update public.room_players set staked = 0 where room_id = rid;
  update public.game_rooms set status = 'finished', stake = 0 where id = rid;
  perform pg_temp.as_user(e); perform public.room_rematch(rid);
  perform pg_temp.as_user(f); perform public.room_rematch(rid);
  select * into g from public.game_rooms where id = rid;
  if g.status <> 'playing' or g.load_until is null or g.turn_deadline is not null then raise exception 'rematch did not wait'; end if;
  perform pg_temp.as_user(e); perform public.room_loaded(rid);
  perform pg_temp.as_user(f); if public.room_loaded(rid) <> 'go' then raise exception 'rematch did not go'; end if;
  raise notice 'board ready: rematch waits too: ok';

  -- 5. The minute clock ends a wait nobody is left to end.
  update public.game_rooms set status = 'finished' where id = rid;
  update public.game_rooms set status = 'playing', round = round + 1, turn_seat = 0 where id = rid;
  update public.game_rooms set load_until = now() - interval '1 minute' where id = rid;
  perform private.tick_rooms();
  select * into g from public.game_rooms where id = rid;
  if g.status <> 'lobby' then raise exception 'tick did not end the wait: %', g.status; end if;
  raise notice 'board ready: tick ends a stuck wait: ok';
end $$;
