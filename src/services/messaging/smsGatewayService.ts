/**
 * SMS Gateway Service — Mobil cihaz üzerinden SMS gönderimi.
 * 
 * Akış:
 * 1. Web/DeskApp SMS kuyruğuna ekler (channel: 'device_sms')
 * 2. Mobil uygulama periyodik olarak kuyruğu sorgular
 * 3. Mobil uygulama SMS gönderir ve durumu günceller
 */
import { v4 as uuidv4 } from 'uuid';
import { shouldUseTenantPostgrestApi } from '../../config/postgrest.config';
import { postgres, ERP_SETTINGS } from '../postgres';
import { normalizePhoneDigits } from './messagingCountryCodes';

export interface SmsGatewayDevice {
  id: string;
  device_id: string;
  device_name: string;
  platform: 'android' | 'ios';
  is_active: boolean;
  last_seen_at?: string;
  created_at?: string;
}

export interface SmsQueueItem {
  id: string;
  firm_nr: string;
  recipient_phone: string;
  recipient_name?: string;
  message_text: string;
  status: 'pending' | 'processing' | 'sent' | 'failed';
  device_id?: string;
  error_text?: string;
  created_at?: string;
  sent_at?: string;
}

function firmNr(): string {
  return String(ERP_SETTINGS.firmNr ?? '001').padStart(3, '0').slice(0, 10);
}

function periodNr(): string {
  return String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0').slice(0, 10);
}

function queueTable(): string {
  return postgres.getMovementTableName('sms_gateway_queue', 'public');
}

function devicesTable(): string {
  return postgres.getCardTableName('sms_gateway_devices', 'public');
}

let tablesEnsured = false;

async function ensureTables(): Promise<void> {
  if (tablesEnsured || shouldUseTenantPostgrestApi()) return;
  
  try {
    const devT = devicesTable();
    const queueT = queueTable();
    
    await postgres.query(`
      CREATE TABLE IF NOT EXISTS ${devT} (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        firm_nr VARCHAR(10) NOT NULL,
        device_id VARCHAR(100) NOT NULL,
        device_name VARCHAR(200),
        platform VARCHAR(20) DEFAULT 'android',
        is_active BOOLEAN DEFAULT true,
        last_seen_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_${devT.replace(/\./g, '_')}_device_id UNIQUE (device_id)
      )
    `);

    await postgres.query(`
      CREATE TABLE IF NOT EXISTS ${queueT} (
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
      )
    `);

    await postgres.query(`
      CREATE INDEX IF NOT EXISTS idx_${queueT.replace(/\./g, '_')}_pending
      ON ${queueT}(status, created_at ASC) WHERE status = 'pending'
    `).catch(() => {});

    tablesEnsured = true;
  } catch (e) {
    console.warn('[smsGateway] Tablo oluşturma hatası:', e);
  }
}

export const smsGatewayService = {
  /**
   * SMS kuyruğuna mesaj ekler (mobil gateway için)
   */
  async enqueueSms(params: {
    phone: string;
    message: string;
    recipientName?: string;
    countryCode?: string;
  }): Promise<string | null> {
    await ensureTables();
    
    const phone = normalizePhoneDigits(params.phone, params.countryCode || '90');
    if (!phone || phone.length < 10) return null;

    const text = String(params.message || '').trim();
    if (!text) return null;

    const fn = firmNr();
    const pn = periodNr();
    const id = uuidv4();

    const row = {
      id,
      firm_nr: fn,
      period_nr: pn,
      recipient_phone: phone,
      recipient_name: params.recipientName ?? null,
      message_text: text,
      status: 'pending',
    };

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        await postgrest.post(
          `/rex_${fn}_${pn}_sms_gateway_queue`,
          [row],
          { schema: 'public', prefer: 'return=minimal' }
        );
        return id;
      } catch (e) {
        console.warn('[smsGateway] PostgREST insert hatası:', e);
      }
    }

    try {
      const t = queueTable();
      await postgres.query(
        `INSERT INTO ${t} (id, firm_nr, period_nr, recipient_phone, recipient_name, message_text, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending')`,
        [id, fn, pn, phone, params.recipientName ?? null, text],
        { firmNr: fn, periodNr: pn }
      );
      return id;
    } catch (e) {
      console.error('[smsGateway] SQL insert hatası:', e);
      return null;
    }
  },

  /**
   * Toplu SMS kuyruğa ekler
   */
  async enqueueBulkSms(items: Array<{
    phone: string;
    message: string;
    recipientName?: string;
  }>, countryCode?: string): Promise<{ enqueued: number; failed: number }> {
    let enqueued = 0;
    let failed = 0;

    for (const item of items) {
      const id = await smsGatewayService.enqueueSms({
        ...item,
        countryCode: countryCode || '90',
      });
      if (id) {
        enqueued++;
      } else {
        failed++;
      }
    }

    return { enqueued, failed };
  },

  /**
   * Bekleyen SMS'leri döner (mobil cihaz için)
   */
  async getPendingForDevice(deviceId: string, limit = 20): Promise<SmsQueueItem[]> {
    const fn = firmNr();
    const pn = periodNr();

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        const rows = await postgrest.get<SmsQueueItem[]>(
          `/rex_${fn}_${pn}_sms_gateway_queue`,
          {
            select: '*',
            status: 'eq.pending',
            order: 'created_at.asc',
            limit,
          },
          { schema: 'public' }
        );
        return Array.isArray(rows) ? rows : [];
      } catch (e) {
        console.warn('[smsGateway] PostgREST fetch hatası:', e);
        return [];
      }
    }

    try {
      const t = queueTable();
      const { rows } = await postgres.query(
        `SELECT * FROM ${t} WHERE status = 'pending' ORDER BY created_at ASC LIMIT $1`,
        [limit],
        { firmNr: fn, periodNr: pn }
      );
      return rows;
    } catch (e) {
      console.error('[smsGateway] SQL fetch hatası:', e);
      return [];
    }
  },

  /**
   * SMS'i gönderildi olarak işaretle
   */
  async markSent(id: string, deviceId: string): Promise<void> {
    const fn = firmNr();
    const pn = periodNr();
    const sentAt = new Date().toISOString();

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        await postgrest.patch(
          `/rex_${fn}_${pn}_sms_gateway_queue?id=eq.${encodeURIComponent(id)}`,
          { status: 'sent', device_id: deviceId, sent_at: sentAt, error_text: null },
          { schema: 'public', prefer: 'return=minimal' }
        );
        return;
      } catch (e) {
        console.warn('[smsGateway] PostgREST update hatası:', e);
      }
    }

    try {
      const t = queueTable();
      await postgres.query(
        `UPDATE ${t} SET status = 'sent', device_id = $2, sent_at = $3, error_text = NULL WHERE id = $1`,
        [id, deviceId, sentAt],
        { firmNr: fn, periodNr: pn }
      );
    } catch (e) {
      console.error('[smsGateway] SQL update hatası:', e);
    }
  },

  /**
   * SMS'i başarısız olarak işaretle
   */
  async markFailed(id: string, deviceId: string, errorText: string): Promise<void> {
    const fn = firmNr();
    const pn = periodNr();

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        await postgrest.patch(
          `/rex_${fn}_${pn}_sms_gateway_queue?id=eq.${encodeURIComponent(id)}`,
          { status: 'failed', device_id: deviceId, error_text: errorText },
          { schema: 'public', prefer: 'return=minimal' }
        );
        return;
      } catch (e) {
        console.warn('[smsGateway] PostgREST update hatası:', e);
      }
    }

    try {
      const t = queueTable();
      await postgres.query(
        `UPDATE ${t} SET status = 'failed', device_id = $2, error_text = $3 WHERE id = $1`,
        [id, deviceId, errorText],
        { firmNr: fn, periodNr: pn }
      );
    } catch (e) {
      console.error('[smsGateway] SQL update hatası:', e);
    }
  },

  /**
   * Kuyruk istatistikleri
   */
  async getQueueStats(): Promise<{ pending: number; sent: number; failed: number }> {
    const fn = firmNr();
    const pn = periodNr();

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        const rows = await postgrest.get<SmsQueueItem[]>(
          `/rex_${fn}_${pn}_sms_gateway_queue`,
          { select: 'status', limit: 500 },
          { schema: 'public' }
        );
        const list = Array.isArray(rows) ? rows : [];
        return {
          pending: list.filter(r => r.status === 'pending').length,
          sent: list.filter(r => r.status === 'sent').length,
          failed: list.filter(r => r.status === 'failed').length,
        };
      } catch {
        return { pending: 0, sent: 0, failed: 0 };
      }
    }

    try {
      const t = queueTable();
      const { rows } = await postgres.query(
        `SELECT status, COUNT(*)::int AS c FROM ${t} GROUP BY status`,
        [],
        { firmNr: fn, periodNr: pn }
      );
      const map = Object.fromEntries(rows.map((r: { status: string; c: number }) => [r.status, r.c]));
      return {
        pending: map.pending ?? 0,
        sent: map.sent ?? 0,
        failed: map.failed ?? 0,
      };
    } catch {
      return { pending: 0, sent: 0, failed: 0 };
    }
  },

  /**
   * Cihaz kaydet
   */
  async registerDevice(params: {
    deviceId: string;
    deviceName: string;
    platform: 'android' | 'ios';
  }): Promise<{ success: boolean; error?: string }> {
    await ensureTables();
    
    const fn = firmNr();
    const id = uuidv4();

    const row = {
      id,
      firm_nr: fn,
      device_id: params.deviceId,
      device_name: params.deviceName,
      platform: params.platform,
      is_active: true,
      last_seen_at: new Date().toISOString(),
    };

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        
        const existing = await postgrest.get<SmsGatewayDevice[]>(
          `/rex_${fn}_sms_gateway_devices`,
          { select: 'id', device_id: `eq.${params.deviceId}`, limit: 1 },
          { schema: 'public' }
        );

        if (existing.length > 0) {
          await postgrest.patch(
            `/rex_${fn}_sms_gateway_devices?device_id=eq.${encodeURIComponent(params.deviceId)}`,
            { 
              device_name: params.deviceName,
              is_active: true,
              last_seen_at: new Date().toISOString(),
            },
            { schema: 'public', prefer: 'return=minimal' }
          );
        } else {
          await postgrest.post(
            `/rex_${fn}_sms_gateway_devices`,
            [row],
            { schema: 'public', prefer: 'return=minimal' }
          );
        }
        return { success: true };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { success: false, error: msg };
      }
    }

    try {
      const t = devicesTable();
      await postgres.query(
        `INSERT INTO ${t} (id, firm_nr, device_id, device_name, platform, is_active, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, true, CURRENT_TIMESTAMP)
         ON CONFLICT (device_id) DO UPDATE SET
           device_name = EXCLUDED.device_name,
           is_active = true,
           last_seen_at = CURRENT_TIMESTAMP`,
        [id, fn, params.deviceId, params.deviceName, params.platform]
      );
      return { success: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { success: false, error: msg };
    }
  },

  /**
   * Kayıtlı cihazları listele
   */
  async listDevices(): Promise<SmsGatewayDevice[]> {
    const fn = firmNr();

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        const rows = await postgrest.get<SmsGatewayDevice[]>(
          `/rex_${fn}_sms_gateway_devices`,
          { select: '*', order: 'last_seen_at.desc', limit: 50 },
          { schema: 'public' }
        );
        return Array.isArray(rows) ? rows : [];
      } catch {
        return [];
      }
    }

    try {
      const t = devicesTable();
      const { rows } = await postgres.query(
        `SELECT * FROM ${t} WHERE firm_nr = $1 ORDER BY last_seen_at DESC LIMIT 50`,
        [fn]
      );
      return rows;
    } catch {
      return [];
    }
  },

  /**
   * Cihaz heartbeat güncelle
   */
  async updateDeviceHeartbeat(deviceId: string): Promise<void> {
    const fn = firmNr();

    if (shouldUseTenantPostgrestApi()) {
      try {
        const { postgrest } = await import('../api/postgrestClient');
        await postgrest.patch(
          `/rex_${fn}_sms_gateway_devices?device_id=eq.${encodeURIComponent(deviceId)}`,
          { last_seen_at: new Date().toISOString() },
          { schema: 'public', prefer: 'return=minimal' }
        );
      } catch {
        // Ignore
      }
      return;
    }

    try {
      const t = devicesTable();
      await postgres.query(
        `UPDATE ${t} SET last_seen_at = CURRENT_TIMESTAMP WHERE device_id = $1`,
        [deviceId]
      );
    } catch {
      // Ignore
    }
  },
};
