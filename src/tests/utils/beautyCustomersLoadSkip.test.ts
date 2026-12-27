import { describe, expect, it } from 'vitest';
import {
    beautyCustomersLoadForced,
    beautyCustomersNeedAppointmentStats,
    shouldSkipBeautyCustomersLoad,
} from '../../utils/beautyCustomersLoadSkip';

describe('beautyCustomersLoadSkip', () => {
    it('varsayılan ve boolean çağrı randevu istatistiği ister', () => {
        expect(beautyCustomersNeedAppointmentStats()).toBe(true);
        expect(beautyCustomersNeedAppointmentStats(true)).toBe(true);
        expect(beautyCustomersNeedAppointmentStats({ force: true })).toBe(true);
        expect(beautyCustomersNeedAppointmentStats({ includeAppointmentStats: false })).toBe(false);
    });

    it('force yalnızca true veya { force: true }', () => {
        expect(beautyCustomersLoadForced(true)).toBe(true);
        expect(beautyCustomersLoadForced({ force: true })).toBe(true);
        expect(beautyCustomersLoadForced({ includeAppointmentStats: false })).toBe(false);
        expect(beautyCustomersLoadForced()).toBe(false);
    });

    it('henüz yüklenmediyse atlamaz', () => {
        expect(shouldSkipBeautyCustomersLoad({
            customersLoaded: false,
            customersAppointmentStatsLoaded: false,
        })).toBe(false);
    });

    it('tam istatistik yüklüyse hafif çağrıyı da atlar', () => {
        const full = { customersLoaded: true, customersAppointmentStatsLoaded: true };
        expect(shouldSkipBeautyCustomersLoad(full)).toBe(true);
        expect(shouldSkipBeautyCustomersLoad(full, { includeAppointmentStats: false })).toBe(true);
    });

    it('hafif yükleme sonrası istatistik isteyen çağrıyı atlamaz', () => {
        const lite = { customersLoaded: true, customersAppointmentStatsLoaded: false };
        expect(shouldSkipBeautyCustomersLoad(lite, { includeAppointmentStats: false })).toBe(true);
        expect(shouldSkipBeautyCustomersLoad(lite)).toBe(false);
        expect(shouldSkipBeautyCustomersLoad(lite, { includeAppointmentStats: true })).toBe(false);
    });

    it('force her zaman yeniden çeker', () => {
        const full = { customersLoaded: true, customersAppointmentStatsLoaded: true };
        expect(shouldSkipBeautyCustomersLoad(full, true)).toBe(false);
        expect(shouldSkipBeautyCustomersLoad(full, { force: true, includeAppointmentStats: false })).toBe(false);
    });
});
