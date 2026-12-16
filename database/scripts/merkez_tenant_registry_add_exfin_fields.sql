-- merkez_db.tenant_registry: EXFIN Insight alanları
-- Çalıştır: psql -d merkez_db -f database/scripts/merkez_tenant_registry_add_exfin_fields.sql
-- veya: POST https://retailex.app/api/merkez/ensure-exfin-columns

SET client_encoding = 'UTF8';

ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS exfin_api_url TEXT;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS license_expiry DATE;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS max_users INTEGER DEFAULT 5;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS firm_locked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.tenant_registry ADD COLUMN IF NOT EXISTS default_logo_username TEXT;

COMMENT ON COLUMN public.tenant_registry.exfin_api_url IS
  'EXFIN Insight Hub API tabanı (http://host:8000)';
COMMENT ON COLUMN public.tenant_registry.license_expiry IS
  'Lisans bitiş — merkezden yönetilir';
COMMENT ON COLUMN public.tenant_registry.max_users IS
  'İzin verilen kullanıcı sayısı — merkezden yönetilir';
COMMENT ON COLUMN public.tenant_registry.firm_locked IS
  'true ise code / display_name değiştirilemez';
COMMENT ON COLUMN public.tenant_registry.default_logo_username IS
  'Varsayılan Logo kullanıcı adı (şifre yazılmaz)';

SELECT pg_notify('pgrst', 'reload schema');
