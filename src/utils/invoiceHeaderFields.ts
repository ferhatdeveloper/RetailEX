/** Fatura başlık alanları — sales.header_fields JSONB ile kalıcı */
export type InvoiceHeaderFields = {
  documentNo?: string;
  specialCode?: string;
  tradingGroup?: string;
  authorizationCode?: string;
  warehouse?: string;
  workplace?: string;
  salespersonCode?: string;
  editDate?: string;
  customerBarcode?: string;
  deliveryCode?: string;
  campaignCode?: string;
  time?: string;
  /** Dip (fatura seviyesi) indirim: percentage | amount */
  footerDiscountMode?: string;
  /** Dip indirim yüzdesi (string; JSONB uyumu) */
  footerDiscountPercent?: string;
  /** Dip indirim tutarı — fatura dövizinde */
  footerDiscountAmount?: string;
  /** Ödeme sırasında seçilen kasa bilgisi (Market POS pattern, JSON) */
  cash_register_id?: string;
  cash_register_name?: string;
  cash_register_code?: string;
  /**
   * Soft-delete / iptal sonrası ürün kartı stok reverse uygulandı mı?
   * Hayalet stok onarımında çift reverse önlemek için.
   */
  stock_reverted?: boolean;
  /**
   * Çoklu ödeme satırları (Market POS pattern). Her satır kendi yöntemini,
   * tutarını, kasasını taşır. Boşsa tek-ödeme modu kullanılır ve bilgi
   * `cash_register_id` alanından çıkarılır.
   */
  payments?: Array<{
    method: string;
    amount: number;
    currency: 'IQD' | 'USD' | 'EUR';
    cash_register_id: string | null;
    cash_register_name?: string | null;
    cash_register_code?: string | null;
    notes?: string;
  }>;
  /** Fatura formu vs POS — karma peşin CH_TAHSILAT yazımını ayırır */
  source?: string;
  /**
   * Migration 190 — Back-dated audit. INSERT sırasında set edilir; UPDATE'te
   * payload'dan çıkarılarak doğal readonly koruma sağlanır.
   * `is_back_dated=true` ise `back_dated_at` ve `back_dated_by_user_id`
   * dolu olur.
   */
  insertion_at?: string;
  is_back_dated?: boolean;
  back_dated_at?: string;
  back_dated_by_user_id?: string;
};

export function readInvoiceHeaderFields(raw: unknown): InvoiceHeaderFields {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as InvoiceHeaderFields;
}

export type InvoiceEditPaymentRow = {
  method: string;
  amount: number;
  currency: 'IQD' | 'USD' | 'EUR';
  cashRegisterId: string | null;
  cashRegisterName?: string | null;
  cashRegisterCode?: string | null;
  notes?: string;
};

function invoiceEditMoney(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

/** Tahsilat tutarı belgeyi kapatmış ve veresiye kalan yok. */
export function invoiceEditLooksFullyCollected(editData: unknown): boolean {
  if (!editData || typeof editData !== 'object') return false;
  const data = editData as {
    total_amount?: unknown;
    total?: unknown;
    net_amount?: unknown;
    paid_amount?: unknown;
    paidAmount?: unknown;
    credit_amount?: unknown;
  };
  const total = invoiceEditMoney(data.total_amount ?? data.total ?? data.net_amount);
  const paid = invoiceEditMoney(data.paid_amount ?? data.paidAmount);
  const credit = invoiceEditMoney(data.credit_amount);
  return total > 0 && paid + 1e-6 >= total && credit < 1e-6;
}

/**
 * Düzenlemede POS `header_fields.payments` forma yüklenmezse kayıt
 * ödemeyi yeniden üretir ve kasa satırı silinip geri yazılmayabilir.
 */
export function hydrateInvoiceEditPaymentRows(editData: unknown): InvoiceEditPaymentRow[] {
  if (!editData || typeof editData !== 'object') return [];
  const data = editData as {
    payments?: unknown;
    payment_rows?: unknown;
    header_fields?: unknown;
  };
  const headerPayments = readInvoiceHeaderFields(data.header_fields).payments;
  const raw = Array.isArray(data.payments)
    ? data.payments
    : Array.isArray(data.payment_rows)
      ? data.payment_rows
      : Array.isArray(headerPayments)
        ? headerPayments
        : [];
  const rows: InvoiceEditPaymentRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const method = String(row.method ?? '').trim();
    if (!method) continue;
    const currencyRaw = String(row.currency ?? 'IQD').trim().toUpperCase();
    const currency: InvoiceEditPaymentRow['currency'] =
      currencyRaw === 'USD' || currencyRaw === 'EUR' ? currencyRaw : 'IQD';
    const registerId = row.cashRegisterId ?? row.cash_register_id;
    const registerName = row.cashRegisterName ?? row.cash_register_name;
    const registerCode = row.cashRegisterCode ?? row.cash_register_code;
    rows.push({
      method,
      amount: Number(row.amount) || 0,
      currency,
      cashRegisterId: registerId != null && String(registerId).trim() ? String(registerId).trim() : null,
      cashRegisterName: registerName != null && String(registerName).trim() ? String(registerName).trim() : null,
      cashRegisterCode: registerCode != null && String(registerCode).trim() ? String(registerCode).trim() : null,
      notes: row.notes != null ? String(row.notes) : undefined,
    });
  }
  return rows;
}

export function getInvoiceHeaderField(
  inv: { header_fields?: unknown } | null | undefined,
  key: keyof InvoiceHeaderFields,
): string {
  const fields = readInvoiceHeaderFields(inv?.header_fields);
  const raw = String(fields[key] ?? '').trim();
  if (key === 'warehouse' || key === 'workplace' || key === 'salespersonCode') {
    return sanitizeInvoiceHeaderPartyValue(raw);
  }
  return raw;
}

/**
 * Demo / Logo varsayılanı: "000, Merkez" ve hardcoded SAT001–SAT004 fatura detayında görünmesin.
 * Gerçek seçim (ör. "001, Şube A", "ST_01, Merkez Depo") korunur.
 */
export function isDemoInvoiceHeaderPartyValue(value: unknown): boolean {
  const v = String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!v) return false;
  const compact = v.toLocaleLowerCase('tr-TR');
  if (/^0+\s*[,./-]\s*merkez$/.test(compact)) return true;
  if (/^0+\s*[,./-]\s*satış elemanı$/.test(compact)) return true;
  if (/^0+\s*[,./-]\s*satis elemani$/.test(compact)) return true;
  const codePart = compact.split(/[,./-]/)[0].trim();
  if (/^sat00[1-4]$/.test(codePart)) return true;
  return false;
}

export function sanitizeInvoiceHeaderPartyValue(value: unknown): string {
  const v = String(value ?? '').trim();
  if (isDemoInvoiceHeaderPartyValue(v)) return '';
  return v;
}

/** API / detay okuma: demo ambar-işyeri-satış elemanı alanlarını düşür. */
export function sanitizeInvoiceHeaderFields(raw: unknown): InvoiceHeaderFields {
  const fields = { ...readInvoiceHeaderFields(raw) };
  const warehouse = sanitizeInvoiceHeaderPartyValue(fields.warehouse);
  const workplace = sanitizeInvoiceHeaderPartyValue(fields.workplace);
  const salespersonCode = sanitizeInvoiceHeaderPartyValue(fields.salespersonCode);
  if (warehouse) fields.warehouse = warehouse;
  else delete fields.warehouse;
  if (workplace) fields.workplace = workplace;
  else delete fields.workplace;
  if (salespersonCode) fields.salespersonCode = salespersonCode;
  else delete fields.salespersonCode;
  return fields;
}

export function buildInvoiceHeaderFieldsFromForm(input: {
  documentNo?: string;
  specialCode?: string;
  tradingGroup?: string;
  authorizationCode?: string;
  warehouse?: string;
  workplace?: string;
  salespersonCode?: string;
  editDate?: string;
  customerBarcode?: string;
  deliveryCode?: string;
  campaignCode?: string;
  time?: string;
  footerDiscountMode?: string;
  footerDiscountPercent?: string | number;
  footerDiscountAmount?: string | number;
  cashRegister?: { id?: string | null; name?: string | null; code?: string | null };
  payments?: InvoiceHeaderFields['payments'];
  /** Migration 190: INSERT sırasında ISO timestamp (new Date().toISOString()). */
  insertionAt?: string;
  /** Migration 190: Frontend hesaplar (transactionDate < today). */
  isBackDated?: boolean;
  /** Migration 190: isBackDated ise set edilir (audit). */
  backDatedAt?: string;
  /** Migration 190: Back-dated onaylayan kullanıcı UUID. */
  backDatedByUserId?: string;
}): InvoiceHeaderFields {
  const out: InvoiceHeaderFields = {};
  const set = (key: keyof InvoiceHeaderFields, val?: string | null) => {
    const v =
      key === 'warehouse' || key === 'workplace' || key === 'salespersonCode'
        ? sanitizeInvoiceHeaderPartyValue(val)
        : String(val ?? '').trim();
    if (v) (out as Record<string, unknown>)[key] = v;
  };
  set('documentNo', input.documentNo);
  set('specialCode', input.specialCode);
  set('tradingGroup', input.tradingGroup);
  set('authorizationCode', input.authorizationCode);
  set('warehouse', input.warehouse);
  set('workplace', input.workplace);
  set('salespersonCode', input.salespersonCode);
  set('editDate', input.editDate);
  set('customerBarcode', input.customerBarcode);
  set('deliveryCode', input.deliveryCode);
  set('campaignCode', input.campaignCode);
  set('time', input.time);
  const mode = String(input.footerDiscountMode ?? '').trim();
  if (mode === 'percentage' || mode === 'amount') {
    out.footerDiscountMode = mode;
  }
  const pct = Number(input.footerDiscountPercent);
  const amt = Number(input.footerDiscountAmount);
  if (Number.isFinite(pct) && pct > 0) {
    out.footerDiscountPercent = String(pct);
  }
  if (Number.isFinite(amt) && amt > 0) {
    out.footerDiscountAmount = String(amt);
  }
  if (input.cashRegister) {
    set('cash_register_id', input.cashRegister.id);
    set('cash_register_name', input.cashRegister.name);
    set('cash_register_code', input.cashRegister.code);
  }
  if (Array.isArray(input.payments) && input.payments.length > 0) {
    out.payments = input.payments.map((p) => ({
      method: String(p?.method ?? ''),
      amount: Number(p?.amount ?? 0) || 0,
      currency: (p?.currency ?? 'IQD') as 'IQD' | 'USD' | 'EUR',
      cash_register_id: p?.cash_register_id ?? null,
      cash_register_name: p?.cash_register_name ?? null,
      cash_register_code: p?.cash_register_code ?? null,
      notes: p?.notes,
    }));
  }
  // Migration 190 — Back-dated audit (INSERT'te set; UPDATE'te payload'dan çıkar).
  // INSERT'te her zaman yazılır (kullanıcı kimliği set olsun olmasın). UPDATE'te
  // bu fonksiyon çağrılırsa geçmiş alanlar korunur; servis katmanı UPDATE
  // yolunda bu alanları payload'a dahil etmemelidir.
  if (input.insertionAt) out.insertion_at = String(input.insertionAt);
  if (typeof input.isBackDated === 'boolean') out.is_back_dated = input.isBackDated;
  if (input.backDatedAt) out.back_dated_at = String(input.backDatedAt);
  if (input.backDatedByUserId) out.back_dated_by_user_id = String(input.backDatedByUserId);
  return out;
}
