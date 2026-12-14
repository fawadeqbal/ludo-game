-- Friends and profile photos: search players, send and accept friend requests, invite friends into rooms
-- and tournaments, and upload a profile photo that is shown as your avatar everywhere.

-- ---------- tables ----------
-- One public card per player: the name friends see and a code to share.
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  friend_code text not null unique check (friend_code ~ '^[A-Z0-9]{6}$'),
  avatar_path text check (avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_name_idx on public.profiles (lower(name) text_pattern_ops);

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  addressee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> addressee_id)
);
create unique index friendships_pair_idx on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index friendships_requester_idx on public.friendships (requester_id);
create index friendships_addressee_idx on public.friendships (addressee_id);

create table public.game_invites (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  from_name text not null,
  kind text not null check (kind in ('room', 'tournament')),
  code text not null,
  title text not null,
  created_at timestamptz not null default now(),
  unique (from_id, to_id, code)
);
create index game_invites_to_idx on public.game_invites (to_id, created_at desc);

-- ---------- helpers ----------
create or replace function private.new_friend_code()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare v text;
begin
  loop
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') into v from generate_series(1, 6);
    exit when not exists (select 1 from public.profiles where friend_code = v);
  end loop;
  return v;
end;
$$;

create or replace function private.name_from(p_meta jsonb, p_email text)
returns text language sql immutable set search_path = '' as $$
  select left(coalesce(nullif(trim(p_meta ->> 'name'), ''), nullif(split_part(p_email, '@', 1), ''), 'Player'), 24);
$$;

-- Keep each player's profile in step with their account (new sign-ups and name changes).
create or replace function private.sync_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text := private.name_from(new.raw_user_meta_data, new.email);
begin
  if exists (select 1 from public.profiles where user_id = new.id) then
    update public.profiles set name = v_name, updated_at = now() where user_id = new.id and name is distinct from v_name;
  else
    insert into public.profiles (user_id, name, friend_code) values (new.id, v_name, private.new_friend_code());
  end if;
  return new;
end;
$$;
create trigger on_auth_user_profile after insert or update of raw_user_meta_data, email on auth.users
  for each row execute function private.sync_profile();

-- Profiles for everyone who signed up before this migration.
do $$
declare u record;
begin
  for u in select id, email, raw_user_meta_data from auth.users where id not in (select user_id from public.profiles) loop
    insert into public.profiles (user_id, name, friend_code) values (u.id, private.name_from(u.raw_user_meta_data, u.email), private.new_friend_code());
  end loop;
end $$;

-- 'friend', 'sent' (I asked them), 'received' (they asked me) or 'none'.
create or replace function private.relation(p_me uuid, p_other uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select case when f.status = 'accepted' then 'friend' when f.requester_id = p_me then 'sent' else 'received' end
    from public.friendships f
    where least(f.requester_id, f.addressee_id) = least(p_me, p_other) and greatest(f.requester_id, f.addressee_id) = greatest(p_me, p_other)), 'none');
$$;

create or replace function private.are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.relation(p_a, p_b) = 'friend';
$$;

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.game_invites enable row level security;
create policy "Players can see their own profile" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Players can see their own friendships" on public.friendships
  for select to authenticated using ((select auth.uid()) in (requester_id, addressee_id));
create policy "Players can see invites to or from them" on public.game_invites
  for select to authenticated using ((select auth.uid()) in (from_id, to_id));

-- ---------- functions ----------
create or replace function public.my_profile()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.profiles;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where user_id = v_uid;
  if not found then
    insert into public.profiles (user_id, name, friend_code)
    select u.id, private.name_from(u.raw_user_meta_data, u.email), private.new_friend_code() from auth.users u where u.id = v_uid
    returning * into p;
  end if;
  return jsonb_build_object('user_id', p.user_id, 'name', p.name, 'friend_code', p.friend_code, 'avatar_path', p.avatar_path);
end;
$$;

-- ---------- profile photos ----------
-- Photos live in the public "avatars" bucket, in a folder named after the player's id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Players upload their own photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players replace their own photo" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Players delete their own photo" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Point your profile at an uploaded photo, or pass null to go back to your initial.
create or replace function public.profile_set_avatar(p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> v_uid::text then raise exception 'That photo isn''t yours'; end if;
  perform public.my_profile();
  update public.profiles set avatar_path = p_path, updated_at = now() where user_id = v_uid;
end;
$$;

-- Photos for a set of players, so any screen can show them.
create or replace function public.profile_avatars(p_ids uuid[])
returns table (user_id uuid, avatar_path text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.avatar_path from public.profiles p
  where (select auth.uid()) is not null and p.user_id = any (p_ids[1:300]) and p.avatar_path is not null;
$$;

-- The leaderboard now includes each player's id, so it can show their photo.
drop function if exists public.leaderboard(text, timestamptz, text);
create function public.leaderboard(p_game text default 'double_six', p_since timestamptz default null, p_scope text default 'all')
returns table (user_id uuid, name text, games integer, wins integer, best integer, avg_score numeric, points bigint, last_played timestamptz, is_me boolean)
language sql stable security definer set search_path = '' as $$
  with g as (
    select * from public.game_results r
    where (select auth.uid()) is not null
      and r.game = p_game
      and jsonb_array_length(r.players) >= 2
      and (p_since is null or r.finished_at >= p_since)
      and (p_scope <> 'mine' or (select auth.uid()) = any (r.player_ids))
  ), pl as (
    select (x ->> 'user_id')::uuid as uid, x ->> 'name' as name, (x ->> 'score')::int as score,
           (x ->> 'rank')::int as rk, g.finished_at
    from g, jsonb_array_elements(g.players) x
  )
  select pl.uid, (array_agg(pl.name order by pl.finished_at desc))[1], count(*)::int, (count(*) filter (where pl.rk = 1))::int,
         max(pl.score), round(avg(pl.score), 1), sum(pl.score), max(pl.finished_at), pl.uid = (select auth.uid())
  from pl
  group by pl.uid
  order by 4 desc, 6 desc, 3 desc
  limit 200;
$$;

-- Find players by name (2+ letters) or by their exact friend code.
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
  order by (p.friend_code = upper(trim(p_q))) desc, (lower(p.name) like v_q || '%') desc,
    (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)) desc, p.name
  limit 20;
end;
$$;

-- Your friends, requests waiting for you, and requests you sent.
create or replace function public.friends_list()
returns table (friendship_id uuid, user_id uuid, name text, relation text, since timestamptz, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return query
  select f.id, o.uid, coalesce(p.name, 'Player'),
    case when f.status = 'accepted' then 'friend' when f.requester_id = v_uid then 'sent' else 'received' end,
    coalesce(f.responded_at, f.created_at),
    (select count(*)::int from public.game_results g where v_uid = any(g.player_ids) and o.uid = any(g.player_ids))
  from public.friendships f
  cross join lateral (select case when f.requester_id = v_uid then f.addressee_id else f.requester_id end as uid) o
  left join public.profiles p on p.user_id = o.uid
  where v_uid in (f.requester_id, f.addressee_id)
  order by p.name;
end;
$$;

-- People you've played with who aren't friends yet.
create or replace function public.friend_suggestions()
returns table (user_id uuid, name text, relation text, games_together integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  return query
  select x.uid, coalesce(p.name, x.nm), 'none'::text, x.n::int
  from (
    select (e ->> 'user_id')::uuid as uid, max(e ->> 'name') as nm, count(*) as n, max(g.finished_at) as last
    from public.game_results g cross join lateral jsonb_array_elements(g.players) e
    where v_uid = any(g.player_ids) and (e ->> 'user_id')::uuid <> v_uid
    group by 1
  ) x
  left join public.profiles p on p.user_id = x.uid
  where private.relation(v_uid, x.uid) = 'none' and exists (select 1 from auth.users u where u.id = x.uid)
  order by x.last desc
  limit 10;
end;
$$;

-- Send a request. If they already asked you, this accepts it. Returns the new relation.
create or replace function public.friend_request(p_user uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); f public.friendships;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_user is null or p_user = v_uid then raise exception 'You can''t add yourself'; end if;
  if not exists (select 1 from public.profiles where user_id = p_user) then raise exception 'Player not found'; end if;
  select * into f from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, p_user) and greatest(requester_id, addressee_id) = greatest(v_uid, p_user) for update;
  if found then
    if f.status = 'accepted' then return 'friend'; end if;
    if f.requester_id = v_uid then return 'sent'; end if;
    update public.friendships set status = 'accepted', responded_at = now() where id = f.id;
    return 'friend';
  end if;
  if (select count(*) from public.friendships where requester_id = v_uid and status = 'pending') >= 50 then
    raise exception 'You have 50 requests waiting. Wait for some answers first.';
  end if;
  insert into public.friendships (requester_id, addressee_id) values (v_uid, p_user);
  return 'sent';
end;
$$;

create or replace function public.friend_request_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where friend_code = upper(trim(p_code));
  if not found then raise exception 'No player has that friend code'; end if;
  return jsonb_build_object('user_id', p.user_id, 'name', p.name, 'relation', public.friend_request(p.user_id));
end;
$$;

-- Look up a friend code without sending anything (for shared "add me" links).
create or replace function public.friend_code_preview(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.profiles;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where friend_code = upper(trim(p_code));
  if not found then return null; end if;
  return jsonb_build_object('user_id', p.user_id, 'name', p.name, 'me', p.user_id = v_uid,
    'relation', case when p.user_id = v_uid then 'me' else private.relation(v_uid, p.user_id) end,
    'games_together', (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)));
end;
$$;

create or replace function public.friend_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); f public.friendships;
begin
  select * into f from public.friendships where id = p_id for update;
  if not found or f.addressee_id is distinct from v_uid or f.status <> 'pending' then raise exception 'Request not found'; end if;
  if p_accept then update public.friendships set status = 'accepted', responded_at = now() where id = p_id;
  else delete from public.friendships where id = p_id; end if;
end;
$$;

-- Cancel a request you sent, or remove a friend.
create or replace function public.friend_remove(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  delete from public.friendships
  where least(requester_id, addressee_id) = least(v_uid, p_user) and greatest(requester_id, addressee_id) = greatest(v_uid, p_user);
  delete from public.game_invites where (from_id = v_uid and to_id = p_user) or (from_id = p_user and to_id = v_uid);
end;
$$;

-- Invite a friend into a room lobby or a tournament that's still taking sign-ups.
create or replace function public.invite_friend(p_to uuid, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_code text := upper(trim(p_code)); r public.game_rooms; t public.tournaments;
  v_kind text; v_title text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not private.are_friends(v_uid, p_to) then raise exception 'You can only invite friends'; end if;
  select * into r from public.game_rooms where code = v_code;
  if found then
    if r.match_id is not null then raise exception 'Tournament match rooms are just for their two players'; end if;
    if not exists (select 1 from public.room_players where room_id = r.id and user_id = v_uid) then raise exception 'Join the room first'; end if;
    if exists (select 1 from public.room_players where room_id = r.id and user_id = p_to) then raise exception 'Already in this room'; end if;
    v_kind := 'room'; v_title := r.name;
  else
    select * into t from public.tournaments where code = v_code;
    if not found then raise exception 'Room or tournament not found'; end if;
    if not exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = v_uid) then raise exception 'Join the tournament first'; end if;
    if t.status <> 'registration' then raise exception 'This tournament has already started'; end if;
    if exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = p_to) then raise exception 'Already in this tournament'; end if;
    v_kind := 'tournament'; v_title := t.name;
  end if;
  insert into public.game_invites (from_id, to_id, from_name, kind, code, title)
  values (v_uid, p_to, coalesce((select name from public.profiles where user_id = v_uid), 'A friend'), v_kind, v_code, v_title)
  on conflict (from_id, to_id, code) do update set created_at = now(), title = excluded.title, from_name = excluded.from_name;
end;
$$;

create or replace function public.invite_dismiss(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.game_invites where id = p_id and to_id = (select auth.uid());
end;
$$;

-- ---------- privileges ----------
revoke all on function private.new_friend_code(), private.name_from(jsonb, text), private.sync_profile(),
  private.relation(uuid, uuid), private.are_friends(uuid, uuid) from public, anon, authenticated;

revoke all on function public.my_profile(), public.player_search(text), public.friends_list(), public.friend_suggestions(),
  public.friend_request(uuid), public.friend_request_code(text), public.friend_code_preview(text), public.friend_respond(uuid, boolean),
  public.friend_remove(uuid), public.invite_friend(uuid, text), public.invite_dismiss(uuid),
  public.profile_set_avatar(text), public.profile_avatars(uuid[]), public.leaderboard(text, timestamptz, text) from public, anon;
grant execute on function public.my_profile(), public.player_search(text), public.friends_list(), public.friend_suggestions(),
  public.friend_request(uuid), public.friend_request_code(text), public.friend_code_preview(text), public.friend_respond(uuid, boolean),
  public.friend_remove(uuid), public.invite_friend(uuid, text), public.invite_dismiss(uuid),
  public.profile_set_avatar(text), public.profile_avatars(uuid[]), public.leaderboard(text, timestamptz, text) to authenticated;

revoke all on public.profiles, public.friendships, public.game_invites from anon;
revoke insert, update, delete, truncate on public.profiles, public.friendships, public.game_invites from authenticated;

alter publication supabase_realtime add table public.friendships, public.game_invites;
