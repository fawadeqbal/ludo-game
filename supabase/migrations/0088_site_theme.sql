-- 0088: the website's theme, chosen in the admin panel under Website: one of the game's boards, in light, dark, or as the
-- visitor's phone or computer is set.
-- Run this once in the Supabase SQL Editor, after 0087. Safe to run twice.
--
-- Additive: two new columns, two new functions, and site_config() also says which theme it is. The website looks as before
-- until somebody chooses another one. The colours themselves are in site/lib/theme.mjs.

alter table public.site_settings add column if not exists theme_board text not null default 'classic';
alter table public.site_settings add column if not exists theme_mode text not null default 'light';
alter table public.site_settings add column if not exists theme_at timestamptz;
alter table public.site_settings add column if not exists theme_by uuid references auth.users(id) on delete set null;
alter table public.site_settings drop constraint if exists site_settings_theme_board_check;
alter table public.site_settings add constraint site_settings_theme_board_check check (theme_board in
  ('classic', 'midnight', 'emerald', 'ocean', 'royal', 'wood', 'sunset', 'sakura', 'desert', 'arctic', 'galaxy', 'arcade', 'onyx', 'mughal', 'truck'));
alter table public.site_settings drop constraint if exists site_settings_theme_mode_check;
alter table public.site_settings add constraint site_settings_theme_mode_check check (theme_mode in ('light', 'dark', 'auto'));

-- What the website reads, as in 0077, now with the theme.
create or replace function public.site_config()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'android', (select jsonb_build_object('url', s.android_url, 'version', s.android_version, 'updatedAt', s.updated_at)
      from public.site_settings s where s.id and s.android_on),
    'theme', (select jsonb_build_object('board', s.theme_board, 'mode', s.theme_mode) from public.site_settings s where s.id))
$$;
revoke all on function public.site_config() from public;
grant execute on function public.site_config() to anon, authenticated;

create or replace function private.admin_site_theme_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('board', s.theme_board, 'mode', s.theme_mode, 'updatedAt', s.theme_at,
    'updatedBy', case when s.theme_by is not null then private.admin_name(s.theme_by) end)
  from public.site_settings s where s.id
$$;
revoke all on function private.admin_site_theme_json() from public, anon, authenticated;

create or replace function public.admin_site_theme()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.admin_require('dashboard.view');
  return private.admin_site_theme_json();
end $$;

create or replace function public.admin_site_theme_save(p_board text, p_mode text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.site_settings;
begin
  perform private.admin_require('content.edit');
  select * into s from public.site_settings where id for update;
  if p_board is distinct from s.theme_board or p_mode is distinct from s.theme_mode then
    begin
      update public.site_settings set theme_board = p_board, theme_mode = p_mode, theme_at = now(), theme_by = (select auth.uid()) where id;
    exception when check_violation or not_null_violation then
      raise exception 'The website doesn''t have that theme' using errcode = '22023';
    end;
    perform private.admin_log('site.theme', 'settings', 'website', 'Theme', p_reason, jsonb_build_object(
      'old', jsonb_build_object('board', s.theme_board, 'mode', s.theme_mode), 'new', jsonb_build_object('board', p_board, 'mode', p_mode)));
  end if;
  return private.admin_site_theme_json();
end $$;
revoke all on function public.admin_site_theme(), public.admin_site_theme_save(text, text, text) from public, anon;
grant execute on function public.admin_site_theme(), public.admin_site_theme_save(text, text, text) to authenticated;
