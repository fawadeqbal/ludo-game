-- Tournaments and coin tables past 2.1 billion (0071), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/big_tournaments.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "big tournaments: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000071' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.uid(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000071' || c)::uuid $$;
create or replace function pg_temp.coins(c text) returns bigint language sql as $$
  select coins from public.player_progress where user_id = pg_temp.uid(c) $$;
create or replace function pg_temp.prize(c text, t text) returns bigint language sql as $$
  select coalesce(sum(coins), 0) from public.stash where user_id = pg_temp.uid(c) and source = 'prize:' || t $$;
-- What the player who lost the final has waiting.
create or replace function pg_temp.second(t text) returns bigint language sql as $$
  select coalesce(sum(s.coins), 0) from public.stash s where s.source = 'prize:' || t and s.user_id <> pg_temp.uid('a') $$;
-- Plays a 4-player knockout to the end: a wins every match, the other first-round match goes to its first player.
create or replace function pg_temp.knockout(p_fee bigint, p_name text) returns text language plpgsql as $$
declare v_code text; v_id uuid; m record;
begin
  perform pg_temp.as_user('a');
  v_code := public.tournament_create(p_name, 'double_six', '{}'::jsonb, 4);
  select id into v_id from public.tournaments where code = v_code;
  perform public.tournament_set_fee(v_id, p_fee);
  perform pg_temp.as_user('b'); perform public.tournament_join(v_code);
  perform pg_temp.as_user('c'); perform public.tournament_join(v_code);
  perform pg_temp.as_user('d'); perform public.tournament_join(v_code);
  perform pg_temp.ok((select pot = p_fee * 4 and entry_fee = p_fee from public.tournaments where id = v_id), p_name || ': pot is 4 fees');
  perform pg_temp.as_user('a'); perform public.tournament_start(v_id);
  for m in select * from public.tournament_matches where tournament_id = v_id and round = 1 loop
    perform public.tournament_award(m.id, case when pg_temp.uid('a') in (m.p1_id, m.p2_id) then pg_temp.uid('a') else m.p1_id end);
  end loop;
  for m in select * from public.tournament_matches where tournament_id = v_id and round = 2 loop
    perform public.tournament_award(m.id, pg_temp.uid('a'));
  end loop;
  perform pg_temp.ok((select status = 'finished' and champion_id = pg_temp.uid('a') and pot = 0 from public.tournaments where id = v_id), p_name || ': finished, a wins');
  return v_code;
end $$;
insert into auth.users (id, email) select pg_temp.uid(c), c || '@bt' from unnest(array['a', 'b', 'c', 'd', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select pg_temp.uid('f'), id from public.admin_roles where key = 'owner' on conflict do nothing;
do $$
declare v_code text; v_c2 text; v_rid uuid; v_e text; v jsonb; r jsonb; v_before bigint;
begin
  -- Staff open 100 million and 5 billion entry fees, and a 5 billion coin table.
  perform pg_temp.as_user('f');
  perform public.admin_game_settings_save('double_six', '{"tfees": [{"coins": 1000}, {"coins": 100000000}, {"coins": 5000000000}],
    "tables": [{"coins": 100}, {"coins": 5000000000}]}', 'big tables');
  v := public.app_config() -> 'games' -> 'double_six';
  perform pg_temp.ok(v -> 'tfees' = '[1000, 100000000, 5000000000]'::jsonb and v -> 'tables' = '[100, 5000000000]'::jsonb, 'config: ' || v::text);
  begin perform public.admin_game_settings_save('double_six', '{"tfees": [{"coins": 9007199254740992}]}', 'x'); v_e := 'none';
  exception when others then v_e := sqlerrm; end;
  perform pg_temp.ok(v_e like 'A entry fee is a whole number of coins%', 'past the largest amount: ' || v_e);
  perform pg_temp.ok(private.stake_ok(5000000000) and private.stake_ok(9007199254740991) and not private.stake_ok(9007199254740992), 'stake range');

  foreach v_e in array array['a', 'b', 'c', 'd'] loop
    perform pg_temp.as_user(v_e); perform private.ensure_progress(auth.uid());
  end loop;
  update public.player_progress set coins = 30000000000 where user_id in (pg_temp.uid('a'), pg_temp.uid('b'), pg_temp.uid('c'), pg_temp.uid('d'));

  -- Fawad's tournament: 4 players at 100 million. 400M * 70% used to overflow at the final.
  v_code := pg_temp.knockout(100000000, 'Hundred Million Cup');
  perform pg_temp.ok(pg_temp.prize('a', v_code) = 280000000, 'champion has 280M waiting: ' || pg_temp.prize('a', v_code));
  perform pg_temp.ok(pg_temp.second(v_code) = 120000000, 'runner-up has 120M waiting: ' || pg_temp.second(v_code));
  perform pg_temp.ok(pg_temp.coins('b') = 29900000000, 'b paid 100M: ' || pg_temp.coins('b'));

  -- 5 billion each: a 20 billion pot, 14B and 6B prizes.
  v_code := pg_temp.knockout(5000000000, 'Five Billion Cup');
  perform pg_temp.ok(pg_temp.prize('a', v_code) = 14000000000, 'champion has 14B waiting: ' || pg_temp.prize('a', v_code));
  perform pg_temp.ok(pg_temp.second(v_code) = 6000000000, 'runner-up has 6B waiting');
  perform pg_temp.ok(pg_temp.coins('d') = 30000000000 - 100000000 - 5000000000, 'd paid both fees: ' || pg_temp.coins('d'));

  -- Claim all brings both prizes into the balance.
  perform pg_temp.as_user('a'); v_before := pg_temp.coins('a');
  r := public.stash_claim_all();
  perform pg_temp.ok((r ->> 'coins')::bigint >= 14280000000, 'claim all counts 14.28B: ' || r::text);
  perform pg_temp.ok(pg_temp.coins('a') - v_before = (r ->> 'coins')::bigint, 'balance went up by the claim');
  perform pg_temp.ok(exists (select 1 from public.wallet_log where user_id = pg_temp.uid('a') and coins = 14000000000), 'wallet log has the 14B prize');

  -- A tournament cancelled at sign-up gives 5 billion back to everyone.
  perform pg_temp.as_user('a'); v_code := public.tournament_create('Cancelled Cup', 'double_six', '{}'::jsonb, 4);
  select id into v_rid from public.tournaments where code = v_code;
  perform public.tournament_set_fee(v_rid, 5000000000);
  perform pg_temp.as_user('b'); perform public.tournament_join(v_code);
  v_before := pg_temp.coins('b');
  perform pg_temp.as_user('b'); perform public.tournament_leave(v_rid);
  perform pg_temp.ok(pg_temp.coins('b') = v_before + 5000000000, 'leaving at sign-up refunds 5B');
  perform pg_temp.as_user('f'); perform public.admin_tournament_cancel(v_rid, 'test cancel');
  perform pg_temp.ok(not exists (select 1 from public.tournaments where id = v_rid), 'cancelled');

  -- A 5 billion coin table: both pay, the pot is 10 billion, the winner takes it.
  perform pg_temp.as_user('a'); v_code := public.quick_match('double_six', false, 5000000000);
  perform pg_temp.ok(exists (select 1 from public.quick_tables('double_six') t where t.stake = 5000000000 and t.waiting = 1), 'quick_tables at 5B');
  perform pg_temp.as_user('b'); v_c2 := public.quick_match('double_six', false, 5000000000);
  perform pg_temp.ok(v_code = v_c2, 'both meet at the 5B table');
  select id into v_rid from public.game_rooms where code = v_code;
  perform pg_temp.ok((select pot = 10000000000 and stake = 5000000000 from public.game_rooms where id = v_rid), 'pot is 10B');
  v_before := pg_temp.coins('b');
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score)
  values (v_rid, v_code, 'Quick match', 'double_six', 1, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('user_id', pg_temp.uid('a'), 'name', 'a', 'seat', 0, 'rank', 2),
                      jsonb_build_object('user_id', pg_temp.uid('b'), 'name', 'b', 'seat', 1, 'rank', 1)),
    array[pg_temp.uid('a'), pg_temp.uid('b')], array['b'], 100);
  perform pg_temp.ok(pg_temp.coins('b') - v_before >= 10000000000, 'b won the 10B pot: ' || (pg_temp.coins('b') - v_before));
  perform pg_temp.ok((select pot = 0 from public.game_rooms where id = v_rid), 'pot paid out');

  -- A friends' room at 5 billion, then closed before playing: the room's stake is set, nothing taken yet.
  perform pg_temp.as_user('c'); v_code := public.room_create('double_six', 'Rich night', '{}'::jsonb);
  select id into v_rid from public.game_rooms where code = v_code;
  perform public.room_set_stake(v_rid, 5000000000);
  perform pg_temp.ok((select stake = 5000000000 from public.game_rooms where id = v_rid), 'room stake 5B');

  -- A named table can start at 5 billion.
  perform pg_temp.as_user('f');
  perform public.admin_table_looks_save((select jsonb_agg(jsonb_build_object('coins', coins, 'name', name, 'tagline', tagline, 'c1', c1, 'c2', c2, 'icon', icon)) from public.table_looks)
    || '[{"coins": 5000000000, "name": "Test Vault", "tagline": "", "c1": "#112233", "c2": "#445566", "icon": ""}]'::jsonb, 'test');
  perform pg_temp.ok(exists (select 1 from public.table_looks where coins = 5000000000), 'named 5B table');
  raise notice 'big tournaments: ok';
end $$;
