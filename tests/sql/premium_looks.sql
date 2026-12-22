-- The premium looks (0082), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/premium_looks.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "premium looks: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000081' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000081' || c)::uuid, c || '@pl' from unnest(array['a', 'f']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id) select '00000000-0000-0000-0000-00000000081f'::uuid, id from public.admin_roles where key = 'owner'
  on conflict do nothing;
do $$
declare v jsonb; v_e text; v_uid constant uuid := '00000000-0000-0000-0000-00000000081a'; v_n int;
begin
  select count(*) into v_n from public.shop_looks where id in ('onyx', 'mughal', 'truck') and exclusive and not on_sale;
  perform pg_temp.ok(v_n = 9, 'nine looks, switched off: ' || v_n);

  -- Switched off, nobody gets one.
  perform pg_temp.as_user('a');
  perform public.my_progress();
  update public.player_progress set coins = 9000000 where user_id = v_uid;
  v_e := pg_temp.err($q$select public.shop_buy('theme', 'mughal')$q$);
  perform pg_temp.ok(v_e like '%can''t be bought%', 'off: not sold: ' || v_e);
  perform pg_temp.ok((select (e ->> 'off')::boolean from jsonb_array_elements(public.game_prices() -> 'looks') e
    where e ->> 'kind' = 'theme' and e ->> 'id' = 'mughal'), 'off: the apps are told so');

  -- Staff put them on sale, and can ask more than a million.
  perform pg_temp.as_user('f');
  v := public.admin_look_save('theme', 'mughal', '{"onSale": true, "price": 6000000}', 'Testing');
  perform pg_temp.ok((v ->> 'price')::int = 6000000, 'staff can ask six million');
  v_e := pg_temp.err($q$select public.admin_look_save('theme', 'mughal', '{"price": 100000001}')$q$);
  perform pg_temp.ok(v_e like '%whole number%', 'but not more than 100 million: ' || v_e);
  update public.shop_looks set on_sale = true where exclusive;

  -- Bought at the full price.
  perform pg_temp.as_user('a');
  perform public.shop_buy('theme', 'mughal');
  perform pg_temp.ok((select coins from public.player_progress where user_id = v_uid) = 3000000, 'it costs its full price');
  v_e := pg_temp.err($q$select public.shop_buy('theme', 'truck')$q$);
  perform pg_temp.ok(v_e <> 'none', 'too dear: ' || v_e);
  perform public.shop_equip('theme', 'mughal');

  -- On sale, they still never come cheap.
  select count(*) into v_n from generate_series(date '2027-01-01', date '2028-12-31', '1 day') d, private.store_deals(d::date) s
  where s.id in ('onyx', 'mughal', 'truck');
  perform pg_temp.ok(v_n = 0, 'never a daily deal: ' || v_n);
  select count(*) into v_n from generate_series(date '2027-01-01', date '2027-01-31', '1 day') d, private.store_deals(d::date);
  perform pg_temp.ok(v_n = 31 * 4, 'still four deals a day: ' || v_n);
  update public.box_prizes set weight = case when prize = 'look' then 1000 else 1 end;
  for i in 1..60 loop
    insert into public.player_items (user_id, item, qty) values (v_uid, 'box_diamond', 1)
      on conflict (user_id, item) do update set qty = 1;
    v := public.box_open('box_diamond') -> 'prize';
    perform pg_temp.ok(coalesce(v ->> 'id', '') not in ('onyx', 'mughal', 'truck'), 'never in a lucky box: ' || v::text);
  end loop;
  raise notice 'premium looks: ok';
end $$;
