-- The new games in tournaments (0098), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/new_games_cups.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "new games cups: ok".
\ir new_games_helpers.sql

-- ---------- tournaments ----------
do $$
declare k text; f text; v_code text; v_id uuid; c text; t public.tournaments; v_all bigint; n int; i int;
begin
  foreach k in array array['ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery', 'bazaar'] loop
    perform pg_temp.as_user('a');
    perform pg_temp.ok(pg_temp.err(format('select public.tournament_new(''Old'', %L, ''{}'', 4, ''knockout'')', k)) like 'Tournaments of % are only in the newest%', 'an older app makes none');
    foreach f in array array['knockout', 'round_robin', 'league'] loop
      select sum(pg_temp.coins(x)) into v_all from unnest(array['a', 'b', 'c', 'd']) x;
      perform pg_temp.as_user('a');
      -- The rules ask for teams where a game has them: a match is still for two.
      v_code := public.tournament_new('Cup', k, case when k = 'ludo' then '{"teams": true, "pieces": 2}' when k = 'rung' and f = 'knockout' then '{"to": 5, "sir": 2}'
        when k = 'call_break' then '{"hands": 1}' else '{}' end::jsonb, 4, f, array[k]);
      select * into t from public.tournaments where code = v_code;
      v_id := t.id;
      if f = 'knockout' then perform public.tournament_set_fee(v_id, 100); end if;
      perform public.tournament_set_public(v_id, true);
      perform pg_temp.as_user('b');
      perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.public_tournaments()) x where x ->> 'code' = v_code), 'older apps don''t list it');
      perform pg_temp.ok(exists (select 1 from jsonb_array_elements(public.public_tournaments(p_games => array[k])) x where x ->> 'code' = v_code), 'the newest app does');
      perform pg_temp.ok(pg_temp.err(format('select public.tournament_join(%L)', v_code)) like 'This tournament plays % newest Game Night app%', 'an older app can''t join');
      foreach c in array case when f = 'knockout' then array['b', 'c', 'd'] else array['b', 'c'] end loop
        perform pg_temp.as_user(c); perform public.tournament_join(v_code, array[k]); end loop;
      perform pg_temp.as_user('a'); perform public.tournament_start(v_id);
      n := pg_temp.play_cup(v_id);
      select * into t from public.tournaments where id = v_id;
      perform pg_temp.ok(t.status = 'finished' and t.champion_id is not null, 'a champion of ' || k || ' ' || f);
      perform pg_temp.ok((select sum(pg_temp.coins(x)) + sum(coalesce((select sum(s.coins) from public.stash s where s.user_id = pg_temp.id(x) and s.claimed_at is null), 0))
        from unnest(array['a', 'b', 'c', 'd']) x) >= v_all, 'the entry fees come back to the players: ' || k);
      raise notice '% %: % games', k, f, n;
    end loop;
  end loop;
end $$;

-- Five draws of Tic tac toe are enough.
do $$
declare v_code text; v_t uuid; m public.tournament_matches; v_id uuid; i int; c int; x text; r public.game_rooms;
begin
  perform pg_temp.as_user('a'); v_code := public.tournament_new('Draws', 'tic_tac_toe', '{}', 2, 'knockout', '{tic_tac_toe}');
  select id into v_t from public.tournaments where code = v_code;
  perform pg_temp.as_user('b'); perform public.tournament_join(v_code, '{tic_tac_toe}');
  perform pg_temp.as_user('a'); perform public.tournament_start(v_t);
  select * into m from public.tournament_matches where tournament_id = v_t;
  v_code := public.tournament_match_room(m.id);
  select id into v_id from public.game_rooms where code = v_code;
  for i in 1 .. 5 loop
    select * into m from public.tournament_matches where id = m.id;
    perform pg_temp.ok(m.status <> 'done' and m.replays = i - 1, 'still level after ' || (i - 1));
    foreach x in array array['a', 'b'] loop perform pg_temp.as_user(x); perform public.room_start(v_id); end loop;
    perform pg_temp.loaded(v_id);
    foreach c in array array[4, 0, 2, 6, 3, 5, 1, 7, 8] loop
      select * into r from public.game_rooms where id = v_id;
      perform pg_temp.as_user(pg_temp.at(v_id, r.turn_seat)); perform public.tic_tac_toe_mark(v_id, c);
    end loop;
  end loop;
  select * into m from public.tournament_matches where id = m.id;
  perform pg_temp.ok(m.status = 'done' and m.winner_id in (m.p1_id, m.p2_id) and m.p1_score = m.p2_score, 'then the lot decides');
  perform pg_temp.ok((select status = 'finished' and champion_id = m.winner_id from public.tournaments where id = v_t), 'and there is a champion');
end $$;
select 'new games cups: ok';
