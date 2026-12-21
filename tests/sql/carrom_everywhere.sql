-- Carrom in quick match, ranked and coin tables (0067), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/carrom_everywhere.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "carrom everywhere: ok".
-- 0070 closes the free quick table and free Ranked; these checks are about the settings before that, so open them again first.
update public.game_settings set free_table = true, modes = modes || '{"ranked": true}'::jsonb;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000040' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000040' || c)::uuid, c || '@ce' from unnest(array['a', 'b', 'c', 'd']) c on conflict do nothing;
do $$
declare v jsonb; v_code text; v_c2 text; r public.game_rooms; g text;
begin
  -- Every game shows every way to play and the 12 named tables, 50 up to 50M.
  perform pg_temp.as_user('a');
  v := public.app_config() -> 'games';
  foreach g in array array['double_six', 'snakes', 'kat', 'carrom'] loop
    perform pg_temp.ok((select bool_and((v -> g -> 'modes' ->> m)::boolean) from unnest(array['room', 'quick', 'ranked', 'cpu', 'tournament']) m), g || ' has every way to play');
    perform pg_temp.ok(v -> g -> 'tables' = '[50, 100, 250, 500, 1000, 5000, 25000, 100000, 500000, 1000000, 5000000, 50000000]'::jsonb,
      g || ' has the named tables: ' || (v -> g -> 'tables')::text);
  end loop;
  perform private.ensure_progress(auth.uid());
  perform pg_temp.as_user('b'); perform private.ensure_progress(auth.uid());
  update public.player_progress set coins = 1000 where user_id in ('00000000-0000-0000-0000-00000000040a', '00000000-0000-0000-0000-00000000040b');
  -- Carrom quick match at the 250 table: two players meet, singles, the game starts.
  perform pg_temp.as_user('a'); v_code := public.quick_match('carrom', false, 250);
  perform pg_temp.as_user('b'); v_c2 := public.quick_match('carrom', false, 250);
  perform pg_temp.ok(v_code = v_c2, 'two players meet at the carrom 250 table');
  select * into r from public.game_rooms where code = v_code;
  perform pg_temp.ok(r.status = 'playing' and r.max_players = 2 and r.rules ->> 'players' = '2' and r.stake = 250, 'carrom quick game started as singles at 250');
  -- Carrom ranked: two players meet.
  perform pg_temp.as_user('c'); perform private.ensure_progress(auth.uid()); v_code := public.quick_match('carrom', true, 0);
  perform pg_temp.as_user('d'); perform private.ensure_progress(auth.uid()); v_c2 := public.quick_match('carrom', true, 0);
  perform pg_temp.ok(v_code = v_c2 and (select status = 'playing' and kind = 'ranked' from public.game_rooms where code = v_code), 'carrom ranked starts');
  -- A friends' Carrom room can be a coin table.
  perform pg_temp.as_user('c');
  v_code := public.room_create('carrom', 'Coins', '{"players": 2}'::jsonb);
  perform public.room_set_stake((select id from public.game_rooms where code = v_code), 500);
  perform pg_temp.ok((select stake = 500 from public.game_rooms where code = v_code), 'carrom friends room at 500');
end $$;
select 'carrom everywhere: ok';
