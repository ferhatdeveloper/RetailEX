import { describe, it, expect, beforeEach, vi } from 'vitest';

const { queryMock, getCardTableNameMock, getMovementTableNameMock } = vi.hoisted(() => ({
    queryMock: vi.fn(),
    getCardTableNameMock: vi.fn((table: string, schema = 'public') => `${schema}.${table}`),
    getMovementTableNameMock: vi.fn(
        (table: string, schema: string) => `${schema}.rex_001_01_${table}`,
    ),
}));

vi.mock('../../services/postgres', () => ({
    postgres: {
        query: queryMock as unknown as (...args: unknown[]) => unknown,
        getMovementTableName: getMovementTableNameMock,
        getCardTableName: getCardTableNameMock,
    },
    ERP_SETTINGS: { firmNr: '001', periodNr: '01' },
    PostgresConnection: {
        getInstance: () => ({
            query: (...args: unknown[]) => queryMock(...args),
        }),
    },
}));

vi.mock('../../services/loggingService', () => ({
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../config/postgrest.config', () => ({
    shouldUseTenantPostgrestApi: () => false,
    isPostgrestEnabledForCurrentEnv: () => false,
}));

import { beautyService } from '../../services/beautyService';

const ok = (rows: unknown[]) => ({ rows, rowCount: rows.length });
const sqlText = (sql: string) => sql.replace(/\s+/g, ' ');

describe('beautyService.getCustomers lite', () => {
    beforeEach(() => {
        queryMock.mockReset();
    });

    it('includeAppointmentStats false iken randevu JOIN atlanır, bakiye ve created_at kalır', async () => {
        queryMock.mockResolvedValueOnce(
            ok([{ id: 'c1', name: 'Ayşe Yılmaz', balance: 42.5, created_at: '2026-03-01', is_active: true }]),
        );

        const rows = await beautyService.getCustomers({ includeAppointmentStats: false });

        expect(queryMock).toHaveBeenCalledTimes(1);
        const sql = sqlText(String(queryMock.mock.calls[0]?.[0] ?? ''));
        expect(sql).toContain('c.balance');
        expect(sql).toContain('c.created_at');
        expect(sql).not.toContain('beauty_appointments');
        expect(sql).not.toContain('appointment_count');
        expect(rows[0]?.balance).toBe(42.5);
        expect(rows[0]?.created_at).toBe('2026-03-01');
    });

    it('varsayılan çağrı randevu agregatını korur', async () => {
        queryMock.mockResolvedValueOnce(
            ok([{ id: 'c1', name: 'Ayşe Yılmaz', balance: 10, appointment_count: 2, created_at: '2026-03-01' }]),
        );

        const rows = await beautyService.getCustomers();

        const sql = sqlText(String(queryMock.mock.calls[0]?.[0] ?? ''));
        expect(sql).toContain('appointment_count');
        expect(sql).toContain('LEFT JOIN');
        expect(rows[0]?.appointment_count).toBe(2);
        expect(rows[0]?.balance).toBe(10);
    });
});

const APT_LINKED_OTHER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APT_FROM_NOTES = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('beautyService.appointmentIdsWithPostedServiceSale eşleme', () => {
    beforeEach(() => {
        queryMock.mockReset();
    });

    it('kolon başka randevuya baksa bile notes rex_appt istenen kimliği kapatır', async () => {
        queryMock.mockResolvedValueOnce(
            ok([
                {
                    appointment_id: APT_LINKED_OTHER,
                    is_deposit: false,
                    paid_amount: 100,
                    total: 100,
                    payment_status: 'paid',
                    notes: `rex_appt:${APT_FROM_NOTES}`,
                },
            ]),
        );

        const closed = await beautyService.appointmentIdsWithPostedServiceSale([APT_FROM_NOTES]);
        expect(closed).toEqual([APT_FROM_NOTES]);
    });
});
