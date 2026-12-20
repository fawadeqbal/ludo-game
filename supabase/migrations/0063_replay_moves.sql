-- 0063: every move of a finished game is kept, so it can be replayed on the real board. Run this once in the
-- Supabase SQL editor, after 0062. It is safe to run again.
--
--  * game_results.moves: the game's moves in the order they were played, copied from room_events when the result is
--    saved (rooms and their events are deleted a few minutes after a game ends). One entry per move:
--    {k: kind (roll, skip, forfeit, draw), s: seat, u: player, d: what the server wrote for it}.
--    Carrom keeps the shot, what went in and the board after it (the board before it is the one after the last shot).
--  * game_card also returns moves, so anyone who can open a scorecard can watch its replay.
-- Games saved before this have no moves. Double six, Snakes and Kat replay from each player's results instead;
-- Carrom needs the moves.

alter table public.game_results add column if not exists moves jsonb;

create or replace function private.keep_moves()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.room_id is null or new.moves is not null then return new; end if;
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('k', e.kind, 's', e.seat, 'u', e.user_id,
           'd', case when new.game = 'carrom' then e.data - 'before' else e.data end)) order by e.id)
    into new.moves
  from public.room_events e
  where e.room_id = new.room_id and e.round = new.round and e.kind in ('roll', 'skip', 'forfeit', 'draw');
  return new;
end;
$$;
revoke all on function private.keep_moves() from public, anon, authenticated;

drop trigger if exists game_results_keep_moves on public.game_results;
create trigger game_results_keep_moves before insert on public.game_results
  for each row execute function private.keep_moves();

-- Same as 0011, plus moves.
create or replace function public.game_card(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'room_name', r.room_name, 'game', r.game, 'round', r.round, 'rules', r.rules,
    'players', r.players, 'player_ids', to_jsonb(r.player_ids), 'winner_names', to_jsonb(r.winner_names), 'top_score', r.top_score,
    'started_at', r.started_at, 'finished_at', r.finished_at, 'moves', r.moves,
    'room_code', case when (select auth.uid()) = any (r.player_ids) then r.room_code end,
    'match', (select jsonb_build_object('tournament_id', m.tournament_id, 'tournament', t.name, 'round', m.round, 'rounds', t.rounds)
              from public.tournament_matches m join public.tournaments t on t.id = m.tournament_id where m.room_id = r.room_id and r.room_id is not null limit 1))
  from public.game_results r
  where r.id = p_id and (select auth.uid()) is not null
    and (jsonb_array_length(r.players) >= 2 or (select auth.uid()) = any (r.player_ids));
$$;
