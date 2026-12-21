-- For the Flutter app: actions taken without a connection are sent later, and sent again when the answer got lost.
-- act_once applies each one once. The phone gives every action its own id, and an id that was seen before does nothing.
-- Additive: the functions the web app calls stay exactly as they are, and act_once calls the same ones.
-- Only actions that are safe to do later are here. Never anything with coins, stakes or a move in a game.

create table if not exists private.applied_actions (
  user_id uuid not null references auth.users (id) on delete cascade,
  request_id uuid not null,
  applied_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
create index if not exists applied_actions_applied_at on private.applied_actions (applied_at);
alter table private.applied_actions enable row level security;
revoke all on private.applied_actions from public, anon, authenticated;

-- True when the action was applied now, false when it had been before.
-- A refused action raises, which also forgets its id.
create or replace function public.act_once(p_request_id uuid, p_action text, p_params jsonb default '{}')
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_request_id is null then raise exception 'An action needs an id'; end if;
  -- The same action sent twice at the same time: the second waits here for the first.
  insert into private.applied_actions (user_id, request_id) values (v_uid, p_request_id) on conflict do nothing;
  if not found then return false; end if;

  case p_action
    when 'shop_equip' then perform public.shop_equip(p_params ->> 'p_kind', p_params ->> 'p_id');
    when 'watch_setting' then perform public.watch_setting((p_params ->> 'p_on')::boolean);
    when 'friend_request' then perform public.friend_request((p_params ->> 'p_user')::uuid);
    when 'friend_respond' then perform public.friend_respond((p_params ->> 'p_id')::uuid, (p_params ->> 'p_accept')::boolean);
    when 'friend_remove' then perform public.friend_remove((p_params ->> 'p_user')::uuid);
    when 'invite_decline' then perform public.invite_decline((p_params ->> 'p_id')::uuid);
    when 'invite_dismiss' then perform public.invite_dismiss((p_params ->> 'p_id')::uuid);
    when 'notif_read' then
      perform public.notif_read(array(select jsonb_array_elements_text(p_params -> 'p_ids')::bigint), coalesce((p_params ->> 'p_read')::boolean, true));
    when 'notif_hide' then
      perform public.notif_hide(array(select jsonb_array_elements_text(p_params -> 'p_ids')::bigint), coalesce((p_params ->> 'p_hide')::boolean, true));
    -- "Read all", as of the newest one the player had seen. What came after it stays unread.
    when 'notif_read_upto' then
      update public.notifications set read_at = now()
      where user_id = v_uid and read_at is null and hidden_at is null and id <= (p_params ->> 'p_upto')::bigint
        and (p_params ->> 'p_cat' is null or cat = p_params ->> 'p_cat');
    else raise exception 'This can''t be done later';
  end case;
  return true;
end;
$$;
revoke all on function public.act_once(uuid, text, jsonb) from public, anon;
grant execute on function public.act_once(uuid, text, jsonb) to authenticated;

-- A phone sends its actions as soon as it is online, so after two months nobody asks about an id again.
create or replace function private.clean_applied_actions()
returns void language sql security definer set search_path = '' as $$
  delete from private.applied_actions where applied_at < now() - interval '60 days';
$$;
revoke all on function private.clean_applied_actions() from public, anon, authenticated;
do $$ begin
  perform cron.schedule('game-night-actions', '47 3 * * *', 'select private.clean_applied_actions()');
exception when others then raise notice 'Clean-up of applied actions is not scheduled (pg_cron missing): %', sqlerrm;
end $$;
