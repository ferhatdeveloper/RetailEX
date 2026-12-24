/**
 * 80 mm termal fiş — Edge/Chrome headless `--print-to-pdf` + Sumatra.
 *
 * Sayfa genişliği 80 mm, yükseklik içeriğe göre. Kenar boşluğu yok;
 * gövde dolgusu yaklaşık 2 mm. Uzun boş fiş üreten min-height yok.
 *
 * Logo üst sınırı varsayılan: yaklaşık 32 mm (128 px). 36 mm'i geçmez.
 * Yazı varsayılanı kalın (800) + hafif kontur; termalde silik görünmez.
 */
import {
  DEFAULT_RECEIPT_PRINT_STYLE,
  receiptPrintStrokeCss,
  resolveReceiptPrintStyle,
  type ReceiptDesignSettings,
  type ReceiptPrintStyle,
} from './receiptPrintStyle';

export const RECEIPT_80MM_LOGO_MAX_PX = DEFAULT_RECEIPT_PRINT_STYLE.logoMaxPx;

export function buildReceipt80mmLogoImgInlineStyle(logoMaxPx = RECEIPT_80MM_LOGO_MAX_PX): string {
  const px = Math.round(logoMaxPx);
  return `display:block;margin-left:auto;margin-right:auto;float:none;max-height:${px}px;max-width:${px}px;width:auto;height:auto;object-fit:contain`;
}

/** Yazdırma HTML img style. Boşluksuz; RTL logoyu sola itmesin. */
export const RECEIPT_80MM_LOGO_IMG_INLINE_STYLE = buildReceipt80mmLogoImgInlineStyle();

export const RECEIPT_80MM_VIEWPORT_FOR_HEADLESS =
  '<meta name="viewport" content="width=302, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no">';

type StyleInput = ReceiptDesignSettings | ReceiptPrintStyle | null | undefined;

export function buildReceipt80mmDocumentCss(input?: StyleInput): string {
  const s = resolveReceiptPrintStyle(input);
  const stroke = receiptPrintStrokeCss(s);
  const firmSize = s.fontSizePx + 1;
  return `
  @page { size: 80mm auto; margin: 0; }
  @media print {
    @page { size: 80mm auto; margin: 0; }
    html, body {
      width: 80mm !important;
      max-width: 80mm !important;
      min-width: 0 !important;
      height: auto !important;
      min-height: 0 !important;
      margin: 0 auto !important;
      padding: ${s.paddingMm}mm !important;
      box-sizing: border-box !important;
      overflow: visible !important;
      color: ${s.color} !important;
      background: #fff !important;
      font-size: ${s.fontSizePx}px !important;
      font-weight: ${s.fontWeight} !important;
      line-height: ${s.lineHeight} !important;
      ${stroke}
    }
  }
  html, body {
    width: 80mm;
    max-width: 80mm;
    height: auto;
    min-height: 0;
    margin: 0 auto;
    padding: ${s.paddingMm}mm;
    box-sizing: border-box;
    color: ${s.color};
    background: #fff;
    font-family: ${s.fontFamily};
    font-size: ${s.fontSizePx}px;
    font-weight: ${s.fontWeight};
    line-height: ${s.lineHeight};
    -webkit-font-smoothing: none;
    -moz-osx-font-smoothing: grayscale;
    text-rendering: geometricPrecision;
    ${stroke}
  }
  .rx-firm-header,
  .rx-firm-logo {
    display: block;
    width: 100%;
    max-width: 100%;
    float: none;
    text-align: center;
  }
  .rx-firm-logo {
    direction: ltr;
  }
  .rx-firm-name {
    display: block;
    width: 100%;
    max-width: 100%;
    float: none;
    color: ${s.color};
    font-weight: ${s.emphasisWeight};
    font-size: ${firmSize}px;
    text-align: center;
    line-height: 1.15;
  }
  .rx-firm-logo img {
    display: block;
    margin-left: auto;
    margin-right: auto;
    float: none;
    max-height: ${s.logoMaxPx}px;
    max-width: ${s.logoMaxPx}px;
    width: auto;
    height: auto;
    object-fit: contain;
  }
`.trim();
}

/** Termal fiş gövdesi: dar, ortalı, satır tutarları sağa yaslı. Tailwind’siz yazdırmada da durur. */
export function buildReceipt80mmSlipCss(input?: StyleInput): string {
  const s = resolveReceiptPrintStyle(input);
  const stroke = receiptPrintStrokeCss(s);
  const firmSize = s.fontSizePx + 1;
  return `
  .rx-slip, .rx-slip .receipt-80mm, .rx-slip #receipt-content {
    width: 72mm !important;
    max-width: 72mm !important;
    margin-left: auto !important;
    margin-right: auto !important;
    height: auto !important;
    min-height: 0 !important;
    padding: 0 !important;
    box-sizing: border-box !important;
    page-break-after: avoid;
    break-after: avoid;
    transform: none !important;
    color: ${s.color} !important;
    font-size: ${s.fontSizePx}px !important;
    font-weight: ${s.fontWeight} !important;
    line-height: ${s.lineHeight} !important;
    font-family: ${s.fontFamily} !important;
    ${stroke}
  }
  .rx-slip, .rx-slip * {
    color: ${s.color} !important;
    font-size: ${s.fontSizePx}px !important;
    line-height: ${s.lineHeight} !important;
    font-weight: ${s.fontWeight} !important;
    ${stroke}
  }
  .rx-slip .rx-firm-name {
    font-size: ${firmSize}px !important;
    font-weight: ${s.emphasisWeight} !important;
    color: ${s.color} !important;
  }
  .rx-slip .rx-total,
  .rx-slip .rx-total *,
  .rx-slip [data-section="totals"],
  .rx-slip [data-section="totals"] *,
  .rx-slip [data-section="footer"],
  .rx-slip [data-section="footer"] * {
    font-weight: ${s.emphasisWeight} !important;
    color: ${s.color} !important;
  }
  .rx-slip .rx-firm-logo img {
    display: block !important;
    margin-left: auto !important;
    margin-right: auto !important;
    float: none !important;
    max-height: ${s.logoMaxPx}px !important;
    max-width: ${s.logoMaxPx}px !important;
    width: auto !important;
    height: auto !important;
  }
  .rx-slip > div {
    margin-top: 2px !important;
    margin-bottom: 2px !important;
  }
  .rx-slip [data-section="header"] {
    padding-bottom: 2px !important;
    margin-bottom: 2px !important;
  }
  .rx-slip [data-section="footer"] {
    margin-top: 2px !important;
    padding-top: 2px !important;
    font-weight: ${s.emphasisWeight} !important;
  }
  .rx-slip table {
    width: 100% !important;
    max-width: 100% !important;
    table-layout: fixed !important;
    border-collapse: collapse !important;
    margin-top: 0 !important;
    margin-bottom: 2px !important;
  }
  .rx-slip td, .rx-slip th {
    padding-top: 1px !important;
    padding-bottom: 1px !important;
  }
  .rx-slip [data-section="header"],
  .rx-slip [data-section="header"] div,
  .rx-slip [data-section="footer"],
  .rx-slip [data-section="footer"] * {
    text-align: center !important;
  }
  .rx-slip table th:first-child,
  .rx-slip table td:first-child {
    text-align: start !important;
  }
  .rx-slip table th:last-child,
  .rx-slip table td:last-child {
    text-align: end !important;
  }
  .rx-slip table th:nth-child(2):not(:last-child),
  .rx-slip table td:nth-child(2):not(:last-child) {
    text-align: center !important;
  }
  .rx-slip .flex { display: flex !important; }
  .rx-slip .rx-firm-header,
  .rx-slip .rx-firm-logo,
  .rx-slip .rx-firm-name,
  .rx-slip [data-section="header"] {
    display: block !important;
    width: 100% !important;
    max-width: 100% !important;
    float: none !important;
    text-align: center !important;
  }
  .rx-slip .rx-firm-logo {
    direction: ltr !important;
  }
  .rx-slip .rx-firm-logo img {
    display: block !important;
    margin-left: auto !important;
    margin-right: auto !important;
    float: none !important;
    max-height: ${s.logoMaxPx}px !important;
    max-width: ${s.logoMaxPx}px !important;
  }
  .rx-slip .justify-between { justify-content: space-between !important; }
  .text-center { text-align: center; }
  .text-right, .text-end { text-align: right; }
  .text-left, .text-start { text-align: left; }
  .w-full { width: 100%; }
  .table-fixed { table-layout: fixed; }
  .font-bold, .font-extrabold, .font-black, .font-semibold { font-weight: ${s.emphasisWeight}; }
`.trim();
}

export const RECEIPT_80MM_DOCUMENT_CSS = buildReceipt80mmDocumentCss();
export const RECEIPT_80MM_SLIP_CSS = buildReceipt80mmSlipCss();
