-- Admin panel: keep the game's bots out of the players list and the dashboard.
-- Run after 0041_admin_players.sql. Safe to run again.
--
-- Bots (see 0024_room_bots.sql) are real accounts, so they showed up as players. Now the players list hides them
-- unless you tick "Show bots", the dashboard leaves them out of its numbers, and staff can't ban, mute or pay one.

-- A bot is an account in bot_settings, or one made with "bot": true in its sign-in details.
create or replace function private.admin_is_bot(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bot_settings b where b.user_id = p_user)
      or exists (select 1 from auth.users u where u.id = p_user and coalesce(u.raw_user_meta_data ->> 'bot', '') = 'true')
$$;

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
    'bot', private.admin_is_bot(u.id),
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

create or replace function private.admin_check_player(p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Player not found' using errcode = 'P0002';
  end if;
  if private.admin_is_bot(p_user) then
    raise exception 'That''s one of the game''s bots, not a player' using errcode = '42501', hint = 'bot';
  end if;
  if p_user = (select auth.uid()) then
    raise exception 'You can''t do this to your own account' using errcode = '42501', hint = 'self';
  end if;
  if exists (select 1 from public.admin_staff s where s.user_id = p_user and s.status = 'active')
     and not private.admin_is_owner((select auth.uid())) then
    raise exception 'Only an owner can do this to a staff member' using errcode = '42501', hint = 'owner';
  end if;
end $$;

-- The list gains p_bots (off unless asked for). The old version without it is replaced.
drop function if exists public.admin_players_list(text, integer, text, text, text, text);
create or replace function public.admin_players_list(p_cursor text default null, p_limit integer default 30, p_q text default '',
  p_kind text default '', p_state text default '', p_sort text default 'newest', p_bots boolean default false)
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
      and (coalesce(p_bots, false) or not private.admin_is_bot(u.id))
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

create or replace function public.admin_dashboard(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int := least(greatest(coalesce(p_days, 7), 1), 90);
  v_today date := private.today();
  v_from date := v_today - (v_days - 1);           -- this window: v_from .. today (Karachi days)
  v_prev date := v_from - v_days;                  -- the window before: v_prev .. v_from - 1
  v_t0 timestamptz := v_from::timestamp at time zone 'Asia/Karachi';
  v_tp timestamptz := v_prev::timestamp at time zone 'Asia/Karachi';
  v_cur jsonb; v_old jsonb; v_rows jsonb;
begin
  perform private.admin_require('dashboard.view');

  -- Per day: games finished, players who finished one, new players, and of those new players how many
  -- finished a game the next day. Days are Karachi days; both windows at once.
  select coalesce(jsonb_agg(to_jsonb(d) order by d.day), '[]') into v_rows from (
    select g.day,
      (select count(*) from public.game_results r where (r.finished_at at time zone 'Asia/Karachi')::date = g.day) as games,
      (select count(distinct x) from public.game_results r, unnest(r.player_ids) x where (r.finished_at at time zone 'Asia/Karachi')::date = g.day) as active,
      (select count(*) from public.profiles p where (p.created_at at time zone 'Asia/Karachi')::date = g.day and not private.admin_is_bot(p.user_id)) as signups,
      (select count(*) from public.profiles p where (p.created_at at time zone 'Asia/Karachi')::date = g.day and g.day < v_today and not private.admin_is_bot(p.user_id)
         and exists (select 1 from public.game_results r where p.user_id = any (r.player_ids) and (r.finished_at at time zone 'Asia/Karachi')::date = g.day + 1)) as came_back,
      (select count(*) from public.profiles p where (p.created_at at time zone 'Asia/Karachi')::date = g.day and g.day < v_today and not private.admin_is_bot(p.user_id)) as eligible
    from (select (v_prev + i)::date as day from generate_series(0, v_days * 2 - 1) i) g) d;

  select jsonb_build_object('games', coalesce(sum((e ->> 'games')::int), 0), 'active', coalesce(round(avg((e ->> 'active')::int)), 0),
      'signups', coalesce(sum((e ->> 'signups')::int), 0), 'cameBack', coalesce(sum((e ->> 'came_back')::int), 0),
      'cameBackEligible', coalesce(sum((e ->> 'eligible')::int), 0),
      'players', (select count(distinct x) from public.game_results r, unnest(r.player_ids) x where r.finished_at >= v_t0))
    into v_cur from jsonb_array_elements(v_rows) e where (e ->> 'day')::date >= v_from;
  select jsonb_build_object('games', coalesce(sum((e ->> 'games')::int), 0), 'active', coalesce(round(avg((e ->> 'active')::int)), 0),
      'signups', coalesce(sum((e ->> 'signups')::int), 0), 'cameBack', coalesce(sum((e ->> 'came_back')::int), 0),
      'cameBackEligible', coalesce(sum((e ->> 'eligible')::int), 0),
      'players', (select count(distinct x) from public.game_results r, unnest(r.player_ids) x where r.finished_at >= v_tp and r.finished_at < v_t0))
    into v_old from jsonb_array_elements(v_rows) e where (e ->> 'day')::date < v_from;

  return jsonb_build_object(
    'generatedAt', now(),
    'days', v_days,
    'current', v_cur,
    'previous', v_old,
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', e ->> 'day', 'games', (e ->> 'games')::int, 'active', (e ->> 'active')::int,
        'signups', (e ->> 'signups')::int) order by e ->> 'day'), '[]')
      from jsonb_array_elements(v_rows) e where (e ->> 'day')::date >= v_from),
    'live', jsonb_build_object(
      'online', (select count(*) from public.player_progress g where g.last_seen >= now() - interval '5 minutes' and not private.admin_is_bot(g.user_id)),
      'playingNow', (select count(*) from public.game_rooms r where r.status = 'playing' and r.updated_at > now() - interval '10 minutes'),
      'lobbiesNow', (select count(*) from public.game_rooms r where r.status = 'lobby' and r.updated_at > now() - interval '30 minutes'),
      'staffOnline', (select count(*) from public.admin_staff s where s.last_seen_at > now() - interval '15 minutes')),
    'totals', jsonb_build_object(
      'players', (select count(*) from public.profiles p join auth.users u on u.id = p.user_id where not coalesce(u.is_anonymous, false) and not private.admin_is_bot(p.user_id)),
      'guests', (select count(*) from auth.users u where coalesce(u.is_anonymous, false)),
      'coins', (select coalesce(sum(g.coins), 0) from public.player_progress g where not private.admin_is_bot(g.user_id)),
      'gems', (select coalesce(sum(g.gems), 0) from public.player_progress g where not private.admin_is_bot(g.user_id)),
      'clubs', (select count(*) from public.clubs),
      'tournamentsOpen', (select count(*) from public.tournaments t where t.status in ('registration', 'playing'))),
    'errorsDay', (select count(*) from public.client_errors e where e.at > now() - interval '24 hours'),
    'byGame', (select coalesce(jsonb_agg(jsonb_build_object('game', z.game, 'games', z.n) order by z.n desc), '[]')
      from (select r.game, count(*) n from public.game_results r where r.finished_at >= v_t0 group by r.game) z),
    'recentGames', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'game', r.game, 'roomName', r.room_name, 'finishedAt', r.finished_at,
        'players', jsonb_array_length(r.players), 'winners', to_jsonb(r.winner_names)) order by r.finished_at desc), '[]')
      from (select * from public.game_results r order by r.finished_at desc limit 8) r),
    'newPlayers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.user_id, 'name', p.name, 'avatarPath', p.avatar_path, 'createdAt', p.created_at)
        order by p.created_at desc), '[]')
      from (select * from public.profiles p where not private.admin_is_bot(p.user_id) order by p.created_at desc limit 8) p));
end $$;

revoke all on function private.admin_is_bot(uuid) from public, anon, authenticated;
revoke all on function public.admin_players_list(text, integer, text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_players_list(text, integer, text, text, text, text, boolean) to authenticated;
revoke all on function public.admin_dashboard(integer) from public, anon;
grant execute on function public.admin_dashboard(integer) to authenticated;
