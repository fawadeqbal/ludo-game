-- Game Night admin panel, part 4: seasons, tournaments and clubs.
-- Run this once in the Supabase SQL Editor after 0044. Safe to run again.
--
-- Seasons: the tier rewards and season settings from 0026 become editable, and so do the gems for a
-- season's top 3 (50, 30, 20) and a tournament champion's gems (25) and prize split (70/30), which
-- were written into the code until now. Their defaults are today's numbers, so nothing changes
-- until someone edits them.
-- Tournaments: staff can look at any tournament, rename it, take a player out during registration
-- (their fee is refunded) and cancel one that hasn't finished (every fee is refunded).
-- Clubs: staff can look at any club, rename it or change its tag, take a member out and disband it.
-- Every change is checked on the server and written to the audit log. Bots are left out of counts.

-- ---------- settings that were in the code ----------
alter table public.season_config
  add column if not exists top_gems integer[] not null default array[50, 30, 20]
    check (array_length(top_gems, 1) = 3 and 0 <= all (top_gems) and 10000 >= all (top_gems));

alter table public.economy_config
  add column if not exists champion_gems integer not null default 25 check (champion_gems between 0 and 1000),
  add column if not exists prize_first_pct integer not null default 70 check (prize_first_pct between 50 and 100);

-- Same as 0019, with the gems from season_config.
create or replace function private.season_gems()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_gems int;
begin
  select coalesce((c.top_gems)[new.place], 0) into v_gems from public.season_config c where c.id = 1;
  if coalesce(v_gems, 0) > 0 then perform private.pay(new.user_id, 0, v_gems, 'season:' || new.season); end if;
  return new;
end;
$$;

-- Same as 0019, with the champion's gems and the prize split from economy_config.
create or replace function private.tournament_prize()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ru uuid; v_first int; cfg public.economy_config;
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
$$;

-- ---------- seasons ----------
create or replace function private.admin_season_settings_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'minGames', c.min_games, 'carryPct', c.carry_pct, 'carryMax', c.carry_max, 'topGems', to_jsonb(c.top_gems),
    'championGems', (select e.champion_gems from public.economy_config e limit 1),
    'prizeFirstPct', (select e.prize_first_pct from public.economy_config e limit 1),
    'rewards', (select coalesce(jsonb_object_agg(w.tier, jsonb_build_object('coins', w.coins, 'gems', w.gems)), '{}') from public.season_rewards w))
  from public.season_config c where c.id = 1;
$$;

create or replace function public.admin_seasons()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_now text := private.season_now(); v_end date := (date_trunc('month', private.today()) + interval '1 month')::date;
begin
  perform private.admin_require('competitive.view');
  return jsonb_build_object(
    'season', v_now,
    'endsOn', v_end,
    'daysLeft', v_end - private.today(),
    'players', (select count(*) from public.rank_points r where r.season = v_now and r.games > 0 and not private.admin_is_bot(r.user_id)),
    'games', (select coalesce(sum(r.games), 0) from public.rank_points r where r.season = v_now and not private.admin_is_bot(r.user_id)),
    'tiers', (select coalesce(jsonb_object_agg(t.tier, t.n), '{}') from (
        select private.tier_of(r.points) as tier, count(*) as n from public.rank_points r
        where r.season = v_now and r.games > 0 and not private.admin_is_bot(r.user_id) group by 1) t),
    'standings', (select coalesce(jsonb_agg(x order by x.place), '[]') from (
        select (row_number() over (order by r.points desc, r.wins desc, r.games desc, r.updated_at))::int as place,
          r.user_id as "userId", r.name, r.points, r.games, r.wins, r.best, private.tier_of(r.points) as tier
        from public.rank_points r
        where r.season = v_now and r.games > 0 and not private.admin_is_bot(r.user_id)
        order by r.points desc, r.wins desc, r.games desc, r.updated_at limit 50) x),
    'settings', private.admin_season_settings_json(),
    'history', (select coalesce(jsonb_agg(h order by h.season desc), '[]') from (
        select s.season,
          (select count(*) from public.season_results x where x.season = s.season) as players,
          (select coalesce(sum(x.coins), 0) from public.season_results x where x.season = s.season) as coins,
          (select coalesce(sum(x.gems), 0) from public.season_results x where x.season = s.season) as gems,
          (select coalesce(jsonb_agg(jsonb_build_object('place', a.place, 'userId', a.user_id, 'name', a.name, 'points', a.points) order by a.place), '[]')
             from public.season_awards a where a.season = s.season) as top
        from (select distinct season from public.season_awards union select season from public.season_closed) s
        order by s.season desc limit 12) h));
end;
$$;

create or replace function public.admin_season_settings_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_new jsonb; v_top int[]; e jsonb; t text;
begin
  perform private.admin_require('seasons.edit');
  v_old := private.admin_season_settings_json();
  if p ? 'topGems' then
    if jsonb_typeof(p -> 'topGems') <> 'array' or jsonb_array_length(p -> 'topGems') <> 3 then
      raise exception 'Give gems for places 1, 2 and 3' using errcode = '22023';
    end if;
    v_top := array[]::int[];
    for e in select value from jsonb_array_elements(p -> 'topGems') loop
      v_top := v_top || private.admin_num(jsonb_build_object('v', e), 'v', 0, 10000, 'Top 3 gems');
    end loop;
  end if;
  update public.season_config set
    min_games = coalesce(private.admin_num(p, 'minGames', 0, 1000, 'Ranked games needed'), min_games),
    carry_pct = coalesce(private.admin_num(p, 'carryPct', 0, 100, 'Points carried over'), carry_pct),
    carry_max = coalesce(private.admin_num(p, 'carryMax', 0, 100000, 'Most points carried over'), carry_max),
    top_gems = coalesce(v_top, top_gems)
  where id = 1;
  update public.economy_config set
    champion_gems = coalesce(private.admin_num(p, 'championGems', 0, 1000, 'Champion gems'), champion_gems),
    prize_first_pct = coalesce(private.admin_num(p, 'prizeFirstPct', 50, 100, 'Champion''s share of the prize'), prize_first_pct)
  where id;
  if p ? 'rewards' then
    if jsonb_typeof(p -> 'rewards') <> 'object' then raise exception 'Rewards must be per tier' using errcode = '22023'; end if;
    for t in select jsonb_object_keys(p -> 'rewards') loop
      if t not in ('bronze', 'silver', 'gold', 'diamond') then raise exception 'Unknown tier: %', t using errcode = '22023'; end if;
      update public.season_rewards set
        coins = coalesce(private.admin_num(p -> 'rewards' -> t, 'coins', 0, 1000000, initcap(t) || ' coins'), coins),
        gems = coalesce(private.admin_num(p -> 'rewards' -> t, 'gems', 0, 100000, initcap(t) || ' gems'), gems)
      where tier = t;
    end loop;
  end if;
  v_new := private.admin_season_settings_json();
  if v_new is distinct from v_old then
    perform private.admin_log('seasons.settings', 'seasons', 'settings', left('Changed season rewards: ' || private.admin_diff(v_old - 'rewards', v_new - 'rewards')
      || case when v_old -> 'rewards' is distinct from v_new -> 'rewards' then ', tier rewards' else '' end, 300), nullif(btrim(coalesce(p_reason, '')), ''),
      jsonb_build_object('before', v_old, 'after', v_new));
  end if;
  return v_new;
end;
$$;

-- ---------- tournaments ----------
create or replace function private.admin_tournament_row(t public.tournaments)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'game', t.game, 'format', t.format, 'status', t.status,
    'players', (select count(*) from public.tournament_players x where x.tournament_id = t.id),
    'maxPlayers', t.max_players, 'fee', t.entry_fee, 'pot', t.pot, 'rounds', t.rounds,
    'hostId', t.host_id, 'hostName', coalesce((select x.name from public.tournament_players x where x.tournament_id = t.id and x.user_id = t.host_id), (select p.name from public.profiles p where p.user_id = t.host_id)),
    'championId', t.champion_id, 'championName', t.champion_name,
    'clubA', t.club_a_name, 'clubB', t.club_b_name,
    'createdAt', t.created_at, 'startsAt', t.starts_at, 'startedAt', t.started_at, 'finishedAt', t.finished_at);
$$;

create or replace function public.admin_tournaments_list(p_q text default null, p_status text default null, p_format text default null, p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform private.admin_require('competitive.view');
  return (select coalesce(jsonb_agg(private.admin_tournament_row(t) order by t.created_at desc), '[]')
    from (select * from public.tournaments t
          where (p_status is null or p_status = '' or t.status = p_status)
            and (p_format is null or p_format = '' or t.format = p_format)
            and (v_q is null or t.name ilike '%' || v_q || '%' or t.code = upper(v_q))
          order by t.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) t);
end;
$$;

create or replace function public.admin_tournament_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.tournaments;
begin
  perform private.admin_require('competitive.view');
  select * into t from public.tournaments where id = p_id;
  if not found then raise exception 'Tournament not found' using errcode = 'P0002'; end if;
  return private.admin_tournament_row(t) || jsonb_build_object(
    'rules', t.rules,
    'entrants', (select coalesce(jsonb_agg(jsonb_build_object('userId', x.user_id, 'name', x.name, 'outRound', x.out_round, 'paid', x.paid,
        'club', (select c.tag from public.clubs c where c.id = x.club_id), 'joinedAt', x.joined_at) order by x.joined_at), '[]')
      from public.tournament_players x where x.tournament_id = t.id),
    'matches', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'round', m.round, 'slot', m.slot,
        'p1Id', m.p1_id, 'p1Name', m.p1_name, 'p2Id', m.p2_id, 'p2Name', m.p2_name, 'p1Score', m.p1_score, 'p2Score', m.p2_score,
        'winnerName', m.winner_name, 'status', m.status, 'walkover', m.walkover, 'updatedAt', m.updated_at) order by m.round, m.slot), '[]')
      from public.tournament_matches m where m.tournament_id = t.id));
end;
$$;

create or replace function public.admin_tournament_rename(p_id uuid, p_name text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; v_name text := btrim(coalesce(p_name, ''));
begin
  perform private.admin_require('tournaments.manage');
  select * into t from public.tournaments where id = p_id for update;
  if not found then raise exception 'Tournament not found' using errcode = 'P0002'; end if;
  if char_length(v_name) not between 1 and 40 then raise exception 'The name needs 1 to 40 characters' using errcode = '22023'; end if;
  if v_name = t.name then return private.admin_tournament_row(t); end if;
  perform private.admin_log('tournament.rename', 'tournament', p_id::text, format('Renamed tournament %s from "%s" to "%s"', t.code, t.name, v_name), p_reason);
  update public.tournaments set name = v_name where id = p_id returning * into t;
  return private.admin_tournament_row(t);
end;
$$;

-- Only while people can still join: their fee comes back (0019's refund trigger).
create or replace function public.admin_tournament_remove_player(p_id uuid, p_user uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; x public.tournament_players;
begin
  perform private.admin_require('tournaments.manage');
  select * into t from public.tournaments where id = p_id for update;
  if not found then raise exception 'Tournament not found' using errcode = 'P0002'; end if;
  if t.status <> 'registration' then raise exception 'Players can only be taken out before the tournament starts' using errcode = '22023'; end if;
  if p_user = t.host_id then raise exception 'That''s the organiser. Cancel the tournament instead' using errcode = '22023'; end if;
  select * into x from public.tournament_players where tournament_id = p_id and user_id = p_user;
  if not found then raise exception 'They aren''t in this tournament' using errcode = 'P0002'; end if;
  delete from public.tournament_players where tournament_id = p_id and user_id = p_user;
  perform private.admin_log('tournament.remove_player', 'tournament', p_id::text,
    format('Took %s out of tournament %s%s', x.name, t.code, case when x.paid > 0 then format(' (refunded %s coins)', x.paid) else '' end), p_reason,
    jsonb_build_object('userId', p_user, 'refunded', x.paid));
end;
$$;

-- Deleting a tournament that hasn't finished refunds every fee (0019's trigger). Finished ones stay as history.
create or replace function public.admin_tournament_cancel(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; v_n int; v_paid int;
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
$$;

-- ---------- clubs ----------
create or replace function private.admin_club_row(c public.clubs)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'tag', c.tag, 'emblem', c.emblem,
    'ownerId', c.owner_id, 'ownerName', (select m.name from public.club_members m where m.club_id = c.id and m.user_id = c.owner_id),
    'members', (select count(*) from public.club_members m where m.club_id = c.id),
    'monthPoints', (select coalesce(sum(p.points), 0) from public.club_points p where p.club_id = c.id and p.month = to_char(private.today(), 'YYYY-MM')),
    'totalPoints', (select coalesce(sum(p.points), 0) from public.club_points p where p.club_id = c.id),
    'createdAt', c.created_at);
$$;

create or replace function public.admin_clubs_list(p_q text default null, p_sort text default null, p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform private.admin_require('competitive.view');
  return (select coalesce(jsonb_agg(r), '[]') from (
    select r from (select private.admin_club_row(c) as r from public.clubs c
                   where v_q is null or c.name ilike '%' || v_q || '%' or c.tag = upper(v_q) or c.code = upper(v_q)) x
    order by case when p_sort = 'members' then (r ->> 'members')::int when p_sort = 'newest' then null else (r ->> 'monthPoints')::int end desc nulls last,
      r ->> 'createdAt' desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)) y);
end;
$$;

create or replace function public.admin_club_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.clubs; v_month text := to_char(private.today(), 'YYYY-MM');
begin
  perform private.admin_require('competitive.view');
  select * into c from public.clubs where id = p_id;
  if not found then raise exception 'Club not found' using errcode = 'P0002'; end if;
  return private.admin_club_row(c) || jsonb_build_object(
    'members_list', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', m.name, 'role', m.role, 'joinedAt', m.joined_at,
        'monthPoints', coalesce((select p.points from public.club_points p where p.club_id = c.id and p.user_id = m.user_id and p.month = v_month), 0),
        'bot', private.admin_is_bot(m.user_id)) order by m.role = 'owner' desc, m.joined_at), '[]')
      from public.club_members m where m.club_id = c.id),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'points', x.points, 'games', x.games) order by x.month desc), '[]')
      from (select p.month, sum(p.points) as points, sum(p.games) as games from public.club_points p where p.club_id = c.id group by p.month order by p.month desc limit 6) x),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'status', t.status, 'createdAt', t.created_at) order by t.created_at desc), '[]')
      from (select * from public.tournaments t where c.id in (t.club_a, t.club_b) order by t.created_at desc limit 10) t));
end;
$$;

create or replace function public.admin_club_save(p_id uuid, p_name text, p_tag text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.clubs; v_name text := btrim(coalesce(p_name, '')); v_tag text := upper(btrim(coalesce(p_tag, ''))); v_parts text[] := array[]::text[];
begin
  perform private.admin_require('clubs.manage');
  select * into c from public.clubs where id = p_id for update;
  if not found then raise exception 'Club not found' using errcode = 'P0002'; end if;
  if char_length(v_name) not between 2 and 24 then raise exception 'The name needs 2 to 24 characters' using errcode = '22023'; end if;
  if v_tag !~ '^[A-Z0-9]{2,4}$' then raise exception 'The tag needs 2 to 4 letters or numbers' using errcode = '22023'; end if;
  if v_tag <> c.tag and exists (select 1 from public.clubs x where x.tag = v_tag) then raise exception 'Another club already uses the tag %', v_tag using errcode = '23505'; end if;
  if v_name <> c.name then v_parts := v_parts || format('name "%s" → "%s"', c.name, v_name); end if;
  if v_tag <> c.tag then v_parts := v_parts || format('tag %s → %s', c.tag, v_tag); end if;
  if cardinality(v_parts) = 0 then return private.admin_club_row(c); end if;
  update public.clubs set name = v_name, tag = v_tag where id = p_id returning * into c;
  perform private.admin_log('club.edit', 'club', p_id::text, 'Changed club ' || array_to_string(v_parts, ', '), p_reason);
  return private.admin_club_row(c);
end;
$$;

-- Like a member leaving (0016): if it's the owner, the longest-standing member takes over; an empty club is removed.
create or replace function public.admin_club_remove_member(p_id uuid, p_user uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.clubs; m public.club_members; v_next uuid; v_next_name text;
begin
  perform private.admin_require('clubs.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for the audit log' using errcode = '22023'; end if;
  select * into c from public.clubs where id = p_id for update;
  if not found then raise exception 'Club not found' using errcode = 'P0002'; end if;
  select * into m from public.club_members where club_id = p_id and user_id = p_user;
  if not found then raise exception 'They aren''t in this club' using errcode = 'P0002'; end if;
  delete from public.club_members where club_id = p_id and user_id = p_user;
  if m.role = 'owner' then
    select user_id, name into v_next, v_next_name from public.club_members where club_id = p_id order by joined_at limit 1;
    if v_next is null then
      delete from public.clubs where id = p_id;
    else
      update public.club_members set role = 'owner' where club_id = p_id and user_id = v_next;
      update public.clubs set owner_id = v_next where id = p_id;
    end if;
  end if;
  perform private.admin_log('club.remove_member', 'club', p_id::text,
    format('Took %s out of club %s [%s]%s', m.name, c.name, c.tag,
      case when m.role <> 'owner' then '' when v_next is null then '; the club was empty and is gone' else format('; %s is the new owner', v_next_name) end),
    p_reason, jsonb_build_object('userId', p_user, 'newOwner', v_next));
end;
$$;

create or replace function public.admin_club_disband(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.clubs; v_n int;
begin
  perform private.admin_require('clubs.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for the audit log' using errcode = '22023'; end if;
  select * into c from public.clubs where id = p_id for update;
  if not found then raise exception 'Club not found' using errcode = 'P0002'; end if;
  select count(*) into v_n from public.club_members where club_id = p_id;
  delete from public.clubs where id = p_id;
  perform private.admin_log('club.disband', 'club', p_id::text, format('Disbanded club %s [%s] with %s member%s', c.name, c.tag, v_n, case when v_n = 1 then '' else 's' end),
    p_reason, jsonb_build_object('name', c.name, 'tag', c.tag, 'members', v_n));
end;
$$;

-- ---------- grants ----------
revoke all on function private.season_gems(), private.tournament_prize(), private.admin_season_settings_json(),
  private.admin_tournament_row(public.tournaments), private.admin_club_row(public.clubs) from public, anon, authenticated;

do $$ declare f text; begin
  foreach f in array array[
    'public.admin_seasons()', 'public.admin_season_settings_save(jsonb, text)',
    'public.admin_tournaments_list(text, text, text, integer)', 'public.admin_tournament_get(uuid)',
    'public.admin_tournament_rename(uuid, text, text)', 'public.admin_tournament_remove_player(uuid, uuid, text)', 'public.admin_tournament_cancel(uuid, text)',
    'public.admin_clubs_list(text, text, integer)', 'public.admin_club_get(uuid)', 'public.admin_club_save(uuid, text, text, text)',
    'public.admin_club_remove_member(uuid, uuid, text)', 'public.admin_club_disband(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
