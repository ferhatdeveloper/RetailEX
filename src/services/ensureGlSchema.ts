/**
 * Kiracı DB'de GL fonksiyonları yoksa hesap planı ve yevmiye tablolarını kurar.
 * Eski kiracılarda 225 numarası başka migration'a ait olduğu için portable
 * INIT_GL_* çağıramıyor; mizan ve 120/320 bakiyeleri boş kalıyordu.
 */

import { ERP_SETTINGS, PostgresConnection } from './postgres';
import { GL_ACCOUNT_LABELS } from './glAccountI18n';

const ensured = new Set<string>();
const inflight = new Map<string, Promise<void>>();

function padFirm(raw: string): string {
  return String(raw || '001').replace(/\D/g, '').padStart(3, '0').slice(0, 10) || '001';
}

function padPeriod(raw: string): string {
  return String(raw || '01').replace(/\D/g, '').padStart(2, '0').slice(0, 10) || '01';
}

const conn = () => PostgresConnection.getInstance();

export function sqlNeedsGlSchema(sql: string): boolean {
  return /\bgl_accounts\b|\bgl_journal_headers\b|\bgl_journal_lines\b/i.test(String(sql || ''));
}

async function tableExists(qualified: string, firm: string, period: string): Promise<boolean> {
  const { rows } = await conn().query<{ ok: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS ok`,
    [qualified],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
  return Boolean(rows?.[0]?.ok);
}

async function createGlAccounts(firm: string, period: string): Promise<void> {
  const table = `rex_${firm}_gl_accounts`;
  await conn().query(
    `
    CREATE TABLE IF NOT EXISTS gl_accounts (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      firm_nr       VARCHAR(10) NOT NULL,
      code          VARCHAR(50) NOT NULL,
      name          VARCHAR(255) NOT NULL,
      parent_code   VARCHAR(50),
      account_type  VARCHAR(20) NOT NULL,
      level         INTEGER NOT NULL DEFAULT 1,
      balance_type  VARCHAR(10) NOT NULL DEFAULT 'debit',
      is_detail     BOOLEAN NOT NULL DEFAULT true,
      is_active     BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (firm_nr, code)
    )
    `,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
  await conn().query(
    `CREATE INDEX IF NOT EXISTS ${table}_parent_idx ON gl_accounts (firm_nr, parent_code)`,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
  await conn().query(
    `CREATE INDEX IF NOT EXISTS ${table}_type_idx ON gl_accounts (firm_nr, account_type, is_active)`,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
}

async function seedGlAccounts(firm: string, period: string): Promise<void> {
  const rows: Array<{
    code: string;
    parent: string | null;
    type: string;
    level: number;
    bal: string;
    detail: boolean;
  }> = [
    { code: '100', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '101', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '102', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '108', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '120', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '121', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '136', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '153', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '180', parent: null, type: 'asset', level: 1, bal: 'debit', detail: true },
    { code: '300', parent: null, type: 'liability', level: 1, bal: 'credit', detail: true },
    { code: '320', parent: null, type: 'liability', level: 1, bal: 'credit', detail: true },
    { code: '335', parent: null, type: 'liability', level: 1, bal: 'credit', detail: false },
    { code: '335.10', parent: '335', type: 'liability', level: 2, bal: 'credit', detail: true },
    { code: '335.20', parent: '335', type: 'liability', level: 2, bal: 'credit', detail: true },
    { code: '360', parent: null, type: 'liability', level: 1, bal: 'credit', detail: true },
    { code: '500', parent: null, type: 'equity', level: 1, bal: 'credit', detail: true },
    { code: '570', parent: null, type: 'equity', level: 1, bal: 'credit', detail: true },
    { code: '580', parent: null, type: 'equity', level: 1, bal: 'debit', detail: true },
    { code: '590', parent: null, type: 'equity', level: 1, bal: 'credit', detail: true },
    { code: '591', parent: null, type: 'equity', level: 1, bal: 'debit', detail: true },
    { code: '600', parent: null, type: 'income', level: 1, bal: 'credit', detail: true },
    { code: '601', parent: null, type: 'income', level: 1, bal: 'credit', detail: true },
    { code: '602', parent: null, type: 'income', level: 1, bal: 'credit', detail: true },
    { code: '610', parent: null, type: 'income', level: 1, bal: 'debit', detail: true },
    { code: '611', parent: null, type: 'income', level: 1, bal: 'debit', detail: true },
    { code: '640', parent: null, type: 'income', level: 1, bal: 'credit', detail: true },
    { code: '642', parent: null, type: 'income', level: 1, bal: 'credit', detail: true },
    { code: '710', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '720', parent: null, type: 'expense', level: 1, bal: 'credit', detail: true },
    { code: '730', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '740', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '750', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '760', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '770', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '780', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
    { code: '781', parent: null, type: 'expense', level: 1, bal: 'debit', detail: true },
  ];

  for (const row of rows) {
    const name = GL_ACCOUNT_LABELS[row.code]?.tr || row.code;
    await conn().query(
      `
      INSERT INTO gl_accounts
        (firm_nr, code, name, parent_code, account_type, level, balance_type, is_detail, is_active)
      VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8, true)
      ON CONFLICT (firm_nr, code) DO NOTHING
      `,
      [firm, row.code, name, row.parent, row.type, row.level, row.bal, row.detail],
      { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
    );
  }
}

async function createJournalTables(firm: string, period: string): Promise<void> {
  const prefix = `rex_${firm}_${period}`;
  await conn().query(
    `
    CREATE TABLE IF NOT EXISTS gl_journal_headers (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      firm_nr        VARCHAR(10) NOT NULL,
      period_nr      VARCHAR(10) NOT NULL,
      fiche_no       VARCHAR(50),
      fiche_date     DATE NOT NULL DEFAULT CURRENT_DATE,
      fiche_type     VARCHAR(30) NOT NULL DEFAULT 'normal',
      description    TEXT,
      total_debit    DECIMAL(15,2) NOT NULL DEFAULT 0,
      total_credit   DECIMAL(15,2) NOT NULL DEFAULT 0,
      is_balanced    BOOLEAN NOT NULL DEFAULT false,
      status         VARCHAR(20) NOT NULL DEFAULT 'posted',
      source_module  VARCHAR(50),
      source_id      UUID,
      created_by     VARCHAR(100),
      created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    `,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
  await conn().query(
    `CREATE INDEX IF NOT EXISTS ${prefix}_gl_journal_headers_date_idx ON gl_journal_headers (firm_nr, period_nr, fiche_date)`,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
  await conn().query(
    `
    CREATE TABLE IF NOT EXISTS gl_journal_lines (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      header_id     UUID NOT NULL REFERENCES gl_journal_headers(id) ON DELETE CASCADE,
      line_no       INTEGER NOT NULL DEFAULT 1,
      account_code  VARCHAR(50) NOT NULL,
      account_name  VARCHAR(255),
      debit         DECIMAL(15,2) NOT NULL DEFAULT 0,
      credit        DECIMAL(15,2) NOT NULL DEFAULT 0,
      description   TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    `,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
  await conn().query(
    `CREATE INDEX IF NOT EXISTS ${prefix}_gl_journal_lines_acct_idx ON gl_journal_lines (account_code)`,
    [],
    { firmNr: firm, periodNr: period, skipSchemaEnsure: true },
  );
}

export async function ensureGlSchema(opts?: { firmNr?: string; periodNr?: string }): Promise<void> {
  const firm = padFirm(opts?.firmNr || ERP_SETTINGS.firmNr || '001');
  const period = padPeriod(opts?.periodNr || ERP_SETTINGS.periodNr || '01');
  const key = `${firm}:${period}`;
  if (ensured.has(key)) return;
  const pending = inflight.get(key);
  if (pending) return pending;

  const run = (async () => {
    try {
      await conn().query(`SELECT public.INIT_GL_FIRM_TABLES($1)`, [firm], {
        firmNr: firm,
        periodNr: period,
        skipSchemaEnsure: true,
      });
      await conn().query(`SELECT public.INIT_GL_PERIOD_TABLES($1, $2)`, [firm, period], {
        firmNr: firm,
        periodNr: period,
        skipSchemaEnsure: true,
      });
    } catch {
      /* fonksiyon yoksa istemci DDL */
    }

    const accountsOk = await tableExists(`public.rex_${firm}_gl_accounts`, firm, period);
    if (!accountsOk) {
      await createGlAccounts(firm, period);
    }
    await seedGlAccounts(firm, period);

    const hdrOk = await tableExists(`public.rex_${firm}_${period}_gl_journal_headers`, firm, period);
    const lineOk = await tableExists(`public.rex_${firm}_${period}_gl_journal_lines`, firm, period);
    if (!hdrOk || !lineOk) {
      await createJournalTables(firm, period);
    }
    ensured.add(key);
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, run);
  return run;
}
