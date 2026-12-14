-- 0021: Make sure the nightly guest clean-up can never touch a saved account. Run this once in the Supabase
-- SQL editor, after 0001-0020. It is safe to run again.
--
-- A guest who saves their progress stops being anonymous, so 0020 already skipped them. This adds two more
-- checks so a saved account is never removed even if a flag were wrong: the account has no email, and no
-- sign-in (email or Google) is linked to it. Each delete checks again, inside the same statement.

create or replace function private.clean_guests()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer := 0; v_id uuid;
begin
  for v_id in
    select u.id from auth.users u
    left join public.player_progress p on p.user_id = u.id
    where u.is_anonymous and u.email is null
      and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'anonymous')
      and u.created_at < now() - interval '30 days'
      and coalesce(p.last_seen, u.created_at) < now() - interval '30 days'
    order by u.created_at
    limit 500
  loop
    begin
      delete from auth.users u where u.id = v_id and u.is_anonymous and u.email is null
        and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'anonymous');
      if found then v_n := v_n + 1; end if;
    exception when others then
      raise notice 'Guest % was not removed: %', v_id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

revoke all on function private.clean_guests() from public, anon, authenticated;
