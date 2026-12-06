/**
 * httpSMS API — Android telefonu SMS gateway olarak kullanır.
 * Doküman: https://docs.httpsms.com
 * Varsayılan: https://api.httpsms.com
 */

import { normalizePhoneDigits } from './messagingCountryCodes';

export interface HttpSmsConfig {
  apiKey?: string | null;
  /** Gönderen numara (E.164, örn. +905551234567) — Android app’teki SIM */
  from?: string | null;
  /** Self-host için; boşsa cloud API */
  baseUrl?: string | null;
}

const DEFAULT_BASE = 'https://api.httpsms.com';

function toE164(raw: string): string | null {
  const digits = normalizePhoneDigits(raw);
  if (!digits || digits.length < 10) return null;
  return `+${digits}`;
}

export class HttpSmsService {
  private config: HttpSmsConfig;

  constructor(config: HttpSmsConfig) {
    this.config = config;
  }

  private resolveBase(): string {
    const u = (this.config.baseUrl || '').trim().replace(/\/+$/, '');
    return u || DEFAULT_BASE;
  }

  async sendSms(to: string, content: string): Promise<{ success: boolean; data?: unknown; error?: string }> {
    try {
      const apiKey = (this.config.apiKey || '').trim();
      if (!apiKey) return { success: false, error: 'httpSMS API anahtarı ayarlı değil.' };

      const from = toE164(this.config.from || '');
      if (!from) {
        return { success: false, error: 'httpSMS gönderen numara (from) geçersiz; E.164 girin (örn. +90555…).' };
      }

      const toAddr = toE164(to);
      if (!toAddr) {
        return { success: false, error: 'Geçersiz alıcı telefon: en az 10 hane gerekir.' };
      }

      const text = String(content || '').trim();
      if (!text) return { success: false, error: 'SMS metni boş.' };

      const url = `${this.resolveBase()}/v1/messages/send`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: text,
          from,
          to: toAddr,
        }),
        signal: AbortSignal.timeout(30_000),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg =
          (data as { message?: string })?.message ||
          (data as { error?: string })?.error ||
          `HTTP ${response.status}`;
        return { success: false, error: msg, data };
      }
      return { success: true, data };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      return { success: false, error: msg };
    }
  }
}
