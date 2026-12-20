-- Admin panel: give or take millions and billions of coins in one change.
-- Run after 0063_replay_moves.sql. Safe to run again.
--
-- The old cap of 1,000,000 coins per change is gone. A balance is a whole number column, so the most a
-- player can hold is 2,147,483,647 coins (about 2.1 billion); a change that would go past that gets a clear
-- message instead of a database error. Gems keep their 100,000 per change cap. Still admin only
-- (wallet.adjust) and still written to the audit log.

create or replace function public.admin_player_wallet_adjust(p_id uuid, p_coins integer, p_gems integer, p_note text, p_reason text, p_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c bigint := coalesce(p_coins, 0); v_g int := coalesce(p_gems, 0); v_reason text; v_note text; v_cur record;
  v_max constant bigint := 2147483647;
begin
  perform private.admin_require('wallet.adjust');
  perform private.admin_check_wallet_target(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if v_c = 0 and v_g = 0 then raise exception 'Enter some coins or gems' using errcode = '22023'; end if;
  if abs(v_c) > v_max then raise exception 'That''s more coins than a balance can hold (2,147,483,647)' using errcode = '22023'; end if;
  if abs(v_g) > 100000 then raise exception 'That''s more than one change allows (100,000 gems)' using errcode = '22023'; end if;
  if nullif(btrim(p_key), '') is not null and exists (select 1 from public.admin_audit a where a.action = 'player.wallet'
       and a.target_id = p_id::text and a.details ->> 'key' = p_key) then
    select coins, gems into v_cur from public.player_progress where user_id = p_id;
    return jsonb_build_object('coins', v_cur.coins, 'gems', v_cur.gems, 'repeated', true);
  end if;
  v_note := left(btrim(regexp_replace(coalesce(p_note, ''), '[:\s]+', ' ', 'g')), 80);

  perform private.ensure_progress(p_id);
  select coins, gems into v_cur from public.player_progress where user_id = p_id for update;
  if v_cur.coins::bigint + v_c < 0 then raise exception 'They only have % coins', v_cur.coins using errcode = '22023'; end if;
  if v_cur.coins::bigint + v_c > v_max then
    raise exception 'They have % coins, so the most you can add is % (a balance holds up to 2,147,483,647)',
      v_cur.coins, v_max - v_cur.coins using errcode = '22023';
  end if;
  if v_cur.gems + v_g < 0 then raise exception 'They only have % gems', v_cur.gems using errcode = '22023'; end if;
  perform private.why('admin:' || v_note);
  update public.player_progress set coins = coins + v_c::int, gems = gems + v_g, updated_at = now() where user_id = p_id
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

revoke all on function public.admin_player_wallet_adjust(uuid, integer, integer, text, text, text) from public, anon;
grant execute on function public.admin_player_wallet_adjust(uuid, integer, integer, text, text, text) to authenticated;
