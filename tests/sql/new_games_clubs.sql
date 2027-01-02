-- The new games in weekly cups and club matches, and the rights (0098), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/new_games_clubs.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "new games clubs: ok".
\ir new_games_helpers.sql

-- A weekly cup opens by itself, and a club plays another one.
do $$
declare k text; v_code text; v_t uuid; w uuid; v_a uuid; v_b uuid;
begin
  foreach k in array array['bluff', 'archery', 'bazaar'] loop
    perform pg_temp.as_user('a'); v_code := public.tournament_new('Weekly', k, '{}', 8, 'knockout', array[k]);
    select id into v_t from public.tournaments where code = v_code;
    perform public.tournament_schedule(v_t, now() + interval '1 day');
    w := public.weekly_cup_make(v_t, 'Asia/Karachi');
    update public.weekly_cups set next_at = now() + interval '8 days' where id = w;
    v_code := private.weekly_open(w);
    perform pg_temp.ok((select game = k from public.tournaments where code = v_code), 'next week''s cup of ' || k);
    delete from public.weekly_cups where id = w;
    delete from public.tournaments where weekly_id = w or id = v_t or code = v_code;
  end loop;
  insert into public.clubs (code, name, tag, owner_id) values ('CLUBAA', 'Club A98', 'A98', pg_temp.id('a')) returning id into v_a;
  insert into public.clubs (code, name, tag, owner_id) values ('CLUBBB', 'Club B98', 'B98', pg_temp.id('b')) returning id into v_b;
  insert into public.club_members (club_id, user_id, name) values (v_a, pg_temp.id('a'), 'Player a'), (v_a, pg_temp.id('c'), 'Player c'), (v_b, pg_temp.id('b'), 'Player b');
  foreach k in array array['ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery', 'bazaar'] loop
    perform pg_temp.as_user('a');
    perform pg_temp.ok(pg_temp.err(format('select public.club_challenge(%L, null, %L, ''{}'')', v_b, k)) like 'Club matches of % are only in the newest%', 'not from an older app');
    v_code := public.club_challenge(v_b, null, k, '{}', array[k]);
    select id into v_t from public.tournaments where code = v_code;
    perform pg_temp.as_user('b'); perform public.tournament_join(v_code, array[k]);
    perform pg_temp.as_user('c'); perform public.tournament_join(v_code, array[k]);
    perform pg_temp.as_user('a'); perform public.tournament_start(v_t);
    perform pg_temp.play_cup(v_t);
    perform pg_temp.ok((select status = 'finished' and champion_name is not null from public.tournaments where id = v_t), 'a club match of ' || k);
  end loop;
  perform pg_temp.as_user('a');
  perform pg_temp.ok(pg_temp.err(format('select public.club_challenge(%L, null, ''chess'', ''{}'')', v_b)) = 'Unknown game', 'not just any game');
  perform pg_temp.ok(public.club_challenge(v_b, null, 'double_six', '{}') is not null, 'the web app still makes one');
end $$;

-- Rights: what the app calls, and nothing else.
do $$ begin
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.quick_match(text, boolean, bigint, text, text[])', 'execute')
    and not has_function_privilege('anon', 'public.quick_match(text, boolean, bigint, text, text[])', 'execute')
    and not has_function_privilege('authenticated', 'private.card_seats(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'private.share_phone(uuid, uuid)', 'execute'), 'rights');
  perform pg_temp.ok((select count(*) = 5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and p.proname in ('quick_match', 'tournament_new', 'tournament_join', 'public_tournaments', 'club_challenge')), 'one of each, so the API knows which');
end $$;
select 'new games clubs: ok';
