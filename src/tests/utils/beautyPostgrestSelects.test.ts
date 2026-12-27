import { describe, expect, it, vi } from 'vitest';
import {
    BEAUTY_APPOINTMENT_RANGE_SELECT,
    BEAUTY_DEVICES_CATALOG_SELECT,
    BEAUTY_PACKAGES_CATALOG_SELECT,
    BEAUTY_PGREST_ID_CHUNK,
    BEAUTY_LAST_TREATMENT_SELECT,
    BEAUTY_SALE_ITEMS_DAY_SELECT,
    BEAUTY_SALE_LABEL_ITEMS_SELECT,
    BEAUTY_SALE_LABEL_SALES_SELECT,
    BEAUTY_SALES_DAY_SELECT,
    BEAUTY_SURVEY_APPOINTMENT_SELECT,
    BEAUTY_SERVICES_CATALOG_SELECT,
    BEAUTY_SPECIALISTS_CATALOG_SELECT,
    CUSTOMERS_NAME_PHONE_SELECT,
    ERP_SERVICES_CATALOG_SELECT,
    PRODUCTS_SERVICE_CATALOG_SELECT,
    chunkBeautyPostgrestIds,
    fetchBeautyPostgrestChunksParallel,
    filterBeautyPostgrestUuidIds,
    isBeautyCancelledPaymentStatus,
    isBeautySalePaidStatus,
    isCariAvansOpenOrApplied,
    isPostgrestMissingColumnError,
} from '../../utils/beautyPostgrestSelects';

const ID = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

describe('beautyPostgrestSelects', () => {
    it('katalog ve randevu select listeleri zorunlu kolonları içerir', () => {
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('deposit_amount');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('remainder_paid_amount');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('sale_group_id');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('clinical_data');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('notes');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('updated_at');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).toContain('total_price');
        expect(BEAUTY_APPOINTMENT_RANGE_SELECT).not.toBe('*');

        expect(BEAUTY_SERVICES_CATALOG_SELECT).toContain('follow_up_reminder_days');
        expect(BEAUTY_SERVICES_CATALOG_SELECT).toContain('parent_category');
        expect(ERP_SERVICES_CATALOG_SELECT).toContain('unit_price');
        expect(ERP_SERVICES_CATALOG_SELECT).toContain('purchase_price');
        expect(PRODUCTS_SERVICE_CATALOG_SELECT).toContain('material_type');
        expect(PRODUCTS_SERVICE_CATALOG_SELECT).toContain('materialtype');
        expect(BEAUTY_SPECIALISTS_CATALOG_SELECT).toContain('working_hours');
        expect(BEAUTY_SPECIALISTS_CATALOG_SELECT).toContain('product_unit_commission');
        expect(BEAUTY_DEVICES_CATALOG_SELECT).toContain('purchase_date');
        expect(BEAUTY_DEVICES_CATALOG_SELECT).toContain('notes');
        expect(BEAUTY_PACKAGES_CATALOG_SELECT).toContain('discount_pct');
        expect(BEAUTY_PACKAGES_CATALOG_SELECT).toContain('service_id');
        expect(CUSTOMERS_NAME_PHONE_SELECT).toBe('id,name,phone,phone2');

        expect(BEAUTY_SALES_DAY_SELECT).toContain('paid_amount');
        expect(BEAUTY_SALES_DAY_SELECT).toContain('remaining_amount');
        expect(BEAUTY_SALES_DAY_SELECT).toContain('payment_method');
        expect(BEAUTY_SALES_DAY_SELECT).toContain('invoice_number');
        expect(BEAUTY_SALES_DAY_SELECT).not.toBe('*');
        expect(BEAUTY_SALE_ITEMS_DAY_SELECT).toContain('sale_id');
        expect(BEAUTY_SALE_ITEMS_DAY_SELECT).toContain('staff_id');
        expect(BEAUTY_SALE_ITEMS_DAY_SELECT).toContain('commission_amount');
        expect(BEAUTY_SALE_ITEMS_DAY_SELECT).not.toBe('*');
        expect(BEAUTY_SALE_LABEL_SALES_SELECT).toBe('id,notes,linked_appointment_id');
        expect(BEAUTY_SALE_LABEL_ITEMS_SELECT).toBe('sale_id,name,item_type');
        expect(BEAUTY_LAST_TREATMENT_SELECT).toContain('treatment_shots');
        expect(BEAUTY_LAST_TREATMENT_SELECT).not.toBe('*');
        expect(BEAUTY_SURVEY_APPOINTMENT_SELECT).toContain('specialist_id');
        expect(BEAUTY_SURVEY_APPOINTMENT_SELECT).not.toBe('*');
    });

    it('geçersiz kimlikleri ve tekrarları atar', () => {
        expect(filterBeautyPostgrestUuidIds([ID(1), 'x', ID(1), '', ID(2)])).toEqual([ID(1), ID(2)]);
        expect(filterBeautyPostgrestUuidIds([])).toEqual([]);
    });

    it('boş kimlik listesinde parça üretmez', () => {
        expect(chunkBeautyPostgrestIds([])).toEqual([]);
        expect(chunkBeautyPostgrestIds([], 40)).toEqual([]);
    });

    it('40 kimlikte tek parça, 41. kimlikte ikinci parça açar', () => {
        const ids = Array.from({ length: 41 }, (_, i) => ID(i + 1));
        const chunks = chunkBeautyPostgrestIds(ids);
        expect(BEAUTY_PGREST_ID_CHUNK).toBe(40);
        expect(chunks).toHaveLength(2);
        expect(chunks[0]).toHaveLength(40);
        expect(chunks[1]).toEqual([ID(41)]);
    });

    it('başarısız parça diğer parçaların satırlarını silmez', async () => {
        const chunks = [[ID(1)], [ID(2)], [ID(3)]];
        const fetchChunk = vi.fn(async (chunk: string[]) => {
            if (chunk[0] === ID(2)) throw new Error('parça koptu');
            return [{ id: chunk[0] }];
        });
        const rows = await fetchBeautyPostgrestChunksParallel(chunks, fetchChunk);
        expect(fetchChunk).toHaveBeenCalledTimes(3);
        expect(rows).toEqual([{ id: ID(1) }, { id: ID(3) }]);
    });

    it('eksik kolon 400 hatasını tanır; diğer hataları tanımaz', () => {
        expect(
            isPostgrestMissingColumnError(
                new Error(
                    'PostgREST GET /rex_001_beauty_services: 400 Bad Request — {"code":"PGRST204","message":"Could not find the \'follow_up_reminder_days\' column"}',
                ),
            ),
        ).toBe(true);
        expect(
            isPostgrestMissingColumnError(
                new Error('PostgREST GET /x: 400 — {"code":"42703","message":"column foo does not exist"}'),
            ),
        ).toBe(true);
        expect(isPostgrestMissingColumnError(new Error('PostgREST GET /x: 503 Service Unavailable'))).toBe(false);
        expect(isPostgrestMissingColumnError(new Error('network down'))).toBe(false);
    });

    it('ödenen / iptal / avans status semantiği SQL ile aynıdır', () => {
        expect(isBeautySalePaidStatus(null)).toBe(true);
        expect(isBeautySalePaidStatus(undefined)).toBe(true);
        expect(isBeautySalePaidStatus('paid')).toBe(true);
        expect(isBeautySalePaidStatus('')).toBe(false);
        expect(isBeautySalePaidStatus('cancelled')).toBe(false);
        expect(isBeautyCancelledPaymentStatus('İPTAL')).toBe(false);
        expect(isBeautyCancelledPaymentStatus('iptal')).toBe(true);
        expect(isBeautyCancelledPaymentStatus('Cancelled')).toBe(true);
        expect(isCariAvansOpenOrApplied(' Open ')).toBe(true);
        expect(isCariAvansOpenOrApplied('applied')).toBe(true);
        expect(isCariAvansOpenOrApplied('cancelled')).toBe(false);
    });
});
