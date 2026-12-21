-- Quick match is coin tables only and every coin table is ranked (0070), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/coin_ranked.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
create or replace function pg_temp.as_user(c uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false)::text is not null $$;
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); v_code text; rid uuid; ok boolean; m text; st bigint; pa int; pb int; begin
  insert into auth.users (id) values (a), (b);
  perform private.ensure_progress(a); perform private.ensure_progress(b);
  update public.player_progress set coins = 1000 where user_id in (a, b);
  perform pg_temp.as_user(a);
  ok := false; begin perform public.quick_match('double_six', false, 0); exception when others then ok := true; end;
  if not ok then raise exception 'the free quick table is still open'; end if;
  ok := false; begin perform public.quick_match('double_six', true, 0); exception when others then ok := true; end;
  if not ok then raise exception 'free Ranked is still open'; end if;
  v_code := public.quick_match('double_six', false, 100);
  perform pg_temp.as_user(b);
  if public.quick_match('double_six', false, 100) <> v_code then raise exception 'not matched at the same table'; end if;
  select id into rid from public.game_rooms g where g.code = v_code;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at, finished_at)
  values (rid, v_code, 'Quick match · 100 coins', 'double_six', 1, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('user_id', a, 'name', 'A', 'seat', 0, 'score', 30, 'rank', 1, 'results', '[]'::jsonb),
                      jsonb_build_object('user_id', b, 'name', 'B', 'seat', 1, 'score', 10, 'rank', 2, 'results', '[]'::jsonb)),
    array[a, b], array['A'], 30, now(), now());
  select mode, stake into m, st from public.game_results where room_id = rid;
  if m <> 'coins' or st <> 100 then raise exception 'game not labelled as a coin table: % %', m, st; end if;
  select points into pa from public.rank_points where user_id = a; select points into pb from public.rank_points where user_id = b;
  if pa is distinct from 25 or pb is distinct from 0 then raise exception 'coin table did not count for ranked: % %', pa, pb; end if;
  raise notice 'coin ranked: ok';
end $$;
