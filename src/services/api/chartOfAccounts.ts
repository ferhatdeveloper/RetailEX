/**
 * RetailEX — Chart of Accounts API (PostgreSQL)
 * Eski Supabase REST/FN yolu yerine gl_accounts kart tablosu.
 */

import {
  listGlAccounts,
  createGlAccount,
  ensureGlChartSeeded,
  type GlAccount,
  type GlAccountType,
  type GlBalanceType,
} from '../glMizanService';

export type { GlAccount };

export async function fetchChartOfAccounts(_firmaId?: string): Promise<GlAccount[]> {
  await ensureGlChartSeeded();
  return listGlAccounts({ activeOnly: true });
}

export async function createAccount(account: {
  code: string;
  name: string;
  parent_code?: string | null;
  account_type?: GlAccountType;
  level?: number;
  balance_type?: GlBalanceType | 0 | 1;
  is_detail?: boolean;
}) {
  const balanceType: GlBalanceType =
    account.balance_type === 1 || account.balance_type === 'credit' ? 'credit' : 'debit';
  await createGlAccount({
    code: account.code,
    name: account.name,
    parent_code: account.parent_code,
    account_type: account.account_type || 'asset',
    level: account.level ?? 1,
    balance_type: balanceType,
    is_detail: account.is_detail,
  });
  return { ok: true };
}

export async function updateAccount(
  code: string,
  updates: { name?: string; parent_code?: string | null; is_active?: boolean }
) {
  const { PostgresConnection, ERP_SETTINGS } = await import('../postgres');
  const firm = String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
  const sets: string[] = ['updated_at = CURRENT_TIMESTAMP'];
  const params: unknown[] = [];
  let i = 1;
  if (updates.name != null) {
    sets.push(`name = $${i++}`);
    params.push(updates.name);
  }
  if (updates.parent_code !== undefined) {
    sets.push(`parent_code = $${i++}`);
    params.push(updates.parent_code);
  }
  if (updates.is_active != null) {
    sets.push(`is_active = $${i++}`);
    params.push(updates.is_active);
  }
  params.push(firm, code);
  await PostgresConnection.getInstance().query(
    `UPDATE gl_accounts SET ${sets.join(', ')} WHERE firm_nr = $${i++} AND code = $${i}`,
    params
  );
  return { ok: true };
}

export async function deleteAccount(code: string) {
  return updateAccount(code, { is_active: false });
}

export async function importTDHP(_firmaId?: string) {
  await ensureGlChartSeeded();
  return { ok: true };
}

export async function fetchAccountHierarchy(_firmaId?: string) {
  const accounts = await fetchChartOfAccounts();
  const map = new Map<string, GlAccount & { children: GlAccount[] }>();
  const roots: (GlAccount & { children: GlAccount[] })[] = [];
  accounts.forEach((a) => map.set(a.code, { ...a, children: [] }));
  accounts.forEach((a) => {
    const cur = map.get(a.code)!;
    if (a.parent_code && map.has(a.parent_code)) {
      map.get(a.parent_code)!.children.push(cur);
    } else {
      roots.push(cur);
    }
  });
  return roots;
}
