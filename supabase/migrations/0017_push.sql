-- Push notifications: "Your turn", "Your match is ready", "Ali invited you", and
-- "Tournament starts in 10 minutes" for tournaments with a start time.
--
-- Phones subscribe from the app (public.push_subscribe). When something happens, the database sends
-- the message and the subscriptions to the send-push Edge Function (supabase/functions/send-push),
-- which delivers it with the VAPID keys. Nothing here can stop a game: if the function or pg_net
-- isn't set up yet, the database simply skips sending.
--
-- Setup (see docs/push-notifications.md): deploy the function, then fill in private.push_config.
-- The 10-minute reminders need the pg_cron extension; this file turns it on when it can.

do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net is not available: %', sqlerrm; end $$;
do $$ begin create extension if not exists pg_cron; exception when others then raise notice 'pg_cron is not available: %', sqlerrm; end $$;

-- ---------- tables ----------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) < 1000),
  p256dh text not null check (char_length(p256dh) < 200),
  auth text not null check (char_length(auth) < 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- Where to send, and the secret the function checks. Only the database can read it.
create table if not exists private.push_config (
  id int primary key default 1 check (id = 1),
  function_url text not null,
  hook_secret text not null
);
revoke all on private.push_config from public, anon, authenticated;

-- When each person last got each kind of message, so a fast game doesn't buzz their phone every few seconds.
create table if not exists private.push_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  tag text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, tag)
);
revoke all on private.push_log from public, anon, authenticated;

alter table public.tournaments add column if not exists starts_at timestamptz, add column if not exists reminded boolean not null default false;

-- ---------- sending ----------
-- Sends one message to some players. p_gap: skip anyone who got a message with the same tag this recently.
create or replace function private.push(p_users uuid[], p_title text, p_body text, p_url text, p_tag text, p_gap interval default interval '0')
returns void language plpgsql security definer set search_path = '' as $$
declare c private.push_config; v_users uuid[]; v_subs jsonb;
begin
  select * into c from private.push_config where id = 1;
  if not found or p_users is null then return; end if;
  select array_agg(u) into v_users from unnest(p_users) u
  where u is not null and u is distinct from (select auth.uid())
    and exists (select 1 from public.push_subscriptions s where s.user_id = u)
    and not exists (select 1 from private.push_log l where l.user_id = u and l.tag = p_tag and l.sent_at > now() - p_gap);
  if v_users is null then return; end if;
  insert into private.push_log (user_id, tag) select u, p_tag from unnest(v_users) u
  on conflict (user_id, tag) do update set sent_at = now();
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth)))
    into v_subs from public.push_subscriptions where user_id = any (v_users);
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 4000)'
    using c.function_url,
          jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_tag, 'subscriptions', v_subs),
          jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', c.hook_secret);
exception when others then
  raise warning 'push skipped: %', sqlerrm;
end;
$$;

-- Your turn in a room (at most one every 2 minutes per room).
create or replace function private.push_turn()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if new.status = 'playing' and new.turn_seat is not null and new.turn_seat is distinct from old.turn_seat then
    select user_id into v_uid from public.room_players where room_id = new.id and seat = new.turn_seat;
    perform private.push(array[v_uid], 'Your turn', 'Roll the dice in ' || new.name, '#/room/' || new.code, 'turn:' || new.id, interval '2 minutes');
  end if;
  return new;
end;
$$;
drop trigger if exists push_turn on public.game_rooms;
create trigger push_turn after update of turn_seat, status on public.game_rooms for each row execute function private.push_turn();

-- Your tournament match is ready (at most one every 10 minutes per tournament, since a league draws them all at once).
create or replace function private.push_match()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status is distinct from 'ready') and new.p1_id is not null and new.p2_id is not null then
    select * into t from public.tournaments where id = new.tournament_id;
    perform private.push(array[new.p1_id], 'Your match is ready', private.stage_label(t.format, t.rounds, new.round) || ' in ' || t.name || ' against ' || new.p2_name,
      '#/t/' || t.code, 'match:' || t.id, interval '10 minutes');
    perform private.push(array[new.p2_id], 'Your match is ready', private.stage_label(t.format, t.rounds, new.round) || ' in ' || t.name || ' against ' || new.p1_name,
      '#/t/' || t.code, 'match:' || t.id, interval '10 minutes');
  end if;
  return new;
end;
$$;
drop trigger if exists push_match on public.tournament_matches;
create trigger push_match after insert or update of status on public.tournament_matches for each row execute function private.push_match();

-- A friend invited you to a room or tournament (an invite sent again updates created_at, so it counts too).
create or replace function private.push_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.push(array[new.to_id], new.from_name || ' invited you',
    case when new.kind = 'tournament' then 'Join the tournament ' else 'Join the room ' end || new.title,
    case when new.kind = 'tournament' then '#/t/' else '#/join/' end || new.code, 'invite:' || new.code, interval '1 minute');
  return new;
end;
$$;
drop trigger if exists push_invite on public.game_invites;
create trigger push_invite after insert or update of created_at on public.game_invites for each row execute function private.push_invite();

-- ---------- tournament start times ----------
-- The organiser can set when the tournament starts. Everyone in it gets a reminder 10 minutes before.
create or replace function public.tournament_schedule(p_t uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> (select auth.uid()) then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if p_at is not null and (p_at < now() or p_at > now() + interval '60 days') then raise exception 'Pick a time in the next 60 days'; end if;
  update public.tournaments set starts_at = p_at, reminded = false, updated_at = now() where id = p_t;
end;
$$;

-- Runs every minute (pg_cron).
create or replace function private.push_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  for t in select * from public.tournaments where status = 'registration' and not reminded
             and starts_at is not null and starts_at <= now() + interval '10 minutes' and starts_at > now() - interval '5 minutes'
  loop
    update public.tournaments set reminded = true where id = t.id;
    perform private.push(array(select user_id from public.tournament_players where tournament_id = t.id),
      t.name || ' starts in 10 minutes', 'Get ready. The organiser makes the draw soon.', '#/t/' || t.code, 'start:' || t.id);
  end loop;
end;
$$;

do $$ begin
  perform cron.unschedule('game-night-reminders') where exists (select 1 from cron.job where jobname = 'game-night-reminders');
  perform cron.schedule('game-night-reminders', '* * * * *', 'select private.push_reminders()');
exception when others then raise notice 'Reminders are not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- what the app calls ----------
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Unknown push address'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = v_uid, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- Keep the 10 newest devices per person.
  delete from public.push_subscriptions where user_id = v_uid and id not in
    (select id from public.push_subscriptions where user_id = v_uid order by created_at desc limit 10);
end;
$$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = (select auth.uid());
$$;

-- ---------- privileges ----------
revoke all on function private.push(uuid[], text, text, text, text, interval), private.push_turn(), private.push_match(),
  private.push_invite(), private.push_reminders() from public, anon, authenticated;
revoke all on function public.push_subscribe(text, text, text), public.push_unsubscribe(text), public.tournament_schedule(uuid, timestamptz) from public, anon;
grant execute on function public.push_subscribe(text, text, text), public.push_unsubscribe(text), public.tournament_schedule(uuid, timestamptz) to authenticated;
