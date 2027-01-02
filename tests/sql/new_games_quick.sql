-- The card games in Quick match (0098), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/new_games_quick.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "new games quick: ok".
\ir new_games_helpers.sql

-- ---------- what the app is told ----------
do $$ declare v jsonb := public.app_config(); k text; begin
  foreach k in array array['ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery', 'bazaar'] loop
    perform pg_temp.ok(not v -> 'games' ? k, 'older apps don''t hear of ' || k);
    perform pg_temp.ok(v #> array['newGames', k, 'modes'] @> '{"cpu": true, "room": true, "quick": true, "tournament": true, "ranked": false}', 'every way to play ' || k);
    perform pg_temp.ok(jsonb_array_length(v #> array['newGames', k, 'tfees']) > 0, 'entry fees of ' || k);
  end loop;
end $$;

-- ---------- Quick match of the card games ----------
do $$
declare k text; i int; v_id uuid; r public.game_rooms; g public.game_results; v_a bigint; v_b bigint; v_pa int; v_pb int; v_won int; v_tied int; n int;
  v_first int; v_shared int; t text;
begin
  foreach k in array array['rung', 'call_break', 'bluff', 'bazaar'] loop
    v_first := 0; v_won := 0; v_shared := 0;
    for i in 1 .. 40 loop
      -- So that the points for a pair aren't used up for today.
      update public.game_results set finished_at = finished_at - interval '2 days' where player_ids && array[pg_temp.id('a')];
      v_a := pg_temp.coins('a'); v_b := pg_temp.coins('b'); v_pa := pg_temp.points('a'); v_pb := pg_temp.points('b');
      v_id := pg_temp.meet(k, 'a', 'b');
      select * into r from public.game_rooms where id = v_id;
      perform pg_temp.ok(pg_temp.coins('a') = v_a - 100 and pg_temp.coins('b') = v_b - 100 and r.pot = 200, 'both pay to get in');
      perform pg_temp.ok((select array_agg(seat::int order by seat) from public.room_players where room_id = v_id)
        = case when k in ('rung', 'bazaar') then '{0,1}' else '{0,2}' end::int[], 'where they sit: ' || k);
      perform pg_temp.ok(k = 'bazaar' or (select bool_and(private.is_bot(v::uuid)) and count(distinct v) = 2 from jsonb_each_text(r.state -> 'bots') x(s, v)), 'two bots');
      if r.turn_seat = 0 then v_first := v_first + 1; end if;
      perform pg_temp.sound(v_id);
      n := pg_temp.finish(v_id);
      perform pg_temp.ok(not exists (select 1 from public.room_events where room_id = v_id and user_id is null and kind = 'roll'
        and ((data ->> 'auto')::boolean or data ->> 'name' = '')), 'the computer plays under its name, and not for someone who is late');
      select * into g from public.game_results where room_id = v_id;
      perform pg_temp.ok(jsonb_array_length(g.players) = 2 and g.mode = 'coins', 'a result of two');
      perform pg_temp.ok((select pot = 0 and status = 'finished' from public.game_rooms where id = v_id), 'the pot is paid');
      perform pg_temp.ok(pg_temp.coins('a') + pg_temp.coins('b') = v_a + v_b, 'no coins made or lost');
      if cardinality(g.winner_names) = 1 then
        select right(x ->> 'user_id', 1) into t from jsonb_array_elements(g.players) x where x ->> 'rank' = '1';
        v_won := v_won + case when t = 'a' then 1 else 0 end;
        perform pg_temp.ok(pg_temp.coins(t) = case t when 'a' then v_a else v_b end + 100, 'the winner gets both entries');
        perform pg_temp.ok(pg_temp.points(t) = case t when 'a' then v_pa else v_pb end + 25, 'and 25 points');
        perform pg_temp.ok(pg_temp.points(translate(t, 'ab', 'ba')) = greatest(0, case t when 'a' then v_pb else v_pa end - 15), 'the other one loses 15');
        -- By the rules of the game.
        if k = 'bluff' then
          perform pg_temp.ok((select min((x ->> 'score')::int) = min((x ->> 'score')::int) filter (where x ->> 'rank' = '1') from jsonb_array_elements(g.players) x), 'fewer cards win');
        else
          perform pg_temp.ok((select max((x ->> 'score')::int) = max((x ->> 'score')::int) filter (where x ->> 'rank' = '1') from jsonb_array_elements(g.players) x), 'more points win');
        end if;
      else
        v_shared := v_shared + 1;
        perform pg_temp.ok(pg_temp.coins('a') = v_a and pg_temp.coins('b') = v_b, 'equals share the pot');
        perform pg_temp.ok(pg_temp.points('a') = v_pa + 5 and pg_temp.points('b') = v_pb + 5, 'and get 5 points each');
      end if;
    end loop;
    perform pg_temp.ok(v_first between 5 and 35, 'either may begin: ' || v_first);
    perform pg_temp.ok(v_won between 5 and 35, 'either may win: ' || v_won);
    raise notice '%: a began % and won % of 40, % shared', k, v_first, v_won, v_shared;
  end loop;
end $$;

-- A rematch, the clock, leaving, not coming, and free ranked matches where the admin opens them.
do $$
declare k text; v_id uuid; r public.game_rooms; s public.game_rooms; v_a bigint; v_b bigint; v_code text;
begin
  foreach k in array array['rung', 'call_break', 'bluff', 'bazaar'] loop
    v_id := pg_temp.meet(k, 'a', 'b');
    select * into r from public.game_rooms where id = v_id;
    perform pg_temp.finish(v_id);
    perform pg_temp.as_user('a'); perform public.room_rematch(v_id);
    perform pg_temp.as_user('b'); perform pg_temp.ok(public.room_rematch(v_id) = 'started', 'a rematch');
    perform pg_temp.loaded(v_id);
    select * into s from public.game_rooms where id = v_id;
    perform pg_temp.ok(s.turn_seat <> r.turn_seat and s.pot = 200, 'the other one begins, and both paid again');
    perform pg_temp.finish(v_id);

    -- By the clock alone it ends as well, and a game with time left isn't touched.
    v_a := pg_temp.coins('a') + pg_temp.coins('b');
    v_id := pg_temp.meet(k, 'b', 'a');
    select * into r from public.game_rooms where id = v_id;
    perform pg_temp.ok(r.turn_deadline between now() + interval '18 seconds' and now() + interval '30 seconds', 'the clock: ' || (r.turn_deadline - now()));
    perform private.auto_roll(v_id);
    perform pg_temp.ok((select state = r.state from public.game_rooms where id = v_id), 'not before the time is up');
    perform pg_temp.run_out(v_id);
    perform pg_temp.ok(pg_temp.coins('a') + pg_temp.coins('b') = v_a, 'the pot is paid after the clock played');

    -- Whoever leaves has lost.
    v_a := pg_temp.coins('a'); v_b := pg_temp.coins('b');
    v_id := pg_temp.meet(k, 'a', 'b');
    perform pg_temp.as_user('a'); perform public.room_leave(v_id);
    perform pg_temp.ok((select status from public.game_rooms where id = v_id) = 'finished', 'it ends when one of two leaves');
    perform pg_temp.ok(pg_temp.coins('a') = v_a - 100 and pg_temp.coins('b') = v_b + 100, 'the one who stayed gets the pot');
    perform pg_temp.ok(not exists (select 1 from private.card_hands where room_id = v_id), 'the cards are put away');

    -- Away for eight turns is the same.
    v_id := pg_temp.meet(k, 'a', 'b');
    update public.room_players set missed = 8 where room_id = v_id and seat = (select turn_seat from public.game_rooms where id = v_id);
    perform private.auto_roll(v_id, true);
    perform pg_temp.ok((select status from public.game_rooms where id = v_id) = 'finished', 'away for too long');

    -- One phone never opens it: everyone gets their coins back.
    v_a := pg_temp.coins('a'); v_b := pg_temp.coins('b');
    perform pg_temp.as_user('a'); v_code := public.quick_match(k, false, 100, p_games => array[k]);
    perform pg_temp.as_user('b'); perform public.quick_match(k, false, 100, p_games => array[k]);
    select id into v_id from public.game_rooms where code = v_code;
    perform public.room_loaded(v_id);
    update public.game_rooms set load_until = now() - interval '1 minute' where id = v_id;
    perform private.tick_rooms();
    perform pg_temp.ok(pg_temp.coins('a') = v_a and pg_temp.coins('b') = v_b, 'nobody pays for a game that didn''t start');
    perform pg_temp.ok((select status = 'lobby' and pot = 0 from public.game_rooms where id = v_id), 'whoever came waits again');
    perform pg_temp.as_user('b'); perform public.room_leave(v_id);

    -- Too few coins, and a table that isn't there.
    perform pg_temp.ok(pg_temp.err(format('select public.quick_match(%L, false, 100000000, p_games => array[%L])', k, k)) like 'You need % coins%', 'not enough coins');
    perform pg_temp.ok(pg_temp.err(format('select public.quick_match(%L, false, 77, p_games => array[%L])', k, k)) <> 'none', 'no such table');
    perform pg_temp.ok(pg_temp.err(format('select public.quick_match(%L, true, 0, p_games => array[%L])', k, k)) like '%not open for ranked%', 'ranked is off, as for every game');
  end loop;
  perform pg_temp.ok(pg_temp.err('select public.quick_match(''chess'', false, 100)') = 'Unknown game', 'not just any game');
end $$;

-- Two accounts of one phone never share a card table, and an older app.
do $$
declare v_one text; v_two text; v_ph uuid := gen_random_uuid(); k text;
begin
  insert into public.app_devices (install_id, user_id, platform, last_seen) values (v_ph, pg_temp.id('c'), 'android', now()), (v_ph, pg_temp.id('d'), 'android', now());
  foreach k in array array['rung', 'call_break', 'bluff', 'bazaar'] loop
    perform pg_temp.as_user('c'); v_one := public.quick_match(k, false, 100, p_games => array[k]);
    perform pg_temp.as_user('d'); v_two := public.quick_match(k, false, 100, p_games => array[k]);
    perform pg_temp.ok(v_one <> v_two and (select bool_and(status = 'lobby') from public.game_rooms where code in (v_one, v_two)), 'each at a table of their own: ' || k);
    perform pg_temp.as_user('a');
    perform pg_temp.ok(public.quick_match(k, false, 100, p_games => array[k]) = v_one, 'someone else meets the first of them');
    delete from public.game_rooms where code in (v_one, v_two);
  end loop;
  perform pg_temp.as_user('a');
  perform pg_temp.ok(pg_temp.err('select public.quick_match(''bluff'', false, 100)') like 'Bluff in Quick match is only in the newest%', 'an app that can''t show it');
  perform pg_temp.ok(pg_temp.err('select public.quick_match(''bazaar'', false, 100)') like 'Bazaar in Quick match is only in the newest%', 'nor this one');
  foreach k in array array['rung', 'call_break'] loop
    v_one := public.quick_match(k, false, 100);
    perform pg_temp.ok((select game = k from public.game_rooms where code = v_one), 'an app from before this one plays ' || k);
    delete from public.game_rooms where code = v_one;
  end loop;
  delete from public.app_devices where install_id = v_ph;
end $$;
select 'new games quick: ok';
