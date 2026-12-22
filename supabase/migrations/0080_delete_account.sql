-- For the Flutter app: a player deletes their own account from the app (F9.6). Both app stores ask for it.
-- What goes and what stays is what /delete-account/ on the website says: the sign-in, email, profile, friends, play
-- money, items, chat and settings go; results of games with others stay on their scorecards, without the name.
-- What the player ran for others goes on without them: their rooms, club and tournaments pass to another player.
-- The photo's file is not in the database, so the app takes the photo away first.
-- Additive: no function or table the web app uses changes.

-- Results that others also have, with the name taken out.
create or replace function private.forget_name(p_uid uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_gone constant text := 'Deleted player';
begin
  update public.game_results g set
    players = (
      select jsonb_agg(case when e.x ->> 'user_id' = p_uid::text then e.x || jsonb_build_object('name', v_gone) else e.x end order by e.n)
      from jsonb_array_elements(g.players) with ordinality e(x, n)),
    winner_names = (
      select array_replace(g.winner_names, e.x ->> 'name', v_gone)
      from jsonb_array_elements(g.players) e(x)
      where e.x ->> 'user_id' = p_uid::text
      limit 1)
  where g.player_ids @> array[p_uid];

  update public.tournament_matches set
    p1_name = case when p1_id = p_uid then v_gone else p1_name end,
    p2_name = case when p2_id = p_uid then v_gone else p2_name end,
    winner_name = case when winner_id = p_uid then v_gone else winner_name end
  where p_uid in (p1_id, p2_id, winner_id);
  update public.tournaments set champion_name = v_gone where champion_id = p_uid;

  update public.room_events set data = data || jsonb_build_object('name', v_gone)
  where user_id = p_uid and data ? 'name';
  delete from public.notifications where data ->> 'user' = p_uid::text;  -- "Ali wants to be friends"
end;
$$;

-- Everything others still use is handed on, so deleting the account takes nothing of theirs along.
create or replace function private.hand_on(p_uid uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  -- Rooms: gives up a running game, then leaves. The rooms of tournament matches stay, for their scorecards.
  for v_id in
    select r.id from public.room_players p join public.game_rooms r on r.id = p.room_id
    where p.user_id = p_uid and r.match_id is null order by r.id
  loop
    perform public.room_leave(v_id);
    perform public.room_leave(v_id);  -- giving up one on one keeps the player on the result until they leave
  end loop;
  update public.game_rooms r set host_id = o.user_id
  from (select distinct on (room_id) room_id, user_id from public.room_players
        where user_id <> p_uid order by room_id, private.is_bot(user_id), seat) o
  where r.host_id = p_uid and o.room_id = r.id;

  perform public.club_leave();

  -- Tournaments: leaves those that haven't started, and the others get a new organiser.
  update public.tournaments t set host_id = o.user_id, updated_at = now()
  from (select distinct on (tournament_id) tournament_id, user_id from public.tournament_players
        where user_id <> p_uid order by tournament_id, out_round desc nulls first, joined_at) o
  where t.host_id = p_uid and o.tournament_id = t.id;
  for v_id in
    select t.id from public.tournament_players p join public.tournaments t on t.id = p.tournament_id
    where p.user_id = p_uid and t.status = 'registration' order by t.id
  loop
    perform public.tournament_leave(v_id);
  end loop;
end;
$$;

-- Deletes the caller's account for good. p_confirm must be 'DELETE', so no stray call can do it.
create or replace function public.account_delete(p_confirm text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_confirm is distinct from 'DELETE' then raise exception 'Confirm that you want to delete your account'; end if;
  if exists (select 1 from public.admin_staff where user_id = v_uid) then
    raise exception 'This account is on the staff list. Take it off in the admin panel first.';
  end if;
  if exists (select 1 from public.tournament_matches m join public.tournaments t on t.id = m.tournament_id
             where t.status = 'playing' and m.status not in ('done', 'bye') and v_uid in (m.p1_id, m.p2_id)) then
    raise exception 'You are still in a tournament. Finish your matches first.';
  end if;
  perform private.hand_on(v_uid);
  perform private.forget_name(v_uid);
  delete from auth.users where id = v_uid;  -- the rest of their rows go with it
end;
$$;

revoke all on function private.forget_name(uuid), private.hand_on(uuid), public.account_delete(text) from public, anon, authenticated;
grant execute on function public.account_delete(text) to authenticated;
