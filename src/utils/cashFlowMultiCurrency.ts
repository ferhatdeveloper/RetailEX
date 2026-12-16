/**
 * Nakit akış — IQD / USD native kolonlar.
 *
 * Aynı hareket hem IQD hem USD net'e yazılmaz.
 * Kur çevirisi yok; satırın currency_code'suna göre ayrılır.
 */

export interface CashFlowMultiCurrencyAmounts {
  inflowIqd: number;
  outflowIqd: number;
  netIqd: number;
  inflowUsd: number;
  outflowUsd: number;
  netUsd: number;
}

export function normalizeCashFlowCurrency(code?: string | null): string {
  return String(code ?? '')
    .trim()
    .toUpperCase()
    .slice(0, 10);
}

const EMPTY: CashFlowMultiCurrencyAmounts = {
  inflowIqd: 0,
  outflowIqd: 0,
  netIqd: 0,
  inflowUsd: 0,
  outflowUsd: 0,
  netUsd: 0,
};

/**
 * Giriş/çıkış tutarını satır dövizine göre IQD veya USD kolonlarına yazar.
 * Diğer dövizler (TRY vb.) hiçbir IQD/USD kolonuna düşmez — çeviri yok.
 */
export function splitCashFlowByCurrency(
  inflow: number,
  outflow: number,
  currency?: string | null,
): CashFlowMultiCurrencyAmounts {
  const code = normalizeCashFlowCurrency(currency);
  const inflowAmt = Math.abs(Number(inflow) || 0);
  const outflowAmt = Math.abs(Number(outflow) || 0);
  const net = inflowAmt - outflowAmt;

  if (code === 'IQD') {
    return {
      ...EMPTY,
      inflowIqd: inflowAmt,
      outflowIqd: outflowAmt,
      netIqd: net,
    };
  }
  if (code === 'USD') {
    return {
      ...EMPTY,
      inflowUsd: inflowAmt,
      outflowUsd: outflowAmt,
      netUsd: net,
    };
  }
  return { ...EMPTY };
}
