-- Rung, Call Break and Bluff online (0095), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/card_games.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "card games: ok". Whole games are checked against the
-- app's engines by the contract tests of game-night-app.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000095' || c)::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.loaded(p_room uuid, p_who text[]) returns void language plpgsql as $$
declare c text;
begin foreach c in array p_who loop perform pg_temp.as_user(c); perform public.room_loaded(p_room); end loop; end $$;
-- A lobby of p_who, whose first is the host.
create or replace function pg_temp.lobby(p_game text, p_who text[], p_rules jsonb default '{"timer": 0}', p_stake bigint default 0) returns uuid language plpgsql as $$
declare v_code text; v_id uuid; c text;
begin
  perform pg_temp.as_user(p_who[1]);
  v_code := public.room_create(p_game, 'Cards', p_rules);
  select id into v_id from public.game_rooms where code = v_code;
  if p_stake > 0 then perform public.room_set_stake(v_id, p_stake); end if;
  foreach c in array p_who[2:] loop perform pg_temp.as_user(c); perform public.room_join(v_code, array[p_game]); end loop;
  perform pg_temp.as_user(p_who[1]);
  return v_id;
end $$;
create or replace function pg_temp.game(p_game text, p_who text[], p_rules jsonb default '{"timer": 0}', p_stake bigint default 0) returns uuid language plpgsql as $$
declare v_id uuid := pg_temp.lobby(p_game, p_who, p_rules, p_stake);
begin
  perform public.room_start(v_id);
  perform pg_temp.loaded(v_id, p_who);
  return v_id;
end $$;
create or replace function pg_temp.at(p_room uuid, p_seat int) returns text language sql as $$
  select right(user_id::text, 1) from public.room_players where room_id = p_room and seat = p_seat $$;
-- Hands that a test needs.
create or replace function pg_temp.give(p_room uuid, p_hands jsonb, p_state jsonb default '{}') returns void language plpgsql as $$
begin
  update private.card_hands set hands = p_hands where room_id = p_room;
  update public.game_rooms set state = state || p_state where id = p_room;
end $$;
create or replace function pg_temp.act(p_room uuid, p_who text, p_act jsonb) returns jsonb language plpgsql as $$
begin perform pg_temp.as_user(p_who); return public.card_act(p_room, p_act); end $$;
create or replace function pg_temp.deny(p_room uuid, p_who text, p_act jsonb, p_like text, what text) returns void language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_who);
  v := pg_temp.err(format('select public.card_act(%L, %L)', p_room, p_act));
  perform pg_temp.ok(v like p_like, what || ': ' || v);
end $$;
-- Everything the API shows of a room since the last deal, to anyone who may see it. Earlier cards are dealt again, and what
-- a call in Bluff turned over was seen by all.
create or replace function pg_temp.shown(p_room uuid) returns text language sql as $$
  select (select g.state::text || g.rules::text from public.game_rooms g where id = p_room)
    || coalesce((select string_agg(p.state::text, '') from public.room_players p where room_id = p_room), '')
    || coalesce((select string_agg(e.data::text, '') from public.room_events e where room_id = p_room
      and e.data ->> 't' is distinct from 'call' and e.id > coalesce((select max(id) from public.room_events where room_id = p_room
        and (data ? 'hand' or kind = 'start')), 0)), '') $$;
-- Nothing anyone may read names a card that is still in a hand, in the pile or in the pack, and the counts are right.
create or replace function pg_temp.sound(p_room uuid) returns void language plpgsql as $$
declare r public.game_rooms; h private.card_hands; v_hidden text[]; v_shown text[]; v_all int; s text;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into h from private.card_hands where room_id = p_room;
  if r.status <> 'playing' then perform pg_temp.ok(h.room_id is null, 'the cards are put away'); return; end if;
  select array_agg(c) into v_hidden from (select jsonb_array_elements_text(v) c from jsonb_each(h.hands) x(k, v)
    union all select jsonb_array_elements_text(h.rest) union all select jsonb_array_elements_text(h.pile)) x;
  select array_agg(distinct m[1]) into v_shown from regexp_matches(pg_temp.shown(p_room), '"([2-9TJQKA][SHCD])"', 'g') m;
  perform pg_temp.ok(not v_hidden && coalesce(v_shown, '{}'), 'a hidden card can be read: ' || r.game);
  perform pg_temp.ok(cardinality(v_hidden) = (select count(distinct x) from unnest(v_hidden) x), 'every card once');
  if r.game <> 'bluff' then
    v_all := cardinality(v_hidden) + jsonb_array_length(r.state -> 'trick') + jsonb_array_length(r.state -> 'seen');
    perform pg_temp.ok(v_all = 52, '52 cards: ' || v_all);
  end if;
  for s in select jsonb_object_keys(h.hands) loop
    perform pg_temp.ok(jsonb_array_length(h.hands -> s) = (r.state -> 'n' ->> s::int)::int, 'how many cards seat ' || s || ' has');
  end loop;
  if r.game = 'bluff' then perform pg_temp.ok(jsonb_array_length(h.pile) = (r.state ->> 'pile')::int, 'the pile'); end if;
end $$;
-- Plays a game to its end with what the computer would do, as the players themselves.
create or replace function pg_temp.finish(p_room uuid, p_auto boolean default false) returns int language plpgsql as $$
declare r public.game_rooms; n int := 0;
begin
  loop
    select * into r from public.game_rooms where id = p_room;
    exit when r.status <> 'playing';
    n := n + 1;
    if n > 3000 then raise exception 'FAILED: % never ends: %', r.game, r.state; end if;
    perform pg_temp.as_user(pg_temp.at(p_room, r.turn_seat));
    perform public.card_act(p_room, private.card_choice(p_room, r.turn_seat, p_auto));
    perform pg_temp.sound(p_room);
  end loop;
  return n;
end $$;
create or replace function pg_temp.coins(p_who text[]) returns bigint[] language sql as $$
  select array_agg(p.coins order by c.o) from unnest(p_who) with ordinality c(c, o) join public.player_progress p on p.user_id = pg_temp.id(c.c) $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@cards' from unnest(string_to_array('a,b,c,d,e,f,0', ',')) c on conflict do nothing;

do $$
declare v_id uuid; v jsonb; v_code text; r public.game_rooms; g public.game_results; c text; i int; n int; k text; v_coins bigint[]; v_all text[] := array['a', 'b', 'c', 'd'];
  v_won uuid[]; e record;
begin
  foreach c in array string_to_array('a,b,c,d,e,f,0', ',') loop perform pg_temp.as_user(c); perform private.ensure_progress(auth.uid()); end loop;
  update public.player_progress set coins = 10000, boost_games = 0 where user_id in (select pg_temp.id(x) from unnest(string_to_array('a,b,c,d,e,f', ',')) x);

  -- ---------- what the app is told ----------
  v := public.app_config();
  foreach k in array array['rung', 'call_break', 'bluff'] loop
    perform pg_temp.ok(not v -> 'games' ? k and v -> 'newGames' ? k, 'only the newest app knows ' || k);
    perform pg_temp.ok(v #> array['newGames', k, 'tables'] = v #> '{newGames,ludo,tables}', 'the same coin tables');
    perform pg_temp.ok(not (v #>> array['newGames', k, 'modes', 'quick'])::boolean and not (v #>> array['newGames', k, 'modes', 'ranked'])::boolean
      and (v #>> array['newGames', k, 'modes', 'room'])::boolean and (v #>> array['newGames', k, 'modes', 'cpu'])::boolean, 'its ways to play');
    perform pg_temp.as_user('a');
    perform pg_temp.ok(pg_temp.err(format('select public.quick_match(%L, false, 100)', k)) <> 'none', 'no quick match for ' || k);
    perform pg_temp.ok(pg_temp.err(format('select public.quick_match(%L, true)', k)) <> 'none', 'no ranked match for ' || k);
  end loop;
  perform pg_temp.ok(private.clean_rules('rung', '{"sir": 2, "to": 5, "timer": 30}') = '{"sir": 2, "to": 5, "timer": 30}'
    and private.clean_rules('rung', '{"x": 1}') = '{"sir": 1, "to": 0, "timer": 20}', 'rules of Rung: ' || private.clean_rules('rung', '{}')::text);
  perform pg_temp.ok(private.clean_rules('call_break', '{"hands": 3}') ->> 'hands' = '3' and private.clean_rules('call_break', '{}') ->> 'hands' = '5', 'rules of Call Break');
  foreach k in array array['{"sir": 9}', '{"to": 7}', '{"timer": -1}'] loop
    perform pg_temp.ok(pg_temp.err(format('select private.clean_rules(''rung'', %L)', k)) <> 'none', 'not ' || k);
  end loop;
  perform pg_temp.ok(pg_temp.err('select private.clean_rules(''call_break'', ''{"hands": 99}'')') <> 'none', 'not 99 hands');

  -- ---------- the lobby ----------
  v_id := pg_temp.lobby('rung', array['a', 'b', 'c']);
  perform pg_temp.ok(pg_temp.err(format('select public.room_start(%L)', v_id)) = 'Rung needs four players', 'four for Rung');
  select code into v_code from public.game_rooms where id = v_id;
  perform pg_temp.as_user('d'); perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L, %L)', v_code, '{kat,ludo}'))
    like 'This room plays Rung, which is only in the newest Game Night app%', 'an older app can''t join');
  perform public.room_join(v_code, array['rung']);
  perform pg_temp.as_user('e'); perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L, %L)', v_code, '{rung}')) = 'This room is full', 'four at most');
  -- Someone leaves the lobby, another comes: the seats are still 0 to 3, and nobody is dealt twice.
  perform pg_temp.as_user('b'); perform public.room_leave(v_id);
  perform pg_temp.as_user('e'); perform public.room_join(v_code, array['rung']);
  perform pg_temp.as_user('a'); perform public.room_start(v_id);
  perform pg_temp.ok((select array_agg(seat::int order by seat) = '{0,1,2,3}' from public.room_players where room_id = v_id), 'four seats');
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.turn_seat = 0 and r.state ->> 'rung' is null and r.state -> 'n' = '[5, 5, 5, 5]', 'five cards each: ' || r.state::text);
  perform public.room_leave(v_id);
  perform pg_temp.ok((select status <> 'playing' from public.game_rooms where id = v_id) and not exists (select 1 from private.card_hands where room_id = v_id), 'called off: the cards are gone');
  delete from public.game_rooms where id = v_id;
  v_id := pg_temp.lobby('bluff', array['a', 'b']);
  perform pg_temp.ok(pg_temp.err(format('select public.room_start(%L)', v_id)) = 'Bluff is for 3 to 6 players', 'three for Bluff');
  delete from public.game_rooms where id = v_id;

  -- ---------- hidden cards ----------
  v_id := pg_temp.game('rung', v_all);
  for i in 0 .. 3 loop
    perform pg_temp.as_user(pg_temp.at(v_id, i));
    select public.my_cards(x) into v from public.game_rooms x where id = v_id;
    perform pg_temp.ok(v = jsonb_build_object('h', jsonb_build_object(i::text, (select hands -> i::text from private.card_hands where room_id = v_id))), 'my own hand, and only mine: ' || v::text);
  end loop;
  -- The way the app reads it, with the rights a player has.
  perform pg_temp.as_user('b');
  set local role authenticated;
  select to_jsonb(x) into v from (select gr.id, gr.state, gr.my_cards from public.game_rooms gr where id = v_id) x;
  perform pg_temp.ok(v #> '{my_cards,h}' <> '{}' and (select count(*) = 1 from jsonb_object_keys(v #> '{my_cards,h}')), 'one hand');
  perform pg_temp.ok(pg_temp.err('select * from private.card_hands') like 'permission denied%', 'the hands themselves can''t be read');
  perform pg_temp.ok(pg_temp.err(format('select private.card_choice(%L, 0, false)', v_id)) like 'permission denied%', 'nor asked for what they would play');
  perform pg_temp.ok(pg_temp.err(format('select private.card_do(%L, 0, %L, false)', v_id, '{"t":"rung","r":"S"}')) like 'permission denied%', 'nor played for someone');
  perform pg_temp.ok(pg_temp.err(format('select private.card_deal(%L, %L)', v_id, '{5,5,5,5}')) like 'permission denied%', 'nor dealt again');
  reset role;
  -- A friend who watches sees the table and no hand. A stranger sees nothing.
  insert into public.friendships (requester_id, addressee_id, status) values (pg_temp.id('a'), pg_temp.id('e'), 'accepted');
  perform pg_temp.as_user('e');
  set local role authenticated;
  select to_jsonb(x) into v from (select gr.id, gr.state, gr.my_cards from public.game_rooms gr where id = v_id) x;
  reset role;
  perform pg_temp.ok(v ->> 'id' is not null and v -> 'my_cards' = 'null', 'a watcher gets no cards: ' || coalesce(v::text, 'nothing at all'));
  perform pg_temp.as_user('f');
  set local role authenticated;
  perform pg_temp.ok(not exists (select 1 from public.game_rooms where id = v_id) and private.card_mine(v_id) is null, 'a stranger gets nothing');
  reset role;
  perform pg_temp.ok(not has_function_privilege('anon', 'public.card_act(uuid, jsonb, bigint)', 'execute') and not has_function_privilege('anon', 'public.my_cards(public.game_rooms)', 'execute')
    and not has_table_privilege('authenticated', 'private.card_hands', 'select') and not has_table_privilege('anon', 'private.card_hands', 'select')
    and not exists (select 1 from pg_publication_tables where tablename = 'card_hands'), 'no other way to the cards');
  for e in select p.oid::regprocedure as sig from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private'
    and (p.proname like 'card\_%' or p.proname ~ '^(rung|call_bid|bluff)_') and p.proname not in ('card_mine', 'card_act_mine') loop
    perform pg_temp.ok(not has_function_privilege('authenticated', e.sig, 'execute') and not has_function_privilege('anon', e.sig, 'execute'), 'nobody calls ' || e.sig);
  end loop;

  -- ---------- Rung ----------
  perform pg_temp.deny(v_id, 'b', '{"t": "rung", "r": "S"}', 'It is not your turn', 'the caller chooses');
  perform pg_temp.deny(v_id, 'e', '{"t": "rung", "r": "S"}', 'You are not in this room', 'a watcher can''t');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "c": "2S"}', 'Choose the rung first', 'first the rung');
  perform pg_temp.deny(v_id, 'a', '{"t": "rung", "r": "X"}', 'Choose spades%', 'four suits');
  perform pg_temp.deny(v_id, 'a', '{"t": "rung"}', 'Choose spades%', 'a suit');
  perform pg_temp.deny(v_id, 'a', '{"t": "bid", "n": 3}', 'That can''t be done now', 'no bids in Rung');
  perform pg_temp.deny(v_id, 'a', '{}', 'That can''t be done now', 'nothing');
  v := pg_temp.act(v_id, 'a', '{"t": "rung", "r": "H"}');
  perform pg_temp.ok(v @> '{"t": "rung", "r": "H", "seat": 0, "auto": false}', 'hearts: ' || v::text);
  perform pg_temp.sound(v_id);
  perform pg_temp.deny(v_id, 'a', '{"t": "rung", "r": "S"}', 'The rung is already chosen', 'once');
  perform pg_temp.give(v_id, '{"0": ["AS","2H","2S","3S","4S","5S","6S","7S","8S","9S","TS","JS","QS"],
    "1": ["KS","3H","2C","3C","4C","5C","6C","7C","8C","9C","TC","JC","QC"],
    "2": ["4H","5H","6H","7H","8H","9H","TH","JH","QH","KH","AH","KC","AC"],
    "3": ["2D","3D","4D","5D","6D","7D","8D","9D","TD","JD","QD","KD","AD"]}');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "c": "KS"}', 'You don''t have that card', 'only your own');
  perform pg_temp.deny(v_id, 'a', '{"t": "play"}', 'You don''t have that card', 'a card');
  v := pg_temp.act(v_id, 'a', '{"t": "play", "c": "QS"}');
  perform pg_temp.ok(v @> '{"t": "play", "c": "QS"}' and not v ? 'win', 'a card: ' || v::text);
  perform pg_temp.as_user('b');
  perform pg_temp.ok(pg_temp.err(format('select public.card_act(%L, %L, 1)', v_id, '{"t":"play","c":"KS"}')) like 'Wait for the last%', 'a late copy');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "c": "3H"}', 'Follow the suit that was led', 'must follow');
  perform pg_temp.act(v_id, 'b', '{"t": "play", "c": "KS"}');
  perform pg_temp.act(v_id, 'c', '{"t": "play", "c": "4H"}');
  v := pg_temp.act(v_id, 'd', '{"t": "play", "c": "AD"}');
  perform pg_temp.ok(v @> '{"win": 2, "took": 1}', 'a trump takes the trick: ' || v::text);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.turn_seat = 2 and r.state -> 'won' = '[1, 0]' and r.state -> 'trick' = '[]' and r.state -> 'lead' = '2', 'who took it leads: ' || r.state::text);
  perform pg_temp.ok((select array_agg(score order by seat) = '{1,0,1,0}' from public.room_players where room_id = v_id), 'a trick for the team');
  -- The team of c has every trump but one: seven tricks end a game of one hand.
  foreach k in array array['AH', 'KH', 'QH', 'JH', 'TH', '9H'] loop
    perform pg_temp.act(v_id, 'c', jsonb_build_object('t', 'play', 'c', k));
    for i in 1 .. 3 loop
      select turn_seat into n from public.game_rooms where id = v_id;
      perform pg_temp.as_user(pg_temp.at(v_id, n));
      v := public.card_act(v_id, jsonb_build_object('t', 'play', 'c', private.card_allowed((select hands -> n::text from private.card_hands where room_id = v_id),
        (select state -> 'trick' from public.game_rooms where id = v_id), 'H', false) ->> 0));
    end loop;
  end loop;
  perform pg_temp.ok(v @> '{"win": 2, "took": 1, "end": true, "hand": {"c": 0, "r": "H", "w": [7, 0], "p": [3, 0]}}', 'seven tricks: ' || v::text);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.status = 'finished' and r.turn_seat is null, 'the end');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "c": "2S"}', 'The game is not running', 'after the end');
  select * into g from public.game_results where room_id = v_id;
  perform pg_temp.ok((select array_agg((p ->> 'rank')::int order by (p ->> 'seat')::int) = '{1,3,1,3}' and array_agg((p ->> 'score')::int order by (p ->> 'seat')::int) = '{7,0,7,0}'
    from jsonb_array_elements(g.players) p), 'both partners win: ' || g.players::text);
  perform pg_temp.ok((select array_agg((p #>> '{results,0,t}')::int order by (p ->> 'seat')::int) = '{0,0,7,0}' from jsonb_array_elements(g.players) p), 'who took the tricks');
  -- The next game starts with the next player.
  perform pg_temp.as_user('a'); perform public.room_start(v_id); perform pg_temp.loaded(v_id, v_all);
  perform pg_temp.ok((select turn_seat = 1 and state ->> 'caller' = '1' from public.game_rooms where id = v_id), 'b calls now');

  -- Double sir: tricks wait until the same player takes two in a row.
  v_id := pg_temp.game('rung', v_all, '{"sir": 2, "to": 5, "timer": 0}');
  perform pg_temp.act(v_id, 'a', '{"t": "rung", "r": "S"}');
  perform pg_temp.give(v_id, '{"0": ["AS","KS","2H","3H","4H","5H","6H","7H","8H","9H","TH","JH","QH"], "1": ["2S","3S","AC","2C","3C","4C","5C","6C","7C","8C","9C","TC","JC"],
    "2": ["4S","5S","6S","7S","8S","9S","TS","JS","QS","KH","AH","KC","QC"], "3": ["2D","3D","4D","5D","6D","7D","8D","9D","TD","JD","QD","KD","AD"]}');
  foreach k in array array['a2H', 'bAC', 'cKH', 'dAD', 'cKC', 'dKD', 'a3H', 'b2C'] loop v := pg_temp.act(v_id, left(k, 1), jsonb_build_object('t', 'play', 'c', substr(k, 2))); end loop;
  perform pg_temp.ok(v @> '{"win": 2, "took": 2}', 'c took two in a row: ' || v::text);
  foreach k in array array['c4S', 'dQD', 'aAS', 'b2S', 'a4H', 'b3C', 'cAH', 'dJD'] loop v := pg_temp.act(v_id, left(k, 1), jsonb_build_object('t', 'play', 'c', substr(k, 2))); end loop;
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(v @> '{"win": 2, "took": 0}' and r.state @> '{"pile": 2, "last": 2, "won": [2, 0]}', 'one each waits: ' || r.state::text);

  -- Whole games, and what they leave: the winners are one team, and a hand has its worth.
  for i in 1 .. 12 loop
    v_id := pg_temp.game('rung', v_all, jsonb_build_object('sir', 1 + i % 2, 'to', (array[0, 5, 10])[1 + i % 3], 'timer', 0));
    perform pg_temp.finish(v_id, i % 4 = 0);
    select * into g from public.game_results where room_id = v_id;
    perform pg_temp.ok((select count(*) = 2 and min((p ->> 'seat')::int % 2) = max((p ->> 'seat')::int % 2) from jsonb_array_elements(g.players) p where p ->> 'rank' = '1'), 'one team wins');
    for e in select * from jsonb_array_elements(g.players) p(p) loop
      perform pg_temp.ok((e.p ->> 'score')::int = case when g.rules ->> 'to' = '0' then (e.p #>> array['results', '0', 'w', ((e.p ->> 'seat')::int % 2)::text])::int
        else (select sum((h -> 'p' ->> ((e.p ->> 'seat')::int % 2))::int) from jsonb_array_elements(e.p -> 'results') h) end, 'the score is what its hands gave: ' || e.p::text);
      perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(e.p -> 'results') h where greatest((h #>> '{w,0}')::int, (h #>> '{w,1}')::int) < 7
        or (h #>> '{w,0}')::int + (h #>> '{w,1}')::int > 13), 'seven tricks or more');
    end loop;
  end loop;

  -- ---------- Call Break ----------
  v_id := pg_temp.game('call_break', v_all, '{"hands": 1, "timer": 0}');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "c": "2S"}', 'Wait until everyone has called', 'first the calls');
  foreach k in array array['0', '14', '-1', '99999999999', 'x'] loop perform pg_temp.deny(v_id, 'a', jsonb_build_object('t', 'bid', 'n', k), 'Call 1 to 13 tricks', 'not ' || k); end loop;
  perform pg_temp.deny(v_id, 'b', '{"t": "bid", "n": 2}', 'It is not your turn', 'in turn');
  foreach k in array array['a1', 'b2', 'c1', 'd1'] loop v := pg_temp.act(v_id, left(k, 1), jsonb_build_object('t', 'bid', 'n', substr(k, 2)::int)); end loop;
  perform pg_temp.ok((select state -> 'bids' = '[1, 2, 1, 1]' and turn_seat = 0 from public.game_rooms where id = v_id), 'the calls');
  perform pg_temp.give(v_id, '{"0": ["TH","2H","2S","3S","4S","5S","6S","7S","8S","9S","TS","JS","QS"], "1": ["9H","JH","AH","3C","4C","5C","6C","7C","8C","9C","TC","JC","QC"],
    "2": ["AS","KS","2D","3D","4D","5D","6D","7D","8D","9D","TD","JD","2C"], "3": ["3H","4H","5H","6H","7H","8H","QH","KH","QD","KD","AD","KC","AC"]}');
  perform pg_temp.act(v_id, 'a', '{"t": "play", "c": "TH"}');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "c": "9H"}', 'You have a card that takes this trick, so play it', 'must win');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "c": "3C"}', 'Follow the suit that was led', 'must follow');
  perform pg_temp.act(v_id, 'b', '{"t": "play", "c": "JH"}');
  perform pg_temp.deny(v_id, 'c', '{"t": "play", "c": "2C"}', 'You have a card that takes this trick, so play it', 'must trump');
  perform pg_temp.act(v_id, 'c', '{"t": "play", "c": "KS"}');
  v := pg_temp.act(v_id, 'd', '{"t": "play", "c": "3H"}');
  perform pg_temp.ok(v @> '{"win": 2}', 'any heart after a spade: ' || v::text);
  for i in 1 .. 9 loop
    v_id := pg_temp.game('call_break', v_all, jsonb_build_object('hands', (array[1, 3, 5])[1 + i % 3], 'timer', 0));
    n := pg_temp.finish(v_id, i % 4 = 0);
    select * into g from public.game_results where room_id = v_id;
    perform pg_temp.ok(n = 56 * (g.rules ->> 'hands')::int, 'four calls and 52 cards a hand');
    for e in select * from jsonb_array_elements(g.players) p(p) loop
      perform pg_temp.ok((e.p ->> 'score')::int = (select sum(case when (h ->> 'w')::int >= (h ->> 'b')::int then 10 * (h ->> 'b')::int + (h ->> 'w')::int - (h ->> 'b')::int else -10 * (h ->> 'b')::int end)
        from jsonb_array_elements(e.p -> 'results') h) and jsonb_array_length(e.p -> 'results') = (g.rules ->> 'hands')::int, 'the points: ' || e.p::text);
    end loop;
    perform pg_temp.ok((select sum((p #>> '{results,0,w}')::int) = 13 from jsonb_array_elements(g.players) p), '13 tricks');
  end loop;

  -- ---------- Bluff ----------
  v_id := pg_temp.game('bluff', array['a', 'b', 'c']);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.state -> 'n' = '[18, 17, 17]' and r.turn_seat = 0, 'the whole pack: ' || r.state::text);
  perform pg_temp.give(v_id, '{"0": ["AS","AH","2S"], "1": ["AC","3S"], "2": ["4S","5S","6S"]}', '{"n": [3, 2, 3]}');
  perform pg_temp.deny(v_id, 'a', '{"t": "pass"}', 'You start this round%', 'the first one plays');
  perform pg_temp.deny(v_id, 'b', '{"t": "call"}', 'There is nothing to call', 'nothing yet');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "cards": [], "r": "A"}', 'Choose 1 to 4 cards', 'a card');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "r": "A"}', 'Choose 1 to 4 cards', 'cards');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "cards": "AS", "r": "A"}', 'Choose 1 to 4 cards', 'a list');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "cards": ["AS", "AS"], "r": "A"}', 'Choose 1 to 4 cards', 'not one twice');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "cards": ["AS", "4S"], "r": "A"}', 'You don''t have that card', 'only your own');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "cards": ["AS"], "r": "1"}', 'Say what the cards are', 'a real card');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "cards": ["AC"], "r": "A"}', 'It is not your turn', 'in turn');
  v := pg_temp.act(v_id, 'a', '{"t": "play", "cards": ["AS", "2S"], "r": "A"}');
  perform pg_temp.ok(v @> '{"t": "play", "n": 2, "r": "A"}' and v::text !~ '"(AS|2S)"', 'two aces, says a: ' || v::text);
  perform pg_temp.sound(v_id);
  perform pg_temp.deny(v_id, 'a', '{"t": "call"}', 'You played those cards yourself', 'not your own');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "cards": ["3S"], "r": "3"}', 'This round is about another card', 'aces this round');
  -- c isn't on turn and calls all the same. It was a lie, so a takes the pile and c starts.
  v := pg_temp.act(v_id, 'c', '{"t": "call"}');
  perform pg_temp.ok(v @> '{"t": "call", "of": 0, "show": ["AS", "2S"], "lie": true, "to": 0, "pile": 2}' and not v ? 'end', 'a lie: ' || v::text);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.turn_seat = 2 and r.state @> '{"n": [3, 2, 3], "pile": 0, "by": null, "rank": null}', 'c starts: ' || r.state::text);
  -- Nobody calls and nobody plays: the pile is put away, and only who put it down ever knows.
  perform pg_temp.act(v_id, 'c', '{"t": "play", "cards": ["4S"], "r": "K"}');
  perform pg_temp.act(v_id, 'a', '{"t": "pass"}');
  v := pg_temp.act(v_id, 'b', '{"t": "pass"}');
  perform pg_temp.ok(v @> '{"clear": true}' and v::text !~ '4S' and (select turn_seat = 2 and state -> 'pile' = '0' from public.game_rooms where id = v_id), 'all pass: ' || v::text);
  -- An honest play that is called costs the caller the pile, and who played goes again.
  perform pg_temp.act(v_id, 'c', '{"t": "play", "cards": ["5S"], "r": "5"}');
  v := pg_temp.act(v_id, 'a', '{"t": "call"}');
  perform pg_temp.ok(v @> '{"lie": false, "to": 0, "pile": 1}' and (select turn_seat = 2 from public.game_rooms where id = v_id), 'it was true: ' || v::text);
  -- The last card: the others call or pass, and when they pass c has won, lie or not.
  perform pg_temp.act(v_id, 'c', '{"t": "play", "cards": ["6S"], "r": "9"}');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "cards": ["AS"], "r": "9"}', 'They have no cards left%', 'no more cards on it');
  perform pg_temp.act(v_id, 'a', '{"t": "pass"}');
  v := pg_temp.act(v_id, 'b', '{"t": "pass"}');
  perform pg_temp.ok(v @> '{"clear": true, "win": 2, "end": true}' and v::text !~ '6S', 'c is out of cards: ' || v::text);
  select * into g from public.game_results where room_id = v_id;
  perform pg_temp.ok((select array_agg((p ->> 'rank')::int order by (p ->> 'seat')::int) = '{3,2,1}' and array_agg((p ->> 'score')::int order by (p ->> 'seat')::int) = '{4,2,0}'
    from jsonb_array_elements(g.players) p) and g.winner_names = array[(select name from public.room_players where room_id = v_id and seat = 2)], 'the fewest cards next: ' || g.players::text);
  perform pg_temp.ok(g.players #> '{2,results}' = '[{"c": 1, "p": 1, "r": 0, "x": 1}]', 'what a did: ' || (g.players -> 2)::text);
  perform pg_temp.ok(g.moves::text !~ '"(4S|6S|3S|AC)"', 'the replay never shows what nobody saw: ' || g.moves::text);
  for i in 1 .. 12 loop
    v_id := pg_temp.game('bluff', (array['a', 'b', 'c', 'd', 'e', 'f'])[1 : 3 + i % 4]);
    perform pg_temp.finish(v_id, i % 4 = 0);
    select * into g from public.game_results where room_id = v_id;
    perform pg_temp.ok((select count(*) filter (where p ->> 'rank' = '1') = 1 and min((p ->> 'score')::int) = 0 from jsonb_array_elements(g.players) p), 'one winner without cards: ' || g.players::text);
  end loop;

  -- ---------- bots and the clock ----------
  foreach k in array array['rung', 'call_break', 'bluff'] loop
    perform pg_temp.as_user('a');
    v_code := public.room_create(k, 'Bots', '{"timer": 0, "hands": 1}');
    select id into v_id from public.game_rooms where code = v_code;
    for i in 1 .. 2 loop perform public.room_add_bot(v_id); end loop;
    perform pg_temp.as_user('b'); perform public.room_join(v_code, array[k]);
    perform pg_temp.as_user('a'); perform public.room_start(v_id); perform pg_temp.loaded(v_id, array['a', 'b']);
    n := 0;
    while (select status = 'playing' from public.game_rooms where id = v_id) loop
      select * into r from public.game_rooms where id = v_id;
      c := pg_temp.at(v_id, r.turn_seat);
      if private.is_bot((select user_id from public.room_players where room_id = v_id and seat = r.turn_seat)) then
        perform pg_temp.ok(r.turn_deadline is not null, 'the bot goes soon');
        v := private.auto_roll(v_id, true);
        perform pg_temp.ok(not (v ->> 'auto')::boolean, 'a bot plays itself');
      else
        perform pg_temp.as_user(c); perform public.card_act(v_id, private.card_choice(v_id, r.turn_seat, false));
      end if;
      perform pg_temp.sound(v_id);
      n := n + 1; perform pg_temp.ok(n < 3000, 'it ends');
    end loop;
    -- Everyone's phone is asleep.
    for i in 1 .. 3 loop
      v_id := pg_temp.game(k, v_all, '{"timer": 20, "hands": 1, "to": 5}');
      perform pg_temp.ok((select turn_deadline between now() + interval '18 seconds' and now() + interval '24 seconds' from public.game_rooms where id = v_id), 'a clock');
      n := 0;
      while (select status = 'playing' from public.game_rooms where id = v_id) loop
        v := private.auto_roll(v_id, true); perform pg_temp.ok((v ->> 'auto')::boolean, 'by the clock');
        perform pg_temp.sound(v_id);
        n := n + 1; perform pg_temp.ok(n < 2000, 'it ends');
      end loop;
    end loop;
  end loop;

  -- ---------- someone leaves ----------
  for i in 1 .. 40 loop
    k := (array['rung', 'call_break', 'bluff'])[1 + i % 3];
    v_id := pg_temp.game(k, v_all, '{"timer": 20, "hands": 3, "to": 5}');
    for n in 1 .. (i * 7) % 60 loop
      exit when (select status <> 'playing' from public.game_rooms where id = v_id);
      perform private.auto_roll(v_id, true);
    end loop;
    continue when (select status <> 'playing' from public.game_rooms where id = v_id);
    c := v_all[1 + (i / 3) % 4];
    perform pg_temp.as_user(c); perform public.room_leave(v_id);
    perform pg_temp.as_user(c); select public.my_cards(x) into v from public.game_rooms x where id = v_id;
    perform pg_temp.ok(v is null, 'who left sees no cards any more');
    select * into r from public.game_rooms where id = v_id;
    if r.status = 'playing' then
      perform pg_temp.ok(exists (select 1 from public.room_players where room_id = v_id and seat = r.turn_seat), 'someone who is there is on turn: ' || k);
      perform pg_temp.ok(r.state -> 'gone' is not null, 'the table still knows them');
      perform pg_temp.sound(v_id);
      if k = 'bluff' then perform pg_temp.ok((r.state ->> 'by')::int is distinct from r.turn_seat, 'nobody answers themselves'); end if;
    end if;
    -- A second one, and then the clock to the end.
    if i % 2 = 0 then
      c := v_all[1 + (i / 3 + 1 + i % 3) % 4];
      if exists (select 1 from public.room_players where room_id = v_id and user_id = pg_temp.id(c)) then perform pg_temp.as_user(c); perform public.room_leave(v_id); end if;
    end if;
    n := 0;
    while (select status = 'playing' from public.game_rooms where id = v_id) loop
      perform private.auto_roll(v_id, true); perform pg_temp.sound(v_id);
      n := n + 1; perform pg_temp.ok(n < 2000, 'it ends');
    end loop;
    perform pg_temp.ok((select count(*) = 1 from public.game_results where room_id = v_id), 'one result');
    perform pg_temp.ok((select cardinality(winner_names) >= 1 from public.game_results where room_id = v_id), 'someone won');
  end loop;
  -- A team that is all gone has lost, whatever the score.
  v_id := pg_temp.game('rung', v_all);
  perform pg_temp.as_user('a'); perform public.room_leave(v_id);
  perform pg_temp.ok((select status = 'playing' from public.game_rooms where id = v_id), 'c plays on with a hand nobody holds');
  perform pg_temp.as_user('c'); perform public.room_leave(v_id);
  select * into g from public.game_results where room_id = v_id;
  perform pg_temp.ok((select count(*) = 2 and bool_and(p ->> 'rank' = '1' and p ->> 'seat' in ('1', '3')) from jsonb_array_elements(g.players) p), 'b and d win: ' || g.players::text);
  -- Skipped by the host.
  v_id := pg_temp.game('call_break', v_all);
  insert into public.room_events (room_id, seat, round, kind) values (v_id, 0, 1, 'skip');
  perform private.advance_turn(v_id);
  perform pg_temp.ok((select state -> 'bids' ->> 0 is not null and turn_seat = 1 from public.game_rooms where id = v_id), 'a call is made for who is away');

  -- ---------- coins: every one is counted ----------
  -- The games before don't count for the daily limit of games that pay.
  foreach k in array array['rung', 'call_break', 'bluff'] loop
    for i in 1 .. 4 loop
      update public.game_results set finished_at = finished_at - interval '2 days' where game = k;
      update public.player_progress set coins = 10000, boost_games = 0 where user_id in (select pg_temp.id(x) from unnest(v_all) x);
      v_id := pg_temp.game(k, v_all, '{"timer": 20, "hands": 1}', 100);
      perform pg_temp.ok(pg_temp.coins(v_all) = '{9900,9900,9900,9900}' and (select pot = 400 from public.game_rooms where id = v_id), 'everyone paid in');
      if i = 4 then perform pg_temp.as_user('b'); perform public.room_leave(v_id); end if;
      if i = 4 then while (select status = 'playing' from public.game_rooms where id = v_id) loop perform private.auto_roll(v_id, true); end loop; else perform pg_temp.finish(v_id); end if;
      select * into g from public.game_results where room_id = v_id;
      select array_agg((p ->> 'user_id')::uuid) into v_won from jsonb_array_elements(g.players) p where p ->> 'rank' = '1';
      v_coins := pg_temp.coins(v_all);
      perform pg_temp.ok((select sum(x) from unnest(v_coins) x) = 39600 + 400 + 10 * jsonb_array_length(g.players) + 15 * cardinality(v_won), 'nothing lost, nothing made: ' || k || v_coins::text || g.players::text);
      perform pg_temp.ok((select pot = 0 from public.game_rooms where id = v_id) and not exists (select 1 from public.room_players where room_id = v_id and staked > 0), 'the pot is empty');
      if k = 'rung' and i < 4 then perform pg_temp.ok(cardinality(v_won) = 2 and (select count(*) = 2 from unnest(v_coins) x where x = 9900 + 200 + 25), 'half the pot for each partner: ' || v_coins::text); end if;
      if i = 4 then perform pg_temp.ok(v_coins[2] = 9900, 'who left gets nothing'); end if;
    end loop;
  end loop;
  -- Called off before everyone's table is open, and a room that is closed during a game: every entry goes back.
  update public.player_progress set coins = 10000 where user_id in (select pg_temp.id(x) from unnest(v_all) x);
  v_id := pg_temp.lobby('bluff', v_all, '{"timer": 0}', 250);
  perform public.room_start(v_id); perform pg_temp.as_user('c'); perform public.room_leave(v_id);
  perform pg_temp.ok(pg_temp.coins(v_all) = '{10000,10000,10000,10000}', 'called off: ' || pg_temp.coins(v_all)::text);
  delete from public.game_rooms where id = v_id;
  v_id := pg_temp.game('rung', v_all, '{"timer": 0}', 250);
  perform pg_temp.ok(pg_temp.coins(v_all) = '{9750,9750,9750,9750}', 'paid in');
  delete from public.game_rooms where id = v_id;
  perform pg_temp.ok(pg_temp.coins(v_all) = '{10000,10000,10000,10000}', 'closed: ' || pg_temp.coins(v_all)::text);

  -- ---------- fair play at a coin table ----------
  v_id := pg_temp.lobby('rung', v_all);
  perform public.room_set_public(v_id, true);
  perform pg_temp.ok((select is_public from public.game_rooms where id = v_id), 'without coins it may be open');
  perform public.room_set_stake(v_id, 100);
  perform pg_temp.ok((select not is_public and stake = 100 from public.game_rooms where id = v_id), 'with coins it is by invitation');
  perform pg_temp.ok(pg_temp.err(format('select public.room_set_public(%L, true)', v_id)) like 'A card table for coins is by invitation only%', 'and stays so');
  insert into public.app_devices (user_id, install_id, platform) select pg_temp.id(x), '00000000-0000-0000-0000-0000000000f1'::uuid, 'android' from unnest(array['a', 'c']) x;
  perform pg_temp.ok(pg_temp.err(format('select public.room_start(%L)', v_id)) like 'Two players here use the same phone%', 'two accounts of one phone');
  perform pg_temp.ok(pg_temp.coins(v_all) = '{10000,10000,10000,10000}' and (select status <> 'playing' from public.game_rooms where id = v_id), 'nobody paid');
  perform public.room_set_stake(v_id, 0); perform public.room_start(v_id);
  perform pg_temp.ok((select status = 'playing' from public.game_rooms where id = v_id), 'without coins they may');
end $$;
select 'card games: ok' as result;
