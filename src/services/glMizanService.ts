/**
 * RetailEX — GL mizan + hesap planı (PostgreSQL)
 *
 * Tablolar (postgres rewriter):
 *   Kart:    gl_accounts           → rex_{firm}_gl_accounts
 *   Hareket: gl_journal_headers    → rex_{firm}_{period}_gl_journal_headers
 *            gl_journal_lines      → rex_{firm}_{period}_gl_journal_lines
 *
 * Tek aggregate SQL — hesap başına N+1 yok.
 */

import { PostgresConnection, ERP_SETTINGS } from './postgres';
import { ensureGlPeriodTables } from './glJournalService';
import { syncOperationalGlToJournals } from './glOperationalPost';
import { reconcileOperationalControlAccounts } from './glControlReconcile';
import { ensureGlSchema } from './ensureGlSchema';
import { translateGlAccountName } from './glAccountI18n';

export type GlAccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';
export type GlBalanceType = 'debit' | 'credit';

export interface GlAccount {
  id: string;
  firm_nr: string;
  code: string;
  name: string;
  parent_code: string | null;
  account_type: GlAccountType;
  level: number;
  balance_type: GlBalanceType;
  is_detail: boolean;
  is_active: boolean;
}

export interface GlMizanRow {
  account_code: string;
  account_name: string;
  account_type: GlAccountType;
  level: number;
  balance_type: GlBalanceType;
  debit_total: number;
  credit_total: number;
  net_balance: number;
}

export interface GlMizanSummary {
  toplam_borc: number;
  toplam_alacak: number;
  fark: number;
  dengeli: boolean;
  hesap_sayisi: number;
}

export interface GlMizanParams {
  baslangic_tarihi?: string;
  bitis_tarihi?: string;
  hesap_kodu_filtre?: string;
  max_level?: number;
  /** true ise hareketi olmayan hesaplar da gelir (sadece plan görünümü) */
  include_zero?: boolean;
}

const conn = () => PostgresConnection.getInstance();

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Hesap planı listesi (düz). Ağaç UI tarafında kurulur.
 */
export async function listGlAccounts(opts?: {
  activeOnly?: boolean;
}): Promise<GlAccount[]> {
  const activeOnly = opts?.activeOnly !== false;
  const sql = `
    SELECT id, firm_nr, code, name, parent_code, account_type, level,
           balance_type, is_detail, is_active
      FROM gl_accounts
     WHERE ($1::boolean = false OR is_active = true)
     ORDER BY code ASC
  `;
  const { rows } = await conn().query<GlAccount>(sql, [activeOnly]);
  return (rows ?? []).map((row) => ({
    ...row,
    name: translateGlAccountName(row.code, row.name),
  }));
}

/**
 * TDHP seed yoksa / tablo boşsa çağrılabilir (idempotent RPC).
 * Fonksiyon yoksa istemci şemayı kurar.
 */
export async function ensureGlChartSeeded(): Promise<void> {
  const firm = String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
  try {
    await ensureGlSchema({ firmNr: firm });
  } catch (err: any) {
    console.warn('[glMizan] GL şema:', err?.message || String(err));
  }
}

/**
 * Mizan: hesap planı LEFT JOIN dönem yevmiye satırları (tek SQL).
 */
export async function getTrialBalance(
  params: GlMizanParams = {}
): Promise<{ rows: GlMizanRow[]; summary: GlMizanSummary }> {
  await ensureGlChartSeeded();
  await ensureGlPeriodTables();
  await syncOperationalGlToJournals();
  if (!params.baslangic_tarihi && !params.bitis_tarihi) {
    try {
      await reconcileOperationalControlAccounts();
    } catch (err: any) {
      console.warn('[glMizan] kontrol bakiye bağ:', err?.message || String(err));
    }
  }

  const includeZero = params.include_zero === true;
  const codeFilter = params.hesap_kodu_filtre?.trim() || null;
  const maxLevel = params.max_level ?? null;
  const dateFrom = params.baslangic_tarihi || null;
  const dateTo = params.bitis_tarihi || null;

  const sql = `
    SELECT
      a.code AS account_code,
      a.name AS account_name,
      a.account_type,
      a.level,
      a.balance_type,
      COALESCE(m.debit_total, 0) AS debit_total,
      COALESCE(m.credit_total, 0) AS credit_total,
      COALESCE(m.debit_total, 0) - COALESCE(m.credit_total, 0) AS net_balance
    FROM gl_accounts a
    LEFT JOIN (
      SELECT
        l.account_code,
        SUM(l.debit)  AS debit_total,
        SUM(l.credit) AS credit_total
      FROM gl_journal_lines l
      INNER JOIN gl_journal_headers h ON h.id = l.header_id
      WHERE COALESCE(h.status, 'posted') = 'posted'
        AND ($1::date IS NULL OR h.fiche_date >= $1::date)
        AND ($2::date IS NULL OR h.fiche_date <= $2::date)
      GROUP BY l.account_code
    ) m ON m.account_code = a.code
    WHERE a.is_active = true
      AND ($3::text IS NULL OR a.code LIKE $3 || '%')
      AND ($4::int IS NULL OR a.level <= $4)
      AND (
        $5::boolean = true
        OR COALESCE(m.debit_total, 0) <> 0
        OR COALESCE(m.credit_total, 0) <> 0
      )
    ORDER BY a.code ASC
  `;

  const { rows: raw } = await conn().query<Record<string, unknown>>(sql, [
    dateFrom,
    dateTo,
    codeFilter,
    maxLevel,
    includeZero,
  ]);

  const rows: GlMizanRow[] = (raw ?? []).map((r) => ({
    account_code: String(r.account_code ?? ''),
    account_name: translateGlAccountName(String(r.account_code ?? ''), String(r.account_name ?? '')),
    account_type: (r.account_type as GlAccountType) || 'asset',
    level: num(r.level),
    balance_type: (r.balance_type as GlBalanceType) || 'debit',
    debit_total: num(r.debit_total),
    credit_total: num(r.credit_total),
    net_balance: num(r.net_balance),
  }));

  const toplam_borc = rows.reduce((s, r) => s + r.debit_total, 0);
  const toplam_alacak = rows.reduce((s, r) => s + r.credit_total, 0);
  const fark = Math.abs(toplam_borc - toplam_alacak);

  return {
    rows,
    summary: {
      toplam_borc,
      toplam_alacak,
      fark,
      dengeli: fark < 0.005,
      hesap_sayisi: rows.length,
    },
  };
}

/**
 * Alt hesap ekle (statutory UI).
 */
export async function createGlAccount(input: {
  code: string;
  name: string;
  parent_code?: string | null;
  account_type: GlAccountType;
  level: number;
  balance_type: GlBalanceType;
  is_detail?: boolean;
}): Promise<void> {
  const firm = String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
  await conn().query(
    `
    INSERT INTO gl_accounts
      (firm_nr, code, name, parent_code, account_type, level, balance_type, is_detail, is_active)
    VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8, true)
    ON CONFLICT (firm_nr, code) DO UPDATE SET
      name = EXCLUDED.name,
      parent_code = EXCLUDED.parent_code,
      account_type = EXCLUDED.account_type,
      level = EXCLUDED.level,
      balance_type = EXCLUDED.balance_type,
      is_detail = EXCLUDED.is_detail,
      updated_at = CURRENT_TIMESTAMP
    `,
    [
      firm,
      input.code.trim(),
      input.name.trim(),
      input.parent_code ?? null,
      input.account_type,
      input.level,
      input.balance_type,
      input.is_detail !== false,
    ]
  );
}
