-- merkez_db: EXFIN Logo servis hesabı sırları (şifre anon SELECT ile açılmaz)
-- Uygulama: psql -d merkez_db -f database/scripts/merkez_tenant_registry_logo_secrets.sql
-- veya RetailEX bridge: POST /api/merkez/ensure-exfin-columns
--
-- Okuma/yazma yalnızca kayıt anahtarı ile:
--   POST /api/merkez/tenant-logo-secrets
--   POST /api/merkez/tenant-logo-secrets-upsert
-- tenant-get / PostgREST anon bu tabloyu görmez.

CREATE TABLE IF NOT EXISTS public.tenant_logo_secrets (
  code TEXT PRIMARY KEY,
  logo_username TEXT,
  logo_password_encrypted TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.tenant_logo_secrets IS
  'EXFIN Setup Logo servis hesabı. Şifre şifreli; PostgREST anon erişemez.';
COMMENT ON COLUMN public.tenant_logo_secrets.logo_password_encrypted IS
  'AES-256-GCM (v1:...). Düz metin yazılmaz.';

REVOKE ALL ON TABLE public.tenant_logo_secrets FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.tenant_logo_secrets FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.tenant_logo_secrets FROM authenticated;
  END IF;
END $$;

SELECT pg_notify('pgrst', 'reload schema');
