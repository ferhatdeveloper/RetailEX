import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarClock, Download, Filter, Loader2, RefreshCw, Calendar, CheckCircle2, Clock, XCircle, Wallet, Banknote } from 'lucide-react';
import { beautyService } from '../../../services/beautyService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import type { BeautyAppointment, BeautySale } from '../../../types/beauty';
import {
  beautySaleReceiptByAppointmentId,
  resolveBeautyAppointmentReceiptNumber,
} from '../../../utils/beautyAppointmentReceipt';
import { formatNumber } from '../../../utils/formatNumber';
import { defaultReportDateRange } from '../../../utils/reportDatePresets';
import { ReportDateRangePresets } from '../../shared/ReportDateRangePresets';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import { cn } from '../../ui/utils';

const BLUE = '#2563eb';
const TEAL = '#14b8a6';
const ORANGE = '#f59e0b';
const RED = '#ef4444';
const PINK = '#ec4899';
const EMERALD = '#10b981';
const VIOLET = '#8b5cf6';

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

type AppointmentDetailRow = {
  id: string;
  date: string;
  time: string;
  customerName: string;
  customerPhone: string;
  staffName: string;
  serviceName: string;
  duration: number;
  status: string;
  statusLabel: string;
  totalPrice: number;
  depositAmount: number;
  remainderPaid: number;
  receiptNumber: string;
  notes: string;
};

const STATUS_OPTIONS = [
  { value: '', labelKey: 'bAllStatuses' },
  { value: 'scheduled', labelKey: 'bStatusScheduled' },
  { value: 'confirmed', labelKey: 'bStatusConfirmed' },
  { value: 'pre_paid', labelKey: 'bStatusPrePaid' },
  { value: 'in_progress', labelKey: 'bStatusInProgress' },
  { value: 'completed', labelKey: 'bStatusCompleted' },
  { value: 'cancelled', labelKey: 'bStatusCancelled' },
  { value: 'no_show', labelKey: 'bStatusNoShow' },
];

function statusColor(status: string): string {
  switch (status.toLowerCase()) {
    case 'completed': return 'text-emerald-600 bg-emerald-50';
    case 'confirmed': return 'text-blue-600 bg-blue-50';
    case 'pre_paid': return 'text-violet-600 bg-violet-50';
    case 'in_progress': return 'text-amber-600 bg-amber-50';
    case 'scheduled': return 'text-slate-600 bg-slate-100';
    case 'cancelled': return 'text-red-600 bg-red-50';
    case 'no_show': return 'text-orange-600 bg-orange-50';
    default: return 'text-slate-600 bg-slate-100';
  }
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

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function ymd(value: unknown): string {
  const match = String(value ?? '').trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function timeStr(value: unknown): string {
  return String(value ?? '').trim().slice(0, 5) || '—';
}

export function AppointmentDetailReport() {
  const { tm, language } = useLanguage();
  const { darkMode } = useTheme();
  const [range, setRange] = useState(() => defaultReportDateRange('month'));
  const [rows, setRows] = useState<BeautyAppointment[]>([]);
  const [sales, setSales] = useState<BeautySale[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const statusLabel = (status: string): string => {
    switch (status.toLowerCase()) {
      case 'scheduled': return tm('bStatusScheduled');
      case 'confirmed': return tm('bStatusConfirmed');
      case 'pre_paid': return tm('bStatusPrePaid');
      case 'in_progress': return tm('bStatusInProgress');
      case 'completed': return tm('bStatusCompleted');
      case 'cancelled': return tm('bStatusCancelled');
      case 'no_show': return tm('bStatusNoShow');
      default: return status || '—';
    }
  };

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    setError('');

    Promise.all([
      beautyService.getAppointmentsInRange(range.from, range.to, { includeDepositCollected: true }),
      beautyService.getSalesInRange(range.from, range.to),
    ])
      .then(([data, saleRows]) => {
        if (cancel) return;
        setRows(data || []);
        setSales(saleRows || []);
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setRows([]);
        setSales([]);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });

    return () => { cancel = true; };
  }, [range.from, range.to, reloadKey]);

  const filteredRows = useMemo(() => {
    if (!statusFilter) return rows;
    return rows.filter((r) => String(r.status ?? '').toLowerCase() === statusFilter);
  }, [rows, statusFilter]);

  const receiptByAppointmentId = useMemo(() => beautySaleReceiptByAppointmentId(sales), [sales]);

  const detailRows: AppointmentDetailRow[] = useMemo(() => {
    return filteredRows.map((row) => ({
      id: String(row.id ?? ''),
      date: ymd(row.date ?? row.appointment_date),
      time: timeStr(row.time ?? row.appointment_time),
      customerName: String(row.customer_name ?? '').trim() || '—',
      customerPhone: String(row.customer_phone ?? '').trim() || '—',
      staffName: String(row.specialist_name ?? row.staff_name ?? '').trim() || '—',
      serviceName: String(row.service_name ?? '').trim() || '—',
      duration: num(row.duration),
      status: String(row.status ?? '').toLowerCase(),
      statusLabel: statusLabel(String(row.status ?? '')),
      totalPrice: num(row.total_price),
      depositAmount: num(row.deposit_amount),
      remainderPaid: num(row.remainder_paid_amount),
      receiptNumber: resolveBeautyAppointmentReceiptNumber(row, receiptByAppointmentId) || '—',
      notes: String(row.notes ?? '').trim(),
    })).sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.time.localeCompare(a.time);
    });
  }, [filteredRows, receiptByAppointmentId]);

  const kpiStats = useMemo(() => {
    const total = detailRows.length;
    const completed = detailRows.filter((r) => r.status === 'completed').length;
    const scheduled = detailRows.filter((r) => r.status === 'scheduled' || r.status === 'confirmed' || r.status === 'pre_paid').length;
    const cancelled = detailRows.filter((r) => r.status === 'cancelled').length;
    const noShow = detailRows.filter((r) => r.status === 'no_show').length;
    const totalRevenue = detailRows.reduce((s, r) => s + r.totalPrice, 0);
    const totalDeposit = detailRows.reduce((s, r) => s + r.depositAmount, 0);
    return { total, completed, scheduled, cancelled, noShow, totalRevenue, totalDeposit };
  }, [detailRows]);

  const columns: ReportColumnTableCol<AppointmentDetailRow>[] = useMemo(() => [
    {
      key: 'date',
      header: tm('bAppointmentDate'),
      sortable: true,
      size: 120,
      render: (row) => formatDate(row.date, language),
    },
    { key: 'time', header: tm('bAppointmentTime'), sortable: true, size: 80 },
    { key: 'customerName', header: tm('bCustomerName'), sortable: true, size: 180 },
    { key: 'customerPhone', header: tm('bPhone'), sortable: true, size: 130 },
    { key: 'staffName', header: tm('bStaffName'), sortable: true, size: 150 },
    { key: 'serviceName', header: tm('bServiceName'), sortable: true, size: 180 },
    { key: 'receiptNumber', header: tm('receiptFicheNo'), sortable: true, size: 140 },
    {
      key: 'duration',
      header: tm('bDuration'),
      sortable: true,
      align: 'right',
      size: 80,
      render: (row) => `${row.duration} dk`,
    },
    {
      key: 'statusLabel',
      header: tm('bStatus'),
      sortable: true,
      size: 120,
      render: (row) => (
        <span className={cn('px-2 py-0.5 rounded-full text-xs font-semibold', statusColor(row.status))}>
          {row.statusLabel}
        </span>
      ),
    },
    {
      key: 'totalPrice',
      header: tm('bAmount'),
      sortable: true,
      align: 'right',
      size: 110,
      render: (row) => formatNumber(row.totalPrice, 0),
      footerSum: true,
      footerFormat: (sum) => formatNumber(sum, 0),
    },
    {
      key: 'depositAmount',
      header: tm('bDepositAmount'),
      sortable: true,
      align: 'right',
      size: 110,
      render: (row) => row.depositAmount > 0 ? formatNumber(row.depositAmount, 0) : '—',
      footerSum: true,
      footerFormat: (sum) => formatNumber(sum, 0),
    },
    {
      key: 'remainderPaid',
      header: tm('bRemainderPaid'),
      sortable: true,
      align: 'right',
      size: 110,
      render: (row) => row.remainderPaid > 0 ? formatNumber(row.remainderPaid, 0) : '—',
      footerSum: true,
      footerFormat: (sum) => formatNumber(sum, 0),
    },
    {
      key: 'notes',
      header: tm('bNotes'),
      size: 200,
      render: (row) => row.notes ? (
        <span className="truncate max-w-[180px] block" title={row.notes}>{row.notes}</span>
      ) : '—',
    },
  ], [tm, language]);

  const exportCsv = () => {
    const headers = [
      tm('bAppointmentDate'), tm('bAppointmentTime'), tm('bCustomerName'), tm('bPhone'),
      tm('bStaffName'), tm('bServiceName'), tm('receiptFicheNo'), tm('bDuration'), tm('bStatus'),
      tm('bAmount'), tm('bDepositAmount'), tm('bRemainderPaid'), tm('bNotes'),
    ];
    const csvRows = detailRows.map((r) => [
      r.date, r.time, r.customerName, r.customerPhone,
      r.staffName, r.serviceName, r.receiptNumber, r.duration, r.statusLabel,
      r.totalPrice, r.depositAmount, r.remainderPaid, r.notes.replace(/"/g, '""'),
    ].map((v) => `"${v}"`).join(','));
    const csv = [headers.join(','), ...csvRows].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `randevu-raporu-${range.from}-${range.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <CalendarClock className="w-6 h-6 text-blue-600" />
          <h2 className={cn('text-xl font-bold', darkMode ? 'text-white' : 'text-slate-800')}>
            {tm('bAppointmentDetailReport')}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={exportCsv}
            disabled={detailRows.length === 0}
            className={cn(
              'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
              darkMode
                ? 'bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50'
                : 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50'
            )}
          >
            <Download className="w-4 h-4" />
            {tm('bExportCsv')}
          </button>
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

      <div className="flex flex-wrap items-end gap-4">
        <ReportDateRangePresets value={range} onChange={setRange} tm={tm} />

        <label className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-slate-500" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={cn(
              'px-3 py-1.5 rounded-lg border text-sm font-medium',
              darkMode
                ? 'bg-gray-700 border-gray-600 text-white'
                : 'bg-white border-slate-200 text-slate-700'
            )}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{tm(opt.labelKey)}</option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : error ? (
        <div className="flex items-center justify-center py-20 text-red-600">{error}</div>
      ) : (
        <>
          <div className="grid grid-cols-7 gap-3">
            <MetricCard
              tint={BLUE}
              title={tm('bTotalAppointments') || 'TOPLAM RANDEVU'}
              value={formatNumber(kpiStats.total, 0)}
              icon={<Calendar size={16} />}
            />
            <MetricCard
              tint={EMERALD}
              title={tm('bStatusCompleted') || 'TAMAMLANDI'}
              value={formatNumber(kpiStats.completed, 0)}
              icon={<CheckCircle2 size={16} />}
            />
            <MetricCard
              tint={TEAL}
              title={tm('bPendingAppointments') || 'BEKLEYEN'}
              value={formatNumber(kpiStats.scheduled, 0)}
              icon={<Clock size={16} />}
            />
            <MetricCard
              tint={RED}
              title={tm('bStatusCancelled') || 'İPTAL'}
              value={formatNumber(kpiStats.cancelled, 0)}
              icon={<XCircle size={16} />}
            />
            <MetricCard
              tint={PINK}
              title={tm('bStatusNoShow') || 'GELMEDİ'}
              value={formatNumber(kpiStats.noShow, 0)}
              icon={<XCircle size={16} />}
            />
            <MetricCard
              tint={VIOLET}
              title={tm('bTotalRevenue') || 'TOPLAM GELİR'}
              value={formatNumber(kpiStats.totalRevenue, 0)}
              icon={<Wallet size={16} />}
            />
            <MetricCard
              tint={ORANGE}
              title={tm('bTotalDeposit') || 'AVANS'}
              value={formatNumber(kpiStats.totalDeposit, 0)}
              icon={<Banknote size={16} />}
            />
          </div>

          {detailRows.length === 0 ? (
            <div className={cn(
              'flex flex-col items-center justify-center py-16 rounded-xl border',
              darkMode ? 'bg-gray-800 border-gray-700' : 'bg-slate-50 border-slate-200'
            )}>
              <CalendarClock className={cn('w-12 h-12 mb-3', darkMode ? 'text-slate-500' : 'text-slate-400')} />
              <p className={cn('text-lg font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                {tm('bNoAppointmentsInRange')}
              </p>
            </div>
          ) : (
            <ReportColumnTable
              data={detailRows}
              columns={columns}
              pageSize={50}
              enableFiltering
              enablePagination
              storageNamespace="beauty-appointment-detail-report"
              footerLabel={tm('reportsTotalsRow')}
            />
          )}
        </>
      )}
    </div>
  );
}
