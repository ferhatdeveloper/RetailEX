import type { Invoice } from '../core/types';
import { templateFontWeightCss, type Template, type TemplateElement, type TemplateUsageScope } from '../core/types/templates';
import type { ReportComponent, ReportTemplate } from '../components/reports/designerUtils';
import { formatNumber } from '../utils/formatNumber';
import { formatDateTimeShort, formatShortDate, formatTimeShort } from '../utils/dateLocale';
import { flattenDbRecord, mergeTemplateContexts } from './templateRecordContext';
import { birthDatePrintParts } from '../utils/partialDateInput';
import { beautyGenderLabelEn } from '../utils/beautyGenderLabel';
import {
  buildInvoicePrintLabelContext,
  getAppLanguage,
  localizePaymentMethodForPrint,
  localizeUnitForPrint,
} from '../utils/invoicePrintI18n';
import { translate } from '../locales/module-translations';

const TEMPLATE_TOKEN_REGEX = /\{\{\s*([^}]+)\s*\}\}/g;

function extractToken(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/[{}]/g, '').trim();
}

function toPathValue(path: string, data: Record<string, unknown>): unknown {
  if (!path) return '';
  const parts = path.split('.');
  let current: unknown = data;
  for (const part of parts) {
    if (current == null) return '';
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function normalizeValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'number') return formatNumber(value, 2, true);
  if (typeof value === 'boolean') return value ? 'Evet' : 'Hayır';
  if (value instanceof Date) return value.toLocaleString('tr-TR');
  return String(value);
}

export function interpolateTemplateText(text: string, data: Record<string, unknown>): string {
  if (!text) return '';
  return text.replace(TEMPLATE_TOKEN_REGEX, (_full, token: string) => {
    const key = String(token || '').trim();
    if (!key) return '';
    const direct = data[key];
    if (direct != null) return normalizeValue(direct);
    const pathValue = toPathValue(key, data);
    if (pathValue != null && pathValue !== '') return normalizeValue(pathValue);
    const invoice = (data.invoice as Record<string, unknown>) || {};
    const invoiceDirect = invoice[key];
    if (invoiceDirect != null) return normalizeValue(invoiceDirect);
    return '';
  });
}

function elementToReportComponent(element: TemplateElement): ReportComponent {
  if (element.type === 'box') {
    return {
      id: element.id,
      type: 'rect',
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      content: '',
      style: {
        border: `${Math.max(1, element.borderWidth ?? 1)}px solid ${element.borderColor || '#111827'}`,
        background: element.backgroundColor || 'transparent',
      },
    };
  }

  if (element.type === 'table') {
    const columns = (element.columns?.length ? element.columns : ['Ürün', 'Miktar', 'Birim', 'Toplam']).map((col) => ({
      header: col,
      field: (() => {
        const norm = col.toLocaleLowerCase('tr-TR');
        if (norm.includes('giriş miktar') || norm.includes('giris miktar')) return 'inQty';
        if (norm.includes('giriş tutar') || norm.includes('giris tutar')) return 'inAmt';
        if (
          norm.includes('alış birim') ||
          norm.includes('alis birim') ||
          norm.includes('purchase unit')
        ) {
          return 'purchaseUnitPrice';
        }
        if (norm.includes('çıkış miktar') || norm.includes('cikis miktar') || norm.includes('çıkis miktar')) return 'outQty';
        if (norm.includes('çıkış tutar') || norm.includes('cikis tutar') || norm.includes('çıkis tutar')) return 'outAmt';
        if (
          norm.includes('satış birim') ||
          norm.includes('satis birim') ||
          norm.includes('sales unit')
        ) {
          return 'salesUnitPrice';
        }
        if (norm.includes('kümülatif') || norm.includes('kumulatif') || norm.includes('bakiye')) return 'runningBalance';
        if (norm.includes('fiş tipi') || norm.includes('fis tipi') || norm.includes('fiche type')) return 'typeLabel';
        if (norm.includes('fiş no') || norm.includes('fis no') || norm.includes('fiche no')) return 'documentNo';
        if (norm.includes('açıklama') || norm.includes('aciklama')) return 'description';
        if (norm === 'tarih' || norm === 'date') return 'dateLabel';
        if (norm.includes('ürün') || norm.includes('malzeme')) return 'productName';
        if (norm.includes('miktar') || norm.includes('adet')) return 'quantity';
        if (norm.includes('birim') || norm.includes('fiyat')) return 'unitPrice';
        if (norm.includes('toplam') || norm.includes('tutar')) return 'total';
        return col;
      })(),
      width: Math.floor(100 / Math.max(1, (element.columns?.length || 4))),
    }));
    return {
      id: element.id,
      type: 'table',
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      columns,
      content: element.content ?? '',
      style: {
        fontSize: `${element.fontSize ?? 10}px`,
      },
    };
  }

  if (element.type === 'line') {
    return {
      id: element.id,
      type: 'line',
      x: element.x,
      y: element.y,
      width: element.width,
      height: Math.max(0.2, element.height || 0.5),
      content: '',
      style: {
        borderTop: `${Math.max(1, element.borderWidth ?? 1)}px solid ${element.borderColor || element.color || '#111827'}`,
      },
    };
  }

  if (element.type === 'barcode') {
    return {
      id: element.id,
      type: 'barcode',
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      binding: extractToken(element.field || element.content) || 'barcode',
      content: element.content ?? '',
      style: {
        color: element.color || '#111827',
      },
    };
  }

  return {
    id: element.id,
    type: 'text',
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
    content: element.content ?? '',
    binding: extractToken(element.field),
    style: {
      fontSize: `${element.fontSize ?? 11}px`,
      fontWeight: templateFontWeightCss(element.fontWeight),
      fontStyle: element.fontStyle ?? 'normal',
      fontFamily: element.fontFamily || undefined,
      textAlign: element.textAlign ?? 'left',
      color: element.color || '#000000',
      background: element.backgroundColor || 'transparent',
    },
  };
}

function defaultTemplateFontWeight(template: Template): Template['defaultFontWeight'] {
  if (template.defaultFontWeight != null) return template.defaultFontWeight;
  if (template.format === '80mm' || template.format === '58mm') return 800;
  return 'bold';
}

export function convertTemplateToReportTemplate(template: Template): ReportTemplate {
  const fallbackWeight = defaultTemplateFontWeight(template);
  return {
    name: template.name,
    category: template.type === 'label' ? 'etiket' : 'fatura',
    pageSize: { width: template.width, height: template.height },
    components: template.elements.map((element) => {
      const component = elementToReportComponent(element);
      if (component.type === 'text' && element.fontWeight == null) {
        return {
          ...component,
          style: { ...component.style, fontWeight: templateFontWeightCss(fallbackWeight) },
        };
      }
      return component;
    }),
  };
}

export function invoiceScopeFromTrcode(trcode?: number | null): TemplateUsageScope {
  const code = Number(trcode || 0);
  if ([7, 8].includes(code)) return 'invoice_sales';
  if ([1, 26].includes(code)) return 'invoice_purchase';
  if ([3, 6].includes(code)) return 'invoice_return';
  if ([10, 11, 12, 13].includes(code)) return 'invoice_waybill';
  if ([4, 9].includes(code)) return 'invoice_service';
  if ([20, 21].includes(code)) return 'invoice_order';
  if ([30, 31].includes(code)) return 'invoice_quote';
  return 'invoice_sales';
}

function parseDateParts(value: unknown): { date: string; time: string } {
  const raw = value ? String(value).trim() : '';
  if (!raw || raw === 'Invalid Date') return { date: '', time: '' };
  const lang = getAppLanguage();
  const localeCode = translate('localeCode', lang);
  const date = formatShortDate(raw, localeCode, { fallback: '' });
  if (!date) {
    // Son çare: ham YYYY-MM-DD dilimi
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return { date: raw.slice(0, 10), time: '' };
    return { date: '', time: '' };
  }
  const full = formatDateTimeShort(raw, localeCode, { fallback: date });
  const time =
    full.startsWith(date) && full.length > date.length
      ? full.slice(date.length).trim()
      : formatTimeShort(raw, localeCode, { fallback: '' });
  return { date, time };
}

export function buildInvoicePrintContext(invoice: Invoice): Record<string, unknown> {
  const lang = getAppLanguage();
  const invoiceRecord = invoice as unknown as Record<string, unknown>;
  const dateSource =
    invoiceRecord.invoice_date ||
    invoiceRecord.date ||
    invoiceRecord.created_at ||
    '';
  const { date, time } = parseDateParts(dateSource);
  const customerName = invoiceRecord.customer_name || invoiceRecord.customerName || '';
  const items = (invoice.items || []).map((item) => {
    const row = item as unknown as Record<string, unknown>;
    const unitRaw = item.unit || row.unit || '';
    return {
      ...item,
      name: item.productName || item.description || item.code || row.item_name || '',
      productName: item.productName || item.description || item.code || row.item_name || '',
      itemName: row.item_name || item.productName || '',
      itemCode: row.item_code || item.code || '',
      quantity: item.quantity ?? 0,
      unit: localizeUnitForPrint(unitRaw, lang) || unitRaw,
      unitPrice: item.unitPrice ?? item.price ?? row.unit_price ?? 0,
      unit_price: item.unitPrice ?? item.price ?? row.unit_price ?? 0,
      total: item.total ?? item.netAmount ?? row.net_amount ?? 0,
      net_amount: item.total ?? item.netAmount ?? row.net_amount ?? 0,
    };
  });
  const firstLine = items[0] as Record<string, unknown> | undefined;
  const headerFlat = flattenDbRecord(invoiceRecord, {
    prefix: 'sales',
    namespaces: ['sales', 'invoice'],
  });
  const lineFlat = firstLine
    ? flattenDbRecord(firstLine, { prefix: 'line', namespaces: ['line', 'item'] })
    : {};

  const paymentRaw = invoiceRecord.paymentMethod || invoiceRecord.payment_method || '';

  return mergeTemplateContexts(headerFlat, lineFlat, buildInvoicePrintLabelContext(lang), {
    invoice: invoiceRecord,
    sales: invoiceRecord,
    items,
    item: firstLine ?? {},
    line: firstLine ?? {},
    invoiceNo:
      invoiceRecord.invoice_no ||
      invoiceRecord.invoiceNo ||
      invoiceRecord.fiche_no ||
      '',
    ficheNo: invoiceRecord.fiche_no || invoiceRecord.invoice_no || '',
    documentNo: invoiceRecord.document_no || '',
    receiptNumber: invoiceRecord.receiptNumber || invoiceRecord.document_no || invoiceRecord.fiche_no || '',
    date,
    time,
    customerName: normalizeValue(customerName),
    customerAddress: invoiceRecord.customer_address || invoiceRecord.address || '',
    customerTaxNo: invoiceRecord.customer_tax_no || invoiceRecord.tax_nr || '',
    customerPhone: invoiceRecord.customer_phone || invoiceRecord.phone || '',
    customerEmail: invoiceRecord.customer_email || invoiceRecord.email || '',
    customerCode: invoiceRecord.customer_code || invoiceRecord.code || '',
    customerFileNo: invoiceRecord.file_id || invoiceRecord.customer_file_id || '',
    fileId: invoiceRecord.file_id || invoiceRecord.customer_file_id || '',
    storeName: invoiceRecord.store_name || 'RetailEX',
    storeAddress: invoiceRecord.store_address || '',
    storeTaxNo: invoiceRecord.store_tax_no || invoiceRecord.storeTaxNo || '',
    storePhone: invoiceRecord.store_phone || '',
    subtotal: formatNumber(invoice.subtotal || Number(invoiceRecord.total_net || 0), 2, true),
    discount: formatNumber(invoice.discount || Number(invoiceRecord.total_discount || 0), 2, true),
    tax: formatNumber(invoice.tax || Number(invoiceRecord.total_vat || 0), 2, true),
    total: formatNumber(invoice.total || Number(invoiceRecord.net_amount || invoiceRecord.totalAmount || 0), 2, true),
    totalNet: formatNumber(Number(invoiceRecord.total_net || invoice.subtotal || 0), 2, true),
    totalVat: formatNumber(Number(invoiceRecord.total_vat || invoice.tax || 0), 2, true),
    netAmount: formatNumber(Number(invoiceRecord.net_amount || invoice.total || 0), 2, true),
    paymentMethod: localizePaymentMethodForPrint(paymentRaw, lang),
    cashier: invoiceRecord.cashier || '',
    currency: invoiceRecord.currency || '',
    firmNr: invoiceRecord.firm_nr || invoiceRecord.firma_id || '',
    periodNr: invoiceRecord.period_nr || invoiceRecord.donem_id || '',
    notes: invoiceRecord.notes || '',
    barcode: String(invoiceRecord.barcode || invoiceRecord.invoice_no || ''),
    price: formatNumber(invoice.total || Number(invoiceRecord.totalAmount || 0), 2, true),
  });
}

export type PatientFileCustomerLike = {
  id?: string;
  code?: string | null;
  name?: string | null;
  phone?: string | null;
  phone2?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  file_id?: string | null;
  age?: number | null;
  birth_date?: string | null;
  occupation?: string | null;
  gender?: string | null;
  customer_tier?: string | null;
  heard_from?: string | null;
  notes?: string | null;
  balance?: number | null;
  points?: number | null;
  tax_nr?: string | null;
  created_at?: string | null;
};

/** Yazdırma / şablon: cinsiyet her zaman İngilizce (Female / Male / Other). */
function formatGenderLabel(gender: string | null | undefined): string {
  return beautyGenderLabelEn(gender);
}

function formatTierLabel(tier: string | null | undefined): string {
  const t = String(tier || '').trim().toLowerCase();
  if (t === 'vip') return 'VIP';
  if (t === 'normal' || t === 'standard') return 'Standart';
  return tier ? String(tier) : '';
}

function formatBirthDate(value: unknown): string {
  const raw = value != null ? String(value).trim() : '';
  if (!raw) return '';
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) return dt.toLocaleDateString('tr-TR');
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const [y, m, d] = raw.slice(0, 10).split('-');
    return `${d}.${m}.${y}`;
  }
  return raw;
}

/** Müşteri / hasta kartı yazdırma context — Dizayn Merkezi {{customer*}} alanları */
export function buildPatientFilePrintContext(
  customer: PatientFileCustomerLike,
  store?: {
    storeName?: string;
    storeAddress?: string;
    storePhone?: string;
    storeTaxNo?: string;
  },
): Record<string, unknown> {
  const record = customer as unknown as Record<string, unknown>;
  const now = new Date();
  const fileNo = customer.file_id != null && String(customer.file_id).trim() !== ''
    ? String(customer.file_id).trim()
    : '';
  const customerFlat = flattenDbRecord(record, {
    prefix: 'customers',
    namespaces: ['customers', 'customer'],
  });

  const birthParts = birthDatePrintParts(customer.birth_date);

  return mergeTemplateContexts(customerFlat, {
    customer: record,
    customers: record,
    reportTitle: 'Hasta Dosyası',
    date: now.toLocaleDateString('tr-TR'),
    time: now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }),
    storeName: store?.storeName || 'RetailEX',
    storeAddress: store?.storeAddress || '',
    storePhone: store?.storePhone || '',
    storeTaxNo: store?.storeTaxNo || '',
    customerName: normalizeValue(customer.name || ''),
    customerPhone: normalizeValue(customer.phone || ''),
    customerPhone2: normalizeValue(customer.phone2 || ''),
    customerEmail: normalizeValue(customer.email || ''),
    customerAddress: normalizeValue(customer.address || ''),
    customerCity: normalizeValue(customer.city || ''),
    customerCode: normalizeValue(customer.code || ''),
    customerTaxNo: normalizeValue(customer.tax_nr || ''),
    customerFileNo: fileNo,
    fileId: fileNo,
    customerAge: customer.age != null && Number.isFinite(Number(customer.age))
      ? String(Math.round(Number(customer.age)))
      : '',
    customerBirthDate: formatBirthDate(customer.birth_date),
    customerBirthDay: birthParts.customerBirthDay,
    customerBirthMonth: birthParts.customerBirthMonth,
    customerBirthYear: birthParts.customerBirthYear,
    customerBirthYear2: birthParts.customerBirthYear2,
    customerOccupation: normalizeValue(customer.occupation || ''),
    customerGender: formatGenderLabel(customer.gender),
    customerTier: formatTierLabel(customer.customer_tier),
    customerNotes: normalizeValue(customer.notes || ''),
    customerBalance: formatNumber(Number(customer.balance || 0), 2, true),
    customerPoints: customer.points != null ? String(customer.points) : '0',
    heardFrom: normalizeValue(customer.heard_from || ''),
    notes: normalizeValue(customer.notes || ''),
    barcode: fileNo || String(customer.code || customer.id || ''),
  });
}
