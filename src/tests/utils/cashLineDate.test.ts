import { describe, expect, it } from 'vitest';
import { normalizeCashLineTimestamptz } from '../../utils/cashLineDate';

describe('normalizeCashLineTimestamptz', () => {
  it('Türkçe gg.aa.yyyy tarihi TIMESTAMPTZ ISO yapar', () => {
    expect(normalizeCashLineTimestamptz('23.12.2026')).toBe('2026-12-23T00:00:00.000Z');
  });

  it('yalnızca tarih olan YYYY-MM-DD değerini gece yarısı UTC yapar', () => {
    expect(normalizeCashLineTimestamptz('2026-12-23')).toBe('2026-12-23T00:00:00.000Z');
  });

  it('PostgREST ISO damgasını korur', () => {
    expect(normalizeCashLineTimestamptz('2026-12-23T08:53:44.58267+00:00')).toBe(
      '2026-12-23T08:53:44.582Z',
    );
  });

  it('Date nesnesini ISO yapar', () => {
    expect(normalizeCashLineTimestamptz(new Date('2026-12-23T00:00:00.000Z'))).toBe(
      '2026-12-23T00:00:00.000Z',
    );
  });
});
