-- What new_games_quick.sql, new_games_cups.sql and new_games_clubs.sql share (0098). It is no test by itself.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000098' || c)::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.at(p_room uuid, p_seat int) returns text language sql as $$
  select right(user_id::text, 1) from public.room_players where room_id = p_room and seat = p_seat $$;
create or replace function pg_temp.loaded(p_room uuid) returns void language plpgsql as $$
declare c text;
begin foreach c in array (select array_agg(right(user_id::text, 1)) from public.room_players where room_id = p_room) loop
  perform pg_temp.as_user(c); perform public.room_loaded(p_room); end loop; end $$;
create or replace function pg_temp.coins(c text) returns bigint language sql as $$ select coins from public.player_progress where user_id = pg_temp.id(c) $$;
create or replace function pg_temp.points(c text) returns int language sql as $$
  select coalesce((select points from public.rank_points where user_id = pg_temp.id(c) and season = private.season_now()), 0) $$;
-- Two at a quick table. They have both opened the game.
create or replace function pg_temp.meet(p_game text, a text, b text, p_stake bigint default 100, p_ranked boolean default false) returns uuid language plpgsql as $$
declare v_code text; v_id uuid;
begin
  perform pg_temp.as_user(a); v_code := public.quick_match(p_game, p_ranked, p_stake, p_games => array[p_game]);
  perform pg_temp.ok((select max_players = 2 and status = 'lobby' from public.game_rooms where code = v_code), 'a table for two: ' || p_game);
  perform pg_temp.as_user(b);
  perform pg_temp.ok(public.quick_match(p_game, p_ranked, p_stake, p_games => array[p_game]) = v_code, 'they meet: ' || p_game);
  select id into v_id from public.game_rooms where code = v_code and status = 'playing';
  perform pg_temp.ok(v_id is not null, 'it starts');
  perform pg_temp.loaded(v_id);
  return v_id;
end $$;
-- Nothing anyone may read names a card that is hidden. Bluff shows what a call turned over, so it is left out there.
create or replace function pg_temp.sound(p_room uuid) returns void language plpgsql as $$
declare r public.game_rooms; h private.card_hands; v_hidden text[]; v_shown text;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.status <> 'playing' then perform pg_temp.ok(not exists (select 1 from private.card_hands where room_id = p_room), 'the cards are put away'); return; end if;
  perform pg_temp.ok(exists (select 1 from public.room_players where room_id = p_room and seat = r.turn_seat), 'a player is on turn, not the computer');
  select * into h from private.card_hands where room_id = p_room;
  select array_agg(c) into v_hidden from (select jsonb_array_elements_text(v) c from jsonb_each(h.hands) x(k, v)
    union all select jsonb_array_elements_text(h.rest) union all select jsonb_array_elements_text(h.pile)) x;
  if r.game not in ('bluff', 'bazaar') then
    perform pg_temp.ok(cardinality(v_hidden) + jsonb_array_length(r.state -> 'trick') + jsonb_array_length(r.state -> 'seen') = 52, '52 cards');
  end if;
  perform pg_temp.ok((select bool_and(jsonb_array_length(v) = (r.state -> 'n' ->> k::int)::int) and count(*) = case when r.game = 'bazaar' then 2 else 4 end from jsonb_each(h.hands) x(k, v)), 'what everyone holds');
  v_shown := r.state::text || (select string_agg(state::text, '') from public.room_players where room_id = p_room);
  perform pg_temp.ok(not exists (select 1 from unnest(v_hidden) c where strpos(v_shown, '"' || c || '"') > 0), 'a hidden card can be read: ' || r.game);
  perform pg_temp.ok(r.game = 'bazaar' and not r.state ? 'bots' or (select count(*) from jsonb_object_keys(r.state -> 'bots')) = 2 and (select count(*) from jsonb_object_keys(r.state -> 'gone')) = 2, 'two seats of the computer');
end $$;
-- Plays a card game to its end, the players by what the computer would do.
create or replace function pg_temp.finish(p_room uuid) returns int language plpgsql as $$
declare r public.game_rooms; n int := 0; v jsonb;
begin
  loop
    select * into r from public.game_rooms where id = p_room;
    exit when r.status <> 'playing';
    n := n + 1;
    if n > 3000 then raise exception 'FAILED: % never ends: %', r.game, r.state; end if;
    perform pg_temp.as_user(pg_temp.at(p_room, r.turn_seat));
    select public.my_cards(g) into v from public.game_rooms g where id = p_room;
    perform pg_temp.ok((select array_agg(k) = array[r.turn_seat::text] from jsonb_object_keys(v -> 'h') k), 'only their own cards: ' || v::text);
    perform public.card_act(p_room, private.card_choice(p_room, r.turn_seat, false));
    perform pg_temp.sound(p_room);
  end loop;
  return n;
end $$;
-- Any game to its end by the clock, without anyone counting as away.
create or replace function pg_temp.run_out(p_room uuid) returns void language plpgsql as $$
declare n int := 0; r public.game_rooms;
begin
  while (select status = 'playing' from public.game_rooms where id = p_room) loop
    n := n + 1;
    if n > 5000 then raise exception 'FAILED: never ends'; end if;
    update public.room_players set missed = 0 where room_id = p_room;
    select * into r from public.game_rooms where id = p_room;
    -- The clock lets every arrow go wide, and two who never hit would be level for ever.
    if r.game = 'archery' then
      perform private.archery_shoot_for(p_room, (select user_id from public.room_players where room_id = p_room and seat = r.turn_seat), private.archery_bot_shot(r), false);
    else perform private.auto_roll(p_room, true); end if;
  end loop;
end $$;
-- Plays every open match of a tournament until it is over. In a tie they play again.
create or replace function pg_temp.play_cup(p_t uuid) returns int language plpgsql as $$
declare m public.tournament_matches; v_id uuid; v_code text; n int := 0; c text; r public.game_rooms;
begin
  loop
    select * into m from public.tournament_matches where tournament_id = p_t and status in ('ready', 'playing') order by round, slot limit 1;
    exit when not found;
    n := n + 1;
    if n > 300 then raise exception 'FAILED: the tournament never ends'; end if;
    perform pg_temp.as_user(right(m.p1_id::text, 1));
    v_code := public.tournament_match_room(m.id);
    select id into v_id from public.game_rooms where code = v_code;
    foreach c in array array[right(m.p1_id::text, 1), right(m.p2_id::text, 1)] loop perform pg_temp.as_user(c); perform public.room_start(v_id); end loop;
    perform pg_temp.loaded(v_id);
    select * into r from public.game_rooms where id = v_id;
    perform pg_temp.ok(r.status = 'playing' and r.max_players = 2, 'the match runs');
    if private.is_card_game(r.game) then perform pg_temp.sound(v_id); end if;
    perform pg_temp.run_out(v_id);
    if (select status from public.tournament_matches where id = m.id) = 'done' then
      select * into m from public.tournament_matches where id = m.id;
      perform pg_temp.ok(r.game = 'tic_tac_toe' or m.winner_id is null and m.p1_score = m.p2_score or m.winner_id is not null
        and case when r.game in ('archery', 'ludo') then m.p1_score >= m.p2_score else m.p1_score > m.p2_score end = (m.winner_id = m.p1_id)
        or r.game in ('archery', 'ludo') and m.p1_score = m.p2_score, 'more is better: ' || r.game || ' ' || m.p1_score || ':' || m.p2_score);
      -- Whoever won the match is who won the game.
      if m.winner_id is not null and not (r.game = 'tic_tac_toe' and m.p1_score = m.p2_score) then
        perform pg_temp.ok((select winner_names = array[m.winner_name] from public.game_results where room_id = v_id order by round desc limit 1),
          'the same winner in the match and the game: ' || r.game);
      end if;
    end if;
  end loop;
  return n;
end $$;
insert into auth.users (id, email) select pg_temp.id(c), c || '@duel' from unnest(string_to_array('a,b,c,d,e,f', ',')) c on conflict do nothing;
delete from public.app_devices where user_id in (select pg_temp.id(c) from unnest(string_to_array('a,b,c,d,e,f', ',')) c);
update public.economy_config set game_coins = 0, win_coins = 0;
do $$ declare c text; begin
  foreach c in array string_to_array('a,b,c,d,e,f', ',') loop
    perform pg_temp.as_user(c); perform private.ensure_progress(auth.uid());
    insert into public.profiles (user_id, name, friend_code) values (pg_temp.id(c), 'Player ' || c, private.new_friend_code()) on conflict (user_id) do update set name = excluded.name;
  end loop;
  update public.player_progress set coins = 100000 where user_id in (select pg_temp.id(x) from unnest(string_to_array('a,b,c,d,e,f', ',')) x);
end $$;
