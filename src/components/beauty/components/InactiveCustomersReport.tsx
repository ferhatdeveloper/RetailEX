import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw, UserX, Calendar, AlertTriangle, Users, Clock, X, CheckCircle, XCircle, Ban, MessageCircle } from 'lucide-react';
import { beautyService } from '../../../services/beautyService';
import type { BeautyAppointment } from '../../../types/beauty';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import { cn } from '../../ui/utils';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../../shared/PercentBodyModal';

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

type CustomerHistoryItem = {
  id: string;
  date: string;
  time?: string;
  service?: string;
  category?: string;
  staff?: string;
  status?: string;
  total?: number;
  isPackage?: boolean;
};

export function InactiveCustomersReport() {
  const { tm, language } = useLanguage();
  const { darkMode } = useTheme();
  const [rows, setRows] = useState<InactiveCustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [minDays, setMinDays] = useState(30);
  const [reloadKey, setReloadKey] = useState(0);

  const [selectedCustomer, setSelectedCustomer] = useState<InactiveCustomerRow | null>(null);
  const [customerHistory, setCustomerHistory] = useState<CustomerHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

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

  const handleOpenCustomer = async (row: InactiveCustomerRow) => {
    setSelectedCustomer(row);
    setLoadingHistory(true);
    setCustomerHistory([]);
    try {
      const appointments = await beautyService.getAppointmentsByCustomer(row.id);
      const history: CustomerHistoryItem[] = (appointments || []).map((apt: BeautyAppointment) => ({
        id: String(apt.id || ''),
        date: ymd(apt.appointment_date || apt.date || ''),
        time: String(apt.appointment_time || apt.time || '').slice(0, 5),
        service: String(apt.service_name || ''),
        category: apt.type || (apt.is_package_session ? 'Paket' : 'Normal'),
        staff: String(apt.staff_name || apt.specialist_name || ''),
        status: String(apt.status || ''),
        total: Number(apt.total_price || 0),
        isPackage: apt.is_package_session,
      }));
      history.sort((a, b) => (b.date > a.date ? 1 : -1));
      setCustomerHistory(history);
    } catch (err) {
      console.error('Failed to load customer history:', err);
    } finally {
      setLoadingHistory(false);
    }
  };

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
              onRowClick={handleOpenCustomer}
            />
          )}
        </>
      )}

      {selectedCustomer && (
        <PercentBodyModal onClose={() => setSelectedCustomer(null)} size="list" ariaLabel={tm('bCustomerHistory')}>
          <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-gray-700 shrink-0">
            <div className="flex items-center gap-3">
              <Calendar className="w-5 h-5 text-blue-600" />
              <div>
                <h3 className="text-lg font-bold text-slate-800 dark:text-white">{selectedCustomer.customerName}</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400">{selectedCustomer.phone}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {selectedCustomer.phone && selectedCustomer.phone !== '—' && (
                <a
                  href={`https://wa.me/${selectedCustomer.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(tm('bInactiveCustomerWhatsappMessage') || `Merhaba ${selectedCustomer.customerName}, sizi özledik! Yeni randevunuz için bizi arayabilirsiniz.`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-green-500 hover:bg-green-600 text-white font-medium transition-colors"
                >
                  <MessageCircle size={18} />
                  WhatsApp
                </a>
              )}
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-gray-700 transition-colors"
              >
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
          </div>

          <PercentBodyModalScrollBody className="p-4">
            {loadingHistory ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
              </div>
            ) : customerHistory.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-slate-500 dark:text-slate-400">
                <Calendar className="w-10 h-10 mb-2 opacity-50" />
                <p>{tm('bNoAppointments')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {customerHistory.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      'p-4 rounded-xl border',
                      darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200 shadow-sm'
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 flex-1">
                        <div className={cn(
                          'w-11 h-11 rounded-full flex items-center justify-center shrink-0',
                          item.status === 'completed' ? 'bg-emerald-100 text-emerald-600' :
                          item.status === 'no-show' ? 'bg-red-100 text-red-600' :
                          item.status === 'cancelled' ? 'bg-slate-100 text-slate-500' :
                          'bg-blue-100 text-blue-600'
                        )}>
                          {item.status === 'completed' ? <CheckCircle size={20} /> :
                           item.status === 'no-show' ? <XCircle size={20} /> :
                           item.status === 'cancelled' ? <Ban size={20} /> :
                           <Calendar size={20} />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className={cn('font-semibold text-base', darkMode ? 'text-white' : 'text-slate-800')}>
                              {item.service || '—'}
                            </p>
                            {item.isPackage && (
                              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-purple-100 text-purple-700">
                                Paket
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                            <span className={cn(
                              'inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium',
                              darkMode ? 'bg-blue-900/50 text-blue-300' : 'bg-blue-50 text-blue-700'
                            )}>
                              <Calendar size={12} />
                              {formatDate(item.date, language)}
                            </span>
                            {item.time && (
                              <span className={cn(
                                'inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium',
                                darkMode ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                              )}>
                                <Clock size={12} />
                                {item.time}
                              </span>
                            )}
                          </div>
                          {item.staff && (
                            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                              {tm('bStaff')}: {item.staff}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={cn(
                          'text-lg font-bold',
                          item.total && item.total > 0
                            ? (darkMode ? 'text-emerald-400' : 'text-emerald-600')
                            : (darkMode ? 'text-slate-400' : 'text-slate-500')
                        )}>
                          {item.total && item.total > 0
                            ? `${item.total.toLocaleString('tr-TR')} IQD`
                            : '—'}
                        </p>
                        <span className={cn(
                          'text-xs px-2 py-0.5 rounded-full font-medium mt-1 inline-block',
                          item.status === 'completed' ? 'bg-emerald-100 text-emerald-700' :
                          item.status === 'no_show' || item.status === 'no-show' ? 'bg-red-100 text-red-700' :
                          item.status === 'cancelled' ? 'bg-slate-100 text-slate-600' :
                          item.status === 'in_progress' ? 'bg-amber-100 text-amber-700' :
                          'bg-blue-100 text-blue-700'
                        )}>
                          {item.status === 'completed' ? tm('bCompleted') :
                           item.status === 'no_show' || item.status === 'no-show' ? tm('bNoShow') :
                           item.status === 'cancelled' ? tm('bCancelled') :
                           item.status === 'in_progress' ? tm('bInProgress') :
                           tm('bScheduled')}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PercentBodyModalScrollBody>

          <div className="flex justify-end p-4 border-t border-slate-200 dark:border-gray-700 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedCustomer(null)}
              className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-white hover:bg-slate-200 dark:hover:bg-gray-600 transition-colors font-medium"
            >
              {tm('bClose')}
            </button>
          </div>
        </PercentBodyModal>
      )}
    </div>
  );
}
