-- Faster reads (F9.19). The answers stay exactly as they are; they only cost less work, and the app can fetch many in one trip.
-- Run after 0082_premium_looks.sql. It needs nothing from 0083_ludo.sql and changes nothing 0083 changes, so either can go
-- first. Safe to run again. No data changes, and nothing is locked for longer than a moment.
--
-- What was slow, measured on the live database:
--   my_progress (81 ms) worked out a player's games and wins again for every single look in the shop.
--   activity_list, inbox_counts and stash_list (65 to 88 ms) read all of a player's games again for every activity,
--   and stash_list did all of that many times over.
--   Opening the app made about 20 trips to the server, of about 90 ms each from Pakistan. read_many() makes most of them one.

-- ---------- what a player has unlocked, worked out once ----------
-- The rule for one need, given the player's games and wins against others. As in 0019, which looked those up itself.
create or replace function private.need_met(p_user uuid, p_need text, p_games_vs int, p_wins_vs int)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if p_need is null or p_need = 'gems' then return false; end if;
  return case p_need
    when 'own12' then coalesce((select cardinality(owned) from public.player_progress where user_id = p_user), 0) >= 12
    when 'w10' then p_wins_vs >= 10
    when 'w50' then p_wins_vs >= 50
    when 'g25' then p_games_vs >= 25
    when 'g100' then p_games_vs >= 100
    when 'loyal' then coalesce((select best_streak from public.player_progress where user_id = p_user), 0) >= 7
    when 'champ' then exists (select 1 from public.tournaments t where t.champion_id = p_user and t.status = 'finished')
    when 'final' then exists (select 1 from public.tournaments t where t.status = 'finished' and t.champion_id = p_user)
                   or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                              where tp.user_id = p_user and t.status = 'finished' and tp.out_round = t.rounds)
    else false end;
end;
$$;

create or replace function private.has_need(p_user uuid, p_need text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  if p_need is null or p_need = 'gems' then return false; end if;
  select * into c from private.game_counts(p_user);
  return private.need_met(p_user, p_need, c.games_vs, c.wins_vs);
end;
$$;

-- Every look a player can wear: the same as asking item_unlocked() about each, but the games are read once.
create or replace function private.unlocked_of(p_user uuid)
returns table (kind text, id text) language plpgsql stable security definer set search_path = '' as $$
declare c record; v_owned text[]; v_bonus int; v_lvl int;
begin
  select * into c from private.game_counts(p_user);
  select p.owned, p.bonus_xp into v_owned, v_bonus from public.player_progress p where p.user_id = p_user;
  v_lvl := 1 + (c.games * 20 + c.wins * 30 + coalesce(v_bonus, 0)) / 100;
  return query
  with s as materialized (select * from private.shop_items()),
  needs as materialized (select n.need, private.need_met(p_user, n.need, c.games_vs, c.wins_vs) as met
                         from (select distinct x.need from s x where x.need is not null) n)
  select s.kind, s.id from s left join needs on needs.need = s.need
  where s.price = 0 or (s.kind || ':' || s.id) = any (coalesce(v_owned, '{}')) or v_lvl >= s.lvl or needs.met;
end;
$$;

-- As in 0019. Only the line that fills v_unl is new.
create or replace function public.my_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_xp int; v_today date := private.today();
  v_streak int; v_next int; v_ch jsonb; v_unl jsonb; v_lvl int; v_items jsonb; v_miss int; v_frz int; v_used int; v_lucky jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  v_xp := private.xp_of(v_uid);
  v_lvl := 1 + v_xp / 100;
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.gem_level < v_lvl then
    update public.player_progress set gem_level = v_lvl where user_id = v_uid;
    perform private.pay(v_uid, 0, 5 * (v_lvl - p.gem_level), 'level:' || v_lvl);
    select * into p from public.player_progress where user_id = v_uid;
  end if;
  select coalesce(jsonb_object_agg(item, qty), '{}'::jsonb) into v_items from public.player_items where user_id = v_uid and qty > 0;
  v_frz := coalesce((v_items ->> 'freeze')::int, 0);
  v_miss := private.missed_days(p);
  -- A streak survives if yesterday (or today) was claimed, or freezes cover up to 3 missed days.
  v_streak := case when v_miss = 0 or (v_miss <= 3 and v_frz >= v_miss) then p.streak else 0 end;
  v_next := case when p.last_claim = v_today then null else (v_streak % 7) + 1 end;
  select coalesce(jsonb_agg(jsonb_build_object('id', c2.cid, 'goal', c2.goal, 'xp', c2.xp, 'coins', c2.coins,
      'progress', coalesce(d.progress, 0), 'done', d.done_at is not null) order by c2.slot), '[]'::jsonb)
    into v_ch
  from private.challenges_of(v_uid, v_today) c2
  left join public.daily_challenges d on d.user_id = v_uid and d.day = v_today and d.cid = c2.cid;
  select coalesce(jsonb_agg(s.kind || ':' || s.id), '[]'::jsonb) into v_unl
  from private.unlocked_of(v_uid) s;
  v_used := case when p.reroll_day = v_today then p.rerolls else 0 end;
  select private.lucky_json(l, 3 - case when p.lucky_day = v_today then p.lucky_plays else 0 end) into v_lucky
  from public.lucky_plays l where l.user_id = v_uid and l.day = v_today and not l.done order by l.created_at desc limit 1;
  return jsonb_build_object('coins', p.coins, 'gems', p.gems, 'xp', v_xp, 'level', v_lvl, 'into', v_xp % 100,
    'streak', v_streak, 'best_streak', p.best_streak, 'claimed_today', p.last_claim = v_today, 'next_day', v_next,
    'freeze_needed', case when v_miss > 0 and v_streak > 0 then v_miss else 0 end,
    'challenges', v_ch, 'unlocked', v_unl, 'items', v_items, 'boost_games', p.boost_games,
    'swaps_used', v_used, 'swap_cost', case when v_used = 0 then 'free' when coalesce((v_items ->> 'reroll')::int, 0) > 0 then 'item' else 'gems' end,
    'topup', p.coins < 100 and p.last_topup is distinct from v_today,
    'lucky_left', 3 - case when p.lucky_day = v_today then p.lucky_plays else 0 end, 'lucky', v_lucky,
    'equipped', jsonb_build_object('dice', p.dice, 'theme', p.theme, 'frame', p.frame, 'title', p.title, 'sound', p.sound),
    'today', v_today);
end;
$$;

-- One look, for buying and wearing it and for the calendar. As in 0013, but the games are read once at most.
create or replace function private.item_unlocked(p_user uuid, p_kind text, p_id text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare i record; c record; v_owned text[]; v_bonus int;
begin
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then return false; end if;
  if i.price = 0 then return true; end if;
  select p.owned, p.bonus_xp into v_owned, v_bonus from public.player_progress p where p.user_id = p_user;
  if (p_kind || ':' || p_id) = any (coalesce(v_owned, '{}')) then return true; end if;
  if i.lvl is null and (i.need is null or i.need = 'gems') then return false; end if;
  select * into c from private.game_counts(p_user);
  if i.lvl is not null and 1 + (c.games * 20 + c.wins * 30 + coalesce(v_bonus, 0)) / 100 >= i.lvl then return true; end if;
  return private.need_met(p_user, i.need, c.games_vs, c.wins_vs);
end;
$$;

-- ---------- activities: one look at the player's games instead of one for each activity ----------
-- As in 0029. The six measures that come from games are now counted from one reading of them. The rest, and any new one,
-- still come from activity_metric(), which has the same rules.
create or replace function private.activities_of(p_user uuid)
returns table (id text, kind text, metric text, goal int, tier smallint, title text, icon text, coins int, gems int,
  item text, qty int, sort int, progress int, period text, claimed boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_day date := private.today(); v_week date := date_trunc('week', private.today())::date;
begin
  return query
  with d as (select * from public.activity_defs a where a.active),
  m as (select distinct d.kind, d.metric,
          case d.kind when 'daily' then (v_day::timestamp at time zone 'Asia/Karachi')
                      when 'weekly' then (v_week::timestamp at time zone 'Asia/Karachi')
                      else '-infinity'::timestamptz end as since from d),
  g as materialized (
    select r.game, r.finished_at,
      (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false) as won,
      case when r.game = 'double_six' then (
        select count(*) from jsonb_array_elements(coalesce(x -> 'results', '[]'::jsonb)) e,
          jsonb_array_elements(coalesce(e -> 'rolls', '[]'::jsonb)) t
        where jsonb_typeof(t) = 'array' and jsonb_array_length(t) = 2 and t = '[6, 6]'::jsonb) else 0 end as sixes
    from public.game_results r, jsonb_array_elements(r.players) x
    where r.player_ids @> array[p_user] and jsonb_array_length(r.players) >= 2 and (x ->> 'user_id')::uuid = p_user),
  v as (select m.kind, m.metric,
          case when m.metric in ('games', 'wins', 'snakes', 'carrom', 'dice', 'dsix') then (
            select least(case m.metric
                when 'games' then count(*)
                when 'wins' then count(*) filter (where g.won)
                when 'snakes' then count(*) filter (where g.game = 'snakes')
                when 'carrom' then count(*) filter (where g.game = 'carrom')
                when 'dice' then count(*) filter (where g.game = 'double_six')
                else coalesce(sum(g.sixes), 0) end, 2000000000)::int
            from g where g.finished_at >= m.since)
          else private.activity_metric(p_user, m.metric, m.since) end as val from m)
  select d.id, d.kind, d.metric, d.goal, d.tier, d.title, d.icon, d.coins, d.gems, d.item, d.qty, d.sort,
    least(v.val, d.goal), p.period, c.user_id is not null
  from d join v on v.kind = d.kind and v.metric = d.metric
  cross join lateral (select case d.kind when 'daily' then 'd:' || v_day when 'weekly' then 'w:' || v_week else 'all' end as period) p
  left join public.activity_claims c on c.user_id = p_user and c.activity_id = d.id and c.period = p.period;
end;
$$;

-- As in 0029, with the activities worked out once.
create or replace function public.stash_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return (with acts as materialized (select * from private.activities_of(v_uid))
  select jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.at, 'source', s.source, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty) order by s.id desc)
      from public.stash s where s.user_id = v_uid and s.claimed_at is null), '[]'::jsonb),
    'ready', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'icon', a.icon, 'tier', a.tier, 'coins', a.coins, 'gems', a.gems, 'item', a.item, 'qty', a.qty) order by a.kind, a.sort, a.tier)
      from acts a where not a.claimed and a.progress >= a.goal
        and (a.kind <> 'milestone' or not exists (select 1 from acts b where b.metric = a.metric and b.kind = 'milestone' and b.tier < a.tier and not b.claimed))), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(r order by r ->> 'claimed_at' desc) from (
      select jsonb_build_object('id', s.id, 'at', s.at, 'claimed_at', s.claimed_at, 'source', s.source, 'coins', s.coins, 'gems', s.gems, 'item', s.item, 'qty', s.qty) r
      from public.stash s where s.user_id = v_uid and s.claimed_at is not null order by s.claimed_at desc limit 20) z), '[]'::jsonb)));
end;
$$;

-- ---------- lookups that read whole tables ----------
-- These can use the index on player_ids, which "= any (player_ids)" can't.
create or replace function private.game_counts(p_user uuid)
returns table (games int, wins int, games_vs int, wins_vs int)
language sql stable security definer set search_path = '' as $$
  select count(*)::int,
         (count(*) filter (where x.rk = 1))::int,
         (count(*) filter (where x.n >= 2))::int,
         (count(*) filter (where x.n >= 2 and x.rk = 1))::int
  from (
    select jsonb_array_length(r.players) as n,
           (select (e ->> 'rank')::int from jsonb_array_elements(r.players) e where e ->> 'user_id' = p_user::text limit 1) as rk
    from public.game_results r where r.player_ids @> array[p_user]
  ) x;
$$;
alter policy "Players can see games they played" on public.game_results using (player_ids @> array[(select auth.uid())]);
create index if not exists rank_points_user_idx on public.rank_points (user_id);
create index if not exists season_awards_user_idx on public.season_awards (user_id);

-- ---------- many answers in one trip ----------
-- Each name in p_names is a function without parameters that the app reads when it opens. The answer has, for each name,
-- {"ok": what the function gives} or {"error": {"code", "message"}}, so one that fails doesn't spoil the others.
-- A name it doesn't know is left out, and the app then asks for that one by itself.
-- It runs as the caller: nobody can read anything here that they couldn't read by calling the function itself.
create or replace function public.read_many(p_names text[])
returns jsonb language plpgsql set search_path = '' as $$
declare v_out jsonb := '{}'; v_name text; v jsonb;
  v_known constant text[] := array['my_progress', 'app_config', 'my_profile', 'friends_list', 'players_blocked', 'weekly_cups_list',
    'inbox_counts', 'stash_list', 'activity_list', 'my_calendar', 'my_ranked', 'club_card', 'watch_setting', 'store', 'game_prices'];
begin
  if cardinality(p_names) > 40 then raise exception 'Too many names' using errcode = '22023'; end if;
  foreach v_name in array coalesce(p_names, '{}') loop
    continue when v_name is null or v_out ? v_name or v_name <> all (v_known);
    begin
      v := case v_name
        when 'my_progress' then public.my_progress()
        when 'app_config' then public.app_config()
        when 'my_profile' then public.my_profile()
        when 'friends_list' then (select coalesce(jsonb_agg(t), '[]') from public.friends_list() t)
        when 'players_blocked' then public.players_blocked()
        when 'weekly_cups_list' then public.weekly_cups_list()
        when 'inbox_counts' then public.inbox_counts()
        when 'stash_list' then public.stash_list()
        when 'activity_list' then public.activity_list()
        when 'my_calendar' then public.my_calendar()
        when 'my_ranked' then public.my_ranked()
        when 'club_card' then public.club_card()
        when 'watch_setting' then to_jsonb(public.watch_setting())
        when 'store' then public.store()
        when 'game_prices' then public.game_prices()
      end;
      v_out := v_out || jsonb_build_object(v_name, jsonb_build_object('ok', v));
    exception when others then
      v_out := v_out || jsonb_build_object(v_name, jsonb_build_object('error',
        jsonb_build_object('code', sqlstate, 'message', sqlerrm)));
    end;
  end loop;
  return v_out;
end;
$$;

revoke all on function private.need_met(uuid, text, int, int), private.unlocked_of(uuid) from public, anon, authenticated;
revoke all on function public.read_many(text[]) from public;
grant execute on function public.read_many(text[]) to anon, authenticated, service_role;

-- ---------- the timer's own log ----------
-- pg_cron writes a line for every run, three a minute, and never removes any.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('game-night-cron-log', '27 3 * * *',
      $q$delete from cron.job_run_details where end_time < now() - interval '3 days'$q$);
  end if;
end $$;
notify pgrst, 'reload schema';
