/**
 * Kasa listesi REST okuma yardımcıları.
 * Dar select listesi, 400 yeniden deneme ve peşinat REST eşlemesi.
 * Tutar / sign / peşinat tespit kuralları değişmez.
 */
import { describe, expect, it } from 'vitest';
import { detectReservationDepositFiches } from '../../utils/cashLineReservationDeposit';
import {
  CASH_LINES_LIST_ACTOR_COLUMNS,
  CASH_LINES_LIST_CORE_COLUMNS,
  buildCashLinesListSelect,
  mapRestSalesRowsForDepositCheck,
  shouldRetryCashLinesListSelectStar,
} from '../../services/api/kasa';

describe('buildCashLinesListSelect — kasa listesi dar select', () => {
  it('mapDbIslemToIslem, lookup, peşinat ve aktör kolonlarını içerir; * değildir', () => {
    const select = buildCashLinesListSelect();
    expect(select).not.toBe('*');
    for (const col of CASH_LINES_LIST_CORE_COLUMNS) {
      expect(select.split(',')).toContain(col);
    }
    for (const col of CASH_LINES_LIST_ACTOR_COLUMNS) {
      expect(select.split(',')).toContain(col);
    }
    expect(select.split(',')).not.toContain('olusturan');
    expect(select.split(',')).not.toContain('user_id');
    expect(select.split(',')).toContain('amount');
    expect(select.split(',')).toContain('sign');
    expect(select.split(',')).toContain('transaction_type');
    expect(select.split(',')).toContain('special_code');
    expect(select.split(',')).toContain('fiche_no');
  });
});

describe('shouldRetryCashLinesListSelectStar — eksik kolon 400', () => {
  it('PostgREST 400 için select=* yeniden denemesi ister', () => {
    expect(
      shouldRetryCashLinesListSelectStar(
        new Error('PostgREST GET /rex_001_01_cash_lines: 400 Bad Request — column cashier does not exist'),
      ),
    ).toBe(true);
  });

  it('PGRST204 / eksik kolon mesajında yeniden dener', () => {
    expect(shouldRetryCashLinesListSelectStar(new Error('PGRST204 Could not find the column'))).toBe(true);
  });

  it('401 / ağ hatasında yeniden denemez', () => {
    expect(
      shouldRetryCashLinesListSelectStar(
        new Error('PostgREST GET /rex_001_01_cash_lines: 401 Unauthorized'),
      ),
    ).toBe(false);
    expect(shouldRetryCashLinesListSelectStar(new Error('Failed to fetch'))).toBe(false);
  });
});

describe('mapRestSalesRowsForDepositCheck — peşinat REST eşlemesi', () => {
  it('fiche_no / is_deposit / notes alanlarını detectReservationDepositFiches ile aynı kurala verir', () => {
    const mapped = mapRestSalesRowsForDepositCheck([
      { fiche_no: 'BEA-2026-MUS0WBJT', is_deposit: true, notes: 'rex_appt:abc' },
      { fiche_no: 'BEA-2026-OLD', is_deposit: false, notes: 'deposit:1' },
      { fiche_no: 'BEA-2026-SALE', is_deposit: false, notes: 'normal satış' },
    ]);
    expect(mapped).toEqual([
      { fiche_no: 'BEA-2026-MUS0WBJT', is_deposit: true, notes: 'rex_appt:abc' },
      { fiche_no: 'BEA-2026-OLD', is_deposit: false, notes: 'deposit:1' },
      { fiche_no: 'BEA-2026-SALE', is_deposit: false, notes: 'normal satış' },
    ]);
    const deposit = detectReservationDepositFiches(
      ['BEA-2026-MUS0WBJT', 'BEA-2026-OLD', 'BEA-2026-SALE'],
      mapped,
    );
    expect(deposit.has('BEA-2026-MUS0WBJT')).toBe(true);
    expect(deposit.has('BEA-2026-OLD')).toBe(true);
    expect(deposit.has('BEA-2026-SALE')).toBe(false);
  });

  it('dizi olmayan REST yanıtını boş listeye çevirir', () => {
    expect(mapRestSalesRowsForDepositCheck(null)).toEqual([]);
    expect(mapRestSalesRowsForDepositCheck({ fiche_no: 'BEA-1' })).toEqual([]);
  });
});
