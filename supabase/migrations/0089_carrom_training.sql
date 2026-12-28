-- 0089: carrom training. Short challenges in stages, up to three stars for each, and a coin prize for finishing a stage.
-- Run this once in the Supabase SQL Editor, after 0088. Safe to run twice.
--
-- Additive: three new tables, one new column in economy_config, two new functions for the app, and the prizes among the
-- admin panel's rewards. The app the players have now doesn't call any of it.
--
-- The phone plays the challenges, also without internet, and sends the shots that solved one. Coins hang on them, so the
-- server doesn't take the phone's word: private.carrom_run plays every shot again with the game's own physics (js/games/carrom.js,
-- and carrom_physics.dart in the app). It only adds, multiplies and takes square roots of the same 64-bit numbers, so it
-- ends up with exactly the same board. A stage's prize is paid once for each player, however often it is played.

-- ---------- the challenges ----------
create table if not exists public.training_challenges (
  id text primary key,
  game text not null default 'carrom' check (game = 'carrom'),
  stage smallint not null check (stage between 1 and 3),
  place smallint not null check (place between 1 and 50),
  pieces jsonb not null,               -- [[piece, x, y], ...] as in game_rooms.state; every white one has to go in
  par smallint not null check (par between 1 and 20),    -- this many shots or fewer: three stars
  unique (game, stage, place)
);
-- The same ones as carrom_lessons.dart in the app, which a test there holds against this list.
insert into public.training_challenges (id, stage, place, pieces, par) values
  ('carrom-1-01', 1, 1, '[[1,57,128]]', 1),
  ('carrom-1-02', 1, 2, '[[1,943,128],[2,690,620]]', 1),
  ('carrom-1-03', 1, 3, '[[1,686,528]]', 1),
  ('carrom-1-04', 1, 4, '[[1,901,145]]', 1),
  ('carrom-1-05', 1, 5, '[[1,820,45]]', 1),
  ('carrom-1-06', 1, 6, '[[1,860,360]]', 1),
  ('carrom-1-07', 1, 7, '[[1,300,330]]', 1),
  ('carrom-1-08', 1, 8, '[[1,150,190],[2,205,120]]', 1),
  ('carrom-1-09', 1, 9, '[[1,923,105],[3,240,330]]', 2),
  ('carrom-1-10', 1, 10, '[[1,77,105],[3,840,300],[5,560,420],[2,500,330]]', 3)
on conflict (id) do update set stage = excluded.stage, place = excluded.place, pieces = excluded.pieces, par = excluded.par;

-- ---------- what each player has ----------
create table if not exists public.training_stars (
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_id text not null references public.training_challenges(id) on delete cascade,
  stars smallint not null check (stars between 1 and 3),
  at timestamptz not null default now(),
  primary key (user_id, challenge_id)
);
create table if not exists public.training_prizes (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null,
  stage smallint not null,
  coins integer not null,
  at timestamptz not null default now(),
  primary key (user_id, game, stage)
);

do $$ declare t text; begin
  foreach t in array array['training_challenges', 'training_stars', 'training_prizes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Coins for finishing each of the three stages.
alter table public.economy_config
  add column if not exists training_coins integer[] not null default array[100, 200, 300]
    check (cardinality(training_coins) = 3 and 0 <= all (training_coins) and 100000 >= all (training_coins));

-- ---------- one shot, played out ----------
-- The same steps in the same order as simulate() in js/games/carrom.js. Number 1 is the striker, the pieces follow.
create or replace function private.carrom_run(p_pieces jsonb, p_x float8, p_y float8, p_vx float8, p_vy float8,
  out board jsonb, out pocketed int[], out striker_in boolean, out first_hit int, out banked boolean)
language plpgsql immutable set search_path = '' as $$
declare
  c_dt constant float8 := 1::float8 / 240;
  c_wall constant float8 := 0.72; c_bounce constant float8 := 1::float8 + 0.92::float8;
  c_light constant float8 := 1::float8 / 1.6;     -- the striker's mass is 1.6, a piece's 1
  c_pocket constant float8 := 44::float8 * 44;
  c_slow constant float8 := 520::float8 * c_dt;
  px constant float8[] := array[40, 960, 40, 960]; py constant float8[] := array[40, 40, 960, 960];
  ids int[] := array[-1]; x float8[] := array[p_x]; y float8[] := array[p_y]; vx float8[] := array[p_vx]; vy float8[] := array[p_vy];
  live boolean[] := array[true];
  cur boolean[]; prev boolean[];                  -- moved in this step, and in the one before
  n int; e jsonb; a int; b int; k int; r float8; la float8; lb float8; w float8; reach float8;
  dx float8; dy float8; d2 float8; d float8; nx float8; ny float8; ov float8; rel float8; j float8; sp float8; f float8;
  moving boolean; wall boolean;
begin
  for e in select * from jsonb_array_elements(p_pieces) loop
    ids := ids || (e ->> 0)::int; x := x || (e ->> 1)::float8; y := y || (e ->> 2)::float8;
    vx := vx || 0::float8; vy := vy || 0::float8; live := live || true;
  end loop;
  n := cardinality(ids);
  prev := array_fill(true, array[n]);
  pocketed := '{}'; banked := false;
  for step in 1 .. 240 * 14 loop
    moving := false;
    cur := array_fill(false, array[n]);
    for a in 1 .. n loop
      continue when not live[a];
      if vx[a] <> 0 or vy[a] <> 0 then
        x[a] := x[a] + vx[a] * c_dt; y[a] := y[a] + vy[a] * c_dt; cur[a] := true;
      end if;
      continue when not cur[a] and not prev[a];
      r := case when a = 1 then 33 else 26 end;
      wall := false;
      if x[a] < r then x[a] := r; if vx[a] < 0 then vx[a] := -vx[a] * c_wall; wall := true; end if;
      elsif x[a] > 1000 - r then x[a] := 1000 - r; if vx[a] > 0 then vx[a] := -vx[a] * c_wall; wall := true; end if; end if;
      if y[a] < r then y[a] := r; if vy[a] < 0 then vy[a] := -vy[a] * c_wall; wall := true; end if;
      elsif y[a] > 1000 - r then y[a] := 1000 - r; if vy[a] > 0 then vy[a] := -vy[a] * c_wall; wall := true; end if; end if;
      if wall and a = 1 and first_hit is null then banked := true; end if;
    end loop;
    for a in 1 .. n - 1 loop
      continue when not live[a];
      for b in a + 1 .. n loop
        continue when not live[b] or not (cur[a] or cur[b] or prev[a] or prev[b]);
        dx := x[b] - x[a]; dy := y[b] - y[a];
        reach := case when a = 1 then 59 else 52 end;
        d2 := dx * dx + dy * dy;
        continue when d2 >= reach * reach or d2 = 0;
        if a = 1 and first_hit is null then first_hit := ids[b]; end if;
        d := sqrt(d2); nx := dx / d; ny := dy / d; ov := reach - d;
        la := case when a = 1 then c_light else 1 end; lb := 1; w := la + lb;
        x[a] := x[a] - nx * ov * la / w; y[a] := y[a] - ny * ov * la / w;
        x[b] := x[b] + nx * ov * lb / w; y[b] := y[b] + ny * ov * lb / w;
        cur[a] := true; cur[b] := true;
        rel := (vx[b] - vx[a]) * nx + (vy[b] - vy[a]) * ny;
        if rel < 0 then
          j := -c_bounce * rel / w;
          vx[a] := vx[a] - j * la * nx; vy[a] := vy[a] - j * la * ny;
          vx[b] := vx[b] + j * lb * nx; vy[b] := vy[b] + j * lb * ny;
        end if;
      end loop;
    end loop;
    for a in 1 .. n loop
      -- Nothing that lies still can be in a pocket: it would have fallen in before.
      continue when not live[a] or not (cur[a] or prev[a]);
      for k in 1 .. 4 loop
        dx := x[a] - px[k]; dy := y[a] - py[k];
        if dx * dx + dy * dy < c_pocket then
          live[a] := false; vx[a] := 0; vy[a] := 0;
          if a > 1 then pocketed := pocketed || ids[a]; end if;
          exit;
        end if;
      end loop;
      continue when not live[a];
      d2 := vx[a] * vx[a] + vy[a] * vy[a];
      continue when d2 <= 0;
      sp := sqrt(d2); f := sp - c_slow;
      if f <= 3 then vx[a] := 0; vy[a] := 0;
      else f := f / sp; vx[a] := vx[a] * f; vy[a] := vy[a] * f; moving := true; end if;
    end loop;
    exit when not moving;
    prev := cur;
  end loop;
  striker_in := not live[1];
  board := coalesce((select jsonb_agg(jsonb_build_array(ids[i], floor(x[i] * 10 + 0.5) / 10, floor(y[i] * 10 + 0.5) / 10) order by i)
    from generate_series(2, n) i where live[i]), '[]');
end $$;

-- ---------- a try at a challenge ----------
-- The stars for these shots, or null when they don't solve it. As CarromLesson in the app: every white piece has to go
-- in. A foul, or a black piece in a pocket, puts the board back as it was and costs the shot.
create or replace function private.training_stars_for(c public.training_challenges, p_shots jsonb)
returns int language plpgsql immutable set search_path = '' as $$
declare v_board jsonb := c.pieces; s jsonb; r record; v_n int; v_x float8; v_y float8; v_vx float8; v_vy float8; v_sp float8;
  c_white constant int[] := array[1, 3, 5, 8, 10, 12, 13, 15, 17];
begin
  if jsonb_typeof(p_shots) is distinct from 'array' then return null; end if;
  v_n := jsonb_array_length(p_shots);
  if v_n < 1 or v_n > c.par + 2 then return null; end if;
  for s in select * from jsonb_array_elements(p_shots) loop
    v_x := (s ->> 'x')::float8; v_y := (s ->> 'y')::float8; v_vx := (s ->> 'vx')::float8; v_vy := (s ->> 'vy')::float8;
    v_sp := sqrt(v_vx * v_vx + v_vy * v_vy);
    -- On the baseline, not too hard, up the board, and not on top of a piece: as in every game.
    if v_x is null or v_y is null or v_sp is null or v_y <> 860 or v_x < 200 or v_x > 800 or v_sp > 2601 or v_sp < 1 or v_vy >= -0.02 * v_sp
      or exists (select 1 from jsonb_array_elements(v_board) p
                 where ((p ->> 1)::float8 - v_x) ^ 2 + ((p ->> 2)::float8 - v_y) ^ 2 < 59 * 59) then return null; end if;
    r := private.carrom_run(v_board, v_x, v_y, v_vx, v_vy);
    continue when r.striker_in or not r.pocketed <@ c_white
      or (not r.banked and exists (select 1 from jsonb_array_elements(v_board) p
                                   where (p ->> 0)::int = r.first_hit and (p ->> 2)::float8 >= 804));
    v_board := r.board;
  end loop;
  if exists (select 1 from jsonb_array_elements(v_board) p where (p ->> 0)::int = any (c_white)) then return null; end if;
  return 3 - greatest(0, v_n - c.par);
exception when invalid_text_representation or numeric_value_out_of_range or floating_point_exception then
  return null;
end $$;

-- ---------- for the app ----------
create or replace function private.training_json(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'stars', (select coalesce(jsonb_object_agg(s.challenge_id, s.stars), '{}') from public.training_stars s where s.user_id = p_user),
    'paid', (select coalesce(jsonb_object_agg(p.stage, p.coins), '{}') from public.training_prizes p where p.user_id = p_user and p.game = 'carrom'),
    'prizes', (select to_jsonb(e.training_coins) from public.economy_config e limit 1));
$$;

create or replace function public.my_training()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  return private.training_json((select auth.uid()));
end $$;

-- Saves a challenge that was solved with p_shots, and pays the stage's prize when that was the last one of it. Sent
-- again, or with fewer stars than before, it changes nothing.
create or replace function public.training_save(p_id text, p_shots jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); c public.training_challenges; v_stars int; v_had int; v_coins int; v_won int := 0;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into c from public.training_challenges where id = p_id;
  if not found then raise exception 'That challenge isn''t there' using errcode = 'P0002'; end if;
  perform private.ensure_progress(v_uid);
  -- Two phones of one player: the second waits here.
  perform 1 from public.player_progress where user_id = v_uid for update;
  select stars into v_had from public.training_stars where user_id = v_uid and challenge_id = c.id;
  -- Not worth playing out when it can't be better than what is there.
  if jsonb_typeof(p_shots) = 'array' and coalesce(v_had, 0) < 3 - greatest(0, jsonb_array_length(p_shots) - c.par) then
    v_stars := private.training_stars_for(c, p_shots);
    if v_stars is null then raise exception 'Those shots don''t solve it' using errcode = '22023'; end if;
    insert into public.training_stars as t (user_id, challenge_id, stars) values (v_uid, c.id, v_stars)
    on conflict (user_id, challenge_id) do update set stars = greatest(t.stars, excluded.stars), at = now();
  elsif v_had is null then
    raise exception 'Those shots don''t solve it' using errcode = '22023';
  end if;
  if not exists (select 1 from public.training_challenges x where x.game = c.game and x.stage = c.stage
      and not exists (select 1 from public.training_stars t where t.user_id = v_uid and t.challenge_id = x.id)) then
    select e.training_coins[c.stage] into v_coins from public.economy_config e limit 1;
    insert into public.training_prizes (user_id, game, stage, coins) values (v_uid, c.game, c.stage, v_coins) on conflict do nothing;
    if found then
      v_won := v_coins;
      if v_coins > 0 then perform private.pay(v_uid, v_coins, 0, 'training:' || c.stage); end if;
    end if;
  end if;
  return private.training_json(v_uid) || jsonb_build_object('won', v_won);
end $$;

revoke all on function private.carrom_run(jsonb, float8, float8, float8, float8), private.training_stars_for(public.training_challenges, jsonb),
  private.training_json(uuid) from public, anon, authenticated;
revoke all on function public.my_training(), public.training_save(text, jsonb) from public, anon;
grant execute on function public.my_training(), public.training_save(text, jsonb) to authenticated;

-- ---------- the admin panel: Economy > Rewards and prices ----------
-- As in 0044, now with the training prizes.
create or replace function private.admin_settings_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('gameCoins', c.game_coins, 'winCoins', c.win_coins, 'dailyCoins', to_jsonb(c.daily_coins),
    'day7Gems', c.day7_gems, 'allChallengesGems', c.all_challenges_gems, 'giftCoins', c.gift_coins, 'giftHours', c.gift_hours,
    'dealOff', c.deal_off, 'rerollGems', c.reroll_gems, 'trainingCoins', to_jsonb(c.training_coins))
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
    reroll_gems = coalesce(private.admin_num(p, 'rerollGems', 0, 100, 'Re-roll gems'), reroll_gems)
  where id;
  perform private.admin_econ_log('economy.settings', 'settings', 'Changed rewards', p_reason, v_old, private.admin_settings_json());
  return private.admin_settings_json();
end $$;
notify pgrst, 'reload schema';
