/**
 * Müşteri detay bakiyesi — `fetchCurrentAccounts` overlay ile aynı defter sayısı.
 *
 * Overlay kaynağı `supplierAPI.getAll` (cari liste):
 * - SQL: `sqlResolvedCustomerBalanceExpr` + `sqlCustomerAccountBalancesCte`
 * - REST: `computeCustomerBalanceFromLedger` (satış + kasa CH_*)
 *
 * `getCustomerOutstandingBalance` / `customerAPI.getById` kart snapshot'ı döner;
 * overlay sayısı değildir. Bu yardımcı tek müşteri için overlay formülünü korur.
 */

import { postgres, ERP_SETTINGS } from '../services/postgres';
import { shouldUseTenantPostgrestApi } from '../config/postgrest.config';
import {
    firmCustomersTable,
    sqlCustomerAccountBalancesCte,
    sqlResolvedCustomerBalanceExpr,
    computeCustomerBalanceFromLedger,
    normalizeFirmTableNr,
    type LedgerSaleRow,
    type LedgerCashRow,
} from '../services/api/accountBalance';

export function overlayBeautyCustomerDetailBalance(
    snapshot: number | string | null | undefined,
    ledgerBalance: number | null,
): number {
    if (ledgerBalance != null && Number.isFinite(ledgerBalance)) {
        return ledgerBalance;
    }
    const raw = Number(snapshot ?? 0);
    return Number.isFinite(raw) ? raw : 0;
}

function parseLedgerBalance(raw: unknown): number {
    const n = parseFloat(String(raw ?? 0));
    return Number.isFinite(n) ? n : 0;
}

function escapePostgrestValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Açılan müşteri için cari liste overlay bakiyesi.
 * Başarısız olursa `null` — çağıran snapshot'a düşer.
 */
export async function resolveBeautyCustomerDetailLedgerBalance(
    customerId: string,
    customerName?: string | null,
): Promise<number | null> {
    const id = String(customerId ?? '').trim();
    if (!id) return null;

    try {
        const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
        const custTable = firmCustomersTable(firmNr);

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('../services/api/postgrestClient');
            const pn = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');
            const salesPath = `/rex_${firmNr}_${pn}_sales`;
            const cashPath = `/rex_${firmNr}_${pn}_cash_lines`;

            let restFailed = false;
            const safeGet = async (path: string, query: Record<string, string>) => {
                try {
                    const rows = await postgrest.get<any[]>(path, query, { schema: 'public' });
                    return Array.isArray(rows) ? rows : [];
                } catch {
                    restFailed = true;
                    return [] as any[];
                }
            };

            const cardRows = await safeGet(`/${custTable}`, {
                select: 'id,name',
                id: `eq.${id}`,
                limit: '1',
            });
            const name = String(customerName ?? cardRows[0]?.name ?? '').trim();

            const saleSelect =
                'id,customer_id,customer_name,net_amount,fiche_type,is_cancelled,payment_method';
            const salesById = await safeGet(salesPath, {
                select: saleSelect,
                customer_id: `eq.${id}`,
                is_cancelled: 'eq.false',
                order: 'created_at.asc,id.asc',
                limit: '50000',
            });

            let salesByName: any[] = [];
            if (name) {
                salesByName = await safeGet(salesPath, {
                    select: saleSelect,
                    customer_name: `ilike.*${escapePostgrestValue(name)}*`,
                    is_cancelled: 'eq.false',
                    order: 'created_at.asc,id.asc',
                    limit: '5000',
                });
            }

            const saleKey = (row: any) =>
                String(row?.id ?? `${row?.customer_id ?? ''}|${row?.customer_name ?? ''}|${row?.net_amount ?? ''}|${row?.fiche_type ?? ''}`);
            const salesMap = new Map<string, LedgerSaleRow>();
            for (const row of [...salesById, ...salesByName]) {
                salesMap.set(saleKey(row), row as LedgerSaleRow);
            }

            const cashRows = await safeGet(cashPath, {
                select: 'customer_id,party_id,amount,f_amount,exchange_rate,transaction_type',
                or: `(customer_id.eq.${id},party_id.eq.${id})`,
                transaction_type: 'in.(CH_ODEME,CH_TAHSILAT)',
                order: 'created_at.asc,id.asc',
                limit: '50000',
            });

            if (restFailed) return null;
            return computeCustomerBalanceFromLedger(
                id,
                name,
                Array.from(salesMap.values()),
                cashRows as LedgerCashRow[],
            );
        }

        const sql = `
            WITH ${sqlCustomerAccountBalancesCte(custTable, '$1::text')}
            SELECT ${sqlResolvedCustomerBalanceExpr('c')} as balance
            FROM ${custTable} c
            LEFT JOIN account_balances b ON c.id = b.id
            WHERE c.id = $2
            LIMIT 1`;
        const { rows } = await postgres.query(sql, [firmNr, id], {
            firmNr,
            periodNr: ERP_SETTINGS.periodNr,
        });
        if (!rows?.[0]) return null;
        return parseLedgerBalance(rows[0].balance);
    } catch {
        return null;
    }
}
