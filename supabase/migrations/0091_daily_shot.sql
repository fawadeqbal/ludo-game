-- 0091: the Daily Shot. One carrom challenge a day, the same for everyone: three tries, a board, coins and a reminder.
-- Run this once in the Supabase SQL Editor, after 0090. Safe to run twice.
--
-- Additive: four new tables, two new columns in economy_config, four new functions for the app, one more switch and two
-- more rewards in the admin panel, and one more job on the clock. The app the players have now doesn't call any of it.
--
-- The shots themselves are NOT in this file, because this repository is public and tomorrow's shot has to stay a secret.
-- private.daily_shots_add loads them from a list that is kept elsewhere. A day without a shot simply has none, and the
-- app then shows nothing.
--
-- A day runs from midnight to midnight in Pakistan (private.today()). A try that was being played at midnight still
-- counts for five minutes, and the answer of a day is only given out after that. The server plays every try again with
-- the same code as the training (private.training_stars_for, 0090), so a result can't be made up.

-- ---------- the shots ----------
create table if not exists public.daily_shots (
  day date primary key,
  pieces jsonb not null,               -- [[piece, x, y], ...] as in training_challenges
  par smallint not null check (par between 1 and 20),
  answer jsonb not null                -- one way to solve it in par shots. Only for the day after
);

-- What each player did: every try, and the best of a day.
create table if not exists public.daily_shot_tries (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null references public.daily_shots(day) on delete cascade,
  try smallint not null check (try between 1 and 3),
  shots jsonb not null,
  stars smallint not null check (stars between 0 and 3),       -- 0: not solved
  at timestamptz not null default now(),
  primary key (user_id, day, try)
);
create table if not exists public.daily_shot_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null references public.daily_shots(day) on delete cascade,
  shots smallint not null check (shots between 1 and 22),
  try smallint not null check (try between 1 and 3),
  stars smallint not null check (stars between 1 and 3),
  streak integer not null check (streak > 0),                  -- days in a row, with this one
  coins integer not null default 0,                            -- what the day paid, with the bonus of a week
  at timestamptz not null default now(),                       -- when this result was reached
  primary key (user_id, day)
);
create index if not exists daily_shot_results_day_idx on public.daily_shot_results (day, shots, try);

-- Everyone whose app has opened it: only they are reminded.
create table if not exists public.daily_shot_players (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reminder boolean not null default true,
  reminded date                                                -- the last day a reminder went out
);

do $$ declare t text; begin
  foreach t in array array['daily_shots', 'daily_shot_tries', 'daily_shot_results', 'daily_shot_players'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Coins for solving the day's shot, and on top of that for each seven days in a row.
alter table public.economy_config
  add column if not exists daily_shot_coins integer not null default 20 check (daily_shot_coins between 0 and 100000),
  add column if not exists daily_shot_week_coins integer not null default 50 check (daily_shot_week_coins between 0 and 100000);

-- ---------- playing a try again ----------
-- The stars for these shots, or 0 when they don't solve it.
create or replace function private.daily_shot_stars(p_pieces jsonb, p_par int, p_shots jsonb)
returns int language sql immutable set search_path = '' as $$
  select coalesce(private.training_stars_for(row('daily', 'carrom', 1, 1, p_pieces, p_par)::public.training_challenges, p_shots), 0);
$$;

-- The oldest day that still takes a try: today, and until five past midnight also yesterday.
create or replace function private.daily_shot_open()
returns date language sql stable set search_path = '' as $$
  select ((now() - interval '5 minutes') at time zone 'Asia/Karachi')::date;
$$;

-- ---------- filling the days ----------
-- Gives the shots in p_list a day each, one after the other from p_from. p_list is [{pieces, par, answer}, ...] in weeks
-- that begin on a Monday. The first one used is the one of p_from's weekday, and those before it come at the end, so an
-- easy one is always on a Monday and the hardest on a Sunday. Refuses the whole list when an answer doesn't solve its shot.
create or replace function private.daily_shots_add(p_from date, p_list jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int := jsonb_array_length(p_list); v_skip int := extract(isodow from p_from)::int - 1; e jsonb;
begin
  if v_n = 0 or v_n % 7 <> 0 then raise exception 'The list needs whole weeks'; end if;
  if p_from < private.today() then raise exception 'That day has begun or is over'; end if;
  if exists (select 1 from public.daily_shots where day >= p_from) then raise exception 'There are shots from that day on already'; end if;
  for i in 0 .. v_n - 1 loop
    e := p_list -> ((i + v_skip) % v_n);
    if private.daily_shot_stars(e -> 'pieces', (e ->> 'par')::int, e -> 'answer') <> 3 then
      raise exception 'The answer of shot % doesn''t solve it', (i + v_skip) % v_n + 1;
    end if;
    insert into public.daily_shots (day, pieces, par, answer) values (p_from + i, e -> 'pieces', (e ->> 'par')::int, e -> 'answer');
  end loop;
  return v_n;
end $$;

-- ---------- for the app ----------
create or replace function private.daily_shot_best(p_user uuid, p_day date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('shots', r.shots, 'try', r.try, 'stars', r.stars) from public.daily_shot_results r
  where r.user_id = p_user and r.day = p_day;
$$;

-- The first shot ever is number 1.
create or replace function private.daily_shot_number(p_day date)
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.daily_shots s where s.day <= p_day;
$$;

create or replace function private.daily_shot_json(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'today', (select jsonb_build_object('day', s.day, 'number', private.daily_shot_number(s.day), 'pieces', s.pieces, 'par', s.par,
        'ends', (s.day + 1)::timestamp at time zone 'Asia/Karachi')
      from public.daily_shots s where s.day = d.today),
    'tries', (select coalesce(jsonb_agg(jsonb_build_object('shots', jsonb_array_length(t.shots), 'stars', t.stars) order by t.try), '[]')
      from public.daily_shot_tries t where t.user_id = p_user and t.day = d.today),
    'best', private.daily_shot_best(p_user, d.today),
    -- It holds until the day after is over.
    'streak', coalesce((select r.streak from public.daily_shot_results r
      where r.user_id = p_user and r.day >= d.today - 1 order by r.day desc limit 1), 0),
    'coins', (select e.daily_shot_coins from public.economy_config e limit 1),
    'weekCoins', (select e.daily_shot_week_coins from public.economy_config e limit 1),
    'reminder', coalesce((select p.reminder from public.daily_shot_players p where p.user_id = p_user), true),
    -- The newest one that is over, with its answer.
    'last', (select jsonb_build_object('day', s.day, 'number', private.daily_shot_number(s.day), 'pieces', s.pieces, 'par', s.par,
        'answer', s.answer, 'best', private.daily_shot_best(p_user, s.day))
      from public.daily_shots s where s.day < private.daily_shot_open() and s.day < d.today order by s.day desc limit 1))
  from (select private.today() as today) d;
$$;

create or replace function public.daily_shot()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  insert into public.daily_shot_players (user_id) values (v_uid) on conflict do nothing;
  return private.daily_shot_json(v_uid);
end $$;

-- Counts one try of the day, whether it solved the shot or not. The first one that does pays the coins, once. Sending
-- the same try again changes nothing.
create or replace function public.daily_shot_save(p_day date, p_shots jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s public.daily_shots; v_try int; v_stars int; v_n int; v_streak int; v_day int; v_week int := 0;
  v_won int := 0; v_bonus int := 0;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_day is null or p_day > private.today() or p_day < private.daily_shot_open() then
    raise exception 'That day is over' using errcode = '22023';
  end if;
  select * into s from public.daily_shots where day = p_day;
  if not found then raise exception 'There is no shot that day' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_shots) is distinct from 'array' then raise exception 'That isn''t a try' using errcode = '22023'; end if;
  v_n := jsonb_array_length(p_shots);
  if v_n < 1 or v_n > s.par + 2 or pg_column_size(p_shots) > 8000 then raise exception 'That isn''t a try' using errcode = '22023'; end if;
  perform private.ensure_progress(v_uid);
  -- Two phones of one player: the second waits here.
  perform 1 from public.player_progress where user_id = v_uid for update;
  if not exists (select 1 from public.daily_shot_tries t where t.user_id = v_uid and t.day = p_day and t.shots = p_shots) then
    select count(*) + 1 into v_try from public.daily_shot_tries t where t.user_id = v_uid and t.day = p_day;
    if v_try > 3 then raise exception 'You''ve had your three tries' using errcode = '22023'; end if;
    v_stars := private.daily_shot_stars(s.pieces, s.par, p_shots);
    insert into public.daily_shot_tries (user_id, day, try, shots, stars) values (v_uid, p_day, v_try, p_shots, v_stars);
    if v_stars > 0 then
      if exists (select 1 from public.daily_shot_results r where r.user_id = v_uid and r.day = p_day) then
        update public.daily_shot_results r set shots = v_n, try = v_try, stars = v_stars, at = now()
        where r.user_id = v_uid and r.day = p_day and r.shots > v_n;
      else
        select coalesce((select r.streak from public.daily_shot_results r where r.user_id = v_uid and r.day = p_day - 1), 0) + 1 into v_streak;
        select e.daily_shot_coins, case when v_streak % 7 = 0 then e.daily_shot_week_coins else 0 end into v_won, v_bonus
        from public.economy_config e limit 1;
        insert into public.daily_shot_results (user_id, day, shots, try, stars, streak, coins)
        values (v_uid, p_day, v_n, v_try, v_stars, v_streak, v_won + v_bonus);
        if v_won > 0 then perform private.pay(v_uid, v_won, 0, 'shot:day'); end if;
        if v_bonus > 0 then perform private.pay(v_uid, v_bonus, 0, 'shot:week'); end if;
      end if;
    end if;
    update public.notifications set read_at = now() where user_id = v_uid and ref = 'shot' and read_at is null;
  end if;
  return private.daily_shot_json(v_uid) || jsonb_build_object('won', v_won, 'bonus', v_bonus);
end $$;

-- Who solved the shot of a day, best first: the fewest shots, then the fewest tries. Those who are the same in both
-- share a place. As on the leaderboard, a guest is only on the list for themselves.
create or replace function public.daily_shot_board(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_day date := coalesce(p_day, private.today());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if v_day > private.today() then raise exception 'That day hasn''t begun' using errcode = '22023'; end if;
  return (
    with ranked as (
      select r.user_id, r.shots, r.try, r.stars, r.at, rank() over (order by r.shots, r.try) as place
      from public.daily_shot_results r
      where r.day = v_day and not private.admin_is_bot(r.user_id) and (r.user_id = v_uid or not private.is_guest(r.user_id))
    ), mates as (
      select x.user_id, x.shots, x.try, x.stars, x.at, rank() over (order by x.shots, x.try) as place
      from ranked x where x.user_id = v_uid or private.are_friends(v_uid, x.user_id)
    )
    select jsonb_build_object('day', v_day,
      'players', (select count(distinct t.user_id) from public.daily_shot_tries t where t.day = v_day and not private.admin_is_bot(t.user_id)),
      'friends', (select coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'name', coalesce(p.name, 'Player'), 'shots', m.shots, 'try', m.try,
          'stars', m.stars, 'place', m.place) order by m.place, m.at), '[]')
        from mates m left join public.profiles p on p.user_id = m.user_id),
      'everyone', (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(p.name, 'Player'), 'shots', a.shots, 'try', a.try,
          'stars', a.stars, 'place', a.place) order by a.place, a.at), '[]')
        from (select *, row_number() over (order by place, at) as line from ranked) a left join public.profiles p on p.user_id = a.user_id
        where a.line <= 50 or a.user_id = v_uid)));
end $$;

-- The switch for the reminder.
create or replace function public.daily_shot_remind(p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  insert into public.daily_shot_players (user_id, reminder) values (v_uid, coalesce(p_on, true))
  on conflict (user_id) do update set reminder = excluded.reminder;
  return private.daily_shot_json(v_uid);
end $$;

-- ---------- the reminder ----------
-- Every evening at 6 PM in Pakistan, away from the daily reward's line at 10 AM: whoever has the Daily Shot in their app,
-- was there this week, hasn't played today's and didn't switch it off. One line in the inbox that comes back to the top,
-- and an alert on phones that allow them. Never twice on a day, however often this runs.
create or replace function private.notify_daily_shot()
returns void language plpgsql security definer set search_path = '' as $$
declare v_today date := private.today(); v_users uuid[]; v_title constant text := 'Today''s Daily Shot is waiting';
  v_body constant text := 'Three tries, and it changes at midnight.';
begin
  if not private.feature_on('daily_shot') or not exists (select 1 from public.daily_shots where day = v_today) then return; end if;
  with told as (
    update public.daily_shot_players d set reminded = v_today
    where d.reminder and d.reminded is distinct from v_today
      and exists (select 1 from public.player_progress g where g.user_id = d.user_id and g.last_seen > now() - interval '7 days')
      and not exists (select 1 from public.daily_shot_tries t where t.user_id = d.user_id and t.day = v_today)
      and not private.admin_is_bot(d.user_id)
    returning d.user_id)
  select array_agg(user_id) into v_users from told;
  perform private.notify(v_users, 'games', 'daily_shot', v_title, v_body, '#/shot', '{}'::jsonb, 'shot');
  perform private.push(v_users, v_title, v_body, '#/shot', 'shot');
end $$;

do $$ begin
  perform cron.unschedule('game-night-daily-shot') where exists (select 1 from cron.job where jobname = 'game-night-daily-shot');
  perform cron.schedule('game-night-daily-shot', '0 13 * * *', 'select private.notify_daily_shot()');
exception when others then raise notice 'The Daily Shot reminder is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- access ----------
revoke all on function private.daily_shot_stars(jsonb, int, jsonb), private.daily_shot_open(), private.daily_shots_add(date, jsonb),
  private.daily_shot_best(uuid, date), private.daily_shot_number(date), private.daily_shot_json(uuid), private.notify_daily_shot()
  from public, anon, authenticated;
revoke all on function public.daily_shot(), public.daily_shot_save(date, jsonb), public.daily_shot_board(date), public.daily_shot_remind(boolean)
  from public, anon;
grant execute on function public.daily_shot(), public.daily_shot_save(date, jsonb), public.daily_shot_board(date), public.daily_shot_remind(boolean)
  to authenticated;

-- ---------- the admin panel ----------
-- App control: one more switch, as in 0048.
create or replace function private.feature_names()
returns jsonb language sql immutable set search_path = '' as $$
  select '{"tournaments": "Tournaments", "clubs": "Clubs", "ranked": "Ranked", "quick": "Quick match", "open_rooms": "Open rooms",
    "chat": "Room chat", "store": "Store", "lucky": "Lucky dice", "boxes": "Lucky boxes", "calendar": "Monthly calendar", "invite": "Invite friends",
    "daily_shot": "Daily Shot"}'::jsonb
$$;

-- Economy > Rewards and prices: as in 0089, now with the two rewards of the Daily Shot.
create or replace function private.admin_settings_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('gameCoins', c.game_coins, 'winCoins', c.win_coins, 'dailyCoins', to_jsonb(c.daily_coins),
    'day7Gems', c.day7_gems, 'allChallengesGems', c.all_challenges_gems, 'giftCoins', c.gift_coins, 'giftHours', c.gift_hours,
    'dealOff', c.deal_off, 'rerollGems', c.reroll_gems, 'trainingCoins', to_jsonb(c.training_coins),
    'dailyShotCoins', c.daily_shot_coins, 'dailyShotWeekCoins', c.daily_shot_week_coins)
  from public.economy_config c limit 1;
$$;

create or replace function public.admin_economy_settings_save(p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_days int[]; v_train int[]; e jsonb;
begin
  perform private.admin_require('economy.edit');
  v_old := private.admin_settings_json();
  if p ? 'dailyCoins' then
    if jsonb_typeof(p -> 'dailyCoins') <> 'array' or jsonb_array_length(p -> 'dailyCoins') <> 7 then
      raise exception 'The daily calendar needs 7 days' using errcode = '22023';
    end if;
    v_days := '{}';
    for e in select * from jsonb_array_elements(p -> 'dailyCoins') loop
      v_days := v_days || private.admin_num(jsonb_build_object('v', e), 'v', 0, 100000, 'Each day''s coins');
    end loop;
  end if;
  if p ? 'trainingCoins' then
    if jsonb_typeof(p -> 'trainingCoins') <> 'array' or jsonb_array_length(p -> 'trainingCoins') <> 3 then
      raise exception 'Training has 3 stages' using errcode = '22023';
    end if;
    v_train := '{}';
    for e in select * from jsonb_array_elements(p -> 'trainingCoins') loop
      v_train := v_train || private.admin_num(jsonb_build_object('v', e), 'v', 0, 100000, 'Each stage''s coins');
    end loop;
  end if;
  update public.economy_config set
    game_coins = coalesce(private.admin_num(p, 'gameCoins', 0, 1000, 'Coins per game'), game_coins),
    win_coins = coalesce(private.admin_num(p, 'winCoins', 0, 1000, 'Extra coins for a win'), win_coins),
    daily_coins = coalesce(v_days, daily_coins),
    training_coins = coalesce(v_train, training_coins),
    day7_gems = coalesce(private.admin_num(p, 'day7Gems', 0, 1000, 'Day 7 gems'), day7_gems),
    all_challenges_gems = coalesce(private.admin_num(p, 'allChallengesGems', 0, 100, 'All-challenges gems'), all_challenges_gems),
    gift_coins = coalesce(private.admin_num(p, 'giftCoins', 0, 1000, 'Free gift coins'), gift_coins),
    gift_hours = coalesce(private.admin_num(p, 'giftHours', 1, 48, 'Hours between gifts'), gift_hours),
    deal_off = coalesce(private.admin_num(p, 'dealOff', 0, 90, 'Deal discount'), deal_off),
    reroll_gems = coalesce(private.admin_num(p, 'rerollGems', 0, 100, 'Re-roll gems'), reroll_gems),
    daily_shot_coins = coalesce(private.admin_num(p, 'dailyShotCoins', 0, 100000, 'Daily Shot coins'), daily_shot_coins),
    daily_shot_week_coins = coalesce(private.admin_num(p, 'dailyShotWeekCoins', 0, 100000, 'Daily Shot week bonus'), daily_shot_week_coins)
  where id;
  perform private.admin_econ_log('economy.settings', 'settings', 'Changed rewards', p_reason, v_old, private.admin_settings_json());
  return private.admin_settings_json();
end $$;
notify pgrst, 'reload schema';
