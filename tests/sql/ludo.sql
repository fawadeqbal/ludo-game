-- Ludo online (0083), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/ludo.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "ludo: ok". The rules themselves are checked against the
-- app's engine by the contract tests of game-night-app.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000083' || c)::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
-- A room of p_who, started and with every board ready.
create or replace function pg_temp.room(p_who text[], p_rules jsonb, p_stake int default 0) returns uuid language plpgsql as $$
declare v_code text; v_id uuid; c text;
begin
  perform pg_temp.as_user(p_who[1]);
  v_code := public.room_create('ludo', 'Ludo', p_rules);
  select id into v_id from public.game_rooms where code = v_code;
  if p_stake > 0 then perform public.room_set_stake(v_id, p_stake); end if;
  foreach c in array p_who[2:] loop perform pg_temp.as_user(c); perform public.room_join(v_code, array['ludo']); end loop;
  perform pg_temp.as_user(p_who[1]); perform public.room_start(v_id);
  foreach c in array p_who loop perform pg_temp.as_user(c); perform public.room_loaded(v_id); end loop;
  return v_id;
end $$;
create or replace function pg_temp.put(p_room uuid, c text, p_pos jsonb) returns void language sql as $$
  update public.room_players set state = state || jsonb_build_object('pos', p_pos) where room_id = p_room and user_id = pg_temp.id(c) $$;
create or replace function pg_temp.turn(p_room uuid, c text, p_die int) returns void language sql as $$
  update public.game_rooms g set turn_seat = p.seat, state = jsonb_build_object('by', p.seat, 'die', p_die)
  from public.room_players p where g.id = p_room and p.room_id = g.id and p.user_id = pg_temp.id(c) $$;
create or replace function pg_temp.play_out(p_room uuid) returns int language plpgsql as $$
declare n int := 0; v_code text; v_missed int;
begin
  while (select status = 'playing' from public.game_rooms where id = p_room) loop
    n := n + 1; perform pg_temp.ok(n < 5000, 'the game ends');
    perform private.auto_roll(p_room, true);
  end loop;
  return n;
end $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@ludo' from unnest(array['a', 'b', 'c', 'd']) c on conflict do nothing;

do $$
declare v_id uuid; v jsonb; v_code text; v_c2 text; r public.game_rooms; g public.game_results; c text; n int; i int;
begin
  foreach c in array array['a', 'b', 'c', 'd'] loop perform pg_temp.as_user(c); perform private.ensure_progress(auth.uid()); end loop;
  update public.player_progress set coins = 1000 where user_id in (select pg_temp.id(x) from unnest(array['a', 'b', 'c', 'd']) x);

  -- Copies that don't know Ludo see none of it.
  v := public.app_config();
  perform pg_temp.ok(not v -> 'games' ? 'ludo' and v -> 'games' ? 'kat', 'games is as before');
  perform pg_temp.ok((v #>> '{newGames,ludo,modes,room}')::boolean and not v -> 'newGames' ? 'kat', 'Ludo is a new game');
  perform pg_temp.as_user('a');
  v_code := public.room_create('ludo', 'Mine', '{}');
  select * into r from public.game_rooms where code = v_code;
  perform pg_temp.ok(r.max_players = 4 and r.rules = '{"teams": false, "pieces": 4, "timer": 15}', 'a new room: ' || r.rules::text);
  perform public.room_set_public(r.id, true);
  perform pg_temp.ok((select count(*) = 0 from public.my_rooms() where code = v_code), 'not in my rooms of the web app');
  perform pg_temp.ok((select count(*) = 1 from public.my_rooms(null, 20, array['kat', 'ludo']) where code = v_code), 'in my rooms of the app');
  perform pg_temp.as_user('b');
  perform pg_temp.ok((select count(*) = 0 from public.public_rooms() where code = v_code), 'not in the open rooms of the web app');
  perform pg_temp.ok((select count(*) = 1 from public.public_rooms(null, 50, array['ludo']) where code = v_code), 'in the open rooms of the app');
  perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L)', v_code)) like '%newest Game Night app%', 'the web app can''t join');
  perform public.room_join(v_code, array['ludo']);

  -- Teams need four, and have places to choose.
  perform pg_temp.as_user('a');
  perform public.room_update_rules(r.id, '{"teams": true, "pieces": 2}');
  perform pg_temp.ok(pg_temp.err(format('select public.room_start(%L)', r.id)) = 'Two teams need 4 players', 'no teams of two people');
  perform public.room_take_seat(r.id, 2, pg_temp.id('b'));
  perform pg_temp.ok((select seat = 2 from public.room_players where room_id = r.id and user_id = pg_temp.id('b')), 'b is a''s partner');
  perform pg_temp.as_user('c'); perform public.room_join(v_code, array['ludo']);
  perform pg_temp.ok((select seat = 1 from public.room_players where room_id = r.id and user_id = auth.uid()), 'c gets the free place');
  perform pg_temp.as_user('a'); perform public.room_close(r.id);

  -- Whose turn it is, and what order.
  v_id := pg_temp.room(array['a', 'b'], '{"timer": 0}');
  perform pg_temp.ok((select array_agg((state ->> 'corner')::int order by seat) = array[0, 2] from public.room_players where room_id = v_id), 'two sit across');
  perform pg_temp.as_user('b');
  perform pg_temp.ok(pg_temp.err(format('select public.ludo_roll(%L)', v_id)) = 'It is not your turn', 'b waits');
  perform pg_temp.as_user('a');
  perform pg_temp.ok(pg_temp.err(format('select public.ludo_pick(%L, 0)', v_id)) = 'Roll the die first', 'first the die');
  -- A capture: a goes from 10 to 14 (square 14); b's piece there has step 40 (corner 2: 26 + 40 = 66, 14).
  perform pg_temp.put(v_id, 'a', '[10, -1, -1, 3]'); perform pg_temp.put(v_id, 'b', '[40, 40, 5, -1]'); perform pg_temp.turn(v_id, 'a', 4);
  perform pg_temp.ok(pg_temp.err(format('select public.ludo_roll(%L)', v_id)) = 'Choose a piece first', 'one roll');
  perform pg_temp.ok(pg_temp.err(format('select public.ludo_pick(%L, 1)', v_id)) = 'That piece can''t go', 'not out without a six');
  perform pg_temp.ok(pg_temp.err(format('select public.ludo_pick(%L, 0, 0)', v_id)) = 'none', 'nothing newer to see');
  select data into v from public.room_events where room_id = v_id and kind = 'roll' order by id desc limit 1;
  perform pg_temp.ok(v -> 'cut' = '[[1, 0, 40], [1, 1, 40]]' and (v ->> 'again')::boolean, 'both are sent back: ' || v::text);
  perform pg_temp.ok((select state -> 'pos' = '[-1, -1, 5, -1]' and state #>> '{results,0,lost}' = '2' from public.room_players where room_id = v_id and seat = 1), 'to the yard');
  perform pg_temp.ok(not exists (select 1 from public.dice_tally t where t.game = 'ludo'), 'a pick is no throw');
  perform pg_temp.ok(pg_temp.err(format('select public.ludo_roll(%L, 0)', v_id)) = 'Wait for the last roll to land', 'not on an old board');
  perform public.ludo_roll(v_id);
  perform pg_temp.ok((select sum(t.n) = 1 from public.dice_tally t where game = 'ludo'), 'a throw is counted');
  -- One on one, leaving loses.
  perform pg_temp.as_user('a'); perform public.room_forfeit(v_id);
  perform pg_temp.ok((select status = 'finished' from public.game_rooms where id = v_id)
    and (select winner_names = array_agg(name) from public.game_results x join public.room_players p on p.room_id = x.room_id and p.user_id = pg_temp.id('b')
         where x.room_id = v_id group by x.winner_names), 'b wins when a leaves');
  -- The first turn goes round.
  perform public.room_rematch(v_id); perform pg_temp.as_user('b'); perform public.room_rematch(v_id);
  perform pg_temp.ok((select turn_seat = 1 and state = '{"by": 1}' from public.game_rooms where id = v_id), 'b starts the second game');
  perform public.room_leave(v_id);

  -- Teams for coins: the winners share the pot, and a player whose pieces are home moves their partner's.
  v_id := pg_temp.room(array['a', 'b', 'c', 'd'], '{"teams": true, "pieces": 2}', 100);
  perform pg_temp.put(v_id, 'a', '[56, 56]'); perform pg_temp.put(v_id, 'c', '[56, 53]'); perform pg_temp.turn(v_id, 'a', 3);
  perform pg_temp.as_user('a'); v := public.ludo_pick(v_id, 1);
  perform pg_temp.ok((v ->> 'of')::int = 2 and (v ->> 'won')::boolean, 'a brings c home: ' || v::text);
  perform pg_temp.ok((select array_agg(state ->> 'place' order by seat) = array['1', '2', '1', '2'] and array_agg(score order by seat) = array[4, 0, 4, 0]
    from public.room_players where room_id = v_id), 'places and scores');
  perform pg_temp.ok((select array_agg(l.coins) = array[200, 200]::bigint[] from public.wallet_log l join public.game_rooms x on l.why = 'pot:' || x.code where x.id = v_id), 'they share 400');
  perform pg_temp.ok((select cardinality(winner_names) = 2 and moves is not null from public.game_results where room_id = v_id), 'both are the winners');

  -- A partner leaves: the other plays on, and wins alone when the other team has gone.
  v_id := pg_temp.room(array['a', 'b', 'c', 'd'], '{"teams": true, "pieces": 2}');
  perform pg_temp.put(v_id, 'a', '[56, 3]');
  perform pg_temp.turn(v_id, 'c', 5);
  perform pg_temp.as_user('c'); perform public.room_leave(v_id);
  perform pg_temp.ok((select status = 'playing' and turn_seat = 3 and state = '{"by": 3}' from public.game_rooms where id = v_id), 'd is next, with nothing rolled');
  perform pg_temp.ok((select score = 3 from public.room_players where room_id = v_id and seat = 0), 'c''s pieces don''t have to come any more');
  perform pg_temp.as_user('b'); perform public.room_leave(v_id);
  perform pg_temp.ok((select status = 'playing' and turn_seat = 3 from public.game_rooms where id = v_id), 'still two sides');
  perform pg_temp.as_user('a'); perform public.room_leave(v_id);
  perform pg_temp.ok((select status = 'finished' from public.game_rooms where id = v_id), 'one on one it ends');
  -- The other way round: both of one team leave.
  v_id := pg_temp.room(array['a', 'b', 'c', 'd'], '{"teams": true, "pieces": 2}');
  perform pg_temp.as_user('b'); perform public.room_leave(v_id); perform pg_temp.as_user('d'); perform public.room_leave(v_id);
  perform pg_temp.ok((select status = 'finished' and state = '{"win": 0}' from public.game_rooms where id = v_id)
    and (select array_agg(state ->> 'place') = array['1', '1'] from public.room_players where room_id = v_id), 'a and c have won');

  -- Whoever is away: the server rolls and chooses for them, down to the end.
  foreach n in array array[2, 3, 4] loop
    v_id := pg_temp.room((array['a', 'b', 'c', 'd'])[1:n], jsonb_build_object('teams', n = 4));
    perform pg_temp.play_out(v_id);
    select * into g from public.game_results where room_id = v_id;
    perform pg_temp.ok(jsonb_array_length(g.players) = n and cardinality(g.winner_names) = case n when 4 then 2 else 1 end, n || ' players, played out');
    perform pg_temp.ok((select max(score) from public.room_players where room_id = v_id) = case n when 4 then 8 else 4 end, 'all home');
  end loop;
  -- After a roll for someone who is away their piece goes soon.
  v_id := pg_temp.room(array['a', 'b'], '{}');
  perform pg_temp.put(v_id, 'a', '[0, 0, 0, 0]');
  update public.game_rooms set turn_deadline = now() - interval '1 second' where id = v_id;
  perform private.auto_roll(v_id, false);
  perform pg_temp.ok((select state ? 'die' and turn_deadline <= now() + interval '3 seconds' from public.game_rooms where id = v_id), 'their piece goes in 3 seconds');
  perform pg_temp.as_user('b'); perform public.room_leave(v_id);

  -- Quick match for coins: two players, never in teams.
  perform pg_temp.as_user('a'); v_code := public.quick_match('ludo', false, 100);
  perform pg_temp.as_user('b'); v_c2 := public.quick_match('ludo', false, 100);
  select * into r from public.game_rooms where code = v_code;
  perform pg_temp.ok(v_code = v_c2 and r.status = 'playing' and r.max_players = 2 and r.rules ->> 'teams' = 'false' and r.pot = 200, 'two strangers play');
  perform pg_temp.ok(pg_temp.err('select public.tournament_new(''Cup'', ''ludo'', ''{}'', 4, ''knockout'')') like 'Tournaments of Ludo are only in the newest%', 'an older app makes no tournament of it');

  -- With a bot.
  if (select count(*) > 0 from public.bot_settings where active) then
    update public.bot_config set enabled = true;
    perform pg_temp.as_user('c'); v_code := public.room_create('ludo', 'Bots', '{}'); select id into v_id from public.game_rooms where code = v_code;
    perform public.room_add_bot(v_id); perform public.room_start(v_id); perform public.room_loaded(v_id);
    perform pg_temp.play_out(v_id);
  end if;
end $$;
select 'ludo: ok';
