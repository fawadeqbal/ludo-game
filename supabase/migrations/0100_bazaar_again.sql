-- 0100: run this once in the Supabase SQL editor, after 0099. Safe to run twice.
--
-- Bazaar: whoever takes something, from the Bazaar or from a player, or adds to their own group has another turn.
-- They draw and play again, for as long as their cards match. Games that are being played go on by this rule.
-- Undo: bazaar_play_for of 0099_bazaar.sql.

create or replace function private.bazaar_play_for(r public.game_rooms, p_seat int, p_card text, p_to int, p_auto boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb := r.state - 'wait'; v_hand jsonb; v_n int[]; v_seats int; v_took jsonb := '[]'; v_bz jsonb; v_new jsonb; v_locks jsonb := '{}';
  v_data jsonb; v_next int; v_draws boolean; v_by int; v_left jsonb := '[]'; v_over boolean; v_kept boolean; v jsonb; i int;
begin
  select hands -> p_seat::text into v_hand from private.card_hands where room_id = r.id;
  if p_card is null or not coalesce(v_hand ? p_card, false) then raise exception 'You don''t have that card'; end if;
  v_n := private.nums(s -> 'n');
  v_seats := cardinality(v_n);
  if p_to is null or p_to < -1 or p_to >= v_seats or p_to >= 0 and left(s -> 'pots' -> p_to -> -1 ->> 0, 1) is distinct from left(p_card, 1) then
    raise exception 'That card doesn''t match there';
  end if;
  if p_to = -1 then
    select coalesce(jsonb_agg(c order by o) filter (where left(c, 1) = left(p_card, 1)), '[]'),
      coalesce(jsonb_agg(c order by o) filter (where left(c, 1) <> left(p_card, 1)), '[]') into v_took, v_bz
    from jsonb_array_elements_text(s -> 'bz') with ordinality x(c, o);
    s := s || jsonb_build_object('bz', case when v_took = '[]' then v_bz || to_jsonb(p_card) else v_bz end);
  elsif p_to <> p_seat then
    v_took := s -> 'pots' -> p_to -> -1;
    s := jsonb_set(s, array['pots', p_to::text], (s -> 'pots' -> p_to) - -1);
  end if;
  v_kept := v_took <> '[]' or p_to = p_seat;
  if v_kept then
    s := jsonb_set(s, array['pots', p_seat::text], (s -> 'pots' -> p_seat) || jsonb_build_array(v_took || to_jsonb(p_card)));
  end if;
  for i in 0 .. v_seats - 1 loop
    v_new := private.bazaar_settled(s -> 'pots' -> i, s -> 'lock' -> i);
    if v_new -> 'lock' <> s -> 'lock' -> i then
      v_locks := v_locks || jsonb_build_object(i::text, (select jsonb_agg(c order by o) from jsonb_array_elements(v_new -> 'lock') with ordinality x(c, o)
        where o > jsonb_array_length(s -> 'lock' -> i)));
    end if;
    s := jsonb_set(jsonb_set(s, array['pots', i::text], v_new -> 'pot'), array['lock', i::text], v_new -> 'lock');
  end loop;
  v_by := case when v_took = '[]' then (s ->> 'by')::int else p_seat end;
  v_n[p_seat + 1] := v_n[p_seat + 1] - 1;

  -- Who took something or added to their own plays again, and otherwise it is the next one. They draw for as long as there
  -- are cards, and after that who holds nothing is left out.
  v_next := case when v_kept then p_seat else (p_seat + 1) % v_seats end;
  v_draws := (s ->> 'rest')::int > 0;
  if not v_draws then
    for i in 1 .. v_seats loop
      exit when v_n[v_next + 1] > 0;
      v_next := (v_next + 1) % v_seats;
    end loop;
  end if;
  update private.card_hands set hands = jsonb_set(hands, array[p_seat::text], private.card_minus(v_hand, jsonb_build_array(p_card))) where room_id = r.id;
  if v_draws then
    v_n[v_next + 1] := v_n[v_next + 1] + 1;
    update private.card_hands set hands = jsonb_set(hands, array[v_next::text], (hands -> v_next::text) || (rest -> 0)), rest = rest - 0 where room_id = r.id;
  end if;
  v_over := v_n[v_next + 1] = 0;
  if v_over and v_by is not null and s -> 'bz' <> '[]' then
    v_left := s -> 'bz';
    s := jsonb_set(s || '{"bz": []}', array['pots', v_by::text], jsonb_build_array(v_left) || (s -> 'pots' -> v_by));
  end if;
  s := s || jsonb_build_object('n', to_jsonb(v_n), 'by', v_by, 'rest', (s ->> 'rest')::int - case when v_draws then 1 else 0 end);
  v_data := jsonb_build_object('t', 'play', 'c', p_card, 'to', p_to)
    || case when v_took <> '[]' then jsonb_build_object('took', v_took) else '{}' end
    || case when v_locks <> '{}' then jsonb_build_object('lock', v_locks) else '{}' end
    || case when v_draws then jsonb_build_object('draw', v_next) else '{}' end
    || case when v_next = p_seat and not v_over then '{"again": true}' else '{}'::jsonb end
    || case when v_left <> '[]' then jsonb_build_object('left', v_left) else '{}' end
    || case when v_over then '{"end": true}' else '{}'::jsonb end;

  update public.room_players p set
    score = (select coalesce(sum(private.bazaar_worth(left(c, 1))), 0) from jsonb_array_elements(s -> 'pots' -> p.seat::int) g, jsonb_array_elements_text(g) c)
      + 4 * (select coalesce(sum(private.bazaar_worth(c)), 0) from jsonb_array_elements_text(s -> 'lock' -> p.seat::int) c),
    state = jsonb_build_object('results', jsonb_build_array(jsonb_build_object(
      't', (p.state #>> '{results,0,t}')::int + case when p.seat = p_seat and v_took <> '[]' then 1 else 0 end,
      's', (p.state #>> '{results,0,s}')::int + case when p.seat = p_seat and p_to >= 0 then jsonb_array_length(v_took) else 0 end,
      'x', (p.state #>> '{results,0,x}')::int + case when p.seat = p_to and p_to <> p_seat then jsonb_array_length(v_took) else 0 end,
      'l', jsonb_array_length(s -> 'lock' -> p.seat::int))))
  where p.room_id = r.id;
  v := private.card_tell(r, p_seat, v_data, p_auto);
  if v_over then
    perform private.card_finish(r.id, s);
    return v;
  end if;
  update public.game_rooms set updated_at = now(), turn_seat = v_next,
    state = s || jsonb_build_object('wait', case when v_locks <> '{}' then 3 when v_kept then 2 else 1 end) where id = r.id;
  return v;
end;
$$;

revoke all on function private.bazaar_play_for(public.game_rooms, int, text, int, boolean) from public, anon, authenticated;
notify pgrst, 'reload schema';
