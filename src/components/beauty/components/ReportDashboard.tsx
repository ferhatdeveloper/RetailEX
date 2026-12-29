
import React, { useEffect, useMemo, useState } from 'react';
import {
    BarChart3, TrendingUp, TrendingDown, Banknote,
    Users, Activity, Download, Calendar, ArrowUpRight,
    ArrowDownRight, PieChart, ShoppingBag, Star, Loader2,
    Wallet, CircleDollarSign
} from 'lucide-react';
import { useBeautyStore } from '../store/useBeautyStore';
import { beautyCategoryChipLabel } from '../beautyServiceCategoryUtils';
import { useBeautyCategoryCatalog } from '../useBeautyCategoryCatalog';
import { beautyService } from '../../../services/beautyService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/utils';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { getAppDefaultCurrency } from '../../../services/postgres';
import '../ClinicStyles.css';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';

const pctChange = (current: number, prev: number): { pct: string; up: boolean } => {
    if (prev === 0) return { pct: current > 0 ? '+100%' : '0%', up: current > 0 };
    const diff = ((current - prev) / prev) * 100;
    return { pct: `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`, up: diff >= 0 };
};

type ReportStats = Awaited<ReturnType<typeof beautyService.getReportStats>>;

export function ReportDashboard() {
    const { specialists } = useBeautyStore();
    const beautyCategoryCatalog = useBeautyCategoryCatalog();
    const { tm } = useLanguage();
    const { selectedFirm } = useFirmaDonem();
    const [stats, setStats]     = useState<ReportStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError]     = useState<string | null>(null);
    const currency =
        (selectedFirm?.ana_para_birimi && String(selectedFirm.ana_para_birimi).trim()) ||
        getAppDefaultCurrency() ||
        'IQD';
    const fmt = (n: number) => `${formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 })} ${currency}`;

    const CATEGORY_LABEL: Record<string, string> = {
        laser: tm('bCatLaser'), hair_salon: tm('bCatHairSalon'), beauty: tm('bCatBeauty'),
        botox: tm('bCatBotox'), filler: tm('bCatFiller'), massage: tm('bCatMassage'),
        skincare: tm('bCatSkincare'), makeup: tm('bCatMakeup'), nails: tm('bCatNails'),
        spa: tm('bCatSpa'), other: tm('bCatOther'),
    };

    type StaffPerfRow = NonNullable<ReportStats>['staffPerformance'][number];
    type ProductStaffRow = NonNullable<ReportStats>['productStaffPerformance'][number];

    const staffPerfColumns = useMemo<ReportColumnTableCol<StaffPerfRow>[]>(
        () => [
            {
                key: 'name',
                header: tm('bStaffName'),
                size: 200,
                cell: (staff) => (
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-purple-100 rounded-2xl flex items-center justify-center text-purple-600 font-black text-sm uppercase">
                            {staff.name.charAt(0)}
                        </div>
                        <span className="font-bold text-gray-900 text-sm">{staff.name}</span>
                    </div>
                ),
            },
            {
                key: 'transactions',
                header: tm('bStaffTransactions'),
                type: 'number',
                size: 120,
                cell: (staff) => (
                    <span className="font-bold text-gray-600 text-xs">
                        {staff.transactions} {tm('bTransactions')}
                    </span>
                ),
            },
            {
                key: 'revenue',
                header: tm('bStaffRevenue'),
                type: 'number',
                align: 'right',
                size: 130,
                footerSum: true,
                footerFormat: (n) => fmt(n),
                cell: (staff) => <span className="font-black text-gray-900 text-sm">{fmt(staff.revenue)}</span>,
            },
            {
                key: 'commission',
                header: tm('bStaffEarnings'),
                type: 'number',
                align: 'right',
                size: 130,
                footerSum: true,
                footerFormat: (n) => fmt(n),
                cell: (staff) => <span className="font-bold text-purple-600 text-sm">{fmt(staff.commission)}</span>,
            },
            {
                key: 'commission_rate',
                header: tm('bStaffCommission'),
                type: 'number',
                align: 'right',
                size: 100,
                cell: (staff) => <span className="font-bold text-gray-500 text-xs">%{staff.commission_rate}</span>,
            },
        ],
        [tm, fmt],
    );

    const productStaffColumns = useMemo<ReportColumnTableCol<ProductStaffRow>[]>(
        () => [
            {
                key: 'name',
                header: tm('bStaffName'),
                size: 200,
                cell: (staff) => (
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-emerald-100 rounded-2xl flex items-center justify-center text-emerald-700 font-black text-sm uppercase">
                            {staff.name.charAt(0)}
                        </div>
                        <span className="font-bold text-gray-900 text-sm">{staff.name}</span>
                    </div>
                ),
            },
            {
                key: 'transactions',
                header: tm('bProductSalesCount'),
                type: 'number',
                size: 120,
                cell: (staff) => (
                    <span className="font-bold text-gray-600 text-xs">
                        {staff.transactions} {tm('bTransactions')}
                    </span>
                ),
            },
            {
                key: 'revenue',
                header: tm('bProductSalesRevenue'),
                type: 'number',
                align: 'right',
                size: 130,
                footerSum: true,
                footerFormat: (n) => fmt(n),
                cell: (staff) => <span className="font-black text-gray-900 text-sm">{fmt(staff.revenue)}</span>,
            },
            {
                key: 'commission',
                header: tm('bProductSalesCommissionAmount'),
                type: 'number',
                align: 'right',
                size: 140,
                footerSum: true,
                footerFormat: (n) => fmt(n),
                cell: (staff) => <span className="font-bold text-emerald-600 text-sm">{fmt(staff.commission)}</span>,
            },
            {
                key: 'commission_rate',
                header: tm('bStaffCommission'),
                type: 'number',
                align: 'right',
                size: 100,
                cell: (staff) => <span className="font-bold text-gray-500 text-xs">%{staff.commission_rate}</span>,
            },
        ],
        [tm, fmt],
    );

    useEffect(() => {
        setLoading(true);
        beautyService.getReportStats({ includeDeposit: true })
            .then(setStats)
            .catch(e => setError(e?.message || String(e)))
            .finally(() => setLoading(false));
    }, []);

    if (loading) return (
        <div className="flex items-center justify-center h-full gap-3 text-purple-600">
            <Loader2 size={24} className="animate-spin" />
            <span className="text-sm font-bold">{tm('bLoadingReport')}</span>
        </div>
    );

    if (error) return (
        <div className="flex flex-col items-center justify-center h-full gap-3 text-red-500">
            <BarChart3 size={32} />
            <p className="text-sm font-bold">{tm('bReportLoadFailed')}</p>
            <p className="text-xs text-slate-400">{error}</p>
            <Button onClick={() => { setLoading(true); setError(null); beautyService.getReportStats({ includeDeposit: true }).then(setStats).catch(e => setError(String(e))).finally(() => setLoading(false)); }}
                className="mt-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl px-4 h-9 text-xs font-bold">
                {tm('bRetry')}
            </Button>
        </div>
    );

    const revenueChg    = pctChange(stats!.monthlyRevenue, stats!.prevMonthRevenue);
    const txChg         = pctChange(stats!.transactionCount, stats!.prevMonthTransactions);
    const totalRevDist  = stats!.serviceDistribution.reduce((s, r) => s + r.revenue, 0) || 1;
    const serviceRevenue = stats!.serviceDistribution.reduce((s, r) => s + r.revenue, 0);
    const productRevenue = (stats!.productStaffPerformance || []).reduce((s, r) => s + r.revenue, 0);

    const kpiStats = [
        { label: tm('cebeGirenNakit'),    value: fmt(stats!.monthlyRevenue),         ...revenueChg, icon: Banknote, color: 'purple' },
        { label: tm('bTransactionCount'), value: stats!.transactionCount.toString(), ...txChg,       icon: Activity,   color: 'blue' },
        { label: tm('bNewCustomersKPI'),  value: stats!.newCustomers.toString(),     pct: '—', up: true, icon: Users, color: 'pink' },
        { label: tm('bAvgCart'),          value: fmt(stats!.avgCartValue),           pct: '—', up: true, icon: ShoppingBag, color: 'orange' },
        { label: tm('bServiceSalesKpi') || 'Hizmet satışı', value: fmt(serviceRevenue), pct: '—', up: true, icon: Star, color: 'purple' },
        { label: tm('bProductSalesKpi') || 'Ürün satışı', value: fmt(productRevenue), pct: '—', up: true, icon: ShoppingBag, color: 'blue' },
        // Rezervasyon / deposit (migration 181 VIEW'i — dönem içi toplam)
        { label: tm('bKpiTotalReservation') || 'Toplam Rezervasyon', value: fmt(stats!.totalDeposit ?? 0), pct: '—', up: true, icon: Wallet, color: 'purple' },
        { label: tm('bKpiDepositOnly') || 'Sadece Peşinat', value: (stats!.depositOnlyCount ?? 0).toString(), pct: '—', up: true, icon: CircleDollarSign, color: 'blue' },
    ];

    // Pad trend to always show 6 bars
    const trendData = (() => {
        const raw = stats!.revenueTrend;
        if (raw.length === 0) return [];
        const maxRev = Math.max(...raw.map(r => r.revenue), 1);
        return raw.map(r => ({ ...r, pct: Math.round((r.revenue / maxRev) * 100) }));
    })();

    return (
        <div className="p-6 space-y-6 bg-gray-50 min-h-screen">
            {/* Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900 tracking-tight">{tm('bPerformanceReports')}</h1>
                    <p className="text-sm text-gray-500 mt-1">{tm('bReportSubtitle')}</p>
                </div>
                <div className="flex gap-2">
                    <Button className="bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 font-bold px-5 py-2 rounded-2xl shadow-sm flex items-center gap-2 text-sm">
                        <Calendar size={16} /> {tm('bThisMonth')}
                    </Button>
                </div>
            </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                {kpiStats.map((stat, idx) => (
                    <div key={idx} className="bg-white px-3 py-2 rounded-xl border border-gray-100 shadow-sm relative overflow-hidden group">
                        <div className="flex items-start gap-2">
                            <div className={cn(
                                "w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-all duration-500 group-hover:scale-105 shadow-sm",
                                stat.color === 'purple' ? "bg-purple-100 text-purple-600" :
                                    stat.color === 'blue'   ? "bg-blue-100   text-blue-600"   :
                                        stat.color === 'pink'   ? "bg-pink-100   text-pink-600"   :
                                            "bg-orange-100 text-orange-600"
                            )}>
                                <stat.icon size={16} />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide leading-none truncate">{stat.label}</p>
                                <p className="text-sm font-bold text-gray-900 tracking-tight tabular-nums truncate mt-0.5">{stat.value}</p>
                                {stat.pct !== '—' && (
                                    <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                        <span className={cn(
                                            "inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase",
                                            stat.up ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                                        )}>
                                            {stat.up ? <ArrowUpRight size={10} /> : <ArrowDownRight size={10} />}
                                            {stat.pct}
                                        </span>
                                        <span className="text-[9px] font-semibold text-gray-400 uppercase tracking-tighter">{tm('bRevenueVsPrev')}</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Charts Section */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Revenue Trend */}
                <div className="lg:col-span-2 bg-white rounded-[2.5rem] border border-gray-100 p-8 shadow-sm">
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h3 className="text-lg font-black text-gray-900 uppercase">{tm('bRevenueTrend')}</h3>
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{tm('bLast6Months')}</p>
                        </div>
                    </div>
                    {trendData.length === 0 ? (
                        <div className="h-64 flex items-center justify-center text-gray-300 flex-col gap-2">
                            <BarChart3 size={36} />
                            <p className="text-xs font-bold">{tm('bNoSalesData')}</p>
                        </div>
                    ) : (
                        <div className="h-64 flex items-end justify-between gap-4 px-2">
                            {trendData.map((r, i) => (
                                <div key={i} className="flex-1 flex flex-col items-center gap-2">
                                    <div className="w-full relative group cursor-pointer">
                                        <div className="bg-gray-100 w-full rounded-2xl" style={{ height: '16rem' }} />
                                        <div
                                            className="absolute bottom-0 left-0 w-full bg-gradient-to-t from-purple-600 to-indigo-500 rounded-2xl transition-all duration-700 group-hover:brightness-110"
                                            style={{ height: `${Math.max(r.pct, 4)}%` }}
                                        >
                                            <div className="opacity-0 group-hover:opacity-100 absolute -top-12 left-1/2 -translate-x-1/2 bg-gray-900 text-white text-[10px] px-2 py-1 rounded-lg font-bold pointer-events-none whitespace-nowrap">
                                                {fmt(r.revenue)}<br />{r.transactions} {tm('bTransactions')}
                                            </div>
                                        </div>
                                    </div>
                                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{r.label}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Service Distribution */}
                <div className="bg-white rounded-[2.5rem] border border-gray-100 p-8 shadow-sm flex flex-col">
                    <h3 className="text-lg font-black text-gray-900 uppercase mb-1">{tm('bServiceDistribution')}</h3>
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-6">{tm('bCategoryAnalysis')}</p>
                    {stats!.serviceDistribution.length === 0 ? (
                        <div className="flex-1 flex items-center justify-center text-gray-300 flex-col gap-2">
                            <PieChart size={28} />
                            <p className="text-xs font-bold">{tm('bNoData')}</p>
                        </div>
                    ) : (
                        <div className="flex-1 space-y-5">
                            {stats!.serviceDistribution.map((cat, i) => {
                                const COLORS = ['bg-purple-600', 'bg-blue-500', 'bg-pink-500', 'bg-orange-400', 'bg-teal-500', 'bg-indigo-400'];
                                const pct = Math.round((cat.revenue / totalRevDist) * 100);
                                return (
                                    <div key={i}>
                                        <div className="flex justify-between text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2">
                                            <span>{beautyCategoryChipLabel(cat.category, beautyCategoryCatalog, CATEGORY_LABEL)}</span>
                                            <span>%{pct}</span>
                                        </div>
                                        <div className="h-3 w-full bg-gray-100 rounded-full overflow-hidden">
                                            <div className={cn("h-full rounded-full transition-all duration-700", COLORS[i % COLORS.length])} style={{ width: `${pct}%` }} />
                                        </div>
                                        <p className="text-[10px] text-gray-400 mt-1">{cat.count} {tm('bTransactions')} · {fmt(cat.revenue)}</p>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Staff Performance */}
            <div className="bg-white rounded-[2.5rem] border border-gray-100 shadow-sm overflow-hidden">
                <div className="p-8 border-b border-gray-50 flex items-center justify-between">
                    <h3 className="text-lg font-black text-gray-900 uppercase">{tm('bStaffPerformance')}</h3>
                    <PieChart className="text-gray-300" size={24} />
                </div>
                {stats!.staffPerformance.length === 0 ? (
                    <div className="py-12 text-center text-gray-300">
                        <Users size={32} className="mx-auto mb-2" />
                        <p className="text-xs font-bold">{tm('bNoStaffData')}</p>
                    </div>
                ) : (
                    <div className="p-6">
                        <ReportColumnTable
                            data={stats!.staffPerformance}
                            columns={staffPerfColumns}
                            height={420}
                            storageNamespace="beauty-report-staff-perf"
                        />
                    </div>
                )}
            </div>

            {/* Product Sales Commission */}
            <div className="bg-white rounded-[2.5rem] border border-gray-100 shadow-sm overflow-hidden">
                <div className="p-8 border-b border-gray-50 flex items-center justify-between">
                    <h3 className="text-lg font-black text-gray-900 uppercase">{tm('bProductSalesCommissionTitle')}</h3>
                    <ShoppingBag className="text-gray-300" size={24} />
                </div>
                {stats!.productStaffPerformance.length === 0 ? (
                    <div className="py-12 text-center text-gray-300">
                        <Users size={32} className="mx-auto mb-2" />
                        <p className="text-xs font-bold">{tm('bNoProductStaffData')}</p>
                    </div>
                ) : (
                    <div className="p-6">
                        <ReportColumnTable
                            data={stats!.productStaffPerformance}
                            columns={productStaffColumns}
                            height={420}
                            storageNamespace="beauty-report-product-staff"
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
