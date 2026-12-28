-- Carrom training (0089, 0090), on a local Postgres.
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
create or replace function pg_temp.stars(p text, q text) returns int language sql as $$ select private.training_stars_for(c, q::jsonb) from public.training_challenges c where c.id = p $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@training.test' from unnest(array['a', 'b', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select pg_temp.id('f'), id from public.admin_roles where key = 'owner' on conflict do nothing;

-- The shots that "Show me" plays, from carrom_lessons.dart.
create temp table solved (id text, shots jsonb);
insert into solved values
  ('carrom-1-01', '[{"x":272,"y":860,"vx":-360.51,"vy":-1249.01}]'),
  ('carrom-1-02', '[{"x":728,"y":860,"vx":360.51,"vy":-1249.01}]'),
  ('carrom-1-03', '[{"x":500,"y":860,"vx":632.24,"vy":-1135.9}]'),
  ('carrom-1-04', '[{"x":620,"y":860,"vx":411.65,"vy":-1095.19}]'),
  ('carrom-1-05', '[{"x":380,"y":860,"vx":681.41,"vy":-1403.31}]'),
  ('carrom-1-06', '[{"x":620,"y":860,"vx":573.96,"vy":-1166.44}]'),
  ('carrom-1-07', '[{"x":500,"y":860,"vx":-412.5,"vy":-1232.82}]'),
  ('carrom-1-08', '[{"x":500,"y":860,"vx":-588.17,"vy":-1159.34}]'),
  ('carrom-1-09', '[{"x":728,"y":860,"vx":281.37,"vy":-1269.18},{"x":500,"y":860,"vx":-553.51,"vy":-1176.28}]'),
  ('carrom-1-10', '[{"x":272,"y":860,"vx":-281.37,"vy":-1269.18},{"x":500,"y":860,"vx":817.42,"vy":-1328.69},{"x":440,"y":860,"vx":250.28,"vy":-1275.68}]'),
  ('carrom-2-01', '[{"x":380,"y":860,"vx":703.37,"vy":-1392.43}]'),
  ('carrom-2-02', '[{"x":680,"y":860,"vx":-829.4,"vy":-1907.48}]'),
  ('carrom-2-03', '[{"x":500,"y":860,"vx":570.8,"vy":-1021.32}]'),
  ('carrom-2-04', '[{"x":272,"y":860,"vx":-934.58,"vy":-1858.21}]'),
  ('carrom-2-05', '[{"x":320,"y":860,"vx":-371.91,"vy":-2046.48}]'),
  ('carrom-2-06', '[{"x":728,"y":860,"vx":-276.02,"vy":-1667.31}]'),
  ('carrom-2-07', '[{"x":620,"y":860,"vx":-767.24,"vy":-1505.8},{"x":620,"y":860,"vx":-711.55,"vy":-1532.9}]'),
  ('carrom-2-08', '[{"x":680,"y":860,"vx":371.91,"vy":-2046.48},{"x":500,"y":860,"vx":-468.41,"vy":-1072.14}]'),
  ('carrom-2-09', '[{"x":500,"y":860,"vx":-313.78,"vy":-1660.62}]'),
  ('carrom-2-10', '[{"x":500,"y":860,"vx":660.34,"vy":-1555.65},{"x":272,"y":860,"vx":-382.84,"vy":-1105.59},{"x":500,"y":860,"vx":-591.85,"vy":-1582.98}]'),
  ('carrom-3-01', '[{"x":728,"y":860,"vx":564.13,"vy":-1593.06},{"x":272,"y":860,"vx":-428.81,"vy":-1088.59}]'),
  ('carrom-3-02', '[{"x":500,"y":860,"vx":777.74,"vy":-1500.41}]'),
  ('carrom-3-03', '[{"x":380,"y":860,"vx":-217.66,"vy":-1675.92},{"x":272,"y":860,"vx":-411.65,"vy":-1095.19},{"x":272,"y":860,"vx":-203.17,"vy":-1152.23}]'),
  ('carrom-3-04', '[{"x":500,"y":860,"vx":530.65,"vy":-1604.53},{"x":380,"y":860,"vx":-432.6,"vy":-1087.09}]'),
  ('carrom-3-05', '[{"x":500,"y":860,"vx":-47.19,"vy":-1689.34},{"x":500,"y":860,"vx":-538.43,"vy":-1038.74},{"x":380,"y":860,"vx":-472.15,"vy":-1070.5}]'),
  ('carrom-3-06', '[{"x":320,"y":860,"vx":-371.91,"vy":-2046.48},{"x":620,"y":860,"vx":566.91,"vy":-1592.08}]'),
  ('carrom-3-07', '[{"x":728,"y":860,"vx":283.05,"vy":-1135.25},{"x":380,"y":860,"vx":-483.33,"vy":-1065.5},{"x":620,"y":860,"vx":-782.97,"vy":-1497.68}]'),
  ('carrom-3-08', '[{"x":500,"y":860,"vx":620.01,"vy":-992.22},{"x":620,"y":860,"vx":572.58,"vy":-1020.32},{"x":380,"y":860,"vx":730.22,"vy":-1524.1},{"x":500,"y":860,"vx":644.06,"vy":-976.77}]'),
  ('carrom-3-09', '[{"x":728,"y":860,"vx":261.2,"vy":-1140.47},{"x":620,"y":860,"vx":220.59,"vy":-1675.54},{"x":728,"y":860,"vx":-983.79,"vy":-1374.14},{"x":380,"y":860,"vx":-403.12,"vy":-1641.22}]'),
  ('carrom-3-10', '[{"x":500,"y":860,"vx":570.8,"vy":-1021.32},{"x":500,"y":860,"vx":-785.58,"vy":-1496.32},{"x":380,"y":860,"vx":411.71,"vy":-1639.08},{"x":500,"y":860,"vx":-714.22,"vy":-1531.66},{"x":728,"y":860,"vx":-969.34,"vy":-1384.37}]');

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
    perform pg_temp.ok((v ->> 'won')::int = case s.id when 'carrom-3-01' then 300 when 'carrom-2-01' then 200 when 'carrom-1-02' then 100 else 0 end, 'the prize with the last one: ' || s.id || ' ' || (v ->> 'won'));
  end loop;
  perform pg_temp.ok((select count(*) from public.training_challenges) = (select count(*) from solved), 'all of them were tried');
  perform pg_temp.ok(v -> 'paid' = '{"1": 100, "2": 200, "3": 300}' and pg_temp.coins('a') = n + 600, 'paid all three');
  perform pg_temp.ok((select why = 'training:1' and coins = 100 from public.wallet_log where user_id = pg_temp.id('a') order by id desc limit 1), 'in the wallet''s list');
  for s in select * from solved loop perform public.training_save(s.id, s.shots); end loop;
  perform pg_temp.ok(pg_temp.coins('a') = n + 600 and (select count(*) from public.wallet_log where user_id = pg_temp.id('a') and why like 'training:%') = 3, 'never paid twice');

  -- The queen. In 3-04 she goes in and then the white one covers her. The white one first doesn't count, and a miss after
  -- the queen brings her back to the middle, from where these shots don't solve it.
  select shots -> 0 as queen, shots -> 1 as cover into s from solved where id = 'carrom-3-04';
  foreach q in array array[format('[%s]', s.queen), format('[%s]', s.cover), format('[%s,%s]', s.cover, s.cover), format('[%s,%s,%s]', s.queen, miss, s.cover), format('[%s,%s,%s]', s.queen, s.queen, s.cover)] loop
    perform pg_temp.ok(pg_temp.stars('carrom-3-04', q) is null, 'the queen isn''t covered: ' || q);
  end loop;
  perform pg_temp.ok(pg_temp.stars('carrom-3-04', format('[%s,%s,%s]', s.cover, s.queen, s.cover)) = 2, 'the white one was too early and came back');
  perform pg_temp.ok(pg_temp.stars('carrom-3-04', format('[%s,%s,%s]', miss, s.queen, s.cover)) = 2, 'a shot more');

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
  perform pg_temp.ok(public.my_training() -> 'paid' = '{"1": 100, "2": 200, "3": 300}' and public.my_training() -> 'prizes' = '[150, 0, 500]', 'paid is paid');
  perform pg_temp.as_user('b');
  perform public.my_progress();
  n := pg_temp.coins('b');
  for s in select * from solved loop v := public.training_save(s.id, s.shots); end loop;
  perform pg_temp.ok(pg_temp.coins('b') - n = 650, 'the new prizes');
end $$;
\echo carrom training: ok
