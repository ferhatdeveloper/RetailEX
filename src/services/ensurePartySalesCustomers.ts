/**
 * Personel / ortak (parties) kartlarını satış faturası cari listesine
 * müşteri kartı olarak bağlar — sales.customer_id ledger’ı bozulmaz.
 * Aynı kod varsa mevcut müşteri kullanılır; yoksa aktif müşteri açılır.
 */
import type { Customer } from '../core/types/models';
import { customerAPI } from './api/customers';
import { partyAPI } from './api/parties';

function normCode(v: unknown): string {
  return String(v ?? '')
    .trim()
    .toLocaleLowerCase('tr-TR');
}

export async function mergeEmployeesPartnersIntoCustomers(
  existing: Customer[],
): Promise<Customer[]> {
  let parties: Awaited<ReturnType<typeof partyAPI.getAll>> = [];
  try {
    const [employees, partners] = await Promise.all([
      partyAPI.getAll({ cardType: 'employee' }),
      partyAPI.getAll({ cardType: 'partner' }),
    ]);
    parties = [...employees, ...partners].filter((p) => p && (p as { is_active?: boolean }).is_active !== false);
  } catch (err) {
    console.warn('[ensurePartySalesCustomers] parties yüklenemedi:', err);
    return existing;
  }

  if (parties.length === 0) return existing;

  const byCode = new Map<string, Customer>();
  for (const c of existing) {
    const k = normCode(c.code);
    if (k) byCode.set(k, c);
  }

  const out = [...existing];

  for (const p of parties) {
    const code = String(p.code || '').trim();
    if (!code) continue;
    const key = normCode(code);
    if (byCode.has(key)) continue;

    const name = String(p.name || code).trim() || code;
    const phone = String((p as { phone?: string }).phone || '').trim();
    try {
      const created = await customerAPI.create({
        code,
        name: `${name}${p.card_type === 'partner' ? ' (Ortak)' : ' (Personel)'}`,
        phone,
        phone2: '',
        email: String((p as { email?: string }).email || ''),
        address: String((p as { address?: string }).address || ''),
        notes: `party:${p.card_type}:${p.id}`,
        points: 0,
        totalSpent: 0,
        totalPurchases: 0,
        is_active: true,
      } as Omit<Customer, 'id'>);
      if (created?.id) {
        out.push(created);
        byCode.set(key, created);
      }
    } catch (err) {
      console.warn('[ensurePartySalesCustomers] müşteri açılamadı', code, err);
    }
  }

  return out;
}
