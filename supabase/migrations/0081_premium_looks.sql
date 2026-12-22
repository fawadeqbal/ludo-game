-- Three premium looks for the Flutter app (F9.10): Royal Onyx, Mughal Garden and Truck Art, each with dice, a board
-- and an avatar frame. A board brings its own carrom board and striker.
-- Run after 0080_delete_account.sql. Safe to run again: it never changes a price someone set since.
-- They cost millions of coins: 2,000,000 for dice, 5,000,000 for a board and 1,000,000 for a frame.
-- They start switched off, so nothing changes for players until they are put on sale in the admin panel. That should
-- wait until the app version that can draw them is out.
-- The web app doesn't know them: there, someone who wears one is shown with the classic look.
-- Additive: for the looks there are today, every function works as before.

-- ---------- a look can cost up to 100 million coins, like a table ----------
alter table public.shop_looks drop constraint if exists shop_looks_price_check;
alter table public.shop_looks add constraint shop_looks_price_check check (price between 0 and 100000000);

-- As in 0044, with the higher limit.
create or replace function public.admin_look_save(p_kind text, p_id text, p jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l public.shop_looks; v_old jsonb; v_new jsonb;
begin
  perform private.admin_require('economy.edit');
  select * into l from public.shop_looks x where x.kind = p_kind and x.id = p_id for update;
  if not found then raise exception 'That look isn''t in the shop' using errcode = 'P0002'; end if;
  if l.locked then raise exception 'Starter looks are free for everyone and can''t be changed' using errcode = '22023'; end if;
  v_old := private.admin_look_json(p_kind, p_id);
  update public.shop_looks set
    price = case when p ? 'price' then private.admin_num(p, 'price', 0, 100000000, 'Price in coins', true) else price end,
    gems = case when p ? 'gems' then private.admin_num(p, 'gems', 1, 100000, 'Price in gems', true) else gems end,
    lvl = case when p ? 'lvl' then private.admin_num(p, 'lvl', 1, 1000, 'Free from level', true) else lvl end,
    on_sale = coalesce((p ->> 'onSale')::boolean, on_sale)
  where kind = p_kind and id = p_id;
  v_new := private.admin_look_json(p_kind, p_id);
  perform private.admin_econ_log('economy.look', p_kind || ':' || p_id, 'Changed ' || p_kind || ' ' || p_id, p_reason, v_old, v_new);
  return v_new;
end $$;

-- ---------- some looks are only sold at their full price: never in a daily deal or a lucky box ----------
alter table public.shop_looks add column if not exists exclusive boolean not null default false;

create or replace function private.is_exclusive(p_kind text, p_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shop_looks l where l.kind = p_kind and l.id = p_id and l.exclusive);
$$;
revoke all on function private.is_exclusive(text, text) from public, anon, authenticated;

-- As in 0029, without them.
create or replace function private.store_deals(p_day date)
returns table (kind text, id text, price int, was int)
language sql stable set search_path = '' as $$
  select s.kind, s.id, (greatest(5, round(s.price * (100 - c.deal_off) / 100.0 / 5) * 5))::int, s.price
  from private.shop_items() s, public.economy_config c
  where s.price > 0 and s.kind in ('dice', 'theme', 'frame', 'title', 'sound')
    and not private.is_exclusive(s.kind, s.id)
  order by md5(p_day::text || s.kind || s.id)
  limit 4;
$$;

-- As in 0030, without them.
create or replace function public.box_open(p_box text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); l record; v_look record; v_have int; v_prize jsonb;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_box not in ('box_lucky', 'box_gold', 'box_diamond') then raise exception 'That isn''t a box'; end if;
  perform private.ensure_progress(v_uid);
  perform 1 from public.player_progress where user_id = v_uid for update;   -- one box at a time
  update public.player_items set qty = qty - 1 where user_id = v_uid and item = p_box and qty > 0;
  if not found then raise exception 'You don''t have one of these'; end if;

  -- Weighted pick: the smallest -ln(random) / weight wins.
  select * into l from private.box_loot(p_box) x order by -ln(1 - random()) / x.weight limit 1;

  if l.prize = 'look' then
    select s.kind, s.id into v_look from private.shop_items() s
    where (s.price > 0 or s.need = 'gems') and (p_box <> 'box_lucky' or (s.price between 1 and 300))
      and not private.item_unlocked(v_uid, s.kind, s.id)
      and not private.is_exclusive(s.kind, s.id)
    order by (p_box = 'box_diamond' and coalesce(s.need, '') = 'gems') desc, random() limit 1;
    if found then
      update public.player_progress set owned = array_append(coalesce(owned, '{}'), v_look.kind || ':' || v_look.id) where user_id = v_uid;
      v_prize := jsonb_build_object('prize', 'look', 'kind', v_look.kind, 'id', v_look.id);
    else
      v_prize := jsonb_build_object('prize', 'coins', 'coins', l.coins, 'note', 'You own every look, so you get coins');
    end if;
  elsif l.item is not null then
    select coalesce((select qty from public.player_items where user_id = v_uid and item = l.item), 0) into v_have;
    if v_have + l.qty > 20 then
      v_prize := jsonb_build_object('prize', 'coins', 'coins', 200 * l.qty, 'note', 'Your bag of these is full, so you get coins');
    else
      perform private.give_item(v_uid, l.item, l.qty);
      v_prize := jsonb_build_object('prize', l.prize, 'item', l.item, 'qty', l.qty);
    end if;
  else
    v_prize := jsonb_build_object('prize', l.prize, 'coins', l.coins, 'gems', l.gems);
  end if;
  if coalesce((v_prize ->> 'coins')::int, 0) > 0 or coalesce((v_prize ->> 'gems')::int, 0) > 0 then
    perform private.pay(v_uid, coalesce((v_prize ->> 'coins')::int, 0), coalesce((v_prize ->> 'gems')::int, 0), 'box:' || p_box);
  end if;
  insert into public.box_opens (user_id, box, prize) values (v_uid, p_box, v_prize);
  delete from public.box_opens where user_id = v_uid and id < (select min(id) from (select id from public.box_opens where user_id = v_uid order by id desc limit 50) z);
  return jsonb_build_object('box', p_box, 'prize', v_prize, 'progress', public.my_progress());
end;
$$;

-- ---------- the looks, switched off ----------
insert into public.shop_looks (kind, id, price, on_sale, exclusive, sort)
select k.kind, l.id, k.price, false, true,
  (select coalesce(max(x.sort), 0) from public.shop_looks x where x.kind = k.kind) + l.n * 10
from (values ('dice', 2000000), ('theme', 5000000), ('frame', 1000000)) k(kind, price)
cross join (values ('onyx', 1), ('mughal', 2), ('truck', 3)) l(id, n)
on conflict (kind, id) do nothing;
