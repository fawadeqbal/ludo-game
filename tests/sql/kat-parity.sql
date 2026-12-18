-- Checks the server's Kat engine against cases from the app's engine.
-- node tests/kat-parity.js > /tmp/kat-cases.json
-- psql ... -f tests/sql/kat-parity.sql (as a superuser: it reads /tmp/kat-cases.json)
create temp table kat_cases as select t.i, t.c from jsonb_array_elements(pg_read_file('/tmp/kat-cases.json')::jsonb) with ordinality t(c, i);
do $$
declare x record; o jsonb; v_err text; v_bad int := 0; v_n int := 0;
begin
  for x in select * from kat_cases order by i loop
    v_n := v_n + 1; v_err := null; o := null;
    begin
      o := private.kat_play(x.c -> 'r', x.c -> 'p', x.c -> 'mv', null, null, x.c -> 'hist');
    exception when others then v_err := sqlerrm;
    end;
    if x.c ? 'err' then
      if v_err is distinct from x.c ->> 'err' then
        v_bad := v_bad + 1;
        if v_bad <= 10 then raise notice 'case %: expected error "%", got % / %', x.i, x.c ->> 'err', v_err, o; end if;
      end if;
    elsif v_err is not null or o -> 'p' <> x.c -> 'out' -> 'p' or o -> 'x' <> x.c -> 'out' -> 'x' or (o ->> 'm')::int <> (x.c -> 'out' ->> 'm')::int
       or o -> 'end' <> x.c -> 'out' -> 'end' or (o ->> 'win')::int <> (x.c -> 'out' ->> 'win')::int or o -> 'key' <> x.c -> 'out' -> 'key' then
      v_bad := v_bad + 1;
      if v_bad <= 10 then raise notice 'case %: expected %, got % %', x.i, x.c -> 'out', o, v_err; end if;
    end if;
  end loop;
  raise notice 'kat parity: % cases, % different', v_n, v_bad;
  if v_bad > 0 then raise exception 'kat parity failed'; end if;
end $$;
