/**
 * Borçlu / alacaklı rapor satırı.
 * Web `isCariDebtorsReportRow` / `isCariCreditorsReportRow` ile aynı işaret:
 * borçlu = müşteri + bakiye; alacaklı = müşteri −, tedarikçi/personel +.
 */

export function isDebtorsReportRow(cardType: string, balance: number): boolean {
  return cardType === 'customer' && balance > 0.009;
}

export function isCreditorsReportRow(cardType: string, balance: number): boolean {
  if (!(Math.abs(balance) > 0.009)) return false;
  if (cardType === 'customer') return balance < -0.009;
  if (cardType === 'supplier' || cardType === 'employee') return balance > 0.009;
  return false;
}
