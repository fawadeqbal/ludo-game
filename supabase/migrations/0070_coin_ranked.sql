-- Quick match is coin tables only, and every coin table is ranked (Fawad, Dec 21 2026).
-- 1. Ranked points (rank_game) now also count quick matches on a coin table. Same points as before: +25, -15, +5 for a tie,
--    at most 5 counted games a day against the same player.
-- 2. The free quick table and the separate free Ranked match close for every game (game_settings), so the server refuses them.
-- 3. Every saved game says how it was played (mode: friendly, coins, ranked, tournament) and its entry (stake), so profiles
--    and match history can label it like the big games do. Older games are labelled from their room name where it says.

-- 1. ranked points on coin tables
create or replace function private.rank_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_kind text; v_stake bigint; v_season text := private.season_now(); e jsonb; v_top int; v_n int; v_delta int; v_pair int;
begin
  if new.room_id is null then return new; end if;
  select kind, coalesce(stake, 0) into v_kind, v_stake from public.game_rooms where id = new.room_id;
  if not (v_kind = 'ranked' or (v_kind = 'quick' and v_stake > 0)) or jsonb_array_length(new.players) <> 2 then return new; end if;
  select count(*) into v_pair from public.game_results r
  where r.id <> new.id and r.player_ids @> new.player_ids and r.player_ids <@ new.player_ids
    and (r.mode = 'ranked' or r.room_id in (select id from public.game_rooms where kind = 'ranked' or (kind = 'quick' and coalesce(stake, 0) > 0)))
    and (r.finished_at at time zone 'Asia/Karachi')::date = private.today();
  if v_pair >= 5 then return new; end if;
  select min((x ->> 'rank')::int), count(*) filter (where (x ->> 'rank')::int = 1) into v_top, v_n from jsonb_array_elements(new.players) x;
  for e in select * from jsonb_array_elements(new.players) loop
    v_delta := case when v_n > 1 then 5 when (e ->> 'rank')::int = 1 then 25 else -15 end;
    insert into public.rank_points as rp (season, user_id, name, points, games, wins, best)
    values (v_season, (e ->> 'user_id')::uuid, e ->> 'name', greatest(v_delta, 0), 1,
            case when v_n = 1 and (e ->> 'rank')::int = 1 then 1 else 0 end, greatest(v_delta, 0))
    on conflict (season, user_id) do update set
      name = excluded.name, points = greatest(rp.points + v_delta, 0), games = rp.games + 1, wins = rp.wins + excluded.wins,
      best = greatest(rp.best, greatest(rp.points + v_delta, 0)), updated_at = now();
  end loop;
  return new;
end;
$$;

-- 2. no free quick table, no free Ranked match
update public.game_settings set free_table = false, modes = modes || '{"ranked": false}'::jsonb;

-- 3. how each game was played
alter table public.game_results add column if not exists mode text, add column if not exists stake bigint;
create or replace function private.game_mode()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  if new.room_id is null then return new; end if;
  select * into r from public.game_rooms where id = new.room_id;
  if not found then return new; end if;
  new.stake := coalesce(r.stake, 0);
  new.mode := case when r.match_id is not null then 'tournament' when r.kind = 'ranked' then 'ranked'
    when coalesce(r.stake, 0) > 0 then 'coins' else 'friendly' end;
  return new;
end;
$$;
drop trigger if exists game_results_mode on public.game_results;
create trigger game_results_mode before insert on public.game_results for each row execute function private.game_mode();
update public.game_results set mode = 'ranked', stake = 0 where mode is null and room_name = 'Ranked match';
update public.game_results set mode = 'friendly', stake = 0 where mode is null and room_name = 'Quick match';
update public.game_results set mode = 'coins', stake = substring(room_name from '^Quick match · ([0-9]+) coins$')::bigint
  where mode is null and room_name ~ '^Quick match · [0-9]+ coins$';
update public.game_results g set mode = 'tournament', stake = 0 where mode is null and exists (
  select 1 from public.tournament_matches m where m.room_id = g.room_id);

-- player_games (0011) with the same two fields, for other players' profiles.
drop function if exists public.player_games(uuid, integer);
create function public.player_games(p_user uuid, p_limit integer default 60)
returns table(id uuid, game text, room_name text, finished_at timestamptz, rank integer, score integer, players integer, winners text[],
  best_result integer, longest_chain integer, chains integer, cancels integer, mode text, stake bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.game, g.room_name, g.finished_at, g.rk, g.score, g.n, g.winners, f.best_result, f.longest_chain, f.chains, f.cancels, r.mode, r.stake
  from private.pp_games(p_user) g cross join lateral private.dice_facts(g.game, g.results) f
  left join public.game_results r on r.id = g.id
  where (select auth.uid()) is not null and g.n >= 2
  order by g.finished_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
$$;
revoke all on function public.player_games(uuid, integer) from public, anon;
grant execute on function public.player_games(uuid, integer) to authenticated;
