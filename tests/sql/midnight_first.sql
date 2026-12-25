-- The board everyone begins with (0085), on a local Postgres.
-- psql -X -v ON_ERROR_STOP=1 -f tests/sql/midnight_first.sql   (after tests/sql/supabase-stub.sql and supabase/migrations/*.sql)
-- Every check raises an error when it fails; the last line prints "midnight first: ok".
create or replace function pg_temp.as_user(c text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000085' || c, 'role', 'authenticated')::text, false)::text is not null $$;
create or replace function pg_temp.ok(b boolean, what text) returns void language plpgsql as $$
begin if not coalesce(b, false) then raise exception 'FAILED: %', what; end if; end $$;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return 'none'; exception when others then return sqlerrm; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000085a', 'a@mf') on conflict do nothing;
do $$
declare v jsonb; v_coins int;
begin
  perform pg_temp.as_user('a');
  v := public.my_progress();
  perform pg_temp.ok(v -> 'equipped' ->> 'theme' = 'midnight', 'a new player wears midnight: ' || (v -> 'equipped')::text);
  perform pg_temp.ok(v -> 'equipped' ->> 'dice' = 'classic', 'with classic dice');
  perform pg_temp.ok(v -> 'unlocked' ? 'theme:midnight' and v -> 'unlocked' ? 'theme:classic', 'both boards are theirs');

  -- To red and back, for nothing.
  v_coins := (v ->> 'coins')::int;
  v := public.shop_equip('theme', 'classic');
  perform pg_temp.ok(v -> 'equipped' ->> 'theme' = 'classic', 'red can be chosen');
  v := public.shop_equip('theme', 'midnight');
  perform pg_temp.ok(v -> 'equipped' ->> 'theme' = 'midnight' and (v ->> 'coins')::int = v_coins, 'and midnight again, free');
  perform pg_temp.ok(pg_temp.err($q$select public.shop_buy('theme', 'midnight')$q$) = 'You already have this', 'nobody can pay for it');
end $$;
select 'midnight first: ok';
