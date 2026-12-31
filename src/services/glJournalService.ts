/**
 * RetailEX — GL yevmiye (PostgreSQL)
 *
 * Kart:    gl_accounts
 * Hareket: gl_journal_headers + gl_journal_lines
 * (postgres rewriter → rex_{firm}_{period}_…)
 */

import { PostgresConnection, ERP_SETTINGS } from './postgres';
import { ensureGlChartSeeded } from './glMizanService';
import { translateGlAccountName } from './glAccountI18n';

export type GlJournalStatus = 'draft' | 'posted' | 'void';

export type GlFicheType =
  | 'normal'
  | 'mahsup'
  | 'tahsilat'
  | 'tediye'
  | 'acilis'
  | 'satis'
  | 'alis'
  | 'transfer';

export interface GlJournalLineInput {
  account_code: string;
  account_name?: string;
  debit?: number;
  credit?: number;
  description?: string;
}

export interface GlJournalPostInput {
  fiche_date: string; // YYYY-MM-DD
  fiche_type?: GlFicheType | string;
  fiche_no?: string;
  description?: string;
  source_module?: string;
  /** Belge no / fatura no (UUID değilse source_id null kalır) */
  source_ref?: string;
  source_id?: string | null;
  created_by?: string;
  lines: GlJournalLineInput[];
  /** true ise draft; varsayılan posted */
  as_draft?: boolean;
}

export interface GlJournalHeader {
  id: string;
  firm_nr: string;
  period_nr: string;
  fiche_no: string | null;
  fiche_date: string;
  fiche_type: string;
  description: string | null;
  total_debit: number;
  total_credit: number;
  is_balanced: boolean;
  status: GlJournalStatus | string;
  source_module: string | null;
  source_id: string | null;
  created_by: string | null;
  created_at?: string;
}

export interface GlJournalLine {
  id: string;
  header_id: string;
  line_no: number;
  account_code: string;
  account_name: string | null;
  debit: number;
  credit: number;
  description: string | null;
}

export interface GlJournalDetail extends GlJournalHeader {
  lines: GlJournalLine[];
}

export interface PostGlJournalResult {
  success: boolean;
  header_id?: string;
  fiche_no?: string;
  error?: string;
}

const conn = () => PostgresConnection.getInstance();

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function firmNr(): string {
  return String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
}

function periodNr(): string {
  return String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0');
}

/** TDHP’de 100.01 yok → 100; benzer alt kodları üst hesaba indirger */
export function normalizeGlAccountCode(code: string): string {
  const c = String(code || '').trim();
  if (!c) return c;
  if (c === '100.01' || c.startsWith('100.')) return '100';
  if (c.startsWith('153.') && c !== '153') return '153';
  return c;
}

const FICHE_TYPE_MAP: Record<string, GlFicheType> = {
  '1': 'mahsup',
  '2': 'tahsilat',
  '3': 'tediye',
  '4': 'acilis',
  mahsup: 'mahsup',
  tahsilat: 'tahsilat',
  tediye: 'tediye',
  acilis: 'acilis',
  normal: 'normal',
  satis: 'satis',
  alis: 'alis',
  transfer: 'transfer',
};

export function mapFicheType(raw: string | number | undefined): string {
  if (raw == null || raw === '') return 'normal';
  const key = String(raw).toLowerCase();
  return FICHE_TYPE_MAP[key] || FICHE_TYPE_MAP[String(raw)] || String(raw);
}

export async function ensureGlPeriodTables(): Promise<void> {
  const firm = firmNr();
  const period = periodNr();
  try {
    const { ensureGlSchema } = await import('./ensureGlSchema');
    await ensureGlSchema({ firmNr: firm, periodNr: period });
  } catch (err: any) {
    console.warn('[glJournal] GL dönem şema:', err?.message || String(err));
  }
}

async function nextFicheNo(ficheDate: string): Promise<string> {
  const prefix = `GL${String(ficheDate || '').replace(/-/g, '').slice(0, 8) || new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  try {
    const { rows } = await conn().query<{ fiche_no: string }>(
      `
      SELECT fiche_no
        FROM gl_journal_headers
       WHERE fiche_no LIKE $1 || '%'
       ORDER BY fiche_no DESC
       LIMIT 1
      `,
      [prefix]
    );
    const last = rows?.[0]?.fiche_no;
    if (last && last.startsWith(prefix)) {
      const seq = parseInt(last.slice(prefix.length), 10);
      const next = Number.isFinite(seq) ? seq + 1 : 1;
      return `${prefix}${String(next).padStart(4, '0')}`;
    }
  } catch {
    /* ilk fiş */
  }
  return `${prefix}0001`;
}

function isUuid(v: string | null | undefined): boolean {
  if (!v) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
}

/**
 * Dengeli yevmiye fişi kaydet (posted veya draft).
 */
async function findPostedBySourceRef(
  sourceRef: string,
): Promise<{ id: string; fiche_no: string | null; source_module: string | null } | null> {
  const ref = String(sourceRef || '').trim();
  if (!ref) return null;
  try {
    const { rows } = await conn().query<{ id: string; fiche_no: string | null; source_module: string | null }>(
      `
      SELECT id, fiche_no, source_module
        FROM gl_journal_headers
       WHERE COALESCE(status, 'posted') = 'posted'
         AND (
           description = $1
           OR description LIKE '% — ' || $1
           OR description = $2
           OR description LIKE '% — ' || $2
           OR description LIKE '% — Ref: %:' || $3
         )
       LIMIT 1
      `,
      [`Ref: ${ref}`, `Ref: CL:${ref}`, ref]
    );
    return rows?.[0] ?? null;
  } catch {
    return null;
  }
}

export async function postGlJournal(input: GlJournalPostInput): Promise<PostGlJournalResult> {
  try {
    await ensureGlPeriodTables();

    let sourceRef = String(input.source_ref || '').trim();
    if (sourceRef) {
      const existing = await findPostedBySourceRef(sourceRef);
      if (existing) {
        const sameModule =
          !input.source_module ||
          !existing.source_module ||
          existing.source_module === input.source_module;
        if (sameModule) {
          return { success: true, header_id: existing.id, fiche_no: existing.fiche_no || undefined };
        }
        sourceRef = `${input.source_module}:${sourceRef}`;
        const again = await findPostedBySourceRef(sourceRef);
        if (again) {
          return { success: true, header_id: again.id, fiche_no: again.fiche_no || undefined };
        }
      }
    }

    const rawLines = (input.lines || [])
      .map((l) => ({
        account_code: normalizeGlAccountCode(l.account_code),
        account_name: l.account_name?.trim() || null,
        debit: num(l.debit),
        credit: num(l.credit),
        description: l.description?.trim() || null,
      }))
      .filter((l) => l.account_code && (l.debit > 0 || l.credit > 0));

    if (rawLines.length < 2) {
      return { success: false, error: 'En az iki hareket satırı gerekli' };
    }

    const totalDebit = Math.round(rawLines.reduce((s, l) => s + l.debit, 0) * 100) / 100;
    const totalCredit = Math.round(rawLines.reduce((s, l) => s + l.credit, 0) * 100) / 100;
    const balanced = Math.abs(totalDebit - totalCredit) < 0.005;

    if (!balanced) {
      return {
        success: false,
        error: `Borç/alacak dengeli değil (${totalDebit} ≠ ${totalCredit})`,
      };
    }

    const firm = firmNr();
    const period = periodNr();
    const ficheDate = input.fiche_date || new Date().toISOString().slice(0, 10);
    const ficheNo = (input.fiche_no || '').trim() || (await nextFicheNo(ficheDate));
    const ficheType = mapFicheType(input.fiche_type);
    const status: GlJournalStatus = input.as_draft ? 'draft' : 'posted';
    const sourceId = isUuid(input.source_id) ? input.source_id! : null;
    const descParts = [input.description?.trim(), sourceRef ? `Ref: ${sourceRef}` : '']
      .filter(Boolean)
      .join(' — ');

    const { rows: hdrRows } = await conn().query<{ id: string }>(
      `
      INSERT INTO gl_journal_headers (
        firm_nr, period_nr, fiche_no, fiche_date, fiche_type, description,
        total_debit, total_credit, is_balanced, status,
        source_module, source_id, created_by
      ) VALUES (
        $1, $2, $3, $4::date, $5, $6,
        $7, $8, true, $9,
        $10, $11::uuid, $12
      )
      RETURNING id
      `,
      [
        firm,
        period,
        ficheNo,
        ficheDate,
        ficheType,
        descParts || null,
        totalDebit,
        totalCredit,
        status,
        input.source_module || null,
        sourceId,
        input.created_by || null,
      ]
    );

    const headerId = hdrRows?.[0]?.id;
    if (!headerId) {
      return { success: false, error: 'Header kaydı oluşmadı' };
    }

    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      await conn().query(
        `
        INSERT INTO gl_journal_lines (
          header_id, line_no, account_code, account_name, debit, credit, description
        ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
        `,
        [
          headerId,
          i + 1,
          line.account_code,
          line.account_name,
          line.debit,
          line.credit,
          line.description,
        ]
      );
    }

    return { success: true, header_id: headerId, fiche_no: ficheNo };
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.error('[glJournal] postGlJournal:', msg);
    return { success: false, error: msg };
  }
}

export async function listGlJournals(opts?: {
  limit?: number;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}): Promise<GlJournalHeader[]> {
  await ensureGlPeriodTables();
  const limit = opts?.limit ?? 200;
  const status = opts?.status || null;
  const dateFrom = opts?.dateFrom || null;
  const dateTo = opts?.dateTo || null;
  const search = opts?.search?.trim() || null;

  const { rows } = await conn().query<Record<string, unknown>>(
    `
    SELECT id, firm_nr, period_nr, fiche_no, fiche_date::text AS fiche_date,
           fiche_type, description, total_debit, total_credit, is_balanced,
           status, source_module, source_id::text AS source_id, created_by,
           created_at::text AS created_at
      FROM gl_journal_headers
     WHERE ($1::text IS NULL OR status = $1)
       AND ($2::date IS NULL OR fiche_date >= $2::date)
       AND ($3::date IS NULL OR fiche_date <= $3::date)
       AND (
         $4::text IS NULL
         OR fiche_no ILIKE '%' || $4 || '%'
         OR COALESCE(description, '') ILIKE '%' || $4 || '%'
       )
     ORDER BY fiche_date DESC, created_at DESC
     LIMIT $5
    `,
    [status, dateFrom, dateTo, search, limit]
  );

  return (rows ?? []).map((r) => ({
    id: String(r.id),
    firm_nr: String(r.firm_nr ?? ''),
    period_nr: String(r.period_nr ?? ''),
    fiche_no: r.fiche_no != null ? String(r.fiche_no) : null,
    fiche_date: String(r.fiche_date ?? ''),
    fiche_type: String(r.fiche_type ?? 'normal'),
    description: r.description != null ? String(r.description) : null,
    total_debit: num(r.total_debit),
    total_credit: num(r.total_credit),
    is_balanced: Boolean(r.is_balanced),
    status: String(r.status ?? 'posted'),
    source_module: r.source_module != null ? String(r.source_module) : null,
    source_id: r.source_id != null ? String(r.source_id) : null,
    created_by: r.created_by != null ? String(r.created_by) : null,
    created_at: r.created_at != null ? String(r.created_at) : undefined,
  }));
}

export async function getGlJournal(headerId: string): Promise<GlJournalDetail | null> {
  const { rows: hdr } = await conn().query<Record<string, unknown>>(
    `
    SELECT id, firm_nr, period_nr, fiche_no, fiche_date::text AS fiche_date,
           fiche_type, description, total_debit, total_credit, is_balanced,
           status, source_module, source_id::text AS source_id, created_by
      FROM gl_journal_headers
     WHERE id = $1::uuid
     LIMIT 1
    `,
    [headerId]
  );
  if (!hdr?.[0]) return null;
  const h = hdr[0];
  const { rows: lines } = await conn().query<Record<string, unknown>>(
    `
    SELECT id, header_id::text AS header_id, line_no, account_code, account_name,
           debit, credit, description
      FROM gl_journal_lines
     WHERE header_id = $1::uuid
     ORDER BY line_no ASC
    `,
    [headerId]
  );

  return {
    id: String(h.id),
    firm_nr: String(h.firm_nr ?? ''),
    period_nr: String(h.period_nr ?? ''),
    fiche_no: h.fiche_no != null ? String(h.fiche_no) : null,
    fiche_date: String(h.fiche_date ?? ''),
    fiche_type: String(h.fiche_type ?? 'normal'),
    description: h.description != null ? String(h.description) : null,
    total_debit: num(h.total_debit),
    total_credit: num(h.total_credit),
    is_balanced: Boolean(h.is_balanced),
    status: String(h.status ?? 'posted'),
    source_module: h.source_module != null ? String(h.source_module) : null,
    source_id: h.source_id != null ? String(h.source_id) : null,
    created_by: h.created_by != null ? String(h.created_by) : null,
    lines: (lines ?? []).map((l) => ({
      id: String(l.id),
      header_id: String(l.header_id),
      line_no: num(l.line_no),
      account_code: String(l.account_code ?? ''),
      account_name: translateGlAccountName(
        String(l.account_code ?? ''),
        l.account_name != null ? String(l.account_name) : '',
      ),
      debit: num(l.debit),
      credit: num(l.credit),
      description: l.description != null ? String(l.description) : null,
    })),
  };
}

export interface GlLedgerLine {
  fiche_date: string;
  fiche_no: string | null;
  account_code: string;
  account_name: string | null;
  debit: number;
  credit: number;
  description: string | null;
}

/** Muavin: posted yevmiye satırları */
export async function listGlJournalLines(opts?: {
  dateFrom?: string;
  dateTo?: string;
  accountCode?: string;
}): Promise<GlLedgerLine[]> {
  await ensureGlPeriodTables();
  const dateFrom = opts?.dateFrom || null;
  const dateTo = opts?.dateTo || null;
  const accountCode = opts?.accountCode?.trim() || null;

  const { rows } = await conn().query<Record<string, unknown>>(
    `
    SELECT h.fiche_date::text AS fiche_date,
           h.fiche_no,
           l.account_code,
           l.account_name,
           l.debit,
           l.credit,
           COALESCE(l.description, h.description) AS description
      FROM gl_journal_lines l
      INNER JOIN gl_journal_headers h ON h.id = l.header_id
     WHERE COALESCE(h.status, 'posted') = 'posted'
       AND ($1::date IS NULL OR h.fiche_date >= $1::date)
       AND ($2::date IS NULL OR h.fiche_date <= $2::date)
       AND ($3::text IS NULL OR l.account_code = $3 OR l.account_code LIKE $3 || '.%')
     ORDER BY h.fiche_date ASC, h.fiche_no ASC, l.line_no ASC
    `,
    [dateFrom, dateTo, accountCode]
  );

  return (rows ?? []).map((r) => ({
    fiche_date: String(r.fiche_date ?? ''),
    fiche_no: r.fiche_no != null ? String(r.fiche_no) : null,
    account_code: String(r.account_code ?? ''),
    account_name: translateGlAccountName(
      String(r.account_code ?? ''),
      r.account_name != null ? String(r.account_name) : '',
    ),
    debit: num(r.debit),
    credit: num(r.credit),
    description: r.description != null ? String(r.description) : null,
  }));
}

/** İptal (void) — satırlar kalır, status=void; mizan posted hariç tutar */
export async function voidGlJournal(headerId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await conn().query(
      `
      UPDATE gl_journal_headers
         SET status = 'void',
             updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid
         AND status <> 'void'
      `,
      [headerId]
    );
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * JournalEntryGenerator satırlarını GL post formatına çevir.
 */
export function linesFromGeneratorSatirlar(
  satirlar: Array<{
    hesap_kodu: string;
    hesap_adi?: string;
    borc?: number;
    alacak?: number;
    aciklama?: string;
  }>
): GlJournalLineInput[] {
  return (satirlar || []).map((s) => ({
    account_code: normalizeGlAccountCode(s.hesap_kodu),
    account_name: s.hesap_adi,
    debit: num(s.borc),
    credit: num(s.alacak),
    description: s.aciklama,
  }));
}
