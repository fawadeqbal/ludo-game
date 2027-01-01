-- 0095: Rung, Call Break and Bluff online. Run this once in the Supabase SQL editor, after 0094. Safe to run twice.
--
-- For the app (Flutter) only, the way Ludo came in 0083: the web app and app versions before this don't name these games
-- in p_games, so nothing they ask for has one, and joining a room with one says to update the app. Everything they call
-- works as before.
--
-- The rules are those of packages/game_engines/lib/src (rung, call_break, bluff) in game-night-app, and its contract tests
-- play whole games through both.
--
-- Hidden hands: what the players hold, what isn't dealt yet and what lies face down is only in private.card_hands, which
-- nobody can read over the API. game_rooms.state and room_events are for everyone at the table and everyone who watches,
-- so they only ever have a card in them that was played face up or turned over. A player gets their own hand, and nobody
-- else's, with my_cards, a computed column of game_rooms.
--
-- A card is two characters: 2 to 9, T, J, Q, K or A, and S, H, C or D. Seats are 0 and up without gaps in every game.
--
-- Everything that happens is a 'roll' event with data.t, and auto when the clock or a bot did it:
--  rung:       {t: rung, r: suit} | {t: play, c: card, win: who took the trick, took: tricks for their team,
--              hand: {c: caller, r: suit, w: [tricks], p: [points]}, end}
--  call_break: {t: bid, n} | {t: play, c, win, hand: [{b: bid, w: tricks, p: points in tenths}], end}
--  bluff:      {t: play, n: how many, r: rank} | {t: pass, clear} | {t: call, of, show: [cards], lie, to, pile}, and
--              {win, end} with the last of them
-- Rules: rung {sir: 1|2, to: 0|5|10, timer}, call_break {hands: 1|3|5, timer}, bluff {timer}.
--
-- In friends' rooms, with bots and at coin tables. Not in quick match: four strangers would have to look at the same
-- moment, and there two of them could show each other their cards for a third one's coins. For the same reason a card room
-- with coins is by invitation only, and two who use the same phone can't sit at it.

-- ---------- allow the new games ----------
alter table public.game_rooms drop constraint if exists game_rooms_game_check;
alter table public.game_rooms add constraint game_rooms_game_check
  check (game in ('double_six', 'snakes', 'carrom', 'kat', 'ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff'));

update public.bot_config set games = games || (select coalesce(array_agg(g), '{}') from unnest(array['rung', 'call_break', 'bluff']) g
  where not g = any (games)) where id = 1;

create or replace function private.is_card_game(p_game text)
returns boolean language sql immutable set search_path = '' as $$ select p_game in ('rung', 'call_break', 'bluff') $$;

create or replace function private.shows_game(p_game text, p_games text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_game not in ('ludo', 'tic_tac_toe', 'rung', 'call_break', 'bluff') or coalesce(p_game = any (p_games), false) $function$;

create or replace function private.team_room(r public.game_rooms)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select r.kind = 'casual' and r.match_id is null and case r.game when 'carrom' then coalesce(r.rules ->> 'players', '2') = '4'
    when 'ludo' then coalesce((r.rules ->> 'teams')::boolean, false) when 'rung' then true else false end;
$function$;

create or replace function private.game_title(p_game text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_game when 'double_six' then 'Double six dice' when 'snakes' then 'Snakes and ladders' when 'carrom' then 'Carrom'
    when 'kat' then 'Kat' when 'ludo' then 'Ludo' when 'tic_tac_toe' then 'Tic tac toe' when 'rung' then 'Rung'
    when 'call_break' then 'Call Break' when 'bluff' then 'Bluff' else p_game end $function$;

-- ---------- rules ----------
-- Same as 0094, plus the card games.
create or replace FUNCTION private.clean_rules(p_game text, p_rules jsonb)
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
  t := coalesce((p_rules ->> 'timer')::int, case when p_game = 'carrom' or private.is_card_game(p_game) then 20 else 15 end);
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
  if p_game = 'bluff' then return jsonb_build_object('timer', t); end if;
  raise exception 'Unknown game';
end;
$function$
;

insert into public.game_settings (game, modes, free_table, tables, quick_rules, ranked_rules)
select g, '{"room": true, "quick": false, "ranked": false, "cpu": true, "tournament": false}', false,
  (select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'on', true) order by l.coins), '[]') from public.table_looks l),
  private.clean_rules(g, '{}'), private.clean_rules(g, '{}')
from unnest(array['rung', 'call_break', 'bluff']) g
on conflict (game) do nothing;

-- ---------- what nobody else may see ----------
-- hands: {"seat": [cards]}, rest: not dealt yet, the next one first, pile: played face down, the last one at the end.
-- A row is there while a game runs.
create table if not exists private.card_hands (
  room_id uuid primary key references public.game_rooms (id) on delete cascade,
  hands jsonb not null default '{}',
  rest jsonb not null default '[]',
  pile jsonb not null default '[]'
);
alter table private.card_hands enable row level security;
revoke all on private.card_hands from public, anon, authenticated;

-- What the caller holds, and nothing when they don't play in the room.
create or replace function private.card_mine(p_room uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('h', jsonb_build_object(p.seat::text, c.hands -> p.seat::text))
  from public.room_players p join private.card_hands c on c.room_id = p.room_id
  where p.room_id = p_room and p.user_id = (select auth.uid()) and c.hands ? p.seat::text $$;

-- A column of game_rooms for the API: a room and the caller's hand come from the same moment.
create or replace function public.my_cards(r public.game_rooms)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when r.game in ('rung', 'call_break', 'bluff') and r.status = 'playing' then private.card_mine(r.id) end $$;

-- ---------- cards ----------
-- 2 to 14, the ace the highest.
create or replace function private.card_rank(c text)
returns int language sql immutable set search_path = '' as $$ select strpos('23456789TJQKA', left(c, 1)) + 1 $$;

-- Whether c takes a trick from b, which was the best so far.
create or replace function private.card_beats(c text, b text, p_trumps text)
returns boolean language sql immutable set search_path = '' as $$
  select case when right(c, 1) = right(b, 1) then private.card_rank(c) > private.card_rank(b) else coalesce(right(c, 1) = p_trumps, false) end $$;

-- The place of the best card in a trick, from 0.
create or replace function private.card_best(p_trick jsonb, p_trumps text)
returns int language plpgsql immutable set search_path = '' as $$
declare v_best int := 0; i int;
begin
  for i in 1 .. jsonb_array_length(p_trick) - 1 loop
    if private.card_beats(p_trick ->> i, p_trick ->> v_best, p_trumps) then v_best := i; end if;
  end loop;
  return v_best;
end;
$$;

-- What may be played: the suit that was led, and any card without one. With p_must a card that takes the trick goes first.
create or replace function private.card_allowed(p_hand jsonb, p_trick jsonb, p_trumps text, p_must boolean)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_same jsonb; v_win jsonb; v_best text;
begin
  if p_trick = '[]'::jsonb then return p_hand; end if;
  select coalesce(jsonb_agg(c), p_hand) into v_same from jsonb_array_elements_text(p_hand) c where right(c, 1) = right(p_trick ->> 0, 1);
  if not p_must then return v_same; end if;
  v_best := p_trick ->> private.card_best(p_trick, p_trumps);
  select jsonb_agg(c) into v_win from jsonb_array_elements_text(v_same) c where private.card_beats(c, v_best, p_trumps);
  return coalesce(v_win, v_same);
end;
$$;

-- p_list without p_cards.
create or replace function private.card_minus(p_list jsonb, p_cards jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(c order by o), '[]') from jsonb_array_elements_text(p_list) with ordinality x(c, o) where not p_cards ? c $$;

create or replace function private.nums(p_list jsonb)
returns int[] language sql immutable set search_path = '' as $$
  select array(select x::int from jsonb_array_elements_text(p_list) with ordinality u(x, o) order by o) $$;

-- A new deal: p_counts cards to the seats from 0. gen_random_uuid() is from the strong random source, so nobody can work
-- out a deal from the ones before it.
create or replace function private.card_deal(p_room uuid, p_counts int[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_pack text[]; v_hands jsonb := '{}'; v_at int := 0; i int;
begin
  select array_agg(s.r || s.s order by gen_random_uuid()) into v_pack
  from (select r, s from unnest(string_to_array('2,3,4,5,6,7,8,9,T,J,Q,K,A', ',')) r, unnest(array['S', 'H', 'C', 'D']) s) s;
  for i in 1 .. cardinality(p_counts) loop
    v_hands := v_hands || jsonb_build_object((i - 1)::text, to_jsonb(v_pack[v_at + 1 : v_at + p_counts[i]]));
    v_at := v_at + p_counts[i];
  end loop;
  insert into private.card_hands as h (room_id, hands, rest, pile)
  values (p_room, v_hands, to_jsonb(v_pack[v_at + 1 : 52]), '[]')
  on conflict (room_id) do update set hands = excluded.hands, rest = excluded.rest, pile = '[]';
end;
$$;

-- ---------- a game ----------
-- What everyone sees at the start of hand p_hand, for which p_seat goes first.
create or replace function private.card_opening(p_game text, p_hand int, p_seat int, p_points jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case p_game
    when 'rung' then jsonb_build_object('hand', p_hand, 'caller', p_seat, 'rung', null, 'lead', p_seat, 'trick', '[]'::jsonb,
      'n', '[5, 5, 5, 5]'::jsonb, 'won', '[0, 0]'::jsonb, 'pile', 0, 'last', null, 'pts', p_points, 'seen', '[]'::jsonb)
    when 'call_break' then jsonb_build_object('hand', p_hand, 'first', p_seat, 'bids', '[null, null, null, null]'::jsonb, 'lead', p_seat,
      'trick', '[]'::jsonb, 'n', '[13, 13, 13, 13]'::jsonb, 'won', '[0, 0, 0, 0]'::jsonb, 'seen', '[]'::jsonb) end $$;

-- Everyone gets their place and their cards when a game starts. By its name it runs before game_rooms_turn_deadline, which
-- needs the turn.
create or replace function private.card_room()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int; v_first int; v_counts int[];
begin
  if not private.is_card_game(new.game) then return new; end if;
  new.max_players := case when new.game = 'bluff' then 6 else 4 end;
  -- Strangers could be two people who show each other their cards. Friends know who they play with.
  if new.stake > 0 and new.is_public then
    if tg_op = 'UPDATE' and not old.is_public then
      raise exception 'A card table for coins is by invitation only, so nobody brings a friend who shows them cards';
    end if;
    new.is_public := false;
  end if;
  if new.status = 'playing' and (tg_op = 'INSERT' or old.status is distinct from 'playing' or old.round is distinct from new.round) then
    select count(*) into v_n from public.room_players where room_id = new.id;
    if new.game = 'bluff' and v_n not between 3 and 6 then raise exception 'Bluff is for 3 to 6 players'; end if;
    if new.game <> 'bluff' and v_n <> 4 then raise exception '% needs four players', private.game_title(new.game); end if;
    if new.stake > 0 and exists (select 1 from public.room_players a join public.room_players b on b.room_id = a.room_id and b.user_id > a.user_id
        join public.app_devices x on x.user_id = a.user_id join public.app_devices y on y.user_id = b.user_id and y.install_id = x.install_id
        where a.room_id = new.id and x.last_seen > now() - interval '30 days' and y.last_seen > now() - interval '30 days') then
      raise exception 'Two players here use the same phone, so they can see each other''s cards. Play this one without coins';
    end if;
    -- Those who left the lobby may have left gaps.
    update public.room_players set seat = seat + 1000, score = 0 where room_id = new.id;
    update public.room_players p set seat = s.k, state = case new.game
        when 'bluff' then '{"results": [{"p": 0, "c": 0, "r": 0, "x": 0}]}'::jsonb
        when 'rung' then '{"t": 0, "results": []}'::jsonb else '{"results": []}'::jsonb end
    from (select user_id, row_number() over (order by seat) - 1 as k from public.room_players where room_id = new.id) s
    where p.room_id = new.id and p.user_id = s.user_id;
    v_first := (new.round - 1) % v_n;
    if new.game = 'bluff' then
      select array_agg(52 / v_n + case when (s - v_first + v_n) % v_n < 52 % v_n then 1 else 0 end order by s) into v_counts
      from generate_series(0, v_n - 1) s;
      new.state := jsonb_build_object('n', to_jsonb(v_counts), 'rank', null, 'by', null, 'last', 0, 'pile', 0, 'pass', 0);
      update public.room_players set score = v_counts[seat + 1] where room_id = new.id;
    else
      new.state := private.card_opening(new.game, 1, v_first, '[0, 0]');
      v_counts := private.nums(new.state -> 'n');
    end if;
    new.turn_seat := v_first;
    perform private.card_deal(new.id, v_counts);
  elsif new.status <> 'playing' then
    delete from private.card_hands where room_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_cards on public.game_rooms;
create trigger game_rooms_cards before insert or update on public.game_rooms
  for each row execute function private.card_room();

-- state.wait: seconds in which the phones show what just happened, such as how a hand ended. They don't count for whoever
-- is next, and a bot waits for them too. By its name it runs after game_rooms_turn_deadline.
create or replace function private.card_wait()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.is_card_game(new.game) and new.status = 'playing' and new.turn_deadline is not null and new.state ? 'wait'
     and new.state is distinct from old.state then
    new.turn_deadline := new.turn_deadline + make_interval(secs => (new.state ->> 'wait')::int);
  end if;
  return new;
end;
$$;
drop trigger if exists game_rooms_z_card_wait on public.game_rooms;
create trigger game_rooms_z_card_wait before update on public.game_rooms
  for each row execute function private.card_wait();

-- What happened, for everyone. The seat of someone who left plays on without a user.
create or replace function private.card_tell(r public.game_rooms, p_seat int, p_data jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.room_players; v_id bigint; v_data jsonb;
begin
  select * into p from public.room_players where room_id = r.id and seat = p_seat;
  v_data := p_data || jsonb_build_object('auto', p_auto, 'name', coalesce(p.name, r.state -> 'gone' ->> p_seat::text, ''));
  insert into public.room_events (room_id, user_id, seat, round, kind, data) values (r.id, p.user_id, p_seat, r.round, 'roll', v_data)
  returning id into v_id;
  return v_data || jsonb_build_object('id', v_id, 'seat', p_seat, 'user_id', p.user_id);
end;
$$;

-- The game is over. The scores are set.
create or replace function private.card_finish(p_room uuid, p_state jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  update public.game_rooms set status = 'finished', turn_seat = null, state = p_state - 'wait', updated_at = now()
  where id = p_room returning * into r;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
end;
$$;

-- ---------- Rung and Call Break ----------
create or replace function private.rung_call_for(r public.game_rooms, p_seat int, p_suit text, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if r.state ->> 'rung' is not null then raise exception 'The rung is already chosen'; end if;
  if p_suit is null or p_suit not in ('S', 'H', 'C', 'D') then raise exception 'Choose spades, hearts, clubs or diamonds'; end if;
  v := private.card_tell(r, p_seat, jsonb_build_object('t', 'rung', 'r', p_suit), p_auto);
  update private.card_hands h set rest = '[]', hands = (
    select jsonb_object_agg(s::text, (h.hands -> s::text) || (select jsonb_agg(c order by o) from jsonb_array_elements(h.rest) with ordinality x(c, o)
      where o between s * 8 + 1 and s * 8 + 8)) from generate_series(0, 3) s)
  where h.room_id = r.id;
  update public.game_rooms set updated_at = now(), state = r.state - 'wait' || jsonb_build_object('rung', p_suit, 'n', '[13, 13, 13, 13]'::jsonb, 'wait', 2)
  where id = r.id;
  return v;
end;
$$;

create or replace function private.call_bid_for(r public.game_rooms, p_seat int, p_n int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_bids jsonb := r.state -> 'bids';
begin
  if v_bids ->> p_seat is not null then raise exception 'You have made your call'; end if;
  if p_n is null or p_n not between 1 and 13 then raise exception 'Call 1 to 13 tricks'; end if;
  v := private.card_tell(r, p_seat, jsonb_build_object('t', 'bid', 'n', p_n), p_auto);
  update public.game_rooms set updated_at = now(), turn_seat = (p_seat + 1) % 4,
    state = r.state - 'wait' || jsonb_build_object('bids', jsonb_set(v_bids, array[p_seat::text], to_jsonb(p_n)))
  where id = r.id;
  return v;
end;
$$;

-- A card from p_seat, who is on turn. The fourth ends the trick, the last trick the hand, and the last hand the game.
create or replace function private.card_play_for(r public.game_rooms, p_seat int, p_card text, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_rung boolean := r.game = 'rung'; v_trumps text := case when r.game = 'rung' then r.state ->> 'rung' else 'S' end;
  v_hand jsonb; s jsonb := r.state - 'wait'; v_trick jsonb; v_n int[]; v_won int[]; v_win int; v_team int; v_pile int; v_took int := 0;
  v_last boolean; v_over boolean; v_kot boolean; v_worth int; v_points int[]; v_line jsonb; v_lines jsonb; v_end boolean; v_next int;
  v_data jsonb; v jsonb; v_double boolean; v_to int;
begin
  if v_trumps is null then raise exception 'Choose the rung first'; end if;
  if not v_rung and s -> 'bids' @> '[null]' then raise exception 'Wait until everyone has called'; end if;
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = r.id;
  if p_card is null or not coalesce(v_hand ? p_card, false) then raise exception 'You don''t have that card'; end if;
  if not private.card_allowed(v_hand, s -> 'trick', v_trumps, not v_rung) ? p_card then
    if right(p_card, 1) <> right(s -> 'trick' ->> 0, 1)
       and exists (select 1 from jsonb_array_elements_text(v_hand) c where right(c, 1) = right(s -> 'trick' ->> 0, 1)) then
      raise exception 'Follow the suit that was led';
    end if;
    raise exception 'You have a card that takes this trick, so play it';
  end if;
  update private.card_hands set hands = jsonb_set(hands, array[p_seat::text], private.card_minus(v_hand, jsonb_build_array(p_card))) where room_id = r.id;
  v_trick := (s -> 'trick') || to_jsonb(p_card);
  v_n := private.nums(s -> 'n');
  v_n[p_seat + 1] := v_n[p_seat + 1] - 1;
  s := s || jsonb_build_object('n', to_jsonb(v_n));
  v_data := jsonb_build_object('t', 'play', 'c', p_card);

  if jsonb_array_length(v_trick) < 4 then
    v := private.card_tell(r, p_seat, v_data, p_auto);
    update public.game_rooms set updated_at = now(), turn_seat = (p_seat + 1) % 4, state = s || jsonb_build_object('trick', v_trick) where id = r.id;
    return v;
  end if;

  -- The trick is full.
  v_win := ((s ->> 'lead')::int + private.card_best(v_trick, v_trumps)) % 4;
  v_last := v_n = '{0,0,0,0}';
  v_won := private.nums(s -> 'won');
  v_data := v_data || jsonb_build_object('win', v_win);
  s := s || jsonb_build_object('trick', '[]'::jsonb, 'lead', v_win, 'seen', (s -> 'seen') || v_trick);
  if v_rung then
    v_double := (r.rules ->> 'sir')::int = 2;
    v_to := (r.rules ->> 'to')::int;
    v_team := v_win % 2;
    v_pile := (s ->> 'pile')::int + 1;
    if not v_double or (s ->> 'last')::int is not distinct from v_win or v_last then
      v_took := v_pile; v_pile := 0;
      v_won[v_team + 1] := v_won[v_team + 1] + v_took;
      s := s || '{"last": null}';
    else
      s := s || jsonb_build_object('last', v_win);
    end if;
    s := s || jsonb_build_object('pile', v_pile, 'won', to_jsonb(v_won));
    v_data := v_data || jsonb_build_object('took', v_took);
    update public.room_players set state = jsonb_set(state, '{t}', to_jsonb((state ->> 't')::int + 1)) where room_id = r.id and seat = v_win;
    if v_to = 0 then update public.room_players set score = v_won[seat % 2 + 1] where room_id = r.id; end if;
    v_over := v_last or greatest(v_won[1], v_won[2]) >= 7 and not (v_double and least(v_won[1], v_won[2]) = 0);
  else
    v_won[v_win + 1] := v_won[v_win + 1] + 1;
    s := s || jsonb_build_object('won', to_jsonb(v_won));
    v_over := v_last;
  end if;
  if not v_over then
    v := private.card_tell(r, p_seat, v_data, p_auto);
    update public.game_rooms set updated_at = now(), turn_seat = v_win, state = s || '{"wait": 2}' where id = r.id;
    return v;
  end if;

  -- The hand is over.
  if v_rung then
    v_team := case when v_won[1] > v_won[2] then 0 else 1 end;
    v_kot := v_won[2 - v_team] = 0;
    v_worth := case when v_team = (s ->> 'caller')::int % 2 then case when v_kot then 3 else 1 end else case when v_kot then 4 else 2 end end;
    v_points := private.nums(s -> 'pts');
    v_points[v_team + 1] := v_points[v_team + 1] + v_worth;
    v_line := jsonb_build_object('c', (s ->> 'caller')::int, 'r', v_trumps, 'w', to_jsonb(v_won),
      'p', case when v_team = 0 then jsonb_build_array(v_worth, 0) else jsonb_build_array(0, v_worth) end);
    v_end := v_to = 0 or v_points[v_team + 1] >= v_to;
    update public.room_players set score = case when v_to = 0 then score else v_points[seat % 2 + 1] end,
      state = jsonb_build_object('t', 0, 'results', (state -> 'results') || jsonb_build_array(v_line || jsonb_build_object('t', (state ->> 't')::int)))
    where room_id = r.id;
    s := s || jsonb_build_object('pts', to_jsonb(v_points));
    -- Whoever chose keeps choosing while their team wins, and after a kot their partner does.
    v_next := ((s ->> 'caller')::int + case when v_team <> (s ->> 'caller')::int % 2 then 1 when v_kot then 2 else 0 end) % 4;
    v_data := v_data || jsonb_build_object('hand', v_line);
  else
    select jsonb_agg(jsonb_build_object('b', b, 'w', w, 'p', case when w >= b then 10 * b + w - b else -10 * b end) order by i) into v_lines
    from (select i, (s -> 'bids' ->> i)::int as b, v_won[i + 1] as w from generate_series(0, 3) i) x;
    update public.room_players set score = score + (v_lines -> seat ->> 'p')::int,
      state = jsonb_build_object('results', (state -> 'results') || jsonb_build_array(v_lines -> seat))
    where room_id = r.id;
    v_end := (s ->> 'hand')::int >= (r.rules ->> 'hands')::int;
    v_next := ((s ->> 'first')::int + 1) % 4;
    v_data := v_data || jsonb_build_object('hand', v_lines);
  end if;
  if v_end then
    v := private.card_tell(r, p_seat, v_data || '{"end": true}', p_auto);
    perform private.card_finish(r.id, s);
    return v;
  end if;
  v := private.card_tell(r, p_seat, v_data, p_auto);
  s := private.card_opening(r.game, (s ->> 'hand')::int + 1, v_next, s -> 'pts')
    || case when r.state ? 'gone' then jsonb_build_object('gone', r.state -> 'gone') else '{}'::jsonb end || '{"wait": 6}';
  perform private.card_deal(r.id, private.nums(s -> 'n'));
  update public.game_rooms set updated_at = now(), turn_seat = v_next, state = s where id = r.id;
  return v;
end;
$$;

-- ---------- Bluff ----------
create or replace function private.card_next(p_room uuid, p_seat int)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(min(seat) filter (where seat > p_seat), min(seat))::int from public.room_players where room_id = p_room $$;

-- p_by is out of cards and nobody called their bluff, or it was none.
create or replace function private.bluff_win(p_room uuid, p_state jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.room_players p set score = (p_state -> 'n' ->> p.seat)::int, state = p.state || jsonb_build_object('place',
    1 + (select count(*) from public.room_players o where o.room_id = p_room and (p_state -> 'n' ->> o.seat)::int < (p_state -> 'n' ->> p.seat)::int))
  where p.room_id = p_room;
  perform private.card_finish(p_room, p_state);
end;
$$;

create or replace function private.bluff_tally(p_room uuid, p_seat int, p_key text)
returns void language sql security definer set search_path = '' as $$
  update public.room_players set state = jsonb_set(state, array['results', '0', p_key], to_jsonb((state #>> array['results', '0', p_key])::int + 1))
  where room_id = p_room and seat = p_seat $$;

-- p_cards go face down. What they are is only in private.card_hands.
create or replace function private.bluff_play_for(r public.game_rooms, p_seat int, p_cards jsonb, p_rank text, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_hand jsonb; v_n int; v_left int; v jsonb; s jsonb := r.state - 'wait'; v_by int := (r.state ->> 'by')::int;
begin
  if v_by is not null and (s -> 'n' ->> v_by)::int = 0 then raise exception 'They have no cards left. Call the bluff or pass'; end if;
  if jsonb_typeof(p_cards) is distinct from 'array' then raise exception 'Choose 1 to 4 cards'; end if;
  select count(distinct c) into v_n from jsonb_array_elements_text(p_cards) c;
  if v_n not between 1 and 4 or v_n <> jsonb_array_length(p_cards) then raise exception 'Choose 1 to 4 cards'; end if;
  if p_rank is null or p_rank !~ '^[2-9TJQKA]$' then raise exception 'Say what the cards are'; end if;
  if s ->> 'rank' is not null and s ->> 'rank' <> p_rank then raise exception 'This round is about another card'; end if;
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = r.id;
  if exists (select 1 from jsonb_array_elements_text(p_cards) c where not v_hand ? c) then raise exception 'You don''t have that card'; end if;
  update private.card_hands set hands = jsonb_set(hands, array[p_seat::text], private.card_minus(v_hand, p_cards)), pile = pile || p_cards
  where room_id = r.id;
  v_left := (s -> 'n' ->> p_seat)::int - v_n;
  v := private.card_tell(r, p_seat, jsonb_build_object('t', 'play', 'n', v_n, 'r', p_rank), p_auto);
  perform private.bluff_tally(r.id, p_seat, 'p');
  update public.room_players set score = v_left where room_id = r.id and seat = p_seat;
  update public.game_rooms set updated_at = now(), turn_seat = private.card_next(r.id, p_seat),
    state = jsonb_set(s, array['n', p_seat::text], to_jsonb(v_left))
      || jsonb_build_object('rank', p_rank, 'by', p_seat, 'last', v_n, 'pile', (s ->> 'pile')::int + v_n, 'pass', 0, 'wait', 3)
  where id = r.id;
  return v;
end;
$$;

create or replace function private.bluff_pass_for(r public.game_rooms, p_seat int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; s jsonb := r.state - 'wait'; v_by int := (r.state ->> 'by')::int; v_pass int := (r.state ->> 'pass')::int + 1;
begin
  if v_by is null then raise exception 'You start this round, so play a card'; end if;
  if v_pass < (select count(*) from public.room_players where room_id = r.id) - 1 then
    v := private.card_tell(r, p_seat, '{"t": "pass", "clear": false}', p_auto);
    update public.game_rooms set updated_at = now(), turn_seat = private.card_next(r.id, p_seat), state = s || jsonb_build_object('pass', v_pass) where id = r.id;
    return v;
  end if;
  -- Nobody called: the last cards were good, whatever they were.
  if (s -> 'n' ->> v_by)::int = 0 then
    v := private.card_tell(r, p_seat, jsonb_build_object('t', 'pass', 'clear', true, 'win', v_by, 'end', true), p_auto);
    perform private.bluff_win(r.id, s);
    return v;
  end if;
  v := private.card_tell(r, p_seat, '{"t": "pass", "clear": true}', p_auto);
  update private.card_hands set pile = '[]' where room_id = r.id;
  update public.game_rooms set updated_at = now(), turn_seat = v_by,
    state = s || '{"rank": null, "by": null, "last": 0, "pile": 0, "pass": 0, "wait": 2}' where id = r.id;
  return v;
end;
$$;

-- p_seat doesn't believe the last player, and needn't be on turn. The last cards are turned over for everyone, the rest of
-- the pile only for whoever takes it.
create or replace function private.bluff_call_for(r public.game_rooms, p_seat int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; s jsonb := r.state - 'wait'; v_by int := (r.state ->> 'by')::int; v_pile jsonb; v_show jsonb; v_lie boolean; v_to int; v_n int; v_data jsonb;
begin
  if v_by is null then raise exception 'There is nothing to call'; end if;
  if v_by = p_seat then raise exception 'You played those cards yourself'; end if;
  select pile into v_pile from private.card_hands where room_id = r.id;
  v_n := jsonb_array_length(v_pile);
  select jsonb_agg(c order by o), bool_or(left(c, 1) <> s ->> 'rank') into v_show, v_lie
  from jsonb_array_elements_text(v_pile) with ordinality x(c, o) where o > v_n - (s ->> 'last')::int;
  v_to := case when v_lie then v_by else p_seat end;
  v_data := jsonb_build_object('t', 'call', 'of', v_by, 'show', v_show, 'lie', v_lie, 'to', v_to, 'pile', v_n);
  update private.card_hands set hands = jsonb_set(hands, array[v_to::text], (hands -> v_to::text) || v_pile), pile = '[]' where room_id = r.id;
  s := jsonb_set(s, array['n', v_to::text], to_jsonb((s -> 'n' ->> v_to)::int + v_n));
  update public.room_players set score = (s -> 'n' ->> seat)::int where room_id = r.id;
  perform private.bluff_tally(r.id, p_seat, 'c');
  if v_lie then perform private.bluff_tally(r.id, v_by, 'x'); perform private.bluff_tally(r.id, p_seat, 'r'); end if;
  if not v_lie and (s -> 'n' ->> v_by)::int = 0 then
    v := private.card_tell(r, p_seat, v_data || jsonb_build_object('win', v_by, 'end', true), p_auto);
    perform private.bluff_win(r.id, s);
    return v;
  end if;
  v := private.card_tell(r, p_seat, v_data, p_auto);
  update public.game_rooms set updated_at = now(), turn_seat = case when v_lie then p_seat else v_by end,
    state = s || '{"rank": null, "by": null, "last": 0, "pile": 0, "pass": 0, "wait": 5}' where id = r.id;
  return v;
end;
$$;

-- ---------- someone leaves ----------
-- In Rung and Call Break the clock plays the cards of whoever left, so their partner isn't alone with half a hand. A team
-- that is all gone has lost. In Bluff their cards are out of the game.
create or replace function private.card_left()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; s jsonb; v_turn int; v_by int; v_seats int[]; v_new jsonb := '{"rank": null, "by": null, "last": 0, "pile": 0, "pass": 0}';
begin
  select * into r from public.game_rooms where id = old.room_id;
  if not found or not private.is_card_game(r.game) or r.status <> 'playing' or r.load_until is not null then return null; end if;
  select array_agg(seat::int order by seat) into v_seats from public.room_players where room_id = r.id;
  if v_seats is null then return null; end if;
  s := r.state || jsonb_build_object('gone', coalesce(r.state -> 'gone', '{}') || jsonb_build_object(old.seat::text, old.name));
  if r.game <> 'bluff' then
    if r.game = 'rung' and not exists (select 1 from public.room_players where room_id = r.id and seat % 2 = old.seat % 2) then
      perform private.card_finish(r.id, s);
    else
      update public.game_rooms set state = s where id = r.id;
    end if;
    return null;
  end if;
  s := jsonb_set(s, array['n', old.seat::text], '0');
  update private.card_hands set hands = hands - old.seat::text where room_id = r.id;
  v_turn := case when r.turn_seat = old.seat then private.card_next(r.id, old.seat) else r.turn_seat end;
  v_by := (s ->> 'by')::int;
  if v_by = old.seat then
    update private.card_hands set pile = '[]' where room_id = r.id;
    s := s || v_new;
  elsif v_by = v_turn then
    -- Only the one who left could still have called.
    if (s -> 'n' ->> v_by)::int = 0 then perform private.bluff_win(r.id, s); return null; end if;
    update private.card_hands set pile = '[]' where room_id = r.id;
    s := s || v_new;
  elsif v_by is not null then
    s := s || jsonb_build_object('pass', (select count(*) from unnest(v_seats) x
      where case when v_by < v_turn then x > v_by and x < v_turn else x > v_by or x < v_turn end));
  end if;
  update public.game_rooms set state = s, turn_seat = v_turn where id = r.id;
  return null;
end;
$$;
drop trigger if exists room_players_cards_left on public.room_players;
create trigger room_players_cards_left after delete on public.room_players for each row execute function private.card_left();

-- ---------- bots, and players whose time ran out ----------
-- A sensible card: an ace or something cheap to lead, a trick for a partner who has it, the cheapest card that takes it,
-- and otherwise the worst card.
create or replace function private.card_pick(p_hand jsonb, p_trick jsonb, p_trumps text, p_must boolean, p_teams boolean)
returns text language plpgsql volatile set search_path = '' as $$
declare v_can jsonb := private.card_allowed(p_hand, p_trick, p_trumps, p_must); v_n int := jsonb_array_length(p_trick); v_best int; v_top text;
  v_cheap text; v_win text; v_high text;
begin
  select c into v_cheap from jsonb_array_elements_text(v_can) c order by private.card_rank(c) + case when right(c, 1) = p_trumps then 14 else 0 end, random() limit 1;
  if v_n = 0 then
    select c into v_win from jsonb_array_elements_text(v_can) c where right(c, 1) <> p_trumps and left(c, 1) = 'A' order by random() limit 1;
    if v_win is not null then return v_win; end if;
    if right(v_cheap, 1) <> p_trumps then return v_cheap; end if;
    select c into v_win from jsonb_array_elements_text(v_can) c order by private.card_rank(c) desc limit 1;
    return v_win;
  end if;
  v_best := private.card_best(p_trick, p_trumps);
  v_top := p_trick ->> v_best;
  if p_teams and v_best = v_n - 2 and (v_n = 3 or private.card_rank(v_top) >= 12 or right(v_top, 1) = p_trumps) then return v_cheap; end if;
  select c into v_win from jsonb_array_elements_text(v_can) c where private.card_beats(c, v_top, p_trumps)
  order by private.card_rank(c) + case when right(c, 1) = p_trumps then 14 else 0 end limit 1;
  if v_win is null then return v_cheap; end if;
  if v_n = 3 or right(v_win, 1) <> right(p_trick ->> 0, 1) then return v_win; end if;
  select c into v_high from jsonb_array_elements_text(v_can) c where private.card_beats(c, v_top, p_trumps) order by private.card_rank(c) desc limit 1;
  return case when private.card_rank(v_high) >= 12 then v_high else v_cheap end;
end;
$$;

-- The tricks a hand is good for, counted as players do.
create or replace function private.card_tricks(p_hand jsonb)
returns int language sql immutable set search_path = '' as $$
  select least(greatest(round(sum(case when s = 'S' then
      case when r @> '{14}' then 1 else 0 end + case when r @> '{13}' then case when n > 1 then .9 else .5 end else 0 end
      + case when r @> '{12}' then case when n > 2 then .7 else .2 end else 0 end + greatest(0, n - 3) * .8
    else case when r @> '{14}' then case when n > 5 then .6 else .9 end else 0 end
      + case when r @> '{13}' then case when n between 2 and 5 then .6 else .25 end else 0 end end)), 1), 13)::int
  from (select right(c, 1) as s, array_agg(private.card_rank(c)) as r, count(*) as n from jsonb_array_elements_text(p_hand) c group by 1) x $$;

-- What is played for p_seat, in the form card_act takes. It only goes by that hand and what everyone saw.
create or replace function private.card_choice(p_room uuid, p_seat int, p_auto boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.game_rooms; v_hand jsonb; v_rank text; v_mine jsonb; v_by int; v_over int; v_doubt numeric;
begin
  select * into r from public.game_rooms where id = p_room;
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = p_room;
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

-- ---------- a turn ----------
-- One act of p_seat. Who calls it has locked the room and checked who asks.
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
    when r.game = 'bluff' and t = 'pass' then private.bluff_pass_for(r, p_seat, p_auto)
    else private.card_unknown() end;
end;
$$;

create or replace function private.card_unknown()
returns jsonb language plpgsql set search_path = '' as $$ begin raise exception 'That can''t be done now'; end; $$;

-- Plays for the seats that nobody sits at any more, until it is someone's turn.
create or replace function private.card_go(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; i int;
begin
  for i in 1 .. 400 loop
    select * into r from public.game_rooms where id = p_room;
    if not found or r.status <> 'playing' or exists (select 1 from public.room_players where room_id = p_room and seat = r.turn_seat) then return; end if;
    perform private.card_step(p_room, r.turn_seat, private.card_choice(p_room, r.turn_seat, true), true);
  end loop;
end;
$$;

create or replace function private.card_do(p_room uuid, p_seat int, p_act jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  v := private.card_step(p_room, p_seat, p_act, p_auto);
  perform private.card_go(p_room);
  return v;
end;
$$;

-- An act by who is signed in. It lives here, out of reach of the API, so that what the API calls needs no more rights than
-- its caller has.
create or replace function private.card_act_mine(p_room uuid, p_act jsonb, p_seen bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_seat int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or not private.is_card_game(r.game) then raise exception 'Room not found'; end if;
  select seat into v_seat from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.card_do(p_room, v_seat, p_act, false);
end;
$$;

-- p_act: {t: rung, r: suit}, {t: bid, n}, {t: play, c: card}, {t: play, cards: [..], r: rank}, {t: pass} or {t: call}. With
-- p_seen, the newest event this copy shows, an act on a table it hasn't shown yet is refused.
create or replace function public.card_act(p_room uuid, p_act jsonb, p_seen bigint default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.card_act_mine(p_room, p_act, p_seen) $$;

-- ---------- where every game is named ----------
-- The same functions as in 0094, with the card games added.
create or replace FUNCTION private.advance_turn(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; v_next smallint; v_so int; v_top int; v_tied jsonb; v_names jsonb; v_n int; v_uid uuid;
begin
  select * into r from public.game_rooms where id = p_room;
  if r.game = 'kat' then
    select user_id into v_uid from public.room_players where room_id = p_room and seat = r.turn_seat;
    if v_uid is not null then perform private.kat_auto(p_room, v_uid, true); end if;
    return;
  end if;
  if r.game = 'tic_tac_toe' then
    select user_id into v_uid from public.room_players where room_id = p_room and seat = r.turn_seat;
    if v_uid is not null then perform private.tic_tac_toe_auto(p_room, v_uid, true); end if;
    return;
  end if;
  if r.game = 'ludo' then perform private.ludo_next_turn(p_room); return; end if;
  if private.is_card_game(r.game) then
    -- The host skipped someone who is away: their card is played for them. Otherwise whoever had the turn has left.
    if r.status = 'playing' and (select e.kind from public.room_events e where e.room_id = p_room order by e.id desc limit 1) = 'skip' then
      perform private.card_do(p_room, r.turn_seat, private.card_choice(p_room, r.turn_seat, true), true);
    else
      perform private.card_go(p_room);
    end if;
    return;
  end if;
  if r.game = 'snakes' then perform private.snakes_next_turn(p_room); return; end if;
  if r.game = 'carrom' then perform private.carrom_end_turn(p_room); return; end if;
  v_so := coalesce((r.state ->> 'so')::int, 0);

  select min(p.seat) into v_next from public.room_players p
  where p.room_id = p_room and p.seat > r.turn_seat
    and (v_so = 0 or (r.state -> 'tied') @> to_jsonb(p.seat));
  if v_next is not null then
    update public.game_rooms set turn_seat = v_next, updated_at = now(),
      state = case when v_so > 0 then jsonb_build_object('so', v_so, 'tied', r.state -> 'tied') else '{}'::jsonb end
    where id = p_room;
    return;
  end if;

  if r.game = 'double_six' then
    select max(score) into v_top from public.room_players where room_id = p_room;
    select jsonb_agg(seat order by seat), jsonb_agg(name order by seat), count(*) into v_tied, v_names, v_n
    from public.room_players where room_id = p_room and score = v_top;
    if v_n >= 2 then
      update public.game_rooms set updated_at = now(),
        turn_seat = (select min(seat) from public.room_players where room_id = p_room and score = v_top),
        state = jsonb_build_object('so', v_so + 1, 'tied', v_tied)
      where id = p_room;
      insert into public.room_events (room_id, round, kind, data)
      values (p_room, r.round, 'superover', jsonb_build_object('so', v_so + 1, 'score', v_top, 'seats', v_tied, 'names', v_names));
      return;
    end if;
  end if;

  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
  where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then perform private.match_finished(p_room); end if;
end;
$function$
;

create or replace FUNCTION private.auto_roll(p_room uuid, p_force boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; p public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' or r.turn_deadline is null then return null; end if;
  if now() < r.turn_deadline and not p_force then return null; end if;
  select * into p from public.room_players where room_id = p_room and seat = r.turn_seat;
  if not found then
    insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
    perform private.advance_turn(p_room);
    return null;
  end if;
  if private.is_bot(p.user_id) then
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return null;
    end if;
    if r.game = 'tic_tac_toe' then return private.tic_tac_toe_auto(p_room, p.user_id, false); end if;
    if private.is_card_game(r.game) then return private.card_do(p_room, p.seat, private.card_choice(p_room, p.seat, false), false); end if;
    if r.game = 'ludo' then return private.ludo_auto(p_room, p.user_id, false); end if;
    if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, false); end if;
    if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, false); end if;
    if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, false); end if;
    return private.roll_for(p_room, p.user_id, false);
  end if;
  if p.missed >= 8 and (r.kind in ('quick', 'ranked') or r.match_id is not null)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p.user_id
                 and not o.forfeit and o.seen_at > now() - interval '45 seconds') then
    perform private.forfeit(p_room, p.user_id, 'away');
    return null;
  end if;
  if r.game = 'tic_tac_toe' then return private.tic_tac_toe_auto(p_room, p.user_id, true); end if;
  if private.is_card_game(r.game) then return private.card_do(p_room, p.seat, private.card_choice(p_room, p.seat, true), true); end if;
  if r.game = 'ludo' then return private.ludo_auto(p_room, p.user_id, true); end if;
  if r.game = 'kat' then return private.kat_auto(p_room, p.user_id, true); end if;
  if r.game = 'carrom' then return private.carrom_pass(p_room, p.user_id, true); end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$function$
;

create or replace FUNCTION private.push_turn()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid;
begin
  if new.status = 'playing' and new.turn_seat is not null and new.turn_seat is distinct from old.turn_seat then
    select user_id into v_uid from public.room_players where room_id = new.id and seat = new.turn_seat;
    -- They have this game open right now: the board already shows it's their turn.
    if exists (select 1 from private.room_here h where h.room_id = new.id and h.user_id = v_uid and h.at > now() - interval '40 seconds') then
      return new;
    end if;
    perform private.push(array[v_uid], 'Your turn', case when new.game = 'tic_tac_toe' then 'Place your mark in ' when private.is_card_game(new.game) then 'Play your cards in ' else 'Roll the dice in ' end || new.name, '#/room/' || new.code, 'turn:' || new.id, interval '2 minutes');
  end if;
  return new;
end;
$function$
;

create or replace FUNCTION private.save_result(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  if private.has_bots(p_room) then return; end if;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at)
  select r.id, r.code, r.name, r.game, r.round, r.rules,
    jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score, 'rank', case when p.drawn then 2 else p.rk end,
      'results', coalesce(p.state -> 'results', '[]'::jsonb)) || case when p.forfeit then jsonb_build_object('forfeit', true) else '{}'::jsonb end
      order by p.rk, p.seat),
    array_agg(p.user_id order by p.seat),
    coalesce(array_agg(p.name order by p.seat) filter (where p.rk = 1 and not p.drawn), '{}'),
    max(p.score),
    (select max(e.created_at) from public.room_events e where e.room_id = r.id and e.round = r.round and e.kind = 'start')
  from (select pl.*, rank() over (order by pl.forfeit,
    case when r.game in ('snakes', 'ludo', 'bluff') then coalesce((pl.state ->> 'place')::int, 1000) end, pl.score desc) as rk,
    r.game = 'tic_tac_toe' and pl.score = 1 and not bool_or(pl.forfeit) over () as drawn from public.room_players pl where pl.room_id = p_room) p;
end;
$function$
;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and (p.proname like 'card\_%' or p.proname in ('is_card_game', 'nums', 'rung_call_for', 'call_bid_for', 'bluff_win', 'bluff_tally',
      'bluff_play_for', 'bluff_pass_for', 'bluff_call_for')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
revoke all on function public.card_act(uuid, jsonb, bigint), public.my_cards(public.game_rooms) from public, anon;
grant execute on function public.card_act(uuid, jsonb, bigint), private.card_act_mine(uuid, jsonb, bigint),
  public.my_cards(public.game_rooms), private.card_mine(uuid) to authenticated, service_role;
notify pgrst, 'reload schema';
