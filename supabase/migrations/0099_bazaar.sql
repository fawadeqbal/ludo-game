-- 0099: Bazaar online. Run this once in the Supabase SQL editor, after 0098. Safe to run twice.
--
-- For the app (Flutter) only, the way the other card games came in 0095: the web app and app versions before this don't
-- name it in p_games, so nothing they ask for has it, and joining a room with it says to update the app. Everything they
-- call works as before.
--
-- It is in every way to play that 0098 gave the other new games. Two can play it, so in Quick match, tournaments and club
-- matches there is no computer at the table.
--
-- 2 to 4 players. Everyone gets four cards and four lie open in the Bazaar. Whoever is on turn has drawn a card and plays
-- one. Only the rank counts: it takes the group of its rank in the Bazaar, or the group on top of another player's pot, and
-- lies with it on top of its player's own pot. Or it joins the top group of its player. Four of a rank are locked for good.
-- A card that takes nothing stays in the Bazaar. At the end whoever took a group last gets what is left there, and the most
-- points win: 2 to 9 are 5 points each, a ten, jack, queen or king is 10, and an ace is 20. The rules are those of
-- packages/game_engines/lib/src/bazaar in game-night-app, and its contract tests play whole games through both.
--
-- Hands and the pack are only in private.card_hands, as in 0095. game_rooms.state is {n: [cards in each hand], rest: cards
-- in the pack, bz: [cards in the Bazaar], pots: [[[cards of a group], ..the top one last] for each seat], lock: [[ranks] for
-- each seat], by: who took something last, wait, gone}.
-- A turn is a 'roll' event with {t: play, c: card, to: -1 for the Bazaar or a seat, took: [cards], lock: {seat: [ranks]},
-- draw: who draws now, left: [cards] for who took last, end, auto}. room_players.state is {results: [{t: groups taken,
-- s: cards taken from players, x: cards lost to them, l: ranks locked}]}, and score is what every card they have is worth.
-- Rules: {timer}.

-- ---------- allow the new game ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check
  check (game in (
'double_six', 'snakes', 'carrom', 'kat', 'ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery', 'bazaar'));
alter table public.tournaments drop constraint if exists tournaments_game_check;
alter table public.tournaments add constraint tournaments_game_check
  check (game in (
'double_six', 'snakes', 'carrom', 'kat', 'ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery', 'bazaar'));

update public.bot_config set games = array_append(games, 'bazaar') where id = 1 and not ('bazaar' = any(games));

create or replace function private.is_card_game(p_game text)
returns boolean language sql immutable set search_path = '' as $$ select p_game in ('rung', 'call_break', 'bluff', 'bazaar') $$;

create or replace function private.shows_game(p_game text, p_games text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_game not in ('ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff', 'archery', 'bazaar') or coalesce(p_game = any (p_games), false) $function$;

create or replace function private.game_title(p_game text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_game when 'double_six' then 'Double six dice' when 'snakes' then 'Snakes and ladders' when 'carrom' then 'Carrom'
    when 'kat' then 'Kat' when 'ludo' then 'Ludo' when 'tic_tac_toe' then 'Tic tac toe' when 'rung' then 'Rung'
    when 'call_break' then 'Call Break' when 'bluff' then 'Bluff' when 'archery' then 'Archery' when 'bazaar' then 'Bazaar' else p_game end $function$;

-- Same as before, plus Bazaar, which has only a timer.
create or replace function private.clean_rules(p_game text, p_rules jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare d int; r int; t int; x int; v int; q int; k text;
begin
  if p_game = 'kat' then
    v := case when p_rules ->> 'v' in ('3', '6', '9', '12') then (p_rules ->> 'v')::int else 9 end;
    t := coalesce((p_rules ->> 'timer')::int, 30);
    if t not in (0, 20, 30, 45, 60) then raise exception 'Choose a move timer of 20, 30, 45 or 60 seconds, or Off'; end if;
    q := coalesce((p_rules ->> 'quiet')::int, 50);
    if q not in (0, 30, 50, 100) then raise exception 'Choose 30, 50 or 100 moves, or Off'; end if;
    k := coalesce(p_rules ->> 'take', 'protect');
    if k not in ('protect', 'always', 'strict') then k := 'protect'; end if;
    return jsonb_build_object('v', v,
      'fly', case when v = 3 then false else coalesce((p_rules ->> 'fly')::boolean, v <> 6) end,
      'take', case when v = 3 then 'protect' else k end,
      'dbl', case when v <> 3 and p_rules ->> 'dbl' = '2' then 2 else 1 end,
      'quiet', q, 'timer', t);
  end if;
  t := coalesce((p_rules ->> 'timer')::int, case when p_game in ('carrom', 'archery') or private.is_card_game(p_game) then 20 else 15 end);
  if t not in (0, 10, 15, 20, 30) then raise exception 'Choose a roll timer of 10, 15, 20 or 30 seconds, or Off'; end if;
  if p_game = 'double_six' then
    d := coalesce((p_rules ->> 'dice')::int, 2);
    r := coalesce((p_rules ->> 'results')::int, 5);
    x := coalesce((p_rules ->> 'reroll')::int, 0);
    if d not in (1, 2) then raise exception 'Choose 1 or 2 dice'; end if;
    if r < 1 or r > 50 then raise exception 'Rolls must be between 1 and 50'; end if;
    if x not in (0, 1, 3) then raise exception 'Gem re-rolls are Off, 1 or 3 for each player'; end if;
    return jsonb_build_object('dice', d, 'results', r, 'timer', t) || case when x > 0 then jsonb_build_object('reroll', x) else '{}'::jsonb end;
  end if;
  if p_game = 'snakes' then
    k := coalesce(p_rules ->> 'level', 'hard');
    if k not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
    return jsonb_build_object(
      'exact', coalesce((p_rules ->> 'exact')::boolean, true),
      'six', coalesce((p_rules ->> 'six')::boolean, true),
      'level', k,
      'timer', t);
  end if;
  if p_game = 'carrom' then
    r := coalesce((p_rules ->> 'players')::int, 2);
    x := coalesce((p_rules ->> 'to')::int, 0);
    if r not in (2, 4) then raise exception 'Carrom is for 2 players (singles) or 4 (doubles)'; end if;
    if x not in (0, 12, 25) then raise exception 'Play one board, or to 12 or 25 points'; end if;
    return jsonb_build_object('players', r, 'to', x, 'timer', t);
  end if;
  if p_game = 'ludo' then
    r := coalesce((p_rules ->> 'pieces')::int, 4);
    if r not in (2, 4) then raise exception 'Play with 4 pieces each, or 2 for a quick game'; end if;
    return jsonb_build_object('teams', coalesce((p_rules ->> 'teams')::boolean, false), 'pieces', r, 'timer', t);
  end if;
  if p_game = 'tic_tac_toe' then return jsonb_build_object('timer', t); end if;
  if p_game = 'rung' then
    r := coalesce((p_rules ->> 'sir')::int, 1);
    x := coalesce((p_rules ->> 'to')::int, 0);
    if r not in (1, 2) then raise exception 'Play single sir or double sir'; end if;
    if x not in (0, 5, 10) then raise exception 'Play one hand, or to 5 or 10 points'; end if;
    return jsonb_build_object('sir', r, 'to', x, 'timer', t);
  end if;
  if p_game = 'call_break' then
    r := coalesce((p_rules ->> 'hands')::int, 5);
    if r not in (1, 3, 5) then raise exception 'Play 1, 3 or 5 hands'; end if;
    return jsonb_build_object('hands', r, 'timer', t);
  end if;
  if p_game in ('bluff', 'bazaar') then return jsonb_build_object('timer', t); end if;
  if p_game = 'archery' then
    k := coalesce(p_rules ->> 'range', 'short');
    r := coalesce((p_rules ->> 'rounds')::int, 3);
    if k not in ('short', 'long') then raise exception 'Choose the short or the long range'; end if;
    if r not in (3, 6) then raise exception 'Shoot 3 or 6 rounds'; end if;
    -- Drawing and holding the bow takes up to 9 seconds.
    if t = 10 then raise exception 'Choose a shot timer of 15, 20 or 30 seconds, or Off'; end if;
    return jsonb_build_object('range', k, 'rounds', r, 'timer', t);
  end if;
  raise exception 'Unknown game';
end;
$function$;

insert into public.game_settings (game, modes, free_table, tables, quick_rules, ranked_rules, tfees)
select 'bazaar', '{"room": true, "quick": true, "ranked": false, "cpu": true, "tournament": true}', false,
  (select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'on', true) order by l.coins), '[]') from public.table_looks l),
  private.clean_rules('bazaar', '{}'), private.clean_rules('bazaar', '{}'),
  (select tfees from public.game_settings where game = 'snakes')
on conflict (game) do nothing;

create or replace function public.my_cards(r public.game_rooms)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when r.game in ('rung', 'call_break', 'bluff', 'bazaar') and r.status = 'playing' then private.card_mine(r.id) end $$;

-- ---------- a game ----------
create or replace function private.bazaar_worth(p_rank text)
returns int language sql immutable set search_path = '' as $$
  select case when p_rank = 'A' then 20 when p_rank in ('T', 'J', 'Q', 'K') then 10 else 5 end $$;

-- Equal groups that came to lie on each other on top of a pot are one, and four of a rank are locked, which may bring the
-- next two together.
create or replace function private.bazaar_settled(p_pot jsonb, p_lock jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_pot jsonb := p_pot; v_lock jsonb := p_lock; n int;
begin
  loop
    n := jsonb_array_length(v_pot);
    exit when n = 0;
    if jsonb_array_length(v_pot -> -1) = 4 then
      v_lock := v_lock || to_jsonb(left(v_pot -> -1 ->> 0, 1));
      v_pot := v_pot - -1;
    elsif n > 1 and left(v_pot -> -2 ->> 0, 1) = left(v_pot -> -1 ->> 0, 1) then
      v_pot := (v_pot - -1 - -1) || jsonb_build_array((v_pot -> -2) || (v_pot -> -1));
    else
      exit;
    end if;
  end loop;
  return jsonb_build_object('pot', v_pot, 'lock', v_lock);
end;
$$;

-- Four cards to everyone and a fifth to whoever starts, and then four open ones.
create or replace function private.bazaar_opening(p_room uuid, p_players int, p_first int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_counts int[]; v_open jsonb; v_none jsonb; v_left int;
begin
  select array_agg(case when s = p_first then 5 else 4 end order by s), jsonb_agg('[]'::jsonb) into v_counts, v_none from generate_series(0, p_players - 1) s;
  perform private.card_deal(p_room, v_counts);
  select jsonb_agg(c order by o) filter (where o <= 4), count(*) - 4 into v_open, v_left
  from private.card_hands h, jsonb_array_elements(h.rest) with ordinality x(c, o) where h.room_id = p_room;
  update private.card_hands set rest = rest - 0 - 0 - 0 - 0 where room_id = p_room;
  return jsonb_build_object('n', to_jsonb(v_counts), 'rest', v_left, 'bz', v_open, 'pots', v_none, 'lock', v_none, 'by', null);
end;
$$;

-- Two can play it, so nobody needs a computer at the table where strangers meet.
create or replace function private.card_duel(r public.game_rooms)
returns boolean language sql immutable set search_path = '' as $$
  select private.is_card_game(r.game) and r.game <> 'bazaar' and (r.kind in ('quick', 'ranked') or r.match_id is not null) $$;

-- By its name it runs before game_rooms_turn_deadline, which needs the turn.
create or replace function private.card_room()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_n int; v_first int; v_counts int[]; v_duel boolean; v_step int := 1; v_bots jsonb; v_names jsonb;
begin
  if not private.is_card_game(new.game) then return new; end if;
  v_duel := private.card_duel(new);
  new.max_players := case when v_duel or new.game = 'bazaar' and (new.kind <> 'casual' or new.match_id is not null) then 2 when new.game = 'bluff' then 6 else 4 end;
  -- Strangers could be two people who show each other their cards. Friends know who they play with.
  if new.stake > 0 and new.is_public then
    if tg_op = 'UPDATE' and not old.is_public then
      raise exception 'A card table for coins is by invitation only, so nobody brings a friend who shows them cards';
    end if;
    new.is_public := false;
  end if;
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select count(*) into v_n from public.room_players where room_id = new.id;
    if v_duel then
      if v_n <> 2 then raise exception '% needs two players here', private.game_title(new.game); end if;
    elsif new.game = 'bazaar' and (v_n < 2 or v_n > new.max_players) then raise exception 'Bazaar is for 2 to 4 players';
    elsif new.game = 'bluff' and v_n not between 3 and 6 then raise exception 'Bluff is for 3 to 6 players';
    elsif new.game not in ('bluff', 'bazaar') and v_n <> 4 then raise exception '% needs four players', private.game_title(new.game); end if;
    if new.stake > 0 and exists (select 1 from public.room_players a join public.room_players b on b.room_id = a.room_id and b.user_id > a.user_id
        where a.room_id = new.id and private.share_phone(a.user_id, b.user_id)) then
      raise exception 'Two players here use the same phone, so they can see each other''s cards. Play this one without coins';
    end if;
    -- Those who left the lobby may have left gaps.
    update public.room_players set seat = seat + 1000, score = 0 where room_id = new.id;
    -- In a duel of Rung the two sit side by side, each across from a computer. In the other games there is a computer after
    -- each of them, so nobody misses what it plays.
    if v_duel and new.game <> 'rung' then v_step := 2; end if;
    update public.room_players p set seat = s.k * v_step, state = case new.game
        when 'bluff' then '{"results": [{"p": 0, "c": 0, "r": 0, "x": 0}]}'::jsonb
        when 'bazaar' then '{"results": [{"t": 0, "s": 0, "x": 0, "l": 0}]}'::jsonb
        when 'rung' then '{"t": 0, "results": []}'::jsonb else '{"results": []}'::jsonb end
    from (select user_id, row_number() over (order by seat) - 1 as k from public.room_players where room_id = new.id) s
    where p.room_id = new.id and p.user_id = s.user_id;
    v_first := (new.round - 1) % v_n;
    if v_duel then
      -- Who begins is a toss in the first game, and then they take turns.
      v_first := (abs(hashtext(new.id::text) % 2) + new.round) % 2 * v_step;
      v_n := 4;
      select jsonb_object_agg(s.seat::text, b.user_id), jsonb_object_agg(s.seat::text, coalesce(b.name, 'Computer')) into v_bots, v_names
      from (select g.seat, row_number() over (order by g.seat) as k from generate_series(0, 3) g(seat)
            where not exists (select 1 from public.room_players p where p.room_id = new.id and p.seat = g.seat)) s
      left join (select user_id, name, row_number() over (order by active desc, random()) as k from public.bot_settings) b on b.k = s.k;
    end if;
    if new.game = 'bazaar' then
      -- Strangers toss for who begins, as in the other card games.
      if new.max_players = 2 then v_first := (abs(hashtext(new.id::text) % 2) + new.round) % 2; end if;
      new.state := private.bazaar_opening(new.id, v_n, v_first);
      new.turn_seat := v_first;
      return new;
    end if;
    if new.game = 'bluff' then
      select array_agg(52 / v_n + case when (s - v_first + v_n) % v_n < 52 % v_n then 1 else 0 end order by s) into v_counts
      from generate_series(0, v_n - 1) s;
      new.state := jsonb_build_object('n', to_jsonb(v_counts), 'rank', null, 'by', null, 'last', 0, 'pile', 0, 'pass', 0);
      update public.room_players set score = v_counts[seat + 1] where room_id = new.id;
    else
      new.state := private.card_opening(new.game, 1, v_first, '[0, 0]');
      v_counts := private.nums(new.state -> 'n');
    end if;
    if v_duel then new.state := new.state || jsonb_build_object('bots', v_bots, 'gone', v_names); end if;
    new.turn_seat := v_first;
    perform private.card_deal(new.id, v_counts);
  elsif new.status <> 'playing' then
    delete from private.card_hands where room_id = new.id;
  end if;
  return new;
end;
$function$;

create or replace function public.quick_match(p_game text, p_ranked boolean DEFAULT false, p_stake bigint DEFAULT 0, p_level text DEFAULT NULL::text, p_games text[] DEFAULT NULL::text[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake bigint := coalesce(p_stake, 0);
  v_level text := case when p_game = 'snakes' then coalesce(p_level, 'hard') end;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom', 'ludo', 'tic_tac_toe', 'archery', 'rung', 'call_break', 'bluff', 'bazaar') then
    raise exception 'Unknown game';
  end if;
  if p_game in ('bluff', 'bazaar') and not private.shows_game(p_game, p_games) then
    raise exception '% in Quick match is only in the newest Game Night app. Update the app to play.', private.game_title(p_game);
  end if;
  if p_ranked and v_stake <> 0 then raise exception 'Ranked matches are free to play'; end if;
  if not private.stake_ok(v_stake) then raise exception 'Pick one of the coin tables'; end if;
  if v_level is not null and v_level not in ('easy', 'medium', 'hard') then raise exception 'Choose an Easy, Medium or Hard board'; end if;
  select g.code into v_code from public.game_rooms g join public.room_players p on p.room_id = g.id and p.user_id = v_uid
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' limit 1;
  if v_code is not null then return v_code; end if;
  perform private.ensure_progress(v_uid);
  if v_stake > 0 and (select coins from public.player_progress where user_id = v_uid) < v_stake then
    raise exception 'You need % coins for this table', v_stake;
  end if;
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and updated_at < now() - interval '10 minutes';
  -- One search at a time per table, so two players arriving together can't both open a table and wait apart.
  perform pg_advisory_xact_lock(hashtextextended('quick_match:' || v_kind || ':' || p_game || ':' || v_stake || ':' || coalesce(v_level, ''), 0));
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.updated_at > now() - interval '45 seconds'
    and (v_level is null or coalesce(g.rules ->> 'level', 'hard') = v_level)
    and not (private.is_card_game(p_game) and exists (select 1 from public.room_players p where p.room_id = g.id and private.share_phone(p.user_id, v_uid)))
    and g.host_id <> v_uid and (select count(*) from public.room_players p where p.room_id = g.id) < g.max_players
  order by g.created_at limit 1 for update skip locked;
  if found then
    insert into public.room_players (room_id, user_id, name, seat) values (r.id, v_uid, private.player_name(),
      (select coalesce(max(seat) + 1, 0) from public.room_players where room_id = r.id));
    insert into public.room_events (room_id, user_id, round, kind) values (r.id, v_uid, r.round, 'join');
    update public.room_players set score = 0, state = '{}'::jsonb where room_id = r.id;
    update public.game_rooms set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = r.id)
    where id = r.id;
    insert into public.room_events (room_id, round, kind) values (r.id, r.round + 1, 'start');
    return r.code;
  end if;
  v_code := private.new_code();
  insert into public.game_rooms (code, game, name, host_id, rules, max_players, kind, stake)
  values (v_code, p_game, case when p_ranked then 'Ranked match' when v_stake > 0 then 'Quick match · ' || v_stake || ' coins' else 'Quick match' end,
          v_uid, private.clean_rules(p_game, case when v_level is null then '{}'::jsonb else jsonb_build_object('level', v_level) end), 2, v_kind, v_stake)
  returning id into v_id;
  insert into public.room_players (room_id, user_id, name, seat) values (v_id, v_uid, private.player_name(), 0);
  return v_code;
end;
$function$;

-- p_card goes to the Bazaar (-1) or to the top group of the player in seat p_to.
create or replace function private.bazaar_play_for(r public.game_rooms, p_seat int, p_card text, p_to int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb := r.state - 'wait'; v_hand jsonb; v_n int[]; v_seats int; v_took jsonb := '[]'; v_bz jsonb; v_new jsonb; v_locks jsonb := '{}';
  v_data jsonb; v_next int; v_draws boolean; v_by int; v_left jsonb := '[]'; v_over boolean; v jsonb; i int;
begin
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = r.id;
  if p_card is null or not coalesce(v_hand ? p_card, false) then raise exception 'You don''t have that card'; end if;
  v_n := private.nums(s -> 'n');
  v_seats := cardinality(v_n);
  if p_to is null or p_to < -1 or p_to >= v_seats or p_to >= 0 and left(s -> 'pots' -> p_to -> -1 ->> 0, 1) is distinct from left(p_card, 1) then
    raise exception 'That card doesn''t match there';
  end if;
  if p_to = -1 then
    select coalesce(jsonb_agg(c order by o) filter (where left(c, 1) = left(p_card, 1)), '[]'),
      coalesce(jsonb_agg(c order by o) filter (where left(c, 1) <> left(p_card, 1)), '[]') into v_took, v_bz
    from jsonb_array_elements_text(s -> 'bz') with ordinality x(c, o);
    s := s || jsonb_build_object('bz', case when v_took = '[]' then v_bz || to_jsonb(p_card) else v_bz end);
  elsif p_to <> p_seat then
    v_took := s -> 'pots' -> p_to -> -1;
    s := jsonb_set(s, array['pots', p_to::text], (s -> 'pots' -> p_to) - -1);
  end if;
  if v_took <> '[]' or p_to = p_seat then
    s := jsonb_set(s, array['pots', p_seat::text], (s -> 'pots' -> p_seat) || jsonb_build_array(v_took || to_jsonb(p_card)));
  end if;
  for i in 0 .. v_seats - 1 loop
    v_new := private.bazaar_settled(s -> 'pots' -> i, s -> 'lock' -> i);
    if v_new -> 'lock' <> s -> 'lock' -> i then
      v_locks := v_locks || jsonb_build_object(i::text, (select jsonb_agg(c order by o) from jsonb_array_elements(v_new -> 'lock') with ordinality x(c, o)
        where o > jsonb_array_length(s -> 'lock' -> i)));
    end if;
    s := jsonb_set(jsonb_set(s, array['pots', i::text], v_new -> 'pot'), array['lock', i::text], v_new -> 'lock');
  end loop;
  v_by := case when v_took = '[]' then (s ->> 'by')::int else p_seat end;
  v_n[p_seat + 1] := v_n[p_seat + 1] - 1;

  -- The next one draws, for as long as there are cards.
  v_next := (p_seat + 1) % v_seats;
  v_draws := (s ->> 'rest')::int > 0;
  update private.card_hands set hands = jsonb_set(hands, array[p_seat::text], private.card_minus(v_hand, jsonb_build_array(p_card))) where room_id = r.id;
  if v_draws then
    v_n[v_next + 1] := v_n[v_next + 1] + 1;
    update private.card_hands set hands = jsonb_set(hands, array[v_next::text], (hands -> v_next::text) || (rest -> 0)), rest = rest - 0 where room_id = r.id;
  end if;
  v_over := v_n[v_next + 1] = 0;
  if v_over and v_by is not null and s -> 'bz' <> '[]' then
    v_left := s -> 'bz';
    s := jsonb_set(s || '{"bz": []}', array['pots', v_by::text], jsonb_build_array(v_left) || (s -> 'pots' -> v_by));
  end if;
  s := s || jsonb_build_object('n', to_jsonb(v_n), 'by', v_by, 'rest', (s ->> 'rest')::int - case when v_draws then 1 else 0 end);
  v_data := jsonb_build_object('t', 'play', 'c', p_card, 'to', p_to)
    || case when v_took <> '[]' then jsonb_build_object('took', v_took) else '{}' end
    || case when v_locks <> '{}' then jsonb_build_object('lock', v_locks) else '{}' end
    || case when v_draws then jsonb_build_object('draw', v_next) else '{}' end
    || case when v_left <> '[]' then jsonb_build_object('left', v_left) else '{}' end
    || case when v_over then '{"end": true}' else '{}'::jsonb end;

  update public.room_players p set
    score = (select coalesce(sum(private.bazaar_worth(left(c, 1))), 0) from jsonb_array_elements(s -> 'pots' -> p.seat::int) g, jsonb_array_elements_text(g) c)
      + 4 * (select coalesce(sum(private.bazaar_worth(c)), 0) from jsonb_array_elements_text(s -> 'lock' -> p.seat::int) c),
    state = jsonb_build_object('results', jsonb_build_array(jsonb_build_object(
      't', (p.state #>> '{results,0,t}')::int + case when p.seat = p_seat and v_took <> '[]' then 1 else 0 end,
      's', (p.state #>> '{results,0,s}')::int + case when p.seat = p_seat and p_to >= 0 then jsonb_array_length(v_took) else 0 end,
      'x', (p.state #>> '{results,0,x}')::int + case when p.seat = p_to and p_to <> p_seat then jsonb_array_length(v_took) else 0 end,
      'l', jsonb_array_length(s -> 'lock' -> p.seat::int))))
  where p.room_id = r.id;
  v := private.card_tell(r, p_seat, v_data, p_auto);
  if v_over then
    perform private.card_finish(r.id, s);
    return v;
  end if;
  update public.game_rooms set updated_at = now(), turn_seat = v_next,
    state = s || jsonb_build_object('wait', case when v_locks <> '{}' then 3 when v_took <> '[]' then 2 else 1 end) where id = r.id;
  return v;
end;
$$;

-- ---------- bots, and players whose time ran out ----------
-- What a card brings, without what others may take again. It only goes by p_seat's hand and what everyone sees.
create or replace function private.bazaar_choice(r public.game_rooms, p_seat int, p_hand jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare s jsonb := r.state; v_seats int := jsonb_array_length(r.state -> 'n'); v_theirs numeric; v_others int; v_all int; v_coming int;
  c record; t int; v_risk numeric; v_took int; v_size int; v_w numeric; v_most numeric := -1000; v_best jsonb;
begin
  v_theirs := 1.0 / (v_seats - 1);
  select sum(x::int) into v_others from jsonb_array_elements_text(s -> 'n') with ordinality y(x, o) where o <> p_seat + 1;
  v_all := v_others + (s ->> 'rest')::int;
  v_coming := v_others + least((s ->> 'rest')::int, v_seats - 1);
  for c in select min(h.card) as card, left(h.card, 1) as rank, count(*)::int as mine from jsonb_array_elements_text(p_hand) h(card) group by 2 loop
    select case when v_all = 0 then 0 else least(1.0, greatest(0, 4 - c.mine - count(*)) * v_coming::numeric / v_all) end into v_risk from (
      select b from jsonb_array_elements_text(s -> 'bz') b
      union all select g from jsonb_array_elements(s -> 'pots') p, jsonb_array_elements(p) q, jsonb_array_elements_text(q) g) k(b) where left(b, 1) = c.rank;
    for t in -1 .. v_seats - 1 loop
      continue when t >= 0 and left(s -> 'pots' -> t -> -1 ->> 0, 1) is distinct from c.rank;
      if t = -1 then
        select count(*) into v_took from jsonb_array_elements_text(s -> 'bz') b where left(b, 1) = c.rank;
      else
        v_took := case when t = p_seat then 0 else jsonb_array_length(s -> 'pots' -> t -> -1) end;
      end if;
      if t = -1 and v_took = 0 then
        v_w := -v_risk * (1 + v_theirs) + case when c.mine > 1 then .8 * (1 - v_risk) else 0 end;
      else
        v_size := v_took + 1 + case when left(s -> 'pots' -> p_seat -> -1 ->> 0, 1) = c.rank then jsonb_array_length(s -> 'pots' -> p_seat -> -1) else 0 end;
        v_w := v_took + 1 + case when t >= 0 and t <> p_seat then v_took * v_theirs else 0 end
          + case when v_size = 4 then 1 else -v_risk * v_size * (1 + v_theirs) end;
      end if;
      v_w := v_w * private.bazaar_worth(c.rank) + random() * .25;
      if v_w > v_most then v_most := v_w; v_best := jsonb_build_object('t', 'play', 'c', c.card, 'to', t); end if;
    end loop;
  end loop;
  return v_best;
end;
$$;

-- The same as before, with Bazaar.
create or replace function private.card_choice(p_room uuid, p_seat int, p_auto boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.game_rooms; v_hand jsonb; v_rank text; v_mine jsonb; v_by int; v_over int; v_doubt numeric;
begin
  select * into r from public.game_rooms where id = p_room;
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = p_room;
  if r.game = 'bazaar' then return private.bazaar_choice(r, p_seat, v_hand); end if;
  if r.game = 'rung' then
    if r.state ->> 'rung' is null then
      return jsonb_build_object('t', 'rung', 'r', (select right(c, 1) from jsonb_array_elements_text(v_hand) c group by 1
        order by sum(3 + greatest(0, private.card_rank(c) - 10)) desc, random() limit 1));
    end if;
    return jsonb_build_object('t', 'play', 'c', private.card_pick(v_hand, r.state -> 'trick', r.state ->> 'rung', false, true));
  end if;
  if r.game = 'call_break' then
    if r.state -> 'bids' @> '[null]' then return jsonb_build_object('t', 'bid', 'n', private.card_tricks(v_hand)); end if;
    return jsonb_build_object('t', 'play', 'c', private.card_pick(v_hand, r.state -> 'trick', 'S', true, false));
  end if;
  v_by := (r.state ->> 'by')::int;
  v_rank := r.state ->> 'rank';
  if v_by is null then
    -- Starts with what it has most of. For someone who isn't there it is one true card.
    select left(c, 1), jsonb_agg(c) into v_rank, v_mine from jsonb_array_elements_text(v_hand) c group by 1 order by count(*) desc, random() limit 1;
    if p_auto then v_mine := jsonb_build_array(v_mine -> 0); end if;
    return jsonb_build_object('t', 'play', 'cards', v_mine, 'r', v_rank);
  end if;
  if p_auto then return '{"t": "pass"}'; end if;
  select coalesce(jsonb_agg(c), '[]') into v_mine from jsonb_array_elements_text(v_hand) c where left(c, 1) = v_rank;
  v_over := (r.state ->> 'pile')::int + jsonb_array_length(v_mine) - 4;
  v_doubt := case when jsonb_array_length(v_mine) + (r.state ->> 'last')::int > 4 or (r.state -> 'n' ->> v_by)::int = 0 then 1
    when v_over > 0 then .35 + .1 * v_over else (.04 + .05 * jsonb_array_length(v_mine)) * case when (r.state ->> 'pile')::int > 8 then .5 else 1 end end;
  if random() < v_doubt then return '{"t": "call"}'; end if;
  if v_mine <> '[]'::jsonb then return jsonb_build_object('t', 'play', 'cards', v_mine, 'r', v_rank); end if;
  if random() < (case when (r.state ->> 'pile')::int < 4 then .45 else .1 end) then
    return jsonb_build_object('t', 'play', 'r', v_rank, 'cards', (select jsonb_build_array(c) from jsonb_array_elements_text(v_hand) c
      order by (select count(*) from jsonb_array_elements_text(v_hand) o where left(o, 1) = left(c, 1)), random() limit 1));
  end if;
  return '{"t": "pass"}';
end;
$$;

create or replace function private.card_step(p_room uuid, p_seat int, p_act jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; t text := p_act ->> 't';
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'bluff' and t = 'call' then return private.bluff_call_for(r, p_seat, p_auto); end if;
  if p_seat is distinct from r.turn_seat::int then raise exception 'It is not your turn'; end if;
  return case
    when r.game = 'rung' and t = 'rung' then private.rung_call_for(r, p_seat, p_act ->> 'r', p_auto)
    when r.game = 'call_break' and t = 'bid' then private.call_bid_for(r, p_seat, case when p_act ->> 'n' ~ '^\d{1,2}$' then (p_act ->> 'n')::int end, p_auto)
    when r.game in ('rung', 'call_break') and t = 'play' then private.card_play_for(r, p_seat, p_act ->> 'c', p_auto)
    when r.game = 'bluff' and t = 'play' then private.bluff_play_for(r, p_seat, p_act -> 'cards', p_act ->> 'r', p_auto)
    when r.game = 'bazaar' and t = 'play' then private.bazaar_play_for(r, p_seat, p_act ->> 'c', case when p_act ->> 'to' ~ '^(-1|[0-3])$' then (p_act ->> 'to')::int end, p_auto)
    when r.game = 'bluff' and t = 'pass' then private.bluff_pass_for(r, p_seat, p_auto)
    else private.card_unknown() end;
end;
$$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname like 'bazaar\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
notify pgrst, 'reload schema';
