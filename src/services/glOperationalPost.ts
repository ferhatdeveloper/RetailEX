/**
 * Operasyonel belgeler → GL yevmiye.
 *
 * Satış / alış / iade, cari tahsilat-ödeme ve gider pusulası
 * `gl_journal_*` tablolarına idempotent yazılır. Hesap planı, mizan ve
 * gelir tablosu bu hareketlerden bakiyeyi okur.
 */

import { PostgresConnection } from './postgres';
import { postGlJournal, ensureGlPeriodTables, type GlJournalLineInput } from './glJournalService';
import { classifyProductHistoryType } from '../utils/lastPurchaseCostSql';
import {
  dbPaymentMethodToFormCode,
  paymentMethodImpliesCustomerDebt,
  paymentMethodImpliesSupplierDebt,
} from '../utils/paymentMethodUtils';

const conn = () => PostgresConnection.getInstance();

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function toDateStr(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = raw instanceof Date ? raw : new Date(s);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function cashOrBankAccount(paymentMethod: unknown): { code: string; name: string } {
  const code = dbPaymentMethodToFormCode(paymentMethod);
  if (code === 'KREDIKARTI' || code === 'HAVAL') return { code: '102', name: 'BANKALAR' };
  const p = String(paymentMethod ?? '').toLowerCase();
  if (p.includes('kart') || p.includes('card') || p.includes('bank') || p.includes('havale') || p.includes('eft')) {
    return { code: '102', name: 'BANKALAR' };
  }
  return { code: '100', name: 'KASA' };
}

function skipFiche(ficheType: string, trcode: number): boolean {
  const ft = ficheType.toLowerCase();
  if (ft === 'waybill' || ft === 'irsaliye' || ft === 'order' || ft === 'siparis' || ft === 'opening_balance') {
    return true;
  }
  if ([0].includes(trcode) && !ft) return false;
  return false;
}

export interface OperationalInvoiceLike {
  id?: string;
  invoice_no?: string;
  fiche_no?: string;
  invoice_date?: string;
  date?: string;
  total_amount?: number;
  total?: number;
  net_amount?: number;
  total_cost?: number;
  payment_method?: string;
  invoice_category?: string;
  invoice_type?: number;
  trcode?: number;
  fiche_type?: string;
  customer_name?: string;
  supplier_name?: string;
  is_cancelled?: boolean;
  status?: string;
}

function invoiceAmount(inv: OperationalInvoiceLike): number {
  return Math.abs(num(inv.net_amount ?? inv.total_amount ?? inv.total));
}

function invoiceRef(inv: OperationalInvoiceLike): string {
  return String(inv.invoice_no || inv.fiche_no || inv.id || '').trim();
}

function buildInvoiceLines(inv: OperationalInvoiceLike): {
  fiche_type: string;
  source_module: string;
  description: string;
  lines: GlJournalLineInput[];
} | null {
  const amount = invoiceAmount(inv);
  if (!(amount > 0)) return null;

  const trcode = Number(inv.trcode ?? inv.invoice_type ?? 0);
  const ficheType = String(inv.fiche_type || '').trim();
  if (skipFiche(ficheType, trcode)) return null;

  const kind = classifyProductHistoryType(ficheType || inv.invoice_category, trcode);
  const cost = Math.abs(num(inv.total_cost));
  const party = String(inv.customer_name || inv.supplier_name || '').trim();
  const ref = invoiceRef(inv);
  const pm = inv.payment_method;

  const lines: GlJournalLineInput[] = [];

  if (kind === 'sales') {
    const debit = paymentMethodImpliesCustomerDebt(pm)
      ? { code: '120', name: 'ALICILAR (MÜŞTERİLER)' }
      : cashOrBankAccount(pm);
    lines.push({
      account_code: debit.code,
      account_name: debit.name,
      debit: amount,
      credit: 0,
      description: party ? `Satış ${ref} — ${party}` : `Satış ${ref}`,
    });
    lines.push({
      account_code: '600',
      account_name: 'YURTİÇİ SATIŞLAR',
      debit: 0,
      credit: amount,
      description: `Satış geliri ${ref}`,
    });
    if (cost > 0) {
      lines.push({
        account_code: '710',
        account_name: 'TİCARİ MALLAR ALIŞ BEDELİ',
        debit: cost,
        credit: 0,
        description: `SMM ${ref}`,
      });
      lines.push({
        account_code: '153',
        account_name: 'TİCARİ MALLAR',
        debit: 0,
        credit: cost,
        description: `Stok çıkışı ${ref}`,
      });
    }
    return {
      fiche_type: 'satis',
      source_module: 'sales',
      description: `Satış faturası ${ref}`,
      lines,
    };
  }

  if (kind === 'sales_return') {
    const credit = paymentMethodImpliesCustomerDebt(pm)
      ? { code: '120', name: 'ALICILAR (MÜŞTERİLER)' }
      : cashOrBankAccount(pm);
    lines.push({
      account_code: '611',
      account_name: 'SATIŞ İADELERİ (-)',
      debit: amount,
      credit: 0,
      description: `Satış iadesi ${ref}`,
    });
    lines.push({
      account_code: credit.code,
      account_name: credit.name,
      debit: 0,
      credit: amount,
      description: party ? `İade ${ref} — ${party}` : `İade ${ref}`,
    });
    if (cost > 0) {
      lines.push({
        account_code: '153',
        account_name: 'TİCARİ MALLAR',
        debit: cost,
        credit: 0,
        description: `İade stok girişi ${ref}`,
      });
      lines.push({
        account_code: '710',
        account_name: 'TİCARİ MALLAR ALIŞ BEDELİ',
        debit: 0,
        credit: cost,
        description: `SMM iade ${ref}`,
      });
    }
    return {
      fiche_type: 'mahsup',
      source_module: 'sales_return',
      description: `Satış iadesi ${ref}`,
      lines,
    };
  }

  if (kind === 'purchase') {
    const credit = paymentMethodImpliesSupplierDebt(pm)
      ? { code: '320', name: 'SATICILAR' }
      : cashOrBankAccount(pm);
    lines.push({
      account_code: '153',
      account_name: 'TİCARİ MALLAR',
      debit: amount,
      credit: 0,
      description: `Alış ${ref}`,
    });
    lines.push({
      account_code: credit.code,
      account_name: credit.name,
      debit: 0,
      credit: amount,
      description: party ? `Alış ${ref} — ${party}` : `Alış ${ref}`,
    });
    return {
      fiche_type: 'alis',
      source_module: 'purchase',
      description: `Alış faturası ${ref}`,
      lines,
    };
  }

  if (kind === 'purchase_return') {
    const debit = paymentMethodImpliesSupplierDebt(pm)
      ? { code: '320', name: 'SATICILAR' }
      : cashOrBankAccount(pm);
    lines.push({
      account_code: debit.code,
      account_name: debit.name,
      debit: amount,
      credit: 0,
      description: `Alış iadesi ${ref}`,
    });
    lines.push({
      account_code: '153',
      account_name: 'TİCARİ MALLAR',
      debit: 0,
      credit: amount,
      description: `Alış iade stok ${ref}`,
    });
    return {
      fiche_type: 'mahsup',
      source_module: 'purchase_return',
      description: `Alış iadesi ${ref}`,
      lines,
    };
  }

  return null;
}

export async function postSavedInvoiceGl(inv: OperationalInvoiceLike): Promise<void> {
  if (inv.is_cancelled) return;
  const status = String(inv.status || '').toLowerCase();
  if (['iptal', 'silindi', 'cancelled', 'canceled', 'deleted', 'void'].includes(status)) return;

  const built = buildInvoiceLines(inv);
  if (!built) return;
  const ref = invoiceRef(inv);
  if (!ref) return;

  const posted = await postGlJournal({
    fiche_date: toDateStr(inv.invoice_date || inv.date),
    fiche_type: built.fiche_type,
    description: built.description,
    source_module: built.source_module,
    source_ref: ref,
    source_id: inv.id || null,
    lines: built.lines,
  });
  if (!posted.success) {
    throw new Error(posted.error || `GL yevmiye yazılamadı: ${ref}`);
  }
}

export async function postCashLineGl(input: {
  fiche_no: string;
  date?: string;
  amount: number;
  transaction_type: string;
  definition?: string;
  payment_method?: string;
}): Promise<void> {
  const amount = Math.abs(num(input.amount));
  const ref = String(input.fiche_no || '').trim();
  if (!(amount > 0) || !ref) return;

  const tip = String(input.transaction_type || '').toUpperCase();
  const money = cashOrBankAccount(input.payment_method);
  const desc = String(input.definition || tip).trim();
  const lines: GlJournalLineInput[] = [];
  let ficheType = 'mahsup';
  let sourceModule = 'cash';

  if (tip === 'CH_TAHSILAT' || tip.includes('TAHSILAT')) {
    ficheType = 'tahsilat';
    sourceModule = 'collection';
    lines.push({
      account_code: money.code,
      account_name: money.name,
      debit: amount,
      credit: 0,
      description: desc,
    });
    lines.push({
      account_code: '120',
      account_name: 'ALICILAR (MÜŞTERİLER)',
      debit: 0,
      credit: amount,
      description: desc,
    });
  } else if (tip === 'CH_ODEME' || (tip.includes('ODEME') && !tip.includes('MAAS'))) {
    ficheType = 'tediye';
    sourceModule = 'supplier_payment';
    lines.push({
      account_code: '320',
      account_name: 'SATICILAR',
      debit: amount,
      credit: 0,
      description: desc,
    });
    lines.push({
      account_code: money.code,
      account_name: money.name,
      debit: 0,
      credit: amount,
      description: desc,
    });
  } else if (tip === 'GIDER_PUSULASI') {
    sourceModule = 'expense';
    lines.push({
      account_code: '730',
      account_name: 'GENEL YÖNETİM GİDERLERİ',
      debit: amount,
      credit: 0,
      description: desc,
    });
    lines.push({
      account_code: money.code,
      account_name: money.name,
      debit: 0,
      credit: amount,
      description: desc,
    });
  } else if (tip === 'MAAS_ODEME') {
    sourceModule = 'payroll';
    lines.push({
      account_code: '750',
      account_name: 'PERSONEL GİDERLERİ',
      debit: amount,
      credit: 0,
      description: desc,
    });
    lines.push({
      account_code: money.code,
      account_name: money.name,
      debit: 0,
      credit: amount,
      description: desc,
    });
  } else {
    return;
  }

  const posted = await postGlJournal({
    fiche_date: toDateStr(input.date),
    fiche_type: ficheType,
    description: desc || tip,
    source_module: sourceModule,
    source_ref: ref,
    lines,
  });
  if (!posted.success) {
    throw new Error(posted.error || `GL kasa yevmiye yazılamadı: ${ref}`);
  }
}

let syncInFlight: Promise<void> | null = null;

/**
 * Geçmiş satış / alış / kasa hareketlerini yevmiyeye aktarır (idempotent).
 * Mizan ve hesap planı açılmadan önce çağrılır.
 */
export async function syncOperationalGlToJournals(): Promise<void> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    await ensureGlPeriodTables();
    try {
      const { rows: invoices } = await conn().query<Record<string, unknown>>(
        `
        SELECT id::text AS id, fiche_no, date::text AS date, net_amount, total_cost,
               payment_method, fiche_type, trcode, customer_name, is_cancelled, status
          FROM sales
         WHERE COALESCE(is_cancelled, false) = false
           AND LOWER(TRIM(COALESCE(status, 'approved'))) NOT IN (
             'iptal', 'silindi', 'cancelled', 'canceled', 'deleted', 'void'
           )
         ORDER BY date ASC NULLS LAST
        `
      );
      for (const row of invoices ?? []) {
        try {
        await postSavedInvoiceGl({
          id: row.id != null ? String(row.id) : undefined,
          fiche_no: row.fiche_no != null ? String(row.fiche_no) : undefined,
          date: row.date != null ? String(row.date) : undefined,
          net_amount: num(row.net_amount),
          total_cost: num(row.total_cost),
          payment_method: row.payment_method != null ? String(row.payment_method) : undefined,
          fiche_type: row.fiche_type != null ? String(row.fiche_type) : undefined,
          trcode: num(row.trcode),
          customer_name: row.customer_name != null ? String(row.customer_name) : undefined,
          is_cancelled: Boolean(row.is_cancelled),
          status: row.status != null ? String(row.status) : undefined,
        });
        } catch (rowErr: any) {
          console.warn('[glOperational] satış satırı:', rowErr?.message || String(rowErr));
        }
      }
    } catch (err: any) {
      console.warn('[glOperational] satış senkron:', err?.message || String(err));
    }

    try {
      const { rows: cashRows } = await conn().query<Record<string, unknown>>(
        `
        SELECT fiche_no, date::text AS date, amount, transaction_type, definition, payment_method
          FROM cash_lines
         WHERE transaction_type IN ('CH_TAHSILAT', 'CH_ODEME', 'GIDER_PUSULASI', 'MAAS_ODEME')
         ORDER BY date ASC NULLS LAST
        `
      );
      for (const row of cashRows ?? []) {
        try {
        await postCashLineGl({
          fiche_no: String(row.fiche_no || ''),
          date: row.date != null ? String(row.date) : undefined,
          amount: num(row.amount),
          transaction_type: String(row.transaction_type || ''),
          definition: row.definition != null ? String(row.definition) : undefined,
          payment_method: row.payment_method != null ? String(row.payment_method) : undefined,
        });
        } catch (rowErr: any) {
          console.warn('[glOperational] kasa satırı:', rowErr?.message || String(rowErr));
        }
      }
    } catch (err: any) {
      console.warn('[glOperational] kasa senkron:', err?.message || String(err));
    }
  })().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}
