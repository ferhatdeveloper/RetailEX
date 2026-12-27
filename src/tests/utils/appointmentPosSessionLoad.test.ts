import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    applyBeautyPosAppointmentPatches,
    beautyPosRangeCoversDay,
    invalidateBeautyPosSessionDayPool,
    mergeBeautyDayAppointmentsIntoRange,
    loadBeautyPosCategoryMasters,
    markBeautyPosProductCatalogLoaded,
    peekBeautyPosProductCatalogLoaded,
    rememberBeautyPosSessionDayPool,
    resetBeautyPosSessionLoadForTests,
    resolveBeautyPosDayAppointments,
    reuseBeautyPosDayAppointments,
    shouldReloadSchedulerRangeAfterPosPayment,
    shouldSkipSchedulerReloadAfterPosClose,
    shouldSkipBeautyPosCatalogReload,
    shouldSkipBeautyPosProductCatalogSessionLoad,
} from '../../utils/appointmentPosSessionLoad';

afterEach(() => {
    resetBeautyPosSessionLoadForTests();
});

describe('appointmentPosSessionLoad', () => {
    it('katalog yüklüyse POS açılışında yeniden çekilmez', () => {
        expect(shouldSkipBeautyPosCatalogReload(true)).toBe(true);
        expect(shouldSkipBeautyPosCatalogReload(false)).toBe(false);
    });

    it('takvim aralığı günü kapsıyorsa gün randevuları bellekten gelir', () => {
        expect(beautyPosRangeCoversDay({ start: '2026-12-21', end: '2026-12-27' }, '2026-12-27')).toBe(true);
        expect(beautyPosRangeCoversDay({ start: '2026-12-28', end: '2026-12-28' }, '2026-12-27')).toBe(false);

        const rows = [
            { id: 'apt-1', date: '2026-12-27' },
            { id: 'apt-2', date: '2026-12-26' },
        ];
        expect(reuseBeautyPosDayAppointments({
            dayYmd: '2026-12-27',
            lastRange: { start: '2026-12-21', end: '2026-12-27' },
            storeAppointments: rows,
            primaryId: 'apt-1',
        })?.map((row) => row.id)).toEqual(['apt-1']);
    });

    it('aynı gün ikinci kez istenince ağı çağırmaz', async () => {
        const fetchRange = vi.fn(async () => [{ id: 'apt-9', date: '2026-12-27' }]);
        const first = await resolveBeautyPosDayAppointments({
            dayYmd: '2026-12-27',
            lastRange: null,
            storeAppointments: [],
            primaryId: 'apt-9',
            fetchRange,
        });
        const second = await resolveBeautyPosDayAppointments({
            dayYmd: '2026-12-27',
            lastRange: null,
            storeAppointments: [],
            primaryId: 'apt-9',
            fetchRange,
        });
        expect(first).toEqual(second);
        expect(fetchRange).toHaveBeenCalledTimes(1);
        rememberBeautyPosSessionDayPool('2026-12-27', first);
        invalidateBeautyPosSessionDayPool();
        await resolveBeautyPosDayAppointments({
            dayYmd: '2026-12-27',
            lastRange: null,
            storeAppointments: [],
            primaryId: 'apt-9',
            fetchRange,
        });
        expect(fetchRange).toHaveBeenCalledTimes(2);
    });

    it('ödeme sonrası randevu satırı yerinde yamanır, aralık yenilenmez', () => {
        const next = applyBeautyPosAppointmentPatches(
            [
                { id: 'apt-1', status: 'confirmed', deposit_amount: 0 },
                { id: 'apt-2', status: 'confirmed', deposit_amount: 0 },
            ],
            [{ id: 'apt-1', status: 'completed', remainder_paid_amount: 15000 }],
        );
        expect(next[0]).toMatchObject({ id: 'apt-1', status: 'completed', remainder_paid_amount: 15000 });
        expect(next[1]).toMatchObject({ id: 'apt-2', status: 'confirmed' });
        expect(shouldReloadSchedulerRangeAfterPosPayment()).toBe(false);
    });

    it('POS kapanınca store aynı aralığı tutuyorsa takvim yenilenmez', () => {
        expect(shouldSkipSchedulerReloadAfterPosClose(
            { start: '2026-12-27', end: '2026-12-27' },
            { start: '2026-12-27', end: '2026-12-27' },
        )).toBe(true);
        expect(shouldSkipSchedulerReloadAfterPosClose(
            { start: '2026-12-21', end: '2026-12-27' },
            { start: '2026-12-27', end: '2026-12-27' },
        )).toBe(false);
        expect(shouldSkipSchedulerReloadAfterPosClose(null, { start: '2026-12-27', end: '2026-12-27' })).toBe(false);
    });

    it('gün yazımı yalnız o günü değiştirir; diğer gün kartları kalır', () => {
        const merged = mergeBeautyDayAppointmentsIntoRange(
            [
                { id: 'apt-1', date: '2026-12-26' },
                { id: 'apt-2', date: '2026-12-27' },
            ],
            '2026-12-27',
            [{ id: 'apt-2', date: '2026-12-27', status: 'completed' }],
        );
        expect(merged.map((row) => row.id)).toEqual(['apt-1', 'apt-2']);
        expect(merged[1]).toMatchObject({ id: 'apt-2', status: 'completed' });
    });

    it('kategori listesi aynı firmada bir kez yüklenir', async () => {
        const fetchAll = vi.fn(async () => [{ code: 'laser', name: 'Lazer' }]);
        const a = await loadBeautyPosCategoryMasters('001', fetchAll);
        const b = await loadBeautyPosCategoryMasters('001', fetchAll);
        expect(a).toEqual(b);
        expect(fetchAll).toHaveBeenCalledTimes(1);
    });

    it('ürün kataloğu boş olsa da oturumda bir kez yüklendiyse yeniden istenmez', () => {
        expect(shouldSkipBeautyPosProductCatalogSessionLoad({
            productCount: 0,
            sessionLoaded: false,
        })).toBe(false);
        expect(shouldSkipBeautyPosProductCatalogSessionLoad({
            productCount: 12,
            sessionLoaded: false,
        })).toBe(true);
        markBeautyPosProductCatalogLoaded();
        expect(peekBeautyPosProductCatalogLoaded()).toBe(true);
        expect(shouldSkipBeautyPosProductCatalogSessionLoad({
            productCount: 0,
            sessionLoaded: peekBeautyPosProductCatalogLoaded(),
        })).toBe(true);
    });
});
