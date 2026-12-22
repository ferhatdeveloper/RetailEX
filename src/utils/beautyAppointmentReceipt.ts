import type { BeautyAppointment, BeautySale } from '../types/beauty';

function cleanFiche(value: unknown): string {
  return String(value ?? '').trim();
}

function appointmentIdFromSale(sale: BeautySale): string {
  const linked = cleanFiche(sale.linked_appointment_id);
  if (linked) return linked;
  const notes = String(sale.notes ?? '');
  const tagged = notes.match(/(?:rex_appt|res_appt):([0-9a-f-]{36})/i);
  return tagged?.[1] ? String(tagged[1]) : '';
}

/** Randevu kimliği → satış fiş numarası. Aynı randevuda birden fazla fiş virgülle birleşir. */
export function beautySaleReceiptByAppointmentId(
  sales: readonly BeautySale[] | null | undefined,
): Map<string, string> {
  const grouped = new Map<string, string[]>();
  for (const sale of sales || []) {
    const appointmentId = appointmentIdFromSale(sale);
    const fiche = cleanFiche(sale.invoice_number);
    if (!appointmentId || !fiche) continue;
    const status = String(sale.payment_status ?? '').trim().toLowerCase();
    if (status === 'cancelled' || status === 'canceled' || status === 'void') continue;
    const list = grouped.get(appointmentId) ?? [];
    if (!list.includes(fiche)) list.push(fiche);
    grouped.set(appointmentId, list);
  }
  const out = new Map<string, string>();
  for (const [id, fiches] of grouped) out.set(id, fiches.join(', '));
  return out;
}

/** Randevu satırındaki fiş no: kalan/peşinat alanı, yoksa bağlı satış fişi. */
export function resolveBeautyAppointmentReceiptNumber(
  appointment: Pick<
    BeautyAppointment,
    'id' | 'remainder_sale_fiche_no' | 'deposit_sale_fiche_no'
  > | null | undefined,
  receiptByAppointmentId?: ReadonlyMap<string, string> | null,
): string {
  if (!appointment) return '';
  const fromAppointment = [
    cleanFiche(appointment.remainder_sale_fiche_no),
    cleanFiche(appointment.deposit_sale_fiche_no),
  ].filter(Boolean);
  const unique = Array.from(new Set(fromAppointment));
  if (unique.length > 0) return unique.join(', ');
  const id = cleanFiche(appointment.id);
  return id && receiptByAppointmentId ? cleanFiche(receiptByAppointmentId.get(id)) : '';
}
