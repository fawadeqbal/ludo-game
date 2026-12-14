-- Game history: every finished game is saved with each player's results and rolls.
-- Players keep their history even after they leave the room or the host closes it.

create table public.game_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.game_rooms(id) on delete set null,
  room_code text not null,
  room_name text not null,
  game text not null,
  round integer not null,
  rules jsonb not null,
  players jsonb not null,          -- [{user_id, name, seat, score, rank, results}] best first
  player_ids uuid[] not null,
  winner_names text[] not null,
  top_score integer not null,
  started_at timestamptz,
  finished_at timestamptz not null default now()
);
create index game_results_player_ids_idx on public.game_results using gin (player_ids);
create index game_results_room_idx on public.game_results (room_id, finished_at desc);

alter table public.game_results enable row level security;
create policy "Players can see games they played" on public.game_results
  for select to authenticated using ((select auth.uid()) = any (player_ids));

revoke all on public.game_results from anon;
revoke insert, update, delete, truncate on public.game_results from authenticated;

create or replace function private.save_result(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms;
begin
  select * into r from public.game_rooms where id = p_room;
  if not found or not exists (select 1 from public.room_players where room_id = p_room) then return; end if;
  insert into public.game_results (room_id, room_code, room_name, game, round, rules, players, player_ids, winner_names, top_score, started_at)
  select r.id, r.code, r.name, r.game, r.round, r.rules,
    jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'seat', p.seat, 'score', p.score, 'rank', p.rk,
      'results', coalesce(p.state -> 'results', '[]'::jsonb)) order by p.rk, p.seat),
    array_agg(p.user_id order by p.seat),
    array_agg(p.name order by p.seat) filter (where p.rk = 1),
    max(p.score),
    (select max(e.created_at) from public.room_events e where e.room_id = r.id and e.round = r.round and e.kind = 'start')
  from (select pl.*, rank() over (order by pl.score desc) as rk from public.room_players pl where pl.room_id = p_room) p;
end;
$$;

-- Same as before, plus saving the finished game.
create or replace function private.advance_turn(p_room uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_cur smallint; v_next smallint; v_round int;
begin
  select turn_seat, round into v_cur, v_round from public.game_rooms where id = p_room;
  select min(seat) into v_next from public.room_players where room_id = p_room and seat > v_cur;
  if v_next is null then
    update public.game_rooms set status = 'finished', turn_seat = null, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
    perform private.save_result(p_room);
    insert into public.room_events (room_id, round, kind) values (p_room, v_round, 'finish');
  else
    update public.game_rooms set turn_seat = v_next, state = '{}'::jsonb, updated_at = now()
    where id = p_room;
  end if;
end;
$$;

revoke all on function private.save_result(uuid) from public, anon, authenticated;
