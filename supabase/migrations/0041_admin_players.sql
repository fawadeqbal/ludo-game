-- Admin panel, part 2: players.
-- Run after 0040_admin_core.sql. Safe to run again.
--
-- Staff with the right permission can find any player and open their profile, games, wallet, friends,
-- chat and notes; rename them or reset their photo; give or take coins, gems, items and looks;
-- ban them, mute them in chat or sign them out. Every change is written to the audit log.
-- Players are never told who did what; the wallet shows "From the Game Night team" or the note you write.

-- ---------- tables ----------
-- Staff notes about a player. Only staff can read them.
create table if not exists public.admin_player_notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists admin_player_notes_user_idx on public.admin_player_notes (user_id, created_at desc);

-- Chat mutes. A muted player can still play; they just can't send chat, emotes or stickers.
create table if not exists public.player_mutes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  until timestamptz not null,
  reason text,
  by_id uuid references auth.users(id) on delete set null,
  at timestamptz not null default now()
);

alter table public.admin_player_notes enable row level security;
alter table public.player_mutes enable row level security;
revoke all on public.admin_player_notes, public.player_mutes from public, anon, authenticated;

-- ---------- chat guard ----------
-- Muted and banned players can't add chat lines. Works for every way a message is written (room_say today,
-- anything later), so the game's own functions don't need to change.
create or replace function private.chat_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz;
begin
  select m.until into v_until from public.player_mutes m where m.user_id = new.user_id and m.until > now();
  if v_until is not null then
    raise exception 'You''re muted in chat until %', to_char(v_until at time zone 'Asia/Karachi', 'DD Mon, HH12:MI AM')
      using errcode = 'P0001';
  end if;
  if exists (select 1 from auth.users u where u.id = new.user_id and u.banned_until > now()) then
    raise exception 'This account is banned' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists chat_guard on public.room_messages;
create trigger chat_guard before insert on public.room_messages for each row execute function private.chat_guard();

-- ---------- helpers ----------
-- Items a player can hold in player_items (what the shop's "Items" tab and the boxes use).
create or replace function private.admin_item_ids()
returns text[] language sql stable security definer set search_path = '' as $$
  select array(select c.item from private.consumables() c union select unnest(array['box_lucky', 'box_gold', 'box_diamond']))
$$;

-- One player, as a list row. Wallet numbers only for wallet.view, the e-mail masked without players.pii.
create or replace function private.admin_player_json(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u auth.users; p public.profiles; g public.player_progress; c record; v_wallet boolean := private.admin_can('wallet.view');
begin
  select * into u from auth.users x where x.id = p_user;
  if not found then return null; end if;
  select * into p from public.profiles x where x.user_id = p_user;
  select * into g from public.player_progress x where x.user_id = p_user;
  select * into c from private.game_counts(p_user);
  return jsonb_build_object(
    'id', u.id,
    'name', coalesce(p.name, case when u.is_anonymous then 'Guest' else 'No name yet' end),
    'friendCode', p.friend_code,
    'avatarPath', p.avatar_path,
    'email', case when private.admin_can('players.pii') then u.email else private.admin_mask(u.email) end,
    'guest', coalesce(u.is_anonymous, false),
    'createdAt', coalesce(p.created_at, u.created_at),
    'lastSeenAt', coalesce(g.last_seen, u.last_sign_in_at),
    'online', coalesce(g.last_seen > now() - interval '5 minutes', false),
    'coins', case when v_wallet then coalesce(g.coins, 0) end,
    'gems', case when v_wallet then coalesce(g.gems, 0) end,
    'level', 1 + (c.games * 20 + c.wins * 30 + coalesce(g.bonus_xp, 0)) / 100,
    'games', c.games,
    'wins', c.wins,
    'bannedUntil', case when u.banned_until > now() then u.banned_until end,
    'mutedUntil', (select m.until from public.player_mutes m where m.user_id = p_user and m.until > now()));
end $$;

-- Stops a write on someone you shouldn't touch: yourself, or a staff member unless you're an owner.
create or replace function private.admin_check_player(p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Player not found' using errcode = 'P0002';
  end if;
  if p_user = (select auth.uid()) then
    raise exception 'You can''t do this to your own account' using errcode = '42501', hint = 'self';
  end if;
  if exists (select 1 from public.admin_staff s where s.user_id = p_user and s.status = 'active')
     and not private.admin_is_owner((select auth.uid())) then
    raise exception 'Only an owner can do this to a staff member' using errcode = '42501', hint = 'owner';
  end if;
end $$;

create or replace function private.admin_need_reason(p_reason text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Write a short reason (it goes in the audit log)' using errcode = '22023';
  end if;
  return left(btrim(p_reason), 200);
end $$;

create or replace function private.admin_hours_text(p_hours int)
returns text language sql immutable set search_path = '' as $$
  select case when p_hours >= 87600 then 'for good'
              when p_hours % 24 = 0 then 'for ' || (p_hours / 24) || case when p_hours = 24 then ' day' else ' days' end
              else 'for ' || p_hours || case when p_hours = 1 then ' hour' else ' hours' end end
$$;

-- ---------- lists ----------
-- p_cursor is the offset of the next page (as text). p_kind: '', 'players', 'guests'.
-- p_state: '', 'online', 'banned', 'muted'. p_sort: 'newest', 'oldest', 'seen', 'coins', 'games'.
create or replace function public.admin_players_list(p_cursor text default null, p_limit integer default 30, p_q text default '',
  p_kind text default '', p_state text default '', p_sort text default 'newest')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_off int := coalesce(nullif(p_cursor, '')::int, 0);
  v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := btrim(coalesce(p_q, ''));
  v_id uuid;
  v_ids uuid[];
begin
  perform private.admin_require('players.view');
  if p_sort = 'coins' then perform private.admin_require('wallet.view'); end if;
  if v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_id := v_q::uuid; end if;

  v_ids := array(
    select u.id
    from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.player_progress g on g.user_id = u.id
    where (v_q = ''
        or u.id = v_id
        or p.friend_code = upper(v_q)
        or lower(p.name) like '%' || lower(replace(replace(v_q, '%', ''), '_', '')) || '%'
        or lower(u.email) = lower(v_q)
        or (private.admin_can('players.pii') and lower(u.email) like '%' || lower(replace(replace(v_q, '%', ''), '_', '')) || '%'))
      and (coalesce(p_kind, '') = '' or (p_kind = 'guests') = coalesce(u.is_anonymous, false))
      and (coalesce(p_state, '') = ''
        or (p_state = 'online' and g.last_seen > now() - interval '5 minutes')
        or (p_state = 'banned' and u.banned_until > now())
        or (p_state = 'muted' and exists (select 1 from public.player_mutes m where m.user_id = u.id and m.until > now())))
    order by
      case when p_sort = 'oldest' then coalesce(p.created_at, u.created_at) end asc,
      case when p_sort = 'seen' then g.last_seen end desc nulls last,
      case when p_sort = 'coins' then g.coins end desc nulls last,
      case when p_sort = 'games' then (select count(*) from public.game_results r where u.id = any (r.player_ids)) end desc,
      coalesce(p.created_at, u.created_at) desc, u.id
    offset v_off limit v_lim + 1);

  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(private.admin_player_json(i) order by n) from unnest(v_ids[1:v_lim]) with ordinality t(i, n)), '[]'),
    'nextCursor', case when coalesce(array_length(v_ids, 1), 0) > v_lim then (v_off + v_lim)::text end);
end $$;

-- ---------- one player ----------
create or replace function public.admin_player_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; g public.player_progress; u auth.users; v_wallet boolean := private.admin_can('wallet.view'); v_season text;
begin
  perform private.admin_require('players.view');
  v := private.admin_player_json(p_id);
  if v is null then raise exception 'Player not found' using errcode = 'P0002'; end if;
  select * into u from auth.users x where x.id = p_id;
  select * into g from public.player_progress x where x.user_id = p_id;
  v_season := to_char(now() at time zone 'Asia/Karachi', 'YYYY-MM');

  return v || jsonb_build_object(
    'lastSignInAt', u.last_sign_in_at,
    'bannedReason', (select a.reason from public.admin_audit a where a.target_type = 'player' and a.target_id = p_id::text
                      and a.action = 'player.ban' order by a.id desc limit 1),
    'mute', (select jsonb_build_object('until', m.until, 'reason', m.reason, 'at', m.at, 'by', private.admin_name(m.by_id))
             from public.player_mutes m where m.user_id = p_id and m.until > now()),
    'isStaff', exists (select 1 from public.admin_staff s where s.user_id = p_id and s.status = 'active'),
    'xp', (select c.games * 20 + c.wins * 30 + coalesce(g.bonus_xp, 0) from private.game_counts(p_id) c),
    'streak', coalesce(g.streak, 0),
    'bestStreak', coalesce(g.best_streak, 0),
    'lastClaim', g.last_claim,
    'watchable', coalesce(g.watchable, true),
    'equipped', jsonb_build_object('dice', coalesce(g.dice, 'classic'), 'theme', coalesce(g.theme, 'classic'),
                                   'frame', coalesce(g.frame, 'none'), 'title', coalesce(g.title, 'none')),
    'owned', case when v_wallet then to_jsonb(coalesce(g.owned, '{}')) end,
    'items', case when v_wallet then (select coalesce(jsonb_object_agg(i.item, i.qty), '{}') from public.player_items i
                                       where i.user_id = p_id and i.qty > 0) end,
    'boostGames', case when v_wallet then coalesce(g.boost_games, 0) end,
    'stash', case when v_wallet then (select jsonb_build_object('count', count(*), 'coins', coalesce(sum(s.coins), 0), 'gems', coalesce(sum(s.gems), 0))
                                       from public.stash s where s.user_id = p_id and s.claimed_at is null) end,
    'season', (select jsonb_build_object('season', r.season, 'points', r.points, 'games', r.games, 'wins', r.wins)
               from public.rank_points r where r.user_id = p_id and r.season = v_season),
    'club', (select jsonb_build_object('id', c.id, 'name', c.name, 'tag', c.tag, 'role', m.role, 'joinedAt', m.joined_at)
             from public.club_members m join public.clubs c on c.id = m.club_id where m.user_id = p_id),
    'invitedBy', (select jsonb_build_object('id', r.inviter_id, 'name', coalesce(p.name, 'Player'), 'avatarPath', p.avatar_path)
                  from public.referrals r left join public.profiles p on p.user_id = r.inviter_id where r.invitee_id = p_id),
    'counts', jsonb_build_object(
      'friends', (select count(*) from public.friendships f where f.status = 'accepted' and p_id in (f.requester_id, f.addressee_id)),
      'invited', (select count(*) from public.referrals r where r.inviter_id = p_id),
      'tournaments', (select count(*) from public.tournament_players t where t.user_id = p_id),
      'notes', (select count(*) from public.admin_player_notes n where n.user_id = p_id),
      'chat', (select count(*) from public.room_messages m where m.user_id = p_id),
      'pushDevices', (select count(*) from public.push_subscriptions s where s.user_id = p_id),
      'sessions', (select count(*) from auth.sessions s where s.user_id = p_id)));
end $$;

-- Finished games, newest first. Cursor: the offset of the next page.
create or replace function public.admin_player_games(p_id uuid, p_cursor text default null, p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_off int := coalesce(nullif(p_cursor, '')::int, 0); v_lim int := least(greatest(coalesce(p_limit, 25), 1), 100); v jsonb; v_n int;
begin
  perform private.admin_require('players.view');
  select coalesce(jsonb_agg(z.j order by z.finished_at desc), '[]'), count(*) into v, v_n from (
    select r.finished_at, jsonb_build_object(
      'id', r.id, 'game', r.game, 'roomName', r.room_name, 'roomCode', r.room_code, 'finishedAt', r.finished_at, 'startedAt', r.started_at,
      'players', jsonb_array_length(r.players),
      'rank', (me ->> 'rank')::int, 'score', (me ->> 'score')::int,
      'forfeit', coalesce((me ->> 'forfeit')::boolean, false),
      'others', (select coalesce(jsonb_agg(jsonb_build_object('id', e ->> 'user_id', 'name', e ->> 'name', 'rank', (e ->> 'rank')::int)
                   order by (e ->> 'rank')::int), '[]') from jsonb_array_elements(r.players) e where e ->> 'user_id' <> p_id::text)) j
    from public.game_results r
    cross join lateral (select e as me from jsonb_array_elements(r.players) e where e ->> 'user_id' = p_id::text limit 1) m
    where p_id = any (r.player_ids)
    order by r.finished_at desc offset v_off limit v_lim + 1) z;
  if v_n > v_lim then v := v - v_lim; end if;
  return jsonb_build_object('items', v, 'nextCursor', case when v_n > v_lim then (v_off + v_lim)::text end);
end $$;

-- Wallet history, newest first. Cursor: the id to continue below.
create or replace function public.admin_player_wallet(p_id uuid, p_cursor text default null, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_before bigint := nullif(p_cursor, '')::bigint; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100); v jsonb; v_n int; v_last bigint;
begin
  perform private.admin_require('wallet.view');
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'at', w.at, 'coins', w.coins, 'gems', w.gems,
           'coinsAfter', w.coins_after, 'gemsAfter', w.gems_after, 'why', w.why) order by w.id desc), '[]'), count(*), min(w.id)
    into v, v_n, v_last
  from (select * from public.wallet_log w where w.user_id = p_id and (v_before is null or w.id < v_before)
        order by w.id desc limit v_lim + 1) w;
  if v_n > v_lim then
    v := v - v_lim;
    return jsonb_build_object('items', v, 'nextCursor', (v -> (v_lim - 1) ->> 'id'));
  end if;
  return jsonb_build_object('items', v, 'nextCursor', null);
end $$;

-- Friends and open friend requests.
create or replace function public.admin_player_friends(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('players.view');
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'name', coalesce(p.name, 'Player'), 'avatarPath', p.avatar_path, 'status', f.status,
      'direction', case when f.requester_id = p_id then 'sent' else 'received' end, 'since', f.created_at,
      'lastSeenAt', g.last_seen) order by f.status, f.created_at desc), '[]')
    from public.friendships f
    cross join lateral (select case when f.requester_id = p_id then f.addressee_id else f.requester_id end as id) o
    left join public.profiles p on p.user_id = o.id
    left join public.player_progress g on g.user_id = o.id
    where p_id in (f.requester_id, f.addressee_id));
end $$;

-- What they wrote in room chat (kept a week by the game). Cursor: the id to continue below.
create or replace function public.admin_player_chat(p_id uuid, p_cursor text default null, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_before bigint := nullif(p_cursor, '')::bigint; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100); v jsonb; v_n int;
begin
  perform private.admin_require('moderation.view');
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.created_at, 'kind', m.kind, 'body', m.body,
           'roomId', m.room_id, 'roomCode', r.code, 'roomName', r.name) order by m.id desc), '[]'), count(*)
    into v, v_n
  from (select * from public.room_messages m where m.user_id = p_id and (v_before is null or m.id < v_before)
        order by m.id desc limit v_lim + 1) m
  left join public.game_rooms r on r.id = m.room_id;
  if v_n > v_lim then
    v := v - v_lim;
    return jsonb_build_object('items', v, 'nextCursor', (v -> (v_lim - 1) ->> 'id'));
  end if;
  return jsonb_build_object('items', v, 'nextCursor', null);
end $$;

-- ---------- notes ----------
create or replace function public.admin_player_notes(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('players.view');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'authorId', n.author_id, 'authorName', n.author_name,
            'createdAt', n.created_at, 'mine', n.author_id = (select auth.uid())) order by n.created_at desc), '[]')
          from public.admin_player_notes n where n.user_id = p_id);
end $$;

create or replace function public.admin_player_note_add(p_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  perform private.admin_require('players.edit');
  if not exists (select 1 from auth.users u where u.id = p_id) then raise exception 'Player not found' using errcode = 'P0002'; end if;
  if v_body = '' then raise exception 'Write the note first' using errcode = '22023'; end if;
  insert into public.admin_player_notes (user_id, author_id, author_name, body)
  values (p_id, (select auth.uid()), private.admin_name((select auth.uid())), left(v_body, 2000)) returning id into v_id;
  perform private.admin_log('player.note', 'player', p_id::text, 'Added a note', null, jsonb_build_object('noteId', v_id));
  return jsonb_build_object('id', v_id);
end $$;

-- Your own notes, or anyone's if you're an owner.
create or replace function public.admin_player_note_delete(p_note bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.admin_player_notes;
begin
  perform private.admin_require('players.edit');
  select * into n from public.admin_player_notes x where x.id = p_note;
  if not found then raise exception 'Note not found' using errcode = 'P0002'; end if;
  if n.author_id is distinct from (select auth.uid()) and not private.admin_is_owner((select auth.uid())) then
    raise exception 'Only the person who wrote it, or an owner, can delete this note' using errcode = '42501', hint = 'owner';
  end if;
  delete from public.admin_player_notes where id = p_note;
  perform private.admin_log('player.note_delete', 'player', n.user_id::text, 'Deleted a note', null, jsonb_build_object('body', n.body));
end $$;

-- ---------- profile ----------
create or replace function public.admin_player_rename(p_id uuid, p_name text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_old text; v_reason text;
begin
  perform private.admin_require('players.edit');
  perform private.admin_check_player(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if char_length(v_name) not between 1 and 24 then raise exception 'Names are 1 to 24 characters' using errcode = '22023'; end if;
  select name into v_old from public.profiles where user_id = p_id;
  if not found then raise exception 'This player has no profile yet' using errcode = 'P0002'; end if;
  if v_old = v_name then return private.admin_player_json(p_id); end if;
  update public.profiles set name = v_name, updated_at = now() where user_id = p_id;
  update public.club_members set name = v_name where user_id = p_id;
  update public.rank_points set name = v_name where user_id = p_id;
  update public.tournament_players set name = v_name where user_id = p_id;
  perform private.admin_log('player.rename', 'player', p_id::text, format('Renamed %s to %s', v_old, v_name), v_reason,
    jsonb_build_object('from', v_old, 'to', v_name));
  return private.admin_player_json(p_id);
end $$;

-- Takes the photo off their profile (the file stays in storage until they upload a new one).
create or replace function public.admin_player_photo_reset(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old text; v_reason text;
begin
  perform private.admin_require('players.edit');
  perform private.admin_check_player(p_id);
  v_reason := private.admin_need_reason(p_reason);
  select avatar_path into v_old from public.profiles where user_id = p_id;
  if v_old is null then raise exception 'They have no photo' using errcode = '22023'; end if;
  update public.profiles set avatar_path = null, updated_at = now() where user_id = p_id;
  perform private.admin_log('player.photo_reset', 'player', p_id::text, 'Removed their photo', v_reason, jsonb_build_object('path', v_old));
  return private.admin_player_json(p_id);
end $$;

-- ---------- wallet ----------
-- Gives (positive) or takes (negative) coins and gems. p_note is what the player sees in their wallet history.
-- p_key makes a retry or double click count once.
create or replace function public.admin_player_wallet_adjust(p_id uuid, p_coins integer, p_gems integer, p_note text, p_reason text, p_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c int := coalesce(p_coins, 0); v_g int := coalesce(p_gems, 0); v_reason text; v_note text; v_cur record;
begin
  perform private.admin_require('wallet.adjust');
  perform private.admin_check_player(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if v_c = 0 and v_g = 0 then raise exception 'Enter some coins or gems' using errcode = '22023'; end if;
  if abs(v_c) > 1000000 or abs(v_g) > 100000 then raise exception 'That''s more than one change allows (1,000,000 coins, 100,000 gems)' using errcode = '22023'; end if;
  if nullif(btrim(p_key), '') is not null and exists (select 1 from public.admin_audit a where a.action = 'player.wallet'
       and a.target_id = p_id::text and a.details ->> 'key' = p_key) then
    select coins, gems into v_cur from public.player_progress where user_id = p_id;
    return jsonb_build_object('coins', v_cur.coins, 'gems', v_cur.gems, 'repeated', true);
  end if;
  v_note := left(btrim(regexp_replace(coalesce(p_note, ''), '[:\s]+', ' ', 'g')), 80);

  perform private.ensure_progress(p_id);
  select coins, gems into v_cur from public.player_progress where user_id = p_id for update;
  if v_cur.coins + v_c < 0 then raise exception 'They only have % coins', v_cur.coins using errcode = '22023'; end if;
  if v_cur.gems + v_g < 0 then raise exception 'They only have % gems', v_cur.gems using errcode = '22023'; end if;
  perform private.why('admin:' || v_note);
  update public.player_progress set coins = coins + v_c, gems = gems + v_g, updated_at = now() where user_id = p_id
  returning coins, gems into v_cur;
  perform private.admin_log('player.wallet', 'player', p_id::text,
    case when v_c >= 0 and v_g >= 0 then 'Gave ' || concat_ws(' and ', nullif(v_c, 0) || ' coins', nullif(v_g, 0) || ' gems')
         when v_c <= 0 and v_g <= 0 then 'Took ' || concat_ws(' and ', nullif(-v_c, 0) || ' coins', nullif(-v_g, 0) || ' gems')
         else concat_ws(' and ', case when v_c > 0 then 'Gave ' else 'Took ' end || abs(v_c) || ' coins',
                                 case when v_g > 0 then 'gave ' else 'took ' end || abs(v_g) || ' gems') end,
    v_reason, jsonb_build_object('coins', v_c, 'gems', v_g, 'note', v_note, 'key', nullif(btrim(p_key), ''),
                                 'coinsAfter', v_cur.coins, 'gemsAfter', v_cur.gems));
  return jsonb_build_object('coins', v_cur.coins, 'gems', v_cur.gems);
end $$;

-- Items (p_item = 'reroll', 'box_gold', ...) or looks (p_item = 'dice:ruby', 'frame:gold', ...).
-- p_qty > 0 gives, < 0 takes. Looks are owned or not, so their quantity is just the direction.
create or replace function public.admin_player_item(p_id uuid, p_item text, p_qty integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_reason text; v_kind text; v_look text; v_have int; v_new int; v_owned text[];
begin
  perform private.admin_require('wallet.adjust');
  perform private.admin_check_player(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if coalesce(p_qty, 0) = 0 then raise exception 'Choose how many' using errcode = '22023'; end if;
  perform private.ensure_progress(p_id);

  if position(':' in coalesce(p_item, '')) > 0 then
    v_kind := split_part(p_item, ':', 1); v_look := split_part(p_item, ':', 2);
    if not exists (select 1 from private.shop_items() s where s.kind = v_kind and s.id = v_look and s.price is distinct from 0) then
      raise exception 'Unknown look' using errcode = '22023';
    end if;
    select owned into v_owned from public.player_progress where user_id = p_id for update;
    if p_qty > 0 then
      if p_item = any (v_owned) then raise exception 'They already own this look' using errcode = '22023'; end if;
      update public.player_progress set owned = array_append(owned, p_item), updated_at = now() where user_id = p_id;
    else
      if not (p_item = any (v_owned)) then raise exception 'They don''t own this look (it may be unlocked by level or a badge)' using errcode = '22023'; end if;
      update public.player_progress set owned = array_remove(owned, p_item), updated_at = now(),
        dice = case when v_kind = 'dice' and dice = v_look then 'classic' else dice end,
        theme = case when v_kind = 'theme' and theme = v_look then 'classic' else theme end,
        frame = case when v_kind = 'frame' and frame = v_look then 'none' else frame end,
        title = case when v_kind = 'title' and title = v_look then 'none' else title end
      where user_id = p_id;
    end if;
    perform private.admin_log('player.look', 'player', p_id::text,
      (case when p_qty > 0 then 'Gave the look ' else 'Took the look ' end) || p_item, v_reason, jsonb_build_object('look', p_item, 'give', p_qty > 0));
    return jsonb_build_object('item', p_item, 'owned', p_qty > 0);
  end if;

  if not (p_item = any (private.admin_item_ids())) then raise exception 'Unknown item' using errcode = '22023'; end if;
  select qty into v_have from public.player_items where user_id = p_id and item = p_item for update;
  v_have := coalesce(v_have, 0);
  v_new := v_have + p_qty;
  if v_new < 0 then raise exception 'They only have %', v_have using errcode = '22023'; end if;
  if v_new > 99 then raise exception 'A player can hold up to 99 (they have %)', v_have using errcode = '22023'; end if;
  insert into public.player_items as i (user_id, item, qty) values (p_id, p_item, v_new)
  on conflict (user_id, item) do update set qty = v_new;
  perform private.admin_log('player.item', 'player', p_id::text,
    (case when p_qty > 0 then 'Gave ' else 'Took ' end) || abs(p_qty) || ' × ' || p_item, v_reason,
    jsonb_build_object('item', p_item, 'qty', p_qty, 'after', v_new));
  return jsonb_build_object('item', p_item, 'qty', v_new);
end $$;

-- The looks and items the panel can give, with what this player already has.
create or replace function public.admin_item_catalog()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('wallet.view');
  return jsonb_build_object(
    'items', to_jsonb(private.admin_item_ids()),
    'looks', (select coalesce(jsonb_agg(jsonb_build_object('kind', s.kind, 'id', s.id, 'price', s.price, 'level', s.lvl, 'need', s.need)
               order by s.kind, s.price nulls last, s.id), '[]') from private.shop_items() s where s.price is distinct from 0));
end $$;

-- ---------- bans, mutes, sign-out ----------
-- Bans for p_hours (87600 = for good). They're signed out everywhere and can't sign in, chat or play until it ends.
create or replace function public.admin_player_ban(p_id uuid, p_hours integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_reason text; v_until timestamptz;
begin
  perform private.admin_require('players.ban');
  perform private.admin_check_player(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if coalesce(p_hours, 0) not between 1 and 87600 then raise exception 'Choose how long' using errcode = '22023'; end if;
  v_until := now() + make_interval(hours => p_hours);
  update auth.users set banned_until = v_until where id = p_id;
  delete from auth.sessions where user_id = p_id;
  perform private.admin_log('player.ban', 'player', p_id::text,
    'Banned ' || private.admin_hours_text(p_hours),
    v_reason, jsonb_build_object('hours', p_hours, 'until', v_until));
  return private.admin_player_json(p_id);
end $$;

create or replace function public.admin_player_unban(p_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_require('players.ban');
  perform private.admin_check_player(p_id);
  update auth.users set banned_until = null where id = p_id and banned_until is not null;
  if not found then raise exception 'They aren''t banned' using errcode = '22023'; end if;
  perform private.admin_log('player.unban', 'player', p_id::text, 'Lifted the ban', p_reason);
  return private.admin_player_json(p_id);
end $$;

create or replace function public.admin_player_mute(p_id uuid, p_hours integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_reason text; v_until timestamptz;
begin
  perform private.admin_require('players.ban');
  perform private.admin_check_player(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if coalesce(p_hours, 0) not between 1 and 87600 then raise exception 'Choose how long' using errcode = '22023'; end if;
  v_until := now() + make_interval(hours => p_hours);
  insert into public.player_mutes as m (user_id, until, reason, by_id, at) values (p_id, v_until, v_reason, (select auth.uid()), now())
  on conflict (user_id) do update set until = excluded.until, reason = excluded.reason, by_id = excluded.by_id, at = excluded.at;
  perform private.admin_log('player.mute', 'player', p_id::text,
    'Muted in chat ' || private.admin_hours_text(p_hours),
    v_reason, jsonb_build_object('hours', p_hours, 'until', v_until));
  return private.admin_player_json(p_id);
end $$;

create or replace function public.admin_player_unmute(p_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.admin_require('players.ban');
  perform private.admin_check_player(p_id);
  delete from public.player_mutes where user_id = p_id and until > now();
  if not found then raise exception 'They aren''t muted' using errcode = '22023'; end if;
  perform private.admin_log('player.unmute', 'player', p_id::text, 'Unmuted in chat', p_reason);
  return private.admin_player_json(p_id);
end $$;

-- Ends every sign-in. They can sign in again (unless banned).
create or replace function public.admin_player_sign_out(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  perform private.admin_require('players.ban');
  perform private.admin_check_player(p_id);
  delete from auth.sessions where user_id = p_id;
  get diagnostics v_n = row_count;
  perform private.admin_log('player.sign_out', 'player', p_id::text, format('Signed out of %s session%s', v_n, case when v_n = 1 then '' else 's' end));
  return jsonb_build_object('sessions', v_n);
end $$;

-- ---------- access ----------
revoke all on function private.chat_guard(), private.admin_item_ids(), private.admin_player_json(uuid), private.admin_check_player(uuid),
  private.admin_need_reason(text), private.admin_hours_text(int) from public, anon, authenticated;

do $$ declare f text; begin
  foreach f in array array[
    'public.admin_players_list(text, integer, text, text, text, text)', 'public.admin_player_get(uuid)',
    'public.admin_player_games(uuid, text, integer)', 'public.admin_player_wallet(uuid, text, integer)',
    'public.admin_player_friends(uuid)', 'public.admin_player_chat(uuid, text, integer)',
    'public.admin_player_notes(uuid)', 'public.admin_player_note_add(uuid, text)', 'public.admin_player_note_delete(bigint)',
    'public.admin_player_rename(uuid, text, text)', 'public.admin_player_photo_reset(uuid, text)',
    'public.admin_player_wallet_adjust(uuid, integer, integer, text, text, text)', 'public.admin_player_item(uuid, text, integer, text)',
    'public.admin_item_catalog()',
    'public.admin_player_ban(uuid, integer, text)', 'public.admin_player_unban(uuid, text)',
    'public.admin_player_mute(uuid, integer, text)', 'public.admin_player_unmute(uuid, text)', 'public.admin_player_sign_out(uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
