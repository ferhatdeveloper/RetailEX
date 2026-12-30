import { describe, expect, it } from 'vitest';
import { CARI_EKSTRE_SALES_SELECT } from '../../services/api/suppliers';

describe('CARI_EKSTRE_SALES_SELECT', () => {
  it('does not request paid_amount (Aqua sales schema has no such column)', () => {
    expect(CARI_EKSTRE_SALES_SELECT.split(',')).not.toContain('paid_amount');
    expect(CARI_EKSTRE_SALES_SELECT).toContain('credit_amount');
    expect(CARI_EKSTRE_SALES_SELECT).toContain('payment_method');
  });
});
