import { describe, expect, it } from 'vitest';
import {
  normalizeCashFlowCurrency,
  splitCashFlowByCurrency,
} from '../../utils/cashFlowMultiCurrency';

describe('normalizeCashFlowCurrency', () => {
  it('boş ve boşlukları temizler', () => {
    expect(normalizeCashFlowCurrency(null)).toBe('');
    expect(normalizeCashFlowCurrency('  usd ')).toBe('USD');
  });
});

describe('splitCashFlowByCurrency', () => {
  it('IQD satırını yalnızca IQD kolonlarına yazar', () => {
    expect(splitCashFlowByCurrency(100_000, 20_000, 'IQD')).toEqual({
      inflowIqd: 100_000,
      outflowIqd: 20_000,
      netIqd: 80_000,
      inflowUsd: 0,
      outflowUsd: 0,
      netUsd: 0,
    });
  });

  it('USD satırını yalnızca USD kolonlarına yazar', () => {
    expect(splitCashFlowByCurrency(50, 10, 'usd')).toEqual({
      inflowIqd: 0,
      outflowIqd: 0,
      netIqd: 0,
      inflowUsd: 50,
      outflowUsd: 10,
      netUsd: 40,
    });
  });

  it('aynı tutarı hem IQD hem USD net\'e yazmaz', () => {
    const iqd = splitCashFlowByCurrency(465_000, 0, 'IQD');
    const usd = splitCashFlowByCurrency(100, 0, 'USD');
    expect(iqd.inflowUsd + iqd.outflowUsd + iqd.netUsd).toBe(0);
    expect(usd.inflowIqd + usd.outflowIqd + usd.netIqd).toBe(0);
  });

  it('bilinmeyen / boş dövizde kolonlar sıfır kalır (kur çevirisi yok)', () => {
    expect(splitCashFlowByCurrency(1000, 100, '')).toEqual({
      inflowIqd: 0,
      outflowIqd: 0,
      netIqd: 0,
      inflowUsd: 0,
      outflowUsd: 0,
      netUsd: 0,
    });
    expect(splitCashFlowByCurrency(1000, 100, 'TRY').inflowIqd).toBe(0);
    expect(splitCashFlowByCurrency(1000, 100, 'TRY').inflowUsd).toBe(0);
  });
});
