-- 0090: the Intermediate and Advanced stages of the carrom training, and the queen in a challenge.
-- Run this once in the Supabase SQL Editor, after 0089. Safe to run twice.
--
-- Twenty more challenges and one changed function. The ten Beginner ones have no queen, so they count as before.

-- The same ones as carrom_lessons_intermediate.dart and carrom_lessons_advanced.dart in the app, which a test there holds
-- against this list.
insert into public.training_challenges (id, stage, place, pieces, par) values
  ('carrom-2-01', 2, 1, '[[1,770,150]]', 1),
  ('carrom-2-02', 2, 2, '[[1,360,200]]', 1),
  ('carrom-2-03', 2, 3, '[[1,910,130],[2,860,370],[4,620,500]]', 1),
  ('carrom-2-04', 2, 4, '[[1,50,237],[2,116,396],[4,179,419]]', 1),
  ('carrom-2-05', 2, 5, '[[1,60,866]]', 1),
  ('carrom-2-06', 2, 6, '[[1,690,219],[3,582,271],[2,346,317],[4,824,489]]', 1),
  ('carrom-2-07', 2, 7, '[[1,245,99],[3,244,164],[2,704,257],[4,649,371]]', 2),
  ('carrom-2-08', 2, 8, '[[1,940,866],[3,240,300],[2,150,430]]', 2),
  ('carrom-2-09', 2, 9, '[[1,472,418],[2,430,456],[3,392,414],[4,434,376]]', 1),
  ('carrom-2-10', 2, 10, '[[1,833,139],[3,109,376],[5,251,254],[2,197,95],[4,862,457]]', 3),
  ('carrom-3-01', 3, 1, '[[0,864,463],[1,90,372],[2,918,476],[4,752,106]]', 2),
  ('carrom-3-02', 3, 2, '[[0,881,132],[1,853,183],[2,70,303]]', 1),
  ('carrom-3-03', 3, 3, '[[0,346,345],[1,292,332],[3,331,292],[2,886,441]]', 3),
  ('carrom-3-04', 3, 4, '[[0,750,204],[1,148,289],[2,194,239],[4,62,395]]', 2),
  ('carrom-3-05', 3, 5, '[[1,507,278],[3,452,268],[5,488,225]]', 3),
  ('carrom-3-06', 3, 6, '[[0,60,866],[1,820,330],[2,700,440]]', 2),
  ('carrom-3-07', 3, 7, '[[1,859,359],[3,150,348],[5,245,190],[2,306,430],[4,291,93]]', 3),
  ('carrom-3-08', 3, 8, '[[1,860,275],[3,841,446],[5,794,80],[8,688,384],[2,754,316],[4,310,223],[6,331,520]]', 4),
  ('carrom-3-09', 3, 9, '[[0,327,97],[1,208,256],[3,834,430],[5,717,346],[2,606,266],[4,579,514]]', 4),
  ('carrom-3-10', 3, 10, '[[0,500,500],[1,201,82],[3,193,284],[5,140,63],[8,918,129],[2,63,349],[4,871,353],[6,535,171]]', 5)
on conflict (id) do update set stage = excluded.stage, place = excluded.place, pieces = excluded.pieces, par = excluded.par;

-- The stars for these shots, or null when they don't solve it. As CarromLesson in the app: every white piece has to go
-- in, and the queen where she is on the board. A foul, a black piece in a pocket, or the last white one before the queen
-- puts the board back as it was and costs the shot. The queen needs a white one in the same shot or the next, or she
-- comes back to the middle.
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
    -- On the baseline, not too hard, up the board, and not on top of a piece: as in every game.
    if v_x is null or v_y is null or v_sp is null or v_y <> 860 or v_x < 200 or v_x > 800 or v_sp > 2601 or v_sp < 1 or v_vy >= -0.02 * v_sp
      or exists (select 1 from jsonb_array_elements(v_board) p
                 where ((p ->> 1)::float8 - v_x) ^ 2 + ((p ->> 2)::float8 - v_y) ^ 2 < 59 * 59) then return null; end if;
    r := private.carrom_run(v_board, v_x, v_y, v_vx, v_vy);
    v_white := false; v_queen := false;
    if not (r.striker_in or not r.pocketed <@ (0 || c_white)
      or (not r.banked and exists (select 1 from jsonb_array_elements(v_board) p
                                   where (p ->> 0)::int = r.first_hit and (p ->> 2)::float8 >= 804))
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
