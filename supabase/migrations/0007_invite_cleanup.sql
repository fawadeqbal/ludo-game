-- Game Night: invites that tidy themselves up.
-- * An invite disappears as soon as you join that room or tournament (however you joined).
-- * Tournament invites disappear when the tournament starts, ends or is deleted; room invites when the room closes.
-- * An invite pops up on the home screen once. After it has been shown (or you tap ×) it's marked as seen
--   and only listed on the Tournaments or Rooms page, until you join or decline it.
-- Run this once in the Supabase SQL Editor after 0001-0006.

alter table public.game_invites add column if not exists dismissed_at timestamptz;

-- ---------- clean up automatically ----------
create or replace function private.invites_on_join()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'tournament_players' then
    delete from public.game_invites i using public.tournaments t
    where t.id = new.tournament_id and i.kind = 'tournament' and i.code = t.code and i.to_id = new.user_id;
  else
    delete from public.game_invites i using public.game_rooms r
    where r.id = new.room_id and i.kind = 'room' and i.code = r.code and i.to_id = new.user_id;
  end if;
  return new;
end;
$$;

create or replace function private.invites_on_close()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.game_invites
    where code = old.code and kind = case when tg_table_name = 'tournaments' then 'tournament' else 'room' end;
    return old;
  end if;
  if new.status <> 'registration' then
    delete from public.game_invites where code = new.code and kind = 'tournament';
  end if;
  return new;
end;
$$;

drop trigger if exists tournament_players_clear_invites on public.tournament_players;
create trigger tournament_players_clear_invites after insert on public.tournament_players
  for each row execute function private.invites_on_join();
drop trigger if exists room_players_clear_invites on public.room_players;
create trigger room_players_clear_invites after insert on public.room_players
  for each row execute function private.invites_on_join();
drop trigger if exists tournaments_clear_invites on public.tournaments;
create trigger tournaments_clear_invites after update of status or delete on public.tournaments
  for each row execute function private.invites_on_close();
drop trigger if exists game_rooms_clear_invites on public.game_rooms;
create trigger game_rooms_clear_invites after delete on public.game_rooms
  for each row execute function private.invites_on_close();

-- Tidy the invites already sent.
delete from public.game_invites i using public.tournaments t
where i.kind = 'tournament' and i.code = t.code
  and (t.status <> 'registration'
       or exists (select 1 from public.tournament_players p where p.tournament_id = t.id and p.user_id = i.to_id));
delete from public.game_invites i
where i.kind = 'tournament' and not exists (select 1 from public.tournaments t where t.code = i.code);
delete from public.game_invites i using public.game_rooms r
where i.kind = 'room' and i.code = r.code
  and exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = i.to_id);
delete from public.game_invites i
where i.kind = 'room' and not exists (select 1 from public.game_rooms r where r.code = i.code);

-- ---------- dismiss and decline ----------
-- Seen on the home screen (or ×): don't pop it up again, keep it listed on the Tournaments or Rooms page.
create or replace function public.invite_dismiss(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.game_invites set dismissed_at = coalesce(dismissed_at, now())
  where id = p_id and to_id = (select auth.uid());
end;
$$;

-- Decline: remove it for good.
create or replace function public.invite_decline(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.game_invites where id = p_id and to_id = (select auth.uid());
end;
$$;

revoke all on function private.invites_on_join(), private.invites_on_close() from public, anon, authenticated;
revoke all on function public.invite_dismiss(uuid), public.invite_decline(uuid) from public, anon;
grant execute on function public.invite_dismiss(uuid), public.invite_decline(uuid) to authenticated;
