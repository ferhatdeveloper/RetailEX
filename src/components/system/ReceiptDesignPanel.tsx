import {
  DEFAULT_RECEIPT_PRINT_STYLE,
  RECEIPT_PRINT_FONT_FAMILY_OPTIONS,
  RECEIPT_PRINT_FONT_WEIGHTS,
  resolveReceiptPrintStyle,
  type ReceiptDesignSettings,
  type ReceiptPrintFontFamily,
  type ReceiptPrintStyle,
} from '../../utils/receiptPrintStyle';

export type ReceiptDesignForm = {
  printFontWeight: number;
  printEmphasisWeight: number;
  printFontSizePx: number;
  printFontFamily: ReceiptPrintFontFamily;
  printLineHeight: number;
  printTextStrokePx: number;
  printLogoMaxPx: number;
  printPaddingMm: number;
  printColor: string;
  printShowLogo: boolean;
  printShowAddress: boolean;
  printShowPhone: boolean;
  printShowThanks: boolean;
};

export function receiptDesignFormFromSettings(
  data?: ReceiptDesignSettings | ReceiptPrintStyle | null,
): ReceiptDesignForm {
  const s = resolveReceiptPrintStyle(data);
  return {
    printFontWeight: s.fontWeight,
    printEmphasisWeight: s.emphasisWeight,
    printFontSizePx: s.fontSizePx,
    printFontFamily: s.fontFamilyKey,
    printLineHeight: s.lineHeight,
    printTextStrokePx: s.textStrokePx,
    printLogoMaxPx: s.logoMaxPx,
    printPaddingMm: s.paddingMm,
    printColor: s.color,
    printShowLogo: s.showLogo,
    printShowAddress: s.showAddress,
    printShowPhone: s.showPhone,
    printShowThanks: s.showThanks,
  };
}

export function receiptDesignPayloadFromForm(form: ReceiptDesignForm): ReceiptDesignSettings {
  return {
    printFontWeight: form.printFontWeight,
    printEmphasisWeight: form.printEmphasisWeight,
    printFontSizePx: form.printFontSizePx,
    printFontFamily: form.printFontFamily,
    printLineHeight: form.printLineHeight,
    printTextStrokePx: form.printTextStrokePx,
    printLogoMaxPx: form.printLogoMaxPx,
    printPaddingMm: form.printPaddingMm,
    printColor: form.printColor,
    printShowLogo: form.printShowLogo,
    printShowAddress: form.printShowAddress,
    printShowPhone: form.printShowPhone,
    printShowThanks: form.printShowThanks,
  };
}

type Props = {
  value: ReceiptDesignForm;
  onChange: (next: ReceiptDesignForm) => void;
  companyName?: string;
  logoDataUrl?: string;
  companyAddress?: string;
  companyPhone?: string;
};

const WEIGHT_LABELS: Record<number, string> = {
  400: 'Normal',
  500: 'Orta',
  600: 'Yarı kalın',
  700: 'Kalın',
  800: 'Çok kalın',
  900: 'Siyah',
};

export function ReceiptDesignPanel({
  value,
  onChange,
  companyName,
  logoDataUrl,
  companyAddress,
  companyPhone,
}: Props) {
  const style = resolveReceiptPrintStyle(value);
  const set = <K extends keyof ReceiptDesignForm>(key: K, next: ReceiptDesignForm[K]) =>
    onChange({ ...value, [key]: next });

  return (
    <div className="rounded-lg border border-amber-100 bg-amber-50/40 p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-gray-900">Fiş dizaynı</h4>
          <p className="text-xs text-gray-600 mt-1">
            80 mm termal fişte yazı kalınlığı, punto, kontur, logo ve bölümler. Varsayılan kalın baskıdır; termalde soluk çıkmasın.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange(receiptDesignFormFromSettings(DEFAULT_RECEIPT_PRINT_STYLE))}
          className="shrink-0 text-xs text-amber-800 hover:underline"
        >
          Varsayılana dön
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-3">
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Yazı kalınlığı</span>
            <select
              value={value.printFontWeight}
              onChange={(e) => set('printFontWeight', Number(e.target.value))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm"
            >
              {RECEIPT_PRINT_FONT_WEIGHTS.map((w) => (
                <option key={w} value={w}>
                  {w} — {WEIGHT_LABELS[w]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Vurgu kalınlığı (firma, toplam)</span>
            <select
              value={value.printEmphasisWeight}
              onChange={(e) => set('printEmphasisWeight', Number(e.target.value))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm"
            >
              {RECEIPT_PRINT_FONT_WEIGHTS.map((w) => (
                <option key={w} value={w}>
                  {w} — {WEIGHT_LABELS[w]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Punto (px)</span>
              <input
                type="number"
                min={10}
                max={18}
                value={value.printFontSizePx}
                onChange={(e) => set('printFontSizePx', Number(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Satır aralığı</span>
              <input
                type="number"
                min={1}
                max={1.6}
                step={0.05}
                value={value.printLineHeight}
                onChange={(e) => set('printLineHeight', Number(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-xs font-medium text-gray-700 mb-1">Yazı tipi</span>
            <select
              value={value.printFontFamily}
              onChange={(e) => set('printFontFamily', e.target.value as ReceiptPrintFontFamily)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm"
            >
              {RECEIPT_PRINT_FONT_FAMILY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Yazı konturu (px)</span>
              <input
                type="number"
                min={0}
                max={0.6}
                step={0.05}
                value={value.printTextStrokePx}
                onChange={(e) => set('printTextStrokePx', Number(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Metin rengi</span>
              <input
                type="color"
                value={value.printColor}
                onChange={(e) => set('printColor', e.target.value)}
                className="w-full h-10 px-1 py-1 border border-gray-300 rounded-lg bg-white"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Logo boyutu (px)</span>
              <input
                type="number"
                min={48}
                max={160}
                value={value.printLogoMaxPx}
                onChange={(e) => set('printLogoMaxPx', Number(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-gray-700 mb-1">Kenar boşluğu (mm)</span>
              <input
                type="number"
                min={0}
                max={6}
                step={0.5}
                value={value.printPaddingMm}
                onChange={(e) => set('printPaddingMm', Number(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm">
            {(
              [
                ['printShowLogo', 'Logo göster'],
                ['printShowAddress', 'Adres göster'],
                ['printShowPhone', 'Telefon göster'],
                ['printShowThanks', 'Teşekkür satırı'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={value[key]}
                  onChange={(e) => set(key, e.target.checked)}
                  className="rounded"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex justify-center">
          <div
            className="bg-white border border-gray-300 shadow-sm w-[72mm] max-w-full"
            style={{
              padding: `${style.paddingMm}mm`,
              color: style.color,
              fontFamily: style.fontFamily,
              fontSize: style.fontSizePx,
              fontWeight: style.fontWeight,
              lineHeight: style.lineHeight,
              WebkitTextStroke: style.textStrokePx > 0 ? `${style.textStrokePx}px ${style.color}` : undefined,
            }}
          >
            {style.showLogo && logoDataUrl ? (
              <img
                src={logoDataUrl}
                alt=""
                className="mx-auto mb-1 object-contain"
                style={{ maxHeight: style.logoMaxPx, maxWidth: style.logoMaxPx }}
              />
            ) : null}
            <div
              className="text-center"
              style={{ fontWeight: style.emphasisWeight, fontSize: style.fontSizePx + 1 }}
            >
              {companyName?.trim() || 'Firma adı'}
            </div>
            {style.showAddress && companyAddress?.trim() ? (
              <div className="text-center">{companyAddress}</div>
            ) : null}
            {style.showPhone && companyPhone?.trim() ? (
              <div className="text-center">{companyPhone}</div>
            ) : null}
            <div className="border-t border-black my-1" />
            <div className="flex justify-between">
              <span>Fatura No</span>
              <span>BEA-2026-00034</span>
            </div>
            <div className="flex justify-between">
              <span>Tarih</span>
              <span>21.12.2026</span>
            </div>
            <div className="border-t border-dashed border-black my-1" />
            <div className="flex justify-between">
              <span>Hizmet</span>
              <span>40.000 IQD</span>
            </div>
            <div className="flex justify-between" style={{ fontWeight: style.emphasisWeight }}>
              <span>Toplam</span>
              <span>45.000 IQD</span>
            </div>
            {style.showThanks ? (
              <div className="text-center mt-2" style={{ fontWeight: style.emphasisWeight }}>
                *** Teşekkür ederiz ***
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
