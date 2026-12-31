/**
 * Fatura kod formatı — app_settings (key=invoice_code_formats, firma bazlı).
 * Format yoksa 5 haneli sıra (00001). Kayıtlı fiş numaraları güncellenmez.
 */
import { postgres, ERP_SETTINGS, DB_SETTINGS } from './postgres';
import {
  INVOICE_CODE_FORMAT_SETTINGS_KEY,
  DEFAULT_INVOICE_CODE_PATTERN,
  compileInvoiceCodePattern,
  formatInvoiceCode,
  nextInvoiceSequenceFromCodes,
  resolveInvoiceCodePattern,
  resolveSequenceWidth,
  type InvoiceCodeFormatsSettings,
} from '../utils/invoiceCodeFormat';

function firmNrOf(firmNr?: string): string {
  return String(firmNr || ERP_SETTINGS.firmNr || '001').trim() || '001';
}

function periodNrOf(periodNr?: string): string {
  return String(periodNr || ERP_SETTINGS.periodNr || '01').trim().padStart(2, '0').slice(0, 10);
}

export async function getInvoiceCodeFormats(firmNr?: string): Promise<InvoiceCodeFormatsSettings> {
  const fn = firmNrOf(firmNr);
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./api/postgrestClient');
      const rows = await postgrest.get<Array<{ value?: InvoiceCodeFormatsSettings }>>(
        '/app_settings',
        {
          select: 'value',
          key: `eq.${INVOICE_CODE_FORMAT_SETTINGS_KEY}`,
          firm_nr: `eq.${fn}`,
          limit: 1,
        },
        { schema: 'public' },
      );
      const value = Array.isArray(rows) ? rows[0]?.value : null;
      if (value && typeof value === 'object') return value;
      return {};
    } catch (e) {
      console.warn('[invoiceCodeFormat] getInvoiceCodeFormats PostgREST failed', e);
      return {};
    }
  }
  try {
    const { rows } = await postgres.query<{ value: InvoiceCodeFormatsSettings }>(
      `SELECT value FROM app_settings WHERE key = $1 AND firm_nr = $2`,
      [INVOICE_CODE_FORMAT_SETTINGS_KEY, fn]
    );
    if (rows.length > 0 && rows[0].value && typeof rows[0].value === 'object') {
      return rows[0].value as InvoiceCodeFormatsSettings;
    }
  } catch (e) {
    console.warn('[invoiceCodeFormat] getInvoiceCodeFormats failed', e);
  }
  return {};
}

export async function saveInvoiceCodeFormats(
  data: InvoiceCodeFormatsSettings,
  firmNr?: string
): Promise<void> {
  const fn = firmNrOf(firmNr);
  const payload: InvoiceCodeFormatsSettings = {
    default: { pattern: String(data.default?.pattern || '').trim() },
    byType: {},
  };
  const byType = data.byType || {};
  for (const [k, v] of Object.entries(byType)) {
    const pattern = String(v?.pattern || '').trim();
    if (pattern) payload.byType![k] = { pattern };
  }
  await postgres.query(
    `INSERT INTO app_settings (key, value, firm_nr)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key, firm_nr) DO UPDATE SET value = $2::jsonb`,
    [INVOICE_CODE_FORMAT_SETTINGS_KEY, JSON.stringify(payload), fn]
  );
}

/** Eski YYYYMMDDHHmmss damgası sayısal sırayı 14 haneye sıçratmasın. */
function isLegacyTimestampFicheNo(code: string): boolean {
  return /^20\d{12}$/.test(String(code || '').trim());
}

function salesTablePath(firmNr: string, periodNr: string): string {
  return `/rex_${firmNr.padStart(3, '0')}_${periodNr.padStart(2, '0')}_sales`;
}

function restApiOnly(): boolean {
  return DB_SETTINGS.connectionProvider === 'rest_api';
}

async function listMatchingFicheNos(
  likePrefix: string,
  firmNr: string,
  periodNr: string
): Promise<string[]> {
  const numericOnly = likePrefix === '%';
  const keep = (code: string) => {
    if (!code) return false;
    if (numericOnly && isLegacyTimestampFicheNo(code)) return false;
    return true;
  };

  if (restApiOnly()) {
    try {
      const { postgrest } = await import('./api/postgrestClient');
      const query: Record<string, string | number> = {
        select: 'fiche_no',
        limit: 8000,
      };
      if (!numericOnly) {
        const prefix = likePrefix.endsWith('%') ? likePrefix.slice(0, -1) : likePrefix;
        query.fiche_no = `like.${prefix}*`;
      }
      const rows = await postgrest.get<Array<{ fiche_no?: string }>>(
        salesTablePath(firmNr, periodNr),
        query,
        { schema: 'public' },
      );
      return (Array.isArray(rows) ? rows : [])
        .map((r) => String(r.fiche_no || '').trim())
        .filter((code) => (numericOnly ? /^[0-9]+$/.test(code) : true) && keep(code));
    } catch (e) {
      console.warn('[invoiceCodeFormat] listMatchingFicheNos PostgREST failed', e);
      return [];
    }
  }

  try {
    // Saf sayısal şablon ({SEQ:7}) → LIKE '%' yerine yalnızca rakam kodlar (eski damgaları sıraya karıştırma)
    const { rows } = await postgres.query<{ fiche_no: string }>(
      numericOnly
        ? `SELECT fiche_no FROM sales
            WHERE fiche_no::text ~ '^[0-9]+$'
            LIMIT 8000`
        : `SELECT fiche_no FROM sales
            WHERE fiche_no LIKE $1 ESCAPE '\\'
            LIMIT 8000`,
      numericOnly ? [] : [likePrefix],
      { firmNr, periodNr }
    );
    return (rows || []).map((r) => String(r.fiche_no || '')).filter(keep);
  } catch (e) {
    console.warn('[invoiceCodeFormat] listMatchingFicheNos failed', e);
    return [];
  }
}

export async function lookupSalesFicheNo(
  ficheNo: string,
  firmNr?: string,
  periodNr?: string,
): Promise<{ id: string; is_cancelled: boolean; status: string } | null> {
  const code = String(ficheNo || '').trim();
  if (!code) return null;
  const fn = firmNrOf(firmNr);
  const pn = periodNrOf(periodNr);

  if (restApiOnly()) {
    try {
      const { postgrest } = await import('./api/postgrestClient');
      const rows = await postgrest.get<Array<{ id?: string; is_cancelled?: boolean; status?: string }>>(
        salesTablePath(fn, pn),
        {
          select: 'id,is_cancelled,status',
          fiche_no: `eq.${code}`,
          limit: 1,
        },
        { schema: 'public' },
      );
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row?.id) return null;
      return {
        id: String(row.id),
        is_cancelled: row.is_cancelled === true,
        status: String(row.status || ''),
      };
    } catch (e) {
      console.warn('[invoiceCodeFormat] lookupSalesFicheNo PostgREST failed', e);
      return null;
    }
  }

  try {
    const { rows } = await postgres.query<{ id: string; is_cancelled: boolean; status: string }>(
      `SELECT id, COALESCE(is_cancelled, false) AS is_cancelled, COALESCE(status, '') AS status
         FROM sales WHERE fiche_no::text = $1::text LIMIT 1`,
      [code],
      { firmNr: fn, periodNr: pn }
    );
    const row = rows?.[0];
    if (!row?.id) return null;
    return {
      id: String(row.id),
      is_cancelled: row.is_cancelled === true,
      status: String(row.status || ''),
    };
  } catch (e) {
    console.warn('[invoiceCodeFormat] lookupSalesFicheNo failed', e);
    return null;
  }
}

async function ficheNoExists(ficheNo: string, firmNr: string, periodNr: string): Promise<boolean> {
  const found = await lookupSalesFicheNo(ficheNo, firmNr, periodNr);
  return Boolean(found);
}

/**
 * Tanımlı format varsa sıradaki benzersiz kodu üretir (firma+dönem sales).
 * Format yoksa 5 haneli sayısal sıra (00001, 00002). Kayıtlı fiş no güncellenmez.
 * Mevcut (posted dahil) numaralar atlanır; yeniden kullanılmaz.
 * Daha uzun sayısal sıra varsa hane korunur (ör. 0000007 → 0000008).
 */
export async function allocateNextInvoiceCode(
  trcode: number | string | undefined | null,
  date: Date = new Date(),
  opts?: { firmNr?: string; periodNr?: string }
): Promise<string | null> {
  const settings = await getInvoiceCodeFormats(opts?.firmNr);
  const pattern = resolveInvoiceCodePattern(settings, trcode) || DEFAULT_INVOICE_CODE_PATTERN;
  const compiled = compileInvoiceCodePattern(pattern, date);
  if (!compiled) return null;

  const firmNr = firmNrOf(opts?.firmNr);
  const periodNr = periodNrOf(opts?.periodNr);
  const existing = await listMatchingFicheNos(compiled.likePrefix, firmNr, periodNr);
  const sized = { ...compiled, seqWidth: resolveSequenceWidth(compiled, existing) };
  let seq = nextInvoiceSequenceFromCodes(sized, existing);

  for (let i = 0; i < 80; i += 1) {
    const candidate = formatInvoiceCode(sized, seq);
    const taken = await ficheNoExists(candidate, firmNr, periodNr);
    if (!taken) return candidate;
    seq += 1n;
  }
  return formatInvoiceCode(sized, seq);
}
