import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw, BarChart3, TrendingUp, Users, DollarSign, Layers, LayoutGrid, Table, X, Calendar, User, Clock, Banknote } from 'lucide-react';
import { beautyService } from '../../../services/beautyService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import { ReportYmdDatePicker } from '../../shared/ReportDateRangePresets';
import { formatLocalYmd } from '../../../utils/dateLocal';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../../shared/PercentBodyModal';
import { cn } from '../../ui/utils';
import type { BeautyAppointment, BeautyService } from '../../../types/beauty';
import { AppointmentStatus } from '../../../types/beauty';

const CATEGORY_COLORS: Record<string, string> = {
  laser: '#ef4444',
  hair_salon: '#f97316',
  beauty: '#ec4899',
  hair_transplant: '#8b5cf6',
  botox: '#06b6d4',
  filler: '#14b8a6',
  physical_therapy: '#22c55e',
  massage: '#84cc16',
  skincare: '#eab308',
  makeup: '#f43f5e',
  nails: '#a855f7',
  spa: '#3b82f6',
  other: '#64748b',
};

const CATEGORY_LABELS: Record<string, { tr: string; en: string; ar: string; ku: string }> = {
  laser: { tr: 'Lazer', en: 'Laser', ar: 'ليزر', ku: 'لەیزەر' },
  hair_salon: { tr: 'Kuaför', en: 'Hair Salon', ar: 'صالون الشعر', ku: 'شانەکردن' },
  beauty: { tr: 'Güzellik', en: 'Beauty', ar: 'الجمال', ku: 'جوانکاری' },
  hair_transplant: { tr: 'Saç Ekimi', en: 'Hair Transplant', ar: 'زراعة الشعر', ku: 'چاندنی پرچ' },
  botox: { tr: 'Botoks', en: 'Botox', ar: 'بوتوكس', ku: 'بۆتۆکس' },
  filler: { tr: 'Dolgu', en: 'Filler', ar: 'فيلر', ku: 'پڕکەرەوە' },
  physical_therapy: { tr: 'Fizik Tedavi', en: 'Physical Therapy', ar: 'العلاج الطبيعي', ku: 'فیزیۆتێراپی' },
  massage: { tr: 'Masaj', en: 'Massage', ar: 'تدليك', ku: 'ماساژ' },
  skincare: { tr: 'Cilt Bakımı', en: 'Skincare', ar: 'العناية بالبشرة', ku: 'چاودێری پێست' },
  makeup: { tr: 'Makyaj', en: 'Makeup', ar: 'مكياج', ku: 'مەیکەپ' },
  nails: { tr: 'Tırnak', en: 'Nails', ar: 'الأظافر', ku: 'نینۆک' },
  spa: { tr: 'SPA', en: 'SPA', ar: 'سبا', ku: 'سپا' },
  other: { tr: 'Diğer', en: 'Other', ar: 'أخرى', ku: 'تر' },
};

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

type CategoryRow = {
  category: string;
  categoryLabel: string;
  color: string;
  count: number;
  totalRevenue: number;
  avgPrice: number;
  percentage: number;
};

const fmt = (n: number) => formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 });

function polarToCartesian(cx: number, cy: number, r: number, angle: number) {
  const rad = (angle - 90) * Math.PI / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, innerR: number, outerR: number, startAngle: number, endAngle: number) {
  const start1 = polarToCartesian(cx, cy, outerR, endAngle);
  const end1 = polarToCartesian(cx, cy, outerR, startAngle);
  const start2 = polarToCartesian(cx, cy, innerR, startAngle);
  const end2 = polarToCartesian(cx, cy, innerR, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? 0 : 1;
  return [
    'M', start1.x, start1.y,
    'A', outerR, outerR, 0, largeArc, 0, end1.x, end1.y,
    'L', start2.x, start2.y,
    'A', innerR, innerR, 0, largeArc, 1, end2.x, end2.y,
    'Z'
  ].join(' ');
}

function CategoryDonutChart({ data, darkMode }: { data: CategoryRow[]; darkMode: boolean }) {
  const total = data.reduce((s, r) => s + r.count, 0);
  if (total === 0) return null;
  
  const SIZE = 280;
  const CX = 140;
  const CY = 140;
  const INNER = 70;
  const OUTER = 110;
  
  let currentAngle = 0;
  const arcs = data.map((row) => {
    const angle = (row.count / total) * 360;
    const start = currentAngle;
    currentAngle += angle;
    return { ...row, startAngle: start, endAngle: currentAngle };
  });

  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width="100%" height={SIZE}>
      {arcs.map((arc) => (
        <path
          key={arc.category}
          d={describeArc(CX, CY, INNER, OUTER, arc.startAngle, arc.endAngle - 0.5)}
          fill={arc.color}
          stroke="#ffffff"
          strokeWidth={2}
        >
          <title>{`${arc.categoryLabel}: ${arc.count} (${arc.percentage}%)`}</title>
        </path>
      ))}
      <text x={CX} y={CY - 8} textAnchor="middle" className="text-2xl font-bold" fill={darkMode ? '#fff' : '#1e293b'}>
        {total}
      </text>
      <text x={CX} y={CY + 16} textAnchor="middle" className="text-sm" fill={darkMode ? '#94a3b8' : '#64748b'}>
        İşlem
      </text>
    </svg>
  );
}

function CategoryBarChart({ data, darkMode, type }: { data: CategoryRow[]; darkMode: boolean; type: 'count' | 'revenue' }) {
  const maxValue = Math.max(...data.map((r) => type === 'count' ? r.count : r.totalRevenue), 1);
  const barHeight = 32;
  const gap = 8;
  const chartHeight = data.length * (barHeight + gap);
  const labelWidth = 100;
  const chartWidth = 300;

  return (
    <svg viewBox={`0 0 ${labelWidth + chartWidth + 80} ${chartHeight + 20}`} width="100%" height={chartHeight + 20}>
      {data.map((row, i) => {
        const y = i * (barHeight + gap) + 10;
        const value = type === 'count' ? row.count : row.totalRevenue;
        const width = (value / maxValue) * chartWidth;
        return (
          <g key={row.category}>
            <text
              x={labelWidth - 8}
              y={y + barHeight / 2 + 4}
              textAnchor="end"
              className="text-xs font-medium"
              fill={darkMode ? '#e2e8f0' : '#475569'}
            >
              {row.categoryLabel}
            </text>
            <rect
              x={labelWidth}
              y={y}
              width={width}
              height={barHeight}
              rx={4}
              fill={row.color}
            >
              <title>{`${row.categoryLabel}: ${type === 'count' ? row.count : fmt(row.totalRevenue)}`}</title>
            </rect>
            <text
              x={labelWidth + width + 8}
              y={y + barHeight / 2 + 4}
              className="text-xs font-semibold"
              fill={darkMode ? '#fff' : '#1e293b'}
            >
              {type === 'count' ? row.count : fmt(row.totalRevenue)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

type CategoryDetailItem = {
  id: string;
  date: string;
  time: string;
  customer: string;
  service: string;
  staff: string;
  price: number;
  status: string;
};

function CategoryCard({
  row,
  darkMode,
  onClick,
}: {
  row: CategoryRow;
  darkMode: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative w-full text-left p-4 rounded-xl border-2 transition-all hover:scale-[1.02] hover:shadow-xl overflow-hidden"
      style={{
        backgroundColor: darkMode ? `${row.color}20` : `${row.color}15`,
        borderColor: `${row.color}60`,
      }}
    >
      <div
        className="absolute inset-0 opacity-10"
        style={{
          background: `linear-gradient(135deg, ${row.color}40 0%, transparent 60%)`,
        }}
      />
      <div className="relative z-10">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <span
              className="w-12 h-12 rounded-xl flex items-center justify-center text-white font-bold text-xl shadow-lg"
              style={{ backgroundColor: row.color }}
            >
              {row.categoryLabel.charAt(0)}
            </span>
            <div>
              <h4 className={cn('font-bold text-lg', darkMode ? 'text-white' : 'text-slate-800')}>
                {row.categoryLabel}
              </h4>
              <p style={{ color: row.color }} className="text-sm font-semibold">
                {row.count} işlem
              </p>
            </div>
          </div>
          <div className="text-right">
            <div
              className="text-3xl font-extrabold"
              style={{ color: row.color }}
            >
              {row.percentage}%
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div
            className="p-2.5 rounded-lg"
            style={{ backgroundColor: darkMode ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.7)' }}
          >
            <div className={cn('text-xs font-medium', darkMode ? 'text-slate-300' : 'text-slate-600')}>
              Toplam Gelir
            </div>
            <div className="text-sm font-bold" style={{ color: row.color }}>
              {fmt(row.totalRevenue)} IQD
            </div>
          </div>
          <div
            className="p-2.5 rounded-lg"
            style={{ backgroundColor: darkMode ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.7)' }}
          >
            <div className={cn('text-xs font-medium', darkMode ? 'text-slate-300' : 'text-slate-600')}>
              Ortalama
            </div>
            <div className="text-sm font-bold" style={{ color: row.color }}>
              {fmt(row.avgPrice)} IQD
            </div>
          </div>
        </div>

        <div
          className="mt-3 w-full h-2.5 rounded-full overflow-hidden"
          style={{ backgroundColor: darkMode ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.5)' }}
        >
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{ width: `${row.percentage}%`, backgroundColor: row.color }}
          />
        </div>
      </div>
    </button>
  );
}

export function CategoryBreakdownReport() {
  const { tm, language } = useLanguage();
  const { darkMode } = useTheme();

  const [startYmd, setStartYmd] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return formatLocalYmd(d);
  });
  const [endYmd, setEndYmd] = useState(() => formatLocalYmd(new Date()));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [appointments, setAppointments] = useState<BeautyAppointment[]>([]);
  const [services, setServices] = useState<BeautyService[]>([]);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('cards');
  const [selectedCategory, setSelectedCategory] = useState<CategoryRow | null>(null);
  const [categoryDetails, setCategoryDetails] = useState<CategoryDetailItem[]>([]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [appts, svcs] = await Promise.all([
        beautyService.getAppointmentsInRange(startYmd, endYmd),
        beautyService.getServices({ includeInactive: true }),
      ]);
      setAppointments(appts.filter((a) => a.status === AppointmentStatus.COMPLETED || a.status === 'completed'));
      setServices(svcs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const serviceMap = useMemo(() => {
    const map = new Map<string, BeautyService>();
    for (const svc of services) {
      map.set(svc.id, svc);
    }
    return map;
  }, [services]);

  const categoryData = useMemo(() => {
    const catMap = new Map<string, { count: number; revenue: number }>();

    for (const apt of appointments) {
      const svc = apt.service_id ? serviceMap.get(apt.service_id) : null;
      const cat = svc?.category || svc?.parent_category || 'other';
      const catKey = String(cat).toLowerCase();
      
      const existing = catMap.get(catKey) || { count: 0, revenue: 0 };
      existing.count += 1;
      existing.revenue += Number(apt.total_price || 0);
      catMap.set(catKey, existing);
    }

    const totalCount = appointments.length;
    const rows: CategoryRow[] = [];

    for (const [cat, data] of catMap.entries()) {
      const labels = CATEGORY_LABELS[cat] || CATEGORY_LABELS.other;
      const label = labels[language as keyof typeof labels] || labels.tr;
      rows.push({
        category: cat,
        categoryLabel: label,
        color: CATEGORY_COLORS[cat] || CATEGORY_COLORS.other,
        count: data.count,
        totalRevenue: data.revenue,
        avgPrice: data.count > 0 ? Math.round(data.revenue / data.count) : 0,
        percentage: totalCount > 0 ? Math.round((data.count / totalCount) * 100) : 0,
      });
    }

    rows.sort((a, b) => b.count - a.count);
    return rows;
  }, [appointments, serviceMap, language]);

  const totals = useMemo(() => {
    const totalCount = categoryData.reduce((s, r) => s + r.count, 0);
    const totalRevenue = categoryData.reduce((s, r) => s + r.totalRevenue, 0);
    const topCategory = categoryData[0]?.categoryLabel || '—';
    const avgTransaction = totalCount > 0 ? Math.round(totalRevenue / totalCount) : 0;
    return { totalCount, totalRevenue, topCategory, avgTransaction, categoryCount: categoryData.length };
  }, [categoryData]);

  const handleCategoryClick = (row: CategoryRow) => {
    const details: CategoryDetailItem[] = [];
    for (const apt of appointments) {
      const svc = apt.service_id ? serviceMap.get(apt.service_id) : null;
      const cat = svc?.category || svc?.parent_category || 'other';
      const catKey = String(cat).toLowerCase();
      
      if (catKey === row.category) {
        details.push({
          id: apt.id,
          date: apt.date || '',
          time: apt.time || '',
          customer: apt.customer_name || apt.customer?.name || '—',
          service: svc?.name || apt.service_name || '—',
          staff: apt.staff_name || apt.staff?.name || '—',
          price: Number(apt.total_price || 0),
          status: apt.status || '',
        });
      }
    }
    details.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
    setCategoryDetails(details);
    setSelectedCategory(row);
  };

  const columns: ReportColumnTableCol<CategoryRow>[] = useMemo(() => [
    {
      key: 'categoryLabel',
      header: tm('bCategory'),
      sortable: true,
      render: (row) => (
        <div className="flex items-center gap-2">
          <span
            className="w-3 h-3 rounded-full shrink-0"
            style={{ backgroundColor: row.color }}
          />
          <span className={cn('font-semibold', darkMode ? 'text-white' : 'text-slate-800')}>
            {row.categoryLabel}
          </span>
        </div>
      ),
    },
    {
      key: 'count',
      header: tm('bTransactionCount'),
      sortable: true,
      align: 'right',
      render: (row) => (
        <span className="font-bold text-blue-600">{row.count.toLocaleString()}</span>
      ),
    },
    {
      key: 'percentage',
      header: '%',
      sortable: true,
      align: 'right',
      render: (row) => (
        <div className="flex items-center gap-2 justify-end">
          <div className="w-16 h-2 bg-slate-200 dark:bg-gray-700 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${row.percentage}%`, backgroundColor: row.color }}
            />
          </div>
          <span className="text-sm font-medium text-slate-600 dark:text-slate-400 w-10 text-right">
            {row.percentage}%
          </span>
        </div>
      ),
    },
    {
      key: 'totalRevenue',
      header: tm('bTotalRevenue'),
      sortable: true,
      align: 'right',
      render: (row) => (
        <span className={cn('font-bold', darkMode ? 'text-emerald-400' : 'text-emerald-600')}>
          {fmt(row.totalRevenue)} IQD
        </span>
      ),
    },
    {
      key: 'avgPrice',
      header: tm('bAvgPrice'),
      sortable: true,
      align: 'right',
      render: (row) => (
        <span className="text-slate-600 dark:text-slate-400">
          {fmt(row.avgPrice)} IQD
        </span>
      ),
    },
  ], [tm, darkMode]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BarChart3 className="w-6 h-6 text-blue-600" />
          <h2 className={cn(
            'text-xl font-bold',
            darkMode ? 'text-white' : 'text-slate-800'
          )}>
            {tm('bCategoryBreakdownReport')}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <ReportYmdDatePicker
            value={startYmd}
            onChange={setStartYmd}
            label={tm('bStartDate')}
          />
          <ReportYmdDatePicker
            value={endYmd}
            onChange={setEndYmd}
            label={tm('bEndDate')}
          />
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className={cn(
              'inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors',
              'bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50'
            )}
          >
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            {tm('bRefresh')}
          </button>
          <div className={cn(
            'flex rounded-lg border overflow-hidden',
            darkMode ? 'border-gray-600' : 'border-slate-300'
          )}>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors',
                viewMode === 'cards'
                  ? 'bg-blue-600 text-white'
                  : darkMode
                    ? 'bg-gray-700 text-slate-300 hover:bg-gray-600'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
              )}
            >
              <LayoutGrid size={16} />
              {tm('bCards')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors',
                viewMode === 'table'
                  ? 'bg-blue-600 text-white'
                  : darkMode
                    ? 'bg-gray-700 text-slate-300 hover:bg-gray-600'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
              )}
            >
              <Table size={16} />
              {tm('bTable')}
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : error ? (
        <div className="flex items-center justify-center py-20 text-red-600">
          {error}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-5 gap-3">
            <MetricCard
              tint="#3b82f6"
              title={tm('bTotalTransactions')}
              value={totals.totalCount.toLocaleString()}
              icon={<Users size={16} />}
            />
            <MetricCard
              tint="#10b981"
              title={tm('bTotalRevenue')}
              value={fmt(totals.totalRevenue)}
              footer="IQD"
              icon={<DollarSign size={16} />}
            />
            <MetricCard
              tint="#8b5cf6"
              title={tm('bTopCategory')}
              value={totals.topCategory}
              icon={<TrendingUp size={16} />}
            />
            <MetricCard
              tint="#f59e0b"
              title={tm('bAvgTransaction')}
              value={fmt(totals.avgTransaction)}
              footer="IQD"
              icon={<BarChart3 size={16} />}
            />
            <MetricCard
              tint="#64748b"
              title={tm('bCategoryCount')}
              value={totals.categoryCount}
              icon={<Layers size={16} />}
            />
          </div>

          {categoryData.length === 0 ? (
            <div className={cn(
              'flex flex-col items-center justify-center py-16 rounded-xl border',
              darkMode ? 'bg-gray-800 border-gray-700' : 'bg-slate-50 border-slate-200'
            )}>
              <BarChart3 className={cn('w-12 h-12 mb-3', darkMode ? 'text-slate-500' : 'text-slate-400')} />
              <p className={cn('text-lg font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                {tm('bNoDataForPeriod')}
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className={cn(
                  'p-4 rounded-xl border flex flex-col items-center',
                  darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
                )}>
                  <h3 className={cn('text-lg font-bold mb-4 self-start', darkMode ? 'text-white' : 'text-slate-800')}>
                    {tm('bTransactionDistribution')}
                  </h3>
                  <CategoryDonutChart data={categoryData} darkMode={darkMode} />
                  <div className="flex flex-wrap gap-2 mt-4 justify-center">
                    {categoryData.slice(0, 6).map((row) => (
                      <div key={row.category} className="flex items-center gap-1.5 text-xs">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: row.color }} />
                        <span className={darkMode ? 'text-slate-300' : 'text-slate-600'}>{row.categoryLabel}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className={cn(
                  'p-4 rounded-xl border',
                  darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
                )}>
                  <h3 className={cn('text-lg font-bold mb-4', darkMode ? 'text-white' : 'text-slate-800')}>
                    {tm('bTransactionCount')}
                  </h3>
                  <div className="overflow-x-auto">
                    <CategoryBarChart data={categoryData} darkMode={darkMode} type="count" />
                  </div>
                </div>

                <div className={cn(
                  'p-4 rounded-xl border',
                  darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
                )}>
                  <h3 className={cn('text-lg font-bold mb-4', darkMode ? 'text-white' : 'text-slate-800')}>
                    {tm('bRevenueByCategory')}
                  </h3>
                  <div className="overflow-x-auto">
                    <CategoryBarChart data={categoryData} darkMode={darkMode} type="revenue" />
                  </div>
                </div>
              </div>

              {viewMode === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {categoryData.map((row) => (
                    <CategoryCard
                      key={row.category}
                      row={row}
                      darkMode={darkMode}
                      onClick={() => handleCategoryClick(row)}
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className={cn(
                    'lg:col-span-1 p-4 rounded-xl border',
                    darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
                  )}>
                    <h3 className={cn('text-lg font-bold mb-4', darkMode ? 'text-white' : 'text-slate-800')}>
                      {tm('bDistribution')}
                    </h3>
                    <div className="space-y-3">
                      {categoryData.map((row) => (
                        <button
                          key={row.category}
                          type="button"
                          onClick={() => handleCategoryClick(row)}
                          className="flex items-center gap-3 w-full text-left hover:opacity-80 transition-opacity"
                        >
                          <span
                            className="w-4 h-4 rounded-full shrink-0"
                            style={{ backgroundColor: row.color }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between mb-1">
                              <span className={cn('text-sm font-medium truncate', darkMode ? 'text-white' : 'text-slate-700')}>
                                {row.categoryLabel}
                              </span>
                              <span className="text-sm font-bold text-slate-500 dark:text-slate-400 ml-2">
                                {row.percentage}%
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-200 dark:bg-gray-700 rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{ width: `${row.percentage}%`, backgroundColor: row.color }}
                              />
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-2">
                    <ReportColumnTable
                      data={categoryData}
                      columns={columns}
                      pageSize={20}
                      enableFiltering
                      enablePagination
                      onRowClick={(row) => handleCategoryClick(row)}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {selectedCategory && (
        <PercentBodyModal
          onClose={() => setSelectedCategory(null)}
          size="wide"
          ariaLabel={selectedCategory.categoryLabel}
        >
          <div
            className={cn(
              'flex items-center justify-between px-5 py-4 border-b shrink-0',
              darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
            )}
          >
            <div className="flex items-center gap-3">
              <span
                className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-lg"
                style={{ backgroundColor: selectedCategory.color }}
              >
                {selectedCategory.categoryLabel.charAt(0)}
              </span>
              <div>
                <h3 className={cn('text-lg font-bold', darkMode ? 'text-white' : 'text-slate-800')}>
                  {selectedCategory.categoryLabel}
                </h3>
                <p className={cn('text-sm', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                  {categoryDetails.length} {tm('bTransaction')} • {fmt(selectedCategory.totalRevenue)} IQD
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCategory(null)}
              className={cn(
                'p-2 rounded-lg transition-colors',
                darkMode ? 'hover:bg-gray-700' : 'hover:bg-slate-100'
              )}
            >
              <X size={20} className={darkMode ? 'text-slate-400' : 'text-slate-500'} />
            </button>
          </div>

          <div className={cn(
            'grid grid-cols-3 gap-3 px-5 py-3 shrink-0 border-b',
            darkMode ? 'bg-gray-800/50 border-gray-700' : 'bg-slate-50 border-slate-200'
          )}>
            <div className={cn('p-3 rounded-lg', darkMode ? 'bg-gray-700' : 'bg-white border border-slate-200')}>
              <div className={cn('text-xs font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                {tm('bTransactionCount')}
              </div>
              <div className="text-xl font-bold text-blue-600">{selectedCategory.count}</div>
            </div>
            <div className={cn('p-3 rounded-lg', darkMode ? 'bg-gray-700' : 'bg-white border border-slate-200')}>
              <div className={cn('text-xs font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                {tm('bTotalRevenue')}
              </div>
              <div className="text-xl font-bold text-emerald-600">{fmt(selectedCategory.totalRevenue)} IQD</div>
            </div>
            <div className={cn('p-3 rounded-lg', darkMode ? 'bg-gray-700' : 'bg-white border border-slate-200')}>
              <div className={cn('text-xs font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                {tm('bAvgPrice')}
              </div>
              <div className="text-xl font-bold text-amber-600">{fmt(selectedCategory.avgPrice)} IQD</div>
            </div>
          </div>

          <PercentBodyModalScrollBody className="p-4">
            <div className="space-y-3">
              {categoryDetails.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'p-4 rounded-xl border transition-colors',
                    darkMode
                      ? 'bg-gray-800 border-gray-700 hover:border-gray-600'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  )}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-2">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold',
                            darkMode ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-100 text-blue-700'
                          )}
                        >
                          <Calendar size={12} />
                          {item.date}
                        </span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs',
                            darkMode ? 'bg-gray-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                          )}
                        >
                          <Clock size={12} />
                          {item.time}
                        </span>
                      </div>
                      <h4 className={cn('font-semibold truncate', darkMode ? 'text-white' : 'text-slate-800')}>
                        {item.service}
                      </h4>
                      <div className="flex items-center gap-4 mt-1">
                        <span className={cn('text-sm flex items-center gap-1', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                          <User size={14} />
                          {item.customer}
                        </span>
                        <span className={cn('text-sm', darkMode ? 'text-slate-400' : 'text-slate-500')}>
                          {tm('bStaff')}: {item.staff}
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={cn(
                        'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold text-lg',
                        darkMode ? 'bg-emerald-500/20 text-emerald-400' : 'bg-emerald-100 text-emerald-700'
                      )}>
                        <Banknote size={18} />
                        {fmt(item.price)} IQD
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {categoryDetails.length === 0 && (
                <div className={cn(
                  'flex flex-col items-center justify-center py-12',
                  darkMode ? 'text-slate-400' : 'text-slate-500'
                )}>
                  <BarChart3 size={40} className="mb-2 opacity-50" />
                  <p>{tm('bNoDataForPeriod')}</p>
                </div>
              )}
            </div>
          </PercentBodyModalScrollBody>
        </PercentBodyModal>
      )}
    </div>
  );
}
