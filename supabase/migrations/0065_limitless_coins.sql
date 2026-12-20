-- Coins without a ceiling: balances and admin grants go well past 2.1 billion.
-- Run after 0064_admin_big_grants.sql. Safe to run again.
--
-- player_progress.coins and the wallet log's coin columns become bigint (up to about 9.2 quintillion).
-- The admin grant takes a bigint and allows up to 9,007,199,254,740,991 coins per change and per
-- balance, the largest whole number the app can show exactly. Functions that read a balance into a
-- variable now use bigint, so a rich player can still pay stakes and buy things. Gems are unchanged.

-- The wallet log trigger names the coins column, so it comes off for the type change and goes back as it was.
drop trigger if exists player_progress_log on public.player_progress;
alter table public.player_progress alter column coins type bigint;
alter table public.wallet_log alter column coins type bigint, alter column coins_after type bigint;
create trigger player_progress_log after update of coins, gems on public.player_progress
  for each row execute function private.log_wallet();

create or replace function private.pay(p_user uuid, p_coins integer, p_gems integer, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_c bigint; v_g int;
begin
  if p_coins >= 0 and p_gems >= 0 and (p_coins > 0 or p_gems > 0) and private.stash_reason(p_why) then
    perform private.to_stash(p_user, p_why, p_coins, p_gems);
    return;
  end if;
  perform private.ensure_progress(p_user);
  select coins, gems into v_c, v_g from public.player_progress where user_id = p_user for update;
  if v_c + p_coins < 0 then raise exception 'You need % more coins', -(v_c + p_coins); end if;
  if v_g + p_gems < 0 then raise exception 'You need % more gems', -(v_g + p_gems); end if;
  perform private.why(p_why);
  update public.player_progress set coins = coins + p_coins, gems = gems + p_gems, updated_at = now() where user_id = p_user;
end $$;

create or replace function private.take_stakes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record; v_c bigint; v_n int := 0;
begin
  if new.status <> 'playing' or old.status = 'playing' or coalesce(new.stake, 0) = 0 or new.match_id is not null then return new; end if;
  for p in select * from public.room_players where room_id = new.id order by seat loop
    perform private.ensure_progress(p.user_id);
    select coins into v_c from public.player_progress where user_id = p.user_id for update;
    if v_c < new.stake then raise exception '% doesn''t have % coins for this table', p.name, new.stake; end if;
  end loop;
  for p in select * from public.room_players where room_id = new.id order by seat loop
    perform private.pay(p.user_id, -new.stake, 0, 'stake:' || new.code);
    update public.room_players set staked = new.stake where room_id = new.id and user_id = p.user_id;
    v_n := v_n + 1;
  end loop;
  new.pot := coalesce(old.pot, 0) + new.stake * v_n;
  return new;
end $$;

drop function if exists public.admin_player_wallet_adjust(uuid, integer, integer, text, text, text);

create or replace function public.admin_player_wallet_adjust(p_id uuid, p_coins bigint, p_gems integer, p_note text, p_reason text, p_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c bigint := coalesce(p_coins, 0); v_g int := coalesce(p_gems, 0); v_reason text; v_note text; v_cur record;
  v_max constant bigint := 9007199254740991;
begin
  perform private.admin_require('wallet.adjust');
  perform private.admin_check_wallet_target(p_id);
  v_reason := private.admin_need_reason(p_reason);
  if v_c = 0 and v_g = 0 then raise exception 'Enter some coins or gems' using errcode = '22023'; end if;
  if abs(v_c) > v_max then raise exception 'That''s more coins than the app can show (9,007,199,254,740,991)' using errcode = '22023'; end if;
  if abs(v_g) > 100000 then raise exception 'That''s more than one change allows (100,000 gems)' using errcode = '22023'; end if;
  if nullif(btrim(p_key), '') is not null and exists (select 1 from public.admin_audit a where a.action = 'player.wallet'
       and a.target_id = p_id::text and a.details ->> 'key' = p_key) then
    select coins, gems into v_cur from public.player_progress where user_id = p_id;
    return jsonb_build_object('coins', v_cur.coins, 'gems', v_cur.gems, 'repeated', true);
  end if;
  v_note := left(btrim(regexp_replace(coalesce(p_note, ''), '[:\s]+', ' ', 'g')), 80);

  perform private.ensure_progress(p_id);
  select coins, gems into v_cur from public.player_progress where user_id = p_id for update;
  if v_cur.coins + v_c < 0 then raise exception 'They only have % coins', v_cur.coins using errcode = '22023'; end if;
  if v_cur.coins + v_c > v_max then
    raise exception 'They have % coins, so the most you can add is %', v_cur.coins, v_max - v_cur.coins using errcode = '22023';
  end if;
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

revoke all on function private.pay(uuid, integer, integer, text), private.take_stakes() from public, anon, authenticated;
revoke all on function public.admin_player_wallet_adjust(uuid, bigint, integer, text, text, text) from public, anon;
grant execute on function public.admin_player_wallet_adjust(uuid, bigint, integer, text, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
