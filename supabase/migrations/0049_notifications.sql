-- 0049: the notification center (the bell). Run this once in the Supabase SQL editor, after 0001-0048. Safe to run twice.
--
-- Every player gets an inbox. Things that happen in the game put a line in it, whether or not the game is open:
--   friends:  a friend request, a request accepted
--   games:    an invite to a room or tournament, your tournament match is ready, a tournament starts in 10 minutes,
--             a tournament you played in has finished
--   rewards:  a reward waiting in your stash (season, level, tournament prize, challenges), today's daily reward,
--             your place in a finished season
--   news:     every message sent from the admin panel (Push), new announcements, club changes, report outcomes, chat mutes
-- Each line opens a screen of the game (href), is read or unread, and can be hidden (swiped away). Read and hidden live
-- here, so every phone and computer you're signed in on shows the same inbox, live (Realtime). Bots get nothing.
-- Lines older than 60 days, and hidden ones after 7 days, are cleaned up every night.

-- ---------- the inbox ----------
create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  cat text not null check (cat in ('friends', 'games', 'rewards', 'news')),
  kind text not null check (char_length(kind) between 1 and 40),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 400),
  href text not null default '#/' check (href ~ '^#/[A-Za-z0-9/_.-]*$'),
  data jsonb not null default '{}'::jsonb,
  ref text check (char_length(ref) <= 120),      -- one line per ref: the same thing again moves it to the top as unread
  created_at timestamptz not null default now(),
  read_at timestamptz,
  hidden_at timestamptz
);
create unique index if not exists notifications_ref_idx on public.notifications (user_id, ref);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null and hidden_at is null;
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;
drop policy if exists "players read their notifications" on public.notifications;
create policy "players read their notifications" on public.notifications for select to authenticated using (user_id = (select auth.uid()));

do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; when others then raise notice 'Realtime for notifications: %', sqlerrm;
end $$;

-- ---------- writing ----------
-- Puts one line in each player's inbox. Never stops what called it: any problem is only a warning.
create or replace function private.notify(p_users uuid[], p_cat text, p_kind text, p_title text, p_body text, p_href text,
  p_data jsonb default '{}'::jsonb, p_ref text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if p_users is null or cardinality(p_users) = 0 then return 0; end if;
  insert into public.notifications as n (user_id, cat, kind, title, body, href, data, ref)
  select distinct u, p_cat, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 400),
    case when coalesce(p_href, '') ~ '^#/[A-Za-z0-9/_.-]*$' then p_href else '#/' end, coalesce(p_data, '{}'::jsonb), p_ref
  from unnest(p_users) u
  where u is not null and exists (select 1 from auth.users x where x.id = u) and not private.admin_is_bot(u)
  on conflict (user_id, ref) do update set cat = excluded.cat, kind = excluded.kind, title = excluded.title, body = excluded.body,
    href = excluded.href, data = excluded.data, created_at = now(), read_at = null, hidden_at = null;
  get diagnostics v_n = row_count;
  return v_n;
exception when others then
  raise warning 'notification skipped: %', sqlerrm;
  return 0;
end;
$$;

-- ---------- what puts lines in ----------
create or replace function private.notify_friend()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    v_name := coalesce((select p.name from public.profiles p where p.user_id = new.requester_id), 'A player');
    perform private.notify(array[new.addressee_id], 'friends', 'friend_request', v_name || ' sent you a friend request', 'Tap to accept or decline.',
      '#/friends', jsonb_build_object('name', v_name, 'user', new.requester_id), 'freq:' || new.requester_id);
  elsif tg_op = 'UPDATE' and new.status = 'accepted' and old.status is distinct from 'accepted' then
    v_name := coalesce((select p.name from public.profiles p where p.user_id = new.addressee_id), 'A player');
    perform private.notify(array[new.requester_id], 'friends', 'friend_accepted', v_name || ' accepted your friend request', 'You''re friends now. Invite them to a game.',
      '#/u/' || new.addressee_id, jsonb_build_object('name', v_name, 'user', new.addressee_id), 'facc:' || new.addressee_id);
    -- The request line in the other inbox is done with.
    update public.notifications set read_at = coalesce(read_at, now()) where user_id = new.addressee_id and ref = 'freq:' || new.requester_id;
  end if;
  return new;
end;
$$;
drop trigger if exists notify_friend on public.friendships;
create trigger notify_friend after insert or update of status on public.friendships for each row execute function private.notify_friend();

create or replace function private.notify_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array[new.to_id], 'games', 'invite', new.from_name || ' invited you',
    case when new.kind = 'tournament' then 'Join the tournament ' else 'Join the room ' end || new.title,
    case when new.kind = 'tournament' then '#/t/' else '#/join/' end || new.code,
    jsonb_build_object('name', new.from_name, 'kind', new.kind, 'title', new.title), 'invite:' || new.code);
  return new;
end;
$$;
drop trigger if exists notify_invite on public.game_invites;
create trigger notify_invite after insert or update of created_at on public.game_invites for each row execute function private.notify_invite();

create or replace function private.notify_match()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status is distinct from 'ready') and new.p1_id is not null and new.p2_id is not null then
    select * into t from public.tournaments where id = new.tournament_id;
    perform private.notify(array[new.p1_id], 'games', 'match_ready', 'Your match is ready', t.name || ' against ' || new.p2_name, '#/t/' || t.code,
      jsonb_build_object('name', new.p2_name, 'title', t.name), 'match:' || new.id);
    perform private.notify(array[new.p2_id], 'games', 'match_ready', 'Your match is ready', t.name || ' against ' || new.p1_name, '#/t/' || t.code,
      jsonb_build_object('name', new.p1_name, 'title', t.name), 'match:' || new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists notify_match on public.tournament_matches;
create trigger notify_match after insert or update of status on public.tournament_matches for each row execute function private.notify_match();

-- A tournament about to start (the 10-minute reminder sets reminded) or finished.
create or replace function private.notify_tournament()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_users uuid[];
begin
  select array_agg(user_id) into v_users from public.tournament_players where tournament_id = new.id;
  if new.reminded and not old.reminded and new.status = 'registration' then
    perform private.notify(v_users, 'games', 'tournament_soon', new.name || ' starts in 10 minutes', 'Get ready. The organiser makes the draw soon.',
      '#/t/' || new.code, jsonb_build_object('title', new.name), 'tsoon:' || new.id);
  elsif new.status = 'finished' and old.status is distinct from 'finished' then
    perform private.notify(v_users, 'games', 'tournament_done', new.name || ' has finished',
      case when new.champion_name is not null then new.champion_name || ' is the champion.' when new.winner_club is not null then 'See the final table.' else 'See how it ended.' end,
      '#/t/' || new.code, jsonb_build_object('title', new.name, 'name', new.champion_name), 'tdone:' || new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists notify_tournament on public.tournaments;
create trigger notify_tournament after update of reminded, status on public.tournaments for each row execute function private.notify_tournament();

-- A reward in the stash. Daily challenges make one line a day, not one per challenge.
create or replace function private.notify_stash()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_kind text := split_part(new.source, ':', 1); v_title text; v_ref text := 'stash:' || new.id;
  v_what text := concat_ws(' + ', case when new.coins > 0 then new.coins || ' coins' end, case when new.gems > 0 then new.gems || ' gems' end,
    case when new.qty > 0 then new.qty || ' items' end);
begin
  v_title := case v_kind
    when 'season' then 'Your season reward is waiting'
    when 'level' then 'Level ' || split_part(new.source, ':', 2) || ' reward is waiting'
    when 'prize' then 'Your tournament prize is waiting'
    when 'champion' then 'Your champion''s reward is waiting'
    when 'challenge' then 'Challenge rewards are waiting'
    when 'all_challenges' then 'Bonus for all challenges is waiting'
    when 'gift_box' then 'A gift is waiting'
    else 'A reward is waiting' end;
  if v_kind = 'challenge' then v_ref := 'stash:challenge:' || private.today(); v_what := 'Claim them in your stash.'; end if;
  perform private.notify(array[new.user_id], 'rewards', 'stash', v_title, coalesce(nullif(v_what, ''), 'Claim it in your stash.'), '#/stash',
    jsonb_build_object('source', new.source, 'coins', new.coins, 'gems', new.gems), v_ref);
  return new;
end;
$$;
drop trigger if exists notify_stash on public.stash;
create trigger notify_stash after insert on public.stash for each row execute function private.notify_stash();

-- A stash reward claimed (here or on another phone): its line counts as read.
create or replace function private.notify_stash_claimed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.claimed_at is not null and old.claimed_at is null
     and not exists (select 1 from public.stash s where s.user_id = new.user_id and s.claimed_at is null) then
    update public.notifications set read_at = now() where user_id = new.user_id and cat = 'rewards' and kind = 'stash' and read_at is null;
  end if;
  return new;
end;
$$;
drop trigger if exists notify_stash_claimed on public.stash;
create trigger notify_stash_claimed after update of claimed_at on public.stash for each row execute function private.notify_stash_claimed();

create or replace function private.notify_season()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array[new.user_id], 'rewards', 'season_place', 'Season ' || new.season || ' is over',
    'You finished #' || new.place || ' with ' || new.points || ' points.', '#/season/past',
    jsonb_build_object('season', new.season, 'place', new.place, 'points', new.points), 'season:' || new.season);
  return new;
end;
$$;
drop trigger if exists notify_season on public.season_awards;
create trigger notify_season after insert on public.season_awards for each row execute function private.notify_season();

-- Club changes made by someone else: removed, made the owner.
create or replace function private.notify_club()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.clubs;
begin
  if tg_op = 'DELETE' then
    if old.user_id is distinct from (select auth.uid()) then
      select * into c from public.clubs where id = old.club_id;
      perform private.notify(array[old.user_id], 'news', 'club_removed',
        case when c.id is null then 'Your club was closed' else 'You were removed from ' || c.name end, 'You can join or start another club.', '#/clubs',
        jsonb_build_object('title', c.name), 'club:' || old.club_id);
    end if;
    return old;
  end if;
  if new.role = 'owner' and old.role is distinct from 'owner' and new.user_id is distinct from (select auth.uid()) then
    select * into c from public.clubs where id = new.club_id;
    perform private.notify(array[new.user_id], 'news', 'club_owner', 'You now own ' || coalesce(c.name, 'your club'), 'You can invite players and run club games.',
      '#/club/' || coalesce(c.code, ''), jsonb_build_object('title', c.name), 'club:' || new.club_id);
  end if;
  return new;
end;
$$;
drop trigger if exists notify_club on public.club_members;
create trigger notify_club after delete or update of role on public.club_members for each row execute function private.notify_club();

-- A report you made was looked at. No details about the other player.
create or replace function private.notify_report()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('resolved', 'dismissed') and old.status = 'open' then
    perform private.notify(array[new.reporter_id], 'news', 'report_done', 'Thanks for your report', 'Our team looked into it. Reports help keep Game Night friendly.',
      '#/', '{}'::jsonb, 'report:' || new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists notify_report on public.player_reports;
create trigger notify_report after update of status on public.player_reports for each row execute function private.notify_report();

create or replace function private.notify_mute()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.until > now() then
    perform private.notify(array[new.user_id], 'news', 'muted', 'Chat is off for you for now',
      'You can chat again on ' || to_char(new.until at time zone 'Asia/Karachi', 'DD Mon at HH12:MI AM') || '.', '#/',
      jsonb_build_object('until', new.until), 'mute');
  end if;
  return new;
end;
$$;
drop trigger if exists notify_mute on public.player_mutes;
create trigger notify_mute after insert or update of until on public.player_mutes for each row execute function private.notify_mute();

-- A new announcement that is live now goes to every player's inbox too.
create or replace function private.notify_announcement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.active and new.starts_at <= now() + interval '1 minute' and (new.ends_at is null or new.ends_at > now()) then
    perform private.notify(array(select p.user_id from public.profiles p), 'news', 'announcement', new.title, new.body,
      coalesce(new.cta_href, '#/'), jsonb_build_object('tone', new.tone), 'ann:' || new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists notify_announcement on public.app_announcements;
create trigger notify_announcement after insert on public.app_announcements for each row execute function private.notify_announcement();

-- Every morning (10 AM Pakistan time): players seen this week who haven't taken today's daily reward.
-- One line that comes back to the top each day, so it never piles up.
create or replace function private.notify_daily()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array(select g.user_id from public.player_progress g
      where g.last_seen > now() - interval '7 days' and (g.last_claim is null or g.last_claim < private.today())),
    'rewards', 'daily', 'Your daily reward is ready', 'Claim it before midnight to keep your streak.', '#/activities/daily', '{}'::jsonb, 'daily');
end;
$$;

-- A daily reward taken: the reminder counts as read.
create or replace function private.notify_daily_claimed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.last_claim is distinct from old.last_claim then
    update public.notifications set read_at = now() where user_id = new.user_id and ref = 'daily' and read_at is null;
  end if;
  return new;
end;
$$;
drop trigger if exists notify_daily_claimed on public.player_progress;
create trigger notify_daily_claimed after update of last_claim on public.player_progress for each row execute function private.notify_daily_claimed();

create or replace function private.clean_notifications()
returns void language sql security definer set search_path = '' as $$
  delete from public.notifications where created_at < now() - interval '60 days' or hidden_at < now() - interval '7 days';
$$;

do $$ begin
  perform cron.unschedule('game-night-daily-note') where exists (select 1 from cron.job where jobname = 'game-night-daily-note');
  perform cron.schedule('game-night-daily-note', '0 5 * * *', 'select private.notify_daily()');
  perform cron.unschedule('game-night-notes-clean') where exists (select 1 from cron.job where jobname = 'game-night-notes-clean');
  perform cron.schedule('game-night-notes-clean', '47 3 * * *', 'select private.clean_notifications()');
exception when others then raise notice 'Daily reminders are not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- what the game calls ----------
-- The newest 30 lines (older ones with p_before), in one category or all.
create or replace function public.notif_list(p_cat text default null, p_before bigint default null, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'cat', n.cat, 'kind', n.kind, 'title', n.title, 'body', n.body, 'href', n.href,
        'data', n.data, 'at', n.created_at, 'read', n.read_at is not null) order by n.created_at desc, n.id desc)
      from (select * from public.notifications x
            where x.user_id = (select auth.uid()) and x.hidden_at is null and (p_cat is null or x.cat = p_cat)
              and (p_before is null or (x.created_at, x.id) < (select y.created_at, y.id from public.notifications y where y.id = p_before))
            order by x.created_at desc, x.id desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) n), '[]'::jsonb),
    'unread', (select jsonb_object_agg(c, k) from (select cat c, count(*) k from public.notifications
      where user_id = (select auth.uid()) and read_at is null and hidden_at is null group by cat) u));
$$;

create or replace function public.notif_unread()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.notifications where user_id = (select auth.uid()) and read_at is null and hidden_at is null;
$$;

-- Read or unread (p_read false) some lines.
create or replace function public.notif_read(p_ids bigint[], p_read boolean default true)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = case when p_read then coalesce(read_at, now()) end
  where user_id = (select auth.uid()) and id = any (p_ids);
$$;

-- Everything read, or one category.
create or replace function public.notif_read_all(p_cat text default null)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
  where user_id = (select auth.uid()) and read_at is null and hidden_at is null and (p_cat is null or cat = p_cat);
$$;

-- Opening a screen any way (a push, a link, the menu) marks the lines that point at it as read.
create or replace function public.notif_seen_href(p_href text)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
  where user_id = (select auth.uid()) and read_at is null and href = p_href and href <> '#/';
$$;

-- Swipe away (p_hide false brings them back: Undo).
create or replace function public.notif_hide(p_ids bigint[], p_hide boolean default true)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set hidden_at = case when p_hide then now() end, read_at = case when p_hide then coalesce(read_at, now()) else read_at end
  where user_id = (select auth.uid()) and id = any (p_ids);
$$;

-- Clear every read line.
create or replace function public.notif_clear_read()
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update public.notifications set hidden_at = now() where user_id = (select auth.uid()) and read_at is not null and hidden_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------- admin panel: Push now also fills inboxes ----------
-- Inbox: every player in the group (not only those with notifications on). Phone: those with notifications on.
create or replace function private.admin_inbox_users(p_audience text, p_user uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.user_id), '{}') from public.profiles p
  where not private.admin_is_bot(p.user_id)
    and case p_audience
      when 'player' then p.user_id = p_user
      when 'active7' then exists (select 1 from public.player_progress g where g.user_id = p.user_id and g.last_seen > now() - interval '7 days')
      else true end
$$;

drop function if exists public.admin_push_send(text, text, text, text, uuid, text);
create or replace function public.admin_push_send(p_audience text, p_title text, p_body text, p_url text default null, p_user uuid default null,
  p_reason text default null, p_inbox boolean default true, p_phone boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_users uuid[] := '{}'; v_inbox uuid[] := '{}'; v_title text := nullif(btrim(coalesce(p_title, '')), ''); v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_url text := coalesce(nullif(btrim(coalesce(p_url, '')), ''), '#/'); v_devices int := 0; v_id bigint; v_who text; v_n int := 0;
  v_me uuid := (select auth.uid()); v_claims text; v_sub text; v_phone boolean := coalesce(p_phone, true); v_in boolean := coalesce(p_inbox, true);
begin
  perform private.admin_require('ops.push');
  if p_audience not in ('all', 'active7', 'player') then raise exception 'Pick who gets it' using errcode = '22023'; end if;
  if p_audience = 'player' and p_user is null then raise exception 'Pick the player' using errcode = '22023'; end if;
  if v_title is null or char_length(v_title) > 60 then raise exception 'The title needs 1 to 60 characters' using errcode = '22023'; end if;
  if v_body is null or char_length(v_body) > 180 then raise exception 'The message needs 1 to 180 characters' using errcode = '22023'; end if;
  if v_url !~ '^#/[A-Za-z0-9/_-]*$' then raise exception 'It can only open a screen of the game, like #/tournaments' using errcode = '22023'; end if;
  if not v_phone and not v_in then raise exception 'Pick the inbox, phones or both' using errcode = '22023'; end if;
  if v_phone and not exists (select 1 from private.push_config) then
    if not v_in then raise exception 'Push notifications aren''t set up yet (see docs/push-notifications.md)' using errcode = '22023'; end if;
    v_phone := false;
  end if;
  if p_audience <> 'player' and exists (select 1 from public.admin_push_log l where l.audience <> 'player' and l.at > now() - interval '10 minutes') then
    raise exception 'A message went to many players in the last 10 minutes. Wait a little before sending another.' using errcode = '22023';
  end if;
  if v_phone then v_users := private.admin_push_users(p_audience, p_user); end if;
  if v_in then v_inbox := private.admin_inbox_users(p_audience, p_user); end if;
  if cardinality(v_users) = 0 and cardinality(v_inbox) = 0 then
    raise exception '%', case when p_audience = 'player' then 'This player hasn''t turned notifications on' else 'Nobody in this group has notifications on' end using errcode = '22023';
  end if;
  select count(*) into v_devices from public.push_subscriptions s where s.user_id = any (v_users);
  insert into public.admin_push_log (by_id, audience, title, body, url, players, devices)
  values (v_me, p_audience, v_title, v_body, v_url, greatest(cardinality(v_users), cardinality(v_inbox)), v_devices) returning id into v_id;
  if v_in then v_n := private.notify(v_inbox, 'news', 'news', v_title, v_body, v_url, '{}'::jsonb, 'news:' || v_id); end if;
  if v_phone and cardinality(v_users) > 0 then
    -- private.push sends to everyone but the caller; a test message to yourself goes too.
    perform private.push(v_users, v_title, v_body, v_url, 'news:' || v_id);
    if v_me = any (v_users) then
      v_claims := current_setting('request.jwt.claims', true);
      v_sub := current_setting('request.jwt.claim.sub', true);
      perform set_config('request.jwt.claims', '', true);
      perform set_config('request.jwt.claim.sub', '', true);
      perform private.push(array[v_me], v_title, v_body, v_url, 'news:' || v_id);
      perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
      perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
    end if;
  end if;
  v_who := case p_audience when 'player' then private.admin_name(p_user) when 'active7' then 'players active in the last 7 days' else 'every player' end;
  perform private.admin_log('push.send', case when p_audience = 'player' then 'player' else 'push' end, coalesce(p_user::text, v_id::text),
    'Sent "' || v_title || '" to ' || v_who || ' (' || v_n || ' inboxes, ' || cardinality(v_users) || ' with phone notifications)',
    p_reason, jsonb_build_object('body', v_body, 'url', v_url, 'devices', v_devices, 'inboxes', v_n));
  return jsonb_build_object('id', v_id, 'players', greatest(cardinality(v_users), v_n), 'inboxes', v_n, 'phones', cardinality(v_users), 'devices', v_devices);
end;
$$;

create or replace function public.admin_push_info()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can('ops.push') then perform private.admin_require('dashboard.view'); end if;
  return jsonb_build_object(
    'ready', exists (select 1 from private.push_config),
    'all', cardinality(private.admin_push_users('all', null)),
    'active7', cardinality(private.admin_push_users('active7', null)),
    'inboxAll', cardinality(private.admin_inbox_users('all', null)),
    'inboxActive7', cardinality(private.admin_inbox_users('active7', null)),
    'devices', (select count(*) from public.push_subscriptions s where not private.admin_is_bot(s.user_id)),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'by', case when l.by_id is null then null else private.admin_name(l.by_id) end,
        'audience', l.audience, 'title', l.title, 'body', l.body, 'url', l.url, 'players', l.players, 'devices', l.devices) order by l.at desc), '[]')
      from (select * from public.admin_push_log order by at desc limit 50) l));
end;
$$;

-- ---------- access ----------
revoke all on function private.notify(uuid[], text, text, text, text, text, jsonb, text), private.notify_friend(), private.notify_invite(),
  private.notify_match(), private.notify_tournament(), private.notify_stash(), private.notify_stash_claimed(), private.notify_season(),
  private.notify_club(), private.notify_report(), private.notify_mute(), private.notify_announcement(), private.notify_daily(),
  private.notify_daily_claimed(), private.clean_notifications(), private.admin_inbox_users(text, uuid) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array[
    'public.notif_list(text, bigint, int)', 'public.notif_unread()', 'public.notif_read(bigint[], boolean)', 'public.notif_read_all(text)',
    'public.notif_seen_href(text)', 'public.notif_hide(bigint[], boolean)', 'public.notif_clear_read()',
    'public.admin_push_info()', 'public.admin_push_send(text, text, text, text, uuid, text, boolean, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
