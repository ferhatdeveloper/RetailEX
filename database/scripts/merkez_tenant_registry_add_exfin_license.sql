-- merkez_db: EXFIN Insight firma kaydı + lisans / kullanıcı hakkı
-- Uygulama: psql -d merkez_db -f 011_exfin_tenant_registry_license.sql
-- (Dokploy Postgres console / ops — Hostinger SSH gerekmez)
--
-- WinForms Setup: POST /rpc/register_exfin_insight_tenant
-- Web login: GET /tenant_registry?code=eq.<kod> (Server Code)

ALTER TABLE public.tenant_registry
  ADD COLUMN IF NOT EXISTS license_expiry TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS max_users INTEGER DEFAULT 5,
  ADD COLUMN IF NOT EXISTS exfin_api_url TEXT,
  ADD COLUMN IF NOT EXISTS insight_api_url TEXT,
  ADD COLUMN IF NOT EXISTS firm_locked BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_logo_username TEXT;

COMMENT ON COLUMN public.tenant_registry.license_expiry IS
  'EXFIN / RetailEX lisans bitiş (UTC). NULL = süresiz.';
COMMENT ON COLUMN public.tenant_registry.max_users IS
  'Eşzamanlı / lisanslı kullanıcı hakkı (varsayılan 5).';
COMMENT ON COLUMN public.tenant_registry.exfin_api_url IS
  'EXFIN Insight Hub API tabanı (örn. http://x.x.x.x:8000).';
COMMENT ON COLUMN public.tenant_registry.insight_api_url IS
  'Alias — exfin_api_url ile aynı amaç.';
COMMENT ON COLUMN public.tenant_registry.firm_locked IS
  'true ise code/display_name WinForms/Setup ile değiştirilemez.';
COMMENT ON COLUMN public.tenant_registry.default_logo_username IS
  'Varsayılan Logo kullanıcı (şifre yazılmaz).';

-- Tek satırlık kurulum anahtarı (WinForms MERKEZ_REGISTER_TOKEN)
CREATE TABLE IF NOT EXISTS public.exfin_provision_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  register_token TEXT NOT NULL,
  default_max_users INT NOT NULL DEFAULT 5,
  default_license_days INT NOT NULL DEFAULT 365,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.exfin_provision_config (id, register_token, default_max_users, default_license_days)
VALUES (1, 'exfin-insight-register-v1', 5, 365)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.register_exfin_insight_tenant(
  p_code TEXT,
  p_display_name TEXT,
  p_exfin_api_url TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_register_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT;
  v_name TEXT;
  v_cfg public.exfin_provision_config%ROWTYPE;
  v_row public.tenant_registry%ROWTYPE;
  v_created BOOLEAN := false;
BEGIN
  v_code := lower(trim(both FROM coalesce(p_code, '')));
  v_code := regexp_replace(v_code, '[^a-z0-9_.-]', '', 'g');
  v_name := trim(both FROM coalesce(p_display_name, ''));

  IF length(v_code) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'code_invalid', 'message', 'Firma kodu gecersiz');
  END IF;
  IF length(v_name) < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'name_required', 'message', 'Firma adi zorunlu');
  END IF;

  SELECT * INTO v_cfg FROM public.exfin_provision_config WHERE id = 1;
  IF NOT FOUND OR v_cfg.register_token IS NULL OR length(trim(v_cfg.register_token)) < 4 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'config_missing', 'message', 'exfin_provision_config.register_token yok');
  END IF;
  IF coalesce(p_register_token, '') <> v_cfg.register_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'token_invalid', 'message', 'Kayit anahtari hatali');
  END IF;

  SELECT * INTO v_row FROM public.tenant_registry WHERE lower(code) = v_code LIMIT 1;
  IF FOUND THEN
    -- Kod bir kez yazilir; ad/kod uzerine yazilmaz. Yalnizca bos API URL doldurulabilir.
    IF (v_row.exfin_api_url IS NULL OR length(trim(v_row.exfin_api_url)) = 0)
       AND p_exfin_api_url IS NOT NULL AND length(trim(p_exfin_api_url)) > 0 THEN
      UPDATE public.tenant_registry
      SET exfin_api_url = trim(p_exfin_api_url),
          insight_api_url = COALESCE(insight_api_url, trim(p_exfin_api_url)),
          updated_at = now()
      WHERE id = v_row.id
      RETURNING * INTO v_row;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'created', false,
      'already_exists', true,
      'message', 'Zaten kayitli — firma adi/kodu kilitli',
      'id', v_row.id,
      'code', v_row.code,
      'display_name', v_row.display_name,
      'is_active', v_row.is_active,
      'max_users', COALESCE(v_row.max_users, v_cfg.default_max_users),
      'license_expiry', v_row.license_expiry,
      'exfin_api_url', v_row.exfin_api_url
    );
  END IF;

  INSERT INTO public.tenant_registry (
    code,
    display_name,
    module,
    connection_provider,
    database_name,
    notes,
    is_active,
    max_users,
    license_expiry,
    exfin_api_url,
    insight_api_url,
    firm_locked,
    default_logo_username
  ) VALUES (
    v_code,
    v_name,
    'all',
    'rest_api',
    v_code,
    COALESCE(NULLIF(trim(p_notes), ''), 'EXFIN Insight Setup'),
    true,
    v_cfg.default_max_users,
    now() + make_interval(days => v_cfg.default_license_days),
    NULLIF(trim(p_exfin_api_url), ''),
    NULLIF(trim(p_exfin_api_url), ''),
    true,
    'ADMIN'
  )
  RETURNING * INTO v_row;

  v_created := true;
  RETURN jsonb_build_object(
    'ok', true,
    'created', true,
    'already_exists', false,
    'message', 'Merkeze kaydedildi',
    'id', v_row.id,
    'code', v_row.code,
    'display_name', v_row.display_name,
    'is_active', v_row.is_active,
    'max_users', COALESCE(v_row.max_users, v_cfg.default_max_users),
    'license_expiry', v_row.license_expiry,
    'exfin_api_url', v_row.exfin_api_url
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_exfin_insight_tenant(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_exfin_insight_tenant(TEXT, TEXT, TEXT, TEXT, TEXT)
  TO anon, authenticated, authenticator, service_role;

GRANT SELECT ON public.exfin_provision_config TO postgres;
-- register_token SELECT anon'a acilmaz; yalnizca SECURITY DEFINER RPC dogrular.
