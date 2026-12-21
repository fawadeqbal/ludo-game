-- Tournaments, coin tables and prizes without a ceiling.
-- Run after 0069_rematch_everyone.sql. It does not depend on 0070 and can run before or after it. Safe to run again.
--
-- A 4-player tournament at 100 million coins each failed at the final: the winner's 70% share was worked
-- out as pot * 70 in 32-bit whole numbers (400 million * 70 is past 2,147,483,647). 0065 made balances
-- limitless; this does the same for everything a tournament or a coin table holds or pays:
--   * entry fees, tournament pots, what each player paid, table stakes, table pots, what each player staked
--     and prizes waiting in the stash become bigint;
--   * the functions that take, refund, split or pay those amounts work in bigint;
--   * coin tables, entry fees and named tables can be set up to 9,007,199,254,740,991 coins, the largest
--     whole number the app can show exactly (the same ceiling as balances in 0065).

begin;

-- The two checks call private.stake_ok, which takes a bigint from now on.
alter table public.game_rooms drop constraint if exists game_rooms_stake_check;
alter table public.tournaments drop constraint if exists tournaments_fee_check;
alter table public.table_looks drop constraint if exists table_looks_coins_check;
drop function if exists private.stake_ok(integer);
create or replace function private.stake_ok(p bigint)
returns boolean language sql immutable set search_path = '' as $$ select p between 0 and 9007199254740991 $$;
revoke all on function private.stake_ok(bigint) from public, anon, authenticated;

-- Three triggers name the stake column, so they come off for the type change and go back as they were.
drop trigger if exists guest_guard on public.game_rooms;
drop trigger if exists bot_guard on public.game_rooms;
drop trigger if exists game_settings_guard on public.game_rooms;

alter table public.tournaments alter column entry_fee type bigint, alter column pot type bigint;
alter table public.tournament_players alter column paid type bigint;
alter table public.game_rooms alter column stake type bigint, alter column pot type bigint;
alter table public.room_players alter column staked type bigint;
alter table public.stash alter column coins type bigint;

create trigger guest_guard before update of stake on public.game_rooms for each row execute function private.guest_guard();
create trigger bot_guard before update of stake on public.game_rooms for each row execute function private.bot_guard();
create trigger game_settings_guard before insert or update of stake on public.game_rooms for each row execute function private.game_settings_guard();

alter table public.game_rooms add constraint game_rooms_stake_check check (private.stake_ok(stake) and pot >= 0);
alter table public.tournaments add constraint tournaments_fee_check check (private.stake_ok(entry_fee) and pot >= 0);
alter table public.table_looks add constraint table_looks_coins_check check (coins between 1 and 9007199254740991);

-- Paying and the stash take any amount of coins.
drop function if exists private.pay(uuid, integer, integer, text);
create or replace function private.pay(p_user uuid, p_coins bigint, p_gems integer, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c bigint; v_g int;
begin
  if p_coins >= 0 and p_gems >= 0 and (p_coins > 0 or p_gems > 0) and private.stash_reason(p_why) then
    perform private.to_stash(p_user, p_why, p_coins, p_gems);
    return;
  end if;
  perform private.ensure_progress(p_user);
  select coins, gems into v_c, v_g from public.player_progress where user_id = p_user for update;
  if v_c + p_coins < 0 then raise exception 'You need % more coins', -(v_c + p_coins); end if;
  if v_g + p_gems < 0 then raise exception 'You need % more gems', -(v_g + p_gems); end if;
  perform private.why(p_why);
  update public.player_progress set coins = coins + p_coins, gems = gems + p_gems, updated_at = now() where user_id = p_user;
end $$;
revoke all on function private.pay(uuid, bigint, integer, text) from public, anon, authenticated;

drop function if exists private.to_stash(uuid, text, integer, integer, text, integer);
create or replace function private.to_stash(p_user uuid, p_source text, p_coins bigint, p_gems integer, p_item text default null, p_qty integer default 0)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_coins, 0) <= 0 and coalesce(p_gems, 0) <= 0 and coalesce(p_qty, 0) <= 0 then return; end if;
  insert into public.stash (user_id, source, coins, gems, item, qty)
  values (p_user, p_source, greatest(coalesce(p_coins, 0), 0), greatest(coalesce(p_gems, 0), 0), p_item, greatest(coalesce(p_qty, 0), 0));
end $$;
revoke all on function private.to_stash(uuid, text, bigint, integer, text, integer) from public, anon, authenticated;

-- Which tables and entry fees are open.
drop function if exists private.table_on(text, integer);
create or replace function private.table_on(p_game text, p_coins bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_settings s, jsonb_array_elements(s.tables) t
                 where s.game = p_game and (t ->> 'coins')::numeric = p_coins and coalesce((t ->> 'on')::boolean, true)) $$;
revoke all on function private.table_on(text, bigint) from public, anon, authenticated;

drop function if exists private.tfee_on(text, integer);
create or replace function private.tfee_on(p_game text, p_coins bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_coins = 0 then coalesce((select s.tfree from public.game_settings s where s.game = p_game), true)
    else exists (select 1 from public.game_settings s, jsonb_array_elements(s.tfees) t
                 where s.game = p_game and (t ->> 'coins')::numeric = p_coins and coalesce((t ->> 'on')::boolean, true)) end $$;
revoke all on function private.tfee_on(text, bigint) from public, anon, authenticated;

-- The admin panel's lists of tables and entry fees.
create or replace function private.admin_coin_list(p jsonb, p_what text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare t jsonb; v_c bigint; v_seen bigint[] := '{}';
begin
  if jsonb_typeof(p) <> 'array' then raise exception 'The %s must be a list', p_what using errcode = '22023'; end if;
  if jsonb_array_length(p) > 20 then raise exception 'Keep it to 20 %s or fewer', p_what using errcode = '22023'; end if;
  for t in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(t -> 'coins') <> 'number' then raise exception 'Every % needs an amount of coins', p_what using errcode = '22023'; end if;
    if (t ->> 'coins')::numeric not between 1 and 9007199254740991 or (t ->> 'coins')::numeric <> trunc((t ->> 'coins')::numeric) then
      raise exception 'A % is a whole number of coins, from 1 up to 9,007,199,254,740,991', p_what using errcode = '22023'; end if;
    v_c := (t ->> 'coins')::numeric::bigint;
    if v_c = any (v_seen) then raise exception 'The % % is in the list twice', v_c, p_what using errcode = '22023'; end if;
    v_seen := v_seen || v_c;
  end loop;
  return (select coalesce(jsonb_agg(jsonb_build_object('coins', (e.value ->> 'coins')::numeric::bigint, 'on', coalesce((e.value ->> 'on')::boolean, true)) order by (e.value ->> 'coins')::numeric), '[]')
          from jsonb_array_elements(p) e);
end $$;

-- What the app reads about each game's tables and fees.
create or replace function private.games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.game, jsonb_build_object(
    'modes', s.modes, 'free', s.free_table,
    'tables', (select coalesce(jsonb_agg((t ->> 'coins')::numeric::bigint order by (t ->> 'coins')::numeric), '[]')
               from jsonb_array_elements(s.tables) t where coalesce((t ->> 'on')::boolean, true)),
    'quick', s.quick_rules, 'ranked', s.ranked_rules,
    'tfree', s.tfree, 'tsplit', (select coalesce(e.prize_first_pct, 70) from public.economy_config e limit 1),
    'tfees', (select coalesce(jsonb_agg((t ->> 'coins')::numeric::bigint order by (t ->> 'coins')::numeric), '[]')
              from jsonb_array_elements(s.tfees) t where coalesce((t ->> 'on')::boolean, true)))), '{}')
  from public.game_settings s $$;

-- Splitting and refunding pots, the tournament prize, the admin's cancel and Claim all work in bigint.
CREATE OR REPLACE FUNCTION private.pay_pot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.game_rooms; v_win uuid[]; v_share bigint; v_rest bigint; k int;
begin
  if new.room_id is null then return new; end if;
  select * into r from public.game_rooms where id = new.room_id for update;
  if not found or r.pot <= 0 then return new; end if;
  select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win
  from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1 and not coalesce((e ->> 'forfeit')::boolean, false);
  if v_win is null then
    select array_agg((e ->> 'user_id')::uuid order by (e ->> 'seat')::int) into v_win from jsonb_array_elements(new.players) e where (e ->> 'rank')::int = 1;
  end if;
  if v_win is not null then
    v_share := r.pot / cardinality(v_win); v_rest := r.pot - v_share * cardinality(v_win);
    for k in 1 .. cardinality(v_win) loop
      perform private.pay(v_win[k], v_share + case when k = 1 then v_rest else 0 end, 0, 'pot:' || r.code);
    end loop;
    insert into public.room_events (room_id, round, kind, data) values (r.id, r.round, 'pot',
      jsonb_build_object('pot', r.pot, 'each', v_share, 'names', (select jsonb_agg(e ->> 'name') from jsonb_array_elements(new.players) e where (e ->> 'user_id')::uuid = any (v_win))));
  end if;
  update public.game_rooms set pot = 0 where id = r.id;
  update public.room_players set staked = 0 where room_id = r.id;
  return new;
end;
$function$

;
CREATE OR REPLACE FUNCTION private.refund_room()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p record; v_n int; v_left bigint; v_share bigint; k int := 0;
begin
  if old.pot <= 0 then return old; end if;
  select count(*) into v_n from public.room_players where room_id = old.id and staked > 0;
  v_left := old.pot - coalesce((select sum(staked) from public.room_players where room_id = old.id), 0);
  v_share := case when v_n > 0 then v_left / v_n else 0 end;
  for p in select * from public.room_players where room_id = old.id and staked > 0 order by seat loop
    k := k + 1;
    perform private.pay(p.user_id, p.staked + v_share + case when k = 1 then v_left - v_share * v_n else 0 end, 0, 'refund:' || old.code);
  end loop;
  update public.room_players set staked = 0 where room_id = old.id;
  return old;
end;
$function$

;
CREATE OR REPLACE FUNCTION private.tournament_prize()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_ru uuid; v_first bigint; cfg public.economy_config;
begin
  if new.status <> 'finished' or old.status = 'finished' then return new; end if;
  select * into cfg from public.economy_config limit 1;
  if new.champion_id is not null and coalesce(cfg.champion_gems, 25) > 0 then
    perform private.pay(new.champion_id, 0, coalesce(cfg.champion_gems, 25), 'champion:' || new.code);
  end if;
  if new.pot > 0 and new.champion_id is not null then
    if coalesce(new.format, 'knockout') = 'knockout' then
      select user_id into v_ru from public.tournament_players
      where tournament_id = new.id and user_id <> new.champion_id and out_round = new.rounds limit 1;
    end if;
    v_first := case when v_ru is null then new.pot else (new.pot * coalesce(cfg.prize_first_pct, 70)) / 100 end;
    perform private.pay(new.champion_id, v_first, 0, 'prize:' || new.code);
    if v_ru is not null and new.pot - v_first > 0 then perform private.pay(v_ru, new.pot - v_first, 0, 'prize:' || new.code); end if;
    update public.tournaments set pot = 0 where id = new.id;
    update public.tournament_players set paid = 0 where tournament_id = new.id;
  end if;
  return new;
end;
$function$

;
CREATE OR REPLACE FUNCTION public.admin_tournament_cancel(p_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.tournaments; v_n int; v_paid bigint;
begin
  perform private.admin_require('tournaments.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for the audit log' using errcode = '22023'; end if;
  select * into t from public.tournaments where id = p_id for update;
  if not found then raise exception 'Tournament not found' using errcode = 'P0002'; end if;
  if t.status = 'finished' then raise exception 'A finished tournament stays in the records' using errcode = '22023'; end if;
  select count(*), coalesce(sum(paid), 0) into v_n, v_paid from public.tournament_players where tournament_id = p_id;
  delete from public.tournaments where id = p_id;
  perform private.admin_log('tournament.cancel', 'tournament', p_id::text,
    format('Cancelled tournament %s "%s" with %s player%s%s', t.code, t.name, v_n, case when v_n = 1 then '' else 's' end,
      case when v_paid > 0 then format(', refunded %s coins', v_paid) else '' end), p_reason,
    jsonb_build_object('code', t.code, 'name', t.name, 'status', t.status, 'players', v_n, 'refunded', v_paid));
end;
$function$

;
CREATE OR REPLACE FUNCTION public.stash_claim_all()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); s record; a record; r jsonb; v_c bigint := 0; v_g int := 0; v_n int := 0; v_items jsonb := '{}'::jsonb; v_more boolean := true;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;
  for s in select id from public.stash where user_id = v_uid and claimed_at is null order by id loop
    r := private.claim_stash_row(v_uid, s.id);
    v_c := v_c + (r ->> 'coins')::numeric::bigint; v_g := v_g + (r ->> 'gems')::int; v_n := v_n + 1;
    if r ->> 'item' is not null then v_items := jsonb_set(v_items, array[r ->> 'item'], to_jsonb(coalesce((v_items ->> (r ->> 'item'))::int, 0) + (r ->> 'qty')::int)); end if;
  end loop;
  -- Milestones go tier by tier, so loop until nothing more is ready (at most a few rounds).
  for k in 1..8 loop
    exit when not v_more;
    v_more := false;
    for a in select x.id from private.activities_of(v_uid) x where not x.claimed and x.progress >= x.goal order by x.kind, x.sort, x.tier loop
      begin
        r := private.claim_activity(v_uid, a.id);
        v_c := v_c + (r ->> 'coins')::numeric::bigint; v_g := v_g + (r ->> 'gems')::int; v_n := v_n + 1; v_more := true;
        if r ->> 'item' is not null then v_items := jsonb_set(v_items, array[r ->> 'item'], to_jsonb(coalesce((v_items ->> (r ->> 'item'))::int, 0) + (r ->> 'qty')::int)); end if;
      exception when others then null;   -- a later tier waits for the round after its earlier one
      end;
    end loop;
  end loop;
  return jsonb_build_object('claimed', v_n, 'coins', v_c, 'gems', v_g, 'items', v_items);
end;
$function$

;
CREATE OR REPLACE FUNCTION public.admin_table_looks_save(p jsonb, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_old jsonb := private.looks_json(); t jsonb; v_c bigint; v_name text; v_tag text; v_c1 text; v_c2 text; v_icon text;
  v_seen bigint[] := '{}'; v_names text[] := '{}'; v_new jsonb;
begin
  perform private.admin_require('ops.settings');
  if p is null or jsonb_typeof(p) <> 'array' then raise exception 'The tables must be a list' using errcode = '22023'; end if;
  if jsonb_array_length(p) < 1 then raise exception 'Keep at least one named table' using errcode = '22023'; end if;
  if jsonb_array_length(p) > 40 then raise exception 'Keep it to 40 named tables or fewer' using errcode = '22023'; end if;
  create temp table if not exists _looks (coins bigint, name text, tagline text, c1 text, c2 text, icon text) on commit drop;
  truncate _looks;
  for t in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(t) <> 'object' or jsonb_typeof(t -> 'coins') <> 'number' then raise exception 'Every table needs an entry in coins' using errcode = '22023'; end if;
    if (t ->> 'coins')::numeric <> trunc((t ->> 'coins')::numeric) or (t ->> 'coins')::numeric not between 1 and 9007199254740991 then
      raise exception 'A table''s entry is 1 coin or more, up to 9,007,199,254,740,991' using errcode = '22023'; end if;
    v_c := (t ->> 'coins')::numeric::bigint;
    if v_c = any (v_seen) then raise exception 'Two tables start at % coins', v_c using errcode = '22023'; end if;
    v_seen := v_seen || v_c;
    v_name := btrim(regexp_replace(coalesce(t ->> 'name', ''), '\s+', ' ', 'g'));
    if char_length(v_name) not between 1 and 24 then raise exception 'Give the % table a name of 1 to 24 letters', v_c using errcode = '22023'; end if;
    if lower(v_name) = any (v_names) then raise exception 'Two tables are called %', v_name using errcode = '22023'; end if;
    v_names := v_names || lower(v_name);
    v_tag := btrim(regexp_replace(coalesce(t ->> 'tagline', ''), '\s+', ' ', 'g'));
    if char_length(v_tag) > 60 then raise exception 'Keep the % tagline to 60 letters', v_name using errcode = '22023'; end if;
    v_c1 := lower(coalesce(t ->> 'c1', '')); v_c2 := lower(coalesce(t ->> 'c2', ''));
    if v_c1 !~ '^#[0-9a-f]{6}$' or v_c2 !~ '^#[0-9a-f]{6}$' then raise exception 'Pick both colours for %', v_name using errcode = '22023'; end if;
    v_icon := btrim(coalesce(t ->> 'icon', ''));
    if char_length(v_icon) > 8 or v_icon ~ '[<>&"''\\]' then raise exception 'The emblem for % is one emoji', v_name using errcode = '22023'; end if;
    insert into _looks values (v_c, v_name, v_tag, v_c1, v_c2, v_icon);
  end loop;
  delete from public.table_looks l where not exists (select 1 from _looks x where x.coins = l.coins);
  insert into public.table_looks as l (coins, name, tagline, c1, c2, icon, updated_at, updated_by)
    select x.coins, x.name, x.tagline, x.c1, x.c2, x.icon, now(), (select auth.uid()) from _looks x
  on conflict (coins) do update set name = excluded.name, tagline = excluded.tagline, c1 = excluded.c1, c2 = excluded.c2, icon = excluded.icon,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by
    where (l.name, l.tagline, l.c1, l.c2, l.icon) is distinct from (excluded.name, excluded.tagline, excluded.c1, excluded.c2, excluded.icon);
  v_new := private.looks_json();
  if v_new is distinct from v_old then
    perform private.admin_log('tables.looks', 'tables', null,
      left('Table names and looks: ' || (select string_agg(x.name, ', ' order by x.coins) from _looks x), 300), p_reason,
      jsonb_build_object('old', v_old, 'new', v_new));
  end if;
  return private.admin_looks_json();
end;
$function$

;

-- Functions the app calls with a stake or a fee now take a bigint; the old integer versions go.
drop function if exists public.quick_match(text, boolean, integer, text);
CREATE OR REPLACE FUNCTION public.quick_match(p_game text, p_ranked boolean DEFAULT false, p_stake bigint DEFAULT 0, p_level text DEFAULT NULL::text)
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
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom') then raise exception 'Unknown game'; end if;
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
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  select g.* into r from public.game_rooms g
  where g.kind = v_kind and g.game = p_game and g.status = 'lobby' and g.stake = v_stake and g.created_at > now() - interval '3 minutes'
    and (v_level is null or coalesce(g.rules ->> 'level', 'hard') = v_level)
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
$function$

;
drop function if exists public.room_set_stake(uuid, integer);
CREATE OR REPLACE FUNCTION public.room_set_stake(p_room uuid, p_stake bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can do that'; end if;
  if r.match_id is not null or r.kind <> 'casual' then raise exception 'Stakes are for friends'' rooms and quick matches'; end if;
  if r.status = 'playing' then raise exception 'Change the stake between games'; end if;
  if not private.stake_ok(p_stake) then raise exception 'Pick one of the coin tables'; end if;
  update public.game_rooms set stake = p_stake, updated_at = now() where id = p_room;
  insert into public.room_events (room_id, user_id, round, kind, data) values (p_room, v_uid, r.round, 'stake', jsonb_build_object('stake', p_stake));
end;
$function$

;
drop function if exists public.tournament_set_fee(uuid, integer);
CREATE OR REPLACE FUNCTION public.tournament_set_fee(p_t uuid, p_fee bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); t public.tournaments; p record;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.host_id <> v_uid then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if t.format = 'clubs' then raise exception 'Club matches are free to play'; end if;
  if p_fee is null or not private.tfee_on(t.game, p_fee) then
    raise exception '%', case when coalesce(p_fee, 0) = 0 then 'Free tournaments are closed for this game. Pick an entry fee' else 'This entry fee is closed. Pick another one' end;
  end if;
  if exists (select 1 from public.tournament_players where tournament_id = p_t and user_id <> t.host_id) then
    raise exception 'Set the fee before anyone else joins';
  end if;
  for p in select * from public.tournament_players where tournament_id = p_t loop
    if p.paid > 0 then perform private.pay(p.user_id, p.paid, 0, 'refund:' || t.code); end if;
    if p_fee > 0 then perform private.pay(p.user_id, -p_fee, 0, 'fee:' || t.code); end if;
    update public.tournament_players set paid = p_fee where tournament_id = p_t and user_id = p.user_id;
  end loop;
  update public.tournaments set entry_fee = p_fee, pot = p_fee * (select count(*) from public.tournament_players where tournament_id = p_t), updated_at = now()
  where id = p_t;
end;
$function$

;
drop function if exists public.public_rooms(text, integer);
CREATE OR REPLACE FUNCTION public.public_rooms(p_game text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, code text, name text, game text, host_id uuid, host text, players integer, max_players integer, stake bigint, rules jsonb, created_at timestamp with time zone, mine boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.id, r.code, r.name, r.game, r.host_id,
    (select p.name from public.room_players p where p.room_id = r.id and p.user_id = r.host_id),
    n.players, r.max_players::int, r.stake, r.rules, r.created_at,
    exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = (select auth.uid()))
  from public.game_rooms r
  cross join lateral (select count(*)::int as players from public.room_players x where x.room_id = r.id) n
  where (select auth.uid()) is not null
    and r.is_public and r.status = 'lobby' and r.kind = 'casual' and r.match_id is null
    and r.updated_at > now() - interval '2 hours'
    and n.players between 1 and r.max_players - 1
    and not ((select auth.uid()) = any (coalesce(r.kicked, '{}')))
    and (p_game is null or r.game = p_game)
  order by n.players desc, r.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$function$

;
drop function if exists public.quick_tables(text);
CREATE OR REPLACE FUNCTION public.quick_tables(p_game text)
 RETURNS TABLE(stake bigint, waiting integer, playing integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select g.stake,
         count(*) filter (where g.status = 'lobby' and g.created_at > now() - interval '3 minutes')::int,
         count(*) filter (where g.status = 'playing' and g.updated_at > now() - interval '15 minutes')::int
  from public.game_rooms g join public.room_players p on p.room_id = g.id
  where g.kind = 'quick' and g.game = p_game and g.status in ('lobby', 'playing') and not coalesce(p.forfeit, false)
  group by g.stake $function$

;
revoke all on function public.quick_match(text, boolean, bigint, text) from public, anon;
revoke all on function public.room_set_stake(uuid, bigint) from public, anon;
revoke all on function public.tournament_set_fee(uuid, bigint) from public, anon;
revoke all on function public.public_rooms(text, integer) from public, anon;
revoke all on function public.quick_tables(text) from public, anon;
grant execute on function public.quick_match(text, boolean, bigint, text) to authenticated, service_role;
grant execute on function public.room_set_stake(uuid, bigint) to authenticated, service_role;
grant execute on function public.tournament_set_fee(uuid, bigint) to authenticated, service_role;
grant execute on function public.public_rooms(text, integer) to authenticated, service_role;
grant execute on function public.quick_tables(text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
