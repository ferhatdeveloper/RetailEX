import { create } from 'zustand';
import { AppointmentStatus } from '../../../types/beauty';
import type {
    BeautyAppointment, BeautySpecialist, BeautyService,
    BeautyPackage, BeautyDevice, BeautyLead, BeautyBodyRegion,
    BeautyCustomer, BeautyPackagePurchase,
} from '../../../types/beauty';
import { beautyService } from '../../../services/beautyService';
import { categoryAPI } from '../../../services/api/masterData';
import { logger } from '../../../services/loggingService';
import { formatLocalYmd } from '../../../utils/dateLocal';
import { ERP_SETTINGS } from '../../../services/postgres';
import {
    beautyCustomersNeedAppointmentStats,
    shouldSkipBeautyCustomersLoad,
    type BeautyCustomersLoadOpts,
} from '../../../utils/beautyCustomersLoadSkip';
import { stampClinicAppointmentDisplayNames } from '../../../utils/clinicAppointmentDisplayNames';
import {
    normalizeBeautyCategoryCatalog,
    type BeautyCategoryNameSource,
} from '../beautyServiceCategoryUtils';

/** Stale loadServices yanıtlarının boş listeyle üzerine yazmasını önler. */
let servicesLoadSeq = 0;
/** Aralık yükü / fiş kapanışı stale yanıtının yeni aralığı ezmesini önler. */
let appointmentsRangeLoadSeq = 0;

/** Katalog / müşteri yükleyicileri: `{ force: true }` veya `true` yeniden çeker. */
export type BeautyCatalogLoadOpts = { force?: boolean };

export type { BeautyCustomersLoadOpts };

/** Randevu yazımı sonrası otomatik aralık yenilemesini atlamak için. */
export type BeautyAppointmentWriteOpts = { skipReload?: boolean };

function catalogLoadForced(opts?: BeautyCatalogLoadOpts | boolean): boolean {
    return opts === true || (typeof opts === 'object' && opts != null && opts.force === true);
}

const TERMINAL_APPOINTMENT_STATUS = new Set([
    'completed',
    'closed',
    'cancelled',
    'canceled',
    'no_show',
    'no-show',
    'void',
]);

/**
 * Hizmet satış fişi yazılmış ama takvimde açık kalmış randevuyu tamamlar.
 * Yeni kasa veya fatura satırı açmaz. Peşinat fişi tek başına kapatmaz.
 */
async function closeAppointmentsWithPostedServiceSale(
    appointments: BeautyAppointment[],
): Promise<BeautyAppointment[]> {
    const openIds = appointments
        .map((row) => String(row.id ?? '').trim())
        .filter((id, index) => {
            if (!id) return false;
            const status = String(appointments[index]?.status ?? '').trim().toLowerCase();
            return !TERMINAL_APPOINTMENT_STATUS.has(status);
        });
    let closedIds: string[] = [];
    if (openIds.length > 0) {
        try {
            closedIds = await beautyService.appointmentIdsWithPostedServiceSale(openIds);
        } catch (error) {
            logger.warn('BeautyStore', 'hizmet fişi okunamadı', error);
        }
    }
    const healed = new Set<string>();
    await Promise.all(closedIds.map(async (id) => {
        try {
            const row = appointments.find((item) => String(item.id ?? '').trim() === id);
            const total = Math.max(0, Number(row?.total_price) || 0);
            const deposit = Math.max(0, Number(row?.deposit_amount) || 0);
            const already = Math.max(0, Number(row?.remainder_paid_amount) || 0);
            await beautyService.updateAppointment(id, {
                status: AppointmentStatus.COMPLETED,
                remainder_paid_amount: Math.max(already, Math.max(0, total - deposit)),
            });
            healed.add(id);
        } catch (error) {
            logger.warn('BeautyStore', 'hizmet fişi kapanışı yazılamadı', error);
        }
    }));
    const linkAnchors = new Set(closedIds);
    for (const row of appointments) {
        const status = String(row.status ?? '').trim().toLowerCase();
        const id = String(row.id ?? '').trim();
        if (!id) continue;
        if (status === 'completed' || status === 'closed' || healed.has(id)) linkAnchors.add(id);
    }
    for (const id of linkAnchors) {
        const anchor = appointments.find((row) => String(row.id ?? '').trim() === id);
        if (!anchor) continue;
        const group = String(anchor.sale_group_id ?? '').trim();
        const customer = String(anchor.customer_id ?? anchor.client_id ?? '').trim();
        const date = String(anchor.appointment_date ?? anchor.date ?? '').slice(0, 10);
        const time = String(anchor.appointment_time ?? anchor.time ?? '').slice(0, 5);
        const service = String(anchor.service_id ?? '').trim();
        const hasOpenLink = appointments.some((row) => {
            const rowId = String(row.id ?? '').trim();
            if (!rowId || rowId === id) return false;
            const rowStatus = String(row.status ?? '').trim().toLowerCase();
            if (TERMINAL_APPOINTMENT_STATUS.has(rowStatus) || healed.has(rowId)) return false;
            const rowGroup = String(row.sale_group_id ?? '').trim();
            if (group && rowGroup === group) return true;
            const rowCustomer = String(row.customer_id ?? row.client_id ?? '').trim();
            const rowDate = String(row.appointment_date ?? row.date ?? '').slice(0, 10);
            const rowTime = String(row.appointment_time ?? row.time ?? '').slice(0, 5);
            const rowService = String(row.service_id ?? '').trim();
            return Boolean(customer && customer === rowCustomer && date && date === rowDate && time && time === rowTime && service && service === rowService);
        });
        if (!hasOpenLink && !closedIds.includes(id)) continue;
        try {
            const linked = await beautyService.completeLinkedReservationsForGreen(id);
            for (const rowId of linked) healed.add(rowId);
        } catch (error) {
            logger.warn('BeautyStore', 'bağlı rezervasyon durumu yazılamadı', error);
        }
    }
    if (healed.size === 0) return appointments;
    return appointments.map((row) => (
        healed.has(String(row.id ?? '').trim())
            ? { ...row, status: AppointmentStatus.COMPLETED }
            : row
    ));
}

function patchAppointmentRow(
    appointments: BeautyAppointment[],
    id: string,
    data: Partial<BeautyAppointment>,
): BeautyAppointment[] {
    const target = String(id ?? '').trim();
    if (!target) return appointments;
    return appointments.map((row) => (
        String(row.id ?? '').trim() === target ? { ...row, ...data } : row
    ));
}

interface BeautyState {
    // Data
    appointments:       BeautyAppointment[];
    specialists:        BeautySpecialist[];
    services:           BeautyService[];
    packages:           BeautyPackage[];
    devices:            BeautyDevice[];
    leads:              BeautyLead[];
    bodyRegions:        BeautyBodyRegion[];
    customers:          BeautyCustomer[];
    /** Kategori kodu → kayıtlı ad. Randevu/POS çipleri bu katalogdan okur. */
    serviceCategoryCatalog: BeautyCategoryNameSource[];
    isLoading:          boolean;
    error:              string | null;
    /** Boş başarılı katalog da yüklendi sayılır; klinik her seferinde yeniden çekmesin. */
    specialistsLoaded:  boolean;
    servicesLoaded:     boolean;
    devicesLoaded:      boolean;
    customersLoaded:    boolean;
    /** Tam randevu agregatı yüklendiyse true; hafif listede false. */
    customersAppointmentStatsLoaded: boolean;
    packagesLoaded:     boolean;
    /** Son yüklenen randevu aralığı (yenileme / kayıt sonrası aynı görünümü korumak için). */
    lastAppointmentRange: { start: string; end: string } | null;
    /**
     * Paket → hizmet × personel × yüzde satırları. 177 migration global
     * `service_staff_commissions` tablosunu kullanır; paket başına hangi
     * eşleşmelerin pakete eklendiğini client tarafında tutuyoruz (paket_id
     * bağlamı olmadan da commission hesaplanabilir).
     */
    packageCommissions: Record<string, Array<{
        service_id: string;
        staff_id: string;
        percent: number;
    }>>;

    // Appointment actions
    loadAppointments:       (date: string) => Promise<void>;
    loadAppointmentsInRange:(start: string, end: string) => Promise<void>;
    createAppointment:      (data: Partial<BeautyAppointment>, opts?: BeautyAppointmentWriteOpts) => Promise<string>;
    updateAppointment:      (id: string, data: Partial<BeautyAppointment>, opts?: BeautyAppointmentWriteOpts) => Promise<void>;
    updateAppointmentStatus:(id: string, status: AppointmentStatus, opts?: BeautyAppointmentWriteOpts) => Promise<void>;
    deleteUnpaidAppointments: (
        ids: string[],
        opts?: { remainingAppointmentIds?: string[] },
    ) => Promise<string[]>;

    // Specialist actions
    loadSpecialists:    (opts?: BeautyCatalogLoadOpts | boolean) => Promise<void>;
    createSpecialist:   (data: Partial<BeautySpecialist>) => Promise<void>;
    updateSpecialist:   (id: string, data: Partial<BeautySpecialist>) => Promise<void>;
    toggleSpecialist:   (id: string, active: boolean) => Promise<void>;

    // Service actions
    loadServices:       (opts?: BeautyCatalogLoadOpts | boolean) => Promise<void>;
    loadServiceCategoryCatalog: () => Promise<void>;
    createService:      (data: Partial<BeautyService>) => Promise<void>;
    updateService:      (id: string, data: Partial<BeautyService>) => Promise<void>;
    deleteService:      (id: string) => Promise<void>;

    // Package actions
    loadPackages:       (opts?: BeautyCatalogLoadOpts | boolean) => Promise<void>;
    createPackage:      (data: Partial<BeautyPackage>) => Promise<string>;
    updatePackage:      (id: string, data: Partial<BeautyPackage>) => Promise<void>;
    deletePackage:      (id: string, opts?: { signal?: AbortSignal }) => Promise<void>;
    /**
     * Bir pakete (veya taslak pakete) hizmet × personel × yüzde satırı ekler.
     * 177 migration global `service_staff_commissions` tablosunu yazar; liste
     * client state'te paket_id başına gruplanır.
     * `pkgId === null` ise henüz paket kaydedilmemiş taslak ekleme yapılır
     * (form state'inden ayrı bir taslak listesi olarak tutulur).
     */
    addPackageCommissionRow: (
        pkgId: string | null,
        row: { service_id: string; staff_id: string; percent: number },
    ) => Promise<void>;
    removePackageCommissionRow: (
        pkgId: string | null,
        idx: number,
    ) => Promise<void>;
    updatePackageCommissionRow: (
        pkgId: string | null,
        idx: number,
        percent: number,
    ) => Promise<void>;
    /**
     * Mevcut paket için kaydedilmiş yüzdeleri yükler. Henüz DB'de paket
     * başına bir eşleme yok; bu fonksiyon yalnızca `pkgId` null değilse ve
     * DB'de commission satırı varsa getirir, yoksa boş liste döner.
     */
    loadPackageCommissions: (pkgId: string) => Promise<void>;

    // Device actions
    loadDevices:        (opts?: BeautyCatalogLoadOpts | boolean) => Promise<void>;
    createDevice:       (data: Partial<BeautyDevice>) => Promise<void>;
    updateDevice:       (id: string, data: Partial<BeautyDevice>) => Promise<void>;

    // Lead actions
    loadLeads:          () => Promise<void>;
    createLead:         (data: Partial<BeautyLead>) => Promise<void>;
    updateLead:         (id: string, data: Partial<BeautyLead>) => Promise<void>;
    convertLead:        (leadId: string) => Promise<void>;

    // Customer actions
    loadCustomers:      (opts?: BeautyCustomersLoadOpts | boolean) => Promise<void>;
    createCustomer:     (data: Partial<BeautyCustomer>) => Promise<void>;
    updateCustomer:     (id: string, data: Partial<BeautyCustomer>) => Promise<void>;

    // Static data
    loadBodyRegions:    () => Promise<void>;
}

export const useBeautyStore = create<BeautyState>()((set, get) => ({
    appointments:   [],
    specialists:    [],
    services:       [],
    packages:       [],
    devices:        [],
    leads:          [],
    bodyRegions:    [],
    customers:      [],
    serviceCategoryCatalog: [],
    isLoading:      false,
    error:          null,
    specialistsLoaded: false,
    servicesLoaded:    false,
    devicesLoaded:     false,
    customersLoaded:   false,
    customersAppointmentStatsLoaded: false,
    packagesLoaded:    false,
    lastAppointmentRange: null,
    packageCommissions: {},

    // -------------------------------------------------------------------------
    // Appointments
    // -------------------------------------------------------------------------
    loadAppointmentsInRange: async (start, end) => {
        const seq = ++appointmentsRangeLoadSeq;
        set({ isLoading: true, error: null, lastAppointmentRange: { start, end } });
        try {
            let appointments = await beautyService.getAppointmentsInRange(start, end);
            if (seq !== appointmentsRangeLoadSeq) return;
            // Takvim hemen açılsın; hizmet fişi kapanışı arkada sürer, isLoading tutulmaz.
            set({ appointments, isLoading: false });
            appointments = await closeAppointmentsWithPostedServiceSale(appointments);
            if (seq !== appointmentsRangeLoadSeq) return;
            set({ appointments });
        } catch (e: any) {
            if (seq !== appointmentsRangeLoadSeq) return;
            set({ error: e?.message || String(e) });
        } finally {
            if (seq === appointmentsRangeLoadSeq) set({ isLoading: false });
        }
    },

    loadAppointments: async (date) => {
        await get().loadAppointmentsInRange(date, date);
    },

    createAppointment: async (data, opts) => {
        try {
            const createdId = await beautyService.createAppointment(data);
            if (opts?.skipReload) {
                const id = String(createdId ?? '').trim();
                if (id) {
                    set((state) => {
                        const exists = state.appointments.some((row) => String(row.id ?? '').trim() === id);
                        const nextRow = stampClinicAppointmentDisplayNames(
                            [{ ...data, id } as BeautyAppointment],
                            {
                                customers: state.customers,
                                services: state.services,
                                specialists: state.specialists,
                            },
                        )[0];
                        return {
                            appointments: exists
                                ? patchAppointmentRow(state.appointments, id, nextRow)
                                : [...state.appointments, nextRow],
                        };
                    });
                }
                return createdId;
            }
            const r = get().lastAppointmentRange;
            const fallback = data.date ?? data.appointment_date ?? formatLocalYmd(new Date());
            if (r) await get().loadAppointmentsInRange(r.start, r.end);
            else await get().loadAppointmentsInRange(fallback, fallback);
            return createdId;
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createAppointment', e);
            throw e;
        }
    },

    updateAppointment: async (id, data, opts) => {
        try {
            await beautyService.updateAppointment(id, data);
            if (opts?.skipReload) {
                set((state) => ({
                    appointments: patchAppointmentRow(state.appointments, id, data),
                }));
                return;
            }
            const r = get().lastAppointmentRange;
            const fallback = data.date ?? data.appointment_date ?? formatLocalYmd(new Date());
            if (r) await get().loadAppointmentsInRange(r.start, r.end);
            else await get().loadAppointmentsInRange(fallback, fallback);
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateAppointment', e, { id });
            throw e;
        }
    },

    updateAppointmentStatus: async (id, status, opts) => {
        try {
            const updatedAt = new Date().toISOString();
            await beautyService.updateAppointmentStatus(id, status);
            // Anlık KPI / liste güncellemesi (dashboard vb.)
            set((state) => ({
                appointments: state.appointments.map(a => a.id === id ? { ...a, status, updated_at: updatedAt } : a),
            }));
            if (opts?.skipReload) return;
            // Sunucu ile hizala — ClinicDashboard KPI ve takvim yenilensin
            const r = get().lastAppointmentRange;
            if (r) await get().loadAppointmentsInRange(r.start, r.end);
            else await get().loadAppointments(formatLocalYmd(new Date()));
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateAppointmentStatus', e, { id, status });
            throw e;
        }
    },

    deleteUnpaidAppointments: async (ids, opts) => {
        try {
            const result = await beautyService.deleteUnpaidAppointments(ids, opts);
            const deleted = new Set((result.deletedIds || []).map((id) => String(id)));
            set((state) => ({
                appointments: state.appointments.filter((row) => !deleted.has(String(row.id ?? ''))),
            }));
            const r = get().lastAppointmentRange;
            if (r) await get().loadAppointmentsInRange(r.start, r.end);
            else await get().loadAppointments(formatLocalYmd(new Date()));
            return result.deletedIds;
        } catch (e: any) {
            logger.crudError('BeautyStore', 'deleteUnpaidAppointments', e, { ids });
            throw e;
        }
    },

    // -------------------------------------------------------------------------
    // Specialists
    // -------------------------------------------------------------------------
    loadSpecialists: async (opts) => {
        if (!catalogLoadForced(opts) && get().specialistsLoaded) return;
        try {
            const specialists = await beautyService.getSpecialists();
            set({ specialists, specialistsLoaded: true });
        } catch (e: any) {
            set({ error: e?.message || String(e) });
        }
    },

    createSpecialist: async (data) => {
        try {
            await beautyService.createSpecialist(data);
            await get().loadSpecialists({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createSpecialist', e);
            throw e;
        }
    },

    updateSpecialist: async (id, data) => {
        try {
            await beautyService.updateSpecialist(id, data);
            await get().loadSpecialists({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateSpecialist', e, { id });
            throw e;
        }
    },

    toggleSpecialist: async (id, active) => {
        try {
            await beautyService.toggleSpecialist(id, active);
            set((state) => ({
                specialists: state.specialists.map(s => s.id === id ? { ...s, is_active: active } : s),
            }));
        } catch (e: any) {
            logger.crudError('BeautyStore', 'toggleSpecialist', e, { id, active });
            throw e;
        }
    },

    // -------------------------------------------------------------------------
    // Services
    // -------------------------------------------------------------------------
    loadServices: async (opts) => {
        if (!catalogLoadForced(opts) && get().servicesLoaded) return;
        const seq = ++servicesLoadSeq;
        set({ error: null });
        try {
            const firmNr = String(ERP_SETTINGS.firmNr ?? '').trim();
            if (import.meta.env.DEV) {
                console.log('[BeautyStore] loadServices firmNr=', firmNr || '(boş)');
            }
            const services = await beautyService.getServices();
            if (seq !== servicesLoadSeq) return;
            set({ services, servicesLoaded: true, error: null });
            await get().loadServiceCategoryCatalog();
        } catch (e: any) {
            if (seq !== servicesLoadSeq) return;
            set({ error: e?.message || String(e) });
        }
    },

    loadServiceCategoryCatalog: async () => {
        try {
            const rows = await categoryAPI.getCatalogForLabels();
            set({ serviceCategoryCatalog: normalizeBeautyCategoryCatalog(rows) });
        } catch (e: any) {
            logger.warn('BeautyStore', 'loadServiceCategoryCatalog failed', e);
        }
    },

    createService: async (data) => {
        try {
            await beautyService.createService(data);
            await get().loadServices({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createService', e);
            throw e;
        }
    },

    updateService: async (id, data) => {
        try {
            await beautyService.updateService(id, data);
            await get().loadServices({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateService', e, { id });
            throw e;
        }
    },

    deleteService: async (id) => {
        try {
            await beautyService.deleteService(id);
            set((state) => ({ services: state.services.filter(s => s.id !== id) }));
            await get().loadServices({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'deleteService', e, { id });
            throw e;
        }
    },

    // -------------------------------------------------------------------------
    // Packages
    // -------------------------------------------------------------------------
    loadPackages: async (opts) => {
        if (!catalogLoadForced(opts) && get().packagesLoaded) return;
        try {
            const packages = await beautyService.getPackages();
            set({ packages, packagesLoaded: true });
        } catch (e: any) {
            set({ error: e?.message || String(e) });
        }
    },

    createPackage: async (data) => {
        try {
            const newId = await beautyService.createPackage(data);
            await get().loadPackages({ force: true });
            return newId;
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createPackage', e);
            throw e;
        }
    },

    updatePackage: async (id, data) => {
        try {
            await beautyService.updatePackage(id, data);
            await get().loadPackages({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updatePackage', e, { id });
            throw e;
        }
    },

    deletePackage: async (id, opts) => {
        try {
            // UI zaten 8sn zırh uyguluyor; burada da ek bir güvenlik katmanı olarak
            // verilmemişse 6 sn içinde iptal et — modalın "takılı" hissi olmasın.
            const ac = opts?.signal ? null : new AbortController();
            const timer = ac ? setTimeout(() => ac.abort(), 6_000) : null;
            try {
                await beautyService.deletePackage(id, ac ? { signal: ac.signal } : opts);
            } finally {
                if (timer) clearTimeout(timer);
            }
            set((state) => ({
                packages: state.packages.filter(p => p.id !== id),
                packageCommissions: Object.fromEntries(
                    Object.entries(state.packageCommissions).filter(([k]) => k !== id),
                ),
            }));
            await get().loadPackages({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'deletePackage', e, { id });
            throw e;
        }
    },

    addPackageCommissionRow: async (pkgId, row) => {
        const sid = String(row.service_id ?? '').trim();
        const stid = String(row.staff_id ?? '').trim();
        if (!sid || !stid) return;
        const pct = Math.max(0, Math.min(100, Number(row.percent ?? 0) || 0));
        // 177 migration: yüzdeyi global service_staff_commissions tablosuna yaz
        try {
            if (pct <= 0) {
                await beautyService.deleteServiceStaffCommission(sid, stid).catch(() => undefined);
            } else {
                await beautyService.upsertServiceStaffCommission(sid, stid, pct);
            }
        } catch (e: any) {
            logger.crudError('BeautyStore', 'addPackageCommissionRow', e, { row });
            throw e;
        }
        // Paket başına listeyi client state'te güncelle
        if (pkgId == null) {
            // Taslak liste (henüz paket kaydedilmemiş)
            set((state) => {
                const draft = state.packageCommissions['__draft__'] ?? [];
                const exists = draft.some(
                    r => r.service_id === sid && r.staff_id === stid,
                );
                if (exists) return {};
                return { packageCommissions: { ...state.packageCommissions, '__draft__': [...draft, { service_id: sid, staff_id: stid, percent: pct }] } };
            });
        } else {
            set((state) => {
                const list = state.packageCommissions[pkgId] ?? [];
                const exists = list.some(
                    r => r.service_id === sid && r.staff_id === stid,
                );
                if (exists) return {};
                return { packageCommissions: { ...state.packageCommissions, [pkgId]: [...list, { service_id: sid, staff_id: stid, percent: pct }] } };
            });
        }
    },

    removePackageCommissionRow: async (pkgId, idx) => {
        type Row = { service_id: string; staff_id: string; percent: number };
        const key = pkgId == null ? '__draft__' : pkgId;
        let removed: Row | undefined;
        const currentList: Array<{ service_id: string; staff_id: string; percent: number }>
            = get().packageCommissions[key] ?? [];
        if (idx < 0 || idx >= currentList.length) return;
        removed = currentList[idx] as Row;
        set((state) => {
            const list = state.packageCommissions[key] ?? [];
            if (idx < 0 || idx >= list.length) return {};
            return {
                packageCommissions: {
                    ...state.packageCommissions,
                    [key]: list.filter((_, i) => i !== idx),
                },
            };
        });
        // DB'den de kaldır (yüzde > 0 ise — 177 migration)
        if (removed && Number(removed.percent) > 0) {
            try {
                await beautyService.deleteServiceStaffCommission(removed.service_id, removed.staff_id);
            } catch (e: any) {
                logger.crudError('BeautyStore', 'removePackageCommissionRow', e, { removed });
            }
        }
    },

    updatePackageCommissionRow: async (pkgId, idx, percent) => {
        type Row = { service_id: string; staff_id: string; percent: number };
        const key = pkgId == null ? '__draft__' : pkgId;
        const currentList: Array<{ service_id: string; staff_id: string; percent: number }>
            = get().packageCommissions[key] ?? [];
        if (idx < 0 || idx >= currentList.length) return;
        const next = Math.max(0, Math.min(100, Number(percent) || 0));
        const updated: Row = { ...(currentList[idx] as Row), percent: next };
        set((state) => {
            const list = state.packageCommissions[key] ?? [];
            if (idx < 0 || idx >= list.length) return {};
            return {
                packageCommissions: {
                    ...state.packageCommissions,
                    [key]: list.map((r, i) => i === idx ? { ...r, percent: next } : r),
                },
            };
        });
        try {
            if (Number(updated.percent) <= 0) {
                await beautyService.deleteServiceStaffCommission(updated.service_id, updated.staff_id);
            } else {
                await beautyService.upsertServiceStaffCommission(updated.service_id, updated.staff_id, Number(updated.percent));
            }
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updatePackageCommissionRow', e, { updated });
        }
    },

    loadPackageCommissions: async (pkgId) => {
        // 177 migration paket_id içermez; paket başına gösterim için client
        // state zaten dolu. Yine de taslak temizliği yapalım.
        if (!pkgId) return;
        set((state) => {
            if (!state.packageCommissions['__draft__']) return {};
            const next = { ...state.packageCommissions };
            delete next['__draft__'];
            return { packageCommissions: next };
        });
    },

    // -------------------------------------------------------------------------
    // Devices
    // -------------------------------------------------------------------------
    loadDevices: async (opts) => {
        if (!catalogLoadForced(opts) && get().devicesLoaded) return;
        try {
            const devices = await beautyService.getDevices();
            set({ devices, devicesLoaded: true });
        } catch (e: any) {
            set({ error: e?.message || String(e) });
        }
    },

    createDevice: async (data) => {
        try {
            await beautyService.createDevice(data);
            await get().loadDevices({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createDevice', e);
            throw e;
        }
    },

    updateDevice: async (id, data) => {
        try {
            await beautyService.updateDevice(id, data);
            await get().loadDevices({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateDevice', e, { id });
            throw e;
        }
    },

    // -------------------------------------------------------------------------
    // Leads
    // -------------------------------------------------------------------------
    loadLeads: async () => {
        try {
            const leads = await beautyService.getLeads();
            set({ leads });
        } catch (e: any) {
            set({ error: e?.message || String(e) });
        }
    },

    createLead: async (data) => {
        try {
            await beautyService.createLead(data);
            await get().loadLeads();
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createLead', e);
            throw e;
        }
    },

    updateLead: async (id, data) => {
        try {
            await beautyService.updateLead(id, data);
            await get().loadLeads();
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateLead', e, { id });
            throw e;
        }
    },

    convertLead: async (leadId) => {
        try {
            await beautyService.convertLeadToCustomer(leadId);
            await get().loadLeads();
            await get().loadCustomers({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'convertLead', e, { leadId });
            throw e;
        }
    },

    // -------------------------------------------------------------------------
    // Customers
    // -------------------------------------------------------------------------
    loadCustomers: async (opts) => {
        if (shouldSkipBeautyCustomersLoad(get(), opts)) return;
        const includeAppointmentStats = beautyCustomersNeedAppointmentStats(opts);
        try {
            const customers = await beautyService.getCustomers({ includeAppointmentStats });
            set({
                customers,
                customersLoaded: true,
                customersAppointmentStatsLoaded: includeAppointmentStats,
            });
        } catch (e: any) {
            set({ error: e?.message || String(e) });
        }
    },

    createCustomer: async (data) => {
        try {
            await beautyService.createCustomer(data);
            await get().loadCustomers({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'createCustomer', e);
            throw e;
        }
    },

    updateCustomer: async (id, data) => {
        try {
            await beautyService.updateCustomer(id, data);
            await get().loadCustomers({ force: true });
        } catch (e: any) {
            logger.crudError('BeautyStore', 'updateCustomer', e, { id });
            throw e;
        }
    },

    // -------------------------------------------------------------------------
    // Body Regions (static)
    // -------------------------------------------------------------------------
    loadBodyRegions: async () => {
        try {
            const bodyRegions = await beautyService.getBodyRegions();
            set({ bodyRegions });
        } catch (e: any) {
            set({ error: e?.message || String(e) });
        }
    },
}));
