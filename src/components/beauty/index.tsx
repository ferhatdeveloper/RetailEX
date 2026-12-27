
import React, { useState, useMemo, useEffect, Suspense } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import {
    LayoutDashboard, Users, Calendar, Scissors, Package,
    UserCog, BarChart3, Bell, Search,
    ChevronLeft, ChevronRight, Box, Megaphone,
    Sparkles, Settings2, ClipboardList, Layers, LayoutGrid,
    Clock, LogOut, Smile, Activity, Baby, Apple, Banknote, Menu, X, Stethoscope,
} from 'lucide-react';
import { useBeautyStore } from './store/useBeautyStore';
import { formatLocalYmd } from '../../utils/dateLocal';
import { useLanguage } from '../../contexts/LanguageContext';

import { ClinicDashboard } from './components/ClinicDashboard';
import { CLINIC_BOARD_SHELL_LABEL_KEY, CLINIC_BOARD_SHELL_TAB_ID } from './pages/clinicBoardModel';
import { SHARE_OPEN_SLOTS_LABEL_KEY, SHARE_OPEN_SLOTS_TAB_ID } from './share-slots/shareSlotsStory';
import type { Product, Sale } from '../../core/types';
import { ClinicErpSpecialtyProvider, useClinicErpSpecialty } from './context/ClinicErpSpecialtyContext';
import { lazyWithChunkRecovery } from '../../utils/chunkLoadRecovery';
import { ClinicInnerSpinner } from './components/ClinicInnerSpinner';

const SmartScheduler = lazyWithChunkRecovery(() => import('./components/SmartScheduler').then(m => ({ default: m.SmartScheduler })));
const ClientCRM = lazyWithChunkRecovery(() => import('./components/ClientCRM').then(m => ({ default: m.ClientCRM })));
const ClientCustomerDetailPage = lazyWithChunkRecovery(() => import('./components/ClientCustomerDetailPage').then(m => ({ default: m.ClientCustomerDetailPage })));
const PackageManagement = lazyWithChunkRecovery(() => import('./components/PackageManagement').then(m => ({ default: m.PackageManagement })));
const ClinicBoardPage = lazyWithChunkRecovery(() => import('./pages/ClinicBoardPage').then(m => ({ default: m.ClinicBoardPage })));
const ShareOpenSlotsPage = lazyWithChunkRecovery(() => import('./pages/ShareOpenSlotsPage').then(m => ({ default: m.ShareOpenSlotsPage })));
const ServiceManagement = lazyWithChunkRecovery(() => import('./components/ServiceManagement').then(m => ({ default: m.ServiceManagement })));
const ServiceRecipeManagement = lazyWithChunkRecovery(() => import('./components/ServiceRecipeManagement').then(m => ({ default: m.ServiceRecipeManagement })));
const StaffManagement = lazyWithChunkRecovery(() => import('./components/StaffManagement').then(m => ({ default: m.StaffManagement })));
const DeviceManagement = lazyWithChunkRecovery(() => import('./components/DeviceManagement').then(m => ({ default: m.DeviceManagement })));
const ReportsModule = lazyWithChunkRecovery(() => import('../reports/ReportsModule'));
const ExpenseManagement = lazyWithChunkRecovery(() => import('../accounting/reports/ExpenseManagement').then(m => ({ default: m.ExpenseManagement })));
const LeadManagement = lazyWithChunkRecovery(() => import('./components/LeadManagement').then(m => ({ default: m.LeadManagement })));
const SatisfactionSurveyManagement = lazyWithChunkRecovery(() => import('./components/SatisfactionSurveyManagement').then(m => ({ default: m.SatisfactionSurveyManagement })));
const ClinicOperationsHub = lazyWithChunkRecovery(() => import('./components/ClinicOperationsHub').then(m => ({ default: m.ClinicOperationsHub })));
const ClinicV2SettingsShell = lazyWithChunkRecovery(() => import('./components/ClinicV2SettingsShell').then(m => ({ default: m.ClinicV2SettingsShell })));
const ClinicV2Inbox = lazyWithChunkRecovery(() => import('./components/ClinicV2Inbox').then(m => ({ default: m.ClinicV2Inbox })));
const ClinicReportCenter = lazyWithChunkRecovery(() => import('./components/ClinicReportCenter').then(m => ({ default: m.ClinicReportCenter })));
const DoctorScreen = lazyWithChunkRecovery(() => import('./components/DoctorScreen').then(m => ({ default: m.DoctorScreen })));
const DentalChartScreen = lazyWithChunkRecovery(() => import('./specialty/DentalChartScreen').then(m => ({ default: m.DentalChartScreen })));
const PhysioBodyScreen = lazyWithChunkRecovery(() => import('./specialty/PhysioBodyScreen').then(m => ({ default: m.PhysioBodyScreen })));
const ObstetricsScreen = lazyWithChunkRecovery(() => import('./specialty/ObstetricsScreen').then(m => ({ default: m.ObstetricsScreen })));
const DietitianScreen = lazyWithChunkRecovery(() => import('./specialty/DietitianScreen').then(m => ({ default: m.DietitianScreen })));
const AppointmentPOS = lazyWithChunkRecovery(() => import('./components/AppointmentPOS').then(m => ({ default: m.AppointmentPOS })));

import {
    canAccessBeautyTab,
    getLandingTabForBeautyAccess,
    nextBeautyTabWhenDenied,
} from './clinicShellNavConfig';
import { usePermission } from '../../shared/hooks/usePermission';
import { useResponsive } from '../../hooks/useResponsive';
import { LanguageSelectionModal } from '../system/LanguageSelectionModal';
import { ClinicShellLanguageCluster } from './components/ClinicShellLanguageCluster';
import {
    clinicV2TabAfterCrmMenu,
    readClinicV2CrmMenu,
    useClinicShellV2,
    useClinicV2CrmMenu,
} from './clinicShellV2';
import { clinicFontPx, useClinicMenuFont, useClinicMenuPalette } from './clinicMenuPalette';
import { CLINIC_V2_INBOX_TAB_ID, ClinicV2SideRail } from './components/ClinicV2SideRail';
import { CLINIC_REPORT_CENTER_TAB, GENERAL_REPORTS_TAB } from '../../utils/clinicReportCenter';
import { FirmSelector } from '../system/FirmSelector';
import { useFirmaDonem } from '../../contexts/FirmaDonemContext';
import { normalizeFirmEnabledModules } from '../../utils/firmShellModules';
import { getZoomCompensatedFullscreenStyle } from '../../utils/appZoomCompensation';
import { RetailExFlatModal, RetailExFlatFieldLabel } from '../shared/RetailExFlatModal';
import './ClinicStyles.css';

function beautyShellLocale(lang: string): string {
    if (lang === 'tr') return 'tr-TR';
    if (lang === 'ar') return 'ar-SA';
    if (lang === 'ku') return 'ku-IQ';
    return 'en-US';
}

/** Ana ERP mavi çubuğu yokken — tarih/saat modalı (MainLayout ile aynı) */
function BeautyShellClockButton({ onOpen, locale }: { onOpen: () => void; locale: string }) {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = window.setInterval(() => setNow(new Date()), 1000);
        return () => window.clearInterval(id);
    }, []);
    return (
        <button
            type="button"
            onClick={onOpen}
            className="flex items-center justify-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs tabular-nums h-8 px-2 sm:px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-violet-50 hover:border-violet-200 text-slate-700 font-semibold shadow-sm shrink-0 whitespace-nowrap"
        >
            <Calendar className="w-3.5 h-3.5 shrink-0 text-violet-600" aria-hidden />
            <span className="hidden md:inline">
                {now.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
            <span className="hidden md:inline text-violet-300" aria-hidden>•</span>
            <Clock className="w-3.5 h-3.5 shrink-0 text-violet-600" aria-hidden />
            <span>{now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
        </button>
    );
}

// Sidebar constants
const SIDEBAR_W = 220;
const COLLAPSED_W = 56;

export type BeautyModuleProps = {
    /** Back office ile aynı ERP raporları (satış / ürün) */
    sales?: Sale[];
    products?: Product[];
    /** Ana kabukta (MainLayout) yönetim/backoffice — şifre veya rol ile aynı akış */
    onRequestManagementAccess?: () => void;
    /** Üst mavi çubuk gizliyken: firma/dönem, saat/tarih modalı, çıkış */
    clinicSessionBar?: {
        onLogout: () => void;
        onOpenClockModal: () => void;
    };
};

function BeautyModuleShell({ sales = [], products = [], onRequestManagementAccess, clinicSessionBar }: BeautyModuleProps) {
    const { tm, t, language } = useLanguage();
    const { hasPermission, user } = usePermission();
    const beautyRoleHint = useMemo(
        () => ({
            name: user?.roles?.[0]?.name ?? null,
            id: user?.roles?.[0]?.id ?? null,
        }),
        [user],
    );
    const { specialty } = useClinicErpSpecialty();
    const [activeTab, setActiveTab] = useState('dashboard');
    const [beautyClientDetailId, setBeautyClientDetailId] = useState<string | null>(null);
    const [collapsed, setCollapsed] = useState(false);
    const { isMobile } = useResponsive();
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const showNavText = !isMobile ? !collapsed : mobileNavOpen;
    const [showLanguageModal, setShowLanguageModal] = useState(false);
    const shell = useClinicMenuPalette();
    const menuFont = useClinicMenuFont();
    const menuPx = (base: number) => clinicFontPx(base, menuFont.size);
    const shellV2 = useClinicShellV2();
    const crmMenuOn = useClinicV2CrmMenu();
    const [rtlMode, setRtlMode] = useState(() => localStorage.getItem('retailos_rtl_mode') === 'true');
    const { specialists, devices, loadSpecialists, loadServices, loadAppointments, loadDevices, loadCustomers, loadPackages } = useBeautyStore();
    const { selectedFirm } = useFirmaDonem();
    const beautyFirmNr = String(selectedFirm?.firm_nr ?? '').trim();
    /**
     * `firms.enabled_modules` doluysa ona bak.
     * NULL = server varsayılanı (clinic → beauty); kolon henüz migrate edilmemiş
     * serverlarda kabuk zaten beauty açıksa yüklemeyi engelleme.
     */
    const firmHasBeauty = useMemo(() => {
        const fromFirm = normalizeFirmEnabledModules(selectedFirm?.enabled_modules);
        if (fromFirm) return fromFirm.includes('beauty');
        try {
            const shell = JSON.parse(localStorage.getItem('retailex_enabled_modules') || '[]') as unknown;
            if (Array.isArray(shell) && shell.map((x) => String(x).toLowerCase()).includes('beauty')) {
                return true;
            }
            const cfg = JSON.parse(localStorage.getItem('retailex_web_config') || '{}') as {
                tenant_module?: string;
            };
            return String(cfg.tenant_module || '').toLowerCase().trim() === 'clinic';
        } catch {
            return false;
        }
    }, [selectedFirm?.enabled_modules]);
    const [surveyOverlayOpen, setSurveyOverlayOpen] = useState(false);
    const [reportInitialTab, setReportInitialTab] = useState<'beauty-survey-report' | undefined>(undefined);
    const [showNewAptWizard, setShowNewAptWizard] = useState(false);
    const [wizardDate, setWizardDate] = useState(() => formatLocalYmd(new Date()));
    const [wizardTime, setWizardTime] = useState('09:00');
    const [wizardStaffId, setWizardStaffId] = useState('');
    const [wizardDeviceId, setWizardDeviceId] = useState('');
    /** CRM’den gelen randevu hizmeti — POS’ta sepete otomatik */
    const [wizardServiceId, setWizardServiceId] = useState('');

    const filterMenuGroups = (
        groups: {
            title: string;
            items: { id: string; icon: LucideIcon; label: string }[];
        }[],
    ) =>
        groups
            .map(group => ({
                ...group,
                items: group.items.filter(item => canAccessBeautyTab(hasPermission, item.id, beautyRoleHint)),
            }))
            .filter(group => group.items.length > 0);

    const MENU_GROUPS = useMemo(() => {
        /** Diş yazılımı tipi akış: özet → randevu/hasta önce → FDI tedavi → katalog → yönetim */
        if (specialty === 'dental') {
            return filterMenuGroups([
                {
                    title: tm('bShellMenuGeneral'),
                    items: [
                        { id: 'dashboard', icon: LayoutDashboard, label: tm('dashboard') },
                        { id: CLINIC_BOARD_SHELL_TAB_ID, icon: Calendar, label: tm(CLINIC_BOARD_SHELL_LABEL_KEY) },
                    ],
                },
                {
                    title: tm('bShellMenuDentalOperations'),
                    items: [
                        { id: 'calendar', icon: Calendar, label: tm('bShellNavCalendar') },
                        { id: 'clients', icon: Users, label: tm('bShellNavClients') },
                        { id: 'doctor_screen', icon: Stethoscope, label: tm('bShellNavDoctorScreen') },
                    ],
                },
                {
                    title: tm('bShellMenuClinicalDental'),
                    items: [{ id: 'dental_chart', icon: Smile, label: tm('bShellNavDental') }],
                },
                {
                    title: tm('bShellMenuDefinitions'),
                    items: [
                        { id: 'services', icon: Scissors, label: tm('bShellNavServices') },
                        { id: 'product_sales', icon: Package, label: tm('bShellNavProductSales') },
                        { id: 'packages', icon: Package, label: tm('bShellNavPackages') },
                        { id: 'devices', icon: Box, label: tm('bShellNavDevices') },
                        { id: 'service_recipes', icon: Layers, label: tm('bShellNavServiceRecipes') },
                        { id: 'surveys', icon: ClipboardList, label: tm('bSatisfactionSurveysTitle') },
                    ],
                },
                {
                    title: tm('bShellMenuManagement'),
                    items: [
                        { id: 'staff', icon: UserCog, label: tm('bShellNavStaff') },
                        { id: 'leads', icon: Megaphone, label: tm('bShellNavLeads') },
                        { id: 'expenses', icon: Banknote, label: tm('bShellNavExpenses') },
                        { id: 'reports', icon: BarChart3, label: tm('bShellNavReports') },
                        { id: 'clinic_ops', icon: ClipboardList, label: tm('bShellNavClinicOps') },
                    ],
                },
            ]);
        }

        const clinicalItems: { id: string; icon: LucideIcon; label: string }[] = [];
        if (specialty === 'physiotherapy') {
            clinicalItems.push({ id: 'physio_body', icon: Activity, label: tm('bShellNavPhysio') });
        }
        if (specialty === 'obstetrics') {
            clinicalItems.push({ id: 'obstetrics', icon: Baby, label: tm('bShellNavObstetrics') });
        }
        if (specialty === 'dietitian') {
            clinicalItems.push({ id: 'dietitian', icon: Apple, label: tm('bShellNavDietitian') });
        }

        const groups: {
            title: string;
            items: { id: string; icon: LucideIcon; label: string }[];
        }[] = [
            {
                title: tm('bShellMenuGeneral'),
                items: [
                    { id: 'dashboard', icon: LayoutDashboard, label: tm('dashboard') },
                    { id: CLINIC_BOARD_SHELL_TAB_ID, icon: Calendar, label: tm(CLINIC_BOARD_SHELL_LABEL_KEY) },
                ],
            },
            {
                title: tm('bShellMenuOperations'),
                items: [
                    { id: 'clients', icon: Users, label: tm('bShellNavClients') },
                    { id: 'calendar', icon: Calendar, label: tm('bShellNavCalendar') },
                    { id: 'doctor_screen', icon: Stethoscope, label: tm('bShellNavDoctorScreen') },
                ],
            },
        ];
        if (clinicalItems.length > 0) {
            groups.push({ title: tm('bShellMenuClinicalTools'), items: clinicalItems });
        }
        groups.push(
            {
                title: tm('bShellMenuDefinitions'),
                items: [
                    { id: 'services', icon: Scissors, label: tm('bShellNavServices') },
                    { id: 'product_sales', icon: Package, label: tm('bShellNavProductSales') },
                    { id: 'service_recipes', icon: Layers, label: tm('bShellNavServiceRecipes') },
                    { id: 'packages', icon: Package, label: tm('bShellNavPackages') },
                    { id: 'devices', icon: Box, label: tm('bShellNavDevices') },
                    { id: 'surveys', icon: ClipboardList, label: tm('bSatisfactionSurveysTitle') },
                ],
            },
            {
                title: tm('bShellMenuManagement'),
                items: [
                    { id: 'staff', icon: UserCog, label: tm('bShellNavStaff') },
                    { id: 'leads', icon: Megaphone, label: tm('bShellNavLeads') },
                    { id: 'expenses', icon: Banknote, label: tm('bShellNavExpenses') },
                    { id: 'reports', icon: BarChart3, label: tm('bShellNavReports') },
                    { id: 'clinic_ops', icon: ClipboardList, label: tm('bShellNavClinicOps') },
                ],
            }
        );
        return filterMenuGroups(groups);
    }, [specialty, language, tm, hasPermission, beautyRoleHint]);

    const PAGE_TITLES = useMemo((): Record<string, string> => ({
        dashboard: tm('dashboard'),
        [CLINIC_BOARD_SHELL_TAB_ID]: tm(CLINIC_BOARD_SHELL_LABEL_KEY),
        [SHARE_OPEN_SLOTS_TAB_ID]: tm(SHARE_OPEN_SLOTS_LABEL_KEY),
        clients: tm('bShellNavClients'),
        calendar: tm('bShellNavCalendar'),
        doctor_screen: tm('bShellNavDoctorScreen'),
        services: tm('bShellNavServices'),
        product_sales: tm('bShellNavProductSales'),
        service_recipes: tm('bShellNavServiceRecipes'),
        packages: tm('bShellNavPackages'),
        devices: tm('bShellNavDevices'),
        surveys: tm('bSatisfactionSurveysTitle'),
        staff: tm('bShellNavStaff'),
        leads: tm('bShellNavLeads'),
        expenses: tm('bShellNavExpenses'),
        reports: tm('bShellNavReports'),
        [CLINIC_REPORT_CENTER_TAB]: tm('bCrcTitle'),
        clinic_ops: tm('bShellNavClinicOps'),
        [CLINIC_V2_INBOX_TAB_ID]: tm('bClinicV2Inbox'),
        dental_chart: tm('bShellNavDental'),
        physio_body: tm('bShellNavPhysio'),
        obstetrics: tm('bShellNavObstetrics'),
        dietitian: tm('bShellNavDietitian'),
    }), [language, tm]);

    const prevBeautyFirmNrRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        // Market (001) vb. henüz güzellik firmasına geçmeden yükleme — boş liste yarışını önler
        if (!firmHasBeauty || !beautyFirmNr) return;
        const today = formatLocalYmd(new Date());
        const firmChanged = prevBeautyFirmNrRef.current != null && prevBeautyFirmNrRef.current !== beautyFirmNr;
        prevBeautyFirmNrRef.current = beautyFirmNr;
        const loadOpts = firmChanged ? { force: true as const } : undefined;
        loadSpecialists(loadOpts);
        loadServices(loadOpts);
        loadDevices(loadOpts);
        if (firmChanged) {
            // Önceki firmanın katalog skip'i yeni firmada eski listeyi bırakmasın.
            loadCustomers({ force: true });
            loadPackages({ force: true });
        }
        loadAppointments(today);
    }, [beautyFirmNr, firmHasBeauty, loadSpecialists, loadServices, loadDevices, loadCustomers, loadPackages, loadAppointments]);

    React.useEffect(() => {
        if (activeTab !== 'clients') setBeautyClientDetailId(null);
    }, [activeTab]);

    /** Uzmanlık değişince artık geçersiz klinik sekmesinde kalma */
    React.useEffect(() => {
        const map: Record<string, string | undefined> = {
            dental_chart: 'dental',
            physio_body: 'physiotherapy',
            obstetrics: 'obstetrics',
            dietitian: 'dietitian',
        };
        const need = map[activeTab];
        if (need && specialty !== need) {
            setActiveTab('dashboard');
        }
    }, [specialty, activeTab]);

    /**
     * Klinik türü seçilince (ör. diş) ilgili çalışma ekranına geç.
     * `__init__`: ilk yüklemede localStorage’daki `dental` vb. için doğru sekmeyi aç.
     */
    const prevSpecialtyRef = React.useRef<typeof specialty | '__init__'>('__init__');
    const prevRoleKeyRef = React.useRef('');
    React.useEffect(() => {
        const prev = prevSpecialtyRef.current;
        const roleKey = `${beautyRoleHint.id ?? ''}|${beautyRoleHint.name ?? ''}`;
        const roleChanged = prevRoleKeyRef.current !== roleKey;
        prevSpecialtyRef.current = specialty;
        prevRoleKeyRef.current = roleKey;
        if (prev !== '__init__' && prev === specialty && !roleChanged) return;
        setActiveTab(getLandingTabForBeautyAccess(hasPermission, specialty, beautyRoleHint));
    }, [specialty, hasPermission, beautyRoleHint]);

    /** V2'de CRM kapalıyken leads açıksa anasayfaya dön. V1 mor menü aynı sekmede kalır. */
    React.useEffect(() => {
        if (!shellV2) return;
        const next = clinicV2TabAfterCrmMenu(activeTab, crmMenuOn);
        if (next !== activeTab) setActiveTab(next);
    }, [shellV2, crmMenuOn, activeTab]);

    /** Yetkisi olmayan sekmede kalma. İzinli sekme yoksa anket sayfasına zorlama. */
    React.useEffect(() => {
        const visible = MENU_GROUPS.flatMap(g => g.items).map(item => item.id);
        const next = nextBeautyTabWhenDenied(hasPermission, activeTab, visible, beautyRoleHint);
        if (next && next !== activeTab) setActiveTab(next);
    }, [activeTab, hasPermission, MENU_GROUPS, beautyRoleHint]);

    React.useEffect(() => {
        const onOpenTab = (event: Event) => {
            const tab = (event as CustomEvent<{ tab?: string }>).detail?.tab;
            if (!tab || !canAccessBeautyTab(hasPermission, tab, beautyRoleHint)) return;
            if (shellV2 && clinicV2TabAfterCrmMenu(tab, readClinicV2CrmMenu()) !== tab) {
                setActiveTab('dashboard');
                return;
            }
            setActiveTab(tab);
        };
        window.addEventListener('retailex-beauty-open-tab', onOpenTab);
        return () => window.removeEventListener('retailex-beauty-open-tab', onOpenTab);
    }, [hasPermission, shellV2, beautyRoleHint]);

    React.useEffect(() => {
        const prefillCallerSearch = (phone?: string) => {
            const p = phone?.trim();
            if (!p) return;
            window.dispatchEvent(new CustomEvent('beauty-callerid-prefill-search', { detail: { phone: p } }));
        };
        const applyAction = (target?: string, phone?: string) => {
            if (target === 'beauty_calendar') {
                setActiveTab('calendar');
                prefillCallerSearch(phone);
            }
        };
        const fromStorage = localStorage.getItem('callerid_context_action');
        if (fromStorage) {
            try {
                const parsed = JSON.parse(fromStorage) as { target?: string; phone?: string };
                applyAction(parsed?.target, parsed?.phone);
            } catch {
                // no-op
            } finally {
                localStorage.removeItem('callerid_context_action');
            }
        }
        const onCtx = (ev: Event) => {
            const custom = ev as CustomEvent<{ target?: string; phone?: string }>;
            applyAction(custom.detail?.target, custom.detail?.phone);
        };
        window.addEventListener('callerid-open-context-action', onCtx);
        return () => window.removeEventListener('callerid-open-context-action', onCtx);
    }, []);

    useEffect(() => {
        if (!isMobile) setMobileNavOpen(false);
    }, [isMobile]);

    useEffect(() => {
        if (activeTab !== 'reports') {
            setReportInitialTab(undefined);
        }
    }, [activeTab]);

    useEffect(() => {
        const onSurveyOpen = () => setSurveyOverlayOpen(true);
        const onSurveyClose = () => setSurveyOverlayOpen(false);
        window.addEventListener('beauty-survey-overlay-open', onSurveyOpen);
        window.addEventListener('beauty-survey-overlay-close', onSurveyClose);
        return () => {
            window.removeEventListener('beauty-survey-overlay-open', onSurveyOpen);
            window.removeEventListener('beauty-survey-overlay-close', onSurveyClose);
        };
    }, []);

    useEffect(() => {
        const openWizard = (ev: Event) => {
            const ce = ev as CustomEvent<{
                dateYmd?: string;
                time?: string;
                staffId?: string;
                deviceId?: string;
                serviceId?: string;
            }>;
            const d = ce.detail ?? {};
            const today = formatLocalYmd(new Date());
            if (d.dateYmd && /^\d{4}-\d{2}-\d{2}$/.test(d.dateYmd)) {
                setWizardDate(d.dateYmd);
            } else {
                setWizardDate(today);
            }
            let tt = (d.time ?? '09:00').trim();
            if (tt.length >= 5) tt = tt.slice(0, 5);
            if (!/^\d{1,2}:\d{2}$/.test(tt)) tt = '09:00';
            const tp = tt.match(/^(\d{1,2}):(\d{2})$/);
            if (tp) {
                const hh = String(Math.min(23, parseInt(tp[1], 10))).padStart(2, '0');
                const mm = String(Math.min(59, parseInt(tp[2], 10))).padStart(2, '0');
                setWizardTime(`${hh}:${mm}`);
            } else {
                setWizardTime('09:00');
            }
            setWizardStaffId(d.staffId?.trim() ? String(d.staffId) : '');
            setWizardDeviceId(d.deviceId?.trim() ? String(d.deviceId) : '');
            setWizardServiceId(d.serviceId?.trim() ? String(d.serviceId) : '');
            setActiveTab('calendar');
            setShowNewAptWizard(true);
        };
        window.addEventListener('beauty-open-new-appointment-wizard-delayed', openWizard);
        return () => window.removeEventListener('beauty-open-new-appointment-wizard-delayed', openWizard);
    }, []);

    return (
        <div className="flex h-full overflow-hidden relative" style={{ background: '#f7f6fb', fontFamily: 'inherit' }}>

            {isMobile && mobileNavOpen && (
                <button
                    type="button"
                    aria-label={tm('close')}
                    className="fixed inset-0 z-[55] bg-black/45 border-0 cursor-pointer"
                    onClick={() => setMobileNavOpen(false)}
                />
            )}

            {/* ── SIDEBAR (anket tam ekran açıkken gizlenir) ───────── */}
            {!surveyOverlayOpen && shellV2 && (
                <ClinicV2SideRail
                    activeTab={activeTab}
                    isMobile={isMobile}
                    mobileOpen={mobileNavOpen}
                    specialty={specialty}
                    onGoToManagement={
                        onRequestManagementAccess
                            ? () => {
                                onRequestManagementAccess();
                                if (isMobile) setMobileNavOpen(false);
                            }
                            : undefined
                    }
                    onSelect={(tabId) => {
                        setActiveTab(tabId);
                        if (isMobile) setMobileNavOpen(false);
                    }}
                />
            )}
            {!surveyOverlayOpen && !shellV2 && (
            <aside
                data-testid="clinic-classic-nav"
                data-palette={shell.id}
                data-font-family={menuFont.family}
                data-font-size={menuFont.size}
                className={`flex flex-col transition-all duration-200 ease-out ${
                    isMobile ? 'fixed inset-y-0 left-0 z-[60] shadow-2xl' : 'shrink-0'
                }`}
                style={{
                    width: isMobile ? SIDEBAR_W : collapsed ? COLLAPSED_W : SIDEBAR_W,
                    transform: isMobile && !mobileNavOpen ? 'translateX(-100%)' : undefined,
                    background: shell.sidebar,
                    borderRight: `1px solid ${shell.sidebarLine}`,
                    fontFamily: menuFont.stack,
                }}
            >
                {/* Brand */}
                <div
                    className="flex items-center shrink-0 overflow-hidden"
                    style={{ height: 52, padding: collapsed ? '0 14px' : '0 16px', borderBottom: `1px solid ${shell.sidebarLine}` }}
                >
                    <div
                        className="flex items-center justify-center shrink-0"
                        style={{
                            width: 28,
                            height: 28,
                            background: specialty === 'dental' ? '#0ea5e9' : shell.accent,
                            borderRadius: 6,
                        }}
                    >
                        {specialty === 'dental' ? <Smile size={14} color="#fff" /> : <Sparkles size={14} color={shell.onAccent} />}
                    </div>
                    {showNavText && (
                        <div className="ml-2.5 min-w-0">
                            <p style={{ color: shell.text, fontWeight: 800, fontSize: menuPx(13), lineHeight: 1.2, letterSpacing: '-0.01em' }}>
                                {specialty === 'dental' ? tm('bShellBrandTitleDental') : tm('bShellBrandTitle')}
                            </p>
                            <p style={{ color: shell.muted, fontWeight: 700, fontSize: menuPx(9), letterSpacing: '0.15em', textTransform: 'uppercase' }}>
                                {specialty === 'dental' ? tm('bShellBrandSubtitleDental') : tm('bShellBrandSubtitle')}
                            </p>
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={() => (isMobile ? setMobileNavOpen(false) : setCollapsed(c => !c))}
                        className="ml-auto shrink-0 flex items-center justify-center transition-colors"
                        style={{ width: 24, height: 24, borderRadius: 4, color: shell.icon }}
                        onMouseEnter={e => (e.currentTarget.style.color = shell.iconHover)}
                        onMouseLeave={e => (e.currentTarget.style.color = shell.icon)}
                        aria-label={isMobile ? tm('close') : undefined}
                    >
                        {isMobile ? <X size={14} /> : collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
                    </button>
                </div>

                {/* Nav */}
                <nav className="flex-1 overflow-y-auto py-3" style={{ scrollbarWidth: 'none' }}>
                    {MENU_GROUPS.map(group => (
                        <div key={group.title} style={{ marginBottom: 16 }}>
                            {showNavText && (
                                <p style={{
                                    color: shell.group, fontWeight: 800,
                                    fontSize: menuPx(9), letterSpacing: '0.18em', textTransform: 'uppercase',
                                    padding: '0 16px', marginBottom: 4,
                                }}>
                                    {group.title}
                                </p>
                            )}
                            {group.items.map(item => {
                                const active = activeTab === item.id;
                                const Icon = item.icon;
                                return (
                                    <button
                                        key={item.id}
                                        onClick={() => {
                                            setActiveTab(item.id);
                                            if (isMobile) setMobileNavOpen(false);
                                        }}
                                        title={!showNavText ? item.label : undefined}
                                        style={{
                                            display: 'flex', alignItems: 'center',
                                            width: '100%', padding: !showNavText ? '7px 0' : '7px 12px',
                                            marginBottom: 1,
                                            justifyContent: !showNavText ? 'center' : 'flex-start',
                                            gap: 9,
                                            background: active ? shell.accent : 'transparent',
                                            borderTop: 'none',
                                            borderRight: 'none',
                                            borderBottom: 'none',
                                            borderLeft: active ? `2px solid ${shell.accentEdge}` : '2px solid transparent',
                                            color: active ? shell.onAccent : shell.item,
                                            fontSize: menuPx(13), fontWeight: active ? 700 : 500,
                                            cursor: 'pointer', outline: 'none',
                                            transition: 'background 0.12s, color 0.12s',
                                        }}
                                        onMouseEnter={e => {
                                            if (!active) {
                                                e.currentTarget.style.background = shell.focusRing;
                                                e.currentTarget.style.color = shell.itemHover;
                                            }
                                        }}
                                        onMouseLeave={e => {
                                            if (!active) {
                                                e.currentTarget.style.background = 'transparent';
                                                e.currentTarget.style.color = shell.item;
                                            }
                                        }}
                                    >
                                        <Icon size={15} style={{ flexShrink: 0, opacity: active ? 1 : 0.7 }} />
                                        {showNavText && <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>}
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </nav>

                {onRequestManagementAccess && (
                    <div
                        style={{
                            padding: showNavText ? '8px 10px 10px' : '8px 6px 10px',
                            flexShrink: 0,
                            borderTop: `1px solid ${shell.sidebarLine}`,
                        }}
                    >
                        <button
                            type="button"
                            data-testid="clinic-classic-go-to-management"
                            onClick={() => {
                                onRequestManagementAccess();
                                if (isMobile) setMobileNavOpen(false);
                            }}
                            title={tm('goToManagement')}
                            aria-label={tm('goToManagement')}
                            style={{
                                display: 'flex', alignItems: 'center',
                                width: '100%', padding: !showNavText ? '10px 0' : '10px 12px',
                                justifyContent: !showNavText ? 'center' : 'flex-start',
                                gap: 9,
                                background: shell.accent,
                                border: `1px solid ${shell.accentEdge}`,
                                borderRadius: 8,
                                color: shell.onAccent,
                                fontSize: menuPx(13), fontWeight: 800,
                                cursor: 'pointer', outline: 'none',
                                transition: 'filter 0.12s',
                            }}
                            onMouseEnter={e => {
                                e.currentTarget.style.filter = 'brightness(1.08)';
                            }}
                            onMouseLeave={e => {
                                e.currentTarget.style.filter = 'none';
                            }}
                        >
                            <LayoutGrid size={15} style={{ flexShrink: 0 }} />
                            {showNavText && (
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {tm('goToManagement')}
                                </span>
                            )}
                        </button>
                    </div>
                )}

                {/* User */}
                <div style={{ borderTop: `1px solid ${shell.sidebarLine}`, padding: '10px 12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{
                            width: 30, height: 30, background: shell.accent, borderRadius: 6,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: shell.onAccent, fontWeight: 800, fontSize: menuPx(12), flexShrink: 0,
                        }}>C</div>
                        {showNavText && (
                            <>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <p style={{ color: shell.text, fontWeight: 700, fontSize: menuPx(12), lineHeight: 1.3 }}>{tm('bShellUserAdmin')}</p>
                                    <p style={{ color: shell.muted, fontSize: menuPx(10), fontWeight: 600 }}>{tm('bShellRoleAdmin')}</p>
                                </div>
                                <button style={{ color: shell.icon, flexShrink: 0 }}>
                                    <Settings2 size={13} />
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </aside>
            )}

            {/* ── MAIN ────────────────────────────────────────────── */}
            <div className="flex flex-col flex-1 overflow-hidden min-w-0">

                {/* Header */}
                {!surveyOverlayOpen && (
                <header
                    className="flex items-center justify-between shrink-0 gap-2"
                    style={{
                        height: 52, background: '#fff',
                        borderBottom: '1px solid #e5e7eb',
                        padding: isMobile ? '0 10px' : '0 20px',
                    }}
                >
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                        {isMobile && (
                            <button
                                type="button"
                                onClick={() => setMobileNavOpen(true)}
                                className="flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 shadow-sm h-11 w-11 min-h-[44px] min-w-[44px]"
                                aria-label={tm('mainMenu')}
                                title={tm('mainMenu')}
                            >
                                <Menu size={20} aria-hidden />
                            </button>
                        )}
                        <span className="truncate min-w-0" style={{ fontWeight: 800, fontSize: 15, color: '#111827', letterSpacing: '-0.01em' }}>
                            {PAGE_TITLES[activeTab] ?? activeTab}
                        </span>
                        <span className="hidden sm:inline-flex shrink-0 items-center gap-1.5 font-bold text-[10px] uppercase tracking-wide text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden />
                            {tm('bShellSystemActive')}
                        </span>
                    </div>

                    <div className="flex items-center gap-2 justify-end min-w-0 overflow-x-auto whitespace-nowrap">
                        {clinicSessionBar && (
                            <>
                                <FirmSelector triggerVariant="clinic" />
                                <BeautyShellClockButton
                                    onOpen={clinicSessionBar.onOpenClockModal}
                                    locale={beautyShellLocale(language)}
                                />
                                <button
                                    type="button"
                                    onClick={clinicSessionBar.onLogout}
                                    title={t.logout}
                                    aria-label={t.logout}
                                    className="flex items-center justify-center h-8 w-8 sm:w-9 rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-600 hover:text-red-700 shadow-sm shrink-0"
                                >
                                    <LogOut size={15} aria-hidden />
                                </button>
                            </>
                        )}
                        {/* Search */}
                        <div className="relative hidden lg:block">
                            <Search
                                size={14}
                                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }}
                            />
                            <input
                                type="text"
                                placeholder={tm('bShellHeaderSearch')}
                                style={{
                                    paddingLeft: 30, paddingRight: 12, height: 32,
                                    background: '#f9fafb', border: '1px solid #e5e7eb',
                                    borderRadius: 6, fontSize: 12, fontWeight: 500, color: '#374151',
                                    width: 220, outline: 'none',
                                }}
                                onFocus={e => { e.currentTarget.style.borderColor = shell.accent; e.currentTarget.style.boxShadow = `0 0 0 2px ${shell.focusRing}`; }}
                                onBlur={e => { e.currentTarget.style.borderColor = '#e5e7eb'; e.currentTarget.style.boxShadow = 'none'; }}
                            />
                        </div>

                        {/* Bell */}
                        <button
                            className="relative flex items-center justify-center"
                            style={{ width: 32, height: 32, borderRadius: 6, background: '#f9fafb', border: '1px solid #e5e7eb', color: '#6b7280', cursor: 'pointer' }}
                        >
                            <Bell size={14} />
                            <span style={{ position: 'absolute', top: 6, right: 6, width: 6, height: 6, background: '#ef4444', borderRadius: '50%', border: '1.5px solid #fff' }} />
                        </button>

                        <ClinicShellLanguageCluster
                            onOpenLanguage={() => setShowLanguageModal(true)}
                            onGoToManagement={onRequestManagementAccess}
                        />
                    </div>
                </header>
                )}

                {/* Content — min-h-0 + overflow-y-auto so long pages (e.g. Hizmetler grid) can scroll inside the shell */}
                <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                    <Suspense fallback={<ClinicInnerSpinner />}>
                    {activeTab === 'dashboard' && (
                        <div className="h-full min-h-0">
                            <ClinicDashboard />
                        </div>
                    )}
                    {activeTab === CLINIC_BOARD_SHELL_TAB_ID && (
                        <div className="h-full min-h-0">
                            <ClinicBoardPage onOpenShareSlots={() => setActiveTab(SHARE_OPEN_SLOTS_TAB_ID)} />
                        </div>
                    )}
                    {activeTab === SHARE_OPEN_SLOTS_TAB_ID && (
                        <div className="h-full min-h-0">
                            <ShareOpenSlotsPage
                                onBack={() => setActiveTab(CLINIC_BOARD_SHELL_TAB_ID)}
                                onOpenConnect={() => setActiveTab('clinic_ops')}
                            />
                        </div>
                    )}
                    {activeTab === 'calendar' && <SmartScheduler />}
                    {activeTab === 'doctor_screen' && <DoctorScreen />}
                    {activeTab === 'clients' && (
                        beautyClientDetailId ? (
                            <ClientCustomerDetailPage
                                customerId={beautyClientDetailId}
                                onBack={() => setBeautyClientDetailId(null)}
                            />
                        ) : (
                            <ClientCRM onOpenCustomer={id => setBeautyClientDetailId(id)} />
                        )
                    )}
                    {activeTab === 'packages' && <PackageManagement />}
                    {activeTab === 'services' && <ServiceManagement />}
                    {activeTab === 'service_recipes' && <ServiceRecipeManagement />}
                    {activeTab === 'staff' && <StaffManagement />}
                    {activeTab === 'devices' && <DeviceManagement />}
                    {activeTab === 'surveys' && canAccessBeautyTab(hasPermission, 'surveys', beautyRoleHint) && (
                        <SatisfactionSurveyManagement
                            onOpenSurveyReport={() => {
                                setReportInitialTab('beauty-survey-report');
                                setActiveTab('reports');
                            }}
                        />
                    )}
                    {activeTab === 'leads' && (!shellV2 || crmMenuOn) && <LeadManagement />}
                    {activeTab === 'expenses' && <ExpenseManagement />}
                    {activeTab === 'reports' && (
                        <div className="h-full min-h-[min(100dvh,1200px)] min-w-0">
                            <ReportsModule
                                sales={sales}
                                products={products}
                                initialBusinessType="beauty"
                                initialReportTab={reportInitialTab}
                            />
                        </div>
                    )}
                    {activeTab === CLINIC_REPORT_CENTER_TAB && (
                        <div className="h-full min-h-0 min-w-0">
                            <ClinicReportCenter onOpenAllReports={() => setActiveTab(GENERAL_REPORTS_TAB)} />
                        </div>
                    )}
                    {activeTab === 'clinic_ops' && (shellV2 ? <ClinicV2SettingsShell /> : <ClinicOperationsHub />)}
                    {activeTab === CLINIC_V2_INBOX_TAB_ID && shellV2 && (
                        <div className="h-full min-h-0">
                            <ClinicV2Inbox />
                        </div>
                    )}
                    {activeTab === 'dental_chart' && <DentalChartScreen />}
                    {activeTab === 'physio_body' && <PhysioBodyScreen />}
                    {activeTab === 'obstetrics' && <ObstetricsScreen />}
                    {activeTab === 'dietitian' && <DietitianScreen />}
                    </Suspense>
                </main>
            </div>

            {activeTab === 'product_sales' && createPortal(
                <div
                    style={getZoomCompensatedFullscreenStyle({
                        zIndex: 100000,
                        background: '#f7f6fb',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                    })}
                >
                    <div style={{ flex: 1, minHeight: 0, minWidth: 0, width: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        <Suspense fallback={<ClinicInnerSpinner />}>
                        <AppointmentPOS
                            initialTab="products"
                            salesMode="products_only"
                            onSelectAppointment={() => { /* product_sales modunda in-progress paneli yok */ }}
                            onBack={() => setActiveTab('dashboard')}
                        />
                        </Suspense>
                    </div>
                </div>,
                document.body
            )}

            {showLanguageModal && (
                <LanguageSelectionModal
                    onClose={() => setShowLanguageModal(false)}
                    rtlMode={rtlMode}
                    setRtlMode={setRtlMode}
                />
            )}

            <RetailExFlatModal
                open={showNewAptWizard}
                onClose={() => setShowNewAptWizard(false)}
                title={tm('bNewAptWizardTitle')}
                subtitle={tm('bNewAptWizardSubtitle')}
                headerIcon={<Calendar size={20} />}
                cancelLabel={tm('cancel')}
                confirmLabel={tm('bNewAptWizardOpenPos')}
                onConfirm={() => {
                    const dateYmd = wizardDate.trim() || formatLocalYmd(new Date());
                    const timeRaw = wizardTime.trim().slice(0, 5) || '09:00';
                    const staffId = wizardStaffId.trim();
                    const deviceId = wizardDeviceId.trim();
                    const serviceId = wizardServiceId.trim();
                    setShowNewAptWizard(false);
                    setActiveTab('calendar');
                    /** SmartScheduler useEffect dinleyicisi mount olduktan sonra */
                    window.setTimeout(() => {
                        window.dispatchEvent(
                            new CustomEvent('beauty-open-new-appointment', {
                                detail: {
                                    dateYmd,
                                    time: timeRaw,
                                    staffId: staffId || undefined,
                                    deviceId: deviceId || undefined,
                                    serviceId: serviceId || undefined,
                                },
                            })
                        );
                    }, 0);
                }}
                confirmDisabled={!wizardDate.trim()}
            >
                <div className="flex flex-col gap-4">
                    <label className="flex flex-col gap-1.5">
                        <RetailExFlatFieldLabel>{tm('date')}</RetailExFlatFieldLabel>
                        <input
                            type="date"
                            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:border-violet-400"
                            value={wizardDate}
                            onChange={e => setWizardDate(e.target.value)}
                        />
                    </label>
                    <label className="flex flex-col gap-1.5">
                        <RetailExFlatFieldLabel>{tm('time')}</RetailExFlatFieldLabel>
                        <input
                            type="time"
                            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:border-violet-400"
                            value={wizardTime}
                            onChange={e => setWizardTime(e.target.value)}
                        />
                    </label>
                    <label className="flex flex-col gap-1.5">
                        <RetailExFlatFieldLabel>{tm('bNewAptWizardStaff')}</RetailExFlatFieldLabel>
                        <select
                            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:border-violet-400 bg-white"
                            value={wizardStaffId}
                            onChange={e => setWizardStaffId(e.target.value)}
                        >
                            <option value="">—</option>
                            {specialists.filter(s => s.is_active !== false).map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                        </select>
                    </label>
                    <label className="flex flex-col gap-1.5">
                        <RetailExFlatFieldLabel>{tm('bNewAptWizardDevice')}</RetailExFlatFieldLabel>
                        <select
                            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:border-violet-400 bg-white"
                            value={wizardDeviceId}
                            onChange={e => setWizardDeviceId(e.target.value)}
                        >
                            <option value="">—</option>
                            {devices.filter(d => d.is_active !== false).map(d => (
                                <option key={d.id} value={d.id}>{d.name}</option>
                            ))}
                        </select>
                    </label>
                </div>
            </RetailExFlatModal>
        </div>
    );
}

export default function BeautyModule(props: BeautyModuleProps) {
    return (
        <ClinicErpSpecialtyProvider>
            <BeautyModuleShell {...props} />
        </ClinicErpSpecialtyProvider>
    );
}
