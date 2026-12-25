-- 0085: Midnight is the board everyone begins with, in place of the red one.
-- Additive: no function changes. The red board stays free for whoever wants it.

-- Free for everyone, so a new player who tries another board can always come back to it.
update public.shop_looks set price = 0, locked = true where kind = 'theme' and id = 'midnight';

alter table public.player_progress alter column theme set default 'midnight';

-- Nobody could choose the red board over another before they had another one. Players who never got one only wear it
-- because they began with it. Anyone who has bought or won a board keeps the one they wear.
update public.player_progress p set theme = 'midnight'
where p.theme = 'classic'
  and not exists (select 1 from unnest(p.owned) o where o like 'theme:%');
