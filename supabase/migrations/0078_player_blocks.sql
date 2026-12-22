-- For the Flutter app: blocking a player (F8.10). Both app stores ask for it in games with chat.
-- A block ends the friendship and takes back invites, and while it stands neither can add the other as a friend,
-- so no invites and no watching either. The other player isn't told. The app hides what a blocked player says.
-- Additive: no function or table the web app uses changes. Until someone blocks someone, nothing behaves differently.

create table if not exists public.player_blocks (
  user_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_id),
  check (user_id <> blocked_id)
);
create index if not exists player_blocks_blocked_idx on public.player_blocks (blocked_id);
alter table public.player_blocks enable row level security;
revoke all on public.player_blocks from public, anon, authenticated;

-- Who this player blocked, the latest first.
create or replace function public.players_blocked()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', b.blocked_id, 'name', coalesce(p.name, 'Player'), 'relation', 'none',
    'since', b.created_at) order by b.created_at desc), '[]')
  from public.player_blocks b left join public.profiles p on p.user_id = b.blocked_id
  where b.user_id = (select auth.uid());
$$;

-- Blocks a player, or lifts it again.
create or replace function public.player_block(p_user uuid, p_on boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_user is null or p_user = v_uid then raise exception 'You can''t block yourself'; end if;
  if not coalesce(p_on, true) then
    delete from public.player_blocks where user_id = v_uid and blocked_id = p_user;
    return;
  end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'Player not found'; end if;
  if (select count(*) from public.player_blocks where user_id = v_uid) >= 500 then
    raise exception 'You''ve blocked 500 players. Unblock someone first.';
  end if;
  insert into public.player_blocks (user_id, blocked_id) values (v_uid, p_user) on conflict do nothing;
  -- Ends the friendship or request, and the invites between the two.
  perform public.friend_remove(p_user);
end;
$$;

-- Every way to become friends ends in a new row here: a request, a friend code, or an invite code.
create or replace function private.block_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.player_blocks b
             where (b.user_id = new.requester_id and b.blocked_id = new.addressee_id)
                or (b.user_id = new.addressee_id and b.blocked_id = new.requester_id)) then
    raise exception 'You can''t be friends with this player right now';
  end if;
  return new;
end;
$$;
drop trigger if exists block_guard on public.friendships;
create trigger block_guard before insert on public.friendships for each row execute function private.block_guard();

revoke all on function private.block_guard() from public, anon, authenticated;
revoke all on function public.players_blocked() from public, anon;
revoke all on function public.player_block(uuid, boolean) from public, anon;
grant execute on function public.players_blocked() to authenticated;
grant execute on function public.player_block(uuid, boolean) to authenticated;
