/**
 * Operasyonel belgeler → GL yevmiye.
 *
 * Satış / alış / iade, cari tahsilat-ödeme ve gider pusulası
 * `gl_journal_*` tablolarına idempotent yazılır. Hesap planı, mizan ve
 * gelir tablosu bu hareketlerden bakiyeyi okur.
 */

import { ERP_SETTINGS, PostgresConnection } from './postgres';
import { postGlJournal, ensureGlPeriodTables, type GlJournalLineInput } from './glJournalService';
import { classifyProductHistoryType } from '../utils/lastPurchaseCostSql';
import {
  paymentMethodImpliesCustomerDebt,
  paymentMethodImpliesSupplierDebt,
} from '../utils/paymentMethodUtils';
import { cashAmountToFirmCurrency, moneyAccountForRegister, normalizeCurrency, roundMoney } from './glFirmAmount';
import { cashLineCariLedgerAmount, isCashLineCrossCurrency } from '../utils/cashLineFx';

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
  return moneyAccountForRegister({ paymentMethod: String(paymentMethod ?? '') });
}

function skipFiche(ficheType: string, trcode: number): boolean {
  const ft = ficheType.toLowerCase();
  if (ft === 'waybill' || ft === 'irsaliye' || ft === 'order' || ft === 'siparis') {
    return true;
  }
  if ([0].includes(trcode) && !ft) return false;
  return false;
}

type FirmFx = { firmCurrency: string; iqdPerFirm: number };

let firmFxCache: FirmFx | null = null;

async function loadFirmFx(): Promise<FirmFx> {
  if (firmFxCache) return firmFxCache;
  let firmCurrency = 'USD';
  let iqdPerFirm = 0;
  try {
    const { rows } = await conn().query<{ ana_para_birimi: string }>(
      `SELECT ana_para_birimi FROM firms WHERE firm_nr = $1 LIMIT 1`,
      [String(ERP_SETTINGS.firmNr || '001')],
    );
    const cur = String(rows?.[0]?.ana_para_birimi || '').trim().toUpperCase();
    if (cur) firmCurrency = cur;
  } catch {
    /* varsayılan USD */
  }
  try {
    const { rows } = await conn().query<{ buy_rate: number }>(
      `
      SELECT buy_rate
        FROM exchange_rates
       WHERE currency_code = 'USD'
         AND COALESCE(is_active, true) = true
       ORDER BY date DESC NULLS LAST
       LIMIT 1
      `,
    );
    iqdPerFirm = Number(rows?.[0]?.buy_rate) || 0;
  } catch {
    iqdPerFirm = 0;
  }
  firmFxCache = { firmCurrency, iqdPerFirm };
  return firmFxCache;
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
  is_supplier?: boolean;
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

  if (ficheType.toLowerCase() === 'opening_balance') {
    const supplierSide = Boolean(inv.is_supplier) || Boolean(String(inv.supplier_name || '').trim());
    if (supplierSide) {
      lines.push({
        account_code: '500',
        account_name: 'SERMAYE',
        debit: amount,
        credit: 0,
        description: `Açılış ${ref}`,
      });
      lines.push({
        account_code: '320',
        account_name: 'SATICILAR',
        debit: 0,
        credit: amount,
        description: party ? `Açılış ${ref} — ${party}` : `Açılış ${ref}`,
      });
    } else {
      lines.push({
        account_code: '120',
        account_name: 'ALICILAR (MÜŞTERİLER)',
        debit: amount,
        credit: 0,
        description: party ? `Açılış ${ref} — ${party}` : `Açılış ${ref}`,
      });
      lines.push({
        account_code: '500',
        account_name: 'SERMAYE',
        debit: 0,
        credit: amount,
        description: `Açılış ${ref}`,
      });
    }
    return {
      fiche_type: 'acilis',
      source_module: 'opening_balance',
      description: `Açılış bakiyesi ${ref}`,
      lines,
    };
  }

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

export interface CashLineGlInput {
  fiche_no: string;
  date?: string;
  amount: number;
  transaction_type: string;
  definition?: string;
  payment_method?: string;
  currency_code?: string;
  exchange_rate?: number;
  f_amount?: number;
  sign?: number;
  register_name?: string;
  register_code?: string;
  party_kind?: 'customer' | 'supplier' | null;
}

async function firmCashAmount(input: CashLineGlInput): Promise<number> {
  const tip = String(input.transaction_type || '').toUpperCase();
  const cariMove = tip === 'CH_TAHSILAT' || tip === 'CH_ODEME' || tip.includes('TAHSILAT');
  const fx = await loadFirmFx();
  if (cariMove) {
    const cashCur = normalizeCurrency(input.currency_code, fx.firmCurrency);
    const ledger = cashLineCariLedgerAmount(input.amount, input.f_amount, input.exchange_rate);
    if (ledger > 0 && (cashCur === fx.firmCurrency || isCashLineCrossCurrency(input.exchange_rate, input.f_amount))) {
      return roundMoney(ledger);
    }
  }
  return cashAmountToFirmCurrency({
    amount: input.amount,
    cashCurrency: input.currency_code,
    firmCurrency: fx.firmCurrency,
    exchangeRate: input.exchange_rate,
    fAmount: input.f_amount,
    iqdPerFirm: fx.iqdPerFirm,
  });
}

export async function postCashLineGl(input: CashLineGlInput): Promise<void> {
  const ref = String(input.fiche_no || '').trim();
  const amount = await firmCashAmount(input);
  if (!(amount > 0) || !ref) return;

  const tip = String(input.transaction_type || '').toUpperCase();
  const money = moneyAccountForRegister({
    registerName: input.register_name,
    registerCode: input.register_code,
    paymentMethod: input.payment_method,
  });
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
  } else if (tip === 'CH_ODEME' || (tip.includes('ODEME') && !tip.includes('MAAS') && !tip.includes('SERMAYE'))) {
    ficheType = 'tediye';
    const customerPay = input.party_kind === 'customer';
    sourceModule = customerPay ? 'customer_payment' : 'supplier_payment';
    lines.push({
      account_code: customerPay ? '120' : '320',
      account_name: customerPay ? 'ALICILAR (MÜŞTERİLER)' : 'SATICILAR',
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
  } else if (tip === 'KASA_GIRIS') {
    sourceModule = 'cash_in';
    lines.push({
      account_code: money.code,
      account_name: money.name,
      debit: amount,
      credit: 0,
      description: desc,
    });
    lines.push({
      account_code: '335.10',
      account_name: 'Ana Ortak (Sermaye)',
      debit: 0,
      credit: amount,
      description: desc,
    });
  } else if (tip === 'KASA_CIKIS' || tip === 'ORTAK_SERMAYE_ODEME' || tip === 'ORTAK_SERMAYE_CIKIS') {
    sourceModule = 'cash_out';
    lines.push({
      account_code: '335.10',
      account_name: 'Ana Ortak (Sermaye)',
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
  } else if (tip === 'ORTAK_SERMAYE_TAHSILAT') {
    sourceModule = 'partner_in';
    lines.push({
      account_code: money.code,
      account_name: money.name,
      debit: amount,
      credit: 0,
      description: desc,
    });
    lines.push({
      account_code: '335.10',
      account_name: 'Ana Ortak (Sermaye)',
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

async function postVirmanPair(outLine: CashLineGlInput, inLine: CashLineGlInput): Promise<void> {
  const ref = String(outLine.fiche_no || '').replace(/-VRM$/i, '').trim();
  if (!ref) return;
  const outAmt = await firmCashAmount(outLine);
  const inAmt = await firmCashAmount(inLine);
  if (!(outAmt > 0) || !(inAmt > 0)) return;

  const fromAcc = moneyAccountForRegister({
    registerName: outLine.register_name,
    registerCode: outLine.register_code,
    paymentMethod: outLine.payment_method,
  });
  const toAcc = moneyAccountForRegister({
    registerName: inLine.register_name,
    registerCode: inLine.register_code,
    paymentMethod: inLine.payment_method,
  });

  const lines: GlJournalLineInput[] = [
    {
      account_code: toAcc.code,
      account_name: toAcc.name,
      debit: inAmt,
      credit: 0,
      description: inLine.definition || 'Virman giriş',
    },
    {
      account_code: fromAcc.code,
      account_name: fromAcc.name,
      debit: 0,
      credit: outAmt,
      description: outLine.definition || 'Virman çıkış',
    },
  ];
  const diff = roundMoney(inAmt - outAmt);
  if (Math.abs(diff) >= 0.01) {
    if (diff > 0) {
      lines.push({
        account_code: '642',
        account_name: 'KUR FARKI GELİRLERİ',
        debit: 0,
        credit: diff,
        description: 'Virman kur farkı',
      });
    } else {
      lines.push({
        account_code: '781',
        account_name: 'KUR FARKI GİDERLERİ',
        debit: -diff,
        credit: 0,
        description: 'Virman kur farkı',
      });
    }
  }

  const posted = await postGlJournal({
    fiche_date: toDateStr(outLine.date || inLine.date),
    fiche_type: 'transfer',
    description: `Virman ${ref}`,
    source_module: 'virman',
    source_ref: ref,
    lines,
  });
  if (!posted.success) {
    throw new Error(posted.error || `GL virman yazılamadı: ${ref}`);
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
        SELECT s.id::text AS id, s.fiche_no, s.date::text AS date, s.net_amount, s.total_cost,
               s.payment_method, s.fiche_type, s.trcode, s.customer_name, s.is_cancelled, s.status,
               EXISTS (
                 SELECT 1 FROM suppliers sp WHERE sp.id = s.customer_id
               ) AS is_supplier
          FROM sales s
         WHERE COALESCE(s.is_cancelled, false) = false
           AND LOWER(TRIM(COALESCE(s.status, 'approved'))) NOT IN (
             'iptal', 'silindi', 'cancelled', 'canceled', 'deleted', 'void'
           )
         ORDER BY s.date ASC NULLS LAST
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
          is_supplier: Boolean(row.is_supplier),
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
        SELECT cl.fiche_no, cl.date::text AS date, cl.amount, cl.transaction_type, cl.definition,
               cl.payment_method, cl.currency_code, cl.exchange_rate, cl.f_amount, cl.sign,
               r.name AS register_name, r.code AS register_code,
               CASE
                 WHEN c.id IS NOT NULL THEN 'customer'
                 WHEN s.id IS NOT NULL THEN 'supplier'
                 ELSE NULL
               END AS party_kind
          FROM cash_lines cl
          LEFT JOIN cash_registers r ON r.id = cl.register_id
          LEFT JOIN customers c ON c.id = COALESCE(cl.customer_id, cl.party_id)
          LEFT JOIN suppliers s ON s.id = COALESCE(cl.customer_id, cl.party_id)
         WHERE cl.transaction_type IN (
           'CH_TAHSILAT', 'CH_ODEME', 'GIDER_PUSULASI', 'MAAS_ODEME',
           'KASA_GIRIS', 'KASA_CIKIS', 'VIRMAN',
           'ORTAK_SERMAYE_ODEME', 'ORTAK_SERMAYE_CIKIS', 'ORTAK_SERMAYE_TAHSILAT'
         )
         ORDER BY cl.date ASC NULLS LAST
        `
      );
      const virmanOut = new Map<string, CashLineGlInput>();
      const virmanIn = new Map<string, CashLineGlInput>();
      for (const row of cashRows ?? []) {
        const mapped: CashLineGlInput = {
          fiche_no: String(row.fiche_no || ''),
          date: row.date != null ? String(row.date) : undefined,
          amount: num(row.amount),
          transaction_type: String(row.transaction_type || ''),
          definition: row.definition != null ? String(row.definition) : undefined,
          payment_method: row.payment_method != null ? String(row.payment_method) : undefined,
          currency_code: row.currency_code != null ? String(row.currency_code) : undefined,
          exchange_rate: num(row.exchange_rate),
          f_amount: num(row.f_amount),
          sign: num(row.sign),
          register_name: row.register_name != null ? String(row.register_name) : undefined,
          register_code: row.register_code != null ? String(row.register_code) : undefined,
          party_kind:
            row.party_kind === 'customer' || row.party_kind === 'supplier'
              ? row.party_kind
              : null,
        };
        try {
          if (mapped.transaction_type.toUpperCase() === 'VIRMAN') {
            const base = mapped.fiche_no.replace(/-VRM$/i, '');
            if (mapped.fiche_no.toUpperCase().endsWith('-VRM') || num(mapped.sign) > 0) {
              virmanIn.set(base, mapped);
            } else {
              virmanOut.set(base, mapped);
            }
            continue;
          }
          await postCashLineGl(mapped);
        } catch (rowErr: any) {
          console.warn('[glOperational] kasa satırı:', rowErr?.message || String(rowErr));
        }
      }
      for (const [base, outLine] of virmanOut) {
        const inLine = virmanIn.get(base);
        if (!inLine) continue;
        try {
          await postVirmanPair(outLine, inLine);
        } catch (rowErr: any) {
          console.warn('[glOperational] virman:', rowErr?.message || String(rowErr));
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
