-- 0022: Crash reports. Run this once in the Supabase SQL editor, after 0001-0021. It is safe to run again.
--
-- When the app hits an error on a player's phone, it sends a short report here: the message, where it
-- happened, the browser and the app version. Nothing else about the player is kept besides their user id.
-- Players can only send reports, never read them. To look at them: SQL Editor >
--   select at, message, source, line, url, agent from public.client_errors order by at desc limit 50;
-- Reports older than 30 days are removed every night.

create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  message text not null,
  source text,
  line integer,
  col integer,
  stack text,
  url text,
  agent text,
  app_version text
);
create index if not exists client_errors_at on public.client_errors (at desc);
create index if not exists client_errors_user_at on public.client_errors (user_id, at desc);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from public, anon, authenticated;

-- Sends one report. At most 20 per player per hour; anything over that is dropped without an error.
create or replace function public.log_client_error(
  p_message text, p_source text default null, p_line integer default null, p_col integer default null,
  p_stack text default null, p_url text default null, p_agent text default null, p_version text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_msg text := left(btrim(coalesce(p_message, '')), 500);
  -- keep the address and the app's screen (#/room/...), never a query or any other #part, which can carry sign-in tokens
  v_url text := split_part(coalesce(p_url, ''), '?', 1);
begin
  if position('#' in v_url) > 0 and substr(v_url, position('#' in v_url) + 1, 1) <> '/' then v_url := split_part(v_url, '#', 1); end if;
  if v_uid is null or v_msg = '' then return false; end if;
  if (select count(*) from public.client_errors e where e.user_id = v_uid and e.at > now() - interval '1 hour') >= 20 then
    return false;
  end if;
  insert into public.client_errors (user_id, message, source, line, col, stack, url, agent, app_version)
  values (v_uid, v_msg,
    nullif(left(btrim(coalesce(p_source, '')), 300), ''),
    case when p_line between 0 and 10000000 then p_line end,
    case when p_col between 0 and 10000000 then p_col end,
    nullif(left(coalesce(p_stack, ''), 2000), ''),
    nullif(left(v_url, 300), ''),
    nullif(left(btrim(coalesce(p_agent, '')), 300), ''),
    nullif(left(btrim(coalesce(p_version, '')), 40), ''));
  return true;
end;
$$;

create or replace function private.clean_client_errors()
returns integer language sql security definer set search_path = '' as $$
  with d as (delete from public.client_errors where at < now() - interval '30 days' returning 1)
  select count(*)::integer from d;
$$;

do $$
begin
  perform cron.unschedule('game-night-errors') where exists (select 1 from cron.job where jobname = 'game-night-errors');
  perform cron.schedule('game-night-errors', '37 3 * * *', 'select private.clean_client_errors()');
exception when others then raise notice 'Crash report clean-up is not scheduled (pg_cron missing): %', sqlerrm;
end $$;

revoke all on function private.clean_client_errors() from public, anon, authenticated;
revoke all on function public.log_client_error(text, text, integer, integer, text, text, text, text) from public, anon;
grant execute on function public.log_client_error(text, text, integer, integer, text, text, text, text) to authenticated;
