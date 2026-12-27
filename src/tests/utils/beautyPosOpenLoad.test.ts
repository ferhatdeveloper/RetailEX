import { describe, expect, it } from 'vitest';
import {
    shouldSkipBeautyPosProductCatalogLoad,
    sortBeautyCustomersByNameTr,
} from '../../utils/beautyPosOpenLoad';
import { overlayBeautyCustomerDetailBalance } from '../../utils/beautyCustomerDetailLedgerBalance';

describe('beautyPosOpenLoad', () => {
    it('katalog doluysa ürün getAll atlanır, boşsa yüklenir', () => {
        expect(shouldSkipBeautyPosProductCatalogLoad(0)).toBe(false);
        expect(shouldSkipBeautyPosProductCatalogLoad(1)).toBe(true);
        expect(shouldSkipBeautyPosProductCatalogLoad(15000)).toBe(true);
    });

    it('müşteri listesini Türkçe ada göre sıralar, overlay kullanmaz', () => {
        const sorted = sortBeautyCustomersByNameTr([
            { id: '2', name: 'Şule' },
            { id: '1', name: 'Ayşe' },
            { id: '3', name: 'İpek' },
        ]);
        expect(sorted.map((c) => c.name)).toEqual(['Ayşe', 'İpek', 'Şule']);
    });
});

describe('overlayBeautyCustomerDetailBalance', () => {
    it('defter overlay sayısı varsa onu kullanır, yoksa kart snapshot kalır', () => {
        expect(overlayBeautyCustomerDetailBalance(-40, 0)).toBe(0);
        expect(overlayBeautyCustomerDetailBalance(-40, -12500)).toBe(-12500);
        expect(overlayBeautyCustomerDetailBalance(-40, null)).toBe(-40);
        expect(overlayBeautyCustomerDetailBalance(undefined, null)).toBe(0);
    });
});
