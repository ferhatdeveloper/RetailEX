-- ============================================================================
-- 224: SMS sağlayıcı seçimi — ATAK | HTTPSMS | NONE (+ httpSMS api key / base URL)
-- ============================================================================

-- ERP messaging_settings
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename ~ '^rex_[0-9]+_messaging_settings$'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS sms_provider VARCHAR(30) DEFAULT ''ATAK''', r.tablename);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS sms_api_key TEXT', r.tablename);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS sms_base_url TEXT', r.tablename);
  END LOOP;
END $$;

-- Beauty portal settings
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'beauty' AND tablename ~ '^rex_[0-9]+_beauty_portal_settings$'
  LOOP
    EXECUTE format('ALTER TABLE beauty.%I ADD COLUMN IF NOT EXISTS sms_provider VARCHAR(30) DEFAULT ''ATAK''', r.tablename);
    EXECUTE format('ALTER TABLE beauty.%I ADD COLUMN IF NOT EXISTS sms_api_key TEXT', r.tablename);
    EXECUTE format('ALTER TABLE beauty.%I ADD COLUMN IF NOT EXISTS sms_base_url TEXT', r.tablename);
  END LOOP;
END $$;
