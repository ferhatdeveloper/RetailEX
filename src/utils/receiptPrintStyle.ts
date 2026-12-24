/**
 * 80 mm fiş dizaynı — kalınlık, punto, yazı tipi, kontur, logo ve bölüm görünürlüğü.
 * Ayar yoksa termalde okunur kalın varsayılan (800) kullanılır.
 */

export type ReceiptPrintFontFamily = 'courier' | 'arial' | 'tahoma';

export const RECEIPT_PRINT_FONT_FAMILIES: Record<ReceiptPrintFontFamily, string> = {
  courier: "'Courier New', Courier, monospace",
  arial: 'Arial, Helvetica, sans-serif',
  tahoma: 'Tahoma, Geneva, sans-serif',
};

export const RECEIPT_PRINT_FONT_FAMILY_OPTIONS: { value: ReceiptPrintFontFamily; label: string }[] = [
  { value: 'courier', label: 'Courier (termal)' },
  { value: 'arial', label: 'Arial' },
  { value: 'tahoma', label: 'Tahoma' },
];

export const RECEIPT_PRINT_FONT_WEIGHTS = [400, 500, 600, 700, 800, 900] as const;
export type ReceiptPrintFontWeight = (typeof RECEIPT_PRINT_FONT_WEIGHTS)[number];

export type ReceiptDesignSettings = {
  printFontWeight?: number;
  printEmphasisWeight?: number;
  printFontSizePx?: number;
  printFontFamily?: ReceiptPrintFontFamily;
  printLineHeight?: number;
  printTextStrokePx?: number;
  printLogoMaxPx?: number;
  printPaddingMm?: number;
  printColor?: string;
  printShowLogo?: boolean;
  printShowAddress?: boolean;
  printShowPhone?: boolean;
  printShowThanks?: boolean;
};

export type ReceiptPrintStyle = {
  fontWeight: ReceiptPrintFontWeight;
  emphasisWeight: ReceiptPrintFontWeight;
  fontSizePx: number;
  fontFamilyKey: ReceiptPrintFontFamily;
  fontFamily: string;
  lineHeight: number;
  textStrokePx: number;
  logoMaxPx: number;
  paddingMm: number;
  color: string;
  showLogo: boolean;
  showAddress: boolean;
  showPhone: boolean;
  showThanks: boolean;
};

export const DEFAULT_RECEIPT_PRINT_STYLE: ReceiptPrintStyle = {
  fontWeight: 800,
  emphasisWeight: 900,
  fontSizePx: 13,
  fontFamilyKey: 'courier',
  fontFamily: RECEIPT_PRINT_FONT_FAMILIES.courier,
  lineHeight: 1.2,
  textStrokePx: 0.3,
  logoMaxPx: 128,
  paddingMm: 2,
  color: '#000000',
  showLogo: true,
  showAddress: true,
  showPhone: true,
  showThanks: true,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function snapWeight(value: unknown, fallback: ReceiptPrintFontWeight): ReceiptPrintFontWeight {
  const n = Math.round(clampNumber(value, 400, 900, fallback) / 100) * 100;
  if ((RECEIPT_PRINT_FONT_WEIGHTS as readonly number[]).includes(n)) {
    return n as ReceiptPrintFontWeight;
  }
  return fallback;
}

function snapLineHeight(value: unknown, fallback: number): number {
  const n = clampNumber(value, 1, 1.6, fallback);
  return Math.round(n * 100) / 100;
}

function snapStroke(value: unknown, fallback: number): number {
  const n = clampNumber(value, 0, 0.6, fallback);
  return Math.round(n * 100) / 100;
}

function isFontFamily(value: unknown): value is ReceiptPrintFontFamily {
  return value === 'courier' || value === 'arial' || value === 'tahoma';
}

function normalizeHexColor(value: unknown, fallback: string): string {
  const raw = String(value ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    const r = raw[1];
    const g = raw[2];
    const b = raw[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  if (value === false) return false;
  if (value === true) return true;
  return fallback;
}

/** Fiş ayarı veya kısmi stil girdisinden güvenli yazdırma stili üretir. */
export function resolveReceiptPrintStyle(
  input?: ReceiptDesignSettings | ReceiptPrintStyle | null,
): ReceiptPrintStyle {
  const d = DEFAULT_RECEIPT_PRINT_STYLE;
  if (!input) return { ...d };

  const familyKey = isFontFamily((input as ReceiptDesignSettings).printFontFamily)
    ? (input as ReceiptDesignSettings).printFontFamily!
    : isFontFamily((input as ReceiptPrintStyle).fontFamilyKey)
      ? (input as ReceiptPrintStyle).fontFamilyKey
      : d.fontFamilyKey;

  return {
    fontWeight: snapWeight(
      (input as ReceiptDesignSettings).printFontWeight ?? (input as ReceiptPrintStyle).fontWeight,
      d.fontWeight,
    ),
    emphasisWeight: snapWeight(
      (input as ReceiptDesignSettings).printEmphasisWeight ??
        (input as ReceiptPrintStyle).emphasisWeight,
      d.emphasisWeight,
    ),
    fontSizePx: Math.round(
      clampNumber(
        (input as ReceiptDesignSettings).printFontSizePx ?? (input as ReceiptPrintStyle).fontSizePx,
        10,
        18,
        d.fontSizePx,
      ),
    ),
    fontFamilyKey: familyKey,
    fontFamily: RECEIPT_PRINT_FONT_FAMILIES[familyKey],
    lineHeight: snapLineHeight(
      (input as ReceiptDesignSettings).printLineHeight ?? (input as ReceiptPrintStyle).lineHeight,
      d.lineHeight,
    ),
    textStrokePx: snapStroke(
      (input as ReceiptDesignSettings).printTextStrokePx ?? (input as ReceiptPrintStyle).textStrokePx,
      d.textStrokePx,
    ),
    logoMaxPx: Math.round(
      clampNumber(
        (input as ReceiptDesignSettings).printLogoMaxPx ?? (input as ReceiptPrintStyle).logoMaxPx,
        48,
        160,
        d.logoMaxPx,
      ),
    ),
    paddingMm: Math.round(
      clampNumber(
        (input as ReceiptDesignSettings).printPaddingMm ?? (input as ReceiptPrintStyle).paddingMm,
        0,
        6,
        d.paddingMm,
      ),
    ),
    color: normalizeHexColor(
      (input as ReceiptDesignSettings).printColor ?? (input as ReceiptPrintStyle).color,
      d.color,
    ),
    showLogo: flag(
      (input as ReceiptDesignSettings).printShowLogo ?? (input as ReceiptPrintStyle).showLogo,
      d.showLogo,
    ),
    showAddress: flag(
      (input as ReceiptDesignSettings).printShowAddress ?? (input as ReceiptPrintStyle).showAddress,
      d.showAddress,
    ),
    showPhone: flag(
      (input as ReceiptDesignSettings).printShowPhone ?? (input as ReceiptPrintStyle).showPhone,
      d.showPhone,
    ),
    showThanks: flag(
      (input as ReceiptDesignSettings).printShowThanks ?? (input as ReceiptPrintStyle).showThanks,
      d.showThanks,
    ),
  };
}

export function receiptPrintStrokeCss(style: ReceiptPrintStyle): string {
  if (style.textStrokePx <= 0) return '';
  return `-webkit-text-stroke:${style.textStrokePx}px ${style.color};paint-order:stroke fill;`;
}
