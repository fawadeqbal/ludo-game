-- 0013: Coins, daily reward and streaks, daily challenges, dice skins, board themes, profile frames and titles,
-- head-to-head records and quick rematch. Run this once in the Supabase SQL editor, after 0001-0012.
--
-- Coins are not real money. They are earned by playing and spent on looks:
--   * every game with 2 or more players pays 10 coins, and a win 15 more;
--   * the daily reward pays coins every day you claim it, with a bigger bonus on day 7 of a streak;
--   * each day has 3 challenges ("Hit 2 double sixes today") that pay XP and coins when done.
-- Everything is worked out here on the server, so nobody can give themselves coins, XP or an item.
-- "Today" is the date in Pakistan (Asia/Karachi). Change private.today() to use another time zone.

-- ---------- tables ----------
create table if not exists public.player_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  coins integer not null default 0 check (coins >= 0),
  bonus_xp integer not null default 0,          -- XP from the daily reward and challenges, on top of games
  streak integer not null default 0,            -- days in a row the daily reward was claimed
  best_streak integer not null default 0,
  last_claim date,
  owned text[] not null default '{}',           -- items bought with coins
  dice text not null default 'classic',
  theme text not null default 'classic',
  frame text not null default 'none',
  title text not null default 'none',
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_challenges (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  cid text not null,
  progress integer not null default 0,
  goal integer not null,
  done_at timestamptz,
  primary key (user_id, day, cid)
);

alter table public.player_progress enable row level security;
alter table public.daily_challenges enable row level security;
drop policy if exists "Players can see their own progress" on public.player_progress;
create policy "Players can see their own progress" on public.player_progress
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Players can see their own challenges" on public.daily_challenges;
create policy "Players can see their own challenges" on public.daily_challenges
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.player_progress, public.daily_challenges from anon;
revoke insert, update, delete, truncate on public.player_progress, public.daily_challenges from authenticated;

-- ---------- helpers ----------
create or replace function private.today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Karachi')::date;
$$;

create or replace function private.ensure_progress(p_user uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.player_progress (user_id) values (p_user) on conflict (user_id) do nothing;
$$;

-- Games and wins. "all" counts every game (this is what XP and levels have always used);
-- "vs" counts only games with 2 or more players (what badges use).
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
    from public.game_results r where p_user = any (r.player_ids)
  ) x;
$$;

-- XP: 20 for each game, 30 more for each win (as before), plus bonus XP. Every 100 XP is a level.
create or replace function private.xp_of(p_user uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select c.games * 20 + c.wins * 30 + coalesce((select bonus_xp from public.player_progress where user_id = p_user), 0)
  from private.game_counts(p_user) c;
$$;

-- The shop. kind: dice, theme, frame or title. price: coins to buy it (null = can't be bought).
-- lvl: unlocked free at this level (null = no). need: unlocked free by an achievement (null = no).
create or replace function private.shop_items()
returns table (id text, kind text, price int, lvl int, need text)
language sql immutable set search_path = '' as $$
  values
    ('classic',   'dice',  0,    null::int, null::text),
    ('ruby',      'dice',  150,  null, null),
    ('ocean',     'dice',  150,  null, null),
    ('marble',    'dice',  200,  null, null),
    ('midnight',  'dice',  250,  null, null),
    ('neon',      'dice',  300,  null, null),
    ('gold',      'dice',  600,  10,   null),
    ('classic',   'theme', 0,    null, null),
    ('emerald',   'theme', 100,  null, null),
    ('ocean',     'theme', 100,  null, null),
    ('midnight',  'theme', 200,  null, null),
    ('royal',     'theme', 250,  null, null),
    ('wood',      'theme', 300,  5,    null),
    ('none',      'frame', 0,    null, null),
    ('silver',    'frame', 150,  3,    null),
    ('neon',      'frame', 300,  null, null),
    ('gold',      'frame', 500,  10,   null),
    ('fire',      'frame', null, null, 'w10'),
    ('loyal',     'frame', null, null, 'loyal'),
    ('champion',  'frame', null, null, 'champ'),
    ('none',      'title', 0,    null, null),
    ('rookie',    'title', 0,    null, null),
    ('regular',   'title', null, null, 'g25'),
    ('veteran',   'title', null, null, 'g100'),
    ('winner',    'title', null, null, 'w10'),
    ('royalty',   'title', null, null, 'w50'),
    ('loyal',     'title', null, null, 'loyal'),
    ('finalist',  'title', null, null, 'final'),
    ('champion',  'title', null, null, 'champ'),
    ('roller',    'title', 400,  null, null);
$$;

-- Has the player earned this achievement?
create or replace function private.has_need(p_user uuid, p_need text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  if p_need is null then return false; end if;
  select * into c from private.game_counts(p_user);
  return case p_need
    when 'w10' then c.wins_vs >= 10
    when 'w50' then c.wins_vs >= 50
    when 'g25' then c.games_vs >= 25
    when 'g100' then c.games_vs >= 100
    when 'loyal' then coalesce((select best_streak from public.player_progress where user_id = p_user), 0) >= 7
    when 'champ' then exists (select 1 from public.tournaments t where t.champion_id = p_user and t.status = 'finished')
    when 'final' then exists (select 1 from public.tournaments t where t.status = 'finished' and t.champion_id = p_user)
                   or exists (select 1 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                              where tp.user_id = p_user and t.status = 'finished' and tp.out_round = t.rounds)
    else false end;
end;
$$;

create or replace function private.item_unlocked(p_user uuid, p_kind text, p_id text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare i record; v_owned text[];
begin
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then return false; end if;
  if i.price = 0 then return true; end if;
  select owned into v_owned from public.player_progress where user_id = p_user;
  if (p_kind || ':' || p_id) = any (coalesce(v_owned, '{}')) then return true; end if;
  if i.lvl is not null and 1 + private.xp_of(p_user) / 100 >= i.lvl then return true; end if;
  return private.has_need(p_user, i.need);
end;
$$;

-- Today's 3 challenges. The same 3 for everyone, and a new 3 each day.
create or replace function private.challenges_for(p_day date)
returns table (cid text, goal int, xp int, coins int)
language sql immutable set search_path = '' as $$
  select c.cid, c.goal, c.xp, c.coins from (values
    ('play3', 3, 40, 20), ('win2', 2, 60, 30), ('dsix2', 2, 50, 25), ('lastroll', 1, 80, 40),
    ('chain1', 1, 50, 25), ('score20', 1, 50, 25), ('ladders3', 3, 40, 20), ('snakewin', 1, 60, 30)
  ) c(cid, goal, xp, coins)
  order by md5(p_day::text || c.cid) limit 3;
$$;

-- How much one finished game moves one challenge for one player (x is the player's entry in g.players).
create or replace function private.challenge_step(p_cid text, g public.game_results, x jsonb)
returns integer language plpgsql stable set search_path = '' as $$
declare v_rk int := (x ->> 'rank')::int; v_rs jsonb := coalesce(x -> 'results', '[]'::jsonb); v_n int;
begin
  if p_cid = 'play3' then return 1; end if;
  if p_cid = 'win2' then return (v_rk = 1)::int; end if;
  if g.game = 'double_six' then
    if p_cid = 'dsix2' then   -- a double six (or a six with 1 die) anywhere in a roll, chains included
      select count(*) into v_n from jsonb_array_elements(v_rs) r, jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
      where not exists (select 1 from jsonb_array_elements_text(t) v where v::int <> 6);
      return v_n;
    end if;
    if p_cid = 'chain1' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r
      where jsonb_array_length(coalesce(r -> 'rolls', '[]'::jsonb)) >= 2 and not coalesce((r ->> 'cancelled')::boolean, false);
      return v_n;
    end if;
    if p_cid = 'score20' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r
      where coalesce((r ->> 'value')::int, 0) >= 20 and not coalesce((r ->> 'cancelled')::boolean, false);
      return least(v_n, 1);
    end if;
    if p_cid = 'lastroll' then  -- won a chase on the very last of your rolls (not the player who set the target)
      if v_rk <> 1 or (x ->> 'seat')::int = (select min((e ->> 'seat')::int) from jsonb_array_elements(g.players) e) then return 0; end if;
      select count(*) into v_n from jsonb_array_elements(v_rs) r where not r ? 'so';
      return (v_n = coalesce((g.rules ->> 'results')::int, 0) and not exists (select 1 from jsonb_array_elements(v_rs) r where r ? 'so'))::int;
    end if;
  end if;
  if g.game = 'snakes' then
    if p_cid = 'ladders3' then
      select count(*) into v_n from jsonb_array_elements(v_rs) r where r ->> 'via' = 'ladder';
      return v_n;
    end if;
    if p_cid = 'snakewin' then return (v_rk = 1)::int; end if;
  end if;
  return 0;
end;
$$;

-- Every saved game with 2 or more players pays coins and moves today's challenges.
create or replace function private.reward_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_uid uuid; c record; v_step int; v_prog int; v_done timestamptz; v_day date;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  v_day := (new.finished_at at time zone 'Asia/Karachi')::date;
  for x in select * from jsonb_array_elements(new.players) loop
    v_uid := (x ->> 'user_id')::uuid;
    perform private.ensure_progress(v_uid);
    update public.player_progress
    set coins = coins + 10 + case when (x ->> 'rank')::int = 1 then 15 else 0 end, updated_at = now()
    where user_id = v_uid;
    for c in select * from private.challenges_for(v_day) loop
      v_step := private.challenge_step(c.cid, new, x);
      if v_step > 0 then
        insert into public.daily_challenges as d (user_id, day, cid, progress, goal)
        values (v_uid, v_day, c.cid, least(v_step, c.goal), c.goal)
        on conflict (user_id, day, cid) do update set progress = least(d.goal, d.progress + v_step)
        returning progress, done_at into v_prog, v_done;
        if v_prog >= c.goal and v_done is null then
          update public.daily_challenges set done_at = now() where user_id = v_uid and day = v_day and cid = c.cid;
          update public.player_progress set bonus_xp = bonus_xp + c.xp, coins = coins + c.coins, updated_at = now()
          where user_id = v_uid;
        end if;
      end if;
    end loop;
  end loop;
  return new;
end;
$$;

drop trigger if exists game_results_reward on public.game_results;
create trigger game_results_reward after insert on public.game_results
  for each row execute function private.reward_game();

-- ---------- what the app calls ----------
-- Everything the menu, the daily reward, challenges and the locker need, in one call.
create or replace function public.my_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_xp int; v_today date := private.today();
  v_streak int; v_next int; c record; v_ch jsonb; v_unl jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid;
  v_xp := private.xp_of(v_uid);
  -- A streak survives only if yesterday (or today) was claimed.
  v_streak := case when p.last_claim >= v_today - 1 then p.streak else 0 end;
  v_next := case when p.last_claim = v_today then null else (v_streak % 7) + 1 end;
  select coalesce(jsonb_agg(jsonb_build_object('id', c2.cid, 'goal', c2.goal, 'xp', c2.xp, 'coins', c2.coins,
      'progress', coalesce(d.progress, 0), 'done', d.done_at is not null)), '[]'::jsonb)
    into v_ch
  from private.challenges_for(v_today) c2
  left join public.daily_challenges d on d.user_id = v_uid and d.day = v_today and d.cid = c2.cid;
  select coalesce(jsonb_agg(s.kind || ':' || s.id), '[]'::jsonb) into v_unl
  from private.shop_items() s where private.item_unlocked(v_uid, s.kind, s.id);
  return jsonb_build_object('coins', p.coins, 'xp', v_xp, 'level', 1 + v_xp / 100, 'into', v_xp % 100,
    'streak', v_streak, 'best_streak', p.best_streak, 'claimed_today', p.last_claim = v_today, 'next_day', v_next,
    'challenges', v_ch, 'unlocked', v_unl,
    'equipped', jsonb_build_object('dice', p.dice, 'theme', p.theme, 'frame', p.frame, 'title', p.title),
    'today', v_today);
end;
$$;

-- The daily reward. Day 1 to 6 pay a few more coins each day, day 7 pays a big bonus, then it starts again.
create or replace function public.claim_daily()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.player_progress; v_today date := private.today();
  v_streak int; v_day int; v_coins int; v_xp int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  select * into p from public.player_progress where user_id = v_uid for update;
  if p.last_claim = v_today then raise exception 'You already claimed today''s reward. Come back tomorrow!'; end if;
  v_streak := case when p.last_claim = v_today - 1 then p.streak + 1 else 1 end;
  v_day := ((v_streak - 1) % 7) + 1;
  v_coins := (array[20, 25, 30, 35, 40, 50, 150])[v_day];
  v_xp := case when v_day = 7 then 100 else 10 end;
  update public.player_progress
  set coins = coins + v_coins, bonus_xp = bonus_xp + v_xp, streak = v_streak, best_streak = greatest(best_streak, v_streak),
      last_claim = v_today, updated_at = now()
  where user_id = v_uid;
  return jsonb_build_object('day', v_day, 'coins', v_coins, 'xp', v_xp, 'streak', v_streak);
end;
$$;

-- Buy an item with coins.
create or replace function public.shop_buy(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); i record; v_coins int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into i from private.shop_items() s where s.kind = p_kind and s.id = p_id;
  if not found then raise exception 'That item isn''t in the shop'; end if;
  if i.price is null then raise exception 'This one can''t be bought. Earn it instead!'; end if;
  perform private.ensure_progress(v_uid);
  if private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You already have this'; end if;
  select coins into v_coins from public.player_progress where user_id = v_uid for update;
  if v_coins < i.price then raise exception 'You need % more coins', i.price - v_coins; end if;
  update public.player_progress set coins = coins - i.price, owned = array_append(owned, p_kind || ':' || p_id), updated_at = now()
  where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Use an item you have (dice skin, board theme, frame or title).
create or replace function public.shop_equip(p_kind text, p_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('dice', 'theme', 'frame', 'title') then raise exception 'Unknown item'; end if;
  perform private.ensure_progress(v_uid);
  if not private.item_unlocked(v_uid, p_kind, p_id) then raise exception 'You haven''t unlocked this yet'; end if;
  update public.player_progress set
    dice = case when p_kind = 'dice' then p_id else dice end,
    theme = case when p_kind = 'theme' then p_id else theme end,
    frame = case when p_kind = 'frame' then p_id else frame end,
    title = case when p_kind = 'title' then p_id else title end,
    updated_at = now()
  where user_id = v_uid;
  return public.my_progress();
end;
$$;

-- Frames, titles and dice skins of other players, to show next to their names and when they roll.
create or replace function public.profile_cosmetics(p_ids uuid[])
returns table (user_id uuid, frame text, title text, dice text, champs int, level int)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.frame, p.title, p.dice,
    (select count(*)::int from public.tournaments t where t.champion_id = p.user_id and t.status = 'finished'),
    1 + private.xp_of(p.user_id) / 100
  from public.player_progress p
  where (select auth.uid()) is not null and p.user_id = any (p_ids[1:300]);
$$;

-- You against another player: games you both played (2 or more players), and who finished ahead.
create or replace function public.head_to_head(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with g as (
    select (select (e ->> 'rank')::int from jsonb_array_elements(r.players) e where e ->> 'user_id' = (select auth.uid())::text limit 1) as mine,
           (select (e ->> 'rank')::int from jsonb_array_elements(r.players) e where e ->> 'user_id' = p_user::text limit 1) as theirs
    from public.game_results r
    where (select auth.uid()) is not null and (select auth.uid()) <> p_user
      and (select auth.uid()) = any (r.player_ids) and p_user = any (r.player_ids) and jsonb_array_length(r.players) >= 2
  )
  select jsonb_build_object('games', count(*), 'me', count(*) filter (where mine < theirs),
    'them', count(*) filter (where theirs < mine), 'level', count(*) filter (where mine = theirs)) from g;
$$;

-- Quick rematch. In a casual room, after a game: the host's tap starts the next game straight away.
-- Anyone else's tap asks for one; it starts by itself once every player in the room has asked.
create or replace function public.room_rematch(p_room uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; v_name text; v_want jsonb;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.match_id is not null then raise exception 'Tournament matches can''t be replayed'; end if;
  select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if r.status <> 'finished' then raise exception 'The game isn''t finished yet'; end if;
  v_want := coalesce(r.state -> 'rematch', '[]'::jsonb);
  if not v_want ? v_uid::text then
    v_want := v_want || jsonb_build_array(v_uid::text);
    insert into public.room_events (room_id, user_id, round, kind, data)
    values (p_room, v_uid, r.round, 'rematch', jsonb_build_object('name', v_name));
  end if;
  if r.host_id <> v_uid and exists (select 1 from public.room_players where room_id = p_room and not v_want ? user_id::text) then
    update public.game_rooms set state = jsonb_build_object('rematch', v_want), updated_at = now() where id = p_room;
    return 'asked';
  end if;
  update public.room_players set score = 0, state = '{}'::jsonb where room_id = p_room;
  update public.game_rooms
  set status = 'playing', round = r.round + 1, state = '{}'::jsonb, updated_at = now(),
      turn_seat = (select min(seat) from public.room_players where room_id = p_room)
  where id = p_room;
  insert into public.room_events (room_id, round, kind) values (p_room, r.round + 1, 'start');
  return 'started';
end;
$$;

-- ---------- privileges ----------
revoke all on function private.today(), private.ensure_progress(uuid), private.game_counts(uuid), private.xp_of(uuid),
  private.shop_items(), private.has_need(uuid, text), private.item_unlocked(uuid, text, text), private.challenges_for(date),
  private.challenge_step(text, public.game_results, jsonb), private.reward_game() from public, anon, authenticated;
revoke all on function public.my_progress(), public.claim_daily(), public.shop_buy(text, text), public.shop_equip(text, text),
  public.profile_cosmetics(uuid[]), public.head_to_head(uuid), public.room_rematch(uuid) from public, anon;
grant execute on function public.my_progress(), public.claim_daily(), public.shop_buy(text, text), public.shop_equip(text, text),
  public.profile_cosmetics(uuid[]), public.head_to_head(uuid), public.room_rematch(uuid) to authenticated;
