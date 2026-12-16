/**
 * UPDATE sales.date — backdate / fatura tarihi düzenleme regresyonu.
 * Form `invoice_date` gönderir; API `sales.date` yazmalı ve gün değişince ledger resync tetiklenmeli.
 */
import { describe, expect, it } from 'vitest';
import {
  invoiceUpdateNeedsLedgerResync,
  resolveInvoiceSalesDateForWrite,
} from './invoices';

describe('resolveInvoiceSalesDateForWrite', () => {
  it('created_at varsa onu tercih eder (create SQL ile aynı)', () => {
    expect(
      resolveInvoiceSalesDateForWrite({
        created_at: '2026-03-10T14:22:01.000Z',
        invoice_date: '2026-03-01',
      }),
    ).toBe('2026-03-10T14:22:01.000Z');
  });

  it('yalnızca invoice_date (YYYY-MM-DD) → sales.date yazılır', () => {
    expect(resolveInvoiceSalesDateForWrite({ invoice_date: '2026-03-01' })).toBe(
      '2026-03-01',
    );
  });

  it('boş / yok → null (patchBody.date eklenmez)', () => {
    expect(resolveInvoiceSalesDateForWrite({})).toBeNull();
    expect(resolveInvoiceSalesDateForWrite({ invoice_date: '  ' })).toBeNull();
  });
});

describe('invoiceUpdateNeedsLedgerResync', () => {
  it('items dizisi varsa her zaman resync', () => {
    expect(
      invoiceUpdateNeedsLedgerResync({ items: [], invoice_date: '2026-03-01' }, {
        invoice_date: '2026-03-01',
      }),
    ).toBe(true);
  });

  it('fatura günü değiştiyse items olmasa da resync (cash_lines / hareket tarihi)', () => {
    expect(
      invoiceUpdateNeedsLedgerResync(
        { invoice_date: '2026-02-15' },
        { invoice_date: '2026-03-01T12:00:00.000Z' },
      ),
    ).toBe(true);
  });

  it('aynı takvim günü → yalnızca date yazımı; ledger resync yok', () => {
    expect(
      invoiceUpdateNeedsLedgerResync(
        { invoice_date: '2026-03-01' },
        { invoice_date: '2026-03-01T09:30:00.000Z' },
      ),
    ).toBe(false);
  });

  it('invoice_date yoksa resync yok', () => {
    expect(
      invoiceUpdateNeedsLedgerResync({ status: 'completed' }, { invoice_date: '2026-03-01' }),
    ).toBe(false);
  });
});
