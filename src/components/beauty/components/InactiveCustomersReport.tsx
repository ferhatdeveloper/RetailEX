import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw, UserX, Calendar, AlertTriangle, Users, Clock } from 'lucide-react';
import { beautyService } from '../../../services/beautyService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import { cn } from '../../ui/utils';

const TEAL = '#14b8a6';
const ORANGE = '#f59e0b';
const RED = '#ef4444';
const PINK = '#ec4899';
const SLATE = '#64748b';

function MetricCard({
  tint,
  title,
  value,
  footer,
  icon,
}: {
  tint: string;
  title: string;
  value: string | number;
  footer?: string;
  icon: ReactNode;
}) {
  return (
    <article className="relative overflow-hidden px-3 py-3 text-white" style={{ borderRadius: 12, background: tint, minHeight: 90 }}>
      <div className="pr-8 text-[11px] font-bold uppercase tracking-wide text-white/90">{title}</div>
      <div className="mt-1 text-[26px] font-extrabold leading-none">{value}</div>
      {footer && <div className="mt-1.5 text-[10px] font-semibold text-white/80">{footer}</div>}
      <span className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-white/20">{icon}</span>
    </article>
  );
}

type InactiveCustomerRow = {
  id: string;
  customerName: string;
  phone: string;
  lastAppointment: string;
  lostDays: number;
  totalAppointments: number;
};

function ymd(value: unknown): string {
  const match = String(value ?? '').trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function daysBetween(start: string, end: string): number {
  const a = Date.parse(`${start}T00:00:00`);
  const b = Date.parse(`${end}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function formatDate(dateStr: string, language: string): string {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return dateStr;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const locale = language === 'en' ? 'en-US' : language === 'ar' ? 'ar-SA' : 'tr-TR';
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
  } catch {
    return `${match[3]}.${match[2]}.${match[1]}`;
  }
}

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function InactiveCustomersReport() {
  const { tm, language } = useLanguage();
  const { darkMode } = useTheme();
  const [rows, setRows] = useState<InactiveCustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [minDays, setMinDays] = useState(30);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    setError('');

    beautyService.getCustomers()
      .then((customers) => {
        if (cancel) return;
        const today = todayYmd();
        const inactive: InactiveCustomerRow[] = [];

        for (const customer of customers || []) {
          const lastDate = ymd(customer.last_appointment_date || customer.lastAppointmentDate);
          const appointmentCount = Number(customer.appointment_count || customer.appointmentCount || 0);
          if (!lastDate || appointmentCount === 0) continue;

          const days = daysBetween(lastDate, today);
          if (days >= minDays) {
            inactive.push({
              id: String(customer.id),
              customerName: String(customer.name || customer.full_name || '').trim() || '—',
              phone: String(customer.phone || customer.phone_number || '').trim() || '—',
              lastAppointment: lastDate,
              lostDays: days,
              totalAppointments: appointmentCount,
            });
          }
        }

        inactive.sort((a, b) => b.lostDays - a.lostDays);
        setRows(inactive);
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setRows([]);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });

    return () => { cancel = true; };
  }, [minDays, reloadKey]);

  const kpiStats = useMemo(() => {
    const total = rows.length;
    const over60 = rows.filter((r) => r.lostDays >= 60).length;
    const over90 = rows.filter((r) => r.lostDays >= 90).length;
    const over180 = rows.filter((r) => r.lostDays >= 180).length;
    const avgDays = total > 0 ? Math.round(rows.reduce((s, r) => s + r.lostDays, 0) / total) : 0;
    return { total, over60, over90, over180, avgDays };
  }, [rows]);

  const columns: ReportColumnTableCol<InactiveCustomerRow>[] = useMemo(() => [
    { key: 'customerName', header: tm('bCustomerName'), sortable: true },
    { key: 'phone', header: tm('bPhone'), sortable: true },
    {
      key: 'lastAppointment',
      header: tm('bLastAppointment'),
      sortable: true,
      render: (row) => formatDate(row.lastAppointment, language),
    },
    {
      key: 'lostDays',
      header: tm('bInactiveDays'),
      sortable: true,
      align: 'right',
      render: (row) => (
        <span className={cn(
          'font-semibold',
          row.lostDays >= 180 ? 'text-red-600' :
          row.lostDays >= 90 ? 'text-orange-600' :
          row.lostDays >= 60 ? 'text-amber-600' :
          'text-slate-600'
        )}>
          {row.lostDays} {tm('bDays')}
        </span>
      ),
    },
    {
      key: 'totalAppointments',
      header: tm('bTotalAppointments'),
      sortable: true,
      align: 'right',
    },
  ], [tm, language]);

  const thresholdOptions = [
    { value: 7, label: `7 ${tm('bDays')}` },
    { value: 14, label: `14 ${tm('bDays')}` },
    { value: 30, label: `30 ${tm('bDays')}` },
    { value: 60, label: `60 ${tm('bDays')}` },
    { value: 90, label: `90 ${tm('bDays')}` },
    { value: 180, label: `180 ${tm('bDays')}` },
  ];

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <UserX className="w-6 h-6 text-slate-600" />
          <h2 className={cn(
            'text-xl font-bold',
            darkMode ? 'text-white' : 'text-slate-800'
          )}>
            {tm('bInactiveCustomersReport')}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <span className={cn('text-sm font-medium', darkMode ? 'text-slate-300' : 'text-slate-600')}>
              {tm('bMinInactiveDays')}:
            </span>
            <select
              value={minDays}
              onChange={(e) => setMinDays(Number(e.target.value))}
              className={cn(
                'px-3 py-1.5 rounded-lg border text-sm font-medium',
                darkMode
                  ? 'bg-gray-700 border-gray-600 text-white'
                  : 'bg-white border-slate-200 text-slate-700'
              )}
            >
              {thresholdOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={loading}
            className={cn(
              'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
              darkMode
                ? 'bg-gray-700 text-white hover:bg-gray-600'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            )}
          >
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            {tm('bRefresh')}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : error ? (
        <div className="flex items-center justify-center py-20 text-red-600">
          <AlertTriangle className="w-6 h-6 mr-2" />
          {error}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-5 gap-3">
            <MetricCard
              tint={TEAL}
              title={tm('bInactiveTotal') || 'TOPLAM'}
              value={kpiStats.total}
              icon={<Users size={16} />}
            />
            <MetricCard
              tint={ORANGE}
              title={tm('bInactiveOver60') || '60+ GÜN'}
              value={kpiStats.over60}
              icon={<AlertTriangle size={16} />}
            />
            <MetricCard
              tint={PINK}
              title={tm('bInactiveOver90') || '90+ GÜN'}
              value={kpiStats.over90}
              footer={kpiStats.over90 > 0 ? 'Dikkat!' : undefined}
              icon={<AlertTriangle size={16} />}
            />
            <MetricCard
              tint={RED}
              title={tm('bInactiveOver180') || '180+ GÜN'}
              value={kpiStats.over180}
              footer={kpiStats.over180 > 0 ? 'Kritik!' : undefined}
              icon={<UserX size={16} />}
            />
            <MetricCard
              tint={SLATE}
              title={tm('bInactiveAvgDays') || 'ORTALAMA'}
              value={`${kpiStats.avgDays} ${tm('bDays') || 'gün'}`}
              icon={<Clock size={16} />}
            />
          </div>

          {rows.length === 0 ? (
            <div className={cn(
              'flex flex-col items-center justify-center py-16 rounded-xl border',
              darkMode ? 'bg-gray-800 border-gray-700' : 'bg-slate-50 border-slate-200'
            )}>
              <UserX className={cn('w-12 h-12 mb-3', darkMode ? 'text-slate-500' : 'text-slate-400')} />
              <p className={cn('text-lg font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                {tm('bNoInactiveCustomers')}
              </p>
              <p className={cn('text-sm', darkMode ? 'text-slate-500' : 'text-slate-400')}>
                {tm('bNoInactiveCustomersHint')}
              </p>
            </div>
          ) : (
            <ReportColumnTable
              data={rows}
              columns={columns}
              pageSize={25}
              enableFiltering
              enablePagination
            />
          )}
        </>
      )}
    </div>
  );
}
