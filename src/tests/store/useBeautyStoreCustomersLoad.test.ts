import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getCustomersMock } = vi.hoisted(() => ({
    getCustomersMock: vi.fn(),
}));

vi.mock('../../services/beautyService', () => ({
    beautyService: {
        getCustomers: (...args: unknown[]) => getCustomersMock(...args),
        getSpecialists: vi.fn(async () => []),
        getServices: vi.fn(async () => []),
        getPackages: vi.fn(async () => []),
        getDevices: vi.fn(async () => []),
        getLeads: vi.fn(async () => []),
        getBodyRegions: vi.fn(async () => []),
        getAppointmentsInRange: vi.fn(async () => []),
        appointmentIdsWithPostedServiceSale: vi.fn(async () => []),
        completeLinkedReservationsForGreen: vi.fn(async () => []),
    },
}));

vi.mock('../../services/loggingService', () => ({
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), crudError: vi.fn() },
}));

vi.mock('../../services/postgres', () => ({
    postgres: {},
    ERP_SETTINGS: { firmNr: '001', periodNr: '01' },
}));

import { useBeautyStore } from '../../components/beauty/store/useBeautyStore';

describe('useBeautyStore loadCustomers skip', () => {
    beforeEach(() => {
        getCustomersMock.mockReset();
        getCustomersMock.mockResolvedValue([
            { id: 'c1', name: 'Ayşe', balance: 15, created_at: '2026-04-01', is_active: true },
        ]);
        useBeautyStore.setState({
            customers: [],
            customersLoaded: false,
            customersAppointmentStatsLoaded: false,
            error: null,
        });
    });

    it('hafif yükleme getCustomers istatistiksiz çağırır ve ikinci hafif çağrıyı atlar', async () => {
        await useBeautyStore.getState().loadCustomers({ includeAppointmentStats: false });
        expect(getCustomersMock).toHaveBeenCalledTimes(1);
        expect(getCustomersMock).toHaveBeenCalledWith({ includeAppointmentStats: false });
        expect(useBeautyStore.getState().customersLoaded).toBe(true);
        expect(useBeautyStore.getState().customersAppointmentStatsLoaded).toBe(false);
        expect(useBeautyStore.getState().customers[0]?.balance).toBe(15);

        await useBeautyStore.getState().loadCustomers({ includeAppointmentStats: false });
        expect(getCustomersMock).toHaveBeenCalledTimes(1);
    });

    it('hafif yüklemeden sonra varsayılan çağrı tam listeyi çeker', async () => {
        await useBeautyStore.getState().loadCustomers({ includeAppointmentStats: false });
        getCustomersMock.mockResolvedValueOnce([
            { id: 'c1', name: 'Ayşe', balance: 15, appointment_count: 3, is_active: true },
        ]);

        await useBeautyStore.getState().loadCustomers();

        expect(getCustomersMock).toHaveBeenCalledTimes(2);
        expect(getCustomersMock).toHaveBeenLastCalledWith({ includeAppointmentStats: true });
        expect(useBeautyStore.getState().customersAppointmentStatsLoaded).toBe(true);
        expect(useBeautyStore.getState().customers[0]?.appointment_count).toBe(3);
    });

    it('tam liste yüklüyken hafif çağrı yeniden çekmez', async () => {
        await useBeautyStore.getState().loadCustomers();
        expect(getCustomersMock).toHaveBeenCalledWith({ includeAppointmentStats: true });

        await useBeautyStore.getState().loadCustomers({ includeAppointmentStats: false });
        expect(getCustomersMock).toHaveBeenCalledTimes(1);
    });
});
