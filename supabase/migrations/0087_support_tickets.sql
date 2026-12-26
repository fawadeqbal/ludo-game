-- 0087: support tickets. A player writes to support in the app and both sides chat live; staff answer in the admin panel.
-- Run this once in the Supabase SQL editor, after 0086. Safe to run twice.
--
-- Additive: new tables, a new private folder ("support" in Storage), new functions and four new staff permissions.
-- Nothing the game or the panel uses today changes its meaning.
--
-- The stages: open (new, or the player wrote again) -> in_progress (someone has it) -> waiting (for the player)
--   -> resolved -> closed. A player who writes to a resolved ticket opens it again. A resolved one closes after 7 days,
--   and a closed one takes no more messages.
-- Who sees what: a player only ever reads their own tickets, and never the team's notes, who has the ticket or its
--   priority. Staff need tickets.view, and tickets.reply, tickets.assign and tickets.close to do something.
-- Live: the tickets and messages themselves are closed to everyone, and are read through the functions below, which check
--   who asks. Realtime only passes on support_live: which ticket changed and when, to the player it belongs to and to
--   staff who may see tickets. A note for the team never tells the player that something happened.
-- Pictures: up to 3 with a message, private, for saved accounts (guests write without them, as with profile photos).

-- ---------- permissions ----------
-- The whole catalog again, with "Support tickets" added.
create or replace function private.admin_catalog()
returns jsonb language sql immutable set search_path = '' as $$
  select '[
    {"key":"overview","label":"Overview","permissions":[
      {"key":"dashboard.view","label":"See the dashboard","description":"Players, games, coins and live numbers."}]},
    {"key":"players","label":"Players","permissions":[
      {"key":"players.view","label":"See players","description":"Search players and open their profiles, games and history."},
      {"key":"players.pii","label":"See e-mail addresses","description":"Shows players'' sign-in e-mails instead of a masked one.","sensitive":true},
      {"key":"players.edit","label":"Edit players","description":"Rename, reset a photo, add notes."},
      {"key":"players.ban","label":"Ban and mute","description":"Ban from the game, mute in chat, sign out everywhere.","sensitive":true}]},
    {"key":"wallet","label":"Wallet","permissions":[
      {"key":"wallet.view","label":"See wallets","description":"Coins, gems, items and the wallet history."},
      {"key":"wallet.adjust","label":"Adjust wallets","description":"Give or take coins, gems and items.","sensitive":true}]},
    {"key":"moderation","label":"Moderation","permissions":[
      {"key":"moderation.view","label":"See chat","description":"Read room chat to check reports."},
      {"key":"moderation.resolve","label":"Remove messages","description":"Delete chat messages."}]},
    {"key":"tickets","label":"Support tickets","permissions":[
      {"key":"tickets.view","label":"See support tickets","description":"Read what players write to support, with their pictures and the team''s notes."},
      {"key":"tickets.reply","label":"Answer tickets","description":"Write to players, add notes for the team, and take a ticket nobody has."},
      {"key":"tickets.assign","label":"Assign tickets","description":"Choose who handles a ticket and how urgent it is."},
      {"key":"tickets.close","label":"Resolve and close tickets","description":"Mark tickets resolved or closed, and open them again."}]},
    {"key":"economy","label":"Economy","permissions":[
      {"key":"economy.view","label":"See the economy","description":"Prices, shop, rewards and activities."},
      {"key":"economy.edit","label":"Edit the economy","description":"Change prices, shop items, rewards and activities.","sensitive":true}]},
    {"key":"competitive","label":"Competitive","permissions":[
      {"key":"competitive.view","label":"See seasons, tournaments and clubs","description":"Standings, brackets and club lists."},
      {"key":"seasons.edit","label":"Manage seasons","description":"Tier rewards, season rules and players'' points.","sensitive":true},
      {"key":"tournaments.manage","label":"Manage tournaments","description":"Cancel tournaments, award walkovers."},
      {"key":"clubs.manage","label":"Manage clubs","description":"Rename or close clubs, remove members."}]},
    {"key":"content","label":"Content","permissions":[
      {"key":"content.edit","label":"Edit app content","description":"App text, emotes, bots and announcements."}]},
    {"key":"ops","label":"Operations","permissions":[
      {"key":"ops.live","label":"Live rooms","description":"See rooms being played and close one."},
      {"key":"ops.settings","label":"App settings","description":"Feature switches, maintenance and sign-ups.","sensitive":true},
      {"key":"ops.push","label":"Send notifications","description":"Push notifications to players.","sensitive":true},
      {"key":"ops.errors","label":"Crash reports","description":"Errors from players'' phones."}]},
    {"key":"team","label":"Team","permissions":[
      {"key":"staff.view","label":"See staff","description":"Who can use this panel and their roles."},
      {"key":"staff.manage","label":"Manage staff","description":"Add people, change roles, disable access.","sensitive":true},
      {"key":"roles.manage","label":"Manage roles","description":"Create and edit custom roles.","sensitive":true},
      {"key":"audit.view","label":"See the audit log","description":"Every change made in this panel."}]}
  ]'::jsonb
$$;
-- The built-in roles get theirs. Owner and Admin have everything already, and custom roles are left alone.
do $$ declare r record; begin
  for r in select * from (values
    ('support', array['tickets.view', 'tickets.reply', 'tickets.assign', 'tickets.close']),
    ('moderator', array['tickets.view', 'tickets.reply']),
    ('viewer', array['tickets.view'])) v(key, perms)
  loop
    update public.admin_roles a set permissions = a.permissions || array(select x from unnest(r.perms) x where x <> all (a.permissions)), updated_at = now()
    where a.key = r.key and a.system and not (r.perms <@ a.permissions);
  end loop;
end $$;

-- ---------- tables ----------
create table if not exists public.support_tickets (
  id bigint generated always as identity (start with 1001) primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  topic text not null check (topic in ('account', 'coins', 'game', 'bug', 'player', 'other')),
  subject text not null check (char_length(subject) between 3 and 80),
  status text not null default 'open' check (status in ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  assigned_to uuid references auth.users(id) on delete set null,
  app text check (char_length(app) <= 120),      -- the app's version and phone (0081); empty in a browser
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),    -- the last message either side can see
  last_side text not null default 'player' check (last_side in ('player', 'staff')),
  needs_reply_since timestamptz default now(),   -- since when the player waits for an answer; null when they don't
  player_seen_at timestamptz not null default now(),
  staff_seen_at timestamptz,
  resolved_at timestamptz,
  closed_at timestamptz
);
create index if not exists support_tickets_user_idx on public.support_tickets (user_id, last_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets (status, last_at desc);
create index if not exists support_tickets_assigned_idx on public.support_tickets (assigned_to) where assigned_to is not null;

-- kind: message (both sides see it), note (staff only), status (body: the new stage), assigned (staff only; body: the name).
create table if not exists public.support_messages (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references public.support_tickets(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  side text not null check (side in ('player', 'staff')),
  kind text not null default 'message' check (kind in ('message', 'note', 'status', 'assigned')),
  body text not null default '' check (char_length(body) <= 2000),
  files text[] not null default '{}' check (cardinality(files) <= 3),
  request_id uuid,                               -- the same message sent twice counts once
  created_at timestamptz not null default now()
);
create index if not exists support_messages_ticket_idx on public.support_messages (ticket_id, id);
create index if not exists support_messages_files_idx on public.support_messages using gin (files);
create unique index if not exists support_messages_request_idx on public.support_messages (author_id, request_id);

-- What Realtime passes on: one row for the player and one for staff per ticket. user_id is empty on the staff row.
create table if not exists public.support_live (
  ticket_id bigint not null references public.support_tickets(id) on delete cascade,
  side text not null check (side in ('player', 'staff')),
  user_id uuid references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (ticket_id, side),
  check ((side = 'player') = (user_id is not null))
);
create index if not exists support_live_user_idx on public.support_live (user_id) where user_id is not null;

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_live enable row level security;
revoke all on public.support_tickets, public.support_messages, public.support_live from public, anon, authenticated;
grant select on public.support_live to authenticated;

-- For the rules below, which run as whoever asks.
create or replace function public.support_can(p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_perm like 'tickets.%' and private.admin_can(p_perm)
$$;

drop policy if exists "Players hear about their own tickets" on public.support_live;
create policy "Players hear about their own tickets" on public.support_live for select to authenticated
  using (side = 'player' and user_id = (select auth.uid()));
drop policy if exists "Staff hear about tickets" on public.support_live;
create policy "Staff hear about tickets" on public.support_live for select to authenticated
  using (side = 'staff' and (select public.support_can('tickets.view')));

do $$ begin
  alter publication supabase_realtime add table public.support_live;
exception when duplicate_object then null; when others then raise notice 'Realtime for tickets: %', sqlerrm;
end $$;

-- ---------- pictures ----------
-- A player's are under their own id, the team's under "staff".
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('support', 'support', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- May this player add a picture now? Saved accounts only, and up to 40 a day.
create or replace function public.support_may_upload()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and not private.is_guest((select auth.uid()))
    and (select count(*) from storage.objects o where o.bucket_id = 'support' and o.name like (select auth.uid())::text || '/%'
         and o.created_at > now() - interval '1 day') < 40
$$;

-- Is this a picture the team sent to the player who asks? Never one in a note.
create or replace function public.support_picture_shown(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.support_messages m join public.support_tickets t on t.id = m.ticket_id
                 where m.files @> array[p_name] and m.kind = 'message' and t.user_id = (select auth.uid()))
$$;

create or replace function public.support_picture_used(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.support_messages m where m.files @> array[p_name])
$$;

drop policy if exists "Players see the pictures in their tickets" on storage.objects;
create policy "Players see the pictures in their tickets" on storage.objects for select to authenticated
  using (bucket_id = 'support' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.support_picture_shown(name)));
drop policy if exists "Players add pictures for support" on storage.objects;
create policy "Players add pictures for support" on storage.objects for insert to authenticated
  with check (bucket_id = 'support' and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$' and public.support_may_upload());
-- One that is in a ticket stays with it. When an account is deleted its tickets go first, and then the app takes these away.
drop policy if exists "Players delete pictures they didn't send" on storage.objects;
create policy "Players delete pictures they didn't send" on storage.objects for delete to authenticated
  using (bucket_id = 'support' and (storage.foldername(name))[1] = (select auth.uid())::text and not public.support_picture_used(name));
drop policy if exists "Staff see the pictures in tickets" on storage.objects;
create policy "Staff see the pictures in tickets" on storage.objects for select to authenticated
  using (bucket_id = 'support' and (select public.support_can('tickets.view')));
drop policy if exists "Staff add pictures to tickets" on storage.objects;
create policy "Staff add pictures to tickets" on storage.objects for insert to authenticated
  with check (bucket_id = 'support' and name ~ '^staff/[0-9a-f-]{36}\.(jpg|png|webp)$' and (select public.support_can('tickets.reply')));

-- The pictures of one message: the sender's own, there, and in no other message.
create or replace function private.support_files(p_files text[], p_folder text)
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare f text; v text[] := coalesce(p_files, '{}');
begin
  if cardinality(v) > 3 then raise exception 'Up to 3 pictures with a message' using errcode = '22023'; end if;
  foreach f in array v loop
    if f is null or f !~ '^[0-9a-z-]+/[0-9a-f-]{36}\.(jpg|png|webp)$' or split_part(f, '/', 1) <> p_folder
       or not exists (select 1 from storage.objects o where o.bucket_id = 'support' and o.name = f)
       or public.support_picture_used(f) then
      raise exception 'A picture didn''t arrive. Add it again.' using errcode = '22023';
    end if;
  end loop;
  return v;
end $$;

-- ---------- shared ----------
-- Says that a ticket changed. p_player false: only to staff, for what the player must not notice.
create or replace function private.support_touch(p_ticket bigint, p_player boolean default true)
returns void language sql security definer set search_path = '' as $$
  insert into public.support_live as l (ticket_id, side, user_id, at)
  select t.id, s.side, case when s.side = 'player' then t.user_id end, clock_timestamp()
  from public.support_tickets t, (values ('player'), ('staff')) s(side)
  where t.id = p_ticket and (s.side = 'staff' or p_player)
  on conflict (ticket_id, side) do update set at = excluded.at
$$;

-- One line for a list or a notification.
create or replace function private.support_line(p_body text, p_files text[], p_max int default 140)
returns text language sql immutable set search_path = '' as $$
  select case when btrim(coalesce(p_body, '')) = '' then case when cardinality(p_files) > 1 then 'Sent pictures' else 'Sent a picture' end
    when char_length(p_body) > p_max then left(regexp_replace(p_body, '\s+', ' ', 'g'), p_max - 1) || '…'
    else regexp_replace(p_body, '\s+', ' ', 'g') end
$$;

-- The team hears about a new ticket or answer: whoever has it, or else everyone who can answer.
create or replace function private.support_tell_staff(t public.support_tickets, p_title text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_users uuid[];
begin
  if t.assigned_to is not null and 'tickets.reply' = any (private.admin_perms(t.assigned_to)) then
    v_users := array[t.assigned_to];
  else
    select array_agg(s.user_id) into v_users from public.admin_staff s
    where s.status = 'active' and s.user_id <> t.user_id and 'tickets.reply' = any (private.admin_perms(s.user_id));
  end if;
  perform private.notify(v_users, 'news', 'support_staff', p_title, t.subject || '. Answer it in the admin panel.', '#/',
    jsonb_build_object('ticket', t.id, 'title', t.subject), 'supportstaff:' || t.id);
  perform private.push(v_users, p_title, t.subject, '#/', 'supportstaff:' || t.id, interval '2 minutes');
end $$;

-- The player hears about an answer or that it's resolved. Not on their phone while they look at the ticket.
create or replace function private.support_tell_player(t public.support_tickets, p_kind text, p_title text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array[t.user_id], 'news', p_kind, p_title, p_body, '#/support/' || t.id,
    jsonb_build_object('ticket', t.id, 'title', t.subject), 'support:' || t.id);
  if t.player_seen_at < now() - interval '40 seconds' then
    perform private.push(array[t.user_id], p_title, p_body, '#/support/' || t.id, 'support:' || t.id);
  end if;
end $$;

-- Changes the stage, writes it in the ticket and says so. p_by_player: the player did it.
create or replace function private.support_stage(p_ticket bigint, p_status text, p_by_player boolean, p_line boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
  select t.status into v_old from public.support_tickets t where t.id = p_ticket for update;
  if v_old = p_status then return; end if;
  update public.support_tickets set status = p_status,
    resolved_at = case when p_status = 'resolved' then now() when p_status = 'closed' then resolved_at end,
    closed_at = case when p_status = 'closed' then now() end,
    needs_reply_since = case when p_status in ('open', 'in_progress') then needs_reply_since end
  where id = p_ticket;
  -- The player sees resolved, closed and opened again; the steps between are the team's business.
  if p_line then
    insert into public.support_messages (ticket_id, author_id, side, kind, body)
    values (p_ticket, (select auth.uid()), case when p_by_player then 'player' else 'staff' end, 'status',
      case when v_old in ('resolved', 'closed') and p_status not in ('resolved', 'closed') then 'reopened' else p_status end);
  end if;
end $$;

-- ---------- the player's side ----------
create or replace function private.support_ticket_json(t public.support_tickets)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'topic', t.topic, 'subject', t.subject, 'status', t.status, 'created_at', t.created_at, 'last_at', t.last_at,
    'unread', t.last_side = 'staff' and t.last_at > t.player_seen_at, 'seen_at', t.staff_seen_at,
    'last', (select jsonb_build_object('mine', m.side = 'player', 'body', left(m.body, 160), 'files', cardinality(m.files))
             from public.support_messages m where m.ticket_id = t.id and m.kind = 'message' order by m.id desc limit 1))
$$;

create or replace function public.support_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(private.support_ticket_json(t) order by t.status = 'closed', t.last_at desc)
    from (select * from public.support_tickets x where x.user_id = (select auth.uid()) order by x.status = 'closed', x.last_at desc limit 100) t), '[]');
end $$;

-- One ticket with its messages, oldest first. Reading it counts as seen, here and in the inbox. Null when it isn't theirs.
create or replace function public.support_ticket(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.support_tickets; v_news boolean;
begin
  if v_uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  select x.last_side = 'staff' and x.last_at > x.player_seen_at into v_news from public.support_tickets x where x.id = p_id and x.user_id = v_uid;
  if not found then return null; end if;
  update public.support_tickets x set player_seen_at = now() where x.id = p_id returning * into t;
  update public.notifications n set read_at = now() where n.user_id = v_uid and n.ref = 'support:' || p_id and n.read_at is null;
  -- The list behind it and their other phones show it as read too.
  if v_news then perform private.support_touch(p_id); end if;
  return private.support_ticket_json(t) || jsonb_build_object('messages', coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'mine', m.side = 'player', 'kind', m.kind, 'body', m.body, 'files', m.files,
      'at', m.created_at, 'request', case when m.author_id = v_uid then m.request_id end) order by m.id)
    from (select * from public.support_messages y where y.ticket_id = p_id
            and (y.kind = 'message' or y.kind = 'status' and y.body in ('resolved', 'closed', 'reopened'))
          order by y.id desc limit 500) m), '[]'));
end $$;

-- Too much at once, for either way of writing.
create or replace function private.support_brake(p_uid uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (select count(*) from public.support_messages m where m.author_id = p_uid and m.side = 'player' and m.kind = 'message'
        and m.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'That''s a lot of messages. Wait a few minutes and go on.' using errcode = 'P0001';
  end if;
end $$;

create or replace function public.support_open(p_topic text, p_subject text, p_body text, p_files text[] default '{}', p_request uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_subject text := btrim(regexp_replace(coalesce(p_subject, ''), '\s+', ' ', 'g'));
  v_body text := btrim(replace(coalesce(p_body, ''), E'\r', ''), E' \n\t'); v_files text[]; t public.support_tickets; v_old bigint;
begin
  if v_uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  -- One at a time, so two sent together can't both pass the limits.
  perform pg_advisory_xact_lock(hashtext('support:' || v_uid));
  if p_request is not null then
    select m.ticket_id into v_old from public.support_messages m where m.author_id = v_uid and m.request_id = p_request;
    if found then return v_old; end if;
  end if;
  if p_topic is null or p_topic not in ('account', 'coins', 'game', 'bug', 'player', 'other') then raise exception 'Pick what it''s about' using errcode = 'P0001'; end if;
  if char_length(v_subject) < 3 then raise exception 'Say in a few words what it''s about' using errcode = 'P0001'; end if;
  if char_length(v_subject) > 80 then raise exception 'The title can be up to 80 letters' using errcode = 'P0001'; end if;
  if v_body = '' then raise exception 'Tell us what happened' using errcode = 'P0001'; end if;
  if char_length(v_body) > 2000 then raise exception 'A message can be up to 2,000 letters' using errcode = 'P0001'; end if;
  if (select count(*) from public.support_tickets x where x.user_id = v_uid and x.status not in ('resolved', 'closed')) >= 5 then
    raise exception 'You have 5 open tickets. Add to one of them, or mark one as solved first.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.support_tickets x where x.user_id = v_uid and x.created_at > now() - interval '1 day') >= 10 then
    raise exception 'You''ve opened a lot of tickets today. Try again tomorrow.' using errcode = 'P0001';
  end if;
  perform private.support_brake(v_uid);
  v_files := private.support_files(p_files, v_uid::text);
  insert into public.support_tickets (user_id, topic, subject, app)
  values (v_uid, p_topic, v_subject, (select left(concat_ws(', ', 'Game Night ' || d.app_version, coalesce(d.model, d.brand), case d.platform when 'ios' then 'iOS' else 'Android' end || ' ' || d.os_version), 120)
    from public.app_devices d where d.user_id = v_uid and d.last_seen > now() - interval '3 days' order by d.last_seen desc limit 1)) returning * into t;
  insert into public.support_messages (ticket_id, author_id, side, body, files, request_id) values (t.id, v_uid, 'player', v_body, v_files, p_request);
  perform private.support_touch(t.id);
  perform private.support_tell_staff(t, private.admin_name(v_uid) || ' needs help');
  return t.id;
end $$;

create or replace function public.support_reply(p_id bigint, p_body text, p_files text[] default '{}', p_request uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.support_tickets; v_files text[];
  v_body text := btrim(replace(coalesce(p_body, ''), E'\r', ''), E' \n\t');
begin
  if v_uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  select * into t from public.support_tickets x where x.id = p_id and x.user_id = v_uid for update;
  if not found then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  if p_request is not null and exists (select 1 from public.support_messages m where m.author_id = v_uid and m.request_id = p_request) then return; end if;
  if t.status = 'closed' then raise exception 'This ticket is closed. Open a new one and we''ll help.' using errcode = 'P0001'; end if;
  if v_body = '' and cardinality(coalesce(p_files, '{}')) = 0 then raise exception 'Write something first' using errcode = 'P0001'; end if;
  if char_length(v_body) > 2000 then raise exception 'A message can be up to 2,000 letters' using errcode = 'P0001'; end if;
  perform private.support_brake(v_uid);
  v_files := private.support_files(p_files, v_uid::text);
  insert into public.support_messages (ticket_id, author_id, side, body, files, request_id) values (p_id, v_uid, 'player', v_body, v_files, p_request);
  -- Written again after it was resolved: that shows in the ticket. Otherwise only the stage moves.
  perform private.support_stage(p_id, case when t.assigned_to is null then 'open' else 'in_progress' end, true, t.status = 'resolved');
  update public.support_tickets set last_at = now(), last_side = 'player', player_seen_at = now(), needs_reply_since = coalesce(needs_reply_since, now())
  where id = p_id returning * into t;
  perform private.support_touch(p_id);
  perform private.support_tell_staff(t, private.admin_name(v_uid) || ' wrote to support');
end $$;

-- "It's solved": the player is done with it. They can still write to it for 7 days, which opens it again.
create or replace function public.support_solved(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_status text;
begin
  if v_uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  select x.status into v_status from public.support_tickets x where x.id = p_id and x.user_id = v_uid for update;
  if not found then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  if v_status in ('resolved', 'closed') then return; end if;
  perform private.support_stage(p_id, 'resolved', true);
  perform private.support_touch(p_id);
end $$;

-- ---------- the admin panel ----------
create or replace function private.support_admin_row(t public.support_tickets)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'topic', t.topic, 'subject', t.subject, 'status', t.status, 'priority', t.priority,
    'userId', t.user_id, 'name', private.admin_name(t.user_id), 'guest', private.is_guest(t.user_id),
    'avatarPath', (select p.avatar_path from public.profiles p where p.user_id = t.user_id),
    'assignedTo', t.assigned_to, 'assignedName', case when t.assigned_to is not null then private.admin_name(t.assigned_to) end,
    'createdAt', t.created_at, 'lastAt', t.last_at, 'needsReplySince', t.needs_reply_since,
    'last', (select jsonb_build_object('side', m.side, 'line', private.support_line(m.body, m.files))
             from public.support_messages m where m.ticket_id = t.id and m.kind = 'message' order by m.id desc limit 1))
$$;

-- p_status: 'active' (the default: open, in progress and waiting), one stage, or 'all'. p_who: 'me', 'none' or empty.
-- Active ones: who waits for an answer first, the most urgent and then the longest waiting on top. The others: newest first.
create or replace function public.admin_tickets_list(p_status text default 'active', p_who text default null, p_topic text default null,
  p_q text default null, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_status text := coalesce(nullif(p_status, ''), 'active'); v_q text := nullif(btrim(coalesce(p_q, '')), ''); v_me uuid := (select auth.uid());
begin
  perform private.admin_require('tickets.view');
  return jsonb_build_object(
    'counts', (select jsonb_build_object(
        'waitingForUs', count(*) filter (where needs_reply_since is not null),
        'waitingForPlayer', count(*) filter (where status = 'waiting'),
        'mine', count(*) filter (where assigned_to = v_me and status not in ('resolved', 'closed')),
        'unassigned', count(*) filter (where assigned_to is null and status not in ('resolved', 'closed')),
        'active', count(*) filter (where status not in ('resolved', 'closed')),
        'resolvedWeek', count(*) filter (where resolved_at > now() - interval '7 days')) from public.support_tickets),
    'rows', (select coalesce(jsonb_agg(private.support_admin_row(z.t) order by z.o), '[]') from (
        select t, row_number() over (order by t.needs_reply_since is null,
            case when t.needs_reply_since is not null then array_position(array['urgent', 'high', 'normal', 'low'], t.priority) end,
            t.needs_reply_since, t.last_at desc) as o
        from public.support_tickets t
        where (v_status = 'all' or t.status = v_status or v_status = 'active' and t.status not in ('resolved', 'closed'))
          and (coalesce(p_who, '') = '' or p_who = 'me' and t.assigned_to = v_me or p_who = 'none' and t.assigned_to is null)
          and (coalesce(p_topic, '') = '' or t.topic = p_topic)
          and (v_q is null or t.id::text = ltrim(v_q, '#') or t.user_id::text = v_q or strpos(lower(t.subject), lower(v_q)) > 0
               or strpos(lower(private.admin_name(t.user_id)), lower(v_q)) > 0)
        order by o limit least(greatest(coalesce(p_limit, 200), 1), 500)) z));
end $$;

create or replace function public.admin_tickets_badge()
returns int language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('tickets.view');
  return (select count(*) from public.support_tickets where needs_reply_since is not null);
end $$;

-- One ticket with everything in it, the team's notes included. Opened by someone who can answer, it counts as seen.
create or replace function public.admin_ticket_get(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.support_tickets; v_mail text;
begin
  perform private.admin_require('tickets.view');
  select * into t from public.support_tickets x where x.id = p_id;
  if not found then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  if private.admin_can('tickets.reply') and (t.staff_seen_at is null or t.last_side = 'player' and t.staff_seen_at < t.last_at) then
    update public.support_tickets x set staff_seen_at = now() where x.id = p_id returning * into t;
    perform private.support_touch(p_id);  -- "Seen" on the player's phone
  end if;
  select u.email into v_mail from auth.users u where u.id = t.user_id;
  return private.support_admin_row(t) || jsonb_build_object(
    'app', t.app, 'resolvedAt', t.resolved_at, 'closedAt', t.closed_at, 'playerSeenAt', t.player_seen_at,
    'email', case when private.admin_can('players.pii') then v_mail else private.admin_mask(v_mail) end,
    'joinedAt', (select u.created_at from auth.users u where u.id = t.user_id),
    'lastSeenAt', (select g.last_seen from public.player_progress g where g.user_id = t.user_id),
    'otherTickets', (select count(*) from public.support_tickets x where x.user_id = t.user_id and x.id <> t.id),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'side', m.side, 'kind', m.kind, 'body', m.body, 'files', m.files,
        'authorId', m.author_id, 'author', case when m.author_id is not null then private.admin_name(m.author_id) end, 'at', m.created_at) order by m.id), '[]')
      from (select * from public.support_messages y where y.ticket_id = p_id order by y.id desc limit 1000) m));
end $$;

-- Who can have a ticket: active staff who can answer.
create or replace function public.admin_ticket_staff()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('tickets.view');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.user_id, 'name', private.admin_name(s.user_id), 'role', r.name) order by r.sort, private.admin_name(s.user_id)), '[]')
    from public.admin_staff s join public.admin_roles r on r.id = s.role_id
    where s.status = 'active' and 'tickets.reply' = any (private.admin_perms(s.user_id)));
end $$;

create or replace function private.support_assign(p_id bigint, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.support_tickets set assigned_to = p_user,
    status = case when status = 'open' and p_user is not null then 'in_progress' when status = 'in_progress' and p_user is null then 'open' else status end
  where id = p_id;
  insert into public.support_messages (ticket_id, author_id, side, kind, body)
  values (p_id, (select auth.uid()), 'staff', 'assigned', case when p_user is not null then left(private.admin_name(p_user), 200) else '' end);
end $$;

-- An answer to the player (p_note false) or a note for the team. p_then: the stage after an answer: 'waiting' for the
-- player (the usual), 'in_progress' when the team has more to do, or 'resolved' (needs tickets.close).
create or replace function public.admin_ticket_reply(p_id bigint, p_body text, p_files text[] default '{}', p_note boolean default false,
  p_then text default 'waiting', p_request uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); t public.support_tickets; v_files text[]; v_note boolean := coalesce(p_note, false);
  v_body text := btrim(replace(coalesce(p_body, ''), E'\r', ''), E' \n\t'); v_then text := coalesce(nullif(p_then, ''), 'waiting');
begin
  perform private.admin_require('tickets.reply');
  if v_then not in ('waiting', 'in_progress', 'resolved') then raise exception 'Pick what happens next' using errcode = '22023'; end if;
  if v_then = 'resolved' and not v_note then perform private.admin_require('tickets.close'); end if;
  select * into t from public.support_tickets x where x.id = p_id for update;
  if not found then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  if p_request is not null and exists (select 1 from public.support_messages m where m.author_id = v_me and m.request_id = p_request) then return; end if;
  if t.status = 'closed' and not v_note then raise exception 'This ticket is closed. Open it again to answer.' using errcode = '22023'; end if;
  if v_body = '' and cardinality(coalesce(p_files, '{}')) = 0 then raise exception 'Write something first' using errcode = '22023'; end if;
  if char_length(v_body) > 2000 then raise exception 'A message can be up to 2,000 characters' using errcode = '22023'; end if;
  v_files := private.support_files(p_files, 'staff');
  insert into public.support_messages (ticket_id, author_id, side, kind, body, files, request_id)
  values (p_id, v_me, 'staff', case when v_note then 'note' else 'message' end, v_body, v_files, p_request);
  if v_note then
    perform private.support_touch(p_id, false);
    return;
  end if;
  -- Whoever answers a ticket nobody has, has it.
  if t.assigned_to is null then perform private.support_assign(p_id, v_me); end if;
  perform private.support_stage(p_id, v_then, false, v_then = 'resolved' or t.status = 'resolved');
  update public.support_tickets set last_at = now(), last_side = 'staff', staff_seen_at = now(), needs_reply_since = null where id = p_id returning * into t;
  perform private.support_touch(p_id);
  perform private.support_tell_player(t, case when v_then = 'resolved' then 'support_resolved' else 'support_reply' end,
    case when v_then = 'resolved' then 'Support solved your ticket' else 'Support answered you' end, private.support_line(v_body, v_files));
  perform private.admin_log('ticket.reply', 'ticket', p_id::text, 'Answered ticket #' || p_id || case when v_then = 'resolved' then ' and resolved it' else '' end);
end $$;

-- The stage without an answer: resolve, close, or open again.
create or replace function public.admin_ticket_status(p_id bigint, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.support_tickets; v_old text;
begin
  perform private.admin_require('tickets.close');
  if p_status is null or p_status not in ('open', 'in_progress', 'waiting', 'resolved', 'closed') then raise exception 'Unknown stage' using errcode = '22023'; end if;
  select * into t from public.support_tickets x where x.id = p_id for update;
  if not found then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  v_old := t.status;
  if p_status = 'open' and t.assigned_to is not null then p_status := 'in_progress'; end if;
  if p_status = 'in_progress' and t.assigned_to is null then p_status := 'open'; end if;
  if v_old = p_status then return; end if;
  perform private.support_stage(p_id, p_status, false);
  select * into t from public.support_tickets x where x.id = p_id;
  perform private.support_touch(p_id, v_old in ('resolved', 'closed') or p_status in ('resolved', 'closed'));
  if p_status = 'resolved' then
    perform private.support_tell_player(t, 'support_resolved', 'Support solved your ticket', t.subject);
  end if;
  perform private.admin_log('ticket.status', 'ticket', p_id::text, 'Ticket #' || p_id || ': ' || replace(v_old, '_', ' ') || ' to ' || replace(p_status, '_', ' '), p_reason);
end $$;

-- p_user null: nobody has it. Someone who can only answer may take a ticket nobody has.
create or replace function public.admin_ticket_assign(p_id bigint, p_user uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); t public.support_tickets;
begin
  select * into t from public.support_tickets x where x.id = p_id for update;
  if not (p_user is not distinct from v_me and t.assigned_to is null and private.admin_can('tickets.reply')) then
    perform private.admin_require('tickets.assign');
  end if;
  if t.id is null then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  if t.assigned_to is not distinct from p_user then return; end if;
  if p_user is not null and not exists (select 1 from public.admin_staff s where s.user_id = p_user and s.status = 'active'
      and 'tickets.reply' = any (private.admin_perms(p_user))) then
    raise exception 'That person can''t answer tickets' using errcode = '22023';
  end if;
  perform private.support_assign(p_id, p_user);
  perform private.support_touch(p_id, false);
  if p_user is not null and p_user <> v_me then
    perform private.notify(array[p_user], 'news', 'support_staff', 'A ticket is yours now', t.subject || '. Answer it in the admin panel.', '#/',
      jsonb_build_object('ticket', p_id, 'title', t.subject), 'supportstaff:' || p_id);
    perform private.push(array[p_user], 'A ticket is yours now', t.subject, '#/', 'supportstaff:' || p_id);
  end if;
  perform private.admin_log('ticket.assign', 'ticket', p_id::text, 'Ticket #' || p_id || ': ' || coalesce('to ' || private.admin_name(p_user), 'to nobody'));
end $$;

create or replace function public.admin_ticket_priority(p_id bigint, p_priority text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
  perform private.admin_require('tickets.assign');
  if p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then raise exception 'Unknown priority' using errcode = '22023'; end if;
  select x.priority into v_old from public.support_tickets x where x.id = p_id for update;
  if not found then raise exception 'That ticket isn''t there any more' using errcode = 'P0002'; end if;
  if v_old = p_priority then return; end if;
  update public.support_tickets set priority = p_priority where id = p_id;
  perform private.support_touch(p_id, false);
  perform private.admin_log('ticket.priority', 'ticket', p_id::text, 'Ticket #' || p_id || ': ' || v_old || ' to ' || p_priority || ' priority');
end $$;

-- ---------- every night ----------
-- Resolved for 7 days without another word: closed.
create or replace function private.support_tidy()
returns void language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  for v_id in select t.id from public.support_tickets t where t.status = 'resolved' and t.resolved_at < now() - interval '7 days' for update skip locked loop
    perform private.support_stage(v_id, 'closed', false);
    perform private.support_touch(v_id);
  end loop;
end $$;
do $$ begin
  perform cron.schedule('game-night-support', '27 3 * * *', 'select private.support_tidy()');
exception when others then raise notice 'Closing resolved tickets is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- access ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and (p.proname like 'support\_%' or p.proname like 'admin\_ticket%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
