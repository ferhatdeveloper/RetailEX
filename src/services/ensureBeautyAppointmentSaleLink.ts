/**
 * Eski güzellik dönem tablolarında remainder satış bağ kolonları yoksa ekler.
 * CREATE TABLE IF NOT EXISTS mevcut tabloyu güncellemez; rapor SQL'i
 * `ba.remainder_sale_id` okuyunca PG 42703 düşer.
 */
import { ERP_SETTINGS, postgres } from './postgres';

const ensured = new Set<string>();
const inflight = new Map<string, Promise<void>>();

function padFirm(raw: string): string {
  return String(raw || '001').replace(/\D/g, '').padStart(3, '0').slice(0, 10) || '001';
}

function padPeriod(raw: string): string {
  return String(raw || '01').replace(/\D/g, '').padStart(2, '0').slice(0, 10) || '01';
}

export function sqlNeedsBeautyAppointmentSaleLink(sql: string): boolean {
  const text = String(sql || '');
  if (!/beauty_appointments/i.test(text)) return false;
  return /remainder_sale_id|remainder_sale_fiche_no/i.test(text);
}

export async function ensureBeautyAppointmentSaleLinkColumns(opts?: {
  firmNr?: string;
  periodNr?: string;
}): Promise<void> {
  const firm = padFirm(opts?.firmNr || ERP_SETTINGS.firmNr || '001');
  const period = padPeriod(opts?.periodNr || ERP_SETTINGS.periodNr || '01');
  const key = `${firm}:${period}`;
  if (ensured.has(key)) return;
  const pending = inflight.get(key);
  if (pending) return pending;

  const run = (async () => {
    const table = `beauty.rex_${firm}_${period}_beauty_appointments`;
    const exists = await postgres.query<{ ok: boolean }>(
      `SELECT to_regclass($1) IS NOT NULL AS ok`,
      [table],
      { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
    );
    if (!exists.rows?.[0]?.ok) {
      ensured.add(key);
      return;
    }
    await postgres.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS remainder_sale_id UUID`,
      [],
      { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
    );
    await postgres.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS remainder_sale_fiche_no TEXT`,
      [],
      { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
    );
    ensured.add(key);
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, run);
  return run;
}
