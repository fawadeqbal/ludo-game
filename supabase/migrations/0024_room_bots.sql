-- 0024: Bots in friendly rooms. Run this once in the Supabase SQL editor, after 0001-0023. It is safe to run again.
--
-- The host of a friendly room (not quick, ranked or tournament, and a free table) can add bots before the game
-- starts. In a game that has a bot, a bot also takes over the seat (and score) of a player who leaves, so the game
-- goes on for the others. Bots roll on their own about a second
-- and a half into their turn. A game with a bot in it plays like practice: it isn't saved to history, the
-- leaderboard, ranked, coins, gems, clubs or badges.
--
-- Bots are six fixed accounts with no email and no password, so nobody can sign in as one. Their names and the
-- settings (on or off, how fast they roll, which games, how many per room) are in bot_settings and bot_config, so an
-- admin panel can change them later.

-- ---------- settings ----------
create table if not exists public.bot_config (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  delay_ms integer not null default 1400 check (delay_ms between 300 and 10000),
  games text[] not null default array['double_six', 'snakes'],
  max_per_room smallint not null default 3 check (max_per_room between 1 and 7)
);
insert into public.bot_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.bot_settings (
  user_id uuid primary key,
  name text not null check (char_length(name) between 1 and 24),
  sort integer not null default 0,
  active boolean not null default true
);

-- The bot accounts. Only columns that exist are filled, and the text columns Supabase's sign-in server reads are
-- set to '' rather than left empty, so the Users list in the dashboard keeps working.
do $$
declare
  b record; v_cols text[]; v_names text := ''; v_vals text := ''; c text;
  v_text text[] := array['encrypted_password', 'confirmation_token', 'recovery_token', 'email_change_token_new',
    'email_change', 'email_change_token_current', 'phone_change', 'phone_change_token', 'reauthentication_token'];
begin
  select array_agg(column_name::text) into v_cols from information_schema.columns where table_schema = 'auth' and table_name = 'users';
  for b in select * from (values
      ('b0700000-0000-4000-8000-000000000001'::uuid, 'Bot Ali', 1), ('b0700000-0000-4000-8000-000000000002'::uuid, 'Bot Zara', 2),
      ('b0700000-0000-4000-8000-000000000003'::uuid, 'Bot Raza', 3), ('b0700000-0000-4000-8000-000000000004'::uuid, 'Bot Hina', 4),
      ('b0700000-0000-4000-8000-000000000005'::uuid, 'Bot Faiz', 5), ('b0700000-0000-4000-8000-000000000006'::uuid, 'Bot Mehr', 6)) t(id, name, sort)
  loop
    if not exists (select 1 from auth.users where id = b.id) then
      v_names := 'id, raw_user_meta_data'; v_vals := format('%L::uuid, %L::jsonb', b.id, jsonb_build_object('name', b.name, 'bot', true));
      if 'raw_app_meta_data' = any(v_cols) then v_names := v_names || ', raw_app_meta_data'; v_vals := v_vals || ', ''{"provider":"bot","providers":[]}''::jsonb'; end if;
      if 'aud' = any(v_cols) then v_names := v_names || ', aud'; v_vals := v_vals || ', ''authenticated'''; end if;
      if 'role' = any(v_cols) then v_names := v_names || ', role'; v_vals := v_vals || ', ''authenticated'''; end if;
      if 'instance_id' = any(v_cols) then v_names := v_names || ', instance_id'; v_vals := v_vals || ', ''00000000-0000-0000-0000-000000000000''::uuid'; end if;
      if 'is_anonymous' = any(v_cols) then v_names := v_names || ', is_anonymous'; v_vals := v_vals || ', false'; end if;
      if 'created_at' = any(v_cols) then v_names := v_names || ', created_at'; v_vals := v_vals || ', now()'; end if;
      if 'updated_at' = any(v_cols) then v_names := v_names || ', updated_at'; v_vals := v_vals || ', now()'; end if;
      foreach c in array v_text loop
        if c = any(v_cols) then v_names := v_names || ', ' || quote_ident(c); v_vals := v_vals || ', '''''; end if;
      end loop;
      execute format('insert into auth.users (%s) values (%s)', v_names, v_vals);
    end if;
    insert into public.bot_settings (user_id, name, sort) values (b.id, b.name, b.sort) on conflict (user_id) do nothing;
  end loop;
end $$;

alter table public.bot_config enable row level security;
alter table public.bot_settings enable row level security;
revoke all on public.bot_config, public.bot_settings from public, anon, authenticated;
grant select on public.bot_config, public.bot_settings to authenticated;
drop function if exists public.room_bot_takeover(uuid, uuid);
drop policy if exists "Everyone signed in can see the bot settings" on public.bot_config;
create policy "Everyone signed in can see the bot settings" on public.bot_config for select to authenticated using (true);
drop policy if exists "Everyone signed in can see the bots" on public.bot_settings;
create policy "Everyone signed in can see the bots" on public.bot_settings for select to authenticated using (true);

create or replace function private.is_bot(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bot_settings b where b.user_id = p_uid);
$$;
create or replace function private.has_bots(p_room uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_players p join public.bot_settings b on b.user_id = p.user_id where p.room_id = p_room);
$$;

-- ---------- adding and removing bots ----------
create or replace function private.free_bot(p_room uuid)
returns public.bot_settings language sql stable security definer set search_path = '' as $$
  select b.* from public.bot_settings b
  where b.active and not exists (select 1 from public.room_players p where p.room_id = p_room and p.user_id = b.user_id)
  order by random() limit 1;
$$;

create or replace function public.room_add_bot(p_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; c public.bot_config; b public.bot_settings; v_seat int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into c from public.bot_config where id = 1;
  if not found or not c.enabled then raise exception 'Bots are turned off right now'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can add a bot'; end if;
  if r.kind <> 'casual' or r.match_id is not null then raise exception 'Bots can only join friendly rooms'; end if;
  if r.status <> 'lobby' then raise exception 'Add bots before the game starts'; end if;
  if r.stake > 0 then raise exception 'Bots only play at free tables'; end if;
  if not (r.game = any(c.games)) then raise exception 'Bots don''t play this game yet'; end if;
  if (select count(*) from public.room_players where room_id = p_room) >= r.max_players then raise exception 'The room is full'; end if;
  if (select count(*) from public.room_players p where p.room_id = p_room and private.is_bot(p.user_id)) >= c.max_per_room then
    raise exception 'This room has enough bots'; end if;
  b := private.free_bot(p_room);
  if b.user_id is null then raise exception 'No bot is free right now'; end if;
  select min(s) into v_seat from generate_series(0, r.max_players - 1) s
    where not exists (select 1 from public.room_players p where p.room_id = p_room and p.seat = s);
  insert into public.room_players (room_id, user_id, name, seat) values (p_room, b.user_id, b.name, v_seat);
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, b.user_id, v_seat, r.round, 'join', jsonb_build_object('name', b.name, 'bot', true));
  update public.game_rooms set updated_at = now() where id = p_room;
  return jsonb_build_object('user_id', b.user_id, 'name', b.name, 'seat', v_seat);
end;
$$;

create or replace function public.room_remove_bot(p_room uuid, p_bot uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if r.host_id <> v_uid then raise exception 'Only the host can remove a bot'; end if;
  if r.status <> 'lobby' then raise exception 'Bots stay until the game ends'; end if;
  if not private.is_bot(p_bot) then raise exception 'That player isn''t a bot'; end if;
  delete from public.room_players where room_id = p_room and user_id = p_bot returning * into p;
  if not found then return false; end if;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, null, p.seat, r.round, 'leave', jsonb_build_object('name', p.name, 'bot', true));
  update public.game_rooms set updated_at = now() where id = p_room;
  return true;
end;
$$;

-- ---------- bots roll on their own ----------
-- Same as 0018, plus: on a bot's turn the deadline is only a moment away (it never moves later).
create or replace function private.set_turn_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_m smallint; v_bot_at timestamptz;
begin
  if new.status <> 'playing' or new.turn_seat is null then
    new.turn_deadline := null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status or old.turn_seat is distinct from new.turn_seat
     or old.round is distinct from new.round or old.state is distinct from new.state then
    new.turn_deadline := private.next_deadline(new.rules);
    if tg_op = 'UPDATE' and new.turn_deadline is not null and new.round = old.round then
      select missed into v_m from public.room_players where room_id = new.id and seat = new.turn_seat;
      if v_m >= 3 then new.turn_deadline := least(new.turn_deadline, now() + interval '4 seconds'); end if;
    end if;
  end if;
  if new.status = 'playing' and new.turn_seat is not null and exists (select 1 from public.room_players p
       join public.bot_settings b on b.user_id = p.user_id where p.room_id = new.id and p.seat = new.turn_seat) then
    v_bot_at := now() + make_interval(secs => coalesce((select delay_ms from public.bot_config where id = 1), 1400) / 1000.0);
    if new.turn_deadline is null or new.turn_deadline > v_bot_at then new.turn_deadline := v_bot_at; end if;
  end if;
  return new;
end;
$$;

-- Same as 0018, plus: a bot rolls as itself (not as "rolled for an away player"), and a game left with only bots ends.
create or replace function private.auto_roll(p_room uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' or r.turn_deadline is null then return null; end if;
  if now() < r.turn_deadline and not p_force then return null; end if;
  select * into p from public.room_players where room_id = p_room and seat = r.turn_seat;
  if not found then
    insert into public.room_events (room_id, seat, round, kind) values (p_room, r.turn_seat, r.round, 'skip');
    perform private.advance_turn(p_room);
    return null;
  end if;
  if private.is_bot(p.user_id) then
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return null;
    end if;
    if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, false); end if;
    return private.roll_for(p_room, p.user_id, false);
  end if;
  if p.missed >= 8 and (r.kind in ('quick', 'ranked') or r.match_id is not null)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p.user_id
                 and not o.forfeit and o.seen_at > now() - interval '45 seconds') then
    perform private.forfeit(p_room, p.user_id, 'away');
    return null;
  end if;
  if r.game = 'snakes' then return private.snakes_roll_for(p_room, p.user_id, true); end if;
  return private.roll_for(p_room, p.user_id, true);
end;
$$;

-- ---------- bot games don't count ----------
-- Same as 0018, but a game with a bot in it isn't saved (so no history, leaderboard, ranked, coins, clubs or badges).
create or replace function private.save_result(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  if private.has_bots(p_room) then return; end if;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at)
  select r.id, r.code, r.name, r.game, r.round, r.rules,
    jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score, 'rank', p.rk,
      'results', coalesce(p.state -> 'results', '[]'::jsonb)) || case when p.forfeit then jsonb_build_object('forfeit', true) else '{}'::jsonb end
      order by p.rk, p.seat),
    array_agg(p.user_id order by p.seat),
    array_agg(p.name order by p.seat) filter (where p.rk = 1),
    max(p.score),
    (select max(e.created_at) from public.room_events e where e.room_id = r.id and e.round = r.round and e.kind = 'start')
  from (select pl.*, rank() over (order by pl.forfeit, pl.score desc) as rk from public.room_players pl where pl.room_id = p_room) p;
end;
$$;

-- ---------- leaving a game with bots ----------
-- Same as 0018, plus: in a friendly game that has a bot, a player who leaves is replaced by a free bot that keeps
-- their seat and score, as long as another person is still playing. The host is never handed to a bot.
create or replace function private.forfeit(p_room uuid, p_uid uuid, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; n int; m public.tournament_matches; v_next uuid; b public.bot_settings;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.status <> 'playing' then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid for update;
  if not found or p.forfeit then return; end if;
  select count(*) into n from public.room_players where room_id = p_room and not forfeit;
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'forfeit', jsonb_build_object('name', p.name, 'why', p_why));

  if r.kind = 'casual' and r.match_id is null and r.stake = 0 and private.has_bots(p_room) and not private.is_bot(p_uid)
     and exists (select 1 from public.room_players o where o.room_id = p_room and o.user_id <> p_uid and not o.forfeit and not private.is_bot(o.user_id))
     and coalesce((select enabled from public.bot_config where id = 1), false) then
    b := private.free_bot(p_room);
    if b.user_id is not null then
      update public.room_players set user_id = b.user_id, name = b.name, forfeit = false, missed = 0, seen_at = now()
      where room_id = p_room and user_id = p_uid;
      insert into public.room_events (room_id, user_id, seat, round, kind, data)
      values (p_room, b.user_id, p.seat, r.round, 'join', jsonb_build_object('name', b.name, 'bot', true, 'for', p.name));
      if r.host_id = p_uid then
        select user_id into v_next from public.room_players where room_id = p_room and not private.is_bot(user_id) and not forfeit order by seat limit 1;
        update public.game_rooms set host_id = v_next where id = p_room;
      end if;
      -- turn_deadline null lets the bot roll in a moment if it's that seat's turn
      update public.game_rooms set updated_at = now(), turn_deadline = case when turn_seat = p.seat then null else turn_deadline end where id = p_room;
      return;
    end if;
  end if;

  if n > 2 and r.match_id is null then
    -- Three or more players: they're out, and the others play on.
    delete from public.room_players where room_id = p_room and user_id = p_uid;
    if not exists (select 1 from public.room_players o where o.room_id = p_room and not o.forfeit and not private.is_bot(o.user_id)) then
      delete from public.game_rooms where id = p_room;
      return;
    end if;
    if r.host_id = p_uid then
      select user_id into v_next from public.room_players where room_id = p_room order by private.is_bot(user_id), seat limit 1;
      update public.game_rooms set host_id = v_next where id = p_room;
    end if;
    if r.turn_seat = p.seat then perform private.advance_turn(p_room); end if;
    update public.game_rooms set updated_at = now() where id = p_room;
    return;
  end if;

  -- One on one: the game ends now and the other player wins.
  update public.room_players set forfeit = true where room_id = p_room and user_id = p_uid;
  update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now() where id = p_room;
  perform private.save_result(p_room);
  insert into public.room_events (room_id, round, kind) values (p_room, r.round, 'finish');
  if r.match_id is not null then
    select * into m from public.tournament_matches where id = r.match_id for update;
    if found and m.status not in ('done', 'bye') and p_uid in (m.p1_id, m.p2_id) then
      update public.tournament_matches set status = 'done', updated_at = now(),
        p1_score = coalesce((select score from public.room_players where room_id = p_room and user_id = m.p1_id), 0),
        p2_score = coalesce((select score from public.room_players where room_id = p_room and user_id = m.p2_id), 0),
        winner_id = case when m.p1_id = p_uid then m.p2_id else m.p1_id end,
        winner_name = case when m.p1_id = p_uid then m.p2_name else m.p1_name end
      where id = m.id;
      perform private.advance_winner(m.id);
    end if;
  end if;
end;
$$;

-- Same as 0018, plus: a room left with only bots closes, and the host is never handed to a bot.
create or replace function public.room_leave(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; v_next public.room_players;
begin
  select * into r from public.game_rooms where id = p_room for update;
  if not found then return; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then return; end if;
  if r.status = 'playing' and not p.forfeit then perform private.forfeit(p_room, v_uid, 'left'); return; end if;
  if r.match_id is not null then raise exception 'Tournament match rooms stay open. Go back to the tournament instead.'; end if;
  delete from public.room_players where room_id = p_room and user_id = v_uid;
  if not exists (select 1 from public.room_players o where o.room_id = p_room and not private.is_bot(o.user_id)) then
    delete from public.game_rooms where id = p_room;
    return;
  end if;
  insert into public.room_events (room_id, seat, round, kind, data)
  values (p_room, p.seat, r.round, 'leave', jsonb_build_object('name', p.name));
  if r.host_id = v_uid then
    select * into v_next from public.room_players where room_id = p_room order by private.is_bot(user_id), seat limit 1;
    update public.game_rooms set host_id = v_next.user_id, updated_at = now() where id = p_room;
    insert into public.room_events (room_id, user_id, seat, round, kind, data)
    values (p_room, v_next.user_id, v_next.seat, r.round, 'host', jsonb_build_object('name', v_next.name));
  else
    update public.game_rooms set updated_at = now() where id = p_room;
  end if;
end;
$$;

-- ---------- guards ----------
create or replace function private.bot_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'friendships' then
    if private.is_bot(new.requester_id) or private.is_bot(new.addressee_id) then raise exception 'Bots can''t be added as friends'; end if;
  elsif tg_table_name = 'game_rooms' then
    if new.stake > 0 and new.stake is distinct from old.stake and private.has_bots(new.id) then
      raise exception 'Remove the bots to play for coins'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists bot_guard on public.friendships;
create trigger bot_guard before insert on public.friendships for each row execute function private.bot_guard();
drop trigger if exists bot_guard on public.game_rooms;
create trigger bot_guard before update of stake on public.game_rooms for each row execute function private.bot_guard();

-- Same as 0020, without bots.
create or replace function public.player_search(p_q text)
returns table(user_id uuid, name text, relation text, games_together integer)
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
    and not private.is_guest(p.user_id) and not private.is_bot(p.user_id)
  order by (p.friend_code = upper(trim(p_q))) desc, (lower(p.name) like v_q || '%') desc,
    (select count(*) from public.game_results g where v_uid = any(g.player_ids) and p.user_id = any(g.player_ids)) desc, p.name
  limit 20;
end;
$$;

-- ---------- privileges ----------
revoke all on function private.is_bot(uuid), private.has_bots(uuid), private.free_bot(uuid), private.bot_guard()
  from public, anon, authenticated;
revoke all on function public.room_add_bot(uuid), public.room_remove_bot(uuid, uuid) from public, anon;
grant execute on function public.room_add_bot(uuid), public.room_remove_bot(uuid, uuid) to authenticated;
revoke all on function public.player_search(text) from public, anon;
grant execute on function public.player_search(text) to authenticated;
