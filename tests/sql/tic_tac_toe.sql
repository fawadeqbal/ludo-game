-- Tic tac toe online (0094), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/tic_tac_toe.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "tic tac toe: ok". Whole games are checked against the
-- app's engine by the contract tests of game-night-app.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000094' || c)::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.loaded(p_room uuid, p_who text[]) returns void language plpgsql as $$
declare c text;
begin foreach c in array p_who loop perform pg_temp.as_user(c); perform public.room_loaded(p_room); end loop; end $$;
create or replace function pg_temp.room(p_rules jsonb default '{"timer": 0}') returns uuid language plpgsql as $$
declare v_code text; v_id uuid;
begin
  perform pg_temp.as_user('a');
  v_code := public.room_create('tic_tac_toe', 'Tic', p_rules);
  select id into v_id from public.game_rooms where code = v_code;
  perform pg_temp.as_user('b'); perform public.room_join(v_code, array['tic_tac_toe']);
  perform pg_temp.as_user('a'); perform public.room_start(v_id);
  perform pg_temp.loaded(v_id, array['a', 'b']);
  return v_id;
end $$;
-- Whoever is on turn marks each of the cells in order.
create or replace function pg_temp.play(p_room uuid, p_cells int[]) returns jsonb language plpgsql as $$
declare i int; v jsonb; c text;
begin
  foreach i in array p_cells loop
    select case when p.user_id = pg_temp.id('a') then 'a' else 'b' end into c
    from public.room_players p join public.game_rooms g on g.id = p.room_id and g.turn_seat = p.seat where g.id = p_room;
    perform pg_temp.as_user(c); v := public.tic_tac_toe_mark(p_room, i);
  end loop;
  return v;
end $$;
-- What a and b have.
create or replace function pg_temp.both() returns bigint[] language sql as $$
  select array[(select coins from public.player_progress where user_id = pg_temp.id('a')), (select coins from public.player_progress where user_id = pg_temp.id('b'))]::bigint[] $$;
-- A game of a, who has X, and b: a quick match at the table of p_table, or a room for p_stake when there is none.
create or replace function pg_temp.match(p_table bigint, p_stake bigint default null) returns uuid language plpgsql as $$
declare v_code text; v_id uuid;
begin
  perform pg_temp.as_user('a');
  if p_stake is null then
    v_code := public.quick_match('tic_tac_toe', false, p_table);
    perform pg_temp.as_user('b'); perform public.quick_match('tic_tac_toe', false, p_table);
  else
    v_code := public.room_create('tic_tac_toe', 'Tic', '{"timer": 0}');
    select id into v_id from public.game_rooms where code = v_code;
    if p_stake > 0 then perform public.room_set_stake(v_id, p_stake); end if;
    perform pg_temp.as_user('b'); perform public.room_join(v_code, array['tic_tac_toe']);
    perform pg_temp.as_user('a'); perform public.room_start(v_id);
  end if;
  select id into v_id from public.game_rooms where code = v_code;
  perform pg_temp.loaded(v_id, array['a', 'b']);
  return v_id;
end $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@ttt' from unnest(array['a', 'b', 'c']) c on conflict do nothing;

do $$
declare v_id uuid; v jsonb; v_code text; r public.game_rooms; g public.game_results; c text; i int; n int; v_coins bigint; v_bot uuid;
begin
  foreach c in array array['a', 'b', 'c'] loop perform pg_temp.as_user(c); perform private.ensure_progress(auth.uid()); end loop;
  update public.player_progress set coins = 1000, boost_games = 3 where user_id in (pg_temp.id('a'), pg_temp.id('b'));

  -- Copies that don't know the game see none of it.
  v := public.app_config();
  perform pg_temp.ok(not v -> 'games' ? 'tic_tac_toe' and v -> 'newGames' ? 'tic_tac_toe' and v -> 'newGames' ? 'ludo', 'a new game');
  perform pg_temp.ok(v #> '{newGames,tic_tac_toe,free}' = v #> '{newGames,ludo,free}' and v #> '{newGames,tic_tac_toe,tables}' = v #> '{newGames,ludo,tables}'
    and jsonb_array_length(v #> '{newGames,tic_tac_toe,tables}') > 5
    and not (v #>> '{newGames,tic_tac_toe,modes,tournament}')::boolean, 'the same coin tables as Ludo');
  perform pg_temp.as_user('a');
  v_code := public.room_create('tic_tac_toe', 'Mine', '{"level": "hard"}');
  select * into r from public.game_rooms where code = v_code;
  perform pg_temp.ok(r.max_players = 2 and r.rules = '{"timer": 15}', 'a new room: ' || r.rules::text);
  perform pg_temp.ok(pg_temp.err(format('select public.room_start(%L)', r.id)) = 'Tic tac toe needs two players', 'two to start');
  perform pg_temp.ok(pg_temp.err(format('select public.room_set_stake(%L, 51)', r.id)) = 'This table is closed. Pick another one', 'only the coin tables');
  perform public.room_set_public(r.id, true);
  perform pg_temp.as_user('b');
  perform pg_temp.ok((select count(*) = 0 from public.public_rooms() where code = v_code), 'not in the open rooms of the web app');
  perform pg_temp.ok((select count(*) = 1 from public.public_rooms(null, 50, array['tic_tac_toe']) where code = v_code), 'in those of the app');
  perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L, %L)', v_code, '{kat,ludo}'))
    like 'This room plays Tic tac toe, which is only in the newest Game Night app%', 'an older app can''t join');
  perform public.room_join(v_code, array['tic_tac_toe']);
  perform pg_temp.as_user('c');
  perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L, %L)', v_code, '{tic_tac_toe}')) = 'This room is full', 'two at most');
  perform pg_temp.as_user('a'); perform public.room_close(r.id);

  -- X, the host, goes first. Nothing is marked out of turn, twice or off the board.
  v_id := pg_temp.room();
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.state = '{"x": 0, "b": "000000000"}' and r.turn_seat = 0, 'an empty board');
  perform pg_temp.as_user('b');
  perform pg_temp.ok(pg_temp.err(format('select public.tic_tac_toe_mark(%L, 4)', v_id)) = 'It is not your turn', 'b waits');
  perform pg_temp.as_user('c');
  perform pg_temp.ok(pg_temp.err(format('select public.tic_tac_toe_mark(%L, 4)', v_id)) = 'You are not in this room', 'c isn''t in it');
  v := pg_temp.play(v_id, array[4]);
  perform pg_temp.ok(v @> '{"b": "000010000", "x": 0, "mv": 4, "end": null, "win": 0, "seat": 0, "auto": false}', 'X in the middle: ' || v::text);
  perform pg_temp.as_user('b');
  foreach i in array array[4, 9, -1] loop
    perform pg_temp.ok(pg_temp.err(format('select public.tic_tac_toe_mark(%L, %s)', v_id, i)) = 'That square is taken', 'not in ' || i);
  end loop;
  perform pg_temp.ok(pg_temp.err(format('select public.tic_tac_toe_mark(%L, null)', v_id)) = 'That square is taken', 'not nowhere');
  perform pg_temp.ok(pg_temp.err(format('select public.tic_tac_toe_mark(%L, 0, 1)', v_id)) like 'Wait for the last%', 'a late copy');
  -- With the rights a player has.
  set local role authenticated;
  perform public.tic_tac_toe_mark(v_id, 0, (v ->> 'id')::bigint);
  reset role;

  -- Three in a row wins, and is a win in the history. At a free table it pays for a game and a win, as every game does.
  select coins into v_coins from public.player_progress where user_id = pg_temp.id('a');
  v := pg_temp.play(v_id, array[2, 1, 6]);
  perform pg_temp.ok(v @> '{"b": "221010100", "end": "row", "win": 1}', 'X wins: ' || v::text);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.status = 'finished' and r.turn_seat is null and r.state ->> 'b' = '221010100', 'the board stays');
  select * into g from public.game_results where room_id = v_id;
  perform pg_temp.ok(g.winner_names = array[(select name from public.room_players where room_id = v_id and seat = 0)] and g.top_score = 2
    and g.players #>> '{0,rank}' = '1' and g.players #>> '{1,rank}' = '2' and g.players #>> '{1,score}' = '0', 'the winner: ' || g.players::text);
  perform pg_temp.ok(g.players #> '{0,results}' = '[{"c": 4, "auto": false}, {"c": 2, "auto": false}, {"c": 6, "auto": false}]'
    and jsonb_array_length(g.moves) = 5, 'every mark is kept');
  perform pg_temp.ok((select coins = v_coins + 2 * 25 and boost_games = 2 from public.player_progress where user_id = pg_temp.id('a')), 'coins for a win, doubled');

  -- Again: the marks swap. A full board is a draw, and nobody won it.
  perform pg_temp.as_user('a'); perform public.room_start(v_id); perform pg_temp.loaded(v_id, array['a', 'b']);
  perform pg_temp.ok((select state ->> 'x' = '1' and turn_seat = 1 from public.game_rooms where id = v_id), 'b has X now');
  v := pg_temp.play(v_id, array[0, 4, 8, 1, 7, 6, 2, 5, 3]);
  perform pg_temp.ok(v @> '{"b": "121122211", "end": "full", "win": 0}', 'a draw: ' || v::text);
  select * into g from public.game_results where room_id = v_id and round = 2;
  perform pg_temp.ok(g.winner_names = '{}' and g.players #>> '{0,rank}' = '2' and g.players #>> '{1,rank}' = '2'
    and g.players #>> '{0,score}' = '1' and g.players #>> '{1,score}' = '1', 'nobody is first: ' || g.players::text);
  perform pg_temp.as_user('a');
  perform pg_temp.ok((select j ->> 'games' = '2' and j ->> 'me' = '1' and j ->> 'them' = '0' and j ->> 'level' = '1'
    from (select to_jsonb(public.head_to_head(pg_temp.id('b'))) j) x), 'between the two');
  perform pg_temp.ok((select wins = 0 and games = 2 from public.leaderboard('tic_tac_toe') where user_id = pg_temp.id('b')), 'a draw is no win');

  -- The last cell can win as well.
  perform public.room_start(v_id); perform pg_temp.loaded(v_id, array['a', 'b']);
  v := pg_temp.play(v_id, array[0, 1, 2, 3, 4, 5, 7, 6, 8]);
  perform pg_temp.ok(v @> '{"end": "row", "win": 1}', 'a row on a full board: ' || v::text);

  -- Who leaves loses.
  perform pg_temp.as_user('a'); perform public.room_start(v_id); perform pg_temp.loaded(v_id, array['a', 'b']);
  perform pg_temp.play(v_id, array[0]);
  perform pg_temp.as_user('a'); perform private.forfeit(v_id, pg_temp.id('a'), 'left');
  select * into g from public.game_results where room_id = v_id and round = 4;
  perform pg_temp.ok(g.players #>> '{0,user_id}' = pg_temp.id('b')::text and g.players #>> '{0,rank}' = '1'
    and g.players #>> '{1,rank}' = '2' and (g.players #>> '{1,forfeit}')::boolean, 'b stays and wins');

  -- The clock takes a row, stops one, and always ends the game.
  v_id := pg_temp.room('{"timer": 10}');
  perform pg_temp.ok((select turn_deadline between now() + interval '11 seconds' and now() + interval '13 seconds' from public.game_rooms where id = v_id), 'a clock');
  perform pg_temp.play(v_id, array[0, 3, 1, 4]);
  v := private.auto_roll(v_id, true);
  perform pg_temp.ok(v @> '{"mv": 2, "auto": true, "win": 1}', 'takes the row: ' || v::text);
  v_id := pg_temp.room('{"timer": 10}');
  perform pg_temp.play(v_id, array[0, 4, 1]);
  v := private.auto_roll(v_id, true);
  perform pg_temp.ok(v @> '{"mv": 2, "end": null}', 'stops the row: ' || v::text);
  for i in 1 .. 20 loop
    v_id := pg_temp.room('{"timer": 10}'); n := 0;
    while (select status = 'playing' from public.game_rooms where id = v_id) loop
      n := n + 1; perform pg_temp.ok(n < 10, 'nine marks at most'); perform private.auto_roll(v_id, true);
    end loop;
  end loop;

  -- With a bot in a friends' room.
  perform pg_temp.as_user('a');
  v_code := public.room_create('tic_tac_toe', 'Bot', '{"timer": 0}');
  select id into v_id from public.game_rooms where code = v_code;
  perform public.room_add_bot(v_id);
  perform public.room_start(v_id); perform public.room_loaded(v_id);
  perform public.tic_tac_toe_mark(v_id, 4);
  perform pg_temp.ok((select turn_deadline is not null from public.game_rooms where id = v_id), 'the bot goes soon');
  v := private.auto_roll(v_id, true);
  perform pg_temp.ok((v ->> 'seat')::int = 1 and not (v ->> 'auto')::boolean, 'the bot marks: ' || v::text);

  -- A quick match is at a coin table, and two who look for one meet.
  perform pg_temp.ok(pg_temp.err('select public.quick_match(''tic_tac_toe'', true)') like '%not open for ranked%', 'not ranked');
  perform pg_temp.ok(pg_temp.err('select public.quick_match(''tic_tac_toe'')') = 'The free table is closed. Pick a coin table', 'not for free');

  -- From here every coin is counted. A new day for these two: the games before don't count for the limit.
  update public.game_results set finished_at = finished_at - interval '2 days' where game = 'tic_tac_toe';
  update public.player_progress set coins = 10000, boost_games = 0 where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  delete from public.rank_points where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  perform pg_temp.as_user('a'); v_code := public.quick_match('tic_tac_toe', false, 100);
  perform pg_temp.ok((select coins = 10000 from public.player_progress where user_id = pg_temp.id('a')), 'a search costs nothing');
  perform pg_temp.as_user('b'); perform pg_temp.ok(public.quick_match('tic_tac_toe', false, 100) = v_code, 'they meet');
  select * into r from public.game_rooms where code = v_code; v_id := r.id;
  perform pg_temp.ok(r.status = 'playing' and r.pot = 200 and r.state ->> 'b' = '000000000', 'the pot');
  perform pg_temp.ok(pg_temp.both() = '{9900,9900}', 'both paid in');

  -- A match that is called off before both boards are open gives everything back, and pays nothing.
  perform pg_temp.as_user('b'); perform public.room_leave(v_id);
  perform pg_temp.ok(pg_temp.both() = '{10000,10000}', 'called off: ' || pg_temp.both()::text);
  perform pg_temp.as_user('a'); perform public.room_leave(v_id);
  perform pg_temp.ok(not exists (select 1 from public.game_rooms where id = v_id) and pg_temp.both() = '{10000,10000}', 'the search ends for nothing');
  perform pg_temp.ok(not exists (select 1 from public.game_results where room_id = v_id), 'no result');

  -- A win: the pot, 10 for the game and 15 for the win. The other gets 10 for the game. Ranked points as everywhere.
  v_id := pg_temp.match(100);
  perform pg_temp.play(v_id, array[0, 3, 1, 4, 2]);
  perform pg_temp.ok(pg_temp.both() = array[10000 + 100 + 25, 10000 - 100 + 10]::bigint[], 'a win: ' || pg_temp.both()::text);
  perform pg_temp.ok((select pot = 0 from public.game_rooms where id = v_id) and not exists (select 1 from public.room_players where room_id = v_id and staked > 0), 'the pot is empty');
  perform pg_temp.ok((select points = 25 from public.rank_points where user_id = pg_temp.id('a')), '25 points for a win');

  -- A draw, in a rematch: both entries back, the coins for a game, and 5 points. It is no pot that anyone won.
  select count(*) into n from public.wallet_log where user_id in (pg_temp.id('a'), pg_temp.id('b')) and why = 'pot:' || (select code from public.game_rooms where id = v_id);
  perform pg_temp.ok(n = 1, 'one pot won');
  perform pg_temp.as_user('a'); perform public.room_rematch(v_id);
  perform pg_temp.as_user('b'); perform public.room_rematch(v_id);
  perform pg_temp.ok(pg_temp.both() = array[10025, 9810]::bigint[], 'paid in again: ' || pg_temp.both()::text);
  perform pg_temp.loaded(v_id, array['a', 'b']);
  perform pg_temp.play(v_id, array[0, 4, 8, 1, 7, 6, 2, 5, 3]);
  perform pg_temp.ok(pg_temp.both() = array[10135, 9920]::bigint[], 'a draw: ' || pg_temp.both()::text);
  perform pg_temp.ok((select count(*) = 1 from public.wallet_log where user_id in (pg_temp.id('a'), pg_temp.id('b')) and why = 'pot:' || (select code from public.game_rooms where id = v_id))
    and (select count(*) = 2 from public.wallet_log where why = 'refund:' || (select code from public.game_rooms where id = v_id)), 'entries back, not a pot');
  perform pg_temp.ok((select data = '{"pot": 200, "each": 100}'::jsonb || jsonb_build_object('names', data -> 'names') and jsonb_array_length(data -> 'names') = 2
    from public.room_events where room_id = v_id and kind = 'pot' and round = 2), 'the app is told');
  perform pg_temp.ok((select array_agg(points order by user_id) = array[30, 5] from public.rank_points where user_id in (pg_temp.id('a'), pg_temp.id('b'))), '5 points for a draw');

  -- Who leaves during the game leaves their coins to the other.
  v_id := pg_temp.match(100);
  perform pg_temp.play(v_id, array[4]);
  perform pg_temp.as_user('a'); perform public.room_leave(v_id);
  perform pg_temp.ok(pg_temp.both() = array[10135 - 100 + 10, 9920 + 100 + 25]::bigint[], 'someone left: ' || pg_temp.both()::text);

  -- Nobody touches their phone: the clock plays for both, and the coins still add up.
  v_id := pg_temp.match(100);
  while (select status = 'playing' from public.game_rooms where id = v_id) loop perform private.auto_roll(v_id, true); end loop;
  select * into g from public.game_results where room_id = v_id;
  select coalesce(sum((e ->> 'rank')::int) filter (where (e ->> 'rank')::int = 1), 0) into n from jsonb_array_elements(g.players) e;
  select sum(x) into v_coins from unnest(pg_temp.both()) x;
  perform pg_temp.ok(v_coins = 10045 + 10045 + 20 + 15 * n, 'a timeout: ' || pg_temp.both()::text);

  -- A room the host closes during the game gives every entry back.
  v_id := pg_temp.match(0, 250);
  perform pg_temp.ok((select sum(x) = v_coins - 500 from unnest(pg_temp.both()) x), 'paid in');
  delete from public.game_rooms where id = v_id;
  perform pg_temp.ok((select sum(x) = v_coins from unnest(pg_temp.both()) x), 'the room is gone, the coins are back');

  -- The fifth game of the day still pays. After it the same two play only for what they put in, and keep their boost.
  update public.player_progress set boost_games = 1 where user_id = pg_temp.id('b');
  update public.player_progress set coins = 1000 where user_id in (pg_temp.id('a'), pg_temp.id('b'));
  v_id := pg_temp.match(0, 0); perform pg_temp.play(v_id, array[0, 3, 1, 4, 2]);
  perform pg_temp.ok(pg_temp.both() = '{1025,1020}', 'the fifth: ' || pg_temp.both()::text);
  update public.player_progress set boost_games = 1 where user_id = pg_temp.id('b');
  v_id := pg_temp.match(0, 0); perform pg_temp.play(v_id, array[0, 3, 1, 4, 2]);
  v_id := pg_temp.match(0, 0); perform pg_temp.play(v_id, array[0, 4, 8, 1, 7, 6, 2, 5, 3]);
  perform pg_temp.ok(pg_temp.both() = '{1025,1020}' and (select boost_games = 1 from public.player_progress where user_id = pg_temp.id('b')), 'then nothing: ' || pg_temp.both()::text);
  v_id := pg_temp.match(50); perform pg_temp.play(v_id, array[0, 3, 1, 4, 2]);
  perform pg_temp.ok(pg_temp.both() = '{1075,970}', 'the pot is still theirs: ' || pg_temp.both()::text);
  -- Against someone else it pays again.
  perform pg_temp.as_user('a'); v_code := public.room_create('tic_tac_toe', 'Other', '{"timer": 0}');
  select id into v_id from public.game_rooms where code = v_code;
  perform pg_temp.as_user('c'); perform public.room_join(v_code, array['tic_tac_toe']);
  perform pg_temp.as_user('a'); perform public.room_start(v_id); perform pg_temp.loaded(v_id, array['a', 'c']);
  foreach i in array array[0, 3, 1, 4, 2] loop
    perform pg_temp.as_user(case when i in (3, 4) then 'c' else 'a' end); perform public.tic_tac_toe_mark(v_id, i);
  end loop;
  perform pg_temp.ok((pg_temp.both())[1] = 1100, 'someone else: ' || pg_temp.both()::text);

  -- A table nobody can afford.
  perform pg_temp.as_user('b');
  perform pg_temp.ok(pg_temp.err('select public.quick_match(''tic_tac_toe'', false, 5000)') = 'You need 5000 coins for this table', 'too few coins');

  -- Nobody calls the parts inside.
  perform pg_temp.ok(not has_function_privilege('authenticated', 'private.tic_tac_toe_mark_for(uuid, uuid, int, boolean)', 'execute')
    and not has_function_privilege('anon', 'public.tic_tac_toe_mark(uuid, int, bigint)', 'execute')
    and has_function_privilege('authenticated', 'public.tic_tac_toe_mark(uuid, int, bigint)', 'execute'), 'who may call');
end $$;
select 'tic tac toe: ok' as result;
