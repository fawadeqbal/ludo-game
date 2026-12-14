-- 0015: Chat, quick emotes and stickers in rooms and matches, and the relay (TURN) settings for
-- live voice chat. Run this once in the Supabase SQL editor, after 0001-0014.
--
-- Voice itself goes phone to phone (WebRTC); the room's live channel only carries the set-up messages.
-- When two phones can't reach each other directly (common on mobile data), the audio goes through a
-- relay server. Put your relay's address and shared secret in private.voice_config (see docs/voice-relay.md).
-- The secret never reaches the app: public.voice_ice() hands out passwords that expire after a few hours.

create extension if not exists pgcrypto with schema extensions;

-- ---------- chat ----------
create table if not exists public.room_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('text', 'emote', 'sticker')),
  body text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists room_messages_room_idx on public.room_messages (room_id, id desc);
create index if not exists room_messages_user_idx on public.room_messages (user_id, created_at desc);

alter table public.room_messages enable row level security;
drop policy if exists "Players and watchers can read the room chat" on public.room_messages;
create policy "Players and watchers can read the room chat" on public.room_messages
  for select to authenticated using ((select private.is_room_member(room_id)) or private.can_watch_room(room_id));

-- Send a chat line, an emote or a sticker. Players can always talk; tournament members watching a
-- match can too. At most 8 messages in 10 seconds, so nobody floods the room.
create or replace function public.room_say(p_room uuid, p_kind text, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_name text; v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select name into v_name from public.room_players where room_id = p_room and user_id = v_uid;
  if v_name is null then
    if not private.can_watch_room(p_room) then raise exception 'Join the room to chat'; end if;
    v_name := private.player_name();
  end if;
  if p_kind = 'emote' and v_body not in ('😂', '🔥', '👏', '😮', '😡', '🎉', '😭', '🙏') then raise exception 'Unknown emote'; end if;
  if p_kind = 'sticker' and v_body not in ('gg', 'lucky', 'toogood', 'nexttime', 'haha', 'ouch', 'hurry', 'wow') then raise exception 'Unknown sticker'; end if;
  if p_kind not in ('text', 'emote', 'sticker') then raise exception 'Unknown message kind'; end if;
  if v_body = '' then raise exception 'Type a message first'; end if;
  if char_length(v_body) > 200 then raise exception 'Keep it under 200 characters'; end if;
  if (select count(*) from public.room_messages where user_id = v_uid and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'Slow down a little';
  end if;
  insert into public.room_messages (room_id, user_id, name, kind, body) values (p_room, v_uid, v_name, p_kind, v_body) returning id into v_id;
  return v_id;
end;
$$;

-- Old chat goes away after a week.
create or replace function private.trim_chat()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if random() < 0.02 then delete from public.room_messages where created_at < now() - interval '7 days'; end if;
  return new;
end;
$$;
drop trigger if exists trim_chat on public.room_messages;
create trigger trim_chat after insert on public.room_messages for each row execute function private.trim_chat();

do $$ begin
  alter publication supabase_realtime add table public.room_messages;
exception when duplicate_object then null; end $$;

-- ---------- voice relay settings ----------
-- One row, filled in by you after the relay server is running, for example:
--   insert into private.voice_config (id, turn_urls, secret)
--   values (1, array['turn:turn.example.com:3478?transport=udp', 'turn:turn.example.com:3478?transport=tcp', 'turns:turn.example.com:5349?transport=tcp'], 'the-same-secret-as-static-auth-secret')
--   on conflict (id) do update set turn_urls = excluded.turn_urls, secret = excluded.secret;
create table if not exists private.voice_config (
  id int primary key default 1 check (id = 1),
  turn_urls text[] not null default '{}',
  secret text not null,
  stun_urls text[] not null default array['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']
);
revoke all on private.voice_config from public, anon, authenticated;

-- The servers a phone uses to connect voice. With a relay set up, it gets a user name and password that
-- work for 6 hours, made the way coturn expects with use-auth-secret (an HMAC of the user name).
create or replace function public.voice_ice()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c private.voice_config; v_user text; v_pass text; v_out jsonb;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  select * into c from private.voice_config where id = 1;
  if not found then
    return jsonb_build_array(jsonb_build_object('urls', jsonb_build_array('stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302')));
  end if;
  v_out := jsonb_build_array(jsonb_build_object('urls', to_jsonb(c.stun_urls)));
  if array_length(c.turn_urls, 1) > 0 then
    v_user := (extract(epoch from now())::bigint + 6 * 3600)::text || ':' || (select auth.uid())::text;
    v_pass := encode(extensions.hmac(v_user, c.secret, 'sha1'), 'base64');
    v_out := v_out || jsonb_build_array(jsonb_build_object('urls', to_jsonb(c.turn_urls), 'username', v_user, 'credential', v_pass));
  end if;
  return v_out;
end;
$$;

revoke all on function private.trim_chat() from public, anon, authenticated;
revoke all on function public.room_say(uuid, text, text), public.voice_ice() from public, anon;
grant execute on function public.room_say(uuid, text, text), public.voice_ice() to authenticated;
