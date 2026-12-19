/**
 * ExRetailOS - Mizan Raporu (Trial Balance)
 * 
 * Hesapların borç-alacak dengelerini gösteren rapor
 * Logo muhasebe formatında
 * 
 * @created 2024-12-18
 */

import { useState, useEffect, useMemo } from 'react';
import { FileText, Download, Printer, Calendar, Filter, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { useLanguage } from '../../../contexts/LanguageContext';
import { MizanService, type MizanLine, type MizanSummary, formatMoney, getBakiyeType } from '../../../services/mizanService';
import { toast } from 'sonner';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';

export function MizanReportModule() {
  const { selectedFirma, selectedDonem } = useFirmaDonem();
  const { tm } = useLanguage();
  
  const [loading, setLoading] = useState(false);
  const [mizanLines, setMizanLines] = useState<MizanLine[]>([]);
  const [summary, setSummary] = useState<MizanSummary | null>(null);
  
  // Filtreler
  const [baslangicTarihi, setBaslangicTarihi] = useState('');
  const [bitisTarihi, setBitisTarihi] = useState('');
  const [hesapKoduFiltre, setHesapKoduFiltre] = useState('');
  const [detaySeviye, setDetaySeviye] = useState<1 | 2 | 3>(3);
  const [hesapTipiFiltre, setHesapTipiFiltre] = useState<string>('all');
  
  /**
   * Mizan'ı yükle
   */
  const loadMizan = async () => {
    if (!selectedFirma || !selectedDonem) {
      toast.error(tm('accSelectFirmPeriod'));
      return;
    }
    
    setLoading(true);
    
    try {
      const result = await MizanService.generateMizan({
        firma_id: selectedFirma.id ?? String(selectedFirma.logicalref),
        donem_id: selectedDonem.id ?? String(selectedDonem.logicalref),
        baslangic_tarihi: baslangicTarihi || undefined,
        bitis_tarihi: bitisTarihi || undefined,
        hesap_kodu_filtre: hesapKoduFiltre || undefined,
        detay_seviye: detaySeviye
      });
      
      setMizanLines(result.lines);
      setSummary(result.summary);
      
      if (result.summary.dengeli) {
        toast.success(tm('accMizanBalanced'), {
          description: `${result.lines.length} — ${formatMoney(result.summary.toplam_borc)} IQD`
        });
      } else {
        toast.warning(tm('accMizanUnbalanced'), {
          description: `${formatMoney(result.summary.fark)} IQD`
        });
      }
      
    } catch (error: any) {
      console.error('[Mizan] Load error:', error);
      toast.error(tm('accReportLoadFailed'), {
        description: error?.message || String(error)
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
      // Dönem tarihlerini otomatik set et
      if (selectedDonem.baslangic_tarihi) {
        setBaslangicTarihi(selectedDonem.baslangic_tarihi);
      }
      if (selectedDonem.bitis_tarihi) {
        setBitisTarihi(selectedDonem.bitis_tarihi);
      }
      
      loadMizan();
    }
  }, [selectedFirma, selectedDonem]);
  
  /**
   * Filtrelenmiş satırlar
   */
  const filteredLines = mizanLines.filter(line => {
    if (hesapTipiFiltre !== 'all' && line.hesap_tipi !== hesapTipiFiltre) {
      return false;
    }
    return true;
  });
  
  /**
   * PDF Export
   */
  const handleExportPDF = () => {
    toast.info('📄 PDF export yakında...');
    MizanService.exportToPDF(filteredLines, summary!);
  };
  
  /**
   * Excel Export
   */
  const handleExportExcel = () => {
    toast.info('📊 Excel export yakında...');
    MizanService.exportToExcel(filteredLines, summary!);
  };
  
  /**
   * Print
   */
  const handlePrint = () => {
    window.print();
  };

  const mizanColumns = useMemo<ReportColumnTableCol<MizanLine>[]>(
    () => [
      { key: 'hesap_kodu', header: tm('accAccountCode'), size: 110 },
      {
        key: 'hesap_adi',
        header: tm('accAccountName'),
        size: 200,
        cell: (line) => (
          <span className={line.seviye === 1 ? '' : 'pl-2'}>{line.hesap_adi}</span>
        ),
      },
      {
        key: 'hesap_tipi',
        header: tm('accTypeShort'),
        size: 100,
        align: 'center',
        cell: (line) => (
          <span
            className={`px-2 py-1 rounded text-xs ${
              line.hesap_tipi === 'AKTIF'
                ? 'bg-blue-100 text-blue-700'
                : line.hesap_tipi === 'PASIF'
                  ? 'bg-red-100 text-red-700'
                  : line.hesap_tipi === 'GELIR'
                    ? 'bg-green-100 text-green-700'
                    : line.hesap_tipi === 'GIDER'
                      ? 'bg-orange-100 text-orange-700'
                      : 'bg-purple-100 text-purple-700'
            }`}
          >
            {line.hesap_tipi}
          </span>
        ),
      },
      {
        key: 'onceki_donem_borc',
        header: `${tm('accPrevPeriod')} ${tm('directionDebtShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        cell: (line) => (line.onceki_donem_borc > 0 ? formatMoney(line.onceki_donem_borc) : '-'),
      },
      {
        key: 'onceki_donem_alacak',
        header: `${tm('accPrevPeriod')} ${tm('directionCreditShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        cell: (line) => (line.onceki_donem_alacak > 0 ? formatMoney(line.onceki_donem_alacak) : '-'),
      },
      {
        key: 'donem_borc',
        header: `${tm('accPeriodMovement')} ${tm('directionDebtShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        footerSum: true,
        cell: (line) => (line.donem_borc > 0 ? formatMoney(line.donem_borc) : '-'),
      },
      {
        key: 'donem_alacak',
        header: `${tm('accPeriodMovement')} ${tm('directionCreditShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        footerSum: true,
        cell: (line) => (line.donem_alacak > 0 ? formatMoney(line.donem_alacak) : '-'),
      },
      {
        key: 'toplam_borc',
        header: `${tm('total')} ${tm('directionDebtShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        footerSum: true,
        cell: (line) => (line.toplam_borc > 0 ? formatMoney(line.toplam_borc) : '-'),
      },
      {
        key: 'toplam_alacak',
        header: `${tm('total')} ${tm('directionCreditShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        footerSum: true,
        cell: (line) => (line.toplam_alacak > 0 ? formatMoney(line.toplam_alacak) : '-'),
      },
      {
        key: 'bakiye_borc',
        header: `${tm('balanceShort')} ${tm('directionDebtShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        cell: (line) =>
          line.bakiye_borc > 0 ? (
            <span className="text-blue-700">{formatMoney(line.bakiye_borc)}</span>
          ) : (
            '-'
          ),
      },
      {
        key: 'bakiye_alacak',
        header: `${tm('balanceShort')} ${tm('directionCreditShort')}`,
        type: 'number',
        align: 'right',
        size: 120,
        cell: (line) =>
          line.bakiye_alacak > 0 ? (
            <span className="text-green-700">{formatMoney(line.bakiye_alacak)}</span>
          ) : (
            '-'
          ),
      },
    ],
    [tm],
  );
  
  return (
    <div className="space-y-4 p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FileText className="w-8 h-8 text-blue-600" />
          <div>
            <h2 className="text-2xl">{tm('accMizanReport')}</h2>
            <p className="text-sm text-gray-500">
              {selectedFirma?.firma_adi} - {selectedDonem?.donem_adi}
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <button
            onClick={loadMizan}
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
            onClick={handleExportExcel}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded hover:bg-gray-50 transition-colors"
          >
            <Download className="w-4 h-4" />
            Excel
          </button>
          
          <button
            onClick={handleExportPDF}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded hover:bg-gray-50 transition-colors"
          >
            <Download className="w-4 h-4" />
            PDF
          </button>
        </div>
      </div>
      
      {/* Filtreler */}
      <div className="bg-white rounded-lg border p-4">
        <div className="flex items-center gap-2 mb-3">
          <Filter className="w-4 h-4 text-gray-500" />
          <h3 className="font-medium">{tm('accFilters')}</h3>
        </div>
        
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Tarih Aralığı */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('startDate')}</label>
            <input
              type="date"
              value={baslangicTarihi}
              onChange={(e) => setBaslangicTarihi(e.target.value)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          
          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('endDate')}</label>
            <input
              type="date"
              value={bitisTarihi}
              onChange={(e) => setBitisTarihi(e.target.value)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          
          {/* Hesap Kodu */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('accAccountCode')}</label>
            <input
              type="text"
              placeholder="Örn: 100"
              value={hesapKoduFiltre}
              onChange={(e) => setHesapKoduFiltre(e.target.value)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          
          {/* Detay Seviye */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('accDetailLevel')}</label>
            <select
              value={detaySeviye}
              onChange={(e) => setDetaySeviye(parseInt(e.target.value) as 1 | 2 | 3)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value={1}>{tm('accMainAccounts')}</option>
              <option value={2}>{tm('accSubAccounts')}</option>
              <option value={3}>{tm('accAllDetail')}</option>
            </select>
          </div>
          
          {/* Hesap Tipi */}
          <div>
            <label className="block text-sm text-gray-600 mb-1">{tm('accAccountType')}</label>
            <select
              value={hesapTipiFiltre}
              onChange={(e) => setHesapTipiFiltre(e.target.value)}
              className="w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">{tm('accAll')}</option>
              <option value="AKTIF">{tm('accTypeActive')}</option>
              <option value="PASIF">{tm('accTypePassive')}</option>
              <option value="GELIR">{tm('accTypeIncome')}</option>
              <option value="GIDER">{tm('accTypeExpense')}</option>
              <option value="SERMAYE">{tm('accTypeEquity')}</option>
            </select>
          </div>
          
          {/* Uygula Butonu */}
          <div className="flex items-end">
            <button
              onClick={loadMizan}
              disabled={loading}
              className="w-full px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 transition-colors"
            >
              {tm('apply')}
            </button>
          </div>
        </div>
      </div>
      
      {/* Özet Kartlar */}
      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white rounded-lg border p-4">
            <div className="text-sm text-gray-600 mb-1">{tm('accTotalDebit')}</div>
            <div className="text-2xl text-blue-600">{formatMoney(summary.toplam_borc)} IQD</div>
          </div>
          
          <div className="bg-white rounded-lg border p-4">
            <div className="text-sm text-gray-600 mb-1">{tm('accTotalCredit')}</div>
            <div className="text-2xl text-green-600">{formatMoney(summary.toplam_alacak)} IQD</div>
          </div>
          
          <div className="bg-white rounded-lg border p-4">
            <div className="text-sm text-gray-600 mb-1">{tm('difference')}</div>
            <div className={`text-2xl ${summary.dengeli ? 'text-green-600' : 'text-red-600'}`}>
              {formatMoney(summary.fark)} IQD
            </div>
          </div>
          
          <div className="bg-white rounded-lg border p-4">
            <div className="text-sm text-gray-600 mb-1">{tm('status')}</div>
            <div className="flex items-center gap-2">
              {summary.dengeli ? (
                <>
                  <CheckCircle2 className="w-6 h-6 text-green-600" />
                  <span className="text-lg text-green-600">{tm('accBalanced')}</span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-6 h-6 text-red-600" />
                  <span className="text-lg text-red-600">{tm('accUnbalanced')}</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      
      {/* Mizan Tablosu */}
      <div className="bg-white rounded-lg border overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <RefreshCw className="w-8 h-8 animate-spin text-blue-600" />
            <span className="ml-3 text-gray-600">{tm('accMizanCalculating')}</span>
          </div>
        ) : filteredLines.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            <FileText className="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p>{tm('accNoMovementsYet')}</p>
            <p className="text-sm">{tm('accStartWithInvoice')}</p>
          </div>
        ) : (
          <div className="p-4">
            <ReportColumnTable
              data={filteredLines}
              columns={mizanColumns}
              height={560}
              storageNamespace="accounting-mizan-report"
              footerLabel={
                summary
                  ? `${tm('accTotalAccountsLabel').replace('{n}', String(filteredLines.length))}${
                      summary.dengeli
                        ? ` · ✓ ${tm('accBalancedUpper')}`
                        : ` · ✗ ${tm('accUnbalancedWithDiff').replace('{diff}', formatMoney(summary.fark))}`
                    }`
                  : undefined
              }
            />
          </div>
        )}
      </div>
      
      {/* Info */}
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
        <div className="flex items-start gap-3">
          <FileText className="w-5 h-5 text-blue-600 mt-0.5" />
          <div className="text-sm text-blue-900">
            <p className="mb-2">
              <strong>{tm('accMizanWhatIsTitle')}</strong> {tm('accMizanWhatIsDesc')}
            </p>
            <ul className="space-y-1 text-xs">
              <li>• {tm('accMizanHelpPrevPeriod')}</li>
              <li>• {tm('accMizanHelpPeriodMov')}</li>
              <li>• {tm('accMizanHelpTotal')}</li>
              <li>• {tm('accMizanHelpBalance')}</li>
              <li>• {tm('accMizanHelpBalanced')} ✅</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

