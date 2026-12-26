-- Support tickets (0087), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/support_tickets.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "support tickets: ok".
-- a, b: players. g: a guest. f: owner. s: support. m: moderator. v: viewer. d: game designer.
create or replace function pg_temp.id(c text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-000000087' || lpad(ascii(c)::text, 3, '0'))::uuid $$;
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(c), 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email, is_anonymous, raw_user_meta_data)
  select pg_temp.id(c), case when c <> 'g' then c || '@support.test' end, c = 'g', jsonb_build_object('name', 'Player ' || c) from unnest(array['a', 'b', 'g', 'f', 's', 'm', 'v', 'd']) c on conflict do nothing;
insert into public.admin_staff (user_id, role_id)
  select pg_temp.id(x.c), r.id from (values ('f', 'owner'), ('s', 'support'), ('m', 'moderator'), ('v', 'viewer'), ('d', 'designer')) x(c, k) join public.admin_roles r on r.key = x.k on conflict do nothing;

do $$
declare v jsonb; w jsonb; t bigint; t2 bigint; q text; r uuid := gen_random_uuid(); n int; e text; at1 timestamptz;
  pic text := pg_temp.id('a') || '/11111111-1111-4111-8111-111111111111.jpg'; spic constant text := 'staff/22222222-2222-4222-8222-222222222222.png';
  npic constant text := 'staff/33333333-3333-4333-8333-333333333333.png';
begin
  perform pg_temp.ok(private.admin_all_perms() @> array['tickets.view', 'tickets.reply', 'tickets.assign', 'tickets.close', 'content.edit', 'audit.view'] and cardinality(private.admin_all_perms()) = 28,
    'the permissions: ' || cardinality(private.admin_all_perms()));
  perform pg_temp.ok((select count(*) from public.admin_roles, unnest(permissions) p where key = 'support' and p like 'tickets.%') = 4
    and (select permissions @> array['tickets.view', 'tickets.reply'] and not permissions && array['tickets.assign', 'tickets.close'] from public.admin_roles where key = 'moderator')
    and (select count(*) from public.admin_roles, unnest(permissions) p where key = 'viewer' and p like 'tickets.%') = 1
    and (select count(*) from public.admin_roles, unnest(permissions) p where key = 'designer' and p like 'tickets.%') = 0, 'the built-in roles');

  -- Closed tables, and functions only for who is signed in.
  foreach q in array array['support_tickets', 'support_messages'] loop
    perform pg_temp.ok(not has_table_privilege('authenticated', 'public.' || q, 'select, insert, update, delete') and not has_table_privilege('anon', 'public.' || q, 'select, insert, update, delete')
      and not has_any_column_privilege('authenticated', 'public.' || q, 'select'), q || ' is closed');
  end loop;
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.support_live', 'insert, update, delete') and not has_table_privilege('anon', 'public.support_live', 'select'), 'support_live only tells');
  for q in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'support\_%' or p.proname like 'admin\_ticket%') loop
    perform pg_temp.ok(not has_function_privilege('anon', q, 'execute') and has_function_privilege('authenticated', q, 'execute'), 'only signed in: ' || q);
  end loop;
  for q in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname like 'support\_%' loop
    perform pg_temp.ok(not has_function_privilege('authenticated', q, 'execute'), 'not from outside: ' || q);
  end loop;
  perform pg_temp.ok((select not public and file_size_limit = 4194304 from storage.buckets where id = 'support'), 'a private folder');

  -- A player opens a ticket.
  perform pg_temp.as_user('a');
  perform pg_temp.ok(public.support_list() = '[]', 'nothing yet');
  foreach q in array array[$q$select public.support_open('x', 'Lost coins', 'Hi')$q$, $q$select public.support_open('coins', ' a ', 'Hi')$q$, $q$select public.support_open('coins', 'Lost coins', '  ')$q$,
      format($q$select public.support_open('coins', %L, 'Hi')$q$, repeat('x', 81)), format($q$select public.support_open('coins', 'Lost coins', %L)$q$, repeat('x', 2001))] loop
    perform pg_temp.ok(pg_temp.err(q) <> 'none', 'refused: ' || left(q, 60));
  end loop;
  perform pg_temp.ok(pg_temp.err(format($q$select public.support_open('coins', 'Lost coins', 'Hi', %L)$q$, array[pic])) like 'A picture didn''t arrive%', 'a picture that isn''t there');
  perform public.device_seen(gen_random_uuid(), '{"platform": "android", "model": "Pixel 7", "os": "14", "version": "1.9.0"}');
  insert into storage.objects (bucket_id, name) values ('support', pic), ('support', spic), ('support', npic);
  t := public.support_open('coins', '  Lost   coins ', E' I lost 500\r\ncoins ', array[pic], r);
  perform pg_temp.ok(public.support_open('coins', 'Lost coins', 'I lost', '{}', r) = t, 'the same one sent again is one ticket');
  v := public.support_ticket(t);
  perform pg_temp.ok(v ->> 'subject' = 'Lost coins' and v ->> 'status' = 'open' and jsonb_array_length(v -> 'messages') = 1 and v -> 'messages' -> 0 ->> 'body' = E'I lost 500\ncoins'
    and v -> 'messages' -> 0 ->> 'request' = r::text and not (v ->> 'unread')::boolean and v -> 'messages' -> 0 -> 'files' ->> 0 = pic, 'opened: ' || v::text);
  perform pg_temp.ok(not v ? 'priority' and not v ? 'assigned_to' and not v ? 'user_id', 'nothing about the team''s side');
  perform pg_temp.ok(pg_temp.err(format($q$select public.support_open('coins', 'Again', 'Hi', %L)$q$, array[pic])) like 'A picture didn''t arrive%', 'a picture is in one message');
  perform pg_temp.ok((select count(*) from public.notifications where ref = 'supportstaff:' || t and user_id in (pg_temp.id('f'), pg_temp.id('s'), pg_temp.id('m'))) = 3
    and not exists (select 1 from public.notifications where ref = 'supportstaff:' || t and user_id in (pg_temp.id('v'), pg_temp.id('d'), pg_temp.id('a'))), 'who can answer hears about it');

  -- Nobody else's.
  perform pg_temp.as_user('b');
  perform pg_temp.ok(public.support_ticket(t) is null and public.support_list() = '[]' and pg_temp.err(format('select public.support_reply(%s, %L)', t, 'x')) like 'That ticket isn''t%'
    and pg_temp.err(format('select public.support_solved(%s)', t)) like 'That ticket isn''t%', 'another player can''t reach it');
  -- Staff functions: players and a designer have none of them, a viewer only looks, a moderator answers.
  foreach e in array array['b', 'd'] loop
    perform pg_temp.as_user(e);
    foreach q in array array['admin_tickets_list()', 'admin_tickets_badge()', format('admin_ticket_get(%s)', t), 'admin_ticket_staff()', format('admin_ticket_reply(%s, %L)', t, 'x'),
        format('admin_ticket_status(%s, %L)', t, 'closed'), format('admin_ticket_assign(%s, %L)', t, pg_temp.id(e)), format('admin_ticket_priority(%s, %L)', t, 'high')] loop
      perform pg_temp.ok(pg_temp.err('select public.' || q) like 'You don''t have access%', e || ' is refused: ' || q);
    end loop;
  end loop;
  perform pg_temp.as_user('v');
  v := public.admin_ticket_get(t);
  perform pg_temp.ok(v ->> 'app' = 'Game Night 1.9.0, Pixel 7, Android 14', 'the phone: ' || coalesce(v ->> 'app', '-'));
  perform pg_temp.ok(v ->> 'email' like 'a***@%' and (select staff_seen_at is null from public.support_tickets where id = t), 'a viewer looks, with the e-mail hidden and without a "seen"');
  foreach q in array array[format('admin_ticket_reply(%s, %L)', t, 'x'), format('admin_ticket_reply(%s, %L, p_note => true)', t, 'x'), format('admin_ticket_status(%s, %L)', t, 'closed'),
      format('admin_ticket_assign(%s, %L)', t, pg_temp.id('v')), format('admin_ticket_priority(%s, %L)', t, 'high')] loop
    perform pg_temp.ok(pg_temp.err('select public.' || q) like 'You don''t have access%', 'a viewer changes nothing: ' || q);
  end loop;
  perform pg_temp.as_user('m');
  perform pg_temp.ok(pg_temp.err(format('select public.admin_ticket_status(%s, %L)', t, 'resolved')) like 'You don''t have access%' and pg_temp.err(format('select public.admin_ticket_priority(%s, %L)', t, 'high')) like 'You don''t have access%'
    and pg_temp.err(format('select public.admin_ticket_reply(%s, %L, p_then => %L)', t, 'Done', 'resolved')) like 'You don''t have access%'
    and pg_temp.err(format('select public.admin_ticket_assign(%s, %L)', t, pg_temp.id('s'))) like 'You don''t have access%', 'a moderator doesn''t resolve or hand out');
  perform pg_temp.ok((select status = 'open' from public.support_tickets where id = t), 'and nothing changed');

  -- A note: the player never notices.
  select at into at1 from public.support_live where ticket_id = t and side = 'player';
  perform public.admin_ticket_reply(t, 'Looks like a refund', array[npic], true);
  perform public.admin_ticket_assign(t, pg_temp.id('m'));
  perform pg_temp.ok((select at = at1 from public.support_live where ticket_id = t and side = 'player') and (select at > at1 from public.support_live where ticket_id = t and side = 'staff'), 'a note only tells staff');
  perform pg_temp.ok(pg_temp.err(format('select public.admin_ticket_assign(%s)', t)) like 'You don''t have access%', 'a moderator can''t give it up for others');
  perform pg_temp.as_user('a');
  v := public.support_ticket(t);
  perform pg_temp.ok(jsonb_array_length(v -> 'messages') = 1 and v ->> 'status' = 'in_progress' and not (v ->> 'unread')::boolean and v::text not like '%refund%' and v::text not like '%Player m%', 'no note, no name: ' || v::text);
  perform pg_temp.ok(not public.support_picture_shown(npic), 'nor its picture');

  -- The answer.
  perform pg_temp.as_user('s');
  perform public.admin_ticket_get(t);
  perform pg_temp.ok((select staff_seen_at is not null from public.support_tickets where id = t), 'seen');
  perform public.admin_ticket_assign(t, pg_temp.id('s'));
  perform public.admin_ticket_priority(t, 'high');
  update public.support_tickets set player_seen_at = now() - interval '1 minute' where id = t;
  r := gen_random_uuid();
  perform public.admin_ticket_reply(t, 'Which game was it?', array[spic], p_request => r);
  perform public.admin_ticket_reply(t, 'Which game was it?', array[spic], p_request => r);
  v := public.admin_ticket_get(t);
  perform pg_temp.ok(v ->> 'status' = 'waiting' and v ->> 'needsReplySince' is null and v ->> 'email' = 'a@support.test' and v ->> 'priority' = 'high' and v ->> 'assignedName' is not null
    and (select array_agg(m ->> 'kind' order by (m ->> 'id')::bigint) from jsonb_array_elements(v -> 'messages') m) = array['message', 'note', 'assigned', 'assigned', 'message'], 'answered once: ' || v::text);
  perform pg_temp.as_user('a');
  perform pg_temp.ok((public.support_list() -> 0 ->> 'unread')::boolean and (select href = '#/support/' || t and read_at is null and body = 'Which game was it?' from public.notifications where user_id = pg_temp.id('a') and ref = 'support:' || t), 'the player hears about it');
  v := public.support_ticket(t);
  perform pg_temp.ok(jsonb_array_length(v -> 'messages') = 2 and not (v -> 'messages' -> 1 ->> 'mine')::boolean and v -> 'messages' -> 1 ->> 'request' is null and not (v ->> 'unread')::boolean
    and public.support_picture_shown(spic) and (select read_at is not null from public.notifications where user_id = pg_temp.id('a') and ref = 'support:' || t), 'reading it counts everywhere');

  -- Back and forth.
  perform public.support_reply(t, 'Snakes');
  perform pg_temp.ok(pg_temp.err(format('select public.support_reply(%s, %L)', t, ' ')) = 'Write something first', 'an empty one');
  perform pg_temp.ok((select status = 'in_progress' and needs_reply_since is not null from public.support_tickets where id = t), 'the team''s turn');
  perform pg_temp.ok((select count(*) from public.notifications where ref = 'supportstaff:' || t and read_at is null and title like '%wrote to support' and user_id <> pg_temp.id('s')) = 0, 'only who has it hears about it');
  perform pg_temp.as_user('s');
  perform public.admin_ticket_reply(t, 'Your coins are back', p_then => 'resolved');
  perform pg_temp.as_user('a');
  v := public.support_ticket(t);
  perform pg_temp.ok(v ->> 'status' = 'resolved' and v -> 'messages' -> -1 ->> 'body' = 'resolved' and v -> 'messages' -> -1 ->> 'kind' = 'status', 'resolved: ' || (v -> 'messages')::text);
  perform public.support_reply(t, 'Thanks, but 100 are missing');
  v := public.support_ticket(t);
  perform pg_temp.ok(v ->> 'status' = 'in_progress' and exists (select 1 from jsonb_array_elements(v -> 'messages') m where m ->> 'body' = 'reopened'), 'writing opens it again');
  perform public.support_solved(t);
  perform public.support_solved(t);
  perform pg_temp.ok(public.support_ticket(t) ->> 'status' = 'resolved' and (select needs_reply_since is null from public.support_tickets where id = t), 'solved by the player');
  perform private.support_tidy();
  perform pg_temp.ok((select status = 'resolved' from public.support_tickets where id = t), 'not closed at once');
  update public.support_tickets set resolved_at = now() - interval '8 days' where id = t;
  perform private.support_tidy();
  perform pg_temp.ok(public.support_ticket(t) ->> 'status' = 'closed' and pg_temp.err(format('select public.support_reply(%s, %L)', t, 'x')) like 'This ticket is closed%', 'closed after a week');
  perform pg_temp.as_user('s');
  perform pg_temp.ok(pg_temp.err(format('select public.admin_ticket_reply(%s, %L)', t, 'x')) like 'This ticket is closed%', 'for the team too');
  perform public.admin_ticket_status(t, 'open');
  perform pg_temp.ok((select status = 'in_progress' and closed_at is null and resolved_at is null from public.support_tickets where id = t), 'opened again by the team');
  perform pg_temp.ok(pg_temp.err(format('select public.admin_ticket_assign(%s, %L)', t, pg_temp.id('v'))) = 'That person can''t answer tickets', 'only to who can answer');
  perform public.admin_ticket_assign(t);
  perform pg_temp.ok((select status = 'open' and assigned_to is null from public.support_tickets where id = t), 'to nobody');

  -- A guest: words, no pictures.
  perform pg_temp.as_user('g');
  perform pg_temp.ok(not public.support_may_upload(), 'a guest adds no pictures');
  t2 := public.support_open('account', 'How do I save?', 'My progress');
  -- The lists.
  perform pg_temp.as_user('s');
  perform public.admin_ticket_priority(t2, 'urgent');
  v := public.admin_tickets_list();
  perform pg_temp.ok((v -> 'rows' -> 0 ->> 'id')::bigint = t2 and (v -> 'rows' -> 0 ->> 'guest')::boolean and jsonb_array_length(v -> 'rows') = 2 and (v -> 'counts' ->> 'waitingForUs')::int = 1 and public.admin_tickets_badge() = 1, 'who waits is on top: ' || v::text);
  perform pg_temp.ok(jsonb_array_length(public.admin_tickets_list(p_q => '#' || t) -> 'rows') = 1 and jsonb_array_length(public.admin_tickets_list(p_q => 'SAVE') -> 'rows') = 1 and jsonb_array_length(public.admin_tickets_list(p_who => 'me') -> 'rows') = 0
    and jsonb_array_length(public.admin_tickets_list(p_topic => 'coins') -> 'rows') = 1 and jsonb_array_length(public.admin_tickets_list('closed') -> 'rows') = 0, 'filters');
  perform pg_temp.ok((select array_agg(x ->> 'role') from jsonb_array_elements(public.admin_ticket_staff()) x where (x ->> 'id')::uuid in (pg_temp.id('f'), pg_temp.id('s'), pg_temp.id('m'), pg_temp.id('v'))) = array['Owner', 'Moderator', 'Support'], 'who can have one');
  perform pg_temp.ok((select count(*) from public.admin_audit where action like 'ticket.%') = 8, 'the audit log: ' || (select count(*) from public.admin_audit where action like 'ticket.%'));

  -- Limits.
  perform pg_temp.as_user('b');
  for n in 1..5 loop perform public.support_open('bug', 'Bug ' || n, 'x'); end loop;
  perform pg_temp.ok(pg_temp.err($q$select public.support_open('bug', 'Bug 6', 'x')$q$) like 'You have 5 open tickets%', 'five at a time');
  for n in 1..25 loop perform public.support_reply((public.support_list() -> 0 ->> 'id')::bigint, 'x' || n); end loop;
  perform pg_temp.ok(pg_temp.err(format('select public.support_reply(%s, %L)', public.support_list() -> 0 ->> 'id', 'x')) like 'That''s a lot of messages%', 'not too fast');
end $$;

-- What the tables, Realtime and Storage themselves allow. (Realtime asks the same rules.)
grant select, insert, delete on storage.objects to anon, authenticated;
select pg_temp.as_user('a'); set role authenticated;
select pg_temp.ok((select count(*) from public.support_live) = 1 and (select bool_and(side = 'player' and user_id = pg_temp.id('a')) from public.support_live), 'a player hears of their own');
select pg_temp.ok(pg_temp.err('select 1 from public.support_tickets') like 'permission denied%' and pg_temp.err('select 1 from public.support_messages') like 'permission denied%', 'and reads no table');
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'support') = 2, 'their picture and the one the team sent, not the note''s');
select pg_temp.ok(pg_temp.err(format('insert into storage.objects (bucket_id, name) values (''support'', %L)', pg_temp.id('a') || '/44444444-4444-4444-8444-444444444444.jpg')) = 'none', 'they add one');
select pg_temp.ok(pg_temp.err(format('insert into storage.objects (bucket_id, name) values (''support'', %L)', x)) like '%row-level security%', 'not as ' || x)
  from unnest(array[pg_temp.id('b') || '/44444444-4444-4444-8444-444444444444.jpg', 'staff/44444444-4444-4444-8444-444444444444.jpg', pg_temp.id('a') || '/x.html']) x;
with d as (delete from storage.objects where bucket_id = 'support' returning name) select pg_temp.ok((select array_agg(name) from d) = array[pg_temp.id('a') || '/44444444-4444-4444-8444-444444444444.jpg'], 'only one that isn''t in a ticket goes');
reset role; select pg_temp.as_user('b'); set role authenticated;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'support') = 0 and (select bool_and(user_id = pg_temp.id('b')) from public.support_live), 'another player sees none of it');
reset role; select pg_temp.as_user('g'); set role authenticated;
select pg_temp.ok(pg_temp.err(format('insert into storage.objects (bucket_id, name) values (''support'', %L)', pg_temp.id('g') || '/44444444-4444-4444-8444-444444444444.jpg')) like '%row-level security%', 'a guest adds none');
reset role; select pg_temp.as_user('d'); set role authenticated;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'support') = 0 and (select count(*) from public.support_live) = 0, 'nor does a designer');
reset role; select pg_temp.as_user('v'); set role authenticated;
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'support') = 3 and (select bool_and(side = 'staff') and count(*) = 7 from public.support_live), 'a viewer sees them all');
select pg_temp.ok(pg_temp.err('insert into storage.objects (bucket_id, name) values (''support'', ''staff/55555555-5555-4555-8555-555555555555.jpg'')') like '%row-level security%', 'but adds none');
reset role; select pg_temp.as_user('m'); set role authenticated;
select pg_temp.ok(pg_temp.err('insert into storage.objects (bucket_id, name) values (''support'', ''staff/55555555-5555-4555-8555-555555555555.jpg'')') = 'none', 'who answers adds one');
reset role; set role anon;
select pg_temp.ok(pg_temp.err('select 1 from public.support_live') like 'permission denied%' and (select count(*) from storage.objects where bucket_id = 'support') = 0, 'visitors see nothing');
reset role;
-- An account that goes takes its tickets along.
delete from auth.users where id = pg_temp.id('a');
select pg_temp.ok(not exists (select 1 from public.support_tickets where user_id = pg_temp.id('a')) and not exists (select 1 from public.support_live where user_id = pg_temp.id('a')), 'gone with the account');
select 'support tickets: ok' as result;
