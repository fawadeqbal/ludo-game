-- 0061: public and invite-only tournaments, like rooms.
-- Run this once in the Supabase SQL editor, after 0060.
--
-- Invite only (the default, and every tournament made before this): people join with the code or link, as before.
-- Public: the tournament is also listed in the Open tab of Tournaments while sign-up is open, so anyone can find
-- and join it. The organiser picks this when making it and can change it until the draw.
-- Club matches stay invite only.

alter table public.tournaments add column if not exists is_public boolean not null default false;

create or replace function public.tournament_set_public(p_t uuid, p_public boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.host_id is distinct from v_uid then raise exception 'Only the organiser can do that'; end if;
  if t.status <> 'registration' then raise exception 'This can only change before the draw'; end if;
  if t.format = 'clubs' and p_public then raise exception 'Club matches are for the two clubs only'; end if;
  update public.tournaments set is_public = coalesce(p_public, false), updated_at = now() where id = p_t;
end;
$$;

-- Public tournaments with sign-up open and a free place, newest first. Only what the Open tab shows.
create or replace function public.public_tournaments(p_game text default null, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x ->> 'createdAt' desc), '[]') from (
    select jsonb_build_object('code', t.code, 'name', t.name, 'game', t.game, 'format', t.format, 'rules', t.rules,
      'max', t.max_players, 'players', (select count(*) from public.tournament_players p where p.tournament_id = t.id),
      'fee', t.entry_fee, 'startsAt', t.starts_at, 'createdAt', t.created_at, 'host', (select p.name from public.tournament_players p where p.tournament_id = t.id and p.user_id = t.host_id),
      'joined', exists (select 1 from public.tournament_players p where p.tournament_id = t.id and p.user_id = (select auth.uid()))) x
    from public.tournaments t
    where t.is_public and t.status = 'registration' and t.format <> 'clubs' and (p_game is null or t.game = p_game)
      and (select count(*) from public.tournament_players p where p.tournament_id = t.id) < t.max_players
    order by t.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 60)) s $$;

revoke all on function public.tournament_set_public(uuid, boolean), public.public_tournaments(text, int) from public, anon;
grant execute on function public.tournament_set_public(uuid, boolean), public.public_tournaments(text, int) to authenticated;
