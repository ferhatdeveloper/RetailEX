import { describe, expect, it } from 'vitest';
import { moduleTranslations } from '../../locales/module-translations';
import {
  FIRM_LICENSE_COUNTDOWN_WINDOW_DAYS,
  parseLicenseExpiryDateKey,
  remainingCalendarDays,
  resolveFirmLicenseCountdown,
} from '../../utils/firmLicenseCountdown';

describe('firmLicenseCountdown', () => {
  it('DATE ve TIMESTAMPTZ değerinden YYYY-MM-DD çıkarır', () => {
    expect(parseLicenseExpiryDateKey('2026-12-31')).toBe('2026-12-31');
    expect(parseLicenseExpiryDateKey('2026-12-31T00:00:00.000Z')).toBe('2026-12-31');
    expect(parseLicenseExpiryDateKey('')).toBeNull();
    expect(parseLicenseExpiryDateKey(null)).toBeNull();
  });

  it('kalan günü takvim farkı olarak hesaplar', () => {
    expect(remainingCalendarDays('2026-12-31', '2026-12-16')).toBe(15);
    expect(remainingCalendarDays('2026-12-31', '2026-12-30')).toBe(1);
    expect(remainingCalendarDays('2026-12-31', '2026-12-31')).toBe(0);
    expect(remainingCalendarDays('2026-12-31', '2027-01-01')).toBe(-1);
  });

  it('15 günlük pencerede geri sayım gösterir, dışında gizler', () => {
    const noon = (ymd: string) => {
      const [y, m, d] = ymd.split('-').map(Number);
      return new Date(y, m - 1, d, 12, 0, 0, 0);
    };
    expect(resolveFirmLicenseCountdown('2026-12-31', noon('2026-12-15')).kind).toBe('hidden');
    expect(resolveFirmLicenseCountdown('2026-12-31', noon('2026-12-16'))).toMatchObject({
      kind: 'countdown',
      remainingDays: 15,
    });
    expect(resolveFirmLicenseCountdown('2026-12-31', noon('2026-12-30'))).toMatchObject({
      kind: 'countdown',
      remainingDays: 1,
    });
    expect(resolveFirmLicenseCountdown('2026-12-31', noon('2026-12-31'))).toMatchObject({
      kind: 'countdown',
      remainingDays: 0,
    });
    expect(FIRM_LICENSE_COUNTDOWN_WINDOW_DAYS).toBe(15);
  });

  it('süresi dolmuşsa negatif gün yerine expired döner', () => {
    const now = new Date(2027, 0, 2, 12, 0, 0, 0);
    expect(resolveFirmLicenseCountdown('2026-12-31', now)).toMatchObject({
      kind: 'expired',
      remainingDays: -2,
    });
  });

  it('lisans tarihi yoksa bandı gizler', () => {
    expect(resolveFirmLicenseCountdown(undefined).kind).toBe('hidden');
  });
});

describe('firmLicenseCountdown translations', () => {
  const keys = [
    'firmLicenseCountdownDays',
    'firmLicenseCountdownOneDay',
    'firmLicenseCountdownToday',
    'firmLicenseCountdownExpired',
    'firmLicenseCountdownAria',
  ] as const;
  const langs = ['tr', 'en', 'ar', 'ku'] as const;

  it('tr/en/ar/ku çevirileri dolu ve anahtar adı değildir', () => {
    for (const key of keys) {
      const row = moduleTranslations[key];
      expect(row, key).toBeTruthy();
      for (const lang of langs) {
        const value = row[lang];
        expect(value, `${key}.${lang}`).toBeTruthy();
        expect(value).not.toBe(key);
      }
    }
    expect(moduleTranslations.firmLicenseCountdownDays.tr).toMatch(/gün/);
    expect(moduleTranslations.firmLicenseCountdownDays.en.toLowerCase()).toMatch(/day/);
    expect(moduleTranslations.firmLicenseCountdownDays.ar).not.toBe(
      moduleTranslations.firmLicenseCountdownDays.tr,
    );
    expect(moduleTranslations.firmLicenseCountdownDays.ku).not.toBe(
      moduleTranslations.firmLicenseCountdownDays.tr,
    );
  });
});
