-- Game Night: link previews for the website.
-- Run this once in the Supabase SQL Editor after 0048. Safe to run again.
--
-- When someone shares a Game Night link (a room invite, a tournament, a club, a friend or invite code,
-- a scorecard or a profile), WhatsApp, Facebook and the rest fetch the website's page for it before
-- anyone taps it. The website (site/ in this repo) calls link_preview() to put the room's name, the
-- host, the game and the players into that preview.
--
-- What it shows is only what the person who shared the link would want a friend to see: names,
-- the game, counts and scores. Never an email, a user id of anyone but a profile's owner, a friend
-- code that wasn't in the link, chat or coins. Banned players get no preview. Anyone can call it,
-- signed in or not, because link previews are fetched by other companies' servers.

create or replace function public.link_preview(p_kind text, p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_id uuid;
  v jsonb;
begin
  if p_kind in ('game', 'profile') then
    begin v_id := btrim(coalesce(p_code, ''))::uuid; exception when others then return null; end;
  elsif v_code !~ '^[A-Z0-9]{6}$' then
    return null;
  end if;

  if p_kind = 'room' then
    select jsonb_build_object('kind', 'room', 'game', r.game, 'name', r.name, 'status', r.status,
             'public', r.is_public, 'max', r.max_players,
             'host', coalesce((select p.name from public.profiles p where p.user_id = r.host_id), 'A player'),
             'avatar', (select p.avatar_path from public.profiles p where p.user_id = r.host_id),
             'players', (select count(*) from public.room_players rp where rp.room_id = r.id))
      into v from public.game_rooms r
     where r.code = v_code and r.match_id is null and r.kind = 'casual'
       and not exists (select 1 from auth.users u where u.id = r.host_id and u.banned_until > now());

  elsif p_kind = 'tournament' then
    select jsonb_build_object('kind', 'tournament', 'game', t.game, 'name', t.name, 'status', t.status,
             'format', t.format, 'max', t.max_players, 'champion', t.champion_name, 'starts_at', t.starts_at,
             'host', coalesce((select p.name from public.profiles p where p.user_id = t.host_id), 'A player'),
             'players', (select count(*) from public.tournament_players tp where tp.tournament_id = t.id))
      into v from public.tournaments t
     where t.code = v_code
       and not exists (select 1 from auth.users u where u.id = t.host_id and u.banned_until > now());

  elsif p_kind = 'club' then
    select jsonb_build_object('kind', 'club', 'name', c.name, 'tag', c.tag, 'emblem', c.emblem,
             'members', (select count(*) from public.club_members m where m.club_id = c.id),
             'owner', coalesce((select p.name from public.profiles p where p.user_id = c.owner_id), 'A player'))
      into v from public.clubs c
     where c.code = v_code;

  elsif p_kind in ('friend', 'invite') then
    -- The code in the link is the player's own friend code, so it is the one thing that may be echoed.
    select jsonb_build_object('kind', p_kind, 'name', p.name, 'avatar', p.avatar_path,
             'games', (select count(*) from public.game_results g where p.user_id = any (g.player_ids) and cardinality(g.player_ids) > 1))
      into v from public.profiles p
     where p.friend_code = v_code
       and not exists (select 1 from auth.users u where u.id = p.user_id and u.banned_until > now());

  elsif p_kind = 'profile' then
    select jsonb_build_object('kind', 'profile', 'name', p.name, 'avatar', p.avatar_path,
             'games', (select count(*) from public.game_results g where p.user_id = any (g.player_ids) and cardinality(g.player_ids) > 1),
             'wins', (select count(*) from public.game_results g where p.user_id = any (g.player_ids) and cardinality(g.player_ids) > 1
                        and exists (select 1 from jsonb_array_elements(g.players) x where x->>'user_id' = p.user_id::text and (x->>'rank')::int = 1)))
      into v from public.profiles p
     where p.user_id = v_id
       and not exists (select 1 from auth.users u where u.id = p.user_id and u.banned_until > now());

  elsif p_kind = 'game' then
    -- Same rule as the app: anyone can open a scorecard of a game with 2 or more players. No room code.
    select jsonb_build_object('kind', 'game', 'game', g.game, 'name', g.room_name, 'winners', to_jsonb(g.winner_names),
             'top', g.top_score, 'finished_at', g.finished_at,
             'players', (select coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'score', (x->>'score')::int, 'rank', (x->>'rank')::int)
                                                   order by (x->>'rank')::int), '[]'::jsonb)
                           from (select x from jsonb_array_elements(g.players) x order by (x->>'rank')::int limit 6) s))
      into v from public.game_results g
     where g.id = v_id and cardinality(g.player_ids) > 1;
  end if;

  return v;
end $$;

revoke all on function public.link_preview(text, text) from public;
grant execute on function public.link_preview(text, text) to anon, authenticated;
