import { describe, expect, it } from 'vitest';
import { translateGlAccountName } from '../../services/glAccountI18n';
import { cashAmountToFirmCurrency, moneyAccountForRegister } from '../../services/glFirmAmount';

describe('translateGlAccountName', () => {
  it('seed hesap adını Arapçaya çevirir', () => {
    expect(translateGlAccountName('120', 'ALICILAR (MÜŞTERİLER)', 'ar')).toBe('العملاء (المدينون)');
    expect(translateGlAccountName('100', 'KASA', 'en')).toBe('CASH');
  });

  it('özel hesap adını korur', () => {
    expect(translateGlAccountName('120', 'Özel Alıcılar', 'ar')).toBe('Özel Alıcılar');
  });
});

describe('cashAmountToFirmCurrency', () => {
  it('IQD kasa tutarını USD ana paraya çevirir', () => {
    expect(
      cashAmountToFirmCurrency({
        amount: 168050,
        cashCurrency: 'IQD',
        firmCurrency: 'USD',
        exchangeRate: 0.000595,
      }),
    ).toBe(99.99);
  });

  it('kuru 1 kalmış IQD satırında piyasa kurunu kullanır', () => {
    expect(
      cashAmountToFirmCurrency({
        amount: 1680.5,
        cashCurrency: 'IQD',
        firmCurrency: 'USD',
        exchangeRate: 1,
        fAmount: 1680.5,
        iqdPerFirm: 1680.5,
      }),
    ).toBe(1);
  });

  it('USD kasa tutarını olduğu gibi bırakır', () => {
    expect(
      cashAmountToFirmCurrency({
        amount: 350,
        cashCurrency: 'USD',
        firmCurrency: 'USD',
        exchangeRate: 1,
        fAmount: 350,
      }),
    ).toBe(350);
  });
});

describe('moneyAccountForRegister', () => {
  it('FIB banka, QI kart hesabına gider', () => {
    expect(moneyAccountForRegister({ registerName: 'حساب بنكي FIB' }).code).toBe('102');
    expect(moneyAccountForRegister({ registerName: 'بطاقة دفع - كي كارد', registerCode: '007- QI CARD' }).code).toBe('108');
    expect(moneyAccountForRegister({ registerName: 'KASA BRZEN IQD' }).code).toBe('100');
  });
});
