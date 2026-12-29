import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { Button } from '../../ui/button';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '../../../lib/utils';
import { getTrialBalance, type GlMizanRow } from '../../../services/glMizanService';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';

type TrialBalanceRow = {
    account_code: string;
    account_name: string;
    total_debit: number;
    total_credit: number;
    balance_debit: number;
    balance_credit: number;
};

function mapRow(r: GlMizanRow): TrialBalanceRow {
    const net = r.debit_total - r.credit_total;
    return {
        account_code: r.account_code,
        account_name: r.account_name,
        total_debit: r.debit_total,
        total_credit: r.credit_total,
        balance_debit: net > 0 ? net : 0,
        balance_credit: net < 0 ? -net : 0,
    };
}

export function TrialBalanceReport() {
    const { tm } = useLanguage();
    const { darkMode } = useTheme();
    const { selectedFirm, selectedPeriod } = useFirmaDonem();

    const [data, setData] = useState<TrialBalanceRow[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (selectedFirm && selectedPeriod) {
            void loadData();
        }
    }, [selectedFirm, selectedPeriod]);

    const loadData = async () => {
        if (!selectedFirm || !selectedPeriod) return;

        setLoading(true);
        try {
            const { rows } = await getTrialBalance({ include_zero: false });
            setData(rows.map(mapRow));
        } catch (error: any) {
            console.error('Mizan yüklenirken hata:', error);
            toast.error(`${tm('accReportLoadFailed')}: ${error?.message || String(error)}`);
            setData([]);
        } finally {
            setLoading(false);
        }
    };

    const formatMoney = (amount: number) => {
        return new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
    };

    const subtitle = tm('accTrialBalanceSubtitle')
        .replace('{firm}', selectedFirm?.name || '')
        .replace('{period}', selectedPeriod?.name || '');

    const columns = useMemo<ReportColumnTableCol<TrialBalanceRow>[]>(
        () => [
            { key: 'account_code', header: tm('accAccountCode'), size: 140 },
            { key: 'account_name', header: tm('accAccountName'), size: 240 },
            {
                key: 'total_debit',
                header: tm('accTotalDebit'),
                type: 'currency',
                align: 'right',
                footerSum: true,
                cell: (r) => formatMoney(r.total_debit),
            },
            {
                key: 'total_credit',
                header: tm('accTotalCredit'),
                type: 'currency',
                align: 'right',
                footerSum: true,
                cell: (r) => formatMoney(r.total_credit),
            },
            {
                key: 'balance_debit',
                header: tm('accDebitBalance'),
                type: 'currency',
                align: 'right',
                footerSum: true,
                cell: (r) => formatMoney(r.balance_debit),
            },
            {
                key: 'balance_credit',
                header: tm('accCreditBalance'),
                type: 'currency',
                align: 'right',
                footerSum: true,
                cell: (r) => formatMoney(r.balance_credit),
            },
        ],
        [tm],
    );

    return (
        <div className={`h-full flex flex-col p-4 gap-4 ${darkMode ? 'text-gray-100' : ''}`}>
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-2xl font-bold tracking-tight">{tm('accTrialBalanceTitle')}</h2>
                    <p className="text-sm text-gray-500">
                        {subtitle}
                    </p>
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
                        <RefreshCw className={cn("w-4 h-4 mr-2", loading && "animate-spin")} />
                        {tm('refresh')}
                    </Button>
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
                {loading && data.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">{tm('loading')}</div>
                ) : (
                    <ReportColumnTable
                        data={data}
                        columns={columns}
                        height="100%"
                        footerLabel={tm('accGrandTotal')}
                        storageNamespace="statutory-trial-balance"
                    />
                )}
            </div>
        </div>
    );
}
