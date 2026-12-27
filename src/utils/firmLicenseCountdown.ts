/**
 * Merkez tenant_registry.license_expiry için takvim günü geri sayımı.
 * Kalan gün: bitiş günü dahil 0…15 pencerede uyarı; negatif değer süresi dolmuş kabul edilir.
 */

export const FIRM_LICENSE_COUNTDOWN_WINDOW_DAYS = 15;

export type FirmLicenseCountdownKind = 'hidden' | 'countdown' | 'expired';

export interface FirmLicenseCountdownState {
  kind: FirmLicenseCountdownKind;
  /** Takvim günü farkı: 0 = bitiş günü, negatif = süresi dolmuş. Yoksa null. */
  remainingDays: number | null;
  expiryDateKey: string | null;
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** license_expiry (DATE veya TIMESTAMPTZ) içinden YYYY-MM-DD çıkarır. */
export function parseLicenseExpiryDateKey(raw: unknown): string | null {
  if (raw == null) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const prefix = text.slice(0, 10);
  if (DATE_KEY_RE.test(prefix)) return prefix;
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function utcDayMs(dateKey: string): number | null {
  const m = DATE_KEY_RE.exec(dateKey);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Bitiş günü − bugün (yerel takvim anahtarları, YYYY-MM-DD). */
export function remainingCalendarDays(expiryDateKey: string, todayDateKey: string): number | null {
  const expiryMs = utcDayMs(expiryDateKey);
  const todayMs = utcDayMs(todayDateKey);
  if (expiryMs == null || todayMs == null) return null;
  return Math.round((expiryMs - todayMs) / 86_400_000);
}

export function localTodayDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** YYYY-MM-DD → GG.AA.YYYY (ör. 2026-12-31 → 31.12.2026). */
export function formatLicenseExpiryDisplay(dateKey: string | null | undefined): string {
  const key = parseLicenseExpiryDateKey(dateKey);
  if (!key) return '';
  const m = DATE_KEY_RE.exec(key);
  if (!m) return '';
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function fillLicenseCountdownTemplate(
  template: string,
  days: number,
  dateDisplay: string,
): string {
  return String(template || '')
    .replace(/\{n\}/g, String(days))
    .replace(/\{d\}/g, dateDisplay);
}

export function resolveFirmLicenseCountdown(
  expiryRaw: unknown,
  now: Date = new Date(),
): FirmLicenseCountdownState {
  const expiryDateKey = parseLicenseExpiryDateKey(expiryRaw);
  if (!expiryDateKey) {
    return { kind: 'hidden', remainingDays: null, expiryDateKey: null };
  }
  const remainingDays = remainingCalendarDays(expiryDateKey, localTodayDateKey(now));
  if (remainingDays == null) {
    return { kind: 'hidden', remainingDays: null, expiryDateKey };
  }
  if (remainingDays < 0) {
    return { kind: 'expired', remainingDays, expiryDateKey };
  }
  if (remainingDays <= FIRM_LICENSE_COUNTDOWN_WINDOW_DAYS) {
    return { kind: 'countdown', remainingDays, expiryDateKey };
  }
  return { kind: 'hidden', remainingDays, expiryDateKey };
}
