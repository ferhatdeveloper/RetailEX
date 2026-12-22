/**
 * Güzellik nakit satışı düzenlenip kaydedilince kasa satırı silinip
 * geri yazılmadan kalmamalı. Veresiyeye bilinçli geçiş kasayı geri koymaz.
 */
import { describe, expect, it } from 'vitest';
import { hydrateInvoiceEditPaymentRows } from '../../utils/invoiceHeaderFields';
import {
  invoiceShouldPostMixedPrepaidTahsilat,
  invoiceStillPostsCashRegister,
  keepExistingCashPaymentsOnInvoiceUpdate,
} from '../../services/api/invoices';

const MERKEZ = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const beautyCashInvoice = {
  payment_method: 'cash',
  notes: 'GüzellikPOS|beauty_sale_id:sale-1|randevu',
  header_fields: {
    source: 'pos',
    payments: [
      {
        method: 'cash',
        amount: 20000,
        currency: 'IQD',
        cash_register_id: MERKEZ,
      },
    ],
  },
};

describe('fatura düzenlemesi nakit kasa satırını korur', () => {
  it('POS header_fields.payments düzenleme formuna yüklenir', () => {
    const rows = hydrateInvoiceEditPaymentRows({
      payment_method: 'cash',
      header_fields: beautyCashInvoice.header_fields,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.method).toBe('cash');
    expect(rows[0]?.amount).toBe(20000);
    expect(rows[0]?.cashRegisterId).toBe(MERKEZ);
  });

  it('nakit güzellik faturası kasa satırı yazmaya devam eder', () => {
    expect(invoiceStillPostsCashRegister(beautyCashInvoice)).toBe(true);
  });

  it('veresiye fatura kasa satırı yazmaz', () => {
    expect(invoiceStillPostsCashRegister({
      payment_method: 'veresiye',
      header_fields: { payments: [{ method: 'credit', amount: 20000 }] },
    })).toBe(false);
  });

  it('düzenle kaydı boş ödeme gönderirse önceki nakit satırı korunur', () => {
    const kept = keepExistingCashPaymentsOnInvoiceUpdate(beautyCashInvoice, {
      payment_method: 'cash',
      header_fields: { source: 'invoice_form', payments: [] },
    });
    const payments = (kept.header_fields as { payments: Array<{ amount: number; cash_register_id: string }> }).payments;
    expect(payments).toHaveLength(1);
    expect(payments[0]?.amount).toBe(20000);
    expect(payments[0]?.cash_register_id).toBe(MERKEZ);
    expect(invoiceStillPostsCashRegister(kept)).toBe(true);
  });

  it('ödeme tipi boş ama tahsilat kapalı güzellik faturası kasa yazar', () => {
    expect(invoiceStillPostsCashRegister({
      payment_method: null,
      total_amount: 20000,
      paid_amount: 20000,
      credit_amount: 0,
      header_fields: {},
    })).toBe(true);
  });

  it('düzenle kaydı açık cari gönderse de tahsilatı kapalı faturanın nakitini korur', () => {
    const kept = keepExistingCashPaymentsOnInvoiceUpdate({
      payment_method: null,
      total_amount: 20000,
      paid_amount: 20000,
      credit_amount: 0,
      header_fields: {},
    }, {
      payment_method: 'veresiye',
      credit_amount: 0,
      header_fields: { source: 'invoice_form', payments: [] },
    });
    expect(kept.payment_method).toBe('cash');
    expect(invoiceStillPostsCashRegister(kept)).toBe(true);
  });

  it('kullanıcı veresiyeye çekerse önceki nakit ödeme geri yazılmaz', () => {
    const kept = keepExistingCashPaymentsOnInvoiceUpdate(beautyCashInvoice, {
      payment_method: 'veresiye',
      header_fields: { source: 'invoice_form', payments: [] },
    });
    const payments = (kept.header_fields as { payments: unknown[] }).payments;
    expect(payments).toEqual([]);
    expect(invoiceStillPostsCashRegister(kept)).toBe(false);
  });

  it('güzellik POS karma tahsilatı oluşturmada fatura yazıcısı atlar', () => {
    expect(invoiceShouldPostMixedPrepaidTahsilat({
      notes: beautyCashInvoice.notes,
      source: 'invoice',
      header_fields: {
        source: 'pos',
        payments: [
          { method: 'cash', amount: 10000 },
          { method: 'credit', amount: 10000 },
        ],
      },
    })).toBe(false);
  });
});
