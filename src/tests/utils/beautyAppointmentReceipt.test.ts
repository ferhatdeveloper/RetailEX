import { describe, expect, it } from 'vitest';
import {
  beautySaleReceiptByAppointmentId,
  resolveBeautyAppointmentReceiptNumber,
} from '../../utils/beautyAppointmentReceipt';
import type { BeautySale } from '../../types/beauty';

const APPT = '03a3ba42-72e9-4507-91a1-9e85830241fe';

function sale(partial: Partial<BeautySale>): BeautySale {
  return {
    id: 'sale-1',
    invoice_number: 'BEA-2026-00008',
    subtotal: 65000,
    discount: 0,
    tax: 0,
    total: 65000,
    payment_method: 'cash',
    payment_status: 'paid',
    paid_amount: 65000,
    remaining_amount: 0,
    created_at: '2026-12-22T11:52:34.000Z',
    ...partial,
  };
}

describe('randevu fiş numarası', () => {
  it('randevu alanında fiş yoksa bağlı satış fişini kullanır', () => {
    const map = beautySaleReceiptByAppointmentId([
      sale({ linked_appointment_id: APPT, notes: `rex_appt:${APPT}` }),
    ]);
    expect(resolveBeautyAppointmentReceiptNumber({
      id: APPT,
      remainder_sale_fiche_no: null,
      deposit_sale_fiche_no: null,
    }, map)).toBe('BEA-2026-00008');
  });

  it('randevu üzerindeki kalan fiş numarasını satış eşlemesinden önce yazar', () => {
    const map = beautySaleReceiptByAppointmentId([
      sale({ linked_appointment_id: APPT }),
    ]);
    expect(resolveBeautyAppointmentReceiptNumber({
      id: APPT,
      remainder_sale_fiche_no: 'BEA-2026-00099',
      deposit_sale_fiche_no: null,
    }, map)).toBe('BEA-2026-00099');
  });
});
