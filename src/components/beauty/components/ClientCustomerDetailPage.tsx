import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Card,
    Button,
    Typography,
    Space,
    Avatar,
    Tag,
    Descriptions,
    Row,
    Col,
    Statistic,
    Tabs,
    Table,
    Input,
    Checkbox,
    Alert,
    Progress,
    Segmented,
    Select,
    Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
    ArrowLeftOutlined,
    EditOutlined,
    PlusOutlined,
    PhoneOutlined,
    MailOutlined,
    EnvironmentOutlined,
    CalendarOutlined,
    HistoryOutlined,
    SolutionOutlined,
    CommentOutlined,
    HeartOutlined,
    CheckCircleOutlined,
    StarOutlined,
    CreditCardOutlined,
    RiseOutlined,
    FileTextOutlined,
    FormOutlined,
    PrinterOutlined,
    ClockCircleOutlined,
} from '@ant-design/icons';
import { useBeautyStore } from '../store/useBeautyStore';
import { beautyService, type BeautyCustomerProfileQueryOpts } from '../../../services/beautyService';
import { getOpenAdvances, getCustomerAdvanceSummary } from '../../../services/avansService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { useBeautyTimeFormat } from '../../../hooks/useBeautyTimeFormat';
import { formatBeautyTime } from '../../../utils/beautyTimeFormat';
import {
    customerEffectiveBalance,
    isDisplayableBalance,
} from '../../../utils/customerEffectiveBalance';
import { computeKalan } from '../../../utils/customerBalance';
import { logger } from '../../../services/loggingService';
import type {
    BeautyCustomer,
    BeautyPackagePurchase,
    BeautyAppointment,
    BeautyLead,
    BeautyCustomerFeedback,
    BeautySale,
    BeautyCustomerHealth,
} from '../../../types/beauty';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { beautyGenderLabelEn } from '../../../utils/beautyGenderLabel';
import { beautySalePocketCollected, beautySaleRemainingCari } from '../../../utils/saleCollectedAmounts';
import { getAppDefaultCurrency } from '../../../services/postgres';
import {
    overlayBeautyCustomerDetailBalance,
    resolveBeautyCustomerDetailLedgerBalance,
} from '../../../utils/beautyCustomerDetailLedgerBalance';
import { sortBeautyCustomersByNameTr } from '../../../utils/beautyPosOpenLoad';
import { toast } from 'sonner';
import { usePermission } from '../../../shared/hooks/usePermission';
import { assertBeautyAction } from '../../../shared/hooks/beautyActionGuard';
import { User, Package } from 'lucide-react';
import { RetailExFlatModal } from '../../shared/RetailExFlatModal';
import { BeautyFeedbackSurveyModal } from './BeautyFeedbackSurveyModal';
import {
    BEAUTY_CUSTOMER_EMPTY_FORM,
    BeautyCustomerEditFormFields,
} from './BeautyCustomerEditFormFields';
import {
    RETAILEX_BORDER_SUBTLE,
    RETAILEX_PAGE_BG,
    RETAILEX_PRIMARY,
    RETAILEX_TEXT_PRIMARY,
} from '../../../theme/retailexAntdTheme';
import { PatientFilePrintModal } from './PatientFilePrintModal';

/** Ant Design AccountBookOutlined üzerinde ¥ (yen/yuan) vardır — para birimi için kullanma. */
function CurrencyBadge({ code, className }: { code: string; className?: string }) {
    return (
        <span className={`text-xs font-semibold tabular-nums tracking-wide ${className ?? ''}`.trim()}>
            {code}
        </span>
    );
}

const EMPTY_FORM: Partial<BeautyCustomer> = { ...BEAUTY_CUSTOMER_EMPTY_FORM };

/** DB'den yaş değerini parse eder; boş/NaN ise null döner. */
function parseAgeValue(raw: unknown): number | null {
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const clamped = Math.max(0, Math.min(150, Math.round(n)));
    return clamped;
}

const APT_STATUS_TM: Record<string, string> = {
    scheduled: 'bAppointmentScheduled',
    confirmed: 'bAppointmentConfirmed',
    in_progress: 'bAppointmentStarted',
    completed: 'bAppointmentCompleted',
    cancelled: 'bAppointmentCancelled',
    no_show: 'bAppointmentNoShow',
};

export type ClientCustomerDetailPageProps = {
    customerId: string;
    onBack: () => void;
};

function appointmentSortMs(a: BeautyAppointment): number {
    const d = a.appointment_date ?? a.date;
    if (!d) return 0;
    const t = (a.appointment_time ?? a.time ?? '12:00').slice(0, 5);
    const ms = Date.parse(`${d}T${t}:00`);
    if (!Number.isNaN(ms)) return ms;
    const d2 = Date.parse(d);
    return Number.isNaN(d2) ? 0 : d2;
}

function saleSortMs(s: BeautySale): number {
    const ms = new Date(s.created_at).getTime();
    return Number.isNaN(ms) ? 0 : ms;
}

function packageSortMs(p: BeautyPackagePurchase): number {
    const ms = new Date(p.purchase_date).getTime();
    return Number.isNaN(ms) ? 0 : ms;
}

function beautyToYmd(raw?: string | null): string {
    if (!raw) return '';
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dt = new Date(s);
    if (Number.isNaN(dt.getTime())) return '';
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function beautyNormName(n?: string | null): string {
    return String(n ?? '')
        .trim()
        .toLocaleLowerCase('tr');
}

function isActiveBeautySale(s: BeautySale): boolean {
    const st = String(s.payment_status || 'paid').toLowerCase();
    return st !== 'cancelled' && st !== 'canceled' && st !== 'void';
}

/**
 * Ana hizmet satışı — deposit ve parent_sale_id hariç.
 * ClinicDashboard ile aynı mantık: peşinat (`is_deposit=true`) ve parent_sale_id
 * dolu olan fişler, ana satışın paid_amount'una yansıtılmış olur; KPI
 * toplamına eklersek aynı tahsilatı iki kez sayıyoruz.
 * Ayrıca henüz tamamlanmamış randevuya bağlı (in_progress / scheduled /
 * confirmed) ana satışlar da KPI dışı — gerçek hizmet verilmedi.
 *
 * Migration 192 (`is_deposit` / `parent_sale_id` kolonları) yazılamamış veya
 * geriye dönük uygulanmamış olabilir; bu durumda eski peşinat fişleri `false/null`
 * kolon değeri taşır ve KPI'ya sızar. `notes` içine `encodeSaleLinkTags` ile
 * yazılan `deposit:1` ve `parent_sale:<uuid>` tag'leri yedek tanımlayıcıdır;
 * sütun değerleriyle birlikte değerlendirilir (Bug ARAM-collected-2x).
 */
export function isMainBeautySale(
    s: BeautySale,
    completedAptIds: Set<string>,
    knownAppointmentIds?: Set<string>,
): boolean {
    if (!isActiveBeautySale(s)) return false;
    const sale = s as BeautySale & {
        is_deposit?: boolean | null;
        parent_sale_id?: string | null;
        linked_appointment_id?: string | null;
    };
    if (sale.parent_sale_id) return false;
    // Bug 28 follow-up: peşinat fişinin bağlı randevusu tamamlandıysa bu
    // peşinat artık "henüz hizmet verilmemiş avans" değil — ana satışın
    // ayrılmaz parçası sayılır. Toplam Harcama + Alınan Tutar'a
    // `mainSales` üzerinden dahil edilir; depositLabel'dan çıkar.
    if (sale.is_deposit === true) {
        const aptId = String(sale.linked_appointment_id ?? '').trim().toLowerCase();
        return Boolean(aptId) && completedAptIds.has(aptId);
    }
    // Yedek tanımlayıcı: notes içinde `parent_sale:<uuid>` tag'i varsa
    // bu fiş peşinata bağlı ana satıştır → KPI dışı.
    const notes = String(sale.notes ?? '');
    if (notes) {
        if (beautyService.parseParentSaleIdFromNotes(notes)) return false;
        // deposit:1 tag'i taşıyan fiş sadece tamamlanmış randevuya bağlıysa DAHİL
        if (beautyService.parseDepositFlagFromNotes(notes)) {
            const aptId = String(sale.linked_appointment_id ?? '').trim().toLowerCase();
            return Boolean(aptId) && completedAptIds.has(aptId);
        }
    }
    if (sale.linked_appointment_id) {
        const aptId = String(sale.linked_appointment_id).trim().toLowerCase();
        if (aptId && !completedAptIds.has(aptId)) {
            // Bağlı randevu hâlâ duruyorsa ve tamamlanmamışsa fiş bekler.
            // Kimlik kayıpsa ödenmiş hizmet fişi harcamaya girer.
            if (!knownAppointmentIds || knownAppointmentIds.has(aptId)) return false;
        }
    }
    return true;
}

function isCompletedBeautyAppointment(a: BeautyAppointment): boolean {
    return String(a.status ?? '').toLowerCase() === 'completed';
}

/** Bug 28 — Rezervasyona bağlı peşinat fişi mi? (Henüz hizmet verilmemiş avans) */
export function isReservationDepositSale(s: BeautySale): boolean {
    if (!isActiveBeautySale(s)) return false;
    const sale = s as BeautySale & {
        is_deposit?: boolean | null;
        linked_appointment_id?: string | null;
        parent_sale_id?: string | null;
    };
    if (sale.is_deposit === true) return true;
    const notes = String(sale.notes ?? '');
    if (beautyService.parseDepositFlagFromNotes(notes)) return true;
    return false;
}

/**
 * Bug 28 follow-up — Bu peşinat fişinin bağlı olduğu randevu hâlâ
 * tamamlanmamış mı? `completedAptIds` set'i verildiğinde, bağlı
 * randevu **tamamlandıysa** false döner; yani peşinat artık
 * "henüz hizmet verilmemiş avans" değil — ana satış fişinin
 * ayrılmaz parçası sayılır (Toplam Harcama'ya zaten dahil).
 */
export function isOpenReservationDeposit(
    s: BeautySale,
    completedAptIds: Set<string>,
): boolean {
    if (!isReservationDepositSale(s)) return false;
    const sale = s as BeautySale & { linked_appointment_id?: string | null };
    const aptId = String(sale.linked_appointment_id ?? '').trim().toLowerCase();
    if (!aptId) return true; // linked yok → hâlâ açık (henüz hizmet verilmedi sayılır)
    return !completedAptIds.has(aptId);
}

/** Satış ↔ randevu eşlemesi (linked_appointment_id / notes / aynı gün+tutar+hizmet). */
function collectAppointmentIdsLinkedToSales(
    sales: BeautySale[],
    appointments: BeautyAppointment[],
): Set<string> {
    const linked = new Set<string>();

    for (const s of sales) {
        if (!isActiveBeautySale(s)) continue;

        const fromLink = String(s.linked_appointment_id ?? '').trim();
        if (fromLink) linked.add(fromLink.toLowerCase());

        const fromNotes = beautyService.parseRexAppointmentIdFromNotes(s.notes);
        if (fromNotes) linked.add(fromNotes.toLowerCase());

        const notes = String(s.notes ?? '');
        for (const m of notes.matchAll(/rex_appt[:\s]+([0-9a-fA-F-]{36})/gi)) {
            linked.add(m[1].toLowerCase());
        }

        const saleYmd = beautyToYmd(s.created_at);
        const saleTotal = Math.round(Number(s.total) || 0);
        const itemNames = new Set(
            (s.items ?? [])
                .map((it) => beautyNormName(it.name))
                .filter(Boolean),
        );
        if (!saleYmd || !(saleTotal > 0)) continue;
        for (const a of appointments) {
            const aptId = String(a.id ?? '').trim().toLowerCase();
            if (!aptId || linked.has(aptId)) continue;
            const aptYmd = beautyToYmd(a.appointment_date ?? a.date);
            const aptTotal = Math.round(Number(a.total_price) || 0);
            const aptName = beautyNormName(a.service_name);
            if (aptYmd !== saleYmd || aptTotal !== saleTotal) continue;
            if (aptName && itemNames.size > 0 && itemNames.has(aptName)) {
                linked.add(aptId);
            } else if (itemNames.size <= 1 && aptTotal === saleTotal) {
                linked.add(aptId);
            }
        }

        // Çok satırlı ziyaret: aynı gün randevu tutarları toplamı fiş tutarına eşitse grubu bağla.
        const sameDay = appointments.filter((a) => {
            const aptId = String(a.id ?? '').trim().toLowerCase();
            if (!aptId || linked.has(aptId)) return false;
            return beautyToYmd(a.appointment_date ?? a.date) === saleYmd;
        });
        const groups = new Map<string, BeautyAppointment[]>();
        for (const a of sameDay) {
            const key = String(a.sale_group_id ?? a.id ?? '').trim().toLowerCase() || String(a.id);
            const list = groups.get(key) ?? [];
            list.push(a);
            groups.set(key, list);
        }
        for (const rows of groups.values()) {
            if (rows.length < 2) continue;
            const sum = rows.reduce((acc, a) => acc + Math.round(Number(a.total_price) || 0), 0);
            if (sum !== saleTotal) continue;
            const names = rows.map((a) => beautyNormName(a.service_name)).filter(Boolean);
            const nameHit = itemNames.size === 0 || names.some((name) => itemNames.has(name));
            if (!nameHit) continue;
            for (const a of rows) linked.add(String(a.id ?? '').trim().toLowerCase());
        }
    }
    return linked;
}

type UnifiedHistoryRow =
    | { key: string; kind: 'appointment'; sortMs: number; appointment: BeautyAppointment }
    | { key: string; kind: 'sale'; sortMs: number; sale: BeautySale }
    | { key: string; kind: 'package'; sortMs: number; purchase: BeautyPackagePurchase }
    | {
          key: string;
          kind: 'service_fee';
          sortMs: number;
          amount: number;
          contextTitle: string;
          detailText: string;
          dateDisplay: string;
          /** Randevu / satış satırıyla aynı not (filtre: hizmet ücreti) */
          notesDisplay: string;
      };

export function ClientCustomerDetailPage({ customerId, onBack }: ClientCustomerDetailPageProps) {
    const { customers, packages, specialists, customersLoaded, loadCustomers, loadPackages, loadSpecialists, updateCustomer } = useBeautyStore();
    const { tm } = useLanguage();
    const { hasBeautyAction } = usePermission();
    const canUpdateCustomer = hasBeautyAction('beauty.clients', 'UPDATE');
    const { selectedFirm } = useFirmaDonem();
    const { format: beautyTimeFormat } = useBeautyTimeFormat();
    const dateLocale = tm('localeCode');
    const currency =
        (selectedFirm?.ana_para_birimi && String(selectedFirm.ana_para_birimi).trim().toUpperCase()) ||
        getAppDefaultCurrency() ||
        'IQD';
    const [erpAccountsLoaded, setErpAccountsLoaded] = useState(false);
    const [customersCatalogLoading, setCustomersCatalogLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState<Partial<BeautyCustomer>>(EMPTY_FORM);
    const [isEdit, setIsEdit] = useState(false);
    const [saving, setSaving] = useState(false);
    /**
     * Açılan müşteri için cari liste overlay bakiyesi (fetchCurrentAccounts ile aynı defter sayısı).
     * `null` = henüz çözülmedi veya tek müşteri sorgusu başarısız → snapshot `customers.balance`.
     */
    const [detailLedgerBalance, setDetailLedgerBalance] = useState<number | null>(null);

    const [customerPackages, setCustomerPackages] = useState<BeautyPackagePurchase[]>([]);
    const [showPkgModal, setShowPkgModal] = useState(false);
    const [selectedPkg, setSelectedPkg] = useState('');
    const [pkgBuying, setPkgBuying] = useState(false);
    const [pkgLoading, setPkgLoading] = useState(false);

    const [detailTab, setDetailTab] = useState<'overview' | 'appointments' | 'crm' | 'feedback' | 'payments' | 'health'>('overview');
    const [healthForm, setHealthForm] = useState<Partial<BeautyCustomerHealth>>({});
    const [healthSaving, setHealthSaving] = useState(false);
    const [pastAppointments, setPastAppointments] = useState<BeautyAppointment[]>([]);
    /**
     * AVANS → FATURA (Basit Model): skipInvoice modunda avans `cari_avans`
     * tablosuna yazılır (sales fişi yok). Müşteri Detay ekranındaki
     * "Rezervasyon Peşinatı" tutarı bu avansları da içermeli; aksi halde
     * `depositTotal = 0 IQD` görünür (Kasa İşlemleri'nde de avans
     * görünmez). `getOpenAdvances` ile paralel fetch yapılır.
     */
    const [openAdvanceTotal, setOpenAdvanceTotal] = useState(0);
    const [openAdvanceCount, setOpenAdvanceCount] = useState(0);
    // 16.10.2026 — Tamamlanmış randevunun avansı `applied` statüsünde.
    // "Rezervasyon Peşinatı" müşterinin **fiilen ödediği** avansları
    // göstermeli; sadece `open` olanlar eksik kalıyordu. `applied`
    // avansları toplamını da state'te tut, depositTotal'a ekle.
    const [appliedAdvanceTotal, setAppliedAdvanceTotal] = useState(0);
    const [appliedAdvanceCount, setAppliedAdvanceCount] = useState(0);
    const [leadRecords, setLeadRecords] = useState<BeautyLead[]>([]);
    const [feedbacks, setFeedbacks] = useState<BeautyCustomerFeedback[]>([]);
    const [salesHistory, setSalesHistory] = useState<BeautySale[]>([]);
    const [histLoading, setHistLoading] = useState(false);
    const [surveyModalOpen, setSurveyModalOpen] = useState(false);
    const [historyKindFilter, setHistoryKindFilter] = useState<
        'all' | 'appointment' | 'service_fee' | 'sale' | 'package'
    >('all');
    const [showPatientFilePrint, setShowPatientFilePrint] = useState(false);

    useEffect(() => {
        loadPackages();
        loadSpecialists();
    }, []);

    useEffect(() => {
        void (async () => {
            try {
                const { repairCariLedgerConsistency } = await import(
                    '../../../services/api/accountLedgerRepair'
                );
                await repairCariLedgerConsistency().catch(() => undefined);
                await loadCustomers();
                setCustomersCatalogLoading(false);
            } catch (e) {
                logger.error('ClientCustomerDetailPage', 'loadCustomers failed', e);
            } finally {
                setCustomersCatalogLoading(false);
            }
        })();
    }, [loadCustomers]);

    useEffect(() => {
        let cancelled = false;
        setDetailLedgerBalance(null);
        void (async () => {
            const opened = customers.find((c) => c.id === customerId);
            const ledger = await resolveBeautyCustomerDetailLedgerBalance(
                customerId,
                opened?.name,
            );
            if (!cancelled) {
                setDetailLedgerBalance(ledger);
                setErpAccountsLoaded(true);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [customerId, customers]);

    const mergedCustomers = useMemo(
        () => sortBeautyCustomersByNameTr(customers),
        [customers],
    );

    const selected = useMemo(() => {
        const row = mergedCustomers.find(c => c.id === customerId) ?? null;
        if (!row) return null;
        // Overlay bakiyesi: cari liste `fetchCurrentAccounts` ile aynı defter sayısı.
        // Formül değişmez: customerEffectiveBalance({ balance, pendingDeposit }).
        return {
            ...row,
            balance: overlayBeautyCustomerDetailBalance(row.balance, detailLedgerBalance),
        };
    }, [mergedCustomers, customerId, detailLedgerBalance]);

    const profileQueryOpts: BeautyCustomerProfileQueryOpts = useMemo(
        () => ({
            phone: selected?.phone,
            email: selected?.email,
            code: selected?.code,
            name: selected?.name,
        }),
        [selected?.phone, selected?.email, selected?.code, selected?.name],
    );

    useEffect(() => {
        if (!selected) {
            setCustomerPackages([]);
            return;
        }
        setPkgLoading(true);
        beautyService
            .getCustomerPackages(selected.id, profileQueryOpts)
            .then(setCustomerPackages)
            .catch(() => setCustomerPackages([]))
            .finally(() => setPkgLoading(false));
    }, [selected?.id, profileQueryOpts]);

    useEffect(() => {
        if (!selected) {
            setPastAppointments([]);
            setLeadRecords([]);
            setFeedbacks([]);
            setSalesHistory([]);
            setOpenAdvanceTotal(0);
            setOpenAdvanceCount(0);
            setDetailTab('overview');
            return;
        }
        setDetailTab('overview');
        setHistLoading(true);
        void (async () => {
            const settled = await Promise.allSettled([
                beautyService.getAppointmentsByCustomer(selected.id, profileQueryOpts),
                beautyService.getLeadsLinkedToCustomer(selected.id, selected.phone, selected.email),
                beautyService.getFeedbackByCustomer(selected.id, profileQueryOpts),
                beautyService.getSalesByCustomer(selected.id, profileQueryOpts),
                // AVANS → FATURA (Basit Model): skipInvoice avansları
                // `cari_avans` tablosunda `status='open'` olarak durur.
                // Müşteri Detay ekranındaki "Rezervasyon Peşinatı" tutarına
                // dahil etmek için `getOpenAdvances` çağrılır; başarısız
                // olursa sessizce 0 kalır (depositSales zaten ana hizmet
                // fişlerinden gelir, geriye dönük uyumlu).
                getOpenAdvances(selected.id).catch(() => []),
                // 16.10.2026 — Tamamlanan randevuya bağlı `applied`
                // avansları da dahil et. `getOpenAdvances` yalnız
                // status='open' döner; randevu kapatılınca avans
                // 'applied' statüsüne geçer ve Rezervasyon Peşinatı
                // tutarı 0'a düşerdi. Paralel fetch ile UI'ı bloklamaz.
                getCustomerAdvanceSummary(selected.id).catch(
                    () => ({ openAmount: 0, openCount: 0, appliedAmount: 0, appliedCount: 0, total: 0, count: 0 }),
                ),
            ]);
            const [rApt, rLead, rFb, rSale, rAdv, rAdvSummary] = settled;
            if (rApt.status === 'fulfilled') setPastAppointments(rApt.value);
            else {
                logger.error('ClientCustomerDetailPage', 'getAppointmentsByCustomer failed', rApt.reason);
                setPastAppointments([]);
            }
            if (rLead.status === 'fulfilled') setLeadRecords(rLead.value);
            else {
                logger.error('ClientCustomerDetailPage', 'getLeadsLinkedToCustomer failed', rLead.reason);
                setLeadRecords([]);
            }
            if (rFb.status === 'fulfilled') setFeedbacks(rFb.value);
            else {
                logger.error('ClientCustomerDetailPage', 'getFeedbackByCustomer failed', rFb.reason);
                setFeedbacks([]);
            }
            if (rSale.status === 'fulfilled') setSalesHistory(rSale.value);
            else {
                logger.error('ClientCustomerDetailPage', 'getSalesByCustomer failed', rSale.reason);
                setSalesHistory([]);
            }
            if (rAdv.status === 'fulfilled' && Array.isArray(rAdv.value)) {
                const openList = rAdv.value;
                setOpenAdvanceCount(openList.length);
                setOpenAdvanceTotal(
                    openList.reduce(
                        (acc, a) => acc + Math.max(0, Number(a.amount) || 0),
                        0,
                    ),
                );
            } else {
                setOpenAdvanceCount(0);
                setOpenAdvanceTotal(0);
            }
            // 16.10.2026 — applied avans state'ini doldur.
            if (rAdvSummary.status === 'fulfilled' && rAdvSummary.value) {
                const s = rAdvSummary.value;
                setAppliedAdvanceTotal(Math.max(0, Number(s.appliedAmount) || 0));
                setAppliedAdvanceCount(Math.max(0, Number(s.appliedCount) || 0));
            } else {
                setAppliedAdvanceTotal(0);
                setAppliedAdvanceCount(0);
            }
            setHistLoading(false);
        })();
    }, [selected?.id, selected?.phone, selected?.email, profileQueryOpts]);

    const reloadFeedbacks = useCallback(async () => {
        if (!selected) return;
        try {
            const list = await beautyService.getFeedbackByCustomer(selected.id, profileQueryOpts);
            setFeedbacks(list);
        } catch (e) {
            logger.error('ClientCustomerDetailPage', 'reloadFeedbacks', e);
        }
    }, [selected, profileQueryOpts]);

    useEffect(() => {
        setSurveyModalOpen(false);
    }, [customerId]);

    useEffect(() => {
        setHistoryKindFilter('all');
    }, [customerId]);

    useEffect(() => {
        if (!selected) {
            setHealthForm({});
            return;
        }
        void beautyService.getCustomerHealth(selected.id).then(h => setHealthForm(h ?? {}));
    }, [selected?.id]);

    const handleBuyPackage = async () => {
        if (!selected || !selectedPkg) return;
        const pkg = packages.find(p => p.id === selectedPkg);
        if (!pkg) return;
        setPkgBuying(true);
        try {
            const finalPrice = pkg.price * (1 - (pkg.discount_pct ?? 0) / 100);
            await beautyService.purchasePackage({
                customer_id: selected.id,
                package_id: pkg.id,
                total_sessions: pkg.total_sessions,
                sale_price: finalPrice,
                expiry_date: new Date(Date.now() + (pkg.validity_days ?? 365) * 86400000).toISOString().split('T')[0],
            });
            await beautyService.createSale(
                {
                    customer_id: selected.id,
                    customer_name: selected.name,
                    subtotal: finalPrice,
                    discount: pkg.price - finalPrice,
                    tax: 0,
                    total: finalPrice,
                    payment_method: 'cash',
                    payment_status: 'paid',
                    paid_amount: finalPrice,
                    remaining_amount: 0,
                    notes: tm('bPackagePurchaseNote').replace('{name}', pkg.name),
                },
                [
                    {
                        item_type: 'package',
                        item_id: pkg.id,
                        name: pkg.name,
                        quantity: 1,
                        unit_price: finalPrice,
                        discount: pkg.price - finalPrice,
                        total: finalPrice,
                        commission_amount: 0,
                    },
                ],
            );
            const updated = await beautyService.getCustomerPackages(selected.id, profileQueryOpts);
            setCustomerPackages(updated);
            setShowPkgModal(false);
            setSelectedPkg('');
            toast.success(tm('operationSavedSuccessfully'));
        } catch (e) {
            logger.crudError('ClientCustomerDetailPage', 'purchasePackage', e);
            toast.error(String(e instanceof Error ? e.message : e));
        } finally {
            setPkgBuying(false);
        }
    };

    const openEdit = (c: BeautyCustomer) => {
        if (!assertBeautyAction(canUpdateCustomer, tm)) return;
        setEditing({
            ...c,
            age: parseAgeValue(c.age),
            birth_date: c.birth_date ? String(c.birth_date).slice(0, 10) : null,
            phone2: c.phone2 ?? '',
            file_id: c.file_id ?? '',
            occupation: c.occupation ?? '',
            heard_from: c.heard_from ?? '',
        });
        setIsEdit(true);
        setShowModal(true);
    };

    const handleSave = async () => {
        if (!assertBeautyAction(canUpdateCustomer, tm)) {
            throw new Error('validation');
        }
        if (!editing.name?.trim()) {
            toast.error(tm('bFillNameToSave'));
            throw new Error('validation');
        }
        setSaving(true);
        try {
            if (isEdit && editing.id) await updateCustomer(editing.id, editing);
            setShowModal(false);
            toast.success(tm('bSaveCustomerOk'));
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg !== 'validation') {
                logger.error('ClientCustomerDetailPage', 'handleSave failed', e);
                toast.error(tm('bSaveCustomerFailed'), { description: msg, duration: 8000 });
            }
            throw e;
        } finally {
            setSaving(false);
        }
    };

    const initials = (name: string) =>
        name
            .split(' ')
            .slice(0, 2)
            .map(w => w[0])
            .join('')
            .toUpperCase();

    const formatDate = (d?: string) => (d ? new Date(d).toLocaleDateString(dateLocale) : '-');

    const formatDateTime = (d?: string, t?: string) => {
        if (!d) return '-';
        const datePart = new Date(d).toLocaleDateString(dateLocale);
        if (t) return `${datePart} ${formatBeautyTime(t, beautyTimeFormat)}`;
        return datePart;
    };

    const formatIsoDateTime = (iso?: string) => {
        if (!iso) return '-';
        const dt = new Date(iso);
        if (Number.isNaN(dt.getTime())) return '-';
        return dt.toLocaleString(dateLocale, { dateStyle: 'short', timeStyle: 'short' });
    };

    const paymentMethodLabel = useCallback(
        (m: string) => {
            const map: Record<string, string> = {
                cash: 'bPaymentMethodCash',
                card: 'bPaymentMethodCard',
                credit_card: 'bPaymentMethodCard',
                transfer: 'bPaymentMethodTransfer',
                bank_transfer: 'bPaymentMethodTransfer',
                credit: 'bVeresiyeCari',
                veresiye: 'bVeresiyeCari',
                open_account: 'bVeresiyeCari',
                acik_cari: 'bVeresiyeCari',
            };
            const key = String(m ?? '').trim().toLowerCase();
            const k = map[key];
            return k ? tm(k) : m;
        },
        [tm],
    );

    const paymentStatusLabel = useCallback((s: string) => {
        const map: Record<string, string> = {
            paid: 'bPaymentStatusPaid',
            pending: 'bPaymentStatusPending',
            partial: 'bPaymentStatusPartial',
        };
        const k = map[s];
        return k ? tm(k) : s;
    }, [tm]);

    const aptStatusLabel = useCallback((status: string) => {
        const k = APT_STATUS_TM[status];
        return k ? tm(k) : status;
    }, [tm]);

    /**
     * Aktif satışlar (iptal/iptal edilen/void edilmiş fişler dışı).
     * Geçmiş sekmesi ve KPI hesabı için ortak ön filtre.
     *
     * Kök neden (09.10.2026 — "iptal edince karıştı"): yalnızca `payment_status`
     * alanına güvenmek yetersiz. Bazı akışlarda iptal/iade `payment_status` kolonunu
     * güncellemeden DB'de `is_cancelled=true` veya `fiche_type='return_invoice'`
     * olarak işaretlenir; bu fişler aksi halde `mainSales`'e sızarak toplam
     * harcamayı şişirir, "Son satış" etiketini yanlış satıra çeker ve iade
     * tutarını toplamdan düşürmez. Üç bağımsız koşul birlikte kontrol edilir.
     */
    const activeSalesHistory = useMemo(
        () =>
            salesHistory.filter((s) => {
                const st = String(s.payment_status || 'paid').toLowerCase();
                if (st === 'cancelled' || st === 'canceled' || st === 'void' || st === 'refunded') {
                    return false;
                }
                const saleAny = s as BeautySale & {
                    is_cancelled?: boolean | string | number | null;
                    fiche_type?: string | null;
                    status?: string | null;
                };
                if (
                    saleAny.is_cancelled === true ||
                    saleAny.is_cancelled === 'true' ||
                    saleAny.is_cancelled === 1 ||
                    saleAny.is_cancelled === '1'
                ) {
                    return false;
                }
                const ftype = String(saleAny.fiche_type ?? '').toLowerCase().trim();
                if (
                    ftype === 'return_invoice' ||
                    ftype === 'refund' ||
                    ftype === 'credit_note' ||
                    ftype === 'iade' ||
                    ftype === 'iadeli_fatura'
                ) {
                    return false;
                }
                const saleStatus = String(saleAny.status ?? '').toLowerCase().trim();
                if (
                    saleStatus === 'cancelled' ||
                    saleStatus === 'canceled' ||
                    saleStatus === 'iptal' ||
                    saleStatus === 'silindi' ||
                    saleStatus === 'refunded' ||
                    saleStatus === 'deleted'
                ) {
                    return false;
                }
                // 09.10.2026 — Kök neden (arz senaryosu): yalnızca DB
                // kolonlarına güvenmek yetersiz. Bazı iptal akışlarında
                // (özellikle eski POS'tan gelen kayıtlar) `payment_status`
                // ve `is_cancelled` BOŞ kalır; iptal işareti yalnızca
                // `notes` içinde taşınır (örn. "iptal edildi", "[VOID]",
                // "cancelled by …"). Bu kayıtlar `veresiyeCari` hesabına
                // girip "kayıt yok ama bakiye alacaklı" yanılgısına yol
                // açıyordu. Not içinde iptal anahtar kelimesi varsa da
                // aktif listeden çıkar. Negatif `paid_amount` veya
                // `total_amount` (iade sonrası reversal) da aynı kapıda
                // hariç tutulur; aksi halde bakiyeyi tersine çeker.
                const notesText = String(saleAny.notes ?? '').toLowerCase();
                const NOTE_CANCEL_PATTERNS = [
                    /\bvoid\b/i,
                    /\bcancel(?:led|ed)?\b/i,
                    /\biptal\b/i,
                    /\biade\b/i,
                    /\bsilindi\b/i,
                    /\brefund(?:ed)?\b/i,
                    /\[void\]/i,
                ];
                if (NOTE_CANCEL_PATTERNS.some((re) => re.test(notesText))) {
                    return false;
                }
                const totalAmt = Number(saleAny.total);
                const paidAmt = Number(saleAny.paid_amount);
                if (Number.isFinite(totalAmt) && totalAmt < 0) return false;
                if (Number.isFinite(paidAmt) && paidAmt < 0) return false;
                return true;
            }),
        [salesHistory],
    );

    /**
     * Kök neden (09.10.2026 — "iptal edince karıştı"): `getAppointmentsByCustomer`
     * backend SQL'i `status` filtresi içermez; iptal edilen randevular da
     * `pastAppointments`'a gelir ve `completedAppointmentIds`/`linkedAptIds`
     * hesaplarına sızar. Mevcut `isCompletedBeautyAppointment` sadece
     * `status='completed'` seçtiği için ana hesaplamayı doğru tutar; ancak
     * `collectAppointmentIdsLinkedToSales` `pastAppointments`'ı doğrudan
     * kullandığı için iptal edilen randevuya bağlı aktif bir ana hizmet
     * satışı `linkedAptIds`'e girip `appointmentCount` (Fiş bazında randevu)
     * sayısını yapay olarak artırabilir.
     *
     * Çözüm: iptal/randevuya gelinmedi durumları client-side elenir; tüm
     * KPI ve link hesapları bu görünür listeyi kullanır. `unifiedCustomerHistory`
     * ve Geçmiş sekmesi orijinal listeyi kullanmaya devam eder (iptal edilen
     * randevu müşteri geçmişinde görünür kalmalı).
     */
    const visibleAppointments = useMemo(
        () =>
            pastAppointments.filter((a) => {
                const st = String(a.status ?? '').toLowerCase().trim();
                return (
                    st !== 'cancelled' &&
                    st !== 'canceled' &&
                    st !== 'no_show' &&
                    st !== 'no-show' &&
                    st !== 'refunded'
                );
            }),
        [pastAppointments],
    );

    /**
     * Tamamlanmış randevu id'leri — ana hizmet satışları filtresi (Bug 3/4/6) ve
     * "henüz gerçekleşmemiş randevuya bağlı satış" elemesi için kullanılır.
     */
    const completedAppointmentIds = useMemo(() => {
        const set = new Set<string>();
        for (const a of visibleAppointments) {
            if (!isCompletedBeautyAppointment(a)) continue;
            const id = String(a.id ?? '').trim().toLowerCase();
            if (id) set.add(id);
        }
        return set;
    }, [visibleAppointments]);

    const knownAppointmentIds = useMemo(() => {
        const set = new Set<string>();
        for (const a of visibleAppointments) {
            const id = String(a.id ?? '').trim().toLowerCase();
            if (id) set.add(id);
        }
        return set;
    }, [visibleAppointments]);

    const unifiedCustomerHistory = useMemo((): UnifiedHistoryRow[] => {
        const appointmentWhenStr = (a: BeautyAppointment) => {
            const d = a.appointment_date ?? a.date;
            if (!d) return '-';
            const datePart = new Date(d).toLocaleDateString(dateLocale);
            const t = a.appointment_time ?? a.time;
            if (t) return `${datePart} ${formatBeautyTime(t, beautyTimeFormat)}`;
            return datePart;
        };
        const saleWhenStr = (created?: string) => {
            if (!created) return '-';
            const dt = new Date(created);
            if (Number.isNaN(dt.getTime())) return '-';
            return dt.toLocaleString(dateLocale, { dateStyle: 'short', timeStyle: 'short' });
        };

        /** Satış ↔ randevu: notes / linked_appointment_id / aynı gün+tutar+hizmet */
        const appointmentIdsLinkedToSale = collectAppointmentIdsLinkedToSales(
            salesHistory,
            pastAppointments,
        );

        type Primary = Extract<UnifiedHistoryRow, { kind: 'appointment' | 'sale' | 'package' }>;
        const primaries: Primary[] = [];
        for (const a of pastAppointments) {
            if (appointmentIdsLinkedToSale.has(String(a.id).toLowerCase())) continue;
            primaries.push({
                key: `apt-${a.id}`,
                kind: 'appointment',
                sortMs: appointmentSortMs(a),
                appointment: a,
            });
        }
        for (const s of salesHistory) {
            if (!isActiveBeautySale(s)) continue;
            // Bug ARAM-history-prepaid: peşinat (`is_deposit=true`), parent_sale_id
            // dolu ve tamamlanmamış randevuya bağlı ana satışlar Geçmiş'ten elenir.
            // Aksi halde 30.000 "veresiye" + 20.000 "nakit" aynı randevuda çift satır
            // olarak görünür ve cari hareketler yanlış izlenim verir (KPI ile uyumlu).
            // Bug 28 follow-up: rezervasyon peşinatı Geçmiş listesinde **hiç
            // gösterilmez** — tamamlanmış randevuya bağlı olsa bile ana satış
            // zaten aynı tutarı içeriyor. KPI'ya katkı `isMainBeautySale`
            // tarafından zaten sağlanıyor.
            if (isReservationDepositSale(s)) continue;
            if (!isMainBeautySale(s, completedAppointmentIds, knownAppointmentIds)) continue;
            primaries.push({ key: `sale-${s.id}`, kind: 'sale', sortMs: saleSortMs(s), sale: s });
        }
        for (const p of customerPackages) {
            primaries.push({
                key: `pkg-${p.id}`,
                kind: 'package',
                sortMs: packageSortMs(p),
                purchase: p,
            });
        }
        primaries.sort((x, y) => y.sortMs - x.sortMs);

        /**
         * Hizmet ücreti satırları ayrı (filtre: Hizmet ücreti).
         * «Tümü» yalnızca birincil hareketleri gösterir — aksi halde 1 işlem = randevu+ücret+satış+ücret (4 satır).
         */
        const feeRows: UnifiedHistoryRow[] = [];
        for (const row of primaries) {
            if (row.kind === 'appointment') {
                const a = row.appointment;
                const aptNotes = String(a.notes ?? '').trim();
                feeRows.push({
                    key: `apt-${a.id}-fee`,
                    kind: 'service_fee',
                    sortMs: row.sortMs,
                    amount: Number(a.total_price ?? 0),
                    contextTitle: a.service_name ?? '—',
                    detailText: `${aptStatusLabel(String(a.status))} · ${a.specialist_name ?? '—'}`,
                    dateDisplay: appointmentWhenStr(a),
                    notesDisplay: aptNotes,
                });
            } else if (row.kind === 'sale') {
                const s = row.sale;
                const payDet = `${paymentMethodLabel(String(s.payment_method ?? ''))} · ${paymentStatusLabel(String(s.payment_status))}`;
                const whenStr = saleWhenStr(s.created_at);
                const saleNotes = String(s.notes ?? '').trim();
                const items = s.items?.length ? s.items : null;
                if (items) {
                    items.forEach((it, idx) => {
                        feeRows.push({
                            key: `sale-${s.id}-fee-${it.id ?? idx}`,
                            kind: 'service_fee',
                            sortMs: row.sortMs,
                            amount: Number(it.total ?? 0),
                            contextTitle: it.name || tm('bHistoryTypeSale'),
                            detailText: payDet,
                            dateDisplay: whenStr,
                            notesDisplay: saleNotes,
                        });
                    });
                } else {
                    feeRows.push({
                        key: `sale-${s.id}-fee`,
                        kind: 'service_fee',
                        sortMs: row.sortMs,
                        amount: Number(s.total ?? 0),
                        contextTitle: s.invoice_number ? `${s.invoice_number}` : tm('bHistoryTypeSale'),
                        detailText: payDet,
                        dateDisplay: whenStr,
                        notesDisplay: saleNotes,
                    });
                }
            } else {
                const p = row.purchase;
                const isExpired = p.expiry_date && new Date(p.expiry_date) < new Date();
                const st = isExpired
                    ? tm('bExpired')
                    : p.status === 'active'
                      ? tm('bStatusActive')
                      : tm('bConsumed');
                const pkgDet = `${tm('bExpiry')}: ${p.expiry_date ? new Date(p.expiry_date).toLocaleDateString(dateLocale) : '—'} · ${st}`;
                feeRows.push({
                    key: `pkg-${p.id}-fee`,
                    kind: 'service_fee',
                    sortMs: row.sortMs,
                    amount: Number(p.sale_price ?? 0),
                    contextTitle: p.package_name ?? tm('bPackage'),
                    detailText: pkgDet,
                    dateDisplay: p.purchase_date ? new Date(p.purchase_date).toLocaleDateString(dateLocale) : '-',
                    notesDisplay: '',
                });
            }
        }
        // Aynı gün + aynı hizmet adı + aynı tutar: randevu ücreti ile satış kalemi çiftini tek satıra indir
        const feeSeen = new Set<string>();
        const dedupedFees: UnifiedHistoryRow[] = [];
        const feeSorted = [...feeRows].sort((a, b) => {
            // Satış kaynaklı ücretler (key sale-*) önce kalsın
            const ap = a.key.startsWith('sale-') ? 0 : 1;
            const bp = b.key.startsWith('sale-') ? 0 : 1;
            if (ap !== bp) return ap - bp;
            return b.sortMs - a.sortMs;
        });
        for (const f of feeSorted) {
            if (f.kind !== 'service_fee') continue;
            const ymd = (() => {
                const dt = new Date(f.sortMs);
                if (Number.isNaN(dt.getTime())) return '';
                const y = dt.getFullYear();
                const m = String(dt.getMonth() + 1).padStart(2, '0');
                const d = String(dt.getDate()).padStart(2, '0');
                return `${y}-${m}-${d}`;
            })();
            const sig = `${ymd}|${Math.round(Number(f.amount) || 0)}|${beautyNormName(f.contextTitle)}`;
            if (feeSeen.has(sig)) continue;
            feeSeen.add(sig);
            dedupedFees.push(f);
        }
        return [...primaries, ...dedupedFees].sort((x, y) => y.sortMs - x.sortMs);
    }, [
        pastAppointments,
        salesHistory,
        customerPackages,
        completedAppointmentIds,
        knownAppointmentIds,
        tm,
        dateLocale,
        beautyTimeFormat,
        paymentMethodLabel,
        paymentStatusLabel,
        aptStatusLabel,
    ]);

    const filteredUnifiedHistory = useMemo(() => {
        if (historyKindFilter === 'all') {
            // Birincil hareketler: satış / randevu / paket (hizmet ücreti kopyaları hariç)
            return unifiedCustomerHistory.filter(r => r.kind !== 'service_fee');
        }
        return unifiedCustomerHistory.filter(r => {
            if (historyKindFilter === 'appointment') return r.kind === 'appointment';
            if (historyKindFilter === 'service_fee') return r.kind === 'service_fee';
            if (historyKindFilter === 'sale') return r.kind === 'sale';
            if (historyKindFilter === 'package') return r.kind === 'package';
            return true;
        });
    }, [unifiedCustomerHistory, historyKindFilter]);

    const formatCurrency = (n?: number) => formatMoneyAmount(n ?? 0, { minFrac: 0, maxFrac: 0 });

    const customersPending = !customersLoaded && customersCatalogLoading;
    const showLoader = !selected && (customersPending || !erpAccountsLoaded);
    const showMissing = !selected && !customersPending && erpAccountsLoaded;

    /**
     * Ana hizmet satışları — KPI ve bakiye hesabında deposit + parent_sale_id
     * hariç tutulur (ClinicDashboard ile aynı). Aynı zamanda tamamlanmamış
     * randevuya bağlı ana satışlar da hariç (henüz hizmet verilmedi → cariye
     * yazılmamalı; Bug 3/4/6 kök nedeni).
     */
    const mainSalesHistory = useMemo(
        () => activeSalesHistory.filter((s) => isMainBeautySale(s, completedAppointmentIds, knownAppointmentIds)),
        [activeSalesHistory, completedAppointmentIds, knownAppointmentIds],
    );

    /**
     * Bug 28 follow-up — Rezervasyon peşinatları. Yalnızca **henüz
     * tamamlanmamış** randevuya bağlı peşinatlar gösterilir. Tamamlanmış
     * randevuya bağlı peşinat artık `mainSalesHistory` üzerinden Toplam
     * Harcama / Alınan Tutar alanlarına yansır, depositLabel'da gösterilmez.
     */
    const depositSalesHistory = useMemo(
        () => activeSalesHistory.filter((s) => isOpenReservationDeposit(s, completedAppointmentIds)),
        [activeSalesHistory, completedAppointmentIds],
    );

    const historyDataSummary = useMemo(
        () => ({
            appointments: pastAppointments.length,
            sales: activeSalesHistory.length,
            packages: customerPackages.length,
            feedbacks: feedbacks.length,
        }),
        [pastAppointments.length, activeSalesHistory.length, customerPackages.length, feedbacks.length],
    );

    const suggestedHistoryCustomers = useMemo(() => {
        if (!selected) return [] as BeautyCustomer[];
        const rawName = String(selected.name ?? '').trim();
        if (!rawName) return [] as BeautyCustomer[];
        const tokens = rawName
            .split(/\s+/)
            .map(t => t.trim())
            .filter(Boolean);
        const lastToken = tokens.length ? tokens[tokens.length - 1] : '';
        if (lastToken.length < 3) return [] as BeautyCustomer[];
        const normalizedNeedle = lastToken.toLocaleLowerCase('tr');
        return mergedCustomers
            .filter(c => {
                if (!c?.id || c.id === selected.id) return false;
                if (Number(c.appointment_count ?? 0) <= 0) return false;
                const candidateName = String(c.name ?? '').trim().toLocaleLowerCase('tr');
                return candidateName.includes(normalizedNeedle);
            })
            .sort((a, b) => Number(b.appointment_count ?? 0) - Number(a.appointment_count ?? 0))
            .slice(0, 3);
    }, [selected, mergedCustomers]);

    /**
     * Özet KPI — muhasebe ayrımı (kümülatif, son satış değil):
     * - Toplam Harcama = belge/ciro (sale.total) toplamı
     * - Alınan tutar = nakit/kart/havale (beautySalePocketCollected) toplamı
     * - Veresiye (cari) = cariye yazılan kalan (beautySaleRemainingCari) toplamı
     * Bakiye (üstte) = açık cari ledger; satış kalanı ile aynı yönde (müşteri borcu +).
     *
     * Bug 3/4/6 kök neden: deposit + parent_sale_id ile bağlı fişler ana
     * hizmetin paid_amount'una zaten yansır; ayrıca sayılırsa çift olur.
     * Ayrıca henüz tamamlanmamış randevuya bağlı ana satışlar da hariç —
     * gerçek hizmet verilmediyse cari/total'a yansımamalı.
     */
    const profileStats = useMemo(() => {
        if (!selected) {
            return {
                totalSpent: 0,
                collectedAmount: 0,
                veresiyeCari: 0,
                rawDbBalance: 0,
                ledgerMismatch: false,
                depositTotal: 0,
                depositCount: 0,
                kalanToplam: 0,
                appointmentCount: 0,
                appointmentCountDetail: '',
                lastVisitLabel: '-',
                activeSaleCount: 0,
                lastSaleCollected: 0,
                lastSaleRemaining: 0,
            };
        }
        const mainSales = mainSalesHistory;
        const depositSales = depositSalesHistory;
        const sumDocument = mainSales.reduce((acc, s) => acc + Math.max(0, Number(s.total) || 0), 0);
        const collectedAmount = mainSales.reduce((acc, s) => acc + beautySalePocketCollected(s), 0);
        const veresiyeCari = mainSales.reduce((acc, s) => acc + beautySaleRemainingCari(s), 0);
        // 09.10.2026 — Rezervasyon peşinatı (henüz hizmet verilmemiş avanslar)
        // totalSpent hesabına katılmadığı için müşteri profilinde "Toplam Harcama"
        // yalnızca ana hizmet satış tutarını gösteriyordu. Peşinat da müşterinin
        // o hizmete yaptığı bir HARCAMA olduğundan, toplam harcamaya dahil
        // edilmelidir. Kullanıcı isteği: "Toplam Harcama = Alınan Tutar +
        // Rezervasyon Peşinat" — peşinat ayrı bir sales fişi olarak yazılmadığı
        // (skipInvoice modu) için `depositTotal`'ı doğrudan ekliyoruz.
        // depositTotal hesabı return bloğunda zaten depositSales + openAdvanceTotal
        // toplamı olarak hesaplanıyor; burada tekrar hesaplamamak için satır 1050
        // sonrasına taşınmış halini kullanıyoruz.
        //
        // Kök neden takip (09.10.2026 — "iptal edince karıştı"): randevu
        // tamamlandıktan sonra `mergeReservationDepositIntoMainSaleForAppointment`
        // başarısız olursa deposit fişi `mainSales`'e `is_deposit=true` ile
        // girebilir. Aynı tutar `cari_avans.status='open'` olarak da
        // `getOpenAdvances` dönerse "Rezervasyon Peşinatı" kartında çift
        // sayım olur. Bu yüzden `openAdvanceTotal/Count`, `mainSales`'e
        // deposit olarak giren toplam kadar düşürülür.
        const depositInMainSales = mainSales.reduce(
            (acc, s) => {
                const saleAny = s as BeautySale & {
                    is_deposit?: boolean | null;
                    notes?: string;
                };
                const isDeposit = saleAny.is_deposit === true ||
                    beautyService.parseDepositFlagFromNotes(saleAny.notes);
                if (!isDeposit) return acc;
                const amt = Math.max(0, Number(s.total) || 0);
                return { total: acc.total + amt, count: acc.count + 1 };
            },
            { total: 0, count: 0 },
        );
        const adjustedOpenAdvanceTotal = Math.max(
            0,
            openAdvanceTotal - depositInMainSales.total,
        );
        const adjustedOpenAdvanceCount = Math.max(
            0,
            openAdvanceCount - depositInMainSales.count,
        );
        // 16.10.2026 — `applied` avanslar da Rezervasyon Peşinatı'na
        // dahil. Randevu tamamlandığında avans `applied` statüsüne
        // geçer ama müşterinin fiilen ödediği avans hâlâ aynı. Çift
        // sayım koruması: applied avans zaten ana satış fişine
        // bağlandıysa (is_deposit=false), tekrar sayılmamalı; bu
        // durumda ana satışın kendisi `sumDocument`'a yansır.
        // merge başarısız + applied avans senaryosu: depositInMainSales
        // boş → applied avans dahil edilir.
        const appliedNotInMainSales = Math.max(0, appliedAdvanceTotal);
        const depositForTotal =
            depositSales.reduce(
                (acc, s) => acc + Math.max(0, Number(s.total) || 0),
                0,
            ) + adjustedOpenAdvanceTotal + appliedNotInMainSales;
        /** Belge tutarı + peşinat; ana hizmet satışı yoksa kart total_spent, o da yoksa tamamlanmış randevu fiyatları */
        let totalSpent =
            mainSales.length > 0 ? sumDocument + depositForTotal : Number(selected.total_spent ?? 0);
        const completedAppointments = visibleAppointments.filter(isCompletedBeautyAppointment);
        if (!(totalSpent > 0) && mainSales.length === 0) {
            const fromApts = completedAppointments.reduce(
                (acc, a) => acc + Math.max(0, Number(a.total_price) || 0),
                0,
            );
            if (fromApts > 0) totalSpent = fromApts;
        }

        /** Fiş bazında: randevuya bağlı aktif ana hizmet satış fişi adedi (yoksa tamamlanan randevu). */
        const linkedAptIds = collectAppointmentIdsLinkedToSales(mainSales, visibleAppointments);
        const receiptSaleKeys = new Set<string>();
        for (const s of mainSales) {
            const saleKey = String(s.id || `${s.created_at}-${s.total}`);
            const fromLink = String(s.linked_appointment_id ?? '').trim();
            const fromNotes = beautyService.parseRexAppointmentIdFromNotes(s.notes);
            const notes = String(s.notes ?? '');
            const noteHit = /rex_appt[:\s]+[0-9a-fA-F-]{36}/i.test(notes);
            if (fromLink || fromNotes || noteHit) {
                receiptSaleKeys.add(saleKey);
                continue;
            }
            const saleYmd = beautyToYmd(s.created_at);
            const saleTotal = Math.round(Number(s.total) || 0);
            if (!saleYmd || !(saleTotal > 0) || linkedAptIds.size === 0) continue;
            const matched = visibleAppointments.some((a) => {
                const aptId = String(a.id ?? '').trim().toLowerCase();
                if (!aptId || !linkedAptIds.has(aptId)) return false;
                return (
                    beautyToYmd(a.appointment_date ?? a.date) === saleYmd &&
                    Math.round(Number(a.total_price) || 0) === saleTotal
                );
            });
            if (matched) receiptSaleKeys.add(saleKey);
        }
        let receiptBasedCount = receiptSaleKeys.size;
        if (receiptBasedCount === 0 && linkedAptIds.size > 0) {
            receiptBasedCount = linkedAptIds.size;
        }
        if (receiptBasedCount === 0) {
            receiptBasedCount =
                completedAppointments.length > 0
                    ? completedAppointments.length
                    : Number(selected.appointment_count ?? 0);
        }

        /** Son ziyaret = en son tamamlanan randevu tarihi */
        let bestCompletedYmd: string | undefined;
        for (const a of completedAppointments) {
            const y = beautyToYmd(a.appointment_date ?? a.date);
            if (!y) continue;
            if (!bestCompletedYmd || y > bestCompletedYmd) bestCompletedYmd = y;
        }
        const lastVisitLabel = bestCompletedYmd
            ? new Date(bestCompletedYmd).toLocaleDateString(dateLocale)
            : '-';

        const appointmentCountDetail = tm('bAppointmentCountFicheDetail').replace(
            '{completed}',
            String(completedAppointments.length),
        );

        const lastSale = mainSales[0];
        const lastSaleCollected = lastSale ? beautySalePocketCollected(lastSale) : 0;
        const lastSaleRemaining = lastSale ? beautySaleRemainingCari(lastSale) : 0;
        return {
            totalSpent,
            collectedAmount,
            veresiyeCari,
            /**
             * 12.10.2026 — NIHAT bug'ı: tamamlanan randevuda Kalan = 0 olmalı
             * (hizmet verildi, borç yok). `computeKalan` helper'ı status-aware
             * (completed/cancelled/no_show/void → 0; aksi max(0, total -
             * deposit - remainder_paid)). Kullanıcının "80.000 çift sayım"
             * raporunun kök nedenlerinden biri: status-aware olmayan eski
             * hesap tamamlanan randevuda 30.000 gösteriyordu → Toplam Harcama
             * 50.000 + Kalan 30.000 = 80.000.
             */
            kalanToplam: visibleAppointments.reduce(
                (acc, a) => acc + computeKalan({
                    total_price: a.total_price,
                    deposit_amount: a.deposit_amount,
                    remainder_paid_amount: a.remainder_paid_amount,
                    status: a.status,
                }),
                0,
            ),
            // 10.10.2026 — Müşteri Detay bakiyesi `selected.balance` üzerinden
            // gider. Açılışta tüm firma `fetchCurrentAccounts` (50k) yok;
            // yalnız açılan müşteri için cari liste overlay'i ile aynı defter
            // sayısı (`resolveBeautyCustomerDetailLedgerBalance`) yazılır.
            // Tek müşteri sorgusu başarısızsa kart snapshot (`customers.balance`).
            // `customers.balance` henüz hizmet verilmemiş rezervasyon avansını
            // içermez; `effectiveBalance = balance + pendingDeposit` korunur.
            effectiveBalance: customerEffectiveBalance({
                balance: (selected as { balance?: number | string | null } | null)?.balance,
                pendingDeposit: depositForTotal,
            }),
            // 09.10.2026 — arz senaryosu kök neden: ham `customers.balance`
            // snapshot'ı iptal sonrası güncellenmediğinde ledger 0 iken
            // eski değer hâlâ durur. Bu sapmayı UI'da açıkça göster →
            // orphan onarım tetiklensin. Negatif bakiye = müşteri bizden
            // alacaklı; pozitif = müşteri bize borçlu.
            rawDbBalance: (() => {
                const raw = Number((selected as { balance?: number | string | null } | null)?.balance ?? 0);
                if (!Number.isFinite(raw) || Math.abs(raw) < 0.009) return 0;
                return Math.round(raw * 100) / 100;
            })(),
            // veresiyeCari (ledger) ile rawDbBalance (snapshot) farkı.
            // Eşik 1 IQD: küçük yuvarlama farklarını "mutabık" say.
            ledgerMismatch: (() => {
                const rawBal = Number(
                    (selected as { balance?: number | string | null } | null)?.balance ?? 0,
                );
                if (!Number.isFinite(rawBal)) return false;
                return Math.abs(veresiyeCari - rawBal) > 1;
            })(),
            // Bug 28 — Rezervasyon peşinat tutarı (henüz hizmet verilmemiş avanslar).
            // Bug 28 follow-up: skipInvoice modunda `sales.is_deposit=true`
            // fiş YAZILMAZ (avans doğrudan `cari_avans` tablosuna yazılır);
            // `depositSales` bu yüzden 0 döner. Müşteri Detay ekranındaki
            // "Rezervasyon Peşinatı" tutarı + `cari_avans.status='open'`
            // toplamı olarak genişletildi. setOpenAdvanceTotal üst useEffect'te
            // `getOpenAdvances` ile doldurulur.
            //
            // 09.10.2026 takip — çift sayım koruması: `mainSales`'e deposit
            // olarak giren tutar `openAdvanceTotal/Count`'tan düşülür (merge
            // başarısız + cari_avans güncellenmemiş senaryosu).
            //
            // 16.10.2026 takip — `applied` avanslar da dahil. Randevu
            // tamamlanınca avans `applied` statüsüne geçer; müşterinin
            // fiilen ödediği avans hâlâ aynı tutar. Çift sayım
            // koruması: ana satış fişine bağlanmış (merge başarılı) ise
            // `sumDocument` zaten o tutarı içerir; bu yüzden applied
            // avans `sumDocument` Hariç, yalnız `appliedNotInMainSales`
            // katkısı olarak eklenir (depositInMainSales.total=0
            // senaryosu).
            depositTotal:
                depositSales.reduce(
                    (acc, s) => acc + Math.max(0, Number(s.total) || 0),
                    0,
                ) + adjustedOpenAdvanceTotal + appliedNotInMainSales,
            depositCount:
                depositSales.length +
                adjustedOpenAdvanceCount +
                (appliedNotInMainSales > 0 ? appliedAdvanceCount : 0),
            appointmentCount: receiptBasedCount,
            appointmentCountDetail,
            lastVisitLabel,
            activeSaleCount: mainSales.length,
            lastSaleCollected,
            lastSaleRemaining,
        };
    }, [selected, mainSalesHistory, depositSalesHistory, visibleAppointments, openAdvanceTotal, openAdvanceCount, appliedAdvanceTotal, appliedAdvanceCount, dateLocale, tm]);

    const historyColumns: ColumnsType<UnifiedHistoryRow> = useMemo(
        () => [
            {
                title: tm('bHistoryColDate'),
                key: 'when',
                width: 200,
                render: (_, row) => {
                    if (row.kind === 'service_fee') return row.dateDisplay;
                    if (row.kind === 'appointment') {
                        const a = row.appointment;
                        return formatDateTime(a.appointment_date ?? a.date, a.appointment_time ?? a.time);
                    }
                    if (row.kind === 'sale') return formatIsoDateTime(row.sale.created_at);
                    return formatDate(row.purchase.purchase_date);
                },
            },
            {
                title: tm('bHistoryColType'),
                key: 'typ',
                width: 120,
                render: (_, row) => {
                    if (row.kind === 'service_fee') {
                        return <Tag color="gold">{tm('bHistoryTypeServiceFee')}</Tag>;
                    }
                    const label =
                        row.kind === 'appointment'
                            ? tm('bHistoryTypeAppointment')
                            : row.kind === 'sale'
                              ? tm('bHistoryTypeSale')
                              : tm('bHistoryTypePackage');
                    const color =
                        row.kind === 'appointment' ? 'purple' : row.kind === 'sale' ? 'blue' : 'geekblue';
                    return <Tag color={color}>{label}</Tag>;
                },
            },
            {
                title: tm('bHistoryColDescription'),
                key: 'desc',
                ellipsis: true,
                render: (_, row) => {
                    if (row.kind === 'service_fee') {
                        return row.contextTitle;
                    }
                    if (row.kind === 'appointment') {
                        return row.appointment.service_name ?? '—';
                    }
                    if (row.kind === 'sale') {
                        const s = row.sale;
                        const itemNames = (s.items ?? [])
                            .map((it) => String(it?.name ?? '').trim())
                            .filter(Boolean);
                        // Bug 5: items[] içindeki tüm hizmet adlarını invoice_number
                        // ile birlikte göster — aksi halde kullanıcı tek bir fişte
                        // yalnızca ilk kalemi görüyor (HAND JELISH + HIGH LIGHT gibi).
                        if (itemNames.length > 0) {
                            return (
                                <span>
                                    {s.invoice_number ? <span className="font-medium">{String(s.invoice_number)}</span> : null}
                                    {s.invoice_number ? ' · ' : ''}
                                    {itemNames.join(' · ')}
                                </span>
                            );
                        }
                        return s.invoice_number ? String(s.invoice_number) : '—';
                    }
                    const p = row.purchase;
                    return `${p.package_name ?? tm('bPackage')} · ${p.used_sessions}/${p.total_sessions} ${tm('bSessions')}`;
                },
            },
            {
                title: tm('bHistoryColNotes'),
                key: 'notes',
                width: 220,
                ellipsis: true,
                render: (_, row) => {
                    const raw =
                        row.kind === 'appointment'
                            ? String(row.appointment.notes ?? '').trim()
                            : row.kind === 'sale'
                              ? String(row.sale.notes ?? '').trim()
                              : row.kind === 'service_fee'
                                ? row.notesDisplay.trim()
                                : '';
                    if (!raw) return '—';
                    return (
                        <Typography.Paragraph
                            className="!mb-0 whitespace-pre-wrap text-xs"
                            style={{ maxWidth: 220 }}
                            ellipsis={{ rows: 2, expandable: true, symbol: '…' }}
                        >
                            {raw}
                        </Typography.Paragraph>
                    );
                },
            },
            {
                title: tm('bHistoryColPrice'),
                key: 'price',
                width: 120,
                align: 'right' as const,
                render: (_, row) => {
                    if (row.kind === 'service_fee') {
                        return <Typography.Text strong>{formatCurrency(row.amount)}</Typography.Text>;
                    }
                    if (row.kind === 'appointment') {
                        return formatCurrency(row.appointment.total_price);
                    }
                    if (row.kind === 'sale') {
                        return <Typography.Text strong>{formatCurrency(row.sale.total)}</Typography.Text>;
                    }
                    return formatCurrency(row.purchase.sale_price);
                },
            },
            {
                title: tm('bHistoryColDetails'),
                key: 'det',
                ellipsis: true,
                render: (_, row) => {
                    if (row.kind === 'service_fee') return row.detailText;
                    if (row.kind === 'appointment') {
                        const a = row.appointment;
                        return `${aptStatusLabel(String(a.status))} · ${a.specialist_name ?? '—'}`;
                    }
                    if (row.kind === 'sale') {
                        const s = row.sale;
                        return `${paymentMethodLabel(String(s.payment_method ?? ''))} · ${paymentStatusLabel(String(s.payment_status))}`;
                    }
                    const p = row.purchase;
                    const isExpired = p.expiry_date && new Date(p.expiry_date) < new Date();
                    const st = isExpired
                        ? tm('bExpired')
                        : p.status === 'active'
                          ? tm('bStatusActive')
                          : tm('bConsumed');
                    return `${tm('bExpiry')}: ${p.expiry_date ? formatDate(p.expiry_date) : '—'} · ${st}`;
                },
            },
        ],
        [tm, formatDate, formatDateTime, formatIsoDateTime, formatCurrency, paymentMethodLabel, paymentStatusLabel, aptStatusLabel],
    );

    const serviceFeeQuickColumns: ColumnsType<UnifiedHistoryRow> = useMemo(
        () => [
            {
                title: tm('bHistoryColDate'),
                key: 'when',
                width: 180,
                render: (_, row) => {
                    if (row.kind === 'service_fee') return row.dateDisplay;
                    if (row.kind === 'appointment') {
                        const a = row.appointment;
                        return formatDateTime(a.appointment_date ?? a.date, a.appointment_time ?? a.time);
                    }
                    if (row.kind === 'sale') return formatIsoDateTime(row.sale.created_at);
                    return formatDate(row.purchase.purchase_date);
                },
            },
            {
                title: tm('bHistoryColDescription'),
                key: 'desc',
                ellipsis: true,
                render: (_, row) => {
                    if (row.kind === 'service_fee') return row.contextTitle;
                    if (row.kind === 'appointment') return row.appointment.service_name ?? '—';
                    if (row.kind === 'sale') return row.sale.invoice_number ? String(row.sale.invoice_number) : '—';
                    return row.purchase.package_name ?? tm('bPackage');
                },
            },
            {
                title: tm('bHistoryColPrice'),
                key: 'price',
                width: 120,
                align: 'right' as const,
                render: (_, row) => {
                    if (row.kind === 'service_fee') {
                        return <Typography.Text strong>{formatCurrency(row.amount)}</Typography.Text>;
                    }
                    if (row.kind === 'appointment') return formatCurrency(row.appointment.total_price);
                    if (row.kind === 'sale') return <Typography.Text strong>{formatCurrency(row.sale.total)}</Typography.Text>;
                    return formatCurrency(row.purchase.sale_price);
                },
            },
        ],
        [tm, formatDate, formatDateTime, formatIsoDateTime, formatCurrency],
    );

    const leadColumns: ColumnsType<BeautyLead> = useMemo(
        () => [
            { title: tm('bCustomerHeader'), dataIndex: 'name', key: 'n' },
            {
                title: tm('bLeadSource'),
                key: 'src',
                render: (_, r) => String(r.source),
            },
            {
                title: tm('bStatus'),
                key: 'st',
                render: (_, r) => String(r.status),
            },
            {
                title: tm('bDate'),
                key: 'd',
                render: (_, r) => formatDate(r.first_contact_date),
            },
        ],
        [tm, formatDate],
    );

    const paymentColumns: ColumnsType<BeautySale> = useMemo(
        () => [
            {
                title: tm('price'),
                key: 'tot',
                width: 120,
                align: 'right' as const,
                render: (_, r) => <Typography.Text strong>{formatCurrency(r.total)}</Typography.Text>,
            },
            {
                title: tm('bCollectedAmount'),
                key: 'paid',
                width: 120,
                align: 'right' as const,
                render: (_, r) => formatCurrency(beautySalePocketCollected(r)),
            },
            {
                title: tm('bVeresiyeCari'),
                key: 'cari',
                width: 120,
                align: 'right' as const,
                render: (_, r) => {
                    const rem = beautySaleRemainingCari(r);
                    if (rem <= 1e-9) return '—';
                    return (
                        <Typography.Text type="warning" strong>
                            {formatCurrency(rem)}
                        </Typography.Text>
                    );
                },
            },
            {
                title: tm('bPaymentMethod'),
                dataIndex: 'payment_method',
                width: 120,
                render: (v: string) => paymentMethodLabel(String(v ?? '')),
            },
            {
                title: tm('bStaffView'),
                key: 'staff',
                width: 140,
                ellipsis: true,
                render: (_, r) => {
                    const fromItems = (r.items ?? [])
                        .map((it) => {
                            const sid = String(it.staff_id ?? '').trim();
                            if (!sid) return '';
                            const sp = specialists.find((s) => String(s.id) === sid);
                            return sp?.name ?? '';
                        })
                        .filter(Boolean);
                    const uniq = [...new Set(fromItems)];
                    if (uniq.length) return uniq.join(', ');
                    return r.linked_staff_name ?? '—';
                },
            },
            {
                title: tm('bReceiptTreatmentShots'),
                key: 'shots',
                width: 100,
                render: (_, r) => r.linked_treatment_shots?.trim() || '—',
            },
            {
                title: tm('bReceiptTreatmentDegree'),
                key: 'degree',
                width: 100,
                render: (_, r) => r.linked_treatment_degree?.trim() || '—',
            },
            {
                title: tm('bDate'),
                key: 'c',
                width: 120,
                render: (_, r) => formatDate(r.created_at),
            },
            {
                title: tm('status'),
                key: 'ps',
                width: 100,
                render: (_, r) => {
                    const collected = beautySalePocketCollected(r);
                    const rem = beautySaleRemainingCari(r);
                    const st = String(r.payment_status || 'paid').toLowerCase();
                    let label = paymentStatusLabel(String(r.payment_status));
                    let color: string = st === 'paid' ? 'success' : 'warning';
                    if (st !== 'cancelled' && st !== 'canceled' && st !== 'void') {
                        if (rem > 1e-9 && collected > 1e-9) {
                            label = tm('bPaymentStatusPartial');
                            color = 'warning';
                        } else if (rem > 1e-9 && collected <= 1e-9) {
                            label = tm('bVeresiyeCari');
                            color = 'orange';
                        } else if (rem <= 1e-9 && collected > 1e-9) {
                            label = tm('bPaymentStatusPaid');
                            color = 'success';
                        }
                    }
                    return <Tag color={color}>{label}</Tag>;
                },
            },
            {
                title: tm('bSaleInvoice'),
                dataIndex: 'invoice_number',
                ellipsis: true,
            },
        ],
        [tm, formatDate, formatCurrency, paymentMethodLabel, paymentStatusLabel, specialists],
    );

    const pkgColumns: ColumnsType<BeautyPackagePurchase> = useMemo(
        () => [
            {
                title: tm('bPackage'),
                key: 'nm',
                render: (_, pp) => pp.package_name ?? tm('bPackage'),
            },
            {
                title: tm('bSessions'),
                key: 'sess',
                width: 120,
                render: (_, pp) => `${pp.used_sessions}/${pp.total_sessions}`,
            },
            {
                title: tm('bExpiry'),
                key: 'ex',
                width: 120,
                render: (_, pp) => (pp.expiry_date ? formatDate(pp.expiry_date) : '—'),
            },
            {
                title: tm('status'),
                key: 'st',
                width: 110,
                render: (_, pp) => {
                    const isExpired = pp.expiry_date && new Date(pp.expiry_date) < new Date();
                    return (
                        <Tag color={isExpired ? 'error' : pp.status === 'active' ? 'success' : 'default'}>
                            {isExpired ? tm('bExpired') : pp.status === 'active' ? tm('bStatusActive') : tm('bConsumed')}
                        </Tag>
                    );
                },
            },
            {
                title: '',
                key: 'prog',
                width: 160,
                render: (_, pp) => {
                    const usedPct = pp.total_sessions > 0 ? (pp.used_sessions / pp.total_sessions) * 100 : 0;
                    return <Progress percent={Math.min(usedPct, 100)} size="small" showInfo={false} />;
                },
            },
        ],
        [tm, formatDate],
    );

    const tabItems = selected
        ? [
              {
                  key: 'overview',
                  label: (
                      <span>
                          <CalendarOutlined /> {tm('bTabOverview')}
                      </span>
                  ),
                  children: (
                      <Space direction="vertical" size={16} className="w-full">
                          {selected.last_service_name && (
                              <Card size="small" bordered className="!shadow-none" title={tm('bLastService')}>
                                  <Space>
                                      <CalendarOutlined className="text-[#722ed1]" />
                                      <div>
                                          <Typography.Text strong>{selected.last_service_name}</Typography.Text>
                                          <div>
                                              <Typography.Text type="secondary" className="text-xs">
                                                  {formatDate(selected.last_appointment_date)}
                                              </Typography.Text>
                                          </div>
                                      </div>
                                  </Space>
                              </Card>
                          )}
                          <Card
                              bordered
                              className="!shadow-none"
                              title={
                                  <Space>
                                      <span>{tm('bPackages')}</span>
                                      {customerPackages.length > 0 ? (
                                          <Tag color="purple">{customerPackages.length}</Tag>
                                      ) : null}
                                  </Space>
                              }
                              extra={
                                  <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setShowPkgModal(true)}>
                                      {tm('bSellPackage')}
                                  </Button>
                              }
                          >
                              <Table<BeautyPackagePurchase>
                                  size="small"
                                  bordered
                                  rowKey="id"
                                  loading={pkgLoading}
                                  columns={pkgColumns}
                                  dataSource={customerPackages}
                                  scroll={{ x: 'max-content' }}
                                  pagination={false}
                                  locale={{ emptyText: tm('bNoPackagesForCustomer') }}
                              />
                          </Card>
                      </Space>
                  ),
              },
              {
                  key: 'appointments',
                  label: (
                      <span>
                          <HistoryOutlined /> {tm('bTabCustomerHistory')}
                      </span>
                  ),
                  children: (
                      <Card bordered className="!shadow-none" styles={{ body: { padding: 0 } }}>
                          {!histLoading && filteredUnifiedHistory.length === 0 ? (
                              <Alert
                                  type="info"
                                  showIcon
                                  className="m-3"
                                  message={tm('bHistoryNoDataHintTitle')}
                                  description={
                                      <Space direction="vertical" size={6}>
                                          <Typography.Text type="secondary">
                                              {tm('bHistoryNoDataHintDescription')
                                                  .replace('{appointments}', String(historyDataSummary.appointments))
                                                  .replace('{sales}', String(historyDataSummary.sales))
                                                  .replace('{packages}', String(historyDataSummary.packages))
                                                  .replace('{feedbacks}', String(historyDataSummary.feedbacks))}
                                          </Typography.Text>
                                          {suggestedHistoryCustomers.length > 0 ? (
                                              <Typography.Text type="secondary">
                                                  {`${tm('bHistoryNoDataHintPossibleCards')}: ${suggestedHistoryCustomers
                                                      .map(c => `${c.name} (${c.code ?? '-'})`)
                                                      .join(', ')}`}
                                              </Typography.Text>
                                          ) : null}
                                          <Button type="link" className="!h-auto !p-0" onClick={onBack}>
                                              {tm('bBackToCustomerList')}
                                          </Button>
                                      </Space>
                                  }
                              />
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2 border-b border-[#f0f0f0] px-3 py-2">
                              <Segmented
                                  size="small"
                                  value={historyKindFilter}
                                  onChange={val =>
                                      setHistoryKindFilter(val as 'all' | 'appointment' | 'service_fee' | 'sale' | 'package')
                                  }
                                  options={[
                                      { label: tm('bHistoryFilterAll'), value: 'all' },
                                      { label: tm('bHistoryFilterAppointment'), value: 'appointment' },
                                      { label: tm('bHistoryFilterServiceFee'), value: 'service_fee' },
                                      { label: tm('bHistoryFilterSale'), value: 'sale' },
                                      { label: tm('bHistoryFilterPackage'), value: 'package' },
                                  ]}
                              />
                          </div>
                          <Table<UnifiedHistoryRow>
                              size="middle"
                              bordered
                              rowKey="key"
                              loading={histLoading || pkgLoading}
                              columns={historyKindFilter === 'service_fee' ? serviceFeeQuickColumns : historyColumns}
                              dataSource={filteredUnifiedHistory}
                              scroll={{ x: 'max-content' }}
                              pagination={{ pageSize: 10, showSizeChanger: true }}
                              locale={{ emptyText: tm('bEmptyHistorySection') }}
                          />
                      </Card>
                  ),
              },
              {
                  key: 'crm',
                  label: (
                      <span>
                          <SolutionOutlined /> {tm('bTabCRMLeads')}
                      </span>
                  ),
                  children: (
                      <Card bordered className="!shadow-none" styles={{ body: { padding: 0 } }}>
                          <Table<BeautyLead>
                              size="middle"
                              bordered
                              rowKey="id"
                              loading={histLoading}
                              columns={leadColumns}
                              dataSource={leadRecords}
                              scroll={{ x: 'max-content' }}
                              pagination={{ pageSize: 10, showSizeChanger: true }}
                              locale={{ emptyText: tm('bEmptyHistorySection') }}
                          />
                      </Card>
                  ),
              },
              {
                  key: 'feedback',
                  label: (
                      <span>
                          <CommentOutlined /> {tm('bTabFeedbacks')}
                      </span>
                  ),
                  children: (
                      <Card
                          bordered
                          className="!shadow-none"
                          extra={
                              <Button
                                  type="primary"
                                  size="small"
                                  icon={<FormOutlined />}
                                  onClick={() => setSurveyModalOpen(true)}
                              >
                                  {tm('bSurveyApplyFromProfile')}
                              </Button>
                          }
                      >
                          {histLoading ? (
                              <Typography.Text type="secondary">{tm('bLoading')}</Typography.Text>
                          ) : feedbacks.length === 0 ? (
                              <Typography.Text type="secondary">{tm('bEmptyHistorySection')}</Typography.Text>
                          ) : (
                              <Space direction="vertical" size="middle" className="w-full">
                                  {feedbacks.map(fb => (
                                      <Card key={fb.id} size="small" bordered className="!shadow-none bg-[#fafafa]">
                                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                              <Typography.Text strong>
                                                  {fb.survey_answers && fb.survey_answers.length > 0
                                                      ? tm('bSurveyFeedbackRecorded')
                                                      : `★ ${fb.overall_rating}/5 · ${tm('bFeedbackService')} ${fb.service_rating}`}
                                              </Typography.Text>
                                              <Typography.Text type="secondary" className="text-xs">
                                                  {formatDate(fb.created_at)}
                                              </Typography.Text>
                                          </div>
                                          {fb.survey_answers && fb.survey_answers.length > 0 ? (
                                              <Space direction="vertical" size="small" className="w-full">
                                                  {fb.survey_answers.map((a, i) => (
                                                      <div key={i} className="border-l-2 border-[#d3adf7] pl-2 text-sm">
                                                          <div className="font-medium">{a.label_snapshot ?? a.question_id}</div>
                                                          {a.rating != null && <div className="text-[#595959]">★ {a.rating}</div>}
                                                          {a.text != null && a.text !== '' && (
                                                              <div className="whitespace-pre-wrap text-[#595959]">{a.text}</div>
                                                          )}
                                                          {a.yes_no != null && (
                                                              <div className="text-[#595959]">
                                                                  {a.yes_no ? tm('bSurveyYes') : tm('bSurveyNo')}
                                                              </div>
                                                          )}
                                                      </div>
                                                  ))}
                                              </Space>
                                          ) : (
                                              <Typography.Text type="secondary" className="text-sm">
                                                  {tm('bFeedbackService')} {fb.service_rating} · {tm('bSpecialist')} {fb.staff_rating} ·{' '}
                                                  {tm('bFeedbackGeneral')} {fb.overall_rating}
                                              </Typography.Text>
                                          )}
                                          {fb.comment && (
                                              <Typography.Paragraph className="mb-0 mt-2 border-t border-[#f0f0f0] pt-2 text-sm">
                                                  {fb.comment}
                                              </Typography.Paragraph>
                                          )}
                                      </Card>
                                  ))}
                              </Space>
                          )}
                      </Card>
                  ),
              },
              {
                  key: 'payments',
                  label: (
                      <span>
                          <HistoryOutlined /> {tm('bTabPaymentHistory')}
                      </span>
                  ),
                  children: (
                      <Card bordered className="!shadow-none" styles={{ body: { padding: 0 } }}>
                          {!histLoading && activeSalesHistory.length > 0 ? (
                              <div className="flex flex-wrap gap-4 border-b border-[#f0f0f0] px-3 py-2 text-sm">
                                  <Typography.Text type="secondary">
                                      {tm('bTotalSpent')}:{' '}
                                      <Typography.Text strong>{formatCurrency(profileStats.totalSpent)}</Typography.Text>
                                  </Typography.Text>
                                  <Typography.Text type="secondary">
                                      {tm('bCollectedAmountAll')}:{' '}
                                      <Typography.Text strong className="!text-green-700">
                                          {formatCurrency(profileStats.collectedAmount)}
                                      </Typography.Text>
                                  </Typography.Text>
                                  <Typography.Text type="secondary">
                                      {tm('bVeresiyeCariAll')}:{' '}
                                      <Typography.Text strong className="!text-orange-600">
                                          {formatCurrency(profileStats.veresiyeCari)}
                                      </Typography.Text>
                                  </Typography.Text>
                                  {/* Bug 28 — Rezervasyon peşinatı (henüz hizmet verilmemiş avanslar) */}
                                  {profileStats.depositCount > 0 && (
                                      <Typography.Text type="secondary">
                                          {tm('bReservationDepositLabel')}:{' '}
                                          <Typography.Text strong className="!text-cyan-700">
                                              {formatCurrency(profileStats.depositTotal)}
                                          </Typography.Text>
                                          <span className="text-xs text-slate-500 ml-1">
                                              ({profileStats.depositCount} {tm('bDepositCountShort')})
                                          </span>
                                      </Typography.Text>
                                  )}
                              </div>
                          ) : null}
                          <Table<BeautySale>
                              size="middle"
                              bordered
                              rowKey="id"
                              loading={histLoading}
                              columns={paymentColumns}
                              dataSource={activeSalesHistory}
                              scroll={{ x: 'max-content' }}
                              pagination={{ pageSize: 10, showSizeChanger: true }}
                              expandable={{
                                  expandedRowRender: sale =>
                                      sale.items && sale.items.length > 0 ? (
                                          <Table
                                              size="small"
                                              bordered
                                              pagination={false}
                                              rowKey={(item, idx) => String(item.id ?? idx)}
                                              dataSource={sale.items}
                                              scroll={{ x: 'max-content' }}
                                              columns={[
                                                  {
                                                      title: tm('bHistoryColDescription'),
                                                      key: 'name',
                                                      render: (_, item) => item.name || '—',
                                                  },
                                                  {
                                                      title: tm('quantity'),
                                                      key: 'qty',
                                                      width: 100,
                                                      align: 'right' as const,
                                                      render: (_, item) => Number(item.quantity ?? 0),
                                                  },
                                                  {
                                                      title: tm('price'),
                                                      key: 'unit',
                                                      width: 130,
                                                      align: 'right' as const,
                                                      render: (_, item) => formatCurrency(Number(item.unit_price ?? 0)),
                                                  },
                                                  {
                                                      title: tm('bHistoryColPrice'),
                                                      key: 'tot',
                                                      width: 130,
                                                      align: 'right' as const,
                                                      render: (_, item) => (
                                                          <Typography.Text strong>
                                                              {formatCurrency(Number(item.total ?? 0))}
                                                          </Typography.Text>
                                                      ),
                                                  },
                                              ]}
                                          />
                                      ) : null,
                                  rowExpandable: sale => !!(sale.items && sale.items.length),
                              }}
                              locale={{ emptyText: tm('bEmptyHistorySection') }}
                          />
                      </Card>
                  ),
              },
              {
                  key: 'health',
                  label: (
                      <span>
                          <HeartOutlined /> {tm('bHealthTab')}
                      </span>
                  ),
                  children: (
                      <Card bordered className="!shadow-none">
                          {healthForm.warnings_banner && (
                              <Alert type="warning" showIcon className="mb-4" message={healthForm.warnings_banner} />
                          )}
                          <Space direction="vertical" size="middle" className="w-full">
                              <div>
                                  <Typography.Text type="secondary" className="mb-1 block text-xs">
                                      {tm('bHealthAllergies')}
                                  </Typography.Text>
                                  <Input.TextArea
                                      rows={2}
                                      value={healthForm.allergies ?? ''}
                                      onChange={e => setHealthForm(f => ({ ...f, allergies: e.target.value }))}
                                  />
                              </div>
                              <div>
                                  <Typography.Text type="secondary" className="mb-1 block text-xs">
                                      {tm('bHealthMedications')}
                                  </Typography.Text>
                                  <Input.TextArea
                                      rows={2}
                                      value={healthForm.medications ?? ''}
                                      onChange={e => setHealthForm(f => ({ ...f, medications: e.target.value }))}
                                  />
                              </div>
                              <Checkbox
                                  checked={!!healthForm.pregnancy}
                                  onChange={e => setHealthForm(f => ({ ...f, pregnancy: e.target.checked }))}
                              >
                                  {tm('bHealthPregnancy')}
                              </Checkbox>
                              <div>
                                  <Typography.Text type="secondary" className="mb-1 block text-xs">
                                      {tm('bHealthChronicNotes')}
                                  </Typography.Text>
                                  <Input.TextArea
                                      rows={2}
                                      value={healthForm.chronic_notes ?? ''}
                                      onChange={e => setHealthForm(f => ({ ...f, chronic_notes: e.target.value }))}
                                  />
                              </div>
                              <div>
                                  <Typography.Text type="secondary" className="mb-1 block text-xs">
                                      {tm('bHealthWarningBannerLabel')}
                                  </Typography.Text>
                                  <Input.TextArea
                                      rows={2}
                                      value={healthForm.warnings_banner ?? ''}
                                      onChange={e => setHealthForm(f => ({ ...f, warnings_banner: e.target.value }))}
                                      placeholder={tm('bHealthWarningBannerPlaceholder')}
                                  />
                              </div>
                              <Button
                                  type="primary"
                                  loading={healthSaving}
                                  onClick={async () => {
                                      if (!selected) return;
                                      setHealthSaving(true);
                                      try {
                                          await beautyService.saveCustomerHealth(selected.id, {
                                              ...healthForm,
                                              kvkk_consent_at: healthForm.kvkk_consent_at ?? new Date().toISOString(),
                                          });
                                          toast.success(tm('operationSavedSuccessfully'));
                                      } finally {
                                          setHealthSaving(false);
                                      }
                                  }}
                              >
                                  {tm('save')}
                              </Button>
                          </Space>
                      </Card>
                  ),
              },
          ]
        : [];

    return (
            <div className="flex min-h-0 w-full flex-col" style={{ backgroundColor: RETAILEX_PAGE_BG }}>
                <div
                    className="sticky top-0 z-20 shrink-0 border-b bg-white px-4 py-3"
                    style={{ borderColor: RETAILEX_BORDER_SUBTLE }}
                >
                    <Space wrap className="w-full">
                        <Button icon={<ArrowLeftOutlined />} onClick={onBack}>
                            {tm('bShellNavClients')}
                        </Button>
                        {selected && (
                            <Typography.Text strong style={{ color: RETAILEX_TEXT_PRIMARY }}>
                                {selected.name}
                            </Typography.Text>
                        )}
                    </Space>
                </div>

                {showLoader && (
                    <div className="flex flex-1 items-center justify-center py-24 text-[#8c8c8c]">{tm('bLoading')}</div>
                )}

                {showMissing && (
                    <div className="flex flex-col items-center gap-4 py-16">
                        <Typography.Text type="secondary">{tm('bNoCustomerResults')}</Typography.Text>
                        <Button onClick={onBack}>{tm('bShellNavClients')}</Button>
                    </div>
                )}

                {selected && (
                    <div className="w-full px-4 pb-4 pt-2">
                        <Space direction="vertical" size={16} className="w-full">
                            <Card bordered className="!shadow-none">
                                <Space align="start" size={16} wrap className="w-full">
                                    <Avatar
                                        size={64}
                                        style={{
                                            background: '#fafafa',
                                            color: '#595959',
                                            border: '1px solid #d9d9d9',
                                            fontWeight: 700,
                                        }}
                                    >
                                        {initials(selected.name)}
                                    </Avatar>
                                    <div className="min-w-0 flex-1">
                                        <Space wrap size={8} align="center">
                                            <Typography.Title level={4} className="!mb-0 !text-lg">
                                                {selected.name}
                                            </Typography.Title>
                                            {(selected.customer_tier === 'vip' ||
                                                (selected.points ?? 0) >= 1000) && (
                                                <Tag color="gold">{tm('bVipCustomer')}</Tag>
                                            )}
                                            {/*
                                              * Sadakat puanı — minimal rozet.
                                              * Eski konum: Row/Col KPI kartı (büyük Statistic).
                                              * Yeni konum: müşteri adı yanı, VIP tag'in yanında.
                                              * KPI gridinden çıkarıldı → 6 kart xl={4}'te tek satırda.
                                              * Bk. .cursor/rules (sadakat puanı minimal).
                                              */}
                                            <Tag
                                                color="warning"
                                                icon={<StarOutlined className="text-amber-500" />}
                                                data-testid="customer-loyalty-chip"
                                            >
                                                {tm('bLoyaltyPoints')}: {selected.points ?? 0}
                                            </Tag>
                                        </Space>
                                        {selected.code && (
                                            <Typography.Text type="secondary" className="text-sm">
                                                #{selected.code}
                                            </Typography.Text>
                                        )}
                                    </div>
                                    <Space wrap>
                                        <Button
                                            type="default"
                                            icon={<PrinterOutlined />}
                                            onClick={() => setShowPatientFilePrint(true)}
                                        >
                                            {tm('bPrintPatientFile')}
                                        </Button>
                                        {canUpdateCustomer && (
                                        <Button type="default" icon={<EditOutlined />} onClick={() => openEdit(selected)}>
                                            {tm('bEditInfo')}
                                        </Button>
                                        )}
                                    </Space>
                                </Space>

                                <Descriptions
                                    bordered
                                    size="small"
                                    column={{ xs: 1, sm: 2, md: 3 }}
                                    className="mt-4"
                                    items={[
                                        {
                                            key: 'phone',
                                            label: (
                                                <Space>
                                                    <PhoneOutlined /> {tm('bPhone')}
                                                </Space>
                                            ),
                                            children: selected.phone || '—',
                                        },
                                        {
                                            key: 'email',
                                            label: (
                                                <Space>
                                                    <MailOutlined /> {tm('bEmail')}
                                                </Space>
                                            ),
                                            children: selected.email || '—',
                                        },
                                        {
                                            key: 'city',
                                            label: (
                                                <Space>
                                                    <EnvironmentOutlined /> {tm('bCity')}
                                                </Space>
                                            ),
                                            children: selected.city || '—',
                                        },
                                        {
                                            key: 'gender',
                                            label: tm('bGender'),
                                            children: (() => {
                                                const g = selected.gender;
                                                if (!g) return '—';
                                                const label = beautyGenderLabelEn(g);
                                                return label || String(g);
                                            })(),
                                        },
                                        {
                                            key: 'customer_tier',
                                            label: tm('bCustomerTier'),
                                            children:
                                                selected.customer_tier === 'vip' ? (
                                                    <Tag color="gold">{tm('bCustomerTierVip')}</Tag>
                                                ) : (
                                                    tm('bCustomerTierNormal')
                                                ),
                                        },
                                        {
                                            key: 'balance',
                                            label: (
                                                <Space>
                                                    <CurrencyBadge code={currency} className="text-[#722ed1]" />
                                                    {tm('bBalance')}
                                                </Space>
                                            ),
                                            /**
                                             * 10.10.2026 — Kullanıcı isteği: bakiye profildeki
                                             * (`selected.balance`) değerden alınmalı.
                                             * Açılışta firma geneli 50k cari listesi çekilmez;
                                             * `selected.balance` tek müşteri defter overlay'i
                                             * (eski fetchCurrentAccounts overlay sayısı) ile gelir.
                                             * `customers.balance` henüz hizmet verilmemiş
                                             * rezervasyon avansını içermez; `effectiveBalance =
                                             * balance + pendingDeposit` (pure fonksiyon) ile Cari
                                             * Hesap Özeti / Müşteri Yönetimi ile aynı semantik
                                             * korunur. Ledger-bazlı `veresiyeCari` ayrıca UI'da
                                             * "Veresiye Cari" KPI kartında gösterilir; DB snapshot
                                             * ile çelişiyorsa ledgerMismatch uyarısı orada kalır.
                                             */
                                            children: profileStats.effectiveBalance === 0 ||
                                            !isDisplayableBalance(profileStats.effectiveBalance) ? (
                                                <span className="text-gray-400">—</span>
                                            ) : (
                                                formatCurrency(profileStats.effectiveBalance)
                                            ),
                                        },
                                    ]}
                                />

                                <Row gutter={[16, 16]} className="mt-4">
                                    {/*
                                      * Sadakat Puanı artık header'da chip olarak gösteriliyor
                                      * (müşteri adı yanı). KPI gridinden çıkarıldı.
                                      * xl={4} ile 6 kart tek satırda yayılır.
                                      */}
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card size="small" bordered className="!shadow-none h-full">
                                            <Statistic
                                                title={tm('bTotalSpent')}
                                                value={formatCurrency(profileStats.totalSpent)}
                                                prefix={<CreditCardOutlined className="text-[#722ed1]" />}
                                            />
                                        </Card>
                                    </Col>
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card size="small" bordered className="!shadow-none h-full">
                                            <Statistic
                                                title={tm('bCollectedAmountAll')}
                                                value={formatCurrency(profileStats.collectedAmount)}
                                                prefix={<CheckCircleOutlined className="text-green-600" />}
                                            />
                                        </Card>
                                    </Col>
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card
                                            size="small"
                                            bordered
                                            className={`!shadow-none h-full ${
                                                profileStats.ledgerMismatch
                                                    ? 'border-orange-300 bg-orange-50/40'
                                                    : ''
                                            }`}
                                            data-testid="customer-balance-card"
                                        >
                                            <Statistic
                                                title={
                                                    <span
                                                        className={
                                                            profileStats.ledgerMismatch
                                                                ? 'text-orange-700 font-semibold'
                                                                : undefined
                                                        }
                                                    >
                                                        {tm('bVeresiyeCariAll')}
                                                    </span>
                                                }
                                                value={formatCurrency(profileStats.veresiyeCari)}
                                                prefix={
                                                    <CurrencyBadge
                                                        code={currency}
                                                        className={
                                                            profileStats.ledgerMismatch
                                                                ? 'text-orange-600'
                                                                : 'text-orange-500'
                                                        }
                                                    />
                                                }
                                            />
                                            {profileStats.ledgerMismatch ? (
                                                <Tooltip
                                                    title={tm('bCustomerBalanceMismatchHint').replace(
                                                        '{raw}',
                                                        formatCurrency(profileStats.rawDbBalance),
                                                    )}
                                                >
                                                    <div
                                                        className="mt-1 text-[10px] font-semibold text-orange-700 leading-tight cursor-help"
                                                        data-testid="customer-balance-mismatch"
                                                    >
                                                        ⚠ {tm('bCustomerBalanceMismatchHint').replace(
                                                            '{raw}',
                                                            formatCurrency(profileStats.rawDbBalance),
                                                        )}
                                                    </div>
                                                </Tooltip>
                                            ) : (
                                                <div className="mt-1 text-[10px] font-medium text-gray-400 leading-tight">
                                                    {tm('bCustomerBalanceLedgerConsistentHint')}
                                                </div>
                                            )}
                                            {/* 16.10.2026 — Veresiye kartına rezervasyon
                                             * peşinatı + toplam tutar özet satırları. Müşteri
                                             * özetinde tüm parasal bilgileri tek yerde
                                             * görmek için: cari bakiyenin altında
                                             * Rezervasyon avansı ve kümülatif toplam
                                             * harcama görünür. Tutarlar ayrı KPI kartlarında
                                             * da var; burada sadece hızlı referans. */}
                                            <div
                                                className="mt-2 pt-2 border-t border-dashed border-gray-200 space-y-0.5"
                                                data-testid="customer-balance-extra"
                                            >
                                                <div className="flex items-baseline justify-between text-[11px] leading-tight">
                                                    <span className="text-cyan-700 font-medium">
                                                        {tm('bReservationDepositLabel')}
                                                    </span>
                                                    <span className="font-semibold text-cyan-700">
                                                        {formatCurrency(profileStats.depositTotal)}
                                                    </span>
                                                </div>
                                                <div className="flex items-baseline justify-between text-[11px] leading-tight">
                                                    <span className="text-[#722ed1] font-medium">
                                                        {tm('bTotalSpent')}
                                                    </span>
                                                    <span className="font-semibold text-[#722ed1]">
                                                        {formatCurrency(profileStats.totalSpent)}
                                                    </span>
                                                </div>
                                            </div>
                                        </Card>
                                    </Col>
                                    {/* 09.10.2026 — Rezervasyon peşinatı (henüz hizmet verilmemiş avanslar).
                                        * Kart her zaman render edilir; depositCount = 0 iken pasif
                                        * (gri border + "avans yok" ipucu) gösterilir. Kök neden:
                                        * kullanıcı "kayıt yok ama bakiye 75.000 alacaklı" diye
                                        * şikâyet ettiğinde ekstre boş + cari 0 + bekleyen avans 0
                                        * üçlüsü net görünmeli; 0 bekleyen avans bilgi amaçlı
                                        * gösterilir, kafa karıştırmaz. */}
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card
                                            size="small"
                                            bordered
                                            className={`!shadow-none h-full ${
                                                profileStats.depositCount > 0
                                                    ? 'border-cyan-200'
                                                    : 'border-dashed border-gray-200'
                                            }`}
                                            data-testid="customer-deposit-card"
                                        >
                                            <Statistic
                                                title={
                                                    <span
                                                        className={
                                                            profileStats.depositCount > 0
                                                                ? 'text-cyan-700'
                                                                : 'text-gray-500'
                                                        }
                                                    >
                                                        {tm('bReservationDepositLabel')}
                                                    </span>
                                                }
                                                value={formatCurrency(profileStats.depositTotal)}
                                                valueStyle={{
                                                    color: profileStats.depositCount > 0 ? '#0e7490' : '#9ca3af',
                                                    fontSize: '20px',
                                                }}
                                                prefix={
                                                    <CalendarOutlined
                                                        className={
                                                            profileStats.depositCount > 0
                                                                ? 'text-cyan-600'
                                                                : 'text-gray-400'
                                                        }
                                                        aria-hidden
                                                    />
                                                }
                                            />
                                            <div
                                                className={`mt-1 text-[10px] font-medium leading-tight ${
                                                    profileStats.depositCount > 0
                                                        ? 'text-cyan-700'
                                                        : 'text-gray-400'
                                                }`}
                                            >
                                                {profileStats.depositCount > 0
                                                    ? `${tm('bDepositCountShort')}: ${profileStats.depositCount}`
                                                    : tm('bReservationDepositEmptyHint')}
                                            </div>
                                        </Card>
                                    </Col>
                                    {/* 16.10.2026 — Minimal: Fiş bazında randevu kartı.
                                     * Eski tam-boy Card+Statistic + ipucu satırı 4'lü
                                     * KPI ızgarasında görsel ağırlık yaratıyordu.
                                     * Kompakt inline çubuk: başlık + tek sayı, kart
                                     * süsü yok; yan yana sıralı diğer 4 ana KPI'ın
                                     * yanında sadece bilgi taşır. */}
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card
                                            size="small"
                                            bordered
                                            className="!shadow-none h-full !border-dashed !border-gray-200"
                                            styles={{ body: { padding: '8px 12px' } }}
                                        >
                                            <div className="flex items-baseline gap-2">
                                                <span className="text-[11px] font-medium text-gray-500">
                                                    {tm('bAppointmentCountFicheLabel')}
                                                </span>
                                                <span className="text-[16px] font-semibold text-gray-700 ml-auto">
                                                    {profileStats.appointmentCount}
                                                </span>
                                            </div>
                                        </Card>
                                    </Col>
                                    {/* 12.10.2026 — Randevu Kalan tutarı (status-aware).
                                     * Tamamlanan / iptal edilen randevuda 0; aksi
                                     * max(0, total_price - deposit_amount - remainder_paid_amount).
                                     * `computeKalan` helper'ı tek doğruluk kaynağı.
                                     * NIHAT bug'ı kök neden: status-aware olmayan
                                     * hesap tamamlanan randevuda 30.000 gösteriyordu
                                     * → kullanıcı 50k + 30k = 80k çift sayım görüyordu. */}
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card
                                            size="small"
                                            bordered
                                            className={`!shadow-none h-full ${
                                                profileStats.kalanToplam > 0
                                                    ? 'border-amber-200'
                                                    : 'border-dashed border-gray-200'
                                            }`}
                                            data-testid="customer-remainder-card"
                                        >
                                            <Statistic
                                                title={
                                                    <span
                                                        className={
                                                            profileStats.kalanToplam > 0
                                                                ? 'text-amber-700'
                                                                : 'text-gray-500'
                                                        }
                                                    >
                                                        {tm('bAppointmentRemainderLabel')}
                                                    </span>
                                                }
                                                value={formatCurrency(profileStats.kalanToplam)}
                                                valueStyle={{
                                                    color: profileStats.kalanToplam > 0 ? '#b45309' : '#9ca3af',
                                                    fontSize: '20px',
                                                }}
                                                prefix={
                                                    <ClockCircleOutlined
                                                        className={
                                                            profileStats.kalanToplam > 0
                                                                ? 'text-amber-600'
                                                                : 'text-gray-400'
                                                        }
                                                        aria-hidden
                                                    />
                                                }
                                            />
                                            <div
                                                className={`mt-1 text-[10px] font-medium leading-tight ${
                                                    profileStats.kalanToplam > 0
                                                        ? 'text-amber-700'
                                                        : 'text-gray-400'
                                                }`}
                                            >
                                                {profileStats.kalanToplam > 0
                                                    ? tm('bAppointmentRemainderOpenHint')
                                                    : tm('bAppointmentRemainderClosedHint')}
                                            </div>
                                        </Card>
                                    </Col>
                                    <Col xs={24} sm={12} lg={8} xl={4}>
                                        <Card size="small" bordered className="!shadow-none h-full">
                                            <Statistic
                                                title={tm('bLastVisit')}
                                                value={profileStats.lastVisitLabel}
                                                prefix={<CalendarOutlined className="text-[#1677ff]" />}
                                            />
                                            <div className="mt-1 text-[10px] font-medium text-gray-400 leading-tight">
                                                {tm('bLastVisitCompletedHint')}
                                            </div>
                                        </Card>
                                    </Col>
                                </Row>

                                {profileStats.activeSaleCount > 0 && (
                                    <Alert
                                        className="mt-3"
                                        type="info"
                                        showIcon
                                        message={tm('bCustomerKpiCumulativeHint')
                                            .replace('{paid}', formatCurrency(profileStats.lastSaleCollected))
                                            .replace('{credit}', formatCurrency(profileStats.lastSaleRemaining))}
                                    />
                                )}

                                {/* 09.10.2026 — arz senaryosu bilgi bandı:
                                 * ekstre boş + veresiye 0 + bekleyen avans 0 +
                                 * ham DB balance 0 dışı → snapshot orphan. */}
                                {profileStats.activeSaleCount === 0 &&
                                    Math.abs(profileStats.veresiyeCari) < 0.5 &&
                                    profileStats.depositCount === 0 &&
                                    profileStats.rawDbBalance > 0.5 && (
                                        <Alert
                                            className="mt-3"
                                            type="warning"
                                            showIcon
                                            message={tm('bCustomerBalanceMismatchHint').replace(
                                                '{raw}',
                                                formatCurrency(profileStats.rawDbBalance),
                                            )}
                                            description={tm('bReservationDepositEmptyHint')}
                                        />
                                    )}

                                {selected.notes && (
                                    <Alert
                                        className="mt-4"
                                        type="info"
                                        showIcon
                                        icon={<FileTextOutlined />}
                                        message={tm('bNotes')}
                                        description={<span className="whitespace-pre-wrap">{selected.notes}</span>}
                                    />
                                )}
                            </Card>

                            <Tabs activeKey={detailTab} onChange={k => setDetailTab(k as typeof detailTab)} items={tabItems} />
                        </Space>
                    </div>
                )}

                <RetailExFlatModal
                    open={showPkgModal}
                    onClose={() => {
                        setShowPkgModal(false);
                        setSelectedPkg('');
                    }}
                    title={tm('bSellPackage')}
                    subtitle={selected?.name}
                    headerIcon={<Package className="h-5 w-5" aria-hidden />}
                    cancelLabel={tm('cancel')}
                    confirmLabel={pkgBuying ? tm('bSaving') : tm('bConfirmSale')}
                    confirmLoading={pkgBuying}
                    confirmDisabled={!selectedPkg}
                    onConfirm={handleBuyPackage}
                >
                    {packages.length === 0 ? (
                        <Typography.Text type="secondary">{tm('bNoPackagesDefined')}</Typography.Text>
                    ) : (
                        <Space direction="vertical" className="w-full">
                            {packages.map(pkg => {
                                const fp = pkg.price * (1 - (pkg.discount_pct ?? 0) / 100);
                                const active = selectedPkg === pkg.id;
                                return (
                                    <Card
                                        key={pkg.id}
                                        size="small"
                                        bordered
                                        className="!shadow-none cursor-pointer transition-colors"
                                        style={
                                            active
                                                ? {
                                                      borderColor: RETAILEX_PRIMARY,
                                                      background: '#f9f0ff',
                                                  }
                                                : undefined
                                        }
                                        onClick={() => setSelectedPkg(pkg.id)}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <Typography.Text strong>{pkg.name}</Typography.Text>
                                                <div>
                                                    <Typography.Text type="secondary" className="text-xs">
                                                        {pkg.total_sessions} {tm('bSessions')} · {pkg.validity_days}{' '}
                                                        {tm('bValidDaysLabel')}
                                                    </Typography.Text>
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <Typography.Text strong style={{ color: RETAILEX_PRIMARY }}>
                                                    {formatCurrency(fp)}
                                                </Typography.Text>
                                                {(pkg.discount_pct ?? 0) > 0 && (
                                                    <div>
                                                        <Typography.Text delete type="secondary" className="text-xs">
                                                            {formatCurrency(pkg.price)}
                                                        </Typography.Text>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        {active && <CheckCircleOutlined className="mt-2" style={{ color: RETAILEX_PRIMARY }} />}
                                    </Card>
                                );
                            })}
                        </Space>
                    )}
                </RetailExFlatModal>

                <RetailExFlatModal
                    open={showModal}
                    onClose={() => setShowModal(false)}
                    title={isEdit ? tm('bEditCustomer') : tm('bNewCustomer')}
                    headerIcon={<User className="h-5 w-5" aria-hidden />}
                    cancelLabel={tm('cancel')}
                    confirmLabel={saving ? tm('bSaving') : tm('save')}
                    confirmLoading={saving}
                    onConfirm={async () => {
                        try {
                            await handleSave();
                        } catch {
                            /* handled */
                        }
                    }}
                >
                    <BeautyCustomerEditFormFields
                        value={editing}
                        onChange={setEditing}
                        summary={
                            isEdit && selected
                                ? (() => {
                                      const completed = pastAppointments.filter(isCompletedBeautyAppointment);
                                      const latestCompleted = [...completed].sort(
                                          (a, b) => appointmentSortMs(b) - appointmentSortMs(a),
                                      )[0];
                                      const linked = collectAppointmentIdsLinkedToSales(
                                          salesHistory.filter(isActiveBeautySale),
                                          pastAppointments,
                                      );
                                      const ficheCount =
                                          linked.size > 0
                                              ? linked.size
                                              : completed.length > 0
                                                ? completed.length
                                                : Number(selected.appointment_count ?? 0);
                                      return {
                                          appointmentCount: ficheCount,
                                          lastServiceName:
                                              selected.last_service_name ??
                                              latestCompleted?.service_name ??
                                              null,
                                          lastAppointmentDate:
                                              latestCompleted?.appointment_date ??
                                              latestCompleted?.date ??
                                              selected.last_appointment_date ??
                                              null,
                                      };
                                  })()
                                : undefined
                        }
                    />
                </RetailExFlatModal>
                {selected ? (
                    <BeautyFeedbackSurveyModal
                        open={surveyModalOpen}
                        onClose={() => setSurveyModalOpen(false)}
                        onSaved={() => {
                            void reloadFeedbacks();
                        }}
                        customerId={selected.id}
                        customerName={selected.name ?? undefined}
                        appointmentId={null}
                        variant="standalone"
                    />
                ) : null}
                {showPatientFilePrint && selected && (
                    <PatientFilePrintModal
                        customer={selected}
                        onClose={() => setShowPatientFilePrint(false)}
                    />
                )}
            </div>
    );
}
