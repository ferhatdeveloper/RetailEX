-- SMS Gateway tabloları (mobil cihaz üzerinden SMS gönderimi)
-- Migration: 225_sms_gateway_tables.sql

-- Kayıtlı SMS gateway cihazları
CREATE TABLE IF NOT EXISTS rex_{firmNr}_sms_gateway_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    firm_nr VARCHAR(10) NOT NULL,
    device_id VARCHAR(100) NOT NULL UNIQUE,
    device_name VARCHAR(200),
    platform VARCHAR(20) DEFAULT 'android',
    is_active BOOLEAN DEFAULT true,
    last_seen_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sms_gateway_devices_firm
    ON rex_{firmNr}_sms_gateway_devices(firm_nr);
CREATE INDEX IF NOT EXISTS idx_sms_gateway_devices_active
    ON rex_{firmNr}_sms_gateway_devices(is_active, last_seen_at DESC);

-- SMS gönderim kuyruğu
CREATE TABLE IF NOT EXISTS rex_{firmNr}_{periodNr}_sms_gateway_queue (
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

CREATE INDEX IF NOT EXISTS idx_sms_gateway_queue_pending
    ON rex_{firmNr}_{periodNr}_sms_gateway_queue(status, created_at ASC)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_sms_gateway_queue_device
    ON rex_{firmNr}_{periodNr}_sms_gateway_queue(device_id, sent_at DESC);

COMMENT ON TABLE rex_{firmNr}_sms_gateway_devices IS 'RetailEX mobil SMS gateway olarak kayıtlı cihazlar';
COMMENT ON TABLE rex_{firmNr}_{periodNr}_sms_gateway_queue IS 'Mobil cihaz üzerinden gönderilecek SMS kuyruğu';
