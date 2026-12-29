-- ============================================================================
-- 228: beauty_appointments kalan satış bağ kolonları
-- ----------------------------------------------------------------------------
-- Rapor SQL'i `ba.remainder_sale_id` okur. CREATE TABLE IF NOT EXISTS eski
-- dönem tablolarına kolon eklemez; PG 42703 oluşur.
--
-- Kolonlar:
--   remainder_sale_id        UUID  — kalan ödeme satış fişi
--   remainder_sale_fiche_no  TEXT  — aynı fişin numarası
--
-- Idempotent. Tauri: DO bloğu yok; her ifade ayrı, tek örnek tablo.
-- Çok kiracı catch-up: aşağıdaki DO döngüsü psql / db:migrate ile çalışır.
-- ============================================================================

ALTER TABLE beauty.rex_001_01_beauty_appointments
  ADD COLUMN IF NOT EXISTS remainder_sale_id UUID;

ALTER TABLE beauty.rex_001_01_beauty_appointments
  ADD COLUMN IF NOT EXISTS remainder_sale_fiche_no TEXT;

DO $$
DECLARE
  v_rec RECORD;
BEGIN
  FOR v_rec IN
    SELECT n.nspname AS schema_name, c.relname AS tbl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'beauty'
       AND c.relkind = 'r'
       AND c.relname ~ '^rex_[0-9]+_[0-9]+_beauty_appointments$'
  LOOP
    EXECUTE format(
      'ALTER TABLE beauty.%I ADD COLUMN IF NOT EXISTS remainder_sale_id UUID',
      v_rec.tbl
    );
    EXECUTE format(
      'ALTER TABLE beauty.%I ADD COLUMN IF NOT EXISTS remainder_sale_fiche_no TEXT',
      v_rec.tbl
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
