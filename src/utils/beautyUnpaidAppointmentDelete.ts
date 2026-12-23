/**
 * Kayıtlı güzellik randevusunda ödeme alınmamış hizmet satırının tam silinmesi.
 * Peşinat, kalan tahsilat, peşin/tamamlandı durumu veya ödenmiş fiş varsa silinmez.
 */

export interface UnpaidAppointmentMoneyRow {
  id?: string | null;
  status?: string | null;
  deposit_amount?: number | string | null;
  remainder_paid_amount?: number | string | null;
  deposit_sale_id?: string | null;
  remainder_sale_id?: string | null;
}

export interface UnpaidAppointmentSaleRow {
  appointmentId?: string | null;
  linkedAppointmentId?: string | null;
  isDeposit?: boolean | null;
  paidAmount?: number | string | null;
  total?: number | string | null;
  paymentStatus?: string | null;
  notes?: string | null;
}

const PAID_STATUSES = new Set([
  'pre_paid',
  'prepaid',
  'completed',
  'closed',
]);

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function money(value: unknown): number {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.abs(amount) : 0;
}

function uniqueIds(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const id = text(raw);
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
  }
  return out;
}

/** Randevu satırında tahsilat izi var mı? */
export function appointmentPaymentCollected(row: UnpaidAppointmentMoneyRow | null | undefined): boolean {
  if (!row) return false;
  if (money(row.deposit_amount) > 0.004) return true;
  if (money(row.remainder_paid_amount) > 0.004) return true;
  if (text(row.deposit_sale_id) || text(row.remainder_sale_id)) return true;
  const status = text(row.status).toLocaleLowerCase('tr');
  return PAID_STATUSES.has(status);
}

export function visitPaymentCollected(
  rows: readonly UnpaidAppointmentMoneyRow[] | null | undefined,
): boolean {
  return (rows || []).some((row) => appointmentPaymentCollected(row));
}

/** Satış fişi tahsil edilmiş mi? Peşinat fişi de tahsilat sayılır. */
export function unpaidDeleteSaleCollected(sale: UnpaidAppointmentSaleRow | null | undefined): boolean {
  if (!sale) return false;
  const paymentStatus = text(sale.paymentStatus).toLocaleLowerCase('tr');
  if (
    paymentStatus === 'cancelled' ||
    paymentStatus === 'canceled' ||
    paymentStatus === 'void' ||
    paymentStatus === 'refunded'
  ) {
    return false;
  }
  if (money(sale.paidAmount) > 0.004) return true;
  if (sale.isDeposit === true && money(sale.total) > 0.004) return true;
  return (
    money(sale.total) > 0.004 &&
    (paymentStatus === 'paid' || paymentStatus === 'completed' || paymentStatus === 'closed')
  );
}

export function unpaidVisitAppointmentIdsToDelete(
  visitIds: readonly string[] | null | undefined,
  keptIds: readonly string[] | null | undefined,
): string[] {
  const kept = new Set(uniqueIds(keptIds || []).map((id) => id.toLowerCase()));
  return uniqueIds(visitIds || []).filter((id) => !kept.has(id.toLowerCase()));
}

export function canHardDeleteUnpaidVisit(
  rows: readonly UnpaidAppointmentMoneyRow[] | null | undefined,
): boolean {
  const list = rows || [];
  return list.length > 0 && !visitPaymentCollected(list);
}

export function rexAppointmentIdFromNotes(notes: unknown): string {
  const match = text(notes).match(/rex_appt:([0-9a-z-]{8,})/i);
  return match?.[1] ? text(match[1]) : '';
}

export function saleLinkedAppointmentIds(sale: UnpaidAppointmentSaleRow | null | undefined): string[] {
  if (!sale) return [];
  return uniqueIds([
    text(sale.appointmentId),
    text(sale.linkedAppointmentId),
    rexAppointmentIdFromNotes(sale.notes),
  ]);
}
