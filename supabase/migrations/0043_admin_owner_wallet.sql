-- Admin panel: owners can adjust their own wallet.
-- Run after 0042_admin_hide_bots.sql. Safe to run again.
--
-- Staff can't change their own account, so nobody can quietly pay themselves. An owner is the exception for
-- coins, gems, items and looks: the change is still written to the audit log like any other. Bans, mutes,
-- renames and sign-outs on your own account are still refused.

create or replace function private.admin_check_wallet_target(p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is not null and p_user = (select auth.uid()) and private.admin_is_owner(p_user)
     and exists (select 1 from auth.users u where u.id = p_user) then
    return;
  end if;
  perform private.admin_check_player(p_user);
end $$;

create or replace function public.admin_player_wallet_adjust(p_id uuid, p_coins integer, p_gems integer, p_note text, p_reason text, p_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c int := coalesce(p_coins, 0); v_g int := coalesce(p_gems, 0); v_reason text; v_note text; v_cur record;
begin
  perform private.admin_require('wallet.adjust');
  perform private.admin_check_wallet_target(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if v_c = 0 and v_g = 0 then raise exception 'Enter some coins or gems' using errcode = '22023'; end if;
  if abs(v_c) > 1000000 or abs(v_g) > 100000 then raise exception 'That''s more than one change allows (1,000,000 coins, 100,000 gems)' using errcode = '22023'; end if;
  if nullif(btrim(p_key), '') is not null and exists (select 1 from public.admin_audit a where a.action = 'player.wallet'
       and a.target_id = p_id::text and a.details ->> 'key' = p_key) then
    select coins, gems into v_cur from public.player_progress where user_id = p_id;
    return jsonb_build_object('coins', v_cur.coins, 'gems', v_cur.gems, 'repeated', true);
  end if;
  v_note := left(btrim(regexp_replace(coalesce(p_note, ''), '[:\s]+', ' ', 'g')), 80);

  perform private.ensure_progress(p_id);
  select coins, gems into v_cur from public.player_progress where user_id = p_id for update;
  if v_cur.coins + v_c < 0 then raise exception 'They only have % coins', v_cur.coins using errcode = '22023'; end if;
  if v_cur.gems + v_g < 0 then raise exception 'They only have % gems', v_cur.gems using errcode = '22023'; end if;
  perform private.why('admin:' || v_note);
  update public.player_progress set coins = coins + v_c, gems = gems + v_g, updated_at = now() where user_id = p_id
  returning coins, gems into v_cur;
  perform private.admin_log('player.wallet', 'player', p_id::text,
    case when v_c >= 0 and v_g >= 0 then 'Gave ' || concat_ws(' and ', nullif(v_c, 0) || ' coins', nullif(v_g, 0) || ' gems')
         when v_c <= 0 and v_g <= 0 then 'Took ' || concat_ws(' and ', nullif(-v_c, 0) || ' coins', nullif(-v_g, 0) || ' gems')
         else concat_ws(' and ', case when v_c > 0 then 'Gave ' else 'Took ' end || abs(v_c) || ' coins',
                                 case when v_g > 0 then 'gave ' else 'took ' end || abs(v_g) || ' gems') end,
    v_reason, jsonb_build_object('coins', v_c, 'gems', v_g, 'note', v_note, 'key', nullif(btrim(p_key), ''),
                                 'coinsAfter', v_cur.coins, 'gemsAfter', v_cur.gems));
  return jsonb_build_object('coins', v_cur.coins, 'gems', v_cur.gems);
end $$;

create or replace function public.admin_player_item(p_id uuid, p_item text, p_qty integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_reason text; v_kind text; v_look text; v_have int; v_new int; v_owned text[];
begin
  perform private.admin_require('wallet.adjust');
  perform private.admin_check_wallet_target(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if coalesce(p_qty, 0) = 0 then raise exception 'Choose how many' using errcode = '22023'; end if;
  perform private.ensure_progress(p_id);

  if position(':' in coalesce(p_item, '')) > 0 then
    v_kind := split_part(p_item, ':', 1); v_look := split_part(p_item, ':', 2);
    if not exists (select 1 from private.shop_items() s where s.kind = v_kind and s.id = v_look and s.price is distinct from 0) then
      raise exception 'Unknown look' using errcode = '22023';
    end if;
    select owned into v_owned from public.player_progress where user_id = p_id for update;
    if p_qty > 0 then
      if p_item = any (v_owned) then raise exception 'They already own this look' using errcode = '22023'; end if;
      update public.player_progress set owned = array_append(owned, p_item), updated_at = now() where user_id = p_id;
    else
      if not (p_item = any (v_owned)) then raise exception 'They don''t own this look (it may be unlocked by level or a badge)' using errcode = '22023'; end if;
      update public.player_progress set owned = array_remove(owned, p_item), updated_at = now(),
        dice = case when v_kind = 'dice' and dice = v_look then 'classic' else dice end,
        theme = case when v_kind = 'theme' and theme = v_look then 'classic' else theme end,
        frame = case when v_kind = 'frame' and frame = v_look then 'none' else frame end,
        title = case when v_kind = 'title' and title = v_look then 'none' else title end
      where user_id = p_id;
    end if;
    perform private.admin_log('player.look', 'player', p_id::text,
      (case when p_qty > 0 then 'Gave the look ' else 'Took the look ' end) || p_item, v_reason, jsonb_build_object('look', p_item, 'give', p_qty > 0));
    return jsonb_build_object('item', p_item, 'owned', p_qty > 0);
  end if;

  if not (p_item = any (private.admin_item_ids())) then raise exception 'Unknown item' using errcode = '22023'; end if;
  select qty into v_have from public.player_items where user_id = p_id and item = p_item for update;
  v_have := coalesce(v_have, 0);
  v_new := v_have + p_qty;
  if v_new < 0 then raise exception 'They only have %', v_have using errcode = '22023'; end if;
  if v_new > 99 then raise exception 'A player can hold up to 99 (they have %)', v_have using errcode = '22023'; end if;
  insert into public.player_items as i (user_id, item, qty) values (p_id, p_item, v_new)
  on conflict (user_id, item) do update set qty = v_new;
  perform private.admin_log('player.item', 'player', p_id::text,
    (case when p_qty > 0 then 'Gave ' else 'Took ' end) || abs(p_qty) || ' × ' || p_item, v_reason,
    jsonb_build_object('item', p_item, 'qty', p_qty, 'after', v_new));
  return jsonb_build_object('item', p_item, 'qty', v_new);
end $$;

revoke all on function private.admin_check_wallet_target(uuid) from public, anon, authenticated;
revoke all on function public.admin_player_wallet_adjust(uuid, integer, integer, text, text, text), public.admin_player_item(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_player_wallet_adjust(uuid, integer, integer, text, text, text), public.admin_player_item(uuid, text, integer, text) to authenticated;
