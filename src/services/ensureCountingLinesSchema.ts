/**
 * wms.counting_lines birim kolonları.
 * Excel sayım aktarımı PostgREST gövdesine base_counted_qty yazar;
 * kolon yoksa şema önbelleği PGRST204 döner.
 */

import { postgres } from './postgres';

let ensured = false;
let inflight: Promise<void> | null = null;

export function sqlNeedsCountingLinesSchema(sql: string): boolean {
  return /\bcounting_lines\b/i.test(String(sql || ''));
}

export async function ensureCountingLinesSchema(): Promise<void> {
  if (ensured) return;
  if (inflight) return inflight;

  inflight = (async () => {
    const exists = await postgres.query<{ ok: boolean }>(
      `SELECT to_regclass('wms.counting_lines') IS NOT NULL AS ok`,
      [],
      { skipSchemaEnsure: true },
    );
    if (!exists.rows?.[0]?.ok) {
      ensured = true;
      return;
    }
    await postgres.query(
      `ALTER TABLE wms.counting_lines ADD COLUMN IF NOT EXISTS unit VARCHAR(50) DEFAULT 'Adet'`,
      [],
      { skipSchemaEnsure: true },
    );
    await postgres.query(
      `ALTER TABLE wms.counting_lines ADD COLUMN IF NOT EXISTS unit_multiplier DECIMAL(15,4) DEFAULT 1`,
      [],
      { skipSchemaEnsure: true },
    );
    await postgres.query(
      `ALTER TABLE wms.counting_lines ADD COLUMN IF NOT EXISTS base_counted_qty DECIMAL(15,2)`,
      [],
      { skipSchemaEnsure: true },
    );
    try {
      await postgres.query(`NOTIFY pgrst, 'reload schema'`, [], { skipSchemaEnsure: true });
    } catch {
      /* PostgREST bildirimi yoksa kolon yine de durur */
    }
    ensured = true;
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}
