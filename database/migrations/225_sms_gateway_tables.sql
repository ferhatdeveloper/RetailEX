-- SMS Gateway tabloları (mobil cihaz üzerinden SMS gönderimi)
-- Migration: 225_sms_gateway_tables.sql
-- Bu tablolar kart/hareket tablosu olarak dinamik oluşturulur (postgres.ts prefix ekler)
-- Burada sadece şema tanımı; gerçek tablo adları: rex_{firmNr}_sms_gateway_devices, rex_{firmNr}_{periodNr}_sms_gateway_queue

-- Kayıtlı SMS gateway cihazları (firma bazlı kart tablosu)
-- Tablo adı: rex_{firmNr}_sms_gateway_devices
-- postgres.getCardTableName('sms_gateway_devices', 'public') ile erişilir

-- SMS gönderim kuyruğu (dönem bazlı hareket tablosu)  
-- Tablo adı: rex_{firmNr}_{periodNr}_sms_gateway_queue
-- postgres.getMovementTableName('sms_gateway_queue', 'public') ile erişilir

-- NOT: Bu tablolar ilk kullanımda otomatik oluşturulur (smsGatewayService.ts içinde)
-- Manuel oluşturma gerekirse aşağıdaki şablonu kullanın:

/*
CREATE TABLE IF NOT EXISTS rex_001_sms_gateway_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    firm_nr VARCHAR(10) NOT NULL,
    device_id VARCHAR(100) NOT NULL,
    device_name VARCHAR(200),
    platform VARCHAR(20) DEFAULT 'android',
    is_active BOOLEAN DEFAULT true,
    last_seen_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_sms_gateway_devices_device_id UNIQUE (device_id)
);

CREATE TABLE IF NOT EXISTS rex_001_01_sms_gateway_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    firm_nr VARCHAR(10) NOT NULL,
    period_nr VARCHAR(10) NOT NULL,
    recipient_phone VARCHAR(50) NOT NULL,
    recipient_name VARCHAR(200),
    message_text TEXT NOT NULL,
    status VARCHAR(20) DEFAULT 'pending',
    device_id VARCHAR(100),
    error_text TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    sent_at TIMESTAMPTZ
);
*/

SELECT 1;
