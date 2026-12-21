-- Game settings from the admin panel (0060), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/game_settings.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "game settings: ok".
-- 0070 closes the free quick table and free Ranked; these checks are about the settings before that, so open them again first.
update public.game_settings set free_table = true, modes = modes || '{"ranked": true}'::jsonb;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000020' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000020' || c)::uuid, c || '@gs' from unnest(array['a', 'b', 'c', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000020f'::uuid, id from public.admin_roles where key = 'owner'
  on conflict do nothing;
do $$
declare v_code text; v_c2 text; v_rid uuid; v_e text; v jsonb;
begin
  -- Defaults: every game is in app_config, with the 12 named tables open (0067).
  perform pg_temp.as_user('a');
  v := public.app_config() -> 'games';
  perform pg_temp.ok(jsonb_array_length(v -> 'double_six' -> 'tables') = 12 and (v -> 'snakes' -> 'modes' ->> 'quick')::boolean, 'defaults in app_config');
  perform pg_temp.ok((v -> 'carrom' -> 'modes' ->> 'quick')::boolean and (v -> 'carrom' -> 'modes' ->> 'ranked')::boolean
    and jsonb_array_length(v -> 'carrom' -> 'tables') = 12, 'carrom has quick match, ranked and the named tables (0067)');
  -- A player can't change settings.
  v_e := pg_temp.err($q$select public.admin_game_settings_save('double_six', '{"free": false}')$q$);
  perform pg_temp.ok(v_e like 'You don''t have access%', 'players are refused: ' || v_e);
  -- The owner closes the free table and 5M, adds a 2M table, hides Kat's quick match and sets 3 rolls for quick match.
  perform pg_temp.as_user('f');
  perform public.admin_game_settings_save('double_six', jsonb_build_object('free', false, 'quickRules', '{"dice": 1, "results": 3, "timer": 10, "reroll": 3}'::jsonb,
    'rankedRules', '{"results": 7, "reroll": 1}'::jsonb,
    'tables', '[{"coins": 100, "on": true}, {"coins": 2000000, "on": true}, {"coins": 5000000, "on": false}]'::jsonb), 'test');
  perform public.admin_game_settings_save('kat', '{"modes": {"quick": false}}', null);
  perform pg_temp.ok((select count(*) from public.admin_audit where action = 'game.settings') = 2, 'two audit entries');
  v_e := pg_temp.err($q$select public.admin_game_settings_save('double_six', '{"tables": [{"coins": 100}, {"coins": 100}]}')$q$);
  perform pg_temp.ok(v_e like 'The 100 table is in the list twice', 'duplicate table refused: ' || v_e);
  perform public.admin_game_settings_save('carrom', '{"modes": {"quick": true}, "quickRules": {"players": 4, "to": 12}}', null);
  perform pg_temp.ok((select quick_rules ->> 'players' = '2' and quick_rules ->> 'to' = '12' from public.game_settings where game = 'carrom'),
    'carrom quick match stays singles');
  v_e := pg_temp.err($q$select public.admin_game_settings_save('double_six', '{"quickRules": {"dice": 3}}')$q$);
  perform pg_temp.ok(v_e = 'Choose 1 or 2 dice', 'bad rules refused: ' || v_e);
  v := public.app_config() -> 'games' -> 'double_six';
  perform pg_temp.ok(v -> 'tables' = '[100, 2000000]'::jsonb and not (v ->> 'free')::boolean, 'app sees open tables only: ' || (v -> 'tables')::text);
  perform pg_temp.ok(v -> 'ranked' = '{"dice": 2, "results": 7, "timer": 15}'::jsonb, 'ranked rules have no re-rolls: ' || (v -> 'ranked')::text);
  -- Players: free table closed, 5M closed, 2M open, quick rules applied, Kat quick refused.
  perform pg_temp.as_user('a'); perform private.ensure_progress(auth.uid());
  perform pg_temp.as_user('b'); perform private.ensure_progress(auth.uid());
  update public.player_progress set coins = 9000000 where user_id in ('00000000-0000-0000-0000-00000000020a', '00000000-0000-0000-0000-00000000020b');
  perform pg_temp.as_user('a');
  v_e := pg_temp.err($q$select public.quick_match('double_six', false, 0)$q$);
  perform pg_temp.ok(v_e like 'The free table is closed%', 'free table closed: ' || v_e);
  v_e := pg_temp.err($q$select public.quick_match('double_six', false, 5000000)$q$);
  perform pg_temp.ok(v_e like 'This table is closed%', '5M closed: ' || v_e);
  v_e := pg_temp.err($q$select public.quick_match('kat', false, 0)$q$);
  perform pg_temp.ok(v_e like 'Kat is not open for quick match%', 'kat quick hidden: ' || v_e);
  v_code := public.quick_match('double_six', false, 2000000);
  perform pg_temp.ok((select rules = '{"dice": 1, "results": 3, "timer": 10, "reroll": 3}'::jsonb from public.game_rooms where code = v_code), 'quick rules applied');
  perform pg_temp.as_user('b'); v_c2 := public.quick_match('double_six', false, 2000000);
  perform pg_temp.ok(v_code = v_c2, 'two players meet at 2M');
  -- Ranked uses the ranked rules; Snakes keeps the board.
  v_code := public.quick_match('double_six', true, 0);
  perform pg_temp.ok((select rules ->> 'results' = '7' from public.game_rooms where code = v_code), 'ranked rules applied');
  perform pg_temp.as_user('f');
  perform public.admin_game_settings_save('snakes', '{"quickRules": {"exact": false, "timer": 20}}', null);
  perform pg_temp.as_user('c'); perform private.ensure_progress(auth.uid());
  v_code := public.quick_match('snakes', false, 0, 'easy');
  perform pg_temp.ok((select rules = '{"exact": false, "six": true, "level": "easy", "timer": 20}'::jsonb from public.game_rooms where code = v_code), 'snakes quick rules keep the board');
  -- Friends' rooms: closed table refused, open one fine; hidden friends' rooms refused.
  perform pg_temp.as_user('c'); perform public.room_leave((select id from public.game_rooms where code = v_code));
  v_code := public.room_create('double_six', 'Test', '{}'::jsonb); select id into v_rid from public.game_rooms where code = v_code;
  v_e := pg_temp.err(format('select public.room_set_stake(%L, 5000000)', v_rid));
  perform pg_temp.ok(v_e like 'This table is closed%', 'room 5M closed: ' || v_e);
  perform public.room_set_stake(v_rid, 100);
  perform pg_temp.as_user('f'); perform public.admin_game_settings_save('kat', '{"modes": {"room": false}}', null);
  perform pg_temp.as_user('c');
  v_e := pg_temp.err($q$select public.room_create('kat', 'Kat', '{}'::jsonb)$q$);
  perform pg_temp.ok(v_e like 'Kat is not open for friends%', 'kat rooms hidden: ' || v_e);
  raise notice 'game settings: ok';
end $$;
