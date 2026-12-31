/**
 * Hesap planı kontrol hesaplarını mevcut operasyon bakiyelerine bağlar.
 *
 * Müşteri, tedarikçi, kasa kartı, stok ve fatura satırları değişmez.
 * Yalnızca GL yevmiyesindeki bağ fişleri güncellenir; CoA ve mali tablolar
 * listedeki cari, kasa ve stok rakamlarını okur.
 */

import { ERP_SETTINGS, PostgresConnection } from './postgres';
import { sqlCustomerAccountBalancesCte, sqlResolvedCustomerBalanceExpr, sqlSupplierAccountBalancesCte } from './api/accountBalance';
import { roundMoney } from './glFirmAmount';

const conn = () => PostgresConnection.getInstance();

const RECON_MODULE = 'control_reconcile';

type Target = {
  code: string;
  name: string;
  /** Borç bakiyesi pozitif (100/120/153). Alacak hesapta hedef net = −bakiye. */
  debitPositive: boolean;
  amount: number;
};

function firmNr(): string {
  return String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
}

function periodNr(): string {
  return String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0');
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? n : 0;
}

async function loadFirmFx(): Promise<{ firmCurrency: string; iqdPerFirm: number }> {
  let firmCurrency = 'USD';
  let iqdPerFirm = 0;
  try {
    const { rows } = await conn().query<{ ana_para_birimi: string }>(
      `SELECT ana_para_birimi FROM firms WHERE firm_nr = $1 LIMIT 1`,
      [firmNr()],
    );
    const cur = String(rows?.[0]?.ana_para_birimi || '').trim().toUpperCase();
    if (cur) firmCurrency = cur;
  } catch {
    /* varsayılan */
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
  return { firmCurrency, iqdPerFirm };
}

function registerSpotUsd(balance: number, currency: string, firmCurrency: string, iqdPerFirm: number): number {
  const cur = String(currency || firmCurrency).trim().toUpperCase() || firmCurrency;
  if (cur === firmCurrency) return roundMoney(balance);
  if (cur === 'IQD' && firmCurrency === 'USD' && iqdPerFirm > 20) return roundMoney(balance / iqdPerFirm);
  if (cur === 'USD' && firmCurrency === 'IQD' && iqdPerFirm > 20) return roundMoney(balance * iqdPerFirm);
  return roundMoney(balance);
}

function moneyCode(name: string, code: string): '100' | '102' | '108' {
  const blob = `${name || ''} ${code || ''}`.toLowerCase();
  if (blob.includes('qi') || blob.includes('kart') || blob.includes('card') || blob.includes('بطاقة')) return '108';
  if (blob.includes('fib') || blob.includes('bank') || blob.includes('havale') || blob.includes('eft')) return '102';
  return '100';
}

async function loadTargets(): Promise<Target[]> {
  const firm = firmNr();
  const fx = await loadFirmFx();
  const custTable = `rex_${firm}_customers`;

  const { rows: arRows } = await conn().query<{ total: number }>(
    `
    WITH ${sqlCustomerAccountBalancesCte(custTable, '$1::text')}
    SELECT COALESCE(SUM(${sqlResolvedCustomerBalanceExpr('c')}), 0) AS total
      FROM customers c
      LEFT JOIN account_balances b ON c.id = b.id
     WHERE COALESCE(c.is_active, true) = true
    `,
    [firm],
  );

  const { rows: apRows } = await conn().query<{ total: number }>(
    `
    WITH ${sqlSupplierAccountBalancesCte(`rex_${firm}_suppliers`)}
    SELECT COALESCE(SUM(COALESCE(b.calculated_balance, 0)), 0) AS total
      FROM suppliers s
      LEFT JOIN supplier_balances b ON b.id = s.id
    `,
  );

  const { rows: cashRows } = await conn().query<{ code: string; name: string; currency_code: string; balance: number }>(
    `SELECT code, name, currency_code, balance FROM cash_registers`,
  );
  const cashByGl = { '100': 0, '102': 0, '108': 0 };
  for (const row of cashRows ?? []) {
    const gl = moneyCode(String(row.name || ''), String(row.code || ''));
    cashByGl[gl] += registerSpotUsd(num(row.balance), String(row.currency_code || ''), fx.firmCurrency, fx.iqdPerFirm);
  }

  const { rows: invRows } = await conn().query<{ total: number }>(
    `
    SELECT COALESCE(SUM(
      COALESCE(stock, 0) * COALESCE(NULLIF(cost, 0), NULLIF(purchase_price, 0), 0)
    ), 0) AS total
      FROM products
    `,
  );

  const { rows: salesRows } = await conn().query<{ sales: number; returns: number }>(
    `
    SELECT
      COALESCE(SUM(CASE WHEN fiche_type = 'sales_invoice' THEN net_amount ELSE 0 END), 0) AS sales,
      COALESCE(SUM(CASE WHEN fiche_type = 'return_invoice' THEN net_amount ELSE 0 END), 0) AS returns
      FROM sales
     WHERE COALESCE(is_cancelled, false) = false
    `,
  );

  return [
    { code: '100', name: 'KASA', debitPositive: true, amount: roundMoney(cashByGl['100']) },
    { code: '102', name: 'BANKALAR', debitPositive: true, amount: roundMoney(cashByGl['102']) },
    { code: '108', name: 'KREDİ KARTI ALACAKLARI', debitPositive: true, amount: roundMoney(cashByGl['108']) },
    { code: '120', name: 'ALICILAR (MÜŞTERİLER)', debitPositive: true, amount: roundMoney(num(arRows?.[0]?.total)) },
    { code: '153', name: 'TİCARİ MALLAR', debitPositive: true, amount: roundMoney(num(invRows?.[0]?.total)) },
    { code: '320', name: 'SATICILAR', debitPositive: false, amount: roundMoney(num(apRows?.[0]?.total)) },
    { code: '600', name: 'YURTİÇİ SATIŞLAR', debitPositive: false, amount: roundMoney(num(salesRows?.[0]?.sales)) },
    { code: '611', name: 'SATIŞ İADELERİ (-)', debitPositive: true, amount: roundMoney(num(salesRows?.[0]?.returns)) },
  ];
}

async function accountNet(code: string): Promise<number> {
  const { rows } = await conn().query<{ net: number }>(
    `
    SELECT COALESCE(SUM(l.debit - l.credit), 0) AS net
      FROM gl_journal_lines l
      INNER JOIN gl_journal_headers h ON h.id = l.header_id
     WHERE COALESCE(h.status, 'posted') = 'posted'
       AND l.account_code = $1
    `,
    [code],
  );
  return roundMoney(num(rows?.[0]?.net));
}

async function findReconHeader(code: string): Promise<string | null> {
  const { rows } = await conn().query<{ id: string }>(
    `
    SELECT id
      FROM gl_journal_headers
     WHERE source_module = $1
       AND description LIKE $2
     LIMIT 1
    `,
    [RECON_MODULE, `%Ref: RECON:${code}`],
  );
  return rows?.[0]?.id ?? null;
}

async function upsertReconcile(target: Target, delta: number): Promise<void> {
  const abs = roundMoney(Math.abs(delta));
  const existing = await findReconHeader(target.code);
  if (abs < 0.005) {
    if (existing) {
      await conn().query(`DELETE FROM gl_journal_lines WHERE header_id = $1::uuid`, [existing]);
      await conn().query(`DELETE FROM gl_journal_headers WHERE id = $1::uuid`, [existing]);
    }
    return;
  }

  const controlDebit = delta > 0 ? abs : 0;
  const controlCredit = delta < 0 ? abs : 0;
  const equityDebit = controlCredit;
  const equityCredit = controlDebit;
  const today = new Date().toISOString().slice(0, 10);
  const desc = `Operasyon bakiyesi bağ — ${target.code} — Ref: RECON:${target.code}`;

  let headerId = existing;
  if (!headerId) {
    const { rows } = await conn().query<{ id: string }>(
      `
      INSERT INTO gl_journal_headers (
        firm_nr, period_nr, fiche_no, fiche_date, fiche_type, description,
        total_debit, total_credit, is_balanced, status, source_module, created_by
      ) VALUES (
        $1, $2, $3, $4::date, 'mahsup', $5,
        $6, $7, true, 'posted', $8, 'system'
      )
      RETURNING id
      `,
      [
        firmNr(),
        periodNr(),
        `GLRC${target.code}`,
        today,
        desc,
        abs,
        abs,
        RECON_MODULE,
      ],
    );
    headerId = rows?.[0]?.id ?? null;
  } else {
    await conn().query(
      `
      UPDATE gl_journal_headers
         SET fiche_date = $2::date,
             description = $3,
             total_debit = $4,
             total_credit = $4,
             updated_at = NOW()
       WHERE id = $1::uuid
      `,
      [headerId, today, desc, abs],
    );
    await conn().query(`DELETE FROM gl_journal_lines WHERE header_id = $1::uuid`, [headerId]);
  }
  if (!headerId) return;

  await conn().query(
    `
    INSERT INTO gl_journal_lines (header_id, line_no, account_code, account_name, debit, credit, description)
    VALUES
      ($1::uuid, 1, $2, $3, $4, $5, $6),
      ($1::uuid, 2, '500', 'SERMAYE', $7, $8, $6)
    `,
    [headerId, target.code, target.name, controlDebit, controlCredit, desc, equityDebit, equityCredit],
  );
}

/**
 * Kontrol hesap netini operasyon hedefine çeker.
 * delta = hedef net − mevcut net; hedef net borç hesapta +tutar, alacak hesapta −tutar.
 */
export async function reconcileOperationalControlAccounts(): Promise<void> {
  const targets = await loadTargets();
  for (const target of targets) {
    const current = await accountNet(target.code);
    const desired = target.debitPositive ? target.amount : -target.amount;
    const delta = roundMoney(desired - current);
    await upsertReconcile(target, delta);
  }
}
