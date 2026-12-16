/**
 * ExRetailOS - Auto Journal Hook
 * 
 * Satış, alış, tahsilat, ödeme işlemleri için otomatik muhasebe fişi oluşturur.
 * JournalEntryGenerator servisi ile entegre çalışır.
 * 
 * @created 2024-12-18
 */

import { useCallback } from 'react';
import { useFirmaDonem } from '../contexts/FirmaDonemContext';
import { JournalEntryGenerator, type JournalEntry, type FirmaDonemContext } from '../services/journalEntryGenerator';
import {
  linesFromGeneratorSatirlar,
  postGlJournal,
  type GlFicheType,
} from '../services/glJournalService';
import { logger } from '../utils/logger';

export interface AutoJournalResult {
  success: boolean;
  journalEntry?: JournalEntry;
  error?: string;
}

/**
 * Otomatik muhasebe fişi hook'u
 */
export const useAutoJournal = () => {
  const { selectedFirm, selectedPeriod } = useFirmaDonem();

  // Helper for backward compatibility
  const selectedFirma = selectedFirm ? { ...selectedFirm, id: (selectedFirm.logicalref || 0).toString() } : null;
  const selectedDonem = selectedPeriod ? { ...selectedPeriod, id: (selectedPeriod.logicalref || 0).toString() } : null;
  const isPeriodOpen = () => selectedPeriod?.active ?? false;

  /**
   * Muhasebe fişini PostgreSQL GL'ye kaydet
   */
  const saveJournalEntry = useCallback(async (
    entry: JournalEntry,
    ficheType: GlFicheType = 'mahsup'
  ): Promise<boolean> => {
    try {
      const posted = await postGlJournal({
        fiche_date: entry.fis_tarihi,
        fiche_no: entry.fis_no,
        fiche_type: ficheType,
        description: entry.fis_aciklama,
        source_module: entry.kaynak_belge ?? 'manual',
        source_ref: entry.kaynak_id ?? entry.fis_no,
        lines: linesFromGeneratorSatirlar(entry.lines),
      });

      if (!posted.success) {
        logger.error('[AutoJournal] GL post error:', posted.error);
        throw new Error(posted.error || 'Failed to save journal entry');
      }

      logger.log('[AutoJournal] Journal entry saved successfully:', posted.fiche_no);
      if (posted.fiche_no) entry.fis_no = posted.fiche_no;
      return true;
    } catch (error: any) {
      logger.error('[AutoJournal] Failed to save journal entry:', error);
      return false;
    }
  }, []);

  /**
   * Satış faturası için otomatik fiş
   */
  const createSalesJournal = useCallback(async (params: {
    fatura_no: string;
    tarih: Date;
    musteri_adi: string;
    tutar: number;
    aciklama?: string;
  }): Promise<AutoJournalResult> => {
    try {
      // Firma/Dönem kontrolü
      if (!selectedFirma || !selectedDonem) {
        return {
          success: false,
          error: 'Firma ve dönem seçilmeli',
        };
      }

      // Dönem açık mı?
      if (!isPeriodOpen()) {
        return {
          success: false,
          error: 'Dönem kapalı. Muhasebe fişi oluşturulamaz.',
        };
      }

      const context: FirmaDonemContext = {
        firma_id: selectedFirma.id,
        donem_id: selectedDonem.id,
      };
      const generator = new JournalEntryGenerator(context);
      const entry = await generator.generateSaleEntry({
        id: params.fatura_no,
        invoice_no: params.fatura_no,
        sale_date: params.tarih.toISOString().split('T')[0],
        total: params.tutar,
        subtotal: params.tutar,
        tax_amount: 0,
        discount_amount: 0,
        customer_name: params.musteri_adi,
        payment_method: 'cash',
      });

      const saved = await saveJournalEntry(entry, 'satis');
      if (!saved) {
        return { success: false, error: 'Satış yevmiye fişi GL\'ye yazılamadı', journalEntry: entry };
      }

      return {
        success: true,
        journalEntry: entry,
      };
    } catch (error: any) {
      logger.error('[AutoJournal] Error creating sales journal:', error);
      return {
        success: false,
        error: error.message || 'Bilinmeyen hata',
      };
    }
  }, [selectedFirm, selectedPeriod, saveJournalEntry]);

  /**
   * Alış faturası için otomatik fiş
   */
  const createPurchaseJournal = useCallback(async (params: {
    fatura_no: string;
    tarih: Date;
    tedarikci_adi: string;
    tutar: number;
    aciklama?: string;
  }): Promise<AutoJournalResult> => {
    try {
      // Firma/Dönem kontrolü
      if (!selectedFirma || !selectedDonem) {
        return {
          success: false,
          error: 'Firma ve dönem seçilmeli',
        };
      }

      // Dönem açık mı?
      if (!isPeriodOpen()) {
        return {
          success: false,
          error: 'Dönem kapalı. Muhasebe fişi oluşturulamaz.',
        };
      }

      const context: FirmaDonemContext = {
        firma_id: selectedFirma.id,
        donem_id: selectedDonem.id,
      };
      const generator = new JournalEntryGenerator(context);
      const entry = await generator.generatePurchaseEntry({
        id: params.fatura_no,
        invoice_no: params.fatura_no,
        purchase_date: params.tarih.toISOString().split('T')[0],
        total: params.tutar,
        subtotal: params.tutar,
        tax_amount: 0,
        payment_method: 'cash',
      });

      const saved = await saveJournalEntry(entry, 'alis');
      if (!saved) {
        return { success: false, error: 'Alış yevmiye fişi GL\'ye yazılamadı', journalEntry: entry };
      }

      return {
        success: true,
        journalEntry: entry,
      };
    } catch (error: any) {
      logger.error('[AutoJournal] Error creating purchase journal:', error);
      return {
        success: false,
        error: error.message || 'Bilinmeyen hata',
      };
    }
  }, [selectedFirm, selectedPeriod, saveJournalEntry]);

  /**
   * Tahsilat için otomatik fiş
   */
  const createReceiptJournal = useCallback(async (params: {
    belge_no: string;
    tarih: Date;
    musteri_adi: string;
    tutar: number;
    odeme_yontemi: 'NAKIT' | 'KART' | 'HAVALE';
    aciklama?: string;
  }): Promise<AutoJournalResult> => {
    try {
      // Firma/Dönem kontrolü
      if (!selectedFirma || !selectedDonem) {
        return {
          success: false,
          error: 'Firma ve dönem seçilmeli',
        };
      }

      // Dönem açık mı?
      if (!isPeriodOpen()) {
        return {
          success: false,
          error: 'Dönem kapalı. Muhasebe fişi oluşturulamaz.',
        };
      }

      const mapOdeme = (o: 'NAKIT' | 'KART' | 'HAVALE'): 'cash' | 'bank' | 'credit_card' => {
        if (o === 'NAKIT') return 'cash';
        if (o === 'HAVALE') return 'bank';
        return 'credit_card';
      };

      const context: FirmaDonemContext = {
        firma_id: selectedFirma.id,
        donem_id: selectedDonem.id,
      };
      const generator = new JournalEntryGenerator(context);
      const entry = await generator.generatePaymentEntry({
        id: params.belge_no,
        payment_no: params.belge_no,
        payment_date: params.tarih.toISOString().split('T')[0],
        amount: params.tutar,
        payment_type: 'receipt',
        payment_method: mapOdeme(params.odeme_yontemi),
        description: params.aciklama ?? `Tahsilat - ${params.musteri_adi}`,
      });

      const saved = await saveJournalEntry(entry, 'tahsilat');
      if (!saved) {
        return { success: false, error: 'Tahsilat yevmiye fişi GL\'ye yazılamadı', journalEntry: entry };
      }

      return {
        success: true,
        journalEntry: entry,
      };
    } catch (error: any) {
      logger.error('[AutoJournal] Error creating receipt journal:', error);
      return {
        success: false,
        error: error.message || 'Bilinmeyen hata',
      };
    }
  }, [selectedFirm, selectedPeriod, saveJournalEntry]);

  /**
   * Ödeme için otomatik fiş
   */
  const createPaymentJournal = useCallback(async (params: {
    belge_no: string;
    tarih: Date;
    tedarikci_adi: string;
    tutar: number;
    odeme_yontemi: 'NAKIT' | 'KART' | 'HAVALE';
    aciklama?: string;
  }): Promise<AutoJournalResult> => {
    try {
      // Firma/Dönem kontrolü
      if (!selectedFirma || !selectedDonem) {
        return {
          success: false,
          error: 'Firma ve dönem seçilmeli',
        };
      }

      // Dönem açık mı?
      if (!isPeriodOpen()) {
        return {
          success: false,
          error: 'Dönem kapalı. Muhasebe fişi oluşturulamaz.',
        };
      }

      const mapOdeme = (o: 'NAKIT' | 'KART' | 'HAVALE'): 'cash' | 'bank' | 'credit_card' => {
        if (o === 'NAKIT') return 'cash';
        if (o === 'HAVALE') return 'bank';
        return 'credit_card';
      };

      const context: FirmaDonemContext = {
        firma_id: selectedFirma.id,
        donem_id: selectedDonem.id,
      };
      const generator = new JournalEntryGenerator(context);
      const entry = await generator.generatePaymentEntry({
        id: params.belge_no,
        payment_no: params.belge_no,
        payment_date: params.tarih.toISOString().split('T')[0],
        amount: params.tutar,
        payment_type: 'payment',
        payment_method: mapOdeme(params.odeme_yontemi),
        description: params.aciklama ?? `Ödeme - ${params.tedarikci_adi}`,
        supplier_id: undefined,
      });

      const saved = await saveJournalEntry(entry, 'tediye');
      if (!saved) {
        return { success: false, error: 'Ödeme yevmiye fişi GL\'ye yazılamadı', journalEntry: entry };
      }

      return {
        success: true,
        journalEntry: entry,
      };
    } catch (error: any) {
      logger.error('[AutoJournal] Error creating payment journal:', error);
      return {
        success: false,
        error: error.message || 'Bilinmeyen hata',
      };
    }
  }, [selectedFirm, selectedPeriod, saveJournalEntry]);

  /**
   * Transfer için otomatik fiş
   */
  const createTransferJournal = useCallback(async (params: {
    belge_no: string;
    tarih: Date;
    kaynak_depo: string;
    hedef_depo: string;
    tutar: number;
    aciklama?: string;
  }): Promise<AutoJournalResult> => {
    try {
      // Firma/Dönem kontrolü
      if (!selectedFirma || !selectedDonem) {
        return {
          success: false,
          error: 'Firma ve dönem seçilmeli',
        };
      }

      // Dönem açık mı?
      if (!isPeriodOpen()) {
        return {
          success: false,
          error: 'Dönem kapalı. Muhasebe fişi oluşturulamaz.',
        };
      }

      const context: FirmaDonemContext = {
        firma_id: selectedFirma.id,
        donem_id: selectedDonem.id,
      };
      const generator = new JournalEntryGenerator(context);
      const entry = await generator.generateTransferEntry({
        id: params.belge_no,
        transfer_no: params.belge_no,
        transfer_date: params.tarih.toISOString().split('T')[0],
        from_store_id: '1',
        to_store_id: '2',
        total_cost: params.tutar,
      });

      const saved = await saveJournalEntry(entry, 'transfer');
      if (!saved) {
        return { success: false, error: 'Transfer yevmiye fişi GL\'ye yazılamadı', journalEntry: entry };
      }

      return {
        success: true,
        journalEntry: entry,
      };
    } catch (error: any) {
      logger.error('[AutoJournal] Error creating transfer journal:', error);
      return {
        success: false,
        error: error.message || 'Bilinmeyen hata',
      };
    }
  }, [selectedFirm, selectedPeriod, saveJournalEntry]);

  /**
   * Genel amaçlı muhasebe fişi oluştur
   */
  const createCustomJournal = useCallback(async (
    entry: JournalEntry
  ): Promise<AutoJournalResult> => {
    try {
      // Firma/Dönem kontrolü
      if (!selectedFirma || !selectedDonem) {
        return {
          success: false,
          error: 'Firma ve dönem seçilmeli',
        };
      }

      // Dönem açık mı?
      if (!isPeriodOpen()) {
        return {
          success: false,
          error: 'Dönem kapalı. Muhasebe fişi oluşturulamaz.',
        };
      }

      // Backend'e kaydet
      const saved = await saveJournalEntry(entry);

      if (saved) {
        return {
          success: true,
          journalEntry: entry,
        };
      } else {
        return {
          success: false,
          error: 'Muhasebe fişi kaydedilemedi',
        };
      }
    } catch (error: any) {
      logger.error('[AutoJournal] Error creating custom journal:', error);
      return {
        success: false,
        error: error.message || 'Bilinmeyen hata',
      };
    }
  }, [selectedFirm, selectedPeriod, saveJournalEntry]);

  return {
    // Status
    isReady: !!selectedFirm && !!selectedPeriod && isPeriodOpen(),
    firma: selectedFirma,
    donem: selectedDonem,

    // Methods
    createSalesJournal,
    createPurchaseJournal,
    createReceiptJournal,
    createPaymentJournal,
    createTransferJournal,
    createCustomJournal,
  };
};

/**
 * Helper - Sonuç mesajını formatla
 */
export const formatJournalResult = (result: AutoJournalResult): string => {
  if (result.success && result.journalEntry) {
    return `✅ Muhasebe fişi oluşturuldu: ${result.journalEntry.fis_no}`;
  }
  return `❌ ${result.error || 'Muhasebe fişi oluşturulamadı'}`;
};
