import { describe, expect, it } from 'vitest';
import {
  appointmentIdsClosedByOrphanPaidVisit,
  listPaidVisitRepairCandidates,
  resolveBeautyCheckoutLinkedAppointmentId,
} from '../../utils/beautyPaidVisitClose';

const SALE = 'sale-105';
const CUSTOMER = 'cust-1';
const A1 = 'apt-60000';
const A2 = 'apt-40000';
const A3 = 'apt-5000';
const GHOST = 'apt-missing';

const visit = [
  {
    id: A1,
    client_id: CUSTOMER,
    service_id: 'svc-full',
    sale_group_id: 'grp-1',
    status: 'scheduled',
    total_price: 60000,
    created_at: '2026-12-29T15:55:33.000Z',
  },
  {
    id: A2,
    client_id: CUSTOMER,
    service_id: 'svc-root',
    sale_group_id: 'grp-1',
    status: 'scheduled',
    total_price: 40000,
    created_at: '2026-12-29T15:55:33.000Z',
  },
  {
    id: A3,
    client_id: CUSTOMER,
    service_id: 'svc-brow',
    sale_group_id: 'grp-1',
    status: 'scheduled',
    total_price: 5000,
    created_at: '2026-12-29T15:55:34.000Z',
  },
];

const sale = {
  id: SALE,
  customerId: CUSTOMER,
  appointmentId: GHOST,
  linkedAppointmentId: GHOST,
  isDeposit: false,
  paidAmount: 105000,
  total: 105000,
  paymentStatus: 'paid',
  createdAt: '2026-12-29T15:55:41.000Z',
};

const items = [
  { saleId: SALE, itemId: 'svc-full', itemType: 'service' },
  { saleId: SALE, itemId: 'svc-root', itemType: 'service' },
  { saleId: SALE, itemId: 'svc-brow', itemType: 'service' },
];

describe('appointmentIdsClosedByOrphanPaidVisit', () => {
  it('kayıp bağlantılı ödenmiş fiş aynı ziyaretin üç açık randevusunu kapatır', () => {
    expect(appointmentIdsClosedByOrphanPaidVisit({
      appointments: visit,
      sales: [sale],
      items,
      knownAppointmentIds: new Set(visit.map((row) => row.id)),
    }).sort()).toEqual([A1, A2, A3].sort());
  });

  it('bağlı randevu duruyorsa kayıp eşleşme çalışmaz', () => {
    expect(appointmentIdsClosedByOrphanPaidVisit({
      appointments: visit,
      sales: [{ ...sale, appointmentId: A1, linkedAppointmentId: A1 }],
      items,
      knownAppointmentIds: new Set([A1, A2, A3]),
    })).toEqual([]);
  });

  it('peşinat fişi açık randevuyu kapatmaz', () => {
    expect(appointmentIdsClosedByOrphanPaidVisit({
      appointments: visit,
      sales: [{ ...sale, isDeposit: true }],
      items,
      knownAppointmentIds: new Set(visit.map((row) => row.id)),
    })).toEqual([]);
  });

  it('tutar tutmayan başka açık randevu kapanmaz', () => {
    const other = {
      id: 'apt-other',
      client_id: CUSTOMER,
      service_id: 'svc-full',
      sale_group_id: 'grp-other',
      status: 'scheduled',
      total_price: 15000,
      created_at: '2026-12-29T15:55:33.000Z',
    };
    const closed = appointmentIdsClosedByOrphanPaidVisit({
      appointments: [...visit, other],
      sales: [sale],
      items,
      knownAppointmentIds: new Set([...visit.map((row) => row.id), other.id]),
    });
    expect(closed).not.toContain('apt-other');
    expect(closed.sort()).toEqual([A1, A2, A3].sort());
  });
});

describe('listPaidVisitRepairCandidates', () => {
  it('kayıp bağlantılı ödenmiş fişi açık ziyaretle listeler', () => {
    const rows = listPaidVisitRepairCandidates({
      appointments: visit,
      sales: [{ ...sale, invoice_number: 'BEA-2026-00382' }],
      items,
      knownAppointmentIds: new Set(visit.map((row) => row.id)),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reason).toBe('missing_link');
    expect(rows[0]?.appointmentIds.sort()).toEqual([A1, A2, A3].sort());
    expect(rows[0]?.invoiceNumber).toBe('BEA-2026-00382');
  });

  it('bağlı randevu açık kaldıysa aynı grubu kapatılacak diye listeler', () => {
    const rows = listPaidVisitRepairCandidates({
      appointments: visit,
      sales: [{ ...sale, appointmentId: A1, linkedAppointmentId: A1, invoiceNumber: 'BEA-1' }],
      items,
      knownAppointmentIds: new Set([A1, A2, A3]),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reason).toBe('open_linked');
    expect(rows[0]?.appointmentIds.sort()).toEqual([A1, A2, A3].sort());
  });

  it('tamamlanmış randevuyu ve peşinat fişini listelemez', () => {
    const completed = visit.map((row) => ({ ...row, status: 'completed' }));
    expect(listPaidVisitRepairCandidates({
      appointments: completed,
      sales: [{ ...sale, appointmentId: A1, linkedAppointmentId: A1 }],
      items,
      knownAppointmentIds: new Set(completed.map((row) => row.id)),
    })).toEqual([]);
    expect(listPaidVisitRepairCandidates({
      appointments: visit,
      sales: [{ ...sale, isDeposit: true }],
      items,
      knownAppointmentIds: new Set(visit.map((row) => row.id)),
    })).toEqual([]);
  });

  it('bağlı randevu kapalıyken aynı gruptaki ödenmiş açık kalemi listeler', () => {
    const mixed = visit.map((row, index) => (
      index === 0 ? { ...row, status: 'completed' } : row
    ));
    const rows = listPaidVisitRepairCandidates({
      appointments: mixed,
      sales: [{ ...sale, appointmentId: A1, linkedAppointmentId: A1, invoiceNumber: 'BEA-MIX' }],
      items,
      knownAppointmentIds: new Set(mixed.map((row) => row.id)),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.appointmentIds.sort()).toEqual([A2, A3].sort());
  });

  it('iptal randevuyu kapatılacak satıra almaz', () => {
    const cancelled = visit.map((row) => ({ ...row, status: 'cancelled' }));
    expect(listPaidVisitRepairCandidates({
      appointments: cancelled,
      sales: [{ ...sale, appointmentId: A1, linkedAppointmentId: A1 }],
      items,
      knownAppointmentIds: new Set(cancelled.map((row) => row.id)),
    })).toEqual([]);
  });
});

describe('resolveBeautyCheckoutLinkedAppointmentId', () => {
  it('kayıp mevcut kimlik yerine sepet satırındaki gerçek randevuyu seçer', () => {
    expect(resolveBeautyCheckoutLinkedAppointmentId({
      existingAppointmentId: GHOST,
      lineAppointmentIds: [A1, A2],
      knownAppointmentIds: new Set([A1, A2, A3]),
    })).toBe(A1);
  });
});
