-- For the Flutter app: a tournament that comes back every week by itself (F7.10), for a family or a club.
-- The organiser sets a start time on a tournament once and says "every week". From then on, three days before each
-- start a new tournament opens with the same settings, and everyone who ever played (or the whole club) gets the usual
-- invite. At the start time the draw makes itself. A week without enough players is skipped, and four such weeks in a
-- row pause the cup.
-- Additive: each week's cup is an ordinary tournament, so the web app shows, joins and plays it as it does any other.
-- The functions the web app calls stay as they are. Until someone makes a weekly cup, nothing behaves differently.

create table if not exists public.weekly_cups (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users (id) on delete cascade,
  club_id uuid references public.clubs (id) on delete set null,      -- set: all of its members are invited too
  name text not null check (char_length(name) between 1 and 40),
  game text not null,
  rules jsonb not null,
  format text not null check (format in ('knockout', 'round_robin', 'league')),
  max_players smallint not null check (max_players between 2 and 32),
  zone text not null,                                                -- where 9 PM stays 9 PM when the clocks change
  next_at timestamptz not null,                                      -- the next start
  opened_for timestamptz,                                            -- the start the newest tournament was opened for
  is_on boolean not null default true,
  missed smallint not null default 0,                                -- weeks in a row without enough players
  created_at timestamptz not null default now()
);
create index if not exists weekly_cups_host_idx on public.weekly_cups (host_id);
create index if not exists weekly_cups_club_idx on public.weekly_cups (club_id);
create index if not exists weekly_cups_next_idx on public.weekly_cups (next_at);
alter table public.weekly_cups enable row level security;
revoke all on public.weekly_cups from public, anon, authenticated;

-- Everyone who ever joined, and who asked not to be invited again.
create table if not exists public.weekly_cup_people (
  cup_id uuid not null references public.weekly_cups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  is_out boolean not null default false,
  primary key (cup_id, user_id)
);
create index if not exists weekly_cup_people_user_idx on public.weekly_cup_people (user_id);
alter table public.weekly_cup_people enable row level security;
revoke all on public.weekly_cup_people from public, anon, authenticated;

alter table public.tournaments add column if not exists weekly_id uuid references public.weekly_cups (id) on delete set null;
create index if not exists tournaments_weekly_idx on public.tournaments (weekly_id, starts_at) where weekly_id is not null;

-- The first start after p_after that is whole weeks after p_from, at the same time on the clock there.
create or replace function private.weekly_next(p_from timestamptz, p_zone text, p_after timestamptz)
returns timestamptz language sql stable set search_path = '' as $$
  select min(x.at) from (
    select ((p_from at time zone p_zone) + make_interval(weeks => w)) at time zone p_zone as at
    from generate_series(1, 2 + greatest(0, floor(extract(epoch from p_after - p_from) / 604800))::int) w) x
  where x.at > p_after;
$$;

create or replace function private.weekly_join()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_cup uuid;
begin
  select weekly_id into v_cup from public.tournaments where id = new.tournament_id;
  if v_cup is not null then
    insert into public.weekly_cup_people (cup_id, user_id) values (v_cup, new.user_id)
    on conflict (cup_id, user_id) do update set is_out = false;
  end if;
  return new;
end;
$$;
drop trigger if exists weekly_join on public.tournament_players;
create trigger weekly_join after insert on public.tournament_players for each row execute function private.weekly_join();

-- Lets the organiser's own functions run for them when the clock says so.
create or replace function private.act_as(p_user uuid)
returns void language sql set search_path = '' as $$
  select set_config('request.jwt.claims', case when p_user is null then '' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
$$;

-- Opens the tournament for the next start, and invites everyone.
create or replace function private.weekly_open(p_cup uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare w public.weekly_cups; v_code text; v_host text;
begin
  select * into w from public.weekly_cups where id = p_cup for update;
  perform private.act_as(w.host_id);
  v_code := public.tournament_new(w.name, w.game, w.rules, w.max_players, w.format);
  perform private.act_as(null);
  update public.tournaments set starts_at = w.next_at, weekly_id = w.id where code = v_code;
  update public.weekly_cups set opened_for = w.next_at where id = w.id;
  select coalesce((select name from public.profiles where user_id = w.host_id), 'A friend') into v_host;
  insert into public.game_invites (from_id, to_id, from_name, kind, code, title)
  select w.host_id, x.user_id, v_host, 'tournament', v_code, w.name
  from (select p.user_id from public.weekly_cup_people p where p.cup_id = w.id
        union select m.user_id from public.club_members m where m.club_id = w.club_id) x
  where x.user_id <> w.host_id
    and not exists (select 1 from public.weekly_cup_people o where o.cup_id = w.id and o.user_id = x.user_id and o.is_out)
    and not exists (select 1 from public.player_blocks b
                    where (b.user_id = x.user_id and b.blocked_id = w.host_id) or (b.user_id = w.host_id and b.blocked_id = x.user_id))
  on conflict (from_id, to_id, code) do nothing;
  return v_code;
end;
$$;

-- What the clock does: makes the draw at the start, moves on to the next week, and opens it three days before.
create or replace function private.tick_weekly()
returns void language plpgsql security definer set search_path = '' as $$
declare w public.weekly_cups; t public.tournaments; v_missed int;
begin
  for w in select * from public.weekly_cups where next_at <= now() order by next_at limit 200 for update skip locked loop
    v_missed := 0;
    begin
      select * into t from public.tournaments where weekly_id = w.id and starts_at = w.next_at and status = 'registration' for update;
      if found and (select count(*) from public.tournament_players where tournament_id = t.id) >= 2 then
        perform private.act_as(w.host_id);
        perform public.tournament_start(t.id);
      elsif found then
        delete from public.tournaments where id = t.id;
        v_missed := w.missed + 1;
        perform private.notify(array[w.host_id], 'games', 'weekly_missed', w.name || ' didn''t have enough players',
          case when v_missed >= 4 then 'That was four weeks in a row, so it''s paused. Turn it on again when you like.' else 'It''s back next week.' end,
          '#/tournaments', jsonb_build_object('title', w.name, 'paused', v_missed >= 4), 'wmiss:' || w.id);
      end if;
    exception when others then
      -- Such as a game that is closed for tournaments. The next week is another chance.
      raise warning 'weekly cup % not started: %', w.id, sqlerrm;
    end;
    perform private.act_as(null);
    update public.weekly_cups set next_at = private.weekly_next(w.next_at, w.zone, now()), missed = v_missed,
      is_on = is_on and v_missed < 4 where id = w.id;
  end loop;

  for w in select * from public.weekly_cups
           where is_on and opened_for is distinct from next_at and next_at <= now() + interval '3 days' order by next_at limit 200
           for update skip locked loop
    begin
      perform private.weekly_open(w.id);
    exception when others then
      raise warning 'weekly cup % not opened: %', w.id, sqlerrm;
    end;
    perform private.act_as(null);
  end loop;
end;
$$;

-- ---------- what the app calls ----------

-- Makes a tournament with a start time come back every week. With p_club, the organiser's whole club is invited each time.
create or replace function public.weekly_cup_make(p_t uuid, p_zone text, p_club boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments; v_id uuid; v_club uuid;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.host_id <> v_uid then raise exception 'Only the organiser can do that'; end if;
  if t.weekly_id is not null then return t.weekly_id; end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if t.starts_at is null or t.starts_at <= now() then raise exception 'Pick a start time first'; end if;
  if t.format = 'clubs' then raise exception 'A match between two clubs can''t come back every week'; end if;
  if t.entry_fee > 0 then raise exception 'A weekly cup is free to join. Take the entry fee off first.'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone) then raise exception 'Unknown time zone'; end if;
  if (select count(*) from public.weekly_cups where host_id = v_uid) >= 3 then
    raise exception 'You already run 3 weekly cups. Stop one first.';
  end if;
  if p_club then
    select id into v_club from public.clubs where owner_id = v_uid;
    if v_club is null then raise exception 'Only a club''s owner can invite the whole club every week'; end if;
  end if;
  insert into public.weekly_cups (host_id, club_id, name, game, rules, format, max_players, zone, next_at, opened_for)
  values (v_uid, v_club, t.name, t.game, t.rules, t.format, t.max_players, p_zone, t.starts_at, t.starts_at) returning id into v_id;
  update public.tournaments set weekly_id = v_id, updated_at = now() where id = t.id;
  insert into public.weekly_cup_people (cup_id, user_id) select v_id, user_id from public.tournament_players where tournament_id = t.id
  on conflict do nothing;
  return v_id;
end;
$$;

-- Pauses a cup or turns it on again. This week's tournament, when it is open already, still happens.
create or replace function public.weekly_cup_set(p_id uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.weekly_cups set is_on = coalesce(p_on, true), missed = 0 where id = p_id and host_id = (select auth.uid());
  if not found then raise exception 'Only the organiser can do that'; end if;
end;
$$;

-- Ends it for good. The tournaments that were played stay.
create or replace function public.weekly_cup_stop(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.weekly_cups where id = p_id and host_id = (select auth.uid());
  if not found then raise exception 'Only the organiser can do that'; end if;
end;
$$;

-- "Don't invite me any more", and back. Joining one again also brings the invites back.
create or replace function public.weekly_cup_invites(p_id uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.weekly_cups w where w.id = p_id and (exists (select 1 from public.weekly_cup_people p where p.cup_id = w.id and p.user_id = v_uid)
       or exists (select 1 from public.club_members m where m.club_id = w.club_id and m.user_id = v_uid))) then
    raise exception 'Weekly cup not found';
  end if;
  insert into public.weekly_cup_people (cup_id, user_id, is_out) values (p_id, v_uid, not coalesce(p_on, true))
  on conflict (cup_id, user_id) do update set is_out = excluded.is_out;
end;
$$;

-- The weekly cups this player runs or is invited to, with this week's tournament and the last ten champions.
create or replace function public.weekly_cups_list()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'game', w.game, 'format', w.format, 'max_players', w.max_players,
    'host_id', w.host_id, 'host', coalesce((select p.name from public.profiles p where p.user_id = w.host_id), 'A friend'),
    'club', (select c.name from public.clubs c where c.id = w.club_id), 'next_at', w.next_at, 'is_on', w.is_on,
    'invites', not coalesce((select p.is_out from public.weekly_cup_people p where p.cup_id = w.id and p.user_id = (select auth.uid())), false),
    'tournament_id', (select t.id from public.tournaments t where t.weekly_id = w.id and t.status <> 'finished' order by t.starts_at desc limit 1),
    'code', (select t.code from public.tournaments t where t.weekly_id = w.id and t.status <> 'finished' order by t.starts_at desc limit 1),
    'champions', (select coalesce(jsonb_agg(jsonb_build_object('user_id', x.champion_id, 'name', x.champion_name, 'at', x.finished_at, 'tournament_id', x.id)
                    order by x.finished_at desc), '[]')
                  from (select * from public.tournaments t where t.weekly_id = w.id and t.status = 'finished' and t.champion_name is not null
                        order by t.finished_at desc limit 10) x))
    order by w.next_at), '[]')
  from public.weekly_cups w
  where w.host_id = (select auth.uid())
     or exists (select 1 from public.weekly_cup_people p where p.cup_id = w.id and p.user_id = (select auth.uid()))
     or exists (select 1 from public.club_members m where m.club_id = w.club_id and m.user_id = (select auth.uid()));
$$;

do $$ declare f text; begin
  foreach f in array array['private.weekly_next(timestamptz, text, timestamptz)', 'private.weekly_join()', 'private.act_as(uuid)', 'private.weekly_open(uuid)',
    'private.tick_weekly()', 'public.weekly_cup_make(uuid, text, boolean)', 'public.weekly_cup_set(uuid, boolean)', 'public.weekly_cup_stop(uuid)',
    'public.weekly_cup_invites(uuid, boolean)', 'public.weekly_cups_list()'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    if f like 'public.%' then execute 'grant execute on function ' || f || ' to authenticated'; end if;
  end loop;
end $$;

do $$ begin
  perform cron.schedule('game-night-weekly', '* * * * *', 'select private.tick_weekly()');
exception when others then raise notice 'Weekly cups are not scheduled (pg_cron missing): %', sqlerrm;
end $$;
