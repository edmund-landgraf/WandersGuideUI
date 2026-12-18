-- Admin Characters screen: one row per character with masked owner email.
-- Apply on the stack DB after wanderers-guide admin_player_overview exists:
--   psql ... -f supabase/wgui-admin-character-list.sql

CREATE OR REPLACE FUNCTION public.admin_character_list()
RETURNS TABLE (
  id bigint,
  name text,
  ancestry text,
  class_label text,
  user_id uuid,
  owner_display_name text,
  masked_email text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    c.id,
    c.name,
    c.details #>> '{ancestry,name}' AS ancestry,
    COALESCE(c.details #>> '{class,name}', c.details #>> '{class_2,name}') AS class_label,
    c.user_id,
    pu.display_name AS owner_display_name,
    CASE
      WHEN au.email IS NULL OR position('@' in au.email) <= 1 THEN NULL
      ELSE lower(left(au.email, 1) || '***' || substring(au.email from position('@' in au.email)))
    END AS masked_email
  FROM public.character c
  LEFT JOIN public.public_user pu ON pu.user_id = c.user_id
  LEFT JOIN auth.users au ON au.id = c.user_id
  ORDER BY c.id;
$$;

REVOKE ALL ON FUNCTION public.admin_character_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_character_list() TO service_role;