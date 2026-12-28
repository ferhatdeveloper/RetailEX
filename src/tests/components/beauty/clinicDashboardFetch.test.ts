import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clinicChartFetchBounds } from '../../../utils/clinicDashboardRich';
import { getWeekRangeLocal } from '../../../utils/dateLocal';
import {
    CLINIC_DASHBOARD_CHART_SELECT,
    CLINIC_DASHBOARD_VISIT_COUNT_SELECT,
    CLINIC_DASHBOARD_WIDGET_SELECT,
    clinicDashboardChartSummaryBounds,
    clinicDashboardFirstPaintBounds,
} from '../../../components/beauty/components/clinicDashboardFetch';

describe('clinicDashboardFetch', () => {
    it('ilk boya kısa aralık ister; 6 ay ve 180 gün ilk istekte yoktur', () => {
        const todayStr = '2026-10-21';
        const paint = clinicDashboardFirstPaintBounds(todayStr);
        const chart = clinicDashboardChartSummaryBounds(todayStr);
        const week = getWeekRangeLocal(new Date(2026, 9, 21));
        expect(paint.start <= '2026-10-20').toBe(true);
        expect(paint.end >= '2026-10-22').toBe(true);
        expect(paint.start <= week.start).toBe(true);
        expect(paint.end >= week.end).toBe(true);
        expect(paint.start > '2026-05-01').toBe(true);
        expect(chart).toEqual(clinicChartFetchBounds(todayStr));
        expect(chart.start).toBe('2026-05-01');
        expect(chart.end).toBe('2026-10-31');
    });

    it('gün kartı ve grafik yalnız ihtiyaç kolonlarını seçer; select=* yoktur', () => {
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).not.toBe('*');
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).not.toContain('clinical_data');
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).not.toContain('notes');
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).toContain('appointment_date');
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).toContain('status');
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).toContain('total_price');
        expect(CLINIC_DASHBOARD_WIDGET_SELECT).toContain('sale_group_id');
        expect(CLINIC_DASHBOARD_CHART_SELECT).toBe('appointment_date');
        expect(CLINIC_DASHBOARD_VISIT_COUNT_SELECT).toBe('client_id');
    });

    it('V2 pano ilk yükte 6 ay satırı beklemez; müşteri ziyaret sayısı lite kalır', () => {
        const v2 = readFileSync(resolve('src/components/beauty/components/ClinicDashboardV2.tsx'), 'utf8');
        const board = readFileSync(resolve('src/components/beauty/components/ClinicDashboardV2Board.tsx'), 'utf8');
        expect(v2).toContain('clinicDashboardFirstPaintBounds');
        expect(v2).toContain('fetchClinicDashboardWidgetAppointments');
        expect(v2).toContain('scheduleClinicDashboardDeferred');
        expect(v2).toContain('fetchClinicDashboardChartDateKeys');
        expect(v2).toContain('includeAppointmentStats: false');
        expect(v2).not.toContain('clinicDashboardV2FetchBounds');
        expect(v2).not.toContain("getAppointmentsInRange(range.start, range.end");
        expect(board).toContain('clinicDashboardFirstPaintBounds');
        expect(board).toContain('fetchClinicDashboardWidgetAppointments');
        expect(board).toContain('scheduleClinicDashboardDeferred');
        expect(board).toContain('fetchClinicDashboardChartDateKeys');
        expect(board).toContain('DevExDataGrid');

        const dash = readFileSync(resolve('src/components/beauty/components/ClinicDashboard.tsx'), 'utf8');
        expect(dash).toContain('includeAppointmentStats: false');
        expect(dash).toContain('fetchClinicDashboardWidgetAppointments');
        expect(dash).not.toContain('loadCustomers()');
        expect(dash).not.toContain('loadCustomers({ force: true })');

        const fetchSrc = readFileSync(resolve('src/components/beauty/components/clinicDashboardFetch.ts'), 'utf8');
        expect(fetchSrc).not.toContain('getAppointmentsInRange');
        expect(fetchSrc).toContain('fallbackNarrowRange');
    });
});
