-- 0097: Calmer hands and less wind in archery. Run this once in the Supabase SQL editor, after 0096. Safe to run twice.
--
-- Aiming was too hard. The app now has one control to aim with and one that draws the bow and shoots, and a shot from it
-- says so with "h": 2. Its hands are calm: they move the sight by less than a ring of the target at every distance, where
-- before it was up to three. Shots without it, from app versions before this, and every saved game are worked out as they
-- were. Anybody may send either, and everyone who sends the same has the same sway for the same arrow.
--
-- The strongest wind is 3 m/s on the short range (it was 5) and 1.8 m/s on the long one (it was 3.2), for everyone.

-- Same as 0096, with less wind.
create or replace function private.archery_air(p_rules jsonb, p_before jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare v_most int := case when p_rules ->> 'range' = 'long' then 18 else 30 end; w int;
begin
  w := case when p_before is null then floor(random() * (v_most * 2 + 1))::int - v_most
    else least(greatest((p_before ->> 'w')::int + floor(random() * 13)::int - 6, -v_most), v_most) end;
  return jsonb_build_object('seed', 1 + floor(random() * 2147483000)::bigint, 'w', w, 'wy', floor(random() * 21)::int - 10);
end;
$$;

-- The same for calm hands. p_ring is how far they move, in millionths of the distance. They begin with no sway at all, so
-- the sight doesn't jump when the string moves, and tire after 4.5 seconds.
create or replace function private.archery_sway(p_seed bigint, p_axis int, p_ms int, p_ring float8)
returns bigint language plpgsql immutable set search_path = '' as $$
declare v_much float8;
begin
  v_much := case when p_ms < 900 then p_ring * (p_ms::float8 / 900) when p_ms < 4500 then p_ring
    else p_ring * (1 + (p_ms - 4500)::float8 / 4500) end;
  return floor((private.archery_wave(p_seed, p_axis * 2 + 1, p_ms, 1050) * '.82'::float8
    + private.archery_wave(p_seed, p_axis * 2 + 2, p_ms, 310) * '.18'::float8) * v_much + '.5'::float8);
end;
$$;

-- Same as 0096, and h is 1 or 2 if it is there.
create or replace function private.archery_possible(p_shot jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_shot) = 'object' and (select bool_and(coalesce(case when jsonb_typeof(p_shot -> k) = 'number'
      then (p_shot ->> k)::numeric = trunc((p_shot ->> k)::numeric) and abs((p_shot ->> k)::numeric) <= 60000 end, false))
    from unnest(array['x', 'y', 't', 'pull']) k), false)
    and (p_shot ->> 't')::numeric between 0 and 9000 and (p_shot ->> 'pull')::numeric between 350 and 1000
    and coalesce(p_shot -> 'h', '1'::jsonb) in ('1'::jsonb, '2'::jsonb) $$;

-- Same as 0096, with calm hands for a shot that has them.
create or replace function private.archery_flight(p_shot jsonb, p_distance int, p_air jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_seed bigint := (p_air ->> 'seed')::bigint; v_held int := (p_shot ->> 't')::int;
  v_ring float8; v_sway_x bigint; v_sway_z bigint; v_lift int; slope_x float8; slope_z float8; speed float8; ahead float8;
  x float8 := 0; y float8 := 0; z float8 := '1.62'::float8 - '.12'::float8;
  vx float8; vy float8; vz float8; wx float8 := (p_air ->> 'w')::float8 / 10; wy float8 := (p_air ->> 'wy')::float8 / 10;
  ax float8; ay float8; drag float8; nx float8; ny float8; nz float8; part float8; n int := 0;
  step constant float8 := 1::float8 / 250; c_drag constant float8 := '.0022'; c_gravity constant float8 := '9.81';
  c_middle constant float8 := '1.3';
begin
  -- How much the bow points over the eye's line at this distance, in millionths.
  v_lift := case p_distance when 10 then 27149 when 15 then 30719 when 20 then 36411 when 25 then 43029 when 30 then 50179
    when 35 then 57694 when 40 then 65496 when 50 then 81814 when 60 then 98992 when 70 then 117017 when 80 then 135928
    when 90 then 155800 end;
  if p_shot -> 'h' = '2'::jsonb then
    v_ring := case when p_distance < 40 then '.03'::float8 else '.061'::float8 end * 1000000 * '.65'::float8 / p_distance;
    v_sway_x := private.archery_sway(v_seed, 0, v_held, v_ring);
    v_sway_z := private.archery_sway(v_seed, 1, v_held, v_ring);
  else
    v_sway_x := private.archery_sway(v_seed, 0, v_held);
    v_sway_z := private.archery_sway(v_seed, 1, v_held);
  end if;
  slope_x := ((p_shot ->> 'x')::bigint + v_sway_x)::float8 / 1000000;
  slope_z := ((p_shot ->> 'y')::bigint + v_sway_z + v_lift)::float8 / 1000000
    + (c_middle - '1.62'::float8) / p_distance;
  speed := 18 + 40 * ((p_shot ->> 'pull')::float8 / 1000);
  ahead := speed / sqrt(1 + slope_x * slope_x + slope_z * slope_z);
  vx := ahead * slope_x; vy := ahead; vz := ahead * slope_z;
  loop
    n := n + 1;
    ax := vx - wx; ay := vy - wy;
    drag := c_drag * sqrt(ax * ax + ay * ay + vz * vz);
    vx := vx - drag * ax * step;
    vy := vy - drag * ay * step;
    vz := vz - (drag * vz + c_gravity) * step;
    nx := x + vx * step; ny := y + vy * step; nz := z + vz * step;
    if ny >= p_distance then
      part := (p_distance - y) / (ny - y);
      x := x + (nx - x) * part;
      z := z + (nz - z) * part;
      return jsonb_build_object('x', floor(x * 10000 + '.5'::float8)::bigint,
        'z', floor((z - c_middle) * 10000 + '.5'::float8)::bigint, 'time', n * 2 / 5);
    end if;
    x := nx; y := ny; z := nz;
    if z <= 0 then return jsonb_build_object('time', n * 2 / 5); end if;
  end loop;
end;
$$;

-- Same as 0096, and the arrow keeps h.
create or replace function private.archery_shoot_for(p_room uuid, p_uid uuid, p_shot jsonb, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.game_rooms; p public.room_players; v_d int; v_land jsonb; v_arrow jsonb; v_air jsonb; v_data jsonb; v_event bigint;
  v_after jsonb; v_so boolean; v_mv jsonb;
begin
  select * into r from public.game_rooms where id = p_room;
  select * into p from public.room_players where room_id = p_room and user_id = p_uid;
  if p_shot is not null then
    if not private.archery_possible(p_shot) then raise exception 'That shot isn''t possible'; end if;
    v_mv := jsonb_build_object('x', (p_shot ->> 'x')::int, 'y', (p_shot ->> 'y')::int, 't', (p_shot ->> 't')::int, 'pull', (p_shot ->> 'pull')::int)
      || case when p_shot -> 'h' = '2'::jsonb then '{"h": 2}'::jsonb else '{}'::jsonb end;
  end if;
  v_so := r.state ? 'so';
  v_d := private.archery_distance(r.rules, (r.state ->> 'r')::int);
  v_land := case when v_mv is null then '{}'::jsonb else private.archery_flight(v_mv, v_d, r.state) end;
  v_arrow := jsonb_build_object('r', (r.state ->> 'r')::int, 'd', v_d, 'x', v_land -> 'x', 'z', v_land -> 'z', 'auto', p_auto)
    || private.archery_points(v_land, v_d) || case when v_so then '{"so": true}'::jsonb else '{}'::jsonb end;
  v_air := private.archery_air(r.rules, case when v_so or (r.state ->> 'a')::int < 3 then r.state end);
  update public.room_players set score = score + case when v_so then 0 else (v_arrow ->> 'p')::int end,
    state = jsonb_set(coalesce(state, '{}'::jsonb), '{results}', coalesce(state -> 'results', '[]'::jsonb) || jsonb_build_array(v_arrow))
  where room_id = p_room and user_id = p_uid;
  v_data := v_arrow || jsonb_build_object('mv', v_mv, 'seed', r.state -> 'seed', 'w', r.state -> 'w', 'wy', r.state -> 'wy',
    'n', r.state -> 'a', 'name', p.name);
  insert into public.room_events (room_id, user_id, seat, round, kind, data)
  values (p_room, p_uid, p.seat, r.round, 'roll', v_data) returning id into v_event;
  -- The flight, and a look at where it landed.
  v_after := coalesce(private.archery_next(p_room, p.seat, v_air, case when v_mv is null then 1 else 3 + (v_land ->> 'time')::int / 100 end),
    r.state);
  v_data := v_data || jsonb_build_object('next', jsonb_build_object('seed', v_after -> 'seed', 'w', v_after -> 'w', 'wy', v_after -> 'wy'),
    'r2', v_after -> 'r', 'a2', v_after -> 'a', 'f2', v_after -> 'f');
  update public.room_events set data = v_data where id = v_event;
  return v_data || jsonb_build_object('id', v_event, 'seat', p.seat, 'user_id', p_uid);
end;
$$;

-- The computer is mostly off by 2 rings now (it was 2.5), as people shoot better with the new controls.
create or replace function private.archery_bot_shot(r public.game_rooms)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare v_d int := private.archery_distance(r.rules, (r.state ->> 'r')::int); v_plain jsonb; v_shot jsonb; v_ring float8; v_bell float8; k text;
begin
  v_ring := case when v_d < 40 then 300 else 610 end;
  v_shot := jsonb_build_object('x', 0, 'y', 0, 't', 1400 + floor(random() * 1900)::int, 'pull', 1000);
  v_plain := private.archery_flight(v_shot, v_d, r.state);
  foreach k in array array['x', 'z'] loop
    select (sum(random()) - 6) * .72 into v_bell from generate_series(1, 12);
    v_shot := jsonb_set(v_shot, array[case k when 'x' then 'x' else 'y' end], to_jsonb(least(greatest(
      round((v_bell * 2.0 * v_ring - coalesce((v_plain ->> k)::int, 0)) * 100 / v_d)::int, -60000), 60000)));
  end loop;
  return v_shot;
end;
$$;

revoke all on function private.archery_sway(bigint, int, int, float8) from public, anon, authenticated;
