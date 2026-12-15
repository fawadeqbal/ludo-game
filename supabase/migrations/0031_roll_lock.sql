-- 0031: one tap, one roll. Run this once in the Supabase SQL editor, after 0001-0030. Safe to run twice.
--
-- The server already turns down a roll from a player whose turn it isn't. This adds a second check for
-- repeat taps: the phone now sends the id of the newest roll it has shown (p_seen). If a newer roll exists,
-- the phone is tapping on an old screen (a double tap, a tap while the last roll was still landing, or the
-- same player on two phones), so the roll is turned down. A chain roll on a 6 still works: by then the phone
-- has shown the 6, so its p_seen is up to date.
--
-- The gem re-roll in Double six (0029) gets the same check, so a double tap can never spend gems twice.
--
-- Older copies of the app that don't send p_seen still roll as before (the check is skipped).
-- The automatic roll when the timer runs out and bots don't go through these two functions, so they're unchanged.

-- The old one-argument versions go, so that the app's call (with or without p_seen) has exactly one match.
drop function if exists public.dice_roll(uuid);
drop function if exists public.snakes_roll(uuid);

create or replace function private.check_roll_seen(p_room uuid, p_seen bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Wait for anyone else's roll on this room to finish first, so the check sees it.
  perform 1 from public.game_rooms where id = p_room for update;
  if p_seen is not null and exists (
    select 1 from public.room_events e where e.room_id = p_room and e.kind = 'roll' and e.id > p_seen
  ) then
    raise exception 'Wait for the last roll to land' using errcode = 'P0001', hint = 'roll_stale';
  end if;
end;
$$;

create or replace function public.dice_roll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.roll_for(p_room, (select auth.uid()), false);
end;
$$;

create or replace function public.snakes_roll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.snakes_roll_for(p_room, (select auth.uid()), false);
end;
$$;

-- The gem re-roll: 0029's function moves to private.dice_reroll_core unchanged, and the app's call goes
-- through the same check first. (Run after 0029; if 0029 is run again later, run this file again too.)
do $$
begin
  if to_regprocedure('public.dice_reroll(uuid)') is not null then
    drop function if exists private.dice_reroll_core(uuid);
    alter function public.dice_reroll(uuid) rename to dice_reroll_core;
    alter function public.dice_reroll_core(uuid) set schema private;
  end if;
end $$;

create or replace function public.dice_reroll(p_room uuid, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  perform private.check_roll_seen(p_room, p_seen);
  return private.dice_reroll_core(p_room);
end;
$$;

-- ---------- privileges ----------
revoke all on function private.dice_reroll_core(uuid) from public, anon, authenticated;
revoke all on function public.dice_reroll(uuid, bigint) from public, anon;
grant execute on function public.dice_reroll(uuid, bigint) to authenticated;
revoke all on function private.check_roll_seen(uuid, bigint) from public, anon, authenticated;
revoke all on function public.dice_roll(uuid, bigint), public.snakes_roll(uuid, bigint) from public, anon;
grant execute on function public.dice_roll(uuid, bigint), public.snakes_roll(uuid, bigint) to authenticated;

-- Tell the API about the new arguments straight away.
notify pgrst, 'reload schema';
