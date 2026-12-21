-- Actions the Flutter app sends later (0076), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/act_once.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "act once: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', case c when '' then '' else json_build_object('sub', '00000000-0000-0000-0000-00000000076' || c, 'role', 'authenticated')::text end, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
begin;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000076' || c)::uuid, c || '@act' from unnest(array['a', 'b']) c;
insert into public.profiles (user_id, name, friend_code) select ('00000000-0000-0000-0000-00000000076' || c)::uuid, 'Act ' || c, 'ACTAC' || upper(c) from unnest(array['a', 'b']) c
  on conflict do nothing;
do $$
declare
  a constant uuid := '00000000-0000-0000-0000-00000000076a'; b constant uuid := '00000000-0000-0000-0000-00000000076b';
  r1 constant uuid := gen_random_uuid(); r2 constant uuid := gen_random_uuid(); v_f uuid; v_e text; v_ids bigint[];
begin
  perform pg_temp.as_user('');
  v_e := pg_temp.err(format('select public.act_once(%L, ''watch_setting'', ''{"p_on": false}'')', r1));
  perform pg_temp.ok(v_e = 'Sign in first', 'signed out: ' || v_e);

  -- once, however often it is sent
  perform pg_temp.as_user('a');
  perform pg_temp.ok(public.act_once(r1, 'friend_request', jsonb_build_object('p_user', b)), 'first time');
  perform pg_temp.ok(not public.act_once(r1, 'friend_request', jsonb_build_object('p_user', b)), 'second time');
  select id into v_f from public.friendships where requester_id = a and addressee_id = b;
  perform pg_temp.ok(v_f is not null, 'the request is there');

  -- the other player's ids are their own, and an answer sent twice is not an error
  perform pg_temp.as_user('b');
  perform pg_temp.ok(public.act_once(r1, 'friend_respond', jsonb_build_object('p_id', v_f, 'p_accept', true)), 'same id, other player');
  perform pg_temp.ok(not public.act_once(r1, 'friend_respond', jsonb_build_object('p_id', v_f, 'p_accept', true)), 'answered once');
  perform pg_temp.ok((select status = 'accepted' from public.friendships where id = v_f), 'friends');

  -- an old "add" that comes back does not undo what was done since
  perform pg_temp.as_user('a');
  perform public.act_once(gen_random_uuid(), 'friend_remove', jsonb_build_object('p_user', b));
  perform public.act_once(r1, 'friend_request', jsonb_build_object('p_user', b));
  perform pg_temp.ok(not exists (select 1 from public.friendships where id = v_f or requester_id = a), 'still removed');

  -- a refused action says why, and may be tried again
  v_e := pg_temp.err(format('select public.act_once(%L, ''friend_respond'', %L)', r2, jsonb_build_object('p_id', v_f, 'p_accept', true)));
  perform pg_temp.ok(v_e = 'Request not found', 'refused: ' || v_e);
  perform pg_temp.ok(public.act_once(r2, 'watch_setting', '{"p_on": false}'), 'the id is free again');
  perform pg_temp.ok(not public.watch_setting(), 'the setting is saved');

  -- nothing else can be reached this way
  foreach v_e in array array['store_buy', 'room_roll', 'claim_daily', 'admin_game_settings_save', ''] loop
    perform pg_temp.ok(pg_temp.err(format('select public.act_once(gen_random_uuid(), %L, ''{}'')', v_e)) = 'This can''t be done later', 'closed: ' || v_e);
  end loop;

  -- the inbox
  delete from public.notifications where user_id = a;
  with n as (insert into public.notifications (user_id, cat, kind, title) values (a, 'games', 't', '1'), (a, 'news', 't', '2'), (a, 'games', 't', '3'), (a, 'games', 't', '4') returning id)
    select array_agg(id order by id) into v_ids from n;
  perform public.act_once(gen_random_uuid(), 'notif_read_upto', jsonb_build_object('p_upto', v_ids[3], 'p_cat', 'games'));
  perform pg_temp.ok((select array_agg(title order by id) = '{1,3}' from public.notifications where user_id = a and read_at is not null), 'read up to, in one category');
  perform public.act_once(gen_random_uuid(), 'notif_read', jsonb_build_object('p_ids', v_ids[1:1], 'p_read', false));
  perform public.act_once(gen_random_uuid(), 'notif_hide', jsonb_build_object('p_ids', v_ids[2:3]));
  perform pg_temp.ok((select array_agg(title order by id) = '{1,4}' from public.notifications where user_id = a and hidden_at is null and read_at is null), 'unread and hidden');
end $$;
rollback;
select 'act once: ok';
