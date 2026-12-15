-- 0030: Invite friends (referrals) and lucky boxes. Run this once in the Supabase SQL editor, after 0001-0029.
-- Safe to run twice.
--
-- * Referrals: every player's friend code is also their invite code. A new player (first 14 days, not a guest)
--   enters it once, by opening an invite link or typing it. Both players are made friends, and both get
--   rewards in three steps: when the new player joins, after their 3rd game and when they reach level 5.
--   Rewards land in the stash. Inviting more friends who play their 3 games unlocks referral milestones
--   (on the Activities screen). One player can bring in up to 100 friends.
-- * Lucky boxes: three kinds (Lucky, Golden, Diamond) kept in the inventory as items. Opening one picks a
--   prize here on the server from a table anyone can see (coins, gems, items or a look you don't own yet).
--   Boxes come from referrals, activities and milestones, and the shop sells them for gems or coins.
--
-- Coins and gems are play money. Nothing here costs real money.

-- ---------- referrals ----------
create table if not exists public.referrals (
  invitee_id uuid primary key references auth.users(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  played_at timestamptz,   -- the new player finished their 3rd game
  level_at timestamptz,    -- the new player reached level 5
  check (invitee_id <> inviter_id)
);
create index if not exists referrals_inviter_idx on public.referrals (inviter_id, at desc);
alter table public.referrals enable row level security;
drop policy if exists "players see their referrals" on public.referrals;
create policy "players see their referrals" on public.referrals for select to authenticated
  using (inviter_id = (select auth.uid()) or invitee_id = (select auth.uid()));
revoke insert, update, delete, truncate on public.referrals from authenticated;
revoke all on public.referrals from anon;

-- What each step pays. inviter_*: the player who shared the code. invitee_*: the new player.
create or replace function private.referral_steps()
returns table (step text, sort int, title text, inviter_coins int, inviter_gems int, inviter_box text,
  invitee_coins int, invitee_gems int, invitee_box text)
language sql immutable set search_path = '' as $$
  values
    ('join',  1, 'Joins with your code', 200,  0,  'box_lucky', 500, 10, 'box_lucky'),
    ('play',  2, 'Plays 3 games',        500,  10, 'box_gold',  300, 5,  null::text),
    ('level', 3, 'Reaches level 5',      1000, 25, 'box_gold',  500, 10, 'box_gold');
$$;

-- Puts one step's rewards in both players' stashes.
create or replace function private.referral_pay(p_inviter uuid, p_invitee uuid, p_step text)
returns void language plpgsql security definer set search_path = '' as $$
declare s record; v_ic text; v_nc text;
begin
  select * into s from private.referral_steps() x where x.step = p_step;
  if not found then return; end if;
  select friend_code into v_ic from public.profiles where user_id = p_inviter;
  select friend_code into v_nc from public.profiles where user_id = p_invitee;
  -- The source names the other player's code, so the stash can say who the reward is for.
  perform private.to_stash(p_inviter, 'referral:' || p_step || ':' || coalesce(v_nc, ''), s.inviter_coins, s.inviter_gems,
    s.inviter_box, case when s.inviter_box is null then 0 else 1 end);
  perform private.to_stash(p_invitee, 'invited:' || p_step || ':' || coalesce(v_ic, ''), s.invitee_coins, s.invitee_gems,
    s.invitee_box, case when s.invitee_box is null then 0 else 1 end);
end;
$$;

-- Moves a new player's referral on when they've done the next thing. Safe to call any time.
create or replace function private.referral_check(p_invitee uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.referrals;
begin
  select * into r from public.referrals where invitee_id = p_invitee for update;
  if not found or (r.played_at is not null and r.level_at is not null) then return; end if;
  if r.played_at is null and private.activity_metric(p_invitee, 'games', '-infinity'::timestamptz) >= 3 then
    update public.referrals set played_at = now() where invitee_id = p_invitee;
    perform private.referral_pay(r.inviter_id, p_invitee, 'play');
  end if;
  if r.level_at is null and 1 + private.xp_of(p_invitee) / 100 >= 5 then
    update public.referrals set level_at = now() where invitee_id = p_invitee;
    perform private.referral_pay(r.inviter_id, p_invitee, 'level');
  end if;
end;
$$;

-- After every saved game, check the players who were invited.
create or replace function private.referral_game()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if jsonb_array_length(new.players) < 2 then return new; end if;
  for v in select r.invitee_id from public.referrals r
           where r.invitee_id = any (new.player_ids) and (r.played_at is null or r.level_at is null) loop
    perform private.referral_check(v);
  end loop;
  return new;
end;
$$;
drop trigger if exists referral_game on public.game_results;
create trigger referral_game after insert on public.game_results for each row execute function private.referral_game();

-- Use an invite code. Once per player, in their first 14 days, not as a guest.
create or replace function public.referral_redeem(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_inv uuid; v_made timestamptz; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if private.is_guest(v_uid) then raise exception 'Save your progress first, then your invite gift is waiting'; end if;
  if exists (select 1 from public.referrals where invitee_id = v_uid) then raise exception 'You''ve already used an invite code'; end if;
  select user_id into v_inv from public.profiles where friend_code = v_code;
  if not found then raise exception 'No player has the invite code %', v_code; end if;
  if v_inv = v_uid then raise exception 'That''s your own code. Share it with friends instead'; end if;
  if private.is_guest(v_inv) then raise exception 'That player is a guest, so their code can''t be used yet'; end if;
  select created_at into v_made from auth.users where id = v_uid;
  if v_made < now() - interval '14 days' then raise exception 'Invite codes are for new players, in their first 14 days'; end if;
  if exists (select 1 from public.referrals where invitee_id = v_inv and inviter_id = v_uid) then
    raise exception 'You invited this player, so they can''t invite you back';
  end if;
  if (select count(*) from public.referrals where inviter_id = v_inv) >= 100 then raise exception 'That code has brought in 100 friends already'; end if;

  insert into public.referrals (invitee_id, inviter_id) values (v_uid, v_inv) on conflict (invitee_id) do nothing;
  if not found then raise exception 'You''ve already used an invite code'; end if;

  -- Make them friends.
  update public.friendships set status = 'accepted', responded_at = coalesce(responded_at, now())
  where least(requester_id, addressee_id) = least(v_uid, v_inv) and greatest(requester_id, addressee_id) = greatest(v_uid, v_inv);
  if not found then
    insert into public.friendships (requester_id, addressee_id, status, responded_at) values (v_inv, v_uid, 'accepted', now());
  end if;

  perform private.referral_pay(v_inv, v_uid, 'join');
  perform private.referral_check(v_uid);
  return public.referral_info();
end;
$$;

-- The Invite friends screen: your code, the reward steps, who you've brought in and whether you can still use a code.
create or replace function public.referral_info()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_made timestamptz; v uuid; v_by jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  -- Catch up anyone whose progress moved without a game (a level from challenges, say).
  perform private.referral_check(v_uid);
  for v in select invitee_id from public.referrals where inviter_id = v_uid and (played_at is null or level_at is null) limit 100 loop
    perform private.referral_check(v);
  end loop;
  select created_at into v_made from auth.users where id = v_uid;
  select jsonb_build_object('user_id', r.inviter_id, 'name', p.name, 'code', p.friend_code, 'at', r.at, 'played', r.played_at is not null, 'leveled', r.level_at is not null)
    into v_by from public.referrals r join public.profiles p on p.user_id = r.inviter_id where r.invitee_id = v_uid;
  return jsonb_build_object(
    'code', (select friend_code from public.profiles where user_id = v_uid),
    'guest', private.is_guest(v_uid),
    'invited_by', v_by,
    'can_redeem', v_by is null and not private.is_guest(v_uid) and v_made >= now() - interval '14 days',
    'redeem_until', v_made + interval '14 days',
    'steps', (select jsonb_agg(to_jsonb(s) order by s.sort) from private.referral_steps() s),
    'friends', coalesce((select jsonb_agg(jsonb_build_object('user_id', r.invitee_id, 'name', p.name, 'at', r.at,
        'games', least(3, private.activity_metric(r.invitee_id, 'games', '-infinity'::timestamptz)),
        'level', 1 + private.xp_of(r.invitee_id) / 100,
        'played', r.played_at is not null, 'leveled', r.level_at is not null) order by r.at desc)
      from public.referrals r join public.profiles p on p.user_id = r.invitee_id where r.inviter_id = v_uid), '[]'::jsonb),
    'joined', (select count(*) from public.referrals where inviter_id = v_uid),
    'qualified', (select count(*) from public.referrals where inviter_id = v_uid and played_at is not null),
    'max', 100);
end;
$$;

-- ---------- activities: referral milestones, and boxes as rewards ----------
-- Same as 0029, plus 'referrals': friends you invited who have played their 3 games.
create or replace function private.activity_metric(p_user uuid, p_metric text, p_from timestamptz)
returns int language plpgsql stable security definer set search_path = '' as $$
declare v bigint := 0;
begin
  if p_metric in ('games', 'wins', 'snakes', 'carrom', 'dice', 'dsix') then
    select case p_metric
        when 'games' then count(*)
        when 'wins' then count(*) filter (where (x ->> 'rank')::int = 1 and not coalesce((x ->> 'forfeit')::boolean, false))
        when 'snakes' then count(*) filter (where g.game = 'snakes')
        when 'carrom' then count(*) filter (where g.game = 'carrom')
        when 'dice' then count(*) filter (where g.game = 'double_six')
        else coalesce(sum(case when g.game = 'double_six' then (
          select count(*) from jsonb_array_elements(coalesce(x -> 'results', '[]'::jsonb)) r,
            jsonb_array_elements(coalesce(r -> 'rolls', '[]'::jsonb)) t
          where jsonb_typeof(t) = 'array' and jsonb_array_length(t) = 2 and t = '[6, 6]'::jsonb) else 0 end), 0) end
    into v
    from public.game_results g, jsonb_array_elements(g.players) x
    where g.player_ids @> array[p_user] and jsonb_array_length(g.players) >= 2 and g.finished_at >= p_from
      and (x ->> 'user_id')::uuid = p_user;
  elsif p_metric = 'stakes' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'stake:%';
  elsif p_metric = 'pots' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why like 'pot:%';
  elsif p_metric = 'daily' then
    select count(*) into v from public.wallet_log where user_id = p_user and at >= p_from and why = 'daily';
  elsif p_metric = 'lucky' then
    select count(*) into v from public.lucky_plays where user_id = p_user and created_at >= p_from;
  elsif p_metric = 'level' then
    v := 1 + private.xp_of(p_user) / 100;
  elsif p_metric = 'friends' then
    select count(*) into v from public.friendships where status = 'accepted' and (requester_id = p_user or addressee_id = p_user);
  elsif p_metric = 'titles' then
    select count(*) into v from public.tournaments where champion_id = p_user and status = 'finished';
  elsif p_metric = 'streak' then
    select coalesce(best_streak, 0) into v from public.player_progress where user_id = p_user;
  elsif p_metric = 'referrals' then
    select count(*) into v from public.referrals where inviter_id = p_user and played_at is not null;
  end if;
  return least(coalesce(v, 0), 2000000000)::int;
end;
$$;

insert into public.activity_defs (id, kind, metric, goal, tier, title, icon, coins, gems, item, qty, sort) values
  ('m_refer_1', 'milestone', 'referrals', 1,  1, 'Bring in a friend',   '💌', 300,  5,   'box_lucky',   1, 5),
  ('m_refer_2', 'milestone', 'referrals', 3,  2, 'Bring in 3 friends',  '💌', 800,  15,  'box_gold',    1, 5),
  ('m_refer_3', 'milestone', 'referrals', 5,  3, 'Bring in 5 friends',  '💌', 1500, 30,  'box_gold',    2, 5),
  ('m_refer_4', 'milestone', 'referrals', 10, 4, 'Bring in 10 friends', '💌', 3000, 60,  'box_diamond', 1, 5),
  ('m_refer_5', 'milestone', 'referrals', 25, 5, 'Bring in 25 friends', '💌', 8000, 150, 'box_diamond', 3, 5),
  ('w_play15',  'weekly',    'games',     15, 1, 'Play 15 games',       '🎲', 150,  3,   'box_lucky',   1, 10),
  ('m_games_2', 'milestone', 'games',     50, 2, 'Play 50 games',       '🎲', 300,  5,   'box_gold',    1, 10),
  ('m_wins_2',  'milestone', 'wins',      25, 2, 'Win 25 games',        '🏆', 300,  5,   'box_gold',    1, 20)
on conflict (id) do update set kind = excluded.kind, metric = excluded.metric, goal = excluded.goal, tier = excluded.tier,
  title = excluded.title, icon = excluded.icon, coins = excluded.coins, gems = excluded.gems, item = excluded.item,
  qty = excluded.qty, sort = excluded.sort;

-- ---------- lucky boxes ----------
-- What can come out of each box, and how often (weight out of the box's total). 'look' is a dice, board,
-- frame, title, sound or sticker pack you don't own yet; if you own them all you get look_coins instead.
create or replace function private.box_loot(p_box text)
returns table (prize text, weight int, coins int, gems int, item text, qty int)
language sql immutable set search_path = '' as $$
  select l.prize, l.weight, l.coins, l.gems, l.item, l.qty from (values
    ('box_lucky',   'coins_s', 40, 100,  0,  null::text,     0),
    ('box_lucky',   'coins_m', 25, 250,  0,  null,           0),
    ('box_lucky',   'gems',    12, 0,    3,  null,           0),
    ('box_lucky',   'reroll',  10, 0,    0,  'dice_reroll',  1),
    ('box_lucky',   'boost',   6,  0,    0,  'boost',        1),
    ('box_lucky',   'freeze',  4,  0,    0,  'freeze',       1),
    ('box_lucky',   'look',    3,  300,  0,  null,           0),
    ('box_gold',    'coins_s', 35, 400,  0,  null,           0),
    ('box_gold',    'coins_m', 20, 800,  0,  null,           0),
    ('box_gold',    'gems',    15, 0,    10, null,           0),
    ('box_gold',    'gems_l',  2,  0,    25, null,           0),
    ('box_gold',    'reroll',  12, 0,    0,  'dice_reroll',  3),
    ('box_gold',    'boost',   8,  0,    0,  'boost',        2),
    ('box_gold',    'look',    8,  1000, 0,  null,           0),
    ('box_diamond', 'coins_s', 30, 1500, 0,  null,           0),
    ('box_diamond', 'coins_m', 15, 3000, 0,  null,           0),
    ('box_diamond', 'gems',    20, 0,    30, null,           0),
    ('box_diamond', 'gems_l',  8,  0,    60, null,           0),
    ('box_diamond', 'reroll',  12, 0,    0,  'dice_reroll',  5),
    ('box_diamond', 'look',    15, 3000, 0,  null,           0)
  ) l(box, prize, weight, coins, gems, item, qty)
  where l.box = p_box;
$$;

create table if not exists public.box_opens (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  box text not null,
  prize jsonb not null,
  at timestamptz not null default now()
);
create index if not exists box_opens_user_idx on public.box_opens (user_id, id desc);
alter table public.box_opens enable row level security;
drop policy if exists "players see their box opens" on public.box_opens;
create policy "players see their box opens" on public.box_opens for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete, truncate on public.box_opens from authenticated;
revoke all on public.box_opens from anon;

-- The odds, for the box screen. Every box shows exactly what it can give.
create or replace function public.box_odds()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(b, (select jsonb_agg(jsonb_build_object('prize', z.prize, 'pct', round(z.weight * 100.0 / z.total, 1),
      'coins', case when z.prize = 'look' then 0 else z.coins end, 'gems', z.gems, 'item', z.item, 'qty', z.qty) order by z.weight desc)
    from (select l.*, sum(l.weight) over () as total from private.box_loot(b) l) z))
  from unnest(array['box_lucky', 'box_gold', 'box_diamond']) b;
$$;

-- Open one box. The prize is picked here and paid straight away.
create or replace function public.box_open(p_box text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l record; v_look record; v_have int; v_prize jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_box not in ('box_lucky', 'box_gold', 'box_diamond') then raise exception 'That isn''t a box'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;   -- one box at a time
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = p_box and qty > 0;
  if not found then raise exception 'You don''t have one of these'; end if;

  -- Weighted pick: the smallest -ln(random) / weight wins.
  select * into l from private.box_loot(p_box) x order by -ln(1 - random()) / x.weight limit 1;

  if l.prize = 'look' then
    select s.kind, s.id into v_look from private.shop_items() s
    where (s.price > 0 or s.need = 'gems') and (p_box <> 'box_lucky' or (s.price between 1 and 300))
      and not private.item_unlocked(v_uid, s.kind, s.id)
    order by (p_box = 'box_diamond' and coalesce(s.need, '') = 'gems') desc, random() limit 1;
    if found then
      update public.player_progress set owned = array_append(coalesce(owned, '{}'), v_look.kind || ':' || v_look.id) where user_id = v_uid;
      v_prize := jsonb_build_object('prize', 'look', 'kind', v_look.kind, 'id', v_look.id);
    else
      v_prize := jsonb_build_object('prize', 'coins', 'coins', l.coins, 'note', 'You own every look, so you get coins');
    end if;
  elsif l.item is not null then
    select coalesce((select qty from public.player_items where user_id = v_uid and item = l.item), 0) into v_have;
    if v_have + l.qty > 20 then
      v_prize := jsonb_build_object('prize', 'coins', 'coins', 200 * l.qty, 'note', 'Your bag of these is full, so you get coins');
    else
      perform private.give_item(v_uid, l.item, l.qty);
      v_prize := jsonb_build_object('prize', l.prize, 'item', l.item, 'qty', l.qty);
    end if;
  else
    v_prize := jsonb_build_object('prize', l.prize, 'coins', l.coins, 'gems', l.gems);
  end if;
  if coalesce((v_prize ->> 'coins')::int, 0) > 0 or coalesce((v_prize ->> 'gems')::int, 0) > 0 then
    perform private.pay(v_uid, coalesce((v_prize ->> 'coins')::int, 0), coalesce((v_prize ->> 'gems')::int, 0), 'box:' || p_box);
  end if;
  insert into public.box_opens (user_id, box, prize) values (v_uid, p_box, v_prize);
  delete from public.box_opens where user_id = v_uid and id < (select min(id) from (select id from public.box_opens where user_id = v_uid order by id desc limit 50) z);
  return jsonb_build_object('box', p_box, 'prize', v_prize, 'progress', public.my_progress());
end;
$$;

-- ---------- the shop: boxes ----------
-- Same as 0029, plus boxes.
create or replace function private.store_offers()
returns table (id text, sect text, title text, icon text, cost_coins int, cost_gems int, coins int, gems int,
  item text, qty int, items jsonb, per_day int, once boolean, tag text, sort int)
language sql immutable set search_path = '' as $$
  values
    ('coins_s',  'coins',   'Pile of coins',    '🪙', 0,    10,  300,  0,  null::text, 0, null::jsonb, null::int, false, null::text, 10),
    ('coins_m',  'coins',   'Bag of coins',     '💰', 0,    30,  1000, 0,  null, 0, null, null, false, 'Popular', 20),
    ('coins_l',  'coins',   'Chest of coins',   '🧰', 0,    100, 3600, 0,  null, 0, null, null, false, 'Best value', 30),
    ('gems_s',   'gems',    'Handful of gems',  '💎', 600,  0,   0,    5,  null, 0, null, 3,    false, null, 10),
    ('gems_m',   'gems',    'Pouch of gems',    '💎', 1100, 0,   0,    10, null, 0, null, 2,    false, 'Popular', 20),
    ('gems_l',   'gems',    'Crate of gems',    '💎', 2800, 0,   0,    30, null, 0, null, 1,    false, 'Best value', 30),
    ('box_lc',   'boxes',   'Lucky box',        '🎁', 500,  0,   0,    0,  'box_lucky', 1, null, 2, false, '2 a day', 5),
    ('box_l1',   'boxes',   'Lucky box',        '🎁', 0,    15,  0,    0,  'box_lucky', 1, null, null, false, null, 10),
    ('box_l5',   'boxes',   '5 Lucky boxes',    '🎁', 0,    60,  0,    0,  'box_lucky', 5, null, null, false, 'Save 20%', 20),
    ('box_g1',   'boxes',   'Golden box',       '🎁', 0,    40,  0,    0,  'box_gold', 1, null, null, false, null, 30),
    ('box_d1',   'boxes',   'Diamond box',      '🎁', 0,    100, 0,    0,  'box_diamond', 1, null, null, false, 'Rare looks', 40),
    ('reroll_1', 'items',   'Dice re-roll',     '🎲', 0,    5,   0,    0,  'dice_reroll', 1, null, null, false, null, 10),
    ('reroll_5', 'items',   '5 dice re-rolls',  '🎲', 0,    20,  0,    0,  'dice_reroll', 5, null, null, false, 'Save 20%', 20),
    ('boost_1',  'items',   'Coin boost',       '🚀', 150,  0,   0,    0,  'boost', 1, null, null, false, null, 30),
    ('swap_1',   'items',   'Challenge swap',   '🔄', 100,  0,   0,    0,  'reroll', 1, null, null, false, null, 40),
    ('freeze_1', 'items',   'Streak freeze',    '🧊', 0,    10,  0,    0,  'freeze', 1, null, null, false, null, 50),
    ('starter',  'bundles', 'Starter pack',     '🎁', 0,    20,  1500, 0,  null, 0, '{"dice_reroll": 3, "boost": 1, "box_gold": 1}'::jsonb, null, true, 'One time only', 10),
    ('pro',      'bundles', 'Pro pack',         '👑', 0,    60,  4000, 0,  null, 0, '{"dice_reroll": 5, "boost": 2, "freeze": 1, "box_lucky": 2}'::jsonb, 1, false, 'Once a day', 20);
$$;

-- ---------- who can call what ----------
revoke all on function private.referral_steps(), private.referral_pay(uuid, uuid, text), private.referral_check(uuid), private.referral_game(),
  private.box_loot(text) from public, anon, authenticated;
revoke all on function public.referral_redeem(text), public.referral_info(), public.box_odds(), public.box_open(text) from public, anon;
grant execute on function public.referral_redeem(text), public.referral_info(), public.box_odds(), public.box_open(text) to authenticated;
grant select on public.referrals, public.box_opens to authenticated;
