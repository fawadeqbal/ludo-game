-- Every game everywhere: Carrom joins quick match, ranked, coin tables and club matches like the other three games,
-- and every game opens all the named coin tables (0066 table_looks).
-- Carrom results already go through private.save_result, so pots (pay_pot) and ranked points (rank_game) work unchanged.

-- Quick match and ranked: Carrom too. Same as 0059 otherwise.
create or replace function public.quick_match(p_game text, p_ranked boolean default false, p_stake integer default 0, p_level text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_kind text := case when p_ranked then 'ranked' else 'quick' end;
  r public.game_rooms; v_code text; v_id uuid; v_stake int := coalesce(p_stake, 0);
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
$$;

-- Coin tables in friends' rooms: Carrom too.
create or replace function public.room_set_stake(p_room uuid, p_stake integer)
returns void language plpgsql security definer set search_path = '' as $$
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
$$;

-- Club matches: Carrom too (club matches are 2-player games, like Carrom singles).
create or replace function public.club_challenge(p_club uuid, p_name text, p_game text, p_rules jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_mine uuid := private.my_club_id(); v_code text; v_id uuid; a public.clubs; b public.clubs;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into a from public.clubs where id = v_mine;
  if not found or a.owner_id <> v_uid then raise exception 'Only a club owner can challenge another club'; end if;
  select * into b from public.clubs where id = p_club;
  if not found then raise exception 'Club not found'; end if;
  if b.id = a.id then raise exception 'Pick another club'; end if;
  if p_game not in ('double_six', 'snakes', 'kat', 'carrom') then raise exception 'Unknown game'; end if;
  if (select count(*) from public.tournaments where host_id = v_uid and status <> 'finished') >= 10 then
    raise exception 'You already run 10 open tournaments. Finish or delete some first.';
  end if;
  v_code := private.new_code();
  insert into public.tournaments (code, name, game, rules, host_id, max_players, format, club_a, club_b, club_a_name, club_b_name)
  values (v_code, left(coalesce(nullif(trim(p_name), ''), a.tag || ' vs ' || b.tag), 40), p_game, private.clean_rules(p_game, p_rules),
          v_uid, 12, 'clubs', a.id, b.id, private.club_label(a.id), private.club_label(b.id))
  returning id into v_id;
  insert into public.tournament_players (tournament_id, user_id, name, club_id) values (v_id, v_uid, private.player_name(), a.id);
  return v_code;
end;
$$;

-- Admin: Carrom's quick match, ranked and coin tables can be switched on. Quick match and ranked Carrom are singles.
create or replace function public.admin_game_settings_save(p_game text, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.game_settings; v_old jsonb; v_modes jsonb; v_tables jsonb; v_changes text[] := '{}'; k text;
  v_qr jsonb; v_rr jsonb; v_free boolean; v_tfree boolean; v_tfees jsonb;
begin
  perform private.admin_require('ops.settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  select * into s from public.game_settings where game = p_game for update;
  if not found then raise exception 'Unknown game' using errcode = '22023'; end if;
  v_old := to_jsonb(s);
  v_modes := s.modes;
  if p ? 'modes' then
    if jsonb_typeof(p -> 'modes') <> 'object' then raise exception 'Ways to play must be a list of switches' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(p -> 'modes') loop
      if k not in ('room', 'quick', 'ranked', 'cpu', 'tournament') then raise exception 'Unknown way to play: %', k using errcode = '22023'; end if;
      if jsonb_typeof(p -> 'modes' -> k) <> 'boolean' then raise exception 'Switch % on or off', k using errcode = '22023'; end if;
      if coalesce((v_modes ->> k)::boolean, true) is distinct from (p -> 'modes' ->> k)::boolean then
        v_changes := v_changes || (case k when 'room' then 'Friends'' rooms' when 'quick' then 'Quick match' when 'ranked' then 'Ranked'
          when 'tournament' then 'Tournaments' else 'Vs computer' end || case when (p -> 'modes' ->> k)::boolean then ' shown' else ' hidden' end);
      end if;
      v_modes := v_modes || jsonb_build_object(k, (p -> 'modes' ->> k)::boolean);
    end loop;
  end if;
  v_free := case when p ? 'free' and jsonb_typeof(p -> 'free') = 'boolean' then (p ->> 'free')::boolean else s.free_table end;
  if v_free <> s.free_table then v_changes := v_changes || case when v_free then 'Free table on' else 'Free table off' end; end if;
  v_tables := s.tables;
  if p ? 'tables' then
    v_tables := private.admin_coin_list(p -> 'tables', 'table');
    if v_tables is distinct from s.tables then v_changes := v_changes || 'Tables'::text; end if;
  end if;
  v_qr := case when p ? 'quickRules' then private.clean_rules(p_game, coalesce(p -> 'quickRules', '{}')) else s.quick_rules end;
  v_rr := case when p ? 'rankedRules' then private.clean_rules(p_game, coalesce(p -> 'rankedRules', '{}') - 'reroll') else s.ranked_rules end;
  if p_game = 'carrom' then v_qr := v_qr || '{"players": 2}'; v_rr := v_rr || '{"players": 2}'; end if;
  if v_qr is distinct from s.quick_rules then v_changes := v_changes || 'Quick match rules'::text; end if;
  if v_rr is distinct from s.ranked_rules then v_changes := v_changes || 'Ranked rules'::text; end if;
  v_tfree := case when p ? 'tfree' and jsonb_typeof(p -> 'tfree') = 'boolean' then (p ->> 'tfree')::boolean else s.tfree end;
  if v_tfree <> s.tfree then v_changes := v_changes || case when v_tfree then 'Free tournaments on' else 'Free tournaments off' end; end if;
  v_tfees := case when p ? 'tfees' then private.admin_coin_list(p -> 'tfees', 'entry fee') else s.tfees end;
  if v_tfees is distinct from s.tfees then v_changes := v_changes || 'Tournament entry fees'::text; end if;
  if not v_tfree and not exists (select 1 from jsonb_array_elements(v_tfees) e where coalesce((e ->> 'on')::boolean, true)) then
    raise exception 'Keep free tournaments or at least one entry fee open' using errcode = '22023';
  end if;
  update public.game_settings set modes = v_modes, free_table = v_free, tables = v_tables, quick_rules = v_qr, ranked_rules = v_rr,
    tfree = v_tfree, tfees = v_tfees, updated_at = now(), updated_by = (select auth.uid())
  where game = p_game;
  if cardinality(v_changes) > 0 then
    perform private.admin_log('game.settings', 'game', p_game, left(private.game_title(p_game) || ': ' || array_to_string(v_changes, ', '), 300), p_reason,
      jsonb_build_object('old', v_old, 'new', (select to_jsonb(g) from public.game_settings g where g.game = p_game)));
  end if;
  return private.admin_games_json();
end;
$$;

-- Every way to play is open for every game, and every game opens all the named tables (a closed table stays listed, switched off).
update public.game_settings set
  modes = modes || '{"room": true, "quick": true, "ranked": true, "cpu": true, "tournament": true}',
  tables = (select coalesce(jsonb_agg(jsonb_build_object('coins', l.coins, 'on', true) order by l.coins), '[]') from public.table_looks l),
  quick_rules = case when game = 'carrom' then quick_rules || '{"players": 2}' else quick_rules end,
  ranked_rules = case when game = 'carrom' then ranked_rules || '{"players": 2}' else ranked_rules end,
  updated_at = now();
