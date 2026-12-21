-- Bigger coin tables (0059, with the table switches of 0060), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/big_tables.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "big tables: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || c)::uuid, c || '@x' from unnest(array['a', 'b', 'c']) c on conflict do nothing;
do $$
declare v_code text; v_c2 text; v_rid uuid; v_err text; v_n int;
begin
  perform pg_temp.ok(private.stake_ok(5000000) and private.stake_ok(0) and not private.stake_ok(-5) and not private.stake_ok(9007199254740992), 'stake range');
  -- Two rich players meet at the 1M table and the pot is taken from both.
  perform pg_temp.as_user('a'); perform private.ensure_progress(auth.uid());
  perform pg_temp.as_user('b'); perform private.ensure_progress(auth.uid());
  update public.player_progress set coins = 3000000 where user_id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b');
  perform pg_temp.as_user('a'); v_code := public.quick_match('double_six', false, 1000000);
  select count(*) into v_n from public.quick_tables('double_six') t where t.stake = 1000000 and t.waiting = 1;
  perform pg_temp.ok(v_n = 1, 'quick_tables shows one player waiting at 1M');
  perform pg_temp.as_user('b'); v_c2 := public.quick_match('double_six', false, 1000000);
  perform pg_temp.ok(v_code = v_c2, 'both players meet at the 1M table');
  select id into v_rid from public.game_rooms where code = v_code;
  perform pg_temp.ok((select status = 'playing' and stake = 1000000 from public.game_rooms where id = v_rid), 'the 1M game started');
  perform pg_temp.ok((select pot = 2000000 from public.game_rooms where id = v_rid), 'the pot is 2M');
  perform pg_temp.ok((select coins = 2000000 from public.player_progress where user_id = '00000000-0000-0000-0000-00000000000a'), 'a paid 1M');
  select count(*) into v_n from public.quick_tables('double_six') t where t.stake = 1000000 and t.playing = 2;
  perform pg_temp.ok(v_n = 1, 'quick_tables shows two players playing at 1M');
  -- Not enough coins for 5M.
  perform pg_temp.as_user('c'); perform private.ensure_progress(auth.uid());
  begin perform public.quick_match('snakes', false, 5000000, 'easy'); v_err := 'none';
  exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err like 'You need 5000000 coins%', 'a player without 5M coins is stopped: ' || v_err);
  perform pg_temp.as_user('a');
  begin perform public.quick_match('snakes', false, 777); v_err := 'none';
  exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err like 'This table is closed%', 'an unknown table is refused: ' || v_err);
  perform pg_temp.as_user('c');
  -- A friends' room can be set to 25K, and not to an unknown amount.
  perform pg_temp.as_user('c'); v_code := public.room_create('kat', 'Kat night', '{}'::jsonb);
  select id into v_rid from public.game_rooms where code = v_code;
  perform public.room_set_stake(v_rid, 25000);
  perform pg_temp.ok((select stake = 25000 from public.game_rooms where id = v_rid), 'room stake 25K');
  begin perform public.room_set_stake(v_rid, 30000); v_err := 'none'; exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err like 'This table is closed%', 'room refuses 30K: ' || v_err);
  raise notice 'big tables: ok';
end $$;
