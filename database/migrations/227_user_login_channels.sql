-- Kullanıcı giriş kanalları: web, masaüstü, mobil.
-- Varsayılan true — mevcut kullanıcılar kilitlenmez.
-- Tutar, kasa ve cari bakiyesi değişmez. Tauri: DO bloğu yok.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS can_login_web BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS can_login_desktop BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS can_login_mobile BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.users.can_login_web IS 'Kullanıcı tarayıcıdan giriş yapabilir.';
COMMENT ON COLUMN public.users.can_login_desktop IS 'Kullanıcı masaüstü (Tauri) uygulamasından giriş yapabilir.';
COMMENT ON COLUMN public.users.can_login_mobile IS 'Kullanıcı mobil uygulamadan giriş yapabilir.';

DROP FUNCTION IF EXISTS logic.verify_login(text, text, text);

CREATE FUNCTION logic.verify_login(
  username text,
  password text,
  firm_nr text
)
RETURNS TABLE (
  id uuid,
  username text,
  email text,
  full_name text,
  firm_nr text,
  store_id uuid,
  role_id uuid,
  role_name text,
  role_permissions jsonb,
  role_color text,
  role_landing_route text,
  allowed_firm_nrs jsonb,
  allowed_periods jsonb,
  created_at timestamptz,
  can_login_web boolean,
  can_login_desktop boolean,
  can_login_mobile boolean
)
AS $$
  SELECT
    u.id,
    u.username,
    u.email,
    u.full_name,
    u.firm_nr,
    u.store_id,
    r.id AS role_id,
    r.name AS role_name,
    r.permissions AS role_permissions,
    r.color AS role_color,
    r.landing_route AS role_landing_route,
    u.allowed_firm_nrs,
    u.allowed_periods,
    u.created_at,
    COALESCE(u.can_login_web, true),
    COALESCE(u.can_login_desktop, true),
    COALESCE(u.can_login_mobile, true)
  FROM public.users u
  LEFT JOIN public.roles r ON r.id = u.role_id
  WHERE
    u.is_active = true
    AND LOWER(u.username) = LOWER(verify_login.username)
    AND u.password_hash IS NOT NULL
    AND u.password_hash = crypt(verify_login.password, u.password_hash)
    AND (
      verify_login.firm_nr IS NULL OR verify_login.firm_nr = ''
      OR u.firm_nr = verify_login.firm_nr::text
      OR (
        COALESCE(jsonb_array_length(u.allowed_firm_nrs), 0) > 0
        AND u.allowed_firm_nrs @> jsonb_build_array(verify_login.firm_nr::text)
      )
    )
  LIMIT 1;
$$ LANGUAGE sql STABLE;

GRANT EXECUTE ON FUNCTION logic.verify_login(text, text, text) TO anon;

NOTIFY pgrst, 'reload schema';
