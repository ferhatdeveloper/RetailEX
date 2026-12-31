
/**
 * AppointmentPOS — Randevu + Kasa birleşik sayfası
 *
 * Sol  : Hizmet / Paket seçim grid'i
 * Sağ  : Sepet (staff) + üst çubukta tarih/saat/cihaz/durum; altta not + Ödeme
 *
 * Akışlar:
 *   [Randevu Oluştur] → yalnızca sepette en az bir hizmet varken randevu kaydı
 *   [Ödeme Tamamla]   → hizmet/ürün varsa randevu + satış; yalnızca paket ise beauty satışı (+ ürün stok düşümü)
 */
import React, { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
    ArrowLeft, Plus, Minus, X, Search, User, UserPlus, UserRound, Users, Banknote,
    CalendarDays, Clock, Cpu, Activity, AlertTriangle, CheckCircle2, Scissors, Package,
    Sparkles, Receipt, ChevronDown, ChevronUp, MoreHorizontal, ShoppingBag, RefreshCw,
    PanelLeft, Repeat, Percent, CheckCircle, Wallet, CreditCard,
    Printer, ShoppingCart,
} from 'lucide-react';
import { useBeautyStore } from '../store/useBeautyStore';
import { AppointmentStatus, appointmentStatusMatches } from '../../../types/beauty';
import { beautyCategoryChipLabel, beautyServiceCategoryPathLabel, beautyServiceMainKey, beautyServiceSubKey } from '../beautyServiceCategoryUtils';
import { useBeautyCategoryCatalog } from '../useBeautyCategoryCatalog';
import type { BeautyAppointment, BeautyAppointmentClinicalData, BeautyCustomer } from '../../../types/beauty';
import { beautyService } from '../../../services/beautyService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useResponsive } from '../../../hooks/useResponsive';
import { logger } from '../../../services/loggingService';
import { POSPaymentModal, type POSPaymentModalDraftContext } from '../../pos/POSPaymentModal';
import { resolvePosCheckoutSettlement } from '../../../utils/saleCollectedAmounts';
import {
    appointmentStatusAfterPosPayment,
    beautyVisitAppointmentIdsForStatus,
} from '../../../utils/beautyPosCheckoutStatus';
import { resolveBeautyCheckoutLinkedAppointmentId } from '../../../utils/beautyPaidVisitClose';
import { beautyBookedLineDurationMin } from '../../../utils/beautyScheduleGrid';
import { Receipt80mm } from '../../pos/Receipt80mm';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { useProductStore } from '../../../store/useProductStore';
import type { Product } from '../../../core/types';
import type { Sale, SaleItem } from '../../../core/types/models';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { currentLoginCashierName, currentLoginUserId, resolveWriteCashierName } from '../../../utils/loginCashierName';
import { salesAPI } from '../../../services/api/sales';
// POSPaymentModal'dan gelen "peşinatlı ödemede sadece avans kaydet" callback'i
// için `recordAdvance` (avans + cari bakiye + kasa hareketi + stok rezervasyonu).
// Fatura oluşturmaz; müşteri sonraki gelişinde kalan ödemeyi yapar.
import { getOpenAdvances, recordAdvance } from '../../../services/avansService';
import { fetchKasalar } from '../../../services/api/kasa';
// 07.10.2026 — `createAppointmentDeposit` import'u kaldırıldı.
// Artık BEAUTY-PESINAT-* sales fişi kesilmiyor (çift fiş düzeltmesi). Cari
// tarafı yalnızca `recordAdvance` ile yazılır; hizmet verildiğinde
// `beautyService.createSale` TEK beauty_sales fişi (BEA-2026-...) keser.
// import { appointmentPaymentService } from '../../../services/appointmentPaymentService';
// Rezervasyon tutarı para birimi (firma ana parabirimi) için uygulama varsayılanı.
import { getAppDefaultCurrency } from '../../../services/postgres';
import {
    findInsufficientStockHits,
    formatInsufficientStockMessage,
    isBlockNegativeStockSaleEnabled,
    isStockExemptFromSaleGuard,
} from '../../../utils/stockSaleGuard';
import { getPosNow, notifyPosSaleSuccess } from '../../../store/usePosDateOverrideStore';
import { phoneMatchesQuery } from '../../../shared/utils/validators';
import {
    buildRestaurantAdisyonHtml,
    printRestaurantHtmlNoPreview,
    type KitchenReceiptLocale,
} from '../../../utils/restaurantReceiptPrint';
import { getReceiptSettings, invalidateReceiptSettingsCache, type ReceiptSettings } from '../../../services/receiptSettingsService';
import { resolveProductNameForReceipt } from '../../../utils/receiptProductName';
import { toast } from 'sonner';
import { RetailExFlatModal } from '../../shared/RetailExFlatModal';
import { beautyAppointmentDateKey, formatLocalYmd } from '../../../utils/dateLocal';
import {
    appointmentEditorCatalog,
    beautyPosOpeningAppointments,
    beautyPosServiceFicheNo,
    openBeautyPosCart,
} from '../../../utils/beautyPosOpening';
import { beautyCancelTargets } from '../../../utils/beautyAppointmentCancel';
import {
    unpaidVisitAppointmentIdsToDelete,
    visitPaymentCollected,
} from '../../../utils/beautyUnpaidAppointmentDelete';
import {
    appointmentFormTotal,
    appointmentRemainingAfterDeposit,
    appointmentReservationField,
    appointmentServiceGross,
    isAppointmentDepositCartLine,
    parseReservationAmountInput,
    planNewAppointmentDeposit,
    readAppointmentDepositFicheNo,
    shouldPostAppointmentReservation,
    showAppointmentReservationField,
    syncAutomaticDepositCart,
    type AppointmentMoneyLine,
} from '../../../utils/appointmentFormReservation';
import { beautyAptVisibleOnSchedule } from '../../../utils/beautyAppointmentVisibility';
import {
    shouldSkipBeautyPosProductCatalogLoad,
    sortBeautyCustomersByNameTr,
} from '../../../utils/beautyPosOpenLoad';
import {
    applyBeautyPosAppointmentPatches,
    invalidateBeautyPosSessionDayPool,
    mergeBeautyDayAppointmentsIntoRange,
    markBeautyPosProductCatalogLoaded,
    peekBeautyPosProductCatalogLoaded,
    resolveBeautyPosDayAppointments,
    shouldReloadSchedulerRangeAfterPosPayment,
    shouldSkipBeautyPosCatalogReload,
    shouldSkipBeautyPosProductCatalogSessionLoad,
} from '../../../utils/appointmentPosSessionLoad';
import { safeInvoke } from '../../../utils/env';
import { splitProportionalLineDiscount } from '../../../utils/beautySaleLineDiscount';
import { buildAppointmentPesinatliContext } from '../../../utils/posPesinatli';
import { usePermission } from '../../../shared/hooks/usePermission';
import { assertBeautyAction } from '../../../shared/hooks/beautyActionGuard';
import { useClinicErpSpecialtyOptional } from '../context/ClinicErpSpecialtyContext';
import { buildAppointmentProductNotesTag } from '../../../utils/beautyAppointmentProducts';
import { parseBookingApiError, type BookingApiReasonKey, type BookingFailedStep } from '../../../utils/bookingError';
import { bookingUniqueReasonMessageKey } from '../../../utils/appointmentInsertConflict';
import { DentalChartScreen } from '../specialty/DentalChartScreen';
import '../ClinicStyles.css';

/** Güzellik satış satırını randevuya bağlar; randevu iptalinde `beautyService` bu kayıtları ciro dışı işaretler. */
function buildBeautySaleNotesWithAppointmentLink(baseNotes: string | undefined, appointmentId: string | undefined): string | undefined {
    const parts = [
        typeof baseNotes === 'string' ? baseNotes.trim() : '',
        appointmentId?.trim() ? `rex_appt:${appointmentId.trim()}` : '',
    ].filter((p) => p.length > 0);
    return parts.length ? parts.join(' | ') : undefined;
}

const BEAUTY_CATEGORY_RAIL_KEY = 'retailex_beauty_pos_category_rail';
type BeautyCategoryRailMode = 'chips' | 'sidebar';
function readBeautyCategoryRailMode(): BeautyCategoryRailMode {
    try {
        if (typeof localStorage === 'undefined') return 'chips';
        return localStorage.getItem(BEAUTY_CATEGORY_RAIL_KEY) === 'sidebar' ? 'sidebar' : 'chips';
    } catch {
        return 'chips';
    }
}

// ─── Types ────────────────────────────────────────────────────────────────────
interface CartLine {
    uid: string;
    /**
     * Satır tipi. `'deposit'` rezervasyon tutarının görsel kartıdır.
     * Hizmet fiyatına katılmaz ve ara toplama eklenmez.
     */
    type: 'service' | 'package' | 'product' | 'deposit';
    item_id: string;
    code?: string;
    name: string;
    unit_price: number;
    qty: number;
    staff_id?: string;
    color?: string;
    duration_min?: number;
    /**
     * Kullanıcının girdiği birim fiyat. Eski oturumda fiyat düşürüldüyse
     * burada durur; form toplamı ve kart bu tutarı kullanır.
     */
    original_unit_price?: number;
    /**
     * Satır başına prim yüzdesi override'ı. null/undefined = override yok;
     * 0..100 = kullanıcının bu satır için ezdiği yüzde. Öncelik:
     * override > service_staff_commissions > service.commission_rate
     *          > specialist.commission_rate.
     */
    commission_percent_override?: number | null;
    /**
     * Bu satırın kayıtlı randevu id'si. Boşsa satır henüz yazılmamıştır;
     * güncellemede yeni randevu satırı olarak eklenir.
     */
    appointment_id?: string;
}

/** Mevcut randevuda «Güncelle» için karşılaştırma anlığı (baseline yalnızca yükleme / kayıt sonrası yenilenir) */
interface ExistingEditSnap {
    date: string;
    time: string;
    device: string;
    notes: string;
    status: string;
    discount: number;
    durationMin: number;
    customerId: string;
    cartSig: string;
    total: number;
    reservation: number;
}

function isKitchenReceiptLocale(s: string): s is KitchenReceiptLocale {
    return s === 'tr' || s === 'en' || s === 'ar' || s === 'ku' || s === 'uz';
}

/** Randevu cihazı → fişte gösterilecek ad */
function resolveBeautyDeviceLabel(
    deviceId: string | undefined,
    deviceList: { id: string; name: string }[],
): string | undefined {
    const id = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!id) return undefined;
    const d = deviceList.find((x) => String(x.id) === String(id));
    return (d?.name && d.name.trim()) || id;
}

/** Sepet satırları → fiş kalemleri (ürün/hizmet; Receipt80mm dil alanları) */
function beautyLinesToReceiptItems(
    lines: CartLine[],
    lang: KitchenReceiptLocale,
    receiptSettings: ReceiptSettings,
    productList: Product[],
    specialistList: { id: string; name?: string }[],
): SaleItem[] {
    return lines.filter((line) => !isAppointmentDepositCartLine({
        type: line.type,
        name: line.name,
        code: line.code,
        itemId: line.item_id,
    })).map((line) => {
        const product: Partial<Product> | null =
            line.type === 'product'
                ? productList.find((p) => p.id === line.item_id) ?? { id: line.item_id, name: line.name }
                : { id: line.item_id, name: line.name };
        const productName =
            resolveProductNameForReceipt(product, lang, receiptSettings) || line.name || '—';
        const lineTotal = line.unit_price * line.qty;
        const sid = line.staff_id?.trim();
        const staffName = sid
            ? specialistList.find((s) => String(s.id) === String(sid))?.name?.trim()
            : undefined;
        const base: SaleItem = {
            productId: line.item_id,
            productName,
            quantity: line.qty,
            price: line.unit_price,
            discount: 0,
            total: lineTotal,
        };
        return staffName ? { ...base, beautyStaffName: staffName } : base;
    });
}

interface BookingBlockModalState {
    open: boolean;
    title: string;
    intro: string;
    steps: string[];
    technical?: string;
    diagnostics: { label: string; ok: boolean; kind?: 'check' | 'fail' }[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
/** Sepet satırı anahtarı — modül sayacı HMR sonrası çakışır; UUID kullan */
const uid = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `ln_${crypto.randomUUID()}`
        : `ln_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

/**
 * Rezervasyon tutarını hizmetlerin altına tek DEPOSIT satırı olarak koyar.
 * Hizmet birim fiyatı aynı nesnede kalır. Tutar 0 ise satır kalkar.
 */
function syncCartDepositLines(cart: CartLine[], reservationAmount: number): CartLine[] {
    type Row = AppointmentMoneyLine & { source: CartLine | null };
    const rows: Row[] = cart.map((line) => ({
        type: line.type,
        name: line.name,
        code: line.code ?? null,
        itemId: line.item_id,
        unitPrice: line.unit_price,
        qty: line.qty,
        source: line,
    }));
    const next = syncAutomaticDepositCart(rows, reservationAmount, (amount) => ({
        type: 'deposit',
        name: 'DEPOSIT',
        code: 'DEPOSIT',
        itemId: 'DEPOSIT',
        unitPrice: amount,
        qty: 1,
        source: null,
    }));
    if (next === rows) return cart;
    return next.map((row) => {
        if (row.source && !isAppointmentDepositCartLine(row)) return row.source;
        if (row.source) {
            const same =
                row.source.type === 'deposit' &&
                row.source.name === 'DEPOSIT' &&
                row.source.code === 'DEPOSIT' &&
                row.source.unit_price === row.unitPrice &&
                row.source.qty === 1;
            if (same) return row.source;
            return {
                ...row.source,
                type: 'deposit',
                name: 'DEPOSIT',
                code: 'DEPOSIT',
                item_id: 'DEPOSIT',
                unit_price: row.unitPrice,
                qty: 1,
                color: row.source.color ?? '#a855f7',
                original_unit_price: undefined,
            };
        }
        return {
            uid: uid(),
            type: 'deposit',
            item_id: 'DEPOSIT',
            code: 'DEPOSIT',
            name: 'DEPOSIT',
            unit_price: row.unitPrice,
            qty: 1,
            color: '#a855f7',
        };
    });
}

const fmt = (n: number) => formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 });

/** Kısa uzman etiketi (chip içi) */
const specInitials = (name: string) => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

/** PG time için güvenli HH:mm */
const safeTimeHHmm = (v: unknown, fallback = '09:00') => {
    if (typeof v !== 'string') return fallback;
    const s = v.trim().split('.')[0];
    const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!m) return fallback;
    const hh = Math.min(23, Math.max(0, parseInt(m[1], 10)));
    const mm = Math.min(59, Math.max(0, parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};

/** Aylık seri son randevu tarihine kadar yükleme aralığı */
function addCalendarMonthsYmd(ymd: string, months: number): string {
    const m = String(ymd).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return ymd;
    const d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
    d.setMonth(d.getMonth() + Math.max(0, months));
    return formatLocalYmd(d);
}

/** PG date için güvenli YYYY-MM-DD */
const safeDateYmd = (v: unknown, fallback = new Date().toISOString().slice(0, 10)) => {
    if (typeof v !== 'string') return fallback;
    const s = v.trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return fallback;
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const da = parseInt(m[3], 10);
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31) return fallback;
    return `${m[1]}-${m[2]}-${m[3]}`;
};

/** Dokunmatik ekran: ~44px minimum dokunma alanı, çift dokunma yakınlaştırmayı azaltır */
const UZMAN_CHIP_TOUCH: React.CSSProperties = {
    minWidth: 44,
    minHeight: 44,
    padding: '0 10px',
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'rgba(124, 58, 237, 0.15)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    fontSize: 12,
    fontWeight: 800,
    boxSizing: 'border-box',
    cursor: 'pointer',
};

// ─── Sub-components ───────────────────────────────────────────────────────────
function Label({ children }: { children: React.ReactNode }) {
    return (
        <span style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.09em', display: 'block', marginBottom: 4 }}>
            {children}
        </span>
    );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return <div style={{ display: 'flex', flexDirection: 'column' }}><Label>{label}</Label>{children}</div>;
}
const iStyle: React.CSSProperties = {
    height: 34, padding: '0 10px', border: '1px solid #e5e7eb', borderRadius: 5,
    fontSize: 12, fontWeight: 500, color: '#111827', background: '#fafafa', outline: 'none', width: '100%', boxSizing: 'border-box',
};
const selStyle: React.CSSProperties = { ...iStyle, cursor: 'pointer' };

/** @deprecated yaş formu kaldırıldı — birth_date kullanın */
function parseAgeInput(raw: string): number | undefined {
    const t = raw.trim();
    if (!t) return undefined;
    const n = parseInt(t, 10);
    if (!Number.isFinite(n) || n < 0 || n > 150) return undefined;
    return n;
}

function emptyQuickAddCustomer() {
    return {
        name: '',
        phone: '',
        phone2: '',
        birth_date: '',
        file_id: '',
        heard_from: '',
        email: '',
        address: '',
        occupation: '',
        notes: '',
        gender: '' as '' | 'female' | 'male' | 'other',
        customer_tier: 'normal' as 'normal' | 'vip',
    };
}

const QUICK_ADD_HEARD_FROM_STORAGE_KEY = 'beauty_quick_add_heard_from_options_v1';
/** Aynı POS oturumunda ürün getAll uçuşunu tekilleştirir. */
let beautyPosProductCatalogInflight: Promise<void> | null = null;

// ─── Component ────────────────────────────────────────────────────────────────
const UNASSIGNED_RESOURCE = '__unassigned__';

interface Props {
    initialTab?: 'services' | 'packages' | 'products';
    salesMode?: 'mixed' | 'products_only';
    prefillDate?: string;
    prefillTime?: string;
    /** Takvimde personel sütununa tıklanınca; atanmamış sütunu boş bırakmak için `__unassigned__` */
    prefillStaffId?: string;
    /** Takvimde cihaz sütununa tıklanınca */
    prefillDeviceId?: string;
    /** CRM / sihirbaz: bu hizmet satırı sepete bir kez eklenir */
    prefillServiceId?: string;
    /** Hizmet+tarih panosundan müşteri ön seçimi */
    prefillCustomerId?: string;
    existingAppointment?: BeautyAppointment | null;
    onBack?: () => void;      // undefined = standalone POS mode
    /** Eski POS paneli için korunur; liste artık gösterilmez. */
    showInProgressPanel?: boolean;
    /**
     * Kalan ödeme tamamlanınca parent'a bildirilir.
     * Parent genelde SmartScheduler `editingApt` state'ini günceller.
     */
    onSelectAppointment?: (apt: BeautyAppointment) => void;
}

export function AppointmentPOS({
    initialTab = 'services',
    salesMode = 'mixed',
    prefillDate,
    prefillTime,
    prefillStaffId,
    prefillDeviceId,
    prefillServiceId,
    prefillCustomerId,
    existingAppointment,
    onBack,
    onSelectAppointment,
}: Props) {
    const {
        services, packages, specialists, customers, devices, appointments,
        loadServices, loadPackages, loadSpecialists, loadCustomers, loadDevices,
        createAppointment, updateAppointment, deleteUnpaidAppointments, loadAppointmentsInRange,
    } = useBeautyStore();
    const { products, loadProducts } = useProductStore();
    const { tm, language: uiLanguage } = useLanguage();
    const { isMobile } = useResponsive();
    const { selectedFirm } = useFirmaDonem();
    const { canEditBeautyAppointmentPrice, hasBeautyAction } = usePermission();
    const beautyActionModule = salesMode === 'products_only' ? 'beauty.product_sales' : 'beauty.calendar';
    const canCreateAppointment = hasBeautyAction(beautyActionModule, 'CREATE');
    const canUpdateAppointment = hasBeautyAction(beautyActionModule, 'UPDATE');
    const canDeleteAppointment = hasBeautyAction(beautyActionModule, 'DELETE');
    const canExecuteAppointment = hasBeautyAction(beautyActionModule, 'EXECUTE');
    /** Randevu iptali: rolde SİL işaretliyse açılır. */
    const canCancelAppointment = canDeleteAppointment;
    const clinicSpec = useClinicErpSpecialtyOptional()?.specialty ?? 'beauty_default';
    const isDentalMode = clinicSpec === 'dental';
    const isStandaloneProductSales = salesMode === 'products_only';
    const receiptFirmNr = useMemo(() => {
        const f = selectedFirm;
        if (!f) return undefined;
        const raw = f.firm_nr ?? f.firma_kodu ?? (f.nr != null ? String(f.nr) : '');
        const s = String(raw).trim().padStart(3, '0').slice(0, 10);
        return s || undefined;
    }, [selectedFirm]);

    const STATUS_OPTS = [
        { value: AppointmentStatus.SCHEDULED, label: tm('bAppointmentScheduled') },
        { value: AppointmentStatus.CONFIRMED, label: tm('bAppointmentConfirmed') },
        { value: AppointmentStatus.IN_PROGRESS, label: tm('bAppointmentStarted') },
    ];
    const appointmentStatusSelectOptions = useMemo(() => {
        if (!existingAppointment?.id) return STATUS_OPTS;
        const extra = [
            { value: AppointmentStatus.COMPLETED, label: tm('bAppointmentCompleted') },
            // CANCELLED — admin-only: cari bakiye reversal + ciro dışı işaretleme etkisi nedeniyle kısıtlı
            ...(canCancelAppointment
                ? [{ value: AppointmentStatus.CANCELLED, label: tm('bAppointmentCancelled') } as const]
                : []),
            ...(appointmentStatusMatches(existingAppointment?.status, AppointmentStatus.NO_SHOW)
                ? [{ value: AppointmentStatus.NO_SHOW, label: tm('bStatusNoShow'), disabled: true } as const]
                : []),
        ];
        return [...STATUS_OPTS, ...extra];
    }, [existingAppointment?.id, existingAppointment?.status, tm, canCancelAppointment]);

    const posServiceCategoryLabels = useMemo((): Record<string, string> => {
        const base: Record<string, string> = {
            laser: tm('bCatLaser'),
            hair_salon: tm('bCatHairSalon'),
            beauty: tm('bCatBeauty'),
            botox: tm('bCatBotox'),
            filler: tm('bCatFiller'),
            massage: tm('bCatMassage'),
            skincare: tm('bCatSkincare'),
            makeup: tm('bCatMakeup'),
            nails: tm('bCatNails'),
            spa: tm('bCatSpa'),
            physical_therapy: tm('bClinicSpec_physiotherapy'),
        };
        if (!isDentalMode) return base;
        return {
            ...base,
            diagnostic: tm('bCatDentalDiagnostic'),
            endodontics: tm('bCatDentalEndo'),
            periodontics: tm('bCatDentalPerio'),
            surgery: tm('bCatDentalSurgery'),
            prosthodontics: tm('bCatDentalProstho'),
            orthodontics: tm('bCatDentalOrtho'),
            pedodontics: tm('bCatDentalPedo'),
            preventive: tm('bCatDentalPreventive'),
            implant: tm('bCatDentalImplant'),
            restorative: tm('bCatDentalRestorative'),
        };
    }, [tm, isDentalMode]);

    const beautyCategoryMasters = useBeautyCategoryCatalog();

    const labelForCategoryKey = useCallback((key: string) => {
        return beautyCategoryChipLabel(key, beautyCategoryMasters, posServiceCategoryLabels);
    }, [beautyCategoryMasters, posServiceCategoryLabels]);

    // ── Left panel state ─────────────────────────────────────────────────
    const [tab, setTab] = useState<'services' | 'packages' | 'products'>(isStandaloneProductSales ? 'products' : initialTab);
    /** Mobil: katalog ile sepet aynı anda sığmaz; sepet satırı ayrı sekmede açılır. */
    const [mobilePane, setMobilePane] = useState<'catalog' | 'cart'>('catalog');
    /** Ürün sekmesi için mağaza ürünü kategorisi */
    const [category, setCategory] = useState('all');
    /** Hizmet sekmesi — ana / alt kategori (beauty_services.parent_category + category) */
    const [svcFilterMain, setSvcFilterMain] = useState('all');
    const [svcFilterLeaf, setSvcFilterLeaf] = useState('all');
    const [svcQ, setSvcQ] = useState('');
    const [categoryRailMode, setCategoryRailMode] = useState<BeautyCategoryRailMode>(readBeautyCategoryRailMode);

    useEffect(() => {
        try {
            localStorage.setItem(BEAUTY_CATEGORY_RAIL_KEY, categoryRailMode);
        } catch { /* ignore */ }
    }, [categoryRailMode]);

    const showCategoryRailToggle = tab === 'services' || tab === 'products';
    /** Mobilde sol kategori şeridi yok; kategoriler yatay sekme satırında kalır. */
    const useCategorySidebar = !isMobile && showCategoryRailToggle && categoryRailMode === 'sidebar';
    const isProductSalesMode = tab === 'products';
    const modeAccent = isProductSalesMode ? '#0d9488' : '#7c3aed';
    const modeAccentSoft = isProductSalesMode ? '#ccfbf1' : '#ede9fe';
    const modeAccentText = isProductSalesMode ? '#115e59' : '#7c3aed';

    // ── Cart ─────────────────────────────────────────────────────────────
    const [cart, setCart] = useState<CartLine[]>([]);
    const [discount, setDiscount] = useState(0);
    // Rezervasyon tutarı (müşteriden peşin alınan tutar; toplamdan düşer)
    const [reservationAmount, setReservationAmount] = useState(0);
    /** Yazarken tutulan metin. null ise kutuda sayı gösterilir. Ara değer silinmez. */
    const [reservationDraft, setReservationDraft] = useState<string | null>(null);
    /** Açılan randevu grubunun kayıtlı depozito payları. Forma dağıtım yazılmaz. */
    const [visitStoredDeposits, setVisitStoredDeposits] = useState<number[]>([]);
    /** Cari avans hâlâ tam tutarı tutuyorsa (pay alana ezilmemiş kaynak). */
    const [visitSourceAmount, setVisitSourceAmount] = useState<number | null>(null);
    // 14.10.2026 — Default `false`: "Rezervasyon fişi kes" checkbox'ı
    // varsayılan işaretli OLMASIN. Kullanıcı talebi: yeni randevuda
    // peşinat alırken ayrı bir rezervasyon sales fişi otomatik
    // kesilmesin; yalnızca cari bakiye + kasa hareketi yazılsın.
    // Hizmet verildiğinde tek beauty_sales fişi kesildiği için
    // çift fiş problemi de böylece önlenir. Kullanıcı isterse
    // checkbox'ı manuel işaretleyerek eski davranışa dönebilir.
    const [reservationCreateReceipt, setReservationCreateReceipt] = useState(false);

    // ── Customer ─────────────────────────────────────────────────────────
    const [customer, setCustomer] = useState<BeautyCustomer | null>(null);
    const [showCustModal, setShowCustModal] = useState(false);
    const [custModalQ, setCustModalQ] = useState('');
    const [showAddForm, setShowAddForm] = useState(false);
    const [newCust, setNewCust] = useState(emptyQuickAddCustomer);
    const [heardFromOptions, setHeardFromOptions] = useState<string[]>([]);
    const [heardFromDraft, setHeardFromDraft] = useState('');
    const [savingCust, setSavingCust] = useState(false);
    /** Yeni eklenen hizmet satırlarına otomatik atanır; randevu için zorunlu. */
    const [defaultSpecialistId, setDefaultSpecialistId] = useState('');
    const [bookingBlockModal, setBookingBlockModal] = useState<BookingBlockModalState>({
        open: false,
        title: '',
        intro: '',
        steps: [],
        diagnostics: [],
    });
    /** Sepet satırındaki hizmet için personel — liste modalı (uid) */
    const [staffLinePickerUid, setStaffLinePickerUid] = useState<string | null>(null);
    /** Sepet satırı hizmet birim fiyatı — düzenleme modalı (uid) */
    const [cartLinePriceUid, setCartLinePriceUid] = useState<string | null>(null);
    const [cartLinePriceDraft, setCartLinePriceDraft] = useState('');
    /** Sepet satırı komisyon yüzdesi override modalı (uid) */
    const [cartLineCommissionUid, setCartLineCommissionUid] = useState<string | null>(null);
    const [cartLineCommissionDraft, setCartLineCommissionDraft] = useState('');
    /** Yüzde override aktif mi (kullanıcı override'ı kaldırıp sıfırladı mı) */
    const [cartLineCommissionOverride, setCartLineCommissionOverride] = useState(false);

    useEffect(() => {
        const defaultOpts = ['Instagram', 'Google', 'Tavsiye', 'Yoldan Geçerken', 'WhatsApp', 'Diğer'];
        try {
            const raw = localStorage.getItem(QUICK_ADD_HEARD_FROM_STORAGE_KEY);
            if (!raw) {
                setHeardFromOptions(defaultOpts);
                return;
            }
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) {
                setHeardFromOptions(defaultOpts);
                return;
            }
            const merged = Array.from(
                new Set(
                    [...defaultOpts, ...parsed]
                        .map((v) => String(v ?? '').trim())
                        .filter(Boolean)
                )
            );
            setHeardFromOptions(merged);
        } catch {
            setHeardFromOptions(defaultOpts);
        }
    }, []);

    const addHeardFromOption = useCallback(() => {
        const label = heardFromDraft.trim();
        if (!label) return;
        setHeardFromOptions((prev) => {
            const merged = Array.from(new Set([...prev, label]));
            try {
                localStorage.setItem(QUICK_ADD_HEARD_FROM_STORAGE_KEY, JSON.stringify(merged));
            } catch {
                // no-op
            }
            return merged;
        });
        setNewCust((p) => ({ ...p, heard_from: label }));
        setHeardFromDraft('');
    }, [heardFromDraft]);

    // ── Appointment details ───────────────────────────────────────────────
    const today = new Date().toISOString().split('T')[0];
    const [aptDate, setAptDate] = useState(prefillDate ?? today);
    const [aptTime, setAptTime] = useState(safeTimeHHmm(prefillTime ?? '09:00'));
    const [aptDevice, setAptDevice] = useState('');
    const [aptNotes, setAptNotes] = useState('');
    /** Fiş üstü — lazer/cihaz tedavi satırı (Derece / Atış) */
    const [receiptTreatmentDegree, setReceiptTreatmentDegree] = useState('');
    const [receiptTreatmentShots, setReceiptTreatmentShots] = useState('');
    const [aptStatus, setAptStatus] = useState<AppointmentStatus>(AppointmentStatus.SCHEDULED);
    const [aptOpen, setAptOpen] = useState(false);  // section collapse — varsayılan KAPALI (kullanıcı isteği)

    // Emniyet kemeri: HMR / parent prop seti / eski build cache için ilk mount'ta
    // mutlaka kapalı zorla. useState(false) yetmezse bu useEffect kesin çözüm.
    useEffect(() => {
        setAptOpen(false);
    }, []);
    const [hydratedAppointmentId, setHydratedAppointmentId] = useState<string | null>(null);
    const [existingEditBaselineFlush, setExistingEditBaselineFlush] = useState(0);
    const [updateExistingBusy, setUpdateExistingBusy] = useState(false);
    const [editBaselineSnap, setEditBaselineSnap] = useState<ExistingEditSnap | null>(null);
    /** Tek hizmet veya mevcut randevu düzenlemede ödeme / kayıtta kullanılan gerçek süre (dk). */
    const [aptActualDurationMin, setAptActualDurationMin] = useState(30);
    const [monthlyModalLine, setMonthlyModalLine] = useState<CartLine | null>(null);
    const [monthlyForm, setMonthlyForm] = useState({ date: '', sessions: 1 });
    const [monthlyBusy, setMonthlyBusy] = useState(false);
    const [cancelAptConfirmOpen, setCancelAptConfirmOpen] = useState(false);
    const [cancelAptBusy, setCancelAptBusy] = useState(false);

    /** Toplu randevu yazımından sonra yalnız o günü birleştir; tahta aralığı ve kartlar yerinde kalır. */
    const refreshAppointmentsAfterBatch = useCallback(async (dayHint?: string) => {
        try {
            invalidateBeautyPosSessionDayPool();
            const day = safeDateYmd(dayHint || aptDate);
            const dayRows = await beautyService.getAppointmentsInRange(day, day);
            useBeautyStore.setState((state) => ({
                appointments: mergeBeautyDayAppointmentsIntoRange(state.appointments, day, dayRows),
            }));
        } catch { /* kayıt yazıldı; tazeleme sessizce geçilir */ }
    }, [aptDate]);

    /** Ödeme kaydı sonrası takvim satırını yerinde günceller; tam aralık yenilemez. */
    const patchSchedulerAppointmentsInPlace = useCallback((
        patches: Array<{ id: string } & Record<string, unknown>>,
    ) => {
        if (shouldReloadSchedulerRangeAfterPosPayment()) return;
        useBeautyStore.setState((state) => ({
            appointments: applyBeautyPosAppointmentPatches(state.appointments, patches),
        }));
        invalidateBeautyPosSessionDayPool();
    }, []);

    const loadPosDayAppointments = useCallback(async (dayYmd: string, primaryId?: string | null) => {
        const state = useBeautyStore.getState();
        return resolveBeautyPosDayAppointments({
            dayYmd,
            lastRange: state.lastAppointmentRange,
            storeAppointments: state.appointments,
            storeLoading: state.isLoading,
            primaryId,
            fetchRange: (start, end) => beautyService.getAppointmentsInRange(start, end),
        });
    }, []);

    /** "Hizmet Ver ve Kapat" inline modal — kalan ödeme tahsilat + tamamlama */
    const [remainerModalOpen, setRemainerModalOpen] = useState(false);
    const [remainerAmountInput, setRemainerAmountInput] = useState('');
    const [remainerPaymentMethod, setRemainerPaymentMethod] = useState<'cash' | 'card'>('cash');
    const [remainerBusy, setRemainerBusy] = useState(false);
    const [remainerError, setRemainerError] = useState<string | null>(null);

    // ── Payment modal ─────────────────────────────────────────────────────
    const [showPay, setShowPay] = useState(false);
    const [receiptNumber, setReceiptNumber] = useState(() =>
        `BTY-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Math.floor(Math.random() * 999999) + 1).padStart(6, '0')}`
    );
    const generateNewReceiptNumber = useCallback(async () => {
        try {
            const counts = await salesAPI.getSequenceCounts();
            const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            const randomPart = String(Math.floor(Math.random() * 999999) + 1).padStart(6, '0');
            setReceiptNumber(`BTY-${datePart}-M${counts.monthly}-D${counts.daily}-${randomPart}`);
        } catch {
            const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            const randomPart = String(Math.floor(Math.random() * 999999) + 1).padStart(6, '0');
            setReceiptNumber(`BTY-${datePart}-${randomPart}`);
        }
    }, []);
    useEffect(() => {
        void generateNewReceiptNumber();
    }, [generateNewReceiptNumber]);

    /**
     * In-progress randevu için "Hizmet Ver ve Kapat" inline akışı.
     * POSPaymentModal'a benzer mini bir UI açılır; default tutar = remaining_amount.
     * Submit'te `beautyService.completeAppointmentWithRemainder` çağrılır:
     *     1) cash_lines CH_TAHSILAT (sign=+1) + appointment.remainder_paid_amount
     *     2) updateAppointmentStatus('completed') → stok düşümü + paket tüketimi
     * Başarı: randevu COMPLETED + stok düşer + cari bakiye sıfırlanır.
     */
    const openRemainerModal = useCallback(() => {
        if (!existingAppointment?.id) return;
        if (!appointmentStatusMatches(existingAppointment.status, AppointmentStatus.IN_PROGRESS)) return;
        const apt = existingAppointment;
        const total = Number(apt.total_price ?? 0);
        const deposit = Number((apt as { deposit_amount?: number }).deposit_amount ?? 0);
        const paidRemainder = Number((apt as { remainder_paid_amount?: number }).remainder_paid_amount ?? 0);
        const remaining = Math.max(0, total - deposit - paidRemainder);
        setRemainerAmountInput(remaining > 0 ? String(remaining) : '0');
        setRemainerPaymentMethod('cash');
        setRemainerError(null);
        setRemainerModalOpen(true);
    }, [existingAppointment]);

    const submitRemainerPayment = useCallback(async () => {
        if (!existingAppointment?.id) return;
        if (remainerBusy) return;
        const apt = existingAppointment;
        const total = Number(apt.total_price ?? 0);
        const deposit = Number((apt as { deposit_amount?: number }).deposit_amount ?? 0);
        const paidRemainder = Number((apt as { remainder_paid_amount?: number }).remainder_paid_amount ?? 0);
        const remaining = Math.max(0, total - deposit - paidRemainder);
        const amount = Math.abs(Number(remainerAmountInput || 0));
        if (!(amount > 0)) {
            setRemainerError('Geçerli bir tutar girilmeli');
            return;
        }
        if (amount + 0.005 < remaining) {
            setRemainerError(`En az kalan tutar (${remaining.toLocaleString('tr-TR')}) alınmalı`);
            return;
        }
        setRemainerBusy(true);
        setRemainerError(null);
        try {
            const res = await beautyService.completeAppointmentWithRemainder({
                appointmentId: existingAppointment.id,
                amount,
                paymentMethod: remainerPaymentMethod,
            });
            if (!res.ok) {
                const msg = res.error || 'Tamamlama başarısız';
                setRemainerError(msg);
                toast.error(msg);
                return;
            }
            toast.success(tm('bPaymentCompleted') || 'Randevu tamamlandı');
            setRemainerModalOpen(false);
            try {
                const paidRemainder = Number((existingAppointment as { remainder_paid_amount?: number }).remainder_paid_amount ?? 0);
                patchSchedulerAppointmentsInPlace([{
                    id: existingAppointment.id,
                    status: AppointmentStatus.COMPLETED,
                    remainder_paid_amount: paidRemainder + amount,
                }]);
            } catch { /* sessizce geç */ }
            if (typeof onSelectAppointment === 'function') {
                try { onSelectAppointment(null as unknown as BeautyAppointment); } catch { /* no-op */ }
            }
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            setRemainerError(msg);
            toast.error(msg);
        } finally {
            setRemainerBusy(false);
        }
    }, [existingAppointment, remainerAmountInput, remainerPaymentMethod, remainerBusy, onSelectAppointment, tm, patchSchedulerAppointmentsInPlace]);

    const [showReceiptModal, setShowReceiptModal] = useState(false);
    const [completedSale, setCompletedSale] = useState<Sale | null>(null);
    const [completedPaymentData, setCompletedPaymentData] = useState<any>(null);
    const [receiptPrintImmediately, setReceiptPrintImmediately] = useState(false);
    /** Randevu fişi — üst bant; ödeme fişinde temizlenir */
    const [receiptHeaderBanner, setReceiptHeaderBanner] = useState<string | undefined>(undefined);
    /** Randevu oluştur fişi: başlık ödenen tutara göre (kısmi / tam / alınmadı). */
    const [receiptBannerKind, setReceiptBannerKind] = useState<'appointment' | undefined>(undefined);

    /** Çift tıklama / üst üste tıklamada aynı randevunun iki kez oluşmasını engeller */
    const bookingSubmitRef = useRef(false);
    /** Güncellemede yeni satırın uid → randevu id. İkinci kayıt aynı satırı çoğaltmaz. */
    const createdLineIdsRef = useRef<Map<string, string>>(new Map());
    /** Açılışta yüklenen ziyaret randevu id'leri. Sepetten silinen satırın kimliği burada kalır. */
    const openedVisitAppointmentIdsRef = useRef<string[]>([]);
    const openedVisitAppointmentsRef = useRef<BeautyAppointment[]>([]);
    const checkoutSubmitRef = useRef(false);
    /** Bu ödemede cari avans zaten yazıldıysa ikinci 20.000 nakdi kesilmez. */
    const checkoutAdvanceAmountRef = useRef(0);
    /** prefillServiceId ile otomatik eklenen satırı yalnızca bir kez */
    const didAddPrefillServiceRef = useRef(false);
    const [bookingBusy, setBookingBusy] = useState(false);

    useEffect(() => {
        const beauty = useBeautyStore.getState();
        if (!shouldSkipBeautyPosCatalogReload(beauty.servicesLoaded)) loadServices();
        if (!shouldSkipBeautyPosCatalogReload(beauty.packagesLoaded)) loadPackages();
        if (!shouldSkipBeautyPosCatalogReload(beauty.specialistsLoaded)) loadSpecialists();
        if (!shouldSkipBeautyPosCatalogReload(beauty.customersLoaded)) {
            loadCustomers({ includeAppointmentStats: false });
        }
        if (!shouldSkipBeautyPosCatalogReload(beauty.devicesLoaded)) loadDevices();
        // Ürün sekmesi / products_only katalog ister; store doluysa veya bu oturumda
        // bir kez yüklendiyse (boş katalog dahil) getAll atlanır.
        const productCount = useProductStore.getState().products.length;
        if (shouldSkipBeautyPosProductCatalogLoad(productCount)) {
            markBeautyPosProductCatalogLoaded();
        } else if (!shouldSkipBeautyPosProductCatalogSessionLoad({
            productCount,
            sessionLoaded: peekBeautyPosProductCatalogLoaded(),
        })) {
            if (!beautyPosProductCatalogInflight) {
                beautyPosProductCatalogInflight = Promise.resolve(loadProducts(true))
                    .then(() => {
                        markBeautyPosProductCatalogLoaded();
                    })
                    .finally(() => {
                        beautyPosProductCatalogInflight = null;
                    });
            }
            void beautyPosProductCatalogInflight;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- mount sync
    }, []);

    /** Sepet satırı silinirse personel modalını kapat */
    useEffect(() => {
        if (!staffLinePickerUid) return;
        const ok = cart.some(l => l.uid === staffLinePickerUid && (l.type === 'service' || l.type === 'product'));
        if (!ok) setStaffLinePickerUid(null);
    }, [cart, staffLinePickerUid]);

    /** Sepet satırı silinirse birim fiyat modalını kapat */
    useEffect(() => {
        if (!cartLinePriceUid) return;
        const ok = cart.some(
            l => l.uid === cartLinePriceUid && (l.type === 'service' || l.type === 'product'),
        );
        if (!ok) setCartLinePriceUid(null);
    }, [cart, cartLinePriceUid]);

    /** Takvimden personel/cihaz sütunu ile açıldıysa önce bunu uygula */
    useEffect(() => {
        if (existingAppointment?.id) return;
        if (prefillStaffId !== undefined) {
            setDefaultSpecialistId(!prefillStaffId || prefillStaffId === UNASSIGNED_RESOURCE ? '' : prefillStaffId);
        }
    }, [existingAppointment?.id, prefillStaffId]);

    useEffect(() => {
        if (existingAppointment?.id) return;
        if (prefillDeviceId === undefined) return;
        const raw = String(prefillDeviceId).trim();
        if (!raw || raw === UNASSIGNED_RESOURCE) {
            setAptDevice('');
            return;
        }
        const match = devices.find(d => String(d.id) === String(raw) && d.is_active !== false);
        setAptDevice(match ? String(match.id) : raw);
    }, [existingAppointment?.id, prefillDeviceId, devices]);

    useEffect(() => {
        didAddPrefillServiceRef.current = false;
    }, [prefillServiceId, existingAppointment?.id]);

    /** CRM/sihirbaz serviceId: hizmet listesi ve personel hazır olunca sepete */
    useEffect(() => {
        if (existingAppointment?.id) return;
        const rawPid = prefillServiceId?.trim();
        if (!rawPid) return;
        if (!services.length) return;
        const svc = services.find(s => String(s.id) === String(rawPid));
        if (!svc) return;

        const staffResolved =
            (defaultSpecialistId || '').trim() ||
            (prefillStaffId && prefillStaffId !== UNASSIGNED_RESOURCE ? prefillStaffId : '');
        const specialistsActive = specialists.filter(s => s.is_active !== false);
        const unassignedStaffColumn = prefillStaffId === UNASSIGNED_RESOURCE;
        const mustWaitForDefaultStaff =
            !staffResolved &&
            specialistsActive.length > 0 &&
            prefillStaffId === undefined;
        if (mustWaitForDefaultStaff) return;

        const canInsert = !!staffResolved || unassignedStaffColumn || specialistsActive.length === 0;
        if (!canInsert) return;

        setCart(c => {
            const idx = c.findIndex(l => l.type === 'service' && String(l.item_id) === String(rawPid));
            if (idx >= 0) {
                const line = c[idx];
                if (staffResolved && !line.staff_id?.trim()) {
                    const next = [...c];
                    next[idx] = { ...line, staff_id: staffResolved };
                    return next;
                }
                return c;
            }
            if (didAddPrefillServiceRef.current) return c;
            didAddPrefillServiceRef.current = true;
            return [
                ...c,
                {
                    uid: uid(),
                    type: 'service',
                    item_id: svc.id,
                    name: svc.name,
                    unit_price: svc.price,
                    qty: 1,
                    color: svc.color,
                    duration_min: svc.duration_min,
                    staff_id: staffResolved || undefined,
                },
            ];
        });
    }, [
        existingAppointment?.id,
        prefillServiceId,
        services,
        defaultSpecialistId,
        prefillStaffId,
        specialists,
    ]);

    /**
     * Varsayılan personel: artık otomatik seçilmiyor.
     * Kullanıcı personel seçmeye zorlanıyor (boş başlıyor).
     * Takvimden belirli personel sütunundan açılırsa yine önceden doldurulur (prefillStaffId).
     */
    // Otomatik ilk personel seçimi kaldırıldı — kullanıcı manuel seçmeli

    // ── Derived ──────────────────────────────────────────────────────────
    // Toplam = hizmet bedeli. Depozito peşinattır: satır fiyatından düşülmez,
    // ara toplama eklenmez. DEPOSIT kartı hizmetlerin altında görünür.
    const billableCart = useMemo(
        () => cart.filter((line) => !isAppointmentDepositCartLine({
            type: line.type,
            name: line.name,
            code: line.code,
            itemId: line.item_id,
        })),
        [cart],
    );
    const subtotal = appointmentServiceGross(
        billableCart.map((l) => ({
            type: l.type,
            name: l.name,
            code: l.code,
            itemId: l.item_id,
            unitPrice: l.original_unit_price ?? l.unit_price,
            qty: l.qty,
        })),
    );
    const discAmt = subtotal * (discount / 100);
    // Mevcut randevuda rezervasyon, kullanıcının aldığı tutardır.
    // Pay alana (13.000) ezilmiş kayıtta kaynak veya kardeş payların
    // toplamı 20.000 ise o gösterilir. Yeni randevuda input esas alınır.
    const existingDeposit = appointmentReservationField({
        existing: !!existingAppointment?.id,
        enteredAmount: reservationAmount,
        storedDeposits: visitStoredDeposits.length > 0
            ? visitStoredDeposits
            : [Number((existingAppointment as { deposit_amount?: number } | null | undefined)?.deposit_amount ?? 0)],
        sourceAmount: visitSourceAmount,
    });
    const total = appointmentFormTotal(subtotal, discount);
    const grossAfterDiscount = total;
    const existingIsCompleted = !!existingAppointment?.id
        && appointmentStatusMatches(existingAppointment.status, AppointmentStatus.COMPLETED);
    const storedReservation = existingAppointment?.id ? existingDeposit : 0;
    const showReservationAmountField = showAppointmentReservationField({
        hasAppointment: !!existingAppointment?.id,
        storedDeposit: storedReservation,
        serviceTotal: grossAfterDiscount,
    });
    const reservationApplied = showReservationAmountField
        ? Math.max(0, Number(reservationAmount) || 0)
        : existingDeposit;
    const remainingAfterDeposit = appointmentRemainingAfterDeposit({
        serviceGross: subtotal,
        discountPercent: discount,
        reservation: reservationApplied,
        completed: existingIsCompleted,
    });
    const totalDur = billableCart.filter(l => l.type === 'service').reduce((s, l) => s + beautyBookedLineDurationMin(l.duration_min), 0);
    const visualCart = useMemo(() => {
        const deposits = cart.filter((line) => isAppointmentDepositCartLine({
            type: line.type,
            name: line.name,
            code: line.code,
            itemId: line.item_id,
        }));
        return deposits.length > 0 ? [...billableCart, ...deposits] : billableCart;
    }, [cart, billableCart]);

    // Rezervasyon tutarı sepette tek DEPOSIT satırı olur.
    // Kutu bu satırı açmaz; kutu yalnızca fiş keser.
    // Peşinatı yazılmış randevuda satır yeniden üretilmez.
    useEffect(() => {
        const stored = existingAppointment?.id ? existingDeposit : 0;
        if (stored > 0.004) return;
        setCart((prev) => syncCartDepositLines(prev, reservationAmount));
    }, [reservationAmount, existingAppointment?.id, existingDeposit, cart]);

    useEffect(() => {
        if (existingAppointment?.id) return;
        setAptActualDurationMin(Math.max(1, totalDur || 30));
    }, [totalDur, existingAppointment?.id]);

    useEffect(() => {
        if (!monthlyModalLine) return;
        const svc = services.find((s) => s.id === monthlyModalLine.item_id);
        setMonthlyForm({
            date: safeDateYmd(aptDate),
            sessions: Math.max(1, Math.round(svc?.default_sessions ?? 1)),
        });
    }, [monthlyModalLine?.uid, aptDate, aptTime, services, monthlyModalLine]);

    /** Personel ikonu gibi: tıklanınca her zaman modal açılır; eksikler gövdede uyarı + onay kilitlenir */
    const openMonthlyCartModalForUid = useCallback((uid: string) => {
        const line = cart.find((l) => l.uid === uid);
        if (!line || line.type !== 'service') return;
        setMonthlyModalLine(line);
    }, [cart]);

    const filteredSvcs = useMemo(() => {
        const base = services.filter(s => {
            const activeOk = s.is_active !== false;
            const mainOk = svcFilterMain === 'all' || beautyServiceMainKey(s) === svcFilterMain;
            const leafOk = svcFilterLeaf === 'all' || beautyServiceSubKey(s) === svcFilterLeaf;
            const q = svcQ.trim().toLocaleLowerCase('tr');
            const name = (s.name ?? '').toLocaleLowerCase('tr');
            const searchOk = !q || name.includes(q);
            return activeOk && mainOk && leafOk && searchOk;
        });
        // Kayıtlı randevu da yeni randevu ile aynı kataloğu görür.
        // Fişteki hizmet id'si listeyi daraltmaz.
        return appointmentEditorCatalog(base, {
            appointmentId: existingAppointment?.id,
        });
    }, [services, svcFilterMain, svcFilterLeaf, svcQ, existingAppointment?.id]);

    const serviceMainKeys = useMemo(() => {
        const set = new Set<string>();
        for (const s of services) {
            if (s.is_active === false) continue;
            set.add(beautyServiceMainKey(s));
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr'));
    }, [services]);

    const serviceSubKeysForMain = useMemo(() => {
        if (svcFilterMain === 'all') return [] as string[];
        const set = new Set<string>();
        for (const s of services) {
            if (s.is_active === false) continue;
            if (beautyServiceMainKey(s) !== svcFilterMain) continue;
            set.add(beautyServiceSubKey(s));
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr'));
    }, [services, svcFilterMain]);

    useEffect(() => {
        if (svcFilterMain === 'all') setSvcFilterLeaf('all');
    }, [svcFilterMain]);

    /** Stok / mağaza ürünleri (hizmet kartlarından ayrı) */
    const retailProducts = useMemo(() => products.filter(p => {
        if (p.isService === true) return false;
        if (p.is_active === false || p.isActive === false) return false;
        return true;
    }), [products]);

    const productCategories = useMemo(
        () => Array.from(new Set(retailProducts.map(p => p.category).filter(Boolean))) as string[],
        [retailProducts]
    );

    const filteredRetailProducts = useMemo(() => {
        const q = svcQ.trim().toLocaleLowerCase('tr');
        const base = retailProducts.filter(p => {
            const catOk = category === 'all' || (p.category || '') === category;
            const searchOk = !q ||
                (p.name || '').toLocaleLowerCase('tr').includes(q) ||
                (p.barcode || '').toLocaleLowerCase('tr').includes(q) ||
                (p.code || '').toLocaleLowerCase('tr').includes(q);
            return catOk && searchOk;
        });
        return appointmentEditorCatalog(base, {
            appointmentId: existingAppointment?.id,
        });
    }, [retailProducts, category, svcQ, existingAppointment?.id]);

    const mergedCustomers = useMemo(
        () => sortBeautyCustomersByNameTr(customers),
        [customers],
    );

    /** Hizmet+tarih / hatırlatma panosundan müşteri ön seçimi */
    useEffect(() => {
        if (existingAppointment?.id) return;
        const cid = prefillCustomerId?.trim();
        if (!cid) return;
        const found =
            mergedCustomers.find((c) => String(c.id) === cid) ??
            customers.find((c) => String(c.id) === cid);
        if (found) setCustomer(found);
    }, [prefillCustomerId, existingAppointment?.id, mergedCustomers, customers]);

    const filteredCusts = useMemo(() => {
        const q = custModalQ.toLowerCase().trim();
        if (!q) return mergedCustomers;
        return mergedCustomers.filter(c => {
            // Ad, e-posta, kod, adres, not, meslek, dosya no → substring (case-insensitive)
            const textHit =
                c.name.toLowerCase().includes(q) ||
                (c.email ?? '').toLowerCase().includes(q) ||
                (c.code ?? '').toLowerCase().includes(q) ||
                (c.address ?? '').toLowerCase().includes(q) ||
                (c.notes ?? '').toLowerCase().includes(q) ||
                (c.occupation ?? '').toLowerCase().includes(q) ||
                (c.file_id ?? '').toLowerCase().includes(q);
            if (textHit) return true;
            // Telefon → rakam dışı karakterleri göz ardı ederek esnek eşleşme.
            // Kullanıcı "0555", "555 123", "+90 555" gibi yazabilir; DB'de
            // "+90 555 123 4567" veya "05551234567" gibi formatlar olabilir.
            return (
                phoneMatchesQuery(c.phone, custModalQ) ||
                phoneMatchesQuery(c.phone2, custModalQ)
            );
        });
    }, [mergedCustomers, custModalQ]);

    useEffect(() => {
        if (!existingAppointment?.id) {
            setHydratedAppointmentId(null);
            setVisitStoredDeposits([]);
            setVisitSourceAmount(null);
            createdLineIdsRef.current = new Map();
            openedVisitAppointmentIdsRef.current = [];
            openedVisitAppointmentsRef.current = [];
            return;
        }
        if (hydratedAppointmentId === existingAppointment.id) return;

        setVisitStoredDeposits([]);
        setVisitSourceAmount(null);
        createdLineIdsRef.current = new Map();
        openedVisitAppointmentIdsRef.current = [];
        openedVisitAppointmentsRef.current = [];

        const primary = existingAppointment;
        let cancelled = false;

        void (async () => {
            const rawDate = String(primary.date ?? primary.appointment_date ?? '').trim();
            const rawTime = String(primary.appointment_time ?? primary.time ?? '').trim();
            const customerId = String(primary.customer_id ?? primary.client_id ?? '').trim();
            const dayYmd = beautyAppointmentDateKey(primary) || safeDateYmd(rawDate, safeDateYmd(prefillDate ?? new Date().toISOString().slice(0, 10)));

            let pool: BeautyAppointment[] = [];
            try {
                pool = await loadPosDayAppointments(dayYmd, primary.id);
            } catch (e) {
                logger.error('AppointmentPOS', 'hydrate: getAppointmentsInRange failed', e);
                pool = [];
            }
            if (cancelled) return;

            // POS açılışı müşteri + gün + personel ile birleşmez.
            // Sepet, satış no / fiş no / fatura no ile açılır.
            const openedRows = beautyPosOpeningAppointments(primary, pool.length > 0 ? pool : [primary]);
            const activeOpened = openedRows.filter(
                (s) => !(
                    appointmentStatusMatches(s.status, AppointmentStatus.CANCELLED) ||
                    appointmentStatusMatches(s.status, AppointmentStatus.NO_SHOW)
                ),
            );
            openedVisitAppointmentsRef.current = activeOpened;
            openedVisitAppointmentIdsRef.current = activeOpened
                .map((row) => String(row.id ?? '').trim())
                .filter(Boolean);
            if (appointmentStatusMatches(primary.status, AppointmentStatus.CANCELLED) ||
                appointmentStatusMatches(primary.status, AppointmentStatus.NO_SHOW)) {
                if (!cancelled) {
                    toast.error(tm('bAppointmentCancelledCartHint'));
                }
                setHydratedAppointmentId(primary.id);
                return;
            }
            let saleLines: Awaited<ReturnType<typeof beautyService.listOpeningReceiptLines>> = [];
            try {
                saleLines = await beautyService.listOpeningReceiptLines({
                    appointmentIds: activeOpened.map((row) => String(row.id ?? '')),
                    saleIds: activeOpened.map((row) => String(row.remainder_sale_id ?? '')),
                    ficheNos: activeOpened.map((row) => beautyPosServiceFicheNo(row)),
                });
            } catch (saleErr) {
                logger.warn('AppointmentPOS', 'hydrate: fiş kalemleri okunamadı', saleErr);
                saleLines = [];
            }
            if (cancelled) return;
            let advanceRows: Array<{ notes?: string | null; amount?: number | null }> = [];
            if (customerId) {
                try {
                    const advances = await getOpenAdvances(customerId);
                    advanceRows = advances.map((av) => ({ notes: av.notes, amount: av.amount }));
                } catch (avansErr) {
                    logger.warn('AppointmentPOS', 'hydrate: avans kaynağı okunamadı', avansErr);
                }
            }
            if (cancelled) return;
            const opened = openBeautyPosCart(primary, pool.length > 0 ? pool : [primary], {
                advances: advanceRows,
                saleLines,
            });
            const receiptLines = opened?.lines ?? [];
            const lines: CartLine[] = receiptLines.map((line) => {
                const itemId = String(line.itemId ?? '').trim();
                const nameKey = line.serviceName.trim().toLocaleLowerCase('tr');
                const mapped = itemId
                    ? services.find((s) => String(s.id) === itemId)
                    : undefined;
                const mappedByName = mapped
                    ? undefined
                    : services.find((s) => s.name.trim().toLocaleLowerCase('tr') === nameKey);
                const svc = mapped ?? mappedByName;
                const mappedProd = !svc && itemId
                    ? products.find((p) => String(p.id) === itemId)
                    : undefined;
                const prodByName = svc || mappedProd
                    ? undefined
                    : products.find((p) => (p.name || '').trim().toLocaleLowerCase('tr') === nameKey);
                const prod = mappedProd ?? prodByName;
                const apt = activeOpened.find((row) => String(row.id) === line.appointmentId);
                const receiptPrice = Number(line.unitPrice) || 0;
                return {
                    uid: uid(),
                    type: prod && !svc ? 'product' as const : 'service' as const,
                    item_id: svc?.id ?? prod?.id ?? (itemId || `apt-${line.appointmentId}`),
                    name: line.serviceName || svc?.name || prod?.name || '—',
                    unit_price: receiptPrice > 0 ? receiptPrice : Number(svc?.price ?? prod?.price ?? 0),
                    qty: Math.max(1, Number(line.qty) || 1),
                    color: svc?.color ?? (prod ? '#0d9488' : undefined),
                    duration_min: Math.max(1, Math.round(Number(apt?.duration ?? svc?.duration_min ?? 30))),
                    staff_id: line.staffId || undefined,
                    appointment_id: line.appointmentId || undefined,
                };
            });

            if (cancelled) return;

            if (customerId) {
                const picked = mergedCustomers.find(c => String(c.id) === customerId);
                setCustomer(
                    picked ?? {
                        id: customerId,
                        name: String(primary.customer_name ?? tm('bCustomerFallbackName')),
                        is_active: true,
                    } as BeautyCustomer
                );
            }

            if (lines.length > 0) {
                setCart(lines);
            } else {
                const serviceId = String(primary.service_id ?? '').trim();
                const mappedService = serviceId ? services.find(s => String(s.id) === serviceId) : undefined;
                const staffId = String(primary.staff_id ?? primary.specialist_id ?? '').trim() || undefined;
                const mappedProduct = serviceId ? products.find((p) => String(p.id) === serviceId) : undefined;
                if (mappedService) {
                    setCart([{
                        uid: uid(),
                        type: 'service',
                        item_id: mappedService.id,
                        name: mappedService.name,
                        unit_price: Number(primary.total_price ?? mappedService.price ?? 0),
                        qty: 1,
                        color: mappedService.color,
                        duration_min: Number(primary.duration ?? mappedService.duration_min ?? 30),
                        staff_id: staffId,
                        appointment_id: primary.id,
                    }]);
                } else if (mappedProduct || serviceId || (primary.service_name ?? '').trim()) {
                    setCart([{
                        uid: uid(),
                        type: mappedProduct ? 'product' : 'service',
                        item_id: serviceId || mappedProduct?.id || `apt-${primary.id}`,
                        name: mappedProduct?.name ?? String(primary.service_name ?? '—'),
                        unit_price: Number(primary.total_price ?? mappedProduct?.price ?? 0),
                        qty: 1,
                        color: mappedProduct ? '#0d9488' : undefined,
                        duration_min: Number(primary.duration ?? 30),
                        staff_id: staffId,
                        appointment_id: primary.id,
                    }]);
                }
            }

            const anchorTime = String(primary.appointment_time ?? primary.time ?? rawTime ?? '').trim();
            const firstStaff = String(primary.staff_id ?? primary.specialist_id ?? '').trim() || undefined;
            setDefaultSpecialistId(firstStaff ?? '');
            setAptDate(safeDateYmd(
                String(primary.date ?? primary.appointment_date ?? rawDate),
                safeDateYmd(prefillDate ?? new Date().toISOString().slice(0, 10)),
            ));
            setAptTime(safeTimeHHmm(anchorTime || prefillTime || '09:00'));
            setAptDevice(String(primary.device_id ?? '').trim());
            setAptNotes(String(primary.notes ?? ''));
            setReceiptTreatmentDegree(String(primary.treatment_degree ?? '').trim());
            setReceiptTreatmentShots(String(primary.treatment_shots ?? '').trim());
            setAptStatus(primary.status ?? AppointmentStatus.CONFIRMED);
            const sumDur = (receiptLines.length > 0 ? activeOpened : [primary]).reduce(
                (s, a) => s + Math.max(1, Math.round(Number(a.duration) || 30)),
                0
            );
            setAptActualDurationMin(Math.max(1, sumDur || Math.round(Number(primary.duration) || 30)));
            setHydratedAppointmentId(primary.id);
            // Rezervasyon bu fişe yazılmış tutardır. Toplama eklenmez.
            // Başka fişin peşinatı kopyalanmaz.
            const reservationShown = opened?.reservationAmount
                ?? (Number((primary as { deposit_amount?: number }).deposit_amount) || 0);
            if (!cancelled) {
                setVisitStoredDeposits([reservationShown]);
                setVisitSourceAmount(null);
            }
        })();

        return () => {
            cancelled = true;
        };
        // Katalog dizileri bağımlılıkta yok: hizmet/ürün gelince gün randevusu yeniden çekilmez.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- hydrate once per appointment id
    }, [existingAppointment?.id, hydratedAppointmentId, loadPosDayAppointments]);

    useEffect(() => {
        setExistingEditBaselineFlush(0);
    }, [existingAppointment?.id]);

    const handleSaveNewCustomer = async () => {
        if (!assertBeautyAction(hasBeautyAction('beauty.clients', 'CREATE'), tm)) return;
        if (!newCust.name.trim()) return;
        setSavingCust(true);
        try {
            const { findActiveCustomersByPhones } = await import(
                '../../../utils/customerPhoneDuplicate'
            );
            const matches = await findActiveCustomersByPhones([newCust.phone, newCust.phone2]);
            if (matches.length > 0) {
                const m = matches[0];
                toast.error(tm('bPhoneAlreadyRegistered'), {
                    description: `${m.name}${m.file_id ? ` · ${tm('custColFileNo')} ${m.file_id}` : ''} — ${tm('bPhoneAlreadyRegisteredHint')}`,
                    duration: 10000,
                });
                const existing =
                    mergedCustomers.find(c => c.id === m.id) ||
                    ({
                        id: m.id,
                        name: m.name,
                        phone: m.phone ?? undefined,
                        phone2: m.phone2 ?? undefined,
                        file_id: m.file_id ?? undefined,
                        code: m.code ?? undefined,
                        is_active: true,
                    } as BeautyCustomer);
                setCustomer(existing);
                setShowAddForm(false);
                setShowCustModal(false);
                setCustModalQ(m.phone || m.phone2 || newCust.phone || '');
                return;
            }
            const birthTrim = newCust.birth_date.trim();
            const g = String(newCust.gender ?? '').trim().toLowerCase();
            const genderVal =
                g === 'female' || g === 'male' || g === 'other' ? (g as 'female' | 'male' | 'other') : undefined;
            const id = await beautyService.createCustomer({
                name: newCust.name.trim(),
                phone: newCust.phone.trim() || undefined,
                phone2: newCust.phone2.trim() || undefined,
                email: newCust.email.trim() || undefined,
                address: newCust.address.trim() || undefined,
                occupation: newCust.occupation.trim() || undefined,
                notes: newCust.notes.trim() || undefined,
                file_id: newCust.file_id.trim() || undefined,
                heard_from: newCust.heard_from.trim() || undefined,
                birth_date: birthTrim || undefined,
                gender: genderVal,
                customer_tier: newCust.customer_tier === 'vip' ? 'vip' : 'normal',
                is_active: true,
            });
            await loadCustomers({ force: true, includeAppointmentStats: false });
            const created = {
                id,
                name: newCust.name.trim(),
                phone: newCust.phone.trim() || undefined,
                phone2: newCust.phone2.trim() || undefined,
                email: newCust.email.trim() || undefined,
                address: newCust.address.trim() || undefined,
                occupation: newCust.occupation.trim() || undefined,
                notes: newCust.notes.trim() || undefined,
                file_id: newCust.file_id.trim() || undefined,
                heard_from: newCust.heard_from.trim() || undefined,
                birth_date: birthTrim || null,
                gender: genderVal ?? null,
                customer_tier: newCust.customer_tier === 'vip' ? 'vip' : 'normal',
                is_active: true,
            } as BeautyCustomer;
            setCustomer(created);
            setShowCustModal(false);
            setShowAddForm(false);
            setNewCust(emptyQuickAddCustomer());
            toast.success(tm('bSaveCustomerOk'));
        } catch (e: unknown) {
            logger.error('AppointmentPOS', 'createCustomer failed', e);
            const { PhoneAlreadyRegisteredError } = await import('../../../utils/customerPhoneDuplicate');
            if (e instanceof PhoneAlreadyRegisteredError) {
                toast.error(tm('bPhoneAlreadyRegistered'), { description: e.message, duration: 10000 });
            } else {
                toast.error(tm('bSaveCustomerFailed'), {
                    description: e instanceof Error ? e.message : String(e),
                    duration: 8000,
                });
            }
        } finally {
            setSavingCust(false);
        }
    };

    // ── Cart actions ──────────────────────────────────────────────────────
    const addService = (svc: typeof services[0]) => {
        setCart(c => {
            const ex = c.find(l => l.type === 'service' && l.item_id === svc.id);
            if (ex) return c.map(l => l.uid === ex.uid ? { ...l, qty: l.qty + 1 } : l);
            const staffId = defaultSpecialistId || undefined;
            return [...c, {
                uid: uid(),
                type: 'service',
                item_id: svc.id,
                name: svc.name,
                unit_price: svc.price,
                qty: 1,
                color: svc.color,
                duration_min: svc.duration_min,
                staff_id: staffId,
            }];
        });
        if (isMobile) setMobilePane('cart');
    };
    const addPackage = (pkg: typeof packages[0]) => {
        setCart(c => {
            if (c.find(l => l.type === 'package' && l.item_id === pkg.id)) return c;
            const fp = pkg.price * (1 - (pkg.discount_pct ?? 0) / 100);
            return [...c, { uid: uid(), type: 'package', item_id: pkg.id, name: pkg.name, unit_price: fp, qty: 1, color: pkg.color }];
        });
        if (isMobile) setMobilePane('cart');
    };

    const addRetailProduct = (p: Product) => {
        if (isBlockNegativeStockSaleEnabled() && !isStockExemptFromSaleGuard(p)) {
            const ex = cart.find((l) => l.type === 'product' && l.item_id === p.id);
            const nextQty = (ex?.qty ?? 0) + 1;
            const hits = findInsufficientStockHits([{
                productId: p.id,
                name: p.name,
                quantity: nextQty,
                availableStock: Number(p.stock ?? 0),
                isService: p.isService,
                materialType: p.materialType,
            }]);
            if (hits.length > 0) {
                toast.error(formatInsufficientStockMessage(hits, tm));
                return;
            }
        }
        const staffId = defaultSpecialistId?.trim() || undefined;
        setCart(c => {
            const ex = c.find(l => l.type === 'product' && l.item_id === p.id);
            if (ex) return c.map(l => l.uid === ex.uid ? { ...l, qty: l.qty + 1 } : l);
            return [...c, {
                uid: uid(),
                type: 'product',
                item_id: p.id,
                name: p.name,
                unit_price: p.price,
                qty: 1,
                color: '#0d9488',
                staff_id: staffId,
            }];
        });
        if (isMobile) setMobilePane('cart');
    };
    const chgQty = (uid: string, d: number) => {
        if (d > 0 && isBlockNegativeStockSaleEnabled()) {
            const line = cart.find((l) => l.uid === uid);
            if (line?.type === 'product') {
                const product = useProductStore.getState().products.find((x) => x.id === line.item_id);
                const nextQty = Math.max(1, line.qty + d);
                const hits = findInsufficientStockHits([{
                    productId: String(line.item_id),
                    name: line.name || product?.name,
                    quantity: nextQty,
                    availableStock: Number(product?.stock ?? 0),
                    isService: product?.isService,
                    materialType: product?.materialType,
                }]);
                if (hits.length > 0) {
                    toast.error(formatInsufficientStockMessage(hits, tm));
                    return;
                }
            }
        }
        setCart(c => c.map(l => l.uid === uid ? { ...l, qty: Math.max(1, l.qty + d) } : l));
    };
    const remLine = (uid: string) => setCart(c => c.filter(l => l.uid !== uid));
    const setStaff = (uid: string, sid: string) => setCart(c => c.map(l => l.uid === uid ? { ...l, staff_id: sid } : l));
    /**
     * Hizmet × personel yüzdesi cache'i. Anahtar: `${service_id}::${staff_id}`.
     * Yalnızca sepet aktif hizmet satırları için yüklenir (performans).
     */
    const [serviceStaffPctMap, setServiceStaffPctMap] = useState<Map<string, number>>(new Map());
    useEffect(() => {
        const serviceIds = Array.from(new Set(
            cart
                .filter(l => l.type === 'service' && l.staff_id && l.item_id)
                .map(l => String(l.item_id)),
        ));
        if (serviceIds.length === 0) {
            setServiceStaffPctMap(new Map());
            return;
        }
        let cancelled = false;
        Promise.allSettled(
            serviceIds.map(sid => beautyService.getServiceStaffCommissions(sid)),
        ).then(results => {
            if (cancelled) return;
            const next = new Map<string, number>();
            for (const r of results) {
                if (r.status !== 'fulfilled') continue;
                for (const row of r.value) {
                    const pct = Number(row.percent ?? 0) || 0;
                    if (pct > 0 && row.is_active !== false) {
                        next.set(`${row.service_id}::${row.staff_id}`, pct);
                    }
                }
            }
            setServiceStaffPctMap(next);
        }).catch(() => {
            if (!cancelled) setServiceStaffPctMap(new Map());
        });
        return () => { cancelled = true; };
    }, [cart]);

    const activeSpecialists = useMemo(() => specialists.filter(s => s.is_active), [specialists]);
    const assignStaffToLine = useCallback(async (line: CartLine, nextStaffIdRaw: string) => {
        const nextStaffId = String(nextStaffIdRaw ?? '').trim();
        const prevStaffId = String(line.staff_id ?? '').trim();
        if (nextStaffId === prevStaffId) return;

        setStaff(line.uid, nextStaffId);

        if (!existingAppointment?.id || (line.type !== 'service' && line.type !== 'product')) return;

        try {
            const dayYmd =
                beautyAppointmentDateKey(existingAppointment) ||
                safeDateYmd(aptDate);
            let pool: BeautyAppointment[] = [];
            try {
                pool = await loadPosDayAppointments(dayYmd, existingAppointment.id);
            } catch {
                pool = [];
            }
            const siblings = beautyPosOpeningAppointments(
                existingAppointment,
                pool.length > 0 ? pool : [existingAppointment],
            );
            const lineServiceId = String(line.item_id ?? '').trim();
            const target =
                siblings.find((a) =>
                    String(a.service_id ?? '').trim() === lineServiceId &&
                    String(a.staff_id ?? a.specialist_id ?? '').trim() === prevStaffId,
                ) ??
                siblings.find((a) => String(a.service_id ?? '').trim() === lineServiceId) ??
                siblings.find((a) => a.id === existingAppointment.id) ??
                siblings[0];
            if (!target?.id) return;

            await updateAppointment(target.id, {
                staff_id: nextStaffId || undefined,
                specialist_id: nextStaffId || undefined,
            });

            const selectedSpecialist =
                activeSpecialists.find((s) => String(s.id) === nextStaffId) ??
                specialists.find((s) => String(s.id) === nextStaffId);
            const specialistRate = Math.max(0, Number(selectedSpecialist?.commission_rate ?? 0) || 0);
            const serviceRate = line.type === 'service'
                ? Math.max(
                    0,
                    Number(
                        services.find((s) => String(s.id) === String(lineServiceId))?.commission_rate ?? 0,
                    ) || 0,
                )
                : 0;
            const nextRate = line.type === 'service' && serviceRate > 0 ? serviceRate : specialistRate;
            await beautyService.reassignSaleItemsStaffForAppointment({
                appointmentId: target.id,
                itemId: lineServiceId || undefined,
                previousStaffId: prevStaffId || undefined,
                nextStaffId: nextStaffId || undefined,
                nextCommissionRate: nextRate,
            });
        } catch (e: unknown) {
            setStaff(line.uid, prevStaffId);
            logger.crudError('AppointmentPOS', 'assignStaffToLine:persist', e);
            toast.error(extractTechnicalError(e) || tm('bBookingErrorGeneric'));
        }
    }, [existingAppointment, aptDate, updateAppointment, activeSpecialists, specialists, tm, loadPosDayAppointments]);
    const openCartLinePriceEditor = useCallback((line: CartLine) => {
        if (!canEditBeautyAppointmentPrice()) return;
        if (line.type !== 'service' && line.type !== 'product') return;
        queueMicrotask(() => {
            setCartLinePriceUid(line.uid);
            setCartLinePriceDraft(String(line.unit_price ?? 0));
        });
    }, [canEditBeautyAppointmentPrice]);

    const saveCartLineUnitPrice = useCallback(async () => {
        if (!canEditBeautyAppointmentPrice()) {
            setCartLinePriceUid(null);
            return;
        }
        if (!cartLinePriceUid) return;
        const line = cart.find(l => l.uid === cartLinePriceUid);
        if (!line || (line.type !== 'service' && line.type !== 'product')) {
            setCartLinePriceUid(null);
            return;
        }
        const old = Number(line.unit_price ?? 0);
        const raw = String(cartLinePriceDraft ?? '').trim();
        const compact = raw.replace(/\s/g, '');
        let normalized = compact;
        if (compact.includes(',') && compact.includes('.')) {
            // Son görülen ayırıcıyı ondalık kabul et, diğerini binlik temizle
            const lastComma = compact.lastIndexOf(',');
            const lastDot = compact.lastIndexOf('.');
            if (lastComma > lastDot) {
                normalized = compact.replace(/\./g, '').replace(',', '.');
            } else {
                normalized = compact.replace(/,/g, '');
            }
        } else if (compact.includes(',')) {
            normalized = compact.replace(/\./g, '').replace(',', '.');
        } else if (/^\d{1,3}(\.\d{3})+$/.test(compact)) {
            // TR binlik formatı: 1.250 / 12.500
            normalized = compact.replace(/\./g, '');
        }
        const parsed = Number(normalized);
        if (!Number.isFinite(parsed)) {
            toast.error(tm('bInvalidPrice'));
            return;
        }
        const neu = Math.max(0, parsed);
        if (neu === old) {
            setCartLinePriceUid(null);
            return;
        }
        // Hizmet satırında randevu total_price senkronu; ürün satırında yalnızca sepet
        if (line.type === 'service' && existingAppointment?.id) {
            try {
                const dayYmd =
                    beautyAppointmentDateKey(existingAppointment) ||
                    safeDateYmd(aptDate);
                let pool: BeautyAppointment[] = [];
                try {
                    pool = await loadPosDayAppointments(dayYmd, existingAppointment.id);
                } catch {
                    pool = [];
                }
                const siblings = beautyPosOpeningAppointments(
                    existingAppointment,
                    pool.length > 0 ? pool : [existingAppointment],
                );
                const lineServiceId = String(line.item_id ?? '').trim();
                const lineStaffId = String(line.staff_id ?? '').trim();
                const target =
                    siblings.find((a) =>
                        String(a.service_id ?? '').trim() === lineServiceId &&
                        String(a.staff_id ?? a.specialist_id ?? '').trim() === lineStaffId,
                    ) ??
                    siblings.find((a) => String(a.service_id ?? '').trim() === lineServiceId) ??
                    siblings.find((a) => a.id === existingAppointment.id) ??
                    siblings[0];
                if (target?.id) {
                    await updateAppointment(target.id, { total_price: neu });
                }
            } catch (e: unknown) {
                logger.crudError('AppointmentPOS', 'saveCartLineUnitPrice: persist', e);
                toast.error(extractTechnicalError(e) || tm('bBookingErrorGeneric'));
                return;
            }
        }
        setCart(c => c.map(l => (l.uid === cartLinePriceUid ? { ...l, unit_price: neu } : l)));
        logger.info('AppointmentPOS', 'beauty_cart_line_unit_price_update', {
            action: line.type === 'product' ? 'cart_product_line_unit_price' : 'cart_service_line_unit_price',
            lineUid: line.uid,
            lineType: line.type,
            itemId: line.item_id,
            itemName: line.name,
            oldUnitPrice: old,
            newUnitPrice: neu,
            qty: line.qty,
        });
        setCartLinePriceUid(null);
    }, [cart, cartLinePriceUid, cartLinePriceDraft, canEditBeautyAppointmentPrice, existingAppointment, aptDate, updateAppointment, tm]);
    const pickDefaultSpecialist = (id: string) => {
        setDefaultSpecialistId(id);
        setCart(c =>
            c.map((l) => {
                const targetTypeOk = isStandaloneProductSales ? l.type === 'product' : l.type === 'service';
                if (targetTypeOk && !l.staff_id?.trim()) return { ...l, staff_id: id };
                return l;
            })
        );
    };
    const clearDefaultSpecialist = () => setDefaultSpecialistId('');
    const clearCart = () => {
        setCart([]);
        setCustomer(null);
        setDiscount(0);
        setReservationAmount(0);
        setReservationCreateReceipt(false);
        setReceiptTreatmentDegree('');
        setReceiptTreatmentShots('');
    };

    // ── Save actions ──────────────────────────────────────────────────────
    const canSave = billableCart.length > 0 && !!customer;
    /**
     * Tamamlanmış randevu kilidi — yalnızca DB status.
     * Yerel «Tamamlandı» seçimi tek başına Ödeme/Güncelle’yi kilitlemezdi
     * (aksi halde kayıt yazılmadan panel kapanıyor, takvim yeşile dönmüyordu).
     */
    const isExistingPaidComplete = useMemo(() => {
        if (!existingAppointment?.id) return false;
        const uiTerminal =
            aptStatus === AppointmentStatus.CANCELLED ||
            aptStatus === AppointmentStatus.NO_SHOW;
        if (uiTerminal) return false;
        return appointmentStatusMatches(existingAppointment.status, AppointmentStatus.COMPLETED);
    }, [existingAppointment?.id, existingAppointment?.status, aptStatus]);

    /** Tamamlanmış kayıt için baseline/dirty: iptal veya gelmedi seçilince takip açılır */
    const suppressEditBaselineForCompletedVisit = useMemo(() => {
        if (!existingAppointment?.id) return false;
        if (
            aptStatus === AppointmentStatus.CANCELLED ||
            aptStatus === AppointmentStatus.NO_SHOW
        ) {
            return false;
        }
        return appointmentStatusMatches(existingAppointment.status, AppointmentStatus.COMPLETED);
    }, [existingAppointment?.id, existingAppointment?.status, aptStatus]);
    const visitLooksUnpaid = !visitPaymentCollected(
        openedVisitAppointmentsRef.current.length > 0
            ? openedVisitAppointmentsRef.current
            : existingAppointment
                ? [existingAppointment]
                : [],
    ) && storedReservation <= 0.004;
    const canHardDeleteEmptyUnpaidVisit = Boolean(
        existingAppointment?.id &&
        customer &&
        billableCart.length === 0 &&
        visitLooksUnpaid &&
        !isExistingPaidComplete &&
        !appointmentStatusMatches(existingAppointment.status, AppointmentStatus.PRE_PAID) &&
        !appointmentStatusMatches(existingAppointment.status, AppointmentStatus.COMPLETED),
    );
    const canClickExistingUpdate = canSave || canHardDeleteEmptyUnpaidVisit;
    const serviceLines = useMemo(() => billableCart.filter(l => l.type === 'service'), [billableCart]);
    const productLines = useMemo(() => billableCart.filter(l => l.type === 'product'), [billableCart]);
    /** Hizmet veya ürün sekmesinden seçilen satırlar randevu oluşturabilir (paket ve depozito hariç). */
    const appointmentBookLines = useMemo(
        () => billableCart.filter((l) => l.type === 'service' || l.type === 'product'),
        [billableCart],
    );
    const allBookLinesStaffed =
        appointmentBookLines.length === 0 || appointmentBookLines.every((l) => !!l.staff_id?.trim());
    const canBookApt = appointmentBookLines.length > 0 && allBookLinesStaffed;

    // ── Rezervasyon tutarı validasyonu (yeni randevu, henüz deposit alınmamış) ──
    // 0 serbest; >0 ise: sayısal, (0, grossAfterDiscount] aralığında. Döviz IQD
    // ise ondalık yok; aksi halde 2 hane. Para birimi `selectedFirm.ana_para_birimi`
    // veya uygulama varsayılanı (`getAppDefaultCurrency`). Mevcut randevuda bu
    // alan readonly/ kilitli olduğundan validasyon çalışmaz.
    const reservationCurrency = useMemo(() => {
        const f = selectedFirm as { ana_para_birimi?: string | null } | null | undefined;
        const fromFirm = String(f?.ana_para_birimi ?? '').trim();
        return (fromFirm || getAppDefaultCurrency() || 'IQD').toUpperCase();
    }, [selectedFirm]);
    const reservationMaxFractionDigits = reservationCurrency === 'IQD' ? 0 : 2;
    const reservationValidation = useMemo<
        | { ok: true }
        | { ok: false; key: 'bReservationAmountRequired' | 'bReservationAmountExceedsTotal' | 'bReservationAmountInvalid' }
    >(() => {
        // Peşinat yazılmış randevuda kutu kapalıdır; yeni tutar istenmez.
        if (!showReservationAmountField) return { ok: true };
        const raw = Number(reservationAmount);
        if (!Number.isFinite(raw) || raw < 0) {
            return { ok: false, key: 'bReservationAmountInvalid' };
        }
        if (raw === 0) return { ok: true };
        if (raw > 0 && grossAfterDiscount > 0 && raw > grossAfterDiscount + 0.0001) {
            return { ok: false, key: 'bReservationAmountExceedsTotal' };
        }
        if (raw > 0 && grossAfterDiscount <= 0) {
            return { ok: false, key: 'bReservationAmountRequired' };
        }
        return { ok: true };
    }, [showReservationAmountField, reservationAmount, grossAfterDiscount]);
    // Submit (Randevu Oluştur / Güncelle) için ek gating: rezervasyon validasyonu geçerli olmalı.
    const canBookAptWithReservation =
        canBookApt && (reservationValidation.ok || !showReservationAmountField);
    const reservationBlocksSave = showReservationAmountField && !reservationValidation.ok;

    /** Kayıt / slot için satır başı dakika; tek satırda doğrudan gerçek süre, çoklu satırda plana orantılı bölünür. */
    const lineBookingDurations = useMemo(() => {
        if (appointmentBookLines.length === 0) return [];
        if (appointmentBookLines.length === 1) {
            return [Math.max(1, Math.round(aptActualDurationMin))];
        }
        const weights = appointmentBookLines.map((l) => beautyBookedLineDurationMin(l.duration_min));
        const sumW = weights.reduce((s, w) => s + w, 0);
        const targetRaw = Math.round(aptActualDurationMin);
        const target = Math.max(appointmentBookLines.length, Math.max(1, targetRaw));
        const base = weights.map((w) => Math.max(1, Math.floor((target * w) / sumW)));
        let sum = base.reduce((s, d) => s + d, 0);
        let diff = target - sum;
        const out = [...base];
        const idxOrder = weights
            .map((w, i) => ({ i, w }))
            .sort((a, b) => b.w - a.w)
            .map((x) => x.i);
        let k = 0;
        while (diff > 0) {
            out[idxOrder[k % idxOrder.length]]++;
            diff--;
            k++;
        }
        while (diff < 0) {
            const j = out.findIndex((d) => d > 1);
            if (j < 0) break;
            out[j]--;
            diff++;
        }
        return out;
    }, [appointmentBookLines, aptActualDurationMin]);

    useEffect(() => {
        if (!existingAppointment?.id || hydratedAppointmentId !== existingAppointment.id || suppressEditBaselineForCompletedVisit) {
            setEditBaselineSnap(null);
            return;
        }
        setEditBaselineSnap({
            date: safeDateYmd(aptDate),
            time: safeTimeHHmm(aptTime),
            device: String(aptDevice ?? '').trim(),
            notes: aptNotes,
            status: String(aptStatus),
            discount,
            durationMin: Math.max(1, Math.round(aptActualDurationMin || totalDur || 30)),
            customerId: String(customer?.id ?? '').trim(),
            cartSig: cart
                .map((l) => `${l.type}:${l.item_id}:${String(l.staff_id ?? '').trim()}:${l.qty}:${l.unit_price}`)
                .join('§'),
            total: Math.round(total * 100) / 100,
            reservation: Math.round((Number(reservationAmount) || 0) * 100) / 100,
        });
        // Baseline yalnızca randevu yüklenince veya başarılı güncellemeden sonra — form alanı değişince kaymaz
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [existingAppointment?.id, hydratedAppointmentId, existingEditBaselineFlush, suppressEditBaselineForCompletedVisit]);

    const currentEditSnap = useMemo(
        (): ExistingEditSnap => ({
            date: safeDateYmd(aptDate),
            time: safeTimeHHmm(aptTime),
            device: String(aptDevice ?? '').trim(),
            notes: aptNotes,
            status: String(aptStatus),
            discount,
            durationMin: Math.max(1, Math.round(aptActualDurationMin || totalDur || 30)),
            customerId: String(customer?.id ?? '').trim(),
            cartSig: cart
                .map((l) => `${l.type}:${l.item_id}:${String(l.staff_id ?? '').trim()}:${l.qty}:${l.unit_price}`)
                .join('§'),
            total: Math.round(total * 100) / 100,
            reservation: Math.round((Number(reservationAmount) || 0) * 100) / 100,
        }),
        [aptDate, aptTime, aptDevice, aptNotes, aptStatus, discount, aptActualDurationMin, totalDur, customer?.id, cart, total, reservationAmount],
    );

    const existingEditDirty = useMemo(() => {
        if (!existingAppointment?.id || hydratedAppointmentId !== existingAppointment.id || suppressEditBaselineForCompletedVisit || !editBaselineSnap) {
            return false;
        }
        const b = editBaselineSnap;
        const c = currentEditSnap;
        return (
            b.date !== c.date ||
            b.time !== c.time ||
            b.device !== c.device ||
            b.notes !== c.notes ||
            b.status !== c.status ||
            b.discount !== c.discount ||
            b.durationMin !== c.durationMin ||
            b.customerId !== c.customerId ||
            b.cartSig !== c.cartSig ||
            b.total !== c.total ||
            b.reservation !== c.reservation
        );
    }, [existingAppointment?.id, hydratedAppointmentId, suppressEditBaselineForCompletedVisit, editBaselineSnap, currentEditSnap]);

    const buildDiagnostics = useCallback((): { label: string; ok: boolean }[] => {
        const deviceTrim = typeof aptDevice === 'string' ? aptDevice.trim() : '';
        const deviceLabel = deviceTrim
            ? (devices.find(d => String(d.id) === String(deviceTrim))?.name ?? deviceTrim.slice(0, 8) + '…')
            : '—';
        const rows: { label: string; ok: boolean }[] = [
            {
                label: `${tm('bDiagCustomer')}: ${customer?.name || '—'}`,
                ok: !!customer?.id,
            },
            {
                label: `${tm('bDiagDevice')}: ${deviceLabel}`,
                ok: !deviceTrim || devices.some(d => String(d.id) === String(deviceTrim) && d.is_active),
            },
        ];
        for (const l of appointmentBookLines) {
            const lineLabel = l.type === 'product' ? tm('bPOSTabProducts') : tm('bDiagService');
            rows.push({
                label: `${lineLabel}: ${l.name}`,
                ok: true,
            });
            const sid = l.staff_id?.trim();
            const sname = sid ? (specialists.find(s => s.id === sid)?.name ?? sid.slice(0, 8) + '…') : '—';
            rows.push({
                label: `${tm('bDiagSpecialist')}: ${sname}`,
                ok: !!sid,
            });
        }
        return rows;
    }, [aptDevice, customer, devices, appointmentBookLines, specialists, tm]);

    const openBookingBlockModal = useCallback(
        (kind: 'customer' | 'service' | 'staff' | 'no_specialists' | 'api_error', apiTechnical?: string) => {
            const diag = buildDiagnostics();
            let title: string;
            let intro: string;
            let steps: string[];
            switch (kind) {
                case 'customer':
                    title = tm('bBookingModalTitleCustomer');
                    intro = tm('bBookingModalIntroCustomer');
                    steps = [tm('bBookingModalStepCustomer1'), tm('bBookingModalStepCustomer2')];
                    break;
                case 'service':
                    title = tm('bBookingModalTitleService');
                    intro = tm('bBookingModalIntroService');
                    steps = [tm('bBookingModalStepService1')];
                    break;
                case 'no_specialists':
                    title = tm('bBookingModalTitleNoSpecialists');
                    intro = tm('bBookingModalIntroNoSpecialists');
                    steps = [tm('bBookingModalStepNoSpecialists1'), tm('bBookingModalStepNoSpecialists2')];
                    break;
                case 'staff':
                    title = tm('bBookingModalTitleStaff');
                    intro = tm('bBookingModalIntroStaff');
                    steps = [
                        tm('bBookingModalStepStaff1'),
                        tm('bBookingModalStepStaff2'),
                        ...appointmentBookLines
                            .filter(l => !l.staff_id?.trim())
                            .map(l => `→ ${l.name}: ${tm('bBookingModalStepStaffPerLine')}`),
                    ];
                    break;
                case 'api_error': {
                    title = tm('bBookingModalTitleApi');
                    intro = tm('bBookingModalIntroApi');
                    const parsed = parseBookingApiError(apiTechnical);
                    let userReason = '';
                    if (parsed.reasonKey === 'migration_required') {
                        userReason = tm('bBookingModalApiReasonMigration');
                        steps = [
                            tm('bBookingModalApiReasonMigrationCmd'),
                            tm('bBookingModalStepApi2'),
                        ];
                    } else if (parsed.reasonKey === 'unique_violation') {
                        userReason = tm(bookingUniqueReasonMessageKey(parsed.uniqueTarget));
                        steps = [tm('bBookingModalStepApi1'), tm('bBookingModalStepApi2')];
                    } else if (parsed.reasonKey === 'null_constraint') {
                        userReason = tm('bBookingModalApiReasonNull');
                        steps = [tm('bBookingModalStepApi1'), tm('bBookingModalStepApi2')];
                    } else if (parsed.reasonKey === 'fk_violation') {
                        userReason = tm('bBookingModalApiReasonFk');
                        steps = [tm('bBookingModalStepApi1'), tm('bBookingModalStepApi2')];
                    } else if (parsed.reasonKey === 'connection') {
                        userReason = tm('bBookingModalApiReasonConnection');
                        steps = [tm('bBookingModalStepApi1'), tm('bBookingModalStepApi2')];
                    } else {
                        userReason = tm('bBookingModalApiReasonUnknown');
                        steps = [tm('bBookingModalStepApi1'), tm('bBookingModalStepApi2')];
                    }
                    // failedStep mesajı
                    const lowerDetail = (parsed.detail || '').toLowerCase();
                    let failedStepLabel: string;
                    if (
                        lowerDetail.includes('beauty_appointment_payments') ||
                        lowerDetail.includes('appointment_payments') ||
                        lowerDetail.includes('deposit_sale') ||
                        lowerDetail.includes('deposit_amount')
                    ) {
                        failedStepLabel = tm('bBookingModalApiFailedStepPayment');
                    } else if (
                        lowerDetail.includes('sale_items') ||
                        lowerDetail.includes('_sales') ||
                        lowerDetail.includes('fiche_no')
                    ) {
                        failedStepLabel = tm('bBookingModalApiFailedStepSale');
                    } else if (
                        lowerDetail.includes('beauty_appointments') ||
                        lowerDetail.includes('clinical_data') ||
                        lowerDetail.includes('appointment_date') ||
                        lowerDetail.includes('appointment_time')
                    ) {
                        failedStepLabel = tm('bBookingModalApiFailedStepApt');
                    } else {
                        failedStepLabel = tm('bBookingModalApiFailedStepUnknown');
                    }
                    // intro: önce kısa neden, sonra genel öneri
                    intro = userReason;
                    // diagnostics: son adım ✗ (kırmızı — gerçek hata)
                    const diagWithFail = [
                        ...diag,
                        { label: failedStepLabel, ok: false, kind: 'fail' as const },
                    ];
                    // technical: kullanıcı dostu kısa başlık + Postgres kodu + ham mesaj
                    const techParts: string[] = [];
                    techParts.push(`Sebep: ${userReason}`);
                    if (parsed.pgCode) techParts.push(`Postgres SQLSTATE: ${parsed.pgCode}`);
                    if (parsed.detail) techParts.push(`Mesaj: ${parsed.detail}`);
                    const apiTechnicalRich = techParts.join('\n');
                    setBookingBlockModal({
                        open: true,
                        title,
                        intro,
                        steps,
                        technical: apiTechnicalRich,
                        diagnostics: diagWithFail,
                    });
                    return;
                }
                default:
                    title = '';
                    intro = '';
                    steps = [];
            }
            setBookingBlockModal({
                open: true,
                title,
                intro,
                steps,
                technical: apiTechnical,
                diagnostics: diag,
            });
        },
        [buildDiagnostics, appointmentBookLines, tm]
    );

    /** Hata objesi farklı formatta gelse bile teknik detayı üret */
    const extractTechnicalError = (e: unknown): string => {
        if (!e) return '';
        if (typeof e === 'string') return e;
        if (typeof e === 'number' || typeof e === 'boolean') return String(e);
        if (e instanceof Error && e.message?.trim()) return e.message;

        if (typeof e === 'object') {
            const anyErr = e as Record<string, unknown>;
            const parts = [
                anyErr.message,
                anyErr.code,
                anyErr.detail,
                anyErr.hint,
                anyErr.context,
            ]
                .filter(v => typeof v === 'string' && v.trim().length > 0)
                .map(v => String(v).trim());
            if (parts.length) return parts.join(' | ');
            try {
                return JSON.stringify(anyErr);
            } catch {
                return String(anyErr);
            }
        }
        return '';
    };

    const buildAptPayload = () => {
        const firstBook = cart.find((l) => l.type === 'service' || l.type === 'product');
        const rawStaff = firstBook?.staff_id;
        const staffTrim = typeof rawStaff === 'string' ? rawStaff.trim() : '';
        const aptTimeSafe = safeTimeHHmm(aptTime);
        const aptDateSafe = safeDateYmd(aptDate);
        return {
            customer_id: customer!.id,
            service_id: firstBook?.item_id,
            staff_id: staffTrim || undefined,
            device_id: aptDevice || undefined,
            date: aptDateSafe,
            appointment_date: aptDateSafe,
            time: aptTimeSafe,
            appointment_time: aptTimeSafe,
            duration: totalDur || 30,
            // 14.10.2026 — Randevu brüt hizmet tutarı = indirim öncesi
            // subtotal. Fatura kesileceğinde brüt üzerinden hesaplanır;
            // indirim sonrası tutar (total) sadece cari bakiye/ekstre
            // tarafında kullanılır. Eski davranış indirim sonrası 0
            // yazıyordu → raporlarda "Rezervasyon Kalan" 0 görünüyordu.
            total_price: subtotal,
            status: aptStatus,
            notes: aptNotes,
            type: 'regular',
            is_package_session: false,
            treatment_degree: receiptTreatmentDegree.trim() || null,
            treatment_shots: receiptTreatmentShots.trim() || null,
        };
    };

    const hhmmToMin = (t: string): number | null => {
        const m = String(t ?? '').trim().match(/^(\d{1,2}):(\d{2})/);
        if (!m) return null;
        const hh = Number(m[1]); const mm = Number(m[2]);
        if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
        return hh * 60 + mm;
    };
    const minToHhmm = (m: number): string => {
        const n = Math.max(0, Math.min(23 * 60 + 59, Math.floor(m)));
        const hh = Math.floor(n / 60).toString().padStart(2, '0');
        const mm = (n % 60).toString().padStart(2, '0');
        return `${hh}:${mm}`;
    };

    const buildServiceAppointmentPayloads = (statusForCreate?: AppointmentStatus) => {
        const dateSafe = safeDateYmd(aptDate);
        const baseStart = hhmmToMin(safeTimeHHmm(aptTime)) ?? 9 * 60;
        const perStaffOffset = new Map<string, number>();
        const planned: Array<ReturnType<typeof buildAptPayload> & { sale_group_id?: string }> = [];
        const ancillaryProductNames =
            appointmentBookLines.length > 0 ? productLines.map((l) => l.name) : [];
        const productTag = buildAppointmentProductNotesTag(ancillaryProductNames);
        const mergeNotes = (base: string | undefined, withProduct: boolean) => {
            const parts = [typeof base === 'string' ? base.trim() : '', withProduct ? productTag : ''].filter(
                (p) => p.length > 0,
            );
            return parts.length ? parts.join(' | ') : undefined;
        };
        // Tek POS sepeti / tek fatura ziyareti: tüm hizmet satırları aynı sale_group_id.
        // Takvim ve POS yeniden açılışta HIGH LIGHT + HAND JELISH tek kart/sepet olur.
        const visitSaleGroupId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `grp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

        for (let idx = 0; idx < appointmentBookLines.length; idx++) {
            const line = appointmentBookLines[idx];
            const sid = String(line.staff_id ?? '').trim();
            const d =
                lineBookingDurations[idx] ??
                beautyBookedLineDurationMin(line.duration_min);
            const offset = sid ? (perStaffOffset.get(sid) ?? 0) : 0;
            const startMin = baseStart + offset;
            if (sid) perStaffOffset.set(sid, offset + d);
            const startHhmm = minToHhmm(startMin);
            planned.push({
                customer_id: customer!.id,
                service_id: line.item_id,
                staff_id: sid || undefined,
                device_id: aptDevice || undefined,
                date: dateSafe,
                appointment_date: dateSafe,
                time: startHhmm,
                appointment_time: startHhmm,
                duration: d,
                total_price: Number(line.original_unit_price ?? line.unit_price ?? 0) * Math.max(1, Number(line.qty ?? 1)),
                status: statusForCreate ?? aptStatus,
                notes: mergeNotes(aptNotes, idx === 0),
                type: 'regular',
                is_package_session: false,
                treatment_degree: receiptTreatmentDegree.trim() || null,
                treatment_shots: receiptTreatmentShots.trim() || null,
                sale_group_id: visitSaleGroupId,
            });
        }
        return planned;
    };

    const handleUpdateExistingAppointment = async () => {
        if (!existingAppointment?.id || updateExistingBusy) return;
        const wantsTerminal =
            aptStatus === AppointmentStatus.CANCELLED || aptStatus === AppointmentStatus.NO_SHOW;
        if (!assertBeautyAction(wantsTerminal ? canDeleteAppointment : canUpdateAppointment, tm)) return;
        const dbCompleted = appointmentStatusMatches(
            existingAppointment.status,
            AppointmentStatus.COMPLETED,
        );
        if (wantsTerminal && dbCompleted && customer) {
            const prevSt = String(existingAppointment.status ?? '');
            if (prevSt !== String(aptStatus)) {
                if (appointmentBookLines.length > 0 && !allBookLinesStaffed) {
                    openBookingBlockModal('staff');
                    return;
                }
                if (appointmentBookLines.length > 0 && activeSpecialists.length === 0) {
                    openBookingBlockModal('no_specialists');
                    return;
                }
                setUpdateExistingBusy(true);
                try {
                    await updateAppointment(existingAppointment.id, {
                        status: aptStatus,
                        notes: aptNotes?.trim() ? aptNotes : undefined,
                        treatment_degree: receiptTreatmentDegree.trim() || null,
                        treatment_shots: receiptTreatmentShots.trim() || null,
                    }, { skipReload: true });
                    toast.success(tm('bAppointmentUpdatedOk'));
                    setExistingEditBaselineFlush((f) => f + 1);
                    await refreshAppointmentsAfterBatch(
                        beautyAppointmentDateKey(existingAppointment) || safeDateYmd(aptDate),
                    );
                } catch (e: unknown) {
                    logger.crudError('AppointmentPOS', 'updateExistingAppointment', e);
                    const msg = extractTechnicalError(e);
                    openBookingBlockModal('api_error', msg || tm('bBookingErrorGeneric'));
                } finally {
                    setUpdateExistingBusy(false);
                }
                return;
            }
        }

        if (isExistingPaidComplete || !existingEditDirty) return;
        // 19.10.2026 — Sepet boş ama iptal durumunda (depozito korunarak)
        // güncelleme yapılabilmeli. canSave (cart.length > 0) kontrolünü
        // iptal durumunda bypass et.
        const isCancellingWithDeposit =
            aptStatus === AppointmentStatus.CANCELLED &&
            (Number(existingAppointment.deposit_amount) || 0) > 0;
        if (!canSave && !isCancellingWithDeposit && !canHardDeleteEmptyUnpaidVisit) return;
        const visitIdsForDelete = openedVisitAppointmentIdsRef.current.length > 0
            ? openedVisitAppointmentIdsRef.current
            : [String(existingAppointment.id)];
        const visitRowsForDelete = openedVisitAppointmentsRef.current.length > 0
            ? openedVisitAppointmentsRef.current
            : [existingAppointment];
        const unpaidVisitForDelete = visitLooksUnpaid && !visitPaymentCollected(visitRowsForDelete);
        const keptGuessIds = appointmentBookLines
            .map((line) => String(line.appointment_id ?? '').trim() || createdLineIdsRef.current.get(line.uid) || '')
            .filter(Boolean);
        const pendingDeleteIds = unpaidVisitAppointmentIdsToDelete(visitIdsForDelete, keptGuessIds);
        const wantsUnpaidHardDelete =
            unpaidVisitForDelete &&
            (canHardDeleteEmptyUnpaidVisit || pendingDeleteIds.length > 0) &&
            aptStatus !== AppointmentStatus.CANCELLED &&
            aptStatus !== AppointmentStatus.NO_SHOW;
        if (wantsUnpaidHardDelete && !assertBeautyAction(canDeleteAppointment, tm)) return;
        if (appointmentBookLines.length > 0 && !allBookLinesStaffed) {
            openBookingBlockModal('staff');
            return;
        }
        if (appointmentBookLines.length > 0 && activeSpecialists.length === 0) {
            openBookingBlockModal('no_specialists');
            return;
        }
        if (reservationBlocksSave) return;
        setUpdateExistingBusy(true);
        try {
            const enteredReservation = Math.max(0, Number(reservationAmount) || 0);
            const postReservation =
                shouldPostAppointmentReservation({
                    storedDeposit: storedReservation,
                    enteredAmount: enteredReservation,
                }) && reservationValidation.ok;
            const keepVisit =
                appointmentBookLines.length > 0 &&
                aptStatus !== AppointmentStatus.CANCELLED &&
                aptStatus !== AppointmentStatus.NO_SHOW;
            if (!keepVisit && canHardDeleteEmptyUnpaidVisit) {
                await deleteUnpaidAppointments(visitIdsForDelete);
                toast.success(tm('bUnpaidAppointmentDeletedOk'));
                onBack?.();
                return;
            }
            const statusForLines =
                postReservation &&
                keepVisit &&
                aptStatus !== AppointmentStatus.COMPLETED
                    ? AppointmentStatus.PRE_PAID
                    : aptStatus;
            const existingGroup = String(existingAppointment.sale_group_id ?? '').trim();
            const groupId = existingGroup || String(existingAppointment.id);
            const createdIds: string[] = [];
            const createdByUid = new Map<string, string>();
            if (keepVisit) {
                const baseStart = hhmmToMin(safeTimeHHmm(aptTime)) ?? 9 * 60;
                const perStaffOffset = new Map<string, number>();
                for (const line of appointmentBookLines) {
                    const sid = String(line.staff_id ?? '').trim();
                    const lineQty = Math.max(1, Number(line.qty ?? 1));
                    const lineDur = beautyBookedLineDurationMin(line.duration_min);
                    const offset = sid ? (perStaffOffset.get(sid) ?? 0) : 0;
                    const startMin = baseStart + offset;
                    if (sid) perStaffOffset.set(sid, offset + lineDur);
                    const linkedId = String(line.appointment_id ?? '').trim() || createdLineIdsRef.current.get(line.uid) || '';
                    if (linkedId) continue;
                    const lineTotal = Number(line.original_unit_price ?? line.unit_price ?? 0) * lineQty;
                    const newId = await createAppointment({
                        customer_id: customer!.id,
                        service_id: line.item_id,
                        staff_id: sid || undefined,
                        device_id: aptDevice || undefined,
                        date: safeDateYmd(aptDate),
                        appointment_date: safeDateYmd(aptDate),
                        time: minToHhmm(startMin),
                        appointment_time: minToHhmm(startMin),
                        duration: lineDur,
                        total_price: lineTotal,
                        status: statusForLines,
                        notes: aptNotes?.trim() ? aptNotes : undefined,
                        type: 'regular',
                        is_package_session: false,
                        treatment_degree: receiptTreatmentDegree.trim() || null,
                        treatment_shots: receiptTreatmentShots.trim() || null,
                        sale_group_id: groupId,
                        deposit_amount: 0,
                    }, { skipReload: true });
                    createdIds.push(newId);
                    createdByUid.set(line.uid, newId);
                    createdLineIdsRef.current.set(line.uid, newId);
                }
                if (createdByUid.size > 0) {
                    setCart((prev) => prev.map((line) => {
                        const linked = createdByUid.get(line.uid);
                        return linked ? { ...line, appointment_id: linked } : line;
                    }));
                }
            }
            const keptIds = [
                ...appointmentBookLines
                    .map((line) => String(line.appointment_id ?? '').trim() || createdByUid.get(line.uid) || createdLineIdsRef.current.get(line.uid) || '')
                    .filter(Boolean),
                ...createdIds,
            ];
            const deleteIds = unpaidVisitAppointmentIdsToDelete(visitIdsForDelete, keptIds);
            let paidDeleteBlocked = false;
            if (deleteIds.length > 0) {
                if (!unpaidVisitForDelete) {
                    paidDeleteBlocked = true;
                    toast.error(tm('bUnpaidAppointmentDeleteBlocked'));
                } else {
                    await deleteUnpaidAppointments(deleteIds, { remainingAppointmentIds: keptIds });
                    openedVisitAppointmentIdsRef.current = keptIds;
                    openedVisitAppointmentsRef.current = openedVisitAppointmentsRef.current.filter(
                        (row) => keptIds.includes(String(row.id ?? '').trim()),
                    );
                }
            }
            const existingStillKept = keptIds.includes(String(existingAppointment.id));
            const anchorId = existingStillKept
                ? String(existingAppointment.id)
                : (keptIds[0] || String(existingAppointment.id));
            const primaryLine =
                appointmentBookLines.find((line) => {
                    const linked = String(line.appointment_id ?? '').trim()
                        || createdByUid.get(line.uid)
                        || createdLineIdsRef.current.get(line.uid)
                        || '';
                    return linked === anchorId;
                })
                ?? appointmentBookLines[0];
            const primaryQty = Math.max(1, Number(primaryLine?.qty ?? 1));
            const primaryTotal = primaryLine
                ? Number(primaryLine.unit_price ?? 0) * primaryQty
                : total;
            if (keepVisit) {
                const siblingIds = keptIds.filter((id) => id !== anchorId);
                if (siblingIds.length > 0) {
                    await Promise.all(siblingIds.map((id) => {
                        const line = appointmentBookLines.find((row) => {
                            const linked = String(row.appointment_id ?? '').trim()
                                || createdByUid.get(row.uid)
                                || createdLineIdsRef.current.get(row.uid)
                                || '';
                            return linked === id;
                        });
                        const qty = Math.max(1, Number(line?.qty ?? 1));
                        const lineTotal = Number(line?.unit_price ?? 0) * qty;
                        return updateAppointment(id, {
                            sale_group_id: groupId,
                            status: statusForLines,
                            ...(line
                                ? {
                                    service_id: line.item_id,
                                    staff_id: line.staff_id?.trim() || undefined,
                                    total_price: lineTotal,
                                    duration: beautyBookedLineDurationMin(line.duration_min),
                                }
                                : {}),
                        }, { skipReload: true });
                    }));
                }
            }
            await updateAppointment(anchorId, {
                appointment_date: safeDateYmd(aptDate),
                appointment_time: safeTimeHHmm(aptTime),
                date: safeDateYmd(aptDate),
                time: safeTimeHHmm(aptTime),
                device_id: aptDevice || undefined,
                notes: aptNotes || undefined,
                status: statusForLines,
                total_price: primaryTotal,
                duration: appointmentBookLines.length <= 1
                    ? Math.max(1, Math.round(aptActualDurationMin || Number(primaryLine?.duration_min ?? existingAppointment.duration) || 30))
                    : beautyBookedLineDurationMin(primaryLine?.duration_min),
                staff_id: primaryLine?.staff_id?.trim() || undefined,
                service_id: primaryLine?.item_id,
                ...(existingGroup || createdIds.length > 0 || postReservation || deleteIds.length > 0
                    ? { sale_group_id: groupId }
                    : {}),
                treatment_degree: receiptTreatmentDegree.trim() || null,
                treatment_shots: receiptTreatmentShots.trim() || null,
            }, { skipReload: true });
            if (anchorId !== String(existingAppointment.id)) {
                try {
                    const nextApt = await beautyService.getAppointmentById(anchorId);
                    if (nextApt) onSelectAppointment?.(nextApt);
                } catch {
                    // parent eski id ile kalır; sepet kalan satırları korur
                }
            }
            if (postReservation && keepVisit) {
                await persistReservationDeposit(
                    keptIds,
                    { fatal: true, amount: enteredReservation },
                );
                setVisitStoredDeposits([enteredReservation]);
            }
            if (keptIds.length > 0) {
                openedVisitAppointmentIdsRef.current = [...new Set(keptIds)];
            }
            if (!paidDeleteBlocked) toast.success(tm('bAppointmentUpdatedOk'));
            setExistingEditBaselineFlush((f) => f + 1);
            await refreshAppointmentsAfterBatch(safeDateYmd(aptDate));
        } catch (e: unknown) {
            logger.crudError('AppointmentPOS', 'updateExistingAppointment', e);
            const msg = extractTechnicalError(e);
            if (String(msg || '').includes('UNPAID_APPOINTMENT_PAYMENT_COLLECTED')) {
                toast.error(tm('bUnpaidAppointmentDeleteBlocked'));
            } else {
                openBookingBlockModal('api_error', msg || tm('bBookingErrorGeneric'));
            }
        } finally {
            setUpdateExistingBusy(false);
        }
    };

    const runToolbarAppointmentCancel = useCallback(async () => {
        if (!existingAppointment?.id) return;
        if (!assertBeautyAction(canDeleteAppointment, tm)) return;
        setCancelAptBusy(true);
        try {
            const dayYmd =
                beautyAppointmentDateKey(existingAppointment) ||
                safeDateYmd(aptDate);
            let pool: BeautyAppointment[] = [];
            try {
                pool = await loadPosDayAppointments(dayYmd, existingAppointment.id);
            } catch {
                pool = [];
            }
            const targets = beautyCancelTargets(
                existingAppointment,
                pool.length > 0 ? pool : [existingAppointment],
            );
            // Toplam iptal edilen peşinat tutarını bilgilendirme için biriktir.
            let totalDepositRefunded = 0;
            let anyReservationCancelled = false;
            for (const sib of targets) {
                if (!sib?.id) continue;
                // 1) Önce reservation/peşinat sales fiş(ler)i ve ana satış fiş(ler)i
                //    iptal edilir → carideki kalan tutar + kasa çıkışı cariden düşer.
                //    Detaylar: `beautyService.cancelAppointmentWithRevert` içinde.
                try {
                    const revertResult = await beautyService.cancelAppointmentWithRevert(sib.id);
                    totalDepositRefunded += Number(revertResult?.depositAmountReverted ?? 0) || 0;
                    if (revertResult?.reservationSaleCancelled || revertResult?.mainSaleCancelled) {
                        anyReservationCancelled = true;
                    }
                } catch (revertErr) {
                    logger.crudError('AppointmentPOS', 'toolbarCancelAppointment: revert', revertErr);
                    // Reservation revert başarısız olsa bile appointment'ı iptal etmeyi dene
                    // (audit trail için status CANCELLED önemli).
                }
                // 2) Appointment status'unu CANCELLED yap.
                await updateAppointment(sib.id, {
                    status: AppointmentStatus.CANCELLED,
                    notes: aptNotes?.trim() ? aptNotes : undefined,
                }, { skipReload: true });
            }
            setAptStatus(AppointmentStatus.CANCELLED);
            // 3) Bilgilendirme toast'u:
            //    - Peşinat gerçek parayla alınmışsa → kasa çıkışı manuel yapılmalı
            //      (kasiyer bilgisi gerektiği için otomatik değil).
            //    - Rezervasyon sales fişi iptal edildiyse (linked_appointment_id dolu) →
            //      carideki kalan tutar da otomatik düşmüş oldu.
            if (totalDepositRefunded > 0) {
                const fmt = (n: number) => formatMoneyAmount(n);
                toast.success(
                    tm('bAptCancelRevertToast')
                        .replace('{deposit}', fmt(totalDepositRefunded))
                        .replace('{currency}', 'IQD'),
                    { duration: 7000 },
                );
                if (anyReservationCancelled) {
                    toast.warning(tm('bAptCancelManualKasCikis'), { duration: 8000 });
                }
            } else if (anyReservationCancelled) {
                toast.success(tm('bAptCancelReservationRevertedToast'), { duration: 6000 });
            } else {
                toast.success(tm('bAptCancelSuccessToast'));
            }
            setCancelAptConfirmOpen(false);
            setExistingEditBaselineFlush((f) => f + 1);
            await refreshAppointmentsAfterBatch(
                beautyAppointmentDateKey(existingAppointment) || safeDateYmd(aptDate),
            );
        } catch (e: unknown) {
            logger.crudError('AppointmentPOS', 'toolbarCancelAppointment', e);
            toast.error(extractTechnicalError(e) || tm('bBookingErrorGeneric'));
        } finally {
            setCancelAptBusy(false);
        }
    }, [existingAppointment, aptNotes, updateAppointment, tm, aptDate, canDeleteAppointment]);

    const resolveBeautyCashierName = () => resolveWriteCashierName(currentLoginCashierName());

    /**
     * Rezervasyon tutarını peşinat olarak yazar.
     * Hizmet fiyatına bölünmez. Kutu boşsa fiş kesilmez; tutar randevuda kalır.
     * Kutu işaretliyse ayrıca rezervasyon fişi kesilir. Tutar 0 ise hiçbir şey yazılmaz.
     */
    const persistReservationDeposit = async (
        appointmentIds: string[],
        opts?: {
            fatal?: boolean;
            amount?: number;
            existingFiche?: { id: string; invoiceNumber: string } | null;
        },
    ) => {
        const plan = planNewAppointmentDeposit({
            lines: appointmentBookLines.map((line) => ({
                type: line.type,
                name: line.name,
                code: line.code,
                itemId: line.item_id,
                unitPrice: Number(line.original_unit_price ?? line.unit_price) || 0,
                qty: line.qty,
            })),
            discountPercent: discount,
            reservationAmount: opts?.amount ?? reservationAmount,
            cutReceipt: reservationCreateReceipt,
        });
        if (!plan.recordCustomerAdvance || !customer?.id || !appointmentIds[0]) return plan;

        // Aynı tutar bu kasada az önce yazıldıysa ikinci kez yazma.
        // Kalan tahsilat (ör. 90.000) depozito (20.000) değildir; onu atlama.
        const sameDepositAlreadyPosted =
            Math.abs(checkoutAdvanceAmountRef.current - plan.depositAmount) <= 0.01;
        if (!sameDepositAlreadyPosted) {
            let cashRegisterId: string | undefined;
            let cashRegisterCode: string | undefined;
            let cashRegisterName: string | undefined;
            try {
                const kasalar = await fetchKasalar({ aktif: true });
                const kasa = kasalar[0];
                if (kasa?.id) {
                    cashRegisterId = String(kasa.id);
                    cashRegisterCode = kasa.kasa_kodu || undefined;
                    cashRegisterName = kasa.kasa_adi || undefined;
                }
            } catch (kasaErr) {
                logger.warn('AppointmentPOS', 'rezervasyon kasası bulunamadı', kasaErr);
            }
            try {
                await recordAdvance({
                    customerId: customer.id,
                    amount: plan.depositAmount,
                    paymentMethod: 'cash',
                    currency: reservationCurrency,
                    cashRegisterId,
                    cashRegisterCode,
                    cashRegisterName,
                    notes:
                        `${tm('bReservationAmount')} · ${tm('bAppointmentNo') || 'Randevu'} ${appointmentIds[0]}`.slice(
                            0,
                            250,
                        ),
                    userId: currentLoginUserId?.() ?? undefined,
                    userName: currentLoginCashierName() || undefined,
                    appointmentId: appointmentIds[0],
                });
                checkoutAdvanceAmountRef.current = Math.max(
                    checkoutAdvanceAmountRef.current,
                    plan.depositAmount,
                );
            } catch (avansErr) {
                logger.error('AppointmentPOS', 'recordAdvance failed', avansErr);
                if (opts?.fatal) throw avansErr;
                const msg = avansErr instanceof Error ? avansErr.message : String(avansErr);
                toast.error(
                    (tm('bAvansFailed') || 'Rezervasyon tutarı kaydı başarısız').replace('{message}', msg),
                );
            }
        }

        let fiche = opts?.existingFiche ?? null;
        if (plan.cutReservationReceipt && !fiche?.invoiceNumber) {
            try {
                const created = await beautyService.createSale(
                    {
                        customer_id: customer.id,
                        customer_name: customer.name,
                        subtotal: plan.depositAmount,
                        discount: 0,
                        tax: 0,
                        total: plan.depositAmount,
                        payment_method: 'cash',
                        payment_status: 'paid',
                        paid_amount: plan.depositAmount,
                        remaining_amount: 0,
                        notes: tm('bReservationSaleNote')
                            || `Rezervasyon peşinatı — ${plan.depositAmount}`,
                    },
                    [],
                    {
                        skipErpAndLoyalty: true,
                        isDeposit: true,
                        linkedAppointmentId: appointmentIds[0],
                    },
                );
                const saleId = String(created?.id ?? '').trim();
                const invoiceNumber = String(created?.invoiceNumber ?? '').trim();
                if (saleId && invoiceNumber) fiche = { id: saleId, invoiceNumber };
            } catch (ficheErr) {
                logger.warn('AppointmentPOS', 'rezervasyon fişi kesilemedi', ficheErr);
                toast.warning(tm('bReservationSaleFailed') || 'Rezervasyon fişi kesilemedi');
            }
        }

        const depositDate = new Date().toISOString();
        // Ziyaret grubu: peşinat fişi id'si varsa onu kullan; yoksa ilk randevu id.
        // Tüm hizmet satırları aynı sale_group_id alır → tahta/POS tek fatura gibi birleşir.
        const visitSaleGroupId = String(fiche?.id ?? appointmentIds[0] ?? '').trim();
        await Promise.all(
            appointmentIds.map((id, idx) => updateAppointment(id, {
                deposit_amount: plan.depositByAppointment[idx] ?? 0,
                deposit_date: depositDate,
                deposit_provider: 'pos',
                ...(visitSaleGroupId ? { sale_group_id: visitSaleGroupId } : {}),
                ...(idx === 0 && fiche?.invoiceNumber
                    ? {
                        deposit_sale_id: fiche.id,
                        deposit_sale_fiche_no: fiche.invoiceNumber,
                    }
                    : {}),
            }, { skipReload: true })),
        );
        const advanceLanded =
            sameDepositAlreadyPosted
            || Math.abs(checkoutAdvanceAmountRef.current - plan.depositAmount) <= 0.01
            || checkoutAdvanceAmountRef.current + 0.004 >= plan.depositAmount;
        if (advanceLanded) {
            toast.success(
                tm('bReservationRecordedToast')
                    .replace('{amount}', fmt(plan.depositAmount))
                    .replace('{currency}', reservationCurrency),
                { duration: 5000 },
            );
        }
        return plan;
    };

    const handleBookOnly = async () => {
        if (!assertBeautyAction(canCreateAppointment, tm)) return;
        if (isExistingPaidComplete) {
            toast.info(tm('bPaymentAlreadyReceived'));
            return;
        }
        if (!canSave || !canBookAptWithReservation) return;
        if (bookingSubmitRef.current) return;
        bookingSubmitRef.current = true;
        checkoutAdvanceAmountRef.current = 0;
        setBookingBusy(true);
        try {
            // Rezervasyon tutarı peşinattır. Hizmet fiyatına bölünmez.
            // Kutu boş olsa da tutar randevuda, cari avansta ve kasada durur.
            // Kutu işaretliyse ayrıca rezervasyon fişi kesilir.
            const reservationForSubmit = Math.max(0, Number(reservationAmount) || 0);
            const reservationPlan = planNewAppointmentDeposit({
                lines: appointmentBookLines.map((line) => ({
                    type: line.type,
                    name: line.name,
                    code: line.code,
                    itemId: line.item_id,
                    unitPrice: Number(line.original_unit_price ?? line.unit_price) || 0,
                    qty: line.qty,
                })),
                discountPercent: discount,
                reservationAmount: reservationForSubmit,
                cutReceipt: reservationCreateReceipt,
            });
            const hasReservation = reservationPlan.recordCustomerAdvance && reservationValidation.ok;
            const statusForCreate = hasReservation
                ? AppointmentStatus.PRE_PAID
                : (aptStatus ?? AppointmentStatus.SCHEDULED);
            const planned = buildServiceAppointmentPayloads(statusForCreate).map((p, idx) => {
                if (!hasReservation) return p;
                return {
                    ...p,
                    deposit_amount: reservationPlan.depositByAppointment[idx] ?? 0,
                    deposit_date: new Date().toISOString(),
                    deposit_provider: 'pos' as const,
                };
            });
            const createdIds: string[] = [];
            for (const p of planned) {
                createdIds.push(await createAppointment(p, { skipReload: true }));
            }
            if (hasReservation && customer?.id && createdIds[0]) {
                await persistReservationDeposit(createdIds, { fatal: true });
            }
            const productLines = cart.filter((l) => l.type === 'product');
            if (productLines.length > 0 && createdIds[0]) {
                const prodGross = productLines.reduce((s, l) => s + l.unit_price * l.qty, 0);
                await beautyService.createSale(
                    {
                        customer_id: customer!.id,
                        customer_name: customer?.name,
                        subtotal: prodGross,
                        discount: 0,
                        tax: 0,
                        total: prodGross,
                        payment_method: 'pending',
                        payment_status: 'pending',
                        paid_amount: 0,
                        remaining_amount: prodGross,
                        notes: buildBeautySaleNotesWithAppointmentLink(aptNotes?.trim() || undefined, createdIds[0]),
                    },
                    productLines.map((line) => ({
                        item_type: 'product' as const,
                        item_id: line.item_id,
                        name: line.name,
                        quantity: line.qty,
                        unit_price: line.unit_price,
                        discount: 0,
                        total: line.unit_price * line.qty,
                        staff_id: line.staff_id ?? null,
                        commission_amount: 0,
                    })),
                    { skipErpAndLoyalty: true },
                );
            }
            const receiptSettings = await getReceiptSettings(receiptFirmNr).catch((): ReceiptSettings => ({}));
            const payLang: KitchenReceiptLocale = isKitchenReceiptLocale(uiLanguage) ? uiLanguage : 'tr';
            const bookingSale: Sale = {
                id: `APT-${Date.now()}`,
                receiptNumber,
                date: getPosNow().toISOString(),
                customerId: customer!.id,
                customerName: customer?.name,
                items: beautyLinesToReceiptItems(cart, payLang, receiptSettings, products, specialists),
                subtotal,
                discount: discAmt,
                total,
                paymentMethod: 'pending',
                cashier: resolveBeautyCashierName(),
                notes: aptNotes?.trim() || undefined,
                beautyDeviceName: resolveBeautyDeviceLabel(aptDevice, devices) || undefined,
                beautyTreatmentDegree: receiptTreatmentDegree.trim() || undefined,
                beautyTreatmentShots: receiptTreatmentShots.trim() || undefined,
            };
            setReceiptBannerKind('appointment');
            setReceiptHeaderBanner(tm('bAppointmentReceiptBanner'));
            setCompletedSale(bookingSale);
            setCompletedPaymentData({
                payments: hasReservation
                    ? [{
                        method: 'cash',
                        amount: reservationPlan.depositAmount,
                        currency: reservationCurrency,
                    }]
                    : [],
                totalPaid: hasReservation ? reservationPlan.depositAmount : 0,
                change: 0,
                language: payLang,
            });
            setReceiptPrintImmediately(false);
            clearCart();
            void generateNewReceiptNumber();
            setShowReceiptModal(true);
            toast.success(tm('bAppointmentCreated'));
            await refreshAppointmentsAfterBatch(safeDateYmd(aptDate));
        } catch (e: unknown) {
            logger.crudError('AppointmentPOS', 'bookAppointment', e);
            const msg = extractTechnicalError(e);
            openBookingBlockModal('api_error', msg || tm('bBookingErrorGeneric'));
        } finally {
            bookingSubmitRef.current = false;
            setBookingBusy(false);
        }
    };

    /** Randevu Oluştur — eksikleri modalda göster */
    const tryBookAppointment = () => {
        if (!assertBeautyAction(canCreateAppointment, tm)) return;
        if (bookingBusy || bookingSubmitRef.current) return;
        if (!customer) {
            openBookingBlockModal('customer');
            return;
        }
        if (appointmentBookLines.length === 0) {
            openBookingBlockModal('service');
            return;
        }
        if (activeSpecialists.length === 0) {
            openBookingBlockModal('no_specialists');
            return;
        }
        if (!allBookLinesStaffed) {
            openBookingBlockModal('staff');
            return;
        }
        void handleBookOnly();
    };

    const tryOpenPay = () => {
        const canPay = existingAppointment?.id
            ? canExecuteAppointment || canUpdateAppointment
            : canExecuteAppointment || canCreateAppointment;
        if (!assertBeautyAction(canPay, tm)) return;
        if (bookingBusy || bookingSubmitRef.current) return;
        if (isExistingPaidComplete) {
            toast.info(tm('bPaymentAlreadyReceived'));
            return;
        }
        if (!customer) {
            openBookingBlockModal('customer');
            return;
        }
        if (!billableCart.length) return;
        if (appointmentBookLines.length > 0 && activeSpecialists.length === 0) {
            openBookingBlockModal('no_specialists');
            return;
        }
        if (appointmentBookLines.length > 0 && !allBookLinesStaffed) {
            openBookingBlockModal('staff');
            return;
        }
        checkoutAdvanceAmountRef.current = 0;
        setShowPay(true);
    };

    const tryUpdateExistingAppointment = () => {
        const wantsTerminal =
            aptStatus === AppointmentStatus.CANCELLED || aptStatus === AppointmentStatus.NO_SHOW;
        if (!assertBeautyAction(wantsTerminal ? canDeleteAppointment : canUpdateAppointment, tm)) return;
        if (updateExistingBusy || bookingBusy || bookingSubmitRef.current) return;
        if (!existingAppointment?.id) return;
        const terminalFromCompleted =
            (aptStatus === AppointmentStatus.CANCELLED || aptStatus === AppointmentStatus.NO_SHOW) &&
            appointmentStatusMatches(existingAppointment.status, AppointmentStatus.COMPLETED) &&
            String(existingAppointment.status ?? '') !== String(aptStatus);
        if (isExistingPaidComplete && !terminalFromCompleted) return;
        if (!existingEditDirty && !terminalFromCompleted) return;
        if (reservationBlocksSave) return;
        if (!customer) {
            openBookingBlockModal('customer');
            return;
        }
        // 19.10.2026 — Hizmet iptal edilip sepet boşaldığında ve sadece depozito
        // kaldığında randevu otomatik iptal edilir. Kullanıcı isteği: "Randevuda
        // hizmeti iptal edip güncellediğimde sadece depozito kaldığında iptal
        // edilmiş randevu olacak, depozito tutarı tek kalacak."
        if (!cart.length && !terminalFromCompleted) {
            const hasDeposit = (Number(existingAppointment.deposit_amount) || 0) > 0;
            if (hasDeposit) {
                // Depozito var ama hizmet kaldırıldı → otomatik iptal
                setAptStatus(AppointmentStatus.CANCELLED);
                toast.info(tm('bServiceRemovedDepositOnly') || 'Hizmet kaldırıldı, randevu iptal edildi. Depozito korunuyor.');
                // İptal güncellemeye devam et
            } else if (canHardDeleteEmptyUnpaidVisit) {
                void handleUpdateExistingAppointment();
                return;
            } else {
                if (existingAppointment?.id) toast.error(tm('bUnpaidAppointmentDeleteBlocked'));
                return;
            }
        }
        if (appointmentBookLines.length > 0 && activeSpecialists.length === 0) {
            openBookingBlockModal('no_specialists');
            return;
        }
        if (appointmentBookLines.length > 0 && !allBookLinesStaffed) {
            openBookingBlockModal('staff');
            return;
        }
        void handleUpdateExistingAppointment();
    };

    /** Ödeme modalı: hesabı kapatmadan ön fiş (Restoran POS ile aynı) */
    const handlePrintDraftFromPaymentModal = async (ctx: POSPaymentModalDraftContext) => {
        let paymentMethod = 'cash';
        if (ctx.payments.length > 0) {
            const exchangeRates: Record<string, number> = { IQD: 1, USD: 1310, EUR: 1450 };
            const methodTotals: Record<string, number> = { cash: 0, card: 0, veresiye: 0 };
            ctx.payments.forEach((payment) => {
                const amountInIQD = payment.amount * (exchangeRates[payment.currency] || 1);
                let method: string = String(payment.method);
                if (method === 'gateway') method = 'card';
                methodTotals[method] = (methodTotals[method] || 0) + amountInIQD;
            });
            paymentMethod = Object.keys(methodTotals).reduce((a, b) =>
                (methodTotals[a] ?? 0) > (methodTotals[b] ?? 0) ? a : b
            );
        }

        try {
            invalidateReceiptSettingsCache();
            const receiptSettings = await getReceiptSettings(receiptFirmNr).catch((): ReceiptSettings => ({}));
            const lang: KitchenReceiptLocale = isKitchenReceiptLocale(ctx.receiptLanguage) ? ctx.receiptLanguage : 'tr';

            const sale: Sale = {
                id: `DRAFT-${Date.now()}`,
                receiptNumber,
                date: getPosNow().toISOString(),
                customerId: customer?.id,
                customerName: customer?.name,
                items: beautyLinesToReceiptItems(cart, lang, receiptSettings, products, specialists),
                subtotal,
                discount: discAmt + ctx.discount,
                total: ctx.finalTotal,
                paymentMethod,
                cashier: resolveBeautyCashierName(),
                beautyDeviceName: resolveBeautyDeviceLabel(aptDevice, devices) || undefined,
                beautyTreatmentDegree: receiptTreatmentDegree.trim() || undefined,
                beautyTreatmentShots: receiptTreatmentShots.trim() || undefined,
                notes:
                    lang === 'en'
                        ? 'Interim bill'
                        : lang === 'ar'
                          ? 'حساب مبدئي'
                          : lang === 'ku'
                            ? 'وەسڵی پێشووەختە'
                            : 'Ön hesap',
            };

            const companyName =
                receiptSettings.companyName?.trim()
                || selectedFirm?.title?.trim()
                || selectedFirm?.name?.trim()
                || 'RetailEX';
            const html = buildRestaurantAdisyonHtml({
                sale,
                ctx: {
                    payments: ctx.payments,
                    totalPaid: ctx.totalPaid,
                    change: ctx.change,
                    remaining: ctx.remaining,
                    finalTotal: ctx.finalTotal,
                    discount: ctx.discount,
                },
                companyName,
                logoDataUrl: receiptSettings.logoDataUrl,
                companyAddress: receiptSettings.companyAddress,
                companyPhone: receiptSettings.companyPhone,
                companyTaxOffice: receiptSettings.companyTaxOffice,
                companyTaxNumber: receiptSettings.companyTaxNumber,
                firmTitle: selectedFirm?.title?.trim() || selectedFirm?.name?.trim() || '',
                locale: lang,
            });
            await printRestaurantHtmlNoPreview(html);
            toast.success('Ön fiş yazıcıya gönderildi');
        } catch (e: unknown) {
            logger.crudError('AppointmentPOS', 'draftReceiptPrint', e);
            toast.error('Yazdırma başarısız');
        }
    };

    /**
     * Sekme çubuğundaki "Yazdır" butonu: sepette en az 1 satır varsa DB/ödeme
     * yazmadan yalnızca taslak (ara) fişi yazıcıya gönderir. Restaurant POS'taki
     * `printDraft` davranışıyla aynı semantik — müşteri ödemeyi henüz tamamlamadı.
     */
    const handlePrintDraftFromTabbar = useCallback(async () => {
        if (billableCart.length === 0) {
            toast.error(tm('bEmptyCartHint') || 'Sepet boş');
            return;
        }
        try {
            invalidateReceiptSettingsCache();
            const receiptSettings = await getReceiptSettings(receiptFirmNr).catch((): ReceiptSettings => ({}));
            const lang: KitchenReceiptLocale = isKitchenReceiptLocale(uiLanguage) ? uiLanguage : 'tr';

            const sale: Sale = {
                id: `DRAFT-TABBAR-${Date.now()}`,
                receiptNumber,
                date: getPosNow().toISOString(),
                customerId: customer?.id,
                customerName: customer?.name,
                items: beautyLinesToReceiptItems(cart, lang, receiptSettings, products, specialists),
                subtotal,
                discount: discAmt,
                total,
                paymentMethod: 'cash',
                cashier: resolveBeautyCashierName(),
                beautyDeviceName: resolveBeautyDeviceLabel(aptDevice, devices) || undefined,
                beautyTreatmentDegree: receiptTreatmentDegree.trim() || undefined,
                beautyTreatmentShots: receiptTreatmentShots.trim() || undefined,
                notes:
                    lang === 'en'
                        ? 'Interim bill'
                        : lang === 'ar'
                          ? 'حساب مبدئي'
                          : lang === 'ku'
                            ? 'وەسڵی پێشووەختە'
                            : 'Ön hesap',
            };

            const companyName =
                receiptSettings.companyName?.trim()
                || selectedFirm?.title?.trim()
                || selectedFirm?.name?.trim()
                || 'RetailEX';
            const html = buildRestaurantAdisyonHtml({
                sale,
                ctx: {
                    payments: [],
                    totalPaid: 0,
                    change: 0,
                    remaining: total,
                    finalTotal: total,
                    discount: discAmt,
                },
                companyName,
                logoDataUrl: receiptSettings.logoDataUrl,
                companyAddress: receiptSettings.companyAddress,
                companyPhone: receiptSettings.companyPhone,
                companyTaxOffice: receiptSettings.companyTaxOffice,
                companyTaxNumber: receiptSettings.companyTaxNumber,
                firmTitle: selectedFirm?.title?.trim() || selectedFirm?.name?.trim() || '',
                locale: lang,
            });
            await printRestaurantHtmlNoPreview(html);
            toast.success(tm('toastPrintSent') || 'Yazıcıya gönderildi');
        } catch (e: unknown) {
            logger.crudError('AppointmentPOS', 'tabbarDraftPrint', e);
            toast.error(tm('printFailed') || 'Yazdırma başarısız');
        }
    }, [
        cart, billableCart, customer, subtotal, discAmt, total, receiptNumber, products, specialists,
        aptDevice, devices, receiptTreatmentDegree, receiptTreatmentShots, uiLanguage,
        receiptFirmNr, selectedFirm, tm,
    ]);

    const handlePayComplete = async (paymentData: any) => {
        if (isExistingPaidComplete) {
            setShowPay(false);
            toast.info(tm('bPaymentAlreadyReceived'));
            return;
        }
        if (checkoutSubmitRef.current) return;
        checkoutSubmitRef.current = true;
        try {
            if (!canSave) return;
            /**
             * Peşinatlı ön ödeme modu: mode === 'prePayment' ve ödeme satırları
             * arasında `pesinatli` var. Randevu hizmet verilmedi olarak işaretlenir
             * (`IN_PROGRESS` = "başladı"); stok/sarf düşümü YOK. Hizmet verildiğinde
             * ayrıca "Hizmet Tamamlandı" akışı çalıştırılır.
             *
             * Standart ödeme (cash/card/veresiye) → randevu `COMPLETED` olur,
             * mevcut davranış korunur.
             */
            const isPesinatliPrePayment = Boolean(
                paymentData && paymentData.mode === 'prePayment' && paymentData.hasPesinatli === true,
            );
            /**
             * skipInvoice — POSPaymentModal'daki "Satış faturası oluşturulsun mu?"
             * checkbox'ı kaldırıldığında (`createInvoiceWithDeposit=false`)
             * `true` gelir. Fişsiz avans modu (04.10.2026 güncel karar):
             *   - POSPaymentModal `onAvansRecorded` callback'ini ÇAĞIRDI
             *     → avans + cari bakiye + kasa hareketi yazıldı
             *     (`recordAdvance`).
             *   - Burada `updateAppointment` / `createAppointment` YİNE
             *     ÇALIŞIR → randevu DB'ye yazılır; mevcut randevuda
             *     `deposit_amount` (avans tutarı) alanı `recordAdvance`
             *     tarafından ayrıca güncellenebilir olsa da rezervasyon
             *     sales fişi oluşturulmadığı için `deposit_sale_fiche_no`
             *     / `deposit_sale_id` BOŞ kalır.
             *   - `rex_*_sales` tablosuna ayrı rezervasyon sales fişi
             *     YAZILMAZ (aşağıdaki `shouldRecordReservation` ve ana
             *     `if (!skipInvoice)` scope'ları tarafından koşullu).
             *   - Ana satış fişi (services/salesAPI.createSale) ve ERP
             *     sync atlanır, Receipt80mm modalı gösterilmez.
             * Sonuç: DB'de avans + cari + kasa + randevu deposit kayıtları
             * oluşur; sales/invoice fişi YAZILMAZ. Hizmet verildiğinde
             * `beautyService.collectAppointmentRemainder` kalan + avansı
             * birleştirip tek fiş yazar.
             */
            const skipInvoice = paymentData?.skipInvoice === true;
            /**
             * Fişsiz avans modunda randevuya yansıyacak deposit tutarı.
             * Standart yol: randevu panelindeki "Rezervasyon Tutarı" inputu
             * (`reservationAmount`). Ancak kullanıcı bu inputu doldurmadan
             * doğrudan POS modal'a geçip peşinat öderse, fiilen ödenen tutar
             * POS `paymentData.payments` içinde — bu durumda deposit
             * `reservationAmt=0` kalır ve randevuya yansımaz (Bug 17,
             * 04.10.2026).
             *
             * skipInvoice=true ise (avans + cari + kasa + randevuya yansıt,
             * satış fişi YOK): `effectiveDepositAmt` = POS'ta ödenen peşinat
             * (veresiye hariç, pesinatli satır hariç — sadece cash/card/
             * transfer). Bu, `recordAdvance` randevu güncellemesi yapmasa
             * bile burada `updateAppointment`'a yazılır.
             */
            const payRowsForDeposit = Array.isArray(paymentData?.payments)
                ? paymentData.payments
                : [];
            const paidNowInBase = payRowsForDeposit.reduce(
                (s: number, p: { method?: string; amount?: number }) => {
                    const m = String(p?.method ?? '');
                    if (m === 'veresiye' || m === 'pesinatli') return s;
                    return s + Math.max(0, Number(p?.amount) || 0);
                },
                0,
            );
            const effectiveDepositAmt = isPesinatliPrePayment && skipInvoice
                ? Math.max(0, paidNowInBase)
                : Math.max(0, reservationAmount || 0);
            /**
             * Bug 2 düzeltmesi — gelecekteki randevu tarihi için status her
             * zaman SCHEDULED kalmalı; hizmet henüz verilmedi, "başladı"
             * anlamına gelmez. Örnek: 02.10.2026'da 05.10.2026 için randevu
             * oluşturuluyor → eski kod `in_progress` yazıyordu (sarı rozet).
             * Doğru davranış: tarih gelene kadar Planlandı rozeti.
             *
             * Bug 15 düzeltmesi — bugünün tarihli randevuda peşinatlı ödeme
             * alındığında status her zaman PRE_PAID olmalı, IN_PROGRESS değil.
             * Eski kod IN_PROGRESS yazıyordu; sağ panelde "Başladı (Mevcut)"
             * butonu seçili geliyordu. Oysa peşinat = "hizmet henüz
             * başlamadı, sadece ön ödeme alındı" → randevu detay panelinde
             * "Ön Ödeme Alındı" butonu seçili olmalı. Müşteri geldi ve hizmet
             * başladığında kullanıcı manuel olarak "Başladı"ya geçirir.
             */
            const aptDateYmd = safeDateYmd(aptDate);
            const todayYmd = new Date().toISOString().slice(0, 10);
            // Peşinat hizmeti kapatmaz. Satış fişi ve tahsilat kapanınca
            // randevu tarihi gelecekte olsa da tamamlanır.
            const finalAptStatus = appointmentStatusAfterPosPayment({
                appointmentDate: aptDateYmd,
                today: todayYmd,
                prepaymentOnly: isPesinatliPrePayment || skipInvoice,
            });
            setAptStatus(finalAptStatus);
            const storedAppointmentIds = new Set(
                appointments.map((row) => String(row.id ?? '').trim()).filter(Boolean),
            );
            const persistedLineAppointmentIds = [
                ...appointmentBookLines.map((line) => String(line.appointment_id ?? '').trim()),
                ...openedVisitAppointmentIdsRef.current,
            ].filter((id) => id && storedAppointmentIds.has(id));
            const checkoutLinkedAppointmentId = resolveBeautyCheckoutLinkedAppointmentId({
                existingAppointmentId: existingAppointment?.id,
                lineAppointmentIds: persistedLineAppointmentIds,
                knownAppointmentIds: storedAppointmentIds.size > 0 ? storedAppointmentIds : null,
            });
            let serviceSaleAlreadyPosted = false;
            if (!isPesinatliPrePayment && !skipInvoice && checkoutLinkedAppointmentId) {
                const posted = await beautyService.appointmentIdsWithPostedServiceSale([
                    checkoutLinkedAppointmentId,
                    ...persistedLineAppointmentIds,
                ]);
                serviceSaleAlreadyPosted = posted.length > 0;
            }
            // Hizmet fişi zaten kasa ve satışa yazıldıysa ikinci fiş açılmaz.
            // Randevu yine tamamlanır; gelecek tarih bu kapanışı engellemez.
            if (serviceSaleAlreadyPosted && checkoutLinkedAppointmentId) {
                const closeIds = beautyVisitAppointmentIdsForStatus({
                    primaryId: checkoutLinkedAppointmentId,
                    lineAppointmentIds: persistedLineAppointmentIds,
                    saleGroupId: existingAppointment?.sale_group_id ?? checkoutLinkedAppointmentId,
                    pool: appointments,
                });
                await beautyService.closePaidBeautyVisit({ appointmentIds: closeIds });
                setAptStatus(AppointmentStatus.COMPLETED);
                let greenIds: string[] = [];
                try {
                    greenIds = await beautyService.completeLinkedReservationsForGreen(checkoutLinkedAppointmentId);
                } catch (linkErr: unknown) {
                    logger.warn('AppointmentPOS', 'bağlı rezervasyon yeşil durumu yazılamadı', linkErr);
                }
                patchSchedulerAppointmentsInPlace([
                    ...closeIds.map((id) => ({ id, status: AppointmentStatus.COMPLETED })),
                    ...greenIds.map((id) => ({ id, status: AppointmentStatus.COMPLETED })),
                ]);
                clearCart();
                void generateNewReceiptNumber();
                setShowPay(false);
                toast.info(tm('bPaymentAlreadyReceived'));
                notifyPosSaleSuccess();
                return;
            }

            // ── Rezervasyon tutarı → ayrı ön ödeme sales kaydı ──
            // Eğer rezervasyon tutarı girildiyse + peşinatlı ön ödeme modunda
            // → sadece rezervasyon tutarı kadar ayrı bir sales fiş oluşturulur,
            // bu fiş appointment.deposit_amount + deposit_sale_fiche_no alanlarına
            // yazılır. Stok/sarf düşümü YOK (hizmet henüz verilmedi).
            //
            // skipInvoice=true ise ayrı bir rezervasyon sales fişi YAZILMAZ —
            // kullanıcı "fatura oluşturulsun mu?"yu kaldırdı, avans zaten
            // `onAvansRecorded` → `recordAdvance` ile caride. Çift fiş olmaz.
            let reservationSaleId: string | null = null;
            let reservationSaleFicheNo: string | null = null;
            const reservationAmt = Math.max(0, reservationAmount || 0);
            // skipInvoice modunda (fatura oluşturma) deposit tutarı
            // POS'ta fiilen ödenen peşinat olur (reservationAmount inputu
            // boş olsa bile); aksi durumda randevu panelindeki rezervasyon
            // tutarı kullanılır. effectiveDepositAmt yukarıda hesaplandı.
            const shouldRecordReservation =
                reservationCreateReceipt
                && isPesinatliPrePayment
                && !skipInvoice
                && reservationAmt > 0
                && !!customer?.id;
            if (shouldRecordReservation) {
                try {
                    const resPayRows = Array.isArray(paymentData.payments)
                        ? paymentData.payments
                        : [];
                    const resPaidNow = Math.min(
                        reservationAmt,
                        resPayRows.reduce(
                            (s: number, p: { amount?: number }) => s + Math.max(0, Number(p?.amount) || 0),
                            0,
                        ),
                    );
                    // Rezervasyon fişi hangi randevuya bağlı? Yeni oluşturulacaksa
                    // aşağıda `createAppointment` çağrısı sonrası yazacağız; mevcut
                    // randevuda doğrudan id'yi kullanırız. Henüz appointment id yoksa
                    // (yeni akış) bu reservation fişine bağlantıyı sonradan
                    // updateAppointment ile iliştireceğiz — `deposit_sale_id` kolonu.
                    const resLinkedApptId = existingAppointment?.id || null;
                    const resResult = await beautyService.createSale(
                        {
                            customer_id: customer!.id,
                            customer_name: customer?.name,
                            subtotal: reservationAmt,
                            discount: 0,
                            tax: 0,
                            total: reservationAmt,
                            payment_method:
                                (resPayRows[0]?.method as string | undefined) || 'cash',
                            payment_status: 'paid',
                            paid_amount: resPaidNow,
                            remaining_amount: Math.max(0, reservationAmt - resPaidNow),
                            notes: tm('bReservationSaleNote') || `Rezervasyon ön ödeme — ${reservationAmt.toLocaleString('tr-TR')} IQD`,
                            payments: resPayRows,
                        },
                        [], // ayrı sales; cart satırları bu fişe GIRMEZ (stok düşümü yok)
                        {
                            skipErpAndLoyalty: true,
                            // Migration 192 — peşinat/parent/sale_group belliktası:
                            // * linked_appointment_id: mevcut randevuya bağ
                            // * is_deposit:  true  (bu raporaki fiş bir ön ödeme)
                            linkedAppointmentId: resLinkedApptId,
                            isDeposit: true,
                            // Yeni randevu akışında appointment ID henüz yok;
                            // aşağıdaki updateAppointment çağrısında deposit_sale_id
                            // ile bu reservationSaleId appointment'a geri yazılacak.
                        },
                    );
                    reservationSaleId =
                        String((resResult as any)?.id ?? '') || null;
                    reservationSaleFicheNo =
                        // beautyService.createSale { id, invoiceNumber } döndürür
                        // (Promise<string> değil). Önceden obje property
                        // erişimi undefined dönüyordu ve bu alanlar her iki
                        // yerde null kalıyordu → randevuya deposit_*
                        // alanları yazılmıyordu.
                        String((resResult as any)?.invoiceNumber ?? (resResult as any)?.fiche_no ?? (resResult as any)?.receiptNumber ?? '') ||
                        null;
                } catch (resErr: unknown) {
                    logger.error('AppointmentPOS', 'handlePayComplete: reservation sale failed', resErr);
                    toast.error(tm('bReservationSaleFailed') || 'Rezervasyon ön ödemesi kaydedilemedi');
                    return;
                }
            }
            if (isBlockNegativeStockSaleEnabled()) {
                const productLines = cart.filter((l) => l.type === 'product');
                if (productLines.length > 0) {
                    const currentProducts = useProductStore.getState().products;
                    const demand = productLines.map((l) => {
                        const product = currentProducts.find((x) => x.id === l.item_id);
                        return {
                            productId: String(l.item_id),
                            name: l.name || product?.name,
                            quantity: Math.max(0, Number(l.qty ?? 0)),
                            availableStock: Number(product?.stock ?? 0),
                            isService: product?.isService,
                            materialType: product?.materialType,
                        };
                    });
                    const hits = findInsufficientStockHits(demand);
                    if (hits.length > 0) {
                        toast.error(formatInsufficientStockMessage(hits, tm));
                        return;
                    }
                }
            }
            if (appointmentBookLines.length > 0 && !allBookLinesStaffed) {
                setShowPay(false);
                openBookingBlockModal('staff');
                return;
            }
            if (appointmentBookLines.length > 0 && activeSpecialists.length === 0) {
                setShowPay(false);
                openBookingBlockModal('no_specialists');
                return;
            }
            /** POS ödeme modalındaki ilave indirim (tutar/%); fiş ile aynı tutarların DB / ERP’ye yazılması */
            const extraDiscount = Math.max(0, Number(paymentData?.discount) || 0);
            const ftRaw = Number(paymentData?.finalTotal);
            const finalTotalSale = Number.isFinite(ftRaw) ? ftRaw : total;
            const headerDiscount = discAmt + extraDiscount;
            const createdAppointmentIds: string[] = [];

            const existingAppointmentPersisted = Boolean(
                existingAppointment?.id && storedAppointmentIds.has(String(existingAppointment.id)),
            );
            if (!isStandaloneProductSales && (existingAppointmentPersisted || persistedLineAppointmentIds.length > 0)) {
                const closePrimaryId = existingAppointmentPersisted
                    ? String(existingAppointment?.id)
                    : persistedLineAppointmentIds[0];
                const firstBook = appointmentBookLines[0];
                const firstBookTotal =
                    firstBook
                        ? Number(firstBook.original_unit_price ?? firstBook.unit_price ?? 0) * Math.max(1, Number(firstBook.qty ?? 1))
                        : finalTotalSale;
                const visitIds = beautyVisitAppointmentIdsForStatus({
                    primaryId: closePrimaryId,
                    lineAppointmentIds: persistedLineAppointmentIds,
                    saleGroupId: existingAppointment?.sale_group_id ?? closePrimaryId,
                    pool: appointments,
                });
                const depositPatch =
                    isPesinatliPrePayment && (
                        skipInvoice ? effectiveDepositAmt > 0 : reservationAmt > 0
                    )
                        ? {
                            deposit_amount: skipInvoice ? effectiveDepositAmt : reservationAmt,
                            deposit_date: new Date().toISOString(),
                            deposit_provider: 'pos' as const,
                            ...(shouldRecordReservation && reservationSaleFicheNo
                                ? {
                                    deposit_sale_fiche_no: reservationSaleFicheNo,
                                    deposit_sale_id: reservationSaleId,
                                }
                                : {}),
                        }
                        : {};
                // Kardeş satırlar önce (tek store yenilemesi ana satırda).
                // Ödeme randevu saatini ve süresini yazmaz; kart tahtada yerinde kalır.
                const siblingCloseIds = visitIds.filter((id) => id !== String(closePrimaryId));
                if (siblingCloseIds.length > 0) {
                    await Promise.all(
                        siblingCloseIds.map((id) =>
                            beautyService.updateAppointment(id, {
                                status: finalAptStatus,
                                ...(finalAptStatus === AppointmentStatus.COMPLETED
                                    ? {}
                                    : depositPatch),
                            }),
                        ),
                    );
                    patchSchedulerAppointmentsInPlace(
                        siblingCloseIds.map((id) => ({
                            id,
                            status: finalAptStatus,
                            ...(finalAptStatus === AppointmentStatus.COMPLETED ? {} : depositPatch),
                        })),
                    );
                }
                await updateAppointment(closePrimaryId, {
                    device_id: aptDevice || undefined,
                    notes: aptNotes || undefined,
                    status: finalAptStatus,
                    total_price: firstBookTotal,
                    treatment_degree: receiptTreatmentDegree.trim() || null,
                    treatment_shots: receiptTreatmentShots.trim() || null,
                    // Rezervasyon ön ödeme: deposit tutarı + sales fiş bağlantısı.
                    // Plan §6 — appointment'a deposit_sale_id (UUID), deposit_date
                    // ve deposit_provider (peşinatı alan: 'pos') yazılır ki sonraki
                    // girişte kalan doğru hesaplansın ve fiş geri izlenebilsin.
                    //
                    // skipInvoice=true durumunda ayrı bir rezervasyon sales
                    // fişi oluşturulmaz (kullanıcı "fatura oluşturulsun mu?"
                    // checkbox'ını kaldırdı) ama avans POSPaymentModal →
                    // `onAvansRecorded` → `recordAdvance` ile caride yazıldı.
                    // Randevu yine de `deposit_amount` ile işaretlenir ki
                    // sonraki girişte kalan doğru hesaplansın; deposit fiş
                    // bağlantı alanları (fiche_no, sale_id) BOŞ kalır çünkü
                    // fiziksel bir satış fişi yok.
                    //
                    // skipInvoice=true durumunda deposit tutarı
                    // `effectiveDepositAmt`'tan gelir (POS'ta fiilen ödenen
                    // peşinat — `reservationAmount` inputu boş olsa bile);
                    // aksi durumda `reservationAmt > 0` şartı aranır.
                    ...depositPatch,
                }, { skipReload: true });
            } else if (!isStandaloneProductSales && canBookApt && !existingAppointment?.id) {
                // Direkt ödeme ile açılan işlemde randevu kapatılır (completed veya
                // peşinatlı ise "başladı").
                const payReservationPlan = planNewAppointmentDeposit({
                    lines: appointmentBookLines.map((line) => ({
                        type: line.type,
                        name: line.name,
                        code: line.code,
                        itemId: line.item_id,
                        unitPrice: Number(line.original_unit_price ?? line.unit_price) || 0,
                        qty: line.qty,
                    })),
                    discountPercent: discount,
                    // Formdaki tutar esas. Boşsa fişsiz ödemede fiilen alınan peşinat.
                    reservationAmount: reservationAmt > 0
                        ? reservationAmt
                        : (skipInvoice ? effectiveDepositAmt : 0),
                    cutReceipt: reservationCreateReceipt,
                });
                const planned = buildServiceAppointmentPayloads(finalAptStatus).map((p, idx) => {
                    if (!payReservationPlan.recordCustomerAdvance) return p;
                    return {
                        ...p,
                        deposit_amount: payReservationPlan.depositByAppointment[idx] ?? 0,
                        deposit_date: new Date().toISOString(),
                        deposit_provider: 'pos' as const,
                    };
                });
                if (planned.length > 0) {
                    const ids = await Promise.all(planned.map((p) => createAppointment(p, { skipReload: true })));
                    for (const id of ids) {
                        if (typeof id === 'string' && id.trim()) {
                            createdAppointmentIds.push(id.trim());
                        }
                    }
                }

                // Formdaki rezervasyon tutarı peşinattır. Ödeme Al da aynı
                // tutarı ilk randevuya yazar; hizmet fiyatına bölmez.
                // Kutu boşsa fiş yok, tutar yine kayıtlı kalır.
                if (payReservationPlan.recordCustomerAdvance && createdAppointmentIds.length > 0) {
                    try {
                        await persistReservationDeposit(createdAppointmentIds, {
                            fatal: false,
                            amount: payReservationPlan.depositAmount,
                            existingFiche:
                                shouldRecordReservation && reservationSaleId && reservationSaleFicheNo
                                    ? { id: reservationSaleId, invoiceNumber: reservationSaleFicheNo }
                                    : null,
                        });
                    } catch (depErr: unknown) {
                        logger.warn('AppointmentPOS', 'deposit update yazılamadı', depErr);
                    }
                }
            }

            // skipInvoice=true → satış fişi (rex_*_sales) ve ERP sync atlanır.
            // Avans `onAvansRecorded` → `recordAdvance` ile caride + kasa + cari
            // bakiye yazıldı; hizmet verildiğinde `beautyService.collectAppointmentRemainder`
            // kalan + avansı birleştirip tek fiş yazar. Randevu DB kaydı yukarıda
            // zaten oluştu / güncellendi. Rezervasyon tutarı ilk randevunun
            // deposit_amount alanındadır; fiş yalnızca kutu işaretliyse kesilir.
            // Stok düşümü sıfır (hizmet verilmedi).
            //
            // separateLineInvoices scope dışında tanımlanıyor; aşağıdaki
            // `splitInvoiceCount` toast dalı tarafından okunuyor. skipInvoice
            // durumunda atanmadığı için `false` kalır ve toast `> 1` dalına
            // düşmez (zaten skipInvoice dalına düşüyor).
            let separateLineInvoices = false;
            if (!skipInvoice) {
            const settlement = resolvePosCheckoutSettlement(
                finalTotalSale,
                Array.isArray(paymentData.payments) ? paymentData.payments : [],
            );
            const paymentMethod = settlement.paymentMethod;
            const payRows = settlement.payments;
            const paidNow = settlement.collected;
            const remainingNow = settlement.remaining;
            // separateLineInvoices yukarıda scope dışında tanımlandı; burada atanıyor.

            const lineGrosses = billableCart.map((l) => (l.original_unit_price ?? l.unit_price) * l.qty);
            const lineSplits = splitProportionalLineDiscount(lineGrosses, headerDiscount);
            const resolveLineCommissionRate = (line: CartLine): number => {
                const sid = String(line.staff_id ?? '').trim();
                if (!sid) return 0;
                // Öncelik 1: satır override
                const override = Number(line.commission_percent_override ?? NaN);
                if (Number.isFinite(override) && override > 0) {
                    return Math.max(0, Math.min(100, override));
                }
                // Öncelik 2: service × staff eşleşmesi (varsa)
                if (line.type === 'service') {
                    const svcId = String(line.item_id ?? '').trim();
                    const hit = serviceStaffPctMap.get(`${svcId}::${sid}`);
                    if (hit != null && Number.isFinite(hit) && hit > 0) {
                        return Math.max(0, Math.min(100, hit));
                    }
                }
                const specialist = specialists.find((s) => String(s.id) === sid);
                const specialistRate = Math.max(0, Number(specialist?.commission_rate ?? 0));
                if (line.type === 'service') {
                    const svc = services.find((s) => String(s.id) === String(line.item_id));
                    const serviceRate = Math.max(0, Number((svc as any)?.commission_rate ?? 0));
                    return Number.isFinite(serviceRate) && serviceRate > 0 ? serviceRate : specialistRate;
                }
                return specialistRate;
            };
            const resolveLineCommissionAmount = (line: CartLine, netTotal: number): number => {
                const sid = String(line.staff_id ?? '').trim();
                if (!sid) return 0;
                const specialist = specialists.find((s) => String(s.id) === sid);
                if (line.type === 'product') {
                    const perUnit = Math.max(0, Number(specialist?.product_unit_commission ?? 0));
                    if (!Number.isFinite(perUnit) || perUnit <= 0) return 0;
                    const qty = Math.max(0, Number(line.qty ?? 0) || 0);
                    const value = perUnit * qty;
                    return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
                }
                const rate = resolveLineCommissionRate(line);
                if (!Number.isFinite(rate) || rate <= 0) return 0;
                const value = (Math.max(0, Number(netTotal) || 0) * rate) / 100;
                return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
            };
            const saleItems = billableCart.map((line, idx) => ({
                item_type: line.type,
                item_id: line.item_id,
                name: line.name,
                quantity: line.qty,
                unit_price: line.original_unit_price ?? line.unit_price,
                discount: lineSplits[idx]?.discount ?? 0,
                total: lineSplits[idx]?.total ?? (line.original_unit_price ?? line.unit_price) * line.qty,
                staff_id: line.staff_id ?? null,
                commission_amount: resolveLineCommissionAmount(
                    line,
                    lineSplits[idx]?.total ?? (line.original_unit_price ?? line.unit_price) * line.qty,
                ),
            }));

            // separateLineInvoices yukarıda scope dışında tanımlandı; burada atanıyor.
            try {
                const cfg: any = await safeInvoke('get_app_config');
                separateLineInvoices =
                    cfg?.beauty_queue_separate_sale_per_line === true ||
                    cfg?.beauty_queue_separate_sale_per_line === '1';
            } catch {
                /* no-op */
            }

            const linkedAppointmentId = resolveBeautyCheckoutLinkedAppointmentId({
                existingAppointmentId: existingAppointment?.id,
                createdAppointmentIds,
                lineAppointmentIds: [
                    ...appointmentBookLines.map((line) => line.appointment_id),
                    ...openedVisitAppointmentIdsRef.current,
                ],
                knownAppointmentIds: new Set([
                    ...appointments.map((row) => String(row.id ?? '').trim()).filter(Boolean),
                    ...createdAppointmentIds,
                ]),
            }) || createdAppointmentIds[0] || persistedLineAppointmentIds[0] || '';
            const saleNotesLink = buildBeautySaleNotesWithAppointmentLink(
                aptNotes?.trim() || undefined,
                linkedAppointmentId,
            );

            // Plan §6 Adım 5 — peşinat sonrası oluşan ana satışta:
            //   - linked_appointment_id  : hangi randevu
            //   - parent_sale_id         : peşinat fişi (varsa)
            //   - sale_group_id          : peşinat + ana satışı gruplar (peşinat id)
            //   - is_deposit            : false (ana satış)
            const parentOpts = {
                linkedAppointmentId,
                parentSaleId: reservationSaleId,
                saleGroupId: reservationSaleId,
                isDeposit: false,
                depositSaleId: null,
            };

            let postedSaleId = '';
            let postedFicheNo = '';
            if (separateLineInvoices && billableCart.length > 1) {
                // Her hizmet kendi fatura numarasını alır. Aynı müşteri ve aynı
                // gün kasa hareketinde tek fişte birleşmez. Fiş no sırayla
                // kesilir. Sepet tutarı, peşinat ve prim formülü değişmez.
                // Prim satırda kalır; ciroya eklenmez. Peşinat ciro değildir.
                for (let idx = 0; idx < billableCart.length; idx += 1) {
                    const line = billableCart[idx];
                    const gross = (line.original_unit_price ?? line.unit_price) * line.qty;
                    const disc = lineSplits[idx]?.discount ?? 0;
                    const net = lineSplits[idx]?.total ?? gross;
                    const ratio = finalTotalSale > 0 ? net / finalTotalSale : 0;
                    // Randevu tamamlandığında Fatura Detayı brüt hizmet tutarını
                    // (net) göstermeli — `paidNow * ratio` (kalan/peşinat) DEĞİL.
                    // Cari etkisi `paid_amount/remaining_amount/payment_status`
                    // üzerinden ayarlanır (peşinatlı modda paid=paidNow, remaining=0);
                    // `total` alanı brüt kalır.
                    const splitTotal = net;
                    const splitPaid = isPesinatliPrePayment ? paidNow * ratio : paidNow * ratio;
                    const splitRemaining = isPesinatliPrePayment ? 0 : remainingNow * ratio;
                    const splitStatus = isPesinatliPrePayment ? 'pending' : 'paid';
                    const createdSplit = await beautyService.createSale(
                        {
                            customer_id: customer!.id,
                            customer_name: customer?.name,
                            subtotal: gross,
                            discount: disc,
                            tax: 0,
                            total: splitTotal,
                            payment_method: paymentMethod,
                            payment_status: splitStatus,
                            paid_amount: splitPaid,
                            remaining_amount: splitRemaining,
                            notes: saleNotesLink,
                            // Oranlanmış peşin/cari kırılımı createSale settlement için
                            payments: payRows.map((p: { method?: string; amount?: number; currency?: string; cash_register_id?: string | null }) => ({
                                method: String(p.method || paymentMethod),
                                amount: (Number(p.amount) || 0) * ratio,
                                currency: p.currency,
                                cash_register_id: p.cash_register_id ?? null,
                            })),
                        },
                        [
                            {
                                item_type: line.type,
                                item_id: line.item_id,
                                name: line.name,
                                quantity: line.qty,
                                unit_price: line.original_unit_price ?? line.unit_price,
                                discount: disc,
                                total: net,
                                staff_id: line.staff_id ?? null,
                                commission_amount: resolveLineCommissionAmount(line, net),
                            },
                        ],
                        { ...parentOpts },
                    );
                    if (!postedSaleId && createdSplit?.id) {
                        postedSaleId = String(createdSplit.id);
                        postedFicheNo = String(createdSplit.invoiceNumber ?? '');
                    }
                }
            } else {
                // Randevu tamamlandığında Fatura Detayı brüt hizmet tutarını
                // göstermeli — peşinatlı modda bile `total` brüt (finalTotalSale)
                // kalır. Cari etkisi 0 kuralı `paid_amount=paidNow` + `remaining=0`
                // + `payment_status=pending` ile korunur.
                const singleTotal = finalTotalSale;
                const singlePaid = paidNow;
                const singleRemaining = isPesinatliPrePayment ? 0 : remainingNow;
                const singleStatus = isPesinatliPrePayment ? 'pending' : 'paid';
                const createdSingle = await beautyService.createSale({
                    customer_id: customer!.id,
                    customer_name: customer?.name,
                    subtotal,
                    discount: headerDiscount,
                    tax: 0,
                    total: singleTotal,
                    payment_method: paymentMethod,
                    payment_status: singleStatus,
                    paid_amount: singlePaid,
                    remaining_amount: singleRemaining,
                    notes: saleNotesLink,
                    payments: payRows,
                }, saleItems, parentOpts);
                postedSaleId = String(createdSingle?.id ?? '');
                postedFicheNo = String(createdSingle?.invoiceNumber ?? '');
            }

            // skipInvoice modunda ayrı bir ana satış fişi yazılmadı; fiş adedi 0.
            // separateLineInvoices / splitInvoiceCount yalnızca !skipInvoice scope'unda
            // hesaplanır; skipInvoice ise toast'taki fiş-adedi dalına düşmez.
            // splitInvoiceCount'u scope dışında tutmak için koşullu atama yapıyoruz.
            const splitInvoiceCount: number =
                !skipInvoice && separateLineInvoices && billableCart.length > 1 ? billableCart.length : 0;

            // Stok: yalnızca ERP fatura oluşturma (salesAPI → invoicesAPI.create) düşer.
            // Burada tekrar updateStock yapılırsa çift düşüm + silmede tek reverse → hayalet stok.

            // skipInvoice modunda fiziksel fiş yok (avans caride yazıldı, hizmet
            // verildiğinde kalan + avans birleşip tek fiş oluşacak). Bu yüzden
            // Receipt80mm modalı gösterilmez. (Aşağıdaki `if (skipInvoice)`
            // dalında zaten bu blok atlanıyor — yukarıdaki ana `if (!skipInvoice)`
            // scope'unun içindeyiz.)
            const receiptSettings = await getReceiptSettings(receiptFirmNr).catch((): ReceiptSettings => ({}));
            const payLang: KitchenReceiptLocale = isKitchenReceiptLocale(paymentData?.language) ? paymentData.language : 'tr';

            const sale: Sale = {
                id: Date.now().toString(),
                receiptNumber,
                date: getPosNow().toISOString(),
                customerId: customer?.id,
                customerName: customer?.name,
                items: beautyLinesToReceiptItems(cart, payLang, receiptSettings, products, specialists),
                subtotal,
                discount: headerDiscount,
                total: finalTotalSale,
                paymentMethod,
                payments: payRows.map((p: { method?: string; amount?: number; currency?: string; cash_register_id?: string | null }) => ({
                    method: String(p.method || paymentMethod),
                    amount: Number(p.amount) || 0,
                    currency: p.currency,
                    cash_register_id: p.cash_register_id ?? null,
                })),
                cashier: resolveBeautyCashierName(),
                notes: aptNotes?.trim() || undefined,
                beautyDeviceName: resolveBeautyDeviceLabel(aptDevice, devices) || undefined,
                beautyTreatmentDegree: receiptTreatmentDegree.trim() || undefined,
                beautyTreatmentShots: receiptTreatmentShots.trim() || undefined,
            };

            setReceiptBannerKind(undefined);
            setReceiptHeaderBanner(undefined);
            setCompletedSale(sale);
            setCompletedPaymentData({
                ...paymentData,
                totalPaid: Number(paymentData?.totalPaid) > 0 ? Number(paymentData.totalPaid) : paidNow,
            });
            setReceiptPrintImmediately(paymentData.showReceiptPreview === false);
            setShowReceiptModal(true);

            if (
                finalAptStatus === AppointmentStatus.COMPLETED
                && !isPesinatliPrePayment
                && remainingNow <= 0.004
            ) {
                const visitCloseIds = beautyVisitAppointmentIdsForStatus({
                    primaryId: linkedAppointmentId,
                    lineAppointmentIds: [
                        ...persistedLineAppointmentIds,
                        ...createdAppointmentIds,
                        ...appointmentBookLines.map((line) => line.appointment_id),
                    ],
                    saleGroupId: existingAppointment?.sale_group_id ?? linkedAppointmentId,
                    pool: appointments,
                }).filter((id) => {
                    const known = String(id ?? '').trim();
                    return Boolean(known) && (
                        appointments.some((row) => String(row.id ?? '') === known)
                        || createdAppointmentIds.includes(known)
                    );
                });
                if (visitCloseIds.length > 0) {
                    try {
                        const closed = await beautyService.closePaidBeautyVisit({
                            appointmentIds: visitCloseIds,
                            saleId: postedSaleId,
                            ficheNo: postedFicheNo,
                        });
                        if (closed.length > 0) {
                            patchSchedulerAppointmentsInPlace(
                                closed.map((id) => ({ id, status: AppointmentStatus.COMPLETED })),
                            );
                        }
                    } catch (closeErr: unknown) {
                        logger.warn('AppointmentPOS', 'ödenmiş ziyaret kapanışı yazılamadı', closeErr);
                    }
                }
                const greenAnchors = [...new Set(
                    [linkedAppointmentId, ...createdAppointmentIds, ...visitCloseIds]
                        .map((id) => String(id ?? '').trim())
                        .filter(Boolean),
                )];
                const greenIds: string[] = [];
                for (const anchorId of greenAnchors) {
                    try {
                        greenIds.push(...await beautyService.completeLinkedReservationsForGreen(anchorId));
                    } catch (linkErr: unknown) {
                        logger.warn('AppointmentPOS', 'bağlı rezervasyon yeşil durumu yazılamadı', linkErr);
                    }
                }
                if (greenIds.length > 0) {
                    patchSchedulerAppointmentsInPlace(
                        greenIds.map((id) => ({ id, status: AppointmentStatus.COMPLETED })),
                    );
                }
            }

            clearCart();
            void generateNewReceiptNumber();
            setShowPay(false);
            if (splitInvoiceCount > 1) {
                toast.success(tm('bBeautySplitInvoicesDone').replace('{n}', String(splitInvoiceCount)));
            } else if (isPesinatliPrePayment) {
                // Peşinatlı ön ödeme: randevu "başladı" durumuna alındı, hizmet
                // verildiğinde ayrıca tamamlanacak.
                toast.success(
                    tm('bPrePaymentReceived') ||
                        'Ön ödeme alındı — randevu başladı. Hizmet verildiğinde tamamlayın.',
                );
            } else {
                toast.success(tm('bPaymentCompleted'));
            }
            notifyPosSaleSuccess();
            } // if (!skipInvoice) — satış + receipt + cleanup bloğu sonu
            // skipInvoice modunda yukarıdaki `if (!skipInvoice)` scope'una
            // girilmedi → ana satış fişi + ERP sync + Receipt80mm atlandı.
            // Randevu yine de createAppointment / updateAppointment ile
            // yazıldı; avans + cari bakiye + kasa hareketi POSPaymentModal
            // `onAvansRecorded` tarafından yazıldı. Sepet + modal kapatılır
            // ve bilgilendirme toast'ı gösterilir.
            if (skipInvoice) {
                clearCart();
                void generateNewReceiptNumber();
                setShowPay(false);
                toast.success(
                    tm('depositRecordedWithoutInvoice') ||
                        'Avans kaydedildi (fatura yok). Cari bakiye, kasa hareketi ve randevu deposit alanları yazıldı.',
                    { duration: 4000 },
                );
                notifyPosSaleSuccess();
            }
            if (existingAppointment?.id) {
                patchSchedulerAppointmentsInPlace([{
                    id: existingAppointment.id,
                    status: finalAptStatus,
                    device_id: aptDevice || undefined,
                    notes: aptNotes || undefined,
                    ...((isPesinatliPrePayment && (skipInvoice ? effectiveDepositAmt > 0 : reservationAmt > 0))
                        ? {
                            deposit_amount: skipInvoice ? effectiveDepositAmt : reservationAmt,
                            deposit_date: new Date().toISOString(),
                            deposit_provider: 'pos',
                        }
                        : {}),
                }]);
            }
        } catch (e: unknown) {
            setShowPay(false);
            logger.crudError('AppointmentPOS', 'payAndBook', e);
            const msg = extractTechnicalError(e);
            openBookingBlockModal('api_error', msg || tm('bBookingErrorGeneric'));
        } finally {
            checkoutSubmitRef.current = false;
            checkoutAdvanceAmountRef.current = 0;
        }
    };

    const handleMonthlySeriesFromCartConfirm = useCallback(async () => {
        if (!monthlyModalLine || !customer) return;
        const sid = String(monthlyModalLine.staff_id ?? '').trim();
        if (!sid) {
            toast.error(tm('bMonthlyCartNeedStaff'));
            return;
        }
        setMonthlyBusy(true);
        try {
            const first = safeDateYmd(monthlyForm.date);
            /** Kesin saat iş kuralı: D-1; DB’de üst bardaki saat yer tutucu */
            const t = safeTimeHHmm(aptTime) || '09:00';
            await beautyService.createMonthlySessionSeries({
                customer_id: customer.id,
                service_id: monthlyModalLine.item_id,
                first_session_date: first,
                appointment_time: t,
                specialist_id: sid,
                session_count: Math.max(1, Math.round(monthlyForm.sessions)),
                device_id: aptDevice?.trim() || undefined,
            });
            toast.success(tm('bMonthlySeriesCreatedToast').replace('{n}', String(monthlyForm.sessions)));
            setMonthlyModalLine(null);
            const end = addCalendarMonthsYmd(first, Math.max(1, monthlyForm.sessions) + 1);
            await loadAppointmentsInRange(first, end);
        } catch (e: unknown) {
            logger.crudError('AppointmentPOS', 'createMonthlySessionSeries', e);
            toast.error(extractTechnicalError(e) || tm('bBookingErrorGeneric'));
        } finally {
            setMonthlyBusy(false);
        }
    }, [monthlyModalLine, customer, monthlyForm, aptDevice, aptTime, tm, loadAppointmentsInRange]);

    return (
        <div style={{ height: '100%', width: '100%', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', background: '#f7f6fb', overflow: 'hidden' }}>

            {/* ── TOP BAR: tarih + saat + cihaz + durum (altta yalnızca not) ── */}
            <div style={{ background: '#fff', borderBottom: '1px solid #e5e7eb', padding: isMobile ? '6px 8px' : '10px 20px', display: 'flex', alignItems: 'center', gap: isMobile ? 6 : 14, flexShrink: 0, flexWrap: 'wrap' }}>
                {onBack && (
                    <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: isMobile ? '4px 8px' : '5px 10px', border: '1px solid #e5e7eb', borderRadius: 5, background: '#f9fafb', color: '#374151', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                        <ArrowLeft size={13} /> {tm('bPOSBackCalendar')}
                    </button>
                )}
                <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                    <p style={{ fontSize: isMobile ? 13 : 14, fontWeight: 800, color: '#111827', margin: 0 }}>
                        {onBack
                            ? isDentalMode
                                ? tm('bAppointmentPOSDental')
                                : tm('bAppointmentPOS')
                            : tm('bPOSRegisterTitle')}
                    </p>
                </div>

                <div style={{
                    display: isMobile ? 'grid' : 'flex',
                    gridTemplateColumns: isMobile ? '1fr 1fr' : undefined,
                    alignItems: isMobile ? 'stretch' : 'flex-end',
                    gap: isMobile ? 4 : 10,
                    marginLeft: isMobile ? 0 : 'auto',
                    flexWrap: 'wrap',
                    width: isMobile ? '100%' : undefined,
                }}>
                    {!isStandaloneProductSales && (
                    <>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 0 : 3, minWidth: 0 }}>
                        {!isMobile && <Label>{tm('date')}</Label>}
                        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 5, padding: isMobile ? '4px 6px' : '6px 10px', minWidth: 0 }}>
                            <CalendarDays size={12} color="#7c3aed" style={{ flexShrink: 0 }} />
                            <input
                                type="date"
                                value={aptDate}
                                onChange={e => setAptDate(e.target.value)}
                                aria-label={tm('date')}
                                style={{ border: 'none', background: 'transparent', fontSize: isMobile ? 11 : 12, fontWeight: 700, color: '#4c1d95', outline: 'none', minWidth: 0, width: '100%' }}
                            />
                        </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 0 : 3, minWidth: 0 }}>
                        {!isMobile && <Label>{tm('time')}</Label>}
                        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 5, padding: isMobile ? '4px 6px' : '6px 10px', minWidth: 0 }}>
                            <Clock size={12} color="#7c3aed" style={{ flexShrink: 0 }} />
                            <input
                                type="time"
                                value={aptTime}
                                onChange={e => setAptTime(e.target.value)}
                                aria-label={tm('time')}
                                style={{ border: 'none', background: 'transparent', fontSize: isMobile ? 11 : 12, fontWeight: 700, color: '#4c1d95', outline: 'none', minWidth: 0, width: '100%' }}
                            />
                        </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 0 : 3, minWidth: 0, maxWidth: isMobile ? 'none' : 220 }}>
                        {!isMobile && <Label>{isDentalMode ? tm('bPosDentalUnitLabel') : tm('bDiagDevice')}</Label>}
                        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 5, padding: isMobile ? '3px 6px' : '4px 8px 4px 10px', minWidth: 0 }}>
                            <Cpu size={12} color="#7c3aed" style={{ flexShrink: 0 }} />
                            <select
                                value={aptDevice}
                                onChange={e => setAptDevice(String(e.target.value))}
                                title={isDentalMode ? tm('bPosDentalUnitLabel') : tm('bDiagDevice')}
                                aria-label={isDentalMode ? tm('bPosDentalUnitLabel') : tm('bDiagDevice')}
                                style={{
                                    border: 'none',
                                    background: 'transparent',
                                    fontSize: isMobile ? 11 : 12,
                                    fontWeight: 700,
                                    color: '#4c1d95',
                                    outline: 'none',
                                    cursor: 'pointer',
                                    minWidth: isMobile ? 0 : 100,
                                    maxWidth: isMobile ? '100%' : 180,
                                    flex: 1,
                                    width: isMobile ? '100%' : undefined,
                                }}
                            >
                                <option value="">{isDentalMode ? tm('bDeviceSelectPlaceholderDental') : tm('bDeviceSelectPlaceholder')}</option>
                                {devices.filter(d => d.is_active).map(d => (
                                    <option key={d.id} value={String(d.id)}>{d.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 0 : 3, minWidth: 0, maxWidth: isMobile ? 'none' : 200 }}>
                        {!isMobile && <Label>{tm('bStatus')}</Label>}
                        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 5, padding: isMobile ? '3px 6px' : '4px 8px 4px 10px', minWidth: 0 }}>
                            <Activity size={12} color="#7c3aed" style={{ flexShrink: 0 }} />
                            <select
                                value={aptStatus}
                                onChange={e => setAptStatus(e.target.value as AppointmentStatus)}
                                title={tm('bStatus')}
                                aria-label={tm('bStatus')}
                                style={{
                                    border: 'none',
                                    background: 'transparent',
                                    fontSize: isMobile ? 11 : 12,
                                    fontWeight: 700,
                                    color: '#4c1d95',
                                    outline: 'none',
                                    cursor: 'pointer',
                                    minWidth: isMobile ? 0 : 88,
                                    maxWidth: isMobile ? '100%' : 160,
                                    flex: 1,
                                    width: isMobile ? '100%' : undefined,
                                }}
                            >
                                {appointmentStatusSelectOptions.map(o => (
                                    <option key={o.value} value={o.value} disabled={'disabled' in o && o.disabled === true}>{o.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    {existingAppointment?.id &&
                        aptStatus !== AppointmentStatus.CANCELLED && (
                        <>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, justifyContent: 'flex-end' }}>
                                <Label>{'\u00a0'}</Label>
                                <button
                                    type="button"
                                    onClick={() => setAptStatus(AppointmentStatus.COMPLETED)}
                                    disabled={
                                        updateExistingBusy ||
                                        cancelAptBusy ||
                                        bookingBusy ||
                                        appointmentStatusMatches(aptStatus, AppointmentStatus.COMPLETED) ||
                                        appointmentStatusMatches(aptStatus, AppointmentStatus.CANCELLED) ||
                                        appointmentStatusMatches(aptStatus, AppointmentStatus.NO_SHOW)
                                    }
                                    title={tm('bAppointmentCompleted')}
                                    aria-label={tm('bAppointmentCompleted')}
                                    data-testid="beauty-appointment-complete-btn"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: 6,
                                        padding: '8px 12px',
                                        borderRadius: 5,
                                        border: '1px solid #bbf7d0',
                                        background:
                                            aptStatus === AppointmentStatus.COMPLETED ? '#16a34a' : '#fff',
                                        color:
                                            aptStatus === AppointmentStatus.COMPLETED ? '#fff' : '#15803d',
                                        fontSize: 11,
                                        fontWeight: 800,
                                        cursor:
                                            updateExistingBusy || cancelAptBusy || bookingBusy ? 'not-allowed' : 'pointer',
                                        whiteSpace: 'nowrap',
                                        minHeight: 30,
                                        opacity: updateExistingBusy || cancelAptBusy || bookingBusy ? 0.55 : 1,
                                    }}
                                >
                                    {tm('bAppointmentCompleted')}
                                </button>
                            </div>
                            {canCancelAppointment && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, justifyContent: 'flex-end' }}>
                                    <Label>{'\u00a0'}</Label>
                                    <button
                                        type="button"
                                        onClick={() => setCancelAptConfirmOpen(true)}
                                        disabled={updateExistingBusy || cancelAptBusy || bookingBusy}
                                        title={tm('bAptCancelToolbarBtn')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: 6,
                                            padding: '8px 12px',
                                            borderRadius: 5,
                                            border: '1px solid #fecaca',
                                            background: '#fff',
                                            color: '#b91c1c',
                                            fontSize: 11,
                                            fontWeight: 800,
                                            cursor:
                                                updateExistingBusy || cancelAptBusy || bookingBusy ? 'not-allowed' : 'pointer',
                                            whiteSpace: 'nowrap',
                                            minHeight: 30,
                                            opacity: updateExistingBusy || cancelAptBusy || bookingBusy ? 0.55 : 1,
                                        }}
                                    >
                                        {tm('bAptCancelToolbarBtn')}
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                    </>
                    )}
                </div>
            </div>

            {isMobile && (
                <div
                    role="tablist"
                    aria-label={tm('bAppointmentPOS')}
                    style={{
                        display: 'flex',
                        gap: 6,
                        padding: '6px 10px',
                        background: '#fff',
                        borderBottom: '1px solid #e5e7eb',
                        flexShrink: 0,
                    }}
                >
                    {([
                        { id: 'catalog' as const, label: tm('bPOSMobileTabCatalog'), Icon: Scissors },
                        { id: 'cart' as const, label: tm('bPOSMobileTabCart'), Icon: ShoppingCart },
                    ]).map(({ id, label, Icon }) => {
                        const sel = mobilePane === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={sel}
                                onClick={() => setMobilePane(id)}
                                style={{
                                    flex: 1,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 4,
                                    minHeight: 32,
                                    padding: '4px 8px',
                                    borderRadius: 7,
                                    border: sel ? 'none' : '1px solid #e5e7eb',
                                    background: sel ? '#7c3aed' : '#f9fafb',
                                    color: sel ? '#fff' : '#6b7280',
                                    fontSize: 12,
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    touchAction: 'manipulation',
                                }}
                            >
                                <Icon size={14} />
                                {label}
                                {id === 'cart' && billableCart.length > 0 && (
                                    <span style={{
                                        minWidth: 16,
                                        height: 16,
                                        padding: '0 5px',
                                        borderRadius: 999,
                                        background: sel ? 'rgba(255,255,255,0.22)' : '#ede9fe',
                                        color: sel ? '#fff' : '#6d28d9',
                                        fontSize: 10,
                                        fontWeight: 800,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}>
                                        {billableCart.length}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            )}

            {/* ── BODY ────────────────────────────────────────────── */}
            <div style={{ flex: 1, display: 'flex', flexDirection: isMobile ? 'column' : 'row', overflow: 'hidden', minHeight: 0 }}>

                {/* ── LEFT: Item grid ─────────────────────────────── */}
                <div style={{ flex: 1, display: isMobile && mobilePane !== 'catalog' ? 'none' : 'flex', flexDirection: 'column', overflow: 'hidden', borderRight: isMobile ? 'none' : '1px solid #e8e4f0', minHeight: 0 }}>
                    {/* Tabs + search (+ hizmetlerde kategori + varsayılan uzman tek satır) */}
                    <div style={{ background: '#fff', borderBottom: '1px solid #e5e7eb', padding: isMobile ? '6px 8px' : '10px 14px', flexShrink: 0 }}>
                        {/* Arama solda, daha büyük dokunma alanı; sekmeler sağda/yanında */}
                        <div style={{ display: 'flex', gap: isMobile ? 6 : 10, marginBottom: 0, flexWrap: 'wrap', alignItems: 'center' }}>
                            <div style={{ flex: isMobile ? '1 1 100%' : '1 1 220px', minWidth: isMobile ? 0 : 200, maxWidth: isMobile ? '100%' : 480, position: 'relative' }}>
                                <Search size={isMobile ? 15 : 18} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', pointerEvents: 'none' }} />
                                <input value={svcQ} onChange={e => setSvcQ(e.target.value)}
                                    placeholder={
                                        tab === 'products'
                                            ? tm('bSearchProductsPlaceholder')
                                            : tab === 'packages'
                                              ? tm('bSearchPackagesPlaceholder')
                                              : isDentalMode
                                                ? tm('bSearchServicesPlaceholderDental')
                                                : tm('bSearchServicesPlaceholder')
                                    }
                                    style={{
                                        ...iStyle,
                                        paddingLeft: 40,
                                        height: isMobile ? 34 : 42,
                                        fontSize: isMobile ? 13 : 14,
                                        borderRadius: 8,
                                        minHeight: isMobile ? 34 : 44,
                                    }} />
                            </div>
                            <div
                                style={{
                                display: 'flex',
                                gap: 8,
                                flexWrap: isMobile ? 'nowrap' : 'wrap',
                                alignItems: 'center',
                                flex: '1 1 auto',
                                minWidth: 0,
                                overflowX: isMobile ? 'auto' : undefined,
                                scrollbarWidth: isMobile ? 'none' : undefined,
                                WebkitOverflowScrolling: isMobile ? 'touch' : undefined,
                            }}>
                                <div
                                    role="tablist"
                                    aria-label={tm('bAppointmentPOS')}
                                    style={{ display: 'flex', gap: 8, flexWrap: isMobile ? 'nowrap' : 'wrap', alignItems: 'center', flexShrink: 0 }}
                                >
                                {(
                                    isStandaloneProductSales
                                        ? [{ id: 'products' as const, label: tm('bPOSTabProducts'), Icon: ShoppingBag }]
                                        : [
                                            { id: 'services' as const, label: tm('bPOSTabServices'), Icon: Scissors },
                                            { id: 'packages' as const, label: tm('bPOSTabPackages'), Icon: Package },
                                            { id: 'products' as const, label: tm('bPOSTabProducts'), Icon: ShoppingBag },
                                        ]
                                ).map(({ id, label, Icon }) => (
                                    <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setCategory('all'); setSvcQ(''); }} style={{
                                        display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, padding: isMobile ? '4px 10px' : '8px 14px', borderRadius: 8,
                                        border: tab === id ? 'none' : '1px solid #e5e7eb',
                                        background: tab === id ? '#7c3aed' : '#f9fafb',
                                        color: tab === id ? '#fff' : '#6b7280',
                                        fontSize: isMobile ? 12 : 14, fontWeight: 700, cursor: 'pointer',
                                        minHeight: isMobile ? 32 : 44,
                                        flexShrink: 0,
                                        touchAction: 'manipulation',
                                    }}>
                                        <Icon size={isMobile ? 14 : 18} />{label}
                                    </button>
                                ))}
                                </div>
                                {!isMobile && isStandaloneProductSales && activeSpecialists.length > 0 && (
                                    <div
                                        title={tm('bProductSalesStaff')}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 6,
                                            flexShrink: 0,
                                            paddingLeft: 10,
                                            marginLeft: 2,
                                            borderLeft: '1px solid #ccfbf1',
                                            minWidth: 0,
                                            maxWidth: '100%',
                                            overflowX: 'auto',
                                            scrollbarWidth: 'thin',
                                            touchAction: 'manipulation',
                                        }}
                                    >
                                        <UserRound size={16} color="#0d9488" style={{ flexShrink: 0, pointerEvents: 'none' }} />
                                        <button
                                            type="button"
                                            title={tm('bDefaultSpecialistPlaceholder')}
                                            onClick={() => clearDefaultSpecialist()}
                                            style={{
                                                ...UZMAN_CHIP_TOUCH,
                                                minHeight: isMobile ? 32 : 44,
                                                minWidth: isMobile ? 32 : 44,
                                                width: isMobile ? 32 : 44,
                                                padding: 0,
                                                border: !defaultSpecialistId ? 'none' : '1px solid #d1d5db',
                                                background: !defaultSpecialistId ? '#0d9488' : '#f3f4f6',
                                                color: !defaultSpecialistId ? '#fff' : '#6b7280',
                                                fontSize: isMobile ? 12 : 14,
                                                lineHeight: 1,
                                            }}
                                        >
                                            —
                                        </button>
                                        {activeSpecialists.map((s) => {
                                            const sel = defaultSpecialistId === s.id;
                                            const staffColor = s.color || '#9333ea';
                                            return (
                                                <button
                                                    key={s.id}
                                                    type="button"
                                                    title={s.name}
                                                    onClick={() => pickDefaultSpecialist(s.id)}
                                                    style={{
                                                        ...UZMAN_CHIP_TOUCH,
                                                        minHeight: isMobile ? 32 : 44,
                                                        minWidth: isMobile ? 64 : 86,
                                                        maxWidth: 240,
                                                        padding: isMobile ? '4px 8px' : '8px 12px',
                                                        justifyContent: 'flex-start',
                                                        textAlign: 'left',
                                                        border: sel ? 'none' : '1px solid #d1d5db',
                                                        background: sel ? '#0d9488' : '#f3f4f6',
                                                        color: sel ? '#fff' : '#374151',
                                                        fontSize: 12,
                                                        fontWeight: sel ? 700 : 600,
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 8,
                                                    }}
                                                >
                                                    <span style={{
                                                        width: 14,
                                                        height: 14,
                                                        borderRadius: '50%',
                                                        backgroundColor: staffColor,
                                                        flexShrink: 0,
                                                        border: sel ? '2px solid rgba(255,255,255,0.5)' : '1px solid rgba(0,0,0,0.1)',
                                                    }} />
                                                    {s.name}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                                {!isMobile && !isStandaloneProductSales && tab === 'services' && activeSpecialists.length > 0 && (
                                    <div
                                        title={`${tm('bDefaultSpecialist')}: ${tm('bDefaultSpecialistHint')}`}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 6,
                                            flexShrink: 0,
                                            paddingLeft: 10,
                                            marginLeft: 2,
                                            borderLeft: '1px solid #e8e4f0',
                                            minWidth: 0,
                                            maxWidth: '100%',
                                            overflowX: 'auto',
                                            scrollbarWidth: 'thin',
                                            touchAction: 'manipulation',
                                        }}
                                    >
                                        <UserRound size={16} color="#7c3aed" style={{ flexShrink: 0, pointerEvents: 'none' }} />
                                        <button
                                            type="button"
                                            title={tm('bDefaultSpecialistPlaceholder')}
                                            onClick={() => clearDefaultSpecialist()}
                                            style={{
                                                ...UZMAN_CHIP_TOUCH,
                                                width: isMobile ? 32 : 44,
                                                height: isMobile ? 32 : 44,
                                                minWidth: isMobile ? 32 : 44,
                                                minHeight: isMobile ? 32 : 44,
                                                padding: 0,
                                                flexShrink: 0,
                                                border: !defaultSpecialistId ? 'none' : '1px solid #e5e7eb',
                                                background: !defaultSpecialistId ? '#7c3aed' : '#f3f4f6',
                                                color: !defaultSpecialistId ? '#fff' : '#6b7280',
                                                fontSize: isMobile ? 12 : 14,
                                                lineHeight: 1,
                                            }}
                                        >
                                            —
                                        </button>
                                        {activeSpecialists.map(s => {
                                            const sel = defaultSpecialistId === s.id;
                                            const staffColor = s.color || '#9333ea';
                                            return (
                                                <button
                                                    key={s.id}
                                                    type="button"
                                                    title={s.name}
                                                    onClick={() => pickDefaultSpecialist(s.id)}
                                                    style={{
                                                        ...UZMAN_CHIP_TOUCH,
                                                        flexShrink: sel ? 1 : 0,
                                                        minWidth: sel ? (isMobile ? 56 : 72) : (isMobile ? 32 : 44),
                                                        minHeight: isMobile ? 32 : 44,
                                                        maxWidth: sel ? 280 : undefined,
                                                        padding: sel ? (isMobile ? '4px 8px' : '8px 12px') : (isMobile ? '0 8px' : '0 10px'),
                                                        justifyContent: sel ? 'flex-start' : 'center',
                                                        textAlign: sel ? 'left' : 'center',
                                                        border: sel ? 'none' : `2px solid ${staffColor}`,
                                                        background: sel ? staffColor : '#f3f4f6',
                                                        color: sel ? '#fff' : '#374151',
                                                        letterSpacing: sel ? 'normal' : '0.02em',
                                                        fontSize: sel ? 13 : 12,
                                                        fontWeight: sel ? 700 : 800,
                                                        whiteSpace: sel ? 'normal' : 'nowrap',
                                                        lineHeight: sel ? 1.25 : 1,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: sel ? 8 : 0,
                                                    }}
                                                >
                                                    {sel && (
                                                        <span style={{
                                                            width: 12,
                                                            height: 12,
                                                            borderRadius: '50%',
                                                            backgroundColor: '#fff',
                                                            flexShrink: 0,
                                                        }} />
                                                    )}
                                                    {sel ? s.name : specInitials(s.name)}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                                {!isMobile && !isStandaloneProductSales && showCategoryRailToggle && (
                                    <button
                                        type="button"
                                        onClick={() => setCategoryRailMode(m => (m === 'chips' ? 'sidebar' : 'chips'))}
                                        title={categoryRailMode === 'chips' ? tm('bCategoryRailUseSidebar') : tm('bCategoryRailUseChips')}
                                        style={{
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            width: 44, height: 44, padding: 0, borderRadius: 8,
                                            border: categoryRailMode === 'sidebar' ? '2px solid #7c3aed' : '1px solid #e5e7eb',
                                            background: categoryRailMode === 'sidebar' ? '#ede9fe' : '#fff',
                                            color: '#7c3aed', cursor: 'pointer', flexShrink: 0,
                                            touchAction: 'manipulation',
                                        }}
                                    >
                                        <PanelLeft size={20} strokeWidth={2.25} />
                                    </button>
                                )}
                                {/* Yazdır (taslak fiş) — DB yazmadan yalnızca ön fiş */}
                                <button
                                    type="button"
                                    onClick={handlePrintDraftFromTabbar}
                                    disabled={billableCart.length === 0}
                                    title={tm('bPrintDraftTabbar')}
                                    aria-label={tm('bPrintDraftTabbar')}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        padding: isMobile ? '4px 10px' : '8px 14px',
                                        borderRadius: 8,
                                        border: '1px solid #7c3aed',
                                        background: billableCart.length === 0 ? '#f3f4f6' : '#ede9fe',
                                        color: billableCart.length === 0 ? '#9ca3af' : '#5b21b6',
                                        fontSize: isMobile ? 12 : 13,
                                        fontWeight: 700,
                                        cursor: billableCart.length === 0 ? 'not-allowed' : 'pointer',
                                        minHeight: isMobile ? 32 : 44,
                                        touchAction: 'manipulation',
                                        flexShrink: 0,
                                        whiteSpace: 'nowrap',
                                        transition: 'background 0.12s, color 0.12s',
                                    }}
                                    onMouseEnter={e => {
                                        if (billableCart.length > 0) e.currentTarget.style.background = '#ddd6fe';
                                    }}
                                    onMouseLeave={e => {
                                        if (billableCart.length > 0) e.currentTarget.style.background = '#ede9fe';
                                    }}
                                >
                                    <Printer size={18} strokeWidth={2.25} />
                                    {tm('bPrintDraftTabbar')}
                                </button>
                            </div>
                        </div>
                        {isMobile && activeSpecialists.length > 0 && (isStandaloneProductSales || tab === 'services') && (
                            <div
                                title={`${tm('bDefaultSpecialist')}: ${tm('bDefaultSpecialistHint')}`}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    marginTop: 6,
                                    minWidth: 0,
                                    width: '100%',
                                }}
                            >
                                <span style={{
                                    flexShrink: 0,
                                    fontSize: 10,
                                    fontWeight: 800,
                                    letterSpacing: '0.06em',
                                    textTransform: 'uppercase',
                                    color: '#6b7280',
                                }}>
                                    {tm('bStaffName')}
                                </span>
                                <div
                                    role="listbox"
                                    aria-label={tm('bDefaultSpecialist')}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        flex: 1,
                                        minWidth: 0,
                                        overflowX: 'auto',
                                        scrollbarWidth: 'none',
                                        WebkitOverflowScrolling: 'touch',
                                        touchAction: 'manipulation',
                                    }}
                                >
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected={!defaultSpecialistId}
                                        title={tm('bDefaultSpecialistPlaceholder')}
                                        onClick={() => clearDefaultSpecialist()}
                                        style={{
                                            ...UZMAN_CHIP_TOUCH,
                                            minWidth: 32,
                                            minHeight: 32,
                                            width: 32,
                                            height: 32,
                                            padding: 0,
                                            flexShrink: 0,
                                            border: !defaultSpecialistId ? 'none' : '1px solid #e5e7eb',
                                            background: !defaultSpecialistId ? (isStandaloneProductSales ? '#0d9488' : '#7c3aed') : '#f3f4f6',
                                            color: !defaultSpecialistId ? '#fff' : '#6b7280',
                                            fontSize: 12,
                                            lineHeight: 1,
                                        }}
                                    >
                                        —
                                    </button>
                                    {activeSpecialists.map(s => {
                                        const sel = defaultSpecialistId === s.id;
                                        const staffColor = s.color || (isStandaloneProductSales ? '#0d9488' : '#7c3aed');
                                        return (
                                            <button
                                                key={s.id}
                                                type="button"
                                                role="option"
                                                aria-selected={sel}
                                                title={s.name}
                                                onClick={() => pickDefaultSpecialist(s.id)}
                                                style={{
                                                    ...UZMAN_CHIP_TOUCH,
                                                    minHeight: 32,
                                                    minWidth: 0,
                                                    padding: '0 10px',
                                                    flexShrink: 0,
                                                    justifyContent: 'flex-start',
                                                    gap: 6,
                                                    border: sel ? 'none' : `1.5px solid ${staffColor}`,
                                                    background: sel ? staffColor : '#f8fafc',
                                                    color: sel ? '#fff' : '#374151',
                                                    fontSize: 12,
                                                    fontWeight: sel ? 800 : 700,
                                                    whiteSpace: 'nowrap',
                                                }}
                                            >
                                                <span style={{
                                                    width: 18,
                                                    height: 18,
                                                    borderRadius: 6,
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    background: sel ? 'rgba(255,255,255,0.22)' : `${staffColor}22`,
                                                    color: sel ? '#fff' : staffColor,
                                                    fontSize: 9,
                                                    fontWeight: 800,
                                                    flexShrink: 0,
                                                }}>
                                                    {specInitials(s.name)}
                                                </span>
                                                {s.name}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                        {tab === 'services' && !useCategorySidebar && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 6 : 8, marginTop: isMobile ? 6 : 8 }}>
                                <div
                                    role="tablist"
                                    aria-label={tm('bServiceMainCategoryFilter')}
                                    style={{
                                        display: 'flex',
                                        gap: 6,
                                        overflowX: 'auto',
                                        flexWrap: isMobile ? 'nowrap' : 'wrap',
                                        alignItems: 'center',
                                        flex: '0 0 auto',
                                        minWidth: 0,
                                        scrollbarWidth: 'none',
                                        WebkitOverflowScrolling: 'touch',
                                    }}
                                >
                                    {['all', ...serviceMainKeys].map(mk => {
                                        const sel = svcFilterMain === mk;
                                        return (
                                            <button
                                                key={mk}
                                                type="button"
                                                role="tab"
                                                aria-selected={sel}
                                                onClick={() => {
                                                    setSvcFilterMain(mk);
                                                    setSvcFilterLeaf('all');
                                                }}
                                                style={{
                                                    flexShrink: 0, padding: isMobile ? '4px 10px' : '8px 14px', borderRadius: 8,
                                                    border: sel ? 'none' : '1px solid #e5e7eb',
                                                    background: sel ? '#ede9fe' : '#f9fafb',
                                                    color: sel ? '#7c3aed' : '#6b7280',
                                                    fontSize: isMobile ? 11 : 12, fontWeight: 700, cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.05em',
                                                    minHeight: isMobile ? 30 : 40, touchAction: 'manipulation',
                                                }}
                                            >
                                                {mk === 'all' ? tm('bAll') : labelForCategoryKey(mk)}
                                            </button>
                                        );
                                    })}
                                </div>
                                {svcFilterMain !== 'all' && serviceSubKeysForMain.length > 1 && (
                                    <div
                                        role="tablist"
                                        aria-label={tm('bServiceSubCategoryFilter')}
                                        style={{
                                            display: 'flex',
                                            gap: 6,
                                            overflowX: 'auto',
                                            flexWrap: isMobile ? 'nowrap' : 'wrap',
                                            alignItems: 'center',
                                            flex: '0 0 auto',
                                            scrollbarWidth: 'none',
                                            WebkitOverflowScrolling: 'touch',
                                        }}
                                    >
                                        {['all', ...serviceSubKeysForMain].map(lk => {
                                            const sel = svcFilterLeaf === lk;
                                            return (
                                                <button
                                                    key={lk}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={sel}
                                                    onClick={() => setSvcFilterLeaf(lk)}
                                                    style={{
                                                        flexShrink: 0, padding: isMobile ? '3px 8px' : '6px 12px', borderRadius: 8,
                                                        border: sel ? 'none' : '1px solid #e5e7eb',
                                                        background: sel ? '#ddd6fe' : '#fff',
                                                        color: sel ? '#5b21b6' : '#64748b',
                                                        fontSize: isMobile ? 10 : 11, fontWeight: 700, cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.04em',
                                                        minHeight: isMobile ? 28 : 36, touchAction: 'manipulation',
                                                    }}
                                                >
                                                    {lk === 'all' ? tm('bAll') : labelForCategoryKey(lk)}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}
                        {tab === 'products' && !useCategorySidebar && (
                            <div
                                role="tablist"
                                aria-label={tm('bCategorySidebarHeading')}
                                style={{
                                    display: 'flex',
                                    gap: 6,
                                    overflowX: 'auto',
                                    flexWrap: isMobile ? 'nowrap' : 'wrap',
                                    alignItems: 'center',
                                    flex: '0 0 auto',
                                    scrollbarWidth: 'none',
                                    marginTop: 8,
                                    WebkitOverflowScrolling: 'touch',
                                }}
                            >
                                {['all', ...productCategories].map(cat => (
                                    <button key={cat} role="tab" aria-selected={category === cat} onClick={() => setCategory(cat)} style={{
                                        flexShrink: 0, padding: isMobile ? '4px 10px' : '8px 14px', borderRadius: 8,
                                        border: category === cat ? 'none' : '1px solid #e5e7eb',
                                        background: category === cat ? '#ccfbf1' : '#f9fafb',
                                        color: category === cat ? '#0d9488' : '#6b7280',
                                        fontSize: isMobile ? 11 : 12, fontWeight: 700, cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.05em',
                                        minHeight: isMobile ? 30 : 40, touchAction: 'manipulation',
                                    }}>
                                        {cat === 'all' ? tm('bAll') : labelForCategoryKey(cat)}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Kategori: RestPOS tarzı sol şerit veya tam genişlik grid */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'row', overflow: 'hidden', minHeight: 0, minWidth: 0 }}>
                        {useCategorySidebar && (
                            <aside
                                className="custom-scrollbar"
                                style={{
                                    width: isMobile ? 160 : 200,
                                    flexShrink: 0,
                                    background: '#f8fafc',
                                    borderRight: '1px solid #e2e8f0',
                                    overflowY: 'auto',
                                    overflowX: 'hidden',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    padding: '12px 10px 16px',
                                    gap: 8,
                                    alignItems: 'stretch',
                                    boxShadow: 'inset -1px 0 0 rgba(148, 163, 184, 0.12)',
                                }}
                            >
                                <div style={{
                                    fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase',
                                    letterSpacing: '0.14em', padding: '4px 8px 2px',
                                }}>
                                    {tm('bCategorySidebarHeading')}
                                </div>
                                {tab === 'services' ? (
                                    <>
                                        <div style={{
                                            fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase',
                                            letterSpacing: '0.14em', padding: '4px 8px 2px',
                                        }}>
                                            {tm('bServiceMainCategoryFilter')}
                                        </div>
                                        {['all', ...serviceMainKeys].map(mk => {
                                            const sel = svcFilterMain === mk;
                                            return (
                                                <button
                                                    key={mk}
                                                    type="button"
                                                    onClick={() => {
                                                        setSvcFilterMain(mk);
                                                        setSvcFilterLeaf('all');
                                                    }}
                                                    style={{
                                                        width: '100%',
                                                        textAlign: 'left',
                                                        padding: '12px 14px',
                                                        borderRadius: 14,
                                                        border: sel ? '2px solid #7c3aed' : '2px solid transparent',
                                                        background: sel ? '#ede9fe' : '#fff',
                                                        color: sel ? '#5b21b6' : '#64748b',
                                                        fontSize: 13,
                                                        fontWeight: sel ? 800 : 600,
                                                        cursor: 'pointer',
                                                        textTransform: 'uppercase',
                                                        letterSpacing: '0.04em',
                                                        lineHeight: 1.25,
                                                        wordBreak: 'break-word',
                                                        touchAction: 'manipulation',
                                                        boxShadow: sel ? '0 4px 14px rgba(124, 58, 237, 0.12)' : '0 1px 2px rgba(15, 23, 42, 0.06)',
                                                    }}
                                                >
                                                    {mk === 'all' ? tm('bAll') : labelForCategoryKey(mk)}
                                                </button>
                                            );
                                        })}
                                        {svcFilterMain !== 'all' && serviceSubKeysForMain.length > 1 && (
                                            <>
                                                <div style={{
                                                    fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase',
                                                    letterSpacing: '0.14em', padding: '10px 8px 2px',
                                                }}>
                                                    {tm('bServiceSubCategoryFilter')}
                                                </div>
                                                {['all', ...serviceSubKeysForMain].map(lk => {
                                                    const sel = svcFilterLeaf === lk;
                                                    return (
                                                        <button
                                                            key={lk}
                                                            type="button"
                                                            onClick={() => setSvcFilterLeaf(lk)}
                                                            style={{
                                                                width: '100%',
                                                                textAlign: 'left',
                                                                padding: '10px 14px',
                                                                borderRadius: 14,
                                                                border: sel ? '2px solid #8b5cf6' : '2px solid transparent',
                                                                background: sel ? '#ddd6fe' : '#fff',
                                                                color: sel ? '#5b21b6' : '#64748b',
                                                                fontSize: 12,
                                                                fontWeight: sel ? 800 : 600,
                                                                cursor: 'pointer',
                                                                textTransform: 'uppercase',
                                                                letterSpacing: '0.04em',
                                                                lineHeight: 1.25,
                                                                wordBreak: 'break-word',
                                                                touchAction: 'manipulation',
                                                            }}
                                                        >
                                                            {lk === 'all' ? tm('bAll') : labelForCategoryKey(lk)}
                                                        </button>
                                                    );
                                                })}
                                            </>
                                        )}
                                    </>
                                ) : (
                                    ['all', ...productCategories].map(cat => {
                                        const sel = category === cat;
                                        const label = cat === 'all' ? tm('bAll') : labelForCategoryKey(cat);
                                        return (
                                            <button
                                                key={cat}
                                                type="button"
                                                onClick={() => setCategory(cat)}
                                                style={{
                                                    width: '100%',
                                                    textAlign: 'left',
                                                    padding: '12px 14px',
                                                    borderRadius: 14,
                                                    border: sel ? '2px solid #0d9488' : '2px solid transparent',
                                                    background: sel ? '#ccfbf1' : '#fff',
                                                    color: sel ? '#0f766e' : '#64748b',
                                                    fontSize: 13,
                                                    fontWeight: sel ? 800 : 600,
                                                    cursor: 'pointer',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '0.04em',
                                                    lineHeight: 1.25,
                                                    wordBreak: 'break-word',
                                                    touchAction: 'manipulation',
                                                    boxShadow: sel ? '0 4px 14px rgba(13, 148, 136, 0.18)' : '0 1px 2px rgba(15, 23, 42, 0.06)',
                                                }}
                                            >
                                                {label}
                                            </button>
                                        );
                                    })
                                )}
                            </aside>
                        )}
                    {/* Grid */}
                    <div style={{ flex: 1, minWidth: 0, minHeight: isMobile ? 160 : 0, overflowY: 'auto', padding: '10px 12px', display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(min(100%, 148px), 1fr))', gridAutoRows: 'max-content', gap: 8, alignContent: 'start' }} className="custom-scrollbar">
                        {tab === 'services' && filteredSvcs.map(svc => {
                            const catPath = beautyServiceCategoryPathLabel(svc, beautyCategoryMasters, posServiceCategoryLabels);
                            const pathLine = `${catPath} · ${svc.duration_min}${tm('bDkSuffix')}`;
                            return (
                            <button key={svc.id} onClick={() => addService(svc)} style={{
                                background: '#fff', border: '1px solid #e8e4f0',
                                borderTop: `3px solid ${svc.color ?? '#7c3aed'}`,
                                borderRadius: 7, padding: '10px', textAlign: 'left', cursor: 'pointer',
                                transition: 'box-shadow 0.1s',
                                overflow: 'hidden', minWidth: 0, maxWidth: '100%', minHeight: 76, alignSelf: 'start',
                            }}
                                onMouseEnter={e => (e.currentTarget.style.boxShadow = '0 0 0 2px rgba(124,58,237,0.15)')}
                                onMouseLeave={e => (e.currentTarget.style.boxShadow = 'none')}
                            >
                                <p
                                    title={svc.name}
                                    style={{
                                        fontSize: 12, fontWeight: 700, color: '#111827', marginBottom: 3, lineHeight: 1.3,
                                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                    }}
                                >{svc.name}</p>
                                <p
                                    title={pathLine}
                                    style={{
                                        fontSize: 10, fontWeight: 600, color: '#9ca3af', marginBottom: 6, textTransform: 'uppercase',
                                        overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                                        overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.35,
                                    }}
                                >
                                    {pathLine}
                                </p>
                                <p style={{ fontSize: 13, fontWeight: 800, color: svc.color ?? '#7c3aed' }}>{fmt(svc.price)}</p>
                            </button>
                            );
                        })}
                        {tab === 'packages' && packages.filter(pkg => !svcQ.trim() || pkg.name.toLowerCase().includes(svcQ.toLowerCase())).map(pkg => {
                            const fp = pkg.price * (1 - (pkg.discount_pct ?? 0) / 100);
                            const pkgMeta = tm('bPackageSessionsDays').replace('{sessions}', String(pkg.total_sessions)).replace('{days}', String(pkg.validity_days));
                            return (
                                <button key={pkg.id} onClick={() => addPackage(pkg)} style={{
                                    background: '#fff', border: '1px solid #e8e4f0',
                                    borderTop: `3px solid ${pkg.color ?? '#7c3aed'}`,
                                    borderRadius: 7, padding: '10px', textAlign: 'left', cursor: 'pointer',
                                    overflow: 'hidden', minWidth: 0, maxWidth: '100%', minHeight: 76, alignSelf: 'start',
                                }}>
                                    <p
                                        title={pkg.name}
                                        style={{
                                            fontSize: 12, fontWeight: 700, color: '#111827', marginBottom: 3,
                                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                        }}
                                    >{pkg.name}</p>
                                    <p
                                        title={pkgMeta}
                                        style={{
                                            fontSize: 10, fontWeight: 600, color: '#9ca3af', marginBottom: 6,
                                            overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                                            overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.35,
                                        }}
                                    >
                                        {pkgMeta}
                                    </p>
                                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
                                        <span style={{ fontSize: 13, fontWeight: 800, color: pkg.color ?? '#7c3aed' }}>{fmt(fp)}</span>
                                        {(pkg.discount_pct ?? 0) > 0 && (
                                            <>
                                                <span style={{ fontSize: 10, color: '#9ca3af', textDecoration: 'line-through' }}>{fmt(pkg.price)}</span>
                                                <span style={{ fontSize: 9, fontWeight: 800, color: '#dc2626', background: '#fef2f2', padding: '1px 5px', borderRadius: 3, border: '1px solid #fecaca' }}>-%{pkg.discount_pct}%</span>
                                            </>
                                        )}
                                    </div>
                                </button>
                            );
                        })}
                        {tab === 'products' && filteredRetailProducts.map(p => {
                            const prodMeta = `${p.category ? labelForCategoryKey(p.category) : tm('bCategoryGeneral')}${p.barcode ? ` · ${p.barcode}` : ''}`;
                            return (
                            <button key={p.id} onClick={() => addRetailProduct(p)} style={{
                                background: '#fff', border: '1px solid #e8e4f0',
                                borderTop: '3px solid #0d9488',
                                borderRadius: 7, padding: '10px', textAlign: 'left', cursor: 'pointer',
                                transition: 'box-shadow 0.1s',
                                overflow: 'hidden', minWidth: 0, maxWidth: '100%', minHeight: 76, alignSelf: 'start',
                            }}
                                onMouseEnter={e => (e.currentTarget.style.boxShadow = '0 0 0 2px rgba(13,148,136,0.2)')}
                                onMouseLeave={e => (e.currentTarget.style.boxShadow = 'none')}
                            >
                                <p
                                    title={p.name}
                                    style={{
                                        fontSize: 12, fontWeight: 700, color: '#111827', marginBottom: 3, lineHeight: 1.3,
                                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                    }}
                                >{p.name}</p>
                                <p
                                    title={prodMeta}
                                    style={{
                                        fontSize: 10, fontWeight: 600, color: '#9ca3af', marginBottom: 6,
                                        overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                                        overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.35,
                                    }}
                                >
                                    {prodMeta}
                                </p>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, minWidth: 0 }}>
                                    <span style={{ fontSize: 13, fontWeight: 800, color: '#0d9488', flexShrink: 0 }}>{fmt(p.price)}</span>
                                    <span style={{ fontSize: 10, fontWeight: 600, color: (p.stock ?? 0) <= 0 ? '#ef4444' : '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {tm('stockLabel')}: {p.stock ?? 0}
                                    </span>
                                </div>
                            </button>
                            );
                        })}
                        {tab === 'services' && filteredSvcs.length === 0 && (
                            <div style={{ gridColumn: '1/-1', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '40px 0', color: '#d1d5db', gap: 8 }}>
                                <Scissors size={28} />
                                <p style={{ fontSize: 12, fontWeight: 600 }}>{tm('bServiceNotFound')}</p>
                            </div>
                        )}
                        {tab === 'products' && filteredRetailProducts.length === 0 && (
                            <div style={{ gridColumn: '1/-1', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '40px 0', color: '#d1d5db', gap: 8 }}>
                                <ShoppingBag size={28} />
                                <p style={{ fontSize: 12, fontWeight: 600 }}>{tm('bProductNotFound')}</p>
                            </div>
                        )}
                    </div>
                    </div>
                </div>

                {/* ── RIGHT: Cart + Appointment + Checkout ─────────── */}
                <div
                    style={{
                        width: isMobile ? '100%' : 'clamp(300px, 32vw, 420px)',
                        height: '100%',
                        maxHeight: undefined,
                        display: isMobile && mobilePane !== 'cart' ? 'none' : 'flex',
                        flexDirection: 'column',
                        background: '#fff',
                        overflow: 'hidden',
                        borderTop: isMobile ? '1px solid #e5e7eb' : undefined,
                        flex: isMobile ? 1 : undefined,
                        flexShrink: isMobile ? 1 : 0,
                        minWidth: isMobile ? 0 : 280,
                        minHeight: 0,
                    }}
                >

                    {/* Customer Section - Compact & Modern */}
                    <div style={{ padding: isMobile ? '8px 10px' : '12px 14px', borderBottom: '1px solid #f3f4f6', flexShrink: 0 }}>
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '10px 14px',
                            background: customer ? '#f5f3ff' : '#fafafa',
                            borderRadius: 12,
                            border: `1px solid ${customer ? '#ddd6fe' : '#e5e7eb'}`,
                            transition: 'all 0.2s ease',
                            boxShadow: customer ? '0 2px 4px rgba(124, 58, 237, 0.05)' : 'none'
                        }}>
                            <div style={{
                                width: 36,
                                height: 36,
                                background: customer ? '#7c3aed' : '#f3f4f6',
                                borderRadius: 10,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: customer ? '#fff' : '#9ca3af',
                                fontSize: 14,
                                fontWeight: 800,
                                flexShrink: 0
                            }}>
                                {customer ? customer.name.charAt(0).toUpperCase() : <User size={18} />}
                            </div>

                            <div style={{ flex: 1, minWidth: 0 }}>
                                {customer ? (
                                    <>
                                        <p style={{ fontSize: 13, fontWeight: 700, color: '#111827', margin: 0 }}>{customer.name}</p>
                                        {customer.phone && <p style={{ fontSize: 11, color: '#6b7280', margin: 0, marginTop: 2 }}>{customer.phone}</p>}
                                    </>
                                ) : (
                                    <button
                                        onClick={() => { setShowCustModal(true); setCustModalQ(''); setShowAddForm(false); }}
                                        style={{
                                            background: 'none',
                                            border: 'none',
                                            padding: 0,
                                            fontSize: 13,
                                            fontWeight: 600,
                                            color: '#6b7280',
                                            cursor: 'pointer',
                                            textAlign: 'left',
                                            width: '100%'
                                        }}
                                    >
                                        {tm('bSelectCustomer')}...
                                    </button>
                                )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                {customer && (
                                    <button
                                        onClick={() => setCustomer(null)}
                                        style={{
                                            width: 28,
                                            height: 28,
                                            borderRadius: 8,
                                            border: 'none',
                                            background: '#fee2e2',
                                            color: '#ef4444',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                                <button
                                    onClick={() => { setShowCustModal(true); setCustModalQ(''); setShowAddForm(false); }}
                                    style={{
                                        width: 28,
                                        height: 28,
                                        borderRadius: 8,
                                        border: '1px solid #e5e7eb',
                                        background: '#fff',
                                        color: '#374151',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        transition: 'all 0.1s'
                                    }}
                                    onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                                    onMouseLeave={e => e.currentTarget.style.background = '#fff'}
                                >
                                    <MoreHorizontal size={14} />
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Modern Customer Modal */}
                    {showCustModal && (
                        <div style={{
                            position: 'fixed',
                            inset: 0,
                            background: 'rgba(17, 24, 39, 0.4)',
                            backdropFilter: 'blur(8px)',
                            zIndex: 200,
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'center',
                            padding: 'max(16px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom))',
                            overflowY: 'auto',
                            WebkitOverflowScrolling: 'touch',
                        }}>
                            <div style={{
                                background: '#fff',
                                borderRadius: 20,
                                width: '100%',
                                maxWidth: showAddForm ? 520 : 480,
                                maxHeight: 'min(85vh, calc(100dvh - 48px))',
                                minHeight: 0,
                                margin: 'auto 0',
                                display: 'flex',
                                flexDirection: 'column',
                                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                                overflow: 'hidden',
                                border: '1px solid rgba(255,255,255,0.1)'
                            }}>
                                {/* Header */}
                                <div style={{
                                    padding: '24px 24px 16px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between'
                                }}>
                                    <div>
                                        <h3 style={{ fontSize: 18, fontWeight: 800, color: '#111827', margin: 0 }}>{tm('bSelectCustomer')}</h3>
                                        <p style={{ fontSize: 13, color: '#6b7280', margin: '4px 0 0' }}>{tm('bSaleSelectCustomerHelp')}</p>
                                    </div>
                                    <button
                                        onClick={() => setShowCustModal(false)}
                                        style={{
                                            width: 32,
                                            height: 32,
                                            borderRadius: 10,
                                            background: '#f3f4f6',
                                            border: 'none',
                                            cursor: 'pointer',
                                            color: '#6b7280',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center'
                                        }}
                                    >
                                        <X size={18} />
                                    </button>
                                </div>

                                {/* Search Bar */}
                                <div style={{ padding: '0 24px 16px' }}>
                                    <div style={{ position: 'relative' }}>
                                        <Search size={18} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }} />
                                        <input
                                            autoFocus
                                            value={custModalQ}
                                            onChange={e => setCustModalQ(e.target.value)}
                                            placeholder={tm('bSearchPlaceholderCustomer')}
                                            style={{
                                                width: '100%',
                                                height: 46,
                                                padding: '0 16px 0 44px',
                                                background: '#f9fafb',
                                                border: '1px solid #e5e7eb',
                                                borderRadius: 14,
                                                fontSize: 14,
                                                fontWeight: 500,
                                                color: '#111827',
                                                outline: 'none',
                                                boxSizing: 'border-box',
                                                transition: 'all 0.2s'
                                            }}
                                            onFocus={e => e.currentTarget.style.borderColor = '#7c3aed'}
                                            onBlur={e => e.currentTarget.style.borderColor = '#e5e7eb'}
                                        />
                                    </div>
                                </div>

                                {/* List Section — yeni kayıt formunda alan açılsın diye yükseklik sınırlı */}
                                <div style={{
                                    flex: showAddForm ? '0 1 auto' : 1,
                                    overflowY: 'auto',
                                    padding: '0 12px 12px',
                                    minHeight: showAddForm ? 0 : 200,
                                    maxHeight: showAddForm ? 'min(22vh, 180px)' : undefined,
                                }} className="custom-scrollbar">
                                    {filteredCusts.length === 0 ? (
                                        <div style={{ padding: '40px 0', textAlign: 'center' }}>
                                            <div style={{
                                                width: 48, height: 48, background: '#f3f4f6', borderRadius: 16,
                                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                                color: '#9ca3af', marginBottom: 12
                                            }}>
                                                <User size={24} />
                                            </div>
                                            <p style={{ fontSize: 14, fontWeight: 600, color: '#6b7280' }}>{tm('bCustomerNotFoundList')}</p>
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                            {filteredCusts.map(c => (
                                                <button key={c.id}
                                                    onClick={() => { setCustomer(c); setShowCustModal(false); setCustModalQ(''); }}
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 12,
                                                        width: '100%',
                                                        padding: '12px',
                                                        background: 'transparent',
                                                        border: 'none',
                                                        borderRadius: 12,
                                                        cursor: 'pointer',
                                                        textAlign: 'left',
                                                        transition: 'all 0.15s ease'
                                                    }}
                                                    onMouseEnter={e => {
                                                        e.currentTarget.style.background = '#f5f3ff';
                                                        e.currentTarget.style.transform = 'translateX(4px)';
                                                    }}
                                                    onMouseLeave={e => {
                                                        e.currentTarget.style.background = 'transparent';
                                                        e.currentTarget.style.transform = 'translateX(0)';
                                                    }}
                                                >
                                                    <div style={{
                                                        width: 40,
                                                        height: 40,
                                                        background: '#ede9fe',
                                                        borderRadius: 10,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        color: '#7c3aed',
                                                        fontSize: 14,
                                                        fontWeight: 800,
                                                        flexShrink: 0
                                                    }}>
                                                        {c.name.charAt(0).toUpperCase()}
                                                    </div>
                                                    <div style={{ flex: 1, minWidth: 0 }}>
                                                        <p style={{ fontSize: 14, fontWeight: 700, color: '#111827', margin: 0 }}>{c.name}</p>
                                                        {c.phone && <p style={{ fontSize: 12, color: '#6b7280', margin: '2px 0 0' }}>{c.phone}</p>}
                                                    </div>
                                                    <div style={{ color: '#d1d5db' }}>
                                                        <ChevronDown size={18} style={{ transform: 'rotate(-90deg)' }} />
                                                    </div>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {/* Quick Add / Footer — butonlar her zaman görünsün */}
                                <div style={{
                                    padding: '16px 24px 24px',
                                    borderTop: '1px solid #f3f4f6',
                                    background: '#fafafa',
                                    flexShrink: 0,
                                }}>
                                    {!showAddForm ? (
                                        <button
                                            onClick={() => {
                                                setShowAddForm(true);
                                                setNewCust(emptyQuickAddCustomer());
                                                void beautyService.generateNextFileId().then(next => {
                                                    setNewCust(p => (p.file_id.trim() ? p : { ...p, file_id: next }));
                                                }).catch(() => { /* no-op */ });
                                            }}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: 8,
                                                width: '100%',
                                                height: 44,
                                                background: '#7c3aed',
                                                border: 'none',
                                                borderRadius: 12,
                                                cursor: 'pointer',
                                                color: '#fff',
                                                fontSize: 14,
                                                fontWeight: 700,
                                                boxShadow: '0 4px 12px rgba(124, 58, 237, 0.2)'
                                            }}
                                        >
                                            <UserPlus size={18} />
                                            {tm('bNewCustomer')}
                                        </button>
                                    ) : (
                                        <div style={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: 10,
                                            background: '#fff',
                                            padding: 16,
                                            borderRadius: 14,
                                            border: '1px solid #e5e7eb',
                                            minHeight: 0,
                                        }}>
                                            <h4 style={{ margin: '0 0 5px', fontSize: 13, fontWeight: 700, color: '#374151', flexShrink: 0 }}>{tm('bFormNewRecord')}</h4>
                                            <div style={{ maxHeight: 'min(36vh, 300px)', overflowY: 'auto', paddingRight: 4 }} className="custom-scrollbar">
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                                    <Field label={tm('custLabelFullName')}>
                                                        <input value={newCust.name} onChange={e => setNewCust(p => ({ ...p, name: e.target.value }))} placeholder={tm('bPlaceholderNameRequired')} style={{ ...iStyle, borderRadius: 10, height: 40 }} />
                                                    </Field>
                                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                                                        <Field label={tm('custLabelPhone1')}>
                                                            <input value={newCust.phone} onChange={e => setNewCust(p => ({ ...p, phone: e.target.value }))} placeholder={tm('bPhone')} style={{ ...iStyle, borderRadius: 10, height: 40 }} />
                                                        </Field>
                                                        <Field label={tm('custLabelPhone2')}>
                                                            <input value={newCust.phone2} onChange={e => setNewCust(p => ({ ...p, phone2: e.target.value }))} placeholder={tm('custPhPhone2')} style={{ ...iStyle, borderRadius: 10, height: 40 }} />
                                                        </Field>
                                                    </div>
                                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                                                        <Field label={tm('custLabelBirthDate')}>
                                                            <input type="date" value={newCust.birth_date} onChange={e => setNewCust(p => ({ ...p, birth_date: e.target.value }))} placeholder={tm('custPhBirthDate')} style={{ ...iStyle, borderRadius: 10, height: 40 }} />
                                                        </Field>
                                                        <Field label={tm('custLabelFileId')}>
                                                            <input
                                                                value={newCust.file_id}
                                                                onChange={e => setNewCust(p => ({ ...p, file_id: e.target.value }))}
                                                                placeholder={tm('custPhFileIdAuto')}
                                                                style={{ ...iStyle, borderRadius: 10, height: 40 }}
                                                                autoComplete="off"
                                                            />
                                                        </Field>
                                                    </div>
                                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                                                        <Field label={tm('bGender')}>
                                                            <select
                                                                value={newCust.gender}
                                                                onChange={e =>
                                                                    setNewCust(p => ({
                                                                        ...p,
                                                                        gender: e.target.value as typeof p.gender,
                                                                    }))
                                                                }
                                                                style={{ ...selStyle, borderRadius: 10, height: 40 }}
                                                            >
                                                                <option value="">Select</option>
                                                                <option value="female">Female</option>
                                                                <option value="male">Male</option>
                                                                <option value="other">Other</option>
                                                            </select>
                                                        </Field>
                                                        <Field label={tm('bCustomerTier')}>
                                                            <select
                                                                value={newCust.customer_tier}
                                                                onChange={e =>
                                                                    setNewCust(p => ({
                                                                        ...p,
                                                                        customer_tier: e.target.value === 'vip' ? 'vip' : 'normal',
                                                                    }))
                                                                }
                                                                style={{ ...selStyle, borderRadius: 10, height: 40 }}
                                                            >
                                                                <option value="normal">{tm('bCustomerTierNormal')}</option>
                                                                <option value="vip">{tm('bCustomerTierVip')}</option>
                                                            </select>
                                                        </Field>
                                                    </div>
                                                    <Field label={tm('custLabelAddress')}>
                                                        <textarea value={newCust.address} onChange={e => setNewCust(p => ({ ...p, address: e.target.value }))} placeholder={tm('custPhAddress')} rows={2} style={{ ...iStyle, height: 'auto', padding: '8px 10px', resize: 'vertical', lineHeight: 1.45, borderRadius: 10 }} />
                                                    </Field>
                                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                                                        <Field label={tm('custLabelOccupation')}>
                                                            <input value={newCust.occupation} onChange={e => setNewCust(p => ({ ...p, occupation: e.target.value }))} placeholder={tm('custPhOccupation')} style={{ ...iStyle, borderRadius: 10, height: 40 }} />
                                                        </Field>
                                                        <Field label={tm('custLabelEmail')}>
                                                            <input type="email" value={newCust.email} onChange={e => setNewCust(p => ({ ...p, email: e.target.value }))} placeholder={tm('custPhEmail')} style={{ ...iStyle, borderRadius: 10, height: 40 }} />
                                                        </Field>
                                                    </div>
                                                    <Field label={tm('custLabelHeardFrom')}>
                                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
                                                            <select
                                                                value={newCust.heard_from}
                                                                onChange={e => setNewCust(p => ({ ...p, heard_from: e.target.value }))}
                                                                style={{ ...selStyle, borderRadius: 10, height: 40 }}
                                                            >
                                                                <option value="">{tm('custGenderSelect')}</option>
                                                                {heardFromOptions.map((opt) => (
                                                                    <option key={opt} value={opt}>{opt}</option>
                                                                ))}
                                                            </select>
                                                            <button
                                                                type="button"
                                                                onClick={addHeardFromOption}
                                                                style={{
                                                                    height: 40,
                                                                    padding: '0 12px',
                                                                    border: '1px solid #e5e7eb',
                                                                    borderRadius: 10,
                                                                    background: '#fff',
                                                                    color: '#374151',
                                                                    cursor: 'pointer',
                                                                    fontSize: 12,
                                                                    fontWeight: 700,
                                                                }}
                                                            >
                                                                + Ekle
                                                            </button>
                                                        </div>
                                                        <input
                                                            value={heardFromDraft}
                                                            onChange={e => setHeardFromDraft(e.target.value)}
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter') {
                                                                    e.preventDefault();
                                                                    addHeardFromOption();
                                                                }
                                                            }}
                                                            placeholder={tm('custPhHeardFrom')}
                                                            style={{ ...iStyle, borderRadius: 10, height: 36, marginTop: 6 }}
                                                        />
                                                    </Field>
                                                    <Field label={tm('custLabelAbout')}>
                                                        <textarea value={newCust.notes} onChange={e => setNewCust(p => ({ ...p, notes: e.target.value }))} placeholder={tm('custPhAbout')} rows={2} style={{ ...iStyle, height: 'auto', padding: '8px 10px', resize: 'vertical', lineHeight: 1.45, borderRadius: 10 }} />
                                                    </Field>
                                                </div>
                                            </div>
                                            <div style={{ display: 'flex', gap: 8, marginTop: 5, flexShrink: 0, paddingTop: 4 }}>
                                                <button type="button" onClick={() => { setShowAddForm(false); setNewCust(emptyQuickAddCustomer()); }} style={{ flex: 1, height: 42, border: '1px solid #e5e7eb', borderRadius: 10, background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#6b7280' }}>{tm('cancel')}</button>
                                                <button type="button" onClick={handleSaveNewCustomer} disabled={!newCust.name.trim() || savingCust} style={{ flex: 1.5, height: 42, border: 'none', borderRadius: 10, background: '#7c3aed', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 700, opacity: (!newCust.name.trim() || savingCust) ? 0.6 : 1 }}>
                                                    {savingCust ? '...' : tm('bSaveCustomerButton')}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Cart Section (Scrollable) */}
                    <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }} className="custom-scrollbar">
                        {billableCart.length === 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#d1d5db', gap: 8 }}>
                                <Sparkles size={32} />
                                <p style={{ fontSize: 12, fontWeight: 600 }}>{tm('bCartEmptyHint')}</p>
                            </div>
                        ) : visualCart.map(line => {
                            // 14.10.2026 — DEPOSIT satırı özel kompakt kart:
                            // kaldır butonu YOK (reservationAmount ile bağlı),
                            // qty +/− YOK, sadece tutar gösterilir. Mor renkli.
                            const isDeposit = line.type === 'deposit';
                            return (
                            <div
                                key={line.uid}
                                data-testid={isDeposit ? 'appointment-deposit-line' : undefined}
                                style={{
                                    margin: isMobile ? '0 8px 4px' : '0 10px 6px',
                                    padding: 0,
                                    borderRadius: isMobile ? 8 : 10,
                                    border: isDeposit
                                        ? '1px solid #e9d5ff'
                                        : '1px solid #e2e8f0',
                                    background: isDeposit
                                        ? 'linear-gradient(135deg, #faf5ff 0%, #f3e8ff 100%)'
                                        : '#fff',
                                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
                                    position: 'relative',
                                    overflow: 'hidden',
                                }}
                                onContextMenu={(e) => {
                                    if (line.type !== 'service') return;
                                    e.preventDefault();
                                    openMonthlyCartModalForUid(line.uid);
                                }}
                            >
                                <div
                                    style={{
                                        position: 'absolute',
                                        top: 0,
                                        left: 0,
                                        bottom: 0,
                                        width: 3,
                                        zIndex: 1,
                                        pointerEvents: 'none',
                                        background: line.color ?? '#7c3aed',
                                        borderRadius: '10px 0 0 10px',
                                    }}
                                    aria-hidden
                                />
                                <div style={{ display: 'flex', alignItems: 'stretch', gap: 0, position: 'relative', zIndex: 2 }}>
                                    <div style={{ width: 3, flexShrink: 0 }} aria-hidden />
                                    <div style={{ flex: 1, minWidth: 0, padding: isMobile ? '5px 8px 5px 6px' : '7px 10px 7px 8px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 6 : 8 }}>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <span style={{
                                                    fontSize: isMobile ? 8 : 9,
                                                    fontWeight: 800,
                                                    letterSpacing: '0.08em',
                                                    color: isDeposit ? '#7e22ce' : '#64748b',
                                                    display: 'block',
                                                    marginBottom: isMobile ? 1 : 2,
                                                }}>
                                                    {line.type === 'product'
                                                        ? tm('bLineBadgeProduct')
                                                        : line.type === 'package'
                                                            ? tm('bLineBadgePackage')
                                                            : isDeposit
                                                                ? 'DEPOSIT'
                                                                : tm('bLineBadgeService')}
                                                </span>
                                                <div
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 8,
                                                        flexWrap: 'nowrap',
                                                        width: '100%',
                                                    }}
                                                >
                                                    <p
                                                        title={line.name}
                                                        style={{
                                                            flex: '1 1 0',
                                                            minWidth: 0,
                                                            fontSize: isMobile ? 12 : 13,
                                                            fontWeight: 800,
                                                            color: '#0f172a',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap',
                                                            margin: 0,
                                                            lineHeight: 1.2,
                                                        }}
                                                    >
                                                        {line.name}
                                                        {isDeposit && line.original_unit_price !== undefined && (
                                                            <span style={{
                                                                marginLeft: 6,
                                                                fontSize: 10,
                                                                fontWeight: 600,
                                                                color: '#94a3b8',
                                                                textDecoration: 'line-through',
                                                            }}>
                                                                {fmt(line.original_unit_price * line.qty)}
                                                            </span>
                                                        )}
                                                    </p>
                                                    {!isDeposit && (
                                                        <div
                                                            style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
                                                        >
                                                            <button
                                                                type="button"
                                                                onClick={() => chgQty(line.uid, -1)}
                                                                style={{ width: isMobile ? 20 : 22, height: isMobile ? 20 : 22, border: '1px solid #e2e8f0', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: '#fff', color: '#64748b' }}
                                                            >
                                                                <Minus size={10} />
                                                            </button>
                                                            <span style={{ fontSize: isMobile ? 11 : 12, fontWeight: 800, color: '#1e293b', minWidth: 16, textAlign: 'center' }}>{line.qty}</span>
                                                            <button
                                                                type="button"
                                                                onClick={() => chgQty(line.uid, 1)}
                                                                style={{ width: isMobile ? 20 : 22, height: isMobile ? 20 : 22, border: '1px solid #e2e8f0', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: '#fff', color: '#64748b' }}
                                                            >
                                                                <Plus size={10} />
                                                            </button>
                                                        </div>
                                                    )}
                                                    <span style={{
                                                        fontSize: isMobile ? 12 : 13,
                                                        fontWeight: 800,
                                                        color: isDeposit ? '#7e22ce' : '#0f172a',
                                                        fontVariantNumeric: 'tabular-nums',
                                                        flexShrink: 0,
                                                    }}>
                                                        {fmt((line.original_unit_price ?? line.unit_price) * line.qty)}
                                                    </span>
                                                </div>
                                            </div>
                                            {!isDeposit && (
                                            <button
                                                type="button"
                                                aria-label={tm('bCartLineRemoveAria')}
                                                onClick={() => remLine(line.uid)}
                                                style={{
                                                    background: 'none',
                                                    border: 'none',
                                                    cursor: 'pointer',
                                                    color: '#94a3b8',
                                                    flexShrink: 0,
                                                    padding: 2,
                                                    margin: '-2px -2px 0 0',
                                                    borderRadius: 4,
                                                }}
                                            >
                                                <X size={12} />
                                            </button>
                                            )}
                                        </div>
                                        {(line.type === 'service' || line.type === 'product') && (() => {
                                            const sid = String(line.staff_id ?? '').trim();
                                            const staffLabel = sid
                                                ? (activeSpecialists.find(s => String(s.id) === String(sid))?.name?.trim()
                                                    ?? specialists.find(s => String(s.id) === String(sid))?.name?.trim())
                                                : undefined;
                                            const hasStaff = Boolean(staffLabel);
                                            const missingStaffLabel = line.type === 'service'
                                                ? tm('bLineStaffRequired')
                                                : tm('bLineStaffOptionalCommission');
                                            return (
                                                <div
                                                    style={{
                                                        marginTop: isMobile ? 5 : 10,
                                                        paddingTop: isMobile ? 5 : 10,
                                                        borderTop: '1px solid #f1f5f9',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        flexWrap: 'nowrap',
                                                        gap: isMobile ? 6 : 10,
                                                        touchAction: 'manipulation',
                                                        position: 'relative',
                                                        zIndex: 5,
                                                    }}
                                                >
                                                    <div style={{ flex: 1, minWidth: 0, paddingRight: 4 }}>
                                                        <div style={{
                                                            fontSize: isMobile ? 8 : 9,
                                                            fontWeight: 800,
                                                            letterSpacing: '0.07em',
                                                            color: '#94a3b8',
                                                            marginBottom: isMobile ? 1 : 3,
                                                        }}>
                                                            {tm('bStaffName')}
                                                        </div>
                                                        <div
                                                            title={hasStaff ? staffLabel : missingStaffLabel}
                                                            style={{
                                                                fontSize: isMobile ? 12 : 13,
                                                                fontWeight: 700,
                                                                color: hasStaff ? '#0f172a' : '#b45309',
                                                                overflow: 'hidden',
                                                                textOverflow: 'ellipsis',
                                                                whiteSpace: 'nowrap',
                                                                lineHeight: 1.2,
                                                            }}
                                                        >
                                                            {hasStaff ? staffLabel : missingStaffLabel}
                                                        </div>
                                                    </div>
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: isMobile ? 4 : 8, flexShrink: 0 }}>
                                                        <button
                                                            type="button"
                                                            title={tm('bStaffPickModalTitle')}
                                                            aria-label={tm('bStaffPickModalTitle')}
                                                            onClick={() => {
                                                                queueMicrotask(() => setStaffLinePickerUid(line.uid));
                                                            }}
                                                            style={{
                                                                width: isMobile ? 32 : 44,
                                                                height: isMobile ? 32 : 44,
                                                                borderRadius: isMobile ? 8 : 10,
                                                                border: `1px solid ${modeAccentSoft}`,
                                                                background: isProductSalesMode ? '#f0fdfa' : '#faf5ff',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                color: modeAccent,
                                                                touchAction: 'manipulation',
                                                                WebkitTapHighlightColor: 'transparent',
                                                                flexShrink: 0,
                                                                padding: 0,
                                                            }}
                                                        >
                                                            <Users size={isMobile ? 15 : 18} />
                                                        </button>
                                                        {line.type === 'service' && canEditBeautyAppointmentPrice() ? (
                                                        <button
                                                            type="button"
                                                            title={tm('bAppointmentEditPriceTitleBtn')}
                                                            aria-label={tm('bAppointmentEditPriceTitleBtn')}
                                                            onClick={() => {
                                                                queueMicrotask(() => {
                                                                    setCartLinePriceUid(line.uid);
                                                                    setCartLinePriceDraft(String(line.unit_price ?? 0));
                                                                });
                                                            }}
                                                            style={{
                                                                width: isMobile ? 32 : 44,
                                                                height: isMobile ? 32 : 44,
                                                                borderRadius: isMobile ? 8 : 10,
                                                                border: '1px solid #a7f3d0',
                                                                background: '#ecfdf5',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                color: '#059669',
                                                                touchAction: 'manipulation',
                                                                WebkitTapHighlightColor: 'transparent',
                                                                flexShrink: 0,
                                                                padding: 0,
                                                            }}
                                                        >
                                                            <Banknote size={isMobile ? 15 : 18} strokeWidth={2.25} />
                                                        </button>
                                                        ) : null}
                                                        {line.type === 'service' ? (
                                                        <button
                                                            type="button"
                                                            title={tm('bCartLineCommissionPctTitle')}
                                                            aria-label={tm('bCartLineCommissionPctTitle')}
                                                            onClick={() => {
                                                                const sid = String(line.staff_id ?? '').trim();
                                                                const svcId = String(line.item_id ?? '').trim();
                                                                // Mevcut effective yüzdeyi öner
                                                                let suggested = 0;
                                                                const ov = Number(line.commission_percent_override ?? NaN);
                                                                if (Number.isFinite(ov) && ov > 0) {
                                                                    suggested = ov;
                                                                    setCartLineCommissionOverride(true);
                                                                } else {
                                                                    const hit = serviceStaffPctMap.get(`${svcId}::${sid}`);
                                                                    if (hit != null && hit > 0) suggested = hit;
                                                                    else {
                                                                        const sp = specialists.find(s => String(s.id) === sid);
                                                                        const svc = services.find(s => String(s.id) === svcId);
                                                                        suggested = Number(svc?.commission_rate ?? 0) || Number(sp?.commission_rate ?? 0) || 0;
                                                                    }
                                                                    setCartLineCommissionOverride(Number.isFinite(ov));
                                                                }
                                                                setCartLineCommissionDraft(String(Math.round(suggested * 100) / 100));
                                                                queueMicrotask(() => setCartLineCommissionUid(line.uid));
                                                            }}
                                                            style={{
                                                                width: isMobile ? 32 : 44,
                                                                height: isMobile ? 32 : 44,
                                                                borderRadius: isMobile ? 8 : 10,
                                                                border: '1px solid #fde68a',
                                                                background: '#fffbeb',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                color: '#b45309',
                                                                touchAction: 'manipulation',
                                                                WebkitTapHighlightColor: 'transparent',
                                                                flexShrink: 0,
                                                                padding: 0,
                                                            }}
                                                        >
                                                            <Percent size={isMobile ? 15 : 18} strokeWidth={2.25} />
                                                        </button>
                                                        ) : null}
                                                        {line.type === 'service' && (
                                                        <button
                                                            type="button"
                                                            title={tm('bCartMonthlyPlanButton')}
                                                            aria-label={tm('bCartMonthlyPlanButton')}
                                                            onClick={() => {
                                                                queueMicrotask(() => openMonthlyCartModalForUid(line.uid));
                                                            }}
                                                            style={{
                                                                width: isMobile ? 32 : 44,
                                                                height: isMobile ? 32 : 44,
                                                                borderRadius: isMobile ? 8 : 10,
                                                                border: '1px solid #bfdbfe',
                                                                background: '#eff6ff',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                color: '#2563eb',
                                                                touchAction: 'manipulation',
                                                                WebkitTapHighlightColor: 'transparent',
                                                                flexShrink: 0,
                                                                padding: 0,
                                                            }}
                                                        >
                                                            <CalendarDays size={isMobile ? 15 : 18} strokeWidth={2.25} />
                                                        </button>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>
                            </div>
                            );
                        })}
                    </div>

                    {/* Bottom Fixed Section: Appointment Details + Totals + Actions */}
                    <div style={{ borderTop: '1px solid #e5e7eb', flexShrink: 0, background: '#fff' }}>
                        {/* Appointment details (collapsible) */}
                        {!isStandaloneProductSales && (
                        <div style={{ borderBottom: '1px solid #f3f4f6' }}>
                            <button
                                onClick={() => setAptOpen(o => !o)}
                                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', background: 'none', border: 'none', cursor: 'pointer' }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <CalendarDays size={13} color="#7c3aed" />
                                    <span style={{ fontSize: 12, fontWeight: 700, color: '#374151' }}>{tm('bAppointmentDetailsTitle')}</span>
                                    {totalDur > 0 && <span style={{ fontSize: 10, fontWeight: 600, color: '#9ca3af' }}>· {totalDur}{tm('bDkSuffix')}</span>}
                                </div>
                                {aptOpen ? <ChevronUp size={14} color="#9ca3af" /> : <ChevronDown size={14} color="#9ca3af" />}
                            </button>

                            {aptOpen && (
                                <div style={{ padding: '0 14px 12px', display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }} className="custom-scrollbar">
                                    <p style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', margin: 0, lineHeight: 1.45 }}>
                                        {tm('bPosSlotEditHint')}
                                    </p>
                                    {appointmentBookLines.length > 0 && (
                                        <Field label={tm('bPosActualDurationLabel')}>
                                            <input
                                                type="number"
                                                min={5}
                                                max={600}
                                                value={aptActualDurationMin}
                                                onChange={e => setAptActualDurationMin(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                                                style={iStyle}
                                            />
                                            <span style={{ fontSize: 9, fontWeight: 600, color: '#9ca3af', marginTop: 4, display: 'block' }}>
                                                {tm('bPosActualDurationHint').replace('{plan}', String(totalDur || '—'))}
                                            </span>
                                        </Field>
                                    )}
                                    <Field label={tm('bNotes')}>
                                        <textarea value={aptNotes} onChange={e => setAptNotes(e.target.value)}
                                            placeholder={tm('bAppointmentNotesPlaceholder')}
                                            rows={2}
                                            style={{
                                                ...iStyle,
                                                height: 'auto',
                                                padding: '6px 10px',
                                                resize: 'none',
                                                lineHeight: 1.5,
                                                background: '#ffffff',
                                                color: '#111827',
                                                touchAction: 'auto',
                                                WebkitUserSelect: 'text',
                                                userSelect: 'text',
                                            }}
                                            onPointerDown={e => e.stopPropagation()}
                                        />
                                    </Field>
                                    {isDentalMode && existingAppointment?.id ? (
                                        <div style={{ marginTop: 4 }}>
                                            <p style={{ fontSize: 10, fontWeight: 700, color: '#0c4a6e', margin: '0 0 6px' }}>
                                                {tm('bPosDentalChartInPosTitle')}
                                            </p>
                                            <div
                                                className="rounded-xl border border-sky-100 bg-sky-50/50 overflow-hidden"
                                                style={{ maxHeight: 280, overflowY: 'auto' }}
                                            >
                                                <DentalChartScreen
                                                    compact
                                                    showHeader={false}
                                                    initialDental={existingAppointment.clinical_data?.dental}
                                                    onPersistDental={async dental => {
                                                        const prev =
                                                            existingAppointment.clinical_data &&
                                                            typeof existingAppointment.clinical_data === 'object'
                                                                ? existingAppointment.clinical_data
                                                                : {};
                                                        await updateAppointment(existingAppointment.id, {
                                                            clinical_data: { ...prev, dental } as BeautyAppointmentClinicalData,
                                                        });
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    ) : null}
                                    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                        <div style={{ flex: '1 1 120px', minWidth: 0 }}>
                                            <Field label={isDentalMode ? tm('bReceiptTreatmentDegreeDental') : tm('bReceiptTreatmentDegree')}>
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    value={receiptTreatmentDegree}
                                                    onChange={e => setReceiptTreatmentDegree(e.target.value)}
                                                    placeholder="—"
                                                    autoComplete="off"
                                                    style={{ ...iStyle, height: 34 }}
                                                />
                                            </Field>
                                        </div>
                                        <div style={{ flex: '1 1 120px', minWidth: 0 }}>
                                            <Field label={isDentalMode ? tm('bReceiptTreatmentShotsDental') : tm('bReceiptTreatmentShots')}>
                                                <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    value={receiptTreatmentShots}
                                                    onChange={e => setReceiptTreatmentShots(e.target.value)}
                                                    placeholder="—"
                                                    autoComplete="off"
                                                    style={{ ...iStyle, height: 34 }}
                                                />
                                            </Field>
                                        </div>
                                    </div>
                                    <p style={{ fontSize: 9, fontWeight: 600, color: '#9ca3af', margin: 0, lineHeight: 1.4 }}>
                                        {isDentalMode ? tm('bReceiptTreatmentHintDental') : tm('bReceiptTreatmentHint')}
                                    </p>
                                </div>
                            )}
                        </div>
                        )}

                        {/* Totals + Checkout */}
                        <div style={{ padding: '12px 14px' }}>
                            {/* Rezervasyon Tutarı (ön ödeme / kaparo)
                                Yeni randevuda ve peşinatı olmayan kayıtlı randevuda:
                                  kullanıcı tutarı girer; 0 = sadece randevu kaydı.
                                Peşinat daha önce alındıysa readonly bilgi.
                                Sepet boşken alan gizli. */}
                            {showReservationAmountField && (
                                <div style={{ marginBottom: 8 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                        <span style={{ fontSize: 11, fontWeight: 600, color: '#6b7280' }}>{tm('bReservationAmount')}</span>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            autoComplete="off"
                                            value={
                                                reservationDraft !== null
                                                    ? reservationDraft
                                                    : (reservationAmount > 0 ? String(reservationAmount) : '')
                                            }
                                            onChange={e => {
                                                const raw = e.target.value;
                                                setReservationDraft(raw);
                                                setReservationAmount(
                                                    parseReservationAmountInput(raw, reservationMaxFractionDigits),
                                                );
                                            }}
                                            onBlur={() => {
                                                const amount = parseReservationAmountInput(
                                                    reservationDraft ?? '',
                                                    reservationMaxFractionDigits,
                                                );
                                                setReservationAmount(amount);
                                                setReservationDraft(null);
                                            }}
                                            placeholder="0"
                                            data-testid="appointment-reservation-amount"
                                            aria-invalid={!reservationValidation.ok}
                                            title={tm('bReservationFeeNote')}
                                            style={{
                                                width: 110,
                                                height: 26,
                                                textAlign: 'right',
                                                border: reservationValidation.ok
                                                    ? '1px solid #e5e7eb'
                                                    : '1px solid #dc2626',
                                                borderRadius: 4,
                                                fontSize: 12,
                                                fontWeight: 700,
                                                paddingRight: 5,
                                                outline: 'none',
                                                background: reservationValidation.ok ? '#fff' : '#fef2f2',
                                                color: reservationValidation.ok ? '#111827' : '#991b1b',
                                            }}
                                        />
                                    </div>
                                    {!reservationValidation.ok && (
                                        <div
                                            data-testid="appointment-reservation-amount-error"
                                            style={{ fontSize: 9, fontWeight: 700, color: '#dc2626', marginTop: 3, lineHeight: 1.3 }}
                                        >
                                            {tm(reservationValidation.key)}
                                        </div>
                                    )}
                                    {/* Onay kutusu: tutar > 0 ise görünür. Boş kutu fiş kesmez;
                                        peşinat yine randevuya, cari avansa ve kasaya yazılır.
                                        İşaretli kutu ayrıca rezervasyon fişi keser. Tutar 0 ise kutu yok. */}
                                    {reservationAmount > 0 && reservationValidation.ok && (
                                        <label
                                            data-testid="appointment-reservation-create-receipt"
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 5,
                                                marginTop: 6,
                                                fontSize: 10,
                                                color: '#374151',
                                                cursor: 'pointer',
                                                userSelect: 'none',
                                            }}
                                            title={tm('bReservationCreateReceiptHint')}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={reservationCreateReceipt}
                                                onChange={e => setReservationCreateReceipt(e.target.checked)}
                                                style={{ width: 12, height: 12, cursor: 'pointer' }}
                                            />
                                            <span style={{ fontWeight: 600 }}>{tm('bReservationCreateReceipt')}</span>
                                        </label>
                                    )}
                                </div>
                            )}
                            {/* Mevcut randevuda (ön ödeme daha önce alınmış) readonly bilgi. */}
                            {existingAppointment?.id && existingDeposit > 0 && (
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                                    <span style={{ fontSize: 11, fontWeight: 600, color: '#6b7280' }}>{tm('bReservationAmount')}</span>
                                    <span
                                        data-testid="appointment-reservation-amount-readonly"
                                        title={tm('bReservationLockedHint')}
                                        style={{ width: 90, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', border: '1px dashed #bbf7d0', borderRadius: 4, fontSize: 12, fontWeight: 800, paddingRight: 6, color: '#15803d', background: '#f0fdf4' }}
                                    >
                                        {fmt(existingDeposit)}
                                    </span>
                                </div>
                            )}
                            {/* Discount */}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                                <span style={{ fontSize: 11, fontWeight: 600, color: '#6b7280' }}>{tm('bDiscountPercentShort')}</span>
                                <input type="number" min={0} max={100} value={discount} onChange={e => setDiscount(Number(e.target.value))}
                                    style={{ width: 52, height: 26, textAlign: 'right', border: '1px solid #e5e7eb', borderRadius: 4, fontSize: 12, fontWeight: 700, paddingRight: 5, outline: 'none' }} />
                            </div>

                            {/* Summary */}
                            <div style={{ background: '#f7f6fb', borderRadius: 5, padding: '8px 10px', marginBottom: 10 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                    <span style={{ fontSize: 11, color: '#9ca3af', fontWeight: 600 }}>{tm('subTotal')}</span>
                                    <span style={{ fontSize: 12, fontWeight: 700, color: '#374151' }}>{fmt(subtotal)}</span>
                                </div>
                                {discount > 0 && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                        <span style={{ fontSize: 11, color: '#dc2626', fontWeight: 600 }}>{tm('bDiscountMinusPct').replace('{n}', String(discount))}</span>
                                        <span style={{ fontSize: 12, fontWeight: 700, color: '#dc2626' }}>-{fmt(discAmt)}</span>
                                    </div>
                                )}
                                {/* Peşinat ayrıca yeşil "Ön Ödenen Tutar" bilgi satırında
                                    gösteriliyor; burada çift negatif işaret kullanma
                                    (muhasebe "borç" yönü ile karışır). Toplam = brüt. */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #e8e4f0', paddingTop: 6 }}>
                                    <span style={{ fontSize: 12, fontWeight: 800, color: '#111827' }}>{tm('total')}</span>
                                    <span style={{ fontSize: 15, fontWeight: 800, color: '#7c3aed' }}>{fmt(total)}</span>
                                </div>
                            </div>
                            {/* "Ön Ödenen Tutar" bilgi satırı — mevcut randevuya ait
                                daha önce alınmış ön ödeme varsa toplam satırının hemen
                                altında readonly bilgi amaçlı gösterim. Toplam ile butonlar
                                arasında kompakt yeşil yatay bilgi satırı. Input değil.
                                Plan §6 Adım 7: fiş no (`deposit_sale_fiche_no`) ikinci
                                satırda monospace olarak gösterilir.
                                Kalan Tutar: peşinat alındıysa hizmet bedeli − peşinat
                                (bir kez). Hizmet kapanmamış olsa da aynı kalan
                                görünür; depozito ikinci kez düşülmez. Peşinat
                                yoksa "Henüz gerçekleşmedi" kalır. */}
                            {existingDeposit > 0 && (
                                <div
                                    data-testid="appointment-prepaid-amount-row"
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 2,
                                        padding: '6px 8px',
                                        marginBottom: 8,
                                        background: '#f0fdf4',
                                        borderRadius: 6,
                                        border: '1px solid #bbf7d0',
                                    }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                                        <span style={{ fontSize: 10, color: '#15803d', fontWeight: 700 }}>
                                            {tm('prePaymentAmount') || 'Ön Ödenen Tutar'}
                                        </span>
                                        <span style={{ fontSize: 12, fontWeight: 800, color: '#15803d' }}>
                                            {fmt(existingDeposit)} IQD
                                        </span>
                                    </div>
                                    {(() => {
                                        const depositFicheNo = readAppointmentDepositFicheNo(existingAppointment);
                                        if (!depositFicheNo) return null;
                                        return (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 10, opacity: 0.85 }}>
                                            <span style={{ color: '#15803d' }}>
                                                {tm('prePaymentInvoiceNo') || 'Peşinat Fişi'}
                                            </span>
                                            <span
                                                data-testid="appointment-deposit-fiche-no"
                                                style={{ fontFamily: 'monospace', color: '#15803d' }}
                                            >
                                                {depositFicheNo}
                                            </span>
                                        </div>
                                        );
                                    })()}
                                    {/* Peşinat varsa kalan sayıdadır. Peşinat yoksa not kalır. */}
                                    <div
                                        data-testid="appointment-remaining-row"
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'baseline',
                                            fontSize: 10,
                                            marginTop: 2,
                                            paddingTop: 4,
                                            borderTop: '1px dashed #bbf7d0',
                                        }}
                                    >
                                        <span style={{ color: remainingAfterDeposit != null ? '#b45309' : '#6b7280', fontWeight: 700 }}>
                                            {tm('bRemainingAmount') || 'Kalan Tutar'}
                                        </span>
                                        {remainingAfterDeposit != null ? (
                                            <span
                                                data-testid="appointment-remaining-value"
                                                style={{ fontSize: 12, fontWeight: 800, color: '#b45309' }}
                                            >
                                                {fmt(remainingAfterDeposit)} IQD
                                            </span>
                                        ) : (
                                            <span
                                                data-testid="appointment-remaining-not-yet"
                                                style={{ fontSize: 10, fontWeight: 600, color: '#6b7280', fontStyle: 'italic' }}
                                            >
                                                {tm('bAppointmentNotYetDone') || 'Henüz gerçekleşmedi'}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            )}

                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {/* Actions */}
                            {isExistingPaidComplete ? (
                                <div
                                    style={{
                                        padding: '12px 14px',
                                        borderRadius: 8,
                                        background: '#ecfdf5',
                                        border: '1px solid #bbf7d0',
                                        fontSize: 11,
                                        fontWeight: 700,
                                        color: '#065f46',
                                        lineHeight: 1.45,
                                        textAlign: 'center',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 6 }}>
                                        <CheckCircle2 size={16} color="#059669" />
                                        {tm('bBeautyPaidPanelTitle')}
                                    </div>
                                    <span style={{ fontWeight: 600, color: '#047857' }}>{tm('bBeautyPaidNoNewSale')}</span>
                                </div>
                            ) : (
                            <div style={{ display: 'grid', gridTemplateColumns: isStandaloneProductSales ? '1fr' : '1fr 1fr', gap: 8 }}>
                                {!isStandaloneProductSales && !existingAppointment ? (
                                    <button
                                        type="button"
                                        disabled={bookingBusy || !(canSave && canBookAptWithReservation)}
                                        onClick={tryBookAppointment}
                                        title={
                                            !reservationValidation.ok && showReservationAmountField
                                                ? tm(reservationValidation.key)
                                                : tm('bBookingHintTitle')
                                        }
                                        style={{
                                            height: 38, borderRadius: 5, border: (canSave && canBookAptWithReservation && !bookingBusy) ? '2px solid #7c3aed' : '1px solid #e5e7eb',
                                            background: (canSave && canBookAptWithReservation && !bookingBusy) ? '#fff' : '#f9fafb',
                                            color: (canSave && canBookAptWithReservation && !bookingBusy) ? '#7c3aed' : '#9ca3af',
                                            fontSize: 11, fontWeight: 800, cursor: (bookingBusy || !(canSave && canBookAptWithReservation)) ? 'not-allowed' : 'pointer',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                                        }}
                                    >
                                        <CalendarDays size={13} /> {bookingBusy ? tm('bLoading') : tm('bAppointmentCreate')}
                                    </button>
                                ) : !isStandaloneProductSales ? (
                                    <button
                                        type="button"
                                        disabled={
                                            updateExistingBusy ||
                                            bookingBusy ||
                                            !canClickExistingUpdate ||
                                            !existingEditDirty ||
                                            reservationBlocksSave ||
                                            (appointmentBookLines.length > 0 && !allBookLinesStaffed) ||
                                            (appointmentBookLines.length > 0 && activeSpecialists.length === 0)
                                        }
                                        onClick={tryUpdateExistingAppointment}
                                        title={
                                            !reservationValidation.ok && showReservationAmountField
                                                ? tm(reservationValidation.key)
                                                : tm('bAppointmentUpdateHint')
                                        }
                                        style={{
                                            height: 38, borderRadius: 5, border:
                                                existingEditDirty && canClickExistingUpdate && !updateExistingBusy && !bookingBusy &&
                                                !reservationBlocksSave &&
                                                !(appointmentBookLines.length > 0 && (!allBookLinesStaffed || activeSpecialists.length === 0))
                                                    ? '2px solid #7c3aed'
                                                    : '1px solid #e5e7eb',
                                            background:
                                                existingEditDirty && canClickExistingUpdate && !updateExistingBusy && !bookingBusy &&
                                                !reservationBlocksSave &&
                                                !(appointmentBookLines.length > 0 && (!allBookLinesStaffed || activeSpecialists.length === 0))
                                                    ? '#fff'
                                                    : '#f9fafb',
                                            color:
                                                existingEditDirty && canClickExistingUpdate && !updateExistingBusy && !bookingBusy &&
                                                !reservationBlocksSave &&
                                                !(appointmentBookLines.length > 0 && (!allBookLinesStaffed || activeSpecialists.length === 0))
                                                    ? '#7c3aed'
                                                    : '#9ca3af',
                                            fontSize: 11, fontWeight: 800,
                                            cursor:
                                                updateExistingBusy || bookingBusy || !existingEditDirty || !canClickExistingUpdate ||
                                                reservationBlocksSave ||
                                                (appointmentBookLines.length > 0 && (!allBookLinesStaffed || activeSpecialists.length === 0))
                                                    ? 'not-allowed'
                                                    : 'pointer',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                                        }}
                                    >
                                        <RefreshCw size={13} /> {updateExistingBusy ? tm('bAppointmentUpdateSaving') : tm('bAppointmentUpdate')}
                                    </button>
                                ) : null}
                                <button
                                    type="button"
                                    disabled={bookingBusy}
                                    onClick={tryOpenPay}
                                    style={{
                                        height: 38, borderRadius: 5, border: 'none',
                                        background: (canSave && !bookingBusy) ? modeAccent : '#e5e7eb',
                                        color: (canSave && !bookingBusy) ? '#fff' : '#9ca3af',
                                        fontSize: 11, fontWeight: 800, cursor: (canSave && !bookingBusy) ? 'pointer' : 'not-allowed',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                                        transition: 'background 0.1s',
                                    }}
                                    onMouseEnter={e => { if (canSave && !bookingBusy) e.currentTarget.style.background = isProductSalesMode ? '#0f766e' : '#6d28d9'; }}
                                    onMouseLeave={e => { if (canSave && !bookingBusy) e.currentTarget.style.background = modeAccent; }}
                                >
                                    <Receipt size={13} /> {existingAppointment ? tm('bPaymentCollectComplete') : tm('bPaymentCollect')}
                                </button>
                            </div>
                            )}
                            {/* "Hizmet Ver ve Kapat" butonu kaldırıldı (kullanıcı isteği). */}
                            </div>
                        </div>
                    </div>{/* end scrollable bottom section */}
                </div>
            </div>

            {/* ── Sepet satırı: personel liste modalı — body portal (layout üstünde görünsün) ── */}
            {staffLinePickerUid && (() => {
                const pickLine = cart.find(l => l.uid === staffLinePickerUid);
                if (!pickLine || (pickLine.type !== 'service' && pickLine.type !== 'product')) return null;
                return createPortal(
                    <div
                        role="presentation"
                        style={{
                            position: 'fixed',
                            inset: 0,
                            zIndex: 2147483640,
                            background: 'rgba(17, 24, 39, 0.5)',
                            backdropFilter: 'blur(4px)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 16,
                        }}
                        onClick={() => setStaffLinePickerUid(null)}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="staff-line-picker-title"
                            onClick={e => e.stopPropagation()}
                            style={{
                                width: '100%',
                                maxWidth: 400,
                                maxHeight: '85vh',
                                display: 'flex',
                                flexDirection: 'column',
                                background: '#fff',
                                borderRadius: 16,
                                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
                                border: '1px solid #e8e4f0',
                                overflow: 'hidden',
                            }}
                        >
                            <div style={{ padding: '14px 16px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', gap: 10 }}>
                                <div style={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: 10,
                                    background: '#ede9fe',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                }}>
                                    <Users size={20} color="#7c3aed" />
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <h2 id="staff-line-picker-title" style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#111827' }}>
                                        {tm('bStaffPickModalTitle')}
                                    </h2>
                                    <p style={{ margin: '4px 0 0', fontSize: 11, color: '#9ca3af', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {pickLine.name}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    aria-label="close"
                                    onClick={() => setStaffLinePickerUid(null)}
                                    style={{
                                        border: 'none',
                                        background: '#f3f4f6',
                                        width: 36,
                                        height: 36,
                                        borderRadius: 8,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                    }}
                                >
                                    <X size={16} color="#6b7280" />
                                </button>
                            </div>
                            <div style={{ padding: 8, overflowY: 'auto', flex: 1, minHeight: 0 }} className="custom-scrollbar">
                                <button
                                    type="button"
                                    onClick={() => {
                                        void assignStaffToLine(pickLine, '');
                                        setStaffLinePickerUid(null);
                                    }}
                                    style={{
                                        width: '100%',
                                        minHeight: 48,
                                        marginBottom: 6,
                                        borderRadius: 10,
                                        border: '1px solid #fcd34d',
                                        background: '#fffbeb',
                                        color: '#92400e',
                                        fontSize: 13,
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {tm('bStaffClearSelection')}
                                </button>
                                {activeSpecialists.map(s => {
                                    const sel = pickLine.staff_id === s.id;
                                    const staffColor = s.color || '#9333ea';
                                    return (
                                        <button
                                            key={s.id}
                                            type="button"
                                            onClick={() => {
                                                void assignStaffToLine(pickLine, s.id);
                                                setStaffLinePickerUid(null);
                                            }}
                                            style={{
                                                width: '100%',
                                                minHeight: 52,
                                                marginBottom: 6,
                                                padding: '0 14px',
                                                borderRadius: 10,
                                                border: sel ? `2px solid ${staffColor}` : '1px solid #e5e7eb',
                                                background: sel ? staffColor : '#f9fafb',
                                                color: sel ? '#fff' : '#111827',
                                                fontSize: 14,
                                                fontWeight: 700,
                                                textAlign: 'left',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 10,
                                            }}
                                        >
                                            <span style={{
                                                width: 36,
                                                height: 36,
                                                borderRadius: 8,
                                                background: sel ? 'rgba(255,255,255,0.25)' : `${staffColor}20`,
                                                color: sel ? '#fff' : staffColor,
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                fontSize: 12,
                                                fontWeight: 800,
                                                flexShrink: 0,
                                                border: `2px solid ${staffColor}`,
                                            }}>
                                                {specInitials(s.name)}
                                            </span>
                                            <span style={{ flex: 1 }}>{s.name}</span>
                                            {sel && <CheckCircle2 size={18} color="#fff" style={{ flexShrink: 0 }} />}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>,
                    document.body,
                );
            })()}

            {/* ── Randevu engeli / hata — teşhis modal ───────────────── */}
            {bookingBlockModal.open && (
                <div
                    style={{
                        position: 'fixed',
                        inset: 0,
                        zIndex: 240,
                        background: 'rgba(17, 24, 39, 0.55)',
                        backdropFilter: 'blur(6px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 20,
                    }}
                    onClick={() => setBookingBlockModal(s => ({ ...s, open: false }))}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        onClick={e => e.stopPropagation()}
                        style={{
                            width: '100%',
                            maxWidth: 440,
                            maxHeight: '90vh',
                            overflow: 'auto',
                            background: '#fff',
                            borderRadius: 16,
                            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
                            border: '1px solid #fecaca',
                        }}
                    >
                        <div style={{ padding: '18px 20px 12px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                            <div style={{
                                width: 44,
                                height: 44,
                                borderRadius: 12,
                                background: '#fef2f2',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}>
                                <AlertTriangle size={22} color="#dc2626" />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#991b1b', lineHeight: 1.3 }}>
                                    {bookingBlockModal.title}
                                </h2>
                                <p style={{ margin: '8px 0 0', fontSize: 13, color: '#4b5563', lineHeight: 1.5 }}>
                                    {bookingBlockModal.intro}
                                </p>
                            </div>
                            <button
                                type="button"
                                aria-label="close"
                                onClick={() => setBookingBlockModal(s => ({ ...s, open: false }))}
                                style={{
                                    border: 'none',
                                    background: '#f3f4f6',
                                    width: 32,
                                    height: 32,
                                    borderRadius: 8,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                }}
                            >
                                <X size={16} color="#6b7280" />
                            </button>
                        </div>
                        <div style={{ padding: '14px 20px' }}>
                            <p style={{ fontSize: 11, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em', margin: '0 0 8px' }}>
                                {tm('bBookingModalDoThis')}
                            </p>
                            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, color: '#374151', lineHeight: 1.55 }}>
                                {bookingBlockModal.steps.map((step, i) => (
                                    <li key={i} style={{ marginBottom: 6 }}>{step}</li>
                                ))}
                            </ol>
                            <p style={{ fontSize: 11, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em', margin: '16px 0 8px' }}>
                                {tm('bBookingModalStatus')}
                            </p>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {bookingBlockModal.diagnostics.map((d, i) => {
                                    // kind === 'fail' → kırmızı ✗, geri kalan başarısızlar turuncu uyarı.
                                    const palette = d.ok
                                        ? { color: '#059669', bg: '#ecfdf5', border: '#a7f3d0', glyph: '✓' }
                                        : d.kind === 'fail'
                                          ? { color: '#991b1b', bg: '#fef2f2', border: '#fecaca', glyph: '✗' }
                                          : { color: '#b45309', bg: '#fffbeb', border: '#fcd34d', glyph: '!' };
                                    return (
                                        <div
                                            key={i}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 8,
                                                fontSize: 12,
                                                fontWeight: 600,
                                                color: palette.color,
                                                background: palette.bg,
                                                border: `1px solid ${palette.border}`,
                                                borderRadius: 8,
                                                padding: '8px 10px',
                                            }}
                                        >
                                            <span style={{ fontWeight: 800 }}>{palette.glyph}</span>
                                            <span>{d.label}</span>
                                        </div>
                                    );
                                })}
                            </div>
                            {bookingBlockModal.technical && (
                                <details style={{ marginTop: 14 }}>
                                    <summary style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', cursor: 'pointer' }}>
                                        {tm('bBookingModalTechnical')}
                                    </summary>
                                    <pre style={{
                                        marginTop: 8,
                                        padding: 10,
                                        background: '#1f2937',
                                        color: '#e5e7eb',
                                        borderRadius: 8,
                                        fontSize: 10,
                                        overflow: 'auto',
                                        maxHeight: 120,
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-word',
                                    }}>
                                        {bookingBlockModal.technical}
                                    </pre>
                                </details>
                            )}
                        </div>
                        <div style={{ padding: '12px 20px 18px', borderTop: '1px solid #f3f4f6' }}>
                            <button
                                type="button"
                                onClick={() => setBookingBlockModal(s => ({ ...s, open: false }))}
                                style={{
                                    width: '100%',
                                    height: 44,
                                    borderRadius: 10,
                                    border: 'none',
                                    background: '#7c3aed',
                                    color: '#fff',
                                    fontSize: 14,
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                }}
                            >
                                {tm('bBookingModalOk')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── PAYMENT MODAL ───────────────────────────────────── */}
            {showPay && (() => {
                // IN_PROGRESS randevuda: daha önce alınmış peşinat (deposit_amount)
                // biliniyor; "Kalan Ödemeyi Al" UX'i için bağlam geçir.
                // Yeni randevuda (henüz ID yok) ve rezervasyon tutarı girildiyse
                // → brüt toplam + rezervasyon + kalan bilgisi ile modal açılır;
                // kullanıcı "Peşinat Ekle" / "Kalan Ödemeyi Al" seçebilir.
                const builtCtx = buildAppointmentPesinatliContext({
                    appointmentId: existingAppointment?.id,
                    status: existingAppointment?.status,
                    totalPrice: grossAfterDiscount,
                    depositAmount: existingDeposit,
                    remainderPaidAmount: existingAppointment?.remainder_paid_amount,
                    prePaymentFicheNo: (existingAppointment as { deposit_sale_fiche_no?: string | null } | undefined)?.deposit_sale_fiche_no ?? null,
                });
                // Yeni rezervasyon durumu: randevu yok ama kullanıcı rezervasyon tutarı girdi.
                // Brüt toplam = subtotal - discAmt (rezervasyon hariç).
                const grossBeforeReservation = Math.max(0, subtotal - discAmt);
                const liveReservation = Math.max(0, reservationAmount || 0);
                const liveRemaining = Math.max(0, grossBeforeReservation - liveReservation);
                const aptCtx =
                    builtCtx ??
                    (liveReservation > 0
                        ? {
                              totalAmount: grossBeforeReservation,
                              prePaymentAmount: liveReservation,
                              remainingAmount: liveRemaining,
                          }
                        : undefined);
                return (
                <POSPaymentModal
                    // Brüt toplam (rezervasyon hariç) — POS modalı kendi içinde
                    // appointmentContext.remainingAmount ile ödenecek tutarı
                    // otomatik hesaplar; rezervasyon tutarı bilgi satırında
                    // "Ön Ödenen" olarak görünür.
                    total={Math.max(0, subtotal - discAmt)}
                    subtotal={subtotal}
                    itemDiscount={discAmt}
                    campaignDiscount={0}
                    selectedCustomer={customer as any}
                    receiptNumber={receiptNumber}
                    showAutoPrintOption={false}
                    defaultShowReceiptPreview={false}
                    onPrintDraftReceipt={handlePrintDraftFromPaymentModal}
                    onCloseForSilentPrint={() => setShowPay(false)}
                    onClose={() => setShowPay(false)}
                    onComplete={handlePayComplete}
                    // Peşinatlı modda kullanıcının "fatura oluşturulsun mu?"
                    // checkbox'ını unchecked bırakması durumunda: sadece
                    // avans + cari bakiye + kasa hareketi yaz, sales/invoice
                    // oluşturma. Bu callback POSPaymentModal tarafından
                    // (createInvoiceWithDeposit=false ise) çağrılır; sonrasında
                    // `onComplete` atlanır.
                    onAvansRecorded={async (avans) => {
                        if (!customer?.id) {
                            toast.error(tm('bAvansNeedCustomer') || 'Avans için müşteri seçilmelidir.');
                            return;
                        }
                        try {
                            await recordAdvance({
                                customerId: customer.id,
                                amount: avans.amount,
                                paymentMethod: (avans.paymentMethod as any) || 'cash',
                                currency: 'IQD',
                                items: (avans.items || []).map((it) => ({
                                    productId: it.productId,
                                    quantity: it.quantity,
                                })),
                                notes: `Avans (randevu) — ${customer.name || ''}`,
                                // Fişsiz avans modunda randevuya deposit_amount
                                // yansısın. recordAdvance bu opsiyonel parametre
                                // ile beauty_appointments.deposit_amount +
                                // deposit_date + deposit_provider='pos' alanlarını
                                // yazar — randevu panelinde rezervasyon tutarı
                                // girilmemiş olsa bile.
                                appointmentId: existingAppointment?.id || undefined,
                            });
                            checkoutAdvanceAmountRef.current = Math.max(
                                checkoutAdvanceAmountRef.current,
                                Math.max(0, Number(avans.amount) || 0),
                            );
                            toast.success(
                                tm('bAvansRecorded') ||
                                `Avans alındı (${avans.amount.toLocaleString('tr-TR')} IQD). Fatura oluşturulmadı; kalan ödeme hizmet verildiğinde alınır.`,
                            );
                            // Sepetteki rezervasyon tutarı input'unu da güncelle ki
                            // sonraki girişte Toplam = brüt − peşinat doğru hesaplansın.
                            setReservationAmount((prev) => Math.max(prev || 0, avans.amount || 0));
                            setShowPay(false);
                            // Randevu satırını yerinde güncelle ki deposit_amount panelde anında görünsün.
                            try {
                                if (existingAppointment?.id) {
                                    patchSchedulerAppointmentsInPlace([{
                                        id: existingAppointment.id,
                                        deposit_amount: Math.max(
                                            Number((existingAppointment as { deposit_amount?: number }).deposit_amount) || 0,
                                            Math.max(0, Number(avans.amount) || 0),
                                        ),
                                        deposit_date: new Date().toISOString(),
                                        deposit_provider: 'pos',
                                    }]);
                                }
                            } catch (refreshErr) {
                                logger.warn('AppointmentPOS', 'appointment refresh failed after avans', refreshErr);
                            }
                        } catch (err) {
                            logger.error('AppointmentPOS', 'onAvansRecorded failed', err);
                            const msg = err instanceof Error ? err.message : String(err);
                            toast.error(
                                (tm('bAvansFailed') || 'Rezervasyon tutarı kaydı başarısız').replace('{message}', msg),
                            );
                            // Hata durumunda `onComplete`'i çağırma — modal parent
                            // tarafından zaten açık; kullanıcı düzeltebilsin.
                            throw err;
                        }
                    }}
                    // Beauty POS: Peşinatlı seçildiğinde randevu hizmet
                    // verilmeden "başladı" durumuna alınır; hizmet verildiğinde
                    // ayrıca "Hizmet Tamamlandı" akışı çalışır.
                    mode="prePayment"
                    // Peşinat eklendiğinde randevu detaylarındaki rezervasyon
                    // tutarı input'unu otomatik doldur — kullanıcı ikinci kez
                    // girmek zorunda kalmasın.
                    onPesinatliAdded={(amt) => setReservationAmount(Math.max(0, Number(amt) || 0))}
                    // IN_PROGRESS randevuda daha önce peşinat alındıysa,
                    // modal açıldığında default tutar = kalan + ön ödeme/kalan
                    // bilgi kartı görünür. Yeni randevuda rezervasyon tutarı
                    // girilmişse aynı bilgi kartı gösterilir.
                    appointmentContext={aptCtx}
                    // Peşinatlı modda "fatura oluşturulsun mu?" checkbox default'u.
                    // 04.10.2026 güncel karar: Beauty POS'ta kullanıcının son
                    // kararı "skipInvoice=true → fatura YOK ama kasaya/carie/
                    // randevuya YANSIMALI". Bu yüzden default `false` (fatura
                    // oluşturma, sadece carie/kasa/deposit yansıt). Kullanıcı
                    // isterse checkbox'ı işaretleyerek eski davranışa
                    // (avans + rezervasyon sales fişi) dönebilir.
                    defaultCreateInvoiceWithDeposit={false}
                />
                );
            })()}

            {showReceiptModal && completedSale && completedPaymentData && (
                <Receipt80mm
                    sale={completedSale}
                    paymentData={completedPaymentData}
                    printImmediately={receiptPrintImmediately}
                    initialPrintLanguage={
                        typeof completedPaymentData.language === 'string' ? completedPaymentData.language : 'tr'
                    }
                    printPaperFormat={typeof completedPaymentData.printFormat === 'string' ? completedPaymentData.printFormat : undefined}
                    headerBanner={receiptHeaderBanner}
                    headerBannerKind={receiptBannerKind}
                    onClose={() => {
                        setShowReceiptModal(false);
                        setReceiptPrintImmediately(false);
                        setReceiptBannerKind(undefined);
                        setReceiptHeaderBanner(undefined);
                        setCompletedSale(null);
                        setCompletedPaymentData(null);
                        onBack?.();
                    }}
                />
            )}

            <RetailExFlatModal
                open={cancelAptConfirmOpen}
                onClose={() => {
                    if (!cancelAptBusy) setCancelAptConfirmOpen(false);
                }}
                title={tm('bAptCancelConfirmTitle')}
                subtitle={tm('bAptCancelConfirmSubtitle')}
                headerIcon={<AlertTriangle size={22} />}
                maxWidthClass="max-w-md"
                cancelLabel={tm('bAptCancelConfirmNo')}
                confirmLabel={tm('bAptCancelConfirmYes')}
                onConfirm={() => void runToolbarAppointmentCancel()}
                confirmLoading={cancelAptBusy}
                confirmDisabled={cancelAptBusy}
            >
                {(() => {
                    const depositAmt = Number(
                        (existingAppointment as { deposit_amount?: number } | null | undefined)
                            ?.deposit_amount ?? 0,
                    );
                    if (depositAmt > 0) {
                        return (
                            <div className="space-y-3">
                                <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-700/50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-900 dark:text-amber-100 flex gap-2">
                                    <AlertTriangle size={18} className="mt-0.5 shrink-0" />
                                    <div className="leading-relaxed">
                                        {tm('bAptCancelConfirmBodyWithDeposit')
                                            .replace('{deposit}', formatMoneyAmount(depositAmt))
                                            .replace('{currency}', 'IQD')}
                                    </div>
                                </div>
                                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                    {tm('bAptCancelConfirmBody')}
                                </p>
                            </div>
                        );
                    }
                    return (
                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                            {tm('bAptCancelConfirmBody')}
                        </p>
                    );
                })()}
            </RetailExFlatModal>

            <RetailExFlatModal
                open={!!cartLinePriceUid && canEditBeautyAppointmentPrice()}
                onClose={() => setCartLinePriceUid(null)}
                title={tm('bAppointmentEditPriceTitle')}
                subtitle={
                    cartLinePriceUid
                        ? (cart.find(l => l.uid === cartLinePriceUid)?.name ?? undefined)
                        : undefined
                }
                headerIcon={<Banknote size={22} />}
                maxWidthClass="max-w-md"
                cancelLabel={tm('cancel')}
                confirmLabel={tm('save')}
                onConfirm={saveCartLineUnitPrice}
            >
                <div className="space-y-2">
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200" htmlFor="beauty-pos-cart-line-unit-price">
                        {tm('bAppointmentEditPriceHint')}
                    </label>
                    <input
                        id="beauty-pos-cart-line-unit-price"
                        type="number"
                        min={0}
                        step={0.01}
                        value={cartLinePriceDraft}
                        onChange={e => setCartLinePriceDraft(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-base font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-violet-500/30 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                    />
                </div>
            </RetailExFlatModal>

            <RetailExFlatModal
                open={!!cartLineCommissionUid}
                onClose={() => setCartLineCommissionUid(null)}
                title={tm('bCartLineCommissionPctTitle')}
                subtitle={
                    cartLineCommissionUid
                        ? (cart.find(l => l.uid === cartLineCommissionUid)?.name ?? undefined)
                        : undefined
                }
                headerIcon={<Percent size={22} />}
                maxWidthClass="max-w-md"
                cancelLabel={tm('cancel')}
                confirmLabel={tm('save')}
                confirmDisabled={cartLineCommissionOverride && !cartLineCommissionDraft.trim()}
                onConfirm={() => {
                    const uid = cartLineCommissionUid;
                    if (!uid) return;
                    let next: number | null = null;
                    if (cartLineCommissionOverride) {
                        const parsed = Number(cartLineCommissionDraft);
                        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
                            next = parsed;
                        }
                    }
                    setCart(c => c.map(l => l.uid === uid ? { ...l, commission_percent_override: next } : l));
                    setCartLineCommissionUid(null);
                    setCartLineCommissionDraft('');
                    setCartLineCommissionOverride(false);
                }}
            >
                <div className="space-y-3">
                    <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                        <input
                            type="checkbox"
                            checked={cartLineCommissionOverride}
                            onChange={e => setCartLineCommissionOverride(e.target.checked)}
                            className="rounded border-slate-300"
                        />
                        {tm('bCartLineCommissionOverrideLabel')}
                    </label>
                    {cartLineCommissionOverride && (
                        <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.01}
                            value={cartLineCommissionDraft}
                            onChange={e => setCartLineCommissionDraft(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-base font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-amber-500/30 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                            aria-label={tm('bCartLineCommissionPctTitle')}
                        />
                    )}
                    <p className="text-xs text-slate-500 leading-relaxed">
                        {tm('bCartLineCommissionPctHelp')}
                    </p>
                </div>
            </RetailExFlatModal>

            <RetailExFlatModal
                open={!!monthlyModalLine}
                onClose={() => { if (!monthlyBusy) setMonthlyModalLine(null); }}
                title={tm('bMonthlyFromCartTitle')}
                subtitle={monthlyModalLine ? monthlyModalLine.name : undefined}
                headerIcon={<Repeat size={20} />}
                cancelLabel={tm('cancel')}
                confirmLabel={tm('bMonthlySeriesCreate')}
                onConfirm={handleMonthlySeriesFromCartConfirm}
                confirmLoading={monthlyBusy}
                confirmDisabled={
                    monthlyBusy
                    || !customer
                    || !monthlyModalLine
                    || !String(monthlyModalLine.staff_id ?? '').trim()
                }
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {!customer && (
                        <p style={{ fontSize: 12, fontWeight: 700, color: '#b45309', margin: 0, padding: '10px 12px', background: '#fffbeb', borderRadius: 10, border: '1px solid #fcd34d' }}>
                            {tm('bMonthlyCartNeedCustomer')}
                        </p>
                    )}
                    {monthlyModalLine && !String(monthlyModalLine.staff_id ?? '').trim() && (
                        <p style={{ fontSize: 12, fontWeight: 700, color: '#b45309', margin: 0, padding: '10px 12px', background: '#fffbeb', borderRadius: 10, border: '1px solid #fcd34d' }}>
                            {tm('bMonthlyCartNeedStaff')}
                        </p>
                    )}
                    <Field label={tm('bMonthlySeriesFirstDate')}>
                        <input
                            type="date"
                            value={monthlyForm.date}
                            onChange={e => setMonthlyForm(f => ({ ...f, date: e.target.value }))}
                            style={iStyle}
                        />
                    </Field>
                    <div>
                        <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.08em', color: '#64748b', marginBottom: 6 }}>
                            {tm('bMonthlySeriesTime')}
                        </div>
                        <p style={{ fontSize: 12, fontWeight: 600, color: '#475569', margin: 0, lineHeight: 1.5, padding: '10px 12px', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
                            {tm('bMonthlyTimePolicyD1')}
                        </p>
                    </div>
                    <Field label={tm('bMonthlySeriesSessionCount')}>
                        <input
                            type="number"
                            min={1}
                            max={120}
                            value={monthlyForm.sessions}
                            onChange={e =>
                                setMonthlyForm(f => ({
                                    ...f,
                                    sessions: Math.max(1, Math.round(Number(e.target.value) || 1)),
                                }))
                            }
                            style={iStyle}
                        />
                    </Field>
                    <p style={{ fontSize: 11, color: '#6b7280', margin: 0, lineHeight: 1.45 }}>
                        {tm('bMonthlyFromCartDeviceHint')}
                    </p>
                </div>
            </RetailExFlatModal>

            {/* ── In-progress randevu bilgi kartı kaldırıldı (kullanıcı isteği). ── */}

            {/* ── "Hizmet Ver ve Kapat" inline mini modal (kalan ödeme + tamamla) ── */}
            {remainerModalOpen && existingAppointment?.id && (() => {
                const total = Number(existingAppointment.total_price ?? 0);
                const deposit = Number((existingAppointment as { deposit_amount?: number }).deposit_amount ?? 0);
                const paidRemainder = Number((existingAppointment as { remainder_paid_amount?: number }).remainder_paid_amount ?? 0);
                const remaining = Math.max(0, total - deposit - paidRemainder);
                return createPortal(
                    <div
                        role="presentation"
                        style={{
                            position: 'fixed', inset: 0, zIndex: 2147483640,
                            background: 'rgba(17, 24, 39, 0.5)', backdropFilter: 'blur(4px)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
                        }}
                        onClick={() => { if (!remainerBusy) setRemainerModalOpen(false); }}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            data-testid="beauty-remainer-modal"
                            onClick={(e) => e.stopPropagation()}
                            style={{
                                width: '100%', maxWidth: 440, display: 'flex', flexDirection: 'column',
                                background: '#fff', borderRadius: 16,
                                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
                                border: '1px solid #e8e4f0', overflow: 'hidden',
                            }}
                        >
                            <div style={{ padding: '14px 18px', borderBottom: '1px solid #e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'linear-gradient(90deg, #7c3aed, #6d28d9)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fff' }}>
                                    <CheckCircle size={18} />
                                    <span style={{ fontSize: 14, fontWeight: 800 }}>{tm('bServiceCompleteAndClose') || 'Hizmet Ver ve Kapat'}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => { if (!remainerBusy) setRemainerModalOpen(false); }}
                                    aria-label={tm('close') || 'Kapat'}
                                    style={{ background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.85)', cursor: 'pointer' }}
                                >
                                    <X size={18} />
                                </button>
                            </div>
                            <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <div style={{ background: '#faf5ff', borderRadius: 8, padding: '10px 12px', fontSize: 12 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                        <span style={{ color: '#6b7280' }}>{tm('bCustomer') || 'Müşteri'}</span>
                                        <span style={{ fontWeight: 700 }}>{String(existingAppointment.customer_name ?? '—')}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                        <span style={{ color: '#6b7280' }}>{tm('bService') || 'Hizmet'}</span>
                                        <span style={{ fontWeight: 700 }}>{String(existingAppointment.service_name ?? '—')}</span>
                                    </div>
                                    <div style={{ borderTop: '1px solid #ede9fe', marginTop: 6, paddingTop: 6, display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                        <span style={{ color: '#6b7280' }}>{tm('bTotal') || 'Toplam'}</span>
                                        <span style={{ fontWeight: 800 }}>{total.toLocaleString('tr-TR')} IQD</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                        <span style={{ color: '#15803d', fontWeight: 700 }}>{tm('bDeposit') || 'Peşinat'}</span>
                                        <span style={{ fontWeight: 700, color: '#15803d' }}>{deposit.toLocaleString('tr-TR')} IQD</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#b91c1c', fontWeight: 700 }}>{tm('bRemainingAmount') || 'Kalan'}</span>
                                        <span style={{ fontWeight: 800, color: '#b91c1c' }}>{remaining.toLocaleString('tr-TR')} IQD</span>
                                    </div>
                                    {/* 09.10.2026 — tek satış faturası önizleme satırı.
                                        Kalan ödeme alındığında BEAUTY-MAIN-{aptId} fişi
                                        `total_price` (avans dahil) ile yazılır; cari borç
                                        net 0 olur. Bu satır kullanıcıya "oluşacak fatura"
                                        bilgisini verir. */}
                                    <div data-testid="beauty-remainer-invoice-preview" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, paddingTop: 6, borderTop: '1px dashed #a78bfa' }}>
                                        <span style={{ color: '#5b21b6', fontWeight: 700, fontSize: 11 }}>
                                            {tm('bInvoiceWillBeCreated') || 'Oluşacak Satış Faturası'}
                                        </span>
                                        <span data-testid="beauty-remainer-invoice-total" style={{ fontWeight: 800, color: '#5b21b6', fontSize: 13 }}>
                                            {total.toLocaleString('tr-TR')} IQD
                                        </span>
                                    </div>
                                    <div style={{ fontSize: 10, color: '#6b21a8', opacity: 0.75, marginTop: 2 }}>
                                        {tm('bInvoiceIncludesDeposit') || 'Avans dahil toplam tutar — ödeme tamamlanınca fatura kapatılır.'}
                                    </div>
                                </div>

                                <div>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                                        {tm('bPaymentMethod') || 'Ödeme Yöntemi'}
                                    </div>
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        {(['cash', 'card'] as const).map((m) => {
                                            const active = remainerPaymentMethod === m;
                                            const Icon = m === 'cash' ? Wallet : CreditCard;
                                            return (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => setRemainerPaymentMethod(m)}
                                                    disabled={remainerBusy}
                                                    style={{
                                                        flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                                                        padding: '8px 10px', borderRadius: 6, cursor: 'pointer',
                                                        border: active ? '2px solid #7c3aed' : '1px solid #e5e7eb',
                                                        background: active ? '#f5f3ff' : '#f9fafb',
                                                        color: active ? '#7c3aed' : '#6b7280',
                                                        fontSize: 12, fontWeight: 700,
                                                    }}
                                                >
                                                    <Icon size={14} />
                                                    {m === 'cash' ? (tm('cash') || 'Nakit') : (tm('card') || 'Kart')}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                                        {tm('bBeautyReceivedAmount') || 'Alınan Tutar'}
                                    </div>
                                    <input
                                        type="number"
                                        value={remainerAmountInput}
                                        onChange={(e) => setRemainerAmountInput(e.target.value)}
                                        disabled={remainerBusy}
                                        data-testid="beauty-remainer-amount-input"
                                        style={{
                                            width: '100%', height: 42, fontSize: 16, fontWeight: 800,
                                            textAlign: 'right', border: '2px solid #7c3aed', borderRadius: 8,
                                            paddingRight: 12, outline: 'none', boxSizing: 'border-box', color: '#111827',
                                        }}
                                    />
                                    <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                                        {[remaining, Math.ceil(remaining / 100) * 100, Math.ceil(remaining / 500) * 500]
                                            .filter((v, i, a) => a.indexOf(v) === i && v > 0)
                                            .map((v) => (
                                                <button
                                                    key={v}
                                                    type="button"
                                                    onClick={() => setRemainerAmountInput(String(v))}
                                                    disabled={remainerBusy}
                                                    style={{
                                                        flex: 1, height: 28, borderRadius: 4, border: '1px solid #e5e7eb',
                                                        background: '#f9fafb', fontSize: 10, fontWeight: 700,
                                                        color: '#374151', cursor: 'pointer',
                                                    }}
                                                >
                                                    {v.toLocaleString('tr-TR')}
                                                </button>
                                            ))}
                                    </div>
                                </div>

                                {remainerError && (
                                    <div data-testid="beauty-remainer-error" style={{ padding: '8px 12px', borderRadius: 6, background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b', fontSize: 12, fontWeight: 700 }}>
                                        {remainerError}
                                    </div>
                                )}
                            </div>
                            <div style={{ padding: '12px 18px', borderTop: '1px solid #e5e7eb', display: 'flex', gap: 8, justifyContent: 'flex-end', background: '#fafafa' }}>
                                <button
                                    type="button"
                                    onClick={() => { if (!remainerBusy) setRemainerModalOpen(false); }}
                                    disabled={remainerBusy}
                                    style={{
                                        height: 38, borderRadius: 6, padding: '0 14px',
                                        border: '1px solid #e5e7eb', background: '#fff', color: '#374151',
                                        fontSize: 12, fontWeight: 700, cursor: 'pointer',
                                    }}
                                >
                                    {tm('cancel') || 'Vazgeç'}
                                </button>
                                <button
                                    type="button"
                                    onClick={submitRemainerPayment}
                                    disabled={remainerBusy}
                                    data-testid="beauty-remainer-submit"
                                    style={{
                                        height: 38, borderRadius: 6, padding: '0 16px', border: 'none',
                                        background: remainerBusy ? '#a78bfa' : '#059669', color: '#fff',
                                        fontSize: 12, fontWeight: 800, cursor: remainerBusy ? 'wait' : 'pointer',
                                        display: 'flex', alignItems: 'center', gap: 6,
                                    }}
                                >
                                    {remainerBusy ? (tm('bLoading') || 'İşleniyor…') : (
                                        <>
                                            <CheckCircle size={14} />
                                            {tm('bPaymentCompleteAndCloseInvoice') || 'Ödemeyi Tamamla ve Faturayı Kapat'}
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>,
                    document.body,
                );
            })()}
        </div>
    );
}
