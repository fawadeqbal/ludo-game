-- Tournament settings from the admin panel (0062), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/tournament_settings.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "tournament settings: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000040' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000040' || c)::uuid, c || '@ts' from unnest(array['a', 'b', 'c', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000040f'::uuid, id from public.admin_roles where key = 'owner'
  on conflict do nothing;
do $$
declare v_code text; v_id uuid; v_e text; v jsonb;
begin
  -- defaults: tournaments on, free on, nine fees, the 70% split
  v := public.app_config() -> 'games' -> 'kat';
  perform pg_temp.ok((v -> 'modes' ->> 'tournament')::boolean and (v ->> 'tfree')::boolean and (v ->> 'tsplit')::int = 70
    and jsonb_array_length(v -> 'tfees') = 9, 'defaults: ' || v::text);
  perform pg_temp.as_user('a');
  insert into public.player_progress (user_id, coins) values ('00000000-0000-0000-0000-00000000040a', 0), ('00000000-0000-0000-0000-00000000040b', 0) on conflict (user_id) do nothing;
  update public.player_progress set coins = 2000000 where user_id in ('00000000-0000-0000-0000-00000000040a', '00000000-0000-0000-0000-00000000040b');
  -- a big fee that is open
  v_code := public.tournament_create('Big Cup', 'kat', '{}'::jsonb, 4);
  select id into v_id from public.tournaments where code = v_code;
  perform public.tournament_set_fee(v_id, 100000);
  perform pg_temp.ok((select entry_fee = 100000 and pot = 100000 from public.tournaments where id = v_id), '100K fee set');
  v_e := pg_temp.err(format('select public.tournament_set_fee(%L, 777)', v_id));
  perform pg_temp.ok(v_e = 'This entry fee is closed. Pick another one', 'unknown fee: ' || v_e);
  -- staff close the 100K fee and free tournaments
  perform pg_temp.as_user('b');
  v_e := pg_temp.err($q$select public.admin_game_settings_save('kat', '{"tfree": false}')$q$);
  perform pg_temp.ok(v_e <> 'none', 'players can''t save: ' || v_e);
  perform pg_temp.as_user('f');
  v_e := pg_temp.err($q$select public.admin_game_settings_save('kat', '{"tfree": false, "tfees": []}')$q$);
  perform pg_temp.ok(v_e = 'Keep free tournaments or at least one entry fee open', 'something stays open: ' || v_e);
  v_e := pg_temp.err($q$select public.admin_game_settings_save('kat', '{"tfees": [{"coins": 50}, {"coins": 50}]}')$q$);
  perform pg_temp.ok(v_e = 'The 50 entry fee is in the list twice', 'duplicate fee: ' || v_e);
  perform public.admin_game_settings_save('kat', '{"tfree": false, "tfees": [{"coins": 1000, "on": true}, {"coins": 100000, "on": false}, {"coins": 5000000}]}', 'test');
  v := public.app_config() -> 'games' -> 'kat';
  perform pg_temp.ok(v -> 'tfees' = '[1000, 5000000]'::jsonb and not (v ->> 'tfree')::boolean and (v ->> 'tsplit')::int = 70, 'saved: ' || v::text);
  perform pg_temp.ok(exists (select 1 from public.admin_audit where action = 'game.settings' and summary like 'Kat:%Free tournaments off%'), 'audit');
  -- the draw refuses a closed fee
  perform pg_temp.as_user('b'); perform public.tournament_join(v_code);
  perform pg_temp.as_user('a');
  v_e := pg_temp.err(format('select public.tournament_start(%L)', v_id));
  perform pg_temp.ok(v_e = 'This entry fee is closed now. Pick another one before the draw', 'closed fee at draw: ' || v_e);
  -- a free kat tournament can't be drawn now
  v_code := public.tournament_create('Free Cup', 'kat', '{}'::jsonb, 4);
  v_e := pg_temp.err(format('select public.tournament_set_fee(%L, 0)', (select id from public.tournaments where code = v_code)));
  perform pg_temp.ok(v_e = 'Free tournaments are closed for this game. Pick an entry fee', 'free closed: ' || v_e);
  -- reopen 100K: draw, finish, champion gets the Seasons page split (70%)
  perform pg_temp.as_user('f');
  perform public.admin_game_settings_save('kat', '{"tfees": [{"coins": 1000}, {"coins": 100000}]}', null);
  perform pg_temp.as_user('a'); perform public.tournament_start(v_id);
  update public.tournament_players set out_round = 1 where tournament_id = v_id and user_id = '00000000-0000-0000-0000-00000000040a';
  update public.tournaments set status = 'finished', champion_id = '00000000-0000-0000-0000-00000000040b', champion_name = 'b' where id = v_id;
  -- prizes wait in the stash
  perform pg_temp.ok((select sum(coins) from public.stash where user_id = '00000000-0000-0000-0000-00000000040b' and source like 'prize:%') = 140000, 'champion takes 70% of 200K');
  perform pg_temp.ok((select sum(coins) from public.stash where user_id = '00000000-0000-0000-0000-00000000040a' and source like 'prize:%') = 60000, 'runner-up takes 30%');
  -- hiding tournaments for a game
  perform pg_temp.as_user('f'); perform public.admin_game_settings_save('snakes', '{"modes": {"tournament": false}}', null);
  perform pg_temp.as_user('a');
  v_e := pg_temp.err($q$select public.tournament_create('No Cup', 'snakes', '{}'::jsonb, 4)$q$);
  perform pg_temp.ok(v_e = 'Snakes and ladders is not open for tournaments right now', 'hidden: ' || v_e);
  raise notice 'tournament settings: ok';
end $$;
