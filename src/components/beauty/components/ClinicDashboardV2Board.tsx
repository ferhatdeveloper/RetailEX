import { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useBeautyTimeFormat } from '../../../hooks/useBeautyTimeFormat';
import type { BeautyAppointment, BeautySpecialist } from '../../../types/beauty';
import { beautyAppointmentDateKey, formatLocalYmd, getWeekRangeLocal } from '../../../utils/dateLocal';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { beautyAptVisibleOnSchedule } from '../../../utils/beautyAppointmentVisibility';
import { buildClinicMonthSeries } from '../../../utils/clinicDashboardRich';
import { stampClinicAppointmentDisplayNames } from '../../../utils/clinicAppointmentDisplayNames';
import { DevExDataGrid } from '../../shared/DevExDataGrid';
import { ClinicDashboardV2Rich } from './ClinicDashboardV2Rich';
import { ClinicV2SearchGrafanaBar } from './ClinicV2SearchGrafanaBar';
import { ClinicV2ActivityPair } from './ClinicV2ActivityPair';
import {
    clinicDashboardStatusKind,
    openClinicDashboardTab,
} from './ClinicDashboardHero';
import {
    clinicDashboardChartSummaryBounds,
    clinicDashboardFirstPaintBounds,
    fetchClinicDashboardChartDateKeys,
    fetchClinicDashboardWidgetAppointments,
    scheduleClinicDashboardDeferred,
} from './clinicDashboardFetch';
import { useBeautyStore } from '../store/useBeautyStore';
import { usePermission } from '../../../shared/hooks/usePermission';
import { canAccessBeautySurveyScreens } from '../../../utils/beautySurveyReportVisibility';

type Props = {
    /** Bugünün tahsilatı. Formül bu bileşende yeniden hesaplanmaz. */
    revenue: number;
    appointmentCount: number;
    appointments: BeautyAppointment[];
    specialists: BeautySpecialist[];
    todayStr: string;
    surveyOn?: boolean;
    crmOn?: boolean;
    crmMenu?: boolean;
};

const LINE = '#e6ebf2';
const BLUE = '#2563eb';
const RED = '#f04438';
const TEAL = '#14b8a6';
const ORANGE = '#f59e0b';

function money(n: number): string {
    return formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 });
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

function eachYmd(start: string, end: string): string[] {
    const out: string[] = [];
    let cur = start;
    while (cur <= end && out.length < 8) {
        out.push(cur);
        cur = addDaysYmd(cur, 1);
    }
    return out;
}

function kindColor(kind: ReturnType<typeof clinicDashboardStatusKind>): string {
    if (kind === 'arrived') return TEAL;
    if (kind === 'confirmed') return BLUE;
    if (kind === 'noshow' || kind === 'cancelled') return RED;
    return ORANGE;
}

export function ClinicDashboardV2Board({
    revenue,
    appointmentCount,
    appointments,
    specialists,
    todayStr,
    surveyOn = false,
    crmOn = false,
    crmMenu = false,
}: Props) {
    const { tm } = useLanguage();
    const { formatTime } = useBeautyTimeFormat();
    const { hasPermission } = usePermission();
    const canSurvey = canAccessBeautySurveyScreens(hasPermission);
    const customers = useBeautyStore((s) => s.customers);
    const loadCustomers = useBeautyStore((s) => s.loadCustomers);
    const services = useBeautyStore((s) => s.services) ?? [];
    const loadServices = useBeautyStore((s) => s.loadServices);
    const [dayOffset, setDayOffset] = useState(0);
    const [boardQuery, setBoardQuery] = useState('');
    const [fetched, setFetched] = useState<BeautyAppointment[] | null>(null);
    const [chartDates, setChartDates] = useState<Array<{ dateKey: string }> | null>(null);

    const selectedYmd = addDaysYmd(todayStr, dayOffset);
    const locale = tm('localeCode') || 'tr-TR';

    useEffect(() => {
        void loadCustomers({ includeAppointmentStats: false }).catch(() => {});
        void loadServices?.().catch(() => {});
    }, [loadCustomers, loadServices]);

    const paintRange = useMemo(() => clinicDashboardFirstPaintBounds(todayStr), [todayStr]);
    const chartRange = useMemo(() => clinicDashboardChartSummaryBounds(todayStr), [todayStr]);

    useEffect(() => {
        let cancel = false;
        fetchClinicDashboardWidgetAppointments(paintRange.start, paintRange.end)
            .then((rows) => {
                if (!cancel) setFetched(Array.isArray(rows) ? rows : []);
            })
            .catch(() => {
                if (!cancel) setFetched(null);
            });
        return () => {
            cancel = true;
        };
    }, [paintRange.start, paintRange.end]);

    useEffect(() => {
        let cancel = false;
        const stop = scheduleClinicDashboardDeferred(() => {
            fetchClinicDashboardChartDateKeys(chartRange.start, chartRange.end)
                .then((rows) => {
                    if (!cancel) setChartDates(Array.isArray(rows) ? rows : []);
                })
                .catch(() => {
                    if (!cancel) setChartDates(null);
                });
        });
        return () => {
            cancel = true;
            stop();
        };
    }, [chartRange.start, chartRange.end]);

    const source = useMemo(
        () => stampClinicAppointmentDisplayNames(fetched !== null ? fetched : appointments, {
            customers,
            services,
            specialists,
        }),
        [fetched, appointments, customers, services, specialists],
    );
    const selectedRows = source.filter((a) => beautyAppointmentDateKey(a) === selectedYmd);
    const selectedVisible = selectedRows
        .filter(beautyAptVisibleOnSchedule)
        .slice()
        .sort((a, b) => String(a.appointment_time || a.time || '').localeCompare(String(b.appointment_time || b.time || '')));
    const boardNeedle = boardQuery.trim().toLocaleLowerCase('tr-TR');
    const listedRows = boardNeedle
        ? selectedVisible.filter((apt) => {
            const blob = `${apt.customer_name || ''} ${apt.service_name || ''} ${apt.appointment_time || apt.time || ''}`;
            return blob.toLocaleLowerCase('tr-TR').includes(boardNeedle);
        })
        : selectedVisible;

    const week = useMemo(() => getWeekRangeLocal(ymdToDate(todayStr)), [todayStr]);
    const weekDays = eachYmd(week.start, week.end);
    const weekCounts = weekDays.map((day) => ({
        day,
        count: source.filter((a) => beautyAppointmentDateKey(a) === day && beautyAptVisibleOnSchedule(a)).length,
    }));
    const weekTotal = weekCounts.reduce((s, row) => s + row.count, 0);

    const monthSeries = useMemo(
        () =>
            buildClinicMonthSeries({
                anchorYmd: todayStr,
                locale,
                appointments: chartDates ?? source.map((row) => ({ dateKey: beautyAppointmentDateKey(row) })),
                customers: customers.map((row) => ({ createdAt: row.created_at })),
            }),
        [todayStr, locale, source, customers, chartDates],
    );

    const showSteps = customers.length === 0 && appointmentCount === 0 && selectedVisible.length === 0 && dayOffset === 0;
    const fill = (tpl: string, n: number) => tpl.replace('{n}', String(n));

    const dayColumns = useMemo<ColumnDef<BeautyAppointment>[]>(() => [
        {
            id: 'clock',
            accessorFn: (row) => formatTime(row.appointment_time ?? row.time),
            header: tm('bTimeHeader'),
            cell: ({ row }) => (
                <span
                    className="font-extrabold"
                    style={{ borderLeft: `4px solid ${kindColor(clinicDashboardStatusKind(String(row.original.status || '')))}`, paddingLeft: 8 }}
                >
                    {formatTime(row.original.appointment_time ?? row.original.time)}
                </span>
            ),
        },
        {
            id: 'customerService',
            accessorFn: (row) => `${row.customer_name || ''} ${row.service_name || ''}`,
            header: tm('bCustomerServiceHeader'),
            cell: ({ row }) => (
                <div className="min-w-0">
                    <div className="truncate font-bold">{row.original.customer_name || tm('bCustomerFallbackName')}</div>
                    <div className="truncate text-xs font-semibold text-slate-500">{row.original.service_name || '—'}</div>
                </div>
            ),
        },
        {
            id: 'amount',
            accessorFn: (row) => Number(row.total_price ?? 0),
            header: tm('bDashboardColAmount'),
            cell: ({ row }) => <span className="font-extrabold">{money(Number(row.original.total_price) || 0)}</span>,
        },
    ], [formatTime, tm]);

    const surveyRows = selectedVisible.filter((a) => String(a.status) === 'completed');
    const surveyColumns = useMemo<ColumnDef<BeautyAppointment>[]>(() => [
        {
            id: 'clock',
            accessorFn: (row) => formatTime(row.appointment_time ?? row.time),
            header: tm('bTimeHeader'),
        },
        {
            id: 'customerName',
            accessorFn: (row) => row.customer_name || '',
            header: tm('customer'),
            cell: ({ row }) => row.original.customer_name || tm('bCustomerFallbackName'),
        },
        {
            id: 'serviceName',
            accessorFn: (row) => row.service_name || '',
            header: tm('bCustomerServiceHeader'),
        },
    ], [formatTime, tm]);

    const crmRows = useMemo(
        () => uniqueNames(selectedVisible).map((name) => ({ name })),
        [selectedVisible],
    );
    const crmColumns = useMemo<ColumnDef<{ name: string }>[]>(() => [
        {
            id: 'customerName',
            accessorFn: (row) => row.name,
            header: tm('customer'),
        },
    ], [tm]);

    return (
        <>
            {showSteps ? (
                <section className="bg-white px-4 py-3" style={{ borderRadius: 16, border: `1px solid ${LINE}` }}>
                    <h2 className="text-[15px] font-extrabold">{tm('bClinicV2StepsTitle')}</h2>
                    <div className="mt-3 grid gap-2 md:grid-cols-3">
                        <Step n={1} title={tm('bClinicV2StepServices')} action={tm('bClinicV2StepGo')} onClick={() => openClinicDashboardTab('services')} />
                        <Step n={2} title={tm('bClinicV2StepClients')} action={tm('bClinicV2StepGo')} onClick={() => openClinicDashboardTab('clients')} />
                        <Step n={3} title={tm('bClinicV2StepCalendar')} action={tm('bClinicV2StepGo')} onClick={() => openClinicDashboardTab('calendar')} />
                    </div>
                </section>
            ) : null}

            <ClinicV2SearchGrafanaBar query={boardQuery} onQueryChange={setBoardQuery} />

            <ClinicV2ActivityPair appointments={source} todayStr={todayStr} />

            <section data-testid="clinic-v2-day" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.65fr) minmax(260px, 0.85fr)', gap: 12 }}>
                <div className="bg-white" style={{ borderRadius: 16, border: `1px solid ${LINE}`, minHeight: 220 }}>
                    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2" style={{ borderColor: LINE }}>
                        <DaySwitch
                            active={dayOffset === -1}
                            label={tm('bClinicV2Yesterday')}
                            onClick={() => setDayOffset(-1)}
                        />
                        <DaySwitch
                            active={dayOffset === 0}
                            label={tm('bClinicV2Today')}
                            onClick={() => setDayOffset(0)}
                        />
                        <DaySwitch
                            active={dayOffset === 1}
                            label={tm('bClinicV2Tomorrow')}
                            onClick={() => setDayOffset(1)}
                        />
                        <button
                            type="button"
                            onClick={() => openClinicDashboardTab('calendar')}
                            className="ml-auto rounded-lg border px-3 py-1 text-xs font-bold"
                            style={{ borderColor: LINE, color: BLUE }}
                        >
                            {tm('bClinicV2OpenCalendar')}
                        </button>
                    </div>
                    {selectedVisible.length === 0 ? (
                        <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
                            <CheckCircle2 size={42} color={BLUE} />
                            <div className="mt-3 text-[16px] font-extrabold">{tm('bClinicV2NoAppointments')}</div>
                            <button
                                type="button"
                                onClick={() => openClinicDashboardTab('calendar')}
                                className="mt-3 rounded-lg px-3 py-1.5 text-xs font-bold text-white"
                                style={{ background: BLUE }}
                            >
                                {tm('bClinicV2AddAppointment')}
                            </button>
                        </div>
                    ) : listedRows.length === 0 ? (
                        <div className="px-4 py-8 text-center text-sm font-semibold text-slate-500">{tm('bClinicV2SearchEmpty')}</div>
                    ) : (
                        <DevExDataGrid
                            data={listedRows}
                            columns={dayColumns}
                            pageSize={50}
                            enableExcelExport={false}
                            enablePrint={false}
                            enableRefresh={false}
                            autoFooterSums={false}
                            showColumnVisibilityToolbar={false}
                            storageNamespace="clinicV2DayApts"
                        />
                    )}
                    {canSurvey && surveyOn ? (
                        <aside className="border-t px-3 py-2 text-xs" style={{ borderColor: LINE }}>
                            <div className="font-extrabold">{tm('bClinicV2SurveyToggle')}</div>
                            {surveyRows.length === 0 ? (
                                <div className="py-1 font-semibold text-slate-400">0</div>
                            ) : (
                                <DevExDataGrid
                                    data={surveyRows}
                                    columns={surveyColumns}
                                    pageSize={50}
                                    enableExcelExport={false}
                                    enablePrint={false}
                                    enableRefresh={false}
                                    autoFooterSums={false}
                                    showColumnVisibilityToolbar={false}
                                    storageNamespace="clinicV2DaySurvey"
                                />
                            )}
                        </aside>
                    ) : null}
                    {crmMenu && crmOn ? (
                        <aside className="border-t px-3 py-2 text-xs" style={{ borderColor: LINE }}>
                            <div className="font-extrabold">{tm('bClinicV2CrmToggle')}</div>
                            {crmRows.length === 0 ? (
                                <div className="py-1 font-semibold text-slate-400">0</div>
                            ) : (
                                <DevExDataGrid
                                    data={crmRows}
                                    columns={crmColumns}
                                    pageSize={50}
                                    enableExcelExport={false}
                                    enablePrint={false}
                                    enableRefresh={false}
                                    autoFooterSums={false}
                                    showColumnVisibilityToolbar={false}
                                    storageNamespace="clinicV2DayCrm"
                                />
                            )}
                        </aside>
                    ) : null}
                </div>

                <div className="flex flex-col gap-3">
                    <div className="bg-white px-3 py-3" style={{ borderRadius: 16, border: `1px solid ${LINE}` }}>
                        <div className="flex items-center justify-between">
                            <h2 className="text-sm font-extrabold">{tm('bClinicV2WeekProgram')}</h2>
                            <span className="text-xs font-bold text-slate-500">{fill(tm('bClinicV2ApptCount'), weekTotal)}</span>
                        </div>
                        <div className="mt-2 grid grid-cols-7 gap-1">
                            {weekCounts.map((row) => {
                                const on = row.day === todayStr;
                                return (
                                    <div
                                        key={row.day}
                                        className="rounded-md px-0.5 py-1 text-center"
                                        style={{ background: on ? '#eff6ff' : '#f8fafc', color: on ? BLUE : '#334155' }}
                                    >
                                        <div className="text-[10px] font-bold">
                                            {ymdToDate(row.day).toLocaleDateString(locale, { weekday: 'short' })}
                                        </div>
                                        <div className="text-sm font-extrabold">{row.count}</div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                    <div className="bg-white px-3 py-4 text-center" style={{ borderRadius: 16, border: `1px solid ${LINE}` }}>
                        <h2 className="text-sm font-extrabold">{tm('cebeGirenNakit')}</h2>
                        {revenue > 0 ? (
                            <div className="mt-2 text-2xl font-extrabold" style={{ color: TEAL }}>{money(revenue)}</div>
                        ) : (
                            <div className="mt-3 flex flex-col items-center text-sm font-semibold text-slate-500">
                                <CheckCircle2 size={28} color="#22c55e" />
                                <span className="mt-1">{tm('bClinicV2NoPayment')}</span>
                            </div>
                        )}
                    </div>
                </div>
            </section>

            <ClinicDashboardV2Rich series={monthSeries} />
        </>
    );
}

function uniqueNames(rows: BeautyAppointment[]): string[] {
    const names = new Set<string>();
    for (const row of rows) {
        const name = String(row.customer_name || '').trim();
        if (name) names.add(name);
    }
    return Array.from(names);
}

function Step({ n, title, action, onClick }: { n: number; title: string; action: string; onClick: () => void }) {
    return (
        <div className="flex items-center gap-2 rounded-xl px-2 py-2" style={{ background: '#f8fafc', border: `1px solid ${LINE}` }}>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white" style={{ background: BLUE }}>{n}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-bold">{title}</span>
            <button type="button" onClick={onClick} className="rounded-md px-2 py-1 text-xs font-bold text-white" style={{ background: BLUE }}>{action}</button>
        </div>
    );
}

function DaySwitch({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="rounded-lg px-3 py-1 text-xs font-extrabold"
            style={{ background: active ? BLUE : '#f8fafc', color: active ? '#fff' : '#334155' }}
        >
            {label}
        </button>
    );
}
