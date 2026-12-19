/**
 * ExRetailOS - Gelir Tablosu (Income Statement)
 * 
 * Kar/Zarar tablosu - Logo muhasebe formatında
 * 
 * @created 2024-12-18
 */

import { useState, useEffect, useMemo } from 'react';
import { TrendingUp, Download, Printer, Calendar, RefreshCw, Banknote, TrendingDown } from 'lucide-react';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { useLanguage } from '../../../contexts/LanguageContext';
import {
  FinancialReportsService,
  type IncomeStatementData,
  type IncomeStatementLine,
  formatMoney,
  formatPercent,
} from '../../../services/financialReportsService';
import { toast } from 'sonner';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';

export function IncomeStatementReport() {
  const { selectedFirma, selectedDonem } = useFirmaDonem();
  const { tm } = useLanguage();

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<IncomeStatementData | null>(null);
  const [baslangicTarihi, setBaslangicTarihi] = useState('');
  const [bitisTarihi, setBitisTarihi] = useState('');

  /**
   * Raporu yükle
   */
  const loadReport = async () => {
    if (!selectedFirma || !selectedDonem) {
      toast.error(tm('accSelectFirmPeriod'));
      return;
    }

    setLoading(true);

    try {
      const result = await FinancialReportsService.generateIncomeStatement({
        firma_id: selectedFirma.id ?? String(selectedFirma.logicalref),
        donem_id: selectedDonem.id ?? String(selectedDonem.logicalref),
        baslangic_tarihi: baslangicTarihi || undefined,
        bitis_tarihi: bitisTarihi || undefined
      });

      setData(result);

      toast.success(tm('accReportReady'), {
        description: `Net ${result.donem_net_kari >= 0 ? 'Kar' : 'Zarar'}: ${formatMoney(Math.abs(result.donem_net_kari))} IQD`
      });

    } catch (error: any) {
      console.error('[IncomeStatement] Load error:', error);
      toast.error(tm('accReportLoadFailed'), {
        description: error.message
      });
    } finally {
      setLoading(false);
    }
  };

  /**
   * İlk yükleme
   */
  useEffect(() => {
    if (selectedFirma && selectedDonem) {
      if (selectedDonem.baslangic_tarihi) {
        setBaslangicTarihi(selectedDonem.baslangic_tarihi);
      }
      if (selectedDonem.bitis_tarihi) {
        setBitisTarihi(selectedDonem.bitis_tarihi);
      }

      loadReport();
    }
  }, [selectedFirma, selectedDonem]);

  /**
   * Print
   */
  const handlePrint = () => {
    window.print();
  };

  type IncomeGridRow = IncomeStatementLine & { account_label: string };

  const incomeGridRows = useMemo<IncomeGridRow[]>(() => {
    if (!data) return [];
    const rows: IncomeGridRow[] = data.lines.map((line) => ({
      ...line,
      account_label: line.hesap_kodu
        ? `${line.hesap_kodu} ${line.hesap_adi}`
        : line.hesap_adi,
    }));
    rows.push({
      hesap_kodu: '59',
      hesap_adi: data.donem_net_kari >= 0 ? tm('accPeriodNetProfitLabel') : tm('accPeriodNetLossLabel'),
      tutar: data.donem_net_kari,
      yuzde: data.donem_net_kari_yuzdesi,
      seviye: 1,
      grup: 'SONUC',
      account_label: data.donem_net_kari >= 0 ? tm('accPeriodNetProfitLabel') : tm('accPeriodNetLossLabel'),
    });
    return rows;
  }, [data, tm]);

  const incomeColumns = useMemo<ReportColumnTableCol<IncomeGridRow>[]>(
    () => [
      {
        key: 'account_label',
        header: tm('accAccount'),
        size: 280,
        cell: (line) => (
          <span className={line.seviye === 1 ? 'font-semibold' : 'pl-4 text-sm'}>
            {line.hesap_kodu && (
              <span className="text-gray-500 mr-2 font-mono text-xs">{line.hesap_kodu}</span>
            )}
            {line.hesap_adi}
          </span>
        ),
      },
      {
        key: 'tutar',
        header: 'Tutar (IQD)',
        type: 'number',
        align: 'right',
        size: 140,
        cell: (line) => (
          <span className={line.tutar >= 0 ? 'text-gray-900' : 'text-red-600'}>
            {formatMoney(Math.abs(line.tutar))}
            {line.tutar < 0 ? ' (-)' : ''}
          </span>
        ),
      },
      {
        key: 'yuzde',
        header: '% (Satışlara Göre)',
        type: 'number',
        align: 'right',
        size: 120,
        cell: (line) => (line.yuzde !== undefined ? formatPercent(line.yuzde) : '-'),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4 p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <TrendingUp className="w-8 h-8 text-green-600" />
          <div>
            <h2 className="text-2xl">{tm('accIncomeStatement')}</h2>
            <p className="text-sm text-gray-500">
              {selectedFirma?.firma_adi} - {selectedDonem?.donem_adi}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadReport}
            disabled={loading}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            {tm('refresh')}
          </button>

          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded hover:bg-gray-50 transition-colors"
          >
            <Printer className="w-4 h-4" />
            {tm('print')}
          </button>

          <button
            onClick={() => toast.info('📊 Excel export yakında...')}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded hover:bg-gray-50 transition-colors"
          >
            <Download className="w-4 h-4" />
            Excel
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-lg border p-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('startDate') || 'Start'}</label>
            <input
              type="date"
              value={baslangicTarihi}
              onChange={(e) => setBaslangicTarihi(e.target.value)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('endDate') || 'End'}</label>
            <input
              type="date"
              value={bitisTarihi}
              onChange={(e) => setBitisTarihi(e.target.value)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-end col-span-2">
            <button
              onClick={loadReport}
              disabled={loading}
              className="w-full px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 transition-colors"
            >
              {tm('accPrepareReport')}
            </button>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      {data && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white rounded-lg border p-4">
            <div className="flex items-center gap-2 mb-2">
              <Banknote className="w-5 h-5 text-blue-600" />
              <div className="text-sm text-gray-600">{tm('accNetSales')}</div>
            </div>
            <div className="text-2xl">{formatMoney(data.net_satislar)} IQD</div>
            <div className="text-xs text-gray-500 mt-1">100%</div>
          </div>

          <div className="bg-white rounded-lg border p-4">
            <div className="flex items-center gap-2 mb-2">
              <TrendingUp className="w-5 h-5 text-green-600" />
              <div className="text-sm text-gray-600">{tm('accGrossProfit')}</div>
            </div>
            <div className="text-2xl text-green-600">{formatMoney(data.brut_kar)} IQD</div>
            <div className="text-xs text-gray-500 mt-1">{formatPercent(data.brut_kar_yuzdesi)}</div>
          </div>

          <div className="bg-white rounded-lg border p-4">
            <div className="flex items-center gap-2 mb-2">
              <TrendingDown className="w-5 h-5 text-orange-600" />
              <div className="text-sm text-gray-600">{tm('accTotalExpenses')}</div>
            </div>
            <div className="text-2xl text-orange-600">{formatMoney(data.toplam_giderler)} IQD</div>
            <div className="text-xs text-gray-500 mt-1">
              {data.net_satislar > 0 ? formatPercent((data.toplam_giderler / data.net_satislar) * 100) : '0%'}
            </div>
          </div>

          <div className={`rounded-lg border p-4 ${data.donem_net_kari >= 0 ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'
            }`}>
            <div className="flex items-center gap-2 mb-2">
              {data.donem_net_kari >= 0 ? (
                <TrendingUp className="w-5 h-5 text-green-600" />
              ) : (
                <TrendingDown className="w-5 h-5 text-red-600" />
              )}
              <div className={`text-sm ${data.donem_net_kari >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                {data.donem_net_kari >= 0 ? tm('accPeriodNetProfitLabel') : tm('accPeriodNetLossLabel')}
              </div>
            </div>
            <div className={`text-2xl ${data.donem_net_kari >= 0 ? 'text-green-700' : 'text-red-700'}`}>
              {formatMoney(Math.abs(data.donem_net_kari))} IQD
            </div>
            <div className="text-xs mt-1" style={{ color: data.donem_net_kari >= 0 ? 'rgb(21 128 61)' : 'rgb(185 28 28)' }}>
              {formatPercent(Math.abs(data.donem_net_kari_yuzdesi))}
            </div>
          </div>
        </div>
      )}

      {/* Income Statement Table */}
      <div className="bg-white rounded-lg border overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <RefreshCw className="w-8 h-8 animate-spin text-blue-600" />
            <span className="ml-3 text-gray-600">{tm('loading')}</span>
          </div>
        ) : !data ? (
          <div className="text-center py-12 text-gray-500">
            <TrendingUp className="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p>{tm('noDataFound') || tm('accIncomeStatement')}</p>
          </div>
        ) : (
          <div className="p-4">
            <ReportColumnTable
              data={incomeGridRows}
              columns={incomeColumns}
              height={560}
              storageNamespace="accounting-income-statement"
            />
          </div>
        )}
      </div>

      {/* Info */}
      <div className="bg-green-50 border border-green-200 rounded-lg p-4">
        <div className="flex items-start gap-3">
          <TrendingUp className="w-5 h-5 text-green-600 mt-0.5" />
          <div className="text-sm text-green-900">
            <p className="mb-2">
              <strong>{tm('accIncomeStatement')}</strong>
            </p>
            <ul className="space-y-1 text-xs">
              <li>• <strong>{tm('accNetSales')}</strong></li>
              <li>• <strong>{tm('accGrossProfit')}</strong></li>
              <li>• <strong>{tm('accTotalExpenses')}</strong></li>
              <li>• <strong>{tm('accPeriodNetProfit')}</strong></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

