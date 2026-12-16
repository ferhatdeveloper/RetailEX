/**
 * ExRetailOS - Kasa İşlem Modal
 * CH Tahsilat, CH Ödeme, Kasa Giriş, Kasa Çıkış formları
 * Flat design matching 'Ödeme Al' style
 */

import { useState, useEffect, useMemo, useRef } from 'react';
import { X, Calendar, Search, Save, Wallet, FileText } from 'lucide-react';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { useLanguage } from '../../../contexts/LanguageContext';
import { toast } from 'sonner';
import {
  createKasaIslemi,
  updateKasaIslemi,
  fetchKasalar,
  cashLineExistsForFicheNo,
  postedCashAmountForFicheNo,
  isKasaInvoiceIslemTipi,
  postedCashTypeForInvoiceIslem,
  invoiceCashDescriptionPrefix,
  type Kasa,
  type KasaIslemi,
  type KasaIslemTipi,
  type KasaInvoiceIslemTipi,
} from '../../../services/api/kasa';
import { KasaFaturaSecModal } from './KasaFaturaSecModal';
import { fetchBankalar, type Banka } from '../../../services/api/banka';
import { fetchCurrentAccounts } from '../../../services/api/currentAccounts';
import { supplierAPI } from '../../../services/api/suppliers';
import { partnerAPI } from '../../../services/api/partiesPartners';
import { ENABLE_BUSINESS_PARTNER } from '../../../config/featureFlags';
import { cashPaymentListBalanceForDisplay } from '../../../utils/cashPaymentListBalance';
import { resolveCashFxHatwanQuote } from '../../../services/marketRatesService';
import type { Invoice, PartyPartner } from '../../../core/types/models';
import { formatNumber, parseNumber } from '../../../utils/formatNumber';
import { formatCurrency, formatMoneyWithCode, getGlobalCurrency } from '../../../utils/currency';
import { getCariBalanceDirection } from '../../../utils/cariAccountStatement';
import { resolveCashLineActorWrite } from '../../../utils/cashLineActor';
import { boundReturnCashAmount, invoiceRecordToCashInput } from '../../../utils/invoiceCashRegisterPosting';
import {
  convertCashAmountToLedger,
  documentToLedgerFromInverse,
  invertDocumentToLedgerRate,
} from '../../../utils/cashLineFx';
import { useAutoJournal } from '../../../hooks/useAutoJournal';

interface KasaIslemModalProps {
  kasa: Kasa;
  islemTipi: KasaIslemTipi;
  onClose: () => void;
  onSuccess: () => void;
  /** Düzenleme modu: dolu ise form mevcut işlem değerleriyle açılır ve kayıt updateKasaIslemi ile yapılır. */
  editingIslem?: KasaIslemi | null;
  initialCari?: CariHesap | null;
  initialDescription?: string;
}

interface CariHesap {
  id: string;
  kod: string;
  unvan: string;
  bakiye?: number;
  cardType?: 'customer' | 'supplier';
  ledgerBalance?: number;
}

export function KasaIslemModal({
  kasa,
  islemTipi,
  onClose,
  onSuccess,
  editingIslem,
  initialCari,
  initialDescription,
}: KasaIslemModalProps) {
  const { selectedFirma, selectedDonem } = useFirmaDonem();
  // Dönem tarih sınırları — `baslangic_tarihi` / `bitis_tarihi` Period tipinde ISO (YYYY-MM-DD).
  const periodBegDate = useMemo(() => {
    const raw = (selectedDonem as any)?.baslangic_tarihi || (selectedDonem as any)?.start_date;
    return raw ? String(raw).slice(0, 10) : '';
  }, [selectedDonem]);
  const periodEndDate = useMemo(() => {
    const raw = (selectedDonem as any)?.bitis_tarihi || (selectedDonem as any)?.end_date;
    return raw ? String(raw).slice(0, 10) : '';
  }, [selectedDonem]);
  const { t, tm } = useLanguage();
  const { createReceiptJournal, createPaymentJournal } = useAutoJournal();

  const ledgerCurrency = (
    selectedFirma?.ana_para_birimi ||
    getGlobalCurrency() ||
    'IQD'
  )
    .trim()
    .toUpperCase();

  const isVirman = islemTipi === 'VIRMAN';
  // Kaynak kasa para birimi (yoksa defter, o da yoksa IQD).
  const virmanCurrency = (
    String(kasa.id_doviz_kodu || ledgerCurrency || 'IQD').trim().toUpperCase() || 'IQD'
  );

  const renderCariBalance = (cari: Pick<CariHesap, 'cardType' | 'ledgerBalance' | 'bakiye'>) => {
    const raw = cari.ledgerBalance ?? cari.bakiye ?? 0;
    const { side, sideLabel, hint } = getCariBalanceDirection(cari.cardType, raw, tm);
    const colorClass = side === 'B' ? 'text-red-600' : side === 'A' ? 'text-orange-600' : 'text-gray-500';
    const badgeClass = side === 'B' ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-700';
    return (
      <div className="text-right flex-shrink-0">
        <div className="flex items-center gap-1.5 justify-end flex-wrap">
          <span className={`text-sm font-black ${colorClass}`}>
            {formatCurrency(Math.abs(raw))}
          </span>
          {sideLabel ? (
            <span className={`text-[8px] px-1.5 py-0.5 rounded font-black whitespace-nowrap ${badgeClass}`} title={hint}>
              {sideLabel}
            </span>
          ) : null}
        </div>
        <div className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">{tm('crmBalance')}</div>
      </div>
    );
  };

  const isEdit = !!editingIslem?.id;

  // State
  const [loading, setLoading] = useState(false);

  // Form state — düzenleme modunda mevcut işlemi prefill et
  const [formData, setFormData] = useState<Partial<KasaIslemi>>(() => {
    if (editingIslem) {
      return {
        ...editingIslem,
        firma_id: selectedFirma?.id || editingIslem.firma_id || '',
        donem_id: selectedDonem?.id || editingIslem.donem_id || '',
        kasa_id: editingIslem.kasa_id || kasa.id,
        islem_tipi: editingIslem.islem_tipi || islemTipi,
        islem_tarihi: (editingIslem.islem_tarihi || new Date().toISOString()).slice(0, 10),
        doviz_kodu: islemTipi === 'VIRMAN'
          ? (String(kasa.id_doviz_kodu || ledgerCurrency || 'IQD').trim().toUpperCase() || 'IQD')
          : (editingIslem.doviz_kodu || kasa.id_doviz_kodu || ledgerCurrency),
        tutar: Number(editingIslem.tutar || 0),
      };
    }
    return {
      firma_id: selectedFirma?.id || '',
      donem_id: selectedDonem?.id || '',
      kasa_id: kasa.id,
      islem_tarihi: new Date().toISOString().split('T')[0],
      islem_saati: new Date().toTimeString().slice(0, 5),
      duzenlenme_tarihi: new Date().toISOString().split('T')[0],
      islem_tipi: islemTipi,
      doviz_kodu: islemTipi === 'VIRMAN'
        ? (String(kasa.id_doviz_kodu || ledgerCurrency || 'IQD').trim().toUpperCase() || 'IQD')
        : (kasa.id_doviz_kodu || ledgerCurrency),
      tutar: 0,
      dovizli_tutar: 0,
      tax_rate: 0,
      withholding_tax_rate: 0,
      cari_hesap_id: initialCari?.id,
      cari_hesap_kodu: initialCari?.kod,
      cari_hesap_unvani: initialCari?.unvan,
      islem_aciklamasi: initialDescription || '',
    };
  });

  // Bugünün tarihi (YYYY-MM-DD). Dönem kontrolü ve audit için referans.
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  /** İşlem tarihi bugünden önce mi? Audit (`is_back_dated`) ve checkbox görünürlüğü. */
  const isOperationDateBackDated = useMemo(() => {
    const d = String(formData.islem_tarihi || '').slice(0, 10);
    return !!d && d < todayIso;
  }, [formData.islem_tarihi, todayIso]);
  /** Geçmiş tarihe işlem onayı — düzenleme modunda her zaman etkin (eski veri). */
  const [backDatedConfirmed, setBackDatedConfirmed] = useState(false);
  // Düzenleme modunda ve tarih back-dated ise varsayılan onaylı (zaten var olan geçmiş kayıt).
  useEffect(() => {
    if (isEdit && isOperationDateBackDated) setBackDatedConfirmed(true);
  }, [isEdit, isOperationDateBackDated]);
  // Tarih bugüne/ileriye alındığında onayı sıfırla (yanlışlıkla kalmasın).
  useEffect(() => {
    if (!isOperationDateBackDated) setBackDatedConfirmed(false);
  }, [isOperationDateBackDated]);

  // Amount Formatting Logic
  const [displayAmount, setDisplayAmount] = useState('');
  /**
   * Hatwan gösterim kuru: 1 quote = ? pivot (örn. 1 USD = 1677,5 IQD).
   * documentToLedger yönü kasa↔cari çiftine göre ayrı hesaplanır.
   */
  const [displayHatwanRate, setDisplayHatwanRate] = useState('');
  const [fxQuoteCode, setFxQuoteCode] = useState('USD');
  const [fxPivotCode, setFxPivotCode] = useState('IQD');
  const fxRateUserTouchedRef = useRef(false);
  /** Belge (kasa) → ledger (ana para) kuru — cash_lines.exchange_rate */
  const [docToLedgerRate, setDocToLedgerRate] = useState(1);

  const cashCurrency = String(formData.doviz_kodu || ledgerCurrency).trim().toUpperCase();
  const isCrossCurrencyCari =
    (islemTipi === 'CH_TAHSILAT' || islemTipi === 'CH_ODEME') &&
    !!cashCurrency &&
    !!ledgerCurrency &&
    cashCurrency !== ledgerCurrency;
  /** Kasa giriş/çıkış/gider pusulası: kasa ≠ ana para → tahsilatla aynı zorunlu kur. */
  const isCrossCurrencyCashBook =
    (islemTipi === 'KASA_CIKIS' || islemTipi === 'KASA_GIRIS' || islemTipi === 'GIDER_PUSULASI') &&
    !!cashCurrency &&
    !!ledgerCurrency &&
    cashCurrency !== ledgerCurrency;

  const cashAmountNum = Math.abs(parseNumber(displayAmount) || Number(formData.tutar) || 0);

  // Sync display amount when formData.tutar changes (initial load or external change)
  useEffect(() => {
    if (formData.tutar !== undefined && formData.tutar !== parseNumber(displayAmount)) {
      // Only update if significantly different to avoid cursor jumping if we were to format on type
      // For initial load:
      if (displayAmount === '') {
        setDisplayAmount(formData.tutar === 0 ? '' : formatNumber(formData.tutar));
      }
    }
  }, [formData.tutar]);

  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    // Allow digits, dots, commas
    if (/^[0-9.,]*$/.test(val)) {
      setDisplayAmount(val);
      const parsed = parseNumber(val);
      setFormData(prev => ({ ...prev, tutar: parsed }));
    }
  };

  const handleAmountBlur = () => {
    if (formData.tutar) {
      setDisplayAmount(formatNumber(formData.tutar));
    }
  };

  const handleAmountFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    e.target.select();
  };

  const [cariHesaplar, setCariHesaplar] = useState<CariHesap[]>([]);
  /** Peşinat + tamamlanan hizmet tahsilatı. Deftere yazılmaz; yalnız gösterim ofseti. */
  const [paymentOffsetById, setPaymentOffsetById] = useState<Record<string, number>>({});
  const [bankalar, setBankalar] = useState<Banka[]>([]);
  const [digerKasalar, setDigerKasalar] = useState<Kasa[]>([]);
  const [allKasalar, setAllKasalar] = useState<Kasa[]>([]);
  const [kasalarLoading, setKasalarLoading] = useState(false);

  const virmanTargetCurrency = useMemo(() => {
    if (!isVirman) return '';
    const tid = String(formData.target_register_id || '').trim();
    if (!tid) return '';
    const tgt = digerKasalar.find((k) => k.id === tid);
    return String(tgt?.id_doviz_kodu || '').trim().toUpperCase();
  }, [isVirman, formData.target_register_id, digerKasalar]);

  const isCrossCurrencyVirman =
    isVirman &&
    !!virmanCurrency &&
    !!virmanTargetCurrency &&
    virmanCurrency !== virmanTargetCurrency;

  const cariLedgerAmount = isCrossCurrencyCari || isCrossCurrencyCashBook
    ? convertCashAmountToLedger(cashAmountNum, docToLedgerRate)
    : cashAmountNum;
  const virmanTargetAmount = isCrossCurrencyVirman
    ? convertCashAmountToLedger(cashAmountNum, docToLedgerRate)
    : cashAmountNum;

  const needsFxRateUi = isCrossCurrencyCari || isCrossCurrencyVirman || isCrossCurrencyCashBook;
  const fxSourceCurrency = isCrossCurrencyVirman ? virmanCurrency : cashCurrency;
  const fxTargetCurrency = isCrossCurrencyVirman ? virmanTargetCurrency : ledgerCurrency;

  // Çapraz döviz (cari / virman / kasa defteri): Hatwan «1 USD = X IQD»
  useEffect(() => {
    const useFx = isCrossCurrencyCari || isCrossCurrencyVirman || isCrossCurrencyCashBook;
    const src = isCrossCurrencyVirman ? virmanCurrency : cashCurrency;
    const dst = isCrossCurrencyVirman ? virmanTargetCurrency : ledgerCurrency;
    if (!useFx || !src || !dst) {
      if (!isCrossCurrencyCari && !isCrossCurrencyVirman && !isCrossCurrencyCashBook) {
        setDocToLedgerRate(1);
        setDisplayHatwanRate('');
        fxRateUserTouchedRef.current = false;
      }
      return;
    }
    if (fxRateUserTouchedRef.current && isEdit) {
      return;
    }
    let cancelled = false;
    const asOf = String(formData.islem_tarihi || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    (async () => {
      try {
        const quote = await resolveCashFxHatwanQuote(src, dst, asOf, 'Satış');
        if (cancelled || fxRateUserTouchedRef.current) return;
        if (quote && quote.documentToLedger > 0 && quote.rateInPivot > 0) {
          setDocToLedgerRate(quote.documentToLedger);
          setFxQuoteCode(quote.quoteCode);
          setFxPivotCode(quote.pivotCode);
          setDisplayHatwanRate(formatNumber(quote.rateInPivot));
        }
      } catch {
        /* kur yoksa kullanıcı elle girer */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    isCrossCurrencyCari,
    isCrossCurrencyVirman,
    isCrossCurrencyCashBook,
    cashCurrency,
    ledgerCurrency,
    virmanCurrency,
    virmanTargetCurrency,
    formData.islem_tarihi,
    isEdit,
  ]);

  // Düzenleme: kayıtlı kuru yükle — gösterimi Hatwan (1 yabancı = X IQD) olarak geri çevir
  useEffect(() => {
    if (!isEdit || !editingIslem) return;
    const storedRate = Number(editingIslem.exchange_rate);
    if (Number.isFinite(storedRate) && storedRate > 0 && Math.abs(storedRate - 1) > 1e-9) {
      setDocToLedgerRate(storedRate);
      const cash = String(editingIslem.doviz_kodu || cashCurrency).trim().toUpperCase();
      const led = ledgerCurrency;
      if (cash === 'IQD' && led !== 'IQD') {
        setFxQuoteCode(led);
        setFxPivotCode('IQD');
        const inv = invertDocumentToLedgerRate(storedRate);
        setDisplayHatwanRate(inv != null ? formatNumber(inv) : '');
      } else if (led === 'IQD' && cash !== 'IQD') {
        setFxQuoteCode(cash);
        setFxPivotCode('IQD');
        setDisplayHatwanRate(formatNumber(storedRate));
      } else {
        const inv = invertDocumentToLedgerRate(storedRate);
        setDisplayHatwanRate(inv != null ? formatNumber(inv) : formatNumber(storedRate));
      }
      fxRateUserTouchedRef.current = true;
    }
  }, [isEdit, editingIslem?.id]);

  const handleHatwanRateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (!/^[0-9.,]*$/.test(val)) return;
    fxRateUserTouchedRef.current = true;
    setDisplayHatwanRate(val);
    const rateInPivot = parseNumber(val);
    if (!(rateInPivot > 0)) return;
    const src = fxSourceCurrency;
    const dst = fxTargetCurrency;
    // Hatwan: 1 quote = rateInPivot IQD. Kaynak IQD → hedef yabancı: böl; kaynak yabancı → hedef IQD: çarp.
    if (src === 'IQD' && dst !== 'IQD') {
      const docRate = documentToLedgerFromInverse(rateInPivot);
      if (docRate != null && docRate > 0) setDocToLedgerRate(docRate);
    } else if (dst === 'IQD' && src !== 'IQD') {
      setDocToLedgerRate(rateInPivot);
    } else {
      const docRate = documentToLedgerFromInverse(rateInPivot);
      if (docRate != null && docRate > 0) setDocToLedgerRate(docRate);
    }
  };

  const handleHatwanRateBlur = () => {
    const n = parseNumber(displayHatwanRate);
    if (n > 0) setDisplayHatwanRate(formatNumber(n));
  };

  const [showCariDropdown, setShowCariDropdown] = useState(false);
  const [cariSearch, setCariSearch] = useState(initialCari?.unvan || initialCari?.kod || '');
  const [selectedCariBakiye, setSelectedCariBakiye] = useState<number | null>(initialCari?.ledgerBalance ?? initialCari?.bakiye ?? null);
  const [selectedCariCardType, setSelectedCariCardType] = useState<CariHesap['cardType']>(initialCari?.cardType);

  // Ortak adına ödeme (CH_ODEME_PARTNER): firma ortak adına tedarikçiye ödeme yapıyor
  const [ortakAdina, setOrtakAdina] = useState(false);
  const [ortaklar, setOrtaklar] = useState<PartyPartner[]>([]);
  const isInvoiceCash = isKasaInvoiceIslemTipi(islemTipi);
  const isReturnInvoice = islemTipi === 'SATIS_IADE_FATURASI' || islemTipi === 'ALIS_IADE_FATURASI';
  const [showInvoicePicker, setShowInvoicePicker] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [returnCashCap, setReturnCashCap] = useState(0);
  const [returnCashBlock, setReturnCashBlock] = useState<'none' | 'already' | 'open'>('none');

  useEffect(() => {
    if (selectedFirma && (islemTipi === 'CH_TAHSILAT' || islemTipi === 'CH_ODEME' || islemTipi === 'VERILEN_SERBEST_MESLEK' || islemTipi === 'ALINAN_SERBEST_MESLEK' || islemTipi === 'MUSTAHSIL_MAKBUZU')) {
      loadCariHesaplar();
    }
    if (selectedFirma && (islemTipi === 'BANKA_YATIRILAN' || islemTipi === 'BANKADAN_CEKILEN')) {
      loadBankalar();
    }
    if (selectedFirma && islemTipi === 'VIRMAN') {
      loadDigerKasalar();
    }
    if (selectedFirma && (islemTipi === 'CH_TAHSILAT' || islemTipi === 'CH_ODEME' || islemTipi === 'KASA_GIRIS' || islemTipi === 'KASA_CIKIS')) {
      loadAllKasalar();
    }
    if (selectedFirma && islemTipi === 'CH_ODEME') {
      loadOrtaklar();
    }
  }, [selectedFirma, islemTipi]);

  const loadOrtaklar = async () => {
    try {
      const data = await partnerAPI.getActive();
      setOrtaklar(data);
    } catch (err) {
      console.warn('[KasaIslemModal] Ortaklar yüklenemedi:', err);
    }
  };

  const loadCariHesaplar = async () => {
    try {
      const [data, offsets] = await Promise.all([
        fetchCurrentAccounts(selectedFirma?.id || ''),
        supplierAPI.listCashPaymentBalanceOffsets(),
      ]);
      setPaymentOffsetById(offsets);
      setCariHesaplar(data.map((acc: any) => ({
        id: acc.id,
        kod: acc.kod,
        unvan: acc.unvan,
        bakiye: acc.bakiye,
        cardType: acc.cardType,
        ledgerBalance: acc.ledgerBalance ?? acc.bakiye,
      })));
    } catch (error) {
      console.error('[KasaIslemModal] Cari hesaplar yüklenemedi:', error);
    }
  };

  const displayBalanceOf = (cari: Pick<CariHesap, 'id' | 'cardType' | 'ledgerBalance' | 'bakiye'>) =>
    cashPaymentListBalanceForDisplay(
      cari.cardType,
      cari.ledgerBalance ?? cari.bakiye ?? 0,
      paymentOffsetById[cari.id] ?? 0,
    );

  const initialCariId = initialCari?.id;
  const initialCariLedger = initialCari?.ledgerBalance ?? initialCari?.bakiye;
  const initialCariType = initialCari?.cardType;
  useEffect(() => {
    const id = formData.cari_hesap_id;
    if (!id) return;
    const fromList = cariHesaplar.find((c) => c.id === id);
    const cardType = fromList?.cardType ?? (initialCariId === id ? initialCariType : undefined);
    const ledger = fromList
      ? (fromList.ledgerBalance ?? fromList.bakiye ?? 0)
      : (initialCariId === id ? (initialCariLedger ?? 0) : null);
    if (ledger == null) return;
    setSelectedCariBakiye(
      cashPaymentListBalanceForDisplay(cardType, ledger, paymentOffsetById[id] ?? 0),
    );
    if (fromList?.cardType) setSelectedCariCardType(fromList.cardType);
  }, [formData.cari_hesap_id, cariHesaplar, paymentOffsetById, initialCariId, initialCariLedger, initialCariType]);

  const loadBankalar = async () => {
    try {
      const data = await fetchBankalar({ aktif: true });
      setBankalar(data);
    } catch (error) {
      console.error('[KasaIslemModal] Bankalar yüklenemedi:', error);
    }
  };

  const loadDigerKasalar = async () => {
    try {
      const data = await fetchKasalar({ aktif: true, firm_nr: selectedFirma?.firm_nr });
      // Filter out current kasa
      setDigerKasalar(data.filter(k => k.id !== kasa.id));
    } catch (error) {
      console.error('[KasaIslemModal] Diğer kasalar yüklenemedi:', error);
    }
  };

  const loadAllKasalar = async () => {
    setKasalarLoading(true);
    try {
      const data = await fetchKasalar({ aktif: true, firm_nr: selectedFirma?.firm_nr });
      setAllKasalar(Array.isArray(data) ? data : []);
      // Seçili kasa listede yoksa ilk kasayı seç (InvoicePaymentInfoModal deseni)
      setFormData((prev) => {
        if (prev.kasa_id && data.some((k) => k.id === prev.kasa_id)) return prev;
        const first = data[0];
        if (!first) return prev;
        return {
          ...prev,
          kasa_id: first.id,
          doviz_kodu: first.id_doviz_kodu || prev.doviz_kodu || ledgerCurrency,
        };
      });
    } catch (error) {
      console.error('[KasaIslemModal] Kasalar yüklenemedi:', error);
      setAllKasalar([]);
    } finally {
      setKasalarLoading(false);
    }
  };

  const showKasaPicker =
    islemTipi === 'CH_TAHSILAT' ||
    islemTipi === 'CH_ODEME' ||
    islemTipi === 'KASA_GIRIS' ||
    islemTipi === 'KASA_CIKIS' ||
    isInvoiceCash;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1) Erken UI kontrolü — tarih dönem aralığı dışında mı?
    const dateInput = String(formData.islem_tarihi || '').slice(0, 10);
    if (dateInput) {
      if (periodBegDate && dateInput < periodBegDate) {
        toast.error(
          tm('cashModalDateRangeOutOfBounds')
            ?.replace('{date}', dateInput)
            ?.replace('{beg}', periodBegDate)
            ?.replace('{end}', periodEndDate || '—') ||
            `İşlem tarihi (${dateInput}) dönem başlangıcından (${periodBegDate}) önce olamaz.`,
        );
        return;
      }
      if (periodEndDate && dateInput > periodEndDate) {
        toast.error(
          tm('cashModalDateRangeOutOfBounds')
            ?.replace('{date}', dateInput)
            ?.replace('{beg}', periodBegDate || '—')
            ?.replace('{end}', periodEndDate) ||
            `İşlem tarihi (${dateInput}) dönem bitişinden (${periodEndDate}) sonra olamaz.`,
        );
        return;
      }
    }

    // 2) Geçmiş tarih onayı — checkbox zorunlu
    if (isOperationDateBackDated && !backDatedConfirmed) {
      toast.error(tm('cashModalBackDatedRequired') || 'Geçmiş tarihe işlem girişi için onay kutucuğu zorunlu.');
      return;
    }

    if (isReturnInvoice && !isEdit) {
      if (!selectedInvoice?.invoice_no) {
        toast.error(tm('pleaseSelectInvoice'));
        return;
      }
      if (returnCashBlock === 'already') {
        toast.error(tm('cashInvoiceAlreadyPosted'));
        return;
      }
      if (returnCashBlock === 'open' || !(returnCashCap > 0)) {
        toast.error(tm('cashReturnOpenAccountNoCash'));
        return;
      }
    } else if (!formData.tutar || formData.tutar <= 0) {
      toast.error(t['pleaseEnterAmount']);
      return;
    }

    if (isCrossCurrencyCari) {
      if (!(docToLedgerRate > 0) || !(cariLedgerAmount > 0)) {
        toast.error(tm('cashFxRateRequired') || 'Çapraz döviz tahsilatı için geçerli kur giriniz.');
        return;
      }
    }
    if (isCrossCurrencyCashBook) {
      if (!(docToLedgerRate > 0) || !(cariLedgerAmount > 0) || Math.abs(docToLedgerRate - 1) <= 1e-9) {
        toast.error(tm('cashFxRateRequired') || 'Çapraz döviz kasa işlemi için geçerli kur giriniz.');
        return;
      }
    }
    if (isCrossCurrencyVirman) {
      if (!(docToLedgerRate > 0) || !(virmanTargetAmount > 0)) {
        toast.error(tm('cashFxRateRequired') || 'Çapraz döviz virmanı için geçerli kur giriniz.');
        return;
      }
      if (!virmanTargetCurrency) {
        toast.error(String(t['pleaseSelectTargetKasa'] || 'Hedef kasa seçiniz.'));
        return;
      }
    }

    if ((islemTipi === 'CH_TAHSILAT' || islemTipi === 'CH_ODEME') && !formData.cari_hesap_id) {
      toast.error(t['pleaseSelectCurrentAccount']);
      return;
    }

    if (islemTipi === 'CH_ODEME' && ortakAdina && !formData.party_id) {
      toast.error(tm('accPartnerRequired'));
      return;
    }

    if (isInvoiceCash && !isEdit) {
      if (!selectedInvoice?.invoice_no) {
        toast.error(tm('pleaseSelectInvoice'));
        return;
      }
      if (!formData.cari_hesap_id) {
        toast.error(t['pleaseSelectCurrentAccount']);
        return;
      }
    }

    setLoading(true);
    try {
      console.log('[KasaIslemModal] Submitting formData:', formData, 'isEdit:', isEdit);
      if (!formData.kasa_id) {
        throw new Error(t['missingKasaId']);
      }
      // CH_ODEME_PARTNER: party_id ekle (veya kaldır)
      let submitTutar = Math.abs(parseNumber(displayAmount) || Number(formData.tutar) || 0);
      const invoiceFiche = String(selectedInvoice?.invoice_no || formData.islem_no || '').trim();
      let postedTip = islemTipi as string;
      if (isInvoiceCash && !isEdit) {
        if (await cashLineExistsForFicheNo(invoiceFiche)) {
          throw new Error(tm('cashInvoiceAlreadyPosted'));
        }
        postedTip = postedCashTypeForInvoiceIslem(islemTipi as KasaInvoiceIslemTipi);
        if (isReturnInvoice) {
          const posted = await postedCashAmountForFicheNo(invoiceFiche);
          const bound = boundReturnCashAmount(invoiceRecordToCashInput(selectedInvoice || {}, posted));
          if (bound.blocked === 'already' || posted > 0.004) {
            throw new Error(tm('cashInvoiceAlreadyPosted'));
          }
          if (!(bound.amount > 0)) {
            throw new Error(tm('cashReturnOpenAccountNoCash'));
          }
          submitTutar = bound.amount;
        }
      }
      const actor = resolveCashLineActorWrite({
        cashier: formData.cashier,
        createdByUserId: formData.created_by_user_id || formData.created_by || formData.user_id,
      });
      const needsStoredFx =
        isCrossCurrencyCari || isCrossCurrencyVirman || isCrossCurrencyCashBook;
      const fxRate = needsStoredFx ? docToLedgerRate : 1;
      const cariTutar = isCrossCurrencyCari || isCrossCurrencyCashBook
        ? convertCashAmountToLedger(submitTutar, fxRate)
        : submitTutar;
      const virmanHedefTutar = isCrossCurrencyVirman
        ? convertCashAmountToLedger(submitTutar, fxRate)
        : submitTutar;
      const submitFormData: KasaIslemi = {
        ...(formData as KasaIslemi),
        tutar: submitTutar,
        // Kasa = işlem dövizi tutarı; cari/defter = firma ana para (çaprazda farklı)
        dovizli_tutar: cariTutar,
        exchange_rate: fxRate,
        fx_rate_absent: false,
        // Virman: kaynak kasa birimi; çaprazda hedef tutar + kur (1 kaynak → N hedef)
        ...(islemTipi === 'VIRMAN'
          ? {
              doviz_kodu: virmanCurrency,
              dovizli_tutar: virmanHedefTutar,
              exchange_rate: fxRate,
              ...(virmanTargetCurrency ? { target_doviz_kodu: virmanTargetCurrency } : {}),
            }
          : {}),
        islem_tipi: postedTip,
        islem_no: invoiceFiche || formData.islem_no,
        party_id: islemTipi === 'CH_ODEME' && ortakAdina ? formData.party_id : undefined,
        ...(actor.cashier ? { cashier: actor.cashier } : {}),
        ...(actor.createdByUserId ? { created_by_user_id: actor.createdByUserId } : {}),
        // Geçmiş tarih audit bilgisi: UI onayı varsa true; aksi halde false (güvenlik).
        is_back_dated: isOperationDateBackDated && backDatedConfirmed,
      };
      if (isEdit && editingIslem?.id) {
        await updateKasaIslemi(editingIslem.id, submitFormData);
        toast.success(tm('operationUpdatedSuccessfully') || 'İşlem güncellendi');
      } else {
        const result = await createKasaIslemi(submitFormData);
        if (result == null) {
          throw new Error(tm('operationSaveFailed') || 'İşlem kaydedilemedi');
        }
        toast.success(t['operationSavedSuccessfully']);
        // Otomatik GL yevmiye (arka plan — kasa kaydını engellemez)
        void (async () => {
          try {
            const tip = String(postedTip || islemTipi || '');
            const belgeNo = String(result.islem_no || submitFormData.islem_no || result.id || '');
            const tutar = Math.abs(Number(result.tutar ?? submitTutar) || 0);
            const tarih = new Date(String(result.islem_tarihi || submitFormData.islem_tarihi || new Date()));
            const cariAd = String(
              (result as any).cari_hesap_adi ||
                (submitFormData as any).cari_hesap_adi ||
                formData.cari_hesap_id ||
                'Cari'
            );
            if (!(tutar > 0)) return;
            const aciklama = String(
              submitFormData.islem_aciklamasi ||
                (submitFormData as { aciklama?: string }).aciklama ||
                ''
            );
            if (tip.includes('TAHSILAT') || tip === 'CH_TAHSILAT') {
              const jr = await createReceiptJournal({
                belge_no: belgeNo,
                tarih,
                musteri_adi: cariAd,
                tutar,
                odeme_yontemi: 'NAKIT',
                aciklama: aciklama || `Tahsilat ${belgeNo}`,
              });
              if (!jr.success) console.warn('[KasaIslem] GL tahsilat fişi:', jr.error);
            } else if (tip.includes('ODEME') || tip === 'CH_ODEME') {
              const jr = await createPaymentJournal({
                belge_no: belgeNo,
                tarih,
                tedarikci_adi: cariAd,
                tutar,
                odeme_yontemi: 'NAKIT',
                aciklama: aciklama || `Ödeme ${belgeNo}`,
              });
              if (!jr.success) console.warn('[KasaIslem] GL ödeme fişi:', jr.error);
            }
          } catch (e) {
            console.warn('[KasaIslem] GL yevmiye arka plan:', e);
          }
        })();
      }
      onSuccess();
    } catch (error: any) {
      const msg = String(error?.message || '');
      const errCode = String((error as any)?.code || '');
      // 1) Dönem kapalı — assertPeriodOpen PERIOD_CLOSED (önce toast, sonra setError)
      if (errCode === 'PERIOD_CLOSED' || /PERIOD_CLOSED.*?kapal|Dönem.*?kapalı.*?Yeni hareket/i.test(msg)) {
        const periodMatch = msg.match(/Dönem\s+(\S+)\s+kapalı/);
        const period = periodMatch?.[1] || selectedDonem?.name || '';
        const friendly =
          tm('cashModalPeriodClosedError')?.replace('{period}', period) ||
          `Dönem ${period} kapalı. İşlem kaydedilemedi. Dönem açma ekranına gidin.`;
        toast.error(friendly, { duration: 8000 });
      } else if (errCode === 'PERIOD_BEFORE_START') {
        const m = msg.match(/(\d{4}-\d{2}-\d{2})/g);
        const friendly =
          tm('cashModalPeriodBeforeStartError')
            ?.replace('{date}', m?.[0] || '')
            ?.replace('{beg}', m?.[1] || '') ||
          'İşlem tarihi dönem başlangıcından önce. Dönem açma ekranından kontrol edin.';
        toast.error(friendly, { duration: 8000 });
      } else if (errCode === 'PERIOD_AFTER_END') {
        const m = msg.match(/(\d{4}-\d{2}-\d{2})/g);
        const friendly =
          tm('cashModalPeriodAfterEndError')
            ?.replace('{date}', m?.[0] || '')
            ?.replace('{end}', m?.[1] || '') ||
          'İşlem tarihi dönem bitişinden sonra. Dönem açma ekranından kontrol edin.';
        toast.error(friendly, { duration: 8000 });
      } else if (/duplicate|unique|fiche_no|23505/i.test(msg)) {
        toast.error(tm('cashInvoiceAlreadyPosted'));
      } else {
        toast.error(msg || t['operationSaveFailed']);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCariSelect = (cari: CariHesap) => {
    const display = displayBalanceOf(cari);
    setFormData({
      ...formData,
      cari_hesap_id: cari.id,
      cari_hesap_kodu: cari.kod,
      cari_hesap_unvani: cari.unvan,
    });
    setSelectedCariBakiye(display);
    setSelectedCariCardType(cari.cardType);
    setShowCariDropdown(false);
    setCariSearch(cari.unvan || cari.kod);
    // Tutar, düzeltilmiş bakiyeden türetilmez. Peşinat ve tamamlanan tahsilat
    // 10.000 / 20.000 olarak ödeme alanına yazılmaz.
  };

  const filteredCariHesaplar = cariHesaplar.filter(c => {
    const query = cariSearch.toLowerCase();
    const codeMatch = (c.kod || '').toLowerCase().includes(query);
    const nameMatch = (c.unvan || '').toLowerCase().includes(query);
    return codeMatch || nameMatch;
  });

  const applySelectedInvoice = async (inv: Invoice) => {
    const prefix = invoiceCashDescriptionPrefix(islemTipi as KasaInvoiceIslemTipi);
    const partnerId = String(inv.customer_id || inv.supplier_id || '').trim();
    const partnerName = String(inv.customer_name || inv.supplier_name || '').trim();
    const fiche = String(inv.invoice_no || '').trim();
    let amt = Math.abs(Number(inv.total_amount || 0));
    if (isReturnInvoice) {
      const posted = await postedCashAmountForFicheNo(fiche);
      const exists = posted > 0.004 || await cashLineExistsForFicheNo(fiche);
      const bound = boundReturnCashAmount(
        invoiceRecordToCashInput(inv, exists ? Math.max(posted, amt) : 0),
      );
      if (exists || bound.blocked === 'already') {
        setReturnCashBlock('already');
        setReturnCashCap(0);
        toast.error(tm('cashInvoiceAlreadyPosted'));
        setShowInvoicePicker(false);
        return;
      }
      if (bound.blocked === 'open' || !(bound.amount > 0)) {
        setReturnCashBlock('open');
        setReturnCashCap(0);
        toast.error(tm('cashReturnOpenAccountNoCash'));
        setShowInvoicePicker(false);
        return;
      }
      amt = bound.amount;
      setReturnCashBlock('none');
      setReturnCashCap(amt);
    }
    setSelectedInvoice(inv);
    setFormData((prev) => ({
      ...prev,
      tutar: amt,
      dovizli_tutar: amt,
      islem_no: fiche,
      kasa_id: prev.kasa_id || kasa.id,
      cari_hesap_id: partnerId || undefined,
      cari_hesap_unvani: partnerName || undefined,
      cari_hesap_kodu: undefined,
      islem_aciklamasi: `${prefix} — ${inv.invoice_no || ''}`.trim(),
    }));
    setDisplayAmount(amt ? formatNumber(amt) : '');
    setCariSearch(partnerName);
    setShowInvoicePicker(false);
  };

  const getModalTitle = () => {
    const titles: Record<string, string> = {
      'CH_TAHSILAT': t['chCollection'],
      'CH_ODEME': t['chPayment'],
      'KASA_GIRIS': t['cashIn'],
      'KASA_CIKIS': t['cashOut'],
      'BANKA_YATIRILAN': t['bankDeposit'],
      'BANKADAN_CEKILEN': t['bankWithdrawal'],
      'VIRMAN': t['cashTransfer'],
      'GIDER_PUSULASI': t['expenseVoucher'],
      'VERILEN_SERBEST_MESLEK': t['selfEmployedReceiptGiven'],
      'ALINAN_SERBEST_MESLEK': t['selfEmployedReceiptReceived'],
      'MUSTAHSIL_MAKBUZU': t['farmersReceipt'],
      'ACILIS_BORC': t['openingDebit'],
      'ACILIS_ALACAK': t['openingCredit'],
      'KUR_FARKI_BORC': t['exchangeDifferenceDebit'],
      'KUR_FARKI_ALACAK': t['exchangeDifferenceCredit'],
      'SATIS_FATURASI': tm('cashSalesInvoice'),
      'ALIS_FATURASI': tm('cashPurchaseInvoice'),
      'HIZMET_FATURASI': tm('cashServiceInvoice'),
      'SATIS_IADE_FATURASI': tm('salesReturnInvoice'),
      'ALIS_IADE_FATURASI': tm('purchaseReturnInvoice'),
    };
    return titles[islemTipi] || t['cashOperation'];
  };

  return (
    <>
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[70] p-4">
      <div className="bg-white dark:bg-gray-900 w-full max-w-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header - Flat Blue */}
        <div className="bg-gradient-to-r from-blue-600 to-blue-700 p-4 text-white flex items-center justify-between border-b dark:border-gray-700">
          <div className="flex items-center gap-3">
            <Wallet className="w-5 h-5" />
            <h3 className="text-lg font-semibold">
              {isEdit ? `${tm('edit') || 'Düzenle'}: ${getModalTitle()}` : getModalTitle()}
            </h3>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-white/10 rounded transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto max-h-[80vh]">
          {/* Virman: tarih, fiş no ve özel kod aynı üst satır */}
          {isVirman && (
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['dateLabel']}</label>
                <div className="relative">
                  <input
                    type="date"
                    value={formData.islem_tarihi}
                    min={periodBegDate || undefined}
                    max={periodEndDate || undefined}
                    onChange={(e) => setFormData({ ...formData, islem_tarihi: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm focus:ring-1 focus:ring-blue-500 outline-none"
                  />
                  <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                </div>
                {(periodBegDate || periodEndDate) ? (
                  <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 leading-snug">
                    {tm('cashModalDateRangeHint')
                      .replace('{beg}', periodBegDate || '—')
                      .replace('{end}', periodEndDate || '—')}
                  </p>
                ) : null}
                {isOperationDateBackDated ? (
                  <label className="mt-2 flex items-start gap-2 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 p-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={backDatedConfirmed}
                      onChange={(e) => setBackDatedConfirmed(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-amber-600"
                    />
                    <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 leading-snug">
                      {tm('cashModalBackDatedConfirm')}
                    </span>
                  </label>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['documentNo']}</label>
                <input
                  type="text"
                  value={formData.islem_no || ''}
                  onChange={(e) => setFormData({ ...formData, islem_no: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                  placeholder={t['placeholderDocumentNo']}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['specialCode']}</label>
                <input
                  type="text"
                  value={formData.ozel_kod || ''}
                  onChange={(e) => setFormData({ ...formData, ozel_kod: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                  placeholder={t['placeholderSpecialCode']}
                />
              </div>
            </div>
          )}

          {/* Main Info */}
          {!isVirman && (
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['cashRegister']}</label>
              {showKasaPicker ? (
                <div className="relative">
                  <select
                    aria-label={t['cashRegister']}
                    value={formData.kasa_id || ''}
                    disabled={kasalarLoading || allKasalar.length === 0}
                    onChange={(e) => {
                      const id = e.target.value;
                      const sel = allKasalar.find((k) => k.id === id);
                      setFormData((prev) => ({
                        ...prev,
                        kasa_id: id,
                        doviz_kodu: sel?.id_doviz_kodu || prev.doviz_kodu || ledgerCurrency,
                      }));
                    }}
                    className="w-full px-3 py-2 pr-9 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm focus:ring-1 focus:ring-blue-500 outline-none appearance-none disabled:bg-gray-100 disabled:cursor-not-allowed"
                  >
                    <option value="">
                      {kasalarLoading
                        ? (tm('loading') || '…')
                        : (tm('selectCashRegister') || 'Kasa seçin')}
                    </option>
                    {allKasalar.map((k) => (
                      <option key={k.id} value={k.id}>
                        {`${k.kasa_adi} — ${k.kasa_kodu}`}
                      </option>
                    ))}
                  </select>
                  <svg
                    aria-hidden
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                  >
                    <path
                      fillRule="evenodd"
                      d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
              ) : (
                <input readOnly value={`${kasa.kasa_kodu} - ${kasa.kasa_adi}`} className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm text-gray-500" />
              )}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['dateLabel']}</label>
              <div className="relative">
                <input
                  type="date"
                  value={formData.islem_tarihi}
                  min={periodBegDate || undefined}
                  max={periodEndDate || undefined}
                  onChange={(e) => setFormData({ ...formData, islem_tarihi: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm focus:ring-1 focus:ring-blue-500 outline-none"
                />
                <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
              {(periodBegDate || periodEndDate) ? (
                <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 leading-snug">
                  {tm('cashModalDateRangeHint')
                    .replace('{beg}', periodBegDate || '—')
                    .replace('{end}', periodEndDate || '—')}
                </p>
              ) : null}
              {isOperationDateBackDated ? (
                <label className="mt-2 flex items-start gap-2 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 p-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={backDatedConfirmed}
                    onChange={(e) => setBackDatedConfirmed(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-amber-600"
                  />
                  <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 leading-snug">
                    {tm('cashModalBackDatedConfirm')}
                  </span>
                </label>
              ) : null}
            </div>
          </div>
          )}

          {isInvoiceCash && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{tm('selectInvoiceForCash')}</label>
              <button
                type="button"
                onClick={() => setShowInvoicePicker(true)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 border rounded text-left ${
                  selectedInvoice
                    ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                    : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800'
                }`}
              >
                <FileText className="w-5 h-5 text-blue-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  {selectedInvoice ? (
                    <>
                      <div className="font-mono font-semibold text-blue-800 truncate">{selectedInvoice.invoice_no}</div>
                      <div className="text-xs text-gray-500 truncate">
                        {selectedInvoice.customer_name || selectedInvoice.supplier_name || ''}
                      </div>
                    </>
                  ) : (
                    <span className="text-sm text-gray-500">{tm('pleaseSelectInvoice')}</span>
                  )}
                </div>
              </button>
            </div>
          )}

          {/* Cari Selection (Conditional) */}
          {(islemTipi === 'CH_TAHSILAT' || islemTipi === 'CH_ODEME' || islemTipi === 'VERILEN_SERBEST_MESLEK' || islemTipi === 'ALINAN_SERBEST_MESLEK' || islemTipi === 'MUSTAHSIL_MAKBUZU') && (
            <div className="space-y-1.5 relative">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['currentAccountPersonel']}</label>
              {/* ... existing search input ... */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  value={formData.cari_hesap_id ? (formData.cari_hesap_unvani || '') : cariSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCariSearch(val);
                    setShowCariDropdown(true);
                    if (formData.cari_hesap_id) {
                      setFormData(prev => ({ ...prev, cari_hesap_id: undefined, cari_hesap_unvani: undefined, cari_hesap_kodu: undefined }));
                      setSelectedCariBakiye(null);
                      setSelectedCariCardType(undefined);
                    }
                  }}
                  onFocus={() => setShowCariDropdown(true)}
                  placeholder={t['searchCurrentAccountPlaceholder']}
                  className={`w-full pl-9 pr-10 py-2.5 bg-white dark:bg-gray-800 border ${formData.cari_hesap_id ? 'border-blue-500 ring-1 ring-blue-500 font-bold text-blue-700' : 'border-gray-300 dark:border-gray-700'} rounded text-sm outline-none transition-all`}
                />
                {/* ... existing clear button and dropdown ... */}
                {formData.cari_hesap_id && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormData(prev => ({ ...prev, cari_hesap_id: undefined, cari_hesap_unvani: undefined, cari_hesap_kodu: undefined }));
                      setSelectedCariBakiye(null);
                      setSelectedCariCardType(undefined);
                      setCariSearch('');
                      setShowCariDropdown(true);
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded text-gray-400 hover:text-red-500"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {showCariDropdown && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-gray-800 border dark:border-gray-700 shadow-xl z-10 max-h-48 overflow-auto rounded">
                  {filteredCariHesaplar.map(cari => (
                    <button key={cari.id} type="button" onClick={() => handleCariSelect(cari)} className="w-full px-4 py-2.5 text-left text-sm hover:bg-blue-50 dark:hover:bg-blue-900/30 border-b last:border-0 dark:border-gray-700 flex justify-between items-center group">
                      <div className="flex-1 min-w-0 pr-4">
                        <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400 font-bold uppercase tracking-tighter opacity-70">
                          ID: {cari.kod}
                        </div>
                        <div className="font-bold text-gray-800 dark:text-gray-200 truncate">
                          {cari.unvan || <span className="text-red-400 font-normal">{tm('accTitleNotSet')}</span>}
                        </div>
                      </div>
                      {renderCariBalance({
                        cardType: cari.cardType,
                        ledgerBalance: displayBalanceOf(cari),
                        bakiye: displayBalanceOf(cari),
                      })}
                    </button>
                  ))}
                  {filteredCariHesaplar.length === 0 && <div className="p-4 text-center text-gray-400 text-sm">{tm('accCariNotFound')}</div>}
                </div>
              )}
              {selectedCariBakiye !== null && formData.cari_hesap_id && (
                <div className="mt-2 p-3 bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 rounded-lg flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className={`w-2 h-2 rounded-full shrink-0 ${
                      getCariBalanceDirection(selectedCariCardType, selectedCariBakiye, tm).side === 'B'
                        ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.4)]'
                        : getCariBalanceDirection(selectedCariCardType, selectedCariBakiye, tm).side === 'A'
                          ? 'bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.4)]'
                          : 'bg-gray-400'
                    }`} />
                    <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t['currentBalance']}</span>
                  </div>
                  {renderCariBalance({
                    cardType: selectedCariCardType,
                    ledgerBalance: selectedCariBakiye,
                    bakiye: selectedCariBakiye,
                  })}
                </div>
              )}
            </div>
          )}

          {/* Ortak adına ödeme — feature flag kapalıysa gizle */}
          {ENABLE_BUSINESS_PARTNER && islemTipi === 'CH_ODEME' && (
            <div className="space-y-2 p-3 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20">
              <label className="flex items-center gap-2 text-sm font-bold text-amber-800 dark:text-amber-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ortakAdina}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setOrtakAdina(on);
                    if (!on) {
                      setFormData(prev => ({ ...prev, party_id: undefined, party_code: undefined, party_name: undefined }));
                    }
                  }}
                  className="w-4 h-4 accent-amber-600"
                />
                <span>{tm('accPartnerPayment')}</span>
              </label>
              {ortakAdina && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-amber-700 dark:text-amber-300">{tm('accPartner')}</label>
                  <select
                    value={formData.party_id || ''}
                    onChange={(e) => {
                      const sel = ortaklar.find(o => o.id === e.target.value);
                      setFormData(prev => ({
                        ...prev,
                        party_id: e.target.value || undefined,
                        party_code: sel?.code,
                        party_name: sel?.name,
                      }));
                    }}
                    className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-amber-300 dark:border-amber-700 rounded text-sm focus:ring-1 focus:ring-amber-500 outline-none"
                  >
                    <option value="">{tm('accSelectPartner')}</option>
                    {ortaklar.map(o => (
                      <option key={o.id} value={o.id}>
                        {o.code} - {o.name} (%{o.share_pct})
                      </option>
                    ))}
                  </select>
                  {ortaklar.length === 0 && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {tm('accNoActivePartners')}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Virman: kaynak ve hedef kasa karşılıklı, eşit kolon */}
          {isVirman && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['cashRegister']}</label>
                <input readOnly value={`${kasa.kasa_kodu} - ${kasa.kasa_adi}`} className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm text-gray-500" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['targetKasa']}</label>
                <select
                  value={formData.target_register_id || ''}
                  onChange={(e) => {
                    fxRateUserTouchedRef.current = false;
                    setFormData((prev) => ({ ...prev, target_register_id: e.target.value }));
                  }}
                  className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm focus:ring-1 focus:ring-blue-500 outline-none"
                >
                  <option value="">
                    {typeof t['select'] === 'string' ? `${t['select']}...` : 'Seçin...'}
                  </option>
                  {digerKasalar.map(k => (
                    <option key={k.id} value={k.id}>
                      {k.kasa_kodu} - {k.kasa_adi} ({formatMoneyWithCode(k.bakiye || 0, k.id_doviz_kodu || ledgerCurrency)})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Bank Selection */}
          {(islemTipi === 'BANKA_YATIRILAN' || islemTipi === 'BANKADAN_CEKILEN') && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['bankAccount']}</label>
              <select
                value={formData.bank_id || ''}
                onChange={(e) => setFormData(prev => ({ ...prev, bank_id: e.target.value }))}
                className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm focus:ring-1 focus:ring-blue-500 outline-none"
              >
                <option value="">
                  {typeof t['select'] === 'string' ? `${t['select']}...` : 'Seçin...'}
                </option>
                {bankalar.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.banka_kodu} - {b.banka_adi} / {b.sube_adi} ({b.hesap_no}) - {formatMoneyWithCode(b.bakiye || 0, b.id_doviz_kodu || ledgerCurrency)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Expense Card Selection */}
          {islemTipi === 'GIDER_PUSULASI' && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['expenseCodeDescription']}</label>
              <input
                type="text"
                value={formData.expense_card_id || ''} // Using expense_card_id field for text code for now if no lookup
                onChange={(e) => setFormData(prev => ({ ...prev, expense_card_id: e.target.value }))}
                className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono uppercase"
                placeholder={t['expenseCodePlaceholder']}
              />
            </div>
          )}

          {/* Tax Information for SMM / Mustahsil */}
          {(islemTipi === 'VERILEN_SERBEST_MESLEK' || islemTipi === 'ALINAN_SERBEST_MESLEK' || islemTipi === 'MUSTAHSIL_MAKBUZU') && (
            <div className="grid grid-cols-2 gap-4 pt-2 border-t dark:border-gray-700">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['withholdingTaxRate']}</label>
                <input
                  type="number"
                  value={formData.withholding_tax_rate || 0}
                  onChange={(e) => setFormData(prev => ({ ...prev, withholding_tax_rate: parseFloat(e.target.value) }))}
                  className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500"
                  placeholder="20"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['taxRateLabel']}</label>
                <input
                  type="number"
                  value={formData.tax_rate || 0}
                  onChange={(e) => setFormData(prev => ({ ...prev, tax_rate: parseFloat(e.target.value) }))}
                  className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500"
                  placeholder="18" // or 20
                />
              </div>
            </div>
          )}

          {/* Amounts — virmanda döviz seçici yok; birim etiket olarak kalır */}
          {isVirman ? (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['operationAmount']} ({virmanCurrency})</label>
              <input
                type="text"
                inputMode="decimal"
                value={displayAmount}
                onChange={handleAmountChange}
                onBlur={handleAmountBlur}
                onFocus={handleAmountFocus}
                className="w-full px-4 py-3 bg-blue-50 dark:bg-blue-900/10 border-2 border-blue-200 dark:border-blue-800 text-xl font-bold text-blue-700 dark:text-blue-300 outline-none rounded focus:border-blue-500"
                placeholder="0,00"
                autoFocus
              />
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-4 pt-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['operationAmount']} ({formData.doviz_kodu})</label>
              <input
                type="text"
                inputMode="decimal"
                value={displayAmount}
                onChange={isReturnInvoice ? undefined : handleAmountChange}
                onBlur={isReturnInvoice ? undefined : handleAmountBlur}
                onFocus={isReturnInvoice ? undefined : handleAmountFocus}
                readOnly={isReturnInvoice}
                className={`w-full px-4 py-3 border-2 text-xl font-bold outline-none rounded ${
                  isReturnInvoice
                    ? 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                    : 'bg-blue-50 dark:bg-blue-900/10 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 focus:border-blue-500'
                }`}
                placeholder="0,00"
                autoFocus={!isReturnInvoice}
              />
              {isReturnInvoice ? (
                <p className="text-[11px] text-slate-500">{tm('cashReturnAmountLocked')}</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['currency']}</label>
              <select
                value={formData.doviz_kodu}
                onChange={(e) => {
                  fxRateUserTouchedRef.current = false;
                  setFormData({ ...formData, doviz_kodu: e.target.value });
                }}
                className="w-full px-3 py-3 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm focus:ring-1 focus:ring-blue-500 outline-none"
              >
                <option value="IQD">IQD</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
          </div>
          )}

          {needsFxRateUi && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-900/20 p-4 space-y-3">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                {isCrossCurrencyVirman
                  ? tm('cashFxVirmanHint')
                      ?.replace('{source}', fxSourceCurrency)
                      ?.replace('{target}', fxTargetCurrency) ||
                    `Kaynak ${fxSourceCurrency} → hedef ${fxTargetCurrency}. Kur: Kur & Altın (Hatwan) satış.`
                  : isCrossCurrencyCashBook
                    ? (tm('expenseFxRegisterToBaseHint') || '{register} → {base} kur zorunlu')
                        .replace('{register}', cashCurrency)
                        .replace('{base}', ledgerCurrency)
                    : tm('cashFxCrossHint')
                        ?.replace('{cash}', cashCurrency)
                        ?.replace('{ledger}', ledgerCurrency) ||
                      `Kasa ${cashCurrency} — cari bakiye ${ledgerCurrency} cinsinden düşülecek.`}
              </p>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {tm('cashFxRateLabel')
                      ?.replace('{quote}', fxQuoteCode)
                      ?.replace('{pivot}', fxPivotCode) ||
                      `1 ${fxQuoteCode} = ? ${fxPivotCode}`}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={displayHatwanRate}
                    onChange={handleHatwanRateChange}
                    onBlur={handleHatwanRateBlur}
                    className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-amber-300 dark:border-amber-700 rounded text-sm font-semibold outline-none focus:ring-1 focus:ring-amber-500"
                    placeholder="1677,5"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {isCrossCurrencyVirman
                      ? tm('cashFxVirmanAmount')?.replace('{target}', fxTargetCurrency) ||
                        `Hedef kasaya geçecek (${fxTargetCurrency})`
                      : isCrossCurrencyCashBook
                        ? (tm('expenseFxBaseAmount') || `Ana para karşılığı (${ledgerCurrency})`)
                            .replace('{base}', ledgerCurrency)
                        : tm('cashFxCariAmount')?.replace('{ledger}', ledgerCurrency) ||
                          `Cari düşülecek (${ledgerCurrency})`}
                  </label>
                  <div className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-amber-300 dark:border-amber-700 rounded text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {formatMoneyWithCode(
                      isCrossCurrencyVirman ? virmanTargetAmount || 0 : cariLedgerAmount || 0,
                      isCrossCurrencyVirman ? fxTargetCurrency : ledgerCurrency,
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {!isVirman && (
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['documentNo']}</label>
              <input
                type="text"
                value={formData.islem_no || ''}
                readOnly={isReturnInvoice}
                onChange={(e) => setFormData({ ...formData, islem_no: e.target.value.toUpperCase() })}
                className={`w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono ${
                  isReturnInvoice ? 'bg-gray-50 dark:bg-gray-800 text-gray-600' : 'bg-white dark:bg-gray-800'
                }`}
                placeholder={t['placeholderDocumentNo']}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['specialCode']}</label>
              <input
                type="text"
                value={formData.ozel_kod || ''}
                onChange={(e) => setFormData({ ...formData, ozel_kod: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                placeholder={t['placeholderSpecialCode']}
              />
            </div>
          </div>
          )}

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">{t['description']}</label>
            <textarea
              value={formData.islem_aciklamasi || ''}
              onChange={(e) => setFormData({ ...formData, islem_aciklamasi: e.target.value })}
              className="w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500"
              rows={2}
              placeholder={t['placeholderDescription']}
            />
          </div>

          {/* Footer */}
          <div className="flex gap-3 pt-4 border-t dark:border-gray-700">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-3 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 font-bold rounded hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
            >
              {t['giveUp']}
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[2] px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded transition-colors flex items-center justify-center gap-2"
            >
              {loading ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
              {loading ? t['saving'] : t['saveOperation']}
            </button>
          </div>
        </form>
      </div>
    </div>
    {showInvoicePicker && isInvoiceCash && (
      <KasaFaturaSecModal
        islemTipi={islemTipi as KasaInvoiceIslemTipi}
        onSelect={applySelectedInvoice}
        onClose={() => setShowInvoicePicker(false)}
      />
    )}
    </>
  );
}

function RefreshCw({ className }: { className: string }) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M3 21v-5h5" /></svg>
  );
}
