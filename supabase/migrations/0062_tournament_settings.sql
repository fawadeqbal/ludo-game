-- 0062: tournaments in the admin panel, for each game. Run this once in the Supabase SQL editor, after 0061.
--
--  * Ways to play gets Tournaments: a hidden game can't get a new tournament (club matches are not affected).
--  * Entry fees: the amounts an organiser can pick, 1 coin up to 100 million, each switched on or off, and whether
--    free tournaments are allowed. A tournament can't be drawn with a fee that is closed or, when free is off, with no fee.
-- The prize split and the champion's gems stay on the Seasons page (economy_config, 0045). The app now reads the split.
-- Tournaments that already have a fee keep it. New settings apply to the next fee picked and the next draw.

alter table public.game_settings
  add column if not exists tfree boolean not null default true,
  add column if not exists tfees jsonb not null default '[]';

update public.game_settings set
  modes = modes || '{"tournament": true}'::jsonb,
  tfees = (select jsonb_agg(jsonb_build_object('coins', c, 'on', true) order by c)
           from unnest(array[25, 50, 100, 250, 500, 1000, 5000, 25000, 100000]) c)
where not modes ? 'tournament';
alter table public.game_settings alter column modes set default '{"room": true, "quick": true, "ranked": true, "cpu": true, "tournament": true}';

-- Fees used to be 0, 25, 50, 100, 250 or 500. Now any amount up to 100 million; which ones are open is checked below.
alter table public.tournaments drop constraint if exists tournaments_fee_check;
alter table public.tournaments add constraint tournaments_fee_check check (private.stake_ok(entry_fee) and pot >= 0);

create or replace function private.tfee_on(p_game text, p_coins int)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_coins = 0 then coalesce((select s.tfree from public.game_settings s where s.game = p_game), true)
    else exists (select 1 from public.game_settings s, jsonb_array_elements(s.tfees) t
                 where s.game = p_game and (t ->> 'coins')::int = p_coins and coalesce((t ->> 'on')::boolean, true)) end $$;

-- A new tournament needs its game open for tournaments. The draw needs a fee that is open.
create or replace function private.tournament_settings_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.format = 'clubs' then return new; end if;
  if tg_op = 'INSERT' then
    if not private.game_mode_on(new.game, 'tournament') then
      raise exception '% is not open for tournaments right now', private.game_title(new.game);
    end if;
  elsif new.status = 'playing' and old.status = 'registration' and not private.tfee_on(new.game, coalesce(new.entry_fee, 0)) then
    raise exception '%', case when coalesce(new.entry_fee, 0) = 0 then 'Free tournaments are closed for this game. Pick an entry fee first'
      else 'This entry fee is closed now. Pick another one before the draw' end;
  end if;
  return new;
end;
$$;
drop trigger if exists tournament_settings_guard on public.tournaments;
create trigger tournament_settings_guard before insert or update of status on public.tournaments
  for each row execute function private.tournament_settings_guard();

-- Same as 0019, with the fee checked against the game's open fees.
create or replace function public.tournament_set_fee(p_t uuid, p_fee int)
returns void language plpgsql security definer set search_path = '' as $$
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
$$;

-- Same as 0060, with the tournament settings added.
create or replace function private.games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.game, jsonb_build_object(
    'modes', s.modes, 'free', s.free_table,
    'tables', (select coalesce(jsonb_agg((t ->> 'coins')::int order by (t ->> 'coins')::int), '[]')
               from jsonb_array_elements(s.tables) t where coalesce((t ->> 'on')::boolean, true)),
    'quick', s.quick_rules, 'ranked', s.ranked_rules,
    'tfree', s.tfree, 'tsplit', (select coalesce(e.prize_first_pct, 70) from public.economy_config e limit 1),
    'tfees', (select coalesce(jsonb_agg((t ->> 'coins')::int order by (t ->> 'coins')::int), '[]')
              from jsonb_array_elements(s.tfees) t where coalesce((t ->> 'on')::boolean, true)))), '{}')
  from public.game_settings s $$;

create or replace function private.admin_games_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('game', s.game, 'title', private.game_title(s.game), 'modes', s.modes, 'free', s.free_table,
    'tables', s.tables, 'quickRules', s.quick_rules, 'rankedRules', s.ranked_rules, 'updatedAt', s.updated_at,
    'tfree', s.tfree, 'tfees', s.tfees,
    'updatedBy', case when s.updated_by is null then null else private.admin_name(s.updated_by) end,
    'tableUse', (select coalesce(jsonb_object_agg(x.stake, x.n), '{}') from (select g.stake, count(*) n from public.game_rooms g
                  where g.game = s.game and g.stake > 0 and g.status in ('lobby', 'playing') group by g.stake) x),
    'feeUse', (select coalesce(jsonb_object_agg(x.entry_fee, x.n), '{}') from (select t.entry_fee, count(*) n from public.tournaments t
                  where t.game = s.game and t.entry_fee > 0 and t.status in ('registration', 'playing') group by t.entry_fee) x))
    order by array_position(array['double_six', 'snakes', 'kat', 'carrom'], s.game)), '[]')
  from public.game_settings s $$;

-- A list of coin amounts from the admin panel: [{coins, on}], at most 20, each 1 to 100 million, none twice.
create or replace function private.admin_coin_list(p jsonb, p_what text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare t jsonb; v_c int; v_seen int[] := '{}';
begin
  if jsonb_typeof(p) <> 'array' then raise exception 'The %s must be a list', p_what using errcode = '22023'; end if;
  if jsonb_array_length(p) > 20 then raise exception 'Keep it to 20 %s or fewer', p_what using errcode = '22023'; end if;
  for t in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(t -> 'coins') <> 'number' then raise exception 'Every % needs an amount of coins', p_what using errcode = '22023'; end if;
    v_c := (t ->> 'coins')::numeric::int;
    if v_c < 1 or v_c > 100000000 or (t ->> 'coins')::numeric <> v_c then raise exception 'A % is 1 to 100,000,000 coins', p_what using errcode = '22023'; end if;
    if v_c = any (v_seen) then raise exception 'The % % is in the list twice', v_c, p_what using errcode = '22023'; end if;
    v_seen := v_seen || v_c;
  end loop;
  return (select coalesce(jsonb_agg(jsonb_build_object('coins', (e.value ->> 'coins')::numeric::int, 'on', coalesce((e.value ->> 'on')::boolean, true)) order by (e.value ->> 'coins')::numeric), '[]')
          from jsonb_array_elements(p) e);
end;
$$;

-- p may hold: modes {room, quick, ranked, cpu, tournament: bool}, free bool, tables [{coins, on}], quickRules {}, rankedRules {},
-- tfree bool, tfees [{coins, on}].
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
      if p_game = 'carrom' and k in ('quick', 'ranked') and (p -> 'modes' ->> k)::boolean then raise exception 'Carrom has no quick match or ranked yet' using errcode = '22023'; end if;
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
    if p_game = 'carrom' and jsonb_typeof(p -> 'tables') = 'array' and jsonb_array_length(p -> 'tables') > 0 then raise exception 'Coin tables for Carrom come after the beta' using errcode = '22023'; end if;
    v_tables := private.admin_coin_list(p -> 'tables', 'table');
    if v_tables is distinct from s.tables then v_changes := v_changes || 'Tables'::text; end if;
  end if;
  v_qr := case when p ? 'quickRules' then private.clean_rules(p_game, coalesce(p -> 'quickRules', '{}')) else s.quick_rules end;
  v_rr := case when p ? 'rankedRules' then private.clean_rules(p_game, coalesce(p -> 'rankedRules', '{}') - 'reroll') else s.ranked_rules end;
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

revoke all on function private.tfee_on(text, int), private.tournament_settings_guard(), private.admin_coin_list(jsonb, text),
  private.games_json(), private.admin_games_json() from public, anon, authenticated;
revoke all on function public.tournament_set_fee(uuid, int), public.admin_game_settings_save(text, jsonb, text) from public, anon;
grant execute on function public.tournament_set_fee(uuid, int), public.admin_game_settings_save(text, jsonb, text) to authenticated;
