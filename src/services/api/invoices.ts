/**
 * Invoices API - Direct PostgreSQL Implementation
 */

import { postgres, ERP_SETTINGS, DB_SETTINGS } from '../postgres';
import { IS_TAURI } from '../../utils/env';
import { type Invoice } from '../../core/types';
import { customerAPI } from './customers';
import { supplierAPI } from './suppliers';
import { productAPI } from './products';
import { hydrateWeightLineFromDb, resolveStockQuantityFromLine } from '../../utils/scaleQuantity';
import { toSqlDateInputString, localCalendarDateKey } from '../../utils/localCalendarDate';
import {
  canonicalInvoiceLineType,
  invoiceLineTypeToDb,
  isInvoicePurchaseSide,
  isInvoiceStockLineType,
  isInvoiceSupplierPayableLineType,
  invoiceLinePayableNetAmount,
  isServiceInvoiceType,
} from '../../utils/invoiceLineType';
import { sanitizeInvoiceHeaderFields } from '../../utils/invoiceHeaderFields';
import { invoiceLineMixFromItemTypes, isServiceInvoiceLineType, type InvoiceLineMix } from '../../utils/invoiceLineMix';
import { serviceCardUnitCost } from '../../utils/invoiceListEconomics';
import { allocateNextInvoiceCode } from '../invoiceCodeFormatService';
import { generateDefaultInvoiceStamp } from '../../utils/invoiceCodeFormat';
import { saleItemVisibleCode, splitInvoiceLineIdentity } from '../../utils/invoiceLineDisplayCode';
import type { PurchasePromotionReportLine } from '../../utils/purchasePromotionReport';
import { classifyProductHistoryType } from '../../utils/lastPurchaseCostSql';
import { resolveLineGrossProfit } from '../../utils/lineGrossProfit';
import { isRemovedSaleRow, sqlSaleNotCancelled } from '../../utils/saleInvoiceStatus';
import {
  paymentMethodImpliesCustomerDebt,
  paymentMethodImpliesPaidNow,
  paymentMethodImpliesSupplierDebt,
} from '../../utils/paymentMethodUtils';
import { cariCashStoredBalanceDelta } from './accountBalance';
import { ensureCashLineActorColumns } from './kasa';
import { resolveCashLineActorWrite } from '../../utils/cashLineActor';
import {
  invoiceCashLineInsertUpdatesStoredCari,
  invoiceChTahsilatStoredDelta,
  invoiceMixedCustomerStoredDelta,
  shouldApplyChTahsilatCustomerBalanceAfterCashInsert,
} from '../../utils/invoiceCashPosting';
import {
  isDepositLikePaymentMethod,
  invoiceReturnStoredBalanceDelta,
  planInvoiceCashPosting,
  type InvoiceCashInput,
} from '../../utils/invoiceCashRegisterPosting';
import { normalizeCashLineTimestamptz } from '../../utils/cashLineDate';
import {
  formatInsufficientStockMessage,
  isBlockNegativeStockSaleEnabledAsync,
  isStockExemptFromSaleGuard,
  stockSaleTmFallback,
  type InsufficientStockHit,
} from '../../utils/stockSaleGuard';
import { getFirmLedgerCurrency, getGlobalCurrency } from '../../utils/currency';
import { invoiceIsForeignCurrency } from '../../utils/invoiceFxDisplay';
import { broadcastInvoiceMutation } from '../retailexDataSync';
export type { Invoice };
export type { InvoiceCashLineWriter } from '../../utils/invoiceCashPosting';
export {
  invoiceCashLineInsertUpdatesStoredCari,
  invoiceChTahsilatStoredDelta,
  invoiceMixedCustomerStoredDelta,
  shouldApplyChTahsilatCustomerBalanceAfterCashInsert,
};

/**
 * Müşterinin son N faturası — özet başlık (satır içermez).
 * PostgREST RPC `get_customer_recent_invoices` snake_case döner; camelCase'e map edilir.
 */
export interface CustomerRecentInvoice {
  id: string;
  invoiceNo: string;
  date: string;             // ISO
  ficheType: string | null; // sale / purchase / return
  totalGross: number;
  totalNet: number;
  itemCount: number;
}

/**
 * Müşterinin ürün-bazlı satın alma özeti + tahmin.
 * PostgREST RPC `get_customer_product_purchase_summary` snake_case döner.
 */
export interface CustomerPurchaseProduct {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  totalQuantity: number;          // mutlak (pozitif)
  totalSpent: number;             // mutlak (pozitif)
  lastPurchaseDate: string;       // ISO
  lastPurchaseInvoiceNo: string | null;
  purchaseCount: number;
  averageIntervalDays: number | null;
  averageDailyConsumption: number;
  daysSinceLastPurchase: number;
  predictedNextNeedDays: number | null;
  recommendedQty: number;         // tahmini yeniden satın alma miktarı
}

/** Birleşik müşteri satın alma geçmişi. */
export interface CustomerPurchaseHistory {
  invoices: CustomerRecentInvoice[];
  products: CustomerPurchaseProduct[];
  forecast: CustomerPurchaseProduct[];
}

/**
 * Tedarikçiden yapılan alış satırları — SupplierHistoryModal için.
 * sales.customer_id alışta tedarikçi UUID'sini tutar.
 */
export interface SupplierHistoryLine {
  id: string;
  date: string;
  productId: string;
  productCode: string;
  product: string;
  quantity: number;
  unit: string;
  price: number;
  total: number;
  stockStatus: 'normal' | 'low';
}

export {
  paymentMethodImpliesCustomerDebt,
  paymentMethodImpliesSupplierDebt,
  sqlPaymentMethodImpliesCustomerDebtExpr,
  sqlPaymentMethodImpliesSupplierDebtExpr,
} from '../../utils/paymentMethodUtils';

// Helper to validate UUID format
const isValidUuid = (uuid: any): boolean => {
  if (!uuid || typeof uuid !== 'string') return false;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(uuid);
};

function isNonEmptyScalar(v: string | number | undefined | null): boolean {
  if (v === undefined || v === null) return false;
  return String(v).trim() !== '';
}

function invoiceLineDateOrNull(value: unknown): string | null {
  const s = toSqlDateInputString(value as string | Date | number | null | undefined);
  return s || null;
}

/** Stok hareketi miktarı — KG/GR alış 1,610 = tartı satış 1610 g */
function invoiceLineStockQuantity(item: Record<string, unknown>): number {
  return resolveStockQuantityFromLine({
    quantity: Number(item.quantity),
    baseQuantity: item.baseQuantity != null ? Number(item.baseQuantity) : undefined,
    unit: String(item.unit ?? ''),
    multiplier: Number(item.multiplier || 1),
  });
}

/**
 * Fatura satırının ürün kartı stokuna etkisi.
 * Logo: trcode 6 = alış iade → stok düşer (kategori yanlışlıkla Alis olsa bile).
 */
function invoiceLineStockDelta(
  category: string | undefined,
  trcode: number,
  baseQty: number
): number {
  if (!baseQty || !Number.isFinite(baseQty)) return 0;
  const tc = Number(trcode) || 0;
  // Alış iade (6) / satış iade stok çıkışı (2): her zaman eksi
  if (tc === 6 || tc === 2) return -baseQty;
  if (category === 'Alis') return baseQty;
  if (category === 'Satis') return -baseQty;
  if (category === 'Iade') {
    // 3 = satıştan iade (stok girer)
    if (tc === 3) return baseQty;
    return baseQty;
  }
  return 0;
}

function resolveSaleItemProductUuid(item: {
  productId?: unknown;
  code?: unknown;
}): string | null {
  const candidates = [item.productId, item.code];
  for (const c of candidates) {
    const s = String(c ?? '').trim();
    if (isValidUuid(s)) return s;
  }
  return null;
}

/** Restoran `closeBill` notu — ERP fatura silinince adisyon da iptal */
function extractRestOrderIdFromInvoiceNotes(notes?: string | null): string | null {
  if (!notes || typeof notes !== 'string') return null;
  const m = notes.match(/rest_order_id:([0-9a-f-]{36})/i);
  return m ? m[1]! : null;
}

/**
 * Satışta cari borç (müşteri bize borçlu) yalnızca veresiye / açık hesap — paymentMethodUtils.
 */
const CANCELLED_INVOICE_STATUSES = new Set(['iptal', 'cancelled', 'canceled', 'deleted', 'silindi']);

function isInvoiceCancelledStatus(status: string | undefined | null): boolean {
  return CANCELLED_INVOICE_STATUSES.has(String(status || '').toLowerCase().trim());
}

function salesHeaderRowToRevertInvoice(h: Record<string, unknown>, id: string): Invoice {
  return mapDatabaseInvoiceToInvoice({
    ...h,
    id,
    firma_id: h.firm_nr,
    donem_id: h.period_nr,
  });
}

/** Satış faturasında kasa defterine yansıyacak peşin tahsilat (nakit / kart) */
export function paymentMethodImpliesCashInKasa(pm: string | undefined | null): boolean {
  // Kart da kasaya (veya POS kasa defterine) yazılır — yalnızca nakit değil.
  return paymentMethodImpliesPaidNow(pm);
}

/** Karma ödeme satırında nakit/kart peşin kısım (CH_TAHSILAT adayı) */
export function isPrepaidInvoicePaymentRow(method: string | undefined | null): boolean {
  return paymentMethodImpliesPaidNow(method);
}

/**
 * UniversalInvoiceForm karma ödemesi — sales.ts POS yolundan ayır.
 * POS (cash/card/credit + MarketPOS notu) CH_TAHSILAT'ı sales.ts yazar; burada yazılırsa çift kayıt olur.
 */
export function invoiceShouldPostMixedPrepaidTahsilat(inv: {
  notes?: string | null;
  header_fields?: unknown;
  source?: unknown;
}): boolean {
  const hf = (inv?.header_fields && typeof inv.header_fields === 'object' && !Array.isArray(inv.header_fields))
    ? (inv.header_fields as Record<string, unknown>)
    : {};
  const origin = String(hf.source ?? inv?.source ?? '').trim().toLowerCase();
  if (origin === 'invoice_form') return true;
  if (origin === 'pos' || origin === 'sales') return false;

  const notes = String(inv?.notes || '');
  if (/MarketPOS|GüzellikPOS|RestoranPOS|RestPOS|Market Satışı|Güzellik Satışı/i.test(notes)) return false;

  const payments = Array.isArray(hf.payments) ? hf.payments : [];
  let formLike = 0;
  let posLike = 0;
  for (const raw of payments) {
    const m = String((raw as { method?: string })?.method || '').trim();
    if (!m) continue;
    const lower = m.toLowerCase();
    const upper = m.toUpperCase();
    if (lower === 'cash' || lower === 'card' || lower === 'credit' || lower === 'gateway' || lower === 'kart' || lower === 'veresiye') {
      posLike += 1;
      continue;
    }
    if (
      upper === 'NAKIT' ||
      upper === 'KREDIKARTI' ||
      upper === 'ACIK_CARI' ||
      upper === 'HAVAL' ||
      upper === 'CEK' ||
      upper === 'SENET' ||
      upper === 'VERESIYE'
    ) {
      formLike += 1;
    }
  }
  if (formLike > 0) return true;
  if (posLike > 0) return false;
  return origin === 'invoice_form';
}

export function resolveInvoicePrimaryPaymentMethod(
  payments: Array<{ method?: string }> | null | undefined,
  fallback: string | undefined | null,
): string {
  const rows = Array.isArray(payments) ? payments : [];
  if (rows.some((row) => paymentMethodImpliesCustomerDebt(String(row?.method || '')))) {
    return 'ACIK_CARI';
  }
  return String(rows[0]?.method || fallback || 'ACIK_CARI');
}

async function invoiceFicheHasChTahsilat(
  ficheNo: string,
  firmNr: string,
  periodNr: string,
  isRest: boolean,
): Promise<boolean> {
  const trimmed = String(ficheNo || '').trim();
  if (!trimmed) return false;
  try {
    if (isRest) {
      const { postgrest } = await import('./postgrestClient');
      const fn = String(firmNr).trim().padStart(3, '0').slice(0, 10);
      const pn = String(periodNr).trim().padStart(2, '0').slice(0, 10);
      const cashPath = `/rex_${fn}_${pn}_cash_lines`;
      const rows = await postgrest.get<any[]>(
        cashPath,
        {
          select: 'id,transaction_type,fiche_no',
          or: `(fiche_no.eq.${trimmed},fiche_no.like.${trimmed}-*)`,
          limit: 20,
        },
        { schema: 'public' },
      );
      return (Array.isArray(rows) ? rows : []).some(
        (r) => String(r?.transaction_type || '').toUpperCase() === 'CH_TAHSILAT',
      );
    }
    const { rows } = await postgres.query(
      `SELECT 1 FROM cash_lines
        WHERE UPPER(TRIM(COALESCE(transaction_type, ''))) = 'CH_TAHSILAT'
          AND (fiche_no::text = $1::text OR fiche_no::text LIKE $1 || '-%')
        LIMIT 1`,
      [trimmed],
      { firmNr, periodNr },
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch (e) {
    console.warn('[InvoicesAPI] CH_TAHSILAT varlık kontrolü:', e);
    return false;
  }
}

async function applyChTahsilatCustomerBalance(
  firmNr: string,
  customerId: string | null,
  amount: number,
  isRest: boolean,
): Promise<void> {
  if (!customerId || !isValidUuid(customerId)) return;
  const delta = cariCashStoredBalanceDelta(amount, 'CH_TAHSILAT');
  if (!delta) return;
  if (isRest) {
    await customerAPI.addBalance(customerId, delta).catch((e) => {
      console.warn('[InvoicesAPI] CH_TAHSILAT cari bakiye (rest):', e);
    });
    return;
  }
  await postgres.query(
    `UPDATE customers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
    [delta, customerId, firmNr],
  ).catch((e) => {
    console.warn('[InvoicesAPI] CH_TAHSILAT cari bakiye (sql):', e);
  });
}

/** Kasa hareketleri `rex_{firma}_{dönem}_cash_lines` tablosunda; silme sorgusu satışın dönemine göre çözülmeli */
function buildCashLinePgOpts(firmRaw?: string | null, periodRaw?: string | null): { firmNr: string; periodNr: string } {
  const firmNr = String(firmRaw ?? ERP_SETTINGS.firmNr ?? '001').trim() || '001';
  const periodNr = String(periodRaw ?? ERP_SETTINGS.periodNr ?? '01').trim() || '01';
  return { firmNr, periodNr };
}

/**
 * Satış fişi kasa satırları: tam eşleşme + sonekli (`FİŞ-T1`, `FİŞ-1`, …).
 * `cashLineExistsForFicheNo` ile aynı kural — yalnızca exact silme orphan CH_* bırakıyordu.
 */
async function reverseCashLineStoredCariBalance(
  line: {
    amount?: unknown;
    transaction_type?: string | null;
    customer_id?: string | null;
    party_id?: string | null;
  },
  firmNr: string,
): Promise<void> {
  const tt = String(line.transaction_type || '').toUpperCase().trim();
  if (tt !== 'CH_TAHSILAT' && tt !== 'CH_ODEME') return;
  const amt = Math.abs(parseFloat(String(line.amount ?? 0)) || 0);
  if (!amt) return;
  const custId = line.customer_id && isValidUuid(line.customer_id) ? String(line.customer_id) : '';
  const partyId = line.party_id && isValidUuid(line.party_id) ? String(line.party_id) : '';
  if (custId) {
    const applied = cariCashStoredBalanceDelta(amt, tt, 'customer');
    if (!applied) return;
    // createKasaIslemi / applyChTahsilat ile yazılan delta'nın tersi
    await customerAPI.addBalance(custId, -applied).catch((e) => {
      console.warn('[InvoicesAPI] kasa satırı cari geri alma (müşteri):', e);
    });
    return;
  }
  if (partyId) {
    const applied = cariCashStoredBalanceDelta(amt, tt, 'supplier');
    if (!applied) return;
    await adjustSupplierBalanceDeltaPostgrest(partyId, -applied, firmNr).catch((e) => {
      console.warn('[InvoicesAPI] kasa satırı cari geri alma (tedarikçi):', e);
    });
  }
}

async function removeCashLinesByFicheNoPostgrest(
  ficheNo: string,
  opt: { firmNr: string; periodNr: string }
): Promise<boolean> {
  try {
    const { postgrest } = await import('./postgrestClient');
    const fn = String(opt.firmNr).trim().padStart(3, '0').slice(0, 10);
    const pn = String(opt.periodNr).trim().padStart(2, '0').slice(0, 10);
    const cashPath = `/rex_${fn}_${pn}_cash_lines`;
    const regPath = `/rex_${fn}_cash_registers`;
    const selectCols = 'id,register_id,amount,sign,fiche_no,transaction_type,customer_id,party_id';
    const exact = await postgrest.get<any[]>(
      cashPath,
      { select: selectCols, fiche_no: `eq.${ficheNo}`, limit: '500' },
      { schema: 'public' }
    );
    const prefixed = await postgrest.get<any[]>(
      cashPath,
      { select: selectCols, fiche_no: `like.${ficheNo}-*`, limit: '500' },
      { schema: 'public' }
    );
    const byId = new Map<string, any>();
    for (const row of [...(Array.isArray(exact) ? exact : []), ...(Array.isArray(prefixed) ? prefixed : [])]) {
      const id = row?.id != null ? String(row.id) : '';
      if (id) byId.set(id, row);
    }
    const cashRows = [...byId.values()];
    if (cashRows.length === 0) return false;

    for (const line of cashRows) {
      const regId = line.register_id;
      const amt = parseFloat(String(line.amount ?? 0)) || 0;
      const sgn = parseInt(String(line.sign ?? 1), 10) || 1;
      const delta = amt * sgn;
      if (regId && delta !== 0 && !Number.isNaN(delta)) {
        try {
          const cur = await postgrest.get<any[]>(
            regPath,
            { select: 'balance', id: `eq.${regId}`, limit: 1 },
            { schema: 'public' }
          );
          const row = Array.isArray(cur) ? cur[0] : null;
          const b = Number(row?.balance ?? 0);
          await postgrest.patch(
            `${regPath}?id=eq.${encodeURIComponent(String(regId))}`,
            { balance: b - delta },
            { schema: 'public', prefer: 'return=minimal' }
          );
        } catch {
          /* kasa defteri güncellenemezse yine de satır silinir */
        }
      }
      await reverseCashLineStoredCariBalance(line, fn);
    }
    // Exact + sonekli satırları sil (or filter)
    await postgrest.delete(
      `${cashPath}?or=(fiche_no.eq.${encodeURIComponent(ficheNo)},fiche_no.like.${encodeURIComponent(ficheNo)}-*)`,
      { schema: 'public', prefer: 'return=minimal' }
    );
    return true;
  } catch (e) {
    console.warn('[InvoicesAPI] removeCashLinesByFicheNoPostgrest:', e);
    return false;
  }
}

/** Fiş no (+ sonek) ile kasa satırını bul, bakiyeyi geri al, satırı sil */
async function removeCashRegisterLinesForSaleFiche(
  ficheNo: string,
  primaryOpts: { firmNr: string; periodNr: string }
): Promise<void> {
  const trimmed = String(ficheNo || '').trim();
  if (!trimmed) return;
  const likePat = `${trimmed}-%`;

  const attempts: { firmNr: string; periodNr: string }[] = [
    primaryOpts,
    buildCashLinePgOpts(ERP_SETTINGS.firmNr, ERP_SETTINGS.periodNr),
  ];
  const seen = new Set<string>();
  for (const opt of attempts) {
    const key = `${opt.firmNr}|${opt.periodNr}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const cleared = await removeCashLinesByFicheNoPostgrest(trimmed, opt);
      if (cleared) return;
      continue;
    }

    const { rows: cashRows } = await postgres.query(
      `SELECT id, register_id, amount, sign, transaction_type, customer_id, party_id FROM cash_lines
       WHERE fiche_no::text = $1::text OR fiche_no::text LIKE $2::text`,
      [trimmed, likePat],
      { firmNr: opt.firmNr, periodNr: opt.periodNr }
    );
    if (!cashRows?.length) continue;

    for (const line of cashRows) {
      const regId = line.register_id;
      const amt = parseFloat(String(line.amount ?? 0)) || 0;
      const sgn = parseInt(String(line.sign ?? 1), 10) || 1;
      const delta = amt * sgn;
      if (regId && delta !== 0 && !Number.isNaN(delta)) {
        await postgres.query(
          `UPDATE cash_registers SET balance = COALESCE(balance, 0)::numeric - $1::numeric WHERE id = $2::uuid`,
          [String(delta), regId],
          { firmNr: opt.firmNr }
        );
      }
      await reverseCashLineStoredCariBalance(line, String(opt.firmNr));
    }
    await postgres.query(
      `DELETE FROM cash_lines WHERE fiche_no::text = $1::text OR fiche_no::text LIKE $2::text`,
      [trimmed, likePat],
      {
        firmNr: opt.firmNr,
        periodNr: opt.periodNr,
      }
    );
    return;
  }
}

type CashLineSnapshotRow = {
  register_id?: string | null;
  amount?: unknown;
  sign?: unknown;
  fiche_no?: string | null;
  date?: unknown;
  definition?: string | null;
  transaction_type?: string | null;
  customer_id?: string | null;
  party_id?: string | null;
  payment_method?: string | null;
  cashier?: string | null;
  created_by_user_id?: string | null;
  currency_code?: string | null;
  exchange_rate?: unknown;
  f_amount?: unknown;
};

function invoiceEditMoney(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

/** Güzellik POS tahsilatı kapalı; ödeme tipi boş kalsa da kasa yazılmalı. */
export function invoiceFullyCollectedPrepaid(inv: {
  payment_method?: string | null;
  total_amount?: unknown;
  total?: unknown;
  net_amount?: unknown;
  paid_amount?: unknown;
  paidAmount?: unknown;
  credit_amount?: unknown;
} | null | undefined): boolean {
  if (!inv) return false;
  const total = invoiceEditMoney(inv.total_amount ?? inv.total ?? inv.net_amount);
  const paid = invoiceEditMoney(inv.paid_amount ?? inv.paidAmount);
  const credit = invoiceEditMoney(inv.credit_amount);
  if (!(total > 0 && paid + 1e-6 >= total && credit < 1e-6)) return false;
  const pm = String(inv.payment_method ?? '').trim();
  if (!pm) return true;
  return paymentMethodImpliesCashInKasa(pm);
}

/** Fatura hâlâ nakit/kart tahsilatı taşıyorsa kasa satırı yeniden yazılmalı. */
export function invoiceStillPostsCashRegister(inv: {
  payment_method?: string | null;
  header_fields?: unknown;
  total_amount?: unknown;
  total?: unknown;
  net_amount?: unknown;
  paid_amount?: unknown;
  paidAmount?: unknown;
  credit_amount?: unknown;
} | null | undefined): boolean {
  if (!inv) return false;
  const hf = (inv.header_fields && typeof inv.header_fields === 'object' && !Array.isArray(inv.header_fields))
    ? (inv.header_fields as Record<string, unknown>)
    : {};
  const payments = Array.isArray(hf.payments) ? hf.payments : [];
  if (payments.some((row) => {
    const method = String((row as { method?: string })?.method || '');
    const amount = Math.abs(Number((row as { amount?: unknown })?.amount) || 0);
    return amount > 0 && paymentMethodImpliesCashInKasa(method);
  })) {
    return true;
  }
  if (paymentMethodImpliesCashInKasa(inv.payment_method)) return true;
  return invoiceFullyCollectedPrepaid(inv);
}

/**
 * Düzenle kaydı ödeme satırını boş gönderirse, fatura hâlâ peşinse
 * önceki kasa ödemesini koru. Kullanıcı veresiyeye çektiyse dokunma.
 */
export function keepExistingCashPaymentsOnInvoiceUpdate<T extends {
  payment_method?: string | null;
  header_fields?: unknown;
  credit_amount?: unknown;
}>(
  existing: {
    payment_method?: string | null;
    header_fields?: unknown;
    total_amount?: unknown;
    total?: unknown;
    net_amount?: unknown;
    paid_amount?: unknown;
    paidAmount?: unknown;
    credit_amount?: unknown;
  } | null | undefined,
  incoming: T,
): T {
  if (!existing || !incoming) return incoming;
  const incomingHf = (incoming.header_fields && typeof incoming.header_fields === 'object' && !Array.isArray(incoming.header_fields))
    ? { ...(incoming.header_fields as Record<string, unknown>) }
    : {};
  const incomingPayments = Array.isArray(incomingHf.payments) ? incomingHf.payments : [];
  const incomingHasAmount = incomingPayments.some((row) => Math.abs(Number((row as { amount?: unknown })?.amount) || 0) > 0);
  if (incomingHasAmount) return incoming;

  const existingStillCash = invoiceStillPostsCashRegister(existing);
  const incomingLooksCredit = incoming.payment_method != null
    && !paymentMethodImpliesCashInKasa(incoming.payment_method);
  const existingMethodEmpty = !String(existing.payment_method ?? '').trim();
  // Form ödeme tipi boş yüklenince Açık Cari gönderir; tahsilat duruyorsa nakit korunur.
  const accidentalCreditFlip = existingMethodEmpty
    && existingStillCash
    && incomingLooksCredit
    && invoiceFullyCollectedPrepaid({
      ...existing,
      payment_method: 'cash',
    });

  if (incomingLooksCredit && !accidentalCreditFlip) {
    return incoming;
  }

  const incomingMethod = accidentalCreditFlip
    ? (existing.payment_method || 'cash')
    : (incoming.payment_method ?? existing.payment_method);
  if (!existingStillCash || (!paymentMethodImpliesCashInKasa(incomingMethod) && !invoiceFullyCollectedPrepaid(existing))) {
    return incoming;
  }

  const existingHf = (existing.header_fields && typeof existing.header_fields === 'object' && !Array.isArray(existing.header_fields))
    ? (existing.header_fields as Record<string, unknown>)
    : {};
  const existingPayments = Array.isArray(existingHf.payments) ? existingHf.payments : [];
  const keptMethod = paymentMethodImpliesCashInKasa(incomingMethod)
    ? incomingMethod
    : (existing.payment_method || 'cash');

  return {
    ...incoming,
    payment_method: keptMethod,
    header_fields: {
      ...incomingHf,
      ...(existingPayments.length > 0 ? { payments: existingPayments } : {}),
      ...(incomingHf.cash_register_id == null && existingHf.cash_register_id != null
        ? { cash_register_id: existingHf.cash_register_id }
        : {}),
      ...(incomingHf.cash_register_name == null && existingHf.cash_register_name != null
        ? { cash_register_name: existingHf.cash_register_name }
        : {}),
    },
  };
}

function invoiceUpdateShouldRestoreCashSnapshot(
  existing: { payment_method?: string | null; header_fields?: unknown; total_amount?: unknown; paid_amount?: unknown; credit_amount?: unknown } | null | undefined,
  merged: { payment_method?: string | null; header_fields?: unknown; total_amount?: unknown; paid_amount?: unknown; credit_amount?: unknown } | null | undefined,
): boolean {
  if (invoiceStillPostsCashRegister(merged)) return true;
  const existingMethodEmpty = !String(existing?.payment_method ?? '').trim();
  return existingMethodEmpty && invoiceStillPostsCashRegister(existing);
}

/** getById güncellemeden sonra boş dönerse kasa yeniden yazımı başlıksız kalmasın. */
function invoiceForCashRewriteAfterUpdate(
  existing: Invoice,
  incoming: Partial<Invoice>,
  merged: Invoice | null,
): Invoice {
  if (merged) return merged;
  const existingHf = (existing.header_fields && typeof existing.header_fields === 'object' && !Array.isArray(existing.header_fields))
    ? existing.header_fields as Record<string, unknown>
    : {};
  const incomingHf = (incoming.header_fields && typeof incoming.header_fields === 'object' && !Array.isArray(incoming.header_fields))
    ? incoming.header_fields as Record<string, unknown>
    : {};
  return {
    ...existing,
    ...incoming,
    id: existing.id,
    invoice_no: incoming.invoice_no || existing.invoice_no,
    invoice_category: incoming.invoice_category || existing.invoice_category,
    payment_method: incoming.payment_method ?? existing.payment_method,
    total_amount: incoming.total_amount ?? existing.total_amount,
    paid_amount: (incoming as { paid_amount?: unknown }).paid_amount ?? existing.paid_amount,
    header_fields: { ...existingHf, ...incomingHf },
    items: incoming.items || existing.items,
    created_at: existing.created_at,
    invoice_date: existing.invoice_date || incoming.invoice_date,
    firma_id: existing.firma_id,
    donem_id: existing.donem_id,
    customer_id: incoming.customer_id || existing.customer_id,
    cashier: (incoming as { cashier?: string }).cashier || (existing as { cashier?: string }).cashier,
  } as Invoice;
}

async function rewriteCashAfterInvoiceUpdate(
  cashInv: Invoice,
  existingFull: Invoice,
  cashSnap: CashLineSnapshotRow[],
  cashSnapFiche: string,
  cashSnapOpts: { firmNr: string; periodNr: string },
  firmNr: string,
  periodNr: string,
  applyLedger: boolean,
): Promise<void> {
  if (applyLedger) {
    try {
      await applyInvoiceLedgerSideEffects(cashInv, firmNr, periodNr);
    } catch (e) {
      console.warn('[InvoicesAPI] update ledger apply:', e);
    }
  }
  try {
    if (
      cashSnap.length > 0
      && invoiceUpdateShouldRestoreCashSnapshot(existingFull, cashInv)
      && !(await saleFicheHasCashLines(cashSnapFiche || String(cashInv.invoice_no || ''), cashSnapOpts))
    ) {
      await restoreCashLinesSnapshot(cashSnap, cashSnapOpts);
    }
  } catch (e) {
    console.warn('[InvoicesAPI] update cash restore:', e);
  }
  try {
    await ensureCashRegisterLineAfterInvoiceUpdate(cashInv, firmNr, periodNr);
  } catch (e) {
    console.warn('[InvoicesAPI] update cash ensure:', e);
  }
}

async function snapshotCashLinesForSaleFiche(
  ficheNo: string,
  opt: { firmNr: string; periodNr: string },
): Promise<CashLineSnapshotRow[]> {
  const trimmed = String(ficheNo || '').trim();
  if (!trimmed) return [];
  const likePat = `${trimmed}-%`;
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./postgrestClient');
      const fn = String(opt.firmNr).trim().padStart(3, '0').slice(0, 10);
      const pn = String(opt.periodNr).trim().padStart(2, '0').slice(0, 10);
      const cashPath = `/rex_${fn}_${pn}_cash_lines`;
      const selectCols = 'register_id,amount,sign,fiche_no,date,definition,transaction_type,customer_id,party_id,payment_method,cashier,created_by_user_id,currency_code,exchange_rate,f_amount';
      const exact = await postgrest.get<CashLineSnapshotRow[]>(
        cashPath,
        { select: selectCols, fiche_no: `eq.${trimmed}`, limit: '500' },
        { schema: 'public' },
      );
      let prefixed: CashLineSnapshotRow[] = [];
      try {
        const prefRows = await postgrest.get<CashLineSnapshotRow[]>(
          cashPath,
          { select: selectCols, fiche_no: `like.${trimmed}-*`, limit: '500' },
          { schema: 'public' },
        );
        prefixed = Array.isArray(prefRows) ? prefRows : [];
      } catch (prefErr) {
        console.warn('[InvoicesAPI] cash snapshot prefix (rest):', prefErr);
      }
      const byFiche = new Map<string, CashLineSnapshotRow>();
      for (const row of [...(Array.isArray(exact) ? exact : []), ...prefixed]) {
        const key = String(row?.fiche_no || '').trim();
        if (key) byFiche.set(key, row);
      }
      return [...byFiche.values()];
    } catch (e) {
      console.warn('[InvoicesAPI] cash snapshot (rest):', e);
      return [];
    }
  }
  try {
    const { rows } = await postgres.query<CashLineSnapshotRow>(
      `SELECT register_id, amount, sign, fiche_no, date, definition, transaction_type,
              customer_id, party_id, payment_method, cashier, created_by_user_id,
              currency_code, exchange_rate, f_amount
         FROM cash_lines
        WHERE fiche_no::text = $1::text OR fiche_no::text LIKE $2::text`,
      [trimmed, likePat],
      { firmNr: opt.firmNr, periodNr: opt.periodNr },
    );
    return Array.isArray(rows) ? rows : [];
  } catch (e) {
    console.warn('[InvoicesAPI] cash snapshot (sql):', e);
    return [];
  }
}

async function saleFicheHasCashLines(
  ficheNo: string,
  opt: { firmNr: string; periodNr: string },
): Promise<boolean> {
  const rows = await snapshotCashLinesForSaleFiche(ficheNo, opt);
  return rows.length > 0;
}

async function restoreCashLineCariAfterSnapshot(
  line: CashLineSnapshotRow,
  firmNr: string,
): Promise<void> {
  const tt = String(line.transaction_type || '').toUpperCase().trim();
  if (tt !== 'CH_TAHSILAT' && tt !== 'CH_ODEME') return;
  const amt = Math.abs(parseFloat(String(line.amount ?? 0)) || 0);
  if (!amt) return;
  const custId = line.customer_id && isValidUuid(line.customer_id) ? String(line.customer_id) : '';
  if (!custId) return;
  const applied = cariCashStoredBalanceDelta(amt, tt, 'customer');
  if (!applied) return;
  await customerAPI.addBalance(custId, applied).catch((e) => {
    console.warn('[InvoicesAPI] kasa satırı cari geri yükleme:', e);
  });
}

/**
 * Fatura düzenlemesi kasayı sildikten sonra satır yoksa yeniden yazar.
 * Snapshot boş olsa da peşin nakit/kart fiş kasasız kalmaz.
 */
async function ensureCashRegisterLineAfterInvoiceUpdate(
  merged: Invoice,
  firmNr: string,
  periodNr: string,
): Promise<void> {
  if (!merged) return;
  if ((merged as Invoice & { is_cancelled?: boolean }).is_cancelled === true) return;
  if (isInvoiceCancelledStatus(String(merged.status || ''))) return;
  if (!invoiceStillPostsCashRegister(merged)) return;
  const ficheNo = String(merged.invoice_no || '').trim();
  if (!ficheNo) return;
  const opts = buildCashLinePgOpts(firmNr, periodNr);
  if (await saleFicheHasCashLines(ficheNo, opts)) return;
  await writeCashRegisterLineForInvoice(merged, firmNr, { rewriteAfterRevert: true });
}

/** Güncelleme kasa satırını sildiyse ve fatura hâlâ peşinse önceki satırı geri koy. */
async function restoreCashLinesSnapshot(
  rows: CashLineSnapshotRow[],
  opt: { firmNr: string; periodNr: string },
): Promise<void> {
  if (!rows.length) return;
  const firmPad = String(opt.firmNr).padStart(3, '0');
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const pn = String(opt.periodNr).padStart(2, '0');
    const cashPath = `/rex_${firmPad}_${pn}_cash_lines`;
    const regPath = `/rex_${firmPad}_cash_registers`;
    for (const line of rows) {
      const ficheNo = String(line.fiche_no || '').trim();
      const registerId = line.register_id ? String(line.register_id) : '';
      const amount = Math.abs(parseFloat(String(line.amount ?? 0)) || 0);
      const sign = parseInt(String(line.sign ?? 1), 10) || 1;
      if (!ficheNo || !registerId || !(amount > 0)) continue;
      try {
        await postgrest.post(cashPath, {
          firm_nr: String(opt.firmNr),
          period_nr: String(opt.periodNr),
          register_id: registerId,
          fiche_no: ficheNo,
          date: normalizeCashLineTimestamptz(line.date),
          amount,
          sign,
          definition: line.definition || '',
          transaction_type: line.transaction_type || 'KASA_GIRIS',
          customer_id: line.customer_id || null,
          party_id: line.party_id || null,
          payment_method: line.payment_method || null,
          currency_code: line.currency_code || 'YEREL',
          exchange_rate: Number(line.exchange_rate) || 1,
          f_amount: Number(line.f_amount) || 0,
        }, { schema: 'public', prefer: 'return=minimal' });
      } catch (e) {
        console.warn('[InvoicesAPI] cash restore insert (rest):', e);
        continue;
      }
      const delta = amount * sign;
      try {
        const cur = await postgrest.get<any[]>(
          regPath,
          { select: 'balance', id: `eq.${registerId}`, limit: 1 },
          { schema: 'public' },
        );
        const balance = Number(Array.isArray(cur) ? cur[0]?.balance : 0) || 0;
        await postgrest.patch(
          `${regPath}?id=eq.${encodeURIComponent(registerId)}`,
          { balance: balance + delta },
          { schema: 'public', prefer: 'return=minimal' },
        );
      } catch (e) {
        console.warn('[InvoicesAPI] cash restore balance (rest):', e);
      }
      await restoreCashLineCariAfterSnapshot(line, opt.firmNr);
    }
    return;
  }

  for (const line of rows) {
    const ficheNo = String(line.fiche_no || '').trim();
    const registerId = line.register_id ? String(line.register_id) : '';
    const amount = Math.abs(parseFloat(String(line.amount ?? 0)) || 0);
    const sign = parseInt(String(line.sign ?? 1), 10) || 1;
    if (!ficheNo || !registerId || !(amount > 0)) continue;
    try {
      await postgres.query(
        `INSERT INTO cash_lines (
           firm_nr, period_nr, register_id, fiche_no, date, amount, sign,
           definition, transaction_type, customer_id, party_id,
           currency_code, exchange_rate, f_amount, payment_method
         ) VALUES (
           $1::text, $2::text, $3::text::uuid, $4::text, $5::text, $6::numeric, $7::integer,
           $8::text, $9::text, $10::text::uuid, $11::text::uuid,
           $12::text, $13::numeric, $14::numeric, $15::text
         )
         ON CONFLICT (fiche_no) DO NOTHING`,
        [
          String(opt.firmNr),
          String(opt.periodNr),
          registerId,
          ficheNo,
          normalizeCashLineTimestamptz(line.date),
          amount,
          sign,
          line.definition || '',
          line.transaction_type || 'KASA_GIRIS',
          line.customer_id || null,
          line.party_id || null,
          line.currency_code || 'YEREL',
          Number(line.exchange_rate) || 1,
          Number(line.f_amount) || 0,
          line.payment_method || null,
        ],
        { firmNr: opt.firmNr, periodNr: opt.periodNr },
      );
    } catch (e) {
      console.warn('[InvoicesAPI] cash restore insert (sql):', e);
      continue;
    }
    const delta = amount * sign;
    await postgres.query(
      `UPDATE cash_registers SET balance = COALESCE(balance, 0)::numeric + $1::numeric WHERE id = $2::uuid`,
      [String(delta), registerId],
      { firmNr: opt.firmNr },
    ).catch((e) => {
      console.warn('[InvoicesAPI] cash restore balance (sql):', e);
    });
    await restoreCashLineCariAfterSnapshot(line, opt.firmNr);
  }
}

/** ERP soft-delete sonrası güzellik satışı + sadakat geri alma (orphan KPI/geçmiş önler). */
async function voidBeautySalesForDeletedInvoice(opts: {
  invoiceNo?: string | null;
  notes?: string | null;
}): Promise<void> {
  try {
    const { beautyService } = await import('../beautyService');
    await beautyService.voidBeautySalesLinkedToErpInvoice(opts);
  } catch (e) {
    console.warn('[InvoicesAPI] Bağlı beauty_sales iptal edilemedi:', e);
  }
}

/**
 * Firma kodu: önce faturadan gelen değer (seçili firma), yoksa oturumdaki ERP_SETTINGS.
 * `v ?? ERP_SETTINGS` zincirinde `''` atlanmazdı → yanlışlıkla boş string ile '001'e düşmez;
 * firma değişince fatura `firma_id` güncellenmediyse en azından aktif oturum firması kullanılır.
 */
function normalizeFirmNrForRow(v: string | number | undefined | null): string {
  const fromInvoice = isNonEmptyScalar(v) ? String(v).trim() : '';
  const fromSession = String(ERP_SETTINGS.firmNr ?? '').trim();
  const raw = fromInvoice || fromSession;
  if (!raw) {
    console.warn(
      '[InvoicesAPI] Firma numarası yok: fatura firma_id ve ERP_SETTINGS.firmNr boş. rex_* eşleşmesi için 001 kullanılıyor — config kontrol edin.'
    );
    return '001';
  }
  return raw.padStart(3, '0').slice(0, 10);
}

function normalizePeriodNrForRow(v: string | number | undefined | null): string {
  const fromInvoice = isNonEmptyScalar(v) ? String(v).trim() : '';
  const fromSession = String(ERP_SETTINGS.periodNr ?? '').trim();
  const raw = fromInvoice || fromSession;
  if (!raw) {
    console.warn(
      '[InvoicesAPI] Dönem numarası yok: fatura donem_id ve ERP_SETTINGS.periodNr boş. 01 kullanılıyor.'
    );
    return '01';
  }
  return raw.padStart(2, '0').slice(0, 10);
}

/** Logo hizmet belge trcode — Alınan (4) / Verilen (9). Ürün Alış/Satış listelerinden ayrılır. */
export const SERVICE_DOC_TRCODES: readonly number[] = [4, 9];

/** Logo trcode grupları — getPaginated SQL ile birebir; liste ekranı istemci filtresi burayı kullanmalı (INVOICE_TYPES ile değil). */
export const TRCODES_BY_INVOICE_CATEGORY: Record<string, readonly number[]> = {
  // trcode 6 = Alış İade → Iade (Alis'ten çıkarıldı; 2026-09-01 kasap
  // BADIA skandalı: trcode 6 purchase_invoice olarak işaretleniyordu,
  // alış iade tedarikçi bakiyesini artırıyordu).
  // trcode 4 = Alınan Hizmet → yalnızca Hizmet (Alış ürün listesine karışmasın).
  // trcode 9 = Verilen Hizmet → yalnızca Hizmet (Satış ürün listesine karışmasın).
  Alis: [1, 5, 13, 26, 41, 42],
  Satis: [7, 8, 14, 29, 30, 31, 32],
  Iade: [2, 3, 6],
  Irsaliye: [10, 11, 12, 13, 25],
  Siparis: [20, 21],
  Teklif: [30, 31],
  Hizmet: [4, 9, 21, 24]
};

function normalizeInvoiceCategoryKey(invoiceCategory?: string): string | undefined {
  const raw = String(invoiceCategory || '').trim();
  if (!raw) return undefined;
  const key = raw.toLocaleLowerCase('tr');
  if (['alis', 'alış', 'purchase', 'purchases', 'buy'].includes(key)) return 'Alis';
  if (['satis', 'satış', 'sales', 'sale'].includes(key)) return 'Satis';
  if (['iade', 'return', 'returns'].includes(key)) return 'Iade';
  if (['irsaliye', 'waybill', 'dispatch'].includes(key)) return 'Irsaliye';
  if (['siparis', 'sipariş', 'order', 'orders'].includes(key)) return 'Siparis';
  if (['teklif', 'quote', 'quotation'].includes(key)) return 'Teklif';
  if (['hizmet', 'service', 'services'].includes(key)) return 'Hizmet';
  return raw;
}

function defaultFicheTypeByCategory(invoiceCategory?: string): string | null {
  switch (invoiceCategory) {
    case 'Alis':
      return 'purchase_invoice';
    case 'Satis':
      return 'sales_invoice';
    case 'Iade':
      return 'return_invoice';
    case 'Irsaliye':
      return 'waybill';
    case 'Siparis':
      return 'order';
    case 'Teklif':
      return 'quote';
    case 'Hizmet':
      // Hizmet satırları farklı trcode varyantlarıyla gelebiliyor; en yaygın başlık sales_invoice.
      return 'sales_invoice';
    default:
      return null;
  }
}

function legacyFicheTypesByCategory(invoiceCategory?: string): string[] {
  switch (invoiceCategory) {
    case 'Alis':
      return ['purchase_invoice', 'A'];
    case 'Satis':
      return ['sales_invoice', 'S'];
    case 'Iade':
      return ['return_invoice', 'I'];
    default: {
      const fallback = defaultFicheTypeByCategory(invoiceCategory);
      return fallback ? [fallback] : [];
    }
  }
}

function legacyFicheTypesByInvoiceType(invoiceType?: number | null): string[] {
  switch (Number(invoiceType || 0)) {
    case 1:
      return ['purchase_invoice', 'A'];
    case 8:
      return ['sales_invoice', 'S'];
    // trcode 2/3/6 iade (return_invoice); 3 Logo sales_return, 6 purchase_return, 2 genel iade
    case 2:
    case 3:
    case 6:
      return ['return_invoice', 'I'];
    default:
      return [];
  }
}

/**
 * Aynı fiche_type=return_invoice paylaşan kardeş iade trcode'ları.
 * invoiceType=3 filtresi yalnızca `fiche_type IN (return_invoice)` ile açılırsa
 * alış iadesi (trcode 6) günlük satış raporuna pozitif ciro olarak sızıyordu.
 */
export function excludedSiblingReturnTrcodes(invoiceType?: number | null): number[] {
  const t = Number(invoiceType || 0);
  if (t === 6) return [2, 3];
  if (t === 3) return [6];
  if (t === 2) return [3, 6];
  return [];
}

/** Birden fazla modül kategorisi için trcode / fiche_type birleşimi (liste API filtresi). */
function trcodeAndFicheTypesForCategories(categories: string[]): {
  trcodes: number[];
  ficheTypes: string[];
  includesAlis: boolean;
  /** Ürün Alış/Satış listesinde hizmet belgelerini fiche_type OR dalından hariç tut */
  excludeServiceDocs: boolean;
} {
  const trcodeSet = new Set<number>();
  const ficheSet = new Set<string>();
  let includesAlis = false;
  let includesSatis = false;
  let includesHizmet = false;
  for (const raw of categories) {
    const key = normalizeInvoiceCategoryKey(raw);
    if (!key) continue;
    if (key === 'Alis') includesAlis = true;
    if (key === 'Satis') includesSatis = true;
    if (key === 'Hizmet') includesHizmet = true;
    for (const tc of TRCODES_BY_INVOICE_CATEGORY[key] || []) trcodeSet.add(tc);
    for (const ft of legacyFicheTypesByCategory(key)) ficheSet.add(ft);
  }
  return {
    trcodes: [...trcodeSet],
    ficheTypes: [...ficheSet],
    includesAlis,
    // Hizmet menüsü açıkken 4/9 zaten trcode listesinde; ürün Alış/Satış'ta fiche OR sızıntısını kes
    excludeServiceDocs: (includesAlis || includesSatis) && !includesHizmet,
  };
}

export function deriveFicheTypeFromTrcode(trcode: number): string {
  // trcode 6 = Alış İade (Logo: purchase_return) → return_invoice
  // trcode 2/3 = Satış/Satış İade → return_invoice (geriye uyumlu)
  // trcode 13 hem alış hem irsaliye listesinde görünebilir; kategori
  // katmanı (resolveTrcodeFromInvoice + invoice_category) ile ayrışır.
  if ([1, 4, 5, 13, 26, 41, 42].includes(trcode)) return 'purchase_invoice';
  if ([7, 8, 9, 14, 29, 30, 31, 32].includes(trcode)) return 'sales_invoice';
  if ([2, 3, 6].includes(trcode)) return 'return_invoice';
  if ([10, 11, 12, 25].includes(trcode)) return 'waybill';
  if ([20, 21].includes(trcode)) return 'order';
  if ([30, 31].includes(trcode)) return 'quote';
  return 'sales_invoice';
}

function resolveTrcodeFromInvoice(inv: Invoice): number {
  const tr = (inv as Invoice & { trcode?: number }).trcode;
  const t = Number(inv.invoice_type ?? tr ?? 0);
  if (t) return t;
  switch (inv.invoice_category) {
    case 'Alis':
      return 1;
    case 'Satis':
      return 8;
    case 'Iade':
      return 3;
    case 'Hizmet':
      return 9;
    default:
      return 8;
  }
}

/** Alış / Alınan Hizmet (trcode 4) / Alış İade — tedarikçi cari tarafı */
export function invoiceIsPurchaseLedgerSide(inv: Invoice): boolean {
  return isInvoicePurchaseSide({
    category: inv.invoice_category,
    code: resolveTrcodeFromInvoice(inv),
    name: String((inv as { invoice_type_name?: string }).invoice_type_name || ''),
  });
}

/** Veresiye faturada bakiye hangi tabloya yazılır */
export function resolveInvoiceBalanceLedgerTarget(
  inv: Invoice,
  paymentMethod?: string | null,
): 'supplier' | 'customer' | 'none' {
  const pm = paymentMethod ?? (inv as { payment_method?: string }).payment_method;
  const trcode = resolveTrcodeFromInvoice(inv);
  const ficheType = deriveFicheTypeFromTrcode(trcode);
  if (invoiceIsPurchaseLedgerSide(inv) && paymentMethodImpliesSupplierDebt(pm)) {
    return 'supplier';
  }
  if (
    (inv.invoice_category === 'Satis' ||
      (inv.invoice_category === 'Hizmet' && !invoiceIsPurchaseLedgerSide(inv))) &&
    paymentMethodImpliesCustomerDebt(pm)
  ) {
    return 'customer';
  }
  if (inv.invoice_category === 'Iade' && (trcode === 3 || ficheType === 'return_invoice')) {
    return 'customer';
  }
  return 'none';
}

/** Alış faturasında tedarikçi borcuna yazılacak tutar — promosyon/indirim satırları hariç */
export function computeInvoiceSupplierPayableAmount(inv: Invoice): number {
  if (!invoiceIsPurchaseLedgerSide(inv)) return Number(inv.total_amount || 0);
  if (inv.items?.length) {
    return inv.items.reduce((sum, item) => sum + invoiceLinePayableNetAmount(item as any), 0);
  }
  return Number(inv.total_amount || 0);
}

function invoiceLedgerBalanceAmount(inv: Invoice): number {
  return invoiceIsPurchaseLedgerSide(inv)
    ? computeInvoiceSupplierPayableAmount(inv)
    : Number(inv.total_amount || 0);
}

function invoiceItemAffectsStock(item: Record<string, unknown>, category: string | undefined): boolean {
  return isInvoiceStockLineType(String(item.type ?? ''), category);
}

/** Ürün UUID → stok değişimi (oluşturma ile aynı kurallar) */
async function collectInvoiceStockDeltasByProduct(inv: Invoice, trcode: number): Promise<Map<string, number>> {
  const category =
    inv.invoice_category ||
    inferInvoiceCategoryFromDbRow({
      trcode,
      fiche_type: (inv as any).fiche_type,
      invoice_type: inv.invoice_type,
    });
  const deltas = new Map<string, number>();
  if (!inv.items?.length || !category) return deltas;

  for (const item of inv.items) {
    if (!invoiceItemAffectsStock(item as Record<string, unknown>, category)) continue;
    // UUID productId öncelikli — display code ile yanlış eşleşme / resolve miss önlenir
    const productId =
      resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown }) ||
      item.productId ||
      item.code;
    if (!productId) continue;
    const baseQty = invoiceLineStockQuantity(item as Record<string, unknown>);
    const stockModifier = invoiceLineStockDelta(category, Number(trcode), baseQty);
    if (stockModifier === 0) continue;

    const prod = await resolveProductForStockLine(String(productId).trim());
    if (!prod) continue;
    deltas.set(prod.id, (deltas.get(prod.id) || 0) + stockModifier);
  }
  return deltas;
}

async function assertStockDecreasesAllowed(deltas: Map<string, number>): Promise<void> {
  const decreaseEntries = [...deltas.entries()].filter(([, d]) => d < 0);
  if (decreaseEntries.length === 0) return;
  if (!(await isBlockNegativeStockSaleEnabledAsync())) return;

  const hits: InsufficientStockHit[] = [];
  for (const [id, delta] of decreaseEntries) {
    const p = await productAPI.getById(id);
    if (!p || isStockExemptFromSaleGuard(p)) continue;
    const available = Number(p.stock ?? 0);
    const requested = Math.abs(delta);
    const projected = available + delta;
    if (projected < 0) {
      hits.push({
        productId: id,
        name: String(p.name || id),
        availableStock: available,
        requestedQty: requested,
        projectedStock: projected,
      });
    }
  }
  if (hits.length === 0) return;
  throw new Error(formatInsufficientStockMessage(hits, stockSaleTmFallback));
}

async function applyProductStockDeltaMap(
  deltas: Map<string, number>,
  queryOpts?: { firmNr: string; periodNr: string },
  opts?: { skipNegativeStockGuard?: boolean }
): Promise<void> {
  if (deltas.size === 0) return;
  // İptal/silme geri alımında negatif stok koruması uygulanmaz — aksi halde alış
  // faturası silinirken stok düşümü engellenir ve kart stoğu "hayalet" kalır.
  if (!opts?.skipNegativeStockGuard) {
    await assertStockDecreasesAllowed(deltas);
  }

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    await Promise.all(
      [...deltas.entries()].map(async ([id, delta]) => {
        if (!delta) return;
        const p = await productAPI.getById(id);
        if (!p) return;
        // Negatif stok clamp yok — önceki fix korunur (Math.max(0, …) kullanılmaz).
        await productAPI.updateStock(id, Number(p.stock ?? 0) + delta);
      })
    );
  } else {
    await Promise.all(
      [...deltas.entries()].map(async ([id, delta]) => {
        if (!delta) return;
        await postgres.query(
          `UPDATE products SET stock = COALESCE(stock::numeric, 0) + $1::numeric WHERE id = $2::uuid`,
          [delta, id],
          queryOpts
        );
      })
    );
  }
}

function invoiceHeaderFieldsRecord(inv: Invoice | null | undefined): Record<string, unknown> {
  const hf = inv?.header_fields;
  if (hf && typeof hf === 'object' && !Array.isArray(hf)) {
    return { ...(hf as Record<string, unknown>) };
  }
  return {};
}

function invoiceStockAlreadyReverted(inv: Invoice | null | undefined): boolean {
  return invoiceHeaderFieldsRecord(inv).stock_reverted === true;
}

/** Fatura iptal/silmede ürün kartı stoğunu oluşturma etkisinin tersi ile güncelle */
async function revertInvoiceStockSideEffects(
  existing: Invoice,
  firmNr: string,
  periodNr: string
): Promise<void> {
  const trcode = resolveTrcodeFromInvoice(existing);
  const deltas = await collectInvoiceStockDeltasByProduct(existing, trcode);
  if (deltas.size === 0) {
    if (existing.items?.length) {
      console.warn('[InvoicesAPI] Stok geri alma: satır var ama stok deltası 0', {
        id: existing.id,
        category: existing.invoice_category,
        trcode,
        itemCount: existing.items.length,
      });
    }
    return;
  }
  const neg = new Map<string, number>();
  deltas.forEach((v, k) => neg.set(k, -v));
  await applyProductStockDeltaMap(neg, { firmNr, periodNr }, { skipNegativeStockGuard: true });
}

async function markInvoiceStockReverted(
  id: string,
  firmNr: string,
  periodNr: string,
  prevHeaderFields?: unknown
): Promise<void> {
  const sid = String(id || '').trim();
  if (!sid) return;
  const fn = normalizeFirmNrForRow(firmNr);
  const pn = normalizePeriodNrForRow(periodNr);

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./postgrestClient');
      const salesPath = `/rex_${fn}_${pn}_sales`;
      let base =
        prevHeaderFields && typeof prevHeaderFields === 'object' && !Array.isArray(prevHeaderFields)
          ? { ...(prevHeaderFields as Record<string, unknown>) }
          : {};
      try {
        const cur = await postgrest.get<any[]>(
          salesPath,
          { select: 'header_fields', id: `eq.${sid}`, limit: 1 },
          { schema: 'public' }
        );
        const row = Array.isArray(cur) ? cur[0] : null;
        if (row?.header_fields && typeof row.header_fields === 'object') {
          base = { ...(row.header_fields as Record<string, unknown>), ...base };
        }
      } catch {
        /* mevcut header okunamazsa prev ile devam */
      }
      const nextHf = { ...base, stock_reverted: true };
      await postgrest.patch(
        `${salesPath}?id=eq.${encodeURIComponent(sid)}`,
        { header_fields: nextHf, updated_at: new Date().toISOString() },
        { schema: 'public', prefer: 'return=minimal' }
      );
    } catch (e) {
      console.warn('[InvoicesAPI] stock_reverted flag (PostgREST):', e);
    }
    return;
  }

  try {
    await postgres.query(
      `UPDATE sales
       SET header_fields = COALESCE(header_fields, '{}'::jsonb) || $2::jsonb,
           updated_at = NOW()
       WHERE id::text = $1::text`,
      [sid, JSON.stringify({ stock_reverted: true })],
      { firmNr: fn, periodNr: pn }
    );
  } catch (e) {
    console.warn('[InvoicesAPI] stock_reverted flag:', e);
  }
}

function invoiceCashInputFromInvoice(inv: Invoice): InvoiceCashInput {
  const headerFields = (inv as { header_fields?: unknown }).header_fields;
  const header = headerFields && typeof headerFields === 'object' && !Array.isArray(headerFields)
    ? headerFields as Record<string, unknown>
    : {};
  const payments = Array.isArray(header.payments) ? header.payments as InvoiceCashInput['payments'] : [];
  return {
    category: inv.invoice_category,
    trcode: Number((inv as { trcode?: number }).trcode ?? inv.invoice_type ?? 0),
    name: String((inv as { invoice_type_name?: string; fiche_type?: string }).invoice_type_name
      || (inv as { fiche_type?: string }).fiche_type
      || ''),
    paymentMethod: (inv as { payment_method?: string }).payment_method,
    payments,
    netAmount: Number(inv.total_amount || 0),
    discount: Number((inv as { discount?: number }).discount || 0),
    cashRegisterId: (inv as { cash_register_id?: string }).cash_register_id,
    headerCashRegisterId: header.cash_register_id as string | null,
    isDeposit: header.is_deposit === true,
  };
}

/** `mult=1` oluşturma etkisi; `mult=-1` geri alma (fatura güncellemede eski kayıt) */
async function applyInvoiceBalanceSideEffectsSql(
  inv: Invoice,
  firmNr: string,
  queryOpts: { firmNr: string; periodNr: string },
  mult: 1 | -1 = 1
): Promise<void> {
  const accountId = inv.customer_id || inv.supplier_id;
  const salePm = (inv as any).payment_method as string | undefined;
  if (!accountId || !isValidUuid(String(accountId))) return;
  const baseAmt = invoiceLedgerBalanceAmount(inv);
  if (!baseAmt || Number.isNaN(baseAmt)) return;
  const amount = baseAmt * mult;
  const trcode = resolveTrcodeFromInvoice(inv);
  const ficheType = deriveFicheTypeFromTrcode(trcode);
  const target = resolveInvoiceBalanceLedgerTarget(inv, salePm);
  const returnDelta = invoiceReturnStoredBalanceDelta(invoiceCashInputFromInvoice(inv));
  if (returnDelta) {
    const customerDelta = returnDelta.customer * mult;
    const supplierDelta = returnDelta.supplier * mult;
    if (customerDelta) {
      await postgres
        .query(
          `UPDATE customers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
          [customerDelta, accountId, firmNr],
          queryOpts
        )
        .catch(() => {});
    }
    if (supplierDelta) {
      await postgres
        .query(`UPDATE suppliers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid`, [supplierDelta, accountId], queryOpts)
        .catch(() => {});
    }
    return;
  }

  if (target === 'customer' && inv.invoice_category !== 'Iade') {
    await postgres
      .query(
        `UPDATE customers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
        [amount, accountId, firmNr],
        queryOpts
      )
      .catch(() => {});
  } else if (target === 'supplier') {
    await postgres
      .query(`UPDATE suppliers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid`, [amount, accountId], queryOpts)
      .catch(() => {});
  } else if (inv.invoice_category === 'Iade') {
    if (trcode === 3 || ficheType === 'return_invoice') {
      const { rowCount } = await postgres
        .query(
          `UPDATE customers SET balance = COALESCE(balance, 0) - $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
          [amount, accountId, firmNr],
          queryOpts
        )
        .catch(() => ({ rowCount: 0 }));
      if (!rowCount) {
        await postgres
          .query(
            `UPDATE suppliers SET balance = COALESCE(balance, 0) - $1::numeric WHERE id = $2::uuid`,
            [amount, accountId],
            queryOpts
          )
          .catch(() => {});
      }
    }
  }
}

async function revertInvoiceBalanceUpdatesRestApi(inv: Invoice, firmNr: string): Promise<void> {
  const accountId = inv.customer_id || inv.supplier_id;
  if (!accountId || !isValidUuid(String(accountId))) return;
  const amt = invoiceLedgerBalanceAmount(inv);
  if (!amt || Number.isNaN(amt)) return;
  const trcode = resolveTrcodeFromInvoice(inv);
  const ficheType = deriveFicheTypeFromTrcode(trcode);
  const salePm = (inv as any).payment_method as string | undefined;
  const target = resolveInvoiceBalanceLedgerTarget(inv, salePm);
  const returnDelta = invoiceReturnStoredBalanceDelta(invoiceCashInputFromInvoice(inv));
  if (returnDelta) {
    if (returnDelta.customer) await customerAPI.addBalance(String(accountId), -returnDelta.customer);
    if (returnDelta.supplier) await adjustSupplierBalanceDeltaPostgrest(String(accountId), -returnDelta.supplier, firmNr);
    return;
  }

  if (target === 'customer' && inv.invoice_category !== 'Iade') {
    await customerAPI.addBalance(accountId, -amt);
    return;
  }
  if (target === 'supplier') {
    await adjustSupplierBalanceDeltaPostgrest(accountId, -amt, firmNr);
    return;
  }
  if (inv.invoice_category === 'Iade') {
    if (trcode === 3 || ficheType === 'return_invoice') {
      const ok = await customerAPI.addBalance(accountId, amt);
      if (!ok) await adjustSupplierBalanceDeltaPostgrest(accountId, amt, firmNr);
    }
  }
}

async function revertInvoiceLedgerSideEffects(existing: Invoice, firmNr: string, periodNr: string): Promise<void> {
  await revertInvoiceStockSideEffects(existing, firmNr, periodNr);

  const queryOpts = { firmNr, periodNr };
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    await revertInvoiceBalanceUpdatesRestApi(existing, firmNr);
  } else {
    await applyInvoiceBalanceSideEffectsSql(existing, firmNr, queryOpts, -1);
  }

  const cashOpts = buildCashLinePgOpts(firmNr, periodNr);
  const ficheNo = String(existing.invoice_no || '').trim();
  if (ficheNo) {
    await removeCashRegisterLinesForSaleFiche(ficheNo, cashOpts);
  }
}

async function writeAccountMovementsForInvoice(inv: Invoice, firmNr: string): Promise<void> {
  // ===========================================================================
  // Cari simetri (account_movements) — 16.10.2026 kök düzeltmesi
  // ===========================================================================
  // Kök neden (DUBLE BEA-2026-MVAZ674A senaryosu, 16.10.2026):
  //   `invoicesAPI.create` müşteri/tedarikçi seçili olsa bile nakit/kart
  //   ödemelerde `account_movements` tablosuna SATIR YAZMIYORDU; yalnızca
  //   `customers.balance` UPDATE ediliyordu. Bu durum cari ekstresi ile kasa
  //   defteri arasında mutabakatsızlığa yol açıyordu.
  //
  // Düzeltme:
  //   - Müşteri/tedarikçi seçiliyse → BORÇ satırı (sign=-1, trcode=7/1/3)
  //   - Nakit/kart peşin ödeme alındıysa → TAHSİLAT satırı (sign=+1, trcode=3)
  //   - İade faturası → ters yön
  //   - Veresiye → yalnız borç (cari'de borç kalır)
  //   - Idempotent: ref_id = hash(fiche_no + 'debt'|'credit') UNIQUE
  //
  // Muhasebeci gözüyle (90 yıllık kıdemli denetim):
  //   - Her ticari işlem çift taraflı kayıt gerektirir
  //   - Borç = müşteri/tedarikçi alacağı, alacak = ödeme/tahsilat
  //   - Net = müşterinin/tedarikçinin gerçek bakiyesi
  //   - cash_lines ↔ account_movements simetrisi zorunlu (kasa defteri mutabakatı)
  // ===========================================================================
  const periodNr = normalizePeriodNrForRow(
    (inv as any).donem_id ?? (inv as any).period_nr ?? ERP_SETTINGS.periodNr,
  );
  const totalAmount = Math.abs(Number(inv.total_amount || 0));
  if (
    !Number.isFinite(totalAmount)
    || totalAmount <= 0
    || String(inv.status || '').toLowerCase() === 'cancelled'
  ) {
    return;
  }

  // Müşteri/tedarikçi seçili mi?
  const customerId = inv.customer_id && isValidUuid(inv.customer_id) ? String(inv.customer_id) : null;
  const supplierId = inv.supplier_id && isValidUuid(inv.supplier_id) ? String(inv.supplier_id) : null;
  if (!customerId && !supplierId) return;

  const trcode = Number((inv as any).trcode ?? inv.invoice_type ?? 0);
  const purchaseSide = isInvoicePurchaseSide({
    category: inv.invoice_category,
    code: trcode,
    name: String((inv as any).invoice_type_name || (inv as any).fiche_type || ''),
  });
  const isReturn = (() => {
    const cat = String(inv.invoice_category || '').toLocaleLowerCase('tr-TR');
    if (cat === 'iade' || cat === 'return') return true;
    return [2, 3, 6].includes(trcode);
  })();

  // Borç yönü:
  //   Satış (müşteri): müşteri borçlanır → sign=-1 (borç)
  //   Alış (tedarikçi): tedarikçi alacaklanır → sign=+1 (alacak, biz borçlanırız)
  //   İade (müşteri): müşteri alacaklanır → sign=+1
  //   İade (tedarikçi): tedarikçi borçlanır → sign=-1
  const debtSign = (purchaseSide ? !isReturn : isReturn) ? 1 : -1;
  // Tahsilat/ödeme yönü (peşin):
  //   Satış nakit: müşteri alacağı düşer → sign=+1
  //   Alış nakit: tedarikçi borcu düşer → sign=-1
  //   İade (satış iade): müşteriye para çıkar → sign=-1
  //   İade (alış iade): tedarikçiden para gelir → sign=+1
  const cashSign = (purchaseSide ? !isReturn : isReturn) ? -1 : 1;

  // Trcode: 7=perakende satış, 8=toptan satış, 1=alış, 3=iade
  const debtTrcode = isReturn ? 3 : (purchaseSide ? 1 : 7);
  const cashTrcode = isReturn ? 3 : (purchaseSide ? 1 : 7);
  const debtTransactionType = isReturn ? 'RETURN_DEBT' : (purchaseSide ? 'PURCHASE_DEBT' : 'SALES_DEBT');
  const cashTransactionType = isReturn ? 'RETURN_CASH' : (purchaseSide ? 'PURCHASE_CASH' : 'CASH_COLLECT');

  // Fiche_no: payments dağılımında alt fiş numaraları olabilir (BEA-2026-MVAZ674A-T1);
  // bunların hepsi tek cari hareketine denk gelir → ana fiche_no'yu kullan.
  const ficheNo = String(inv.invoice_no || '').trim();
  if (!ficheNo) return;

  // Tarih: aynı yardımcı mantık
  const tarih = normalizeCashLineTimestamptz(inv.created_at || inv.invoice_date);

  const accountMovementsTable = `rex_${firmNr}_${periodNr}_account_movements`;
  const labelPrefix = isReturn
    ? (purchaseSide ? 'Alış iade' : 'Satış iade')
    : (purchaseSide ? 'Alış faturası' : 'Satış faturası');

  // Idempotent ref_id: fiche_no + yön → UNIQUE (ref_id) ile çakışma önlenir
  const debtRefId = `${ficheNo}::debt`;
  const cashRefId = `${ficheNo}::credit`;

  // 1) BORÇ SATIRI
  try {
    await postgres.query(
      `INSERT INTO ${accountMovementsTable}
          (firm_nr, period_nr, customer_id, supplier_id, fiche_no, date,
           amount, sign, trcode, module_nr, definition, transaction_type,
           ref_id, created_at)
       VALUES
          ($1, $2, $3::uuid, $4::uuid, $5, $6::timestamptz,
           $7, $8, $9, 4, $10, $11,
           $12, NOW())
       ON CONFLICT (ref_id) WHERE ref_id IS NOT NULL DO NOTHING`,
      [
        firmNr,
        periodNr,
        customerId,
        supplierId,
        ficheNo,
        tarih,
        totalAmount,
        debtSign,
        debtTrcode,
        `${labelPrefix} — ${ficheNo} (cari borç)`,
        debtTransactionType,
        debtRefId,
      ]
    );
  } catch (e: any) {
    console.warn('[InvoicesAPI] account_movements borç satırı yazılamadı:', {
      error: e?.message || String(e),
      invoice_no: ficheNo,
    });
  }

  // 2) TAHSİLAT/ÖDEME SATIRI (yalnızca nakit/kart peşin ödeme varsa)
  const paymentMethodRaw = String(
    (inv as any).payment_method
    || (inv as any).header_fields?.payments?.[0]?.method
    || '',
  ).toLowerCase().trim();
  const headerFields = (inv as any)?.header_fields ?? {};
  const paymentsRaw = Array.isArray(headerFields.payments) ? headerFields.payments : [];
  // Peşin ödenen kısım: Σ(payments[]) peşin olanlar
  const isMixedCredit = paymentsRaw.some((r: { method?: string }) =>
    paymentMethodImpliesCustomerDebt(String(r?.method || '')),
  );
  // Tamamen veresiye ise alacak yazılmaz (cari'de borç kalır)
  if (isMixedCredit && !paymentMethodImpliesCashInKasa(paymentMethodRaw)) {
    // yalnızca veresiye + belki başka peşin yok → alacak yazma
  } else {
    let cashAmount = 0;
    if (paymentsRaw.length > 0) {
      // Çoklu ödeme: yalnızca nakit/kart peşin kısmı
      for (const row of paymentsRaw as Array<{ method?: string; amount?: number }>) {
        const rm = String(row?.method || '').toLowerCase().trim();
        if (isReturn && isDepositLikePaymentMethod(rm)) continue;
        if (paymentMethodImpliesCashInKasa(rm)) {
          cashAmount += Math.abs(Number(row?.amount || 0));
        }
      }
    } else if (paymentMethodImpliesCashInKasa(paymentMethodRaw)) {
      // Tek-ödeme modu: tam tutar peşin
      cashAmount = totalAmount;
    }
    if (isReturn && cashAmount > totalAmount) cashAmount = totalAmount;
    if (cashAmount > 0 && Number.isFinite(cashAmount)) {
      // Ödeme yönü: cashLines simetrisi
      // Satış: sign=+1 (müşteri alacağı azalır / müşteri ödedi)
      // Alış: sign=-1 (tedarikçiye para çıktı)
      // İade: tam tersi
      // cashSign iade yönünü zaten taşır. İkinci kez ters çevirmek nakit iadeyi
      // alacak bırakır (satış iade +1/+1, alış iade −1/−1).
      const finalCashSign = cashSign;
      try {
        await postgres.query(
          `INSERT INTO ${accountMovementsTable}
              (firm_nr, period_nr, customer_id, supplier_id, fiche_no, date,
               amount, sign, trcode, module_nr, definition, transaction_type,
               ref_id, created_at)
           VALUES
              ($1, $2, $3::uuid, $4::uuid, $5, $6::timestamptz,
               $7, $8, $9, 4, $10, $11,
               $12, NOW())
           ON CONFLICT (ref_id) WHERE ref_id IS NOT NULL DO NOTHING`,
          [
            firmNr,
            periodNr,
            customerId,
            supplierId,
            ficheNo,
            tarih,
            cashAmount,
            finalCashSign,
            cashTrcode,
            `${labelPrefix} — ${ficheNo} (peşin tahsilat/ödeme)`,
            cashTransactionType,
            cashRefId,
          ]
        );
      } catch (e: any) {
        console.warn('[InvoicesAPI] account_movements tahsilat satırı yazılamadı:', {
          error: e?.message || String(e),
          invoice_no: ficheNo,
        });
      }
    }
  }
}

async function writeCashRegisterLineForInvoice(
  inv: Invoice,
  firmNr: string,
  opts?: { rewriteAfterRevert?: boolean },
): Promise<void> {
  const returnPlan = planInvoiceCashPosting(invoiceCashInputFromInvoice(inv));
  if (returnPlan.kind === 'sale_return' || returnPlan.kind === 'purchase_return') {
    if (
      String(inv.status || '').toLowerCase() === 'cancelled'
      || !returnPlan.lines.length
    ) {
      return;
    }
    const periodNr = normalizePeriodNrForRow(
      (inv as any).donem_id ?? (inv as any).period_nr ?? ERP_SETTINGS.periodNr,
    );
    const ficheNo = String(inv.invoice_no || '').trim() || `INV-${String(inv.id || '').slice(0, 8)}`;
    const tarih = normalizeCashLineTimestamptz(inv.created_at || inv.invoice_date);
    const accountId = inv.customer_id && isValidUuid(inv.customer_id)
      ? inv.customer_id
      : (inv.supplier_id && isValidUuid(inv.supplier_id) ? inv.supplier_id : null);
    const purchaseReturn = returnPlan.kind === 'purchase_return';
    const cashCustomerId = purchaseReturn ? null : accountId;
    const cashPartyId = purchaseReturn ? accountId : null;
    const isRest = DB_SETTINGS.connectionProvider === 'rest_api'
      && !(IS_TAURI && DB_SETTINGS.activeMode === 'hybrid');
    for (let i = 0; i < returnPlan.lines.length; i++) {
      const line = returnPlan.lines[i];
      const subFicheNo = returnPlan.lines.length > 1 ? `${ficheNo}-${i + 1}` : ficheNo;
      const aciklama = `${line.descriptionPrefix} — ${inv.invoice_no || ''}`.trim();
      try {
        if (isRest) {
          await writeCashRegisterLineRest(
            inv, firmNr, periodNr, [line.registerId], line.amount, subFicheNo, tarih, aciklama,
            cashCustomerId, cashPartyId, line.sign, line.transactionType, line.paymentMethod, true,
          );
        } else {
          await writeCashRegisterLineSql(
            firmNr, periodNr, [line.registerId], line.amount, subFicheNo, tarih, aciklama,
            cashCustomerId, cashPartyId, null, line.sign, line.transactionType, line.paymentMethod,
            { cashier: (inv as { cashier?: unknown }).cashier, createdByUserId: (inv as { created_by_user_id?: unknown }).created_by_user_id },
            true,
          );
        }
      } catch (e: any) {
        console.error('[InvoicesAPI] İade kasa satırı yazılamadı:', {
          error: e?.message || String(e),
          invoice_no: inv.invoice_no,
          register_id: line.registerId,
          sign: line.sign,
          amount: line.amount,
        });
      }
    }
    return;
  }

  // Satış / alış / hizmet (alınan+verilen) peşin → cash_lines; veresiye atlanır.
  const catRaw = String(inv.invoice_category || '').trim();
  const cat = catRaw.toLocaleLowerCase('tr-TR');
  const trcode = Number((inv as any).trcode ?? inv.invoice_type ?? 0);
  const purchaseSide = isInvoicePurchaseSide({
    category: inv.invoice_category,
    code: trcode,
    name: String((inv as any).invoice_type_name || (inv as any).fiche_type || ''),
  });
  const serviceDoc = isServiceInvoiceType({ category: inv.invoice_category, code: trcode });
  const isCashRelevant =
    cat === 'satis' || cat === 'sale' || cat === 'sales' || cat === 'sales_invoice'
    || cat === 'alis' || cat === 'alış' || cat === 'purchase' || cat === 'purchases'
    || cat === 'hizmet' || cat === 'service' || cat === 'services'
    || serviceDoc;
  if (
    !isCashRelevant
    || Number(inv.total_amount || 0) === 0
    || String(inv.status || '').toLowerCase() === 'cancelled'
  ) {
    if (import.meta.env.DEV) {
      console.log('[InvoicesAPI] kasa yazımı atlandı:', {
        invoice_category: inv.invoice_category,
        isCashRelevant,
        payment_method: (inv as any).payment_method,
        total_amount: inv.total_amount,
        status: inv.status,
      });
    }
    return;
  }

  // Alış / alınan hizmet → KASA_CIKIS (−); satış / verilen hizmet → KASA_GIRIS (+)
  const sign = purchaseSide ? -1 : 1;
  const transactionType = purchaseSide ? 'KASA_CIKIS' : 'KASA_GIRIS';
  const labelPrefix = serviceDoc
    ? (purchaseSide ? 'Alınan hizmet faturası' : 'Verilen hizmet faturası')
    : (purchaseSide ? 'Alış faturası' : 'Satış faturası');

  // Çoklu ödeme (Market POS pattern): header_fields.payments doluysa
  // her satır bağımsız bir cash_lines INSERT'i olarak işlenir. Tek-ödeme
  // modunda (payments boş) eski davranış korunur: payment_method nakit/
  // kart ise tek satır yazılır.
  const headerFields = (inv as any)?.header_fields ?? {};
  const paymentsRaw = Array.isArray(headerFields.payments) ? headerFields.payments : null;
  // KasalarModule ile aynı pad: rex_{firma}_{dönem}_cash_lines
  const periodNr = normalizePeriodNrForRow(
    (inv as any).donem_id ?? (inv as any).period_nr ?? ERP_SETTINGS.periodNr,
  );
  const ficheNo = String(inv.invoice_no || '').trim() || `INV-${String(inv.id || '').slice(0, 8)}`;
  // Form UI tarihi dd.MM.yyyy olabilir — TIMESTAMPTZ için YYYY-MM-DD zorunlu
  // Tarih: Postgres `Etc/UTC`'de; kullanıcının local takvim gününü UTC'ye
  // birebir yansıtmak için created_at'i ISO olarak geçiriyoruz. Eski
  // `${ymd}T12:00:00` fallback'i UTC 12:00 olarak parse edildiği için
  // yereldeki tarihi bir önceki güne kaydırıyordu.
  const tarih = normalizeCashLineTimestamptz(inv.created_at || inv.invoice_date);
  const accountId = inv.customer_id && isValidUuid(inv.customer_id)
    ? inv.customer_id
    : (inv.supplier_id && isValidUuid(inv.supplier_id) ? inv.supplier_id : null);
  // Tedarikçi tarafı (alış / alınan hizmet) → party_id; müşteri → customer_id
  // (KasalarModule JOIN: customers←customer_id, suppliers←party_id)
  const cashCustomerId = purchaseSide ? null : accountId;
  const cashPartyId = purchaseSide ? accountId : null;

  // Tek-ödeme fallback aday kasaları (kök alan + header_fields)
  const rootCashRegisterId = isValidUuid((inv as any).cash_register_id)
    ? String((inv as any).cash_register_id)
    : null;
  const headerCashRegisterId = isValidUuid(headerFields.cash_register_id)
    ? String(headerFields.cash_register_id)
    : null;
  const configuredCashRegisterId = isValidUuid((ERP_SETTINGS as any).selected_cash_registers?.[0])
    ? String((ERP_SETTINGS as any).selected_cash_registers[0])
    : null;
  const explicitRegisterIds = [rootCashRegisterId, headerCashRegisterId].filter(Boolean) as string[];
  // Ekranda seçilen kasa varsa başka kasaya ve sabit MERKEZ kasaya düşülmez.
  const strictDefaultRegister = explicitRegisterIds.length > 0;
  const defaultCandidates = (strictDefaultRegister
    ? explicitRegisterIds
    : [configuredCashRegisterId].filter(Boolean)) as string[];

  /**
   * Skandal (2026-09-01, 2. dalga): `rest_api` modunda `postgres.query`
   * SQL köprüsüne bağlıdır; web prod'da SQL erişimi yoksa sessizce
   * başarısız olur → fatura kaydedilir ama kasa satırı yazılmaz.
   *
   * Düzeltme: bağlantı moduna göre dal.
   *  - `db` modu: doğrudan `postgres.query` ile SQL INSERT + UPDATE.
   *  - `rest_api` modu: `postgrest.post` ile `/cash_lines` ve
   *    `/rex_{firm}_cash_registers` endpoint'leri (PostgREST tarafında
   *    UNIQUE(fiche_no) → INSERT'e bırakılır; idempotent için önce
   *    mevcut kayıt aranır, varsa PATCH).
   *
   * Her iki yolda da UNIQUE(fiche_no) çakışması güvenle handle edilir.
   * Hata console.error ile payload bağlamıyla yazılır.
   */
  const isRest = DB_SETTINGS.connectionProvider === 'rest_api'
    && !(IS_TAURI && DB_SETTINGS.activeMode === 'hybrid');

  // Çoklu ödeme: her payment satırı kendi kasa INSERT'ini yapar.
  if (paymentsRaw && paymentsRaw.length > 0) {
    const mixedCredit = paymentsRaw.some((row: { method?: string; amount?: number }) =>
      paymentMethodImpliesCustomerDebt(String(row?.method || ''))
      && Math.abs(Number(row?.amount || 0)) > 0,
    );
    if (mixedCredit) {
      // Karma veresiye: belge tutarı zaten cari borç (payment_method=Veresiye).
      // Fatura formundan gelen peşin satırlar CH_TAHSILAT ile kasaya + cari düşüş.
      // POS (sales.ts) aynı tahsilatı create sonrası yazar — burada atlanır.
      // Güncellemede kasa satırı önce silindiği için POS peşin kısmı yeniden yazılır.
      if (purchaseSide || (!opts?.rewriteAfterRevert && !invoiceShouldPostMixedPrepaidTahsilat(inv))) {
        return;
      }
      if (await invoiceFicheHasChTahsilat(ficheNo, firmNr, periodNr, isRest)) {
        return;
      }
      for (let i = 0; i < paymentsRaw.length; i++) {
        const row = paymentsRaw[i] || {};
        if (!isPrepaidInvoicePaymentRow(String(row.method || ''))) continue;
        const rowAmount = Math.abs(Number(row.amount || 0));
        if (!Number.isFinite(rowAmount) || rowAmount <= 0) continue;
        const rowCandidates: string[] = [];
        const rowRegisterId = isValidUuid(row.cash_register_id)
          ? String(row.cash_register_id)
          : null;
        const rowStrict = Boolean(rowRegisterId) || strictDefaultRegister;
        if (rowRegisterId) rowCandidates.push(rowRegisterId);
        else {
          for (const c of defaultCandidates) {
            if (!rowCandidates.includes(c)) rowCandidates.push(c);
          }
        }
        const prepaidCount = paymentsRaw.filter((p: { method?: string }) =>
          isPrepaidInvoicePaymentRow(String(p?.method || '')),
        ).length;
        const subFicheNo = prepaidCount > 1 ? `${ficheNo}-T${i + 1}` : `${ficheNo}-T1`;
        const subAciklama = `${labelPrefix} — ${inv.invoice_no || ''} — kısmi tahsilat`;
        try {
          const subRowMethod = String(row.method || '').toLowerCase().trim();
          if (isRest) {
            await writeCashRegisterLineRest(
              inv, firmNr, periodNr, rowCandidates, rowAmount, subFicheNo, tarih, subAciklama,
              cashCustomerId, cashPartyId, 1, 'CH_TAHSILAT', subRowMethod, rowStrict,
            );
          } else {
            await writeCashRegisterLineSql(
              firmNr, periodNr, rowCandidates, rowAmount, subFicheNo, tarih, subAciklama,
              cashCustomerId, cashPartyId, null, 1, 'CH_TAHSILAT', subRowMethod,
              { cashier: (inv as { cashier?: unknown }).cashier, createdByUserId: (inv as { created_by_user_id?: unknown }).created_by_user_id },
              rowStrict,
            );
          }
        } catch (e: any) {
          console.error('[InvoicesAPI] ⚠️ Karma peşin CH_TAHSILAT yazılamadı:', {
            error: e?.message || String(e),
            invoice_no: inv.invoice_no,
            row_index: i,
            row_method: row.method,
            row_amount: rowAmount,
          });
        }
      }
      return;
    }
    let wroteAnyCashLine = false;
    for (let i = 0; i < paymentsRaw.length; i++) {
      const row = paymentsRaw[i] || {};
      const rowMethod = String(row.method || '').toLowerCase().trim();
      // Yalnızca nakit/kart kasaya yazılır (havale, çek, senet vs. farklı
      // tablolara işlenir; burada sadece kasa hareketi oluşturulur).
      if (!paymentMethodImpliesCashInKasa(rowMethod)) {
        continue;
      }
      let rowAmount = Math.abs(Number(row.amount || 0));
      // Ödeme modalı satır tutarı 0 kalmış olabilir (kalem eklenmeden önce seçildi).
      // Tek peşin satırda fatura netine düş.
      if (!(rowAmount > 0)) {
        const prepaidRows = paymentsRaw.filter((p: { method?: string }) =>
          paymentMethodImpliesCashInKasa(String(p?.method || '')),
        );
        if (prepaidRows.length === 1) {
          rowAmount = Math.abs(Number(inv.total_amount || 0));
        }
      }
      if (!Number.isFinite(rowAmount) || rowAmount <= 0) continue;
      // Satır kendi kasasını taşır. Seçim varsa başka kasaya düşülmez.
      const rowCandidates: string[] = [];
      const rowRegisterId = isValidUuid(row.cash_register_id)
        ? String(row.cash_register_id)
        : null;
      const rowStrict = Boolean(rowRegisterId) || strictDefaultRegister;
      if (rowRegisterId) rowCandidates.push(rowRegisterId);
      else {
        for (const c of defaultCandidates) {
          if (!rowCandidates.includes(c)) rowCandidates.push(c);
        }
      }
      const subFicheNo = paymentsRaw.length > 1
        ? `${ficheNo}-${i + 1}`
        : ficheNo;
      const subAciklama = paymentsRaw.length > 1
        ? `${labelPrefix} — ${inv.invoice_no || ''} — Ödeme ${i + 1}/${paymentsRaw.length}`
        : `${labelPrefix} — ${inv.invoice_no || ''}`;
      try {
        if (isRest) {
          await writeCashRegisterLineRest(
            inv, firmNr, periodNr, rowCandidates, rowAmount, subFicheNo, tarih, subAciklama,
            cashCustomerId, cashPartyId, sign, transactionType, rowMethod, rowStrict,
          );
        } else {
          await writeCashRegisterLineSql(
            firmNr, periodNr, rowCandidates, rowAmount, subFicheNo, tarih, subAciklama,
            cashCustomerId, cashPartyId, null, sign, transactionType, rowMethod,
            { cashier: (inv as { cashier?: unknown }).cashier, createdByUserId: (inv as { created_by_user_id?: unknown }).created_by_user_id },
            rowStrict,
          );
        }
        wroteAnyCashLine = true;
      } catch (e: any) {
        console.error('[InvoicesAPI] ⚠️ Kasa satırı (çoklu ödeme) yazılamadı:', {
          error: e?.message || String(e),
          code: (e as any)?.code,
          detail: (e as any)?.detail,
          hint: (e as any)?.hint,
          invoice_no: inv.invoice_no,
          row_index: i,
          row_method: rowMethod,
          row_amount: rowAmount,
          row_cash_register_id: rowRegisterId,
        });
      }
    }
    // payments[] vardı ama tutar 0 / yazılamadı → tek-ödeme fallback
    if (wroteAnyCashLine) return;
  }

  // Tek-ödeme modu: paymentMethod nakit/kart değilse atla.
  // Güzellik POS: payment_method boş, tahsilat kapalıysa yine kasa yaz.
  if (
    !paymentMethodImpliesCashInKasa((inv as any).payment_method)
    && !invoiceFullyCollectedPrepaid(inv as any)
  ) return;

  const total = Number(inv.total_amount || 0);
  const amount = Math.abs(total);
  const aciklama = `${labelPrefix} — ${inv.invoice_no || ''}`;

  try {
    if (isRest) {
      await writeCashRegisterLineRest(
        inv, firmNr, periodNr, defaultCandidates, amount, ficheNo, tarih, aciklama,
        cashCustomerId, cashPartyId, sign, transactionType,
        String((inv as any).payment_method || ''),
        strictDefaultRegister,
      );
    } else {
      await writeCashRegisterLineSql(
        firmNr, periodNr, defaultCandidates, amount, ficheNo, tarih, aciklama,
        cashCustomerId, cashPartyId, null, sign, transactionType,
        String((inv as any).payment_method || ''),
        { cashier: (inv as { cashier?: unknown }).cashier, createdByUserId: (inv as { created_by_user_id?: unknown }).created_by_user_id },
        strictDefaultRegister,
      );
    }
  } catch (e: any) {
    console.error('[InvoicesAPI] ⚠️ Kasa satırı (fatura) yazılamadı:', {
      error: e?.message || String(e),
      code: (e as any)?.code,
      detail: (e as any)?.detail,
      hint: (e as any)?.hint,
      invoice_no: inv.invoice_no,
      invoice_category: inv.invoice_category,
      payment_method: (inv as any).payment_method,
      total_amount: inv.total_amount,
      status: inv.status,
      firmNr,
    });
  }
}

/**
 * cash_lines.payment_method normalize yardımcısı.
 * - Boş / null / 'veresiye' / 'open' → bu satır kasa hareketi değil; null.
 *   (CH_TAHSILAT hariç — cari borç tahsilinde kasa da yazılıyor.)
 * - 'cash' | 'nakit' → 'cash'
 * - 'card' | 'kart' | 'kredi kartı' → 'card'
 * - 'transfer' | 'havale' | 'eft' → 'transfer'
 * - 'credit' | 'veresiye' (sadece CH_TAHSILAT'ta) → 'credit'
 * - Bilinmeyen → lowercase trim, fallback 'cash'.
 */
function normalizePaymentMethodForCashLine(
  paymentMethod: string | null | undefined,
  transactionType: string,
): string | null {
  const pm = String(paymentMethod ?? '').toLowerCase().trim();
  const tx = String(transactionType ?? '').toUpperCase();
  // Veresiye CH_TAHSILAT (cari tahsilat) değilse bu satır kasa hareketi değil
  if ((pm === 'veresiye' || pm === 'open' || pm === 'credit' || pm === '') && tx !== 'CH_TAHSILAT') {
    return null;
  }
  if (pm === 'cash' || pm === 'nakit') return 'cash';
  if (pm === 'card' || pm === 'kart' || pm === 'kredi kartı' || pm === 'kredi karti') return 'card';
  if (pm === 'transfer' || pm === 'havale' || pm === 'eft' || pm === 'wire') return 'transfer';
  if (pm === 'credit' || pm === 'veresiye') return 'credit';
  if (pm === '') {
    // Caller geçmedi; transaction tipine göre tahmin et
    return tx === 'CH_TAHSILAT' ? 'credit' : 'cash';
  }
  return pm; // bilinmeyen ama dolu — olduğu gibi sakla
}
async function writeCashRegisterLineSql(
  firmNr: string,
  periodNr: string,
  candidates: string[],
  amount: number,
  ficheNo: string,
  tarih: string,
  aciklama: string,
  customerId: string | null,
  partyId: string | null,
  targetRegisterIdRef: string | null,
  sign = 1,
  transactionType = 'KASA_GIRIS',
  paymentMethod?: string | null,
  actorHint?: { cashier?: unknown; createdByUserId?: unknown },
  strictRegister = false,
): Promise<void> {
  const firmPad = String(firmNr).padStart(3, '0');
  const cashRegistersTable = `rex_${firmPad}_cash_registers`;
  let targetRegisterId = targetRegisterIdRef;
  for (const cand of candidates) {
    const verify = await postgres.query<{ id: string }>(
      `SELECT id FROM ${cashRegistersTable}
        WHERE id = $1::text::uuid AND is_active = true
        LIMIT 1`,
      [cand]
    );
    if (verify.rows?.[0]?.id) {
      targetRegisterId = verify.rows[0].id;
      break;
    }
  }
  if (!targetRegisterId && strictRegister) {
    const trusted = candidates.find((cand) => isValidUuid(cand));
    if (trusted) targetRegisterId = trusted;
  }
  if (!targetRegisterId && !strictRegister) {
    const fallback = await postgres.query<{ id: string }>(
      `SELECT id FROM ${cashRegistersTable}
        WHERE firm_nr = $1::text AND is_active = true
        ORDER BY (name ILIKE 'MERKEZ KASA') DESC,
                 (name ILIKE 'PATRON KASA') DESC,
                 code ASC
        LIMIT 1`,
      [String(firmNr)]
    );
    targetRegisterId = fallback.rows?.[0]?.id || null;
  }
  if (!targetRegisterId) {
    console.warn('[InvoicesAPI] Kasa satırı yazılamadı: aktif kasa bulunamadı (firmNr=%s).', firmNr);
    return;
  }

  // Ödeme yöntemi: 'cash' | 'card' | 'transfer' | 'credit' | null. 'cash' varsayılan
  // — eğer caller 'veresiye' gibi cari borç işaretleyen bir yöntem gönderdiyse,
  // bu satır kasa hareketine yine yazılır (legacy), payment_method'a ne geldi
  // yazılır. Cari tarafındaki borç durumu ayrıca cari mutabakatı ile belirlenir.
  const normalizedPm = normalizePaymentMethodForCashLine(paymentMethod, transactionType);
  const actor = resolveCashLineActorWrite(actorHint);
  const writeActor = (actor.cashier || actor.createdByUserId) ? await ensureCashLineActorColumns() : false;
  const upsertResult = await postgres.query<{ id: string; inserted: boolean }>(
    `INSERT INTO cash_lines (
       firm_nr, period_nr, register_id, fiche_no, date, amount, sign,
       definition, transaction_type,
       customer_id, party_id, currency_code, exchange_rate, f_amount,
       transfer_status, special_code,
       target_register_id, bank_id, bank_account_id, expense_card_id,
       tax_rate, withholding_tax_rate,
       payment_method
       ${writeActor ? ', cashier, created_by_user_id' : ''}
     ) VALUES (
       $1::text, $2::text, $3::text::uuid, $4::text, $5::text,
       $6::numeric, $9::integer,
       $7::text, $10::text,
       $8::text::uuid, $11::text::uuid, 'YEREL', 1, 0,
       0, '',
       NULL, NULL, NULL, NULL,
       0, 0,
       $12::text
       ${writeActor ? ', $13::text, $14::text::uuid' : ''}
     )
     ON CONFLICT (fiche_no) DO UPDATE
       SET amount = EXCLUDED.amount,
           sign = EXCLUDED.sign,
           date = EXCLUDED.date,
           definition = EXCLUDED.definition,
           register_id = EXCLUDED.register_id,
           transaction_type = EXCLUDED.transaction_type,
           customer_id = EXCLUDED.customer_id,
           party_id = EXCLUDED.party_id,
           payment_method = EXCLUDED.payment_method
           ${writeActor ? `, cashier = COALESCE(NULLIF(BTRIM(cash_lines.cashier), ''), EXCLUDED.cashier),
           created_by_user_id = COALESCE(cash_lines.created_by_user_id, EXCLUDED.created_by_user_id)` : ''}
     RETURNING id, (xmax = 0) AS inserted`,
    [String(firmNr), periodNr, targetRegisterId, ficheNo, tarih,
     amount, aciklama, customerId, sign, transactionType, partyId, normalizedPm,
     ...(writeActor ? [actor.cashier || null, actor.createdByUserId || null] : [])]
  );
  const inserted = upsertResult.rows?.[0]?.inserted === true;

  if (inserted) {
    const balanceDelta = Number(sign) >= 0 ? amount : -amount;
    await postgres.query(
      `UPDATE ${cashRegistersTable}
          SET balance = COALESCE(balance, 0) + $1::numeric,
              updated_at = NOW()
        WHERE id = $2::text::uuid`,
      [balanceDelta, targetRegisterId]
    );
    if (
      String(transactionType).toUpperCase() === 'CH_TAHSILAT' &&
      shouldApplyChTahsilatCustomerBalanceAfterCashInsert('direct')
    ) {
      await applyChTahsilatCustomerBalance(firmNr, customerId, amount, false);
    }
  }
}

/**
 * rest_api modu: PostgREST üzerinden cash_lines INSERT ve kasa bakiye PATCH.
 * PostgREST'te ON CONFLICT yok; idempotent için önce mevcut satırı
 * sorgulayıp varsa PATCH, yoksa POST yapıyoruz.
 */
async function writeCashRegisterLineRest(
  inv: Invoice,
  firmNr: string,
  periodNr: string,
  candidates: string[],
  amount: number,
  ficheNo: string,
  tarih: string,
  aciklama: string,
  customerId: string | null,
  partyId: string | null,
  sign = 1,
  transactionType = 'KASA_GIRIS',
  paymentMethod?: string | null,
  strictRegister = false,
): Promise<void> {
  const { postgrest } = await import('./postgrestClient');
  const firmPad = String(firmNr).padStart(3, '0');
  const periodPad = String(periodNr).padStart(2, '0');
  const cashLinesTable = `/rex_${firmPad}_${periodPad}_cash_lines`;
  const cashRegistersPath = `/rex_${firmPad}_cash_registers`;

  // 1) Hedef kasa: önce candidates'tan PostgREST GET ile doğrula
  // NOT: postgrest.get(path, query, options) — query düz obje; { params, schema } YANLIŞ.
  let targetRegisterId: string | null = null;
  for (const cand of candidates) {
    try {
      const rows = await postgrest.get<any[]>(
        cashRegistersPath,
        { id: `eq.${cand}`, is_active: 'eq.true', select: 'id', limit: 1 },
        { schema: 'public' },
      );
      if (rows?.[0]?.id) {
        targetRegisterId = rows[0].id;
        break;
      }
    } catch (_e) { /* sonraki adaya geç */ }
  }
  if (!targetRegisterId && !strictRegister) {
    // Fallback: aktif kasalardan ilki (PostgREST filter + order)
    try {
      const firmEq = `eq.${String(firmNr).padStart(3, '0')}`;
      const rows = await postgrest.get<any[]>(
        cashRegistersPath,
        {
          select: 'id,name,code',
          firm_nr: firmEq,
          is_active: 'eq.true',
          order: 'code.asc',
          limit: 10,
        },
        { schema: 'public' },
      );
      // MERKEZ KASA / PATRON KASA tercihli
      const sorted = (rows || []).slice().sort((a, b) => {
        const aIsMerkez = String(a.name || '').toUpperCase().includes('MERKEZ KASA') ? 0 : 1;
        const bIsMerkez = String(b.name || '').toUpperCase().includes('MERKEZ KASA') ? 0 : 1;
        if (aIsMerkez !== bIsMerkez) return aIsMerkez - bIsMerkez;
        return String(a.code || '').localeCompare(String(b.code || ''));
      });
      targetRegisterId = sorted[0]?.id || null;
    } catch (_e) { /* ignore */ }
  }
  // Lookup başarısız olsa bile formdan gelen UUID'ye güven (rest_api filtre hatası)
  if (!targetRegisterId) {
    const trusted = candidates.find((c) => isValidUuid(c));
    if (trusted) targetRegisterId = trusted;
  }
  if (!targetRegisterId) {
    const msg = `[InvoicesAPI] rest_api: aktif kasa bulunamadı (firmNr=${firmNr}, candidates=${candidates.join(',') || '—'})`;
    console.error(msg);
    throw new Error(msg);
  }

  // 2) Mevcut cash_lines var mı? (idempotent edit senkronizasyonu)
  let existing: { id: string } | null = null;
  try {
    const rows = await postgrest.get<any[]>(
      cashLinesTable,
      { fiche_no: `eq.${ficheNo}`, select: 'id', limit: 1 },
      { schema: 'public' },
    );
    if (rows?.[0]?.id) existing = rows[0];
  } catch (_e) { /* yeni INSERT kabul */ }

  const cashLineBody: Record<string, unknown> = {
    firm_nr: String(firmNr),
    period_nr: String(periodNr),
    register_id: targetRegisterId,
    fiche_no: ficheNo,
    date: tarih,
    amount: amount,
    sign: Number(sign) >= 0 ? 1 : -1,
    definition: aciklama,
    transaction_type: transactionType,
    customer_id: customerId,
    party_id: partyId,
    currency_code: 'YEREL',
    exchange_rate: 1,
    f_amount: 0,
    transfer_status: 0,
    special_code: '',
    target_register_id: null,
    bank_id: null,
    bank_account_id: null,
    expense_card_id: null,
    tax_rate: 0,
    withholding_tax_rate: 0,
    payment_method: normalizePaymentMethodForCashLine(paymentMethod, transactionType),
  };
  const actor = resolveCashLineActorWrite({
    cashier: (inv as { cashier?: unknown }).cashier,
    createdByUserId: (inv as { created_by_user_id?: unknown }).created_by_user_id,
  });
  if (actor.cashier) cashLineBody.cashier = actor.cashier;
  if (actor.createdByUserId) cashLineBody.created_by_user_id = actor.createdByUserId;

  if (existing?.id) {
    try {
      await postgrest.patch(
        `${cashLinesTable}?id=eq.${existing.id}`,
        {
          amount,
          sign: Number(sign) >= 0 ? 1 : -1,
          date: tarih,
          definition: aciklama,
          register_id: targetRegisterId,
          transaction_type: transactionType,
          customer_id: customerId,
          party_id: partyId,
        },
        { schema: 'public' }
      );
      return; // UPDATE → bakiye değişmedi
    } catch (_e) { /* PATCH başarısız, INSERT'i dene */ }
  }

  // 3) INSERT (UNIQUE çakışması için PostgREST Prefer: resolution=ignore-duplicates)
  let insertedOk = false;
  try {
    try {
      await postgrest.post<any>(cashLinesTable, cashLineBody, {
        schema: 'public',
        prefer: 'return=minimal',
      });
    } catch (actorErr: any) {
      const msg = String(actorErr?.message || actorErr);
      const hasActor = Object.prototype.hasOwnProperty.call(cashLineBody, 'cashier')
        || Object.prototype.hasOwnProperty.call(cashLineBody, 'created_by_user_id');
      if (!hasActor || !/cashier|created_by_user_id|PGRST204|schema cache|42703|column/i.test(msg)) throw actorErr;
      const next = { ...cashLineBody };
      delete next.cashier;
      delete next.created_by_user_id;
      await postgrest.post<any>(cashLinesTable, next, {
        schema: 'public',
        prefer: 'return=minimal',
      });
    }
    insertedOk = true;
  } catch (insertErr: any) {
    // Çakışma → PATCH'e düş; tarih/şema hataları buradan görünür
    try {
      await postgrest.patch(
        `${cashLinesTable}?fiche_no=eq.${ficheNo}`,
        {
          amount,
          sign: Number(sign) >= 0 ? 1 : -1,
          date: tarih,
          definition: aciklama,
          register_id: targetRegisterId,
          transaction_type: transactionType,
          customer_id: customerId,
          party_id: partyId,
        },
        { schema: 'public' }
      );
    } catch (patchErr: any) {
      console.error('[InvoicesAPI] rest_api cash_lines yazılamadı:', {
        table: cashLinesTable,
        fiche_no: ficheNo,
        date: tarih,
        register_id: targetRegisterId,
        amount,
        insert: insertErr?.message || String(insertErr),
        patch: patchErr?.message || String(patchErr),
      });
      throw insertErr;
    }
  }

  if (insertedOk) {
    // 4) Kasa bakiyesi PATCH. PostgREST'te balance += yok;
    // mevcut balance'ı GET edip SET ediyoruz.
    try {
      const cur = await postgrest.get<any[]>(
        cashRegistersPath,
        { id: `eq.${targetRegisterId}`, select: 'balance', limit: 1 },
        { schema: 'public' },
      );
      const curBalance = Number(cur?.[0]?.balance ?? 0);
      const balanceDelta = Number(sign) >= 0 ? amount : -amount;
      await postgrest.patch(
        `${cashRegistersPath}?id=eq.${targetRegisterId}`,
        { balance: curBalance + balanceDelta, updated_at: new Date().toISOString() },
        { schema: 'public' }
      );
    } catch (_e) {
      // bakiye PATCH başarısız → cash_lines yazıldı, bakiye tutmuyor olabilir.
      console.warn('[InvoicesAPI] rest_api: kasa bakiyesi güncellenemedi:', (_e as any)?.message || String(_e));
    }
    if (
      String(transactionType).toUpperCase() === 'CH_TAHSILAT' &&
      shouldApplyChTahsilatCustomerBalanceAfterCashInsert('direct')
    ) {
      await applyChTahsilatCustomerBalance(firmNr, customerId, amount, true);
    }
  }
}

async function applyInvoiceLedgerSideEffects(merged: Invoice, firmNr: string, periodNr: string): Promise<void> {
  const trcode = resolveTrcodeFromInvoice(merged);
  const ficheType = deriveFicheTypeFromTrcode(trcode);
  const deltas = await collectInvoiceStockDeltasByProduct(merged, trcode);
  await applyProductStockDeltaMap(deltas, { firmNr, periodNr });

  const queryOpts = { firmNr, periodNr };
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    await applyInvoiceBalanceUpdatesRestApi(merged, firmNr, trcode, ficheType);
  } else {
    await applyInvoiceBalanceSideEffectsSql(merged, firmNr, queryOpts, 1);
  }

  await writeCashRegisterLineForInvoice(merged, firmNr, { rewriteAfterRevert: true });
}

function shouldTryRestApiCreateFallback(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    msg.includes('connection terminated due to connection timeout') ||
    msg.includes('database query failed') ||
    msg.includes('timeout') ||
    msg.includes('bad gateway')
  );
}

async function createInvoiceViaPostgrest(invoice: Invoice, opts: {
  firmNr: string;
  periodNr: string;
  trcode: number;
  ficheType: string;
}): Promise<Invoice | null> {
  const { postgrest } = await import('./postgrestClient');
  const salesTable = `/rex_${String(opts.firmNr).padStart(3, '0')}_${String(opts.periodNr).padStart(2, '0')}_sales`;
  const itemsTable = `/rex_${String(opts.firmNr).padStart(3, '0')}_${String(opts.periodNr).padStart(2, '0')}_sale_items`;
  const invoiceId = self.crypto.randomUUID();

  const customerId = isValidUuid(invoice.customer_id)
    ? invoice.customer_id
    : isValidUuid(invoice.supplier_id)
      ? invoice.supplier_id
      : null;

  const enhancedPayload: Record<string, unknown> = {
    id: invoiceId,
    firm_nr: String(opts.firmNr),
    period_nr: String(opts.periodNr),
    fiche_no: String(invoice.invoice_no),
    // Tarih: Postgres `Etc/UTC`'de; kullanıcının local takvim gününü UTC'ye
    // birebir yansıtmak için `new Date().toISOString()` kullanıyoruz (aynı
    // anın created_at'i ile aynı timestamp). `T12:00:00` fallback'i UTC 12:00
    // olduğu için yereldeki tarihi bir önceki güne kaydırıyordu.
    date:
      (typeof invoice.created_at === 'string' && invoice.created_at) ||
      new Date().toISOString(),
    fiche_type: opts.ficheType,
    trcode: Number(opts.trcode),
    customer_id: customerId,
    customer_name: String(invoice.customer_name || invoice.supplier_name || ''),
    total_net: Number(invoice.subtotal || 0),
    total_vat: Number(invoice.tax || 0),
    total_discount: Number(invoice.discount || 0),
    net_amount: Number(invoice.total_amount || 0),
    total_cost: Number(invoice.total_cost || 0),
    gross_profit: Number(invoice.gross_profit || 0),
    profit_margin: Number(invoice.profit_margin || 0),
    currency: String(invoice.currency || 'IQD'),
    currency_rate: Number(invoice.currency_rate || 1),
    status: String((invoice as any).status || 'completed'),
    notes: String(invoice.notes || ''),
    document_no: String((invoice as any).document_no || invoice.invoice_no || ''),
    payment_method: String((invoice as any).payment_method || 'Nakit'),
    cashier: String((invoice as any).cashier || ''),
    store_id: isValidUuid((invoice as any).store_id) ? (invoice as any).store_id : null,
    created_by_user_id: isValidUuid((invoice as any).created_by_user_id) ? (invoice as any).created_by_user_id : null,
    // Migration 190: Back-dated audit alanları — INSERT'te set edilir.
    // Form `header_fields` içinde `insertion_at`, `is_back_dated`,
    // `back_dated_at`, `back_dated_by_user_id` taşır; kök kolonlara da yaz
    // (raporlama/kasa/muhasebe sorguları için). UPDATE'te servis katmanı
    // bu alanları payload'a dahil etmez (doğal readonly).
    insertion_at: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      return String(hf.insertion_at || new Date().toISOString());
    })(),
    is_back_dated: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      return Boolean(hf.is_back_dated);
    })(),
    back_dated_at: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      return hf.back_dated_at ? String(hf.back_dated_at) : null;
    })(),
    back_dated_by_user_id: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      const id = hf.back_dated_by_user_id;
      return isValidUuid(id) ? String(id) : null;
    })(),
    header_fields: {
      ...(((invoice as any).header_fields as Record<string, unknown>) ?? {}),
      ...((invoice as any).cash_register_id
        ? { cash_register_id: String((invoice as any).cash_register_id) }
        : {}),
      ...((invoice as any).cash_register_name
        ? { cash_register_name: String((invoice as any).cash_register_name) }
        : {}),
    },
  };

  // Legacy payload — enhanced payload kabul edilmediğinde fallback. Tüm kritik
  // kolonları (payment_method, cashier, store_id, created_by_user_id, header_fields)
  // birebir aktar yoksa bu alanlar DB'ye NULL gider ve Rapor / Kasiyer Performansı bozulur.
  const legacyPayload: Record<string, unknown> = {
    id: invoiceId,
    firm_nr: String(opts.firmNr),
    period_nr: String(opts.periodNr),
    fiche_no: String(invoice.invoice_no),
    document_no: String((invoice as any).document_no || invoice.invoice_no || ''),
    // Tarih: Postgres `Etc/UTC`'de; kullanıcının local takvim gününü UTC'ye
    // birebir yansıtmak için `new Date().toISOString()` kullanıyoruz (aynı
    // anın created_at'i ile aynı timestamp). `T12:00:00` fallback'i UTC 12:00
    // olduğu için yereldeki tarihi bir önceki güne kaydırıyordu.
    date:
      (typeof invoice.created_at === 'string' && invoice.created_at) ||
      new Date().toISOString(),
    fiche_type: opts.ficheType,
    trcode: Number(opts.trcode),
    customer_id: customerId,
    customer_name: String(invoice.customer_name || invoice.supplier_name || ''),
    total_net: Number(invoice.subtotal || 0),
    total_vat: Number(invoice.tax || 0),
    total_discount: Number(invoice.discount || 0),
    net_amount: Number(invoice.total_amount || 0),
    total_cost: Number(invoice.total_cost || 0),
    gross_profit: Number(invoice.gross_profit || 0),
    profit_margin: Number(invoice.profit_margin || 0),
    currency: String(invoice.currency || 'IQD'),
    currency_rate: Number(invoice.currency_rate || 1),
    status: String((invoice as any).status || 'completed'),
    notes: String(invoice.notes || ''),
    // Kritik alanlar — null gitmesin:
    payment_method: String((invoice as any).payment_method || 'Nakit'),
    cashier: String((invoice as any).cashier || ''),
    store_id: isValidUuid((invoice as any).store_id) ? (invoice as any).store_id : null,
    created_by_user_id: isValidUuid((invoice as any).created_by_user_id) ? (invoice as any).created_by_user_id : null,
    header_fields: (() => {
      const base = (((invoice as any).header_fields as Record<string, unknown>) ?? {}) as Record<string, unknown>;
      const extra: Record<string, unknown> = {};
      if ((invoice as any).cash_register_id) extra.cash_register_id = String((invoice as any).cash_register_id);
      if ((invoice as any).cash_register_name) extra.cash_register_name = String((invoice as any).cash_register_name);
      return { ...base, ...extra };
    })(),
    insertion_at: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      return String(hf.insertion_at || new Date().toISOString());
    })(),
    is_back_dated: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      return Boolean(hf.is_back_dated);
    })(),
    back_dated_at: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      return hf.back_dated_at ? String(hf.back_dated_at) : null;
    })(),
    back_dated_by_user_id: (() => {
      const hf = ((invoice as any).header_fields as Record<string, unknown>) ?? {};
      const id = hf.back_dated_by_user_id;
      return isValidUuid(id) ? String(id) : null;
    })(),
  };

  try {
    await postgrest.post<any>(salesTable, enhancedPayload, { schema: 'public' });
  } catch (err) {
    // Enhanced payload reddedildi (yeni kolonlar DB'de yoksa / RLS / vb.) — legacy fallback.
    // Legacy payload kritik alanları (payment_method/cashier/store_id/header_fields) korur.
    console.warn(
      '[InvoicesAPI] Enhanced PostgREST payload reddedildi, legacy fallback kullanılıyor:',
      (err as Error)?.message || String(err),
    );
    await postgrest.post<any>(salesTable, legacyPayload, { schema: 'public' });
  }

  if (invoice.items?.length) {
    const itemEnhancedList = invoice.items.map((item) => {
      const unitMultiplier = Number((item as any).multiplier || 1);
      const baseQty = invoiceLineStockQuantity(item as Record<string, unknown>);
      const unitPriceFC = Number((item as any).unitPriceFC || item.unitPrice || item.price || 0);
      const itemCurrency = String((item as any).currency || (invoice as any).currency || 'IQD');
      const productUuid = resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown });
      return {
        id: self.crypto.randomUUID(),
        invoice_id: invoiceId,
        firm_nr: String(opts.firmNr),
        period_nr: String(opts.periodNr),
        product_id: productUuid,
        item_code: saleItemVisibleCode(item as { code?: unknown; productId?: unknown }),
        item_name: String(item.description || item.productName || ''),
        quantity: Number(item.quantity || 0),
        unit: String((item as any).unit || 'Adet'),
        unit_price: Number(item.unitPrice || item.price || 0),
        discount_rate: Number(item.discount || 0),
        vat_rate: Number((item as any).taxRate || (item as any).vat_rate || 0),
        total_amount: Number(item.total || item.netAmount || 0),
        net_amount: Number(item.netAmount || item.total || 0),
        unit_cost: Number(item.unitCost || 0),
        total_cost: Number(item.totalCost || 0),
        gross_profit: Number(item.grossProfit || 0),
        unit_multiplier: unitMultiplier,
        base_quantity: baseQty,
        unit_price_fc: unitPriceFC,
        currency: itemCurrency,
        expiry_date: invoiceLineDateOrNull((item as any).expiryDate),
        batch_no: String((item as any).batchNo || '').trim() || null,
        item_type: invoiceLineTypeToDb((item as any).type ?? (item as any).lineType),
      };
    });
    const itemLegacyList = invoice.items.map((item) => {
      const productUuid = resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown });
      return {
        id: self.crypto.randomUUID(),
        invoice_id: invoiceId,
        firm_nr: String(opts.firmNr),
        period_nr: String(opts.periodNr),
        product_id: productUuid,
        item_code: saleItemVisibleCode(item as { code?: unknown; productId?: unknown }),
        item_name: String(item.description || item.productName || ''),
        quantity: Number(item.quantity || 0),
        unit: String((item as any).unit || 'Adet'),
        unit_price: Number(item.unitPrice || item.price || 0),
        discount_rate: Number(item.discount || 0),
        vat_rate: Number((item as any).taxRate || (item as any).vat_rate || 0),
        total_amount: Number(item.total || item.netAmount || 0),
        net_amount: Number(item.netAmount || item.total || 0),
        // SKT/parti — enhanced INSERT düşerse legacy yolda da kaybolmasın
        expiry_date: invoiceLineDateOrNull((item as any).expiryDate),
        batch_no: String((item as any).batchNo || '').trim() || null,
      };
    });
    try {
      await postgrest.post<any>(itemsTable, itemEnhancedList, { schema: 'public', prefer: 'return=minimal' });
    } catch {
      try {
        await postgrest.post<any>(itemsTable, itemLegacyList, { schema: 'public', prefer: 'return=minimal' });
      } catch {
        for (let i = 0; i < invoice.items!.length; i++) {
          try {
            await postgrest.post<any>(itemsTable, itemEnhancedList[i]!, { schema: 'public', prefer: 'return=minimal' });
          } catch {
            await postgrest.post<any>(itemsTable, itemLegacyList[i]!, { schema: 'public', prefer: 'return=minimal' });
          }
        }
      }
    }
  }

  return {
    ...invoice,
    id: invoiceId,
    created_at: new Date().toISOString(),
  };
}

async function resolveProductForStockLine(pidStr: string): Promise<{ id: string; stock?: number } | null> {
  const s = String(pidStr || '').trim();
  if (!s) return null;
  if (isValidUuid(s)) {
    const p = await productAPI.getById(s);
    if (p) return p;
  }
  const byCode = await productAPI.getByCode(s);
  if (byCode) return byCode;
  const lu = await productAPI.lookupByBarcode(s);
  return lu?.product || null;
}

/** `rest_api`: SQL INSERT yok; stok ürün API (PostgREST patch) ile güncellenir */
async function applyInvoiceStockUpdatesRestApi(
  invoice: Invoice,
  createOptions: { skipProductStockUpdate?: boolean } | undefined,
  trcodeResolved: number
): Promise<void> {
  if (createOptions?.skipProductStockUpdate || !invoice.items?.length) return;
  const category = invoice.invoice_category;
  const trcode = Number(trcodeResolved || invoice.invoice_type || 0);
  const deltas = new Map<string, number>();

  for (const item of invoice.items) {
    if (!invoiceItemAffectsStock(item as Record<string, unknown>, category)) continue;
    const productId =
      resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown }) ||
      item.productId ||
      item.code;
    if (!productId) continue;
    const baseQty = invoiceLineStockQuantity(item as Record<string, unknown>);
    const stockModifier = invoiceLineStockDelta(category, trcode, baseQty);
    if (stockModifier === 0) continue;

    const prod = await resolveProductForStockLine(String(productId).trim());
    if (!prod) continue;
    deltas.set(prod.id, (deltas.get(prod.id) || 0) + stockModifier);
  }

  await applyProductStockDeltaMap(deltas);
}

async function adjustSupplierBalanceDeltaPostgrest(supplierId: string, delta: number, firmNr: string): Promise<void> {
  if (!delta || !isValidUuid(supplierId)) return;
  try {
    const { postgrest } = await import('./postgrestClient');
    const fn = String(firmNr).padStart(3, '0');
    const table = `/rex_${fn}_suppliers`;
    const cur = await postgrest.get<any[]>(
      table,
      {
        select: 'balance',
        id: `eq.${supplierId}`,
        firm_nr: `eq.${String(firmNr).padStart(3, '0')}`,
        limit: 1,
      },
      { schema: 'public' }
    );
    const row = Array.isArray(cur) ? cur[0] : null;
    if (!row) return;
    const next = Number(row.balance ?? 0) + delta;
    await postgrest.patch(
      `${table}?id=eq.${encodeURIComponent(supplierId)}&firm_nr=eq.${encodeURIComponent(String(firmNr).padStart(3, '0'))}`,
      { balance: next },
      { schema: 'public', prefer: 'return=minimal' }
    );
  } catch (e) {
    console.warn('[InvoicesAPI] adjustSupplierBalanceDeltaPostgrest:', e);
  }
}

/** `rest_api`: cari borç/alacak — müşteri `customerAPI`, tedarikçi PostgREST patch */
async function applyInvoiceBalanceUpdatesRestApi(
  invoice: Invoice,
  firmNr: string,
  trcode: number,
  ficheType: string
): Promise<void> {
  const accountId = invoice.customer_id || invoice.supplier_id;
  const salePm = (invoice as any).payment_method as string | undefined;
  if (!accountId || !isValidUuid(accountId)) return;
  const amount = invoiceLedgerBalanceAmount(invoice);
  const target = resolveInvoiceBalanceLedgerTarget(invoice, salePm);
  const returnDelta = invoiceReturnStoredBalanceDelta(invoiceCashInputFromInvoice(invoice));
  if (returnDelta) {
    if (returnDelta.customer) await customerAPI.addBalance(accountId, returnDelta.customer);
    if (returnDelta.supplier) await adjustSupplierBalanceDeltaPostgrest(accountId, returnDelta.supplier, firmNr);
    return;
  }

  if (target === 'customer' && invoice.invoice_category !== 'Iade') {
    await customerAPI.addBalance(accountId, amount);
    return;
  }
  if (target === 'supplier') {
    await adjustSupplierBalanceDeltaPostgrest(accountId, amount, firmNr);
    return;
  }
  if (invoice.invoice_category === 'Iade') {
    if (trcode === 3 || ficheType === 'return_invoice') {
      const ok = await customerAPI.addBalance(accountId, -amount);
      if (!ok) await adjustSupplierBalanceDeltaPostgrest(accountId, -amount, firmNr);
    }
  }
}

/** Modül kategorisi (Alis/Satis/…) ile satırın uyumu — önce Logo trcode grubu, sonra invoice_category */
export function invoiceMatchesModuleCategory(
  inv: { invoice_category?: string; invoice_type?: number; trcode?: number; fiche_type?: string },
  moduleCategory: string
): boolean {
  if (!moduleCategory) return true;
  const tc = Number(inv.invoice_type ?? inv.trcode ?? 0);
  // Ürün Alış / Satış listeleri: Alınan/Verilen Hizmet belgeleri ayrı menüde (Hizmet)
  if (
    (moduleCategory === 'Alis' || moduleCategory === 'Satis') &&
    (SERVICE_DOC_TRCODES.includes(tc) || inv.invoice_category === 'Hizmet')
  ) {
    return false;
  }
  const moduleCodes = TRCODES_BY_INVOICE_CATEGORY[moduleCategory];
  if (tc > 0 && moduleCodes?.includes(tc)) return true;

  if (inv.invoice_category) {
    if (inv.invoice_category === moduleCategory) return true;
    // Hizmet / İade ekranları: trcode öncelikli (4,9 → Hizmet; 6 → İade) — yanlış infer edilmiş kategori
    if (moduleCategory === 'Hizmet' && inv.invoice_category !== 'Hizmet') {
      return SERVICE_DOC_TRCODES.includes(tc) || [21, 24].includes(tc);
    }
    if (moduleCategory === 'Iade' && inv.invoice_category !== 'Iade') {
      return [2, 3, 6].includes(tc);
    }
    return false;
  }

  if (moduleCodes?.includes(tc)) return true;
  const ft = String(inv.fiche_type ?? '').trim();
  if (
    (moduleCategory === 'Alis' || moduleCategory === 'Satis') &&
    SERVICE_DOC_TRCODES.includes(tc)
  ) {
    return false;
  }
  return legacyFicheTypesByCategory(moduleCategory).includes(ft);
}

/** sale_items satırını UniversalInvoiceForm / grid satır modeline çevirir (SQL ve PostgREST ortak) */
export function mapSaleItemRowToInvoiceLine(item: any, inv: Invoice) {
  const identity = splitInvoiceLineIdentity(item);
  const code = identity.code;
  const ledgerCur = getFirmLedgerCurrency(null, getGlobalCurrency() || 'IQD');
  const hdrCur = String(inv.currency || ledgerCur).trim().toUpperCase();
  const rowCur = String(item.currency || hdrCur || ledgerCur).trim().toUpperCase();
  const rate = Number(inv.currency_rate) > 0 ? Number(inv.currency_rate) : 1;
  const uFCraw = item.unit_price_fc;
  const uFC =
    uFCraw != null && uFCraw !== '' && !Number.isNaN(parseFloat(String(uFCraw)))
      ? parseFloat(String(uFCraw))
      : NaN;
  const uLoc = parseFloat(item.unit_price || 0);
  const grossIQD = parseFloat(item.total_amount || 0);
  const netIQD = parseFloat(item.net_amount || 0);
  const isFx = invoiceIsForeignCurrency(hdrCur, ledgerCur) || invoiceIsForeignCurrency(rowCur, ledgerCur);
  const useFc =
    isFx && ((Number.isFinite(uFC) && !(uFC === 0 && uLoc > 0)) || (rate > 0 && uLoc > 0));
  const unitPrice = useFc
    ? Number.isFinite(uFC) && !(uFC === 0 && uLoc > 0)
      ? uFC
      : rate > 0
        ? uLoc / rate
        : uLoc
    : uLoc;
  const qty = parseFloat(item.quantity) || 0;
  const discPct = parseFloat(item.discount_rate || 0) || 0;
  /** Form tutarı: birim(FC) × miktar — düzenlemede kaymasın */
  let netAmount: number;
  let total: number;
  if (useFc && unitPrice > 0 && qty > 0) {
    total = qty * unitPrice;
    netAmount = total - total * (discPct / 100);
  } else if (useFc && rate > 0) {
    total = grossIQD / rate;
    netAmount = netIQD / rate;
  } else {
    total = grossIQD;
    netAmount = netIQD;
  }
  const unit = item.unit || 'Adet';
  const multiplier = parseFloat(item.unit_multiplier || 1);
  const hydrated = hydrateWeightLineFromDb({
    quantity: parseFloat(item.quantity),
    baseQuantity: parseFloat(item.base_quantity ?? item.quantity),
    unit,
    multiplier,
  });
  return {
    id: item.id,
    productId: identity.productId || (item.product_id != null ? String(item.product_id) : ''),
    code,
    description: item.item_name || '',
    productName: item.item_name || '',
    quantity: hydrated.quantity,
    unit,
    unitPrice,
    price: unitPrice,
    discount: discPct,
    tax: 0,
    netAmount,
    total,
    unitCost: parseFloat(item.unit_cost || 0),
    totalCost: parseFloat(item.total_cost || 0),
    grossProfit: parseFloat(item.gross_profit || 0),
    multiplier,
    baseQuantity: hydrated.baseQuantity,
    unitPriceFC: Number.isFinite(uFC) ? uFC : useFc ? unitPrice : uLoc,
    currency: item.currency || inv.currency || ledgerCur,
    expiryDate: invoiceLineDateOrNull(item.expiry_date),
    batchNo: item.batch_no || undefined,
    type: canonicalInvoiceLineType(item.item_type ?? item.type),
  };
}

/**
 * getById (özellikle PostgREST, join yok): customer_id → cari kod doldur.
 * sales satırında kod kolonu yok; unvan dolu / kod boş hatasını önler.
 */
async function hydrateInvoiceCariCodes(invoice: Invoice): Promise<void> {
  const partnerId = String(invoice.customer_id || invoice.supplier_id || '').trim();
  if (!partnerId) return;
  if (String(invoice.customer_code || invoice.supplier_code || '').trim()) return;

  const purchaseSide = isInvoicePurchaseSide({
    category: invoice.invoice_category,
    code: Number(invoice.invoice_type ?? (invoice as { trcode?: number }).trcode ?? 0),
  });

  try {
    if (purchaseSide) {
      const sup = await supplierAPI.getById(partnerId);
      const code = String((sup as { code?: string } | null)?.code || '').trim();
      if (code) {
        invoice.supplier_code = code;
        invoice.customer_code = code;
      }
      return;
    }
    const cust = await customerAPI.getById(partnerId);
    const code = String((cust as { code?: string } | null)?.code || '').trim();
    if (code) {
      invoice.customer_code = code;
    }
  } catch (e) {
    console.warn('[InvoicesAPI] hydrateInvoiceCariCodes failed:', e);
  }
}

async function hydrateInvoiceItemDisplayCodes(items: Invoice['items'] | undefined): Promise<void> {
  if (!items?.length) return;
  const need = items.filter((it) => {
    const code = String((it as { code?: string }).code || '').trim();
    return !code || isValidUuid(code);
  });
  if (!need.length) return;
  const ids = [
    ...new Set(
      need
        .map((it) => {
          const pid = String((it as { productId?: string }).productId || '').trim();
          if (isValidUuid(pid)) return pid;
          const code = String((it as { code?: string }).code || '').trim();
          return isValidUuid(code) ? code : '';
        })
        .filter((id) => isValidUuid(id))
    ),
  ];
  if (!ids.length) {
    for (const it of items) {
      if (isValidUuid(String((it as { code?: string }).code || ''))) {
        (it as { code: string }).code = '';
      }
    }
    return;
  }
  const found = new Map<string, string>();
  try {
    const { rows } = await postgres.query<{ id: string; code: string; barcode: string }>(
      `SELECT id::text AS id, code, barcode FROM products WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    for (const r of rows || []) {
      const c = String(r.code || '').trim();
      const b = String(r.barcode || '').trim();
      if (c && !isValidUuid(c)) found.set(r.id, c);
      else if (b && !isValidUuid(b)) found.set(r.id, b);
    }
  } catch (e) {
    console.warn('[InvoicesAPI] hydrate product codes failed', e);
  }
  try {
    const { rows } = await postgres.query<{ id: string; code: string }>(
      `SELECT id::text AS id, code FROM services WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    for (const r of rows || []) {
      if (found.has(r.id)) continue;
      const c = String(r.code || '').trim();
      if (c && !isValidUuid(c)) found.set(r.id, c);
    }
  } catch (e) {
    console.warn('[InvoicesAPI] hydrate service codes failed', e);
  }
  for (const it of items) {
    const cur = String((it as { code?: string }).code || '').trim();
    if (cur && !isValidUuid(cur)) continue;
    const pid = String((it as { productId?: string }).productId || (isValidUuid(cur) ? cur : '')).trim();
    const mapped = found.get(pid);
    (it as { code: string }).code = mapped || '';
  }
}

type SaleItemMixRow = {
  invoice_id?: unknown;
  item_type?: unknown;
  quantity?: unknown;
  product_id?: unknown;
  item_code?: unknown;
};

function lineQuantity(row: SaleItemMixRow): number {
  const qty = Number(row.quantity);
  return Number.isFinite(qty) ? Math.abs(qty) : 0;
}

async function lookupServiceCardUnitCosts(
  rows: SaleItemMixRow[],
  firmNr: string,
  periodNr: string,
): Promise<{ byId: Map<string, number>; byCode: Map<string, number> }> {
  const byId = new Map<string, number>();
  const byCode = new Map<string, number>();
  const ids = new Set<string>();
  const codes = new Set<string>();
  for (const row of rows) {
    if (!isServiceInvoiceLineType(String(row.item_type ?? ''))) continue;
    const pid = String(row.product_id || '').trim();
    if (isValidUuid(pid)) ids.add(pid);
    const code = String(row.item_code || '').trim();
    if (code) codes.add(code);
  }
  if (ids.size === 0 && codes.size === 0) return { byId, byCode };

  const remember = (id: unknown, code: unknown, unit: number) => {
    if (!(unit > 0)) return;
    const pid = String(id || '').trim();
    const c = String(code || '').trim();
    if (pid && !byId.has(pid)) byId.set(pid, unit);
    if (c && !byCode.has(c)) byCode.set(c, unit);
  };

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const idList = [...ids];
    if (idList.length > 0) {
      const filter = `in.(${idList.join(',')})`;
      const [services, beauty] = await Promise.all([
        postgrest
          .get<Array<{ id?: string; code?: string; purchase_price?: number }>>(
            `/rex_${firmNr}_services`,
            { select: 'id,code,purchase_price', id: filter, limit: 5000 },
            { schema: 'public' },
          )
          .catch(() => []),
        postgrest
          .get<Array<{ id?: string; cost_price?: number }>>(
            `/rex_${firmNr}_beauty_services`,
            { select: 'id,cost_price', id: filter, limit: 5000 },
            { schema: 'beauty' },
          )
          .catch(() => []),
      ]);
      for (const row of services || []) {
        remember(row.id, row.code, serviceCardUnitCost({ purchasePrice: row.purchase_price }));
      }
      for (const row of beauty || []) {
        const pid = String(row.id || '').trim();
        if (!pid || byId.has(pid)) continue;
        remember(pid, '', serviceCardUnitCost({ beautyCostPrice: row.cost_price }));
      }
    }
    const missingCodes = [...codes].filter((code) => !byCode.has(code));
    if (missingCodes.length > 0) {
      const codeFilter = `in.(${missingCodes.map((code) => `"${code.replace(/"/g, '')}"`).join(',')})`;
      const byCodeRows = await postgrest
        .get<Array<{ id?: string; code?: string; purchase_price?: number }>>(
          `/rex_${firmNr}_services`,
          { select: 'id,code,purchase_price', code: codeFilter, limit: 5000 },
          { schema: 'public' },
        )
        .catch(() => []);
      for (const row of byCodeRows || []) {
        remember(row.id, row.code, serviceCardUnitCost({ purchasePrice: row.purchase_price }));
      }
    }
    return { byId, byCode };
  }

  const idList = [...ids];
  if (idList.length > 0) {
    try {
      const { rows: services } = await postgres.query<{ id: string; code: string; purchase_price: string }>(
        `SELECT id::text AS id, code, purchase_price
         FROM services
         WHERE id = ANY($1::uuid[])`,
        [idList],
        { firmNr, periodNr },
      );
      for (const row of services || []) {
        remember(row.id, row.code, serviceCardUnitCost({ purchasePrice: row.purchase_price }));
      }
    } catch (error) {
      console.warn('[InvoicesAPI] hizmet kartı alış fiyatı okunamadı:', error);
    }
    const missing = idList.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      try {
        const { rows: beauty } = await postgres.query<{ id: string; cost_price: string }>(
          `SELECT id::text AS id, cost_price
           FROM beauty_services
           WHERE id = ANY($1::uuid[])`,
          [missing],
          { firmNr, periodNr },
        );
        for (const row of beauty || []) {
          remember(row.id, '', serviceCardUnitCost({ beautyCostPrice: row.cost_price }));
        }
      } catch (error) {
        console.warn('[InvoicesAPI] hizmet kartı maliyet alanı okunamadı:', error);
      }
    }
  }

  const missingCodes = [...codes].filter((code) => !byCode.has(code));
  if (missingCodes.length > 0) {
    try {
      const { rows: services } = await postgres.query<{ id: string; code: string; purchase_price: string }>(
        `SELECT id::text AS id, code, purchase_price
         FROM services
         WHERE code = ANY($1::text[])`,
        [missingCodes],
        { firmNr, periodNr },
      );
      for (const row of services || []) {
        remember(row.id, row.code, serviceCardUnitCost({ purchasePrice: row.purchase_price }));
      }
    } catch (error) {
      console.warn('[InvoicesAPI] hizmet kartı kod ile okunamadı:', error);
    }
  }

  return { byId, byCode };
}

async function attachInvoiceLineMix(
  invoices: Invoice[],
  firmNr: string | number,
  periodNr: string | number,
): Promise<Invoice[]> {
  if (!invoices.length) return invoices;
  const ids = invoices.map((inv) => String(inv.id || '').trim()).filter(Boolean);
  if (ids.length === 0) return invoices;

  const typesByInvoice = new Map<string, string[]>();
  const itemRows: SaleItemMixRow[] = [];
  const recordRow = (row: SaleItemMixRow) => {
    const id = String(row.invoice_id || '').trim();
    if (!id) return;
    itemRows.push(row);
    const list = typesByInvoice.get(id) || [];
    list.push(String(row.item_type ?? ''));
    typesByInvoice.set(id, list);
  };

  const fn = String(firmNr).padStart(3, '0');
  const pn = String(periodNr).padStart(2, '0');
  try {
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const itemsTable = `/rex_${fn}_${pn}_sale_items`;
      const chunkSize = 80;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const rows = await postgrest.get<SaleItemMixRow[]>(
          itemsTable,
          {
            select: 'invoice_id,item_type,quantity,product_id,item_code',
            invoice_id: `in.(${chunk.join(',')})`,
            limit: 20000,
          },
          { schema: 'public' },
        );
        for (const row of Array.isArray(rows) ? rows : []) recordRow(row);
      }
    } else {
      const { rows } = await postgres.query<SaleItemMixRow>(
        `SELECT invoice_id::text AS invoice_id, item_type, quantity,
                product_id::text AS product_id, item_code
         FROM sale_items
         WHERE invoice_id::text = ANY($1::text[])`,
        [ids],
        { firmNr: fn, periodNr: pn },
      );
      for (const row of rows || []) recordRow(row);
    }
  } catch (error) {
    console.warn('[InvoicesAPI] attachInvoiceLineMix failed:', error);
  }

  let cardCosts = { byId: new Map<string, number>(), byCode: new Map<string, number>() };
  try {
    cardCosts = await lookupServiceCardUnitCosts(itemRows, fn, pn);
  } catch (error) {
    console.warn('[InvoicesAPI] hizmet kart maliyeti okunamadı:', error);
  }

  const serviceLinesByInvoice = new Map<string, NonNullable<Invoice['service_lines']>>();
  for (const row of itemRows) {
    if (!isServiceInvoiceLineType(String(row.item_type ?? ''))) continue;
    const id = String(row.invoice_id || '').trim();
    if (!id) continue;
    const pid = String(row.product_id || '').trim();
    const code = String(row.item_code || '').trim();
    const unit = (pid && cardCosts.byId.get(pid)) || (code && cardCosts.byCode.get(code)) || 0;
    const list = serviceLinesByInvoice.get(id) || [];
    list.push({
      itemType: String(row.item_type ?? ''),
      quantity: lineQuantity(row),
      cardUnitCost: unit,
    });
    serviceLinesByInvoice.set(id, list);
  }

  return invoices.map((inv) => {
    const id = String(inv.id || '').trim();
    const mix: InvoiceLineMix = invoiceLineMixFromItemTypes(typesByInvoice.get(id) || [], {
      invoiceType: inv.invoice_type,
      invoiceCategory: inv.invoice_category,
    });
    return { ...inv, line_mix: mix, service_lines: serviceLinesByInvoice.get(id) || [] };
  });
}

export const invoicesAPI = {
  /**
   * Create new invoice
   * @param createOptions.skipProductStockUpdate — true ise satır kaydı yapılır ama ürün stoku güncellenmez (ör. sayım sonrası yalnızca belge/maliyet kaydı).
   */
  async create(invoice: Invoice, createOptions?: { skipProductStockUpdate?: boolean }): Promise<Invoice | null> {
    try {
      if (!String(invoice.invoice_no || '').trim()) {
        const allocated = await allocateNextInvoiceCode(
          invoice.invoice_type ?? (invoice as Invoice & { trcode?: number }).trcode
        );
        invoice.invoice_no = allocated || generateDefaultInvoiceStamp();
      }

      if (import.meta.env.DEV) {
        console.log('[InvoicesAPI] Creating invoice via Dynamic Public Tables...', invoice.invoice_no);
      }

      // Firma/dönem: fatura logicalref "1" iken ürünler firm_nr "001" — stok UPDATE eşleşmesi için normalize et
      const firmNr = normalizeFirmNrForRow((invoice as any).firma_id ?? ERP_SETTINGS.firmNr);
      const periodNr = normalizePeriodNrForRow((invoice as any).donem_id ?? ERP_SETTINGS.periodNr);

      const queryOptions = { firmNr, periodNr };

      // Map Invoice Category to TRCODE and Fiche Type based on Logo standards
      let trcode = Number(invoice.invoice_type || 0);
      let ficheType = 'sales_invoice';

      if (trcode === 0) {
        switch (invoice.invoice_category) {
          case 'Alis': trcode = 1; ficheType = 'purchase_invoice'; break;
          case 'Satis': trcode = 8; ficheType = 'sales_invoice'; break;
          case 'Iade': trcode = 3; ficheType = 'return_invoice'; break;
          case 'Irsaliye': trcode = 8; ficheType = 'waybill'; break;
          case 'Siparis': trcode = 1; ficheType = 'order'; break;
          case 'Hizmet': trcode = 9; ficheType = 'sales_invoice'; break;
          default: trcode = 8; ficheType = 'sales_invoice';
        }
      } else {
        // Infer ficheType from trcode (Logo standards)
        // trcode 6 = Alış İade → return_invoice (purchase_invoice DEĞİL)
        if ([1, 4, 5, 13, 26, 41, 42].includes(trcode)) ficheType = 'purchase_invoice';
        else if ([7, 8, 9, 14, 29, 30, 31, 32].includes(trcode)) ficheType = 'sales_invoice';
        else if ([2, 3, 6].includes(trcode)) ficheType = 'return_invoice';
        // Waybills (Irsaliye)
        else if ([10, 11, 12, 25].includes(trcode)) ficheType = 'waybill';
        // Orders (Siparis)
        else if ([20, 21].includes(trcode)) ficheType = 'order';
        // Quotes (Teklif)
        else if ([30, 31].includes(trcode)) ficheType = 'quote';
      }

      // Stok düşümü (parametre açıksa) kayıt öncesi — orphan fatura oluşmasın
      if (!createOptions?.skipProductStockUpdate && invoice.items?.length) {
        const preDeltas = await collectInvoiceStockDeltasByProduct(invoice, trcode);
        await assertStockDecreasesAllowed(preDeltas);
      }

      // PostgREST-only: fatura ve yan etkiler doğrudan HTTP (SQL köprüsü yok / kullanılmıyor)
      if (
        DB_SETTINGS.connectionProvider === 'rest_api' &&
        !(IS_TAURI && DB_SETTINGS.activeMode === 'hybrid')
      ) {
        const saved = await createInvoiceViaPostgrest(invoice, { firmNr, periodNr, trcode, ficheType });
        if (!saved?.id) throw new Error('Fatura PostgREST ile oluşturulamadı');
        await applyInvoiceStockUpdatesRestApi(invoice, createOptions, trcode);
        await applyInvoiceBalanceUpdatesRestApi(invoice, firmNr, trcode, ficheType);
        // Kasa satırı yazımı — hata olursa konsola yaz ama faturanın başarı
        // durumunu etkileme (eskiden olduğu gibi). Ancak artık payload
        // bağlamı ile yazıldığı için kök neden daha hızlı teşhis edilebilir.
        const cashInput = { ...invoice, id: saved.id };
        if (import.meta.env.DEV) {
          console.log('[InvoicesAPI] rest_api → kasa helper input:', {
            invoice_category: cashInput.invoice_category,
            payment_method: (cashInput as any).payment_method,
            total_amount: cashInput.total_amount,
            status: cashInput.status,
            invoice_no: cashInput.invoice_no,
            pm_implies_cash: paymentMethodImpliesCashInKasa((cashInput as any).payment_method),
          });
        }
        try {
          await writeCashRegisterLineForInvoice(cashInput, firmNr);
        } catch (cashErr: any) {
          console.error('[InvoicesAPI] rest_api → kasa satırı yazılamadı (fatura kaydı tamam):', {
            error: cashErr?.message || String(cashErr),
            invoice_no: cashInput.invoice_no,
            invoice_date: cashInput.invoice_date,
            payment_method: (cashInput as any).payment_method,
            cash_register_id: (cashInput as any).cash_register_id,
          });
        }
        void import('../messaging/messagingService').then(({ messagingService }) =>
          messagingService.maybeEnqueueInvoiceNotification(invoice, saved.id!, firmNr, periodNr)
        ).catch((e) => console.warn('[InvoicesAPI] WhatsApp kuyruk:', e));
        broadcastInvoiceMutation({
          skipProducts: Boolean(createOptions?.skipProductStockUpdate),
          detail: saved,
        });
        return saved;
      }

      // 1. Insert invoice header
      let rows;
      const newId = self.crypto.randomUUID();

      // 1a. Try Enhanced Schema (with store_id etc)
      const tEnh = import.meta.env.DEV ? '[InvoicesAPI] Enhanced_Insert' : '';
      if (import.meta.env.DEV) console.time(tEnh);
      try {
        // KDV=0 varsayımı: total_gross = total_net. İleride total_vat ayrılırsa
        // total_gross = total_net + total_vat formülüne geçilecek. Peşinat
        // cash_lines'a ayrıca yazılır; fiş başlığında düşülmez (net_amount =
        // total_amount / total_net).
        const subtotalVal = Number(invoice.subtotal || 0);
        const totalVatVal = Number(invoice.tax || 0);
        const totalGrossVal = subtotalVal + totalVatVal; // KDV=0 ise = total_net
        const paidAmountVal = Number(
          (invoice as any).paidAmount ?? (invoice as any).paid_amount ?? 0,
        );
        const result = await postgres.query(
          `INSERT INTO sales (
              id,
              firm_nr, period_nr, fiche_no, date, fiche_type, trcode,
              customer_id, customer_name, total_net, total_vat, total_discount, net_amount,
              total_gross, paid_amount,
              total_cost, gross_profit, profit_margin, currency, currency_rate,
              status, notes, document_no,
              payment_method, cashier, store_id, created_by_user_id
          ) VALUES ($1::text::uuid, $2::text, $3::text, $4::text, $5::text::timestamptz, $6::text, $7::text::int, $8::text::uuid, $9::text, $10::text::numeric, $11::text::numeric, $12::text::numeric, $13::text::numeric, $14::text::numeric, $15::text::numeric, $16::text::numeric, $17::text::numeric, $18::text::numeric, $19::text::numeric, $20::text, $21::text::numeric, $22::text, $23::text, $24::text, $25::text, $26::text, $27::text::uuid, $28::text::uuid) RETURNING id`,
          [
            newId,
            String(firmNr),
            String(periodNr),
            String(invoice.invoice_no),
            // Tarih: created_at ISO'su tercih edilir; `T12:00:00` UTC 12:00
            // olarak Postgres'e yazıldığı için yereldeki tarihi bir önceki güne
            // kaydırıyordu.
            (typeof invoice.created_at === 'string' && invoice.created_at) ||
              (typeof invoice.invoice_date === 'string' && invoice.invoice_date) ||
              new Date().toISOString(),
            ficheType,
            Number(trcode),
            // customer_id yoksa supplier_id'yi kullan (alış faturalarında tedarikçi UUID buraya yazılır)
            isValidUuid(invoice.customer_id) ? invoice.customer_id
              : isValidUuid(invoice.supplier_id) ? invoice.supplier_id : null,
            String(invoice.customer_name || invoice.supplier_name || ''),
            subtotalVal,
            totalVatVal,
            Number(invoice.discount || 0),
            Number(invoice.total_amount || 0),
            totalGrossVal,
            paidAmountVal,
            Number(invoice.total_cost || 0),
            Number(invoice.gross_profit || 0),
            Number(invoice.profit_margin || 0),
            String(invoice.currency || 'IQD'),
            Number(invoice.currency_rate || 1),
            String((invoice as any).status || 'completed'),
            String(invoice.notes || ''),
            String((invoice as any).document_no || invoice.invoice_no || ''),
            String((invoice as any).payment_method || 'Nakit'),
            String((invoice as any).cashier || ''),
            isValidUuid((invoice as any).store_id) ? (invoice as any).store_id : null,
            isValidUuid((invoice as any).created_by_user_id) ? (invoice as any).created_by_user_id : null
          ],
          queryOptions
        );
        rows = result.rows;
      } catch (e) {
        console.warn('Enhanced insert threw error directly:', e);
        rows = [];
      }
      if (import.meta.env.DEV) console.timeEnd(tEnh);

      // Check if enhanced insert failed (empty rows mean failure in postgres.ts wrapper)
      // If rows is empty, it means the INSERT failed, likely due to schema mismatch or data error.
      if (!rows || rows.length === 0) {
        console.warn('[InvoicesAPI] Enhanced INSERT failed (swallowed error or 0 rows), trying legacy fallback...');

        // 1b. Fallback to Legacy Schema
        const tLeg = import.meta.env.DEV ? '[InvoicesAPI] Legacy_Insert' : '';
        if (import.meta.env.DEV) console.time(tLeg);
        const subtotalValLeg = Number(invoice.subtotal || 0);
        const totalVatValLeg = Number(invoice.tax || 0);
        const totalGrossValLeg = subtotalValLeg + totalVatValLeg; // KDV=0 ise = total_net
        const paidAmountValLeg = Number(
          (invoice as any).paidAmount ?? (invoice as any).paid_amount ?? 0,
        );
        const result = await postgres.query(
          `INSERT INTO sales (
              id,
              firm_nr, period_nr, fiche_no, date, fiche_type, trcode,
              customer_id, customer_name, total_net, total_vat, total_discount, net_amount,
              total_gross, paid_amount,
              total_cost, gross_profit, profit_margin, currency, currency_rate,
              status, notes, payment_method
          ) VALUES ($1::text::uuid, $2::text, $3::text, $4::text, $5::text::timestamptz, $6::text, $7::text::int, $8::text::uuid, $9::text, $10::text::numeric, $11::text::numeric, $12::text::numeric, $13::text::numeric, $14::text::numeric, $15::text::numeric, $16::text::numeric, $17::text::numeric, $18::text::numeric, $19::text, $20::text::numeric, $21::text, $22::text, $23::text) RETURNING id`,
          [
            newId,
            String(firmNr),
            String(periodNr),
            String(invoice.invoice_no),
            invoice.created_at || new Date(),
            ficheType,
            Number(trcode),
            isValidUuid(invoice.customer_id) ? invoice.customer_id
              : isValidUuid(invoice.supplier_id) ? invoice.supplier_id : null,
            String(invoice.customer_name || invoice.supplier_name || ''),
            subtotalValLeg,
            totalVatValLeg,
            Number(invoice.discount || 0),
            Number(invoice.total_amount || 0),
            totalGrossValLeg,
            paidAmountValLeg,
            Number(invoice.total_cost || 0),
            Number(invoice.gross_profit || 0),
            Number(invoice.profit_margin || 0),
            String(invoice.currency || 'IQD'),
            Number(invoice.currency_rate || 1),
            String((invoice as any).status || 'completed'),
            String(invoice.notes || ''),
            String((invoice as any).payment_method || 'Nakit'),
          ],
          queryOptions
        );
        rows = result.rows;
        if (import.meta.env.DEV) console.timeEnd(tLeg);
      }

      const invoiceId = rows[0]?.id;
      if (!invoiceId) throw new Error("Invoice creation failed");

      const cashierName = String((invoice as any).cashier || '').trim();
      if (cashierName) {
        await postgres.query(
          `UPDATE sales SET cashier = $1::text WHERE id = $2::text::uuid`,
          [cashierName, invoiceId],
          queryOptions,
        ).catch(() => { /* legacy şemada kolon yoksa yoksay */ });
      }

      // Enhanced INSERT düşünce legacy yol payment_method yazmazsa kolon boş kalır.
      // Boş yöntem rapor ve ekstrede veresiye okunur; kasa ise tahsilatı yazar.
      const paymentMethodWrite = String((invoice as any).payment_method || 'Nakit').trim() || 'Nakit';
      await postgres.query(
        `UPDATE sales SET payment_method = $1::text
          WHERE id = $2::text::uuid
            AND (payment_method IS NULL OR TRIM(payment_method) = '')`,
        [paymentMethodWrite, invoiceId],
        queryOptions,
      ).catch(() => { /* kolon yoksa yoksay */ });

      // 2. Insert invoice items (tek INSERT) + 3. stok güncellemeleri paralel
      if (invoice.items && invoice.items.length > 0) {
        const COLS = 24;
        const rowTuples: string[] = [];
        const flatParams: unknown[] = [];

        const stockPromises: Promise<void>[] = [];

        for (let idx = 0; idx < invoice.items.length; idx++) {
          const item = invoice.items[idx]!;
          const productId = item.code || item.productId;
          const productUuid = resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown });
          const unitMultiplier = Number((item as any).multiplier || 1);
          const baseQty = invoiceLineStockQuantity(item as Record<string, unknown>);
          const unitPriceFC = Number((item as any).unitPriceFC || item.unitPrice || item.price || 0);
          const itemCurrency = String((item as any).currency || (invoice as any).currency || 'IQD');

          const base = idx * COLS;
          const ph = [
            `$${base + 1}::text::uuid`,
            `$${base + 2}::text::uuid`,
            `$${base + 3}::text`,
            `$${base + 4}::text`,
            `$${base + 5}::uuid`,
            `$${base + 6}::text`,
            `$${base + 7}::text`,
            `$${base + 8}::text::numeric`,
            `$${base + 9}::text`,
            `$${base + 10}::text::numeric`,
            `$${base + 11}::text::numeric`,
            `$${base + 12}::text::numeric`,
            `$${base + 13}::text::numeric`,
            `$${base + 14}::text::numeric`,
            `$${base + 15}::text::numeric`,
            `$${base + 16}::text::numeric`,
            `$${base + 17}::text::numeric`,
            `$${base + 18}::text::numeric`,
            `$${base + 19}::text::numeric`,
            `$${base + 20}::text::numeric`,
            `$${base + 21}::text`,
            `$${base + 22}::date`,
            `$${base + 23}::text`,
            `$${base + 24}::text`,
          ];
          rowTuples.push(`(${ph.join(', ')})`);

          flatParams.push(
            self.crypto.randomUUID(),
            invoiceId,
            String(firmNr),
            String(periodNr),
            productUuid,
            saleItemVisibleCode(item as { code?: unknown; productId?: unknown }),
            String(item.description || item.productName),
            Number(item.quantity),
            String((item as any).unit || 'Adet'),
            Number(item.unitPrice || item.price),
            Number(item.discount || 0),
            Number((item as any).taxRate || (item as any).vat_rate || 0),
            Number(item.total || item.netAmount),
            Number(item.netAmount || item.total),
            Number(item.unitCost || 0),
            Number(item.totalCost || 0),
            Number(item.grossProfit || 0),
            unitMultiplier,
            baseQty,
            unitPriceFC,
            itemCurrency,
            invoiceLineDateOrNull((item as any).expiryDate),
            String((item as any).batchNo || '').trim() || null,
            invoiceLineTypeToDb((item as any).type ?? (item as any).lineType)
          );

          const isStockLine = isInvoiceStockLineType((item as any).type, invoice.invoice_category);
          if (productId && isStockLine) {
            const stockModifier = invoiceLineStockDelta(
              invoice.invoice_category,
              Number(trcode),
              baseQty
            );

            if (stockModifier !== 0 && !createOptions?.skipProductStockUpdate) {
              const pid = String(productId).trim();
              stockPromises.push(
                postgres
                  .query<{ id: string; code: string; stock: string }>(
                    `UPDATE products AS p
                 SET stock = COALESCE(p.stock::numeric, 0) + $1::numeric
                 FROM (
                   SELECT p2.id
                   FROM products p2
                   LEFT JOIN product_barcodes pb ON pb.product_id = p2.id
                   WHERE (
                     btrim(COALESCE(p2.code, '')) = btrim($2::text)
                     OR btrim(COALESCE(p2.barcode, '')) = btrim($2::text)
                     OR p2.id::text = btrim($2::text)
                     OR btrim(COALESCE(pb.barcode_code, '')) = btrim($2::text)
                   )
                   AND (
                     btrim(p2.firm_nr::text) = btrim($3::text)
                     OR (
                       btrim(p2.firm_nr::text) ~ '^[0-9]+$'
                       AND btrim($3::text) ~ '^[0-9]+$'
                       AND btrim(p2.firm_nr::text)::bigint = btrim($3::text)::bigint
                     )
                   )
                   LIMIT 1
                 ) AS sub
                 WHERE p.id = sub.id
                 RETURNING p.id, p.code, p.stock`,
                    [stockModifier, pid, firmNr],
                    queryOptions
                  )
                  .then((stkRes) => {
                    if (!stkRes.rows?.length) {
                      console.warn('[InvoicesAPI] Stok güncellenemedi — ürün veya firma eşleşmedi', {
                        item_code: pid,
                        firmNr,
                        stockModifier,
                        invoice_no: invoice.invoice_no,
                        category: invoice.invoice_category
                      });
                    }
                  })
              );
            }
          }
        }

        await postgres.query(
          `INSERT INTO sale_items (
                id,
                invoice_id, firm_nr, period_nr, product_id, item_code, item_name,
                quantity, unit, unit_price, discount_rate, vat_rate,
                total_amount, net_amount,
                unit_cost, total_cost, gross_profit,
                unit_multiplier, base_quantity, unit_price_fc, currency,
                expiry_date, batch_no, item_type
             ) VALUES ${rowTuples.join(', ')}`,
          flatParams,
          queryOptions
        );

        if (stockPromises.length > 0) {
          await Promise.all(stockPromises);
        }
      }

      // 4. Cari borç: yalnızca veresiye / açık hesap (nakit-kart satışta müşteri seçili olsa bile borç yazılmaz)
      const accountId = invoice.customer_id || invoice.supplier_id;
      const salePm = (invoice as any).payment_method as string | undefined;
      if (accountId && isValidUuid(accountId)) {
        const amount = invoiceLedgerBalanceAmount(invoice);
        const target = resolveInvoiceBalanceLedgerTarget(invoice, salePm);
        const returnDelta = invoiceReturnStoredBalanceDelta(invoiceCashInputFromInvoice(invoice));
        if (returnDelta) {
          if (returnDelta.customer) {
            await postgres.query(
              `UPDATE customers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
              [returnDelta.customer, accountId, firmNr],
              queryOptions
            ).catch(() => { });
          }
          if (returnDelta.supplier) {
            await postgres.query(
              `UPDATE suppliers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid`,
              [returnDelta.supplier, accountId],
              queryOptions
            ).catch(() => { });
          }
        } else if (target === 'customer' && invoice.invoice_category !== 'Iade') {
          // Veresiye satış / verilen hizmet: müşteri borcu artar
          await postgres.query(
            `UPDATE customers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
            [amount, accountId, firmNr],
            queryOptions
          ).catch(() => { }); // Müşteri bulunamazsa sessizce geç
        } else if (target === 'supplier') {
          // Alış / alınan hizmet: yalnızca açık hesap / veresiye — peşin alışta tedarikçi borcu yazılmaz
          await postgres.query(
            `UPDATE suppliers SET balance = COALESCE(balance, 0) + $1::numeric WHERE id = $2::uuid`,
            [amount, accountId],
            queryOptions
          ).catch(() => { });
        } else if (invoice.invoice_category === 'Iade') {
          // İade: trcode'a göre yön belirle
          // trcode 3 = müşteriden iade → müşteri bakiyesi azalır
          // trcode 2 = tedarikçiye iade → tedarikçi bakiyesi azalır
          if (trcode === 3 || ficheType === 'return_invoice') {
            const { rowCount } = await postgres.query(
              `UPDATE customers SET balance = COALESCE(balance, 0) - $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
              [amount, accountId, firmNr],
              queryOptions
            ).catch(() => ({ rowCount: 0 }));
            if (!rowCount) {
              await postgres.query(
                `UPDATE suppliers SET balance = COALESCE(balance, 0) - $1::numeric WHERE id = $2::uuid`,
                [amount, accountId],
                queryOptions
              ).catch(() => { });
            }
          }
        }
      }

      // 5. Nakit ödeme: kasaya tahsilat satırı yaz (insert anında).
      // Edit path'i ile birebir aynı helper; tekilleme (fiche_no) sayesinde edit+save'de
      // aynı fiş no için çift kasa satırı oluşmaz.
      try {
        const createdInvoice: Invoice = { ...invoice, id: invoiceId };
        if (import.meta.env.DEV) {
          console.log('[InvoicesAPI] create → kasa helper input:', {
            invoice_category: createdInvoice.invoice_category,
            payment_method: (createdInvoice as any).payment_method,
            total_amount: createdInvoice.total_amount,
            status: createdInvoice.status,
            invoice_no: createdInvoice.invoice_no,
            pm_implies_cash: paymentMethodImpliesCashInKasa((createdInvoice as any).payment_method),
          });
        }
        await writeCashRegisterLineForInvoice(createdInvoice, firmNr);
      } catch (cashErr: any) {
        console.warn('[InvoicesAPI] create → kasa helper hata:', cashErr?.message || String(cashErr));
      }

      // 5.1) Cari simetri: account_movements (borç + tahsilat) — 16.10.2026 kök düzeltmesi
      // (DUBLE BEA-2026-MVAZ674A senaryosu: nakit ödemede cari hareketi yazılmıyordu,
      // bu fonksiyon cash_lines simetrisini account_movements tarafında da sağlar).
      try {
        const createdInvoice: Invoice = { ...invoice, id: invoiceId };
        await writeAccountMovementsForInvoice(createdInvoice, firmNr);
      } catch (amErr: any) {
        console.warn('[InvoicesAPI] create → cari simetri hata:', amErr?.message || String(amErr));
      }

      void import('../messaging/messagingService').then(({ messagingService }) =>
        messagingService.maybeEnqueueInvoiceNotification(invoice, invoiceId, firmNr, periodNr)
      ).catch((e) => console.warn('[InvoicesAPI] WhatsApp kuyruk:', e));

      const createdResult = {
        ...invoice,
        id: invoiceId,
        created_at: new Date().toISOString()
      };
      broadcastInvoiceMutation({
        skipProducts: Boolean(createOptions?.skipProductStockUpdate),
        detail: createdResult,
      });
      return createdResult;
    } catch (error: any) {
      console.error('[InvoicesAPI] create failed:', error);
      console.error('[InvoicesAPI] Failed Invoice Data:', JSON.stringify(invoice, null, 2));
      if (DB_SETTINGS.connectionProvider === 'rest_api' && shouldTryRestApiCreateFallback(error)) {
        try {
          const firmNr = normalizeFirmNrForRow((invoice as any).firma_id ?? ERP_SETTINGS.firmNr);
          const periodNr = normalizePeriodNrForRow((invoice as any).donem_id ?? ERP_SETTINGS.periodNr);
          let trcode = Number(invoice.invoice_type || 0);
          let ficheType = deriveFicheTypeFromTrcode(trcode);
          if (trcode === 0) {
            switch (invoice.invoice_category) {
              case 'Alis': trcode = 1; ficheType = 'purchase_invoice'; break;
              case 'Satis': trcode = 8; ficheType = 'sales_invoice'; break;
              case 'Iade': trcode = 3; ficheType = 'return_invoice'; break;
              case 'Irsaliye': trcode = 8; ficheType = 'waybill'; break;
              case 'Siparis': trcode = 1; ficheType = 'order'; break;
              case 'Hizmet': trcode = 9; ficheType = 'sales_invoice'; break;
              default: trcode = 8; ficheType = 'sales_invoice';
            }
          }
          console.warn('[InvoicesAPI] PostgreSQL timeout; trying PostgREST create fallback...');
          const saved = await createInvoiceViaPostgrest(invoice, { firmNr, periodNr, trcode, ficheType });
          if (saved?.id) {
            await applyInvoiceBalanceUpdatesRestApi(invoice, firmNr, trcode, ficheType).catch((e) =>
              console.warn('[InvoicesAPI] Fallback cari/kasa bakiye:', e)
            );
            await writeCashRegisterLineForInvoice({ ...invoice, id: saved.id }, firmNr);
            // Cari simetri (account_movements) — 16.10.2026 kök düzeltmesi
            await writeAccountMovementsForInvoice({ ...invoice, id: saved.id }, firmNr).catch((e) =>
              console.warn('[InvoicesAPI] Fallback cari simetri:', e)
            );
            void import('../messaging/messagingService').then(({ messagingService }) =>
              messagingService.maybeEnqueueInvoiceNotification(invoice, saved.id!, firmNr, periodNr)
            ).catch((e) => console.warn('[InvoicesAPI] WhatsApp kuyruk:', e));
            broadcastInvoiceMutation({
              skipProducts: Boolean(createOptions?.skipProductStockUpdate),
              detail: saved,
            });
            return saved;
          }
        } catch (fallbackErr: any) {
          console.error('[InvoicesAPI] PostgREST create fallback failed:', fallbackErr);
        }
      }
      throw new Error(error.message || 'Fatura kaydedilemedi');
    }
  },

  /**
   * Get invoices with pagination and filters
   */
  async getPaginated(options: {
    page?: number;
    pageSize?: number;
    search?: string;
    status?: string;
    startDate?: string;
    endDate?: string;
    customerId?: string;
    invoiceCategory?: string;
    /** Birden fazla kategori (ör. Satış + İade) — invoiceType yokken birleşik SQL filtresi */
    invoiceCategories?: string[];
    invoiceType?: number;
    firmNr?: string | number;
    periodNr?: string | number;
    /** false (varsayılan): iptal/silinen faturalar listede görünmez */
    includeCancelled?: boolean;
    /** true: yalnızca silinen/iptal faturalar */
    cancelledOnly?: boolean;
  }): Promise<{ data: Invoice[]; total: number; page: number; pageSize: number; totalPages: number }> {
    const {
      page = 1,
      pageSize = 50,
      search,
      status,
      startDate,
      endDate,
      customerId,
      invoiceCategory,
      invoiceCategories,
      invoiceType,
      includeCancelled = false,
      cancelledOnly = false,
    } = options;

    try {
      const firmNr = options.firmNr ?? ERP_SETTINGS.firmNr;
      const periodNr = options.periodNr ?? ERP_SETTINGS.periodNr;
      const categoryKey = normalizeInvoiceCategoryKey(invoiceCategory);
      const categoryKeys =
        invoiceCategories?.length
          ? invoiceCategories.map((c) => normalizeInvoiceCategoryKey(c)).filter((c): c is string => !!c)
          : categoryKey
            ? [categoryKey]
            : [];

      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('./postgrestClient');
        const tableName = `/rex_${String(firmNr).padStart(3, '0')}_${String(periodNr).padStart(2, '0')}_sales`;

        const baseFilters: Record<string, string | number> = {
          select: '*',
          order: 'date.desc',
        };

        if (invoiceType !== undefined && invoiceType !== null && invoiceType !== 0) {
          const legacyFicheTypes = legacyFicheTypesByInvoiceType(invoiceType);
          const excludeTr = excludedSiblingReturnTrcodes(invoiceType);
          if (legacyFicheTypes.length > 0 && excludeTr.length > 0) {
            // trcode eşleşmesi VEYA (legacy fiche_type VE kardeş iade trcode değil)
            baseFilters.or = `(trcode.eq.${String(invoiceType)},and(fiche_type.in.(${legacyFicheTypes.join(',')}),trcode.not.in.(${excludeTr.join(',')})))`;
          } else if (legacyFicheTypes.length > 0) {
            baseFilters.or = `(trcode.eq.${String(invoiceType)},fiche_type.in.(${legacyFicheTypes.join(',')}))`;
          } else {
            baseFilters.trcode = `eq.${String(invoiceType)}`;
          }
        } else if (categoryKeys.length > 0) {
          const { trcodes, ficheTypes, excludeServiceDocs } = trcodeAndFicheTypesForCategories(categoryKeys);
          if (trcodes.length > 0 && ficheTypes.length > 0) {
            if (excludeServiceDocs) {
              baseFilters.or = `(trcode.in.(${trcodes.join(',')}),and(fiche_type.in.(${ficheTypes.join(',')}),trcode.not.in.(${SERVICE_DOC_TRCODES.join(',')})))`;
            } else {
              baseFilters.or = `(trcode.in.(${trcodes.join(',')}),fiche_type.in.(${ficheTypes.join(',')}))`;
            }
          } else if (trcodes.length > 0) {
            baseFilters.trcode = `in.(${trcodes.join(',')})`;
          } else if (ficheTypes.length > 0) {
            if (excludeServiceDocs) {
              baseFilters.and = `(fiche_type.in.(${ficheTypes.join(',')}),trcode.not.in.(${SERVICE_DOC_TRCODES.join(',')}))`;
            } else {
              baseFilters.fiche_type = `in.(${ficheTypes.join(',')})`;
            }
          }
        }

        if (search) {
          const s = String(search).replace(/,/g, '\\,');
          const searchOr = `fiche_no.ilike.*${s}*,notes.ilike.*${s}*,document_no.ilike.*${s}*,cashier.ilike.*${s}*,customer_name.ilike.*${s}*`;
          const prevOr = typeof baseFilters.or === 'string' ? baseFilters.or : '';
          // PostgREST: iç içe or birleştirme sözdizimini bozmamak için and ile ayır
          if (prevOr) {
            baseFilters.and = `(or${prevOr},or(${searchOr}))`;
            delete baseFilters.or;
          } else {
            baseFilters.or = `(${searchOr})`;
          }
        }
        if (status) baseFilters.status = `eq.${status}`;
        if (customerId) baseFilters.customer_id = `eq.${customerId}`;

        // PostgREST tek parametrede iki ayrı date filtresini desteklemediği için tarih aralığını istemci tarafında kesinleştiriyoruz.
        // Sunucu max-rows kesmesini aşmak için yüksek limit iste
        baseFilters.limit = Math.min(Math.max(pageSize * Math.max(page, 1) + pageSize, 5000), 20000);

        const fullRows = await postgrest.get<any[]>(
          tableName,
          baseFilters,
          { schema: 'public' }
        );

        const filteredRows = (Array.isArray(fullRows) ? fullRows : []).filter((r: any) => {
          const cancelled =
            r?.is_cancelled === true || isInvoiceCancelledStatus(String(r?.status || ''));
          if (cancelledOnly && !cancelled) return false;
          if (!includeCancelled && !cancelledOnly && cancelled) return false;
          // Postgres `Etc/UTC`; kullanıcı local takvim gününe göre filtre uygulamalı
          // (örn. TR UTC+3'te gece 01:00 yapılan satış → local bugün, UTC dün).
          const dLocal = localCalendarDateKey(r?.date);
          if (startDate && dLocal && dLocal < String(startDate).substring(0, 10)) return false;
          if (endDate && dLocal && dLocal > String(endDate).substring(0, 10)) return false;
          // PostgREST or/and sözdizimi zayıf olabilir — kardeş iade trcode savunması
          if (
            invoiceType !== undefined &&
            invoiceType !== null &&
            invoiceType !== 0
          ) {
            const excludeTr = excludedSiblingReturnTrcodes(invoiceType);
            if (excludeTr.length > 0) {
              const tr = Number(r?.trcode ?? 0);
              const ft = String(r?.fiche_type || '').trim().toLowerCase();
              const matchesType = tr === Number(invoiceType);
              const matchesLegacyFiche =
                (ft === 'return_invoice' || ft === 'i') && !excludeTr.includes(tr);
              if (!matchesType && !matchesLegacyFiche) return false;
            }
          }
          // Ürün Alış/Satış: hizmet belgeleri (4/9) fiche_type sızıntısına karşı
          if (categoryKeys.length > 0) {
            const { excludeServiceDocs } = trcodeAndFicheTypesForCategories(categoryKeys);
            if (excludeServiceDocs && SERVICE_DOC_TRCODES.includes(Number(r?.trcode ?? 0))) {
              return false;
            }
          }
          return true;
        });

        const total = filteredRows.length;
        const start = Math.max(0, (page - 1) * pageSize);
        const end = start + pageSize;
        const invoices = await attachInvoiceLineMix(
          filteredRows.slice(start, end).map(mapDatabaseInvoiceToInvoice),
          firmNr,
          periodNr,
        );

        return {
          data: invoices,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize)
        };
      }

      let sql = `SELECT * FROM sales WHERE 1=1`;
      const params: any[] = [];
      let paramIndex = 1;

      console.log('[InvoicesAPI] [getPaginated] Base SQL:', sql);
      console.log('[InvoicesAPI] [getPaginated] ERP Context:', { firmNr, periodNr });
      console.log('[InvoicesAPI] [getPaginated] Options:', options);

      // Filter by fiche_type or trcode based on category
      if (invoiceType !== undefined && invoiceType !== null && invoiceType !== 0) {
        const legacyFicheTypes = legacyFicheTypesByInvoiceType(invoiceType);
        const excludeTr = excludedSiblingReturnTrcodes(invoiceType);
        if (legacyFicheTypes.length > 0 && excludeTr.length > 0) {
          // Satış iade (3) ≠ alış iade (6): ortak return_invoice fiche_type yüzünden karışmasın
          sql += ` AND (
            trcode::text = $${paramIndex}::text
            OR (
              fiche_type::text = ANY($${paramIndex + 1}::text[])
              AND COALESCE(trcode, 0) NOT IN (${excludeTr.join(',')})
            )
          )`;
          params.push(String(invoiceType), legacyFicheTypes);
          paramIndex += 2;
        } else if (legacyFicheTypes.length > 0) {
          sql += ` AND (trcode::text = $${paramIndex}::text OR fiche_type::text = ANY($${paramIndex + 1}::text[]))`;
          params.push(String(invoiceType), legacyFicheTypes);
          paramIndex += 2;
        } else {
          sql += ` AND trcode::text = $${paramIndex}::text`;
          params.push(String(invoiceType));
          paramIndex++;
        }
      } else if (categoryKeys.length > 0) {
        const { trcodes, ficheTypes, includesAlis, excludeServiceDocs } =
          trcodeAndFicheTypesForCategories(categoryKeys);

        if (trcodes.length > 0) {
          sql += ` AND (trcode::int IN (${trcodes.join(',')})`;
          if (ficheTypes.length > 0) {
            if (excludeServiceDocs) {
              // Alınan/Verilen Hizmet purchase_invoice/sales_invoice fiche ile yazılır; ürün listesine sızmasın
              sql += ` OR (
                fiche_type::text = ANY($${paramIndex}::text[])
                AND COALESCE(trcode, 0) NOT IN (${SERVICE_DOC_TRCODES.join(',')})
              )`;
            } else {
              sql += ` OR fiche_type::text = ANY($${paramIndex}::text[])`;
            }
            params.push(ficheTypes);
            paramIndex++;
          }
          if (includesAlis) {
            sql += ` OR (
              fiche_type::text = 'return_invoice'
              AND customer_id IS NOT NULL
              AND EXISTS (SELECT 1 FROM suppliers sup WHERE sup.id = sales.customer_id)
            )`;
          }
          sql += `)`;
        } else {
          const ficheTypesFallback = ficheTypes.length ? ficheTypes : ['sales_invoice'];
          if (excludeServiceDocs) {
            sql += ` AND fiche_type::text = ANY($${paramIndex}::text[]) AND COALESCE(trcode, 0) NOT IN (${SERVICE_DOC_TRCODES.join(',')})`;
          } else {
            sql += ` AND fiche_type::text = ANY($${paramIndex}::text[])`;
          }
          params.push(ficheTypesFallback);
          paramIndex++;
        }
      }

      if (search) {
        sql += ` AND (fiche_no::text ILIKE $${paramIndex}::text OR notes::text ILIKE $${paramIndex}::text OR document_no::text ILIKE $${paramIndex}::text OR cashier::text ILIKE $${paramIndex}::text OR customer_name::text ILIKE $${paramIndex}::text)`;
        params.push(`%${search}%`);
        paramIndex++;
      }

      if (status) {
        sql += ` AND status::text = $${paramIndex}::text`;
        params.push(status);
        paramIndex++;
      }

      if (customerId) {
        sql += ` AND customer_id::text = $${paramIndex}::text`;
        params.push(customerId);
        paramIndex++;
      }

      if (startDate) {
        sql += ` AND date::date >= $${paramIndex}::date`;
        // Fix: Truncate to YYYY-MM-DD to avoid "error serializing parameter"
        params.push(String(startDate).substring(0, 10));
        paramIndex++;
      }

      if (endDate) {
        sql += ` AND date::date <= $${paramIndex}::date`;
        // Fix: Truncate to YYYY-MM-DD to avoid "error serializing parameter"
        params.push(String(endDate).substring(0, 10));
        paramIndex++;
      }

      if (cancelledOnly) {
        sql += ` AND (COALESCE(is_cancelled, false) = true OR LOWER(TRIM(COALESCE(status, ''))) IN ('iptal', 'silindi', 'cancelled', 'canceled', 'deleted'))`;
      } else if (!includeCancelled) {
        sql += ` AND COALESCE(is_cancelled, false) = false AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('iptal', 'silindi', 'cancelled', 'canceled', 'deleted')`;
      }

      const queryOpts = {
        firmNr: String(firmNr).padStart(3, '0'),
        periodNr: String(periodNr).padStart(2, '0'),
      };

      // Count total — firmNr/periodNr zorunlu (ERP_SETTINGS stale olsa bile doğru tablo)
      const { rows: countRows } = await postgres.query(
        `SELECT COUNT(*) as total FROM (${sql}) as sub`,
        params,
        queryOpts,
      );
      const total = countRows && countRows[0] ? parseInt(countRows[0].total) : 0;

      // Add ordering and pagination
      // date kolonu timestamptz — saat bilgisini içerir; aynı anda
      // birden fazla fatura olursa tie-break id DESC ile (en yeni
      // eklenen/UUID büyük olan) deterministik sıra garantilenir.
      sql += ` ORDER BY date DESC, id DESC LIMIT $${paramIndex}::text::int OFFSET $${paramIndex + 1}::text::int`;
      params.push(pageSize);
      params.push((page - 1) * pageSize);

      const { rows } = await postgres.query(sql, params, queryOpts);
      const invoices = await attachInvoiceLineMix(
        rows.map(mapDatabaseInvoiceToInvoice),
        firmNr,
        periodNr,
      );

      return {
        data: invoices,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize)
      };
    } catch (error) {
      console.error('[InvoicesAPI] getPaginated failed:', error);
      return { data: [], total: 0, page, pageSize, totalPages: 0 };
    }
  },

  /**
   * Get invoice by ID
   */
  async getById(id: string): Promise<Invoice | null> {
    const firmNr = ERP_SETTINGS.firmNr;
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;

    const firmNrStr = String(firmNr ?? '').trim();
    const parsedFirm = firmNrStr ? parseInt(firmNrStr, 10) : NaN;
    const firmFromInt = Number.isFinite(parsedFirm) ? String(parsedFirm).padStart(3, '0') : '';
    const firmVariants = Array.from(
      new Set(
        [firmNrStr, firmNrStr ? firmNrStr.padStart(3, '0') : '', firmFromInt].filter((x) => Boolean(x))
      )
    );
    if (firmVariants.length === 0) {
      firmVariants.push(String(ERP_SETTINGS.firmNr || '001').padStart(3, '0'));
    }

    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      try {
        const { postgrest } = await import('./postgrestClient');
        const sessionFirm = String(firmVariants[0] || ERP_SETTINGS.firmNr || '001').padStart(3, '0');
        const sessionPeriod = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');

        const fetchHeader = async (fn: string, pn: string): Promise<any | null> => {
          const path = `/rex_${fn}_${pn}_sales`;
          const rows = await postgrest.get<any[]>(
            path,
            { select: '*', id: `eq.${cleanId}`, limit: 1 },
            { schema: 'public' }
          );
          return Array.isArray(rows) && rows[0] ? rows[0] : null;
        };

        let header: any | null =
          (await fetchHeader(sessionFirm, sessionPeriod)) ||
          (firmVariants.length > 1 ? await fetchHeader(String(firmVariants[1]).padStart(3, '0'), sessionPeriod) : null);

        if (!header) {
          for (const fv of firmVariants.slice(2)) {
            header = await fetchHeader(String(fv).padStart(3, '0'), sessionPeriod);
            if (header) break;
          }
        }

        if (!header) {
          console.warn('[InvoicesAPI] getById PostgREST: sales başlığı bulunamadı', cleanId);
          return null;
        }

        const fn = String(header.firm_nr ?? sessionFirm).padStart(3, '0');
        const pn = String(header.period_nr ?? sessionPeriod).padStart(2, '0');
        const itemsPath = `/rex_${fn}_${pn}_sale_items`;

        const invoice = mapDatabaseInvoiceToInvoice(header);

        let itemRows: any[] = [];
        try {
          const rows = await postgrest.get<any[]>(
            itemsPath,
            { select: '*', invoice_id: `eq.${cleanId}`, order: 'id.asc' },
            { schema: 'public' }
          );
          itemRows = Array.isArray(rows) ? rows : [];
        } catch (e) {
          console.warn('[InvoicesAPI] getById PostgREST sale_items (invoice_id) failed:', e);
        }

        if (itemRows.length === 0) {
          try {
            const rows = await postgrest.get<any[]>(
              itemsPath,
              {
                select: '*',
                or: `(invoice_id.eq.${cleanId},sale_id.eq.${cleanId})`,
                order: 'id.asc',
              },
              { schema: 'public' }
            );
            itemRows = Array.isArray(rows) ? rows : [];
          } catch (e) {
            console.warn('[InvoicesAPI] getById PostgREST sale_items (or invoice_id/sale_id) failed:', e);
          }
        }

        invoice.items = itemRows.map((row) => mapSaleItemRowToInvoiceLine(row, invoice));
        await hydrateInvoiceItemDisplayCodes(invoice.items);
        await hydrateInvoiceCariCodes(invoice);
        if (itemRows.length === 0) {
          console.warn('[InvoicesAPI] getById PostgREST: sale_items boş', cleanId, { itemsPath });
        }
        return invoice;
      } catch (error) {
        console.error('[InvoicesAPI] getById PostgREST failed:', error);
        return null;
      }
    }

    let rows: any[];
    try {
      const sessionFirmPad = String(firmVariants[0] || firmNrStr || ERP_SETTINGS.firmNr || '001').padStart(3, '0');
      const sessionPeriodPad = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');
      const sessionOpts = { firmNr: sessionFirmPad, periodNr: sessionPeriodPad };
      /* join_* ile s.customer_name çakışması yok; tedarikçi adı her zaman join'den gelir */
      let res = await postgres.query(
        `SELECT s.*, c.name AS join_customer_name, c.code AS join_customer_code,
                sup.name AS join_supplier_name, sup.code AS join_supplier_code
         FROM sales s
         LEFT JOIN customers c ON s.customer_id = c.id
         LEFT JOIN suppliers sup ON s.customer_id = sup.id
         WHERE s.id::text = $1 AND s.firm_nr::text = $2`,
        [cleanId, firmVariants[0] || firmNrStr],
        sessionOpts,
      );
      rows = res.rows;
      if (rows.length === 0 && firmVariants.length > 1) {
        for (let i = 1; i < firmVariants.length; i++) {
          const fn = String(firmVariants[i]).padStart(3, '0');
          res = await postgres.query(
            `SELECT s.*, c.name AS join_customer_name, c.code AS join_customer_code,
                    sup.name AS join_supplier_name, sup.code AS join_supplier_code
             FROM sales s
             LEFT JOIN customers c ON s.customer_id = c.id
             LEFT JOIN suppliers sup ON s.customer_id = sup.id
             WHERE s.id::text = $1 AND s.firm_nr::text = $2`,
            [cleanId, firmVariants[i]],
            { firmNr: fn, periodNr: sessionPeriodPad },
          );
          if (res.rows.length > 0) {
            rows = res.rows;
            break;
          }
        }
      }
      /* firm_nr 1 vs 001 uyuşmazlığı: yalnızca seçili firma tablosunda id ara (çapraz firma yok) */
      if (rows.length === 0) {
        res = await postgres.query(
          `SELECT s.*, c.name AS join_customer_name, c.code AS join_customer_code,
                  sup.name AS join_supplier_name, sup.code AS join_supplier_code
           FROM sales s
           LEFT JOIN customers c ON s.customer_id = c.id
           LEFT JOIN suppliers sup ON s.customer_id = sup.id
           WHERE s.id::text = $1`,
          [cleanId],
          sessionOpts,
        );
        rows = res.rows;
      }
    } catch (error) {
      console.error('[InvoicesAPI] getById header failed:', error);
      return null;
    }

    if (rows.length === 0) return null;

    const header = rows[0];
    const invoice = mapDatabaseInvoiceToInvoice(header);

    /* Satırlar: sales + sale_items aynı firma/dönem önekine çözülsün diye JOIN; başlıktaki period_nr öncelikli */
    const itemTableOpts = {
      firmNr: header.firm_nr != null && header.firm_nr !== '' ? String(header.firm_nr) : String(firmNr),
      periodNr:
        header.period_nr != null && header.period_nr !== ''
          ? String(header.period_nr)
          : String(ERP_SETTINGS.periodNr || '01')
    };

    let itemRows: any[] = [];

    const tryJoinItems = async (opts?: { firmNr: string; periodNr: string }) => {
      const q = `
        SELECT si.*
        FROM sale_items si
        INNER JOIN sales s ON s.id = si.invoice_id
        WHERE s.id::text = $1
      `;
      const r = await postgres.query(q, [cleanId], opts);
      return r.rows || [];
    };

    const tryDirectItems = async (opts?: { firmNr: string; periodNr: string }) => {
      const q = `SELECT * FROM sale_items WHERE invoice_id = $1::uuid`;
      const r = await postgres.query(q, [cleanId], opts);
      return r.rows || [];
    };

    try {
      itemRows = await tryJoinItems(itemTableOpts);
    } catch (e) {
      console.warn('[InvoicesAPI] getById sale_items JOIN (header period) failed:', e);
    }

    if (itemRows.length === 0) {
      try {
        itemRows = await tryDirectItems(itemTableOpts);
      } catch (e) {
        console.warn('[InvoicesAPI] getById sale_items direct (header period) failed:', e);
      }
    }

    if (itemRows.length === 0) {
      try {
        itemRows = await tryJoinItems();
      } catch (e) {
        console.warn('[InvoicesAPI] getById sale_items JOIN (ERP period) failed:', e);
      }
    }

    if (itemRows.length === 0) {
      try {
        itemRows = await tryDirectItems();
      } catch (e) {
        console.warn('[InvoicesAPI] getById sale_items direct (ERP period) failed:', e);
      }
    }

    if (itemRows.length === 0) {
      try {
        const r = await postgres.query(
          `SELECT * FROM sale_items WHERE invoice_id::text = $1`,
          [cleanId],
          itemTableOpts
        );
        itemRows = r.rows || [];
      } catch (e) {
        console.warn('[InvoicesAPI] getById sale_items text match failed:', e);
      }
    }

    if (itemRows.length === 0) {
      try {
        const r = await postgres.query(
          `SELECT * FROM sale_items WHERE invoice_id::text = $1`,
          [cleanId]
        );
        itemRows = r.rows || [];
      } catch (e) {
        console.warn('[InvoicesAPI] getById sale_items text (ERP period) failed:', e);
      }
    }

    /* Eski şemada sale_id kullanılmış olabilir */
    if (itemRows.length === 0) {
      try {
        const r = await postgres.query(
          `SELECT * FROM sale_items WHERE sale_id = $1::uuid OR sale_id::text = $1`,
          [cleanId],
          itemTableOpts
        );
        itemRows = r.rows || [];
      } catch {
        /* sale_id kolonu yoksa normal */
      }
    }

    invoice.items = itemRows.map((row) => mapSaleItemRowToInvoiceLine(row, invoice));
    await hydrateInvoiceItemDisplayCodes(invoice.items);
    await hydrateInvoiceCariCodes(invoice);

    if (itemRows.length === 0) {
      console.warn('[InvoicesAPI] getById: no sale_items for invoice', cleanId, itemTableOpts);
    }

    return invoice;
  },

  /**
   * Update existing invoice
   */
  async update(id: string, invoice: Partial<Invoice>): Promise<Invoice | null> {
    try {
      console.log('[InvoicesAPI] Updating invoice...', id);
      const cleanId = String(id || '').trim();
      const existingFull = await this.getById(cleanId);
      if (!existingFull) throw new Error('Fatura bulunamadı');
      invoice = keepExistingCashPaymentsOnInvoiceUpdate(existingFull, invoice);
      const fn0 = normalizeFirmNrForRow((existingFull as any).firma_id ?? ERP_SETTINGS.firmNr);
      const pn0 = normalizePeriodNrForRow((existingFull as any).donem_id ?? ERP_SETTINGS.periodNr);
      const resyncLedger = Array.isArray(invoice.items);
      const prevStatus = String(existingFull.status || '').toLowerCase().trim();
      const nextStatus =
        invoice.status != null ? String(invoice.status).toLowerCase().trim() : '';
      const isNewCancel =
        !resyncLedger &&
        nextStatus.length > 0 &&
        isInvoiceCancelledStatus(nextStatus) &&
        !isInvoiceCancelledStatus(prevStatus);

      if (isNewCancel) {
        // Stok reverse zorunlu; başarısızsa iptal kaydı yazılmasın
        await revertInvoiceStockSideEffects(existingFull, fn0, pn0);
        try {
          if (DB_SETTINGS.connectionProvider === 'rest_api') {
            await revertInvoiceBalanceUpdatesRestApi(existingFull, fn0);
          } else {
            await applyInvoiceBalanceSideEffectsSql(existingFull, fn0, { firmNr: fn0, periodNr: pn0 }, -1);
          }
          const cashOpts = buildCashLinePgOpts(fn0, pn0);
          const ficheNoCancel = String(existingFull.invoice_no || '').trim();
          if (ficheNoCancel) {
            await removeCashRegisterLinesForSaleFiche(ficheNoCancel, cashOpts);
          }
        } catch (e) {
          console.warn('[InvoicesAPI] cancel ledger/cash revert:', e);
        }
        (invoice as Record<string, unknown>).is_cancelled = true;
        const hfCancel = {
          ...invoiceHeaderFieldsRecord(existingFull),
          ...invoiceHeaderFieldsRecord(invoice as Invoice),
          stock_reverted: true,
        };
        (invoice as Record<string, unknown>).header_fields = hfCancel;
        await voidBeautySalesForDeletedInvoice({
          invoiceNo: existingFull.invoice_no,
          notes: existingFull.notes != null ? String(existingFull.notes) : null,
        });
      }

      const cashSnapOpts = buildCashLinePgOpts(fn0, pn0);
      const cashSnapFiche = String(existingFull.invoice_no || '').trim();
      let cashSnap: CashLineSnapshotRow[] = [];
      if (resyncLedger) {
        try {
          if (cashSnapFiche) cashSnap = await snapshotCashLinesForSaleFiche(cashSnapFiche, cashSnapOpts);
          await revertInvoiceLedgerSideEffects(existingFull, fn0, pn0);
        } catch (e) {
          console.warn('[InvoicesAPI] update ledger revert:', e);
        }
      }

      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('./postgrestClient');
        const fn = fn0;
        const pn = pn0;
        const salesTable = `/rex_${fn}_${pn}_sales`;
        const itemsTable = `/rex_${fn}_${pn}_sale_items`;

        const patchBody: Record<string, unknown> = {};
        if (invoice.invoice_no) patchBody.fiche_no = invoice.invoice_no;
        if (invoice.status) patchBody.status = invoice.status;
        if (invoice.notes !== undefined) patchBody.notes = invoice.notes;
        if (invoice.total_amount !== undefined) patchBody.net_amount = Number(invoice.total_amount);
        if (invoice.customer_name !== undefined) patchBody.customer_name = invoice.customer_name;
        const partnerIdRest = invoice.customer_id || invoice.supplier_id;
        if (partnerIdRest !== undefined && isValidUuid(String(partnerIdRest))) {
          patchBody.customer_id = String(partnerIdRest);
        }
        if (invoice.subtotal !== undefined) {
          patchBody.total_net = Number(invoice.subtotal);
          // KDV=0 varsayımı: total_gross = total_net. İleride KDV ayrılırsa
          // total_net + total_vat kullanılacak.
          patchBody.total_gross = Number(invoice.subtotal);
        }
        if (invoice.tax !== undefined) patchBody.total_vat = Number(invoice.tax);
        if (invoice.discount !== undefined) patchBody.total_discount = Number(invoice.discount);
        if (invoice.total_cost !== undefined) patchBody.total_cost = Number(invoice.total_cost);
        if (invoice.gross_profit !== undefined) patchBody.gross_profit = Number(invoice.gross_profit);
        if (invoice.currency !== undefined) patchBody.currency = invoice.currency;
        if (invoice.currency_rate !== undefined) patchBody.currency_rate = Number(invoice.currency_rate);
        if (invoice.payment_method !== undefined) patchBody.payment_method = String(invoice.payment_method);
        // paid_amount: form tarafından gönderildiyse yaz (cash_lines Σ'si veya
        // tahsilat güncellemesi). Peşinat zaten ayrı cash_lines'a yazılır;
        // burada sadece başlık alanı.
        if ((invoice as any).paidAmount !== undefined) {
          patchBody.paid_amount = Number((invoice as any).paidAmount);
        } else if ((invoice as any).paid_amount !== undefined) {
          patchBody.paid_amount = Number((invoice as any).paid_amount);
        }
        if ((invoice as Record<string, unknown>).document_no !== undefined) {
          patchBody.document_no = String((invoice as Record<string, unknown>).document_no || '');
        }
        if ((invoice as Record<string, unknown>).header_fields !== undefined) {
          patchBody.header_fields = (invoice as Record<string, unknown>).header_fields;
        }
        // Migration 190: UPDATE'te audit alanları (insertion_at, is_back_dated,
        // back_dated_at, back_dated_by_user_id) ASLA değişmemelidir. Mevcut
        // header_fields'i çekip audit anahtarlarını spread ile koru, sonra
        // formdan gelen (audit içermeyen) header_fields ile birleştir.
        try {
          const existingHf = (await postgrest.get<any[]>(
            `${salesTable}?id=eq.${encodeURIComponent(cleanId)}&select=header_fields&limit=1`,
            { schema: 'public' },
          )) as any[];
          const prev = (existingHf?.[0]?.header_fields as Record<string, unknown>) || {};
          const preservedAudit = {
            insertion_at: prev.insertion_at,
            is_back_dated: prev.is_back_dated,
            back_dated_at: prev.back_dated_at,
            back_dated_by_user_id: prev.back_dated_by_user_id,
          };
          // Mevcut patch'te audit anahtarları varsa (form hatalı yolladıysa)
          // yoksay — readonly.
          const incoming = { ...((patchBody.header_fields as Record<string, unknown>) ?? {}) };
          for (const k of ['insertion_at', 'is_back_dated', 'back_dated_at', 'back_dated_by_user_id']) {
            if (k in incoming) delete (incoming as Record<string, unknown>)[k];
          }
          patchBody.header_fields = { ...preservedAudit, ...incoming };
        } catch {
          // header_fields çekilemedi → audit anahtarlarını koruyamayız; yine de
          // gelen payload'dan audit alanlarını temizle (form tarafı zaten göndermiyor).
          if (patchBody.header_fields && typeof patchBody.header_fields === 'object') {
            const incoming = { ...(patchBody.header_fields as Record<string, unknown>) };
            for (const k of ['insertion_at', 'is_back_dated', 'back_dated_at', 'back_dated_by_user_id']) {
              if (k in incoming) delete (incoming as Record<string, unknown>)[k];
            }
            patchBody.header_fields = incoming;
          }
        }
        // cash_register_id / cash_register_name — header_fields JSON'unda saklanır
        if ((invoice as any).cash_register_id || (invoice as any).cash_register_name) {
          patchBody.header_fields = {
            ...((patchBody.header_fields as Record<string, unknown>) ?? {}),
            ...((invoice as any).cash_register_id
              ? { cash_register_id: String((invoice as any).cash_register_id) }
              : {}),
            ...((invoice as any).cash_register_name
              ? { cash_register_name: String((invoice as any).cash_register_name) }
              : {}),
          };
        }
        if ((invoice as Record<string, unknown>).cashier !== undefined) {
          patchBody.cashier = String((invoice as Record<string, unknown>).cashier || '');
        }
        if ((invoice as Record<string, unknown>).is_cancelled === true) patchBody.is_cancelled = true;

        if (Object.keys(patchBody).length > 0) {
          await postgrest.patch(
            `${salesTable}?id=eq.${encodeURIComponent(cleanId)}&firm_nr=eq.${encodeURIComponent(fn)}`,
            patchBody,
            { schema: 'public', prefer: 'return=minimal' }
          );
        }

        if (invoice.items && Array.isArray(invoice.items)) {
          try {
            await postgrest.delete(
              `${itemsTable}?invoice_id=eq.${encodeURIComponent(cleanId)}`,
              { schema: 'public', prefer: 'return=minimal' }
            );
          } catch {
            /* satır yok veya filtre uyuşmadı */
          }
          try {
            await postgrest.delete(
              `${itemsTable}?sale_id=eq.${encodeURIComponent(cleanId)}`,
              { schema: 'public', prefer: 'return=minimal' }
            );
          } catch {
            /* sale_id kolonu yoksa */
          }

          for (const item of invoice.items) {
            const productId = item.code || item.productId;
            const unitMultiplier = Number((item as any).multiplier || 1);
            const baseQty = invoiceLineStockQuantity(item as Record<string, unknown>);
            const unitPriceFC = Number((item as any).unitPriceFC || item.unitPrice || item.price || 0);
            const itemCurrency = String((item as any).currency || (invoice as any).currency || 'IQD');
            const productUuid = resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown });
            const itemEnhanced: Record<string, unknown> = {
              id: self.crypto.randomUUID(),
              invoice_id: cleanId,
              firm_nr: String(fn),
              period_nr: String(pn),
              product_id: productUuid,
              item_code: saleItemVisibleCode(item as { code?: unknown; productId?: unknown }),
              item_name: String(item.description || item.productName || ''),
              quantity: Number(item.quantity || 0),
              unit: String((item as any).unit || 'Adet'),
              unit_price: Number(item.unitPrice || item.price || 0),
              discount_rate: Number(item.discount || 0),
              vat_rate: Number((item as any).taxRate || (item as any).vat_rate || 0),
              total_amount: Number(item.total || item.netAmount || 0),
              net_amount: Number(item.netAmount || item.total || 0),
              unit_cost: Number(item.unitCost || 0),
              total_cost: Number(item.totalCost || 0),
              gross_profit: Number(item.grossProfit || 0),
              unit_multiplier: unitMultiplier,
              base_quantity: baseQty,
              unit_price_fc: unitPriceFC,
              currency: itemCurrency,
              expiry_date: invoiceLineDateOrNull((item as any).expiryDate),
              batch_no: String((item as any).batchNo || '').trim() || null,
              item_type: invoiceLineTypeToDb((item as any).type ?? (item as any).lineType),
            };
            const itemLegacy: Record<string, unknown> = {
              id: self.crypto.randomUUID(),
              invoice_id: cleanId,
              firm_nr: String(fn),
              period_nr: String(pn),
              product_id: productUuid,
              item_code: saleItemVisibleCode(item as { code?: unknown; productId?: unknown }),
              item_name: String(item.description || item.productName || ''),
              quantity: Number(item.quantity || 0),
              unit: String((item as any).unit || 'Adet'),
              unit_price: Number(item.unitPrice || item.price || 0),
              discount_rate: Number(item.discount || 0),
              vat_rate: Number((item as any).taxRate || (item as any).vat_rate || 0),
              total_amount: Number(item.total || item.netAmount || 0),
              net_amount: Number(item.netAmount || item.total || 0),
              expiry_date: invoiceLineDateOrNull((item as any).expiryDate),
              batch_no: String((item as any).batchNo || '').trim() || null,
            };
            try {
              await postgrest.post<any>(itemsTable, itemEnhanced, { schema: 'public' });
            } catch {
              await postgrest.post<any>(itemsTable, itemLegacy, { schema: 'public' });
            }
          }
        }

        const mergedRest = await this.getById(cleanId);
        const cashInvRest = invoiceForCashRewriteAfterUpdate(existingFull, invoice, mergedRest);
        if (resyncLedger) {
          await rewriteCashAfterInvoiceUpdate(
            cashInvRest,
            existingFull,
            cashSnap,
            cashSnapFiche,
            cashSnapOpts,
            fn0,
            pn0,
            Boolean(mergedRest),
          );
        }
        if (mergedRest) {
          if (isNewCancel) {
            try {
              const cancelIds = (existingFull.items || [])
                .map((it) =>
                  resolveSaleItemProductUuid(it as { productId?: unknown; code?: unknown })
                )
                .filter((x): x is string => Boolean(x && isValidUuid(x)));
              await productAPI.recomputeStocksFromActiveDocuments(
                cancelIds.length ? { productIds: cancelIds } : undefined
              );
            } catch (e) {
              console.warn('[InvoicesAPI] cancel stock recompute (REST):', e);
            }
          }
          broadcastInvoiceMutation({ detail: mergedRest });
        }
        return mergedRest ?? cashInvRest;
      }

      const fields: string[] = [];
      const values: any[] = [];
      let i = 1;

      if (invoice.invoice_no) { fields.push(`fiche_no = $${i++}`); values.push(invoice.invoice_no); }
      if (invoice.status) { fields.push(`status = $${i++}`); values.push(invoice.status); }
      if (invoice.notes !== undefined) { fields.push(`notes = $${i++}`); values.push(invoice.notes); }
      if (invoice.total_amount !== undefined) { fields.push(`net_amount = $${i++}`); values.push(invoice.total_amount); }
      if (invoice.customer_name !== undefined) { fields.push(`customer_name = $${i++}`); values.push(invoice.customer_name); }
      const partnerId = invoice.customer_id || invoice.supplier_id;
      if (partnerId !== undefined && isValidUuid(String(partnerId))) {
        fields.push(`customer_id = $${i++}::uuid`);
        values.push(String(partnerId));
      }
      if (invoice.subtotal !== undefined) {
        fields.push(`total_net = $${i++}`); values.push(invoice.subtotal);
        // KDV=0 varsayımı: total_gross = total_net. İleride KDV ayrılırsa
        // total_net + total_vat kullanılacak.
        fields.push(`total_gross = $${i++}`); values.push(invoice.subtotal);
      }
      if (invoice.tax !== undefined) { fields.push(`total_vat = $${i++}`); values.push(invoice.tax); }
      if (invoice.discount !== undefined) { fields.push(`total_discount = $${i++}`); values.push(invoice.discount); }
      if (invoice.total_cost !== undefined) { fields.push(`total_cost = $${i++}`); values.push(invoice.total_cost); }
      if (invoice.gross_profit !== undefined) { fields.push(`gross_profit = $${i++}`); values.push(invoice.gross_profit); }
      if (invoice.currency !== undefined) { fields.push(`currency = $${i++}`); values.push(invoice.currency); }
      if (invoice.currency_rate !== undefined) { fields.push(`currency_rate = $${i++}`); values.push(invoice.currency_rate); }
      if (invoice.payment_method !== undefined) { fields.push(`payment_method = $${i++}`); values.push(String(invoice.payment_method)); }
      // paid_amount — başlık alanı güncellemesi; peşinat ayrı cash_lines'a yazılır.
      if ((invoice as any).paidAmount !== undefined) {
        fields.push(`paid_amount = $${i++}`);
        values.push(Number((invoice as any).paidAmount));
      } else if ((invoice as any).paid_amount !== undefined) {
        fields.push(`paid_amount = $${i++}`);
        values.push(Number((invoice as any).paid_amount));
      }
        if ((invoice as Record<string, unknown>).is_cancelled === true) {
        fields.push(`is_cancelled = $${i++}`);
        values.push(true);
      }
      if ((invoice as Record<string, unknown>).header_fields !== undefined) {
        const prevHf = invoiceHeaderFieldsRecord(existingFull);
        const incomingHf = invoiceHeaderFieldsRecord(invoice as Invoice);
        const nextHf = {
          ...incomingHf,
          ...(prevHf.insertion_at != null ? { insertion_at: prevHf.insertion_at } : {}),
          ...(prevHf.is_back_dated != null ? { is_back_dated: prevHf.is_back_dated } : {}),
          ...(prevHf.back_dated_at != null ? { back_dated_at: prevHf.back_dated_at } : {}),
          ...(prevHf.back_dated_by_user_id != null ? { back_dated_by_user_id: prevHf.back_dated_by_user_id } : {}),
        };
        fields.push(`header_fields = $${i++}::jsonb`);
        values.push(JSON.stringify(nextHf));
      }

      const sqlOpts = { firmNr: fn0, periodNr: pn0 };
      if (fields.length > 0) {
        values.push(id);
        values.push(fn0);
        await postgres.query(
          `UPDATE sales SET ${fields.join(', ')} WHERE id::text = $${i} AND firm_nr = $${i + 1}`,
          values,
          sqlOpts
        );
      }

      if (invoice.items) {
        await postgres.query(`DELETE FROM sale_items WHERE invoice_id::text::uuid = $1::text::uuid`, [id], sqlOpts);
        for (const item of invoice.items) {
          const productId = item.code || item.productId;
          const productUuid = resolveSaleItemProductUuid(item as { productId?: unknown; code?: unknown });
          const unitMultiplier = Number((item as any).multiplier || 1);
          const baseQty = invoiceLineStockQuantity(item as Record<string, unknown>);
          const unitPriceFC = Number((item as any).unitPriceFC || item.unitPrice || item.price || 0);
          const itemCurrency = String((item as any).currency || (invoice as any).currency || 'IQD');
          await postgres.query(
            `INSERT INTO sale_items (
                invoice_id, firm_nr, period_nr, product_id, item_code, item_name,
                quantity, unit, unit_price, discount_rate, vat_rate,
                total_amount, net_amount,
                unit_cost, total_cost, gross_profit,
                unit_multiplier, base_quantity, unit_price_fc, currency,
                expiry_date, batch_no, item_type
             ) VALUES ($1::text::uuid, $2::text, $3::text, $4::uuid, $5::text, $6::text,
               $7::text::numeric, $8::text, $9::text::numeric, $10::text::numeric, $11::text::numeric,
               $12::text::numeric, $13::text::numeric,
               $14::text::numeric, $15::text::numeric, $16::text::numeric,
               $17::text::numeric, $18::text::numeric, $19::text::numeric, $20::text,
               $21::date, $22::text, $23::text)`,
            [
              id,
              String(fn0),
              String(pn0),
              productUuid,
              saleItemVisibleCode(item as { code?: unknown; productId?: unknown }),
              String(item.description || item.productName),
              Number(item.quantity),
              String((item as any).unit || 'Adet'),
              Number(item.unitPrice || item.price),
              Number(item.discount || 0),
              Number((item as any).taxRate || (item as any).vat_rate || 0),
              Number(item.total || item.netAmount),
              Number(item.netAmount || item.total),
              Number(item.unitCost || 0),
              Number(item.totalCost || 0),
              Number(item.grossProfit || 0),
              unitMultiplier,
              baseQty,
              unitPriceFC,
              itemCurrency,
              invoiceLineDateOrNull((item as any).expiryDate),
              String((item as any).batchNo || '').trim() || null,
              invoiceLineTypeToDb((item as any).type ?? (item as any).lineType),
            ],
            sqlOpts
          );
        }
      }

      const mergedSql = await this.getById(cleanId);
      const cashInvSql = invoiceForCashRewriteAfterUpdate(existingFull, invoice, mergedSql);
      if (resyncLedger) {
        await rewriteCashAfterInvoiceUpdate(
          cashInvSql,
          existingFull,
          cashSnap,
          cashSnapFiche,
          cashSnapOpts,
          fn0,
          pn0,
          Boolean(mergedSql),
        );
      }
      if (mergedSql) {
        if (isNewCancel) {
          try {
            const cancelIds = (existingFull.items || [])
              .map((it) =>
                resolveSaleItemProductUuid(it as { productId?: unknown; code?: unknown })
              )
              .filter((x): x is string => Boolean(x && isValidUuid(x)));
            await productAPI.recomputeStocksFromActiveDocuments(
              cancelIds.length ? { productIds: cancelIds } : undefined
            );
          } catch (e) {
            console.warn('[InvoicesAPI] cancel stock recompute (SQL):', e);
          }
        }
        broadcastInvoiceMutation({ detail: mergedSql });
      }
      return mergedSql ?? cashInvSql;
    } catch (error: any) {
      console.error('[InvoicesAPI] update failed:', error);
      throw new Error(error.message || 'Fatura güncellenemedi');
    }
  },

  async getProductHistory(
    productId: string,
    hint?: { code?: string; barcode?: string }
  ): Promise<any[]> {
    try {
      const pid = String(productId || '').trim();
      if (!pid) return [];

      const { shouldUseTenantPostgrestApi } = await import('../../config/postgrest.config');
      if (shouldUseTenantPostgrestApi()) {
        const { postgrest } = await import('./postgrestClient');
        const { productAPI } = await import('./products');
        const fn = normalizeFirmNrForRow(ERP_SETTINGS.firmNr);
        const pn = normalizePeriodNrForRow(ERP_SETTINGS.periodNr);
        const itemsPath = `/rex_${fn}_${pn}_sale_items`;
        const salesPath = `/rex_${fn}_${pn}_sales`;
        const custTable = `rex_${fn}_customers`;
        const suppTable = `rex_${fn}_suppliers`;
        const chunkSize = 35;

        // Not: dönem sale_items şemasında sale_id yok; yalnızca invoice_id (PostgREST bilinmeyen kolon → 400).
        const itemSelect =
          'id,quantity,unit_price,total_amount,net_amount,discount_amount,invoice_id,item_code,product_id,item_name,unit_cost,total_cost,gross_profit';

        const fetchSaleItems = async (extra: Record<string, string>) =>
          postgrest
            .get<any[]>(
              itemsPath,
              {
                select: itemSelect,
                limit: 500,
                ...extra,
              },
              { schema: 'public' }
            )
            .catch(() => [] as any[]);

        // Satış satırında item_code çoğunlukla UUID; alışta ürün kodu/barkod — her iki anahtarı da topla.
        let resolvedUuid = isValidUuid(pid) ? pid : '';
        let resolvedCode = String(hint?.code || '').trim();
        let resolvedBarcode = String(hint?.barcode || '').trim();
        if (isValidUuid(resolvedCode)) {
          if (!resolvedUuid) resolvedUuid = resolvedCode;
          resolvedCode = '';
        }
        if (!isValidUuid(pid) && !resolvedCode) resolvedCode = pid;

        const codeLooksLikeUuid = Boolean(resolvedCode && isValidUuid(resolvedCode));
        // UUID varken gerçek ürün kodunu her zaman karttan çek (hint.code UUID/boş olsa bile).
        if (!resolvedUuid || !resolvedCode || codeLooksLikeUuid) {
          try {
            let prod =
              (resolvedUuid ? await productAPI.getById(resolvedUuid) : null) ||
              (resolvedCode && !isValidUuid(resolvedCode)
                ? await productAPI.getByCode(resolvedCode)
                : null) ||
              (pid && !isValidUuid(pid) && pid !== resolvedCode
                ? await productAPI.getByCode(pid)
                : null) ||
              (resolvedBarcode ? await productAPI.getByBarcode(resolvedBarcode) : null);
            if (!prod && isValidUuid(pid) && pid !== resolvedUuid) {
              prod = await productAPI.getById(pid);
            }
            if (prod?.id) resolvedUuid = String(prod.id);
            if (prod?.code) resolvedCode = String(prod.code).trim();
            if (prod?.barcode && !resolvedBarcode) resolvedBarcode = String(prod.barcode).trim();
          } catch (e) {
            console.warn('[InvoicesAPI] getProductHistory product resolve:', e);
          }
        }

        const codeKeys = new Set<string>();
        if (resolvedCode && !isValidUuid(resolvedCode)) codeKeys.add(resolvedCode);
        if (pid) codeKeys.add(pid);
        if (resolvedUuid) codeKeys.add(resolvedUuid);
        if (resolvedBarcode) codeKeys.add(resolvedBarcode);

        const mergedBuckets: any[] = [];
        for (const key of codeKeys) {
          const rows = await fetchSaleItems({ item_code: `eq.${key}` });
          if (Array.isArray(rows)) mergedBuckets.push(...rows);
        }
        if (resolvedUuid) {
          const rowsByProductId = await fetchSaleItems({ product_id: `eq.${resolvedUuid}` });
          if (Array.isArray(rowsByProductId)) mergedBuckets.push(...rowsByProductId);
        } else if (isValidUuid(pid)) {
          const rowsByProductId = await fetchSaleItems({ product_id: `eq.${pid}` });
          if (Array.isArray(rowsByProductId)) mergedBuckets.push(...rowsByProductId);
        }

        const seenKeys = new Set<string>();
        const list: any[] = [];
        for (const row of mergedBuckets) {
          const key = row?.id
            ? String(row.id)
            : `${String(row.invoice_id || '')}|${String(row.item_code || '')}|${String(row.product_id || '')}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          list.push(row);
        }
        const invIds = [
          ...new Set(
            list
              .map((x) => String(x.invoice_id || '').trim())
              .filter((x) => x && isValidUuid(x))
          ),
        ];
        if (invIds.length === 0) return [];

        const headersById = new Map<
          string,
          {
            fiche_no?: string;
            date?: string;
            fiche_type?: string;
            customer_id?: string;
            trcode?: number;
            status?: string;
            is_cancelled?: boolean;
          }
        >();
        for (let i = 0; i < invIds.length; i += chunkSize) {
          const chunk = invIds.slice(i, i + chunkSize);
          const inList = chunk.join(',');
          const rows = await postgrest
            .get<any[]>(
              salesPath,
              {
                select: 'id,fiche_no,date,fiche_type,customer_id,trcode,status,is_cancelled',
                id: `in.(${inList})`,
                limit: chunk.length,
              },
              { schema: 'public' }
            )
            .catch(() => [] as any[]);
          (Array.isArray(rows) ? rows : []).forEach((r) => {
            if (!r?.id) return;
            // Soft-delete (InvoicesAPI.delete → is_cancelled + Silindi) ekstrede görünmesin
            if (isRemovedSaleRow(r)) return;
            headersById.set(String(r.id), r);
          });
        }

        const partnerIds = [
          ...new Set(
            [...headersById.values()]
              .map((h) => h.customer_id)
              .filter((x): x is string => Boolean(x && isValidUuid(String(x))))
          ),
        ];
        const namesById = new Map<string, string>();
        for (let i = 0; i < partnerIds.length; i += chunkSize) {
          const chunk = partnerIds.slice(i, i + chunkSize);
          const inList = chunk.join(',');
          const [crows, srows] = await Promise.all([
            postgrest
              .get<any[]>(
                `/${custTable}`,
                {
                  select: 'id,name',
                  id: `in.(${inList})`,
                  firm_nr: `eq.${fn}`,
                },
                { schema: 'public' }
              )
              .catch(() => [] as any[]),
            postgrest
              .get<any[]>(`/${suppTable}`, { select: 'id,name', id: `in.(${inList})` }, { schema: 'public' })
              .catch(() => [] as any[]),
          ]);
          (Array.isArray(crows) ? crows : []).forEach((r) => namesById.set(String(r.id), String(r.name || '')));
          (Array.isArray(srows) ? srows : []).forEach((r) => namesById.set(String(r.id), String(r.name || '')));
        }

        const mapped = list
          .map((it) => {
            const invKey = String(it.invoice_id || '').trim();
            const hd = invKey ? headersById.get(invKey) : undefined;
            if (!hd) return null;
            const partner = hd.customer_id ? namesById.get(String(hd.customer_id)) : undefined;
            const ficheType = String(hd.fiche_type || '');
            const trcode = Number(hd.trcode || 0);
            const type = classifyProductHistoryType(ficheType, trcode);
            const qty = Math.abs(parseFloat(String(it.quantity ?? 0)) || 0);
            const total = parseFloat(String(it.total_amount ?? 0)) || 0;
            const net = parseFloat(String(it.net_amount ?? 0)) || 0;
            let unitPrice = parseFloat(String(it.unit_price ?? 0)) || 0;
            if (!unitPrice && qty > 0.0000001) {
              unitPrice = (net || total) / qty;
            }
            const unitCost = parseFloat(String(it.unit_cost ?? 0)) || 0;
            const revenue = net || total || unitPrice * qty;
            const resolvedGp = resolveLineGrossProfit({
              kind: type,
              storedGrossProfit: parseFloat(String(it.gross_profit ?? 0)) || 0,
              revenue,
              quantity: qty,
              unitCost,
              unitPrice,
            });
            return {
              date: hd.date,
              documentNo: hd.fiche_no,
              supplier: partner || 'N/A',
              quantity: it.quantity,
              unitPrice,
              unitCost,
              grossProfit: resolvedGp ?? 0,
              total: total || net || unitPrice * qty,
              netAmount: net > 0 ? net : 0,
              discountAmount: Math.max(0, parseFloat(String(it.discount_amount ?? 0)) || 0),
              lineId: String(it.id || ''),
              type,
              ficheType,
              trcode,
            };
          })
          .filter((r): r is NonNullable<typeof r> => r != null);
        mapped.sort((a, b) => new Date(String(b.date)).getTime() - new Date(String(a.date)).getTime());
        return mapped;
      }

      const hintCode = String(hint?.code || '').trim();
      const hintBarcode = String(hint?.barcode || '').trim();
      const { rows } = await postgres.query(
        `SELECT 
            it.id, it.quantity, it.unit_price, it.total_amount, it.net_amount,
            COALESCE(it.discount_amount, 0) as discount_amount,
            COALESCE(it.unit_cost, 0) as unit_cost,
            COALESCE(it.gross_profit, 0) as gross_profit,
            s.fiche_no, s.date, s.fiche_type, s.trcode,
            COALESCE(c.name, sup.name) as partner_name
         FROM sale_items it 
         JOIN sales s ON it.invoice_id = s.id 
         LEFT JOIN customers c ON s.customer_id = c.id 
         LEFT JOIN suppliers sup ON s.customer_id = sup.id
         WHERE ${sqlSaleNotCancelled('s')}
           AND (
            it.item_code = $1 
            OR it.product_id::text = $1
            OR it.item_code IN (
                 SELECT code FROM products WHERE id::text = $1 OR code = $1 OR barcode = $1
               )
            OR it.item_code IN (
                 SELECT id::text FROM products WHERE id::text = $1 OR code = $1 OR barcode = $1
               )
            OR it.item_code IN (
                 SELECT barcode FROM products WHERE id::text = $1 OR code = $1 OR barcode = $1
               )
            OR it.product_id IN (
                 SELECT id FROM products WHERE id::text = $1 OR code = $1 OR barcode = $1
               )
            OR (
                 NULLIF(TRIM($2::text), '') IS NOT NULL
                 AND (
                   it.item_code = TRIM($2::text)
                   OR it.product_id IN (
                     SELECT id FROM products WHERE code = TRIM($2::text) OR barcode = TRIM($2::text)
                   )
                 )
               )
            OR (
                 NULLIF(TRIM($3::text), '') IS NOT NULL
                 AND (
                   it.item_code = TRIM($3::text)
                   OR it.product_id IN (
                     SELECT id FROM products WHERE barcode = TRIM($3::text) OR code = TRIM($3::text)
                   )
                 )
               )
           )
         ORDER BY s.date DESC`,
        [pid, hintCode, hintBarcode]
      );

      return rows.map(r => {
        const ficheType = String(r.fiche_type || '');
        const trcode = Number(r.trcode || 0);
        const type = classifyProductHistoryType(ficheType, trcode);
        const qty = Math.abs(parseFloat(String(r.quantity ?? 0)) || 0);
        const total = parseFloat(String(r.total_amount ?? 0)) || 0;
        const net = parseFloat(String(r.net_amount ?? 0)) || 0;
        let unitPrice = parseFloat(String(r.unit_price ?? 0)) || 0;
        if (!unitPrice && qty > 0.0000001) {
          unitPrice = (net || total) / qty;
        }
        const unitCost = parseFloat(String(r.unit_cost ?? 0)) || 0;
        const revenue = net || total || unitPrice * qty;
        const resolvedGp = resolveLineGrossProfit({
          kind: type,
          storedGrossProfit: parseFloat(String(r.gross_profit ?? 0)) || 0,
          revenue,
          quantity: qty,
          unitCost,
          unitPrice,
        });
        return {
          date: r.date,
          documentNo: r.fiche_no,
          supplier: r.partner_name || 'N/A',
          quantity: r.quantity,
          unitPrice,
          unitCost,
          grossProfit: resolvedGp ?? 0,
          total: total || net || unitPrice * qty,
          netAmount: net > 0 ? net : 0,
          discountAmount: Math.max(0, parseFloat(String(r.discount_amount ?? 0)) || 0),
          lineId: String(r.id || ''),
          type,
          ficheType,
          trcode,
        };
      });
    } catch (error) {
      console.error('[InvoicesAPI] getProductHistory failed:', error);
      return [];
    }
  },

  /**
   * Müşterinin son N faturası (başlık özeti) — PostgREST RPC tabanlı.
   * Tauri/yerel SQL path'i desteklenmez; postgrest aktif değilse boş dizi döner (graceful).
   */
  async getCustomerRecentInvoices(
    customerId: string,
    opts?: { firmNr?: string; periodNr?: string; limit?: number }
  ): Promise<CustomerRecentInvoice[]> {
    try {
      const cid = String(customerId || '').trim();
      if (!cid) return [];

      const { shouldUseTenantPostgrestApi } = await import('../../config/postgrest.config');
      if (!shouldUseTenantPostgrestApi()) {
        console.warn(
          '[InvoicesAPI] getCustomerRecentInvoices: PostgREST devre dışı, boş liste döndürülüyor.'
        );
        return [];
      }

      const { postgrest } = await import('./postgrestClient');
      const firmNr = normalizeFirmNrForRow(opts?.firmNr ?? ERP_SETTINGS.firmNr);
      const periodNr = normalizePeriodNrForRow(opts?.periodNr ?? ERP_SETTINGS.periodNr);
      const limit = Math.max(1, Math.min(500, Number(opts?.limit ?? 50) || 50));

      // PostgREST: POST /rpc/<fn_name> body { args }
      const raw = await postgrest.post<unknown>(
        '/rpc/get_customer_recent_invoices',
        {
          p_customer_id: cid,
          p_firm_nr: firmNr,
          p_period_nr: periodNr,
          p_limit: limit,
        },
        { prefer: 'return=representation' }
      );

      const rows = Array.isArray(raw) ? raw : [];
      return rows.map((r) => {
        const row = (r ?? {}) as Record<string, unknown>;
        return {
          id: String(row.id ?? row.invoice_id ?? ''),
          invoiceNo: String(row.invoice_no ?? row.invoiceNo ?? ''),
          date: String(row.date ?? row.invoice_date ?? ''),
          ficheType:
            row.fiche_type != null
              ? String(row.fiche_type)
              : row.ficheType != null
              ? String(row.ficheType)
              : null,
          totalGross: Number(row.total_gross ?? row.totalGross ?? 0) || 0,
          totalNet: Number(row.total_net ?? row.totalNet ?? 0) || 0,
          itemCount: Number(row.item_count ?? row.itemCount ?? 0) || 0,
        };
      });
    } catch (error) {
      console.error('[InvoicesAPI] getCustomerRecentInvoices failed:', error);
      return [];
    }
  },

  /**
   * Müşterinin ürün-bazlı satın alma özeti + tahmin (PostgREST RPC).
   * Tauri/yerel SQL path'i desteklenmez; postgrest aktif değilse boş dizi döner.
   */
  async getCustomerPurchaseHistory(
    customerId: string,
    opts?: { firmNr?: string; periodNr?: string; lookbackDays?: number }
  ): Promise<CustomerPurchaseProduct[]> {
    try {
      const cid = String(customerId || '').trim();
      if (!cid) return [];

      const { shouldUseTenantPostgrestApi } = await import('../../config/postgrest.config');
      if (!shouldUseTenantPostgrestApi()) {
        console.warn(
          '[InvoicesAPI] getCustomerPurchaseHistory: PostgREST devre dışı, boş liste döndürülüyor.'
        );
        return [];
      }

      const { postgrest } = await import('./postgrestClient');
      const firmNr = normalizeFirmNrForRow(opts?.firmNr ?? ERP_SETTINGS.firmNr);
      const periodNr = normalizePeriodNrForRow(opts?.periodNr ?? ERP_SETTINGS.periodNr);
      const lookbackDays = Math.max(1, Math.min(3650, Number(opts?.lookbackDays ?? 365) || 365));

      const raw = await postgrest.post<unknown>(
        '/rpc/get_customer_product_purchase_summary',
        {
          p_customer_id: cid,
          p_firm_nr: firmNr,
          p_period_nr: periodNr,
          p_lookback_days: lookbackDays,
        },
        { prefer: 'return=representation' }
      );

      const rows = Array.isArray(raw) ? raw : [];
      return rows.map((r) => {
        const row = (r ?? {}) as Record<string, unknown>;
        return {
          productId: String(row.product_id ?? row.productId ?? ''),
          productCode: String(row.product_code ?? row.productCode ?? ''),
          productName: String(row.product_name ?? row.productName ?? ''),
          unit: String(row.unit ?? ''),
          totalQuantity: Math.abs(Number(row.total_quantity ?? row.totalQuantity ?? 0) || 0),
          totalSpent: Math.abs(Number(row.total_spent ?? row.totalSpent ?? 0) || 0),
          lastPurchaseDate: String(row.last_purchase_date ?? row.lastPurchaseDate ?? ''),
          lastPurchaseInvoiceNo:
            row.last_purchase_invoice_no != null
              ? String(row.last_purchase_invoice_no)
              : row.lastPurchaseInvoiceNo != null
              ? String(row.lastPurchaseInvoiceNo)
              : null,
          purchaseCount: Number(row.purchase_count ?? row.purchaseCount ?? 0) || 0,
          averageIntervalDays:
            row.average_interval_days != null || row.averageIntervalDays != null
              ? Number(row.average_interval_days ?? row.averageIntervalDays) || 0
              : null,
          averageDailyConsumption:
            Number(row.average_daily_consumption ?? row.averageDailyConsumption ?? 0) || 0,
          daysSinceLastPurchase:
            Number(row.days_since_last_purchase ?? row.daysSinceLastPurchase ?? 0) || 0,
          predictedNextNeedDays:
            row.predicted_next_need_days != null || row.predictedNextNeedDays != null
              ? Number(row.predicted_next_need_days ?? row.predictedNextNeedDays) || 0
              : null,
          recommendedQty: Math.abs(
            Number(row.recommended_qty ?? row.recommendedQty ?? 0) || 0
          ),
        };
      });
    } catch (error) {
      console.error('[InvoicesAPI] getCustomerPurchaseHistory failed:', error);
      return [];
    }
  },

  /**
   * Alış faturalarındaki promosyon (hediye) satırları — stok girişi, dağıtılmış maliyet, borçsuz kayıt özeti.
   */
  async getPurchasePromotionReport(
    startDate: string,
    endDate: string,
    options?: { firmNr?: string | number; periodNr?: string | number },
  ): Promise<PurchasePromotionReportLine[]> {
    const firmNr = String(options?.firmNr ?? ERP_SETTINGS.firmNr ?? '').trim();
    const periodNr = String(options?.periodNr ?? ERP_SETTINGS.periodNr ?? '01').trim();
    const from = String(startDate || '').slice(0, 10);
    const to = String(endDate || '').slice(0, 10);
    if (!from || !to) return [];

    try {
      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const page = await this.getPaginated({
          page: 1,
          pageSize: 500,
          invoiceCategory: 'Alis',
          startDate: from,
          endDate: to,
          firmNr,
          periodNr,
        });
        const lines: PurchasePromotionReportLine[] = [];
        for (const inv of page.data) {
          const full = inv.items?.length ? inv : await this.getById(inv.id);
          if (!full?.items?.length) continue;
          const paidTotal = computeInvoiceSupplierPayableAmount(full);
          const dateKey = String(full.invoice_date || full.created_at || '').slice(0, 10);
          full.items.forEach((item, idx) => {
            if (canonicalInvoiceLineType((item as any).type) !== 'Promosyon') return;
            lines.push({
              id: String((item as any).id || `${full.id}-${idx}`),
              invoiceId: full.id,
              invoiceNo: String(full.invoice_no || ''),
              invoiceDate: dateKey,
              supplierName: String(full.supplier_name || full.customer_name || '—'),
              productCode: String(item.code || ''),
              productName: String(item.description || item.productName || '—'),
              quantity: Number(item.quantity || 0),
              unit: String((item as any).unit || 'Adet'),
              allocatedUnitCost: Number(item.unitCost || 0),
              allocatedTotalCost: Number(item.totalCost || 0),
              invoicePaidTotal: paidTotal,
            });
          });
        }
        return lines.sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
      }

      const queryOpts = { firmNr, periodNr };
      const res = await postgres.query<{
        id: string;
        invoice_id: string;
        item_code: string;
        item_name: string;
        quantity: string;
        unit: string;
        unit_cost: string;
        total_cost: string;
        fiche_no: string;
        invoice_date: string;
        supplier_name: string;
        invoice_paid_total: string;
      }>(
        `SELECT
            si.id,
            si.invoice_id,
            si.item_code,
            si.item_name,
            si.quantity,
            si.unit,
            si.unit_cost,
            si.total_cost,
            s.fiche_no,
            COALESCE(s.date, s.created_at)::date::text AS invoice_date,
            COALESCE(s.customer_name, '') AS supplier_name,
            (
              SELECT COALESCE(SUM(si2.net_amount::numeric), 0)
              FROM sale_items si2
              WHERE si2.invoice_id = si.invoice_id
                AND COALESCE(si2.item_type, 'Malzeme') NOT IN ('Promosyon', 'İndirim')
            ) AS invoice_paid_total
         FROM sale_items si
         INNER JOIN sales s ON s.id = si.invoice_id
         WHERE (s.trcode = 1 OR s.fiche_type = 'purchase_invoice')
           AND COALESCE(si.item_type, '') = 'Promosyon'
           AND COALESCE(s.is_cancelled, false) = false
           AND LOWER(COALESCE(s.status, '')) NOT IN ('silindi', 'cancelled', 'canceled', 'iptal', 'deleted')
           AND COALESCE(s.date, s.created_at)::date >= $1::date
           AND COALESCE(s.date, s.created_at)::date <= $2::date
         ORDER BY s.date DESC, s.fiche_no DESC`,
        [from, to],
        queryOpts,
      );

      return (res.rows || []).map((row) => ({
        id: row.id,
        invoiceId: row.invoice_id,
        invoiceNo: row.fiche_no || '',
        invoiceDate: row.invoice_date || '',
        supplierName: row.supplier_name || '—',
        productCode: row.item_code || '',
        productName: row.item_name || '—',
        quantity: parseFloat(row.quantity || '0'),
        unit: row.unit || 'Adet',
        allocatedUnitCost: parseFloat(row.unit_cost || '0'),
        allocatedTotalCost: parseFloat(row.total_cost || '0'),
        invoicePaidTotal: parseFloat(row.invoice_paid_total || '0'),
      }));
    } catch (error) {
      console.error('[InvoicesAPI] getPurchasePromotionReport failed:', error);
      return [];
    }
  },



  /**
   * Refund invoice (POS style status update)
   * Ideally this should be a new Return Invoice, but for quick POS actions we might just flag it.
   */
  async refund(
    id: string,
    context?: { firmNr?: string | number | null; periodNr?: string | number | null; receiptNumber?: string | null; reason?: string | null }
  ): Promise<boolean> {
    try {
      const firmNr = ERP_SETTINGS.firmNr;
      const saleId = String(id ?? '').trim();
      if (!saleId) return false;

      // Faturayı getir → bakiyeyi geri al
      let invoice: Invoice | null = null;
      try {
        invoice = await this.getById(saleId);
      } catch (e) {
        console.warn('[InvoicesAPI] refund getById skipped:', e);
        invoice = null;
      }
      const saleFirmNr = normalizeFirmNrForRow(context?.firmNr ?? (invoice as any)?.firma_id ?? firmNr);
      const salePeriodNr = normalizePeriodNrForRow(context?.periodNr ?? (invoice as any)?.donem_id ?? ERP_SETTINGS.periodNr);
      const saleReceiptNo =
        String(context?.receiptNumber ?? invoice?.invoice_no ?? '').trim();
      const refundReason = String(context?.reason ?? '').trim();
      const reasonNote = refundReason ? `[CANCEL_REASON] ${refundReason}` : '';
      const saleQueryOpts = { firmNr: saleFirmNr, periodNr: salePeriodNr };
      if (invoice) {
        const accountId = invoice.customer_id || invoice.supplier_id;
        const amount = invoiceLedgerBalanceAmount(invoice);
        const target = resolveInvoiceBalanceLedgerTarget(invoice, invoice.payment_method);
        if (accountId && isValidUuid(accountId) && amount > 0) {
          if (target === 'customer' && invoice.invoice_category !== 'Iade') {
            if (DB_SETTINGS.connectionProvider === 'rest_api') {
              await customerAPI.addBalance(accountId, -amount).catch(() => { });
            } else {
              await postgres.query(
                `UPDATE customers SET balance = COALESCE(balance, 0) - $1::numeric WHERE id = $2::uuid AND firm_nr = $3`,
                [amount, accountId, saleFirmNr],
                saleQueryOpts
              ).catch(() => { });
            }
          } else if (target === 'supplier') {
            if (DB_SETTINGS.connectionProvider === 'rest_api') {
              try {
                const { postgrest } = await import('./postgrestClient');
                const fnB = normalizeFirmNrForRow(saleFirmNr);
                const supPath = `/rex_${fnB}_suppliers`;
                const balRows = await postgrest.get<any[]>(
                  supPath,
                  { select: 'balance', id: `eq.${accountId}`, limit: 1 },
                  { schema: 'public' }
                );
                const br = Array.isArray(balRows) ? balRows[0] : null;
                if (br) {
                  const nb = Number(br.balance ?? 0) - amount;
                  await postgrest.patch(
                    `${supPath}?id=eq.${encodeURIComponent(String(accountId))}`,
                    { balance: nb },
                    { schema: 'public', prefer: 'return=minimal' }
                  );
                }
              } catch {
                /* tedarikçi bakiyesi güncellenemezse iade yine denenir */
              }
            } else {
              await postgres.query(
                `UPDATE suppliers SET balance = COALESCE(balance, 0) - $1::numeric WHERE id = $2::uuid`,
                [amount, accountId],
                saleQueryOpts
              ).catch(() => { });
            }
          }
        }
      }

      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        try {
          const { postgrest } = await import('./postgrestClient');
          const fn = normalizeFirmNrForRow(saleFirmNr);
          const pn = normalizePeriodNrForRow(salePeriodNr);
          const salesBase = `/rex_${fn}_${pn}_sales`;
          const mergeNotes = (prev: unknown) => {
            const p = String(prev ?? '').trim();
            if (!reasonNote) return p;
            return p ? `${p}\n${reasonNote}` : reasonNote;
          };
          const tryPatchRefund = async (extra: Record<string, string>): Promise<boolean> => {
            try {
              const q: Record<string, string> = { select: 'id,notes', limit: '1', ...extra };
              const rows = await postgrest.get<any[]>(salesBase, q, { schema: 'public' });
              const row = Array.isArray(rows) ? rows[0] : null;
              if (!row?.id) return false;
              await postgrest.patch(
                `${salesBase}?id=eq.${encodeURIComponent(String(row.id))}`,
                { status: 'refunded', notes: mergeNotes(row.notes) },
                { schema: 'public', prefer: 'return=minimal' }
              );
              return true;
            } catch {
              return false;
            }
          };

          if (await tryPatchRefund({ id: `eq.${saleId}`, firm_nr: `eq.${String(saleFirmNr).trim()}` })) {
            return true;
          }
          if (await tryPatchRefund({ id: `eq.${saleId}` })) return true;
          if (saleReceiptNo) {
            if (await tryPatchRefund({ fiche_no: `eq.${saleReceiptNo}` })) return true;
          }
          if (await tryPatchRefund({ id: `eq.${saleId}`, firm_nr: `eq.${fn}` })) return true;
        } catch (e) {
          console.warn('[InvoicesAPI] refund PostgREST:', e);
        }
        return false;
      }

      const attempts: Array<{ sql: string; params: unknown[]; options?: { firmNr?: string; periodNr?: string } }> = [
        {
          sql: `UPDATE sales
                SET status = 'refunded',
                    notes = CASE WHEN $3::text <> '' THEN trim(concat_ws(E'\n', COALESCE(NULLIF(notes, ''), ''), $3::text)) ELSE notes END
                WHERE id::text = $1::text
                  AND lpad(trim(firm_nr::text), 3, '0') = lpad(trim($2::text), 3, '0')
                RETURNING id`,
          params: [saleId, String(saleFirmNr ?? '').trim(), reasonNote],
          options: saleQueryOpts,
        },
        {
          sql: `UPDATE sales
                SET status = 'refunded',
                    notes = CASE WHEN $2::text <> '' THEN trim(concat_ws(E'\n', COALESCE(NULLIF(notes, ''), ''), $2::text)) ELSE notes END
                WHERE id::text = $1::text
                RETURNING id`,
          params: [saleId, reasonNote],
          options: saleQueryOpts,
        },
        {
          sql: `UPDATE sales
                SET status = 'refunded',
                    notes = CASE WHEN $2::text <> '' THEN trim(concat_ws(E'\n', COALESCE(NULLIF(notes, ''), ''), $2::text)) ELSE notes END
                WHERE id::text = $1::text
                RETURNING id`,
          params: [saleId, reasonNote],
        },
        ...(saleReceiptNo
          ? [
              {
                sql: `UPDATE sales
                      SET status = 'refunded',
                          notes = CASE WHEN $2::text <> '' THEN trim(concat_ws(E'\n', COALESCE(NULLIF(notes, ''), ''), $2::text)) ELSE notes END
                      WHERE fiche_no::text = $1::text
                      RETURNING id`,
                params: [saleReceiptNo, reasonNote],
                options: saleQueryOpts,
              },
              {
                sql: `UPDATE sales
                      SET status = 'refunded',
                          notes = CASE WHEN $2::text <> '' THEN trim(concat_ws(E'\n', COALESCE(NULLIF(notes, ''), ''), $2::text)) ELSE notes END
                      WHERE fiche_no::text = $1::text
                      RETURNING id`,
                params: [saleReceiptNo, reasonNote],
              },
            ]
          : []),
        {
          sql: `UPDATE sales
                SET status = 'refunded',
                    updated_at = NOW(),
                    notes = CASE WHEN $2::text <> '' THEN trim(concat_ws(E'\n', COALESCE(NULLIF(notes, ''), ''), $2::text)) ELSE notes END
                WHERE id::text = $1::text
                RETURNING id`,
          params: [saleId, reasonNote],
          options: saleQueryOpts,
        },
      ];

      for (const attempt of attempts) {
        try {
          const { rowCount } = await postgres.query(attempt.sql, attempt.params as any[], attempt.options);
          if ((rowCount || 0) > 0) return true;
        } catch (e) {
          console.warn('[InvoicesAPI] refund update attempt failed:', e);
        }
      }

      return false;
    } catch (error) {
      console.error('[InvoicesAPI] refund failed:', error);
      return false;
    }
  },

  async delete(id: string): Promise<boolean> {
    try {
      console.log('[InvoicesAPI] Soft-deleting invoice (revert ledger + is_cancelled)...', id);
      const firmNr = ERP_SETTINGS.firmNr;
      const firmNrStr = String(firmNr ?? '').trim();

      let header: Invoice | null = null;
      try {
        header = await this.getById(id);
      } catch {
        header = null;
      }

      let ficheNo = header?.invoice_no ? String(header.invoice_no).trim() : '';
      let notes = header?.notes != null ? String(header.notes) : '';
      let paymentMethod = header?.payment_method;
      let customerId = header?.customer_id && isValidUuid(header.customer_id) ? header.customer_id : '';
      let totalAmt = Number(header?.total_amount ?? header?.total ?? 0);
      let saleFirmNr: string | null = header ? String((header as any).firma_id ?? '').trim() || null : null;
      let salePeriodNr: string | null = header ? String((header as any).donem_id ?? '').trim() || null : null;
      let invoiceForRevert: Invoice | null = header;

      // Zaten soft-delete: ledger yeniden ters çevrilmez (çift bakiye), ama orphan
      // beauty_sales / sonekli cash_lines onarımı yine denenir.
      // Stok: stock_reverted bayrağı yoksa bir kez geri al (önceki silmede stok
      // reverse assert/boş satır yüzünden atlanmış olabilir).
      if (header && (header as Invoice & { is_cancelled?: boolean }).is_cancelled === true) {
        const cashOptsRepair = buildCashLinePgOpts(saleFirmNr, salePeriodNr);
        if (ficheNo) {
          try {
            await removeCashRegisterLinesForSaleFiche(ficheNo, cashOptsRepair);
          } catch (e) {
            console.warn('[InvoicesAPI] delete repair cash:', e);
          }
        }
        await voidBeautySalesForDeletedInvoice({ invoiceNo: ficheNo, notes });

        // stock_reverted=true olsa bile kart stoğu sapmış olabilir (kısmi reverse /
        // bayrak erken yazımı). Delta reverse yalnızca bayrak yokken; mutlak hizalama her zaman.
        let invForStock = header;
        try {
          if (!invForStock.items?.length) {
            const full = await this.getById(String(id).trim());
            if (full?.items?.length) invForStock = full;
          }
          const fnS = normalizeFirmNrForRow(saleFirmNr ?? ERP_SETTINGS.firmNr);
          const pnS = normalizePeriodNrForRow(salePeriodNr ?? ERP_SETTINGS.periodNr);
          if (!invoiceStockAlreadyReverted(header)) {
            await revertInvoiceStockSideEffects(invForStock, fnS, pnS);
            await markInvoiceStockReverted(
              String(id).trim(),
              fnS,
              pnS,
              invoiceHeaderFieldsRecord(invForStock)
            );
          }
          const repairIds = (invForStock.items || [])
            .map(
              (it) =>
                resolveSaleItemProductUuid(it as { productId?: unknown; code?: unknown }) ||
                String((it as { productId?: string }).productId || '').trim()
            )
            .filter((pid) => isValidUuid(pid));
          if (repairIds.length) {
            await productAPI.recomputeStocksFromActiveDocuments({ productIds: repairIds });
          } else {
            await productAPI.recomputeStocksFromActiveDocuments();
          }
        } catch (e) {
          console.warn('[InvoicesAPI] delete repair stock reverse/recompute:', e);
        }

        try {
          const { repairCariLedgerConsistency } = await import('./accountLedgerRepair');
          await repairCariLedgerConsistency();
        } catch (e) {
          console.warn('[InvoicesAPI] Cari bakiye onarımı atlandı:', e);
        }
        broadcastInvoiceMutation({ detail: { id, deleted: true } });
        return true;
      }

      if (!header) {
        if (DB_SETTINGS.connectionProvider === 'rest_api') {
          try {
            const { postgrest } = await import('./postgrestClient');
            const fnH = normalizeFirmNrForRow(ERP_SETTINGS.firmNr);
            const pnH = normalizePeriodNrForRow(ERP_SETTINGS.periodNr);
            const path = `/rex_${fnH}_${pnH}_sales`;
            const rows = await postgrest.get<any[]>(
              path,
              {
                select:
                  'id,fiche_no,notes,payment_method,customer_id,net_amount,firm_nr,period_nr,fiche_type,trcode,status,customer_name',
                id: `eq.${String(id).trim()}`,
                limit: 1,
              },
              { schema: 'public' }
            );
            const h = Array.isArray(rows) ? rows[0] : null;
            if (h) {
              if (!ficheNo && h.fiche_no) ficheNo = String(h.fiche_no).trim();
              if (!notes && h.notes != null) notes = String(h.notes);
              if (paymentMethod == null && h.payment_method != null) paymentMethod = String(h.payment_method);
              if (!customerId && h.customer_id && isValidUuid(h.customer_id)) customerId = String(h.customer_id);
              if (!totalAmt && h.net_amount != null) totalAmt = parseFloat(String(h.net_amount)) || 0;
              if (h.firm_nr != null) saleFirmNr = String(h.firm_nr).trim();
              if (h.period_nr != null) salePeriodNr = String(h.period_nr).trim();
              invoiceForRevert = salesHeaderRowToRevertInvoice(h, String(id).trim());
            }
          } catch {
            /* yedek başlık okunamazsa silme yine denenir */
          }
        } else {
          try {
            const { rows: hdrRows } = await postgres.query(
              `SELECT id, fiche_no, notes, payment_method, customer_id, net_amount, firm_nr, period_nr, fiche_type, trcode, status, customer_name
               FROM sales WHERE id::text = $1::text LIMIT 1`,
              [String(id).trim()],
              {
                firmNr: String(firmNr || ERP_SETTINGS.firmNr).padStart(3, '0'),
                periodNr: String(ERP_SETTINGS.periodNr || '01').padStart(2, '0'),
              },
            );
            const h = hdrRows?.[0];
            if (h) {
              if (!ficheNo && h.fiche_no) ficheNo = String(h.fiche_no).trim();
              if (!notes && h.notes != null) notes = String(h.notes);
              if (paymentMethod == null && h.payment_method != null) paymentMethod = String(h.payment_method);
              if (!customerId && h.customer_id && isValidUuid(h.customer_id)) customerId = String(h.customer_id);
              if (!totalAmt && h.net_amount != null) totalAmt = parseFloat(String(h.net_amount)) || 0;
              if (h.firm_nr != null) saleFirmNr = String(h.firm_nr).trim();
              if (h.period_nr != null) salePeriodNr = String(h.period_nr).trim();
              invoiceForRevert = salesHeaderRowToRevertInvoice(h, String(id).trim());
            }
          } catch {
            /* yedek başlık okunamazsa yalnızca sales silinir */
          }
        }
      }

      const restOrderId = extractRestOrderIdFromInvoiceNotes(notes);

      const fnR = normalizeFirmNrForRow(saleFirmNr ?? ERP_SETTINGS.firmNr);
      const pnR = normalizePeriodNrForRow(salePeriodNr ?? ERP_SETTINGS.periodNr);
      const stockProductIds: string[] = [];

      if (invoiceForRevert) {
        let invRevert: Invoice = invoiceForRevert;
        // Stok geri alma satırlara bağlı — başlık yedekten geldiyse sale_items yükle
        if (!invRevert.items?.length && invRevert.id) {
          try {
            const full = await this.getById(String(invRevert.id).trim());
            if (full?.items?.length) {
              invRevert = {
                ...invRevert,
                items: full.items,
                invoice_category: full.invoice_category || invRevert.invoice_category,
                invoice_type: full.invoice_type ?? invRevert.invoice_type,
                header_fields: full.header_fields ?? invRevert.header_fields,
              };
            } else if (full && !invRevert.invoice_category) {
              invRevert = { ...invRevert, ...full, items: full.items || [] };
            }
          } catch (e) {
            console.warn('[InvoicesAPI] delete: sale_items hydrate failed:', e);
          }
        }
        invoiceForRevert = invRevert;

        for (const it of invRevert.items || []) {
          const raw =
            resolveSaleItemProductUuid(it as { productId?: unknown; code?: unknown }) ||
            String((it as { productId?: string; code?: string }).productId || '').trim() ||
            String((it as { code?: string }).code || '').trim();
          if (!raw) continue;
          if (isValidUuid(raw)) {
            stockProductIds.push(raw);
            continue;
          }
          try {
            const prod = await resolveProductForStockLine(raw);
            if (prod?.id) stockProductIds.push(prod.id);
          } catch {
            /* satır eşleşmezse recompute tüm drift ile yedeklenir */
          }
        }

        // Stok reverse zorunlu — başarısızsa soft-delete yapma (hayalet stok kalmasın)
        try {
          await revertInvoiceStockSideEffects(invRevert, fnR, pnR);
        } catch (e) {
          console.error('[InvoicesAPI] delete stock reverse failed — soft-delete iptal:', e);
          throw e instanceof Error ? e : new Error(String(e));
        }

        try {
          if (DB_SETTINGS.connectionProvider === 'rest_api') {
            await revertInvoiceBalanceUpdatesRestApi(invRevert, fnR);
          } else {
            await applyInvoiceBalanceSideEffectsSql(invRevert, fnR, { firmNr: fnR, periodNr: pnR }, -1);
          }
          const cashOpts = buildCashLinePgOpts(fnR, pnR);
          if (ficheNo) {
            await removeCashRegisterLinesForSaleFiche(ficheNo, cashOpts);
          }
        } catch (e) {
          console.warn('[InvoicesAPI] delete ledger/cash revert:', e);
        }
      } else {
        const cashOptsFallback = buildCashLinePgOpts(saleFirmNr, salePeriodNr);
        if (ficheNo) {
          await removeCashRegisterLinesForSaleFiche(ficheNo, cashOptsFallback);
        }
        if (paymentMethodImpliesCustomerDebt(paymentMethod) && customerId && totalAmt !== 0 && !Number.isNaN(totalAmt)) {
          try {
            await customerAPI.addBalance(customerId, -totalAmt);
          } catch (e) {
            console.warn('[InvoicesAPI] Veresiye bakiye geri alınamadı:', e);
          }
        }
      }

      const sid = String(id).trim();
      const softDeleteBody = {
        is_cancelled: true,
        status: 'Silindi',
        updated_at: new Date().toISOString(),
      };

      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        try {
          const { postgrest } = await import('./postgrestClient');
          const fnD = normalizeFirmNrForRow(saleFirmNr ?? ERP_SETTINGS.firmNr);
          const pnD = normalizePeriodNrForRow(salePeriodNr ?? ERP_SETTINGS.periodNr);
          const salesPath = `/rex_${fnD}_${pnD}_sales`;
          await postgrest.patch(
            `${salesPath}?id=eq.${encodeURIComponent(sid)}`,
            softDeleteBody,
            { schema: 'public', prefer: 'return=minimal' }
          );
          await markInvoiceStockReverted(
            sid,
            fnD,
            pnD,
            invoiceHeaderFieldsRecord(invoiceForRevert || header)
          );
        } catch (e) {
          console.warn('[InvoicesAPI] soft delete PostgREST:', e);
          return false;
        }
      } else {
        const { rowCount } = await postgres.query(
          `UPDATE sales
           SET is_cancelled = true,
               status = 'Silindi',
               updated_at = NOW(),
               header_fields = COALESCE(header_fields, '{}'::jsonb) || $3::jsonb
           WHERE id::text = $1::text AND firm_nr::text = $2::text`,
          [sid, firmNrStr, JSON.stringify({ stock_reverted: true })]
        );
        if (!rowCount) {
          await postgres.query(
            `UPDATE sales
             SET is_cancelled = true,
                 status = 'Silindi',
                 updated_at = NOW(),
                 header_fields = COALESCE(header_fields, '{}'::jsonb) || $2::jsonb
             WHERE id::text = $1::text`,
            [sid, JSON.stringify({ stock_reverted: true })]
          );
        }
      }

      // 3) Restoran adisyonu (DB transaction dışında — farklı bağlantı / şema)
      if (restOrderId) {
        try {
          const { RestaurantService } = await import('../restaurant');
          await RestaurantService.cancelOrder(restOrderId);
        } catch (e) {
          console.warn('[InvoicesAPI] Bağlı restoran adisyonu iptal edilemedi:', e);
        }
      }

      // 4) Güzellik satışı (beauty_sales) — ERP soft-delete ile orphan KPI/geçmiş kalmasın
      await voidBeautySalesForDeletedInvoice({ invoiceNo: ficheNo, notes });

      // Soft-delete sonrası kart stoğunu aktif belgelerle mutlak hizala
      // (delta reverse boş satır / stock_reverted erken bayrak yüzünden atlanmış olabilir)
      try {
        if (stockProductIds.length > 0) {
          await productAPI.recomputeStocksFromActiveDocuments({ productIds: stockProductIds });
        } else {
          // Satır ürün id'si çözülemediyse firma/dönem drift taraması
          await productAPI.recomputeStocksFromActiveDocuments();
        }
      } catch (e) {
        console.warn('[InvoicesAPI] delete stock recompute:', e);
      }

      try {
        const { repairCariLedgerConsistency } = await import('./accountLedgerRepair');
        await repairCariLedgerConsistency();
      } catch (e) {
        console.warn('[InvoicesAPI] Cari bakiye onarımı atlandı:', e);
      }

      broadcastInvoiceMutation({ detail: { id, deleted: true } });
      return true;
    } catch (error) {
      console.error('[InvoicesAPI] delete failed:', error);
      return false;
    }
  },

  /**
   * İptal/silinmiş ama stock_reverted olmayan faturalar için stok onarımı (mevcut firma/dönem).
   * 1) Orphan reverse (bayraksız iptaller)
   * 2) Tüm kart stoklarını aktif fatura + ambar hareketlerinden yeniden hesapla
   * Çok kiracılı toplu onarım: `npm run db:repair:orphan-stocks -- --apply`
   */
  async repairOrphanInvoiceStocks(opts?: {
    dryRun?: boolean;
  }): Promise<{
    reversed: number;
    flagged: number;
    realigned: number;
    errors: string[];
  }> {
    const dryRun = opts?.dryRun === true;
    const firmNr = normalizeFirmNrForRow(ERP_SETTINGS.firmNr);
    const periodNr = normalizePeriodNrForRow(ERP_SETTINGS.periodNr);
    const result = { reversed: 0, flagged: 0, realigned: 0, errors: [] as string[] };

    try {
      let orphanIds: string[] = [];
      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('./postgrestClient');
        const path = `/rex_${firmNr}_${periodNr}_sales`;
        const rows = await postgrest.get<any[]>(
          path,
          {
            select: 'id,is_cancelled,status,header_fields',
            or: '(is_cancelled.eq.true,status.ilike.Silindi,status.ilike.iptal*)',
            limit: 2000,
          },
          { schema: 'public' }
        );
        orphanIds = (Array.isArray(rows) ? rows : [])
          .filter((r) => {
            const cancelled =
              r?.is_cancelled === true ||
              ['iptal', 'silindi', 'cancelled', 'canceled', 'deleted'].includes(
                String(r?.status || '')
                  .toLowerCase()
                  .trim()
              );
            const hf =
              r?.header_fields && typeof r.header_fields === 'object'
                ? (r.header_fields as Record<string, unknown>)
                : {};
            return cancelled && hf.stock_reverted !== true;
          })
          .map((r) => String(r.id));
      } else {
        const { rows } = await postgres.query(
          `SELECT id::text AS id
           FROM sales
           WHERE (
               COALESCE(is_cancelled, false) = true
               OR LOWER(COALESCE(status, '')) IN ('iptal', 'silindi', 'cancelled', 'canceled', 'deleted')
             )
             AND COALESCE((header_fields->>'stock_reverted')::boolean, false) = false
           LIMIT 2000`,
          [],
          { firmNr, periodNr }
        );
        orphanIds = (rows || []).map((r: { id: string }) => String(r.id));
      }

      for (const oid of orphanIds) {
        try {
          if (dryRun) {
            result.reversed += 1;
            continue;
          }
          const inv = await this.getById(oid);
          if (!inv) continue;
          if (invoiceStockAlreadyReverted(inv)) continue;
          await revertInvoiceStockSideEffects(inv, firmNr, periodNr);
          await markInvoiceStockReverted(oid, firmNr, periodNr, invoiceHeaderFieldsRecord(inv));
          result.reversed += 1;
          result.flagged += 1;
        } catch (e) {
          result.errors.push(`${oid}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      // Delta reverse yetmez / bayrak yanlış konmuş olabilir → mutlak hizalama
      try {
        const align = await productAPI.recomputeStocksFromActiveDocuments({ dryRun });
        result.realigned = dryRun ? align.drifts.length : align.updated;
        result.errors.push(...align.errors);
      } catch (e) {
        result.errors.push(e instanceof Error ? e.message : String(e));
      }
    } catch (e) {
      result.errors.push(e instanceof Error ? e.message : String(e));
    }

    return result;
  },

  /**
   * Müşterinin tüm alım geçmişini (faturalar + ürünler + tüketim tahmini) tek sorguda getirir.
   * Müşteri Geçmişi modalı için kullanılır.
   */
  async getCustomerPurchaseFullHistory(customerId: string): Promise<CustomerPurchaseHistory> {
    const firmNr = ERP_SETTINGS.firmNr;
    const periodNr = ERP_SETTINGS.periodNr;
    const empty: CustomerPurchaseHistory = { invoices: [], products: [], forecast: [] };

    if (!customerId || !isValidUuid(customerId)) return empty;

    const itemsTable = `rex_${String(firmNr).padStart(3, '0')}_${String(periodNr).padStart(2, '0')}_sale_items`;
    const salesTable = `rex_${String(firmNr).padStart(3, '0')}_${String(periodNr).padStart(2, '0')}_sales`;

    try {
      const { rows: invRows } = await postgres.query(
        `SELECT s.id, s.fiche_no, s.date,
                COALESCE(s.total_net, 0) AS total_net,
                COALESCE(s.net_amount, 0) AS net_amount,
                s.fiche_type,
                COALESCE(si.cnt, 0) AS item_count
           FROM ${salesTable} s
           LEFT JOIN (
             SELECT invoice_id, COUNT(*)::int AS cnt
               FROM ${itemsTable}
              WHERE invoice_id IS NOT NULL
              GROUP BY invoice_id
           ) si ON si.invoice_id::text = s.id::text
          WHERE s.customer_id::text = $1::text
            AND COALESCE(s.is_cancelled, false) = false
          ORDER BY s.date DESC
          LIMIT 200`,
        [customerId]
      );

      const invoices: CustomerRecentInvoice[] = (invRows || []).map((r: any) => ({
        id: String(r.id ?? ''),
        invoiceNo: String(r.fiche_no ?? '').trim(),
        date: r.date ? new Date(r.date).toISOString().slice(0, 10) : '',
        ficheType: String(r.fiche_type ?? '').trim().toLowerCase() || null,
        totalGross: parseFloat(r.total_net ?? 0) || 0,
        totalNet: parseFloat(r.net_amount ?? 0) || 0,
        itemCount: Number(r.item_count ?? 0) || 0,
      }));

      const { rows: prodRows } = await postgres.query(
        `SELECT si.product_id,
                COALESCE(si.item_code, '') AS item_code,
                MAX(COALESCE(si.item_name, '')) AS product_name,
                MAX(COALESCE(si.unit, '')) AS unit,
                (SELECT s2.fiche_no FROM ${itemsTable} si2
                   JOIN ${salesTable} s2 ON s2.id::text = si2.invoice_id::text
                  WHERE COALESCE(si2.product_id::text, si2.item_code::text) = COALESCE(si.product_id::text, si.item_code::text)
                    AND s2.customer_id::text = $1::text
                    AND COALESCE(s2.is_cancelled, false) = false
                  ORDER BY s2.date DESC LIMIT 1) AS last_purchase_invoice_no,
                MAX(s.date::text) AS last_purchase_date,
                SUM(COALESCE(si.quantity, 0))::numeric AS total_quantity,
                SUM(COALESCE(si.quantity, 0) * COALESCE(si.unit_price, 0))::numeric AS total_spent,
                COUNT(DISTINCT s.id)::int AS purchase_count,
                MIN(s.date::text) AS first_purchase_date
           FROM ${itemsTable} si
           JOIN ${salesTable} s ON s.id::text = si.invoice_id::text
          WHERE s.customer_id::text = $1::text
            AND COALESCE(s.is_cancelled, false) = false
          GROUP BY si.product_id, si.item_code
          ORDER BY total_spent DESC
          LIMIT 100`,
        [customerId]
      );

      const now = Date.now();
      const products: CustomerPurchaseProduct[] = (prodRows || []).map((r: any) => {
        const productId = r.product_id != null ? String(r.product_id) : '';
        const productCode = String(r.item_code ?? '').trim();
        const productName = String(r.product_name ?? '').trim();
        const unit = String(r.unit ?? '').trim();
        const lastPurchase = r.last_purchase_date ? new Date(r.last_purchase_date).getTime() : 0;
        const firstPurchase = r.first_purchase_date ? new Date(r.first_purchase_date).getTime() : lastPurchase;
        const daysSinceLastPurchase = lastPurchase > 0
          ? Math.max(0, Math.floor((now - lastPurchase) / (1000 * 60 * 60 * 24)))
          : 0;
        const totalQty = parseFloat(r.total_quantity ?? 0) || 0;
        const totalSpent = parseFloat(r.total_spent ?? 0) || 0;
        const purchaseCount = Number(r.purchase_count ?? 0) || 0;
        const daysSpan = firstPurchase > 0 && lastPurchase > 0 && lastPurchase > firstPurchase
          ? Math.max(1, Math.floor((lastPurchase - firstPurchase) / (1000 * 60 * 60 * 24)))
          : 0;
        const averageIntervalDays = purchaseCount > 1 ? Math.floor(daysSpan / (purchaseCount - 1)) : null;
        const averageDailyConsumption = daysSpan > 0 ? totalQty / daysSpan : 0;
        const predictedNextNeedDays = averageIntervalDays != null ? averageIntervalDays - daysSinceLastPurchase : null;
        const recommendedQty = averageIntervalDays != null && daysSinceLastPurchase >= averageIntervalDays && averageDailyConsumption > 0
          ? Math.max(1, Math.round(averageDailyConsumption * Math.max(averageIntervalDays, 30)))
          : 0;

        return {
          productId,
          productCode,
          productName,
          unit,
          totalQuantity: totalQty,
          totalSpent,
          lastPurchaseDate: r.last_purchase_date ? new Date(r.last_purchase_date).toISOString().slice(0, 10) : '',
          lastPurchaseInvoiceNo: r.last_purchase_invoice_no ? String(r.last_purchase_invoice_no).trim() : null,
          purchaseCount,
          averageIntervalDays,
          averageDailyConsumption,
          daysSinceLastPurchase,
          predictedNextNeedDays,
          recommendedQty,
        };
      });

      const forecast = [...products].sort((a, b) => {
        if (b.recommendedQty > 0 && a.recommendedQty === 0) return 1;
        if (a.recommendedQty > 0 && b.recommendedQty === 0) return -1;
        return b.recommendedQty - a.recommendedQty;
      });

      return { invoices, products, forecast };
    } catch (error) {
      console.error('[InvoicesAPI] getCustomerPurchaseFullHistory failed:', error);
      return empty;
    }
  },

  /**
   * Seçili tedarikçiye ait alış fatura satırları.
   * Yeni / hareketsiz tedarikçide boş dizi döner — global/demo veri yok.
   */
  async getSupplierPurchaseHistory(supplierId: string): Promise<SupplierHistoryLine[]> {
    const firmNr = ERP_SETTINGS.firmNr;
    const periodNr = ERP_SETTINGS.periodNr;
    const sid = String(supplierId || '').trim();
    if (!sid || !isValidUuid(sid)) return [];

    const itemsTable = `rex_${String(firmNr).padStart(3, '0')}_${String(periodNr).padStart(2, '0')}_sale_items`;
    const salesTable = `rex_${String(firmNr).padStart(3, '0')}_${String(periodNr).padStart(2, '0')}_sales`;

    try {
      const { rows } = await postgres.query(
        `SELECT si.id,
                s.date,
                COALESCE(si.product_id::text, '') AS product_id,
                COALESCE(si.item_code, '') AS item_code,
                COALESCE(NULLIF(TRIM(si.item_name), ''), si.item_code, '') AS product_name,
                COALESCE(si.quantity, 0)::numeric AS quantity,
                COALESCE(si.unit, '') AS unit,
                COALESCE(si.unit_price, 0)::numeric AS unit_price,
                COALESCE(p.stock, 0)::numeric AS stock,
                COALESCE(NULLIF(p.critical_stock, 0), NULLIF(p.min_stock, 0), 0)::numeric AS stock_threshold
           FROM ${itemsTable} si
           JOIN ${salesTable} s ON s.id::text = si.invoice_id::text
           LEFT JOIN products p ON p.id::text = si.product_id::text
          WHERE s.customer_id::text = $1::text
            AND COALESCE(s.is_cancelled, false) = false
            AND (
              LOWER(COALESCE(s.fiche_type, '')) IN ('purchase_invoice', 'a', 'purchase')
              OR COALESCE(s.trcode, 0) IN (1, 4, 5, 13, 26, 41, 42)
            )
          ORDER BY s.date DESC, si.id DESC
          LIMIT 300`,
        [sid]
      );

      return (rows || []).map((r: any) => {
        const qty = Math.abs(parseFloat(r.quantity ?? 0) || 0);
        const price = Math.abs(parseFloat(r.unit_price ?? 0) || 0);
        const stock = parseFloat(r.stock ?? 0) || 0;
        const threshold = parseFloat(r.stock_threshold ?? 0) || 0;
        const low =
          threshold > 0 ? stock <= threshold : stock > 0 && stock <= 10;
        return {
          id: String(r.id ?? ''),
          date: r.date ? new Date(r.date).toISOString().slice(0, 10) : '',
          productId: String(r.product_id ?? '').trim(),
          productCode: String(r.item_code ?? '').trim(),
          product: String(r.product_name ?? '').trim() || String(r.item_code ?? '').trim() || '—',
          quantity: qty,
          unit: String(r.unit ?? '').trim() || 'Adet',
          price,
          total: qty * price,
          stockStatus: (low ? 'low' : 'normal') as 'normal' | 'low',
        };
      });
    } catch (error) {
      console.error('[InvoicesAPI] getSupplierPurchaseHistory failed:', error);
      return [];
    }
  },

  /**
   * Açılış/devir fişini (fiche_type='opening_balance') DB'den kalıcı olarak sil.
   *
   * Muhasebeci uyarısı: Bu HARD DELETE — geri alınamaz. Ledger'dan silinir,
   * ilgili cari balance değerini yeniden hesaplamak için migration 195 / 205
   * recompute mantığına güvenilir. Yalnız `fiche_type='opening_balance'`
   * olan satırlar silinebilir; diğer fatura tipleri için delete() (soft)
   * kullanılmalıdır.
   *
   * Onay mekanizması UI tarafında (InvoiceListModule):
   * 1) "Emin misin?" diyaloğu
   * 2) Tutarı yazma (1.500.000 vb.) → eşleşirse sil
   *
   * @returns Silinen satır sayısı (0/1) veya hata
   */
  async hardDeleteOpeningBalance(
    id: string,
    expectedAmount: number,
    expectedCurrency: string,
  ): Promise<{ ok: boolean; deleted: number; reason?: string }> {
    try {
      if (!id) return { ok: false, deleted: 0, reason: 'id eksik' };
      const firmNr = ERP_SETTINGS.firmNr;
      const fn = String(firmNr ?? '001').padStart(3, '0');
      const pn = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');
      const salesPath = `/rex_${fn}_${pn}_sales`;

      // 1) Önce satırı çek — fiche_type kontrolü
      let row: any = null;
      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('./postgrestClient');
        const rows = await postgrest.get<any[]>(
          salesPath,
          {
            select: 'id,fiche_no,fiche_type,net_amount,currency,currency_code,is_cancelled,notes',
            id: `eq.${String(id).trim()}`,
            limit: 1,
          },
          { schema: 'public' },
        );
        row = Array.isArray(rows) && rows[0] ? rows[0] : null;
      } else {
        const { rows } = await postgres.query(
          `SELECT id, fiche_no, fiche_type, net_amount, currency, currency_code, is_cancelled, notes
           FROM sales WHERE id::text = $1::text LIMIT 1`,
          [String(id).trim()],
        );
        row = Array.isArray(rows) && rows[0] ? rows[0] : null;
      }

      if (!row) return { ok: false, deleted: 0, reason: 'Satır bulunamadı' };
      if (String(row.fiche_type || '').toLowerCase() !== 'opening_balance') {
        return {
          ok: false,
          deleted: 0,
          reason: `Yalnız opening_balance silinebilir (bu: ${row.fiche_type || '—'})`,
        };
      }
      if (row.is_cancelled === true) {
        return {
          ok: false,
          deleted: 0,
          reason: 'Bu fiş zaten iptal edilmiş (soft delete). HARD DELETE gerekmez.',
        };
      }

      // 2) Tutar + döviz doğrulaması (UI onayından sonra çağrıldığı için burada da kontrol ediyoruz)
      const rowAmt = Math.abs(parseFloat(String(row.net_amount ?? 0)) || 0);
      const expAmt = Math.abs(Number(expectedAmount) || 0);
      if (rowAmt !== expAmt) {
        return {
          ok: false,
          deleted: 0,
          reason: `Tutar uyuşmuyor (satır: ${rowAmt}, onaylanan: ${expAmt})`,
        };
      }
      const rowCur = String(row.currency_code || row.currency || 'IQD').trim().toUpperCase();
      const expCur = String(expectedCurrency || '').trim().toUpperCase();
      if (rowCur !== expCur) {
        return {
          ok: false,
          deleted: 0,
          reason: `Döviz uyuşmuyor (satır: ${rowCur}, onaylanan: ${expCur})`,
        };
      }

      // 3) HARD DELETE
      let deleted = 0;
      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('./postgrestClient');
        const result = await postgrest.delete<any[]>(
          `${salesPath}?id=eq.${encodeURIComponent(String(id).trim())}&fiche_type=eq.opening_balance`,
          { schema: 'public', prefer: 'return=representation' },
        );
        deleted = Array.isArray(result) ? result.length : 0;
      } else {
        const { rowCount } = await postgres.query(
          `DELETE FROM sales
           WHERE id::text = $1::text
             AND LOWER(TRIM(COALESCE(fiche_type, ''))) = 'opening_balance'`,
          [String(id).trim()],
        );
        deleted = typeof rowCount === 'number' ? rowCount : 0;
      }

      if (deleted > 0) {
        // 4) Cari ledger tutarlılığı (defter yeniden hesaplaması için)
        try {
          const { repairCariLedgerConsistency } = await import('./accountLedgerRepair');
          await repairCariLedgerConsistency();
        } catch (e) {
          console.warn('[InvoicesAPI] hardDeleteOpeningBalance cari onarım atlandı:', e);
        }
        broadcastInvoiceMutation({ detail: { id, deleted: true, hardDelete: true } });
      }
      return { ok: deleted > 0, deleted };
    } catch (error: any) {
      console.error('[InvoicesAPI] hardDeleteOpeningBalance failed:', error);
      return { ok: false, deleted: 0, reason: error?.message || 'Bilinmeyen hata' };
    }
  },
};

/**
 * Bazı kayıtlarda başlık `net_amount` indirim düşülmeden `total_net` (brüt) ile aynı kalıyor;
 * anasayfa / raporlarda ciro şişiyor. Yalnızca tutarsızlık barizse bileşenlerden net tahsilatı kur.
 */
function normalizeSalesHeaderNetAmount(dbInv: any, category: Invoice['invoice_category']): number {
  const rawNet = parseFloat(dbInv.net_amount || 0);
  const totalGross = parseFloat(dbInv.total_gross || 0);
  if (category !== 'Satis') return rawNet;

  // Muhasebe açısından ciro = brüt tutar (total_gross). net_amount eski/eksik alanlar için
  // INSERT sırasında hesaplanmamış olabilir (örn. eski verilerde net_amount = 0). Bu durumda
  // total_gross'a geri düş — brüt gelir ciro için doğru kaynak.
  if (!(rawNet > 0) && totalGross > 0) return totalGross;

  const totalNet = parseFloat(dbInv.total_net || 0);
  const totalDisc = parseFloat(dbInv.total_discount || 0);
  const totalVat = parseFloat(dbInv.total_vat || 0);
  if (!(totalDisc > 0.001) || !(totalNet > 0)) return rawNet;

  const eps = 0.02;
  if (rawNet + eps >= totalNet) {
    const recomputed = Math.max(0, totalNet - totalDisc + totalVat);
    if (recomputed + eps < rawNet) return recomputed;
  }
  return rawNet;
}

function inferInvoiceCategoryFromDbRow(dbInv: any): Invoice['invoice_category'] {
  const ft = String(dbInv?.fiche_type || '').toLowerCase();
  const tc = Number(dbInv?.trcode ?? dbInv?.invoice_type ?? 0);
  if (tc === 6) return 'Iade';
  // Alınan (4) / Verilen (9) Hizmet: fiche_type purchase/sales_invoice olsa da kategori Hizmet
  if (SERVICE_DOC_TRCODES.includes(tc)) return 'Hizmet';
  if (ft === 'purchase_invoice' || ft === 'a') return 'Alis';
  if (ft === 'sales_invoice' || ft === 's') return 'Satis';
  if (ft === 'return_invoice' || ft === 'i') return 'Iade';
  if (ft === 'waybill') return 'Irsaliye';
  if (ft === 'order') return 'Siparis';
  if (ft === 'quote') return 'Teklif';
  if (tc) {
    for (const [cat, codes] of Object.entries(TRCODES_BY_INVOICE_CATEGORY)) {
      if ((codes as readonly number[]).includes(tc)) {
        if (cat === 'Hizmet') continue;
        return cat as Invoice['invoice_category'];
      }
    }
  }
  return 'Hizmet';
}

/**
 * Fatura düzenlemede cari kod — sales satırında yok; customers/suppliers join veya açık alan.
 * Unvan dolu / kod boş regresyonunu önlemek için map + form hydrate ortak kaynak.
 */
export function resolveMappedInvoiceCariCodes(
  dbInv: {
    join_customer_code?: unknown;
    join_supplier_code?: unknown;
    customer_code?: unknown;
    supplier_code?: unknown;
  },
  purchaseSide: boolean,
): { customer_code?: string; supplier_code?: string } {
  const joinCust = String(dbInv.join_customer_code ?? '').trim();
  const joinSup = String(dbInv.join_supplier_code ?? '').trim();
  const explicitCust = String(dbInv.customer_code ?? '').trim();
  const explicitSup = String(dbInv.supplier_code ?? '').trim();
  if (purchaseSide) {
    const code = joinSup || explicitSup || joinCust || explicitCust;
    return code ? { supplier_code: code, customer_code: code } : {};
  }
  const code = joinCust || explicitCust;
  const out: { customer_code?: string; supplier_code?: string } = {};
  if (code) out.customer_code = code;
  const sc = joinSup || explicitSup;
  if (sc) out.supplier_code = sc;
  return out;
}

function mapDatabaseInvoiceToInvoice(dbInv: any): Invoice {
  const category = inferInvoiceCategoryFromDbRow(dbInv);
  const inferredType =
    dbInv.trcode != null
      ? Number(dbInv.trcode)
      : category === 'Alis'
        ? 1
        : category === 'Satis'
          ? 8
          : category === 'Iade'
            ? 3
            : category === 'Hizmet'
              ? 9
              : 0;

  const joinCust = dbInv.join_customer_name;
  const joinSup = dbInv.join_supplier_name;
  /* Alış: customer_id tedarikçi UUID; customers join boş — ünvan suppliers veya sales.customer_name */
  const partnerNameAlis = joinSup || dbInv.customer_name || '';
  const partnerNameSatis = joinCust || dbInv.customer_name || '';
  // Alınan Hizmet (4) kategori Hizmet olsa da cari tedarikçi tarafı
  const purchaseSide = isInvoicePurchaseSide({
    category,
    code: inferredType,
  });
  const cariCodes = resolveMappedInvoiceCariCodes(dbInv, purchaseSide);

  const netAmount = normalizeSalesHeaderNetAmount(dbInv, category);

  return {
    id: dbInv.id || '',
    invoice_no: dbInv.fiche_no || dbInv.document_no,
    document_no: String(dbInv.document_no || '').trim() || undefined,
    header_fields: sanitizeInvoiceHeaderFields(dbInv.header_fields),
    invoice_date: dbInv.date || dbInv.created_at,
    customer_id: dbInv.customer_id,
    customer_name: purchaseSide ? partnerNameAlis : partnerNameSatis,
    customer_code: cariCodes.customer_code,
    supplier_id: dbInv.customer_id,
    supplier_name: purchaseSide ? partnerNameAlis : (joinSup || dbInv.supplier_name || ''),
    supplier_code: cariCodes.supplier_code,
    trcode: inferredType || undefined,
    subtotal: parseFloat(dbInv.total_net || 0) || parseFloat(dbInv.total_gross || 0),
    tax: parseFloat(dbInv.total_vat || 0),
    discount: parseFloat(dbInv.total_discount || 0),
    // Bug 29 (2026-10-12) — Ciro brüt belge tutarı (total_net). DB'de total_gross=0
    // invariant; ciro brüt = total_net (indirim Hariç). sale.total buradan beslenir.
    total_net: parseFloat(dbInv.total_net || 0) || undefined,
    total_amount: netAmount,
    total: netAmount,
    status: dbInv.status,
    notes: dbInv.notes,
    invoice_category: category,
    created_at: dbInv.created_at || dbInv.date,
    line_mix: undefined,
    items: [],
    source: 'invoice',
    invoice_type: inferredType,
    firma_id: dbInv.firm_nr,
    firma_name: '',
    donem_id: dbInv.period_nr,
    donem_name: '',
    total_cost: parseFloat(dbInv.total_cost || 0),
    gross_profit: parseFloat(dbInv.gross_profit || 0),
    profit_margin: parseFloat(dbInv.profit_margin || 0),
    currency: String(dbInv.currency ?? dbInv.currency_code ?? '').trim() || 'IQD',
    currency_rate: parseFloat(dbInv.currency_rate || 1),
    payment_method: dbInv.payment_method,
    paid_amount: dbInv.paid_amount != null ? parseFloat(dbInv.paid_amount) || 0 : undefined,
    paidAmount: dbInv.paid_amount != null ? parseFloat(dbInv.paid_amount) || 0 : undefined,
    credit_amount: dbInv.credit_amount != null ? parseFloat(dbInv.credit_amount) || 0 : undefined,
    cashier: String(dbInv.cashier || '').trim() || undefined,
    store_id: dbInv.store_id || undefined,
    created_by_user_id: dbInv.created_by_user_id || undefined,
    is_cancelled: dbInv.is_cancelled === true || isInvoiceCancelledStatus(dbInv.status),
    fiche_type: dbInv.fiche_type != null ? String(dbInv.fiche_type) : undefined,
  } as Invoice;
}
