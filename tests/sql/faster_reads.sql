-- Faster reads (0084), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/faster_reads.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "faster reads: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000084' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000084' || c)::uuid, c || '@fr' from unnest(array['a', 'b']) c on conflict do nothing;

-- Thirty games: every kind, wins, losses, a forfeit, a game alone, and old ones from before this week.
begin;
set local session_replication_role = replica;
delete from public.game_results where room_code = 'FR0084';
insert into public.game_results (room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, finished_at)
select 'FR0084', 'Room', (array['double_six', 'snakes', 'carrom', 'kat'])[1 + i % 4], i, '{}', p.players,
  array(select (x ->> 'user_id')::uuid from jsonb_array_elements(p.players) x), '{}', 10, now() - i * interval '9 hours'
from generate_series(1, 30) i
cross join lateral (select case when i % 10 = 0
  then jsonb_build_array(jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000084a', 'rank', 1))
  else jsonb_build_array(
    jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000084a', 'rank', 1 + i % 2, 'forfeit', i % 7 = 0,
      'results', '[{"rolls": [[6, 6], [1, 2]]}, {"rolls": [[6, 6]]}]'::jsonb),
    jsonb_build_object('user_id', '00000000-0000-0000-0000-00000000084b', 'rank', 2 - i % 2)) end as players) p;
commit;

do $$
declare v jsonb; v_bad text; v_uid uuid; v_n int; c text;
begin
  foreach c in array array['a', 'b'] loop
    v_uid := ('00000000-0000-0000-0000-00000000084' || c)::uuid;
    perform pg_temp.as_user(c);
    perform public.my_progress();
    update public.player_progress set owned = array['dice:gold'], bonus_xp = 900, best_streak = 8 where user_id = v_uid;

    -- Every activity has the number that activity_metric gives for it alone.
    select string_agg(a.id || ' ' || a.progress || '/' || m.v, ', ') into v_bad from private.activities_of(v_uid) a
    cross join lateral (select least(a.goal, private.activity_metric(v_uid, a.metric, case a.kind
      when 'daily' then private.today()::timestamp at time zone 'Asia/Karachi'
      when 'weekly' then date_trunc('week', private.today())::timestamp at time zone 'Asia/Karachi'
      else '-infinity'::timestamptz end)) v) m
    where a.progress <> m.v;
    perform pg_temp.ok(v_bad is null, 'activities differ: ' || coalesce(v_bad, ''));

    -- Every look is unlocked in the list exactly when it is by itself.
    select string_agg(s.kind || ':' || s.id, ', ') into v_bad from private.shop_items() s
    where private.item_unlocked(v_uid, s.kind, s.id) <> exists (select 1 from private.unlocked_of(v_uid) u where u.kind = s.kind and u.id = s.id);
    perform pg_temp.ok(v_bad is null, 'looks differ: ' || coalesce(v_bad, ''));
  end loop;

  perform pg_temp.as_user('a');
  select progress into v_n from private.activities_of('00000000-0000-0000-0000-00000000084a') where metric = 'dsix' and kind = 'milestone' order by goal desc limit 1;
  perform pg_temp.ok(v_n > 0, 'double sixes are counted');
  select games - games_vs into v_n from private.game_counts('00000000-0000-0000-0000-00000000084a');
  perform pg_temp.ok(v_n = 3, 'games alone are told apart: ' || v_n);

  -- read_many gives what each function gives.
  v := public.read_many(array['my_progress', 'friends_list', 'watch_setting', 'club_card', 'stash_list', 'stash_list', null, 'account_delete']);
  perform pg_temp.ok(v -> 'my_progress' -> 'ok' = public.my_progress(), 'my_progress in read_many');
  perform pg_temp.ok(v -> 'stash_list' -> 'ok' = public.stash_list(), 'stash_list in read_many');
  perform pg_temp.ok(v -> 'friends_list' -> 'ok' = '[]', 'no friends is an empty list');
  perform pg_temp.ok(v -> 'watch_setting' -> 'ok' = 'true', 'a plain value');
  perform pg_temp.ok(v -> 'club_card' ? 'ok', 'no club is an answer, not an error');
  perform pg_temp.ok(not v ? 'account_delete' and (select count(*) from jsonb_object_keys(v)) = 5, 'an unknown name is left out');

  -- Signed out: the ones that need a player say so, the others still answer.
  perform set_config('request.jwt.claims', '{"role": "anon"}', false);
  v := public.read_many(array['my_progress', 'app_config']);
  perform pg_temp.ok(v -> 'my_progress' -> 'error' ->> 'message' = 'Sign in first', 'signed out: progress says so');
  perform pg_temp.ok(v -> 'app_config' -> 'ok' ? 'features', 'signed out: the settings still come');
end $$;

-- Players see their own games and nobody else's, with the rule that can use the index.
select pg_temp.as_user('b');
set role authenticated;
do $$ begin
  if (select count(*) from public.game_results where room_code = 'FR0084') <> 27 then raise exception 'FAILED: own games'; end if;
end $$;
select set_config('request.jwt.claims', '{"role": "authenticated"}', false) is not null;
do $$ begin
  if exists (select 1 from public.game_results) then raise exception 'FAILED: nobody signed in sees games'; end if;
end $$;
reset role;
select 'faster reads: ok';
