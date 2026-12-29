/**
 * GL yevmiye tutarını firma ana parasına çevirir.
 *
 * Kasa satırında amount kasa dövizindedir. Firma USD iken IQD tutarı
 * olduğu gibi yazılırsa mizan bakiyesi kasa kartıyla uyuşmaz.
 */

export function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function normalizeCurrency(raw: unknown, fallback = 'USD'): string {
  const c = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (!c || c === 'YEREL' || c === 'LOCAL') return fallback;
  return c;
}

/**
 * Kasa dövizi → firma ana parası.
 * exchange_rate: 1 kasa dövizi kaç ana para (IQD→USD için ~0.0006).
 * Kur 1 kalmış IQD satırında piyasa kuru (1 USD = N IQD) kullanılır.
 */
export function cashAmountToFirmCurrency(input: {
  amount: number;
  cashCurrency?: string | null;
  firmCurrency?: string | null;
  exchangeRate?: number | null;
  fAmount?: number | null;
  /** 1 firma dövizi = kaç IQD (exchange_rates.buy_rate) */
  iqdPerFirm?: number | null;
}): number {
  const amount = Math.abs(Number(input.amount) || 0);
  if (!(amount > 0)) return 0;

  const firm = normalizeCurrency(input.firmCurrency, 'USD');
  const cash = normalizeCurrency(input.cashCurrency, firm);
  if (cash === firm) return roundMoney(amount);

  const rate = Number(input.exchangeRate);
  if (Number.isFinite(rate) && rate > 0 && Math.abs(rate - 1) > 1e-9) {
    if (rate < 1) return roundMoney(amount * rate);
    if (rate > 20) return roundMoney(amount / rate);
    return roundMoney(amount * rate);
  }

  const f = Math.abs(Number(input.fAmount) || 0);
  if (f > 0 && f < amount * 0.2) return roundMoney(f);

  const iqdPer = Number(input.iqdPerFirm);
  if (cash === 'IQD' && firm === 'USD' && Number.isFinite(iqdPer) && iqdPer > 20) {
    return roundMoney(amount / iqdPer);
  }
  if (cash === 'USD' && firm === 'IQD' && Number.isFinite(iqdPer) && iqdPer > 20) {
    return roundMoney(amount * iqdPer);
  }

  return roundMoney(amount);
}

export function moneyAccountForRegister(input: {
  registerName?: string | null;
  registerCode?: string | null;
  paymentMethod?: string | null;
}): { code: string; name: string } {
  const blob = `${input.registerName || ''} ${input.registerCode || ''} ${input.paymentMethod || ''}`.toLowerCase();
  if (
    blob.includes('qi') ||
    blob.includes('kart') ||
    blob.includes('card') ||
    blob.includes('بطاقة')
  ) {
    return { code: '108', name: 'KREDİ KARTI ALACAKLARI' };
  }
  if (blob.includes('fib') || blob.includes('bank') || blob.includes('havale') || blob.includes('eft')) {
    return { code: '102', name: 'BANKALAR' };
  }
  return { code: '100', name: 'KASA' };
}
