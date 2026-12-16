import { describe, expect, it } from 'vitest';
import {
  buildProfitLossOperatingExpenses,
  profitLossNetProfit,
} from '../../utils/profitLossOperatingExpenses';
import type { Expense } from '../../services/api/expenses';
import type { KasaIslemi } from '../../services/api/kasa';

function expense(partial: Partial<Expense> & Pick<Expense, 'id' | 'amount' | 'category'>): Expense {
  return {
    description: partial.description || 'test',
    payment_method: 'cash',
    store_id: '',
    expense_date: '2026-11-01',
    created_by: '',
    firm_nr: '001',
    ...partial,
  };
}

describe('profitLossOperatingExpenses', () => {
  it('net kâr = brüt kâr − OpEx', () => {
    expect(profitLossNetProfit(1000, 250)).toBe(750);
    expect(profitLossNetProfit(100, 150)).toBe(-50);
  });

  it('kategoriye göre OpEx toplar; kuru bilinen IQD ana paraya çevrilir', () => {
    const expenses: Expense[] = [
      expense({
        id: 'e1',
        category: 'KIRA',
        amount: 1500,
        currency_code: 'USD',
        exchange_rate: 1,
      }),
      expense({
        id: 'e2',
        category: 'MAAS',
        amount: 300_000,
        currency_code: 'IQD',
        exchange_rate: 1 / 1500,
        cash_line_id: 'cl-1',
      }),
    ];
    const cash: KasaIslemi[] = [];
    const summary = buildProfitLossOperatingExpenses({
      expenses,
      cashLines: cash,
      baseCurrency: 'USD',
      translate: (k) => k,
    });
    expect(summary.totalOpEx).toBeCloseTo(1500 + 200, 5);
    expect(summary.rows.length).toBeGreaterThanOrEqual(2);
  });

  it('kur yoksa yabancı tutarı ana para diye eklemez', () => {
    const summary = buildProfitLossOperatingExpenses({
      expenses: [
        expense({
          id: 'e3',
          category: 'DIGER',
          amount: 68_000,
          currency_code: 'IQD',
          exchange_rate: null,
        }),
      ],
      cashLines: [],
      baseCurrency: 'USD',
    });
    expect(summary.totalOpEx).toBe(0);
    expect(summary.rows).toEqual([]);
  });

  it('CH_ODEME ve KASA_CIKIS OpEx’e girmez; GIDER_PUSULASI ve MAAS_ODEME girer', () => {
    const expenses: Expense[] = [
      expense({
        id: 'e-gider',
        category: 'KIRA',
        amount: 100,
        currency_code: 'USD',
        exchange_rate: 1,
        description: 'Gider Yönetimi kira',
      }),
    ];
    const cash: KasaIslemi[] = [
      {
        id: 'cl-ch',
        islem_tipi: 'CH_ODEME',
        tutar: 500,
        islem_tarihi: '2026-11-02',
        islem_aciklamasi: 'Cari ödeme',
        doviz_kodu: 'USD',
        exchange_rate: 1,
      } as KasaIslemi,
      {
        id: 'cl-kasa',
        islem_tipi: 'KASA_CIKIS',
        tutar: 800,
        islem_tarihi: '2026-11-02',
        islem_aciklamasi: 'Sabit kıymet / drawings',
        doviz_kodu: 'USD',
        exchange_rate: 1,
      } as KasaIslemi,
      {
        id: 'cl-avans',
        islem_tipi: 'AVANS_ODEME',
        tutar: 200,
        islem_tarihi: '2026-11-02',
        islem_aciklamasi: 'Personel avansı',
        doviz_kodu: 'USD',
        exchange_rate: 1,
      } as KasaIslemi,
      {
        id: 'cl-gider',
        islem_tipi: 'GIDER_PUSULASI',
        tutar: 50,
        islem_tarihi: '2026-11-03',
        islem_aciklamasi: 'Elektrik pusulası',
        doviz_kodu: 'USD',
        exchange_rate: 1,
      } as KasaIslemi,
      {
        id: 'cl-maas',
        islem_tipi: 'MAAS_ODEME',
        tutar: 75,
        islem_tarihi: '2026-11-03',
        islem_aciklamasi: 'Maaş ödemesi',
        doviz_kodu: 'USD',
        exchange_rate: 1,
      } as KasaIslemi,
    ];
    const summary = buildProfitLossOperatingExpenses({
      expenses,
      cashLines: cash,
      baseCurrency: 'USD',
    });
    // OpEx = Gider Yönetimi 100 + GIDER_PUSULASI 50 + MAAS_ODEME 75 = 225
    // CH_ODEME / KASA_CIKIS / AVANS_ODEME hariç
    expect(summary.totalOpEx).toBeCloseTo(225, 5);
    const notes = summary.rows.map((r) => r.categoryKey);
    expect(notes.some((k) => k.includes('CH_ODEME') || k === 'CARİ ÖDEME' || k === 'CARI ODEME')).toBe(false);
  });
});
