-- 0020: Play as a guest. Run this once in the Supabase SQL editor, after 0001-0019. It is safe to run again.
--
-- Guests sign in with Supabase's anonymous sign-in (turn it on under Authentication > Sign In / Providers).
-- A guest can play the computer, join friends' rooms by link or code, play quick casual matches, chat and talk.
-- A guest can't play ranked, put coins on a table, enter tournaments, join clubs, add friends, upload a photo
-- or spend gems, and doesn't show on the leaderboard or in player search. Saving progress (adding an email)
-- turns the guest into a normal account with everything kept, and these limits go away by themselves.
-- Guests who haven't opened the app for 30 days are deleted once a day.
--
-- The limits are checked here on the server, on the tables themselves, so no app or script can get round them.

-- ---------- who is a guest ----------
create or replace function private.is_guest(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.is_anonymous from auth.users u where u.id = p_user), false);
$$;

-- ---------- what guests can't join ----------
create or replace function private.guest_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_table_name = 'tournament_players' then
    if private.is_guest(new.user_id) then raise exception 'Save your progress to play tournaments'; end if;
  elsif tg_table_name = 'club_members' then
    if private.is_guest(new.user_id) then raise exception 'Save your progress to join a club'; end if;
  elsif tg_table_name = 'friendships' then
    if private.is_guest(new.requester_id) then raise exception 'Save your progress to add friends'; end if;
    if private.is_guest(new.addressee_id) then raise exception 'That player is a guest, so they can''t be added as a friend yet'; end if;
  elsif tg_table_name = 'room_players' then
    if private.is_guest(new.user_id) then
      select g.kind, g.stake into r from public.game_rooms g where g.id = new.room_id;
      if r.kind = 'ranked' then raise exception 'Save your progress to play ranked'; end if;
      if coalesce(r.stake, 0) > 0 then raise exception 'Guests play at free tables. Save your progress to play for coins'; end if;
    end if;
  elsif tg_table_name = 'game_rooms' then
    if new.stake > 0 and new.stake is distinct from old.stake then
      select p.name into r from public.room_players p where p.room_id = new.id and private.is_guest(p.user_id) limit 1;
      if found then raise exception '% is a guest, so this table stays free', r.name; end if;
    end if;
  elsif tg_table_name = 'player_progress' then
    if new.gems < old.gems and private.is_guest(new.user_id) then raise exception 'Save your progress to spend gems'; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guest_guard on public.tournament_players;
create trigger guest_guard before insert on public.tournament_players for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.club_members;
create trigger guest_guard before insert on public.club_members for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.friendships;
create trigger guest_guard before insert on public.friendships for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.room_players;
create trigger guest_guard before insert on public.room_players for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.game_rooms;
create trigger guest_guard before update of stake on public.game_rooms for each row execute function private.guest_guard();
drop trigger if exists guest_guard on public.player_progress;
create trigger guest_guard before update of gems on public.player_progress for each row execute function private.guest_guard();

-- ---------- photos: saved accounts only ----------
drop policy if exists "Players upload their own photo" on storage.objects;
create policy "Players upload their own photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false);
drop policy if exists "Players replace their own photo" on storage.objects;
create policy "Players replace their own photo" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false);

create or replace function private.avatar_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.avatar_path is not null and new.avatar_path is distinct from old.avatar_path and private.is_guest(new.user_id) then
    raise exception 'Save your progress to add a photo';
  end if;
  return new;
end;
$$;
drop trigger if exists avatar_guard on public.profiles;
create trigger avatar_guard before update of avatar_path on public.profiles for each row execute function private.avatar_guard();

-- ---------- leaderboard and search: saved accounts only ----------
create or replace function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all', p_results integer default null)
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
      and (p_results is null or r.rules ->> 'results' = p_results::text)
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  where exists (select 1 from auth.users u where u.id = pl.uid and not coalesce(u.is_anonymous, false))
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

create or replace function public.player_search(p_q text)
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_q text := lower(trim(coalesce(p_q, '')));
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if char_length(v_q) < 2 then return; end if;
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  return query
  select p.user_id, p.name, private.relation(v_uid, p.user_id),
    (select count(*)::int from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids))
  from public.profiles p
  where p.user_id <> v_uid and (lower(p.name) like '%' || v_q || '%' or p.friend_code = upper(trim(p_q)))
    and not private.is_guest(p.user_id)
  order by (p.friend_code = upper(trim(p_q))) desc, (lower(p.name) like v_q || '%') desc,
    (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)) desc, p.name
  limit 20;
end;
$$;

create or replace function public.friend_suggestions()
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if private.is_guest(v_uid) then return; end if;
  return query
  select x.uid, coalesce(p.name, x.nm), 'none'::text, x.n::int
  from (
    select (e ->> 'user_id')::uuid as uid, max(e ->> 'name') as nm, count(*) as n, max(g.finished_at) as last
    from public.game_results g cross join lateral jsonb_array_elements(g.players) e
    where v_uid = any(g.player_ids) and (e ->> 'user_id')::uuid <> v_uid
    group by 1
  ) x
  left join public.profiles p on p.user_id = x.uid
  where private.relation(v_uid, x.uid) = 'none'
    and exists (select 1 from auth.users u where u.id = x.uid and not coalesce(u.is_anonymous, false))
  order by x.last desc
  limit 10;
end;
$$;

-- ---------- last seen, and clearing out old guests ----------
alter table public.player_progress add column if not exists last_seen timestamptz;

-- The app calls this when it opens. It returns true for a guest.
create or replace function public.seen()
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  perform private.ensure_progress(v_uid);
  update public.player_progress set last_seen = now()
  where user_id = v_uid and (last_seen is null or last_seen < now() - interval '10 minutes');
  return private.is_guest(v_uid);
end;
$$;

-- Deletes guests who haven't opened the app for 30 days. Everything they had goes with them.
create or replace function private.clean_guests()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer := 0; v_id uuid;
begin
  for v_id in
    select u.id from auth.users u
    left join public.player_progress p on p.user_id = u.id
    where u.is_anonymous and u.created_at < now() - interval '30 days'
      and coalesce(p.last_seen, u.created_at) < now() - interval '30 days'
    order by u.created_at
    limit 500
  loop
    begin
      delete from auth.users where id = v_id;
      v_n := v_n + 1;
    exception when others then
      raise notice 'Guest % was not removed: %', v_id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

do $$
begin
  perform cron.unschedule('game-night-guests') where exists (select 1 from cron.job where jobname = 'game-night-guests');
  perform cron.schedule('game-night-guests', '17 3 * * *', 'select private.clean_guests()');
exception when others then raise notice 'Guest clean-up is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- privileges ----------
revoke all on function private.is_guest(uuid), private.guest_guard(), private.avatar_guard(), private.clean_guests()
  from public, anon, authenticated;
revoke all on function public.seen(), public.leaderboard(text, timestamptz, text, integer), public.player_search(text),
  public.friend_suggestions() from public, anon;
grant execute on function public.seen(), public.leaderboard(text, timestamptz, text, integer), public.player_search(text),
  public.friend_suggestions() to authenticated;
