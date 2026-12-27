import { describe, expect, it } from 'vitest';
import { AppointmentStatus } from '../../types/beauty';
import type { BeautyAppointment } from '../../types/beauty';
import { clinicChartFetchBounds } from '../../utils/clinicDashboardRich';
import {
    clinicDashboardV2FetchBounds,
    stampClinicAppointmentDisplayNames,
} from '../../utils/clinicAppointmentDisplayNames';
import { getWeekRangeLocal } from '../../utils/dateLocal';

function apt(partial: Partial<BeautyAppointment> & Pick<BeautyAppointment, 'id'>): BeautyAppointment {
    return {
        duration: 30,
        status: AppointmentStatus.SCHEDULED,
        total_price: 0,
        is_package_session: false,
        ...partial,
    };
}

describe('stampClinicAppointmentDisplayNames', () => {
    it('eksik müşteri ve hizmet adını katalogdan doldurur', () => {
        const [row] = stampClinicAppointmentDisplayNames(
            [apt({ id: 'a1', customer_id: 'c1', service_id: 's1', staff_id: 'st1' })],
            {
                customers: [{ id: 'c1', name: 'Leyla' }],
                services: [{ id: 's1', name: 'Kesim' }],
                specialists: [{ id: 'st1', name: 'Roza' }],
            },
        );
        expect(row.customer_name).toBe('Leyla');
        expect(row.service_name).toBe('Kesim');
        expect(row.staff_name).toBe('Roza');
        expect(row.specialist_name).toBe('Roza');
    });

    it('client_id ve specialist_id yedek kimlik olarak kullanılır', () => {
        const [row] = stampClinicAppointmentDisplayNames(
            [apt({ id: 'a2', client_id: 'c2', service_id: 's2', specialist_id: 'st2' })],
            {
                customers: [{ id: 'c2', name: 'Nihat' }],
                services: [{ id: 's2', name: 'Boya' }],
                specialists: [{ id: 'st2', name: 'Dilan' }],
            },
        );
        expect(row.customer_name).toBe('Nihat');
        expect(row.service_name).toBe('Boya');
        expect(row.staff_name).toBe('Dilan');
    });

    it('kayıtlı ad varsa katalog üzerine yazılmaz', () => {
        const [row] = stampClinicAppointmentDisplayNames(
            [apt({
                id: 'a3',
                customer_id: 'c1',
                service_id: 's1',
                staff_id: 'st1',
                customer_name: 'Kayıtlı Müşteri',
                service_name: 'Kayıtlı Hizmet',
                staff_name: 'Kayıtlı Personel',
            })],
            {
                customers: [{ id: 'c1', name: 'Leyla' }],
                services: [{ id: 's1', name: 'Kesim' }],
                specialists: [{ id: 'st1', name: 'Roza' }],
            },
        );
        expect(row.customer_name).toBe('Kayıtlı Müşteri');
        expect(row.service_name).toBe('Kayıtlı Hizmet');
        expect(row.staff_name).toBe('Kayıtlı Personel');
    });

    it('katalog yoksa satır adları boş kalır', () => {
        const [row] = stampClinicAppointmentDisplayNames(
            [apt({ id: 'a4', customer_id: 'c9', service_id: 's9' })],
            { customers: [], services: [] },
        );
        expect(row.customer_name).toBeUndefined();
        expect(row.service_name).toBeUndefined();
    });
});

describe('clinicDashboardV2FetchBounds', () => {
    it('grafik 6 ay aralığını kullanır; 180 günlük ek alt sınır yoktur', () => {
        const todayStr = '2026-10-21';
        const bounds = clinicChartFetchBounds(todayStr);
        const week = getWeekRangeLocal(new Date(2026, 9, 21));
        const range = clinicDashboardV2FetchBounds(todayStr);
        expect(bounds).toEqual({ start: '2026-05-01', end: '2026-10-31' });
        expect(range.start).toBe(week.start < bounds.start ? week.start : bounds.start);
        expect(range.start).toBe('2026-05-01');
        expect(range.start > '2026-04-24').toBe(true);
        expect(range.end >= bounds.end).toBe(true);
    });

    it('hafta grafik sonundan sonraysa hafta bitişini kapsar', () => {
        const todayStr = '2026-10-31';
        const bounds = clinicChartFetchBounds(todayStr);
        const week = getWeekRangeLocal(new Date(2026, 9, 31));
        const range = clinicDashboardV2FetchBounds(todayStr);
        expect(week.end > bounds.end).toBe(true);
        expect(range.start).toBe(bounds.start);
        expect(range.end > week.end).toBe(true);
    });
});
