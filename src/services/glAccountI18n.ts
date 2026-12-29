/**
 * TDHP hesap adları — mizan / hesap planı / muavin dil seçimine göre.
 * Veritabanında seed adları Türkçe kalır; özel hesap adı olduğu gibi gösterilir.
 */

import type { Language } from '../locales/module-translations';

export type GlAccountLabel = Record<Language, string>;

export const GL_ACCOUNT_LABELS: Record<string, GlAccountLabel> = {
  '100': { tr: 'KASA', en: 'CASH', ar: 'الصندوق', ku: 'سندوق' },
  '101': { tr: 'ALINAN ÇEKLER', en: 'CHECKS RECEIVED', ar: 'شيكات برسم التحصيل', ku: 'چەکی وەرگیراو' },
  '102': { tr: 'BANKALAR', en: 'BANKS', ar: 'المصارف', ku: 'بانکەکان' },
  '108': { tr: 'KREDİ KARTI ALACAKLARI', en: 'CREDIT CARD RECEIVABLES', ar: 'ذمم بطاقات الائتمان', ku: 'قەرزی کارتی بانکی' },
  '120': { tr: 'ALICILAR (MÜŞTERİLER)', en: 'TRADE RECEIVABLES (CUSTOMERS)', ar: 'العملاء (المدينون)', ku: 'کڕیاران (قەرزداران)' },
  '121': { tr: 'VERİLEN ÇEK VE SENETLER', en: 'NOTES RECEIVABLE', ar: 'أوراق القبض', ku: 'چەک و سەنەدی وەرگیراو' },
  '136': { tr: 'PERSONEL BORÇLANMALARI (AVANSLAR)', en: 'STAFF ADVANCES', ar: 'سلف الموظفين', ku: 'پێشەکی کارمەندان' },
  '153': { tr: 'TİCARİ MALLAR', en: 'MERCHANDISE INVENTORY', ar: 'البضائع التجارية', ku: 'کاڵای بازرگانی' },
  '180': { tr: 'GELECEK AYLARA AİT GİDERLER', en: 'PREPAID EXPENSES', ar: 'مصروفات مدفوعة مقدماً', ku: 'خەرجی پێشوەختە' },
  '300': { tr: 'BANKA KREDİLERİ', en: 'BANK LOANS', ar: 'قروض مصرفية', ku: 'قەرزی بانکی' },
  '320': { tr: 'SATICILAR', en: 'TRADE PAYABLES (SUPPLIERS)', ar: 'الموردون', ku: 'دابینکەران' },
  '335': { tr: 'ORTAKLAR (ŞİRKET ORTAKLARI)', en: 'PARTNERS', ar: 'الشركاء', ku: 'هاوبەشەکان' },
  '335.10': { tr: 'Ana Ortak (Sermaye)', en: 'Main Partner (Capital)', ar: 'الشريك الرئيسي (رأس المال)', ku: 'هاوبەشی سەرەکی (سەرمایە)' },
  '335.20': { tr: 'Diğer Ortaklar', en: 'Other Partners', ar: 'شركاء آخرون', ku: 'هاوبەشانی تر' },
  '360': { tr: 'ÖDENECEK VERGİLER', en: 'TAXES PAYABLE', ar: 'ضرائب مستحقة', ku: 'باجی دراو' },
  '500': { tr: 'SERMAYE', en: 'CAPITAL', ar: 'رأس المال', ku: 'سەرمایە' },
  '570': { tr: 'GEÇMİŞ YIL KARLARI', en: 'RETAINED EARNINGS', ar: 'أرباح سنوات سابقة', ku: 'قازانجی ساڵانی پێشوو' },
  '580': { tr: 'GEÇMİŞ YIL ZARARLARI', en: 'ACCUMULATED LOSSES', ar: 'خسائر سنوات سابقة', ku: 'زیانی ساڵانی پێشوو' },
  '590': { tr: 'DÖNEM NET KARI', en: 'NET PROFIT FOR THE PERIOD', ar: 'صافي ربح الفترة', ku: 'قازانجی خاوێنی ماوە' },
  '591': { tr: 'DÖNEM NET ZARARI', en: 'NET LOSS FOR THE PERIOD', ar: 'صافي خسارة الفترة', ku: 'زیانی خاوێنی ماوە' },
  '600': { tr: 'YURTİÇİ SATIŞLAR', en: 'DOMESTIC SALES', ar: 'المبيعات المحلية', ku: 'فرۆشتنی ناوخۆیی' },
  '601': { tr: 'YURTDIŞI SATIŞLAR', en: 'EXPORT SALES', ar: 'المبيعات الخارجية', ku: 'فرۆشتنی دەرەکی' },
  '602': { tr: 'HİZMET GELİRLERİ', en: 'SERVICE REVENUE', ar: 'إيرادات الخدمات', ku: 'داهاتی خزمەتگوزاری' },
  '610': { tr: 'SATIŞ İSKONTOLARI (-)', en: 'SALES DISCOUNTS (-)', ar: 'خصومات المبيعات (-)', ku: 'داشکاندنی فرۆشتن (-)' },
  '611': { tr: 'SATIŞ İADELERİ (-)', en: 'SALES RETURNS (-)', ar: 'مردودات المبيعات (-)', ku: 'گەڕانەوەی فرۆشتن (-)' },
  '640': { tr: 'FAİZ GELİRLERİ', en: 'INTEREST INCOME', ar: 'إيرادات الفوائد', ku: 'داهاتی سوو' },
  '642': { tr: 'KUR FARKI GELİRLERİ', en: 'FX GAINS', ar: 'أرباح فروقات العملة', ku: 'قازانجی جیاوازی دراو' },
  '710': { tr: 'TİCARİ MALLAR ALIŞ BEDELİ', en: 'COST OF GOODS PURCHASED', ar: 'تكلفة البضاعة المشتراة', ku: 'تێچووی کڕینی کاڵا' },
  '720': { tr: 'ALIŞ İSKONTOLARI (-)', en: 'PURCHASE DISCOUNTS (-)', ar: 'خصومات المشتريات (-)', ku: 'داشکاندنی کڕین (-)' },
  '730': { tr: 'GENEL YÖNETİM GİDERLERİ', en: 'GENERAL ADMIN EXPENSES', ar: 'مصروفات إدارية عامة', ku: 'خەرجی کارگێڕی گشتی' },
  '740': { tr: 'PAZARLAMA GİDERLERİ', en: 'MARKETING EXPENSES', ar: 'مصروفات التسويق', ku: 'خەرجی بازاڕکردن' },
  '750': { tr: 'PERSONEL GİDERLERİ', en: 'PERSONNEL EXPENSES', ar: 'مصروفات الموظفين', ku: 'خەرجی کارمەندان' },
  '760': { tr: 'KİRA GİDERLERİ', en: 'RENT EXPENSES', ar: 'مصروفات الإيجار', ku: 'خەرجی کرێ' },
  '770': { tr: 'ELEKTRİK SU GAZ GİDERLERİ', en: 'UTILITIES EXPENSES', ar: 'مصروفات الكهرباء والماء', ku: 'خەرجی کارەبا و ئاو' },
  '780': { tr: 'FAİZ GİDERLERİ', en: 'INTEREST EXPENSES', ar: 'مصروفات الفوائد', ku: 'خەرجی سوو' },
  '781': { tr: 'KUR FARKI GİDERLERİ', en: 'FX LOSSES', ar: 'خسائر فروقات العملة', ku: 'زیانی جیاوازی دراو' },
};

export function readAppLanguage(): Language {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('retailos_language') : null;
    if (saved === 'tr' || saved === 'en' || saved === 'ar' || saved === 'ku') return saved;
  } catch {
    /* ignore */
  }
  return 'tr';
}

function normalizeName(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('tr-TR');
}

function isSeedName(code: string, dbName: string): boolean {
  const labels = GL_ACCOUNT_LABELS[code];
  if (!labels) return false;
  const needle = normalizeName(dbName);
  if (!needle) return true;
  return (Object.values(labels) as string[]).some((label) => normalizeName(label) === needle);
}

/** Seed hesapsa seçili dildeki adı, özel hesapsa kayıtlı adı döner. */
export function translateGlAccountName(
  code: string,
  dbName: string | null | undefined,
  lang: Language = readAppLanguage(),
): string {
  const raw = String(dbName ?? '').trim();
  const labels = GL_ACCOUNT_LABELS[String(code || '').trim()];
  if (!labels) return raw;
  if (!isSeedName(String(code || '').trim(), raw)) return raw || labels[lang] || labels.tr;
  return labels[lang] || labels.tr;
}

export function seedGlAccountNameTr(code: string): string {
  return GL_ACCOUNT_LABELS[code]?.tr || code;
}
