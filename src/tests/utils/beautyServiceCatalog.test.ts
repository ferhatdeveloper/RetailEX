import { describe, expect, it } from 'vitest';
import { isBeautyServiceCatalogActive } from '../../utils/beautyServiceCatalog';

describe('isBeautyServiceCatalogActive', () => {
    it('pasif kartı katalog listesinden düşürür', () => {
        expect(isBeautyServiceCatalogActive({ is_active: false })).toBe(false);
        expect(isBeautyServiceCatalogActive({ is_active: true })).toBe(true);
        expect(isBeautyServiceCatalogActive({ is_active: null })).toBe(true);
        expect(isBeautyServiceCatalogActive({})).toBe(true);
        expect(isBeautyServiceCatalogActive(null)).toBe(true);
    });
});
