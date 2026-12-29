import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { Button } from '../../ui/button';
import { toast } from 'sonner';
import { cn } from '../../../lib/utils';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import { listGlJournalLines, type GlLedgerLine } from '../../../services/glJournalService';
import { syncOperationalGlToJournals } from '../../../services/glOperationalPost';

const money = (n: number) =>
    new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n ?? 0);

export function GeneralLedgerView() {
    const { tm } = useLanguage();
    const { darkMode } = useTheme();
    const { selectedFirm, selectedPeriod } = useFirmaDonem();
    const [rows, setRows] = useState<GlLedgerLine[]>([]);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        if (!selectedFirm || !selectedPeriod) {
            setRows([]);
            return;
        }
        setLoading(true);
        try {
            await syncOperationalGlToJournals();
            const data = await listGlJournalLines();
            setRows(data);
        } catch (e: any) {
            console.error(e);
            toast.error(`${tm('accReportLoadFailed')}: ${e?.message || String(e)}`);
            setRows([]);
        } finally {
            setLoading(false);
        }
    }, [selectedFirm, selectedPeriod, tm]);

    useEffect(() => {
        void load();
    }, [load]);

    const columns = useMemo<ReportColumnTableCol<GlLedgerLine>[]>(
        () => [
            { key: 'fiche_date', header: tm('date'), size: 110, type: 'date', filterKind: 'date' },
            { key: 'fiche_no', header: tm('accVoucherNo'), size: 140 },
            { key: 'account_code', header: tm('accAccountCode'), size: 120 },
            { key: 'account_name', header: tm('accAccountName'), size: 200 },
            {
                key: 'debit',
                header: tm('accTotalDebit'),
                type: 'currency',
                align: 'right',
                footerSum: true,
                cell: (r) => money(r.debit),
            },
            {
                key: 'credit',
                header: tm('accTotalCredit'),
                type: 'currency',
                align: 'right',
                footerSum: true,
                cell: (r) => money(r.credit),
            },
            { key: 'description', header: tm('description'), size: 260 },
        ],
        [tm],
    );

    return (
        <div className={`h-full flex flex-col p-4 gap-4 ${darkMode ? 'text-gray-100' : ''}`}>
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-2xl font-bold tracking-tight">{tm('accTabLedger')}</h2>
                    <p className="text-sm text-gray-500">
                        {(selectedFirm?.name || '')} {selectedPeriod?.name ? `— ${selectedPeriod.name}` : ''}
                    </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
                    <RefreshCw className={cn('w-4 h-4 mr-2', loading && 'animate-spin')} />
                    {tm('refresh')}
                </Button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
                {loading && rows.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">{tm('loading')}</div>
                ) : (
                    <ReportColumnTable
                        data={rows}
                        columns={columns}
                        height="100%"
                        footerLabel={tm('accGrandTotal')}
                        storageNamespace="statutory-general-ledger"
                    />
                )}
            </div>
        </div>
    );
}
