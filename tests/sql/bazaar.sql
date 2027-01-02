-- Bazaar online (0099 and 0100), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/bazaar.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "bazaar: ok". Whole games are checked against the
-- app's engines by the contract tests of game-night-app.
begin;
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000099' || c)::uuid $$;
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
-- Nothing anyone may read names a card that is still in a hand or in the pack, every card is there once, and the counts
-- and the scores are right.
create or replace function pg_temp.sound(p_room uuid) returns void language plpgsql as $$
declare r public.game_rooms; h private.card_hands; v_hidden text[]; v_shown text[]; v_open int; v_lock int; p record; v_since bigint;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into h from private.card_hands where room_id = p_room;
  select count(*) into v_open from regexp_matches((r.state -> 'bz')::text || (r.state -> 'pots')::text, '"[2-9TJQKA][SHCD]"', 'g');
  select count(*) into v_lock from regexp_matches((r.state -> 'lock')::text, '"[2-9TJQKA]"', 'g');
  for p in select * from public.room_players where room_id = p_room loop
    perform pg_temp.ok(p.score = (select coalesce(sum(case when m[1] = 'A' then 20 when m[1] ~ '[TJQK]' then 10 else 5 end * case when m[2] = '' then 4 else 1 end), 0)
      from regexp_matches((r.state -> 'pots' -> p.seat::int)::text || (r.state -> 'lock' -> p.seat::int)::text, '"([2-9TJQKA])([SHCD]?)"', 'g') m),
      'the score of seat ' || p.seat || ': ' || p.score || ' ' || r.state::text);
  end loop;
  if r.status <> 'playing' then
    perform pg_temp.ok(h.room_id is null, 'the cards are put away');
    perform pg_temp.ok(v_open + 4 * v_lock = 52 and r.state -> 'bz' = '[]', 'everything is someone''s: ' || r.state::text);
    return;
  end if;
  select array_agg(c) into v_hidden from (select jsonb_array_elements_text(v) c from jsonb_each(h.hands) x(k, v)
    union all select jsonb_array_elements_text(h.rest)) x;
  select coalesce(max(id), 0) into v_since from public.room_events where room_id = p_room and kind = 'start';
  select array_agg(distinct m[1]) into v_shown from regexp_matches(r.state::text
    || coalesce((select string_agg(x.state::text, '') from public.room_players x where room_id = p_room), '')
    || coalesce((select string_agg(e.data::text, '') from public.room_events e where room_id = p_room and e.id > v_since), ''), '"([2-9TJQKA][SHCD])"', 'g') m;
  perform pg_temp.ok(not v_hidden && coalesce(v_shown, '{}'), 'a hidden card can be read');
  perform pg_temp.ok(cardinality(v_hidden) = (select count(distinct x) from unnest(v_hidden) x) and cardinality(v_hidden) + v_open + 4 * v_lock = 52, 'every card once');
  perform pg_temp.ok(jsonb_array_length(h.rest) = (r.state ->> 'rest')::int, 'the pack');
  perform pg_temp.ok((select bool_and(jsonb_array_length(h.hands -> (o - 1)::text) = x::int) from jsonb_array_elements_text(r.state -> 'n') with ordinality y(x, o)), 'the hands');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(r.state -> 'pots') q, jsonb_array_elements(q) g where jsonb_array_length(g) not between 2 and 3
    or (select count(distinct left(c, 1)) from jsonb_array_elements_text(g) c) <> 1), 'a group is 2 or 3 of a rank: ' || r.state::text);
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
insert into auth.users (id, email) select pg_temp.id(c), c || '@bazaar' from unnest(string_to_array('a,b,c,d,e,f,0', ',')) c on conflict do nothing;


do $$
declare v_id uuid; v jsonb; v_code text; r public.game_rooms; g public.game_results; c text; i int; n int; v_coins bigint[]; v_all text[] := array['a', 'b', 'c', 'd']; e record; k text;
begin
  foreach c in array string_to_array('a,b,c,d,e,f,0', ',') loop perform pg_temp.as_user(c); perform private.ensure_progress(auth.uid()); end loop;
  update public.player_progress set coins = 10000, boost_games = 0 where user_id in (select pg_temp.id(x) from unnest(string_to_array('a,b,c,d,e,f', ',')) x);

  -- ---------- what the app is told ----------
  v := public.app_config();
  perform pg_temp.ok(not v -> 'games' ? 'bazaar' and v -> 'newGames' ? 'bazaar', 'only the newest app knows it');
  perform pg_temp.ok(v #> '{newGames,bazaar,tables}' = v #> '{newGames,ludo,tables}', 'the same coin tables');
  perform pg_temp.ok((v #>> '{newGames,bazaar,modes,room}')::boolean and (v #>> '{newGames,bazaar,modes,cpu}')::boolean, 'its ways to play');
  perform pg_temp.ok(private.clean_rules('bazaar', '{"x": 1}') = '{"timer": 20}' and private.clean_rules('bazaar', '{"timer": 30}') = '{"timer": 30}', 'its rules');
  perform pg_temp.ok(pg_temp.err('select private.clean_rules(''bazaar'', ''{"timer": 7}'')') <> 'none', 'no odd timer');
  perform pg_temp.ok((select 'bazaar' = any(games) from public.bot_config where id = 1), 'bots play it');

  -- ---------- the lobby ----------
  v_id := pg_temp.lobby('bazaar', array['a']);
  perform pg_temp.ok(pg_temp.err(format('select public.room_start(%L)', v_id)) = 'Bazaar is for 2 to 4 players', 'not alone');
  select code into v_code from public.game_rooms where id = v_id;
  perform pg_temp.as_user('d'); perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L, %L)', v_code, '{kat,ludo,bluff}'))
    like 'This room plays Bazaar, which is only in the newest Game Night app%', 'an older app can''t join');
  foreach c in array array['b', 'c', 'd'] loop perform pg_temp.as_user(c); perform public.room_join(v_code, array['bazaar']); end loop;
  perform pg_temp.as_user('e'); perform pg_temp.ok(pg_temp.err(format('select public.room_join(%L, %L)', v_code, '{bazaar}')) = 'This room is full', 'four at most');
  delete from public.game_rooms where id = v_id;

  -- ---------- the deal, and what nobody else sees ----------
  for i in 2 .. 4 loop
    v_id := pg_temp.game('bazaar', v_all[1:i]);
    select * into r from public.game_rooms where id = v_id;
    perform pg_temp.ok(r.turn_seat = 0 and r.state -> 'n' = (array['[5, 4]', '[5, 4, 4]', '[5, 4, 4, 4]']::jsonb[])[i - 1]
      and jsonb_array_length(r.state -> 'bz') = 4 and r.state ->> 'rest' = (47 - 4 * i)::text, 'four each, four open: ' || r.state::text);
    perform pg_temp.sound(v_id);
  end loop;
  for i in 0 .. 3 loop
    perform pg_temp.as_user(pg_temp.at(v_id, i));
    select public.my_cards(x) into v from public.game_rooms x where id = v_id;
    perform pg_temp.ok(v = jsonb_build_object('h', jsonb_build_object(i::text, (select hands -> i::text from private.card_hands where room_id = v_id))), 'my own hand, and only mine: ' || v::text);
  end loop;
  insert into public.friendships (requester_id, addressee_id, status) values (pg_temp.id('a'), pg_temp.id('e'), 'accepted');
  perform pg_temp.as_user('e');
  set local role authenticated;
  select to_jsonb(x) into v from (select gr.id, gr.my_cards from public.game_rooms gr where id = v_id) x;
  perform pg_temp.ok(pg_temp.err('select * from private.card_hands') like 'permission denied%', 'the hands themselves can''t be read');
  reset role;
  perform pg_temp.ok(v ->> 'id' is not null and v -> 'my_cards' = 'null', 'a watcher gets no cards: ' || coalesce(v::text, 'nothing at all'));
  for e in select p.oid::regprocedure as sig from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private'
    and p.proname ~ '^(card|bazaar)_' and p.proname not in ('card_mine', 'card_act_mine') loop
    perform pg_temp.ok(not has_function_privilege('authenticated', e.sig, 'execute') and not has_function_privilege('anon', e.sig, 'execute'), 'nobody calls ' || e.sig);
  end loop;

  -- ---------- a turn ----------
  v_id := pg_temp.game('bazaar', array['a', 'b', 'c']);
  update private.card_hands set rest = '["2C","3C","4C","5C","6C","8C"]' where room_id = v_id;
  perform pg_temp.give(v_id, '{"0": ["7S","KS","9S","9C","QS"], "1": ["7C","KC","AS","AC"], "2": ["7D","KD","QC","QD"]}',
    '{"n": [5, 4, 4], "rest": 6, "bz": ["7H","KH","2S","AD"]}');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "c": "7C", "to": -1}', 'It is not your turn', 'in turn');
  perform pg_temp.deny(v_id, 'e', '{"t": "play", "c": "7C", "to": -1}', 'You are not in this room', 'a watcher can''t');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "c": "7C", "to": -1}', 'You don''t have that card', 'only your own');
  perform pg_temp.deny(v_id, 'a', '{"t": "play", "to": -1}', 'You don''t have that card', 'a card');
  perform pg_temp.deny(v_id, 'a', '{"t": "pass"}', 'That can''t be done now', 'no passing');
  foreach k in array array['{"t": "play", "c": "7S"}', '{"t": "play", "c": "7S", "to": 0}', '{"t": "play", "c": "7S", "to": 1}', '{"t": "play", "c": "7S", "to": 3}', '{"t": "play", "c": "7S", "to": "x"}', '{"t": "play", "c": "7S", "to": -2}'] loop
    perform pg_temp.deny(v_id, 'a', k::jsonb, 'That card doesn''t match there', 'not there: ' || k);
  end loop;
  v := pg_temp.act(v_id, 'a', '{"t": "play", "c": "7S", "to": -1}');
  perform pg_temp.ok(v @> '{"t": "play", "c": "7S", "to": -1, "took": ["7H"], "draw": 0, "again": true, "seat": 0}' and not v ? 'lock', 'takes the seven: ' || v::text);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.turn_seat = 0 and r.state @> '{"n": [5, 4, 4], "rest": 5, "bz": ["KH","2S","AD"], "pots": [[["7H","7S"]],[],[]], "by": 0, "wait": 2}', 'the table: ' || r.state::text);
  perform pg_temp.ok((select hands -> '0' = '["KS","9S","9C","QS","2C"]' from private.card_hands where room_id = v_id), 'a has drawn again');
  perform pg_temp.deny(v_id, 'b', '{"t": "play", "c": "7C", "to": 0}', 'It is not your turn', 'the match gives a another turn');
  -- The chain ends with a card that matches nothing, and only then b draws.
  v := pg_temp.act(v_id, 'a', '{"t": "play", "c": "QS", "to": -1}');
  perform pg_temp.ok(v @> '{"draw": 1}' and not v ?| array['took', 'again'] and (select turn_seat = 1 and state -> 'n' = '[4, 5, 4]' and state ->> 'wait' = '1'
    from public.game_rooms where id = v_id), 'now b: ' || v::text);
  perform pg_temp.ok((select hands -> '1' = '["7C","KC","AS","AC","3C"]' from private.card_hands where room_id = v_id), 'b has drawn');
  -- b takes them from a, c takes them again with the fourth seven, and they are locked.
  v := pg_temp.act(v_id, 'b', '{"t": "play", "c": "7C", "to": 0}');
  perform pg_temp.ok(v @> '{"took": ["7H","7S"], "to": 0, "draw": 1, "again": true}', 'stolen: ' || v::text);
  perform pg_temp.act(v_id, 'b', '{"t": "play", "c": "4C", "to": -1}');
  v := pg_temp.act(v_id, 'c', '{"t": "play", "c": "7D", "to": 1}');
  perform pg_temp.ok(v @> '{"took": ["7H","7S","7C"], "lock": {"2": ["7"]}, "draw": 2, "again": true}', 'locked: ' || v::text);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.state @> '{"pots": [[],[],[]], "lock": [[],[],["7"]], "by": 2, "wait": 3}', 'put away: ' || r.state::text);
  perform pg_temp.ok((select array_agg(score order by seat) = '{0,0,20}' and array_agg(state -> 'results' -> 0 order by seat) =
    array['{"t": 1, "s": 0, "x": 2, "l": 0}', '{"t": 1, "s": 2, "x": 3, "l": 0}', '{"t": 1, "s": 3, "x": 0, "l": 1}']::jsonb[] from public.room_players where room_id = v_id), 'what each did');
  -- A card without a match lies down, and the next of its rank takes it. One's own top group can grow.
  perform pg_temp.act(v_id, 'c', '{"t": "play", "c": "6C", "to": -1}');
  v := pg_temp.act(v_id, 'a', '{"t": "play", "c": "9S", "to": -1}');
  perform pg_temp.ok(not v ? 'took' and (select state -> 'bz' = '["KH","2S","AD","QS","4C","6C","9S"]' and state ->> 'wait' = '1' from public.game_rooms where id = v_id), 'thrown: ' || v::text);
  -- The pack is empty now, and the chain goes on without it.
  v := pg_temp.act(v_id, 'b', '{"t": "play", "c": "KC", "to": -1}');
  perform pg_temp.ok(v @> '{"again": true}' and not v ? 'draw' and (select turn_seat = 1 and state -> 'n' = '[4, 3, 4]' from public.game_rooms where id = v_id), 'nothing to draw: ' || v::text);
  perform pg_temp.act(v_id, 'b', '{"t": "play", "c": "AS", "to": -1}');
  perform pg_temp.act(v_id, 'b', '{"t": "play", "c": "AC", "to": 1}');
  perform pg_temp.ok((select turn_seat = 1 and state ->> 'wait' = '2' from public.game_rooms where id = v_id), 'adding to my own gives another turn too');
  perform pg_temp.act(v_id, 'b', '{"t": "play", "c": "3C", "to": -1}');
  perform pg_temp.deny(v_id, 'c', '{"t": "play", "c": "KD", "to": 1}', 'That card doesn''t match there', 'the kings lie under the aces');
  perform pg_temp.act(v_id, 'c', '{"t": "play", "c": "5C", "to": -1}');
  perform pg_temp.act(v_id, 'a', '{"t": "play", "c": "9C", "to": -1}');
  perform pg_temp.ok((select state -> 'pots' = '[[["9S","9C"]],[["KH","KC"],["AD","AS","AC"]],[]]' from public.game_rooms where id = v_id), 'on top of each other');
  -- b holds nothing any more, so after a it is c.
  perform pg_temp.act(v_id, 'a', '{"t": "play", "c": "KS", "to": -1}');
  perform pg_temp.ok((select turn_seat = 2 and state -> 'n' = '[2, 0, 3]' from public.game_rooms where id = v_id), 'who holds nothing is left out');

  -- What lay under a stolen group can be locked by that.
  v_id := pg_temp.game('bazaar', array['a', 'b']);
  perform pg_temp.give(v_id, '{"0": ["5S","KS","9S","9C","QS"], "1": ["7C","KC","AS","AC"]}',
    '{"bz": [], "pots": [[], [["8S","8H"],["5H","5D"],["8C","8D"],["5C"]]]}');
  update public.game_rooms set state = jsonb_set(state, '{pots,1}', '[["3S","3C"],["8S","8H"],["5H","5C"]]') where id = v_id;
  v := pg_temp.act(v_id, 'a', '{"t": "play", "c": "5S", "to": 1}');
  perform pg_temp.ok((select state -> 'pots' = '[[["5H","5C","5S"]],[["3S","3C"],["8S","8H"]]]' from public.game_rooms where id = v_id), 'one group at a time');
  perform pg_temp.ok(private.bazaar_settled('[["8S","8H"],["8C","8D"]]', '["3"]') = '{"pot": [], "lock": ["3", "8"]}'
    and private.bazaar_settled('[["4S","4H"],["8S","8H"],["8C","8D"]]', '[]') = '{"pot": [["4S", "4H"]], "lock": ["8"]}'
    and private.bazaar_settled('[["4S","4H"],["8S","8H"],["4C","4D"]]', '[]') = '{"pot": [["4S", "4H"], ["8S", "8H"], ["4C", "4D"]], "lock": []}', 'equal groups on top are one');

  -- The end: what is left goes to who took something last.
  v_id := pg_temp.game('bazaar', array['a', 'b']);
  perform pg_temp.give(v_id, '{"0": ["5S"], "1": ["9C"]}', '{"n": [1, 1], "rest": 0, "bz": ["5H","2S","3S"], "pots": [[], [["8S","8H"]]], "by": 1}');
  update private.card_hands set rest = '[]' where room_id = v_id;
  v := pg_temp.act(v_id, 'a', '{"t": "play", "c": "5S", "to": -1}');
  perform pg_temp.ok(not v ? 'draw' and not v ? 'end', 'no more cards to draw: ' || v::text);
  v := pg_temp.act(v_id, 'b', '{"t": "play", "c": "9C", "to": -1}');
  perform pg_temp.ok(v @> '{"end": true, "left": ["2S","3S","9C"]}', 'a took last: ' || v::text);
  select * into g from public.game_results where room_id = v_id;
  perform pg_temp.ok((select array_agg((p ->> 'score')::int order by (p ->> 'seat')::int) = '{25,10}' from jsonb_array_elements(g.players) p), 'the points: ' || g.players::text);

  -- ---------- whole games ----------
  for i in 1 .. 15 loop
    n := 2 + i % 3;
    v_id := pg_temp.game('bazaar', v_all[1:n]);
    perform pg_temp.ok(pg_temp.finish(v_id, i % 4 = 0) = 48, '48 cards are played');
    select * into g from public.game_results where room_id = v_id;
    perform pg_temp.ok((select sum((p ->> 'score')::int) = 400 and count(*) = n from jsonb_array_elements(g.players) p), 'all 400 points: ' || g.players::text);
    perform pg_temp.ok((select bool_and((p ->> 'rank')::int = 1 + (select count(*) from jsonb_array_elements(g.players) o where (o ->> 'score')::int > (p ->> 'score')::int)) from jsonb_array_elements(g.players) p), 'the most points win');
  end loop;
  -- The next game starts with the next player.
  perform pg_temp.as_user('a'); perform public.room_start(v_id); perform pg_temp.loaded(v_id, v_all[1:n]);
  perform pg_temp.ok((select turn_seat = 1 and state #>> '{n,1}' = '5' from public.game_rooms where id = v_id), 'b starts now');

  -- ---------- the clock, bots and who leaves ----------
  v_id := pg_temp.game('bazaar', array['a', 'b', 'c'], '{"timer": 20}');
  -- Nothing in any hand matches anything, so every turn is one card.
  update private.card_hands set rest = '["2H","3H","4H","5H","6H","TD"]' where room_id = v_id;
  perform pg_temp.give(v_id, '{"0": ["2S","3S","4S","5S","6S"], "1": ["7S","8S","9S","TS"], "2": ["JS","QS","KS","AS"]}', '{"n": [5, 4, 4], "rest": 6, "bz": []}');
  update public.game_rooms set turn_deadline = now() - interval '1 second' where id = v_id;
  perform pg_temp.as_user('b'); perform public.room_auto_roll(v_id);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.turn_seat = 1 and (select data ->> 'auto' = 'true' from public.room_events where room_id = v_id and kind = 'roll' order by id desc limit 1), 'played for a');
  perform pg_temp.ok(r.turn_deadline > now() + interval '20 seconds', 'with time to see it');
  perform pg_temp.as_user('b'); perform public.room_leave(v_id);
  select * into r from public.game_rooms where id = v_id;
  perform pg_temp.ok(r.status = 'playing' and r.turn_seat = 2 and r.state -> 'gone' ? '1', 'the cards of who left are played for them');
  perform pg_temp.act(v_id, 'c', '{"t": "play", "c": "JS", "to": -1}');
  perform pg_temp.act(v_id, 'a', (select jsonb_build_object('t', 'play', 'to', -1, 'c', x.c) from private.card_hands h, jsonb_array_elements_text(h.hands -> '0') x(c)
    where h.room_id = v_id and not exists (select 1 from public.game_rooms gr, jsonb_array_elements_text(gr.state -> 'bz') o where gr.id = v_id and left(o, 1) = left(x.c, 1)) limit 1));
  perform pg_temp.ok((select turn_seat = 2 from public.game_rooms where id = v_id), 'past the empty place');
  perform pg_temp.as_user('c'); perform public.room_leave(v_id);
  perform pg_temp.ok((select status = 'finished' from public.game_rooms where id = v_id), 'one left: the end');

  v_id := pg_temp.lobby('bazaar', array['a']);
  perform public.room_add_bot(v_id); perform public.room_add_bot(v_id);
  perform public.room_start(v_id); perform public.room_loaded(v_id);
  for i in 1 .. 60 loop
    select * into r from public.game_rooms where id = v_id;
    exit when r.status <> 'playing';
    if pg_temp.at(v_id, r.turn_seat) = 'a' and exists (select 1 from public.room_players where room_id = v_id and seat = r.turn_seat and user_id = pg_temp.id('a')) then
      perform pg_temp.act(v_id, 'a', private.card_choice(v_id, r.turn_seat, false));
    else
      update public.game_rooms set turn_deadline = now() - interval '1 second' where id = v_id;
      perform public.room_auto_roll(v_id);
    end if;
    perform pg_temp.sound(v_id);
  end loop;
  perform pg_temp.ok(r.status = 'finished', 'a game with bots ends');

  -- ---------- coins ----------
  v_coins := pg_temp.coins(array['a', 'b']);
  v_id := pg_temp.game('bazaar', array['a', 'b'], '{"timer": 0}', 100);
  perform pg_temp.ok(pg_temp.coins(array['a', 'b']) = array[v_coins[1] - 100, v_coins[2] - 100], 'the stakes');
  perform pg_temp.ok(pg_temp.err(format('select public.room_set_public(%L, true)', v_id)) <> 'none', 'by invitation only');
  update public.economy_config set game_coins = 0, win_coins = 0;
  perform pg_temp.finish(v_id);
  select * into g from public.game_results where room_id = v_id;
  perform pg_temp.ok((select sum(x) from unnest(pg_temp.coins(array['a', 'b'])) x) = v_coins[1] + v_coins[2], 'every coin is paid out');
end $$;
select 'bazaar: ok';
rollback;
