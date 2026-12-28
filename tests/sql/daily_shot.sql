-- The Daily Shot (0091), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/daily_shot.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "daily shot: ok".
-- a: a player. b: a friend of a. c: someone else. g: a guest. f: the owner of the admin panel.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000091' || lpad(ascii(c)::text, 3, '0'))::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.coins(c text) returns bigint language sql as $$ select coins from public.player_progress where user_id = pg_temp.id(c) $$;

begin;
insert into auth.users (id, email, is_anonymous) select pg_temp.id(c), case when c <> 'g' then c || '@shot.test' end, c = 'g' from unnest(array['a', 'b', 'c', 'f', 'g']) c;
insert into public.profiles (user_id, name, friend_code) select pg_temp.id(c), upper(c) || ' player', 'SHOT' || upper(c) || 'K' from unnest(array['a', 'b', 'c', 'g']) c on conflict (user_id) do update set name = excluded.name;
insert into public.admin_staff (user_id, role_id) select pg_temp.id('f'), id from public.admin_roles where key = 'owner' on conflict do nothing;
insert into public.friendships (requester_id, addressee_id, status) values (pg_temp.id('a'), pg_temp.id('b'), 'accepted');
select private.ensure_progress(pg_temp.id(c)) from unnest(array['a', 'b', 'c', 'g']) c;
update public.player_progress set last_seen = now();

-- The clock is ours here. 2026-01-05 is a Monday.
select set_config('t.now', '2026-01-05 12:00', false);
create or replace function private.today() returns date language sql stable set search_path = '' as $$ select current_setting('t.now')::timestamp::date $$;
create or replace function private.daily_shot_open() returns date language sql stable set search_path = '' as $$
  select (current_setting('t.now')::timestamp - interval '5 minutes')::date $$;
create or replace function pg_temp.at(t text) returns void language sql as $$ select set_config('t.now', t, false)::text is not null $$;

-- Two weeks of shots that are no secret: challenges of the training. Shot n of the list has n in the black piece's x.
create temp table list as select jsonb_agg(case when i % 7 = 0
    then '{"pieces": [[1,923,105],[3,240,330]], "par": 2, "answer": [{"x":728,"y":860,"vx":281.37,"vy":-1269.18},{"x":500,"y":860,"vx":-553.51,"vy":-1176.28}]}'::jsonb
    else jsonb_build_object('pieces', jsonb_build_array('[1,57,128]'::jsonb, jsonb_build_array(2, 700 + i, 100)), 'par', 1,
      'answer', '[{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]'::jsonb) end order by i) as v
  from generate_series(1, 14) i;

do $$
declare v jsonb; q text; n bigint; d date;
  l constant jsonb := (select x.v from list x);
  hit constant jsonb := '[{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]';
  miss constant jsonb := '[{"x":500,"y":860,"vx":0,"vy":-300}]';
begin
  -- Closed: the tables to everyone, the functions to who isn't signed in.
  foreach q in array array['daily_shots', 'daily_shot_tries', 'daily_shot_results', 'daily_shot_players'] loop
    perform pg_temp.ok(not has_table_privilege('authenticated', 'public.' || q, 'select, insert, update, delete')
      and not has_table_privilege('anon', 'public.' || q, 'select, insert, update, delete'), q || ' is closed');
  end loop;
  foreach q in array array['public.daily_shot()', 'public.daily_shot_save(date, jsonb)', 'public.daily_shot_board(date)', 'public.daily_shot_remind(boolean)'] loop
    perform pg_temp.ok(not has_function_privilege('anon', q, 'execute') and has_function_privilege('authenticated', q, 'execute'), 'only signed in: ' || q);
  end loop;
  foreach q in array array['private.daily_shots_add(date, jsonb)', 'private.daily_shot_json(uuid)', 'private.notify_daily_shot()', 'private.daily_shot_stars(jsonb, int, jsonb)'] loop
    perform pg_temp.ok(not has_function_privilege('authenticated', q, 'execute'), 'not from outside: ' || q);
  end loop;
  perform set_config('request.jwt.claims', '', false);
  foreach q in array array['public.daily_shot()', 'public.daily_shot_save(''2026-01-05'', ''[]'')', 'public.daily_shot_board()', 'public.daily_shot_remind(true)'] loop
    perform pg_temp.ok(pg_temp.err('select ' || q) = 'Sign in first', 'nobody: ' || q);
  end loop;

  -- Without shots there is nothing to play, and nobody is reminded of it.
  perform pg_temp.as_user('a');
  v := public.daily_shot();
  perform pg_temp.ok(v = '{"today": null, "tries": [], "best": null, "streak": 0, "coins": 20, "weekCoins": 50, "reminder": true, "last": null}', 'nothing yet: ' || v::text);
  perform pg_temp.ok(pg_temp.err(format('select public.daily_shot_save(%L, %L)', '2026-01-05', hit)) = 'There is no shot that day', 'no shot');
  perform private.notify_daily_shot();
  perform pg_temp.ok(not exists (select 1 from public.notifications where kind = 'daily_shot'), 'no shot, no reminder');

  -- Filling the days: whole weeks, each with an answer that works, and the weekday stays when it begins on a Wednesday.
  perform pg_temp.ok(pg_temp.err(format('select private.daily_shots_add(%L, %L)', '2026-01-07', l - 0)) = 'The list needs whole weeks', 'half a week');
  perform pg_temp.ok(pg_temp.err(format('select private.daily_shots_add(%L, %L)', '2026-01-04', l)) = 'That day has begun or is over', 'too late');
  perform pg_temp.ok(pg_temp.err(format('select private.daily_shots_add(%L, %L)', '2026-01-07', jsonb_set(l, '{3,answer}', miss))) = 'The answer of shot 4 doesn''t solve it', 'a wrong answer');
  perform pg_temp.ok(not exists (select 1 from public.daily_shots), 'none of a list with a wrong answer');
  perform pg_temp.ok(private.daily_shots_add('2026-01-07', l) = 14, 'fourteen days');
  perform pg_temp.ok((select pieces = l -> 2 -> 'pieces' from public.daily_shots where day = '2026-01-07')
    and (select pieces = l -> 13 -> 'pieces' from public.daily_shots where day = '2026-01-18')
    and (select pieces = l -> 1 -> 'pieces' from public.daily_shots where day = '2026-01-20')
    and (select count(*) = 14 and max(day) = '2026-01-20' from public.daily_shots), 'each on its weekday, and none left out');
  perform pg_temp.ok((select bool_and(par = 2) from public.daily_shots where extract(isodow from day) = 7), 'the hard ones on Sundays');
  perform pg_temp.ok(pg_temp.err(format('select private.daily_shots_add(%L, %L)', '2026-01-14', l)) = 'There are shots from that day on already', 'not over others');

  -- The first day. No answer, and not a word of tomorrow.
  perform pg_temp.at('2026-01-07 09:00');
  v := public.daily_shot();
  perform pg_temp.ok(v -> 'today' ->> 'day' = '2026-01-07' and v -> 'today' ->> 'number' = '1' and v -> 'today' ->> 'par' = '1'
    and v -> 'today' -> 'pieces' = l -> 2 -> 'pieces' and (v -> 'today' ->> 'ends')::timestamptz = '2026-01-08 00:00+05', 'today: ' || v::text);
  perform pg_temp.ok(v -> 'last' = 'null' and v::text not like '%answer%' and v::text not like '%-360.51%', 'no answer in it');
  perform pg_temp.ok(pg_temp.err($q$select public.daily_shot_board('2026-01-08')$q$) = 'That day hasn''t begun', 'no board of tomorrow');
  perform pg_temp.ok(pg_temp.err(format('select public.daily_shot_save(%L, %L)', '2026-01-08', hit)) = 'That day is over', 'not tomorrow''s');

  -- What isn't a try is refused and costs none.
  foreach q in array array['[]', 'null', '{}', '"x"', '[1,2,3,4]'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.daily_shot_save(%L, %L)', '2026-01-07', q)) = 'That isn''t a try', 'refused: ' || q);
  end loop;
  perform pg_temp.ok(public.daily_shot() -> 'tries' = '[]', 'and none was used');

  -- A try that fails counts, sending it twice doesn't, and a claim that isn't true is only a try that failed.
  n := pg_temp.coins('a');
  v := public.daily_shot_save('2026-01-07', miss || miss || miss);
  perform pg_temp.ok(v -> 'tries' = '[{"shots": 3, "stars": 0}]' and v -> 'best' = 'null' and v ->> 'won' = '0', 'a failed try: ' || v::text);
  v := public.daily_shot_save('2026-01-07', miss || miss || miss);
  perform pg_temp.ok(jsonb_array_length(v -> 'tries') = 1, 'the same one again');
  -- Solved with the second try and one shot too many: two stars and the day's coins.
  v := public.daily_shot_save('2026-01-07', miss || hit);
  perform pg_temp.ok(v -> 'best' = '{"shots": 2, "try": 2, "stars": 2}' and v ->> 'won' = '20' and v ->> 'bonus' = '0' and v ->> 'streak' = '1', 'solved: ' || v::text);
  perform pg_temp.ok(pg_temp.coins('a') = n + 20, 'twenty coins');
  -- Better with the third. The coins don't come again.
  v := public.daily_shot_save('2026-01-07', hit);
  perform pg_temp.ok(v -> 'best' = '{"shots": 1, "try": 3, "stars": 3}' and v ->> 'won' = '0' and jsonb_array_length(v -> 'tries') = 3, 'better: ' || v::text);
  perform pg_temp.ok(pg_temp.coins('a') = n + 20, 'once');
  perform pg_temp.ok(pg_temp.err(format('select public.daily_shot_save(%L, %L)', '2026-01-07', miss || miss)) = 'You''ve had your three tries', 'no fourth');
  perform pg_temp.ok((select count(*) = 1 from public.wallet_log where user_id = pg_temp.id('a') and why = 'shot:day'), 'in the wallet''s list');

  -- The board: fewest shots, then fewest tries, and the same place for the same result.
  perform pg_temp.as_user('b'); perform public.daily_shot_save('2026-01-07', hit);
  perform pg_temp.as_user('c'); perform public.daily_shot_save('2026-01-07', hit);
  perform pg_temp.as_user('g'); perform public.daily_shot_save('2026-01-07', miss || hit);
  perform pg_temp.as_user('a');
  v := public.daily_shot_board();
  perform pg_temp.ok(v ->> 'day' = '2026-01-07' and v ->> 'players' = '4', 'who played: ' || v::text);
  perform pg_temp.ok(jsonb_path_query_array(v, '$.friends[*].place') = '[1, 2]' and v -> 'friends' -> 0 ->> 'name' = 'B player'
    and v -> 'friends' -> 1 ->> 'id' = pg_temp.id('a')::text, 'friends: ' || v::text);
  perform pg_temp.ok(jsonb_path_query_array(v, '$.everyone[*].place') = '[1, 1, 3]' and not v::text like '%G player%', 'everyone, without the guest: ' || v::text);
  perform pg_temp.as_user('g');
  v := public.daily_shot_board('2026-01-07');
  perform pg_temp.ok(jsonb_path_query_array(v, '$.everyone[*].place') = '[1, 1, 3, 4]' and jsonb_path_query_array(v, '$.friends[*].name') = '["G player"]', 'a guest sees where they are');

  -- Four minutes past midnight a try of the day before still counts, and its answer still isn't there.
  perform pg_temp.at('2026-01-08 00:04');
  v := public.daily_shot();
  perform pg_temp.ok(v -> 'today' ->> 'number' = '2' and v -> 'last' = 'null' and v -> 'tries' = '[]' and v -> 'best' = 'null', 'a new day: ' || v::text);
  perform pg_temp.as_user('g');
  v := public.daily_shot_save('2026-01-07', hit);
  perform pg_temp.ok((select shots = 1 and try = 2 from public.daily_shot_results where user_id = pg_temp.id('g') and day = '2026-01-07'), 'a late one');
  perform pg_temp.at('2026-01-08 00:05');
  perform pg_temp.ok(pg_temp.err(format('select public.daily_shot_save(%L, %L)', '2026-01-07', miss || miss)) = 'That day is over', 'too late');
  perform pg_temp.as_user('a');
  v := public.daily_shot();
  perform pg_temp.ok(v -> 'last' -> 'answer' = hit and v -> 'last' ->> 'number' = '1' and v -> 'last' -> 'best' = '{"shots": 1, "try": 3, "stars": 3}', 'now the answer: ' || v::text);
  perform pg_temp.ok(v ->> 'streak' = '1', 'the streak holds until tonight');

  -- Seven days in a row pay the bonus, once, and the eighth day doesn't.
  n := pg_temp.coins('a');
  for i in 1 .. 7 loop
    d := date '2026-01-07' + i;
    perform pg_temp.at(d || ' 10:00');
    v := public.daily_shot_save(d, l -> ((i + 2) % 14) -> 'answer');
    perform pg_temp.ok(v ->> 'streak' = (i + 1)::text and v ->> 'won' = '20' and v ->> 'bonus' = case when i = 6 then '50' else '0' end, 'day ' || i || ': ' || v::text);
  end loop;
  perform pg_temp.ok(pg_temp.coins('a') = n + 7 * 20 + 50, 'a week pays');
  -- A day left out begins again.
  perform pg_temp.at('2026-01-16 10:00');
  perform pg_temp.ok(public.daily_shot() ->> 'streak' = '0', 'missed');
  perform pg_temp.ok(public.daily_shot_save('2026-01-16', hit) ->> 'streak' = '1', 'from the start');

  -- The reminder: only who has it in their app, was there lately, hasn't played and didn't switch it off.
  perform pg_temp.as_user('b'); perform public.daily_shot();
  perform pg_temp.as_user('c'); perform public.daily_shot(); perform public.daily_shot_remind(false);
  perform pg_temp.as_user('g'); perform public.daily_shot_remind(false);
  perform pg_temp.ok(public.daily_shot() ->> 'reminder' = 'false', 'switched off');
  perform private.notify_daily_shot();
  perform pg_temp.ok((select array_agg(user_id) = array[pg_temp.id('b')] from public.notifications where kind = 'daily_shot'), 'only b');
  update public.notifications set read_at = now(), created_at = now() - interval '1 hour' where kind = 'daily_shot';
  perform private.notify_daily_shot();
  perform pg_temp.ok((select count(*) = 1 and bool_and(read_at is not null) from public.notifications where kind = 'daily_shot'), 'once a day');
  perform pg_temp.at('2026-01-17 18:00');
  update public.player_progress set last_seen = now() - interval '8 days' where user_id = pg_temp.id('a');
  perform private.notify_daily_shot();
  perform pg_temp.ok((select count(*) = 1 and bool_and(read_at is null and user_id = pg_temp.id('b')) from public.notifications where kind = 'daily_shot'), 'again the next day, but not to who left');
  perform pg_temp.as_user('b'); perform public.daily_shot_save('2026-01-17', miss);
  perform pg_temp.ok((select read_at is not null from public.notifications where kind = 'daily_shot'), 'played, so read');
  perform pg_temp.as_user('c'); perform public.daily_shot_remind(true);
  update public.app_control set features = '{"daily_shot": false}';
  perform private.notify_daily_shot();
  perform pg_temp.ok((select count(*) = 1 from public.notifications where kind = 'daily_shot'), 'nothing while it is switched off');

  -- The admin panel sets both rewards. Other settings stay.
  perform pg_temp.as_user('f');
  perform set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"aal": "aal2"}')::text, false);
  v := public.admin_economy_settings_save('{"dailyShotCoins": 35, "dailyShotWeekCoins": 0}');
  perform pg_temp.ok(v ->> 'dailyShotCoins' = '35' and v ->> 'dailyShotWeekCoins' = '0' and v -> 'trainingCoins' = (select to_jsonb(training_coins) from public.economy_config), 'set: ' || v::text);
  perform pg_temp.ok(pg_temp.err($q$select public.admin_economy_settings_save('{"dailyShotCoins": -1}')$q$) like 'Daily Shot coins%', 'not below zero');
  perform pg_temp.as_user('b');
  perform pg_temp.ok(pg_temp.err($q$select public.admin_economy_settings_save('{"dailyShotCoins": 5}')$q$) <> 'none', 'only staff');
  v := public.daily_shot_save('2026-01-17', hit);
  perform pg_temp.ok(v ->> 'won' = '35', 'the new amount');
  perform pg_temp.ok(public.app_config() -> 'features' ->> 'daily_shot' = 'false', 'the app hears of the switch');
  raise notice 'daily shot: ok';
end $$;
rollback;
\echo daily shot: ok
