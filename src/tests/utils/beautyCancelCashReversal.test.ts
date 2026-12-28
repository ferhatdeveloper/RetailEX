import { describe, expect, it } from 'vitest';
import {
  beautyCancelledMainSaleFiches,
  beautyCancelledSaleShouldReverseCash,
} from '../../utils/beautyCancelCashReversal';

describe('beautyCancelledSaleShouldReverseCash', () => {
  it('ana satış iptalinde kasayı geri alır', () => {
    expect(beautyCancelledSaleShouldReverseCash({ is_deposit: false })).toBe(true);
    expect(beautyCancelledSaleShouldReverseCash({})).toBe(true);
  });

  it('peşinat iptalinde kasa avans olarak kalır', () => {
    expect(beautyCancelledSaleShouldReverseCash({ is_deposit: true })).toBe(false);
    expect(beautyCancelledSaleShouldReverseCash({ isDeposit: true })).toBe(false);
  });
});

describe('beautyCancelledMainSaleFiches', () => {
  it('yalnız ana satış fiş numaralarını tekilleştirir', () => {
    expect(
      beautyCancelledMainSaleFiches([
        { invoice_number: 'BEA-2026-1', is_deposit: false },
        { invoice_number: 'BEA-2026-1', is_deposit: false },
        { invoice_number: 'BEA-2026-DEP', is_deposit: true },
        { invoiceNumber: 'BEA-2026-2' },
        { invoice_number: '  ' },
      ]),
    ).toEqual(['BEA-2026-1', 'BEA-2026-2']);
  });
});
