-- No "Your turn" phone alert while the player has that game on screen (0074), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/quiet_alerts.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
create or replace function pg_temp.as_user(c uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.as_server() returns void language sql as $$
  select set_config('request.jwt.claims', '', false)::text is not null $$;
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); x uuid := gen_random_uuid();
  v_code text; rid uuid; sa smallint; sb smallint; n int; begin
  insert into auth.users (id) values (a), (b), (x);
  perform private.ensure_progress(u) from unnest(array[a, b, x]) u;
  update public.player_progress set coins = 1000 where user_id in (a, b, x);
  insert into private.push_config (id, function_url, hook_secret) values (1, 'https://example.invalid/send-push', 's')
    on conflict (id) do nothing;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
    (a, 'https://push.example/' || a, 'k', 'a'), (b, 'https://push.example/' || b, 'k', 'a');

  perform pg_temp.as_user(a); v_code := public.quick_match('double_six', false, 100);
  perform pg_temp.as_user(b); perform public.quick_match('double_six', false, 100);
  select id into rid from public.game_rooms where code = v_code;
  perform pg_temp.as_user(a); perform public.room_loaded(rid);
  perform pg_temp.as_user(b); perform public.room_loaded(rid);
  select seat into sa from public.room_players where room_id = rid and user_id = a;
  select seat into sb from public.room_players where room_id = rid and user_id = b;

  -- 1. A has the room on screen: no alert when the turn comes to them.
  perform pg_temp.as_user(a); perform public.room_here(rid);
  perform pg_temp.as_server();
  delete from private.push_log;
  update public.game_rooms set turn_seat = sb where id = rid;
  update public.game_rooms set turn_seat = sa where id = rid;
  if exists (select 1 from private.push_log where user_id = a and tag = 'turn:' || rid) then raise exception 'alert sent while the game was on screen'; end if;
  if not exists (select 1 from private.push_log where user_id = b and tag = 'turn:' || rid) then raise exception 'B (not looking) got no alert'; end if;
  raise notice 'quiet alerts: no alert while on screen, others still get it: ok';

  -- 2. A puts the app away: the next turn alerts them again.
  perform pg_temp.as_user(a); perform public.room_here(rid, false);
  if exists (select 1 from private.room_here where user_id = a) then raise exception 'here not cleared'; end if;
  perform pg_temp.as_server(); delete from private.push_log;
  update public.game_rooms set turn_seat = sb where id = rid;
  update public.game_rooms set turn_seat = sa where id = rid;
  if not exists (select 1 from private.push_log where user_id = a and tag = 'turn:' || rid) then raise exception 'no alert after leaving'; end if;
  raise notice 'quiet alerts: alert again once the app is put away: ok';

  -- 3. A heartbeat older than 40 seconds (phone locked without saying so) doesn't hold the alert back.
  perform pg_temp.as_user(a); perform public.room_here(rid);
  update private.room_here set at = now() - interval '1 minute' where user_id = a;
  perform pg_temp.as_server(); delete from private.push_log;
  update public.game_rooms set turn_seat = sb where id = rid;
  update public.game_rooms set turn_seat = sa where id = rid;
  if not exists (select 1 from private.push_log where user_id = a and tag = 'turn:' || rid) then raise exception 'stale heartbeat held the alert'; end if;
  raise notice 'quiet alerts: old heartbeat expires: ok';

  -- 4. Someone not in the room can't mark themselves here; nobody signed in does nothing.
  perform pg_temp.as_user(x); perform public.room_here(rid);
  if exists (select 1 from private.room_here where user_id = x) then raise exception 'outsider marked here'; end if;
  perform pg_temp.as_server(); perform public.room_here(rid);
  select count(*) into n from private.room_here; if n <> 1 then raise exception 'rows: %', n; end if;
  raise notice 'quiet alerts: only players in the room: ok';
end $$;
