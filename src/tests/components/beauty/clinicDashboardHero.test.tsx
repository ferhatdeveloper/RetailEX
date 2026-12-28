/**
 * Klinik panosu üst bölgesi v1 ve v2'de aynı karşılama ve dört KPI kartını gösterir.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AppointmentStatus } from '../../../types/beauty';
import type { BeautyAppointment, BeautySpecialist } from '../../../types/beauty';
import { ClinicDashboardHero } from '../../../components/beauty/components/ClinicDashboardHero';

const harness = vi.hoisted(() => ({
    customers: [] as Array<{ id: string; name: string; is_active: boolean; created_at?: string }>,
}));

vi.mock('../../../components/beauty/store/useBeautyStore', () => ({
    useBeautyStore: (selector: (state: {
        customers: typeof harness.customers;
        loadCustomers: (opts?: { includeAppointmentStats?: boolean }) => Promise<void>;
    }) => unknown) =>
        selector({
            customers: harness.customers,
            loadCustomers: async () => {},
        }),
}));

vi.mock('../../../shared/hooks/usePermission', () => ({
    usePermission: () => ({
        hasPermission: () => true,
        hasBeautyAction: () => true,
    }),
}));

vi.mock('../../../contexts/LanguageContext', async () => {
    const actual = await vi.importActual<typeof import('../../../locales/module-translations')>(
        '../../../locales/module-translations',
    );
    return {
        useLanguage: () => ({
            language: 'tr',
            tm: (key: string) => actual.translate(key, 'tr'),
        }),
    };
});

const staff: BeautySpecialist[] = [
    { id: 'st-1', name: 'Roza', is_active: true, commission_rate: 0, color: '#2563eb' },
];

function apt(partial: Partial<BeautyAppointment> & Pick<BeautyAppointment, 'id'>): BeautyAppointment {
    return {
        customer_name: 'Nihat',
        service_name: 'Kesim',
        appointment_date: '2026-10-20',
        appointment_time: '10:00',
        duration: 60,
        status: AppointmentStatus.SCHEDULED,
        total_price: 100,
        is_package_session: false,
        staff_id: 'st-1',
        ...partial,
    };
}

describe('ClinicDashboardHero', () => {
    beforeEach(() => {
        harness.customers = [
            { id: 'c1', name: 'Aylin', is_active: true, created_at: '2026-10-04T08:00:00' },
            { id: 'c2', name: 'Eski', is_active: true, created_at: '2026-09-01T08:00:00' },
        ];
        localStorage.setItem(
            'exretail_session',
            JSON.stringify({ user: { full_name: 'Rania Admin', username: 'rania' } }),
        );
    });

    it('karşılama şeridi ve dört KPI kartını gösterir', () => {
        render(
            <ClinicDashboardHero
                revenue={85000}
                appointmentCount={2}
                cancelledCount={1}
                todayStr="2026-10-20"
                specialists={staff}
                appointments={[
                    apt({ id: 'a1', status: AppointmentStatus.SCHEDULED }),
                    apt({ id: 'a2', status: AppointmentStatus.NO_SHOW, appointment_time: '11:00' }),
                    apt({ id: 'a3', status: AppointmentStatus.CANCELLED, appointment_time: '12:00' }),
                ]}
            />,
        );

        expect(screen.getByTestId('clinic-dashboard-hero')).toBeTruthy();
        expect(screen.getByText('İyi günler, Rania Admin')).toBeTruthy();
        expect(screen.getAllByText('2 müşteri').length).toBe(2);
        expect(screen.getByText('2 randevu')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Randevu takvimi' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Müşteriler' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Hizmetler' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Anket' })).toBeTruthy();
        expect(screen.getByText('Bugünkü randevu')).toBeTruthy();
        expect(screen.getByText('2')).toBeTruthy();
        expect(screen.getByText('Gelmeme oranı')).toBeTruthy();
        expect(screen.getByText('%33')).toBeTruthy();
        expect(screen.getByText('1 / 3')).toBeTruthy();
        expect(screen.getByText('Tahsilat')).toBeTruthy();
        expect(screen.getByText('85.000')).toBeTruthy();
        expect(screen.getByText('Bu ay yeni müşteri')).toBeTruthy();
        expect(screen.getByText('1')).toBeTruthy();
    });

    it('v1 üçüncü kartında tahsilat yerine doluluk gösterir', () => {
        render(
            <ClinicDashboardHero
                revenue={85000}
                appointmentCount={2}
                cancelledCount={1}
                todayStr="2026-10-20"
                specialists={staff}
                thirdCard="occupancy"
                appointments={[
                    apt({ id: 'a1', status: AppointmentStatus.SCHEDULED }),
                ]}
            />,
        );

        expect(screen.getByText('Doluluk')).toBeTruthy();
        expect(screen.getByText('08:00–20:00')).toBeTruthy();
        expect(screen.queryByText('Tahsilat')).toBeNull();
        expect(screen.queryByText('85.000')).toBeNull();
    });
});
