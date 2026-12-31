-- ============================================================================
-- 229: wms.counting_lines birim ve baz sayım kolonları
-- ----------------------------------------------------------------------------
-- Yıl sonu sayım Excel aktarımı PostgREST ile unit, unit_multiplier ve
-- base_counted_qty yazar. Eski kiracılarda bu kolonlar yoksa PGRST204 döner.
-- Tarayıcı ensureSchema DDL çalıştırmaz; kolonlar bu migration ile gelir.
--
-- Idempotent. Tauri: DO bloğu yok. Tek tablo wms.counting_lines.
-- Mevcut sayım satırları, stok ve fiyat değişmez.
-- ============================================================================

ALTER TABLE wms.counting_lines ADD COLUMN IF NOT EXISTS unit VARCHAR(50) DEFAULT 'Adet';

ALTER TABLE wms.counting_lines ADD COLUMN IF NOT EXISTS unit_multiplier DECIMAL(15,4) DEFAULT 1;

ALTER TABLE wms.counting_lines ADD COLUMN IF NOT EXISTS base_counted_qty DECIMAL(15,2);

NOTIFY pgrst, 'reload schema';
