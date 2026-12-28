/**
 * Cari bakiye tutarlılığı: iptal faturaları ekstreden düşer, saklanan balance ledger ile hizalanır.
 */
import { postgres, ERP_SETTINGS, DB_SETTINGS } from '../postgres';
import {
  firmCustomersTable,
  firmSuppliersTable,
  sqlCustomerAccountBalancesCte,
  sqlSupplierAccountBalancesCte,
  normalizeFirmTableNr,
  computeCustomerBalanceFromLedger,
  computeSupplierBalanceFromLedger,
} from './accountBalance';

function uniqueFicheNos(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const fiche = String(value ?? '').trim();
    if (!fiche || seen.has(fiche)) continue;
    seen.add(fiche);
    out.push(fiche);
  }
  return out;
}

/**
 * Verilen satış fişlerine bağlı kasa satırlarını (tam fiş + `FİŞ-%` sonek) siler
 * ve kasa kart bakiyesini geri alır.
 */
export async function purgeCashLinesForSaleFiches(
  ficheNos: Array<string | null | undefined>,
  firmNr = String(ERP_SETTINGS.firmNr ?? '001'),
  periodNr = String(ERP_SETTINGS.periodNr ?? '01'),
): Promise<void> {
  const fiches = uniqueFicheNos(ficheNos);
  if (!fiches.length) return;
  const queryOpts = { firmNr, periodNr };

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./postgrestClient');
      const fn = String(firmNr).padStart(3, '0').slice(0, 10);
      const pn = String(periodNr).padStart(2, '0').slice(0, 10);
      const cashPath = `/rex_${fn}_${pn}_cash_lines`;
      const regPath = `/rex_${fn}_cash_registers`;
      for (const fiche of fiches) {
        const exact = await postgrest.get<any[]>(
          cashPath,
          { select: 'id,register_id,amount,sign', fiche_no: `eq.${fiche}`, limit: 200 },
          { schema: 'public' },
        );
        const prefixed = await postgrest.get<any[]>(
          cashPath,
          { select: 'id,register_id,amount,sign', fiche_no: `like.${fiche}-*`, limit: 200 },
          { schema: 'public' },
        );
        const byId = new Map<string, any>();
        for (const row of [...(Array.isArray(exact) ? exact : []), ...(Array.isArray(prefixed) ? prefixed : [])]) {
          if (row?.id) byId.set(String(row.id), row);
        }
        for (const line of byId.values()) {
          const regId = line.register_id;
          const amt = parseFloat(String(line.amount ?? 0)) || 0;
          const sgn = parseInt(String(line.sign ?? 1), 10) || 1;
          const delta = amt * sgn;
          if (regId && delta !== 0) {
            try {
              const cur = await postgrest.get<any[]>(
                regPath,
                { select: 'balance', id: `eq.${regId}`, limit: 1 },
                { schema: 'public' },
              );
              const b = Number(Array.isArray(cur) ? cur[0]?.balance : 0) || 0;
              await postgrest.patch(
                `${regPath}?id=eq.${encodeURIComponent(String(regId))}`,
                { balance: b - delta },
                { schema: 'public', prefer: 'return=minimal' },
              );
            } catch {
              /* */
            }
          }
          try {
            await postgrest.delete(
              `${cashPath}?id=eq.${encodeURIComponent(String(line.id))}`,
              { schema: 'public', prefer: 'return=minimal' },
            );
          } catch {
            /* */
          }
        }
      }
    } catch (e) {
      console.warn('[repairCariLedger] purge fiche cash (rest):', e);
    }
    return;
  }

  try {
    await postgres.query(
      `UPDATE cash_registers cr
       SET balance = COALESCE(cr.balance, 0)::numeric - sub.delta
       FROM (
         SELECT cl.register_id,
                SUM(COALESCE(cl.amount, 0)::numeric * COALESCE(cl.sign, 1)::numeric) AS delta
         FROM cash_lines cl
         WHERE cl.register_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM unnest($1::text[]) AS f(fiche_no)
             WHERE TRIM(f.fiche_no) <> ''
               AND (
                 cl.fiche_no::text = f.fiche_no
                 OR cl.fiche_no::text LIKE (f.fiche_no || '-%')
               )
           )
         GROUP BY cl.register_id
       ) sub
       WHERE cr.id = sub.register_id`,
      [fiches],
      queryOpts,
    );
    await postgres.query(
      `DELETE FROM cash_lines cl
       WHERE EXISTS (
         SELECT 1
         FROM unnest($1::text[]) AS f(fiche_no)
         WHERE TRIM(f.fiche_no) <> ''
           AND (
             cl.fiche_no::text = f.fiche_no
             OR cl.fiche_no::text LIKE (f.fiche_no || '-%')
           )
       )`,
      [fiches],
      queryOpts,
    );
  } catch (e) {
    console.warn('[repairCariLedger] purge fiche cash:', e);
  }
}

/**
 * İptal edilmiş güzellik ana satışlarını ERP fişinde de iptal sayar.
 * Peşinat (`is_deposit`) avans olarak kasada kaldığı için bu eşlemeye girmez.
 */
async function syncCancelledBeautyMainSalesToErp(firmNr: string, periodNr: string): Promise<void> {
  const fn = String(firmNr).padStart(3, '0').slice(0, 10);
  const pn = String(periodNr).padStart(2, '0').slice(0, 10);
  const beautyTable = postgres.getMovementTableName('beauty_sales', 'beauty');

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./postgrestClient');
      const beautyPath = `/rex_${fn}_${pn}_beauty_sales`;
      const salesPath = `/rex_${fn}_${pn}_sales`;
      const cancelled = await postgrest.get<Array<{ invoice_number?: string; is_deposit?: boolean }>>(
        beautyPath,
        {
          select: 'invoice_number,is_deposit,payment_status',
          payment_status: 'in.(cancelled,canceled,void)',
          limit: 5000,
        },
        { schema: 'beauty' },
      );
      const fiches = uniqueFicheNos(
        (Array.isArray(cancelled) ? cancelled : [])
          .filter((row) => row?.is_deposit !== true)
          .map((row) => row.invoice_number),
      );
      for (const fiche of fiches) {
        try {
          const sales = await postgrest.get<Array<{ id?: string }>>(
            salesPath,
            { select: 'id', fiche_no: `eq.${fiche}`, is_cancelled: 'eq.false', limit: 20 },
            { schema: 'public' },
          );
          for (const sale of Array.isArray(sales) ? sales : []) {
            if (!sale?.id) continue;
            await postgrest.patch(
              `${salesPath}?id=eq.${encodeURIComponent(String(sale.id))}`,
              { is_cancelled: true },
              { schema: 'public', prefer: 'return=minimal' },
            );
          }
        } catch (e) {
          console.warn('[repairCariLedger] beauty iptal ERP eşleme:', fiche, e);
        }
      }
    } catch (e) {
      console.warn('[repairCariLedger] beauty iptal ERP eşleme (rest):', e);
    }
    return;
  }

  try {
    await postgres.query(
      `UPDATE sales s
       SET is_cancelled = true
       WHERE COALESCE(s.is_cancelled, false) = false
         AND TRIM(COALESCE(s.fiche_no, '')) <> ''
         AND EXISTS (
           SELECT 1
           FROM ${beautyTable} b
           WHERE TRIM(COALESCE(b.invoice_number, '')) = TRIM(s.fiche_no)
             AND LOWER(TRIM(COALESCE(b.payment_status, ''))) IN ('cancelled', 'canceled', 'void')
             AND COALESCE(b.is_deposit, false) = false
         )`,
      [],
      { firmNr, periodNr },
    );
  } catch (e) {
    console.warn('[repairCariLedger] beauty iptal ERP eşleme:', e);
  }
}

/**
 * Soft-delete satışlara bağlı kasa satırlarını (tam fiş + `FİŞ-%` sonek) siler;
 * kasa defteri bakiyesini geri alır. Orphan CH_TAHSILAT/CH_ODEME ekstre şişmesini önler.
 */
async function purgeCashLinesLinkedToCancelledSales(firmNr: string, periodNr: string): Promise<void> {
  const queryOpts = { firmNr, periodNr };

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./postgrestClient');
      const fn = String(firmNr).padStart(3, '0').slice(0, 10);
      const pn = String(periodNr).padStart(2, '0').slice(0, 10);
      const salesPath = `/rex_${fn}_${pn}_sales`;
      const cancelled = await postgrest.get<{ fiche_no?: string }[]>(
        salesPath,
        {
          select: 'fiche_no',
          is_cancelled: 'eq.true',
          limit: 5000,
        },
        { schema: 'public' },
      );
      await purgeCashLinesForSaleFiches(
        (Array.isArray(cancelled) ? cancelled : []).map((r) => r.fiche_no),
        firmNr,
        periodNr,
      );
    } catch (e) {
      console.warn('[repairCariLedger] purge cancelled cash (rest):', e);
    }
    return;
  }

  try {
    const { rows } = await postgres.query<{ fiche_no?: string }>(
      `SELECT DISTINCT TRIM(fiche_no) AS fiche_no
       FROM sales
       WHERE COALESCE(is_cancelled, false) = true
         AND TRIM(COALESCE(fiche_no, '')) <> ''`,
      [],
      queryOpts,
    );
    await purgeCashLinesForSaleFiches(
      (rows || []).map((r) => r.fiche_no),
      firmNr,
      periodNr,
    );
  } catch (e) {
    console.warn('[repairCariLedger] purge cancelled cash:', e);
  }
}

async function repairCariBalancesRestApi(firmNr: string): Promise<void> {
  const { postgrest } = await import('./postgrestClient');
  const pn = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');
  await purgeCashLinesLinkedToCancelledSales(firmNr, pn);
  const custTable = firmCustomersTable(firmNr);
  const suppTable = firmSuppliersTable(firmNr);
  const salesPath = `/rex_${firmNr}_${pn}_sales`;
  const cashPath = `/rex_${firmNr}_${pn}_cash_lines`;

  const safeGet = async (path: string, query: Record<string, string>) => {
    try {
      const rows = await postgrest.get<any[]>(path, query, { schema: 'public' });
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [] as any[];
    }
  };

  const [customers, suppliers, salesRows, cashRows] = await Promise.all([
    safeGet(`/${custTable}`, { select: 'id,name,balance', firm_nr: `eq.${firmNr}`, is_active: 'eq.true', limit: '5000' }),
    safeGet(`/${suppTable}`, { select: 'id,name,balance', is_active: 'eq.true', limit: '5000' }),
    safeGet(salesPath, {
      select: 'customer_id,customer_name,net_amount,fiche_type,is_cancelled,payment_method',
      is_cancelled: 'eq.false',
      limit: '200000',
    }),
    safeGet(cashPath, {
      select: 'customer_id,amount,transaction_type',
      transaction_type: 'in.(CH_ODEME,CH_TAHSILAT)',
      limit: '200000',
    }),
  ]);

  for (const row of customers) {
    const id = String(row.id || '');
    if (!id) continue;
    const ledger = computeCustomerBalanceFromLedger(
      id,
      String(row.name || ''),
      salesRows,
      cashRows,
      parseFloat(String(row.balance ?? 0)) || 0,
    );
    const stored = parseFloat(String(row.balance ?? 0)) || 0;
    if (Math.abs(stored - ledger) < 0.0001) continue;
    await postgrest.patch(
      `/${custTable}?id=eq.${encodeURIComponent(id)}&firm_nr=eq.${encodeURIComponent(firmNr)}`,
      { balance: ledger },
      { schema: 'public', prefer: 'return=minimal' },
    ).catch((err) => console.warn('[repairCariLedger] customer balance patch:', id, err));
  }

  for (const row of suppliers) {
    const id = String(row.id || '');
    if (!id) continue;
    const ledger = computeSupplierBalanceFromLedger(id, String(row.name || ''), salesRows, cashRows, 0);
    const stored = parseFloat(String(row.balance ?? 0)) || 0;
    if (Math.abs(stored - ledger) < 0.0001) continue;
    await postgrest.patch(
      `/${suppTable}?id=eq.${encodeURIComponent(id)}`,
      { balance: ledger },
      { schema: 'public', prefer: 'return=minimal' },
    ).catch((err) => console.warn('[repairCariLedger] supplier balance patch:', id, err));
  }
}

export async function repairCariLedgerConsistency(): Promise<void> {
  const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    await syncCancelledBeautyMainSalesToErp(firmNr, String(ERP_SETTINGS.periodNr ?? '01'));
    await repairCariBalancesRestApi(firmNr).catch((err) => {
      console.warn('[repairCariLedger] rest_api cari repair:', err);
    });
    return;
  }

  const custTable = firmCustomersTable(firmNr);
  const suppTable = firmSuppliersTable(firmNr);
  const queryOpts = { firmNr, periodNr: ERP_SETTINGS.periodNr };

  await postgres.query(
    `UPDATE sales
     SET is_cancelled = true
     WHERE COALESCE(is_cancelled, false) = false
       AND LOWER(TRIM(COALESCE(status, ''))) IN ('iptal', 'cancelled', 'canceled', 'deleted', 'silindi')`,
    [],
    queryOpts,
  );

  await syncCancelledBeautyMainSalesToErp(firmNr, String(ERP_SETTINGS.periodNr ?? '01'));
  await purgeCashLinesLinkedToCancelledSales(firmNr, String(ERP_SETTINGS.periodNr ?? '01'));

  await postgres.query(
    `WITH ${sqlCustomerAccountBalancesCte(custTable, '$1::text')}
     UPDATE ${custTable} c
     SET balance = CASE
       WHEN EXISTS (
         SELECT 1 FROM account_balances b
         WHERE b.id = c.id AND COALESCE(b.txn_count, 0) > 0
       )
       THEN (
         SELECT COALESCE(b.calculated_balance, 0) FROM account_balances b WHERE b.id = c.id
       )
       ELSE 0
     END
     WHERE c.firm_nr = $1::text`,
    [firmNr],
    queryOpts,
  );

  await postgres.query(
    `WITH ${sqlSupplierAccountBalancesCte(suppTable)}
     UPDATE ${suppTable} s
     SET balance = COALESCE(
       (SELECT b.calculated_balance FROM supplier_balances b WHERE b.id = s.id),
       0
     )`,
    [],
    queryOpts,
  );
}
