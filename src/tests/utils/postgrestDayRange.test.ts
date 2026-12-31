import { describe, expect, it } from 'vitest';
import { applyPostgrestInclusiveDayRange, nextCalendarDayYmd } from '../../utils/postgrestDayRange';

describe('postgrestDayRange', () => {
  it('bitiş gününün ertesi takvim gününü verir', () => {
    expect(nextCalendarDayYmd('2026-12-31')).toBe('2027-01-01');
    expect(nextCalendarDayYmd('2026-02-28')).toBe('2026-03-01');
  });

  it('başlangıç ve bitiş için bitiş gününü tam kapsar', () => {
    const query: Record<string, string> = {};
    applyPostgrestInclusiveDayRange(query, 'date', '2026-01-01', '2026-12-31');
    expect(query.and).toBe('(date.gte.2026-01-01,date.lt.2027-01-01)');
    expect(query.date).toBeUndefined();
  });
});
