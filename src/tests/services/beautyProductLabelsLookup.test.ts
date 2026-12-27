/**
 * Takvim ürün etiketi: randevu başına notes=like yerine toplu IN/OR.
 * PostgREST açıkken SQL yedeği yok; dar select kullanılır.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    BEAUTY_APPOINTMENT_RANGE_SELECT,
    BEAUTY_LAST_TREATMENT_SELECT,
    BEAUTY_SALE_LABEL_ITEMS_SELECT,
    BEAUTY_SALE_LABEL_SALES_SELECT,
} from '../../utils/beautyPostgrestSelects';

const APT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const APT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SALE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CUST_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const { queryMock, getMock, usePostgrest } = vi.hoisted(() => ({
    queryMock: vi.fn(),
    getMock: vi.fn(),
    usePostgrest: { current: true },
}));

vi.mock('../../services/postgres', () => ({
    postgres: {
        query: (...args: unknown[]) => queryMock(...args),
        getMovementTableName: (table: string, schema: string) => `${schema}.rex_001_01_${table}`,
        getCardTableName: (table: string, schema = 'public') => `${schema}.${table}`,
    },
    ERP_SETTINGS: { firmNr: '001', periodNr: '01' },
    PostgresConnection: {
        getInstance: () => ({
            query: (...args: unknown[]) => queryMock(...args),
        }),
    },
}));

vi.mock('../../services/loggingService', () => ({
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), crudError: vi.fn() },
}));

vi.mock('../../config/postgrest.config', () => ({
    shouldUseTenantPostgrestApi: () => usePostgrest.current,
    isPostgrestEnabledForCurrentEnv: () => usePostgrest.current,
}));

vi.mock('../../services/api/postgrestClient', () => ({
    postgrest: {
        get: (...args: unknown[]) => getMock(...args),
        post: vi.fn(),
        patch: vi.fn(),
        upsert: vi.fn(),
        delete: vi.fn(),
    },
}));

import { beautyService } from '../../services/beautyService';

type GetCall = { path: string; params: Record<string, unknown> };

function recordedGets(): GetCall[] {
    return getMock.mock.calls.map((call) => ({
        path: String(call[0] ?? ''),
        params: (call[1] ?? {}) as Record<string, unknown>,
    }));
}

describe('beautyService.getProductLabelsByAppointmentIds', () => {
    beforeEach(() => {
        queryMock.mockReset();
        getMock.mockReset();
        usePostgrest.current = true;
        queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    });

    it('PostgREST yolunda randevu başına notes=like atmaz; IN/OR ve dar select kullanır', async () => {
        getMock.mockImplementation(async (path: string, params: Record<string, unknown>) => {
            if (String(path).includes('beauty_sale_items')) {
                return [{ sale_id: SALE_A, name: 'Serum', item_type: 'product' }];
            }
            if (String(path).includes('beauty_sales')) {
                return [{
                    id: SALE_A,
                    notes: `rex_appt:${APT_A}`,
                    linked_appointment_id: APT_A,
                }];
            }
            return [];
        });

        const labels = await beautyService.getProductLabelsByAppointmentIds([APT_A, APT_B, APT_C]);

        expect(labels.get(APT_A)).toEqual(['Serum']);
        expect(queryMock).not.toHaveBeenCalled();

        const calls = recordedGets();
        const salesCalls = calls.filter((c) => c.path.includes('beauty_sales'));
        const itemCalls = calls.filter((c) => c.path.includes('beauty_sale_items'));
        expect(salesCalls.length).toBeGreaterThan(0);
        expect(salesCalls.length).toBeLessThan(3);
        expect(itemCalls.length).toBe(1);

        for (const call of salesCalls) {
            expect(call.params.select).toBe(BEAUTY_SALE_LABEL_SALES_SELECT);
            expect(String(call.params.notes ?? '')).not.toMatch(/like\.\*rex_appt:/);
        }
        expect(salesCalls.some((c) => String(c.params.linked_appointment_id ?? '').startsWith('in.('))).toBe(true);
        expect(salesCalls.some((c) => String(c.params.or ?? '').includes('notes.like.*rex_appt:'))).toBe(true);
        expect(itemCalls[0]?.params.select).toBe(BEAUTY_SALE_LABEL_ITEMS_SELECT);
        expect(itemCalls[0]?.params.select).not.toBe('*');
    });

    it('SQL yolu satışları tek sorguda toplar', async () => {
        usePostgrest.current = false;
        queryMock
            .mockResolvedValueOnce({
                rows: [{ id: SALE_A, notes: `rex_appt:${APT_A}`, linked_appointment_id: APT_A }],
                rowCount: 1,
            })
            .mockResolvedValueOnce({
                rows: [{ sale_id: SALE_A, name: 'Serum', item_type: 'product' }],
                rowCount: 1,
            });

        const labels = await beautyService.getProductLabelsByAppointmentIds([APT_A, APT_B]);

        expect(labels.get(APT_A)).toEqual(['Serum']);
        expect(getMock).not.toHaveBeenCalled();
        expect(queryMock).toHaveBeenCalledTimes(2);
        const salesSql = String(queryMock.mock.calls[0]?.[0] ?? '').replace(/\s+/g, ' ');
        expect(salesSql).toContain('linked_appointment_id');
        expect(salesSql).toContain('ILIKE');
        expect(salesSql).toContain('SELECT id, notes, linked_appointment_id');
    });
});

describe('takvim zenginleştirme kanalı ve select', () => {
    beforeEach(() => {
        queryMock.mockReset();
        getMock.mockReset();
        usePostgrest.current = true;
        queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
        getMock.mockResolvedValue([]);
    });

    it('getLastCustomerTreatments PostgREST dar select kullanır, SQL çağırmaz', async () => {
        getMock.mockResolvedValue([
            {
                client_id: CUST_A,
                treatment_shots: '12',
                treatment_degree: '3',
                appointment_date: '2026-12-20',
                status: 'completed',
                updated_at: '2026-12-20T10:00:00',
            },
        ]);

        const map = await beautyService.getLastCustomerTreatments([CUST_A]);

        expect(map.get(CUST_A)?.treatment_shots).toBe('12');
        expect(queryMock).not.toHaveBeenCalled();
        const aptCall = recordedGets().find((c) => c.path.includes('beauty_appointments'));
        expect(aptCall?.params.select).toBe(BEAUTY_LAST_TREATMENT_SELECT);
        expect(aptCall?.params.select).not.toBe('*');
    });

    it('getAppointmentsInRange PostgREST aralık select kullanır, başarısız olsa SQL yedeğine düşmez', async () => {
        getMock.mockImplementation(async (path: string, params: Record<string, unknown>) => {
            if (String(path).includes('beauty_appointments')) {
                expect(params.select).toBe(BEAUTY_APPOINTMENT_RANGE_SELECT);
                return [];
            }
            return [];
        });

        const rows = await beautyService.getAppointmentsInRange('2026-12-27', '2026-12-27');
        expect(rows).toEqual([]);
        expect(queryMock).not.toHaveBeenCalled();

        getMock.mockRejectedValue(new Error('PostgREST GET /x: 503'));
        const failed = await beautyService.getAppointmentsInRange('2026-12-27', '2026-12-27');
        expect(failed).toEqual([]);
        expect(queryMock).not.toHaveBeenCalled();
    });
});
