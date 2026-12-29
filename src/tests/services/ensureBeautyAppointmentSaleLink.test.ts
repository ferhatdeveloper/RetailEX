import { describe, expect, it } from 'vitest';
import { sqlNeedsBeautyAppointmentSaleLink } from '../../services/ensureBeautyAppointmentSaleLink';

describe('ensureBeautyAppointmentSaleLink', () => {
  it('randevu kalan satış kolonunu okuyan SQL için şema tamamlaması gerekir', () => {
    expect(
      sqlNeedsBeautyAppointmentSaleLink(
        'SELECT ba.remainder_sale_id FROM beauty_appointments ba',
      ),
    ).toBe(true);
    expect(
      sqlNeedsBeautyAppointmentSaleLink(
        'SELECT ba.deposit_amount FROM beauty_appointments ba',
      ),
    ).toBe(false);
    expect(sqlNeedsBeautyAppointmentSaleLink('SELECT remainder_sale_id FROM sales')).toBe(false);
  });
});
