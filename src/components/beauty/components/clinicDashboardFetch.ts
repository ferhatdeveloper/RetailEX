/**
 * Klinik panosu ilk yükü: dar kolon + kısa tarih.
 * 6 aylık grafik özeti ilk boyayı beklemez.
 * Müşteri ziyaret sayısı tam randevu geçmişini indirmez.
 */
import { shouldUseTenantPostgrestApi } from '../../../config/postgrest.config';
import { ERP_SETTINGS, postgres } from '../../../services/postgres';
import type { BeautyAppointment } from '../../../types/beauty';
import { clinicChartFetchBounds } from '../../../utils/clinicDashboardRich';
import { formatLocalYmd, getWeekRangeLocal, pgDateCellToLocalYmd } from '../../../utils/dateLocal';

/** Gün / hafta / dün-yarın kartları. Klinik JSON, peşinat ve not yok. */
export const CLINIC_DASHBOARD_WIDGET_SELECT =
    'id,client_id,service_id,specialist_id,device_id,appointment_date,appointment_time,duration,status,total_price,sale_group_id,is_package_session,confirmation_call_at,pre_visit_activity_at';

/** Aylık bakış: yalnız tarih. */
export const CLINIC_DASHBOARD_CHART_SELECT = 'appointment_date';

/** Ziyaret sayısı özeti: müşteri kimliği. */
export const CLINIC_DASHBOARD_VISIT_COUNT_SELECT = 'client_id';

const PAGE = 4000;
const VISIT_PAGE = 5000;

export type ClinicDashboardRange = { start: string; end: string };

export type ClinicCustomerVisitCount = {
    clientId: string;
    appointmentCount: number;
};

function ymdToDate(ymd: string): Date {
    const [y, m, d] = ymd.split('-').map((n) => Number(n));
    return new Date(y || 1970, (m || 1) - 1, d || 1);
}

function addDaysYmd(ymd: string, days: number): string {
    const dt = ymdToDate(ymd);
    dt.setDate(dt.getDate() + days);
    return formatLocalYmd(dt);
}

function firmNr(): string {
    return String(ERP_SETTINGS.firmNr ?? '001').trim().padStart(3, '0').slice(0, 10);
}

function periodNr(): string {
    return String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0').slice(0, 10);
}

function appointmentTablePath(): string {
    return `/rex_${firmNr()}_${periodNr()}_beauty_appointments`;
}

function rangeOrFilter(start: string, end: string): string {
    return `(and(appointment_date.gte.${start},appointment_date.lte.${end}),and(status.eq.completed,updated_at.gte.${start}T00:00:00.000Z,updated_at.lte.${end}T23:59:59.999Z))`;
}

function rangeWhereSql(): string {
    return `
            WHERE (
                a.appointment_date >= $1 AND a.appointment_date <= $2
                OR (
                    LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                    AND a.updated_at IS NOT NULL
                    AND a.updated_at::date >= $1
                    AND a.updated_at::date <= $2
                )
            )
            ORDER BY a.appointment_date, a.appointment_time
        `;
}

/**
 * İlk boya aralığı: dün–yarın + içinde bulunulan hafta.
 * 6 ay / 180 gün burada yoktur.
 */
export function clinicDashboardFirstPaintBounds(todayStr: string): ClinicDashboardRange {
    const week = getWeekRangeLocal(ymdToDate(todayStr));
    const yesterday = addDaysYmd(todayStr, -1);
    const tomorrow = addDaysYmd(todayStr, 1);
    const start = yesterday < week.start ? yesterday : week.start;
    const end = tomorrow > week.end ? tomorrow : week.end;
    return { start, end };
}

/** Grafik 6 ay özeti. İlk boyadan sonra istenir. */
export function clinicDashboardChartSummaryBounds(todayStr: string): ClinicDashboardRange {
    return clinicChartFetchBounds(todayStr);
}

export function scheduleClinicDashboardDeferred(task: () => void): () => void {
    if (typeof window === 'undefined') {
        task();
        return () => {};
    }
    const ric = window.requestIdleCallback;
    if (typeof ric === 'function') {
        const id = ric(() => task(), { timeout: 900 });
        return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(task, 0);
    return () => window.clearTimeout(timer);
}

function timeCell(raw: unknown): string | undefined {
    const text = String(raw ?? '').trim();
    if (!text) return undefined;
    const match = text.match(/^(\d{1,2}):(\d{2})/);
    if (!match) return text.slice(0, 5);
    return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export function normalizeClinicDashboardAppointmentRow(row: Record<string, unknown>): BeautyAppointment {
    const ymd = pgDateCellToLocalYmd(row.appointment_date ?? row.date);
    const hhmm = timeCell(row.appointment_time ?? row.time);
    const clientId = String(row.client_id ?? row.customer_id ?? '').trim();
    const staffId = String(row.specialist_id ?? row.staff_id ?? '').trim();
    return {
        ...(row as unknown as BeautyAppointment),
        id: String(row.id ?? ''),
        client_id: clientId || undefined,
        customer_id: clientId || undefined,
        staff_id: staffId || undefined,
        specialist_id: staffId || undefined,
        date: ymd || undefined,
        appointment_date: ymd || undefined,
        time: hhmm,
        appointment_time: hhmm,
        duration: Number(row.duration) || 0,
        total_price: Number(row.total_price) || 0,
        is_package_session: row.is_package_session === true,
        status: (row.status as BeautyAppointment['status']) ?? ('scheduled' as BeautyAppointment['status']),
    };
}

async function postgrestRangeRows(
    start: string,
    end: string,
    select: string,
    limit: number,
    offset = 0,
): Promise<Record<string, unknown>[]> {
    const { postgrest } = await import('../../../services/api/postgrestClient');
    const rows = await postgrest.get<Record<string, unknown>[]>(
        appointmentTablePath(),
        {
            select,
            or: rangeOrFilter(start, end),
            order: 'appointment_date.asc,appointment_time.asc',
            limit,
            offset,
        },
        { schema: 'beauty' },
    );
    return Array.isArray(rows) ? rows : [];
}

async function sqlRangeRows(start: string, end: string, columnsSql: string): Promise<Record<string, unknown>[]> {
    const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
    const { rows } = await postgres.query<Record<string, unknown>>(
        `SELECT ${columnsSql} FROM ${table} a ${rangeWhereSql()}`,
        [start, end],
    );
    return Array.isArray(rows) ? rows : [];
}

const CLINIC_DASHBOARD_WIDGET_SQL = `a.id,
                a.client_id,
                a.service_id,
                a.specialist_id,
                a.device_id,
                a.appointment_date,
                a.appointment_time,
                a.duration,
                a.status,
                a.total_price,
                a.sale_group_id,
                a.is_package_session,
                a.confirmation_call_at,
                a.pre_visit_activity_at`;

/**
 * İlk yol düşünce diğer taşıyıcıyı aynı dar kolonlarla dener.
 * Geniş randevu aralığı veya select=* yedeği kullanılmaz.
 */
async function fallbackNarrowRange(
    start: string,
    end: string,
    select: string,
    columnsSql: string,
): Promise<Record<string, unknown>[]> {
    try {
        if (shouldUseTenantPostgrestApi()) {
            return await sqlRangeRows(start, end, columnsSql);
        }
        return await postgrestRangeRows(start, end, select, PAGE);
    } catch {
        return [];
    }
}

/** Gün kartları: kısa aralık, dar kolon. */
export async function fetchClinicDashboardWidgetAppointments(
    start: string,
    end: string,
): Promise<BeautyAppointment[]> {
    try {
        if (shouldUseTenantPostgrestApi()) {
            const rows = await postgrestRangeRows(start, end, CLINIC_DASHBOARD_WIDGET_SELECT, PAGE);
            return rows.map(normalizeClinicDashboardAppointmentRow);
        }
        const rows = await sqlRangeRows(start, end, CLINIC_DASHBOARD_WIDGET_SQL);
        return rows.map(normalizeClinicDashboardAppointmentRow);
    } catch {
        const rows = await fallbackNarrowRange(
            start,
            end,
            CLINIC_DASHBOARD_WIDGET_SELECT,
            CLINIC_DASHBOARD_WIDGET_SQL,
        );
        return rows.map(normalizeClinicDashboardAppointmentRow);
    }
}

/** 6 ay grafik: yalnız randevu tarihi. */
export async function fetchClinicDashboardChartDateKeys(
    start: string,
    end: string,
): Promise<Array<{ dateKey: string }>> {
    try {
        let raw: Record<string, unknown>[] = [];
        if (shouldUseTenantPostgrestApi()) {
            raw = await postgrestRangeRows(start, end, CLINIC_DASHBOARD_CHART_SELECT, PAGE);
        } else {
            raw = await sqlRangeRows(start, end, 'a.appointment_date');
        }
        return raw
            .map((row) => ({ dateKey: pgDateCellToLocalYmd(row.appointment_date ?? row.date) }))
            .filter((row) => row.dateKey.length > 0);
    } catch {
        const rows = await fallbackNarrowRange(
            start,
            end,
            CLINIC_DASHBOARD_CHART_SELECT,
            'a.appointment_date',
        );
        return rows
            .map((row) => ({ dateKey: pgDateCellToLocalYmd(row.appointment_date ?? row.date) }))
            .filter((row) => row.dateKey.length > 0);
    }
}

/**
 * Müşteri ziyaret sayıları: `client_id` sayımı.
 * Tam randevu satırı / tüm kolonlar istenmez.
 */
export async function fetchClinicCustomerVisitCounts(): Promise<ClinicCustomerVisitCount[]> {
    const byClient = new Map<string, number>();
    const add = (clientId: unknown) => {
        const id = String(clientId ?? '').trim();
        if (!id) return;
        byClient.set(id, (byClient.get(id) ?? 0) + 1);
    };
    try {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('../../../services/api/postgrestClient');
            for (let offset = 0; ; offset += VISIT_PAGE) {
                const part = await postgrest.get<Array<{ client_id?: string | null }>>(
                    appointmentTablePath(),
                    {
                        select: CLINIC_DASHBOARD_VISIT_COUNT_SELECT,
                        order: 'client_id.asc',
                        limit: VISIT_PAGE,
                        offset,
                    },
                    { schema: 'beauty' },
                );
                const chunk = Array.isArray(part) ? part : [];
                for (const row of chunk) add(row.client_id);
                if (chunk.length < VISIT_PAGE) break;
            }
        } else {
            const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
            const { rows } = await postgres.query<{ client_id?: string | null; appointment_count?: number }>(
                `SELECT a.client_id, COUNT(*)::int AS appointment_count
                 FROM ${table} a
                 WHERE a.client_id IS NOT NULL
                 GROUP BY a.client_id`,
            );
            for (const row of Array.isArray(rows) ? rows : []) {
                const id = String(row.client_id ?? '').trim();
                const n = Number(row.appointment_count) || 0;
                if (id && n > 0) byClient.set(id, n);
            }
        }
    } catch {
        return [];
    }
    return Array.from(byClient.entries()).map(([clientId, appointmentCount]) => ({
        clientId,
        appointmentCount,
    }));
}
