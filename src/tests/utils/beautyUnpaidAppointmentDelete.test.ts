import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  appointmentPaymentCollected,
  canHardDeleteUnpaidVisit,
  saleLinkedAppointmentIds,
  unpaidDeleteSaleCollected,
  unpaidVisitAppointmentIdsToDelete,
  visitPaymentCollected,
} from '../../utils/beautyUnpaidAppointmentDelete';

describe('beautyUnpaidAppointmentDelete', () => {
  it('ödeme alınmamış randevu tam silinebilir', () => {
    expect(appointmentPaymentCollected({
      id: 'a',
      status: 'scheduled',
      deposit_amount: 0,
      remainder_paid_amount: 0,
    })).toBe(false);
    expect(canHardDeleteUnpaidVisit([
      { id: 'a', status: 'confirmed', deposit_amount: 0, remainder_paid_amount: 0 },
      { id: 'b', status: 'scheduled', deposit_amount: 0 },
    ])).toBe(true);
  });

  it('peşinat, kalan ödeme, peşin durum veya fiş varsa silinmez', () => {
    expect(appointmentPaymentCollected({ deposit_amount: 5000 })).toBe(true);
    expect(appointmentPaymentCollected({ remainder_paid_amount: 1000 })).toBe(true);
    expect(appointmentPaymentCollected({ status: 'pre_paid' })).toBe(true);
    expect(appointmentPaymentCollected({ status: 'completed' })).toBe(true);
    expect(appointmentPaymentCollected({ deposit_sale_id: 'sale-1' })).toBe(true);
    expect(appointmentPaymentCollected({ remainder_sale_id: 'sale-2' })).toBe(true);
    expect(visitPaymentCollected([
      { id: 'a', status: 'scheduled', deposit_amount: 0 },
      { id: 'b', status: 'scheduled', deposit_amount: 2500 },
    ])).toBe(true);
    expect(canHardDeleteUnpaidVisit([
      { id: 'a', status: 'scheduled', deposit_amount: 0 },
      { id: 'b', status: 'pre_paid' },
    ])).toBe(false);
  });

  it('sepetten çıkan kayıtlı satır kimlikleri silinir, kalanlar durur', () => {
    expect(unpaidVisitAppointmentIdsToDelete(['a', 'b', 'c'], ['a', 'c'])).toEqual(['b']);
    expect(unpaidVisitAppointmentIdsToDelete(['a', 'b'], [])).toEqual(['a', 'b']);
    expect(unpaidVisitAppointmentIdsToDelete(['a'], ['a'])).toEqual([]);
  });

  it('ödenmiş hizmet fişi ve peşinat fişi tahsilat sayılır; bekleyen fiş sayılmaz', () => {
    expect(unpaidDeleteSaleCollected({
      paidAmount: 0,
      total: 25000,
      paymentStatus: 'pending',
    })).toBe(false);
    expect(unpaidDeleteSaleCollected({
      paidAmount: 25000,
      total: 25000,
      paymentStatus: 'paid',
    })).toBe(true);
    expect(unpaidDeleteSaleCollected({
      isDeposit: true,
      paidAmount: 5000,
      total: 5000,
      paymentStatus: 'paid',
    })).toBe(true);
    expect(unpaidDeleteSaleCollected({
      paidAmount: 0,
      total: 25000,
      paymentStatus: 'cancelled',
    })).toBe(false);
  });

  it('fiş bağını randevu id veya rex_appt notundan okur', () => {
    expect(saleLinkedAppointmentIds({
      linkedAppointmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      notes: 'rex_appt:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb | ürün',
    })).toEqual([
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ]);
  });

  it('POS Güncelle ödenmemiş silinen satırı hard-delete eder', () => {
    const src = readFileSync('src/components/beauty/components/AppointmentPOS.tsx', 'utf8');
    expect(src).toContain('deleteUnpaidAppointments');
    expect(src).toContain('openedVisitAppointmentIdsRef');
    expect(src).toContain('canHardDeleteEmptyUnpaidVisit');
    expect(src).toContain('unpaidVisitAppointmentIdsToDelete');
    const service = readFileSync('src/services/beautyService.ts', 'utf8');
    expect(service).toContain('async deleteUnpaidAppointments');
    expect(service).toContain('UNPAID_APPOINTMENT_PAYMENT_COLLECTED');
  });
});
