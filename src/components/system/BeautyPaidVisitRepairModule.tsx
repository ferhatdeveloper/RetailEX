import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { ReportDateRangePresets } from '../shared/ReportDateRangePresets';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../shared/PercentBodyModal';
import { ReportColumnTable, type ReportColumnTableCol } from '../reports/shared/ReportDataGrid';
import { defaultReportDateRange, type ReportDateRangeValue } from '../../utils/reportDatePresets';
import { formatMoneyAmount } from '../../utils/formatMoney';
import { formatReportDateCell } from '../../utils/dateLocale';
import {
  listPaidBeautyVisitRepairs,
  repairPaidBeautyVisit,
  type PaidVisitRepairRow,
} from '../../services/beautyPaidVisitRepair';

export function BeautyPaidVisitRepairModule() {
  const { tm } = useLanguage();
  const { darkMode } = useTheme();
  const [range, setRange] = useState<ReportDateRangeValue>(() => defaultReportDateRange('month'));
  const [rows, setRows] = useState<PaidVisitRepairRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PaidVisitRepairRow[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await listPaidBeautyVisitRepairs(range.from, range.to);
      setRows(next);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message || tm('bPaidVisitRepairLoadError'));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to, tm]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyRepair = async (targets: PaidVisitRepairRow[]) => {
    if (targets.length === 0) return;
    setBusy(true);
    let closed = 0;
    try {
      for (const row of targets) {
        const ids = await repairPaidBeautyVisit(row);
        closed += ids.length;
      }
      toast.success(tm('bPaidVisitRepairDone').replace('{n}', String(closed)));
      setPending(null);
      await load();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(message || tm('bPaidVisitRepairError'));
    } finally {
      setBusy(false);
    }
  };

  const columns = useMemo<ReportColumnTableCol<PaidVisitRepairRow>[]>(() => [
    {
      key: 'createdAt',
      header: tm('bPaidVisitRepairDate'),
      type: 'date',
      cell: (row) => formatReportDateCell(row.createdAt),
    },
    { key: 'invoiceNumber', header: tm('bPaidVisitRepairFiche') },
    { key: 'customerName', header: tm('bPaidVisitRepairCustomer') },
    {
      key: 'paidAmount',
      header: tm('bPaidVisitRepairPaid'),
      type: 'currency',
      align: 'right',
      footerSum: true,
      cell: (row) => formatMoneyAmount(row.paidAmount, { minFrac: 0, maxFrac: 0 }),
    },
    {
      key: 'remainingAmount',
      header: tm('bPaidVisitRepairRemaining'),
      type: 'currency',
      align: 'right',
      footerSum: true,
      cell: (row) => formatMoneyAmount(row.remainingAmount, { minFrac: 0, maxFrac: 0 }),
    },
    {
      key: 'appointmentCount',
      header: tm('bPaidVisitRepairOpenCount'),
      type: 'number',
      align: 'right',
    },
    {
      key: 'reason',
      header: tm('bPaidVisitRepairReason'),
      cell: (row) => (row.reason === 'open_linked'
        ? tm('bPaidVisitRepairReasonOpen')
        : tm('bPaidVisitRepairReasonMissing')),
      accessor: (row) => (row.reason === 'open_linked'
        ? tm('bPaidVisitRepairReasonOpen')
        : tm('bPaidVisitRepairReasonMissing')),
    },
    {
      key: 'saleId',
      header: tm('bPaidVisitRepairAction'),
      enableColumnFilter: false,
      cell: (row) => (
        <button
          type="button"
          className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          disabled={busy || loading}
          onClick={(event) => {
            event.stopPropagation();
            setPending([row]);
          }}
        >
          {tm('bPaidVisitRepairOne')}
        </button>
      ),
    },
  ], [busy, loading, tm]);

  const surface = darkMode ? 'bg-gray-900 text-gray-100' : 'bg-white text-slate-800';
  const muted = darkMode ? 'text-gray-400' : 'text-slate-500';

  return (
    <div className={`flex h-full min-h-0 flex-col ${surface}`} data-testid="beauty-paid-visit-repair">
      <div className="shrink-0 border-b border-slate-200 px-4 py-3 dark:border-gray-700">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">{tm('bPaidVisitRepairTitle')}</h1>
            <p className={`mt-1 max-w-3xl text-sm ${muted}`}>{tm('bPaidVisitRepairLead')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-sm dark:border-gray-600"
              onClick={() => void load()}
              disabled={loading || busy}
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {tm('bPaidVisitRepairScan')}
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              onClick={() => setPending(rows)}
              disabled={loading || busy || rows.length === 0}
            >
              <Wrench className="h-4 w-4" />
              {tm('bPaidVisitRepairAll')}
            </button>
          </div>
        </div>
        <div className="mt-3">
          <ReportDateRangePresets value={range} onChange={(next) => setRange(next)} tm={tm} alwaysShowDates />
        </div>
        <p className={`mt-2 text-xs ${muted}`}>{tm('bPaidVisitRepairNoCash')}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden p-3">
        {loading && rows.length === 0 ? (
          <div className={`flex h-40 items-center justify-center gap-2 text-sm ${muted}`}>
            <Loader2 className="h-4 w-4 animate-spin" />
            {tm('bPaidVisitRepairScanning')}
          </div>
        ) : (
          <ReportColumnTable
            data={rows}
            columns={columns}
            height="100%"
            storageNamespace="beauty-paid-visit-repair"
            footerLabel={tm('bPaidVisitRepairCount').replace('{n}', String(rows.length))}
          />
        )}
      </div>

      {pending && (
        <PercentBodyModal
          onClose={() => { if (!busy) setPending(null); }}
          size="compact"
          ariaLabel={tm('bPaidVisitRepairConfirmTitle')}
        >
          <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-4 text-white shrink-0">
            <h2 className="text-base font-semibold">{tm('bPaidVisitRepairConfirmTitle')}</h2>
          </div>
          <PercentBodyModalScrollBody className="p-6">
            <p className="text-sm text-slate-700">
              {tm('bPaidVisitRepairConfirmBody').replace('{n}', String(pending.length))}
            </p>
            <p className="mt-2 text-sm text-slate-500">{tm('bPaidVisitRepairNoCash')}</p>
          </PercentBodyModalScrollBody>
          <div className="flex shrink-0 justify-end gap-2 border-t border-slate-100 bg-slate-50/50 p-4">
            <button
              type="button"
              className="rounded-md border border-slate-200 px-3 py-1.5 text-sm"
              onClick={() => setPending(null)}
              disabled={busy}
            >
              {tm('cancel')}
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              onClick={() => void applyRepair(pending)}
              disabled={busy}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {tm('bPaidVisitRepairConfirm')}
            </button>
          </div>
        </PercentBodyModal>
      )}
    </div>
  );
}
