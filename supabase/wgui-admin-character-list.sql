-- Optional accelerator for wgui-ext-admin-list-characters (RPC path).
-- Without it, the edge function falls back to service-role table reads.
-- Apply on the stack DB: psql ... -f supabase/wgui-admin-character-list.sql

DROP FUNCTION IF EXISTS public.admin_character_list();

CREATE OR REPLACE FUNCTION public.admin_character_list()
RETURNS TABLE (
  id bigint,
  name text,
  ancestry text,
  class_label text,
  level integer,
  campaign_id bigint,
  campaign_name text,
  image_url text,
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
    nullif(trim(both ' / ' from concat_ws(' / ', c.details #>> '{class,name}', c.details #>> '{class_2,name}')), '') AS class_label,
    c.level,
    c.campaign_id,
    cp.name AS campaign_name,
    nullif(c.details ->> 'image_url', '') AS image_url,
    c.user_id,
    pu.display_name AS owner_display_name,
    CASE
      WHEN au.email IS NULL OR position('@' in au.email) <= 1 THEN NULL
      ELSE lower(left(au.email, 1) || '***' || substring(au.email from position('@' in au.email)))
    END AS masked_email
  FROM public.character c
  LEFT JOIN public.public_user pu ON pu.user_id = c.user_id
  LEFT JOIN auth.users au ON au.id = c.user_id
  LEFT JOIN public.campaign cp ON cp.id = c.campaign_id
  ORDER BY c.id;
$$;

REVOKE ALL ON FUNCTION public.admin_character_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_character_list() TO service_role;