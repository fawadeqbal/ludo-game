-- Carrom training (0089), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/carrom_training.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "carrom training: ok".
-- a, b: players. f: the owner of the admin panel.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000089' || lpad(ascii(c)::text, 3, '0'))::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.coins(c text) returns bigint language sql as $$ select coins from public.player_progress where user_id = pg_temp.id(c) $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@training.test' from unnest(array['a', 'b', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select pg_temp.id('f'), id from public.admin_roles where key = 'owner' on conflict do nothing;

-- The shots that "Show me" plays, from carrom_lessons.dart.
create temp table solved (id text, shots jsonb);
insert into solved values
  ('carrom-1-01', '[{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]'),
  ('carrom-1-02', '[{"x":728,"y":860,"vx":360.51,"vy":-1249.01}]'),
  ('carrom-1-03', '[{"x":500,"y":860,"vx":632.24,"vy":-1135.9}]'),
  ('carrom-1-04', '[{"x":620,"y":860,"vx":411.65,"vy":-1095.19}]'),
  ('carrom-1-05', '[{"x":440,"y":860,"vx":551.42,"vy":-1459.29}]'),
  ('carrom-1-06', '[{"x":620,"y":860,"vx":573.96,"vy":-1166.44}]'),
  ('carrom-1-07', '[{"x":500,"y":860,"vx":-412.5,"vy":-1232.82}]'),
  ('carrom-1-08', '[{"x":500,"y":860,"vx":-588.17,"vy":-1159.34}]'),
  ('carrom-1-09', '[{"x":728,"y":860,"vx":281.37,"vy":-1269.18},{"x":500,"y":860,"vx":-553.51,"vy":-1176.28}]'),
  ('carrom-1-10', '[{"x":272,"y":860,"vx":-281.37,"vy":-1269.18},{"x":500,"y":860,"vx":817.42,"vy":-1328.69},{"x":440,"y":860,"vx":250.28,"vy":-1275.68}]');

do $$
declare v jsonb; q text; s record; n bigint; miss constant text := '{"x":500,"y":860,"vx":0,"vy":-300}'; w constant text := 'Those shots don''t solve it';
begin
  -- Closed: the tables to everyone, the functions to who isn't signed in.
  foreach q in array array['training_challenges', 'training_stars', 'training_prizes'] loop
    perform pg_temp.ok(not has_table_privilege('authenticated', 'public.' || q, 'select, insert, update, delete')
      and not has_table_privilege('anon', 'public.' || q, 'select, insert, update, delete'), q || ' is closed');
  end loop;
  foreach q in array array['public.my_training()', 'public.training_save(text, jsonb)'] loop
    perform pg_temp.ok(not has_function_privilege('anon', q, 'execute') and has_function_privilege('authenticated', q, 'execute'), 'only signed in: ' || q);
  end loop;
  foreach q in array array['private.carrom_run(jsonb, float8, float8, float8, float8)', 'private.training_json(uuid)', 'private.training_stars_for(public.training_challenges, jsonb)'] loop
    perform pg_temp.ok(not has_function_privilege('authenticated', q, 'execute'), 'not from outside: ' || q);
  end loop;
  perform set_config('request.jwt.claims', '', false);
  perform pg_temp.ok(pg_temp.err('select public.my_training()') = 'Sign in first' and pg_temp.err($q$select public.training_save('carrom-1-01', '[]')$q$) = 'Sign in first', 'nobody');

  perform pg_temp.as_user('a');
  v := public.my_training();
  perform pg_temp.ok(v = '{"stars": {}, "paid": {}, "prizes": [100, 200, 300]}', 'nothing yet: ' || v::text);

  -- Shots that don't solve it are refused, whatever they look like, and leave nothing behind.
  foreach q in array array['[]', 'null', '{}', '"x"', '[{}]', '[1]', '[{"x":"a","y":860,"vx":0,"vy":-9}]', '[{"x":1e999,"y":860,"vx":0,"vy":-9}]', '[' || miss || ']',
      -- from beside the baseline, from in front of it, too hard, and down the board
      '[{"x":100,"y":860,"vx":-360.51,"vy":-1249.01}]', '[{"x":57,"y":300,"vx":0,"vy":-900}]', '[{"x":272,"y":860,"vx":-3605.1,"vy":-12490.1}]', '[{"x":272,"y":860,"vx":0,"vy":900}]',
      -- more shots than there are, the right one last
      '[' || miss || ',' || miss || ',' || miss || ',{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.training_save(%L, %L)', 'carrom-1-01', q)) = w, 'refused: ' || q);
  end loop;
  perform pg_temp.ok(pg_temp.err($q$select public.training_save('carrom-1-99', '[]')$q$) = 'That challenge isn''t there', 'no such challenge');
  perform pg_temp.ok(not exists (select 1 from public.training_stars), 'nothing was saved');
  -- The striker follows a straight, hard shot into the pocket: a foul, so the piece comes back.
  perform pg_temp.ok(pg_temp.err($q$select public.training_save('carrom-1-04', '[{"x":500,"y":860,"vx":1022.51,"vy":-1829.98}]')$q$) = w, 'a foul doesn''t count');

  -- A star less for every shot more, and a better try later takes its place. A worse one doesn't.
  v := public.training_save('carrom-1-01', ('[' || miss || ',' || miss || ',{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]')::jsonb);
  perform pg_temp.ok(v -> 'stars' ->> 'carrom-1-01' = '1' and v ->> 'won' = '0', 'three shots: ' || v::text);
  v := public.training_save('carrom-1-01', ('[' || miss || ',{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]')::jsonb);
  perform pg_temp.ok(v -> 'stars' ->> 'carrom-1-01' = '2', 'two shots');
  select public.training_save('carrom-1-01', shots) into v from solved where id = 'carrom-1-01';
  perform pg_temp.ok(v -> 'stars' ->> 'carrom-1-01' = '3', 'one shot');
  v := public.training_save('carrom-1-01', ('[' || miss || ',{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]')::jsonb);
  perform pg_temp.ok(v -> 'stars' ->> 'carrom-1-01' = '3', 'the best one stays');

  -- Every challenge can be solved with three stars. The prize comes with the last one, once.
  n := pg_temp.coins('a');
  for s in select * from solved order by id desc loop
    v := public.training_save(s.id, s.shots);
    perform pg_temp.ok(v -> 'stars' ->> s.id = '3', s.id || ' is solved');
    perform pg_temp.ok((v ->> 'won')::int = case when s.id = 'carrom-1-02' then 100 else 0 end, 'the prize with the last one: ' || s.id || ' ' || (v ->> 'won'));
  end loop;
  perform pg_temp.ok((select count(*) from public.training_challenges) = (select count(*) from solved), 'all of them were tried');
  perform pg_temp.ok(v -> 'paid' = '{"1": 100}' and pg_temp.coins('a') = n + 100, 'paid 100');
  perform pg_temp.ok((select why = 'training:1' and coins = 100 from public.wallet_log where user_id = pg_temp.id('a') order by id desc limit 1), 'in the wallet''s list');
  for s in select * from solved loop perform public.training_save(s.id, s.shots); end loop;
  perform pg_temp.ok(pg_temp.coins('a') = n + 100 and (select count(*) from public.wallet_log where user_id = pg_temp.id('a') and why like 'training:%') = 1, 'never paid twice');

  -- Another player has none of it.
  perform pg_temp.as_user('b');
  perform pg_temp.ok(public.my_training() -> 'stars' = '{}', 'their own');
  perform pg_temp.ok(pg_temp.err('select public.admin_economy_settings_save(''{"trainingCoins": [1, 1, 1]}'')') <> 'none', 'players don''t set prizes');

  -- The admin panel sets the prizes. Who was paid keeps what they got.
  perform pg_temp.as_user('f');
  perform set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"aal": "aal2"}')::text, false);
  v := public.admin_economy_settings_save('{"trainingCoins": [150, 0, 500]}', 'a test');
  perform pg_temp.ok(v -> 'trainingCoins' = '[150, 0, 500]' and v -> 'dailyCoins' = '[20, 25, 30, 35, 40, 50, 150]' and v ->> 'winCoins' = '15', 'saved: ' || v::text);
  foreach q in array array['[1, 2]', '[1, 2, -3]', '[1, 2, 100001]', '[1, 2, "x"]', '5'] loop
    perform pg_temp.ok(pg_temp.err(format('select public.admin_economy_settings_save(%L)', format('{"trainingCoins": %s}', q))) <> 'none', 'refused prizes: ' || q);
  end loop;
  v := public.admin_economy_settings_save('{"winCoins": 15}');
  perform pg_temp.ok(v -> 'trainingCoins' = '[150, 0, 500]', 'the others stay');
  perform pg_temp.as_user('a');
  perform pg_temp.ok(public.my_training() -> 'paid' = '{"1": 100}' and public.my_training() -> 'prizes' = '[150, 0, 500]', 'paid is paid');
  perform pg_temp.as_user('b');
  perform public.my_progress();
  n := pg_temp.coins('b');
  for s in select * from solved loop v := public.training_save(s.id, s.shots); end loop;
  perform pg_temp.ok(pg_temp.coins('b') - n = 150, 'the new prize');
end $$;
\echo carrom training: ok
