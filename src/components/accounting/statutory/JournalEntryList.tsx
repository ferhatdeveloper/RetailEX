import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { Badge } from '../../ui/badge';
import { Search, FileText, Plus, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { tr } from 'date-fns/locale';
import { toast } from 'sonner';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import {
  listGlJournals,
  voidGlJournal,
  type GlJournalHeader,
} from '../../../services/glJournalService';
import { JournalEntryForm } from './JournalEntryForm';

const FICHE_TYPE_LABELS: Record<string, { label: string; color: string }> = {
  mahsup: { label: 'Mahsup', color: 'bg-blue-100 text-blue-800' },
  normal: { label: 'Mahsup', color: 'bg-blue-100 text-blue-800' },
  tahsilat: { label: 'Tahsilat', color: 'bg-green-100 text-green-800' },
  tediye: { label: 'Tediye', color: 'bg-red-100 text-red-800' },
  acilis: { label: 'Açılış', color: 'bg-gray-100 text-gray-800' },
  satis: { label: 'Satış', color: 'bg-emerald-100 text-emerald-800' },
  alis: { label: 'Alış', color: 'bg-orange-100 text-orange-800' },
  transfer: { label: 'Transfer', color: 'bg-purple-100 text-purple-800' },
};

type JournalGridRow = GlJournalHeader & {
  date_label: string;
  type_label: string;
};

const money = (n: number) =>
  new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2 }).format(n ?? 0);

export function JournalEntryList() {
  const { t } = useLanguage();
  const { selectedFirm, selectedPeriod } = useFirmaDonem();
  const [rows, setRows] = useState<GlJournalHeader[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    if (!selectedFirm?.nr || selectedPeriod?.nr == null) {
      setRows([]);
      return;
    }
    setLoading(true);
    try {
      const data = await listGlJournals({ limit: 300, search: query || undefined });
      setRows(data);
    } catch (e: any) {
      console.error(e);
      toast.error(String(t.anErrorOccurred ?? 'Liste yüklenemedi'));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [selectedFirm?.nr, selectedPeriod?.nr, query, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const gridRows = useMemo<JournalGridRow[]>(() => {
    return rows.map((r) => {
      let dateStr = r.fiche_date;
      try {
        dateStr = format(new Date(r.fiche_date), 'dd.MM.yyyy', { locale: tr });
      } catch {
        /* keep */
      }
      const ft = FICHE_TYPE_LABELS[r.fiche_type] ?? {
        label: r.fiche_type,
        color: 'bg-gray-100 text-gray-800',
      };
      return {
        ...r,
        date_label: dateStr,
        type_label: ft.label,
      };
    });
  }, [rows]);

  const columns = useMemo<ReportColumnTableCol<JournalGridRow>[]>(
    () => [
      { key: 'fiche_no', header: 'Fiş No', size: 140 },
      { key: 'date_label', header: 'Tarih', size: 110 },
      {
        key: 'type_label',
        header: 'Tip',
        size: 110,
        cell: (row) => {
          const ft = FICHE_TYPE_LABELS[row.fiche_type] ?? {
            label: row.type_label,
            color: 'bg-gray-100 text-gray-800',
          };
          return (
            <Badge className={ft.color} variant="secondary">
              {ft.label}
            </Badge>
          );
        },
      },
      {
        key: 'description',
        header: 'Açıklama',
        size: 280,
        cell: (row) => (
          <span className="truncate block max-w-[280px]" title={row.description || ''}>
            {row.description || '—'}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Durum',
        size: 90,
        cell: (row) => (
          <Badge
            variant="secondary"
            className={
              row.status === 'void'
                ? 'bg-red-100 text-red-800'
                : row.status === 'draft'
                  ? 'bg-yellow-100 text-yellow-800'
                  : 'bg-green-100 text-green-800'
            }
          >
            {row.status === 'void' ? 'İptal' : row.status === 'draft' ? 'Taslak' : 'Kayıtlı'}
          </Badge>
        ),
      },
      {
        key: 'total_debit',
        header: 'Borç',
        type: 'number',
        align: 'right',
        size: 120,
        cell: (row) => money(row.total_debit),
      },
      {
        key: 'total_credit',
        header: 'Alacak',
        type: 'number',
        align: 'right',
        size: 120,
        cell: (row) => money(row.total_credit),
      },
      {
        key: 'id',
        header: 'İşlem',
        size: 90,
        cell: (row) =>
          row.status !== 'void' ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-red-600"
              onClick={async (e) => {
                e.stopPropagation();
                const ok = window.confirm(`Fiş ${row.fiche_no} iptal edilsin mi?`);
                if (!ok) return;
                const res = await voidGlJournal(row.id);
                if (res.success) {
                  toast.success('Fiş iptal edildi');
                  void load();
                } else {
                  toast.error(res.error || 'İptal başarısız');
                }
              }}
            >
              İptal
            </Button>
          ) : null,
      },
    ],
    [load]
  );

  return (
    <div className="flex flex-col h-full p-4 gap-4 min-h-0">
      <div className="flex flex-wrap items-center gap-2 justify-between shrink-0">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Fiş no, açıklama..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Yenile
          </Button>
          <Button size="sm" onClick={() => setShowForm(true)}>
            <Plus className="w-4 h-4 mr-1" />
            Yeni fiş
          </Button>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        {loading && rows.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-muted-foreground">
            Yükleniyor...
          </div>
        ) : gridRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-muted-foreground">
            <FileText className="w-10 h-10 mb-2 opacity-40" />
            Kayıt bulunamadı.
          </div>
        ) : (
          <ReportColumnTable data={gridRows} columns={columns} height={520} />
        )}
      </div>

      {showForm && (
        <JournalEntryForm
          onClose={() => setShowForm(false)}
          onSaveSuccess={() => {
            setShowForm(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
