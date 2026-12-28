/**
 * Klinik panosu üst bölgesi: karşılama şeridi ve dört KPI kartı.
 * Tahsilat tutarı dışarıdan gelir; bu bileşen kasa formülünü yeniden hesaplamaz.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Calendar, Gauge, Users, Wallet } from 'lucide-react';
import { useLanguage } from '../../../contexts/LanguageContext';
import type { BeautyAppointment, BeautySpecialist } from '../../../types/beauty';
import { beautyAppointmentDateKey } from '../../../utils/dateLocal';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { buildClinicV2View } from '../../../utils/clinicV2Charts';
import { useBeautyStore } from '../store/useBeautyStore';
import { usePermission } from '../../../shared/hooks/usePermission';
import { canAccessBeautySurveyScreens } from '../../../utils/beautySurveyReportVisibility';

const BLUE = '#2563eb';
const RED = '#f04438';
const TEAL = '#14b8a6';
const ORANGE = '#f59e0b';

export type ClinicDashboardHeroProps = {
    revenue: number;
    appointmentCount: number;
    cancelledCount: number;
    appointments: BeautyAppointment[];
    specialists: BeautySpecialist[];
    todayStr: string;
    surveyPressed?: boolean;
    onSurveyClick?: () => void;
    crmVisible?: boolean;
    crmPressed?: boolean;
    onCrmClick?: () => void;
    /** V1 alt şeritte tahsilat durduğu için üstteki üçüncü kart doluluk gösterir. */
    thirdCard?: 'collection' | 'occupancy';
};

export function clinicDashboardStatusKind(status: string): 'new' | 'confirmed' | 'arrived' | 'noshow' | 'cancelled' {
    const s = status.toLowerCase();
    if (s === 'confirmed' || s === 'pre_paid') return 'confirmed';
    if (s === 'in_progress' || s === 'completed') return 'arrived';
    if (s === 'no_show') return 'noshow';
    if (s === 'cancelled' || s === 'canceled') return 'cancelled';
    return 'new';
}

export function openClinicDashboardTab(tab: string) {
    window.dispatchEvent(new CustomEvent('retailex-beauty-open-tab', { detail: { tab } }));
}

function sessionName(): string {
    try {
        const raw = localStorage.getItem('exretail_session');
        if (!raw) return '';
        const user = JSON.parse(raw)?.user;
        return String(user?.full_name || user?.username || '').trim();
    } catch {
        return '';
    }
}

function ymdToDate(ymd: string): Date {
    const [y, m, d] = ymd.split('-').map((n) => Number(n));
    return new Date(y || 1970, (m || 1) - 1, d || 1);
}

function money(n: number): string {
    return formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 });
}

export function ClinicDashboardHero({
    revenue,
    appointmentCount,
    cancelledCount,
    appointments,
    specialists,
    todayStr,
    surveyPressed,
    onSurveyClick,
    crmVisible = false,
    crmPressed,
    onCrmClick,
    thirdCard = 'collection',
}: ClinicDashboardHeroProps) {
    const { tm } = useLanguage();
    const { hasPermission } = usePermission();
    const canSurvey = canAccessBeautySurveyScreens(hasPermission);
    const customers = useBeautyStore((s) => s.customers);
    const loadCustomers = useBeautyStore((s) => s.loadCustomers);
    const [clock, setClock] = useState(() => new Date());
    const [name] = useState(sessionName);
    const locale = tm('localeCode') || 'tr-TR';

    useEffect(() => {
        const id = window.setInterval(() => setClock(new Date()), 1000);
        return () => window.clearInterval(id);
    }, []);

    useEffect(() => {
        void loadCustomers({ includeAppointmentStats: false }).catch(() => {});
    }, [loadCustomers]);

    const todayRows = useMemo(
        () => appointments.filter((a) => beautyAppointmentDateKey(a) === todayStr),
        [appointments, todayStr],
    );

    const buckets = useMemo(() => {
        const c = { scheduled: 0, confirmed: 0, arrived: 0, noshow: 0, cancelled: 0 };
        for (const row of todayRows) {
            const kind = clinicDashboardStatusKind(String(row.status || ''));
            if (kind === 'new') c.scheduled += 1;
            else if (kind === 'confirmed') c.confirmed += 1;
            else if (kind === 'arrived') c.arrived += 1;
            else if (kind === 'noshow') c.noshow += 1;
            else c.cancelled += 1;
        }
        return c;
    }, [todayRows]);

    const noShowRate = todayRows.length ? Math.round((buckets.noshow / todayRows.length) * 100) : 0;
    const occupancy = useMemo(
        () =>
            buildClinicV2View({
                appointments,
                specialists,
                todayStr,
                dateKeyOf: beautyAppointmentDateKey,
                unassignedLabel: tm('bClinicV2Unassigned'),
            }).occupancyRate,
        [appointments, specialists, todayStr, tm],
    );

    const monthPrefix = todayStr.slice(0, 7);
    const datedCustomers = customers.filter((c) => String(c.created_at || '').startsWith(monthPrefix));
    const knowCreated = customers.some((c) => String(c.created_at || '').trim());
    const customerValue = knowCreated ? datedCustomers.length : customers.length;
    const customerLabel = knowCreated ? tm('bClinicV2NewThisMonth') : tm('bClinicV2RegisteredCustomers');

    const dateLabel = ymdToDate(todayStr).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        weekday: 'long',
    });
    const clockLabel = clock.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const fill = (tpl: string, n: number) => tpl.replace('{n}', String(n));

    const handleSurvey = () => {
        if (onSurveyClick) onSurveyClick();
        else openClinicDashboardTab('surveys');
    };

    return (
        <div className="flex flex-col gap-3" data-testid="clinic-dashboard-hero">
            <section
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-white"
                style={{ borderRadius: 16, background: 'linear-gradient(90deg,#1e40af 0%,#2563eb 52%,#38bdf8 100%)' }}
            >
                <div className="min-w-0">
                    <div className="text-[22px] font-extrabold leading-tight">
                        {tm('bClinicV2Hello')}{name ? `, ${name}` : ''}
                    </div>
                    <div className="mt-1 text-[13px] font-medium text-white/90">
                        {dateLabel}
                        <span className="mx-2 opacity-70">·</span>
                        {clockLabel}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-[12px] font-bold">
                        <Chip text={fill(tm('bClinicV2CustomerChip'), customers.length)} />
                        <Chip text={fill(tm('bClinicV2ApptCount'), appointmentCount)} />
                        <Chip text={`${tm('bClinicV2KpiOccupancy')} %${occupancy}`} />
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <GhostButton label={tm('bClinicV2OpenCalendar')} onClick={() => openClinicDashboardTab('calendar')} />
                    <GhostButton label={tm('bClinicV2OpenClients')} onClick={() => openClinicDashboardTab('clients')} />
                    <GhostButton label={tm('bClinicV2OpenServices')} onClick={() => openClinicDashboardTab('services')} />
                    {canSurvey ? (
                        <GhostButton
                            label={tm('bClinicV2SurveyToggle')}
                            pressed={surveyPressed}
                            onClick={handleSurvey}
                        />
                    ) : null}
                    {crmVisible && onCrmClick ? (
                        <GhostButton
                            label={tm('bClinicV2CrmToggle')}
                            pressed={crmPressed}
                            onClick={onCrmClick}
                        />
                    ) : null}
                </div>
            </section>

            <section style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
                <Metric
                    tint={BLUE}
                    title={tm('bClinicV2KpiAppointments')}
                    value={String(appointmentCount)}
                    icon={<Calendar size={18} />}
                    footer={`${tm('bClinicV2StatusNew')} ${buckets.scheduled} · ${tm('bClinicV2StatusConfirmed')} ${buckets.confirmed} · ${tm('bClinicV2StatusArrived')} ${buckets.arrived} · ${tm('bClinicV2StatusNoShow')} ${buckets.noshow} · ${tm('bKpiCancelledLabel')} ${cancelledCount || buckets.cancelled}`}
                />
                <Metric
                    tint={RED}
                    title={tm('bClinicV2NoShowRate')}
                    value={`%${noShowRate}`}
                    icon={<Users size={18} />}
                    footer={`${buckets.noshow} / ${todayRows.length || 0}`}
                />
                {thirdCard === 'occupancy' ? (
                    <Metric
                        tint={TEAL}
                        title={tm('bClinicV2KpiOccupancy')}
                        value={`%${occupancy}`}
                        icon={<Gauge size={18} />}
                        footer={tm('bClinicV2OccupancyHint')}
                    />
                ) : (
                    <Metric
                        tint={TEAL}
                        title={tm('cebeGirenNakit')}
                        value={money(revenue)}
                        icon={<Wallet size={18} />}
                        footer={tm('bClinicV2Today')}
                    />
                )}
                <Metric
                    tint={ORANGE}
                    title={customerLabel}
                    value={String(customerValue)}
                    icon={<Users size={18} />}
                    footer={fill(tm('bClinicV2CustomerChip'), customers.length)}
                />
            </section>
        </div>
    );
}

function Chip({ text }: { text: string }) {
    return (
        <span className="rounded-md bg-white/20 px-2 py-0.5">{text}</span>
    );
}

function GhostButton({ label, onClick, pressed }: { label: string; onClick: () => void; pressed?: boolean }) {
    return (
        <button
            type="button"
            aria-pressed={pressed}
            onClick={onClick}
            className="rounded-lg px-3 py-1.5 text-xs font-bold"
            style={{ background: pressed ? '#fff' : 'rgba(255,255,255,0.18)', color: pressed ? BLUE : '#fff' }}
        >
            {label}
        </button>
    );
}

function Metric({
    tint,
    title,
    value,
    footer,
    icon,
}: {
    tint: string;
    title: string;
    value: string;
    footer: string;
    icon: ReactNode;
}) {
    return (
        <article className="relative overflow-hidden px-3 py-3 text-white" style={{ borderRadius: 16, background: tint, minHeight: 108 }}>
            <div className="pr-10 text-[12px] font-bold uppercase tracking-wide text-white/90">{title}</div>
            <div className="mt-1 text-[30px] font-extrabold leading-none">{value}</div>
            <div className="mt-2 text-[11px] font-semibold text-white/90">{footer}</div>
            <span className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/20">{icon}</span>
        </article>
    );
}
