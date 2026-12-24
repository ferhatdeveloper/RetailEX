import { describe, expect, it } from 'vitest';
import { buildReceipt80mmDocumentCss, buildReceipt80mmSlipCss } from '../../utils/receipt80mmDocumentCss';
import { DEFAULT_RECEIPT_PRINT_STYLE, resolveReceiptPrintStyle } from '../../utils/receiptPrintStyle';
import { templateFontWeightCss } from '../../core/types/templates';

describe('fiş yazdırma stili', () => {
  it('ayar yoksa termalde kalın varsayılan kullanır', () => {
    const style = resolveReceiptPrintStyle();
    expect(style.fontWeight).toBe(800);
    expect(style.emphasisWeight).toBe(900);
    expect(style.fontSizePx).toBe(13);
    expect(style.textStrokePx).toBe(0.3);
    expect(style.showLogo).toBe(true);
    expect(style.color).toBe('#000000');
  });

  it('kayıtlı dizaynı sınırlar içinde uygular', () => {
    const style = resolveReceiptPrintStyle({
      printFontWeight: 500,
      printEmphasisWeight: 700,
      printFontSizePx: 22,
      printFontFamily: 'arial',
      printLineHeight: 2,
      printTextStrokePx: 9,
      printLogoMaxPx: 20,
      printPaddingMm: 12,
      printColor: '#112233',
      printShowLogo: false,
      printShowThanks: false,
    });
    expect(style.fontWeight).toBe(500);
    expect(style.emphasisWeight).toBe(700);
    expect(style.fontSizePx).toBe(18);
    expect(style.fontFamilyKey).toBe('arial');
    expect(style.lineHeight).toBe(1.6);
    expect(style.textStrokePx).toBe(0.6);
    expect(style.logoMaxPx).toBe(48);
    expect(style.paddingMm).toBe(6);
    expect(style.color).toBe('#112233');
    expect(style.showLogo).toBe(false);
    expect(style.showThanks).toBe(false);
  });

  it('CSS kalınlık ve konturu ayardan üretir', () => {
    const css = `${buildReceipt80mmDocumentCss()}\n${buildReceipt80mmSlipCss()}`;
    expect(css).toContain(`font-weight: ${DEFAULT_RECEIPT_PRINT_STYLE.fontWeight}`);
    expect(css).toContain('-webkit-text-stroke:0.3px #000000');
    const custom = buildReceipt80mmSlipCss({ printFontWeight: 600, printTextStrokePx: 0 });
    expect(custom).toContain('font-weight: 600 !important');
    expect(custom).not.toContain('-webkit-text-stroke');
  });

  it('şablon kalınlığını CSS sayısına çevirir', () => {
    expect(templateFontWeightCss('bold')).toBe('700');
    expect(templateFontWeightCss('normal')).toBe('400');
    expect(templateFontWeightCss(800)).toBe('800');
  });
});
