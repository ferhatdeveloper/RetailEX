import { describe, expect, it } from 'vitest';
import { moduleTranslations } from '../../locales/module-translations';
import {
  FIRM_LICENSE_COUNTDOWN_WINDOW_DAYS,
  fillLicenseCountdownTemplate,
  formatLicenseExpiryDisplay,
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
    expect(remainingCalendarDays('2026-12-31', '2026-12-27')).toBe(4);
    expect(remainingCalendarDays('2026-12-31', '2026-12-30')).toBe(1);
    expect(remainingCalendarDays('2026-12-31', '2026-12-31')).toBe(0);
    expect(remainingCalendarDays('2026-12-31', '2027-01-01')).toBe(-1);
  });

  it('bitiş tarihini GG.AA.YYYY gösterir', () => {
    expect(formatLicenseExpiryDisplay('2026-12-31')).toBe('31.12.2026');
    expect(formatLicenseExpiryDisplay('2026-12-31T00:00:00.000Z')).toBe('31.12.2026');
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
    expect(resolveFirmLicenseCountdown('2026-12-31', noon('2026-12-27'))).toMatchObject({
      kind: 'countdown',
      remainingDays: 4,
      expiryDateKey: '2026-12-31',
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
    for (const key of keys) {
      const row = moduleTranslations[key];
      for (const lang of langs) {
        expect(row[lang], `${key}.${lang}`).toContain('{d}');
      }
    }
  });

  it('27.12.2026 için 4 gün ve 31.12.2026 tarihini dört dilde yazar', () => {
    const remaining = remainingCalendarDays('2026-12-31', '2026-12-27');
    expect(remaining).toBe(4);
    const dateDisplay = formatLicenseExpiryDisplay('2026-12-31');
    expect(dateDisplay).toBe('31.12.2026');
    const expected: Record<(typeof langs)[number], string> = {
      tr: 'Lisans sürenizin bitmesine 4 gün kaldı — bitiş tarihi: 31.12.2026',
      en: '4 days left until the license expires — end date: 31.12.2026',
      ar: 'متبقٍ 4 يوماً على انتهاء الترخيص — تاريخ الانتهاء: 31.12.2026',
      ku: '4 ڕۆژ ماوە بۆ بەسەرچوونی مۆڵەت — بەرواری کۆتایی: 31.12.2026',
    };
    for (const lang of langs) {
      const text = fillLicenseCountdownTemplate(
        moduleTranslations.firmLicenseCountdownDays[lang],
        remaining ?? 0,
        dateDisplay,
      );
      expect(text).toBe(expected[lang]);
    }
  });
});
