/**
 * Klinik panosu `enrich: false` randevu satırlarında eksik görünen adları
 * katalogdan doldurur. Mevcut ad varsa dokunulmaz.
 */
import type { BeautyAppointment } from '../types/beauty';
import { clinicChartFetchBounds } from './clinicDashboardRich';
import { formatLocalYmd, getWeekRangeLocal } from './dateLocal';

type NamedId = { id?: string | null; name?: string | null };

export type ClinicAppointmentNameCatalogs = {
    customers?: ReadonlyArray<NamedId>;
    services?: ReadonlyArray<NamedId>;
    specialists?: ReadonlyArray<NamedId>;
};

function hasText(value: unknown): boolean {
    return String(value ?? '').trim().length > 0;
}

function catalogNameMap(rows: ReadonlyArray<NamedId> | undefined): Map<string, string> {
    const map = new Map<string, string>();
    if (!rows) return map;
    for (const row of rows) {
        const id = String(row?.id ?? '').trim();
        const name = String(row?.name ?? '').trim();
        if (id && name) map.set(id, name);
    }
    return map;
}

function firstId(...values: Array<string | null | undefined>): string {
    for (const value of values) {
        const id = String(value ?? '').trim();
        if (id) return id;
    }
    return '';
}

/** Eksik müşteri / hizmet / personel adını katalogdan yazar; kayıtlı adı korur. */
export function stampClinicAppointmentDisplayNames(
    rows: ReadonlyArray<BeautyAppointment>,
    catalogs: ClinicAppointmentNameCatalogs,
): BeautyAppointment[] {
    const customerNames = catalogNameMap(catalogs.customers);
    const serviceNames = catalogNameMap(catalogs.services);
    const staffNames = catalogNameMap(catalogs.specialists);
    return rows.map((row) => {
        const next: BeautyAppointment = { ...row };
        if (!hasText(next.customer_name)) {
            const name = customerNames.get(firstId(next.customer_id, next.client_id));
            if (name) next.customer_name = name;
        }
        if (!hasText(next.service_name)) {
            const name = serviceNames.get(firstId(next.service_id));
            if (name) next.service_name = name;
        }
        if (!hasText(next.staff_name) && !hasText(next.specialist_name)) {
            const name = staffNames.get(firstId(next.staff_id, next.specialist_id));
            if (name) {
                next.staff_name = name;
                next.specialist_name = name;
            }
        }
        return next;
    });
}

function ymdToDate(ymd: string): Date {
    const [y, m, d] = ymd.split('-').map((n) => Number(n));
    return new Date(y || 1970, (m || 1) - 1, d || 1);
}

function addDaysYmd(ymd: string, days: number): string {
    const dt = ymdToDate(ymd);
    dt.setDate(dt.getDate() + days);
    return formatLocalYmd(dt);
}

/**
 * Grafik 6 ay aralığı + bugünün haftası.
 * Hafta ay/grafik sınırının dışına taşarsa birleşim alınır.
 */
export function clinicDashboardV2FetchBounds(todayStr: string): { start: string; end: string } {
    const week = getWeekRangeLocal(ymdToDate(todayStr));
    const bounds = clinicChartFetchBounds(todayStr);
    const weekEnd = addDaysYmd(week.end, 1);
    const start = week.start < bounds.start ? week.start : bounds.start;
    const end = bounds.end > weekEnd ? bounds.end : weekEnd;
    return { start, end };
}
