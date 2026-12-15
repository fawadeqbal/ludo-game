-- 0023: Fair dice check and the emote list. Run this once in the Supabase SQL editor, after 0001-0022.
-- It is safe to run again.
--
-- Every roll in an online game is already made on the server (dice_roll, snakes_roll and the automatic
-- roll all call random() inside the database, with the room locked and the turn checked). No phone sends
-- a number, and nobody sees a roll before it is saved. This file adds a way for players to see that:
--   * dice_tally keeps a running count of every face rolled in online games, per day and game, and
--     player_dice_tally the same per player. A trigger on room_events fills both, so the counts stay
--     even after old rooms are cleared.
--   * dice_stats(p_game, p_days) returns the counts for everyone, and your own, for the Fair dice page.
-- It also adds emote_sets, the quick emojis and phrases players can send during a game (step 4), kept in a
-- table so an admin panel can change them later.

-- ---------- dice tallies ----------
create table if not exists public.dice_tally (
  day date not null,
  game text not null,
  face smallint not null check (face between 1 and 6),
  n bigint not null default 0,
  primary key (day, game, face)
);
create table if not exists public.player_dice_tally (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null,
  face smallint not null check (face between 1 and 6),
  n bigint not null default 0,
  primary key (user_id, game, face)
);
alter table public.dice_tally enable row level security;
alter table public.player_dice_tally enable row level security;
revoke all on public.dice_tally, public.player_dice_tally from public, anon, authenticated;

create or replace function private.count_dice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_game text; v_faces smallint[];
begin
  if new.kind <> 'roll' or jsonb_typeof(new.data -> 'dice') <> 'array' then return null; end if;
  select r.game into v_game from public.game_rooms r where r.id = new.room_id;
  v_faces := array(select x::smallint from jsonb_array_elements_text(new.data -> 'dice') x where x ~ '^[1-6]$');
  if v_game is null or cardinality(v_faces) = 0 then return null; end if;
  insert into public.dice_tally as t (day, game, face, n)
  select (new.created_at at time zone 'utc')::date, v_game, f, count(*) from unnest(v_faces) f group by f
  on conflict (day, game, face) do update set n = t.n + excluded.n;
  if new.user_id is not null then
    insert into public.player_dice_tally as t (user_id, game, face, n)
    select new.user_id, v_game, f, count(*) from unnest(v_faces) f group by f
    on conflict (user_id, game, face) do update set n = t.n + excluded.n;
  end if;
  return null;
end;
$$;

drop trigger if exists room_events_count_dice on public.room_events;
create trigger room_events_count_dice after insert on public.room_events
  for each row when (new.kind = 'roll') execute function private.count_dice();

-- Count the rolls already saved, once (only when the tallies are still empty).
do $$
begin
  if not exists (select 1 from public.dice_tally) then
    insert into public.dice_tally (day, game, face, n)
    select (e.created_at at time zone 'utc')::date, r.game, x::smallint, count(*)
    from public.room_events e join public.game_rooms r on r.id = e.room_id,
         jsonb_array_elements_text(case when jsonb_typeof(e.data -> 'dice') = 'array' then e.data -> 'dice' else '[]'::jsonb end) x
    where e.kind = 'roll' and x ~ '^[1-6]$'
    group by 1, 2, 3;
    insert into public.player_dice_tally (user_id, game, face, n)
    select e.user_id, r.game, x::smallint, count(*)
    from public.room_events e join public.game_rooms r on r.id = e.room_id,
         jsonb_array_elements_text(case when jsonb_typeof(e.data -> 'dice') = 'array' then e.data -> 'dice' else '[]'::jsonb end) x
    where e.kind = 'roll' and e.user_id is not null and x ~ '^[1-6]$'
      and exists (select 1 from auth.users u where u.id = e.user_id)
    group by 1, 2, 3;
  end if;
end $$;

-- Faces rolled in online games: everyone over the last p_days days (1-365), and you over all time.
-- p_game: 'double_six', 'snakes' or null for both.
create or replace function public.dice_stats(p_game text default null, p_days integer default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  with f as (select g as face from generate_series(1, 6) g),
  a as (select t.face, sum(t.n)::bigint n from public.dice_tally t
        where (p_game is null or t.game = p_game)
          and t.day >= (now() at time zone 'utc')::date - (least(greatest(coalesce(p_days, 30), 1), 365) - 1)
        group by t.face),
  m as (select t.face, sum(t.n)::bigint n from public.player_dice_tally t
        where t.user_id = (select auth.uid()) and (p_game is null or t.game = p_game)
        group by t.face)
  select jsonb_build_object(
    'all', (select jsonb_agg(coalesce(a.n, 0) order by f.face) from f left join a on a.face = f.face),
    'mine', (select jsonb_agg(coalesce(m.n, 0) order by f.face) from f left join m on m.face = f.face),
    'days', least(greatest(coalesce(p_days, 30), 1), 365),
    'game', p_game);
$$;

-- ---------- quick emotes and phrases (used from step 4) ----------
create table if not exists public.emote_sets (
  id text primary key,
  kind text not null check (kind in ('emoji', 'phrase')),
  value text not null check (char_length(value) between 1 and 40),
  sort integer not null default 0,
  active boolean not null default true
);
alter table public.emote_sets enable row level security;
revoke all on public.emote_sets from public, anon, authenticated;
grant select on public.emote_sets to authenticated;
drop policy if exists "Everyone signed in can see the emotes" on public.emote_sets;
create policy "Everyone signed in can see the emotes" on public.emote_sets for select to authenticated using (active);

insert into public.emote_sets (id, kind, value, sort) values
  ('e_clap', 'emoji', '👏', 1), ('e_fire', 'emoji', '🔥', 2), ('e_wow', 'emoji', '😮', 3),
  ('e_luck', 'emoji', '🍀', 4), ('e_laugh', 'emoji', '😂', 5), ('e_cry', 'emoji', '😭', 6),
  ('p_nice', 'phrase', 'Nice roll!', 1), ('p_gg', 'phrase', 'Good game', 2),
  ('p_close', 'phrase', 'So close!', 3), ('p_turn', 'phrase', 'Your turn', 4)
on conflict (id) do nothing;

-- ---------- privileges ----------
revoke all on function private.count_dice() from public, anon, authenticated;
revoke all on function public.dice_stats(text, integer) from public, anon;
grant execute on function public.dice_stats(text, integer) to authenticated;
