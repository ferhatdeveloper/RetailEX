/**
 * RetailEX — Mizan (Trial Balance) Service
 *
 * PG iskeleti: glMizanService (rex_*_gl_accounts + gl_journal_*).
 * Eski Supabase N+1 yolu kaldırıldı.
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  ensureGlChartSeeded,
  getTrialBalance,
  type GlAccountType,
} from './glMizanService';

// ===== TYPES =====

export interface MizanLine {
  hesap_kodu: string;
  hesap_adi: string;
  hesap_tipi: 'AKTIF' | 'PASIF' | 'GELIR' | 'GIDER' | 'SERMAYE';
  seviye: number;

  onceki_donem_borc: number;
  onceki_donem_alacak: number;
  onceki_donem_bakiye: number;

  donem_borc: number;
  donem_alacak: number;

  toplam_borc: number;
  toplam_alacak: number;

  bakiye_borc: number;
  bakiye_alacak: number;
  bakiye: number;
}

export interface MizanSummary {
  toplam_borc: number;
  toplam_alacak: number;
  fark: number;
  dengeli: boolean;
  hesap_sayisi: number;
}

export interface MizanParams {
  firma_id: string;
  donem_id: string;
  baslangic_tarihi?: string;
  bitis_tarihi?: string;
  hesap_kodu_filtre?: string;
  detay_seviye?: 1 | 2 | 3;
}

/** TDHP referans listesi (UI / fallback; asıl kaynak PG SEED_GL_TDHP) */
export const STANDARD_CHART_OF_ACCOUNTS = [
  { hesap_kodu: '100', hesap_adi: 'KASA', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '101', hesap_adi: 'ALINAN ÇEKLER', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '102', hesap_adi: 'BANKALAR', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '108', hesap_adi: 'KREDİ KARTI ALACAKLARI', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '120', hesap_adi: 'ALICILAR (MÜŞTERİLER)', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '121', hesap_adi: 'VERİLEN ÇEK VE SENETLER', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '136', hesap_adi: 'PERSONEL BORÇLANMALARI (AVANSLAR)', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '153', hesap_adi: 'TİCARİ MALLAR', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '180', hesap_adi: 'GELECEK AYLARA AİT GİDERLER', tip: 'AKTIF', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '300', hesap_adi: 'BANKA KREDİLERİ', tip: 'PASIF', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '320', hesap_adi: 'SATICILAR', tip: 'PASIF', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '335', hesap_adi: 'ORTAKLAR (ŞİRKET ORTAKLARI)', tip: 'PASIF', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '335.10', hesap_adi: 'Ana Ortak (Sermaye)', tip: 'PASIF', seviye: 2, borc_alacak: 'ALACAK' },
  { hesap_kodu: '335.20', hesap_adi: 'Diğer Ortaklar', tip: 'PASIF', seviye: 2, borc_alacak: 'ALACAK' },
  { hesap_kodu: '360', hesap_adi: 'ÖDENECEK VERGİLER', tip: 'PASIF', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '500', hesap_adi: 'SERMAYE', tip: 'SERMAYE', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '570', hesap_adi: 'GEÇMİŞ YIL KARLARI', tip: 'SERMAYE', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '580', hesap_adi: 'GEÇMİŞ YIL ZARARLARI', tip: 'SERMAYE', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '590', hesap_adi: 'DÖNEM NET KARI', tip: 'SERMAYE', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '591', hesap_adi: 'DÖNEM NET ZARARI', tip: 'SERMAYE', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '600', hesap_adi: 'YURTİÇİ SATIŞLAR', tip: 'GELIR', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '601', hesap_adi: 'YURTDIŞI SATIŞLAR', tip: 'GELIR', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '602', hesap_adi: 'HİZMET GELİRLERİ', tip: 'GELIR', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '610', hesap_adi: 'SATIŞ İSKONTOLARI (-)', tip: 'GELIR', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '611', hesap_adi: 'SATIŞ İADELERİ (-)', tip: 'GELIR', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '640', hesap_adi: 'FAİZ GELİRLERİ', tip: 'GELIR', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '642', hesap_adi: 'KUR FARKI GELİRLERİ', tip: 'GELIR', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '710', hesap_adi: 'TİCARİ MALLAR ALIŞ BEDELİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '720', hesap_adi: 'ALIŞ İSKONTOLARI (-)', tip: 'GIDER', seviye: 1, borc_alacak: 'ALACAK' },
  { hesap_kodu: '730', hesap_adi: 'GENEL YÖNETİM GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '740', hesap_adi: 'PAZARLAMA GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '750', hesap_adi: 'PERSONEL GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '760', hesap_adi: 'KİRA GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '770', hesap_adi: 'ELEKTRİK SU GAZ GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '780', hesap_adi: 'FAİZ GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
  { hesap_kodu: '781', hesap_adi: 'KUR FARKI GİDERLERİ', tip: 'GIDER', seviye: 1, borc_alacak: 'BORC' },
];

function mapAccountType(t: GlAccountType): MizanLine['hesap_tipi'] {
  switch (t) {
    case 'asset':
      return 'AKTIF';
    case 'liability':
      return 'PASIF';
    case 'equity':
      return 'SERMAYE';
    case 'income':
      return 'GELIR';
    case 'expense':
      return 'GIDER';
    default:
      return 'AKTIF';
  }
}

export class MizanService {
  /**
   * Mizan raporu — tek aggregate SQL (glMizanService).
   */
  static async generateMizan(params: MizanParams): Promise<{
    lines: MizanLine[];
    summary: MizanSummary;
  }> {
    console.log('[Mizan] Generating trial balance (PG):', params);

    try {
      await ensureGlChartSeeded();
      const { rows, summary } = await getTrialBalance({
        baslangic_tarihi: params.baslangic_tarihi,
        bitis_tarihi: params.bitis_tarihi,
        hesap_kodu_filtre: params.hesap_kodu_filtre,
        max_level: params.detay_seviye,
        include_zero: false,
      });

      const lines: MizanLine[] = rows.map((r) => {
        const bakiye = r.net_balance;
        return {
          hesap_kodu: r.account_code,
          hesap_adi: r.account_name,
          hesap_tipi: mapAccountType(r.account_type),
          seviye: r.level,
          onceki_donem_borc: 0,
          onceki_donem_alacak: 0,
          onceki_donem_bakiye: 0,
          donem_borc: r.debit_total,
          donem_alacak: r.credit_total,
          toplam_borc: r.debit_total,
          toplam_alacak: r.credit_total,
          bakiye_borc: bakiye > 0 ? bakiye : 0,
          bakiye_alacak: bakiye < 0 ? -bakiye : 0,
          bakiye,
        };
      });

      return {
        lines,
        summary: {
          toplam_borc: summary.toplam_borc,
          toplam_alacak: summary.toplam_alacak,
          fark: summary.fark,
          dengeli: summary.dengeli,
          hesap_sayisi: summary.hesap_sayisi,
        },
      };
    } catch (error: any) {
      console.error('[Mizan] Error generating:', error);
      throw error;
    }
  }

  static exportToPDF(lines: MizanLine[], summary: MizanSummary): void {
    try {
      const doc = new jsPDF();
      doc.setFontSize(18);
      doc.text('Mizan Raporu (Trial Balance)', 14, 22);
      doc.setFontSize(11);
      doc.text(`Tarih: ${new Date().toLocaleDateString('tr-TR')}`, 14, 30);

      const tableColumn = ['Hesap Kodu', 'Hesap Adı', 'Borç', 'Alacak', 'Bakiye'];
      const tableRows: any[] = [];

      lines.forEach((line) => {
        tableRows.push([
          line.hesap_kodu,
          line.hesap_adi,
          formatMoney(line.toplam_borc),
          formatMoney(line.toplam_alacak),
          formatMoney(line.bakiye) + (line.bakiye > 0 ? ' (B)' : line.bakiye < 0 ? ' (A)' : ''),
        ]);
      });

      tableRows.push([
        'TOPLAM',
        '',
        formatMoney(summary.toplam_borc),
        formatMoney(summary.toplam_alacak),
        formatMoney(summary.fark),
      ]);

      (doc as any).autoTable({
        head: [tableColumn],
        body: tableRows,
        startY: 40,
        styles: { fontSize: 9, cellPadding: 2 },
        headStyles: { fillColor: [41, 128, 185], textColor: 255 },
        footStyles: { fillColor: [240, 240, 240], textColor: 0, fontStyle: 'bold' },
      });

      doc.save('mizan_raporu.pdf');
    } catch (error) {
      console.error('PDF export failed:', error);
      alert('PDF oluşturulurken bir hata oluştu.');
    }
  }

  static exportToExcel(lines: MizanLine[], summary: MizanSummary): void {
    try {
      const wsData = [
        ['Hesap Kodu', 'Hesap Adı', 'Borç', 'Alacak', 'Bakiye', 'Bakiye Tipi'],
        ...lines.map((line) => [
          line.hesap_kodu,
          line.hesap_adi,
          line.toplam_borc,
          line.toplam_alacak,
          Math.abs(line.bakiye),
          line.bakiye > 0 ? 'Borç' : line.bakiye < 0 ? 'Alacak' : '-',
        ]),
        [
          '',
          'TOPLAM',
          summary.toplam_borc,
          summary.toplam_alacak,
          summary.fark,
          summary.dengeli ? 'Dengeli' : 'Dengesiz',
        ],
      ];

      const ws = XLSX.utils.aoa_to_sheet(wsData);
      ws['!cols'] = [
        { wch: 15 },
        { wch: 40 },
        { wch: 15 },
        { wch: 15 },
        { wch: 15 },
        { wch: 10 },
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Mizan');
      XLSX.writeFile(wb, 'mizan_raporu.xlsx');
    } catch (error) {
      console.error('Excel export failed:', error);
      alert('Excel oluşturulurken bir hata oluştu.');
    }
  }
}

export function formatMoney(amount: number): string {
  let formatted = amount.toLocaleString('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  if (formatted.endsWith(',00') || formatted.endsWith(',0')) {
    formatted = formatted.replace(/[,]0+$/, '');
  }
  return formatted;
}

export function getBakiyeType(bakiye: number): 'B' | 'A' | '-' {
  if (bakiye > 0.01) return 'B';
  if (bakiye < -0.01) return 'A';
  return '-';
}
