import { AppointmentStatus } from '../types/beauty';

/**
 * POS tahsilatı kapanınca randevu durumu.
 * Yalnız peşinat hizmeti kapatmaz. Gelecek tarih peşinatta planlı kalır.
 * Satış fişi yazılıp ödeme alındıysa randevu tarihi gelecekte olsa da tamamlanır.
 */
export function appointmentStatusAfterPosPayment(input: {
  appointmentDate: string;
  today: string;
  /** Peşinat. Hizmet satış fişi bu turda kapanmıyor. */
  prepaymentOnly: boolean;
}): AppointmentStatus {
  if (!input.prepaymentOnly) return AppointmentStatus.COMPLETED;
  const appointmentDate = String(input.appointmentDate || '').slice(0, 10);
  const today = String(input.today || '').slice(0, 10);
  const future = Boolean(appointmentDate && today && appointmentDate > today);
  return future ? AppointmentStatus.SCHEDULED : AppointmentStatus.PRE_PAID;
}

const TERMINAL_APPOINTMENT = new Set([
  'completed',
  'closed',
  'cancelled',
  'canceled',
  'no_show',
  'no-show',
  'void',
]);

export interface PostedServiceSaleRow {
  appointmentId?: string | null;
  isDeposit?: boolean | null;
  cancelled?: boolean | null;
  paidAmount?: number | null;
  total?: number | null;
  paymentStatus?: string | null;
  notes?: string | null;
}

function money(value: unknown): number {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

/** Hizmet satış fişi. Peşinat fişi randevuyu kapatmaz. */
export function postedServiceSaleClosesAppointment(sale: PostedServiceSaleRow): boolean {
  if (sale.isDeposit === true || sale.cancelled === true) return false;
  const notes = String(sale.notes ?? '');
  if (/deposit:1(?:\||$)/i.test(notes)) return false;
  const paymentStatus = String(sale.paymentStatus ?? '').trim().toLowerCase();
  if (paymentStatus === 'cancelled' || paymentStatus === 'canceled' || paymentStatus === 'void' || paymentStatus === 'refunded') {
    return false;
  }
  if (Math.abs(money(sale.paidAmount)) > 0.004) return true;
  const total = Math.abs(money(sale.total));
  return total > 0.004 && (paymentStatus === 'paid' || paymentStatus === 'completed' || paymentStatus === 'closed');
}

/**
 * Açık randevu, bağlı hizmet satış fişi varsa kapanır.
 * Peşinat fişi ve iptal fişi kapatmaz. Tamamlanmış kayıt tekrar yazılmaz.
 */
export function appointmentIdsClosedByServiceSale(
  appointments: ReadonlyArray<{ id?: string | null; status?: string | null }>,
  sales: ReadonlyArray<PostedServiceSaleRow>,
): string[] {
  const open = new Set<string>();
  for (const appointment of appointments) {
    const id = String(appointment.id ?? '').trim();
    if (!id) continue;
    const status = String(appointment.status ?? '').trim().toLowerCase();
    if (TERMINAL_APPOINTMENT.has(status)) continue;
    open.add(id);
  }
  const hit = new Set<string>();
  for (const sale of sales) {
    if (!postedServiceSaleClosesAppointment(sale)) continue;
    const id = String(sale.appointmentId ?? '').trim();
    if (open.has(id)) hit.add(id);
  }
  return [...hit];
}

const SKIP_STATUS_WHEN_CLOSING_VISIT = new Set([
  'cancelled',
  'canceled',
  'no_show',
  'no-show',
  'void',
]);

/**
 * POS tahsilatı / hizmet kapanışında aynı ziyaretin (sale_group veya sepet satırları)
 * tüm açık randevu id'leri. Takvim kuyruk kartı yalnızca hepsi completed olunca yeşile döner.
 */
export function beautyVisitAppointmentIdsForStatus(input: {
  primaryId?: string | null;
  lineAppointmentIds?: ReadonlyArray<string | null | undefined>;
  saleGroupId?: string | null;
  pool?: ReadonlyArray<{
    id?: string | null;
    sale_group_id?: string | null;
    status?: string | null;
  }>;
}): string[] {
  const ids = new Set<string>();
  const primary = String(input.primaryId ?? '').trim();
  if (primary) ids.add(primary);
  for (const raw of input.lineAppointmentIds ?? []) {
    const id = String(raw ?? '').trim();
    if (id) ids.add(id);
  }
  const groupId = String(input.saleGroupId ?? '').trim() || primary;
  if (groupId && input.pool?.length) {
    for (const row of input.pool) {
      const id = String(row.id ?? '').trim();
      if (!id) continue;
      const rowGroup = String(row.sale_group_id ?? '').trim();
      const inVisit = id === groupId || rowGroup === groupId || (primary && id === primary);
      if (!inVisit) continue;
      const status = String(row.status ?? '').trim().toLowerCase();
      if (SKIP_STATUS_WHEN_CLOSING_VISIT.has(status)) continue;
      ids.add(id);
    }
  }
  return [...ids];
}
