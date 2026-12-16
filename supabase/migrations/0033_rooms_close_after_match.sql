-- 0033: rooms close on their own after a match. Run this once in the Supabase SQL editor, after 0001-0032. Safe to run twice.
--
-- Before this, a finished room stayed in everyone's room list for ever. Now, once a game ends, the room waits for
-- the next one and then closes by itself if nobody plays on:
--   * Friends' rooms: 15 minutes after the last thing that happened (the game ending, someone asking for a rematch,
--     someone leaving). Rematch or Back to lobby keeps the room open; Back to lobby falls under the 2-day lobby rule.
--   * Quick match and ranked rooms: 5 minutes. The players found each other by chance, so the room goes sooner.
--   * Tournament match rooms: 1 hour after the match is decided. The bracket keeps the result.
-- Games already played stay in game_results (its room_id becomes null), so history, scorecards, replays,
-- the leaderboard and badges don't change. The app shows the same countdown on the results screen and in Your rooms.

create or replace function private.tick_rooms()
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid; i int; v_round int;
begin
  for v_id in select id from public.game_rooms where status = 'playing' and turn_deadline < now() - interval '45 seconds'
              order by turn_deadline limit 100 loop
    begin
      select round into v_round from public.game_rooms where id = v_id;
      for i in 1..12 loop
        perform private.auto_roll(v_id, true);
        exit when not exists (select 1 from public.game_rooms where id = v_id and status = 'playing' and round = v_round);
      end loop;
    exception when others then raise notice 'tick_rooms %: %', v_id, sqlerrm;
    end;
  end loop;
  -- Lobbies nobody started.
  delete from public.game_rooms where kind in ('quick', 'ranked') and status = 'lobby' and created_at < now() - interval '10 minutes';
  delete from public.game_rooms where kind = 'casual' and match_id is null and status = 'lobby' and updated_at < now() - interval '2 days';
  -- After a match: nobody asked for a rematch or went back to the lobby in time.
  delete from public.game_rooms where kind = 'casual' and match_id is null and status = 'finished' and updated_at < now() - interval '15 minutes';
  delete from public.game_rooms where kind in ('quick', 'ranked') and match_id is null and status = 'finished' and updated_at < now() - interval '5 minutes';
  delete from public.game_rooms r where r.match_id is not null and r.status = 'finished' and r.updated_at < now() - interval '1 hour'
    and exists (select 1 from public.tournament_matches m where m.id = r.match_id and m.status = 'done');
end;
$$;

revoke all on function private.tick_rooms() from public, anon, authenticated;

-- The cron job from 0018 already runs private.tick_rooms() every minute. Schedule it again in case it's missing.
do $$ begin
  if not exists (select 1 from cron.job where jobname = 'game-night-rooms') then
    perform cron.schedule('game-night-rooms', '* * * * *', 'select private.tick_rooms()');
  end if;
exception when others then raise notice 'Room clean-up is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

-- ---------- Your rooms: also say what kind of room it is, so the app can show when a finished one closes ----------
drop function if exists public.my_rooms(text[], int);
create function public.my_rooms(p_status text[] default null, p_limit int default 20)
returns table (id uuid, code text, name text, game text, status text, rules jsonb, updated_at timestamptz,
  host_id uuid, match_id uuid, players int, kind text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.code, r.name, r.game, r.status, r.rules, r.updated_at, r.host_id, r.match_id,
    (select count(*)::int from public.room_players x where x.room_id = r.id), r.kind
  from public.game_rooms r
  where exists (select 1 from public.room_players p where p.room_id = r.id and p.user_id = (select auth.uid()))
    and (p_status is null or r.status = any (p_status))
  order by r.updated_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;
revoke all on function public.my_rooms(text[], int) from public, anon;
grant execute on function public.my_rooms(text[], int) to authenticated;

notify pgrst, 'reload schema';
