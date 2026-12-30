-- 0093: Carrom shots that can't be thrown. Run once in the Supabase SQL editor, after 0092. Safe to run twice.
--
--   1. A shot goes up the board, away from the player, as it did before 0092. This is a house rule: the official laws say
--      nothing about the way. A piece at the player's own baseline may still be hit, that stays without a foul.
--   2. The striker lies right on a red circle or clear of it, never on a part of it. The apps have always seen to that; now
--      the server does too.
--
-- The same goes for the training and the Daily Shot. Every kept answer keeps to it. An app from between 0092 and this one
-- can still aim back: it is told why, gets its board back and shoots again.

-- ---------- a stroke ----------
-- As 0092, with those two checks.
create or replace function public.carrom_shot(p_room uuid, p_shot jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid()); r public.game_rooms; p public.room_players; b record; v_s jsonb; v_o jsonb;
  v_x float8; v_y float8; v_vx float8; v_vy float8; v_lx float8; v_ly float8; v_fy float8; v_sp float8; v_side int;
  v_after jsonb; v_want int[]; v_got int[]; v_c text; v_event bigint; e jsonb; f jsonb; i int; j int; v_st jsonb; v_res jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into r from public.game_rooms where id = p_room for update;
  if not found or r.game <> 'carrom' then raise exception 'Room not found'; end if;
  if r.status <> 'playing' then raise exception 'The game is not running'; end if;
  select * into p from public.room_players where room_id = p_room and user_id = v_uid;
  if not found then raise exception 'You are not in this room'; end if;
  if p.seat is distinct from r.turn_seat then raise exception 'It is not your turn'; end if;
  v_s := r.state;
  if coalesce((v_s ->> 'v')::int, 0) <> 2 then raise exception 'This game started before the new Carrom rules. Start a new game'; end if;

  select * into b from private.carrom_board(p_room, r.round);
  if coalesce((p_shot ->> 'from')::bigint, 0) <> b.from_id then raise exception 'The board changed. Try again'; end if;

  -- The striker: on the shooter's own baseline, on a red circle or clear of it, not on a piece, up the board, not too hard.
  v_x := (p_shot ->> 'x')::float8; v_y := (p_shot ->> 'y')::float8; v_vx := (p_shot ->> 'vx')::float8; v_vy := (p_shot ->> 'vy')::float8;
  if v_x is null or v_y is null or v_vx is null or v_vy is null then raise exception 'That shot is missing something'; end if;
  v_side := coalesce((v_s -> 'sd' ->> p.seat::text)::int, 0);
  v_lx := case v_side when 1 then v_y when 2 then 1000 - v_x when 3 then 1000 - v_y else v_x end;
  v_ly := case v_side when 1 then 1000 - v_x when 2 then 1000 - v_y when 3 then v_x else v_y end;
  v_fy := case v_side when 1 then -v_vx when 2 then -v_vy when 3 then v_vx else v_vy end;
  v_sp := sqrt(v_vx * v_vx + v_vy * v_vy);
  if abs(v_ly - 860) > 1 or v_lx < 199 or v_lx > 801 then raise exception 'Put the striker on your baseline'; end if;
  if v_lx > 201 and v_lx < 262 or v_lx > 738 and v_lx < 799 then raise exception 'Put the striker right on the red circle, or clear of it'; end if;
  if v_sp > 2601 then raise exception 'That shot is too hard'; end if;
  if v_sp < 1 then raise exception 'Pull the striker further back'; end if;
  if v_fy > -0.02 * v_sp then raise exception 'Shots go up the board, away from you'; end if;
  for e in select * from jsonb_array_elements(b.board) loop
    if sqrt(((e ->> 1)::float8 - v_x) ^ 2 + ((e ->> 2)::float8 - v_y) ^ 2) < 58 then raise exception 'Move the striker off the piece first'; end if;
  end loop;

  -- The rules decide what stays down, what comes back and who shoots next.
  v_st := jsonb_build_object('p', coalesce(p_shot -> 'p', '[]'::jsonb), 'sk', coalesce((p_shot ->> 'sk')::boolean, false),
    't', coalesce((p_shot ->> 't')::boolean, false));
  if jsonb_typeof(v_st -> 'p') <> 'array' then raise exception 'That shot does not fit the board'; end if;
  if exists (select 1 from jsonb_array_elements(v_st -> 'p') x where jsonb_typeof(x) <> 'number'
             or not (v_s -> 'b') @> jsonb_build_array(x)) then raise exception 'That shot does not fit the board'; end if;
  v_o := private.carrom_rule(v_s, p.seat, v_st, private.carrom_seats(p_room));

  -- The board the phone sends back: the pieces the rules leave, on the surface, not in a pocket, not on top of each other.
  v_after := coalesce(p_shot -> 'board', '[]'::jsonb);
  if jsonb_typeof(v_after) <> 'array' then raise exception 'That shot does not fit the board'; end if;
  v_want := array(select (x #>> '{}')::int from jsonb_array_elements(v_o -> 'left') x order by 1);
  select coalesce(array_agg((x ->> 0)::int order by (x ->> 0)::int), '{}') into v_got from jsonb_array_elements(v_after) x;
  if v_got is distinct from v_want then
    -- An app from before 0092 brings back other pieces than these rules do. Whatever didn't go in has to be there; the
    -- pieces that did stay in a pocket or come back as the rules say, not as that app does.
    if cardinality(v_got) <> (select count(distinct g) from unnest(v_got) g)
       or exists (select 1 from unnest(v_got) g where not (v_s -> 'b') @> to_jsonb(g))
       or exists (select 1 from jsonb_array_elements(v_s -> 'b') x where not (v_st -> 'p') @> x and not (x #>> '{}')::int = any (v_got)) then
      raise exception 'That shot does not fit the board';
    end if;
    select coalesce(jsonb_agg(x order by o), '[]') into v_after from jsonb_array_elements(v_after) with ordinality u(x, o) where (x ->> 0)::int = any (v_want);
    v_after := private.carrom_place(v_after, array(select w from unnest(v_want) w where not w = any (v_got) order by w));
  end if;
  for i in 0 .. jsonb_array_length(v_after) - 1 loop
    e := v_after -> i;
    if jsonb_array_length(e) <> 3 or (e ->> 1)::float8 < 25 or (e ->> 1)::float8 > 975 or (e ->> 2)::float8 < 25 or (e ->> 2)::float8 > 975
       or least(sqrt(((e ->> 1)::float8 - 40) ^ 2 + ((e ->> 2)::float8 - 40) ^ 2), sqrt(((e ->> 1)::float8 - 960) ^ 2 + ((e ->> 2)::float8 - 40) ^ 2),
                sqrt(((e ->> 1)::float8 - 40) ^ 2 + ((e ->> 2)::float8 - 960) ^ 2), sqrt(((e ->> 1)::float8 - 960) ^ 2 + ((e ->> 2)::float8 - 960) ^ 2)) < 43.5 then
      raise exception 'That shot does not fit the board';
    end if;
    for j in i + 1 .. jsonb_array_length(v_after) - 1 loop
      f := v_after -> j;
      if sqrt(((e ->> 1)::float8 - (f ->> 1)::float8) ^ 2 + ((e ->> 2)::float8 - (f ->> 2)::float8) ^ 2) < 46 then
        raise exception 'That shot does not fit the board';
      end if;
    end loop;
  end loop;

  -- The shooter's line in the scorecard.
  select coalesce(string_agg(private.carrom_color((x #>> '{}')::int), '' order by o), '') into v_c
  from jsonb_array_elements(v_st -> 'p') with ordinality u(x, o);
  v_res := jsonb_build_object('c', v_c, 'b', (v_s ->> 'n')::int) || case when v_o ->> 'foul' <> '' then jsonb_build_object('f', v_o ->> 'foul') else '{}'::jsonb end
    || case when v_o ->> 'ill' <> '' then jsonb_build_object('i', v_o ->> 'ill') else '{}'::jsonb end
    || case when v_o ->> 'q' <> '' then jsonb_build_object('q', v_o ->> 'q') else '{}'::jsonb end
    || case when (v_o ->> 'nobreak')::boolean then jsonb_build_object('nb', true) else '{}'::jsonb end;
  update public.room_players set state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}', coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(v_res))
  where room_id = p_room and user_id = v_uid;

  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, v_uid, p.seat, r.round, 'roll', jsonb_build_object(
    'shot', jsonb_build_object('x', v_x, 'y', v_y, 'vx', v_vx, 'vy', v_vy), 'before', b.board, 'board', v_after, 'potted', v_st -> 'p',
    'sk', v_st -> 'sk', 'n', v_s -> 'n', 'law', 2, 'auto', false, 'name', p.name)
    || (v_o - 's' - 'left') || jsonb_build_object('gp', v_o -> 's' -> 'gp', 'bs', v_o -> 's' -> 'bs', 'qc', v_o -> 's' -> 'qc', 'qp', v_o -> 's' -> 'qp',
      'due2', v_o -> 's' -> 'due', 'w', v_o -> 's' -> 'w'))
  returning id into v_event;

  perform private.carrom_apply(p_room, v_o, v_after, v_event);

  select data into v_res from public.room_events where id = v_event;
  return v_res || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', v_uid,
    'score', (select score from public.room_players where room_id = p_room and user_id = v_uid));
end;
$$;

-- ---------- training and the Daily Shot ----------
-- As 0092, with the same two checks.
create or replace function private.training_stars_for(c public.training_challenges, p_shots jsonb)
returns int language plpgsql immutable set search_path = '' as $$
declare v_board jsonb := c.pieces; s jsonb; r record; v_n int; v_x float8; v_y float8; v_vx float8; v_vy float8; v_sp float8;
  v_open boolean := false; v_white boolean; v_queen boolean;     -- open: the queen still has to be covered
  c_white constant int[] := array[1, 3, 5, 8, 10, 12, 13, 15, 17];
begin
  if jsonb_typeof(p_shots) is distinct from 'array' then return null; end if;
  v_n := jsonb_array_length(p_shots);
  if v_n < 1 or v_n > c.par + 2 then return null; end if;
  for s in select * from jsonb_array_elements(p_shots) loop
    v_x := (s ->> 'x')::float8; v_y := (s ->> 'y')::float8; v_vx := (s ->> 'vx')::float8; v_vy := (s ->> 'vy')::float8;
    v_sp := sqrt(v_vx * v_vx + v_vy * v_vy);
    -- On the baseline, on a red circle or clear of it, not too hard, up the board, and not on a piece: as in every game.
    if v_x is null or v_y is null or v_sp is null or v_y <> 860 or v_x < 200 or v_x > 800 or v_sp > 2601 or v_sp < 1 or v_vy > -0.02 * v_sp
      or v_x > 201 and v_x < 262 or v_x > 738 and v_x < 799
      or exists (select 1 from jsonb_array_elements(v_board) p
                 where ((p ->> 1)::float8 - v_x) ^ 2 + ((p ->> 2)::float8 - v_y) ^ 2 < 59 * 59) then return null; end if;
    r := private.carrom_run(v_board, v_x, v_y, v_vx, v_vy);
    v_white := false; v_queen := false;
    if not (r.striker_in or not r.pocketed <@ (0 || c_white)
      or (exists (select 1 from jsonb_array_elements(r.board) p where (p ->> 0)::int = 0)
          and not exists (select 1 from jsonb_array_elements(r.board) p where (p ->> 0)::int = any (c_white)))) then
      v_board := r.board; v_white := r.pocketed && c_white; v_queen := 0 = any (r.pocketed);
    end if;
    if v_open and not v_white and not v_queen then v_board := private.carrom_place(v_board, array[0]); end if;
    v_open := v_queen and not v_white;
  end loop;
  if v_open or exists (select 1 from jsonb_array_elements(v_board) p where (p ->> 0)::int = any (0 || c_white)) then return null; end if;
  return 3 - greatest(0, v_n - c.par);
exception when invalid_text_representation or numeric_value_out_of_range or floating_point_exception then
  return null;
end $$;

revoke all on function private.training_stars_for(public.training_challenges, jsonb) from public, anon, authenticated;
revoke all on function public.carrom_shot(uuid, jsonb) from public, anon;
grant execute on function public.carrom_shot(uuid, jsonb) to authenticated;
