import { v4 as uuidv4 } from 'uuid';
import { toast } from 'sonner';
import type { Sale, SaleItem } from '../core/types/models';
// 16.10.2026 — Beauty POS finalize adımında açık müşteri avanslarını
// otomatik olarak bu sales fişine bağlamak için kullanılır (kalıcı çözüm).
import { applyOpenAdvancesToSale } from './avansService';
import { shouldUseTenantPostgrestApi } from '../config/postgrest.config';
import { widenDailyReportQueryRange } from '../utils/dailySalesDetailRows';
import {
    BEAUTY_CANCEL_APPOINTMENT_WHERE_SQL,
    BEAUTY_CANCEL_SALES_WHERE_SQL,
    beautyCancelSqlArgsFromRow,
    type BeautyCancelSqlArgs,
} from '../utils/beautyAppointmentCancel';
import { beautyCancelledMainSaleFiches } from '../utils/beautyCancelCashReversal';
import {
    isAppointmentPrimaryKeyConflict,
    resolveBeautyAppointmentId,
} from '../utils/appointmentInsertConflict';
import { appointmentIdsClosedByServiceSale } from '../utils/beautyPosCheckoutStatus';
import { appointmentIdsClosedByOrphanPaidVisit } from '../utils/beautyPaidVisitClose';
import {
    appointmentPaymentCollected,
    saleLinkedAppointmentIds,
    unpaidDeleteSaleCollected,
    type UnpaidAppointmentSaleRow,
} from '../utils/beautyUnpaidAppointmentDelete';
import { completeLinkedReservationsForGreen as syncLinkedReservationGreenStatus } from './beautyReservationStatusSync';
import {
    BEAUTY_APPT_NOTES_OR_CHUNK,
    chunkBeautyAppointmentNotesOrFilters,
} from '../utils/beautyAppointmentNotesOrFilter';
import { isBeautyServiceCatalogActive } from '../utils/beautyServiceCatalog';
import {
    BEAUTY_APPOINTMENT_RANGE_SELECT,
    BEAUTY_CANCELLED_RECEIPT_SELECT,
    BEAUTY_DEVICES_CATALOG_SELECT,
    BEAUTY_DEVICES_NAME_SELECT,
    BEAUTY_LAST_TREATMENT_SELECT,
    BEAUTY_PACKAGES_CATALOG_SELECT,
    BEAUTY_PGREST_ID_CHUNK,
    BEAUTY_SALE_ITEMS_DAY_SELECT,
    BEAUTY_SALE_LABEL_ITEMS_SELECT,
    BEAUTY_SALE_LABEL_SALES_SELECT,
    BEAUTY_SALES_DAY_SELECT,
    BEAUTY_SERVICES_CATALOG_SELECT,
    BEAUTY_SERVICES_NAME_SELECT,
    BEAUTY_SPECIALISTS_CATALOG_SELECT,
    BEAUTY_SPECIALISTS_NAME_SELECT,
    BEAUTY_SURVEY_APPOINTMENT_SELECT,
    BEAUTY_SURVEY_NAME_SELECT,
    CARI_AVANS_DAY_AMOUNT_SELECT,
    CARI_AVANS_DAY_ROWS_SELECT,
    CUSTOMERS_NAME_PHONE_SELECT,
    CUSTOMERS_NAME_SELECT,
    ERP_SERVICES_CATALOG_SELECT,
    ERP_SERVICES_NAME_SELECT,
    PRODUCTS_NAME_SELECT,
    PRODUCTS_SERVICE_CATALOG_SELECT,
    USERS_SPECIALIST_SELECT,
    chunkBeautyPostgrestIds,
    fetchBeautyPostgrestChunksParallel,
    isBeautyCancelledPaymentStatus,
    isBeautySalePaidStatus,
    isCariAvansOpenOrApplied,
    isPostgrestMissingColumnError,
} from '../utils/beautyPostgrestSelects';
import { beautySaleAppointmentIdForRequested } from '../utils/beautySaleRequestedAppointmentId';
import { postgres, ERP_SETTINGS } from './postgres';
import {
    beautyInvoicePrefix,
    invoiceNumberLikePattern,
    nextPrefixedInvoiceNumber,
} from '../utils/invoiceCodeFormat';
import { packBranchAddress, unpackBranchAddress } from './beautyBranchPlace';
import type { BeautyProductReturnLine } from '../utils/beautyProductSalesNet';
import {
    isCommissionDepositFlag,
    mapCommissionReportLine,
    singleCommissionKindRate,
    type CommissionReportLine,
} from '../utils/commissionReportLines';
import { useSaleStore } from '../store/useSaleStore';
import { useCustomerStore } from '../store/useCustomerStore';
import { cariCashStoredBalanceDelta } from './api/accountBalance';
import { currentLoginCashierName, currentLoginStoreId, currentLoginUserId, resolveWriteCashierName } from '../utils/loginCashierName';
import { resolveCashLineActorWrite } from '../utils/cashLineActor';
import {
    buildReminderText,
    sendSms,
    sendWhatsAppNotification,
    sendWhatsAppText,
    getAtakBalance,
    type ClinicMessagingPortalConfig,
} from './messaging/clinicMessaging';
import {
    buildMetaAppointmentQueuePayload,
    previewMetaTemplateBody,
    resolveMetaAppointmentTemplate,
} from './messaging/metaWhatsAppTemplates';
import { messagingService } from './messaging/messagingService';
import { getEmbeddedBridgeStatus } from './messaging/whatsappEmbeddedBridge';
import {
    AppointmentStatus,
    BeautyAppointment,
    BeautyService,
    BeautySpecialist,
    BeautyDevice,
    BeautyPackage,
    BeautyPackagePurchase,
    BeautyLead,
    BeautyBodyRegion,
    BeautyCustomerFeedback,
    BeautySale,
    BeautySaleItem,
    BeautyCustomerLastTreatment,
    BeautyStaffTreatmentReport,
    BeautyCustomer,
    BeautySatisfactionSurvey,
    BeautySatisfactionQuestion,
    BeautySatisfactionLabels,
    BeautySurveyResultsReport,
    BeautySurveyQuestionStat,
    BeautySurveyResponseRow,
    BeautySurveyTrendReport,
    BeautySurveyTrendPoint,
    BeautySurveyBreakdownRow,
    BeautySurveyStaffReport,
    BeautySurveyServiceReport,
    BeautySurveyNpsReport,
    BeautySurveyCommentsReport,
    BeautySurveyCommentRow,
    SatisfactionLangCode,
    BeautyPortalSettings,
    BeautyBranch,
    BeautyRoom,
    BeautyCorporateAccount,
    BeautyConsentTemplate,
    BeautyMembership,
    BeautyServiceConsumableRow,
    BeautyCustomerHealth,
    BeautyProductBatch,
    BeautyMarketingCampaign,
    BeautyIntegrationSettings,
    BeautyWaitlistEntry,
    BeautyBookingRequest,
    BeautyClinicalNote,
    BeautyPatientPhoto,
    BeautyAuditLogEntry,
    BeautyClinicAnalytics,
    type BeautyAppointmentClinicalData,
    type BeautyFollowUpReminder,
    type BeautyFollowUpReminderAction,
    type BeautyFollowUpReminderStatus,
} from '../types/beauty';
import { mergeFollowUpRemindersWithActions } from '../utils/beautyFollowUpReminderUtils';
import { normalizePaymentMethodBucket } from '../utils/paymentMethodUtils';
import { resolvePosCheckoutSettlement } from '../utils/saleCollectedAmounts';
import { formatLocalYmd, pgDateCellToLocalYmd } from '../utils/dateLocal';
/** Müşteri profili: randevu / satış / paket sorgularında aynı kişiye ait yinelenen kartları bulmak için */
export type BeautyCustomerProfileQueryOpts = {
    phone?: string | null;
    email?: string | null;
    code?: string | null;
    name?: string | null;
};

/** PG uuid sütunlarında `""` geçersizdir — null kullanılmalı.
 *  14.10.2026 — UUID format doğrulaması eklendi. `__deposit__` gibi
 *  sentetik ID'ler (DB'de bootstrap edilmemiş hizmetler için
 *  AppointmentPOS'tan geçici fallback) artık NULL'a çevrilir; aksi
 *  hâlde PostgREST 400 (`22P02 invalid input syntax for type uuid`)
 *  hatası fırlatıyordu. Geçerli UUID regex: 8-4-4-4-12 hex pattern. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function pgUuidOrNull(v: unknown): string | null {
    if (v == null || v === undefined) return null;
    const s = String(v).trim();
    if (!s.length) return null;
    return UUID_RE.test(s) ? s : null;
}

/** TIME sütunu için güvenli biçim (HH:mm:ss) */
function normalizeAppointmentTimeForPg(t: unknown): string | null {
    if (t == null || t === undefined) return null;
    const s = String(t).trim().split('.')[0];
    if (!s) return null;
    const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    const hh = Math.min(23, Math.max(0, parseInt(m[1], 10)));
    const mm = Math.min(59, Math.max(0, parseInt(m[2], 10)));
    const ss = m[3] != null ? Math.min(59, Math.max(0, parseInt(m[3], 10))) : 0;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function pgDateOrNull(d: unknown): string | null {
    if (d == null || d === undefined) return null;
    const s = String(d).trim();
    if (!s) return null;
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
        const y = parseInt(m[1], 10);
        const mo = parseInt(m[2], 10);
        const da = parseInt(m[3], 10);
        if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && da >= 1 && da <= 31) return s;
    }
    const d2 = new Date(s);
    if (!Number.isNaN(d2.getTime())) return d2.toISOString().slice(0, 10);
    return null;
}

function pgTimestamptzOrNull(v: unknown): string | null {
    if (v == null) return null;
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
    const s = String(v).trim();
    return s.length ? s : null;
}

/** İlk seans tarihinden itibaren her ayın aynı günü (kısa ayda son güne sıkıştırılır). */
function computeMonthlySameDayDates(firstYmd: string, count: number): string[] {
    const m = String(firstYmd).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m || count < 1) return [];
    let year = parseInt(m[1], 10);
    let month = parseInt(m[2], 10) - 1;
    const targetDay = parseInt(m[3], 10);
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
        const lastDay = new Date(year, month + 1, 0).getDate();
        const day = Math.min(targetDay, lastDay);
        const dt = new Date(year, month, day);
        out.push(dt.toISOString().slice(0, 10));
        month += 1;
        if (month > 11) {
            month = 0;
            year += 1;
        }
    }
    return out;
}

function addDaysYmd(ymd: string, days: number): string {
    const m = String(ymd).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return ymd;
    const d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
}

/** Raporlarda yerel takvim gününe göre filtre (UTC gece kayması olmasın diye tarayıcı yerel aralığı ISO’ya çevirir) */
/** Güzellik ödeme kodunu MarketPOS / salesAPI ile uyumlu hale getirir. Açık cari / veresiye nakit sayılmaz. */
function mapBeautyPaymentToErpMethod(raw: string | undefined): string {
    if (raw == null || String(raw).trim() === '') return 'cash';
    const bucket = normalizePaymentMethodBucket(raw);
    if (bucket === 'cash') return 'cash';
    if (bucket === 'card') return 'card';
    if (bucket === 'transfer') return 'transfer';
    if (bucket === 'credit') return 'veresiye';
    const m = String(raw).trim().toLowerCase();
    if (m === 'gateway' || /sanal|gateway/i.test(String(raw))) return 'card';
    return 'veresiye';
}

/** Tablo öneki `rex_00x_*` ile uyum: oturumdaki firma no `1` / `01` iken satır `firm_nr` hep `001` olmalı */
function erpFirmNrForRow(): string {
    return String(ERP_SETTINGS.firmNr ?? '001').trim().padStart(3, '0').slice(0, 10);
}

function erpPeriodNrForRow(): string {
    return String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0').slice(0, 10);
}

/**
 * İptal edilen ana güzellik satışının kasa tahsilatını geri alır.
 * Peşinat satırları Plan N gereği avans olarak kasada kalır.
 */
async function reverseCashForCancelledMainBeautySales(
    rows: Array<{
        invoice_number?: string | null;
        invoiceNumber?: string | null;
        is_deposit?: boolean | null;
        isDeposit?: boolean | null;
    }>,
): Promise<void> {
    const fiches = beautyCancelledMainSaleFiches(rows);
    if (!fiches.length) return;
    try {
        const { purgeCashLinesForSaleFiches } = await import('./api/accountLedgerRepair');
        await purgeCashLinesForSaleFiches(fiches);
    } catch (e) {
        console.warn('[beautyService] iptal ana satış kasa geri alma:', e);
    }
}

/**
 * Güzellik fatura no: BEA-{yıl}-00001. Sayaç boşsa 00001, sonraki 00002.
 * Rastgele ek üretilmez. Kayıtlı invoice_number / fiche_no güncellenmez.
 */
async function allocateBeautyInvoiceNumber(kind: 'sale' | 'checkout' = 'sale'): Promise<string> {
    const prefix = beautyInvoicePrefix(new Date().getFullYear(), kind);
    const existing = await listBeautyInvoiceCodes(prefix);
    if (kind !== 'sale') return nextPrefixedInvoiceNumber(existing, prefix);
    let reserved: string[] = [];
    try {
        const { listReservedSaleFicheCodes } = await import('./reservationSaleFicheStore');
        reserved = await listReservedSaleFicheCodes();
    } catch (e) {
        console.warn('[beautyService] ayrılmış satış fişi okunamadı', e);
    }
    return nextPrefixedInvoiceNumber([...existing, ...reserved], prefix);
}

/** Fatura, tahsilatta ayrılmış numarayı kullanır. Ayrılmış numara yoksa seri ilerler. */
async function resolveBeautySaleInvoiceNumber(
    appointmentId?: string | null,
    saleGroupId?: string | null,
): Promise<string> {
    try {
        const { findReservedSaleFiche } = await import('./reservationSaleFicheStore');
        const held = await findReservedSaleFiche({ appointmentId, saleGroupId });
        if (held) return held;
    } catch (e) {
        console.warn('[beautyService] ayrılmış satış fişi kullanılmadı', e);
    }
    return allocateBeautyInvoiceNumber('sale');
}

async function listBeautyInvoiceCodes(prefix: string): Promise<string[]> {
    const codes: string[] = [];
    const push = (raw: unknown) => {
        const code = String(raw ?? '').trim();
        if (code) codes.push(code);
    };
    try {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const like = `like.${prefix}*`;
            const beautyRows = await postgrest.get<Array<{ invoice_number?: string }>>(
                `/rex_${fn}_${pn}_beauty_sales`,
                { select: 'invoice_number', invoice_number: like, limit: 8000 },
                { schema: 'beauty' },
            );
            for (const row of Array.isArray(beautyRows) ? beautyRows : []) push(row?.invoice_number);
            const salesRows = await postgrest.get<Array<{ fiche_no?: string }>>(
                `/rex_${fn}_${pn}_sales`,
                { select: 'fiche_no', fiche_no: like, limit: 8000 },
                { schema: 'public' },
            );
            for (const row of Array.isArray(salesRows) ? salesRows : []) push(row?.fiche_no);
            return codes;
        }
        const like = invoiceNumberLikePattern(prefix);
        const { rows } = await postgres.query<{ code: string }>(
            `SELECT invoice_number AS code FROM beauty_sales
              WHERE invoice_number LIKE $1 ESCAPE '\\'
             UNION ALL
             SELECT fiche_no AS code FROM sales
              WHERE fiche_no LIKE $1 ESCAPE '\\'
             LIMIT 8000`,
            [like],
        );
        for (const row of rows || []) push(row?.code);
    } catch (e) {
        console.warn('[beautyService] listBeautyInvoiceCodes failed', e);
    }
    return codes;
}

function stripUndefinedFields<T extends Record<string, unknown>>(obj: T): Partial<T> {
    const out: Partial<T> = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) {
            (out as Record<string, unknown>)[k] = v;
        }
    }
    return out;
}

async function postgrestRowExists(path: string, schema: 'public' | 'beauty', id: string): Promise<boolean> {
    const { postgrest } = await import('./api/postgrestClient');
    const rows = await postgrest.get<Record<string, unknown>[]>(
        path,
        { select: 'id', id: `eq.${id}`, limit: 1 },
        { schema }
    );
    return Array.isArray(rows) && rows.length > 0;
}

function normalizeFollowUpReminderDays(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.min(3650, n);
}

function normalizeParentCategory(v: unknown): string | null {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s.length ? s.slice(0, 100) : null;
}

function pgCellToYmd(v: unknown): string {
    return pgDateCellToLocalYmd(v);
}

function normalizeAppointmentTimeCell(v: unknown): string {
    if (v == null) return '';
    const s = String(v).trim();
    if (!s) return '';
    const m = s.match(/^(\d{1,2}):(\d{2})/);
    if (!m) return s.slice(0, 5);
    return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
}

function pickCustomerPhoneFromRow(r: Record<string, unknown>): string | undefined {
    const primary = String(r.customer_phone ?? r.phone ?? '').trim();
    if (primary) return primary;
    const secondary = String(r.phone2 ?? r.customer_phone2 ?? '').trim();
    return secondary || undefined;
}

function normalizeAppointmentRow(
    r: Record<string, unknown> & { clinical_data?: unknown },
): BeautyAppointment {
    const ymd = pgCellToYmd(r.date ?? r.appointment_date);
    const hhmm = normalizeAppointmentTimeCell(r.time ?? r.appointment_time);
    return {
        ...r,
        // Tüm ekranlar için her iki anahtarın da dolu gelmesini garanti et.
        date: ymd || undefined,
        appointment_date: ymd || undefined,
        time: hhmm || undefined,
        appointment_time: hhmm || undefined,
        service_name: String(r.service_name ?? '').trim() || undefined,
        customer_phone: pickCustomerPhoneFromRow(r),
        clinical_data: parseClinicalDataRow(r.clinical_data) ?? undefined,
    } as BeautyAppointment;
}

/** `beauty_appointments.clinical_data` JSONB satırını nesneye çevirir */
function parseClinicalDataRow(raw: unknown): BeautyAppointmentClinicalData | null {
    if (raw == null || raw === '') return null;
    if (typeof raw === 'string') {
        try {
            const o = JSON.parse(raw) as unknown;
            if (typeof o === 'object' && o != null && !Array.isArray(o)) {
                return o as BeautyAppointmentClinicalData;
            }
            return null;
        } catch {
            return null;
        }
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as BeautyAppointmentClinicalData;
    }
    return null;
}

function clinicalDataForPgInput(a: Partial<BeautyAppointment>): Record<string, unknown> {
    const raw = a.clinical_data;
    if (raw != null && typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as Record<string, unknown>;
    }
    return {};
}

/** UUID string (güvenli IN listesi) */
function filterUuidIds(ids: string[]): string[] {
    const uuidRe = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    return [...new Set(ids.map(s => String(s).trim()))].filter(s => uuidRe.test(s));
}

/** Randevu listesi — IN ($1..$n) köprü/pg ile uyumlu (ANY dizisi yerine) */
async function fetchBeautyAppointmentsForIds(
    parts: string[],
    nameForCorp: string | null,
): Promise<BeautyAppointment[]> {
    if (!parts.length) return [];
    const fn = erpFirmNrForRow();
    const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
    const corp = postgres.getCardTableName('beauty_corporate_accounts', 'beauty');
    const prodTbl = postgres.getCardTableName('products');
    const n = parts.length;
    const inList = parts.map((_, i) => `$${i + 1}`).join(', ');
    const firmPh = `$${n + 1}`;
    const corpPh = `$${n + 2}`;
    const { rows } = await postgres.query(
        `
            SELECT
                a.*,
                COALESCE(
                    s.name,
                    rs.name,
                    pr.name
                ) AS service_name,
                COALESCE(sp.name, u.full_name, u.username) AS specialist_name
            FROM ${table} a
            LEFT JOIN ${postgres.getCardTableName('beauty_services', 'beauty')} s ON a.service_id = s.id
            LEFT JOIN ${postgres.getCardTableName('services')} rs ON a.service_id = rs.id AND rs.firm_nr = ${firmPh}
            LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = ${firmPh}
            LEFT JOIN ${postgres.getCardTableName('beauty_specialists', 'beauty')} sp ON a.specialist_id = sp.id
            LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = ${firmPh}
            WHERE (
                a.client_id IN (${inList})
                OR (
                    ${corpPh}::text IS NOT NULL
                    AND a.corporate_account_id IS NOT NULL
                    AND EXISTS (
                        SELECT 1 FROM ${corp} ca
                        WHERE ca.id = a.corporate_account_id
                          AND LOWER(TRIM(ca.name)) = LOWER(TRIM(${corpPh}::text))
                    )
                )
            )
            ORDER BY a.appointment_date DESC NULLS LAST, a.appointment_time DESC NULLS LAST LIMIT 400
        `,
        [...parts, fn, nameForCorp],
    );
        return rows.map((r: Record<string, unknown> & { clinical_data?: unknown }) => normalizeAppointmentRow(r));
    }

/** Aynı firmada ünvanı birebir eşleşen tüm müşteri kartları (profil geçmişi genişletme) */
async function fetchCustomerIdsByExactFirmName(displayName: string): Promise<string[]> {
    const n = String(displayName ?? '').trim();
    if (n.length < 8) return [];
    const ct = postgres.getCardTableName('customers');
    const fn = erpFirmNrForRow();
    const { rows } = await postgres.query(
        `SELECT id::text AS id FROM ${ct} c
         WHERE lpad(trim(c.firm_nr::text), 3, '0') = $1
           AND LOWER(TRIM(c.name)) = LOWER(TRIM($2::text))`,
        [fn, n],
    );
    return filterUuidIds(rows.map((r: { id: string }) => r.id));
}

async function resolveBeautyCustomerName(customerId: unknown, hint?: string | null): Promise<string> {
    if (hint != null && String(hint).trim()) return String(hint).trim();
    const id = pgUuidOrNull(customerId);
    if (!id) return '';
    try {
        const ct = postgres.getCardTableName('customers');
        const { rows } = await postgres.query<{ name?: string }>(
            `SELECT name FROM ${ct} WHERE id = $1 LIMIT 1`,
            [id]
        );
        return rows[0]?.name != null ? String(rows[0].name) : '';
    } catch {
        return '';
    }
}

function localYmdToIsoRange(ymd: string): { startIso: string; endIso: string } {
    const parts = ymd.split('-').map(Number);
    if (parts.length < 3 || parts.some(n => Number.isNaN(n))) {
        const n = new Date();
        const start = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 0, 0, 0, 0);
        const end = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 23, 59, 59, 999);
        return { startIso: start.toISOString(), endIso: end.toISOString() };
    }
    const [y, mo, d] = parts;
    const start = new Date(y, mo - 1, d, 0, 0, 0, 0);
    const end = new Date(y, mo - 1, d, 23, 59, 59, 999);
    return { startIso: start.toISOString(), endIso: end.toISOString() };
}

/**
 * Lokal YYYY-MM-DD → Postgres `timestamptz` parametrelerine TZ-kayıtsız dönüşüm.
 *
 * Kök neden 12.10.2026 — `guzel` DB sıfırlama sonrası Klinik Paneli TAHSİLAT
 * KPI'sı 80.000 gösteriyordu, gerçek veri 50.000 olmalıydı:
 *
 *   `localYmdToIsoRange` local 00:00–23:59.999 → `Date.toISOString()` ile UTC'ye
 *   çevrilip `BETWEEN $start AND $end` ile sorgu atılıyordu. Browser UTC+3'te
 *   local 03:00 → UTC 00:00 olur; sorgu aralığı `UTC 21:00 ↔ 20:59` arasına
 *   kayar. `cari_avans.created_at` server-local TZ'de `timestamp without time
 *   zone` olarak kaydedildiğinde, UTC parametreyle yapılan `BETWEEN` tamamen
 *   **farklı günlere** denk gelir → bugünkü avansların bir kısmı hariç,
 *   başka günlerden gelen avanslar dahil olur.
 *
 *   Pratik: cari_avans `today = 20.000` olması gerekirken sorgu 50.000
 *   döndürdü → `revenue = tahsilat.revenue (30) + reservationFromAvans (50) =
 *   80.000`.
 *
 * Çözüm: SQL parametreleri **local** gün başlangıcı (UTC değil) olarak
 * `timestamptz`'a bind edilir; `BETWEEN` server-local TZ ile aynı gün
 * aralığını kapsar (Postgres `current_setting('TIMEZONE')` ile yorumlar).
 * Böylece 03:00 local'de yazılan avans, sorgu aralığı **aynı gün içinde**
 * kalır; önceki/sonraki güne taşmaz.
 *
 * Helper, [start, end) yarı-açık aralığını döner: start = gün 00:00 LOCAL,
 * end = **sonraki gün 00:00 LOCAL** (UTC'ye çevrilmiş). Sorgu `< $end` ile
 * "günün tamamı" aralığını kapsar; `<=` ile 23:59:59.999 sınır problemi yok.
 *
 * Sorgu kalıbı: `created_at >= $start AND created_at < $end`.
 *
 * Diğer kullanıcılar (lokal YYYY-MM-DD gün aralığı sorguları) da bu helper'ı
 * kullanmalı; eski `localYmdToIsoRange` 'UTC offset' gereken başka çağıran
 * varsa geriye dönük uyumlu kalır.
 */
function localYmdToDayRangeTstz(ymd: string): { startIso: string; endIso: string } {
    const parts = ymd.split('-').map(Number);
    if (parts.length < 3 || parts.some(n => Number.isNaN(n))) {
        const n = new Date();
        const start = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 0, 0, 0, 0);
        const next = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 0, 0);
        return { startIso: start.toISOString(), endIso: next.toISOString() };
    }
    const [y, mo, d] = parts;
    const start = new Date(y, mo - 1, d, 0, 0, 0, 0);
    const next = new Date(y, mo - 1, d + 1, 0, 0, 0, 0);
    return { startIso: start.toISOString(), endIso: next.toISOString() };
}

/** Hizmet kartı (rex_*_services) ve malzeme «hizmet» satırları için süre tahmini */
function inferDurationMinFromUnit(unit: unknown): number {
    const u = String(unit ?? '').toLowerCase();
    if (u.includes('saat') || u.includes('hour')) return 60;
    if (u.includes('gün') || u.includes('gun') || u.includes('day')) return 24 * 60;
    if (u.includes('dk') || u.includes('dak') || u.includes('min')) return 15;
    return 60;
}

function mapFirmServiceRowToBeauty(row: Record<string, unknown>): BeautyService {
    const cat = String(row.category ?? '').trim();
    const active = row.is_active;
    const isActive = active === undefined || active === null ? true : active !== false;
    return {
        id: String(row.id),
        name: String(row.name ?? ''),
        category: cat.length ? cat : 'beauty',
        duration_min: inferDurationMinFromUnit(row.unit),
        price: Number(row.unit_price ?? 0),
        cost_price: row.purchase_price != null ? Number(row.purchase_price) : undefined,
        color: '#6366f1',
        commission_rate: 0,
        description: row.description != null ? String(row.description) : undefined,
        requires_device: false,
        default_sessions: 1,
        is_active: isActive,
    };
}

function productRowIsService(row: Record<string, unknown>): boolean {
    const a = String(row.material_type ?? '').trim().toLowerCase();
    const b = String(row.materialtype ?? '').trim().toLowerCase();
    const camel = row.materialType != null ? String(row.materialType).trim().toLowerCase() : '';
    return a === 'service' || b === 'service' || camel === 'service';
}

function mapProductServiceRowToBeauty(row: Record<string, unknown>): BeautyService {
    const cat = String(row.category_code ?? row.categorycode ?? '').trim();
    return {
        id: String(row.id),
        name: String(row.name ?? ''),
        category: cat.length ? cat : 'beauty',
        duration_min: inferDurationMinFromUnit(row.unit),
        price: Number(row.price ?? 0),
        cost_price: row.cost != null ? Number(row.cost) : undefined,
        color: '#0d9488',
        commission_rate: 0,
        description: row.description != null ? String(row.description) : undefined,
        requires_device: false,
        default_sessions: 1,
        is_active: row.is_active !== false,
    };
}

const BEAUTY_PGREST_CHUNK = BEAUTY_PGREST_ID_CHUNK;

type BeautyPostgrestSchema = 'public' | 'beauty';

async function postgrestGetWithSelectFallback<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    schema: BeautyPostgrestSchema,
    select: string,
): Promise<T> {
    const { postgrest } = await import('./api/postgrestClient');
    try {
        return await postgrest.get<T>(path, { ...params, select }, { schema });
    } catch (e) {
        if (select !== '*' && isPostgrestMissingColumnError(e)) {
            return await postgrest.get<T>(path, { ...params, select: '*' }, { schema });
        }
        throw e;
    }
}

function periodPaddedForBeauty(): string {
    return String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0').slice(0, 10);
}

async function postgrestGetByIds<T extends Record<string, unknown>>(
    path: string,
    ids: string[],
    schema: 'public' | 'beauty',
    extra: Record<string, string | number | undefined> = {},
    select: string = '*',
): Promise<T[]> {
    const uuidIds = filterUuidIds(ids);
    if (!uuidIds.length) return [];
    const chunks = chunkBeautyPostgrestIds(uuidIds, BEAUTY_PGREST_CHUNK);
    return fetchBeautyPostgrestChunksParallel(chunks, async (chunk) => {
        const inList = chunk.join(',');
        const rows = await postgrestGetWithSelectFallback<T[]>(
            path,
            { id: `in.(${inList})`, limit: chunk.length, ...extra },
            schema,
            select,
        );
        return Array.isArray(rows) ? rows : [];
    });
}

async function postgrestGetByColumnIn<T>(
    path: string,
    column: string,
    ids: string[],
    schema: BeautyPostgrestSchema,
    select: string,
    extra: Record<string, string | number | undefined> = {},
): Promise<T[]> {
    const uuidIds = filterUuidIds(ids);
    if (!uuidIds.length) return [];
    const chunks = chunkBeautyPostgrestIds(uuidIds, BEAUTY_PGREST_CHUNK);
    return fetchBeautyPostgrestChunksParallel(chunks, async (chunk) => {
        const rows = await postgrestGetWithSelectFallback<T[]>(
            path,
            { [column]: `in.(${chunk.join(',')})`, limit: Math.max(chunk.length, 500), ...extra },
            schema,
            select,
        );
        return Array.isArray(rows) ? rows : [];
    });
}

function addOneDayYmd(ymd: string): string {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d + 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function surveyFeedbackDayKey(createdAt: string | undefined | null): string {
    const raw = String(createdAt ?? '').trim();
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : raw.slice(0, 10);
}

/** Anket geri bildirimleri — tarih aralığı (PostgREST) */
async function fetchSurveyFeedbackInRangePostgrest(
    start: string,
    end: string,
    surveyId?: string | null,
): Promise<BeautyCustomerFeedback[]> {
    if (!shouldUseTenantPostgrestApi()) return [];
    const fn = erpFirmNrForRow();
    const pn = periodPaddedForBeauty();
    const { postgrest } = await import('./api/postgrestClient');
    const endExclusive = addOneDayYmd(end);
    const sid = surveyId?.trim();
    const path = `/rex_${fn}_${pn}_beauty_customer_feedback`;
    const parseRows = (rows: Record<string, unknown>[]) =>
        (Array.isArray(rows) ? rows : []).map((r) =>
            beautyService.parseFeedbackRow(r as BeautyCustomerFeedback & { survey_answers?: unknown }),
        );

    try {
        const andParts = [
            `created_at.gte.${start}T00:00:00.000Z`,
            `created_at.lt.${endExclusive}T00:00:00.000Z`,
        ];
        if (sid) andParts.push(`survey_id.eq.${sid}`);
        const rows = await postgrest.get<Record<string, unknown>[]>(
            path,
            {
                select: '*',
                and: `(${andParts.join(',')})`,
                order: 'created_at.desc',
                limit: 10000,
            },
            { schema: 'beauty' },
        );
        return parseRows(rows);
    } catch (e) {
        console.warn('[beautyService] fetchSurveyFeedbackInRangePostgREST (and):', e);
    }

    const fallbackParams: Record<string, string | number> = {
        select: '*',
        order: 'created_at.desc',
        limit: 10000,
    };
    if (sid) fallbackParams.survey_id = `eq.${sid}`;
    const rows = await postgrest.get<Record<string, unknown>[]>(path, fallbackParams, { schema: 'beauty' });
    return parseRows(rows).filter((r) => {
        const day = surveyFeedbackDayKey(r.created_at);
        return day >= start && day <= end;
    });
}

async function resolveServiceNamesPostgrest(svcIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const uniq = [...new Set(filterUuidIds(svcIds))];
    if (!uniq.length) return out;
    const fn = erpFirmNrForRow();
    const { postgrest } = await import('./api/postgrestClient');
    const beautySvc = await postgrestGetByIds<Record<string, unknown>>(
        `/rex_${fn}_beauty_services`,
        uniq,
        'beauty',
        {},
        BEAUTY_SERVICES_NAME_SELECT,
    );
    for (const r of beautySvc) {
        const nm = String(r.name ?? '').trim();
        if (nm) out.set(String(r.id), nm);
    }
    const remaining = uniq.filter((id) => !out.has(id));
    for (let i = 0; i < remaining.length; i += BEAUTY_PGREST_CHUNK) {
        const chunk = remaining.slice(i, i + BEAUTY_PGREST_CHUNK);
        const inList = chunk.join(',');
        try {
            const part = await postgrest.get<Record<string, unknown>[]>(
                `/rex_${fn}_services`,
                {
                    select: 'id,name',
                    id: `in.(${inList})`,
                    firm_nr: `eq.${fn}`,
                    limit: chunk.length,
                },
                { schema: 'public' },
            );
            for (const r of Array.isArray(part) ? part : []) {
                const nm = String(r.name ?? '').trim();
                if (nm) out.set(String(r.id), nm);
            }
        } catch {
            /* */
        }
    }
    const stillMissing = uniq.filter((id) => !out.has(id));
    if (stillMissing.length) {
        const prod = await postgrestGetByIds<Record<string, unknown>>(
            `/rex_${fn}_products`,
            stillMissing,
            'public',
            {},
            PRODUCTS_NAME_SELECT,
        );
        for (const r of prod) {
            const nm = String(r.name ?? '').trim();
            if (nm) out.set(String(r.id), nm);
        }
    }
    return out;
}

async function resolveSpecialistNamesPostgrest(spIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const uniq = [...new Set(filterUuidIds(spIds))];
    if (!uniq.length) return out;
    const fn = erpFirmNrForRow();
    const { postgrest } = await import('./api/postgrestClient');
    const spCards = await postgrestGetByIds<Record<string, unknown>>(
        `/rex_${fn}_beauty_specialists`,
        uniq,
        'beauty',
        {},
        BEAUTY_SPECIALISTS_NAME_SELECT,
    );
    for (const r of spCards) {
        const nm = String(r.name ?? '').trim();
        if (nm) out.set(String(r.id), nm);
    }
    const remaining = uniq.filter((id) => !out.has(id));
    for (let i = 0; i < remaining.length; i += BEAUTY_PGREST_CHUNK) {
        const chunk = remaining.slice(i, i + BEAUTY_PGREST_CHUNK);
        const inList = chunk.join(',');
        try {
            const part = await postgrest.get<Record<string, unknown>[]>(
                '/users',
                {
                    select: 'id,full_name,username',
                    id: `in.(${inList})`,
                    firm_nr: `eq.${fn}`,
                    limit: chunk.length,
                },
                { schema: 'public' },
            );
            for (const u of Array.isArray(part) ? part : []) {
                const nm = String(u.full_name ?? '').trim() || String(u.username ?? '').trim();
                if (nm) out.set(String(u.id), nm);
            }
        } catch {
            /* */
        }
    }
    return out;
}

type SurveyFeedbackEnrichedRow = BeautyCustomerFeedback & {
    customer_name?: string;
    customer_phone?: string | null;
    appointment_date?: string | null;
    appointment_time?: string | null;
    survey_name?: string | null;
    specialist_id?: string;
    specialist_name?: string;
    service_id?: string;
    service_name?: string;
};

async function enrichSurveyFeedbackPostgrest(
    feedback: BeautyCustomerFeedback[],
): Promise<SurveyFeedbackEnrichedRow[]> {
    if (!feedback.length) return [];
    const fn = erpFirmNrForRow();
    const pn = periodPaddedForBeauty();
    const aptIds = [
        ...new Set(
            feedback
                .map((f) => f.appointment_id)
                .filter((id): id is string => Boolean(id?.trim())),
        ),
    ];
    const custIds = [
        ...new Set(
            feedback
                .map((f) => f.customer_id)
                .filter((id): id is string => Boolean(id?.trim())),
        ),
    ];
    const surveyIds = [
        ...new Set(
            feedback
                .map((f) => f.survey_id)
                .filter((id): id is string => Boolean(id?.trim())),
        ),
    ];

    const [apts, custs, surveys] = await Promise.all([
        postgrestGetByIds<Record<string, unknown>>(
            `/rex_${fn}_${pn}_beauty_appointments`,
            aptIds,
            'beauty',
            {},
            BEAUTY_SURVEY_APPOINTMENT_SELECT,
        ),
        postgrestGetByIds<Record<string, unknown>>(
            `/rex_${fn}_customers`,
            custIds,
            'public',
            {},
            CUSTOMERS_NAME_PHONE_SELECT,
        ),
        postgrestGetByIds<Record<string, unknown>>(
            `/rex_${fn}_beauty_satisfaction_surveys`,
            surveyIds,
            'beauty',
            {},
            BEAUTY_SURVEY_NAME_SELECT,
        ),
    ]);

    const aptMap = new Map<string, Record<string, unknown>>();
    const spIds: string[] = [];
    const svcIds: string[] = [];
    for (const a of apts) {
        const id = String(a.id);
        aptMap.set(id, a);
        if (a.specialist_id) spIds.push(String(a.specialist_id));
        if (a.service_id) svcIds.push(String(a.service_id));
    }
    const custMap = new Map<string, { name: string; phone: string }>();
    for (const c of custs) {
        const phone =
            String(c.phone ?? '').trim() || String(c.phone2 ?? '').trim();
        custMap.set(String(c.id), {
            name: String(c.name ?? ''),
            phone,
        });
    }
    const surveyMap = new Map<string, string>();
    for (const s of surveys) surveyMap.set(String(s.id), String(s.name ?? ''));

    const [spNames, svcNames] = await Promise.all([
        resolveSpecialistNamesPostgrest(spIds),
        resolveServiceNamesPostgrest(svcIds),
    ]);

    return feedback.map((f) => {
        const apt = f.appointment_id ? aptMap.get(String(f.appointment_id)) : undefined;
        const spId = apt?.specialist_id ? String(apt.specialist_id) : '';
        const svcId = apt?.service_id ? String(apt.service_id) : '';
        const aptDateRaw = apt?.appointment_date;
        const aptTimeRaw = apt?.appointment_time;
        const cust = f.customer_id ? custMap.get(String(f.customer_id)) : undefined;
        return {
            ...f,
            customer_name: cust?.name ?? '',
            customer_phone: cust?.phone || null,
            appointment_date: aptDateRaw != null ? String(aptDateRaw).slice(0, 10) : null,
            appointment_time:
                aptTimeRaw != null ? String(aptTimeRaw).slice(0, 5) : null,
            survey_name: f.survey_id ? (surveyMap.get(String(f.survey_id)) ?? '') : null,
            specialist_id: spId,
            specialist_name: spId ? (spNames.get(spId) ?? '—') : undefined,
            service_id: svcId,
            service_name: svcId ? (svcNames.get(svcId) ?? '—') : undefined,
        };
    });
}

async function completedAppointmentStatsPostgrest(
    start: string,
    end: string,
): Promise<{ total: number; byDay: Map<string, number> }> {
    const byDay = new Map<string, number>();
    let total = 0;
    const apts = await getAppointmentsInRangePostgrestBranch(start, end);
    if (!apts) return { total, byDay };
    for (const a of apts) {
        if (String(a.status ?? '').trim().toLowerCase() !== 'completed') continue;
        const key = String(a.appointment_date ?? a.date ?? '').slice(0, 10);
        if (!key || key < start || key > end) continue;
        total += 1;
        byDay.set(key, (byDay.get(key) ?? 0) + 1);
    }
    return { total, byDay };
}

/** Anket raporları — geri bildirim + tamamlanan randevu (PostgREST) */
async function buildSurveyFeedbackContextPostgrest(
    start: string,
    end: string,
    surveyId?: string | null,
): Promise<{
    feedback: BeautyCustomerFeedback[];
    enriched: SurveyFeedbackEnrichedRow[];
    completedTotal: number;
    completedByDay: Map<string, number>;
} | null> {
    if (!shouldUseTenantPostgrestApi()) return null;
    try {
        const [feedback, completed] = await Promise.all([
            fetchSurveyFeedbackInRangePostgrest(start, end, surveyId),
            completedAppointmentStatsPostgrest(start, end),
        ]);
        const enriched = await enrichSurveyFeedbackPostgrest(feedback);
        return {
            feedback,
            enriched,
            completedTotal: completed.total,
            completedByDay: completed.byDay,
        };
    } catch (e) {
        console.warn('[beautyService] buildSurveyFeedbackContextPostgREST:', e);
        return null;
    }
}

/** PostgREST modunda köprü SQL yedeği kullanılmaz (slug ≠ DB adı, örn. aqua / aqua_beauty). */
function surveyReportBlocksSqlFallback(): boolean {
    return shouldUseTenantPostgrestApi();
}

/** Web hibrit: güzellik hizmet listesi PostgREST (köprü SQL yok) */
async function getServicesPostgrestBranch(
    includeInactive = false,
): Promise<BeautyService[] | null> {
    if (!shouldUseTenantPostgrestApi()) return null;
    try {
        const fn = erpFirmNrForRow();
        const firmRaw = String(ERP_SETTINGS.firmNr ?? '001').trim();
        const firmPadded = firmRaw.padStart(3, '0').slice(0, 10);
        const firmCandidates = firmPadded === firmRaw ? [firmPadded] : [firmPadded, firmRaw];
        const firmIn = firmCandidates.join(',');
        const seen = new Set<string>();
        const out: BeautyService[] = [];
        let beautyTableOk = false;
        let beautyFetchError: unknown = null;

        try {
            const beautyRows = await postgrestGetWithSelectFallback<Record<string, unknown>[]>(
                `/rex_${fn}_beauty_services`,
                {
                    order: 'parent_category.asc.nullsfirst,category.asc,name.asc',
                    limit: 4000,
                },
                'beauty',
                BEAUTY_SERVICES_CATALOG_SELECT,
            );
            beautyTableOk = true;
            for (const r of Array.isArray(beautyRows) ? beautyRows : []) {
                const id = String(r.id);
                if (seen.has(id)) continue;
                const isActive = r.is_active === undefined || r.is_active === null ? true : r.is_active !== false;
                if (!includeInactive && !isActive) continue;
                seen.add(id);
                out.push({ ...(r as unknown as BeautyService), is_active: isActive });
            }
            if (import.meta.env.DEV) {
                console.log(
                    `[beautyService] PostgREST beauty.rex_${fn}_beauty_services → ${out.length} satır`,
                );
            }
        } catch (e) {
            beautyFetchError = e;
            console.warn('[beautyService] PostgREST beauty_services:', e);
        }

        // Backoffice'teki hizmetleri de oku (services tablosu) — beauty_services ile birleştir
        try {
            const erpRows = await postgrestGetWithSelectFallback<Record<string, unknown>[]>(
                `/rex_${fn}_services`,
                {
                    firm_nr: `in.(${firmIn})`,
                    order: 'category.asc.nullslast,name.asc',
                    limit: 4000,
                },
                'public',
                ERP_SERVICES_CATALOG_SELECT,
            );
            for (const r of Array.isArray(erpRows) ? erpRows : []) {
                const id = String(r.id);
                if (seen.has(id)) continue;
                const active = r.is_active;
                if (!includeInactive && active !== undefined && active !== null && active === false) continue;
                seen.add(id);
                out.push(mapFirmServiceRowToBeauty(r));
            }
        } catch (e) {
            console.warn('[beautyService] PostgREST rex_services:', e);
        }

        try {
            const prodRows = await postgrestGetWithSelectFallback<Record<string, unknown>[]>(
                `/rex_${fn}_products`,
                {
                    firm_nr: `in.(${firmIn})`,
                    limit: 5000,
                },
                'public',
                PRODUCTS_SERVICE_CATALOG_SELECT,
            );
            for (const r of Array.isArray(prodRows) ? prodRows : []) {
                if (!productRowIsService(r)) continue;
                if (!includeInactive && !isBeautyServiceCatalogActive(r as { is_active?: boolean | null })) continue;
                const id = String(r.id);
                if (seen.has(id)) continue;
                seen.add(id);
                out.push(mapProductServiceRowToBeauty(r));
            }
        } catch (e) {
            console.warn('[beautyService] PostgREST products (hizmet):', e);
        }

        // Ana beauty_services erişilemediyse ve yedek kaynak da boşsa SQL yoluna düş
        if (!beautyTableOk && out.length === 0) {
            if (beautyFetchError) {
                console.warn(
                    `[beautyService] beauty.rex_${fn}_beauty_services okunamadı; SQL yedeğine düşülüyor`,
                    beautyFetchError,
                );
            }
            return null;
        }

        out.sort((a, b) => {
            const c = String(a.category ?? '').localeCompare(String(b.category ?? ''), 'tr');
            if (c !== 0) return c;
            return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'tr');
        });
        return out;
    } catch (e) {
        console.warn('[beautyService] getServicesPostgrestBranch:', e);
        return null;
    }
}

/** Randevu aralığı — PostgREST çoklu istek + birleştirme */
async function getAppointmentsInRangePostgrestBranch(
    startDate: string,
    endDate: string,
    options?: { includeDepositCollected?: boolean; enrich?: boolean },
): Promise<BeautyAppointment[] | null> {
    if (!shouldUseTenantPostgrestApi()) return null;
    const fn = erpFirmNrForRow();
    const pn = periodPaddedForBeauty();
    const enrich = options?.enrich !== false;
    try {
        const aptPath = `/rex_${fn}_${pn}_beauty_appointments`;
        const depositClause = options?.includeDepositCollected
            ? `,and(deposit_date.gte.${startDate}T00:00:00.000Z,deposit_date.lte.${endDate}T23:59:59.999Z)`
            : '';
        const rows = await postgrestGetWithSelectFallback<Record<string, unknown>[]>(
            aptPath,
            {
                or: `(and(appointment_date.gte.${startDate},appointment_date.lte.${endDate}),and(status.eq.completed,updated_at.gte.${startDate}T00:00:00.000Z,updated_at.lte.${endDate}T23:59:59.999Z)${depositClause})`,
                order: 'appointment_date.asc,appointment_time.asc',
                limit: 4000,
            },
            'beauty',
            BEAUTY_APPOINTMENT_RANGE_SELECT,
        );
        const appointments = Array.isArray(rows) ? rows : [];
        if (!enrich) {
            return appointments.map((a) =>
                normalizeAppointmentRow({
                    ...a,
                    customer_id: a.client_id,
                    date: a.appointment_date,
                    time: a.appointment_time,
                }),
            );
        }
        const svcIds: string[] = [];
        const spIds: string[] = [];
        const custIds: string[] = [];
        const devIds: string[] = [];
        for (const a of appointments) {
            if (a.service_id) svcIds.push(String(a.service_id));
            if (a.specialist_id) spIds.push(String(a.specialist_id));
            if (a.client_id) custIds.push(String(a.client_id));
            if (a.device_id) devIds.push(String(a.device_id));
        }

        const firmIn = fn;
        const [beautySvc, erpSvcList, prodList, spCards, usersList, custRows, devRows] = await Promise.all([
            postgrestGetByIds<Record<string, unknown>>(
                `/rex_${fn}_beauty_services`,
                svcIds,
                'beauty',
                {},
                BEAUTY_SERVICES_NAME_SELECT,
            ),
            postgrestGetByIds<Record<string, unknown>>(
                `/rex_${fn}_services`,
                svcIds,
                'public',
                { firm_nr: `eq.${firmIn}` },
                ERP_SERVICES_NAME_SELECT,
            ),
            postgrestGetByIds<Record<string, unknown>>(
                `/rex_${fn}_products`,
                svcIds,
                'public',
                {},
                PRODUCTS_NAME_SELECT,
            ),
            postgrestGetByIds<Record<string, unknown>>(
                `/rex_${fn}_beauty_specialists`,
                spIds,
                'beauty',
                {},
                BEAUTY_SPECIALISTS_NAME_SELECT,
            ),
            postgrestGetByIds<Record<string, unknown>>(
                '/users',
                spIds,
                'public',
                { firm_nr: `eq.${firmIn}` },
                USERS_SPECIALIST_SELECT,
            ),
            postgrestGetByIds<Record<string, unknown>>(
                `/rex_${fn}_customers`,
                custIds,
                'public',
                {},
                CUSTOMERS_NAME_PHONE_SELECT,
            ),
            postgrestGetByIds<Record<string, unknown>>(
                `/rex_${fn}_beauty_devices`,
                devIds,
                'beauty',
                {},
                BEAUTY_DEVICES_NAME_SELECT,
            ),
        ]);
        const mapBeautySvc = new Map<string, { name: string; color: string }>();
        for (const r of beautySvc) {
            mapBeautySvc.set(String(r.id), {
                name: String(r.name ?? ''),
                color: String(r.color ?? '#6366f1'),
            });
        }

        const mapErpSvc = new Map<string, string>();
        for (const r of erpSvcList) mapErpSvc.set(String(r.id), String(r.name ?? ''));

        const mapProdSvc = new Map<string, string>();
        for (const r of prodList) {
            const nm = String(r.name ?? '').trim();
            if (nm) mapProdSvc.set(String(r.id), nm);
        }

        const mapSpCard = new Map<string, { name: string; color: string }>();
        for (const r of spCards) mapSpCard.set(String(r.id), {
            name: String(r.name ?? ''),
            color: String(r.color ?? '#9333ea'),
        });

        const mapUserSp = new Map<string, string>();
        for (const u of usersList) {
            const nm = String(u.full_name ?? '').trim() || String(u.username ?? '');
            if (nm) mapUserSp.set(String(u.id), nm);
        }

        const mapCust = new Map<string, { name: string; phone: string }>();
        for (const c of custRows) {
            const phone =
                String(c.phone ?? '').trim() || String(c.phone2 ?? '').trim();
            mapCust.set(String(c.id), {
                name: String(c.name ?? ''),
                phone,
            });
        }
        const mapDev = new Map<string, string>();
        for (const d of devRows) mapDev.set(String(d.id), String(d.name ?? ''));

        const merged: BeautyAppointment[] = appointments.map((a) => {
            const sid = a.service_id ? String(a.service_id) : '';
            const bs = sid ? mapBeautySvc.get(sid) : undefined;
            const svcName =
                (bs?.name && bs.name.trim()) ||
                (sid ? mapErpSvc.get(sid) : '') ||
                (sid ? mapProdSvc.get(sid) : '') ||
                '';
            const spid = a.specialist_id ? String(a.specialist_id) : '';
            const spCard = spid ? mapSpCard.get(spid) : undefined;
            const specName =
                (spCard?.name && spCard.name.trim()) ||
                (spid && mapUserSp.get(spid)) ||
                '';
            const specColor = spCard?.color ?? '#9333ea';
            const cid = a.client_id ? String(a.client_id) : '';
            const cust = cid ? mapCust.get(cid) : undefined;
            const did = a.device_id ? String(a.device_id) : '';
            const row: Record<string, unknown> & { clinical_data?: unknown } = {
                ...a,
                service_name: svcName,
                service_color: bs?.color ?? '#6366f1',
                specialist_name: specName,
                specialist_color: specColor,
                customer_name: cust?.name ?? '',
                customer_phone: cust?.phone || undefined,
                device_name: did ? mapDev.get(did) ?? '' : '',
            };
            return normalizeAppointmentRow(row);
        });
        return merged;
    } catch (e) {
        console.warn('[beautyService] getAppointmentsInRange PostgREST:', e);
        return null;
    }
}

/** Uzman listesi — kullanıcılar + güzellik kartı (PostgREST) */
async function getSpecialistsPostgrestBranch(): Promise<BeautySpecialist[] | null> {
    if (!shouldUseTenantPostgrestApi()) return null;
    const palette = ['#9333ea', '#6366f1', '#0d9488', '#ea580c', '#db2777', '#0891b2', '#7c3aed', '#059669'];
    const fn = erpFirmNrForRow();
    try {
        const { postgrest } = await import('./api/postgrestClient');
        let userRows: Record<string, unknown>[] = [];
        try {
            const u = await postgrest.get<Record<string, unknown>[]>(
                '/users',
                {
                    select: 'id,full_name,username,phone,email,is_active',
                    firm_nr: `eq.${fn}`,
                    order: 'full_name.asc',
                    limit: 800,
                },
                { schema: 'public' }
            );
            userRows = Array.isArray(u) ? u : [];
        } catch {
            return null;
        }

        const spRows = await postgrestGetWithSelectFallback<Record<string, unknown>[]>(
            `/rex_${fn}_beauty_specialists`,
            { order: 'name.asc', limit: 800 },
            'beauty',
            BEAUTY_SPECIALISTS_CATALOG_SELECT,
        );
        const spById = new Map<string, Record<string, unknown>>();
        for (const r of Array.isArray(spRows) ? spRows : []) spById.set(String(r.id), r);

        const fromUsers: BeautySpecialist[] = userRows.map((u, i) => {
            const bs = spById.get(String(u.id));
            const name =
                (bs?.name != null && String(bs.name).trim()) ||
                String(u.full_name ?? '').trim() ||
                String(u.username ?? '');
            return {
                id: String(u.id),
                name,
                phone: u.phone != null ? String(u.phone) : undefined,
                email: u.email != null ? String(u.email) : undefined,
                specialty: bs?.specialty != null ? String(bs.specialty) : undefined,
                color: (bs?.color as string) || palette[i % palette.length],
                commission_rate: Number(bs?.commission_rate ?? 0) || 0,
                product_unit_commission: Number(bs?.product_unit_commission ?? 0) || 0,
                is_active: (bs?.is_active !== undefined ? bs?.is_active : u.is_active) !== false,
                avatar_url: bs?.avatar_url != null ? String(bs.avatar_url) : undefined,
                working_hours: bs?.working_hours ?? undefined,
            } as BeautySpecialist;
        });

        const userIds = new Set(userRows.map((u) => String(u.id)));
        const legacy: BeautySpecialist[] = [];
        for (const r of Array.isArray(spRows) ? spRows : []) {
            if (userIds.has(String(r.id))) continue;
            legacy.push({
                id: String(r.id),
                name: String(r.name ?? ''),
                phone: r.phone != null ? String(r.phone) : undefined,
                email: r.email != null ? String(r.email) : undefined,
                specialty: r.specialty != null ? String(r.specialty) : undefined,
                color: (r.color as string) ?? '#9333ea',
                commission_rate: Number(r.commission_rate) || 0,
                product_unit_commission: Number(r.product_unit_commission) || 0,
                is_active: r.is_active !== false,
                avatar_url: r.avatar_url != null ? String(r.avatar_url) : undefined,
                working_hours: r.working_hours ?? undefined,
            } as BeautySpecialist);
        }
        return [...fromUsers, ...legacy];
    } catch (e) {
        console.warn('[beautyService] getSpecialists PostgREST:', e);
        return null;
    }
}

/** Aylık seri için: önce güzellik hizmet kartı, yoksa ERP hizmet / stok hizmeti */
async function resolveServiceForMonthlySeries(serviceId: string): Promise<{
    name: string;
    price: number;
    duration_min: number;
    default_sessions: number;
} | null> {
    const svt = postgres.getCardTableName('beauty_services', 'beauty');
    try {
        const { rows } = await postgres.query(
            `SELECT name, price, duration_min, COALESCE(default_sessions, 1) AS default_sessions
             FROM ${svt} WHERE id = $1 AND COALESCE(is_active, true) = true`,
            [serviceId]
        );
        const r = rows[0] as Record<string, unknown> | undefined;
        if (r) {
            return {
                name: String(r.name ?? ''),
                price: Number(r.price ?? 0),
                duration_min: Math.max(1, Math.round(Number(r.duration_min ?? 30))),
                default_sessions: Math.max(1, Math.round(Number(r.default_sessions ?? 1))),
            };
        }
    } catch {
        try {
            const { rows } = await postgres.query(
                `SELECT name, price, duration_min FROM ${svt} WHERE id = $1 AND COALESCE(is_active, true) = true`,
                [serviceId]
            );
            const r = rows[0] as Record<string, unknown> | undefined;
            if (r) {
                return {
                    name: String(r.name ?? ''),
                    price: Number(r.price ?? 0),
                    duration_min: Math.max(1, Math.round(Number(r.duration_min ?? 30))),
                    default_sessions: 1,
                };
            }
        } catch {
            /* devam */
        }
    }

    const firmRaw = String(ERP_SETTINGS.firmNr ?? '001').trim();
    const firmPadded = firmRaw.padStart(3, '0').slice(0, 10);
    const firmCandidates =
        firmPadded === firmRaw ? [firmPadded] : [firmPadded, firmRaw];
    const firmInSql = firmCandidates.map((_, i) => `$${i + 2}`).join(', ');

    const svcTbl = postgres.getCardTableName('services');
    try {
        const { rows } = await postgres.query(
            `SELECT name, unit_price, unit, category FROM ${svcTbl}
             WHERE id = $1 AND firm_nr IN (${firmInSql})`,
            [serviceId, ...firmCandidates]
        );
        const r = rows[0] as Record<string, unknown> | undefined;
        if (r) {
            return {
                name: String(r.name ?? ''),
                price: Number(r.unit_price ?? 0),
                duration_min: inferDurationMinFromUnit(r.unit),
                default_sessions: 1,
            };
        }
    } catch {
        /* */
    }

    const prodTbl = postgres.getCardTableName('products');
    try {
        const { rows } = await postgres.query(
            `SELECT name, price, unit FROM ${prodTbl}
             WHERE id = $1 AND firm_nr IN (${firmInSql})
               AND (
                 LOWER(TRIM(COALESCE(material_type, ''))) = 'service'
                 OR LOWER(TRIM(COALESCE(materialtype, ''))) = 'service'
               )`,
            [serviceId, ...firmCandidates]
        );
        const r = rows[0] as Record<string, unknown> | undefined;
        if (r) {
            return {
                name: String(r.name ?? ''),
                price: Number(r.price ?? 0),
                duration_min: inferDurationMinFromUnit(r.unit),
                default_sessions: 1,
            };
        }
    } catch {
        /* */
    }

    return null;
}

/** ERP kasa + müşteri puanı — tek sefer tahsilat (kalem ayrı güzellik fişlerinden sonra toplam). */
type BeautyErpSyncContext = {
    invoiceNumber: string;
    /** Varsa fiş notunda kaynak beauty_sales kaydı */
    beautySaleId?: string;
    /**
     * Plan §6 Adım 5 — opsiyonel peşinat ↔ satış bağlantı metadata'sı.
     * `notes` içine `rex_appt:{id}|parent_sale:{id}|sale_group:{id}|deposit:1` formunda
     * yazılır; `salesAPI.create` bunu `notes` alanında korur ve customerDebtCollection
     * `notes::text LIKE '%rex_appt:...%'` ile parse eder.
     */
    linkedAppointmentId?: string | null;
    parentSaleId?: string | null;
    saleGroupId?: string | null;
    isDeposit?: boolean | null;
};

/**
 * Peşinat bağlantı metadata'sını `notes` string'ine ekler/çıkarır.
 * Tek doğruluk kaynağı: `rex_appt:<uuid>|parent_sale:<uuid>|...`
 * UI/rapor tarafı parse için bu fonksiyon kullanılır.
 */
function encodeSaleLinkTags(notes: string | null | undefined, ctx: BeautyErpSyncContext): string {
    const parts: string[] = [];
    if (ctx.linkedAppointmentId) parts.push(`rex_appt:${ctx.linkedAppointmentId}`);
    if (ctx.parentSaleId) parts.push(`parent_sale:${ctx.parentSaleId}`);
    if (ctx.saleGroupId) parts.push(`sale_group:${ctx.saleGroupId}`);
    if (ctx.isDeposit === true) parts.push('deposit:1');
    const tag = parts.length > 0 ? parts.join('|') : '';
    const base = String(notes ?? '').trim();
    // Mevcut tag bloğunu temizle
    const cleanedBase = base
        .replace(/rex_appt:[0-9a-f-]{36}\|?/gi, '')
        .replace(/parent_sale:[0-9a-f-]{36}\|?/gi, '')
        .replace(/sale_group:[^|]+\|?/gi, '')
        .replace(/deposit:1\|?/gi, '')
        .replace(/\|\s*$/, '')
        .trim();
    if (!tag) return cleanedBase;
    return cleanedBase ? `${cleanedBase} | ${tag}` : tag;
}

async function runBeautySaleErpAndLoyalty(
    sale: Partial<BeautySale>,
    items: Partial<BeautySaleItem>[],
    ctx: BeautyErpSyncContext,
): Promise<void> {
    const erpItems: SaleItem[] = (items.length > 0 ? items : [{
        name: 'Güzellik',
        quantity: 1,
        unit_price: sale.total ?? 0,
        total: sale.total ?? 0,
        discount: 0,
        item_type: 'service',
    }]).map((item) => {
        const line = item as Partial<BeautySaleItem>;
        const rawType = String(line.item_type ?? 'service').trim().toLowerCase();
        return {
        productId: line.item_id
            ? String(line.item_id)
            : `beauty-${String(line.item_type ?? 'line')}-${String(line.name ?? 'x').slice(0, 24)}`,
        productName: String(line.name ?? 'Kalem'),
        quantity: Number(line.quantity ?? 1),
        price: Number(line.unit_price ?? 0),
        discount: Number(line.discount ?? 0),
        total: Number(line.total ?? 0),
        lineType: rawType === 'product' ? 'Malzeme' : 'Hizmet',
    };
    });

    const customerLabel = await resolveBeautyCustomerName(
        sale.customer_id,
        sale.customer_name != null ? String(sale.customer_name) : undefined
    );
    const dateIso = new Date().toISOString();
    const paymentRows = Array.isArray((sale as BeautySale & { payments?: Array<{ method?: string; amount?: number; currency?: string; cash_register_id?: string | null }> }).payments)
        ? (sale as BeautySale & { payments?: Array<{ method?: string; amount?: number; currency?: string; cash_register_id?: string | null }> }).payments
        : undefined;

    try {
        const noteTail = sale.notes?.trim() ? String(sale.notes).trim() : 'Güzellik satışı';
        // Plan §6 Adım 5 — peşinat/parent/sale_group tag'lerini notes'a ekle
        const taggedNotes = encodeSaleLinkTags(noteTail, ctx);
        const erpNotes = ctx.beautySaleId
            ? `GüzellikPOS|beauty_sale_id:${ctx.beautySaleId}|${taggedNotes}`
            : `GüzellikPOS|checkout_tek_tahsilat|${taggedNotes}`;

        const settlement = resolvePosCheckoutSettlement(Number(sale.total ?? 0), paymentRows ?? null);
        const erpPaymentMethod = settlement.paymentMethod;

        await useSaleStore.getState().addSale({
            id: uuidv4(),
            receiptNumber: ctx.invoiceNumber,
            date: dateIso,
            customerId: sale.customer_id ?? undefined,
            customerName: customerLabel || 'Peşin Müşteri',
            items: erpItems,
            subtotal: Number(sale.subtotal ?? 0),
            discount: Number(sale.discount ?? 0),
            tax: Number(sale.tax ?? 0),
            total: Number(sale.total ?? 0),
            paymentMethod: erpPaymentMethod,
            payments: settlement.payments.map((p) => ({
                method: String(p.method || erpPaymentMethod),
                amount: Number(p.amount) || 0,
                currency: p.currency,
                cash_register_id: p.cash_register_id ?? null,
            })),
            paymentStatus: 'paid',
            status: 'completed',
            notes: erpNotes,
            cashier: resolveWriteCashierName(currentLoginCashierName()),
            userId: currentLoginUserId(),
            storeId: currentLoginStoreId(),
            firmNr: ERP_SETTINGS.firmNr,
            periodNr: ERP_SETTINGS.periodNr,
        });
    } catch (erpErr) {
        const detail = erpErr instanceof Error ? erpErr.message : String(erpErr);
        console.error('[beautyService] ERP addSale başarısız', {
            invoiceNumber: ctx.invoiceNumber,
            beautySaleId: ctx.beautySaleId,
            error: erpErr,
        });
        toast.warning('Fatura / kasa kaydı oluşturulamadı', {
            description:
                `Güzellik satışı veritabanında duruyor (Fiş: ${ctx.invoiceNumber}). Muhasebe ve kasa tarafını kontrol edin. Hata: ${detail}`,
            duration: 14_000,
        });
        throw new Error(
            `Güzellik satışı kaydedildi ancak perakende fatura veya kasa işlenemedi. Fiş: ${ctx.invoiceNumber}. ${detail}`
        );
    }

    const cid = pgUuidOrNull(sale.customer_id);
    const tot = Number(sale.total ?? 0);
    if (cid && tot > 0) {
        try {
            await useCustomerStore.getState().updatePurchaseHistory(cid, tot);
            const pts = Math.floor(tot / 100);
            if (pts > 0) await useCustomerStore.getState().updatePoints(cid, pts);
        } catch (e) {
            console.warn('[beautyService] Müşteri alışveriş / puan güncellenemedi:', e);
        }
    }
}

/** İptal kimliği: randevu, satış grubu, fiş. Cari id okunmaz. */
async function readBeautyCancelScope(appointmentId: string): Promise<BeautyCancelSqlArgs> {
    const aid = String(appointmentId ?? '').trim();
    const fallback = beautyCancelSqlArgsFromRow({ id: aid });
    if (!aid) return fallback;
    try {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const rows = await postgrest.get<Array<Record<string, unknown>>>(
                `/rex_${fn}_${pn}_beauty_appointments`,
                {
                    select: 'id,sale_group_id,remainder_sale_id,remainder_sale_fiche_no,deposit_sale_id',
                    id: `eq.${aid}`,
                    limit: 1,
                },
                { schema: 'beauty' },
            );
            const row = Array.isArray(rows) ? rows[0] : undefined;
            if (!row) return fallback;
            return beautyCancelSqlArgsFromRow({
                id: aid,
                sale_group_id: row.sale_group_id == null ? null : String(row.sale_group_id),
                remainder_sale_id: row.remainder_sale_id == null ? null : String(row.remainder_sale_id),
                remainder_sale_fiche_no: row.remainder_sale_fiche_no == null ? null : String(row.remainder_sale_fiche_no),
                deposit_sale_id: row.deposit_sale_id == null ? null : String(row.deposit_sale_id),
            });
        }
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const { rows } = await postgres.query<{
            sale_group_id: string | null;
            remainder_sale_id: string | null;
            remainder_sale_fiche_no: string | null;
            deposit_sale_id: string | null;
        }>(
            `SELECT sale_group_id,
                    remainder_sale_id::text AS remainder_sale_id,
                    remainder_sale_fiche_no,
                    deposit_sale_id::text AS deposit_sale_id
               FROM ${table}
              WHERE id::text = $1::text
              LIMIT 1`,
            [aid],
        );
        const row = rows?.[0];
        if (!row) return fallback;
        return beautyCancelSqlArgsFromRow({ id: aid, ...row });
    } catch (e) {
        console.warn('[beautyService] iptal kimliği okunamadı:', e);
        return fallback;
    }
}

/**
 * Aynı faturanın randevu satırlarını iptal eder.
 * Süzgeç randevu id, satış grubu, satış id veya fiş no.
 * Cari id ile UPDATE yazılmaz.
 */
async function markBeautyAppointmentsCancelledByIdentity(appointmentId: string): Promise<string[]> {
    const aid = String(appointmentId ?? '').trim();
    if (!aid) return [];
    const scope = await readBeautyCancelScope(aid);
    const ids = new Set<string>(scope.appointmentIds.length ? scope.appointmentIds : [aid]);
    try {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const path = `/rex_${fn}_${pn}_beauty_appointments`;
            const pull = async (filter: Record<string, string>) => {
                const part = await postgrest.get<Array<{ id?: string }>>(
                    path,
                    { select: 'id', ...filter, limit: 50 },
                    { schema: 'beauty' },
                );
                for (const row of Array.isArray(part) ? part : []) {
                    const id = String(row?.id ?? '').trim();
                    if (id) ids.add(id);
                }
            };
            for (const group of scope.saleGroupIds) await pull({ sale_group_id: `eq.${group}` });
            for (const saleId of scope.saleIds) {
                await pull({ remainder_sale_id: `eq.${saleId}` });
            }
            for (const fiche of scope.ficheNos) await pull({ remainder_sale_fiche_no: `eq.${fiche}` });
            const now = new Date().toISOString();
            for (const id of ids) {
                await postgrest.patch(
                    `${path}?id=eq.${encodeURIComponent(id)}`,
                    { status: 'cancelled', updated_at: now },
                    { schema: 'beauty', prefer: 'return=minimal' },
                );
            }
            return [...ids];
        }
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const { rows } = await postgres.query<{ id: string }>(
            `UPDATE ${table}
                SET status = 'cancelled', updated_at = NOW()
              WHERE ${BEAUTY_CANCEL_APPOINTMENT_WHERE_SQL}
              RETURNING id::text AS id`,
            [scope.appointmentIds, scope.saleGroupIds, scope.saleIds, scope.ficheNos],
        );
        for (const row of rows || []) {
            const id = String(row?.id ?? '').trim();
            if (id) ids.add(id);
        }
    } catch (e) {
        console.warn('[beautyService] fiş kimliğiyle iptal yazılamadı:', e);
        try {
            if (!shouldUseTenantPostgrestApi()) {
                const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
                await postgres.query(
                    `UPDATE ${table} SET status = 'cancelled', updated_at = NOW() WHERE id::text = $1::text`,
                    [aid],
                );
            }
        } catch (inner) {
            console.warn('[beautyService] randevu iptali yazılamadı:', inner);
        }
    }
    return [...ids];
}

const BEAUTY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bağlı randevu kimliği kayıp ödenmiş fiş, aynı ziyaretin açık randevularını kapatır.
 * Kasa satırı yazılmaz.
 */
async function orphanPaidVisitCloseIds(openIds: string[]): Promise<string[]> {
    if (openIds.length === 0) return [];
    try {
        const fn = erpFirmNrForRow();
        const pn = erpPeriodNrForRow();
        let appointments: Array<Record<string, unknown>> = [];
        let sales: Array<Record<string, unknown>> = [];
        let items: Array<Record<string, unknown>> = [];
        let known = new Set(openIds.map((id) => id.toLowerCase()));

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const aptPath = `/rex_${fn}_${pn}_beauty_appointments`;
            const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
            const itemsPath = `/rex_${fn}_${pn}_beauty_sale_items`;
            for (let i = 0; i < openIds.length; i += BEAUTY_PGREST_CHUNK) {
                const chunk = openIds.slice(i, i + BEAUTY_PGREST_CHUNK);
                const part = await postgrest.get<Array<Record<string, unknown>>>(
                    aptPath,
                    {
                        select: 'id,client_id,service_id,sale_group_id,status,total_price,created_at',
                        id: `in.(${chunk.join(',')})`,
                    },
                    { schema: 'beauty' },
                );
                appointments.push(...(Array.isArray(part) ? part : []));
            }
            const customers = [...new Set(
                appointments
                    .map((row) => String(row.client_id ?? '').trim())
                    .filter((id) => BEAUTY_UUID_RE.test(id)),
            )];
            if (customers.length === 0) return [];
            for (let i = 0; i < customers.length; i += BEAUTY_PGREST_CHUNK) {
                const chunk = customers.slice(i, i + BEAUTY_PGREST_CHUNK);
                const part = await postgrest.get<Array<Record<string, unknown>>>(
                    salesPath,
                    {
                        select: 'id,customer_id,linked_appointment_id,is_deposit,paid_amount,total,payment_status,notes,created_at',
                        customer_id: `in.(${chunk.join(',')})`,
                        limit: 500,
                    },
                    { schema: 'beauty' },
                );
                sales.push(...(Array.isArray(part) ? part : []));
            }
            const saleIds = [...new Set(sales.map((row) => String(row.id ?? '').trim()).filter((id) => BEAUTY_UUID_RE.test(id)))];
            for (let i = 0; i < saleIds.length; i += BEAUTY_PGREST_CHUNK) {
                const chunk = saleIds.slice(i, i + BEAUTY_PGREST_CHUNK);
                const part = await postgrest.get<Array<Record<string, unknown>>>(
                    itemsPath,
                    {
                        select: 'sale_id,item_id,item_type',
                        sale_id: `in.(${chunk.join(',')})`,
                        limit: 1000,
                    },
                    { schema: 'beauty' },
                );
                items.push(...(Array.isArray(part) ? part : []));
            }
            const linkedIds = [...new Set(
                sales
                    .map((row) => String(row.linked_appointment_id ?? '').trim())
                    .filter((id) => BEAUTY_UUID_RE.test(id)),
            )];
            for (let i = 0; i < linkedIds.length; i += BEAUTY_PGREST_CHUNK) {
                const chunk = linkedIds.slice(i, i + BEAUTY_PGREST_CHUNK);
                const part = await postgrest.get<Array<Record<string, unknown>>>(
                    aptPath,
                    { select: 'id', id: `in.(${chunk.join(',')})` },
                    { schema: 'beauty' },
                );
                for (const row of Array.isArray(part) ? part : []) {
                    const id = String(row.id ?? '').trim().toLowerCase();
                    if (id) known.add(id);
                }
            }
        } else {
            const aptT = postgres.getMovementTableName('beauty_appointments', 'beauty');
            const salesT = postgres.getMovementTableName('beauty_sales', 'beauty');
            const itemsT = postgres.getMovementTableName('beauty_sale_items', 'beauty');
            const aptRes = await postgres.query(
                `SELECT id::text AS id, client_id::text AS client_id, service_id::text AS service_id,
                        sale_group_id::text AS sale_group_id, status, total_price, created_at
                   FROM ${aptT}
                  WHERE id = ANY($1::uuid[])`,
                [openIds],
            );
            appointments = Array.isArray(aptRes.rows) ? aptRes.rows : [];
            const customers = [...new Set(
                appointments.map((row) => String(row.client_id ?? '').trim()).filter((id) => BEAUTY_UUID_RE.test(id)),
            )];
            if (customers.length === 0) return [];
            const saleRes = await postgres.query(
                `SELECT id::text AS id, customer_id::text AS customer_id,
                        linked_appointment_id::text AS linked_appointment_id,
                        COALESCE(is_deposit, false) AS is_deposit,
                        COALESCE(paid_amount, 0) AS paid_amount,
                        COALESCE(total, 0) AS total,
                        COALESCE(payment_status, '') AS payment_status,
                        COALESCE(notes, '') AS notes,
                        created_at
                   FROM ${salesT}
                  WHERE customer_id = ANY($1::uuid[])`,
                [customers],
            );
            sales = Array.isArray(saleRes.rows) ? saleRes.rows : [];
            const saleIds = sales.map((row) => String(row.id ?? '').trim()).filter((id) => BEAUTY_UUID_RE.test(id));
            if (saleIds.length > 0) {
                const itemRes = await postgres.query(
                    `SELECT sale_id::text AS sale_id, item_id::text AS item_id, COALESCE(item_type, '') AS item_type
                       FROM ${itemsT}
                      WHERE sale_id = ANY($1::uuid[])`,
                    [saleIds],
                );
                items = Array.isArray(itemRes.rows) ? itemRes.rows : [];
            }
            const linkedIds = [...new Set(
                sales.map((row) => String(row.linked_appointment_id ?? '').trim()).filter((id) => BEAUTY_UUID_RE.test(id)),
            )];
            if (linkedIds.length > 0) {
                const knownRes = await postgres.query(
                    `SELECT id::text AS id FROM ${aptT} WHERE id = ANY($1::uuid[])`,
                    [linkedIds],
                );
                for (const row of Array.isArray(knownRes.rows) ? knownRes.rows : []) {
                    const id = String(row.id ?? '').trim().toLowerCase();
                    if (id) known.add(id);
                }
            }
        }

        return appointmentIdsClosedByOrphanPaidVisit({
            appointments: appointments.map((row) => ({
                id: String(row.id ?? ''),
                client_id: String(row.client_id ?? ''),
                service_id: String(row.service_id ?? ''),
                sale_group_id: row.sale_group_id == null ? '' : String(row.sale_group_id),
                status: String(row.status ?? ''),
                total_price: Number(row.total_price) || 0,
                created_at: row.created_at == null ? '' : String(row.created_at),
            })),
            sales: sales.map((row) => ({
                id: String(row.id ?? ''),
                customerId: String(row.customer_id ?? ''),
                appointmentId: String(row.linked_appointment_id ?? ''),
                linkedAppointmentId: String(row.linked_appointment_id ?? ''),
                isDeposit: row.is_deposit === true,
                paidAmount: Number(row.paid_amount) || 0,
                total: Number(row.total) || 0,
                paymentStatus: String(row.payment_status ?? ''),
                notes: String(row.notes ?? ''),
                createdAt: row.created_at == null ? '' : String(row.created_at),
            })),
            items: items.map((row) => ({
                saleId: String(row.sale_id ?? ''),
                itemId: String(row.item_id ?? ''),
                itemType: String(row.item_type ?? ''),
            })),
            knownAppointmentIds: known,
        });
    } catch (error) {
        console.warn(
            '[beautyService] kayıp bağlantılı hizmet fişi eşleşmedi:',
            error instanceof Error ? error.message : error,
        );
        return [];
    }
}

export const beautyService = {

    /**
     * Profil / geçmiş sorguları: aynı telefon, e-posta, kod veya (uzun) ünvana sahip tüm cari kartlarının id'lerini döner.
     * `$1::uuid` kullanılmaz; geçersiz id veya köprü uyumsuzluğu durumunda tek id ile devam edilir.
     */
    async resolveLinkedCustomerIdsForProfile(
        customerId: string,
        opts?: BeautyCustomerProfileQueryOpts | null,
    ): Promise<string[]> {
        const ct = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        const phoneDigits = String(opts?.phone ?? '').replace(/\D/g, '');
        const emailNorm = String(opts?.email ?? '').trim().toLowerCase();
        const codeTrim = String(opts?.code ?? '').trim();
        const nameTrim = String(opts?.name ?? '').trim();
        const idTrim = String(customerId ?? '').trim();
        try {
            const { rows } = await postgres.query(
                `SELECT DISTINCT c.id::text AS id
                 FROM ${ct} c
                 WHERE (
                     -- Önce id: firm_nr uyuşmasa bile kart varsa yakala (çoklu tenant / demo sapması)
                     (NULLIF($1::text, '') IS NOT NULL AND c.id::text = $1::text)
                     OR (
                         lpad(trim(c.firm_nr::text), 3, '0') = $2
                         AND (
                             ($3::text IS NOT NULL AND LENGTH($3::text) >= 8
                                 AND REGEXP_REPLACE(COALESCE(c.phone, ''), '[^0-9]', '', 'g') = $3)
                             OR ($4::text IS NOT NULL AND $4::text <> ''
                                 AND LOWER(TRIM(COALESCE(c.email, ''))) = $4)
                             OR ($5::text IS NOT NULL AND LENGTH(TRIM($5::text)) >= 1
                                 AND UPPER(TRIM(COALESCE(c.code, ''))) = UPPER(TRIM($5::text)))
                             OR ($6::text IS NOT NULL AND LENGTH(TRIM($6::text)) >= 8
                                 AND LOWER(TRIM(c.name)) = LOWER(TRIM($6::text)))
                         )
                     )
                   )`,
                [idTrim || null, fn, phoneDigits || null, emailNorm || null, codeTrim || null, nameTrim || null],
            );
            const out = rows.map((r: { id: string }) => String(r.id));
            return out.length > 0 ? out : idTrim ? [idTrim] : [];
        } catch (e) {
            console.warn('[beautyService] resolveLinkedCustomerIdsForProfile failed:', e);
            return idTrim ? [idTrim] : [];
        }
    },

    // =========================================================================
    // CUSTOMERS  (general rex_{firm}_customers table)
    // =========================================================================
    async getCustomers(options?: { includeAppointmentStats?: boolean }): Promise<BeautyCustomer[]> {
        const includeAppointmentStats = options?.includeAppointmentStats !== false;
        const { sortByFileIdAsc } = await import('../utils/customerFileIdSort');
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const rows = await postgrest.get<BeautyCustomer[]>(
                    `/rex_${fn}_customers`,
                    {
                        select:
                            'id,code,name,phone,phone2,age,birth_date,file_id,occupation,gender,customer_tier,heard_from,email,address,city,points,total_spent,balance,is_active,merged_into_id,notes,created_at',
                        is_active: 'eq.true',
                        firm_nr: `eq.${fn}`,
                        order: 'file_id.asc.nullslast,name.asc',
                        limit: 5000,
                    },
                    { schema: 'public' }
                );
                const list = Array.isArray(rows) ? rows : [];
                if (!includeAppointmentStats) {
                    return sortByFileIdAsc(list);
                }

                const pn = periodPaddedForBeauty();
                type AptAggRow = {
                    client_id?: string | null;
                    appointment_date?: string | null;
                    appointment_time?: string | null;
                    service_id?: string | null;
                };
                type CustAptAgg = {
                    appointment_count: number;
                    last_appointment_date?: string;
                    last_service_id?: string;
                    last_time?: string;
                };
                const byClient = new Map<string, CustAptAgg>();
                try {
                    const aptPath = `/rex_${fn}_${pn}_beauty_appointments`;
                    const PAGE = 5000;
                    for (let offset = 0; ; offset += PAGE) {
                        const part = await postgrest.get<AptAggRow[]>(
                            aptPath,
                            {
                                select: 'client_id,appointment_date,appointment_time,service_id',
                                order: 'appointment_date.desc,appointment_time.desc',
                                limit: PAGE,
                                offset,
                            },
                            { schema: 'beauty' },
                        );
                        const chunk = Array.isArray(part) ? part : [];
                        for (const r of chunk) {
                            const cid = String(r.client_id ?? '').trim();
                            if (!cid) continue;
                            const ymd = String(r.appointment_date ?? '').slice(0, 10);
                            const hhmm = normalizeAppointmentTimeCell(r.appointment_time);
                            let acc = byClient.get(cid);
                            if (!acc) {
                                acc = {
                                    appointment_count: 0,
                                    last_appointment_date: ymd || undefined,
                                    last_service_id: r.service_id ? String(r.service_id) : undefined,
                                    last_time: hhmm || undefined,
                                };
                                byClient.set(cid, acc);
                            }
                            acc.appointment_count += 1;
                            if (ymd) {
                                const cur = acc.last_appointment_date ?? '';
                                const better =
                                    !cur ||
                                    ymd > cur ||
                                    (ymd === cur && (hhmm || '') > (acc.last_time || ''));
                                if (better) {
                                    acc.last_appointment_date = ymd;
                                    acc.last_time = hhmm || undefined;
                                    acc.last_service_id = r.service_id
                                        ? String(r.service_id)
                                        : undefined;
                                }
                            }
                        }
                        if (chunk.length < PAGE) break;
                    }
                } catch (e) {
                    console.warn('[beautyService] getCustomers apt agg PostgREST:', e);
                }

                const svcIds = [...byClient.values()]
                    .map(a => a.last_service_id)
                    .filter((id): id is string => Boolean(id));
                let nameBySvc = new Map<string, string>();
                try {
                    nameBySvc = await resolveServiceNamesPostgrest(svcIds);
                } catch {
                    /* */
                }

                return sortByFileIdAsc(
                    list.map((c: BeautyCustomer): BeautyCustomer => {
                        const a = byClient.get(String(c.id));
                        return {
                            ...c,
                            appointment_count: a?.appointment_count ?? 0,
                            last_appointment_date: a?.last_appointment_date,
                            last_service_name: a?.last_service_id
                                ? nameBySvc.get(a.last_service_id)
                                : undefined,
                        };
                    }),
                );
            } catch (e) {
                console.warn('[beautyService] getCustomers PostgREST (basit liste, randevu sayıları yok):', e);
            }
        }
        const t = postgres.getCardTableName('customers');
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const svc = postgres.getCardTableName('beauty_services', 'beauty');
        const svcFirm = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');
        const fn = erpFirmNrForRow();
        const customerOrderSql = `
              CASE WHEN NULLIF(BTRIM(COALESCE(c.file_id, '')), '') ~ '^[0-9]+$'
                THEN NULLIF(BTRIM(c.file_id), '')::bigint ELSE NULL END ASC NULLS LAST,
              NULLIF(BTRIM(COALESCE(c.file_id, '')), '') ASC NULLS LAST,
              c.name ASC`;
        if (!includeAppointmentStats) {
            try {
                const { rows } = await postgres.query(`
            SELECT
                c.id, c.code, c.name, c.phone, c.phone2, c.age, c.birth_date, c.file_id, c.occupation,
                c.gender, c.customer_tier, c.heard_from, c.email,
                c.address, c.city, c.points, c.total_spent, c.balance,
                c.is_active, c.merged_into_id, c.notes, c.created_at
            FROM ${t} c
            WHERE COALESCE(c.is_active, true) = true
              AND lpad(trim(c.firm_nr::text), 3, '0') = $1
            ORDER BY
              ${customerOrderSql}
        `, [fn]);
                return sortByFileIdAsc(rows as BeautyCustomer[]);
            } catch (e) {
                console.warn('[beautyService] getCustomers lite with merged_into_id failed, fallback:', e);
                const { rows } = await postgres.query(`
            SELECT
                c.id, c.code, c.name, c.phone, c.phone2, c.age, c.birth_date, c.file_id, c.occupation,
                c.gender, c.customer_tier, c.heard_from, c.email,
                c.address, c.city, c.points, c.total_spent, c.balance,
                c.is_active, c.notes, c.created_at
            FROM ${t} c
            WHERE COALESCE(c.is_active, true) = true
              AND lpad(trim(c.firm_nr::text), 3, '0') = $1
            ORDER BY
              ${customerOrderSql}
        `, [fn]);
                return sortByFileIdAsc(rows as BeautyCustomer[]);
            }
        }
        try {
            const { rows } = await postgres.query(`
            SELECT
                c.id, c.code, c.name, c.phone, c.phone2, c.age, c.birth_date, c.file_id, c.occupation,
                c.gender, c.customer_tier, c.heard_from, c.email,
                c.address, c.city, c.points, c.total_spent, c.balance,
                c.is_active, c.merged_into_id, c.notes, c.created_at,
                COUNT(a.id)::int          AS appointment_count,
                MAX(a.appointment_date)   AS last_appointment_date,
                (SELECT COALESCE(sb.name, sf.name, pr.name)
                 FROM ${apt} la
                 LEFT JOIN ${svc} sb ON sb.id = la.service_id
                 LEFT JOIN ${svcFirm} sf ON sf.id = la.service_id AND sf.firm_nr = $1
                 LEFT JOIN ${prodTbl} pr ON pr.id = la.service_id AND pr.firm_nr = $1
                 WHERE la.client_id = c.id
                 ORDER BY la.appointment_date DESC NULLS LAST, la.appointment_time DESC NULLS LAST
                 LIMIT 1)              AS last_service_name
            FROM ${t} c
            LEFT JOIN ${apt} a ON a.client_id = c.id
            WHERE COALESCE(c.is_active, true) = true
              AND lpad(trim(c.firm_nr::text), 3, '0') = $2
            GROUP BY c.id
            ORDER BY
              ${customerOrderSql}
        `, [fn, fn]);
            return sortByFileIdAsc(rows as BeautyCustomer[]);
        } catch (e) {
            console.warn('[beautyService] getCustomers with merged_into_id failed, fallback:', e);
            const { rows } = await postgres.query(`
            SELECT
                c.id, c.code, c.name, c.phone, c.phone2, c.age, c.birth_date, c.file_id, c.occupation,
                c.gender, c.customer_tier, c.heard_from, c.email,
                c.address, c.city, c.points, c.total_spent, c.balance,
                c.is_active, c.notes, c.created_at,
                COUNT(a.id)::int          AS appointment_count,
                MAX(a.appointment_date)   AS last_appointment_date,
                (SELECT COALESCE(sb.name, sf.name, pr.name)
                 FROM ${apt} la
                 LEFT JOIN ${svc} sb ON sb.id = la.service_id
                 LEFT JOIN ${svcFirm} sf ON sf.id = la.service_id AND sf.firm_nr = $1
                 LEFT JOIN ${prodTbl} pr ON pr.id = la.service_id AND pr.firm_nr = $1
                 WHERE la.client_id = c.id
                 ORDER BY la.appointment_date DESC NULLS LAST, la.appointment_time DESC NULLS LAST
                 LIMIT 1)              AS last_service_name
            FROM ${t} c
            LEFT JOIN ${apt} a ON a.client_id = c.id
            WHERE COALESCE(c.is_active, true) = true
              AND lpad(trim(c.firm_nr::text), 3, '0') = $2
            GROUP BY c.id
            ORDER BY
              ${customerOrderSql}
        `, [fn, fn]);
            return sortByFileIdAsc(rows as BeautyCustomer[]);
        }
    },

    async searchCustomers(term: string): Promise<BeautyCustomer[]> {
        const t = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const px = `rex_${fn}`;
                const q = String(term || '').trim().slice(0, 120).replace(/[(),]/g, ' ');
                if (!q) return [];
                const pat = `*${q}*`;
                const rows = await postgrest.get<BeautyCustomer[]>(
                    `/${px}_customers`,
                    {
                        select:
                            'id,code,name,phone,phone2,age,birth_date,file_id,occupation,gender,customer_tier,heard_from,email,address,city,points,total_spent,balance,is_active,notes',
                        is_active: 'eq.true',
                        or: `(name.ilike.${pat},phone.ilike.${pat},phone2.ilike.${pat},email.ilike.${pat},code.ilike.${pat},notes.ilike.${pat},occupation.ilike.${pat},file_id.ilike.${pat})`,
                        order: 'name.asc',
                        limit: 50,
                    },
                    { schema: 'public' }
                );
                return Array.isArray(rows) ? rows : [];
            } catch (e) {
                console.warn('[beautyService] searchCustomers PostgREST failed:', e);
                return [];
            }
        }
        // Telefon sorgusu: kullanıcı "555 123", "+90 (555)", "0555123" gibi yazabilir.
// Önce klasik ILIKE denenir; yetmezse normalize edilmiş (yalnız rakam) telefon
// üzerinden substring karşılaştırma yapılır (≥3 hane koşulu ile).
        const phoneDigits = term.replace(/\D/g, '');
        const phoneClause =
            phoneDigits.length >= 3
                ? `OR regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') LIKE $3
                    OR regexp_replace(COALESCE(phone2, ''), '\\D', '', 'g') LIKE $3`
                : '';
        const params: unknown[] = [`%${term}%`, fn];
        if (phoneDigits.length >= 3) {
            params.push(`%${phoneDigits}%`);
        }
        const { rows } = await postgres.query(
            `SELECT id, code, name, phone, phone2, age, birth_date, file_id, occupation, gender, customer_tier, heard_from, email, address, city, points, total_spent, balance, is_active, notes
             FROM ${t}
             WHERE is_active = true AND lpad(trim(firm_nr::text), 3, '0') = $2
               AND (
                 name ILIKE $1 OR phone ILIKE $1 OR COALESCE(phone2, '') ILIKE $1
                 OR email ILIKE $1 OR code ILIKE $1
                 OR COALESCE(notes, '') ILIKE $1 OR COALESCE(occupation, '') ILIKE $1
                 OR COALESCE(file_id, '') ILIKE $1
                 ${phoneClause}
               )
             ORDER BY
               CASE WHEN NULLIF(BTRIM(COALESCE(file_id, '')), '') ~ '^[0-9]+$'
                 THEN NULLIF(BTRIM(file_id), '')::bigint ELSE NULL END ASC NULLS LAST,
               NULLIF(BTRIM(COALESCE(file_id, '')), '') ASC NULLS LAST,
               name ASC
             LIMIT 50`,
            params
        );
        return rows;
    },

    /**
     * Sonraki dosya numarası: yalnızca sayısal `file_id` değerlerinden MAX+1.
     * Alfanumerik kayıtlar yok sayılır. İlk kayıt → `1`.
     */
    async generateNextFileId(): Promise<string> {
        const t = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        try {
            if (shouldUseTenantPostgrestApi()) {
                const { postgrest } = await import('./api/postgrestClient');
                const rows = await postgrest.get<{ file_id?: string | null }[]>(
                    `/rex_${fn}_customers`,
                    {
                        select: 'file_id',
                        firm_nr: `eq.${fn}`,
                        file_id: 'not.is.null',
                        limit: 5000,
                    },
                    { schema: 'public' },
                );
                let max = 0;
                let pad = 1;
                for (const row of Array.isArray(rows) ? rows : []) {
                    const raw = String(row?.file_id ?? '').trim();
                    if (!/^\d+$/.test(raw)) continue;
                    const n = Number(raw);
                    if (!Number.isFinite(n)) continue;
                    if (n > max) max = n;
                    pad = Math.max(pad, raw.length);
                }
                const next = max + 1;
                return String(next).padStart(Math.max(pad, String(next).length), '0');
            }
            const { rows } = await postgres.query(
                `SELECT COALESCE(
                   MAX(CASE WHEN TRIM(file_id) ~ '^[0-9]+$' THEN TRIM(file_id)::bigint ELSE NULL END),
                   0
                 )::bigint + 1 AS next_nr,
                 COALESCE(
                   MAX(CASE WHEN TRIM(file_id) ~ '^[0-9]+$' THEN LENGTH(TRIM(file_id)) ELSE NULL END),
                   1
                 )::int AS pad_len
                 FROM ${t}
                 WHERE firm_nr = $1`,
                [fn],
            );
            const next = Number(rows?.[0]?.next_nr ?? 1);
            const padLen = Math.max(1, Number(rows?.[0]?.pad_len ?? 1));
            const n = Number.isFinite(next) && next > 0 ? next : 1;
            return String(n).padStart(Math.max(padLen, String(n).length), '0');
        } catch (e) {
            console.error('[beautyService] generateNextFileId failed:', e);
            return '1';
        }
    },

    async createCustomer(data: Partial<BeautyCustomer>): Promise<string> {
        const t = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        const id = uuidv4();
        const code = `BEA-${Date.now().toString(36).toUpperCase()}`;
        let ageVal: number | null = null;
        if (data.age !== undefined && data.age !== null) {
            const n = Number(data.age);
            if (Number.isFinite(n)) ageVal = Math.round(n);
        }
        const birthRaw = data.birth_date != null ? String(data.birth_date).trim().slice(0, 10) : '';
        const birthVal = /^\d{4}-\d{2}-\d{2}$/.test(birthRaw) ? birthRaw : null;
        if (birthVal && ageVal == null) {
            const born = new Date(`${birthVal}T12:00:00`);
            if (Number.isFinite(born.getTime())) {
                const now = new Date();
                let age = now.getFullYear() - born.getFullYear();
                const m = now.getMonth() - born.getMonth();
                if (m < 0 || (m === 0 && now.getDate() < born.getDate())) age -= 1;
                if (age >= 0 && age <= 150) ageVal = age;
            }
        }
        let fileIdVal =
            data.file_id != null && String(data.file_id).trim() !== ''
                ? String(data.file_id).trim()
                : null;
        if (fileIdVal == null) {
            try {
                fileIdVal = await beautyService.generateNextFileId();
            } catch {
                fileIdVal = null;
            }
        }
        if (fileIdVal) {
            const { assertFileIdAvailable } = await import('./api/customerMerge');
            await assertFileIdAvailable(fileIdVal);
        }
        {
            const { assertPhonesAvailable } = await import('../utils/customerPhoneDuplicate');
            await assertPhonesAvailable([data.phone, data.phone2]);
        }
        const g = String(data.gender ?? '').trim().toLowerCase();
        const genderVal = g === 'female' || g === 'male' || g === 'other' ? g : null;
        const tierRaw = String(data.customer_tier ?? 'normal').trim().toLowerCase();
        const tierVal = tierRaw === 'vip' ? 'vip' : 'normal';
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const path = `/rex_${fn}_customers`;
            await postgrest.post(
                path,
                {
                    id,
                    firm_nr: fn,
                    code,
                    name: data.name,
                    phone: data.phone ?? null,
                    phone2: data.phone2?.trim() || null,
                    email: data.email ?? null,
                    address: data.address ?? null,
                    city: data.city ?? null,
                    notes: data.notes?.trim() || null,
                    age: ageVal,
                    birth_date: birthVal,
                    file_id: fileIdVal,
                    occupation: data.occupation?.trim() || null,
                    gender: genderVal,
                    customer_tier: tierVal,
                    heard_from: data.heard_from?.trim() || null,
                    is_active: true,
                },
                { schema: 'public', prefer: 'return=minimal' }
            );
            return id;
        }
        await postgres.query(
            `INSERT INTO ${t} (
               id, firm_nr, code, name, phone, phone2, email, address, city, notes, age, birth_date, file_id, occupation,
               gender, customer_tier, heard_from, is_active
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,true)`,
            [
                id,
                fn,
                code,
                data.name,
                data.phone ?? null,
                data.phone2?.trim() || null,
                data.email ?? null,
                data.address ?? null,
                data.city ?? null,
                data.notes?.trim() || null,
                ageVal,
                birthVal,
                fileIdVal,
                data.occupation?.trim() || null,
                genderVal,
                tierVal,
                data.heard_from?.trim() || null,
            ]
        );
        return id;
    },

    async updateCustomer(id: string, data: Partial<BeautyCustomer>): Promise<void> {
        const t = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        if (data.phone !== undefined || data.phone2 !== undefined) {
            const { assertPhonesAvailable } = await import('../utils/customerPhoneDuplicate');
            let phoneVal: string | null | undefined = data.phone;
            let phone2Val: string | null | undefined = data.phone2;
            if (phoneVal === undefined || phone2Val === undefined) {
                try {
                    const { rows } = await postgres.query(
                        `SELECT phone, phone2 FROM ${t} WHERE id = $1::uuid LIMIT 1`,
                        [id],
                    );
                    const cur = rows?.[0] as { phone?: string | null; phone2?: string | null } | undefined;
                    if (phoneVal === undefined) phoneVal = cur?.phone;
                    if (phone2Val === undefined) phone2Val = cur?.phone2;
                } catch {
                    /* yalnızca gönderilen alanlarla kontrol */
                }
            }
            await assertPhonesAvailable([phoneVal, phone2Val], id);
        }
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const patchBody = stripUndefinedFields({
                name: data.name,
                phone: data.phone === undefined ? undefined : data.phone ?? null,
                phone2: data.phone2 === undefined ? undefined : data.phone2?.trim() || null,
                email: data.email === undefined ? undefined : data.email ?? null,
                address: data.address === undefined ? undefined : data.address ?? null,
                city: data.city === undefined ? undefined : data.city ?? null,
                notes: data.notes === undefined ? undefined : data.notes ?? null,
                file_id:
                    data.file_id === undefined
                        ? undefined
                        : data.file_id != null && String(data.file_id).trim() !== ''
                            ? String(data.file_id).trim()
                            : null,
                occupation: data.occupation === undefined ? undefined : data.occupation?.trim() || null,
                gender:
                    data.gender === undefined
                        ? undefined
                        : (() => {
                            const g = String(data.gender ?? '').trim().toLowerCase();
                            return g === 'female' || g === 'male' || g === 'other' ? g : null;
                        })(),
                customer_tier:
                    data.customer_tier === undefined
                        ? undefined
                        : String(data.customer_tier ?? 'normal').trim().toLowerCase() === 'vip'
                            ? 'vip'
                            : 'normal',
                heard_from: data.heard_from === undefined ? undefined : data.heard_from?.trim() || null,
                birth_date:
                    data.birth_date === undefined
                        ? undefined
                        : data.birth_date == null || String(data.birth_date).trim() === ''
                            ? null
                            : String(data.birth_date).trim().slice(0, 10),
                age:
                    data.age === undefined && data.birth_date === undefined
                        ? undefined
                        : data.birth_date != null && String(data.birth_date).trim() !== ''
                            ? (() => {
                                const day = String(data.birth_date).trim().slice(0, 10);
                                const born = new Date(`${day}T12:00:00`);
                                if (!Number.isFinite(born.getTime())) return data.age === null ? null : (Number.isFinite(Number(data.age)) ? Math.round(Number(data.age)) : null);
                                const now = new Date();
                                let age = now.getFullYear() - born.getFullYear();
                                const m = now.getMonth() - born.getMonth();
                                if (m < 0 || (m === 0 && now.getDate() < born.getDate())) age -= 1;
                                return age >= 0 && age <= 150 ? age : null;
                            })()
                        : data.age === undefined
                            ? undefined
                            : data.age === null
                                ? null
                                : (() => {
                                    const n = Number(data.age);
                                    return Number.isFinite(n) ? Math.round(n) : null;
                                })(),
            });
            if (Object.keys(patchBody).length === 0) return;
            if (patchBody.file_id != null && String(patchBody.file_id).trim() !== '') {
                const { assertFileIdAvailable } = await import('./api/customerMerge');
                await assertFileIdAvailable(String(patchBody.file_id), id);
            }
            const { stripPostgrestOpPrefix } = await import('./api/postgrestClient');
            const rawId = stripPostgrestOpPrefix(String(id));
            await postgrest.patch(
                `/rex_${fn}_customers?id=eq.${encodeURIComponent(rawId)}`,
                patchBody,
                { schema: 'public', prefer: 'return=minimal' }
            );
            return;
        }
        const sets: string[] = [];
        const vals: unknown[] = [];
        let i = 1;
        const push = (col: string, v: unknown) => {
            sets.push(`${col} = $${i++}`);
            vals.push(v);
        };
        if (data.name !== undefined) push('name', data.name);
        if (data.phone !== undefined) push('phone', data.phone ?? null);
        if (data.phone2 !== undefined) push('phone2', data.phone2?.trim() || null);
        if (data.email !== undefined) push('email', data.email ?? null);
        if (data.address !== undefined) push('address', data.address ?? null);
        if (data.city !== undefined) push('city', data.city ?? null);
        if (data.notes !== undefined) push('notes', data.notes ?? null);
        if (data.file_id !== undefined) {
            const fid =
                data.file_id != null && String(data.file_id).trim() !== ''
                    ? String(data.file_id).trim()
                    : null;
            if (fid) {
                const { assertFileIdAvailable } = await import('./api/customerMerge');
                await assertFileIdAvailable(fid, id);
            }
            push('file_id', fid);
        }
        if (data.occupation !== undefined) push('occupation', data.occupation?.trim() || null);
        if (data.gender !== undefined) {
            const g = String(data.gender ?? '').trim().toLowerCase();
            push('gender', g === 'female' || g === 'male' || g === 'other' ? g : null);
        }
        if (data.customer_tier !== undefined) {
            const t = String(data.customer_tier ?? 'normal').trim().toLowerCase();
            push('customer_tier', t === 'vip' ? 'vip' : 'normal');
        }
        if (data.heard_from !== undefined) {
            push('heard_from', data.heard_from?.trim() || null);
        }
        if (data.birth_date !== undefined) {
            const day =
                data.birth_date == null || String(data.birth_date).trim() === ''
                    ? null
                    : String(data.birth_date).trim().slice(0, 10);
            push('birth_date', day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null);
            if (day && /^\d{4}-\d{2}-\d{2}$/.test(day) && data.age === undefined) {
                const born = new Date(`${day}T12:00:00`);
                if (Number.isFinite(born.getTime())) {
                    const now = new Date();
                    let age = now.getFullYear() - born.getFullYear();
                    const m = now.getMonth() - born.getMonth();
                    if (m < 0 || (m === 0 && now.getDate() < born.getDate())) age -= 1;
                    if (age >= 0 && age <= 150) push('age', age);
                }
            } else if (day == null && data.age === undefined) {
                push('age', null);
            }
        }
        if (data.age !== undefined) {
            if (data.age === null) push('age', null);
            else {
                const n = Number(data.age);
                push('age', Number.isFinite(n) ? Math.round(n) : null);
            }
        }
        if (sets.length === 0) return;
        vals.push(id, fn);
        await postgres.query(
            `UPDATE ${t} SET ${sets.join(', ')} WHERE id=$${i} AND lpad(trim(firm_nr::text), 3, '0') = $${i + 1}`,
            vals
        );
    },

    // =========================================================================
    // SPECIALISTS — liste: `public.users` (Kullanıcı Yönetimi) + isteğe bağlı güzellik kartı
    // `beauty_specialists.id` = `users.id` olduğunda prim / renk / uzmanlık burada saklanır.
    // Randevu `specialist_id` aynı UUID’yi kullanır. Eski (yalnızca kart) kayıtlar UNION ile gelir.
    // =========================================================================
    async getSpecialists(): Promise<BeautySpecialist[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const pr = await getSpecialistsPostgrestBranch();
                if (pr != null) return pr;
            } catch (e) {
                console.warn('[beautyService] getSpecialists PostgREST denemesi:', e);
            }
        }
        const palette = ['#9333ea', '#6366f1', '#0d9488', '#ea580c', '#db2777', '#0891b2', '#7c3aed', '#059669'];
        const fn = erpFirmNrForRow();
        const t = postgres.getCardTableName('beauty_specialists', 'beauty');
        const { rows: userLinked } = await postgres.query(
            `SELECT
                u.id,
                COALESCE(bs.name, NULLIF(TRIM(u.full_name), ''), u.username) AS name,
                NULLIF(TRIM(u.phone), '') AS phone,
                NULLIF(TRIM(u.email), '') AS email,
                COALESCE(bs.specialty, r.name, u.role) AS specialty,
                bs.color,
                COALESCE(bs.commission_rate, 0)::float AS commission_rate,
                COALESCE(bs.product_unit_commission, 0)::float AS product_unit_commission,
                (COALESCE(bs.is_active, u.is_active) IS NOT FALSE) AS is_active,
                bs.avatar_url,
                bs.working_hours
             FROM public.users u
             LEFT JOIN public.roles r ON r.id = u.role_id
             LEFT JOIN ${t} bs ON bs.id = u.id
             WHERE lpad(trim(u.firm_nr::text), 3, '0') = $1
             ORDER BY COALESCE(bs.name, NULLIF(TRIM(u.full_name), ''), u.username)`,
            [fn]
        );
        const fromUsers: BeautySpecialist[] = (userLinked as any[]).map((r, i) => ({
            id: r.id,
            name: String(r.name ?? ''),
            phone: r.phone ?? undefined,
            email: r.email ?? undefined,
            specialty: r.specialty ?? undefined,
            color: r.color || palette[i % palette.length],
            commission_rate: Number(r.commission_rate) || 0,
            product_unit_commission: Number(r.product_unit_commission) || 0,
            is_active: r.is_active !== false,
            avatar_url: r.avatar_url ?? undefined,
            working_hours: r.working_hours ?? undefined,
        }));

        const { rows: legacyOnly } = await postgres.query(
            `SELECT bs.*
             FROM ${t} bs
             WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = bs.id)
             ORDER BY bs.name`,
            []
        );
        const legacy: BeautySpecialist[] = (legacyOnly as any[]).map((r) => ({
            id: r.id,
            name: r.name,
            phone: r.phone ?? undefined,
            email: r.email ?? undefined,
            specialty: r.specialty ?? undefined,
            color: r.color ?? '#9333ea',
            commission_rate: Number(r.commission_rate) || 0,
            product_unit_commission: Number(r.product_unit_commission) || 0,
            is_active: r.is_active !== false,
            avatar_url: r.avatar_url ?? undefined,
            working_hours: r.working_hours ?? undefined,
        }));

        return [...fromUsers, ...legacy];
    },

    async createSpecialist(data: Partial<BeautySpecialist>): Promise<string> {
        const t = postgres.getCardTableName('beauty_specialists', 'beauty');
        const fn = erpFirmNrForRow();
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            await postgrest.post(
                `/rex_${fn}_beauty_specialists`,
                {
                    id,
                    name: data.name,
                    phone: data.phone ?? null,
                    email: data.email ?? null,
                    specialty: data.specialty ?? null,
                    color: data.color ?? '#9333ea',
                    commission_rate: data.commission_rate ?? 0,
                    product_unit_commission: data.product_unit_commission ?? 0,
                    avatar_url: data.avatar_url ?? null,
                    is_active: data.is_active !== false,
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        await postgres.query(
            `INSERT INTO ${t}
                (id, name, phone, email, specialty, color, commission_rate, product_unit_commission, avatar_url, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())`,
            [id, data.name, data.phone ?? null, data.email ?? null, data.specialty ?? null,
             data.color ?? '#9333ea', data.commission_rate ?? 0, data.product_unit_commission ?? 0, data.avatar_url ?? null,
             data.is_active !== false]
        );
        return id;
    },

    async updateSpecialist(id: string, data: Partial<BeautySpecialist>): Promise<void> {
        const t = postgres.getCardTableName('beauty_specialists', 'beauty');
        const fn = erpFirmNrForRow();
        const active = data.is_active !== false;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const path = `/rex_${fn}_beauty_specialists`;
            const row = {
                id,
                name: data.name ?? '',
                phone: data.phone ?? null,
                email: data.email ?? null,
                specialty: data.specialty ?? null,
                color: data.color ?? '#9333ea',
                commission_rate: data.commission_rate ?? 0,
                product_unit_commission: data.product_unit_commission ?? 0,
                avatar_url: data.avatar_url ?? null,
                is_active: active,
            };
            if (await postgrestRowExists(path, 'beauty', id)) {
                await postgrest.patch(
                    `${path}?id=eq.${encodeURIComponent(id)}`,
                    stripUndefinedFields(row),
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(path, row, { schema: 'beauty', prefer: 'return=minimal' });
            }
            return;
        }
        await postgres.query(
            `INSERT INTO ${t}
                (id, name, phone, email, specialty, color, commission_rate, product_unit_commission, avatar_url, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())
             ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                phone = EXCLUDED.phone,
                email = EXCLUDED.email,
                specialty = EXCLUDED.specialty,
                color = EXCLUDED.color,
                commission_rate = EXCLUDED.commission_rate,
                product_unit_commission = EXCLUDED.product_unit_commission,
                avatar_url = EXCLUDED.avatar_url,
                is_active = EXCLUDED.is_active,
                updated_at = NOW()`,
            [
                id,
                data.name ?? '',
                data.phone ?? null,
                data.email ?? null,
                data.specialty ?? null,
                data.color ?? '#9333ea',
                data.commission_rate ?? 0,
                data.product_unit_commission ?? 0,
                data.avatar_url ?? null,
                active,
            ]
        );
    },

    async toggleSpecialist(id: string, active: boolean): Promise<void> {
        const t = postgres.getCardTableName('beauty_specialists', 'beauty');
        const fn = erpFirmNrForRow();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const path = `/rex_${fn}_beauty_specialists`;
            if (await postgrestRowExists(path, 'beauty', id)) {
                await postgrest.patch(
                    `${path}?id=eq.${encodeURIComponent(id)}`,
                    { is_active: active, updated_at: new Date().toISOString() },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
                return;
            }
            const users = await postgrest.get<Record<string, unknown>[]>(
                '/users',
                { select: 'full_name,username,phone,email', id: `eq.${id}`, limit: 1 },
                { schema: 'public' }
            );
            const u = Array.isArray(users) ? users[0] : undefined;
            if (!u) return;
            await postgrest.post(
                path,
                {
                    id,
                    name: (String(u.full_name ?? u.username ?? '').trim() || String(u.username ?? '')).trim(),
                    phone: u.phone ?? null,
                    email: u.email ?? null,
                    specialty: null,
                    color: '#9333ea',
                    commission_rate: 0,
                    product_unit_commission: 0,
                    avatar_url: null,
                    is_active: active,
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const res = await postgres.query(
            `UPDATE ${t} SET is_active=$2, updated_at=NOW() WHERE id=$1`,
            [id, active]
        );
        const n = res.rowCount ?? 0;
        if (n > 0) return;
        const { rows } = await postgres.query<{ full_name: string; username: string; phone: string | null; email: string | null }>(
            `SELECT full_name, username, phone, email FROM public.users WHERE id = $1`,
            [id]
        );
        const u = rows[0];
        if (!u) return;
        await postgres.query(
            `INSERT INTO ${t}
                (id, name, phone, email, specialty, color, commission_rate, product_unit_commission, avatar_url, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,NULL,$5,0,0,NULL,$6,NOW(),NOW())
             ON CONFLICT (id) DO UPDATE SET is_active = EXCLUDED.is_active, updated_at = NOW()`,
            [id, (u.full_name || u.username || '').trim() || u.username, u.phone ?? null, u.email ?? null, '#9333ea', active]
        );
    },

    // =========================================================================
    // SERVICES  (firm card table: rex_{firm}_beauty_services)
    // =========================================================================
    async getServices(opts?: { includeInactive?: boolean }): Promise<BeautyService[]> {
        const includeInactive = opts?.includeInactive === true;
        const fnLog = erpFirmNrForRow();
        if (shouldUseTenantPostgrestApi()) {
            try {
                const pr = await getServicesPostgrestBranch(includeInactive);
                if (pr != null) {
                    if (import.meta.env.DEV && pr.length === 0) {
                        console.warn(
                            `[beautyService] getServices: beauty.rex_${fnLog}_beauty_services boş. ` +
                                'Firma 020 (Demo Güzellik) seçili mi?',
                        );
                    }
                    return pr;
                }
            } catch (e) {
                console.warn('[beautyService] getServices PostgREST denemesi:', e);
            }
        }
        const seen = new Set<string>();
        const out: BeautyService[] = [];

        const firmRaw = String(ERP_SETTINGS.firmNr ?? '001').trim();
        const firmPadded = firmRaw.padStart(3, '0').slice(0, 10);
        const firmCandidates =
            firmPadded === firmRaw ? [firmPadded] : [firmPadded, firmRaw];
        const firmInSql = firmCandidates.map((_, i) => `$${i + 1}`).join(', ');

        const t = postgres.getCardTableName('beauty_services', 'beauty');
        try {
            const { rows: beautyRows } = await postgres.query(
                includeInactive
                    ? `SELECT * FROM ${t} ORDER BY parent_category NULLS FIRST, category, name`
                    : `SELECT * FROM ${t} WHERE is_active IS NOT FALSE ORDER BY parent_category NULLS FIRST, category, name`,
            );
            for (const r of beautyRows as Record<string, unknown>[]) {
                const id = String(r.id);
                if (seen.has(id)) continue;
                seen.add(id);
                const raw = r as Record<string, unknown>;
                const a = raw.is_active;
                const isActive = a === undefined || a === null ? true : a !== false;
                out.push({ ...(raw as unknown as BeautyService), is_active: isActive });
            }
            if (import.meta.env.DEV) {
                console.log(`[beautyService] SQL ${t} → ${beautyRows.length} satır`);
            }
            // Beauty kartı okundu — ERP services / ürün yedeğine karışma (item_type / boş ERP)
            out.sort((a, b) => {
                const c = String(a.category ?? '').localeCompare(String(b.category ?? ''), 'tr');
                if (c !== 0) return c;
                return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'tr');
            });
            return out;
        } catch (e) {
            console.warn(`[beautyService] SQL beauty_services (${t}):`, e);
            /* beauty_services yok / hata — hizmet kartları (ERP) yine yüklensin */
        }

        const svcTbl = postgres.getCardTableName('services');
        try {
            const { rows: erpRows } = await postgres.query(
                `SELECT * FROM ${svcTbl}
                 WHERE firm_nr IN (${firmInSql})
                   ${includeInactive ? '' : 'AND (is_active IS NULL OR is_active = true)'}
                 ORDER BY category NULLS LAST, name`,
                firmCandidates
            );
            for (const r of erpRows as Record<string, unknown>[]) {
                const id = String(r.id);
                if (seen.has(id)) continue;
                seen.add(id);
                out.push(mapFirmServiceRowToBeauty(r));
            }
        } catch {
            /* rex_*_services yoksa veya kolon farkı */
        }

        const prodTbl = postgres.getCardTableName('products');
        try {
            const { rows: prodRows } = await postgres.query(
                `SELECT * FROM ${prodTbl}
                 WHERE firm_nr IN (${firmInSql})
                   ${includeInactive ? '' : 'AND (is_active IS NULL OR is_active = true)'}`,
                firmCandidates
            );
            for (const r of prodRows as Record<string, unknown>[]) {
                if (!productRowIsService(r)) continue;
                const id = String(r.id);
                if (seen.has(id)) continue;
                seen.add(id);
                out.push(mapProductServiceRowToBeauty(r));
            }
        } catch {
            /* ürün şeması farklı olabilir */
        }

        out.sort((a, b) => {
            const c = String(a.category ?? '').localeCompare(String(b.category ?? ''), 'tr');
            if (c !== 0) return c;
            return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'tr');
        });
        return out;
    },

    /**
     * 14.10.2026 — Rezervasyon (deposit) tutarı için otomatik bootstrap.
     * `beauty.rex_*_beauty_services` içinde "DEPOSIT" hizmeti yoksa oluşturur
     * ve ID'sini döndürür; varsa mevcut ID'yi döndürür.
     *
     * AppointmentPOS bu ID'yi DEPOSIT satırı (`CartLine.type='deposit'`)
     * oluştururken kullanır — sentetik `__deposit__` ID'si yerine gerçek
     * hizmet ID'si kullanılır, böylece fiş kesildiğinde hizmet DB'de
     * bulunur ve cari/stok tarafı sorunsuz çalışır.
     *
     * Idempotent: aynı ada sahip birden fazla kayıt oluşturmaz; eşleşen
     * ilk aktif kaydı tercih eder, yoksa pasif kaydı canlandırır ya da
     * yenisini ekler.
     */
    async ensureDepositService(): Promise<string> {
        const t = postgres.getCardTableName('beauty_services', 'beauty');
        const fn = erpFirmNrForRow();
        // 14.10.2026 — `rex_*_beauty_services` tablosunda `firm_nr` kolonu
        // YOK (master schema 4430). Tablo adı zaten firmaya özel; firma
        // filtresi sorguya eklenmez. SELECT/UPDATE/INSERT'in tüm
        // `firm_nr` referansları söküldü.
        try {
            const { rows } = await postgres.query(
                `SELECT id, is_active FROM ${t}
                 WHERE LOWER(TRIM(name)) IN (LOWER('DEPOSIT'), LOWER('Depozito'), LOWER('Peşinat'))
                 ORDER BY
                    is_active DESC NULLS LAST,
                    created_at ASC NULLS LAST
                 LIMIT 1`,
                [],
            );
            const first = rows[0];
            if (first) {
                return String(first.id);
            }
        } catch {
            /* tablo yoksa INSERT yoluna düş */
        }
        // Yoksa oluştur — `firm_nr` kolonu yok, bu yüzden INSERT listesinde yok.
        const newId = uuidv4();
        try {
            if (shouldUseTenantPostgrestApi()) {
                const { postgrest } = await import('./api/postgrestClient');
                await postgrest.post(
                    `/rex_${fn}_beauty_services`,
                    {
                        id: newId,
                        name: 'DEPOSIT',
                        category: 'beauty',
                        parent_category: 'service',
                        duration_min: 0,
                        price: 0,
                        cost_price: 0,
                        color: '#a855f7',
                        commission_rate: 0,
                        description: 'Rezervasyon tutarı (ön ödeme / kaparo) için otomatik bootstrap hizmeti',
                        requires_device: false,
                        expected_shots: 0,
                        default_sessions: 1,
                        follow_up_reminder_days: 0,
                        is_active: true,
                    },
                    { schema: 'beauty', prefer: 'return=minimal' },
                );
            } else {
                await postgres.query(
                    `INSERT INTO ${t}
                        (id, name, category, parent_category, duration_min, price, cost_price, color, commission_rate,
                         description, requires_device, expected_shots, default_sessions, follow_up_reminder_days, is_active, created_at, updated_at)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,NOW(),NOW())`,
                    [newId, 'DEPOSIT', 'beauty', 'service', 0, 0, 0, '#a855f7', 0,
                     'Rezervasyon tutarı (ön ödeme / kaparo) için otomatik bootstrap hizmeti',
                     false, 0, 1, 0],
                );
            }
        } catch (err) {
            logger.error('beautyService', 'ensureDepositService insert failed', err);
            throw err;
        }
        return newId;
    },

    async createService(data: Partial<BeautyService>): Promise<string> {
        const t = postgres.getCardTableName('beauty_services', 'beauty');
        const fn = erpFirmNrForRow();
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            await postgrest.post(
                `/rex_${fn}_beauty_services`,
                {
                    id,
                    name: data.name,
                    category: data.category ?? 'beauty',
                    parent_category: normalizeParentCategory(data.parent_category),
                    duration_min: data.duration_min ?? 30,
                    price: data.price ?? 0,
                    cost_price: data.cost_price ?? 0,
                    color: data.color ?? '#9333ea',
                    commission_rate: data.commission_rate ?? 0,
                    description: data.description ?? null,
                    requires_device: data.requires_device ?? false,
                    expected_shots: data.expected_shots ?? 0,
                    default_sessions: Math.max(1, Math.round(Number(data.default_sessions ?? 1))),
                    follow_up_reminder_days: normalizeFollowUpReminderDays(data.follow_up_reminder_days),
                    is_active: true,
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        await postgres.query(
            `INSERT INTO ${t}
                (id, name, category, parent_category, duration_min, price, cost_price, color, commission_rate,
                 description, requires_device, expected_shots, default_sessions, follow_up_reminder_days, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,NOW(),NOW())`,
            [id, data.name, data.category ?? 'beauty', normalizeParentCategory(data.parent_category),
             data.duration_min ?? 30,
             data.price ?? 0, data.cost_price ?? 0, data.color ?? '#9333ea',
             data.commission_rate ?? 0, data.description ?? null,
             data.requires_device ?? false, data.expected_shots ?? 0,
             Math.max(1, Math.round(Number(data.default_sessions ?? 1))),
             normalizeFollowUpReminderDays(data.follow_up_reminder_days)]
        );
        return id;
    },

    async updateService(id: string, data: Partial<BeautyService>): Promise<void> {
        const t = postgres.getCardTableName('beauty_services', 'beauty');
        const fn = erpFirmNrForRow();
        const active = data.is_active !== false;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const beautyPath = `/rex_${fn}_beauty_services`;
            const row = {
                id,
                name: data.name,
                category: data.category ?? 'beauty',
                parent_category: normalizeParentCategory(data.parent_category),
                duration_min: data.duration_min ?? 30,
                price: data.price ?? 0,
                cost_price: data.cost_price ?? 0,
                color: data.color ?? '#9333ea',
                commission_rate: data.commission_rate ?? 0,
                description: data.description ?? null,
                requires_device: data.requires_device ?? false,
                expected_shots: data.expected_shots ?? 0,
                default_sessions: Math.max(1, Math.round(Number(data.default_sessions ?? 1))),
                follow_up_reminder_days: normalizeFollowUpReminderDays(data.follow_up_reminder_days),
                is_active: active,
            };
            if (await postgrestRowExists(beautyPath, 'beauty', id)) {
                await postgrest.patch(
                    `${beautyPath}?id=eq.${encodeURIComponent(id)}`,
                    stripUndefinedFields(row),
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(beautyPath, row, { schema: 'beauty', prefer: 'return=minimal' });
            }
            await postgrest.patch(
                `/rex_${fn}_services?id=eq.${encodeURIComponent(id)}`,
                {
                    name: data.name,
                    category: data.category ?? 'beauty',
                    unit_price: data.price ?? 0,
                    purchase_price: data.cost_price ?? 0,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'public', prefer: 'return=minimal' }
            );
            return;
        }
        // Yalnızca UPDATE: kayıt sadece public.rex_*_services içindeyse (ERP hizmet kartı) güzellik
        // tablosunda satır olmaz; follow_up_reminder_days vb. alanlar hiç yazılmazdı. UPSERT ile aynı
        // id üzerinden beauty_services satırı oluşturulur / güncellenir; liste getServices() önce bu
        // tabloyu okuduğu için hatırlatma günü ekranda kalır.
        await postgres.query(
            `INSERT INTO ${t}
                (id, name, category, parent_category, duration_min, price, cost_price, color, commission_rate,
                 description, requires_device, expected_shots, default_sessions, follow_up_reminder_days, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),NOW())
             ON CONFLICT (id) DO UPDATE SET
                 name = EXCLUDED.name,
                 category = EXCLUDED.category,
                 parent_category = EXCLUDED.parent_category,
                 duration_min = EXCLUDED.duration_min,
                 price = EXCLUDED.price,
                 cost_price = EXCLUDED.cost_price,
                 color = EXCLUDED.color,
                 commission_rate = EXCLUDED.commission_rate,
                 description = EXCLUDED.description,
                 requires_device = EXCLUDED.requires_device,
                 expected_shots = EXCLUDED.expected_shots,
                 default_sessions = EXCLUDED.default_sessions,
                 follow_up_reminder_days = EXCLUDED.follow_up_reminder_days,
                 is_active = EXCLUDED.is_active,
                 updated_at = NOW()`,
            [id, data.name, data.category ?? 'beauty', normalizeParentCategory(data.parent_category),
             data.duration_min ?? 30,
             data.price ?? 0, data.cost_price ?? 0, data.color ?? '#9333ea',
             data.commission_rate ?? 0, data.description ?? null,
             data.requires_device ?? false, data.expected_shots ?? 0,
             Math.max(1, Math.round(Number(data.default_sessions ?? 1))),
             normalizeFollowUpReminderDays(data.follow_up_reminder_days),
             active]
        );

        // ERP hizmet kartı (rex_*_services) ile aynı id varsa ad / fiyat / kategori senkron kalsın.
        const svcTbl = postgres.getCardTableName('services');
        const firmRaw = String(ERP_SETTINGS.firmNr ?? '001').trim();
        const firmPadded = firmRaw.padStart(3, '0').slice(0, 10);
        const firmCandidates = firmPadded === firmRaw ? [firmPadded] : [firmPadded, firmRaw];
        const firmInSqlFallback = firmCandidates.map((_, i) => `$${i + 6}`).join(', ');
        await postgres.query(
            `UPDATE ${svcTbl}
             SET name=$2,
                 category=$3,
                 unit_price=$4,
                 purchase_price=$5,
                 updated_at=NOW()
             WHERE id=$1
               AND firm_nr IN (${firmInSqlFallback})`,
            [id, data.name, data.category ?? 'beauty',
             data.price ?? 0, data.cost_price ?? 0,
             ...firmCandidates]
        );
    },

    // =========================================================================
    // SERVICE STAFF COMMISSIONS
    // Personel başına hizmet prim yüzdesi (177 migration).
    // Öncelik (uygulama tarafı):
    //   satır override > service_staff_commission > service.commission_rate
    //   > specialist.commission_rate
    // =========================================================================
    async getServiceStaffCommissions(serviceId: string): Promise<Array<{
        service_id: string;
        staff_id: string;
        percent: number;
        is_active: boolean;
    }>> {
        const id = String(serviceId ?? '').trim();
        if (!id) return [];
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            let rows: any[] = [];
            try {
                rows = await postgrest.get<any[]>(
                    `/rex_${fn}_service_staff_commissions`,
                    { select: 'service_id,staff_id,percent,is_active', filter: `service_id=eq.${encodeURIComponent(id)}`, limit: 500 },
                    { schema: 'beauty' }
                );
            } catch (err) {
                // Tablo tenant'ta yoksa (Migration 183 öncesi) sessizce boş dön —
                // UI düşmesin, "komisyon tanımı yok" varsayılsın.
                console.warn('[beautyService] service_staff_commissions PostgREST unavailable, fallback empty:', err);
                rows = [];
            }
            return (rows || []).map((r) => ({
                service_id: String(r.service_id ?? id),
                staff_id: String(r.staff_id ?? ''),
                percent: Number(r.percent ?? 0) || 0,
                is_active: r.is_active !== false,
            }));
        }
        const t = postgres.getCardTableName('service_staff_commissions', 'beauty');
        let rows: any[] = [];
        try {
            const res = await postgres.query(
                `SELECT service_id, staff_id, percent, is_active
                   FROM ${t}
                  WHERE service_id = $1`,
                [id]
            );
            rows = (res.rows as any[]) || [];
        } catch (err) {
            // Tablo tenant'ta yoksa (Migration 183 öncesi) sessizce boş dön
            console.warn('[beautyService] service_staff_commissions SQL unavailable, fallback empty:', err);
            rows = [];
        }
        return (rows as any[]).map((r) => ({
            service_id: String(r.service_id ?? id),
            staff_id: String(r.staff_id ?? ''),
            percent: Number(r.percent ?? 0) || 0,
            is_active: r.is_active !== false,
        }));
    },

    async upsertServiceStaffCommission(
        serviceId: string,
        staffId: string,
        percent: number
    ): Promise<void> {
        const sid = String(serviceId ?? '').trim();
        const stid = String(staffId ?? '').trim();
        if (!sid || !stid) throw new Error('serviceId ve staffId zorunlu');
        const pct = Math.max(0, Math.min(100, Number(percent) || 0));
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.post(
                `/rpc/upsert_service_staff_commission`,
                { p_firm_nr: fn, p_service_id: sid, p_staff_id: stid, p_percent: pct },
                { schema: 'beauty' }
            );
            return;
        }
        await postgres.query(
            `SELECT beauty.upsert_service_staff_commission($1, $2, $3, $4)`,
            [erpFirmNrForRow(), sid, stid, pct]
        );
    },

    async deleteServiceStaffCommission(serviceId: string, staffId: string): Promise<void> {
        const sid = String(serviceId ?? '').trim();
        const stid = String(staffId ?? '').trim();
        if (!sid || !stid) return;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.post(
                `/rpc/delete_service_staff_commission`,
                { p_firm_nr: fn, p_service_id: sid, p_staff_id: stid },
                { schema: 'beauty' }
            );
            return;
        }
        await postgres.query(
            `SELECT beauty.delete_service_staff_commission($1, $2, $3)`,
            [erpFirmNrForRow(), sid, stid]
        );
    },

    async deleteService(id: string): Promise<void> {
        const t = postgres.getCardTableName('beauty_services', 'beauty');
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_services?id=eq.${encodeURIComponent(id)}`,
                { is_active: false, updated_at: new Date().toISOString() },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        await postgres.query(
            `UPDATE ${t} SET is_active=false, updated_at=NOW() WHERE id=$1`, [id]
        );
    },

    // =========================================================================
    // APPOINTMENTS  (period movement table)
    // =========================================================================
    async getAppointments(date: string): Promise<BeautyAppointment[]> {
        return beautyService.getAppointmentsInRange(date, date);
    },

    async getCompletedAppointmentsForDay(dayYmd: string): Promise<BeautyAppointment[]> {
        const day = String(dayYmd ?? '').trim().slice(0, 10);
        if (shouldUseTenantPostgrestApi()) {
            try {
                const rows = await beautyService.getAppointmentsInRange(day, day);
                return rows
                    .filter((a) => String(a.status ?? '').trim().toLowerCase() === 'completed')
                    .filter((a) => {
                        const aptDay = String(a.appointment_date ?? a.date ?? '').slice(0, 10);
                        const updated = String(a.updated_at ?? '').slice(0, 10);
                        return aptDay === day || updated === day;
                    })
                    .sort((a, b) => {
                        const au = String(a.updated_at ?? a.created_at ?? '');
                        const bu = String(b.updated_at ?? b.created_at ?? '');
                        if (au !== bu) return bu.localeCompare(au);
                        return String(b.appointment_time ?? b.time ?? '').localeCompare(
                            String(a.appointment_time ?? a.time ?? ''),
                        );
                    });
            } catch (e) {
                console.warn('[beautyService] getCompletedAppointmentsForDay PostgREST:', e);
                return [];
            }
        }
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const svcBeauty = postgres.getCardTableName('beauty_services', 'beauty');
        const svcFirm = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');
        const fn = erpFirmNrForRow();
        const query = `
            SELECT
                a.id,
                a.client_id        AS customer_id,
                a.service_id,
                a.specialist_id    AS staff_id,
                a.device_id,
                a.body_region_id,
                a.appointment_date AS date,
                a.appointment_time AS time,
                a.appointment_time,
                a.duration,
                a.status,
                a.type,
                a.notes,
                a.total_price,
                a.commission_amount,
                a.is_package_session,
                a.package_purchase_id,
                a.session_series_id,
                a.reminder_sent,
                a.branch_id,
                a.room_id,
                a.tele_meeting_url,
                a.booking_channel,
                a.corporate_account_id,
                a.reminder_sent_at,
                a.last_notification_channel,
                a.confirmation_call_at,
                a.pre_visit_activity_at,
                a.treatment_degree,
                a.treatment_shots,
                a.clinical_data,
                a.deposit_amount,
                a.deposit_date,
                a.deposit_provider,
                a.deposit_sale_id,
                a.deposit_sale_fiche_no,
                a.sale_group_id,
                a.remainder_paid_amount,
                a.created_at,
                a.updated_at,
                COALESCE(
                    s.name,
                    rs.name,
                    pr.name
                ) AS service_name,
                COALESCE(s.color, '#6366f1') AS service_color,
                -- 14.10.2026 — Hizmet kataloğundaki brüt fiyat. Eski
                -- randevularda total_price indirim sonrası / yanlış
                -- yazılmış olabilir; raporlarda brüt hizmet tutarı
                -- olarak service_price fallback olarak kullanılır.
                --
                -- 14.10.2026 19:55 — Bug fix: rex_001_services tablosunda
                -- price kolonu yok (yalniz name, code, vb.). Bu yuzden
                -- getCompletedAppointmentsForDay ve getAppointmentsInRange
                -- sorgulari 500 hatasi donuyordu → useAuth must be used
                -- within AuthProvider + removeChild cascade hatalarini
                -- tetikliyordu. Fallback zincirinden rs.price cikarildi;
                -- sadece s.price (beauty_services) veya pr.price (urun
                -- katalogu) kullanilir.
                COALESCE(
                    NULLIF(s.price, 0),
                    NULLIF(pr.price, 0)
                ) AS service_price,
                COALESCE(sp.name, u.full_name, u.username) AS specialist_name,
                COALESCE(sp.color, '#9333ea') AS specialist_color,
                c.name   AS customer_name,
                COALESCE(NULLIF(TRIM(c.phone::text), ''), NULLIF(TRIM(c.phone2::text), '')) AS customer_phone,
                d.name   AS device_name
            FROM ${table} a
            LEFT JOIN ${svcBeauty} s ON a.service_id = s.id
            LEFT JOIN ${svcFirm} rs ON a.service_id = rs.id AND rs.firm_nr = $2
            LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = $2
            LEFT JOIN ${postgres.getCardTableName('beauty_specialists', 'beauty')} sp ON a.specialist_id = sp.id
            LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = $2
            LEFT JOIN ${postgres.getCardTableName('beauty_devices', 'beauty')} d ON a.device_id = d.id
            LEFT JOIN ${postgres.getCardTableName('customers')} c ON a.client_id = c.id
            WHERE LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
              AND (
                a.appointment_date = $1::date
                OR (a.updated_at IS NOT NULL AND a.updated_at::date = $1::date)
              )
            ORDER BY COALESCE(a.updated_at, a.created_at) DESC NULLS LAST, a.appointment_time DESC NULLS LAST
        `;
        const result = await postgres.query(query, [dayYmd, fn]);
        return result.rows.map((r: Record<string, unknown> & { clinical_data?: unknown }) => normalizeAppointmentRow(r));
    },

    async getAppointmentsInRange(
        startDate: string,
        endDate: string,
        options?: { includeDepositCollected?: boolean; enrich?: boolean },
    ): Promise<BeautyAppointment[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const pr = await getAppointmentsInRangePostgrestBranch(startDate, endDate, options);
                if (pr != null) return pr;
            } catch (e) {
                console.warn('[beautyService] getAppointmentsInRange PostgREST denemesi:', e);
            }
            console.warn('[beautyService] getAppointmentsInRange PostgREST okunamadı; SQL yedeği kullanılmıyor');
            return [];
        }
        const includeDepositCollected = options?.includeDepositCollected === true;
        const enrich = options?.enrich !== false;
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const svcBeauty = postgres.getCardTableName('beauty_services', 'beauty');
        const svcFirm = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');
        const rangeWhere = `
            WHERE (
                a.appointment_date >= $1 AND a.appointment_date <= $2
                OR (
                    LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                    AND a.updated_at IS NOT NULL
                    AND a.updated_at::date >= $1
                    AND a.updated_at::date <= $2
                )
                OR (
                    ${enrich ? '$4' : '$3'}::boolean
                    AND a.deposit_date IS NOT NULL
                    AND a.deposit_date::date >= $1::date
                    AND a.deposit_date::date <= $2::date
                )
            )
            ORDER BY a.appointment_date, a.appointment_time
        `;
        if (!enrich) {
            const query = `
            SELECT
                a.id,
                a.client_id        AS customer_id,
                a.service_id,
                a.specialist_id    AS staff_id,
                a.device_id,
                a.body_region_id,
                a.appointment_date AS date,
                a.appointment_time AS time,
                a.appointment_time,
                a.duration,
                a.status,
                a.type,
                a.notes,
                a.total_price,
                a.commission_amount,
                a.is_package_session,
                a.package_purchase_id,
                a.session_series_id,
                a.reminder_sent,
                a.branch_id,
                a.room_id,
                a.tele_meeting_url,
                a.booking_channel,
                a.corporate_account_id,
                a.reminder_sent_at,
                a.last_notification_channel,
                a.confirmation_call_at,
                a.pre_visit_activity_at,
                a.treatment_degree,
                a.treatment_shots,
                a.clinical_data,
                a.deposit_amount,
                a.deposit_date,
                a.deposit_provider,
                a.deposit_sale_id,
                a.deposit_sale_fiche_no,
                a.remainder_sale_id,
                a.remainder_sale_fiche_no,
                a.sale_group_id,
                a.remainder_paid_amount,
                a.created_at,
                a.updated_at
            FROM ${table} a
            ${rangeWhere}
            `;
            const result = await postgres.query(query, [startDate, endDate, includeDepositCollected]);
            return result.rows.map((r: Record<string, unknown> & { clinical_data?: unknown }) => normalizeAppointmentRow(r));
        }
        const query = `
            SELECT
                a.id,
                a.client_id        AS customer_id,
                a.service_id,
                a.specialist_id    AS staff_id,
                a.device_id,
                a.body_region_id,
                a.appointment_date AS date,
                a.appointment_time AS time,
                a.appointment_time,
                a.duration,
                a.status,
                a.type,
                a.notes,
                a.total_price,
                a.commission_amount,
                a.is_package_session,
                a.package_purchase_id,
                a.session_series_id,
                a.reminder_sent,
                a.branch_id,
                a.room_id,
                a.tele_meeting_url,
                a.booking_channel,
                a.corporate_account_id,
                a.reminder_sent_at,
                a.last_notification_channel,
                a.confirmation_call_at,
                a.pre_visit_activity_at,
                a.treatment_degree,
                a.treatment_shots,
                a.clinical_data,
                a.deposit_amount,
                a.deposit_date,
                a.deposit_provider,
                a.deposit_sale_id,
                a.deposit_sale_fiche_no,
                a.remainder_sale_id,
                a.remainder_sale_fiche_no,
                a.sale_group_id,
                a.remainder_paid_amount,
                a.created_at,
                a.updated_at,
                COALESCE(
                    s.name,
                    rs.name,
                    pr.name
                ) AS service_name,
                COALESCE(s.color, '#6366f1') AS service_color,
                -- 14.10.2026 — Hizmet kataloğundaki brüt fiyat. Eski
                -- randevularda total_price indirim sonrası / yanlış
                -- yazılmış olabilir; raporlarda brüt hizmet tutarı
                -- olarak service_price fallback olarak kullanılır.
                -- 14.10.2026 19:55 — Bug fix: rex_001_services tablosunda
                -- price kolonu yok; rs.price 500 hatasina yol aciyordu
                -- (useAuth/removeChild cascade). rs.price fallback'ten cikarildi.
                COALESCE(
                    NULLIF(s.price, 0),
                    NULLIF(pr.price, 0)
                ) AS service_price,
                COALESCE(sp.name, u.full_name, u.username) AS specialist_name,
                COALESCE(sp.color, '#9333ea') AS specialist_color,
                c.name   AS customer_name,
                COALESCE(NULLIF(TRIM(c.phone::text), ''), NULLIF(TRIM(c.phone2::text), '')) AS customer_phone,
                d.name   AS device_name
            FROM ${table} a
            LEFT JOIN ${svcBeauty} s ON a.service_id = s.id
            LEFT JOIN ${svcFirm} rs ON a.service_id = rs.id AND rs.firm_nr = $3
            LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = $3
            LEFT JOIN ${postgres.getCardTableName('beauty_specialists', 'beauty')} sp ON a.specialist_id = sp.id
            LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = $3
            LEFT JOIN ${postgres.getCardTableName('beauty_devices', 'beauty')} d ON a.device_id = d.id
            LEFT JOIN ${postgres.getCardTableName('customers')}                    c  ON a.client_id     = c.id
            ${rangeWhere}
        `;
        const fn = erpFirmNrForRow();
        const result = await postgres.query(query, [startDate, endDate, fn, includeDepositCollected]);
        return result.rows.map((r: Record<string, unknown> & { clinical_data?: unknown }) => normalizeAppointmentRow(r));
    },

    /**
     * Hizmet satış fişi yazılmış açık randevular.
     * Peşinat fişi kapatmaz. Sorgu düşerse boş döner; kasa satırı yazılmaz.
     */
    async appointmentIdsWithPostedServiceSale(appointmentIds: string[]): Promise<string[]> {
        const ids = [...new Set(
            appointmentIds
                .map((id) => String(id || '').trim())
                .filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)),
        )];
        if (ids.length === 0) return [];
        const open = ids.map((id) => ({ id, status: 'scheduled' }));
        try {
            const requestedLower = new Set(ids.map((id) => id.toLowerCase()));
            const idByLower = new Map(ids.map((id) => [id.toLowerCase(), id]));
            const canonicalAptId = (linked: string, notes: string) => {
                const matched = beautySaleAppointmentIdForRequested(requestedLower, linked, notes);
                return matched ? (idByLower.get(matched.toLowerCase()) ?? matched) : '';
            };
            if (shouldUseTenantPostgrestApi()) {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const pn = erpPeriodNrForRow();
                const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
                const saleById = new Map<string, Record<string, unknown>>();
                const ingest = (part: Array<Record<string, unknown>> | null) => {
                    for (const row of Array.isArray(part) ? part : []) {
                        const sid = String(row.id ?? '').trim();
                        const key = sid || `${String(row.linked_appointment_id ?? '')}|${String(row.notes ?? '')}`;
                        if (!key) continue;
                        saleById.set(key, row);
                    }
                };
                const PAGE = 500;
                const pullPages = async (filter: Record<string, string>) => {
                    for (let offset = 0; ; offset += PAGE) {
                        const part = await postgrest.get<Array<Record<string, unknown>>>(
                            salesPath,
                            {
                                select: 'id,linked_appointment_id,is_deposit,paid_amount,total,payment_status,notes',
                                ...filter,
                                limit: PAGE,
                                offset,
                            },
                            { schema: 'beauty' },
                        );
                        const chunk = Array.isArray(part) ? part : [];
                        ingest(chunk);
                        if (chunk.length < PAGE) break;
                    }
                };
                for (let i = 0; i < ids.length; i += BEAUTY_PGREST_CHUNK) {
                    const chunk = ids.slice(i, i + BEAUTY_PGREST_CHUNK);
                    try {
                        await pullPages({ linked_appointment_id: `in.(${chunk.join(',')})` });
                    } catch {
                        /* bağlı kolon yoksa notes yedeği */
                    }
                }
                for (const orFilter of chunkBeautyAppointmentNotesOrFilters(ids)) {
                    if (!orFilter) continue;
                    try {
                        await pullPages({ or: orFilter });
                    } catch {
                        /* notes süzgeci bazı tenantlarda yoksa bağlı kolon yeter */
                    }
                }
                const direct = appointmentIdsClosedByServiceSale(
                    open,
                    [...saleById.values()].map((row) => ({
                        appointmentId: canonicalAptId(
                            row.linked_appointment_id == null ? '' : String(row.linked_appointment_id),
                            row.notes == null ? '' : String(row.notes),
                        ),
                        isDeposit: row.is_deposit === true,
                        paidAmount: Number(row.paid_amount) || 0,
                        total: Number(row.total) || 0,
                        paymentStatus: row.payment_status == null ? '' : String(row.payment_status),
                        notes: row.notes == null ? '' : String(row.notes),
                    })),
                );
                const orphan = await orphanPaidVisitCloseIds(ids.filter((id) => !direct.includes(id)));
                return [...new Set([...direct, ...orphan])];
            }
            const salesT = postgres.getMovementTableName('beauty_sales', 'beauty');
            const { rows } = await postgres.query(
                `SELECT linked_appointment_id::text AS appointment_id,
                        COALESCE(is_deposit, false) AS is_deposit,
                        COALESCE(paid_amount, 0) AS paid_amount,
                        COALESCE(total, 0) AS total,
                        COALESCE(payment_status, '') AS payment_status,
                        COALESCE(notes, '') AS notes
                   FROM ${salesT}
                  WHERE linked_appointment_id = ANY($1::uuid[])
                     OR EXISTS (
                          SELECT 1
                            FROM unnest($1::uuid[]) AS probe(id)
                           WHERE COALESCE(${salesT}.notes, '') LIKE '%rex_appt:' || probe.id::text || '%'
                     )`,
                [ids],
            );
            const direct = appointmentIdsClosedByServiceSale(
                open,
                (Array.isArray(rows) ? rows : []).map((row: Record<string, unknown>) => {
                    const notes = String(row.notes ?? '');
                    const linked = String(row.appointment_id ?? '').trim();
                    return {
                        appointmentId: canonicalAptId(linked, notes),
                        isDeposit: row.is_deposit === true,
                        paidAmount: Number(row.paid_amount) || 0,
                        total: Number(row.total) || 0,
                        paymentStatus: String(row.payment_status ?? ''),
                        notes,
                    };
                }),
            );
            const orphan = await orphanPaidVisitCloseIds(ids.filter((id) => !direct.includes(id)));
            return [...new Set([...direct, ...orphan])];
        } catch (error) {
            console.warn(
                '[beautyService] hizmet fişi okunamadı:',
                error instanceof Error ? error.message : error,
            );
            return [];
        }
    },

    /**
     * Tam ödenmiş ziyaretin bağlı rezervasyonlarını yeşil duruma alır.
     * Satış fişindeki tek randevu kimliği yetmez. Kasa ve stok yazılmaz.
     */
    async completeLinkedReservationsForGreen(anchorId: string): Promise<string[]> {
        return syncLinkedReservationGreenStatus(anchorId);
    },

    /**
     * Ödenmiş hizmet fişinin gerçek randevularını tamamlar ve fişi o randevuya bağlar.
     * Yeni kasa veya ikinci satış fişi yazılmaz.
     */
    async closePaidBeautyVisit(input: {
        appointmentIds: string[];
        saleId?: string | null;
        ficheNo?: string | null;
        paidAt?: string | null;
    }): Promise<string[]> {
        const ids = [...new Set(
            (input.appointmentIds ?? [])
                .map((id) => String(id || '').trim())
                .filter((id) => BEAUTY_UUID_RE.test(id)),
        )];
        if (ids.length === 0) return [];
        const saleId = String(input.saleId ?? '').trim();
        const ficheNo = String(input.ficheNo ?? '').trim();
        const paidAt = String(input.paidAt ?? '').trim() || new Date().toISOString();
        const closed: string[] = [];
        for (const id of ids) {
            try {
                const current = await beautyService.getAppointmentById(id);
                if (!current) continue;
                const status = String(current.status ?? '').trim().toLowerCase();
                if (status === 'cancelled' || status === 'canceled' || status === 'no_show' || status === 'void') continue;
                const total = Math.max(0, Number(current.total_price) || 0);
                const deposit = Math.max(0, Number(current.deposit_amount) || 0);
                const already = Math.max(0, Number(current.remainder_paid_amount) || 0);
                const remainder = Math.max(already, Math.max(0, total - deposit));
                await beautyService.updateAppointment(id, {
                    status: AppointmentStatus.COMPLETED,
                    remainder_paid_amount: remainder,
                    remainder_payment_date: paidAt,
                    ...(saleId ? { remainder_sale_id: saleId } : {}),
                    ...(ficheNo ? { remainder_sale_fiche_no: ficheNo } : {}),
                });
                closed.push(id);
            } catch (error) {
                console.warn(
                    '[beautyService] ödenmiş ziyaret kapanmadı:',
                    error instanceof Error ? error.message : error,
                );
            }
        }
        if (saleId && closed[0]) {
            try {
                await beautyService.relinkBeautySaleToAppointment(saleId, closed[0]);
            } catch (error) {
                console.warn(
                    '[beautyService] satış randevu bağlantısı yazılamadı:',
                    error instanceof Error ? error.message : error,
                );
            }
        }
        return closed;
    },

    /** Satış fişini gerçek randevu kimliğine bağlar. Kasa yazılmaz. */
    async relinkBeautySaleToAppointment(saleId: string, appointmentId: string): Promise<void> {
        const sid = String(saleId || '').trim();
        const aid = String(appointmentId || '').trim();
        if (!BEAUTY_UUID_RE.test(sid) || !BEAUTY_UUID_RE.test(aid)) return;
        const notesTag = `rex_appt:${aid}`;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const rows = await postgrest.get<Array<Record<string, unknown>>>(
                `/rex_${fn}_${pn}_beauty_sales`,
                { select: 'id,notes,linked_appointment_id', id: `eq.${sid}`, limit: 1 },
                { schema: 'beauty' },
            );
            const row = Array.isArray(rows) ? rows[0] : null;
            if (!row) return;
            const notes = String(row.notes ?? '');
            const nextNotes = /rex_appt:[0-9a-f-]{36}/i.test(notes)
                ? notes.replace(/rex_appt:[0-9a-f-]{36}/i, notesTag)
                : (notes ? `${notes}|${notesTag}` : notesTag);
            await postgrest.patch(
                `/rex_${fn}_${pn}_beauty_sales?id=eq.${encodeURIComponent(sid)}`,
                { linked_appointment_id: aid, notes: nextNotes },
                { schema: 'beauty', prefer: 'return=minimal' },
            );
            return;
        }
        const salesT = postgres.getMovementTableName('beauty_sales', 'beauty');
        await postgres.query(
            `UPDATE ${salesT}
                SET linked_appointment_id = $2::uuid,
                    notes = CASE
                      WHEN COALESCE(notes, '') ~* 'rex_appt:[0-9a-f-]{36}'
                        THEN regexp_replace(notes, 'rex_appt:[0-9a-f-]{36}', $3, 'i')
                      WHEN COALESCE(notes, '') = '' THEN $3
                      ELSE notes || '|' || $3
                    END
              WHERE id = $1::uuid`,
            [sid, aid, notesTag],
        );
    },

    async listFollowUpReminderActionsInRange(
        startDate: string,
        endDate: string,
    ): Promise<BeautyFollowUpReminderAction[]> {
        try {
            const table = postgres.getCardTableName('follow_up_reminder_actions', 'beauty');
            const fn = erpFirmNrForRow();
            const sql = `
              SELECT *
              FROM ${table}
              WHERE firm_nr = $1
                AND status <> 'dismissed'
                AND (
                  (natural_due_date >= $2::date AND natural_due_date <= $3::date)
                  OR (postponed_due_date IS NOT NULL AND postponed_due_date >= $2::date AND postponed_due_date <= $3::date)
                )
            `;
            const { rows } = await postgres.query(sql, [fn, startDate, endDate]);
            return (rows as Record<string, unknown>[]).map((r) => ({
                id: r.id != null ? String(r.id) : undefined,
                firm_nr: r.firm_nr != null ? String(r.firm_nr) : undefined,
                customer_id: String(r.customer_id ?? ''),
                service_id: String(r.service_id ?? ''),
                product_id: r.product_id != null ? String(r.product_id) : undefined,
                reminder_kind: String(r.reminder_kind ?? 'service') === 'product' ? 'product' : 'service',
                last_completed_date: pgCellToYmd(r.last_completed_date),
                natural_due_date: pgCellToYmd(r.natural_due_date),
                reminder_days: r.reminder_days != null ? Number(r.reminder_days) : undefined,
                customer_name: r.customer_name != null ? String(r.customer_name) : undefined,
                customer_phone: r.customer_phone != null ? String(r.customer_phone) : undefined,
                service_name: r.service_name != null ? String(r.service_name) : undefined,
                product_name: r.product_name != null ? String(r.product_name) : undefined,
                status: String(r.status ?? 'due') as BeautyFollowUpReminderStatus,
                postponed_due_date: r.postponed_due_date ? pgCellToYmd(r.postponed_due_date) : undefined,
                show_natural_when_postponed: Boolean(r.show_natural_when_postponed),
                note: r.note != null ? String(r.note) : undefined,
            }));
        } catch (e: unknown) {
            console.warn(
                '[beautyService] listFollowUpReminderActionsInRange skipped:',
                e instanceof Error ? e.message : String(e),
            );
            return [];
        }
    },

    async upsertFollowUpReminderAction(
        payload: BeautyFollowUpReminderAction,
    ): Promise<void> {
        const table = postgres.getCardTableName('follow_up_reminder_actions', 'beauty');
        const fn = erpFirmNrForRow();
        const status = payload.status ?? 'due';
        const postponed =
            status === 'postponed' && payload.postponed_due_date
                ? payload.postponed_due_date
                : null;
        const sql = `
          INSERT INTO ${table} (
            firm_nr, customer_id, service_id, product_id, reminder_kind,
            last_completed_date, natural_due_date, reminder_days,
            customer_name, customer_phone, service_name, product_name,
            status, postponed_due_date, show_natural_when_postponed, note, updated_at
          ) VALUES (
            $1, $2::uuid, $3::uuid, $4::uuid, $5,
            $6::date, $7::date, $8,
            $9, $10, $11, $12,
            $13, $14::date, $15, $16, NOW()
          )
          ON CONFLICT (customer_id, service_id, COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid), last_completed_date, natural_due_date, reminder_kind)
          DO UPDATE SET
            status = EXCLUDED.status,
            postponed_due_date = EXCLUDED.postponed_due_date,
            show_natural_when_postponed = EXCLUDED.show_natural_when_postponed,
            note = EXCLUDED.note,
            customer_name = EXCLUDED.customer_name,
            customer_phone = EXCLUDED.customer_phone,
            service_name = EXCLUDED.service_name,
            product_name = EXCLUDED.product_name,
            reminder_days = EXCLUDED.reminder_days,
            updated_at = NOW()
        `;
        await postgres.query(sql, [
            fn,
            payload.customer_id,
            payload.service_id,
            payload.product_id || null,
            payload.reminder_kind ?? 'service',
            payload.last_completed_date,
            payload.natural_due_date,
            payload.reminder_days ?? null,
            payload.customer_name ?? null,
            payload.customer_phone ?? null,
            payload.service_name ?? null,
            payload.product_name ?? null,
            status,
            postponed,
            status === 'postponed' && Boolean(payload.show_natural_when_postponed),
            payload.note?.trim() || null,
        ]);
    },

    async getFollowUpRemindersInRange(startDate: string, endDate: string): Promise<BeautyFollowUpReminder[]> {
        try {
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const logT = postgres.getMovementTableName('beauty_consumable_usage_log', 'beauty');
        const svcBeauty = postgres.getCardTableName('beauty_services', 'beauty');
        const prodT = postgres.getCardTableName('products');
        const cust = postgres.getCardTableName('customers');
        const firmRaw = String(ERP_SETTINGS.firmNr ?? '001').trim();
        const firmPadded = firmRaw.padStart(3, '0').slice(0, 10);
        const firmCandidates = firmPadded === firmRaw ? [firmPadded] : [firmPadded, firmRaw];
        const firmInSql = firmCandidates.map((_, i) => `$${3 + i}`).join(', ');
        const params = [startDate, endDate, ...firmCandidates];

        const query = `
            WITH appt_events AS (
                SELECT
                    a.*,
                    CASE
                        WHEN LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                          AND a.updated_at IS NOT NULL
                          AND a.appointment_date IS NOT NULL
                          AND a.updated_at::date < a.appointment_date::date
                        THEN a.updated_at::date
                        ELSE a.appointment_date::date
                    END AS effective_appointment_date
                FROM ${table} a
            ),
            last_done AS (
                SELECT
                    a.client_id AS customer_id,
                    a.service_id,
                    MAX(a.effective_appointment_date) AS last_dt
                FROM appt_events a
                WHERE LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                  AND a.client_id IS NOT NULL
                  AND a.service_id IS NOT NULL
                  AND a.effective_appointment_date IS NOT NULL
                GROUP BY a.client_id, a.service_id
            ),
            customer_completed_visits AS (
                SELECT DISTINCT
                    a.client_id AS customer_id,
                    a.effective_appointment_date AS visit_dt
                FROM appt_events a
                WHERE LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                  AND a.client_id IS NOT NULL
                  AND a.effective_appointment_date IS NOT NULL
            ),
            svc AS (
                SELECT s.id AS service_id, s.name AS service_name, s.follow_up_reminder_days::int AS days
                FROM ${svcBeauty} s
                WHERE s.follow_up_reminder_days IS NOT NULL
                  AND s.follow_up_reminder_days > 0
                  AND (s.is_active IS NULL OR s.is_active = true)
            ),
            svc_rows AS (
                SELECT
                    (ld.last_dt + svc.days) AS due_date,
                    ld.last_dt AS last_completed_date,
                    svc.days AS reminder_days,
                    ld.service_id::text AS service_id,
                    svc.service_name,
                    ld.customer_id::text AS customer_id,
                    COALESCE(NULLIF(trim(c.name), ''), '') AS customer_name,
                    COALESCE(NULLIF(TRIM(c.phone::text), ''), NULLIF(TRIM(c.phone2::text), '')) AS customer_phone,
                    'service'::text AS reminder_kind,
                    NULL::text AS product_id,
                    NULL::text AS product_name
                FROM last_done ld
                INNER JOIN svc ON svc.service_id = ld.service_id
                LEFT JOIN ${cust} c ON c.id = ld.customer_id
                WHERE (ld.last_dt + svc.days) >= $1::date
                  AND (ld.last_dt + svc.days) <= $2::date
                  AND NOT EXISTS (
                    SELECT 1
                    FROM appt_events b
                    WHERE b.client_id = ld.customer_id
                      AND b.service_id = ld.service_id
                      AND b.effective_appointment_date > ld.last_dt
                      AND b.effective_appointment_date <= (ld.last_dt + svc.days)
                      AND b.status NOT IN ('cancelled', 'no_show')
                  )
                  AND NOT EXISTS (
                    SELECT 1
                    FROM customer_completed_visits v
                    WHERE v.customer_id = ld.customer_id
                      AND v.visit_dt > ld.last_dt
                      AND v.visit_dt <= (ld.last_dt + svc.days)
                  )
            ),
            last_product AS (
                SELECT DISTINCT ON (a.client_id, l.product_id)
                    a.client_id AS customer_id,
                    l.product_id,
                    a.effective_appointment_date AS last_dt,
                    a.service_id AS anchor_service_id
                FROM ${logT} l
                INNER JOIN appt_events a ON a.id = l.appointment_id
                WHERE LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                  AND a.client_id IS NOT NULL
                  AND a.effective_appointment_date IS NOT NULL
                ORDER BY a.client_id, l.product_id, a.effective_appointment_date DESC, a.appointment_time DESC
            ),
            prd AS (
                SELECT p.id AS product_id, trim(p.name) AS product_name, p.follow_up_reminder_days::int AS days
                FROM ${prodT} p
                WHERE p.follow_up_reminder_days IS NOT NULL
                  AND p.follow_up_reminder_days > 0
                  AND (p.is_active IS NULL OR p.is_active = true)
                  AND p.firm_nr IN (${firmInSql})
            ),
            prd_rows AS (
                SELECT
                    (lp.last_dt + prd.days) AS due_date,
                    lp.last_dt AS last_completed_date,
                    prd.days AS reminder_days,
                    lp.anchor_service_id::text AS service_id,
                    prd.product_name AS service_name,
                    lp.customer_id::text AS customer_id,
                    COALESCE(NULLIF(trim(c.name), ''), '') AS customer_name,
                    COALESCE(NULLIF(TRIM(c.phone::text), ''), NULLIF(TRIM(c.phone2::text), '')) AS customer_phone,
                    'product'::text AS reminder_kind,
                    lp.product_id::text AS product_id,
                    prd.product_name AS product_name
                FROM last_product lp
                INNER JOIN prd ON prd.product_id = lp.product_id
                LEFT JOIN ${cust} c ON c.id = lp.customer_id
                WHERE (lp.last_dt + prd.days) >= $1::date
                  AND (lp.last_dt + prd.days) <= $2::date
                  AND NOT EXISTS (
                    SELECT 1
                    FROM appt_events b
                    INNER JOIN ${logT} lb ON lb.appointment_id = b.id AND lb.product_id = lp.product_id
                    WHERE b.client_id = lp.customer_id
                      AND b.effective_appointment_date > lp.last_dt
                      AND b.effective_appointment_date <= (lp.last_dt + prd.days)
                      AND b.status NOT IN ('cancelled', 'no_show')
                  )
                  AND NOT EXISTS (
                    SELECT 1
                    FROM customer_completed_visits v
                    WHERE v.customer_id = lp.customer_id
                      AND v.visit_dt > lp.last_dt
                      AND v.visit_dt <= (lp.last_dt + prd.days)
                  )
            )
            SELECT * FROM (
                SELECT * FROM svc_rows
                UNION ALL
                SELECT * FROM prd_rows
            ) u
            ORDER BY u.due_date, u.reminder_kind, u.service_name, u.customer_name
        `;
        const result = await postgres.query(query, params);
        const base = (result.rows as Record<string, unknown>[]).map(r => {
            const kindRaw = String(r.reminder_kind ?? 'service').toLowerCase();
            const reminder_kind = kindRaw === 'product' ? 'product' : 'service';
            const product_id = r.product_id != null && String(r.product_id).length > 0 ? String(r.product_id) : undefined;
            const product_name =
                reminder_kind === 'product'
                    ? String(r.product_name ?? r.service_name ?? '').trim() || undefined
                    : undefined;
            const due = pgCellToYmd(r.due_date);
            return {
                due_date: due,
                natural_due_date: due,
                last_completed_date: pgCellToYmd(r.last_completed_date),
                reminder_days: Math.max(1, Math.round(Number(r.reminder_days) || 1)),
                service_id: String(r.service_id ?? ''),
                service_name: String(r.service_name ?? ''),
                customer_id: String(r.customer_id ?? ''),
                customer_name: String(r.customer_name ?? ''),
                customer_phone: String(r.customer_phone ?? '').trim() || undefined,
                reminder_kind,
                product_id,
                product_name,
                follow_up_status: 'due' as const,
            };
        }) as BeautyFollowUpReminder[];
        const actions = await this.listFollowUpReminderActionsInRange(startDate, endDate);
        return mergeFollowUpRemindersWithActions(base, actions, startDate, endDate);
        } catch (e: unknown) {
            console.warn('[beautyService] getFollowUpRemindersInRange skipped:', e instanceof Error ? e.message : String(e));
            return [];
        }
    },

    async createAppointment(appointment: Partial<BeautyAppointment>, _opts?: { skipInvoice?: boolean }): Promise<string> {
        // skipInvoice: 04.10.2026 güncel karar — fişsiz avans modunda
        // randevu YİNE oluşturulur (deposit_amount yazılır); sadece
        // rezervasyon sales fişi (createSale) atlanır. Parametre imzası
        // geriye uyumlu tutulur.
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        // Aynı istemci kimliği (yeniden deneme) yeni satır açmasın.
        const id = resolveBeautyAppointmentId(appointment.id, () => uuidv4());
        const fn = erpFirmNrForRow();
        const pn = erpPeriodNrForRow();
        const rawStatus = appointment.status;
        const statusStr =
            typeof rawStatus === 'string' ? rawStatus : rawStatus != null ? String(rawStatus) : 'scheduled';
        const rawType = appointment.type;
        const typeStr =
            typeof rawType === 'string' ? rawType : rawType != null ? String(rawType) : 'regular';
        const dur = Math.max(1, Math.round(Number(appointment.duration ?? 30)) || 30);
        const totalPrice = Number(appointment.total_price ?? 0);
        const comm = Number(appointment.commission_amount ?? 0);
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            try {
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_appointments`,
                {
                    id,
                    client_id: pgUuidOrNull(appointment.customer_id ?? appointment.client_id),
                    service_id: pgUuidOrNull(appointment.service_id),
                    specialist_id: pgUuidOrNull(appointment.staff_id ?? appointment.specialist_id),
                    device_id: pgUuidOrNull(appointment.device_id),
                    body_region_id: pgUuidOrNull(appointment.body_region_id),
                    appointment_date: pgDateOrNull(appointment.date ?? appointment.appointment_date),
                    appointment_time: normalizeAppointmentTimeForPg(appointment.time ?? appointment.appointment_time),
                    duration: dur,
                    status: statusStr,
                    type: typeStr,
                    notes: appointment.notes ?? null,
                    total_price: totalPrice,
                    commission_amount: comm,
                    is_package_session: appointment.is_package_session ?? false,
                    package_purchase_id: pgUuidOrNull(appointment.package_purchase_id),
                    branch_id: pgUuidOrNull(appointment.branch_id),
                    room_id: pgUuidOrNull(appointment.room_id),
                    tele_meeting_url: appointment.tele_meeting_url ?? null,
                    booking_channel: appointment.booking_channel ?? 'staff',
                    corporate_account_id: pgUuidOrNull(appointment.corporate_account_id),
                    session_series_id: pgUuidOrNull(appointment.session_series_id),
                    treatment_degree:
                        appointment.treatment_degree != null && String(appointment.treatment_degree).trim() !== ''
                            ? String(appointment.treatment_degree).trim()
                            : null,
                    treatment_shots:
                        appointment.treatment_shots != null && String(appointment.treatment_shots).trim() !== ''
                            ? String(appointment.treatment_shots).trim()
                            : null,
                    clinical_data: clinicalDataForPgInput(appointment),
                    // Peşinatlı ön ödeme alanları — Rezervasyon anında ayarlanırsa INSERT'e dahil.
                    deposit_amount: Number(appointment.deposit_amount ?? 0),
                    deposit_date: appointment.deposit_date ?? null,
                    deposit_provider: appointment.deposit_provider ?? null,
                    deposit_sale_id: pgUuidOrNull(appointment.deposit_sale_id),
                    deposit_sale_fiche_no: appointment.deposit_sale_fiche_no ?? null,
                    sale_group_id: appointment.sale_group_id
                        ? String(appointment.sale_group_id).trim() || null
                        : null,
                    remainder_paid_amount: Number(appointment.remainder_paid_amount ?? 0),
                },
                {
                    schema: 'beauty',
                    prefer: 'return=minimal',
                    onConflict: 'id',
                    resolution: 'ignore-duplicates',
                }
            );
            } catch (err) {
                // İlk POST commit olduysa aynı id 409 pkey döner. İkinci satır yok.
                if (!isAppointmentPrimaryKeyConflict(err)) throw err;
            }
            return id;
        }
        try {
        await postgres.query(`
            INSERT INTO ${table} (
                id, client_id, service_id, specialist_id, device_id, body_region_id,
                appointment_date, appointment_time, duration,
                status, type, notes, total_price, commission_amount, is_package_session, package_purchase_id,
                branch_id, room_id, tele_meeting_url, booking_channel, corporate_account_id,
                session_series_id, treatment_degree, treatment_shots, clinical_data,
                deposit_amount, deposit_date, deposit_provider, deposit_sale_id, deposit_sale_fiche_no,
                sale_group_id, remainder_paid_amount
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32)
            ON CONFLICT (id) DO NOTHING
        `, [
            id,
            pgUuidOrNull(appointment.customer_id ?? appointment.client_id),
            pgUuidOrNull(appointment.service_id),
            pgUuidOrNull(appointment.staff_id ?? appointment.specialist_id),
            pgUuidOrNull(appointment.device_id),
            pgUuidOrNull(appointment.body_region_id),
            pgDateOrNull(appointment.date ?? appointment.appointment_date),
            normalizeAppointmentTimeForPg(appointment.time ?? appointment.appointment_time),
            dur,
            statusStr,
            typeStr,
            appointment.notes ?? null,
            totalPrice,
            comm,
            appointment.is_package_session ?? false,
            pgUuidOrNull(appointment.package_purchase_id),
            pgUuidOrNull(appointment.branch_id),
            pgUuidOrNull(appointment.room_id),
            appointment.tele_meeting_url ?? null,
            appointment.booking_channel ?? 'staff',
            pgUuidOrNull(appointment.corporate_account_id),
            pgUuidOrNull(appointment.session_series_id),
            appointment.treatment_degree != null && String(appointment.treatment_degree).trim() !== ''
                ? String(appointment.treatment_degree).trim()
                : null,
            appointment.treatment_shots != null && String(appointment.treatment_shots).trim() !== ''
                ? String(appointment.treatment_shots).trim()
                : null,
            clinicalDataForPgInput(appointment),
            Number(appointment.deposit_amount ?? 0),
            appointment.deposit_date ?? null,
            appointment.deposit_provider ?? null,
            pgUuidOrNull(appointment.deposit_sale_id),
            appointment.deposit_sale_fiche_no ?? null,
            appointment.sale_group_id ? String(appointment.sale_group_id).trim() || null : null,
            Number(appointment.remainder_paid_amount ?? 0),
        ]);
        } catch (err) {
            if (!isAppointmentPrimaryKeyConflict(err)) throw err;
        }
        return id;
    },

    /** PATCH: yalnızca `patch` içinde tanımlı (undefined olmayan) alanlar güncellenir; diğerleri korunur */
    mergeBeautyAppointmentPatch(current: BeautyAppointment, patch: Partial<BeautyAppointment>): BeautyAppointment {
        const out = { ...current };
        (Object.keys(patch) as (keyof BeautyAppointment)[]).forEach((key) => {
            const v = patch[key];
            if (v !== undefined) {
                (out as Record<string, unknown>)[key as string] = v as unknown;
            }
        });
        return out;
    },

    async updateAppointment(id: string, data: Partial<BeautyAppointment>, _opts?: { skipInvoice?: boolean }): Promise<void> {
        // skipInvoice: 04.10.2026 güncel karar — fişsiz avans modunda
        // randevu YİNE güncellenir (deposit_amount yazılır); sadece
        // rezervasyon sales fişi atlanır. Parametre imzası geriye uyumlu.
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const hasDatePatch = data.date !== undefined || data.appointment_date !== undefined;
            const hasTimePatch = data.time !== undefined || data.appointment_time !== undefined;
            const statusStr =
                data.status === undefined
                    ? undefined
                    : (typeof data.status === 'string'
                        ? data.status
                        : data.status != null
                            ? String(data.status)
                            : 'scheduled');
            const degRaw = data.treatment_degree;
            const shotsRaw = data.treatment_shots;
            const treatmentDegree =
                degRaw === undefined
                    ? undefined
                    : (degRaw === null || String(degRaw).trim() === '' ? null : String(degRaw).trim());
            const treatmentShots =
                shotsRaw === undefined
                    ? undefined
                    : (shotsRaw === null || String(shotsRaw).trim() === '' ? null : String(shotsRaw).trim());
            const hasClinicalDataPatch = data.clinical_data !== undefined;
            const patchBody = stripUndefinedFields({
                client_id:
                    data.customer_id !== undefined || data.client_id !== undefined
                        ? pgUuidOrNull(data.customer_id ?? data.client_id)
                        : undefined,
                service_id: data.service_id !== undefined ? pgUuidOrNull(data.service_id) : undefined,
                specialist_id:
                    data.staff_id !== undefined || data.specialist_id !== undefined
                        ? pgUuidOrNull(data.staff_id ?? data.specialist_id)
                        : undefined,
                device_id: data.device_id !== undefined ? pgUuidOrNull(data.device_id) : undefined,
                body_region_id: data.body_region_id !== undefined ? pgUuidOrNull(data.body_region_id) : undefined,
                appointment_date: hasDatePatch ? pgDateOrNull(data.date ?? data.appointment_date) : undefined,
                appointment_time: hasTimePatch ? normalizeAppointmentTimeForPg(data.time ?? data.appointment_time) : undefined,
                duration: data.duration !== undefined ? Math.max(1, Math.round(Number(data.duration ?? 30)) || 30) : undefined,
                status: statusStr,
                notes: data.notes !== undefined ? data.notes ?? null : undefined,
                total_price: data.total_price !== undefined ? Number(data.total_price ?? 0) : undefined,
                branch_id: data.branch_id !== undefined ? pgUuidOrNull(data.branch_id) : undefined,
                room_id: data.room_id !== undefined ? pgUuidOrNull(data.room_id) : undefined,
                tele_meeting_url: data.tele_meeting_url !== undefined ? data.tele_meeting_url ?? null : undefined,
                booking_channel: data.booking_channel !== undefined ? data.booking_channel ?? null : undefined,
                corporate_account_id:
                    data.corporate_account_id !== undefined ? pgUuidOrNull(data.corporate_account_id) : undefined,
                confirmation_call_at:
                    data.confirmation_call_at !== undefined ? pgTimestamptzOrNull(data.confirmation_call_at) : undefined,
                pre_visit_activity_at:
                    data.pre_visit_activity_at !== undefined ? pgTimestamptzOrNull(data.pre_visit_activity_at) : undefined,
                treatment_degree: treatmentDegree,
                treatment_shots: treatmentShots,
                clinical_data: hasClinicalDataPatch ? clinicalDataForPgInput(data) : undefined,
                // Peşinatlı ön ödeme alanları — Rezervasyon / Ön Ödeme Al akışında denilen patch.
                deposit_amount: data.deposit_amount !== undefined ? Number(data.deposit_amount ?? 0) : undefined,
                deposit_date: data.deposit_date !== undefined ? data.deposit_date ?? null : undefined,
                deposit_provider: data.deposit_provider !== undefined ? data.deposit_provider ?? null : undefined,
                deposit_sale_id: data.deposit_sale_id !== undefined ? pgUuidOrNull(data.deposit_sale_id) : undefined,
                deposit_sale_fiche_no: data.deposit_sale_fiche_no !== undefined ? data.deposit_sale_fiche_no ?? null : undefined,
                sale_group_id: data.sale_group_id !== undefined
                    ? (data.sale_group_id ? String(data.sale_group_id).trim() || null : null)
                    : undefined,
                remainder_paid_amount: data.remainder_paid_amount !== undefined ? Number(data.remainder_paid_amount ?? 0) : undefined,
                remainder_sale_id: data.remainder_sale_id !== undefined ? pgUuidOrNull(data.remainder_sale_id) : undefined,
                remainder_sale_fiche_no: data.remainder_sale_fiche_no !== undefined ? data.remainder_sale_fiche_no ?? null : undefined,
                remainder_payment_date: data.remainder_payment_date !== undefined ? data.remainder_payment_date ?? null : undefined,
                updated_at: new Date().toISOString(),
            });
            await postgrest.patch(
                `/rex_${fn}_${pn}_beauty_appointments?id=eq.${encodeURIComponent(id)}`,
                patchBody,
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            if (statusStr === 'cancelled') {
                const cancelIds = await markBeautyAppointmentsCancelledByIdentity(id);
                for (const cancelId of cancelIds.length ? cancelIds : [id]) {
                    await beautyService.voidPaidBeautySalesLinkedToAppointment(cancelId);
                }
            }
            return;
        }
        const current = await beautyService.getAppointmentById(id);
        if (!current) {
            throw new Error(`beauty appointment not found: ${id}`);
        }
        const merged = beautyService.mergeBeautyAppointmentPatch(current, data);
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const dur = Math.max(1, Math.round(Number(merged.duration ?? 30)) || 30);
        const totalPrice = Number(merged.total_price ?? 0);
        const statusStr =
            typeof merged.status === 'string' ? merged.status : merged.status != null ? String(merged.status) : 'scheduled';
        const degRaw = merged.treatment_degree;
        const shotsRaw = merged.treatment_shots;
        const treatmentDegree =
            degRaw === null || degRaw === undefined
                ? null
                : String(degRaw).trim() === ''
                    ? null
                    : String(degRaw).trim();
        const treatmentShots =
            shotsRaw === null || shotsRaw === undefined
                ? null
                : String(shotsRaw).trim() === ''
                    ? null
                    : String(shotsRaw).trim();
        const clinicalJson = clinicalDataForPgInput(merged);

        await postgres.query(
            `UPDATE ${table}
             SET client_id=$2, service_id=$3, specialist_id=$4, device_id=$5, body_region_id=$6,
                 appointment_date=$7, appointment_time=$8, duration=$9, status=$10,
                 notes=$11, total_price=$12,
                 branch_id=$13, room_id=$14, tele_meeting_url=$15, booking_channel=$16, corporate_account_id=$17,
                 confirmation_call_at=$18, pre_visit_activity_at=$19,
                 treatment_degree=$20, treatment_shots=$21, clinical_data=$22::jsonb,
                 deposit_amount=$23, deposit_date=$24, deposit_provider=$25,
                 deposit_sale_id=$26, deposit_sale_fiche_no=$27,
                 sale_group_id=$28,
                 remainder_paid_amount=$29, remainder_payment_date=$30,
                 updated_at=NOW()
             WHERE id=$1`,
            [id,
             pgUuidOrNull(merged.customer_id ?? merged.client_id),
             pgUuidOrNull(merged.service_id),
             pgUuidOrNull(merged.staff_id ?? merged.specialist_id),
             pgUuidOrNull(merged.device_id),
             pgUuidOrNull(merged.body_region_id),
             pgDateOrNull(merged.date ?? merged.appointment_date),
             normalizeAppointmentTimeForPg(merged.time ?? merged.appointment_time),
             dur,
             statusStr,
             merged.notes ?? null,
             totalPrice,
             pgUuidOrNull(merged.branch_id),
             pgUuidOrNull(merged.room_id),
             merged.tele_meeting_url ?? null,
             merged.booking_channel ?? null,
             pgUuidOrNull(merged.corporate_account_id),
             pgTimestamptzOrNull(merged.confirmation_call_at),
             pgTimestamptzOrNull(merged.pre_visit_activity_at),
             treatmentDegree,
             treatmentShots,
             JSON.stringify(clinicalJson),
             Number(merged.deposit_amount ?? 0),
             merged.deposit_date ?? null,
             merged.deposit_provider ?? null,
             pgUuidOrNull(merged.deposit_sale_id),
             merged.deposit_sale_fiche_no ?? null,
             merged.sale_group_id ? String(merged.sale_group_id).trim() || null : null,
             Number(merged.remainder_paid_amount ?? 0),
             pgTimestamptzOrNull(merged.remainder_payment_date)]
        );
        if (statusStr === 'cancelled') {
            const cancelIds = await markBeautyAppointmentsCancelledByIdentity(id);
            for (const cancelId of cancelIds.length ? cancelIds : [id]) {
                await beautyService.voidPaidBeautySalesLinkedToAppointment(cancelId);
            }
        }
        // 212: REZARVASYON HİZMETİ satırı — completed geçişi idempotent.
        if (statusStr === 'completed' && current.status !== 'completed') {
            try {
                await beautyService.appendReservationHizmetiLine(id);
            } catch (e) {
                console.warn('[updateAppointment] appendReservationHizmetiLine failed:', e);
            }
        }
    },

    /**
     * Ödeme alınmamış kayıtlı randevu satırlarını tamamen siler.
     * Peşinat, kalan tahsilat veya ödenmiş fiş varsa hata verir; kasa/cari yazılmaz.
     */
    async deleteUnpaidAppointments(
        appointmentIds: string[],
        opts?: { remainingAppointmentIds?: string[] },
    ): Promise<{ deletedIds: string[] }> {
        const ids = [...new Set(
            (appointmentIds || [])
                .map((id) => String(id || '').trim())
                .filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)),
        )];
        if (ids.length === 0) return { deletedIds: [] };
        const remainingIds = [...new Set(
            (opts?.remainingAppointmentIds || [])
                .map((id) => String(id || '').trim())
                .filter((id) => id.length > 0),
        )];
        const remainingSet = new Set(remainingIds.map((id) => id.toLowerCase()));
        const deleteSet = new Set(ids.map((id) => id.toLowerCase()));

        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const salesT = postgres.getMovementTableName('beauty_sales', 'beauty');
        const saleItemsT = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const paymentsT = postgres.getMovementTableName('beauty_appointment_payments', 'beauty');
        const fn = erpFirmNrForRow();
        const pn = erpPeriodNrForRow();

        type AptMoneyRow = {
            id: string;
            status?: string | null;
            deposit_amount?: number | string | null;
            remainder_paid_amount?: number | string | null;
            deposit_sale_id?: string | null;
            remainder_sale_id?: string | null;
        };
        type PayRow = { appointment_id?: string | null; amount?: number | string | null };
        type SaleRow = UnpaidAppointmentSaleRow & { id?: string | null };

        let aptRows: AptMoneyRow[] = [];
        let payRows: PayRow[] = [];
        let saleRows: SaleRow[] = [];

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const idFilter = `in.(${ids.join(',')})`;
            const loaded = await postgrest.get<AptMoneyRow[]>(
                `/rex_${fn}_${pn}_beauty_appointments`,
                {
                    select: 'id,status,deposit_amount,remainder_paid_amount,deposit_sale_id,remainder_sale_id',
                    id: idFilter,
                    limit: 200,
                },
                { schema: 'beauty' },
            );
            aptRows = Array.isArray(loaded) ? loaded : [];
            try {
                const pays = await postgrest.get<PayRow[]>(
                    `/rex_${fn}_${pn}_beauty_appointment_payments`,
                    {
                        select: 'appointment_id,amount',
                        appointment_id: idFilter,
                        limit: 500,
                    },
                    { schema: 'beauty' },
                );
                payRows = Array.isArray(pays) ? pays : [];
            } catch {
                payRows = [];
            }
            const saleById = new Map<string, SaleRow>();
            const pullSales = async (filter: Record<string, string>) => {
                const part = await postgrest.get<Array<Record<string, unknown>>>(
                    `/rex_${fn}_${pn}_beauty_sales`,
                    {
                        select: 'id,linked_appointment_id,is_deposit,paid_amount,total,payment_status,notes',
                        ...filter,
                        limit: 200,
                    },
                    { schema: 'beauty' },
                );
                for (const row of Array.isArray(part) ? part : []) {
                    const sid = String(row.id ?? '').trim();
                    if (!sid) continue;
                    saleById.set(sid, {
                        id: sid,
                        linkedAppointmentId: row.linked_appointment_id == null ? '' : String(row.linked_appointment_id),
                        isDeposit: row.is_deposit === true,
                        paidAmount: Number(row.paid_amount) || 0,
                        total: Number(row.total) || 0,
                        paymentStatus: row.payment_status == null ? '' : String(row.payment_status),
                        notes: row.notes == null ? '' : String(row.notes),
                    });
                }
            };
            await pullSales({ linked_appointment_id: idFilter });
            for (const orFilter of chunkBeautyAppointmentNotesOrFilters(ids)) {
                if (!orFilter) continue;
                try {
                    await pullSales({ or: orFilter });
                } catch {
                    // notes süzgeci bazı tenantlarda yoksa bağlı kolon yeter
                }
            }
            saleRows = [...saleById.values()];
        } else {
            const loaded = await postgres.query<AptMoneyRow>(
                `SELECT id::text AS id,
                        status,
                        COALESCE(deposit_amount, 0) AS deposit_amount,
                        COALESCE(remainder_paid_amount, 0) AS remainder_paid_amount,
                        deposit_sale_id::text AS deposit_sale_id,
                        remainder_sale_id::text AS remainder_sale_id
                   FROM ${aptTable}
                  WHERE id = ANY($1::uuid[])`,
                [ids],
            );
            aptRows = loaded.rows || [];
            try {
                const pays = await postgres.query<PayRow>(
                    `SELECT appointment_id::text AS appointment_id, COALESCE(amount, 0) AS amount
                       FROM ${paymentsT}
                      WHERE appointment_id = ANY($1::uuid[])`,
                    [ids],
                );
                payRows = pays.rows || [];
            } catch {
                payRows = [];
            }
            const sales = await postgres.query<Record<string, unknown>>(
                `SELECT id::text AS id,
                        linked_appointment_id::text AS linked_appointment_id,
                        COALESCE(is_deposit, false) AS is_deposit,
                        COALESCE(paid_amount, 0) AS paid_amount,
                        COALESCE(total, 0) AS total,
                        COALESCE(payment_status, '') AS payment_status,
                        COALESCE(notes, '') AS notes
                   FROM ${salesT}
                  WHERE linked_appointment_id = ANY($1::uuid[])
                     OR EXISTS (
                          SELECT 1
                            FROM unnest($1::uuid[]) AS probe(id)
                           WHERE COALESCE(${salesT}.notes, '') LIKE '%rex_appt:' || probe.id::text || '%'
                     )`,
                [ids],
            );
            saleRows = (sales.rows || []).map((row) => ({
                id: String(row.id ?? ''),
                linkedAppointmentId: String(row.linked_appointment_id ?? ''),
                isDeposit: row.is_deposit === true,
                paidAmount: Number(row.paid_amount) || 0,
                total: Number(row.total) || 0,
                paymentStatus: String(row.payment_status ?? ''),
                notes: String(row.notes ?? ''),
            }));
        }

        if (aptRows.some((row) => appointmentPaymentCollected(row))) {
            throw new Error('UNPAID_APPOINTMENT_PAYMENT_COLLECTED');
        }
        if (payRows.some((row) => Math.abs(Number(row.amount) || 0) > 0.004)) {
            throw new Error('UNPAID_APPOINTMENT_PAYMENT_COLLECTED');
        }
        if (saleRows.some((sale) => unpaidDeleteSaleCollected(sale))) {
            throw new Error('UNPAID_APPOINTMENT_PAYMENT_COLLECTED');
        }

        const unpaidSaleIds = saleRows
            .filter((sale) => {
                const links = saleLinkedAppointmentIds(sale);
                const hitsDelete = links.some((id) => deleteSet.has(id.toLowerCase()));
                if (!hitsDelete) return false;
                const hitsRemaining = links.some((id) => remainingSet.has(id.toLowerCase()));
                return !hitsRemaining;
            })
            .map((sale) => String(sale.id ?? '').trim())
            .filter(Boolean);

        const childTables = [
            'beauty_sessions',
            'beauty_session_logs',
            'beauty_device_usage',
            'beauty_consumable_usage_log',
            'beauty_clinical_notes',
            'beauty_patient_photos',
            'beauty_customer_feedback',
            'beauty_consent_submissions',
        ];

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            if (unpaidSaleIds.length > 0) {
                const saleFilter = `in.(${unpaidSaleIds.join(',')})`;
                try {
                    await postgrest.delete(
                        `/rex_${fn}_${pn}_beauty_sale_items?sale_id=${saleFilter}`,
                        { schema: 'beauty', prefer: 'return=minimal' },
                    );
                } catch {
                    // kalem tablosu yoksa fiş silmeye devam
                }
                await postgrest.delete(
                    `/rex_${fn}_${pn}_beauty_sales?id=${saleFilter}`,
                    { schema: 'beauty', prefer: 'return=minimal' },
                );
            }
            const aptFilter = `in.(${ids.join(',')})`;
            try {
                await postgrest.delete(
                    `/rex_${fn}_${pn}_beauty_appointment_payments?appointment_id=${aptFilter}`,
                    { schema: 'beauty', prefer: 'return=minimal' },
                );
            } catch {
                // audit tablosu yoksa randevu yine silinir
            }
            for (const table of childTables) {
                try {
                    await postgrest.delete(
                        `/rex_${fn}_${pn}_${table}?appointment_id=${aptFilter}`,
                        { schema: 'beauty', prefer: 'return=minimal' },
                    );
                } catch {
                    // bağlı tablo yoksa devam
                }
            }
            await postgrest.delete(
                `/rex_${fn}_${pn}_beauty_appointments?id=${aptFilter}`,
                { schema: 'beauty', prefer: 'return=minimal' },
            );
        } else {
            if (unpaidSaleIds.length > 0) {
                try {
                    await postgres.query(
                        `DELETE FROM ${saleItemsT} WHERE sale_id = ANY($1::uuid[])`,
                        [unpaidSaleIds],
                    );
                } catch {
                    // kalem tablosu yoksa fiş silmeye devam
                }
                await postgres.query(
                    `DELETE FROM ${salesT} WHERE id = ANY($1::uuid[])`,
                    [unpaidSaleIds],
                );
            }
            try {
                await postgres.query(
                    `DELETE FROM ${paymentsT} WHERE appointment_id = ANY($1::uuid[])`,
                    [ids],
                );
            } catch {
                // audit tablosu yoksa randevu yine silinir
            }
            for (const table of childTables) {
                try {
                    const childT = postgres.getMovementTableName(table, 'beauty');
                    await postgres.query(
                        `DELETE FROM ${childT} WHERE appointment_id = ANY($1::uuid[])`,
                        [ids],
                    );
                } catch {
                    // bağlı tablo yoksa devam
                }
            }
            await postgres.query(
                `DELETE FROM ${aptTable} WHERE id = ANY($1::uuid[])`,
                [ids],
            );
        }

        return { deletedIds: ids };
    },

    /**
     * 212 — Randevu `completed` durumuna geçince bağlı satış fişine
     * "REZARVASYON HİZMETİ" statik kalem satırı ekler.
     *
     * Kurallar:
     *   - Tutar = appointment.total_price, KDV=0, item_type='Hizmet'.
     *   - Idempotent: aynı `linked_appointment_id` (veya item_name='REZARVASYON
     *     HİZMETİ' + invoice_id) için 1 kez yazılır; tekrar completed
     *     güncellemeleri duplicate oluşturmaz.
     *   - Header recompute: `sales.total_net`, `total_gross`, `net_amount`
     *     güncellenir.
     *   - Cash_lines'a yeni KASA_GIRIS eklenmez (mevcut ödeme kalır);
     *     sadece fiş başlığı + kalem güncellenir.
     *
     * Akış:
     *   1) `beauty.rex_{firm}_{period}_beauty_appointments` üzerinden
     *      `total_price` ve `sale_group_id` alınır; total_price <= 0 → sessizce çık.
     *   2) Bağlı ERP `sales` fişi bulunur (önce `linked_appointment_id`,
     *      yoksa `notes LIKE '%rex_appt:<id>%'`, sonra `sale_group_id`).
     *   3) Idempotency: aynı fişte REZARVASYON HİZMETİ satırı var mı?
     *   4) Yeni kalem INSERT edilir (`linked_appointment_id` kolonu ile).
     *   5) Header recompute (total_net, total_gross, net_amount).
     */
    async appendReservationHizmetiLine(appointmentId: string): Promise<void> {
        const aid = String(appointmentId ?? '').trim();
        if (!aid) return;
        if (shouldUseTenantPostgrestApi()) {
            // PostgREST modunda appointment + sales zaten ayrı yazılır; şimdilik
            // ham SQL moduna düş ve aynı bağlantıyı kullan.
        }
        const fn = erpFirmNrForRow();
        const pn = erpPeriodNrForRow();
        const apptTable = `beauty.rex_${fn}_${pn}_beauty_appointments`;
        const salesTable = `public.rex_${fn}_${pn}_sales`;
        const itemsTable = `public.rex_${fn}_${pn}_sale_items`;
        const RES_ITEM_NAME = 'Depozito (Peşinat Avansı)';
        // item_type='deposit' → fatura önizleme brütten düşer (Net = brüt
        // − peşinat). Muhasebe: peşinat K/Z'ye dahil değil (zaten ayrı
        // avans fişinde KASA_GIRIS yazılmıştır), yalnızca cari bakiyeden
        // düşer.
        const RES_ITEM_TYPE = 'deposit';

        // 1) Appointment'tan deposit_amount al (rezervasyon tutarı).
        //    Eğer 0 ise rezervasyon satırı eklemeye gerek yok.
        let depositAmount = 0;
        let saleGroupId: string | null = null;
        try {
            const apptRes = await postgres.query<{ deposit_amount: unknown; sale_group_id: unknown }>(
                `SELECT deposit_amount, sale_group_id FROM ${apptTable} WHERE id = $1`,
                [aid],
            );
            const row = apptRes.rows[0];
            if (!row) return;
            depositAmount = Number(row.deposit_amount ?? 0);
            saleGroupId = row.sale_group_id ? String(row.sale_group_id) : null;
        } catch (e) {
            console.warn('[appendReservationHizmetiLine] appointment read failed:', e);
            return;
        }
        if (!Number.isFinite(depositAmount) || depositAmount <= 0) return;

        // 2) Bağlı sales fişini bul — üç katmanlı arama
        let saleId: string | null = null;
        try {
            // 2a) linked_appointment_id eşleşmesi
            const byLink = await postgres.query<{ id: string }>(
                `SELECT id FROM ${salesTable}
                  WHERE linked_appointment_id = $1::uuid
                    AND COALESCE(is_cancelled, false) = false
                  ORDER BY created_at DESC LIMIT 1`,
                [aid],
            );
            if (byLink.rows.length > 0) {
                saleId = String(byLink.rows[0].id);
            } else {
                // 2b) notes içinde rex_appt:<id> etiketi
                const byNote = await postgres.query<{ id: string }>(
                    `SELECT id FROM ${salesTable}
                      WHERE COALESCE(notes, '') LIKE $1
                        AND COALESCE(is_cancelled, false) = false
                      ORDER BY created_at DESC LIMIT 1`,
                    [`%rex_appt:${aid}%`],
                );
                if (byNote.rows.length > 0) {
                    saleId = String(byNote.rows[0].id);
                } else if (saleGroupId) {
                    // 2c) sale_group_id eşleşmesi (text karşılaştırma)
                    const byGroup = await postgres.query<{ id: string }>(
                        `SELECT id FROM ${salesTable}
                          WHERE sale_group_id = $1
                            AND COALESCE(is_cancelled, false) = false
                          ORDER BY created_at DESC LIMIT 1`,
                        [saleGroupId],
                    );
                    if (byGroup.rows.length > 0) {
                        saleId = String(byGroup.rows[0].id);
                    }
                }
            }
        } catch (e) {
            console.warn('[appendReservationHizmetiLine] sales find failed:', e);
            return;
        }
        if (!saleId) {
            // Bağlı fiş yoksa REZERVASYON HİZMETİ eklenemez; sessizce çık
            // (randevu tek başına açılmış olabilir, fiş daha sonra oluşur).
            return;
        }

        // 3) Idempotency — linked_appointment_id veya item_name ile kontrol
        try {
            const dup = await postgres.query<{ id: string }>(
                `SELECT id FROM ${itemsTable}
                  WHERE invoice_id = $1::uuid
                    AND (
                        linked_appointment_id = $2::uuid
                        OR item_name = $3
                    )
                  LIMIT 1`,
                [saleId, aid, RES_ITEM_NAME],
            );
            if (dup.rows.length > 0) return;
        } catch (e) {
            console.warn('[appendReservationHizmetiLine] dup check failed:', e);
            // Kontrol yapılamadıysa yine de yazma — güvenli tarafta kal.
            return;
        }

        // 4) Yeni kalem INSERT — depozito tutarı (KDV=0, iskonto yok, K/Z=0)
        //    Brüt toplamı iki kez saymamak için maliyet ve kâr sıfır yazılır.
        try {
            await postgres.query(
                `INSERT INTO ${itemsTable} (
                    firm_nr, period_nr, invoice_id, item_name, item_type,
                    quantity, unit_price, vat_rate,
                    discount_rate, discount_amount,
                    total_amount, net_amount,
                    unit_cost, total_cost, gross_profit,
                    unit, unit_multiplier, base_quantity, unit_price_fc, currency,
                    linked_appointment_id
                ) VALUES (
                    $1, $2, $3::uuid, $4, $5,
                    1, $6, 0,
                    0, 0,
                    $6, $6,
                    0, 0, 0,
                    'Adet', 1, 1, $6, 'IQD',
                    $7::uuid
                )`,
                [fn, pn, saleId, RES_ITEM_NAME, RES_ITEM_TYPE, depositAmount, aid],
            );
        } catch (e) {
            console.warn('[appendReservationHizmetiLine] insert failed:', e);
            return;
        }

        // 5) Header recompute — brüt/net tutarı güncelle (K/Z etkilenmez)
        try {
            await postgres.query(
                `UPDATE ${salesTable}
                    SET total_net     = COALESCE(total_net, 0) + $2,
                        total_gross   = COALESCE(total_gross, 0) + $2,
                        net_amount    = COALESCE(net_amount, 0) + $2,
                        updated_at    = NOW()
                  WHERE id = $1::uuid`,
                [saleId, depositAmount],
            );
        } catch (e) {
            console.warn('[appendReservationHizmetiLine] header update failed:', e);
        }
    },

    /** POS satış notlarında `rex_appt:<uuid>` ile eşlenen ödenmiş kayıtları iptal (ciro dışı). */
    async voidPaidBeautySalesLinkedToAppointment(appointmentId: string): Promise<void> {
        const aid = String(appointmentId ?? '').trim();
        if (!aid) return;
        const scope = await readBeautyCancelScope(aid);
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
            const byId = new Map<string, { id: string; invoice_number?: string | null; is_deposit?: boolean | null }>();
            const pull = async (filter: Record<string, string>) => {
                const part = await postgrest.get<Array<{ id: string; invoice_number?: string | null; is_deposit?: boolean | null }>>(
                    salesPath,
                    { select: 'id,invoice_number,is_deposit', payment_status: 'eq.paid', ...filter, limit: 200 },
                    { schema: 'beauty' },
                );
                for (const row of Array.isArray(part) ? part : []) {
                    if (row?.id) byId.set(String(row.id), row);
                }
            };
            const voidNotesOr = chunkBeautyAppointmentNotesOrFilters([aid])[0];
            if (voidNotesOr) await pull({ or: voidNotesOr });
            else await pull({ notes: `like.*rex_appt:${aid}*` });
            await pull({ linked_appointment_id: `eq.${aid}` });
            for (const group of scope.saleGroupIds) await pull({ sale_group_id: `eq.${group}` });
            for (const fiche of scope.ficheNos) await pull({ invoice_number: `eq.${fiche}` });
            for (const saleId of scope.saleIds) await pull({ id: `eq.${saleId}` });
            for (const row of byId.values()) {
                await postgrest.patch(
                    `${salesPath}?id=eq.${encodeURIComponent(String(row.id))}`,
                    { payment_status: 'cancelled' },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            // Bağlı ERP satış fişi. Cari id ile seçilmez.
            try {
                const erpPath = `/rex_${fn}_${pn}_sales`;
                const erpById = new Map<string, { id: string }>();
                const pullErp = async (filter: Record<string, string>) => {
                    const part = await postgrest.get<{ id: string }[]>(
                        erpPath,
                        { select: 'id', is_cancelled: 'eq.false', ...filter, limit: 50 },
                        { schema: 'public' },
                    );
                    for (const row of Array.isArray(part) ? part : []) {
                        if (row?.id) erpById.set(String(row.id), row);
                    }
                };
                if (voidNotesOr) await pullErp({ or: voidNotesOr });
                else await pullErp({ notes: `like.*rex_appt:${aid}*` });
                await pullErp({ linked_appointment_id: `eq.${aid}` });
                for (const fiche of scope.ficheNos) await pullErp({ fiche_no: `eq.${fiche}` });
                for (const saleId of scope.saleIds) await pullErp({ id: `eq.${saleId}` });
                for (const er of erpById.values()) {
                    try {
                        await postgrest.patch(
                            `${erpPath}?id=eq.${encodeURIComponent(String(er.id))}`,
                            { is_cancelled: true },
                            { schema: 'public', prefer: 'return=minimal' },
                        );
                    } catch (e) {
                        console.warn('[beautyService] voidPaidBeautySales: ERP sales patch:', e);
                    }
                }
            } catch (e) {
                console.warn('[beautyService] voidPaidBeautySales: ERP sales fetch:', e);
            }
            await reverseCashForCancelledMainBeautySales([...byId.values()]);
            return;
        }
        const table = postgres.getMovementTableName('beauty_sales', 'beauty');
        const salesParams = [
            scope.appointmentIds,
            scope.notePatterns,
            scope.saleGroupIds,
            scope.ficheNos,
            scope.saleIds,
        ];
        try {
            await postgres.query(
                `UPDATE ${table}
                    SET payment_status = 'cancelled'
                  WHERE COALESCE(payment_status, 'paid') = 'paid'
                    AND (${BEAUTY_CANCEL_SALES_WHERE_SQL})`,
                salesParams,
            );
        } catch (e) {
            console.warn('[beautyService] voidPaidBeautySales: fiş kimliği, nota düşülüyor:', e);
            const needle = `%rex_appt:${aid}%`;
            await postgres.query(
                `UPDATE ${table}
                    SET payment_status = 'cancelled'
                  WHERE COALESCE(notes, '') LIKE $1
                    AND COALESCE(payment_status, 'paid') = 'paid'`,
                [needle],
            );
        }
        // Bağlı ERP satış fişi. Cari id ile seçilmez. Ana satış kasası aşağıda geri alınır.
        try {
            const erpSalesTable = postgres.getMovementTableName('sales');
            const firmNr = String(ERP_SETTINGS.firmNr ?? '001').trim();
            await postgres.query(
                `UPDATE ${erpSalesTable}
                   SET is_cancelled = true
                 WHERE firm_nr = $1::text
                   AND COALESCE(is_cancelled, false) = false
                   AND (
                     linked_appointment_id::text = ANY($2::text[])
                     OR (cardinality($3::text[]) > 0 AND COALESCE(notes, '') LIKE ANY($3::text[]))
                     OR (cardinality($4::text[]) > 0 AND fiche_no = ANY($4::text[]))
                     OR (cardinality($5::text[]) > 0 AND id::text = ANY($5::text[]))
                   )`,
                [firmNr, scope.appointmentIds, scope.notePatterns, scope.ficheNos, scope.saleIds],
            );
        } catch (e) {
            console.warn('[beautyService] voidPaidBeautySales: SQL ERP sales update:', e);
        }
        try {
            const { rows: cancelledRows } = await postgres.query<{
                invoice_number?: string | null;
                is_deposit?: boolean | null;
            }>(
                `SELECT invoice_number, is_deposit
                   FROM ${table}
                  WHERE LOWER(TRIM(COALESCE(payment_status, ''))) IN ('cancelled', 'canceled', 'void')
                    AND (
                      ${BEAUTY_CANCEL_SALES_WHERE_SQL}
                      OR COALESCE(notes, '') LIKE $6
                    )`,
                [...salesParams, `%rex_appt:${aid}%`],
            );
            await reverseCashForCancelledMainBeautySales(Array.isArray(cancelledRows) ? cancelledRows : []);
        } catch (e) {
            console.warn('[beautyService] voidPaidBeautySales: SQL kasa geri alma:', e);
        }
    },

    /**
     * Bug 28 follow-up — Randevu tamamlanınca rezervasyon avansını ana hizmet
     * satışına yansıt. Kullanıcı isteği: complete sonrası alınan rezervasyon
     * tutarı Toplam Harcama / Alınan Tutar'a eklenir ve `bReservationDeposit`
     * alanından çıkarılır.
     *
     * Mantık (90 yıllık muhasebeci gözüyle):
     *   1) Bu randevuya bağlı deposit satış(lar)ı bul (`linked_appointment_id = aptId`
     *      + `is_deposit = true` veya notes'ta `parent_sale:...`/`sale_group:...`).
     *   2) Aynı randevuya bağlı **ana hizmet satışı** bul (`linked_appointment_id
     *      = aptId`, `is_deposit = false`, total > 0). Eğer yoksa deposit satışı
     *      **ana satışa dönüştürülür** (is_deposit=false, deposit etiketleri
     *      notes'tan çıkarılır, total olduğu gibi kalır). Eğer varsa deposit
     *     tutarı ana satışın `total` ve `paid_amount` değerine eklenir, deposit
     *     satışı silinir (çift kayıt olmasın).
     *   3) Appointment → `deposit_amount=0`, `deposit_sale_id=NULL` (temiz).
     */
    async mergeReservationDepositIntoMainSaleForAppointment(appointmentId: string): Promise<void> {
        const aid = String(appointmentId ?? '').trim();
        if (!aid) return;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            // 1) Ana hizmet satışını bul (rex_appt:aid notes'ta olan, is_deposit=false).
            // Deposit satışında rex_appt YOK — onun yerine parent_sale:<mainId>
            // veya linked_appointment_id vardır. Bu yüzden depositleri doğrudan
            // rex_appt ile değil, **ana satışa bağlı** şekilde ararız.
            const mainRows = await postgrest.get<Array<{
                id: string;
                total?: number | string;
                paid_amount?: number | string;
                linked_appointment_id?: string | null;
                notes?: string;
            }>(`/rex_${fn}_${pn}_beauty_sales`,
                {
                    select: 'id,total,paid_amount,linked_appointment_id,notes',
                    or: `(linked_appointment_id.eq.${aid},notes.like.*rex_appt:${aid}*)`,
                    is_deposit: 'eq.false',
                    limit: 50,
                },
                { schema: 'beauty' }
            );
            const mainRow = Array.isArray(mainRows) && mainRows.length > 0 ? mainRows[0] : null;
            // 2) Deposit satışları: ya linked_appointment_id = aid, ya parent_sale:
            // <anaId> notes içerir.
            const deposits = await postgrest.get<Array<{
                id: string;
                total?: number | string;
                paid_amount?: number | string;
                notes?: string;
                linked_appointment_id?: string | null;
                is_deposit?: boolean | null;
            }>(`/rex_${fn}_${pn}_beauty_sales`,
                {
                    select: 'id,total,paid_amount,notes,linked_appointment_id,is_deposit',
                    or: `(linked_appointment_id.eq.${aid},notes.like.*parent_sale:*,notes.like.*sale_group:*,notes.like.*deposit:1*,is_deposit.eq.true)`,
                    limit: 200,
                },
                { schema: 'beauty' }
            );
            if (!Array.isArray(deposits) || deposits.length === 0) return;
            for (const dep of deposits) {
                if (!dep?.id) continue;
                const depNotes = String(dep.notes ?? '');
                const depHasAppointmentLink = dep.linked_appointment_id === aid;
                // Bu deposit satışın bu randevuya bağlı olup olmadığını kontrol et:
                // ya linked_appointment_id eşleşmeli, ya notes'ta ana satışın id'si
                // parent_sale/sale_group olarak geçmeli, ta da deposit:1 tag'i olmalı.
                let belongsToApt = depHasAppointmentLink;
                if (!belongsToApt && mainRow?.id && new RegExp(`(?:^|\\|)(?:parent_sale|sale_group):${String(mainRow.id).replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:\\||$|\\s)`, 'i').test(depNotes)) {
                    belongsToApt = true;
                }
                if (!belongsToApt) continue;
                const depTotal = Math.abs(Number(dep.total ?? 0));
                if (depTotal <= 0) {
                    await postgrest.delete(
                        `/rex_${fn}_${pn}_beauty_sales?id=eq.${encodeURIComponent(String(dep.id))}`,
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                    continue;
                }
                if (mainRow && mainRow.id) {
                    const curTotal = Math.abs(Number(mainRow.total ?? 0));
                    const curPaid = Math.abs(Number(mainRow.paid_amount ?? 0));
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_beauty_sales?id=eq.${encodeURIComponent(String(mainRow.id))}`,
                        {
                            total: curTotal + depTotal,
                            paid_amount: curPaid + depTotal,
                            updated_at: new Date().toISOString(),
                        },
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                    await postgrest.delete(
                        `/rex_${fn}_${pn}_beauty_sales?id=eq.${encodeURIComponent(String(dep.id))}`,
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                } else {
                    const cleanedNotes = depNotes
                        .replace(/\bparent_sale:[^\s|]+/g, '')
                        .replace(/\bsale_group:[^\s|]+/g, '')
                        .replace(/\bdeposit:1\b/g, '')
                        .replace(/\s{2,}/g, ' ')
                        .replace(/\|\s*\|/g, '|')
                        .trim();
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_beauty_sales?id=eq.${encodeURIComponent(String(dep.id))}`,
                        {
                            is_deposit: false,
                            notes: cleanedNotes,
                            updated_at: new Date().toISOString(),
                        },
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                }
            }
            // 3) Appointment'tan deposit alanlarını temizle
            try {
                await postgrest.patch(
                    `/rex_${fn}_${pn}_beauty_appointments?id=eq.${encodeURIComponent(aid)}`,
                    {
                        deposit_amount: 0,
                        deposit_sale_id: null,
                        updated_at: new Date().toISOString(),
                    },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } catch (e) {
                console.warn('[beautyService] deposit merge: appointment patch:', e);
            }
            return;
        }
        // Direct SQL fallback
        const salesT = postgres.getMovementTableName('beauty_sales', 'beauty');
        const aptT = postgres.getMovementTableName('beauty_appointments', 'beauty');
        try {
            // Ana hizmet satışı: linked_appointment_id = aid veya notes rex_appt:aid
            const { rows: mainRows } = await postgres.query(
                `SELECT id, total, paid_amount
                   FROM ${salesT}
                  WHERE (COALESCE(linked_appointment_id::text, '') = $1
                      OR COALESCE(notes, '') LIKE $2)
                    AND COALESCE(is_deposit, false) = false
                  ORDER BY created_at ASC
                  LIMIT 50`,
                [aid, `%rex_appt:${aid}%`]
            );
            const mainRow = Array.isArray(mainRows) && mainRows.length > 0 ? mainRows[0] as { id: string; total?: number | string; paid_amount?: number | string } : null;
            // Deposit satışları: linked_appointment_id = aid veya is_deposit=true
            // veya notes'ta parent_sale/sale_group tag'i var.
            const { rows: deposits } = await postgres.query(
                `SELECT id, total, paid_amount, notes, linked_appointment_id, is_deposit
                   FROM ${salesT}
                  WHERE (COALESCE(linked_appointment_id::text, '') = $1
                      OR COALESCE(is_deposit, false) = true
                      OR COALESCE(notes, '') ~* $2)
                  LIMIT 200`,
                [aid, 'parent_sale:|sale_group:|deposit:1']
            );
            if (!Array.isArray(deposits) || deposits.length === 0) return;
            for (const dep of deposits as Array<{ id: string; total?: number | string; paid_amount?: number | string; notes?: string; linked_appointment_id?: string | null; is_deposit?: boolean | null }>) {
                if (!dep?.id) continue;
                const depNotes = String(dep.notes ?? '');
                const depHasAppointmentLink = String(dep.linked_appointment_id ?? '') === aid;
                let belongsToApt = depHasAppointmentLink;
                if (!belongsToApt && mainRow?.id && new RegExp(`(?:^|\\|)(?:parent_sale|sale_group):${String(mainRow.id).replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:\\||$|\\s)`, 'i').test(depNotes)) {
                    belongsToApt = true;
                }
                if (!belongsToApt) continue;
                const depTotal = Math.abs(Number(dep.total ?? 0));
                if (depTotal <= 0) {
                    await postgres.query(`DELETE FROM ${salesT} WHERE id = $1`, [dep.id]);
                    continue;
                }
                if (mainRow?.id) {
                    const curTotal = Math.abs(Number(mainRow.total ?? 0));
                    const curPaid = Math.abs(Number(mainRow.paid_amount ?? 0));
                    await postgres.query(
                        `UPDATE ${salesT} SET total = $1, paid_amount = $2, updated_at = NOW() WHERE id = $3`,
                        [curTotal + depTotal, curPaid + depTotal, mainRow.id]
                    );
                    await postgres.query(`DELETE FROM ${salesT} WHERE id = $1`, [dep.id]);
                } else {
                    const cleanedNotes = depNotes
                        .replace(/\bparent_sale:[^\s|]+/g, '')
                        .replace(/\bsale_group:[^\s|]+/g, '')
                        .replace(/\bdeposit:1\b/g, '')
                        .replace(/\s{2,}/g, ' ')
                        .replace(/\|\s*\|/g, '|')
                        .trim();
                    await postgres.query(
                        `UPDATE ${salesT} SET is_deposit = false, notes = $1, updated_at = NOW() WHERE id = $2`,
                        [cleanedNotes, dep.id]
                    );
                }
            }
            try {
                await postgres.query(
                    `UPDATE ${aptT} SET deposit_amount = 0, deposit_sale_id = NULL, updated_at = NOW() WHERE id = $1`,
                    [aid]
                );
            } catch (e) {
                console.warn('[beautyService] deposit merge: appointment update:', e);
            }
        } catch (e) {
            console.warn('[beautyService] deposit merge: SQL', e);
        }
    },

    /**
     * Bug 28 follow-up (ERP) — Randevu tamamlanınca ERP `sales` tablosundaki
     * rezervasyon avansını (is_deposit=true, linked_appointment_id=aptId)
     * ana hizmet satışına yansıt. Böylece Yıllık/Dönem raporlarındaki
     * "Toplam Ciro" doğru hesaplanır (avans + kalan).
     *
     * Akış: ana satışı bul (`is_deposit=false`, linked_appointment_id=aptId),
     * deposit satırları bul (`is_deposit=true` veya notes parent_sale: veya
     * linked_appointment_id=aptId), deposit tutarını ana satışın net_amount +
     * paid_amount'a ekle, deposit satırı sil.
     */
    async mergeErpReservationDepositForAppointment(appointmentId: string): Promise<void> {
        const aid = String(appointmentId ?? '').trim();
        if (!aid) return;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            // Ana hizmet satışı (is_deposit=false, linked_appointment_id=aid)
            const mainRows = await postgrest.get<Array<{
                id: string;
                net_amount?: number | string;
                paid_amount?: number | string;
            }>>(
                `/rex_${fn}_${pn}_sales`,
                {
                    select: 'id,net_amount,paid_amount',
                    linked_appointment_id: `eq.${aid}`,
                    is_deposit: 'eq.false',
                    is_cancelled: 'eq.false',
                    limit: 50,
                },
                { schema: 'public' }
            );
            const mainRow = Array.isArray(mainRows) && mainRows.length > 0 ? mainRows[0] : null;
            // Deposit satırlar: is_deposit=true veya notes parent_sale/sale_group veya
            // linked_appointment_id=aid
            const deposits = await postgrest.get<Array<{
                id: string;
                net_amount?: number | string;
                paid_amount?: number | string;
                notes?: string;
                is_deposit?: boolean | null;
                linked_appointment_id?: string | null;
            }>>(
                `/rex_${fn}_${pn}_sales`,
                {
                    select: 'id,net_amount,paid_amount,notes,is_deposit,linked_appointment_id',
                    or: `(is_deposit.eq.true,linked_appointment_id.eq.${aid},notes.like.*parent_sale:*,notes.like.*sale_group:*,notes.like.*deposit:1*)`,
                    is_cancelled: 'eq.false',
                    limit: 200,
                },
                { schema: 'public' }
            );
            if (!Array.isArray(deposits) || deposits.length === 0) return;
            for (const dep of deposits) {
                if (!dep?.id) continue;
                const depNotes = String(dep.notes ?? '');
                const depLinkedApt = String(dep.linked_appointment_id ?? '') === aid;
                let belongsToApt = depLinkedApt || dep.is_deposit === true;
                if (!belongsToApt && mainRow?.id) {
                    const escaped = String(mainRow.id).replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
                    belongsToApt = new RegExp(`(?:^|\\|)(?:parent_sale|sale_group):${escaped}(?:\\||$|\\s)`, 'i').test(depNotes);
                }
                if (!belongsToApt) continue;
                const depTotal = Math.abs(Number(dep.net_amount ?? 0));
                if (mainRow?.id && depTotal > 0) {
                    const curNet = Math.abs(Number(mainRow.net_amount ?? 0));
                    const curPaid = Math.abs(Number(mainRow.paid_amount ?? 0));
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_sales?id=eq.${encodeURIComponent(String(mainRow.id))}`,
                        {
                            net_amount: curNet + depTotal,
                            paid_amount: curPaid + depTotal,
                            updated_at: new Date().toISOString(),
                        },
                        { schema: 'public', prefer: 'return=minimal' }
                    );
                    await postgrest.delete(
                        `/rex_${fn}_${pn}_sales?id=eq.${encodeURIComponent(String(dep.id))}`,
                        { schema: 'public', prefer: 'return=minimal' }
                    );
                } else if (!mainRow?.id) {
                    // Ana satış yok → deposit'i ana satışa dönüştür
                    const cleanedNotes = depNotes
                        .replace(/\bparent_sale:[^\s|]+/g, '')
                        .replace(/\bsale_group:[^\s|]+/g, '')
                        .replace(/\bdeposit:1\b/g, '')
                        .replace(/\s{2,}/g, ' ')
                        .trim();
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_sales?id=eq.${encodeURIComponent(String(dep.id))}`,
                        {
                            is_deposit: false,
                            linked_appointment_id: aid,
                            notes: cleanedNotes,
                            updated_at: new Date().toISOString(),
                        },
                        { schema: 'public', prefer: 'return=minimal' }
                    );
                } else {
                    await postgrest.delete(
                        `/rex_${fn}_${pn}_sales?id=eq.${encodeURIComponent(String(dep.id))}`,
                        { schema: 'public', prefer: 'return=minimal' }
                    );
                }
            }
            return;
        }
        // Direct SQL fallback
        try {
            const erpSalesT = postgres.getMovementTableName('sales');
            const firmNr = String(ERP_SETTINGS.firmNr ?? '001').trim().padStart(3, '0');
            // Ana satış
            const { rows: mainRows } = await postgres.query(
                `SELECT id, net_amount, paid_amount
                   FROM ${erpSalesT}
                  WHERE firm_nr = $1
                    AND COALESCE(linked_appointment_id::text, '') = $2
                    AND COALESCE(is_deposit, false) = false
                    AND COALESCE(is_cancelled, false) = false
                  ORDER BY created_at ASC
                  LIMIT 50`,
                [firmNr, aid]
            );
            const mainRow = Array.isArray(mainRows) && mainRows.length > 0 ? mainRows[0] as { id: string; net_amount?: number | string; paid_amount?: number | string } : null;
            // Deposit satırlar
            const { rows: deposits } = await postgres.query(
                `SELECT id, net_amount, paid_amount, notes, linked_appointment_id, is_deposit
                   FROM ${erpSalesT}
                  WHERE firm_nr = $1
                    AND (COALESCE(is_deposit, false) = true
                      OR COALESCE(linked_appointment_id::text, '') = $2
                      OR COALESCE(notes, '') ~* $3)
                    AND COALESCE(is_cancelled, false) = false
                  ORDER BY created_at ASC
                  LIMIT 200`,
                [firmNr, aid, 'parent_sale:|sale_group:|deposit:1']
            );
            if (!Array.isArray(deposits) || deposits.length === 0) return;
            for (const dep of deposits as Array<{ id: string; net_amount?: number | string; paid_amount?: number | string; notes?: string; linked_appointment_id?: string | null; is_deposit?: boolean | null }>) {
                if (!dep?.id) continue;
                const depNotes = String(dep.notes ?? '');
                const depLinkedApt = String(dep.linked_appointment_id ?? '') === aid;
                let belongsToApt = depLinkedApt || dep.is_deposit === true;
                if (!belongsToApt && mainRow?.id) {
                    const escaped = String(mainRow.id).replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
                    belongsToApt = new RegExp(`(?:^|\\|)(?:parent_sale|sale_group):${escaped}(?:\\||$|\\s)`, 'i').test(depNotes);
                }
                if (!belongsToApt) continue;
                const depTotal = Math.abs(Number(dep.net_amount ?? 0));
                if (mainRow?.id && depTotal > 0) {
                    const curNet = Math.abs(Number(mainRow.net_amount ?? 0));
                    const curPaid = Math.abs(Number(mainRow.paid_amount ?? 0));
                    await postgres.query(
                        `UPDATE ${erpSalesT} SET net_amount = $1, paid_amount = $2, updated_at = NOW() WHERE firm_nr = $3 AND id = $4`,
                        [curNet + depTotal, curPaid + depTotal, firmNr, mainRow.id]
                    );
                    await postgres.query(
                        `DELETE FROM ${erpSalesT} WHERE firm_nr = $1 AND id = $2`,
                        [firmNr, dep.id]
                    );
                } else if (!mainRow?.id) {
                    const cleanedNotes = depNotes
                        .replace(/\bparent_sale:[^\s|]+/g, '')
                        .replace(/\bsale_group:[^\s|]+/g, '')
                        .replace(/\bdeposit:1\b/g, '')
                        .replace(/\s{2,}/g, ' ')
                        .trim();
                    await postgres.query(
                        `UPDATE ${erpSalesT}
                            SET is_deposit = false,
                                linked_appointment_id = $1::uuid,
                                notes = $2,
                                updated_at = NOW()
                          WHERE firm_nr = $3 AND id = $4`,
                        [aid, cleanedNotes, firmNr, dep.id]
                    );
                } else {
                    await postgres.query(
                        `DELETE FROM ${erpSalesT} WHERE firm_nr = $1 AND id = $2`,
                        [firmNr, dep.id]
                    );
                }
            }
        } catch (e) {
            console.warn('[beautyService] ERP deposit merge SQL:', e);
        }
    },

    /**
     * Randevu iptali sırasında bağlı reservation / peşinat satış fiş(ler)i ve
     * ana satış fiş(ler)ini ciro dışı işaretler; appointment'tan deposit_* alanlarını
     * NULL'lar; bağlı ERP `sales` fişlerini `is_cancelled = true` yapar; cari
     * bakiyeden iptal edilen satışların `total` borç katkısını geri alır.
     *
     * **Akış (Plan N — peşinat avans olarak kalsın + 90 yıllık kıdemli muhasebeci gözüyle):**
     *   1) Rezervasyon sales fiş(ler)i (`linked_appointment_id = aptId`,
     *      `is_deposit = true` veya `parent_sale_id = NULL`) →
     *      `payment_status='cancelled'`, `remaining_amount=0`, `paid_amount` KORUNUR
     *      (peşinat avans olarak müşteri bakiyesinde kalsın). notes'a `[İPTAL]` prefix.
     *   2) Ana satış fişi varsa (`is_deposit = false`, `parent_sale_id != NULL`) →
     *      `payment_status='cancelled'`, `paid_amount=0`, `remaining_amount=0`.
     *   3) Bağlı ERP `sales` fişleri (notes içinde `rex_appt:<id>`) →
     *      `is_cancelled = true`. Dashboard (`erpReports.ts`) bunları `is_cancelled = false`
     *      filtresi ile gizler; peşinat avans müşteri bakiyesinde ayrı görünür.
     *   4) Appointment → `deposit_amount=0`, `deposit_sale_id=NULL`,
     *      `deposit_sale_fiche_no=NULL`, `deposit_date=NULL`,
     *      `deposit_provider=NULL`. (`status` zaten caller'da CANCELLED set edilecek.)
     *   5) Cari reversal: iptal edilen her satırın `total` tutarı borç katkısıdır;
     *      `customers.balance -= sum(total)` ile geri alınır. cash_lines CH_TAHSILAT
     *      (peşinat) dokunulmaz → ledger'da müşteri peşinat tutarı kadar alacak (avans)
     *      görünür. Önceki davranış (paid - total) hem borcu hem peşinatı siliyor,
     *      avansı sıfırlıyordu (orphan ledger). `customers.balance` ile cash_lines
     *      ledger toplamı eşleşir.
     *
     * Audit trail için soft-cancel tercih edildi (silme yok); negatif
     * `paid_amount` veya `total` YAZILMAZ — yalnızca DB balance'tan düşülür.
     */
    async cancelAppointmentWithRevert(appointmentId: string): Promise<{
        reservationSaleCancelled: boolean;
        mainSaleCancelled: boolean;
        appointmentReverted: boolean;
        depositAmountReverted: number;
        customerBalanceReversed: number;
        /** useSaleStore içinde işaretlenen iptal adayı receipt sayısı (Bug 12) */
        saleStoreTouched?: number;
    }> {
        const aid = String(appointmentId ?? '').trim();
        const result = {
            reservationSaleCancelled: false,
            mainSaleCancelled: false,
            appointmentReverted: false,
            depositAmountReverted: 0,
            customerBalanceReversed: 0,
            saleStoreTouched: 0,
        };
        if (!aid) return result;

        // İptal kimliği: randevu, satış grubu, fiş. Cari id süzgeç değildir.
        const cancelScope = await readBeautyCancelScope(aid);
        const cancelSalesParams = [
            cancelScope.appointmentIds.length ? cancelScope.appointmentIds : [aid],
            cancelScope.notePatterns,
            cancelScope.saleGroupIds,
            cancelScope.ficheNos,
            cancelScope.saleIds,
        ];

        // Önce appointment'ı oku — deposit tutarı + cari id (cari reversal için).
        let depositAmount = 0;
        let customerIdForReversal: string | null = null;
        try {
            const apt = await beautyService.getAppointmentById(aid);
            if (apt) {
                depositAmount = Math.max(0, Number(apt.deposit_amount ?? 0) || 0);
                if (apt.customer_id) customerIdForReversal = String(apt.customer_id);
            }
        } catch (e) {
            console.warn('[beautyService] cancelAppointmentWithRevert: apt read:', e);
        }

        const cancelTag = '[İPTAL]';

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
            const aptPath = `/rex_${fn}_${pn}_beauty_appointments`;

            // 1) Rezervasyon / peşinat fişleri — linked_appointment_id=aptId
            //    (is_deposit dahil) ve henüz iptal edilmemiş olanları getir.
            type SalesRow = {
                id: string;
                is_deposit?: boolean | null;
                parent_sale_id?: string | null;
                paid_amount?: number | string | null;
                total?: number | string | null;
                customer_id?: string | null;
                notes?: string | null;
                payment_status?: string | null;
                invoice_number?: string | null;
            };
            let linked: SalesRow[] = [];
            try {
                const byId = new Map<string, SalesRow>();
                const pullLinked = async (filter: Record<string, string>) => {
                    const part = await postgrest.get<SalesRow[]>(
                        salesPath,
                        {
                            select: 'id,is_deposit,parent_sale_id,paid_amount,total,customer_id,notes,payment_status,invoice_number',
                            ...filter,
                            limit: 50,
                        },
                        { schema: 'beauty' },
                    );
                    for (const row of Array.isArray(part) ? part : []) {
                        if (row?.id) byId.set(String(row.id), row);
                    }
                };
                await pullLinked({ linked_appointment_id: `eq.${aid}` });
                await pullLinked({ notes: `like.*rex_appt:${aid}*` });
                for (const group of cancelScope.saleGroupIds) {
                    await pullLinked({ sale_group_id: `eq.${group}` });
                }
                for (const fiche of cancelScope.ficheNos) {
                    await pullLinked({ invoice_number: `eq.${fiche}` });
                }
                for (const saleId of cancelScope.saleIds) {
                    await pullLinked({ id: `eq.${saleId}` });
                }
                linked = [...byId.values()];
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: linked fetch:', e);
            }

            // Rezervasyon = is_deposit=true veya parent_sale_id=NULL olan
            // (peşinat satışı). Ana satış = parent_sale_id dolu olan.
            const reservations = linked.filter((r) => {
                const st = String(r.payment_status || 'paid').toLowerCase();
                if (st === 'cancelled' || st === 'canceled' || st === 'void') return false;
                return r.is_deposit === true || r.parent_sale_id == null;
            });
            const mains = linked.filter((r) => {
                const st = String(r.payment_status || 'paid').toLowerCase();
                if (st === 'cancelled' || st === 'canceled' || st === 'void') return false;
                return r.is_deposit !== true && r.parent_sale_id != null;
            });

            for (const row of reservations) {
                if (!row?.id) continue;
                const prevNotes = String(row.notes ?? '');
                const tag = prevNotes.includes(cancelTag) ? prevNotes : `${cancelTag} ${prevNotes}`.trim();
                try {
                    // Plan N — peşinat avans olarak müşteri bakiyesinde kalsın.
                    // Rezervasyon satırının `paid_amount`'ı cash_lines CH_TAHSILAT'ı
                    // yansıtır; iade YAZILMAZ, satır sadece payment_status ile ciro dışı
                    // işaretlenir. Ana satışın aksine paid_amount/remaining_amount burada
                    // SIFIRLANMAZ — müşteri bakiyesi avans olarak görünmeye devam eder.
                    await postgrest.patch(
                        `${salesPath}?id=eq.${encodeURIComponent(String(row.id))}`,
                        {
                            payment_status: 'cancelled',
                            remaining_amount: 0,
                            notes: tag || null,
                            updated_at: new Date().toISOString(),
                        },
                        { schema: 'beauty', prefer: 'return=minimal' },
                    );
                    result.reservationSaleCancelled = true;
                } catch (e) {
                    console.warn('[beautyService] cancelAppointmentWithRevert: reservation patch:', e);
                }
            }
            for (const row of mains) {
                if (!row?.id) continue;
                const prevNotes = String(row.notes ?? '');
                const tag = prevNotes.includes(cancelTag) ? prevNotes : `${cancelTag} ${prevNotes}`.trim();
                try {
                    // Ana satış → cari borç kısmı sıfırlansın; peşinat bu satırdan değil
                    // rezervasyondan gelir, orada avans olarak korunur.
                    await postgrest.patch(
                        `${salesPath}?id=eq.${encodeURIComponent(String(row.id))}`,
                        {
                            payment_status: 'cancelled',
                            paid_amount: 0,
                            remaining_amount: 0,
                            notes: tag || null,
                            updated_at: new Date().toISOString(),
                        },
                        { schema: 'beauty', prefer: 'return=minimal' },
                    );
                    result.mainSaleCancelled = true;
                } catch (e) {
                    console.warn('[beautyService] cancelAppointmentWithRevert: main patch:', e);
                }
            }
            await reverseCashForCancelledMainBeautySales(mains);
            // Plan N — bağlı ERP `sales` fişlerini de ciro dışı işaretle. Dashboard
            // (`erpReports.ts`) `is_cancelled = false` filtresi ile bu fişleri gizler;
            // peşinat avans müşteri bakiyesinde ayrı görünür.
            try {
                    const erpById = new Map<string, { id: string }>();
                    const pullErp = async (filter: Record<string, string>) => {
                        const part = await postgrest.get<{ id: string }[]>(
                            `/rex_${fn}_${pn}_sales`,
                            {
                                select: 'id',
                                is_cancelled: 'eq.false',
                                ...filter,
                                limit: 50,
                            },
                            { schema: 'public' },
                        );
                        for (const row of Array.isArray(part) ? part : []) {
                            if (row?.id) erpById.set(String(row.id), row);
                        }
                    };
                    await pullErp({ notes: `like.*rex_appt:${aid}*` });
                    await pullErp({ linked_appointment_id: `eq.${aid}` });
                    for (const fiche of cancelScope.ficheNos) await pullErp({ fiche_no: `eq.${fiche}` });
                    for (const saleId of cancelScope.saleIds) await pullErp({ id: `eq.${saleId}` });
                    const erpSalesRows = [...erpById.values()];
                    for (const er of Array.isArray(erpSalesRows) ? erpSalesRows : []) {
                        if (!er?.id) continue;
                        try {
                            await postgrest.patch(
                                `/rex_${fn}_${pn}_sales?id=eq.${encodeURIComponent(String(er.id))}`,
                                { is_cancelled: true },
                                { schema: 'public', prefer: 'return=minimal' },
                            );
                        } catch (e) {
                            console.warn('[beautyService] cancelAppointmentWithRevert: ERP sales patch:', e);
                        }
                    }
                } catch (e) {
                    console.warn('[beautyService] cancelAppointmentWithRevert: ERP sales fetch:', e);
                }

            // 3) Aynı faturanın randevu satırlarında peşinat alanını sıfırla.
            //    Başka fatura ve başka cari satırı seçilmez. Peşinat kasası avans olarak kalır.
            try {
                const aptIds = new Set<string>([aid]);
                const pullApt = async (filter: Record<string, string>) => {
                    const part = await postgrest.get<Array<{ id?: string }>>(
                        aptPath,
                        { select: 'id', ...filter, limit: 50 },
                        { schema: 'beauty' },
                    );
                    for (const row of Array.isArray(part) ? part : []) {
                        const id = String(row?.id ?? '').trim();
                        if (id) aptIds.add(id);
                    }
                };
                for (const group of cancelScope.saleGroupIds) await pullApt({ sale_group_id: `eq.${group}` });
                for (const saleId of cancelScope.saleIds) await pullApt({ remainder_sale_id: `eq.${saleId}` });
                for (const fiche of cancelScope.ficheNos) await pullApt({ remainder_sale_fiche_no: `eq.${fiche}` });
                const depositClear = {
                    deposit_amount: 0,
                    deposit_sale_id: null,
                    deposit_sale_fiche_no: null,
                    deposit_date: null,
                    deposit_provider: null,
                    updated_at: new Date().toISOString(),
                };
                for (const id of aptIds) {
                    await postgrest.patch(
                        `${aptPath}?id=eq.${encodeURIComponent(id)}`,
                        depositClear,
                        { schema: 'beauty', prefer: 'return=minimal' },
                    );
                }
                result.appointmentReverted = true;
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: apt patch:', e);
            }

            // 4) Cari reversal — Plan N: peşinat avans olarak müşteri bakiyesinde
            //    kalsın. İptal edilen her satırın `total` tutarı borç katkısıdır;
            //    bunu DB balance'tan geri alıyoruz. cash_lines CH_TAHSILAT (peşinat)
            //    dokunulmaz → ledger'da müşteri 20.000 alacak (avans) görünür.
            //    Önceki davranış (paid - total) hem borcu hem peşinatı geri alıyor,
            //    avansı sıfırlıyordu (orphan ledger).
            try {
                let reversalDelta = 0;
                const saleCustomerIds = new Set<string>();
                const notCancelled = (st: string | null | undefined) => {
                    const s = String(st || 'paid').toLowerCase();
                    return s !== 'cancelled' && s !== 'canceled' && s !== 'void';
                };
                for (const r of linked) {
                    if (!r?.id) continue;
                    if (!notCancelled(r.payment_status)) continue;
                    const tot = Number(r.total ?? 0) || 0;
                    if (tot === 0) continue;
                    // İptalde yalnızca borç katkısını (total) geri al; peşinat (paid)
                    // cash_lines'ta kalır ve avans olarak görünür.
                    reversalDelta += -tot;
                    if (r.customer_id) saleCustomerIds.add(String(r.customer_id));
                }
                if (reversalDelta !== 0) {
                    // Öncelik appointment'tan okuduğumuz customer_id; boşsa sales'tan.
                    const custId =
                        customerIdForReversal ||
                        (saleCustomerIds.size === 1 ? [...saleCustomerIds][0] : null);
                    if (custId) {
                        try {
                            const { customerAPI } = await import('./api/customers');
                            const ok = await customerAPI.addBalance(custId, reversalDelta);
                            if (ok) {
                                result.customerBalanceReversed = reversalDelta;
                            } else {
                                console.warn('[beautyService] cancelAppointmentWithRevert: cari reversal başarısız');
                            }
                        } catch (e) {
                            console.warn('[beautyService] cancelAppointmentWithRevert: cari reversal exception:', e);
                        }
                    } else {
                        console.warn('[beautyService] cancelAppointmentWithRevert: cari reversal atlandı — customer_id bulunamadı');
                    }
                }
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: cari reversal outer:', e);
            }
        } else {
            // Doğrudan SQL yolu
            const salesTable = postgres.getMovementTableName('beauty_sales', 'beauty');
            const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');

            // 1) İptal EDİLMEDEN önce satır durumlarını oku — cari reversal
            //    için `total` ve `paid_amount` snapshot'ı gerekiyor.
            let preCancelSnapshot: Array<{
                customer_id?: string | null;
                total?: number | string | null;
                paid_amount?: number | string | null;
            }> = [];
            try {
                const { rows } = await postgres.query<{
                    customer_id: string | null;
                    total: number | string | null;
                    paid_amount: number | string | null;
                }>(
                    `SELECT customer_id, total, paid_amount
                       FROM ${salesTable}
                      WHERE (${BEAUTY_CANCEL_SALES_WHERE_SQL})
                        AND LOWER(TRIM(COALESCE(payment_status, 'paid'))) NOT IN ('cancelled', 'canceled', 'void')`,
                    cancelSalesParams,
                );
                preCancelSnapshot = Array.isArray(rows) ? rows : [];
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: SQL pre-snapshot:', e);
            }

            // 2) Rezervasyon ve ana satış fişlerini birlikte güncelle
            //    Not: payment_status iptal değilse güncelle; idempotent.
            //    Plan N: rezervasyon (`is_deposit = true` veya parent_sale_id NULL)
            //    satırında `paid_amount` korunur — peşinat avans olarak müşteri
            //    bakiyesinde kalsın. Ana satışta paid_amount/remaining_amount sıfırlanır.
            try {
                await postgres.query(
                    `UPDATE ${salesTable}
                       SET payment_status = 'cancelled',
                           remaining_amount = 0,
                           paid_amount = CASE
                                           WHEN COALESCE(is_deposit, false) = true THEN paid_amount
                                           ELSE 0
                                         END,
                           notes = CASE
                                     WHEN COALESCE(notes, '') LIKE '%[İPTAL]%' THEN notes
                                     ELSE '[' || 'İPTAL' || '] ' || COALESCE(notes, '')
                                   END,
                           updated_at = NOW()
                     WHERE (${BEAUTY_CANCEL_SALES_WHERE_SQL})
                       AND LOWER(TRIM(COALESCE(payment_status, 'paid'))) NOT IN ('cancelled', 'canceled', 'void')`,
                    cancelSalesParams,
                );
                // Sadece teşhis için; tag sayımı yerine en az 1 iptal fişi yazıldıysa
                // true işaretle. Detaylı sayım PostgREST'te olduğu gibi
                // // bu kanalda yapılmıyor (performans için tek sorgu yeterli).
                result.reservationSaleCancelled = true;
                result.mainSaleCancelled = true;
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: SQL sales update:', e);
            }

            // 2b) Plan N — bağlı ERP `sales` fişlerini de ciro dışı işaretle.
            //     `erpReports.ts` dashboard `is_cancelled = false` filtresi ile
            //     gizler; peşinat avans müşteri bakiyesinde ayrı görünür.
            try {
                const erpSalesTable = postgres.getMovementTableName('sales');
                await postgres.query(
                    `UPDATE ${erpSalesTable}
                       SET is_cancelled = true
                     WHERE firm_nr = $1::text
                       AND COALESCE(is_cancelled, false) = false
                       AND (
                         linked_appointment_id::text = ANY($2::text[])
                         OR (cardinality($3::text[]) > 0 AND COALESCE(notes, '') LIKE ANY($3::text[]))
                         OR (cardinality($4::text[]) > 0 AND fiche_no = ANY($4::text[]))
                         OR (cardinality($5::text[]) > 0 AND id::text = ANY($5::text[]))
                       )`,
                    [
                        String(ERP_SETTINGS.firmNr ?? '001').trim(),
                        cancelScope.appointmentIds.length ? cancelScope.appointmentIds : [aid],
                        cancelScope.notePatterns,
                        cancelScope.ficheNos,
                        cancelScope.saleIds,
                    ],
                );
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: SQL ERP sales update:', e);
            }

            try {
                const { rows: cancelledMains } = await postgres.query<{
                    invoice_number?: string | null;
                    is_deposit?: boolean | null;
                }>(
                    `SELECT invoice_number, is_deposit
                       FROM ${salesTable}
                      WHERE (${BEAUTY_CANCEL_SALES_WHERE_SQL})
                        AND LOWER(TRIM(COALESCE(payment_status, ''))) IN ('cancelled', 'canceled', 'void')
                        AND COALESCE(is_deposit, false) = false`,
                    cancelSalesParams,
                );
                await reverseCashForCancelledMainBeautySales(Array.isArray(cancelledMains) ? cancelledMains : []);
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: SQL kasa geri alma:', e);
            }

            // 3) Appointment deposit_* NULL
            try {
                await postgres.query(
                    `UPDATE ${aptTable}
                       SET deposit_amount = 0,
                           deposit_sale_id = NULL,
                           deposit_sale_fiche_no = NULL,
                           deposit_date = NULL,
                           deposit_provider = NULL,
                           updated_at = NOW()
                     WHERE ${BEAUTY_CANCEL_APPOINTMENT_WHERE_SQL}`,
                    [
                        cancelScope.appointmentIds.length ? cancelScope.appointmentIds : [aid],
                        cancelScope.saleGroupIds,
                        cancelScope.saleIds,
                        cancelScope.ficheNos,
                    ],
                );
                result.appointmentReverted = true;
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: SQL apt update:', e);
            }

            // 4) Cari reversal — Plan N: peşinat avans olarak müşteri bakiyesinde kalsın.
            //    İptal edilen her satırın `total` tutarı borç katkısıdır; bunu DB
            //    balance'tan geri alıyoruz. cash_lines CH_TAHSILAT (peşinat)
            //    dokunulmaz → ledger'da müşteri peşinat tutarı kadar alacak (avans).
            //    Önceki davranış (paid - total) hem borcu hem peşinatı geri alıyor,
            //    avansı sıfırlıyordu (orphan ledger).
            try {
                let reversalDelta = 0;
                const saleCustomerIds = new Set<string>();
                for (const row of preCancelSnapshot) {
                    const tot = Number(row.total ?? 0) || 0;
                    if (tot === 0) continue;
                    reversalDelta += -tot;
                    if (row.customer_id) saleCustomerIds.add(String(row.customer_id));
                }
                if (reversalDelta !== 0) {
                    const custId =
                        customerIdForReversal ||
                        (saleCustomerIds.size === 1 ? [...saleCustomerIds][0] : null);
                    if (custId) {
                        try {
                            const { customerAPI } = await import('./api/customers');
                            const ok = await customerAPI.addBalance(custId, reversalDelta);
                            if (ok) {
                                result.customerBalanceReversed = reversalDelta;
                            } else {
                                console.warn('[beautyService] cancelAppointmentWithRevert: SQL cari reversal başarısız');
                            }
                        } catch (e) {
                            console.warn('[beautyService] cancelAppointmentWithRevert: SQL cari reversal exception:', e);
                        }
                    } else {
                        console.warn('[beautyService] cancelAppointmentWithRevert: SQL cari reversal atlandı — customer_id bulunamadı');
                    }
                }
            } catch (e) {
                console.warn('[beautyService] cancelAppointmentWithRevert: SQL cari reversal outer:', e);
            }
        }

        // 5) POS useSaleStore senkronizasyonu — Bug 12.
        // İptal edilen beauty_sales fiş(ler)i POS'un bellekte tuttuğu `useSaleStore`
        // listesinde de "cancelled" olarak işaretlenir; aksi halde DashboardModule
        // (ve diğer modüller) iptal edilen satışı hâlâ aktif sayarak
        // "Bugünkü Satış / Haftalık / Bugünkü Kâr" KPI'larını yanlış hesaplar.
        // Eşleştirme: `notes` içinde `rex_appt:<appointmentId>` veya
        // `parent_sale:<uuid>` tag'i. idempotent.
        try {
            const saleStore = useSaleStore.getState();
            const current = Array.isArray(saleStore.sales) ? saleStore.sales : [];
            const cancelTag = '[İPTAL]';
            const apptNeedles = (cancelScope.notePatterns.length
                ? cancelScope.notePatterns
                : [`%rex_appt:${aid}%`]
            ).map((pattern) => pattern.replace(/%/g, ''));
            const saleIdSet = new Set(cancelScope.saleIds.map((value) => value.toLowerCase()));
            const groupSet = new Set(cancelScope.saleGroupIds.map((value) => value.toLowerCase()));
            const ficheSet = new Set(cancelScope.ficheNos.map((value) => value.toLocaleLowerCase('tr')));
            const touchedIds: string[] = [];
            for (const s of current) {
                if (!s) continue;
                const notes = String((s as any).notes ?? '');
                const saleId = String((s as any).id ?? '').trim().toLowerCase();
                const groupId = String((s as any).saleGroupId ?? (s as any).sale_group_id ?? '').trim().toLowerCase();
                const ficheNo = String(
                    (s as any).receiptNumber ?? (s as any).invoiceNumber ?? (s as any).invoice_number ?? (s as any).ficheNo ?? '',
                ).trim().toLocaleLowerCase('tr');
                const selected =
                    apptNeedles.some((needle) => needle && notes.includes(needle))
                    || (saleId !== '' && saleIdSet.has(saleId))
                    || (groupId !== '' && groupSet.has(groupId))
                    || (ficheNo !== '' && ficheSet.has(ficheNo));
                if (!selected) continue;
                const ps = String((s as any).paymentStatus || '').toLowerCase();
                const st = String((s as any).status || '').toLowerCase();
                if (ps === 'cancelled' || st === 'cancelled') continue;
                (s as any).paymentStatus = 'cancelled';
                (s as any).status = 'cancelled';
                if (!notes.includes(cancelTag)) {
                    (s as any).notes = `${cancelTag} ${notes}`.trim();
                }
                if (s.id) touchedIds.push(String(s.id));
            }
            if (touchedIds.length > 0) {
                // Zustand immutability için yeni referanslı dizi ata
                saleStore.setSales([...current]);
                result.saleStoreTouched = touchedIds.length;
            }
        } catch (e) {
            console.warn('[beautyService] cancelAppointmentWithRevert: useSaleStore senkronizasyonu başarısız:', e);
        }

        result.depositAmountReverted = depositAmount;
        return result;
    },

    /**
     * ERP fatura soft-delete sonrası bağlı beauty_sales iptali.
     * Bağlantı: notes içindeki `beauty_sale_id:<uuid>` ve/veya `invoice_number` = fiş no.
     * Sadakat puanı geri alınır (satışta floor(total/100) verilmişti).
     */
    async voidBeautySalesLinkedToErpInvoice(opts: {
        invoiceNo?: string | null;
        notes?: string | null;
    }): Promise<number> {
        const fiche = String(opts.invoiceNo ?? '').trim();
        const notesRaw = String(opts.notes ?? '');
        const idFromNotes = notesRaw.match(/beauty_sale_id:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)?.[1];
        if (!fiche && !idFromNotes) return 0;

        const activeStatusSql = `LOWER(TRIM(COALESCE(payment_status, 'paid'))) NOT IN ('cancelled', 'canceled', 'void')`;

        type VoidRow = {
            id: string;
            customer_id?: string | null;
            total?: number | string | null;
            invoice_number?: string | null;
            is_deposit?: boolean | null;
        };
        let toVoid: VoidRow[] = [];

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const path = `/rex_${fn}_${pn}_beauty_sales`;
            const byId = new Map<string, VoidRow>();
            const pushRows = (rows: VoidRow[] | null | undefined) => {
                for (const r of Array.isArray(rows) ? rows : []) {
                    if (r?.id) byId.set(String(r.id), r);
                }
            };
            if (idFromNotes) {
                try {
                    pushRows(
                        await postgrest.get<VoidRow[]>(
                            path,
                            { select: 'id,customer_id,total,payment_status,invoice_number,is_deposit', id: `eq.${idFromNotes}`, limit: 5 },
                            { schema: 'beauty' },
                        ),
                    );
                } catch (e) {
                    console.warn('[beautyService] voidBeautySales by id:', e);
                }
            }
            if (fiche) {
                try {
                    pushRows(
                        await postgrest.get<VoidRow[]>(
                            path,
                            {
                                select: 'id,customer_id,total,payment_status,invoice_number,is_deposit',
                                invoice_number: `eq.${fiche}`,
                                limit: 50,
                            },
                            { schema: 'beauty' },
                        ),
                    );
                } catch (e) {
                    console.warn('[beautyService] voidBeautySales by invoice_number:', e);
                }
            }
            toVoid = [...byId.values()].filter((r) => {
                const st = String((r as VoidRow & { payment_status?: string }).payment_status || 'paid').toLowerCase();
                return st !== 'cancelled' && st !== 'canceled' && st !== 'void';
            });
            for (const row of toVoid) {
                await postgrest.patch(
                    `${path}?id=eq.${encodeURIComponent(String(row.id))}`,
                    { payment_status: 'cancelled' },
                    { schema: 'beauty', prefer: 'return=minimal' },
                );
            }
        } else {
            const table = postgres.getMovementTableName('beauty_sales', 'beauty');
            const clauses: string[] = [];
            const params: unknown[] = [];
            if (idFromNotes) {
                params.push(idFromNotes);
                clauses.push(`id::text = $${params.length}::text`);
            }
            if (fiche) {
                params.push(fiche);
                clauses.push(`TRIM(COALESCE(invoice_number, '')) = $${params.length}`);
            }
            if (clauses.length === 0) return 0;
            const { rows } = await postgres.query<VoidRow>(
                `SELECT id, customer_id, total, invoice_number, is_deposit
                 FROM ${table}
                 WHERE (${clauses.join(' OR ')})
                   AND ${activeStatusSql}`,
                params,
            );
            toVoid = Array.isArray(rows) ? rows : [];
            if (toVoid.length > 0) {
                const ids = toVoid.map((r) => String(r.id));
                await postgres.query(
                    `UPDATE ${table}
                     SET payment_status = 'cancelled'
                     WHERE id::text = ANY($1::text[])`,
                    [ids],
                );
            }
        }

        await reverseCashForCancelledMainBeautySales(
            toVoid.map((row) => ({
                invoice_number: row.invoice_number || fiche,
                is_deposit: row.is_deposit,
            })),
        );

        for (const row of toVoid) {
            const cid = pgUuidOrNull(row.customer_id);
            const tot = Number(row.total ?? 0);
            if (!cid || !(tot > 0)) continue;
            const pts = Math.floor(tot / 100);
            try {
                if (pts > 0) await useCustomerStore.getState().updatePoints(cid, -pts);
            } catch (e) {
                console.warn('[beautyService] Puan geri alma başarısız:', e);
            }
            try {
                if (shouldUseTenantPostgrestApi()) {
                    const { postgrest } = await import('./api/postgrestClient');
                    const fn = erpFirmNrForRow();
                    const ctPath = `/rex_${fn}_customers`;
                    const cur = await postgrest.get<{ total_spent?: number }[]>(
                        ctPath,
                        { select: 'total_spent', id: `eq.${cid}`, limit: 1 },
                        { schema: 'public' },
                    );
                    const prev = Number(Array.isArray(cur) ? cur[0]?.total_spent : 0) || 0;
                    await postgrest.patch(
                        `${ctPath}?id=eq.${encodeURIComponent(cid)}`,
                        { total_spent: Math.max(0, prev - tot) },
                        { schema: 'public', prefer: 'return=minimal' },
                    );
                } else {
                    const ct = postgres.getCardTableName('customers');
                    await postgres.query(
                        `UPDATE ${ct}
                         SET total_spent = GREATEST(0, COALESCE(total_spent, 0)::numeric - $1::numeric)
                         WHERE id::text = $2::text`,
                        [String(tot), cid],
                    );
                }
            } catch (e) {
                console.warn('[beautyService] total_spent geri alma başarısız:', e);
            }
        }

        return toVoid.length;
    },

    /**
     * Müşteri geçmişi yüklenirken: ERP’de soft-delete edilmiş fişe bağlı
     * hâlâ `paid` kalan beauty_sales kayıtlarını iptal eder (orphan KPI/geçmiş onarımı).
     */
    async syncVoidOrphanBeautySalesAfterCancelledErp(customerIds: string[]): Promise<number> {
        const ids = filterUuidIds(customerIds);
        if (!ids.length) return 0;

        type OrphanRow = { id: string; customer_id?: string | null; total?: number | string | null; invoice_number?: string | null };
        let orphans: OrphanRow[] = [];

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const beautyPath = `/rex_${fn}_${pn}_beauty_sales`;
            const salesPath = `/rex_${fn}_${pn}_sales`;
            const beautyRows: OrphanRow[] = [];
            for (let i = 0; i < ids.length; i += BEAUTY_PGREST_CHUNK) {
                const chunk = ids.slice(i, i + BEAUTY_PGREST_CHUNK);
                try {
                    const part = await postgrest.get<(OrphanRow & { payment_status?: string })[]>(
                        beautyPath,
                        {
                            select: 'id,customer_id,total,invoice_number,payment_status',
                            customer_id: `in.(${chunk.join(',')})`,
                            limit: 400,
                        },
                        { schema: 'beauty' },
                    );
                    for (const r of Array.isArray(part) ? part : []) {
                        const st = String(r.payment_status || 'paid').toLowerCase();
                        if (st === 'cancelled' || st === 'canceled' || st === 'void') continue;
                        if (!String(r.invoice_number || '').trim()) continue;
                        beautyRows.push(r);
                    }
                } catch (e) {
                    console.warn('[beautyService] syncVoid orphan fetch:', e);
                }
            }
            for (const row of beautyRows) {
                const invNo = String(row.invoice_number || '').trim();
                try {
                    const erp = await postgrest.get<{ id: string; is_cancelled?: boolean; status?: string }[]>(
                        salesPath,
                        {
                            select: 'id,is_cancelled,status',
                            fiche_no: `eq.${invNo}`,
                            limit: 3,
                        },
                        { schema: 'public' },
                    );
                    const hit = (Array.isArray(erp) ? erp : []).find(
                        (s) =>
                            s.is_cancelled === true ||
                            ['iptal', 'silindi', 'cancelled', 'canceled', 'deleted'].includes(
                                String(s.status || '').toLowerCase().trim(),
                            ),
                    );
                    if (hit) orphans.push(row);
                } catch {
                    /* ERP satırı okunamazsa atla */
                }
            }
        } else {
            const beautyT = postgres.getMovementTableName('beauty_sales', 'beauty');
            const salesT = postgres.getMovementTableName('sales');
            const idParams = ids.map((_, i) => `$${i + 1}`).join(', ');
            try {
                const { rows } = await postgres.query<OrphanRow>(
                    `SELECT bs.id, bs.customer_id, bs.total, bs.invoice_number
                     FROM ${beautyT} bs
                     WHERE bs.customer_id::text IN (${idParams})
                       AND LOWER(TRIM(COALESCE(bs.payment_status, 'paid'))) NOT IN ('cancelled', 'canceled', 'void')
                       AND TRIM(COALESCE(bs.invoice_number, '')) <> ''
                       AND EXISTS (
                         SELECT 1 FROM ${salesT} s
                         WHERE TRIM(s.fiche_no::text) = TRIM(bs.invoice_number)
                           AND (
                             COALESCE(s.is_cancelled, false) = true
                             OR LOWER(TRIM(COALESCE(s.status, ''))) IN ('iptal', 'silindi', 'cancelled', 'canceled', 'deleted')
                           )
                       )`,
                    ids,
                );
                orphans = Array.isArray(rows) ? rows : [];
            } catch (e) {
                console.warn('[beautyService] syncVoid orphan SQL:', e);
                return 0;
            }
        }

        let voided = 0;
        for (const row of orphans) {
            const n = await beautyService.voidBeautySalesLinkedToErpInvoice({
                invoiceNo: row.invoice_number,
                notes: `GüzellikPOS|beauty_sale_id:${row.id}|`,
            });
            voided += n;
        }
        return voided;
    },

    /** Randevuya bağlı satış kalemlerinde personeli ve prim tutarını günceller (audit log yazar). */
    async reassignSaleItemsStaffForAppointment(opts: {
        appointmentId: string;
        itemId?: string;
        previousStaffId?: string | null;
        nextStaffId?: string | null;
        nextCommissionRate?: number;
        userId?: string | null;
    }): Promise<number> {
        const aid = String(opts.appointmentId ?? '').trim();
        if (!aid) return 0;
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const needle = `%rex_appt:${aid}%`;
        const nextRate = Math.max(0, Number(opts.nextCommissionRate ?? 0) || 0);
        const itemId = String(opts.itemId ?? '').trim();
        const prevStaffId = String(opts.previousStaffId ?? '').trim();

        const whereParts: string[] = [
            `si.sale_id = s.id`,
            `COALESCE(s.notes, '') LIKE $3`,
        ];
        const params: any[] = [
            pgUuidOrNull(opts.nextStaffId),
            nextRate,
            needle,
        ];

        if (itemId) {
            whereParts.push(`si.item_id = $4`);
            params.push(pgUuidOrNull(itemId));
        }
        if (prevStaffId) {
            whereParts.push(`si.staff_id = $${params.length + 1}`);
            params.push(pgUuidOrNull(prevStaffId));
        }

        const sql = `
            UPDATE ${it} si
               SET staff_id = $1,
                   commission_amount = CASE
                       WHEN $2 > 0 THEN ROUND((COALESCE(si.total, 0) * $2 / 100)::numeric, 2)::float
                       ELSE 0
                   END
              FROM ${st} s
             WHERE ${whereParts.join(' AND ')}
        `;
        const res = await postgres.query(sql, params);
        const affected = Number((res as any)?.rowCount ?? 0) || 0;

        await beautyService.appendAuditLog(
            'beauty_sale_items',
            'staff_reassign_from_appointment',
            aid,
            opts.userId ?? null,
            {
                appointment_id: aid,
                item_id: itemId || null,
                previous_staff_id: prevStaffId || null,
                next_staff_id: opts.nextStaffId ?? null,
                next_commission_rate: nextRate,
                rows_affected: affected,
            },
        );
        return affected;
    },

    /** Yalnızca video / tele alanları — diğer sütunlara dokunmaz */
    async patchAppointmentTele(id: string, teleMeetingUrl: string | null, apptType = 'tele'): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.patch(
                `/rex_${fn}_${pn}_beauty_appointments?id=eq.${encodeURIComponent(id)}`,
                {
                    tele_meeting_url: teleMeetingUrl,
                    type: apptType,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        await postgres.query(
            `UPDATE ${table} SET tele_meeting_url = $2, type = $3, updated_at = NOW() WHERE id = $1`,
            [id, teleMeetingUrl, apptType]
        );
    },

    async updateAppointmentStatus(id: string, status: string): Promise<void> {
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        // Önce randevunun paket bağlantısını ve mevcut durumunu oku — paket tüketimi
        // için `package_purchase_id` gerekli, "zaten completed" ise tekrar artırma
        // yapmamak için mevcut durum da gerekli.
        let packagePurchaseId: string | null = null;
        let prevStatus: string | null = null;
        try {
            const { rows } = await postgres.query(
                `SELECT package_purchase_id, status FROM ${table} WHERE id = $1`,
                [id]
            );
            const row = rows[0] as { package_purchase_id?: string | null; status?: string | null } | undefined;
            packagePurchaseId = row?.package_purchase_id ? String(row.package_purchase_id) : null;
            prevStatus = row?.status ? String(row.status) : null;
        } catch {
            /* şema yoksa paket tüketimi atlanır */
        }
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.patch(
                `/rex_${fn}_${pn}_beauty_appointments?id=eq.${encodeURIComponent(id)}`,
                { status, updated_at: new Date().toISOString() },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
        } else {
        await postgres.query(
            `UPDATE ${table} SET status=$1, updated_at=NOW() WHERE id=$2`,
            [status, id]
        );
        }
        if (status === 'completed') {
            try {
                await beautyService.applyConsumableDeductionForAppointment(id);
            } catch {
                /* stok/sarf yoksa sessizce geç */
            }
            // Bug 28 follow-up — Randevu tamamlanınca rezervasyon avansını ana
            // hizmet satışına yansıt. O appointment'a bağlı deposit satışları
            // bulunur; ana hizmet satışı varsa deposit tutarı ana satışın
            // total/paid_amount'ına eklenir ve deposit etiketleri (parent_sale:,
            // sale_group:, deposit:1) notes'tan çıkarılır. Ana hizmet satışı
            // yoksa deposit satışı ana satışa dönüştürülür.
            try {
                await beautyService.mergeReservationDepositIntoMainSaleForAppointment(id);
            } catch (e) {
                console.warn('[updateAppointmentStatus] deposit merge failed:', e);
            }
            try {
                await beautyService.mergeErpReservationDepositForAppointment(id);
            } catch (e) {
                console.warn('[updateAppointmentStatus] ERP deposit merge failed:', e);
            }
            // Paket seans tüketimi — D2 kök sebep düzeltmesi
            if (packagePurchaseId) {
                try {
                    await beautyService.consumeBeautyPackageSession({
                        packagePurchaseId,
                        appointmentId: id,
                        delta: 1,
                    });
                } catch (e) {
                    console.warn('[updateAppointmentStatus] package consume failed:', e);
                }
            }
            // 212: REZARVASYON HİZMETİ satırı — tamamlanan randevunun bağlı
            // satış fişine appointment.total_price tutarında statik satır.
            // Idempotent: aynı appointment için 1 kez yazılır (linked_appointment_id
            // + item_name='REZARVASYON HİZMETİ' kontrolü); cash_lines'a yeni
            // KASA_GIRIS eklenmez, sadece fiş başlığı + kalem güncellenir.
            try {
                await beautyService.appendReservationHizmetiLine(id);
            } catch (e) {
                console.warn('[updateAppointmentStatus] appendReservationHizmetiLine failed:', e);
            }
        }
        if (status === 'cancelled' || status === 'no_show') {
            // Paket seans geri alma — işletme politikası: no_show da geri alınır
            // (müşteri gelmediyse paket seansı tüketilmiş sayılmaz). Eğer işletme
            // "no_show da tüketilir" politikası uygulayacaksa burası no_show'u
            // atlayacak şekilde genişletilebilir.
            if (packagePurchaseId && status === 'cancelled') {
                try {
                    await beautyService.consumeBeautyPackageSession({
                        packagePurchaseId,
                        appointmentId: id,
                        delta: -1,
                    });
                } catch (e) {
                    console.warn('[updateAppointmentStatus] package refund failed:', e);
                }
            }
            if (status === 'cancelled') {
                const cancelIds = await markBeautyAppointmentsCancelledByIdentity(id);
                for (const cancelId of cancelIds.length ? cancelIds : [id]) {
                    await beautyService.voidPaidBeautySalesLinkedToAppointment(cancelId);
                }
                // İptal randevuya bağlı satış kalemlerinin komisyonunu da sıfırla; aksi halde
                // history_rows raporu iptal edilen randevunun komisyonunu gösterebilir.
                try {
                    const itemsT = postgres.getMovementTableName('beauty_sale_items', 'beauty');
                    const salesT = postgres.getMovementTableName('beauty_sales', 'beauty');
                    const commissionScope = await readBeautyCancelScope(id);
                    await postgres.query(
                        `UPDATE ${itemsT} si
                           SET commission_amount = 0
                          FROM ${salesT} s
                         WHERE si.sale_id = s.id
                           AND (${BEAUTY_CANCEL_SALES_WHERE_SQL})`,
                        [
                            commissionScope.appointmentIds.length ? commissionScope.appointmentIds : [id],
                            commissionScope.notePatterns,
                            commissionScope.saleGroupIds,
                            commissionScope.ficheNos,
                            commissionScope.saleIds,
                        ],
                    );
                } catch (e) {
                    console.warn('[updateAppointmentStatus] commission zero-out failed:', e);
                }
            }
        }
    },

    async getAppointmentById(id: string): Promise<BeautyAppointment | null> {
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const prodTbl = postgres.getCardTableName('products');
        const { rows } = await postgres.query(`
            SELECT
                a.id,
                a.client_id AS customer_id,
                a.service_id,
                a.specialist_id AS staff_id,
                a.device_id,
                a.body_region_id,
                a.appointment_date AS date,
                a.appointment_time AS time,
                a.appointment_time,
                a.duration,
                a.status,
                a.type,
                a.notes,
                a.total_price,
                a.commission_amount,
                a.is_package_session,
                a.package_purchase_id,
                a.session_series_id,
                a.reminder_sent,
                a.branch_id,
                a.room_id,
                a.tele_meeting_url,
                a.booking_channel,
                a.corporate_account_id,
                a.reminder_sent_at,
                a.last_notification_channel,
                a.confirmation_call_at,
                a.pre_visit_activity_at,
                a.treatment_degree,
                a.treatment_shots,
                a.clinical_data,
                a.deposit_amount,
                a.deposit_date,
                a.deposit_provider,
                a.deposit_sale_id,
                a.deposit_sale_fiche_no,
                a.sale_group_id,
                a.remainder_paid_amount,
                COALESCE(
                    s.name,
                    rs.name,
                    pr.name
                ) AS service_name,
                COALESCE(sp.name, u.full_name, u.username) AS specialist_name,
                c.name AS customer_name,
                COALESCE(NULLIF(TRIM(c.phone::text), ''), NULLIF(TRIM(c.phone2::text), '')) AS customer_phone
            FROM ${table} a
            LEFT JOIN ${postgres.getCardTableName('beauty_services', 'beauty')} s ON a.service_id = s.id
            LEFT JOIN ${postgres.getCardTableName('services')} rs ON a.service_id = rs.id AND rs.firm_nr = $2
            LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = $2
            LEFT JOIN ${postgres.getCardTableName('beauty_specialists', 'beauty')} sp ON a.specialist_id = sp.id
            LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = $2
            LEFT JOIN ${postgres.getCardTableName('customers')} c ON a.client_id = c.id
            WHERE a.id = $1
        `, [id, erpFirmNrForRow()]);
        const row = rows[0] as (Record<string, unknown> & { clinical_data?: unknown }) | undefined;
        if (!row) return null;
        return normalizeAppointmentRow(row);
    },

    /**
     * Verilen müşteri ID'leri için randevu sayılarını tek sorguda döner.
     * Trading müşteri listesi gibi genel ekranlarda kullanılır; her müşteri için
     * ayrı ayrı sorgu atmak yerine toplu GROUP BY yapılır.
     *
     * `beauty_appointments` tablosunda firm_nr yoktur — firma zaten tablo
     * adına gömülü (`rex_{firmNr}_{periodNr}_beauty_appointments`), bu yüzden
     * firm filtresine gerek yoktur; tablo adı yeterince firm-specific'tir.
     */
    async countAppointmentsByCustomerIds(
        customerIds: string[],
    ): Promise<Record<string, number>> {
        const out: Record<string, number> = {};
        const ids = Array.from(new Set(customerIds.filter(Boolean).map(String)));
        if (ids.length === 0) return out;
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');

        const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
        try {
            const { rows } = await postgres.query<{ client_id: string; cnt: string | number }>(
                `SELECT a.client_id::text AS client_id, COUNT(*)::int AS cnt
                 FROM ${apt} a
                 WHERE a.client_id IN (${ph})
                 GROUP BY a.client_id`,
                ids,
            );
            for (const r of rows) {
                const cid = String(r.client_id ?? '').trim();
                if (!cid) continue;
                out[cid] = Number(r.cnt) || 0;
            }
        } catch (e) {
            logger.warn('beautyService', 'countAppointmentsByCustomerIds failed', e);
        }
        return out;
    },

    async getAppointmentsByCustomer(
        customerId: string,
        opts?: BeautyCustomerProfileQueryOpts | null,
    ): Promise<BeautyAppointment[]> {
        const ids = await beautyService.resolveLinkedCustomerIdsForProfile(customerId, opts);
        let parts = filterUuidIds(ids);
        if (!parts.length) {
            parts = filterUuidIds([String(customerId ?? '')]);
        }
        if (!parts.length) return [];
        const profileName = String(opts?.name ?? '').trim();
        const nameForCorp = profileName.length >= 8 ? profileName : null;
        let rows = await fetchBeautyAppointmentsForIds(parts, nameForCorp);
        if (!rows.length && nameForCorp) {
            const extra = await fetchCustomerIdsByExactFirmName(nameForCorp);
            const merged = filterUuidIds([...parts, ...extra]);
            if (merged.length > parts.length) {
                rows = await fetchBeautyAppointmentsForIds(merged, nameForCorp);
            }
        }
        return rows;
    },

    // =========================================================================
    // DEVICES  (firm card table: rex_{firm}_beauty_devices)
    // =========================================================================
    async getDevices(): Promise<BeautyDevice[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const fn = erpFirmNrForRow();
                const rows = await postgrestGetWithSelectFallback<BeautyDevice[]>(
                    `/rex_${fn}_beauty_devices`,
                    {
                        is_active: 'eq.true',
                        order: 'name.asc',
                        limit: 2000,
                    },
                    'beauty',
                    BEAUTY_DEVICES_CATALOG_SELECT,
                );
                return Array.isArray(rows) ? rows : [];
            } catch (e) {
                console.warn('[beautyService] getDevices PostgREST:', e);
            }
        }
        const t = postgres.getCardTableName('beauty_devices', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} WHERE is_active = true ORDER BY name`
        );
        return rows;
    },

    async createDevice(data: Partial<BeautyDevice>): Promise<string> {
        const t = postgres.getCardTableName('beauty_devices', 'beauty');
        const fn = erpFirmNrForRow();
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            await postgrest.post(
                `/rex_${fn}_beauty_devices`,
                {
                    id,
                    name: data.name,
                    device_type: data.device_type ?? 'laser',
                    serial_number: data.serial_number ?? null,
                    manufacturer: data.manufacturer ?? null,
                    model: data.model ?? null,
                    total_shots: data.total_shots ?? 0,
                    max_shots: data.max_shots ?? 500000,
                    maintenance_due: data.maintenance_due ?? null,
                    last_maintenance: data.last_maintenance ?? null,
                    purchase_date: data.purchase_date ?? null,
                    warranty_expiry: data.warranty_expiry ?? null,
                    status: data.status ?? 'active',
                    notes: data.notes ?? null,
                    is_active: true,
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        await postgres.query(
            `INSERT INTO ${t}
                (id, name, device_type, serial_number, manufacturer, model,
                 total_shots, max_shots, maintenance_due, last_maintenance,
                 purchase_date, warranty_expiry, status, notes, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,NOW(),NOW())`,
            [id, data.name, data.device_type ?? 'laser', data.serial_number ?? null,
             data.manufacturer ?? null, data.model ?? null,
             data.total_shots ?? 0, data.max_shots ?? 500000,
             data.maintenance_due ?? null, data.last_maintenance ?? null,
             data.purchase_date ?? null, data.warranty_expiry ?? null,
             data.status ?? 'active', data.notes ?? null]
        );
        return id;
    },

    async updateDevice(id: string, data: Partial<BeautyDevice>): Promise<void> {
        const t = postgres.getCardTableName('beauty_devices', 'beauty');
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_devices?id=eq.${encodeURIComponent(id)}`,
                {
                    name: data.name,
                    device_type: data.device_type ?? 'laser',
                    serial_number: data.serial_number ?? null,
                    manufacturer: data.manufacturer ?? null,
                    model: data.model ?? null,
                    max_shots: data.max_shots ?? 500000,
                    maintenance_due: data.maintenance_due ?? null,
                    last_maintenance: data.last_maintenance ?? null,
                    warranty_expiry: data.warranty_expiry ?? null,
                    status: data.status ?? 'active',
                    notes: data.notes ?? null,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        await postgres.query(
            `UPDATE ${t}
             SET name=$2, device_type=$3, serial_number=$4, manufacturer=$5, model=$6,
                 max_shots=$7, maintenance_due=$8, last_maintenance=$9,
                 warranty_expiry=$10, status=$11, notes=$12, updated_at=NOW()
             WHERE id=$1`,
            [id, data.name, data.device_type ?? 'laser', data.serial_number ?? null,
             data.manufacturer ?? null, data.model ?? null,
             data.max_shots ?? 500000, data.maintenance_due ?? null,
             data.last_maintenance ?? null, data.warranty_expiry ?? null,
             data.status ?? 'active', data.notes ?? null]
        );
    },

    async recordDeviceUsage(usage: {
        device_id: string;
        appointment_id: string;
        customer_id?: string;
        specialist_id?: string;
        body_region_id?: string;
        shots_used: number;
        expected_shots?: number;
    }): Promise<void> {
        const isExcessive = usage.expected_shots
            ? usage.shots_used > usage.expected_shots * 1.2
            : false;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_device_usage`,
                [
                    {
                        device_id: usage.device_id,
                        appointment_id: usage.appointment_id,
                        customer_id: pgUuidOrNull(usage.customer_id),
                        specialist_id: pgUuidOrNull(usage.specialist_id),
                        body_region_id: pgUuidOrNull(usage.body_region_id),
                        shots_used: usage.shots_used,
                        expected_shots: usage.expected_shots ?? 0,
                        is_excessive: isExcessive,
                        usage_date: new Date().toISOString().slice(0, 10),
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            const deviceRows = await postgrest.get<{ id: string; total_shots?: number }[]>(
                `/rex_${fn}_beauty_devices`,
                { select: 'id,total_shots', id: `eq.${usage.device_id}`, limit: 1 },
                { schema: 'beauty' }
            );
            const device = deviceRows[0];
            if (device?.id) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_devices?id=eq.${encodeURIComponent(device.id)}`,
                    {
                        total_shots: Math.max(0, Number(device.total_shots ?? 0) + Number(usage.shots_used ?? 0)),
                        updated_at: new Date().toISOString(),
                    },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            if (isExcessive) {
                await postgrest.post(
                    `/rex_${fn}_${pn}_beauty_device_alerts`,
                    [
                        {
                            device_id: usage.device_id,
                            alert_type: 'excessive_shots',
                            message: `Bölge için beklenen atım sayısı aşıldı: ${usage.shots_used} atım kullanıldı`,
                            severity: 'warning',
                        },
                    ],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return;
        }
        const usageTable = postgres.getMovementTableName('beauty_device_usage', 'beauty');

        await postgres.query(`
            INSERT INTO ${usageTable}
                (device_id, appointment_id, customer_id, specialist_id, body_region_id,
                 shots_used, expected_shots, is_excessive, usage_date)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE)
        `, [usage.device_id, usage.appointment_id,
            usage.customer_id ?? null, usage.specialist_id ?? null,
            usage.body_region_id ?? null,
            usage.shots_used, usage.expected_shots ?? 0, isExcessive]);

        const devT = postgres.getCardTableName('beauty_devices', 'beauty');
        await postgres.query(
            `UPDATE ${devT} SET total_shots = total_shots + $1, updated_at=NOW() WHERE id=$2`,
            [usage.shots_used, usage.device_id]
        );

        if (isExcessive) {
            const alertTable = postgres.getMovementTableName('beauty_device_alerts', 'beauty');
            await postgres.query(`
                INSERT INTO ${alertTable} (device_id, alert_type, message, severity)
                VALUES ($1,'excessive_shots',$2,'warning')
            `, [usage.device_id,
                `Bölge için beklenen atım sayısı aşıldı: ${usage.shots_used} atım kullanıldı`]);
        }
    },

    // =========================================================================
    // BODY REGIONS  (shared static table: beauty.body_regions)
    // =========================================================================
    async getBodyRegions(): Promise<BeautyBodyRegion[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const rows = await postgrest.get<BeautyBodyRegion[]>(
                    '/body_regions',
                    { select: '*', order: 'sort_order.asc', limit: 500 },
                    { schema: 'beauty' }
                );
                return Array.isArray(rows) ? rows : [];
            } catch (e) {
                console.warn('[beautyService] getBodyRegions PostgREST:', e);
            }
        }
        const { rows } = await postgres.query(
            'SELECT * FROM beauty.body_regions ORDER BY sort_order'
        );
        return rows;
    },

    // =========================================================================
    // PACKAGES  (firm card table: rex_{firm}_beauty_packages)
    // =========================================================================
    async getPackages(): Promise<BeautyPackage[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const fn = erpFirmNrForRow();
                const rows = await postgrestGetWithSelectFallback<BeautyPackage[]>(
                    `/rex_${fn}_beauty_packages`,
                    { order: 'name.asc', limit: 2000 },
                    'beauty',
                    BEAUTY_PACKAGES_CATALOG_SELECT,
                );
                const list = Array.isArray(rows) ? rows : [];
                return list.filter((p) => p.is_active !== false);
            } catch (e) {
                console.warn('[beautyService] getPackages PostgREST:', e);
            }
        }
        const { rows } = await postgres.query(
            'SELECT * FROM beauty_packages WHERE is_active = true ORDER BY name'
        );
        return rows;
    },

    async createPackage(data: Partial<BeautyPackage>): Promise<string> {
        const fn = erpFirmNrForRow();
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            await postgrest.post(
                `/rex_${fn}_beauty_packages`,
                {
                    id,
                    name: data.name,
                    description: data.description ?? null,
                    service_id: data.service_id ?? null,
                    total_sessions: data.total_sessions ?? 1,
                    price: data.price ?? 0,
                    cost_price: data.cost_price ?? 0,
                    discount_pct: data.discount_pct ?? 0,
                    validity_days: data.validity_days ?? 365,
                    color: data.color ?? '#6366f1',
                    is_active: true,
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        await postgres.query(
            `INSERT INTO beauty_packages
                (id, name, description, service_id, total_sessions, price, cost_price,
                 discount_pct, validity_days, color, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,NOW(),NOW())`,
            [id, data.name, data.description ?? null, data.service_id ?? null,
             data.total_sessions ?? 1, data.price ?? 0, data.cost_price ?? 0,
             data.discount_pct ?? 0, data.validity_days ?? 365, data.color ?? '#6366f1']
        );
        return id;
    },

    async updatePackage(id: string, data: Partial<BeautyPackage>): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_packages?id=eq.${encodeURIComponent(id)}`,
                {
                    name: data.name,
                    description: data.description ?? null,
                    service_id: data.service_id ?? null,
                    total_sessions: data.total_sessions ?? 1,
                    price: data.price ?? 0,
                    discount_pct: data.discount_pct ?? 0,
                    validity_days: data.validity_days ?? 365,
                    color: data.color ?? '#6366f1',
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        await postgres.query(
            `UPDATE beauty_packages
             SET name=$2, description=$3, service_id=$4, total_sessions=$5, price=$6,
                 discount_pct=$7, validity_days=$8, color=$9, updated_at=NOW()
             WHERE id=$1`,
            [id, data.name, data.description ?? null, data.service_id ?? null,
             data.total_sessions ?? 1, data.price ?? 0,
             data.discount_pct ?? 0, data.validity_days ?? 365, data.color ?? '#6366f1']
        );
    },

    async deletePackage(id: string, opts?: { signal?: AbortSignal }): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_packages?id=eq.${encodeURIComponent(id)}`,
                { is_active: false, updated_at: new Date().toISOString() },
                { schema: 'beauty', prefer: 'return=minimal', signal: opts?.signal }
            );
            return;
        }
        await postgres.query(
            'UPDATE beauty_packages SET is_active=false, updated_at=NOW() WHERE id=$1', [id],
            { signal: opts?.signal }
        );
    },

    async purchasePackage(purchase: Partial<BeautyPackagePurchase>): Promise<string> {
        const id = uuidv4();
        const expiry = purchase.expiry_date ??
            new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_package_purchases`,
                [
                    {
                        id,
                        customer_id: pgUuidOrNull(purchase.customer_id),
                        package_id: pgUuidOrNull(purchase.package_id),
                        total_sessions: purchase.total_sessions ?? 1,
                        used_sessions: 0,
                        remaining_sessions: purchase.total_sessions ?? 1,
                        sale_price: purchase.sale_price ?? 0,
                        purchase_date: new Date().toISOString().slice(0, 10),
                        expiry_date: expiry,
                        status: 'active',
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        const saleTable = postgres.getMovementTableName('beauty_package_purchases', 'beauty');
        await postgres.query(`
            INSERT INTO ${saleTable}
                (id, customer_id, package_id, total_sessions, used_sessions, remaining_sessions,
                 sale_price, purchase_date, expiry_date, status)
            VALUES ($1,$2,$3,$4,0,$4,$5,CURRENT_DATE,$6,'active')
        `, [id, purchase.customer_id, purchase.package_id,
            purchase.total_sessions ?? 1, purchase.sale_price ?? 0, expiry]);
        return id;
    },

    async getCustomerPackages(
        customerId: string,
        opts?: BeautyCustomerProfileQueryOpts | null,
    ): Promise<BeautyPackagePurchase[]> {
        const ids = await beautyService.resolveLinkedCustomerIdsForProfile(customerId, opts);
        let parts = filterUuidIds(ids);
        if (!parts.length) {
            parts = filterUuidIds([String(customerId ?? '')]);
        }
        if (!parts.length) return [];
        const t = postgres.getMovementTableName('beauty_package_purchases', 'beauty');
        const pt = postgres.getCardTableName('beauty_packages', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const loadPkgs = async (p: string[]) => {
            if (!p.length) return [];
            const inList = p.map((_, i) => `$${i + 1}`).join(', ');
            const { rows } = await postgres.query(
                `
                SELECT pp.*, p.name AS package_name, c.name AS customer_name
                FROM ${t} pp
                LEFT JOIN ${pt} p ON pp.package_id = p.id
                LEFT JOIN ${ct} c ON pp.customer_id = c.id
                WHERE pp.customer_id IN (${inList})
                ORDER BY pp.purchase_date DESC
            `,
                p,
            );
            return rows;
        };
        let rows = await loadPkgs(parts);
        if (!rows.length && opts?.name && String(opts.name).trim().length >= 8) {
            const extra = await fetchCustomerIdsByExactFirmName(String(opts.name).trim());
            const merged = filterUuidIds([...parts, ...extra]);
            if (merged.length > parts.length) {
                rows = await loadPkgs(merged);
            }
        }
        return rows;
    },

    /**
     * Paket veya «normal hizmet» ile her ayın aynı günü N seans planı.
     * Paket: satış + paket seansı; hizmet: paket satışı yok, `default_sessions` / `session_count` ile.
     */
    async createMonthlySessionSeries(input: {
        customer_id: string;
        first_session_date: string;
        appointment_time: string;
        specialist_id?: string;
        service_id?: string;
        branch_id?: string;
        room_id?: string;
        device_id?: string;
        package_id?: string;
        existing_package_purchase_id?: string;
        /** Hizmet planında paket seans sayısı yerine (hizmet kartı default’u da kullanılabilir) */
        session_count?: number;
    }): Promise<{ series_id: string; purchase_id: string | null; appointment_ids: string[] }> {
        const firstY = pgDateOrNull(input.first_session_date);
        if (!firstY) throw new Error('Geçerli ilk seans tarihi girin');
        const timeNorm = normalizeAppointmentTimeForPg(input.appointment_time) || '09:00:00';
        const timeUi = timeNorm.slice(0, 5);

        if (input.package_id) {
            const pkgT = postgres.getCardTableName('beauty_packages', 'beauty');
            const { rows: prow } = await postgres.query(
                `SELECT * FROM ${pkgT} WHERE id = $1 AND COALESCE(is_active, true) = true`,
                [input.package_id]
            );
            const pkg = prow[0] as Record<string, unknown> | undefined;
            if (!pkg) throw new Error('Paket bulunamadı');
            const totalSessions = Math.max(1, Math.round(Number(pkg.total_sessions ?? 1)));
            const dates = computeMonthlySameDayDates(firstY, totalSessions);
            if (dates.length !== totalSessions) throw new Error('Seans tarihleri üretilemedi');

            const saleTable = postgres.getMovementTableName('beauty_package_purchases', 'beauty');
            let purchaseId: string;
            let salePrice = Number(pkg.price ?? 0);
            const validityDays = Math.max(1, Math.round(Number(pkg.validity_days ?? 365)));
            const expiryDate = addDaysYmd(firstY, validityDays);

            if (input.existing_package_purchase_id) {
                const { rows: ppr } = await postgres.query(
                    `SELECT * FROM ${saleTable} WHERE id = $1`,
                    [input.existing_package_purchase_id]
                );
                const pp = ppr[0] as Record<string, unknown> | undefined;
                if (!pp) throw new Error('Paket satış kaydı bulunamadı');
                if (String(pp.customer_id) !== String(input.customer_id)) throw new Error('Satış müşteriye ait değil');
                if (String(pp.package_id) !== String(input.package_id)) throw new Error('Satış farklı pakete ait');
                const rem = Math.max(0, Math.round(Number(pp.remaining_sessions ?? 0)));
                if (rem < totalSessions) {
                    throw new Error(`Pakette yeterli kalan seans yok (kalan: ${rem}, gerekli: ${totalSessions})`);
                }
                purchaseId = input.existing_package_purchase_id;
                salePrice = Number(pp.sale_price ?? salePrice);
            } else {
                purchaseId = await beautyService.purchasePackage({
                    customer_id: input.customer_id,
                    package_id: input.package_id,
                    total_sessions: totalSessions,
                    sale_price: salePrice,
                    expiry_date: expiryDate,
                });
            }

            const seriesId = uuidv4();
            const svcId = pgUuidOrNull(input.service_id ?? pkg.service_id);
            let duration = 30;
            if (svcId) {
                const svt = postgres.getCardTableName('beauty_services', 'beauty');
                const { rows: sr } = await postgres.query(
                    `SELECT duration_min FROM ${svt} WHERE id = $1`,
                    [svcId]
                );
                if (sr[0]?.duration_min != null) {
                    duration = Math.max(1, Math.round(Number((sr[0] as { duration_min?: unknown }).duration_min)));
                }
            }
            const priceEach = totalSessions > 0 ? Math.round((salePrice / totalSessions) * 100) / 100 : 0;
            const appointmentIds: string[] = [];

            for (let i = 0; i < dates.length; i++) {
                const aid = await beautyService.createAppointment({
                    customer_id: input.customer_id,
                    service_id: svcId ?? undefined,
                    specialist_id: input.specialist_id,
                    date: dates[i],
                    time: timeUi,
                    duration,
                    total_price: priceEach,
                    status: AppointmentStatus.SCHEDULED,
                    type: 'monthly_series',
                    is_package_session: true,
                    package_purchase_id: purchaseId,
                    session_series_id: seriesId,
                    branch_id: input.branch_id,
                    room_id: input.room_id,
                    device_id: input.device_id,
                    notes: `Aylık paket seansı ${i + 1}/${totalSessions} — Saat, seanstan 1 gün önce kesinleşir`,
                });
                appointmentIds.push(aid);
            }

            return { series_id: seriesId, purchase_id: purchaseId, appointment_ids: appointmentIds };
        }

        if (input.service_id) {
            const resolved = await resolveServiceForMonthlySeries(input.service_id);
            if (!resolved) throw new Error('Hizmet bulunamadı');
            const totalSessions = Math.max(1, Math.round(
                input.session_count ?? resolved.default_sessions ?? 1
            ));
            const dates = computeMonthlySameDayDates(firstY, totalSessions);
            if (dates.length !== totalSessions) throw new Error('Seans tarihleri üretilemedi');

            const seriesId = uuidv4();
            const priceEach = totalSessions > 0 ? Math.round((resolved.price / totalSessions) * 100) / 100 : 0;
            const appointmentIds: string[] = [];

            for (let i = 0; i < dates.length; i++) {
                const aid = await beautyService.createAppointment({
                    customer_id: input.customer_id,
                    service_id: input.service_id,
                    specialist_id: input.specialist_id,
                    date: dates[i],
                    time: timeUi,
                    duration: resolved.duration_min,
                    total_price: priceEach,
                    status: AppointmentStatus.SCHEDULED,
                    type: 'monthly_series',
                    is_package_session: false,
                    session_series_id: seriesId,
                    branch_id: input.branch_id,
                    room_id: input.room_id,
                    device_id: input.device_id,
                    notes: `Aylık seans ${i + 1}/${totalSessions} (${resolved.name}) — Saat, seanstan 1 gün önce kesinleşir`,
                });
                appointmentIds.push(aid);
            }

            return { series_id: seriesId, purchase_id: null, appointment_ids: appointmentIds };
        }

        throw new Error('Paket veya hizmet seçin');
    },

    async listMonthlySessionSeriesReport(): Promise<
        {
            session_series_id: string;
            customer_name: string | null;
            phone: string | null;
            package_name: string | null;
            purchase_id: string | null;
            total_sessions: number;
            completed_sessions: number;
            cancelled_sessions: number;
            pending_sessions: number;
            /** Paket üzerindeki gerçek tüketim sayısı (D2 kök sebep düzeltmesi). */
            used_sessions: number | null;
            /** Paket üzerindeki kalan seans sayısı (iptaller geri alınmış). */
            remaining_sessions: number | null;
            next_appointment_date: string | null;
            last_appointment_date: string | null;
        }[]
    > {
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const ppt = postgres.getMovementTableName('beauty_package_purchases', 'beauty');
        const pkgT = postgres.getCardTableName('beauty_packages', 'beauty');
        const bs = postgres.getCardTableName('beauty_services', 'beauty');
        // İptal edilen seanslar "completed_sessions" sayısına DAHİL EDİLMEZ; ayrı
        // gösterilir (cancelled_sessions) ki yönetim paket iadesi gerekip
        // gerekmediğini görebilsin.
        //
        // `pp.used_sessions / remaining_sessions` paketin gerçek tüketimini
        // gösterir — D2 kök sebep düzeltmesinden sonra `consumeBeautyPackageSession`
        // tarafından güncellenir. NULL olabilir (paket bağlı değilse veya
        // bilinmiyorsa); UI bu durumu eski davranışa (completed_sessions) düşer.
        const { rows } = await postgres.query(`
            SELECT
              a.session_series_id::text AS session_series_id,
              MAX(c.name) AS customer_name,
              MAX(c.phone)::text AS phone,
              MAX(COALESCE(pkg.name, bs.name)) AS package_name,
              MAX(pp.id::text) AS purchase_id,
              COUNT(*)::int AS total_sessions,
              COUNT(*) FILTER (WHERE a.status = 'completed')::int AS completed_sessions,
              COUNT(*) FILTER (WHERE a.status IN ('cancelled','no_show'))::int AS cancelled_sessions,
              COUNT(*) FILTER (WHERE a.status IN ('scheduled','confirmed','in_progress'))::int AS pending_sessions,
              MAX(pp.used_sessions)::int AS used_sessions,
              MAX(pp.remaining_sessions)::int AS remaining_sessions,
              MIN(a.appointment_date) FILTER (WHERE a.status IN ('scheduled','confirmed','in_progress')) AS next_appointment_date,
              MAX(a.appointment_date) AS last_appointment_date
            FROM ${apt} a
            LEFT JOIN ${ct} c ON a.client_id = c.id
            LEFT JOIN ${ppt} pp ON a.package_purchase_id = pp.id
            LEFT JOIN ${pkgT} pkg ON pp.package_id = pkg.id
            LEFT JOIN ${bs} bs ON a.service_id = bs.id
            WHERE a.session_series_id IS NOT NULL
            GROUP BY a.session_series_id
            ORDER BY
              MIN(a.appointment_date) FILTER (WHERE a.status IN ('scheduled','confirmed','in_progress')) NULLS LAST,
              MAX(c.name) NULLS LAST
        `);
        return rows as {
            session_series_id: string;
            customer_name: string | null;
            phone: string | null;
            package_name: string | null;
            purchase_id: string | null;
            total_sessions: number;
            completed_sessions: number;
            cancelled_sessions: number;
            pending_sessions: number;
            used_sessions: number | null;
            remaining_sessions: number | null;
            next_appointment_date: string | null;
            last_appointment_date: string | null;
        }[];
    },

    async sendWhatsAppForNextSessionInSeries(sessionSeriesId: string): Promise<{ success: boolean; error?: string }> {
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const svcB = postgres.getCardTableName('beauty_services', 'beauty');
        const svcF = postgres.getCardTableName('services');
        const fn = erpFirmNrForRow();
        const { rows } = await postgres.query(
            `SELECT a.appointment_date, a.appointment_time,
                    c.name AS customer_name, c.phone::text AS phone,
                    COALESCE(sb.name, sf.name) AS service_name
             FROM ${apt} a
             LEFT JOIN ${ct} c ON a.client_id = c.id
             LEFT JOIN ${svcB} sb ON a.service_id = sb.id
             LEFT JOIN ${svcF} sf ON a.service_id = sf.id AND sf.firm_nr = $2
             WHERE a.session_series_id = $1
               AND a.status IN ('scheduled','confirmed')
             ORDER BY a.appointment_date, a.appointment_time
             LIMIT 1`,
            [sessionSeriesId, fn]
        );
        const r = rows[0] as Record<string, unknown> | undefined;
        if (!r) return { success: false, error: 'Bekleyen seans yok' };
        const phone = r.phone != null ? String(r.phone).trim() : '';
        if (!phone) return { success: false, error: 'Müşteri telefonu yok' };
        const settings = (await beautyService.getPortalSettings()) as ClinicMessagingPortalConfig | null;
        if (!settings) return { success: false, error: 'Portal ayarı yok' };
        const tstr = r.appointment_time != null ? String(r.appointment_time).slice(0, 5) : '';
        const dstr = r.appointment_date != null ? String(r.appointment_date) : '';
        const name = r.customer_name != null ? String(r.customer_name) : 'Merhaba';
        const svc = r.service_name != null ? String(r.service_name) : 'seans';
        const text =
            `Merhaba ${name}, ${dstr} ${tstr} tarihindeki ${svc} seansınızı hatırlatmak istedik. İyi günler.`;
        return sendWhatsAppText(settings, phone, text);
    },

    // =========================================================================
    // LEADS  (firm card table: rex_{firm}_beauty_leads)
    // =========================================================================
    async getLeads(): Promise<BeautyLead[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const rows = await postgrest.get<BeautyLead[]>(
                    `/rex_${fn}_beauty_leads`,
                    { select: '*', order: 'created_at.desc', limit: 3000 },
                    { schema: 'beauty' }
                );
                return Array.isArray(rows) ? rows : [];
            } catch (e) {
                console.warn('[beautyService] getLeads PostgREST:', e);
            }
        }
        const lt = postgres.getCardTableName('beauty_leads', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${lt} ORDER BY created_at DESC`
        );
        return rows;
    },

    async createLead(data: Partial<BeautyLead>): Promise<string> {
        const lt = postgres.getCardTableName('beauty_leads', 'beauty');
        const fn = erpFirmNrForRow();
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            await postgrest.post(
                `/rex_${fn}_beauty_leads`,
                {
                    id,
                    name: data.name,
                    phone: data.phone ?? null,
                    email: data.email ?? null,
                    source: data.source ?? 'other',
                    status: data.status ?? 'new',
                    notes: data.notes ?? null,
                    assigned_to: data.assigned_to ?? null,
                    first_contact_date: new Date().toISOString().slice(0, 10),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        await postgres.query(
            `INSERT INTO ${lt}
                (id, name, phone, email, source, status, notes, assigned_to,
                 first_contact_date, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_DATE,NOW(),NOW())`,
            [id, data.name, data.phone ?? null, data.email ?? null,
             data.source ?? 'other', data.status ?? 'new',
             data.notes ?? null, data.assigned_to ?? null]
        );
        return id;
    },

    async updateLead(id: string, data: Partial<BeautyLead>): Promise<void> {
        const lt = postgres.getCardTableName('beauty_leads', 'beauty');
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_leads?id=eq.${encodeURIComponent(id)}`,
                {
                    name: data.name,
                    phone: data.phone ?? null,
                    email: data.email ?? null,
                    source: data.source ?? 'other',
                    status: data.status ?? 'new',
                    notes: data.notes ?? null,
                    last_contact_date: new Date().toISOString().slice(0, 10),
                    lost_reason: data.lost_reason ?? null,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        await postgres.query(
            `UPDATE ${lt}
             SET name=$2, phone=$3, email=$4, source=$5, status=$6, notes=$7,
                 last_contact_date=CURRENT_DATE, lost_reason=$8, updated_at=NOW()
             WHERE id=$1`,
            [id, data.name, data.phone ?? null, data.email ?? null,
             data.source ?? 'other', data.status ?? 'new',
             data.notes ?? null, data.lost_reason ?? null]
        );
    },

    async convertLeadToCustomer(leadId: string): Promise<string> {
        const lt = postgres.getCardTableName('beauty_leads', 'beauty');
        let lead: BeautyLead | null = null;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const rows = await postgrest.get<BeautyLead[]>(
                `/rex_${fn}_beauty_leads`,
                { select: '*', id: `eq.${leadId}`, limit: 1 },
                { schema: 'beauty' }
            );
            lead = rows[0] ?? null;
        } else {
            const leadRes = await postgres.query(`SELECT * FROM ${lt} WHERE id=$1`, [leadId]);
            lead = (leadRes.rows[0] as BeautyLead | undefined) ?? null;
        }
        if (!lead) throw new Error('Lead bulunamadı');

        const customerId = await beautyService.createCustomer({
            name: lead.name,
            phone: lead.phone,
            email: lead.email,
            notes: lead.notes,
        });

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_leads?id=eq.${encodeURIComponent(leadId)}`,
                {
                    status: 'converted',
                    converted_customer_id: customerId,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
        } else {
            await postgres.query(
                `UPDATE ${lt} SET status='converted', converted_customer_id=$1, updated_at=NOW() WHERE id=$2`,
                [customerId, leadId]
            );
        }
        return customerId;
    },

    /** Müşteriye bağlı CRM (lead) kayıtları: dönüşüm + telefon/e-posta eşleşmesi */
    async getLeadsLinkedToCustomer(
        customerId: string,
        phone?: string | null,
        email?: string | null
    ): Promise<BeautyLead[]> {
        const lt = postgres.getCardTableName('beauty_leads', 'beauty');
        const p = phone?.trim() || null;
        const e = email?.trim().toLowerCase() || null;
        const { rows } = await postgres.query(
            `SELECT * FROM ${lt}
             WHERE converted_customer_id = $1
                OR ($2::text IS NOT NULL AND phone IS NOT NULL AND TRIM(phone) = $2)
                OR ($3::text IS NOT NULL AND email IS NOT NULL AND LOWER(TRIM(email)) = $3)
             ORDER BY created_at DESC NULLS LAST`,
            [customerId, p, e]
        );
        return rows;
    },

    // =========================================================================
    // SATISFACTION SURVEYS  (firm card tables — çok dilli sorular)
    // =========================================================================
    parseSatisfactionLabels(raw: unknown): BeautySatisfactionLabels {
        if (!raw || typeof raw !== 'object') return {};
        const o = raw as Record<string, unknown>;
        const out: BeautySatisfactionLabels = {};
        for (const k of ['tr', 'en', 'ar', 'ku'] as const) {
            if (typeof o[k] === 'string') out[k] = o[k];
        }
        return out;
    },

    async getSatisfactionSurveys(): Promise<BeautySatisfactionSurvey[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const rows = await postgrest.get<BeautySatisfactionSurvey[]>(
                    `/rex_${fn}_beauty_satisfaction_surveys`,
                    { select: '*', order: 'sort_order.asc,created_at.asc', limit: 500 },
                    { schema: 'beauty' },
                );
                if (Array.isArray(rows)) return rows;
            } catch (e) {
                console.warn('[beautyService] getSatisfactionSurveys PostgREST:', e);
            }
        }
        const t = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} ORDER BY sort_order ASC, created_at ASC`
        );
        return rows;
    },

    async getSatisfactionQuestions(surveyId: string): Promise<BeautySatisfactionQuestion[]> {
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const rows = await postgrest.get<
                    (BeautySatisfactionQuestion & { labels_json?: unknown })[]
                >(
                    `/rex_${fn}_beauty_satisfaction_questions`,
                    {
                        select: '*',
                        survey_id: `eq.${surveyId}`,
                        order: 'sort_order.asc,created_at.asc',
                        limit: 500,
                    },
                    { schema: 'beauty' },
                );
                return (Array.isArray(rows) ? rows : []).map(
                    (r: BeautySatisfactionQuestion & { labels_json: unknown }) => ({
                        ...r,
                        labels_json: beautyService.parseSatisfactionLabels(r.labels_json),
                    }),
                );
            } catch (e) {
                console.warn('[beautyService] getSatisfactionQuestions PostgREST:', e);
            }
        }
        const t = postgres.getCardTableName('beauty_satisfaction_questions', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} WHERE survey_id = $1 ORDER BY sort_order ASC, created_at ASC`,
            [surveyId]
        );
        return rows.map((r: BeautySatisfactionQuestion & { labels_json: unknown }) => ({
            ...r,
            labels_json: beautyService.parseSatisfactionLabels(r.labels_json),
        }));
    },

    async getActiveSatisfactionSurveyWithQuestions(): Promise<{
        survey: BeautySatisfactionSurvey | null;
        questions: BeautySatisfactionQuestion[];
    }> {
        const st = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${st} WHERE is_active = true ORDER BY sort_order ASC, created_at ASC LIMIT 1`
        );
        const survey = (rows[0] as BeautySatisfactionSurvey | undefined) ?? null;
        if (!survey) return { survey: null, questions: [] };
        const questions = await beautyService.getSatisfactionQuestions(survey.id);
        return { survey, questions };
    },

    async deactivateOtherSatisfactionSurveys(exceptId: string): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_satisfaction_surveys?id=neq.${encodeURIComponent(exceptId)}&is_active=eq.true`,
                { is_active: false, updated_at: new Date().toISOString() },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
        await postgres.query(
            `UPDATE ${t} SET is_active = false, updated_at = NOW() WHERE id <> $1 AND is_active = true`,
            [exceptId]
        );
    },

    async createSatisfactionSurvey(data: Partial<BeautySatisfactionSurvey>): Promise<string> {
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.post(
                `/rex_${fn}_beauty_satisfaction_surveys`,
                [
                    {
                        id,
                        name: data.name ?? 'Anket',
                        is_active: data.is_active ?? false,
                        sort_order: data.sort_order ?? 0,
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
        } else {
            const t = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
            await postgres.query(
                `INSERT INTO ${t} (id, name, is_active, sort_order) VALUES ($1,$2,$3,$4)`,
                [id, data.name ?? 'Anket', data.is_active ?? false, data.sort_order ?? 0]
            );
        }
        if (data.is_active) await beautyService.deactivateOtherSatisfactionSurveys(id);
        return id;
    },

    async updateSatisfactionSurvey(id: string, data: Partial<BeautySatisfactionSurvey>): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const rows = await postgrest.get<BeautySatisfactionSurvey[]>(
                `/rex_${fn}_beauty_satisfaction_surveys`,
                { select: '*', id: `eq.${id}`, limit: 1 },
                { schema: 'beauty' }
            );
            const row = rows[0];
            if (!row) return;
            const merged = {
                name: data.name !== undefined ? data.name : row.name,
                is_active: data.is_active !== undefined ? data.is_active : row.is_active,
                sort_order: data.sort_order !== undefined ? data.sort_order : row.sort_order,
            };
            await postgrest.patch(
                `/rex_${fn}_beauty_satisfaction_surveys?id=eq.${encodeURIComponent(id)}`,
                { ...merged, updated_at: new Date().toISOString() },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            if (merged.is_active) await beautyService.deactivateOtherSatisfactionSurveys(id);
            return;
        }
        const t = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} WHERE id = $1`, [id]);
        const row = rows[0] as BeautySatisfactionSurvey | undefined;
        if (!row) return;
        const merged = {
            name: data.name !== undefined ? data.name : row.name,
            is_active: data.is_active !== undefined ? data.is_active : row.is_active,
            sort_order: data.sort_order !== undefined ? data.sort_order : row.sort_order,
        };
        await postgres.query(
            `UPDATE ${t} SET name = $2, is_active = $3, sort_order = $4, updated_at = NOW() WHERE id = $1`,
            [id, merged.name, merged.is_active, merged.sort_order]
        );
        if (merged.is_active) await beautyService.deactivateOtherSatisfactionSurveys(id);
    },

    async deleteSatisfactionSurvey(id: string): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.delete(
                `/rex_${fn}_beauty_satisfaction_surveys?id=eq.${encodeURIComponent(id)}`,
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
        await postgres.query(`DELETE FROM ${t} WHERE id = $1`, [id]);
    },

    async createSatisfactionQuestion(data: Partial<BeautySatisfactionQuestion>): Promise<string> {
        if (!data.survey_id) throw new Error('createSatisfactionQuestion: survey_id gerekli');
        const id = uuidv4();
        const labels = data.labels_json ?? {};
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.post(
                `/rex_${fn}_beauty_satisfaction_questions`,
                [
                    {
                        id,
                        survey_id: data.survey_id!,
                        sort_order: data.sort_order ?? 0,
                        question_type: data.question_type ?? 'rating',
                        scale_max: data.scale_max ?? 5,
                        is_required: data.is_required ?? true,
                        labels_json: labels,
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
        } else {
            const t = postgres.getCardTableName('beauty_satisfaction_questions', 'beauty');
            await postgres.query(
                `INSERT INTO ${t}
                    (id, survey_id, sort_order, question_type, scale_max, is_required, labels_json)
                 VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
                [
                    id,
                    data.survey_id!,
                    data.sort_order ?? 0,
                    data.question_type ?? 'rating',
                    data.scale_max ?? 5,
                    data.is_required ?? true,
                    JSON.stringify(labels),
                ]
            );
        }
        return id;
    },

    async updateSatisfactionQuestion(id: string, data: Partial<BeautySatisfactionQuestion>): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const rows = await postgrest.get<(BeautySatisfactionQuestion & { labels_json?: unknown })[]>(
                `/rex_${fn}_beauty_satisfaction_questions`,
                { select: '*', id: `eq.${id}`, limit: 1 },
                { schema: 'beauty' }
            );
            const row = rows[0];
            if (!row) return;
            const curLabels = beautyService.parseSatisfactionLabels(row.labels_json);
            const mergedLabels = data.labels_json !== undefined ? data.labels_json : curLabels;
            await postgrest.patch(
                `/rex_${fn}_beauty_satisfaction_questions?id=eq.${encodeURIComponent(id)}`,
                {
                    sort_order: data.sort_order !== undefined ? data.sort_order : row.sort_order,
                    question_type: data.question_type !== undefined ? data.question_type : row.question_type,
                    scale_max: data.scale_max !== undefined ? data.scale_max : row.scale_max,
                    is_required: data.is_required !== undefined ? data.is_required : row.is_required,
                    labels_json: mergedLabels,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_satisfaction_questions', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} WHERE id = $1`, [id]);
        const row = rows[0] as (BeautySatisfactionQuestion & { labels_json: unknown }) | undefined;
        if (!row) return;
        const curLabels = beautyService.parseSatisfactionLabels(row.labels_json);
        const mergedLabels = data.labels_json !== undefined ? data.labels_json : curLabels;
        await postgres.query(
            `UPDATE ${t}
             SET sort_order = $2, question_type = $3, scale_max = $4, is_required = $5,
                 labels_json = $6::jsonb, updated_at = NOW()
             WHERE id = $1`,
            [
                id,
                data.sort_order !== undefined ? data.sort_order : row.sort_order,
                data.question_type !== undefined ? data.question_type : row.question_type,
                data.scale_max !== undefined ? data.scale_max : row.scale_max,
                data.is_required !== undefined ? data.is_required : row.is_required,
                JSON.stringify(mergedLabels),
            ]
        );
    },

    async deleteSatisfactionQuestion(id: string): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.delete(
                `/rex_${fn}_beauty_satisfaction_questions?id=eq.${encodeURIComponent(id)}`,
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_satisfaction_questions', 'beauty');
        await postgres.query(`DELETE FROM ${t} WHERE id = $1`, [id]);
    },

    // =========================================================================
    // CUSTOMER FEEDBACK  (period movement table)
    // =========================================================================
    parseFeedbackRow(row: BeautyCustomerFeedback & { survey_answers?: unknown }): BeautyCustomerFeedback {
        let survey_answers = row.survey_answers as BeautyCustomerFeedback['survey_answers'];
        if (survey_answers && typeof survey_answers === 'string') {
            try {
                survey_answers = JSON.parse(survey_answers as unknown as string);
            } catch {
                survey_answers = null;
            }
        }
        return { ...row, survey_answers };
    },

    async addFeedback(feedback: Partial<BeautyCustomerFeedback>): Promise<void> {
        const id = uuidv4();
        const rawAnswers =
            feedback.survey_answers && feedback.survey_answers.length
                ? feedback.survey_answers
                : null;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_customer_feedback`,
                [
                    {
                        id,
                        appointment_id: pgUuidOrNull(feedback.appointment_id),
                        customer_id: pgUuidOrNull(feedback.customer_id),
                        service_rating: feedback.service_rating ?? 5,
                        staff_rating: feedback.staff_rating ?? 5,
                        cleanliness_rating: feedback.cleanliness_rating ?? 5,
                        overall_rating: feedback.overall_rating ?? 5,
                        comment: feedback.comment ?? null,
                        would_recommend: feedback.would_recommend ?? true,
                        survey_id: pgUuidOrNull(feedback.survey_id),
                        survey_answers: rawAnswers,
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const table = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        await postgres.query(`
            INSERT INTO ${table}
                (id, appointment_id, customer_id, service_rating, staff_rating,
                 cleanliness_rating, overall_rating, comment, would_recommend,
                 survey_id, survey_answers)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
        `, [
            id,
            feedback.appointment_id ?? null,
            feedback.customer_id ?? null,
            feedback.service_rating ?? 5,
            feedback.staff_rating ?? 5,
            feedback.cleanliness_rating ?? 5,
            feedback.overall_rating ?? 5,
            feedback.comment ?? null,
            feedback.would_recommend ?? true,
            feedback.survey_id ?? null,
            rawAnswers,
        ]);
    },

    async getFeedbackForAppointment(appointmentId: string): Promise<BeautyCustomerFeedback | null> {
        const table = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${table} WHERE appointment_id=$1 ORDER BY created_at DESC NULLS LAST LIMIT 1`,
            [appointmentId]
        );
        const row = rows[0] as BeautyCustomerFeedback | undefined;
        return row ? beautyService.parseFeedbackRow(row as BeautyCustomerFeedback & { survey_answers?: unknown }) : null;
    },

    async getFeedbackAppointmentIds(appointmentIds: string[]): Promise<Set<string>> {
        const validIds = filterUuidIds((appointmentIds ?? []).map(id => String(id))).slice(0, 500);
        if (!validIds.length) return new Set<string>();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const path = `/rex_${fn}_${pn}_beauty_customer_feedback`;
            const out = new Set<string>();
            for (let i = 0; i < validIds.length; i += BEAUTY_PGREST_CHUNK) {
                const chunk = validIds.slice(i, i + BEAUTY_PGREST_CHUNK);
                const inList = chunk.join(',');
                try {
                    const rows = await postgrest.get<{ appointment_id: string | null }[]>(
                        path,
                        {
                            select: 'appointment_id',
                            appointment_id: `in.(${inList})`,
                            limit: chunk.length,
                        },
                        { schema: 'beauty' },
                    );
                    if (Array.isArray(rows)) {
                        for (const r of rows) {
                            const aid = String(r.appointment_id ?? '').trim();
                            if (aid) out.add(aid);
                        }
                    }
                } catch {
                    /* tek parça başarısız — diğer parçalar */
                }
            }
            return out;
        }
        const table = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const inList = validIds.map((_, i) => `$${i + 1}`).join(', ');
        const { rows } = await postgres.query<{ appointment_id: string }>(
            `SELECT DISTINCT appointment_id::text AS appointment_id
             FROM ${table}
             WHERE appointment_id IN (${inList})`,
            validIds,
        );
        return new Set(
            rows
                .map(r => String(r.appointment_id ?? '').trim())
                .filter(Boolean),
        );
    },

    async upsertFeedbackForAppointment(
        feedback: Partial<BeautyCustomerFeedback> & { appointment_id: string; customer_id: string }
    ): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const existingRows = await postgrest.get<BeautyCustomerFeedback[]>(
                `/rex_${fn}_${pn}_beauty_customer_feedback`,
                {
                    select: '*',
                    appointment_id: `eq.${feedback.appointment_id}`,
                    order: 'created_at.desc',
                    limit: 1,
                },
                { schema: 'beauty' }
            );
            const existing = existingRows[0];
            const mergedAnswers =
                feedback.survey_answers !== undefined
                    ? feedback.survey_answers && feedback.survey_answers.length
                        ? feedback.survey_answers
                        : null
                    : existing?.survey_answers ?? null;
            if (existing?.id) {
                await postgrest.patch(
                    `/rex_${fn}_${pn}_beauty_customer_feedback?id=eq.${encodeURIComponent(existing.id)}`,
                    {
                        service_rating: feedback.service_rating ?? existing.service_rating ?? 5,
                        staff_rating: feedback.staff_rating ?? existing.staff_rating ?? 5,
                        cleanliness_rating: feedback.cleanliness_rating ?? existing.cleanliness_rating ?? 5,
                        overall_rating: feedback.overall_rating ?? existing.overall_rating ?? 5,
                        comment: feedback.comment ?? existing.comment ?? null,
                        would_recommend: feedback.would_recommend ?? existing.would_recommend ?? true,
                        survey_id: pgUuidOrNull(feedback.survey_id ?? existing.survey_id ?? null),
                        survey_answers: mergedAnswers,
                    },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await beautyService.addFeedback({ ...feedback, survey_answers: mergedAnswers ?? feedback.survey_answers });
            }
            return;
        }
        const table = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const existing = await beautyService.getFeedbackForAppointment(feedback.appointment_id);
        const mergedAnswers =
            feedback.survey_answers !== undefined
                ? feedback.survey_answers && feedback.survey_answers.length
                    ? feedback.survey_answers
                    : null
                : existing?.survey_answers ?? null;
        if (existing?.id) {
            await postgres.query(
                `UPDATE ${table} SET
                    service_rating = $2,
                    staff_rating = $3,
                    cleanliness_rating = $4,
                    overall_rating = $5,
                    comment = $6,
                    would_recommend = $7,
                    survey_id = $8,
                    survey_answers = $9::jsonb
                 WHERE id = $1`,
                [
                    existing.id,
                    feedback.service_rating ?? existing.service_rating ?? 5,
                    feedback.staff_rating ?? existing.staff_rating ?? 5,
                    feedback.cleanliness_rating ?? existing.cleanliness_rating ?? 5,
                    feedback.overall_rating ?? existing.overall_rating ?? 5,
                    feedback.comment ?? existing.comment ?? null,
                    feedback.would_recommend ?? existing.would_recommend ?? true,
                    feedback.survey_id ?? existing.survey_id ?? null,
                    mergedAnswers,
                ]
            );
        } else {
            await beautyService.addFeedback({ ...feedback, survey_answers: mergedAnswers ?? feedback.survey_answers });
        }
    },

    async getCustomerContact(customerId: string): Promise<{ name: string; phone: string | null; email: string | null } | null> {
        const ct = postgres.getCardTableName('customers');
        const { rows } = await postgres.query<{ name?: string; phone?: string; email?: string }>(
            `SELECT name, phone, email FROM ${ct} WHERE id = $1 LIMIT 1`,
            [customerId]
        );
        const r = rows[0];
        if (!r) return null;
        return {
            name: String(r.name ?? ''),
            phone: r.phone != null && String(r.phone).trim() !== '' ? String(r.phone).trim() : null,
            email: r.email != null && String(r.email).trim() !== '' ? String(r.email).trim() : null,
        };
    },

    /** CRM: randevu satırına bağlı müşteri takip notları (audit log) */
    async logCrmActivity(
        appointmentId: string,
        userId: string | null,
        payload: { preset?: string; note?: string; label?: string }
    ): Promise<void> {
        await beautyService.appendAuditLog('beauty_appointments', 'crm_activity', appointmentId, userId, payload);
    },

    /** Randevu CRM aktivitesini, eşleşen lead kayıtlarının not alanına ekler (Lead yönetimi ekranında görünür). */
    async syncCrmActivityToLeadNotes(customerId: string, activityLine: string): Promise<void> {
        const line = String(activityLine ?? '').trim();
        if (!line) return;
        const contact = await beautyService.getCustomerContact(customerId);
        if (!contact) return;
        const leads = await beautyService.getLeadsLinkedToCustomer(customerId, contact.phone, contact.email);
        if (!leads.length) return;
        const lt = postgres.getCardTableName('beauty_leads', 'beauty');
        const stamp = new Date().toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
        const block = `[${stamp}] ${line}`;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            for (const lead of leads) {
                if (!lead?.id) continue;
                const prev = (lead.notes != null ? String(lead.notes) : '').trim();
                const next = prev ? `${prev}\n\n${block}` : block;
                await postgrest.patch(
                    `/rex_${fn}_beauty_leads?id=eq.${encodeURIComponent(String(lead.id))}`,
                    {
                        notes: next,
                        last_contact_date: new Date().toISOString().slice(0, 10),
                        updated_at: new Date().toISOString(),
                    },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return;
        }
        for (const lead of leads) {
            const prev = (lead.notes != null ? String(lead.notes) : '').trim();
            const next = prev ? `${prev}\n\n${block}` : block;
            await postgres.query(
                `UPDATE ${lt}
                 SET notes = $2, last_contact_date = CURRENT_DATE, updated_at = NOW()
                 WHERE id = $1`,
                [lead.id, next]
            );
        }
    },

    async getCrmActivitiesForAppointment(appointmentId: string): Promise<
        { id: string; created_at: string; payload_json: Record<string, unknown> }[]
    > {
        const t = postgres.getMovementTableName('beauty_audit_log', 'beauty');
        /** `table_name = 'beauty_appointments'` SQL literal yazılamaz: pg.query tablo adı rewrite ile
         *  `'beauty_appointments'` → `beauty.rex_*_beauty_appointments` olur; INSERT ise parametre ile doğru kalır. */
        const { rows } = await postgres.query(
            `SELECT id, created_at, payload_json
             FROM ${t}
             WHERE table_name = $1
               AND record_id = $2::uuid
               AND action = $3
             ORDER BY created_at DESC
             LIMIT 100`,
            ['beauty_appointments', appointmentId, 'crm_activity']
        );
        return rows.map((r: { id: string; created_at: string; payload_json: unknown }) => ({
            id: String(r.id),
            created_at: String(r.created_at),
            payload_json:
                typeof r.payload_json === 'string'
                    ? (JSON.parse(r.payload_json) as Record<string, unknown>)
                    : (r.payload_json as Record<string, unknown>) ?? {},
        }));
    },

    async getFeedbackByCustomer(
        customerId: string,
        opts?: BeautyCustomerProfileQueryOpts | null,
    ): Promise<BeautyCustomerFeedback[]> {
        const ids = await beautyService.resolveLinkedCustomerIdsForProfile(customerId, opts);
        let parts = filterUuidIds(ids);
        if (!parts.length) {
            parts = filterUuidIds([String(customerId ?? '')]);
        }
        if (!parts.length) return [];
        const runFb = async (p: string[]) => {
            const inList = p.map((_, i) => `$${i + 1}`).join(', ');
            const table = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
            const { rows } = await postgres.query(
                `SELECT * FROM ${table} WHERE customer_id IN (${inList}) ORDER BY created_at DESC NULLS LAST`,
                p,
            );
            return rows;
        };
        let rows = await runFb(parts);
        if (!rows.length && opts?.name && String(opts.name).trim().length >= 8) {
            const extra = await fetchCustomerIdsByExactFirmName(String(opts.name).trim());
            const merged = filterUuidIds([...parts, ...extra]);
            if (merged.length > parts.length) {
                rows = await runFb(merged);
            }
        }
        return rows.map((r: BeautyCustomerFeedback & { survey_answers?: unknown }) =>
            beautyService.parseFeedbackRow(r)
        );
    },

    // =========================================================================
    // SALES  (period movement table)
    // =========================================================================
    async getSales(): Promise<BeautySale[]> {
        const t = postgres.getMovementTableName('beauty_sales', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const { rows } = await postgres.query(`
            SELECT s.*, c.name AS customer_name
            FROM ${t} s
            LEFT JOIN ${ct} c ON s.customer_id = c.id
            ORDER BY s.created_at DESC LIMIT 100
        `);
        return rows;
    },

    /**
     * Seçilen gün aralığındaki güzellik fişleri. Sabit LIMIT yoktur.
     * Günlük rapor, ERP aynası olmayan fişleri bu listeden ekler.
     */
    async getSalesInRange(fromYmd: string, toYmd: string): Promise<BeautySale[]> {
        const from = String(fromYmd || '').trim().slice(0, 10);
        const to = String(toYmd || '').trim().slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
        const span = widenDailyReportQueryRange(from, to);
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const ct = postgres.getCardTableName('customers');
        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const rows = await postgrestGetWithSelectFallback<BeautySale[]>(
                    `/rex_${fn}_${pn}_beauty_sales`,
                    {
                        and: `(created_at.gte.${span.from}T00:00:00,created_at.lt.${span.to}T00:00:00)`,
                        order: 'created_at.asc',
                        limit: 20000,
                    },
                    'beauty',
                    BEAUTY_SALES_DAY_SELECT,
                );
                return Array.isArray(rows) ? rows : [];
            } catch (error) {
                console.warn('[beautyService] getSalesInRange PostgREST:', error);
            }
        }
        const { rows } = await postgres.query(
            `SELECT s.*, c.name AS customer_name
             FROM ${st} s
             LEFT JOIN ${ct} c ON s.customer_id = c.id
             WHERE COALESCE(s.created_at, NOW()) >= $1::date
               AND COALESCE(s.created_at, NOW()) < ($2::date + INTERVAL '1 day')
             ORDER BY s.created_at ASC NULLS LAST`,
            [span.from, span.to],
        );
        return rows;
    },

    async getSalesByCustomer(
        customerId: string,
        opts?: BeautyCustomerProfileQueryOpts | null,
    ): Promise<BeautySale[]> {
        const ids = await beautyService.resolveLinkedCustomerIdsForProfile(customerId, opts);
        let parts = filterUuidIds(ids);
        if (!parts.length) {
            parts = filterUuidIds([String(customerId ?? '')]);
        }
        if (!parts.length) return [];
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const loadSales = async (p: string[]): Promise<BeautySale[]> => {
            if (!p.length) return [];
            const inList = p.map((_, i) => `$${i + 1}`).join(', ');
            const { rows: sales } = await postgres.query(
                `SELECT s.*, c.name AS customer_name
                 FROM ${st} s
                 LEFT JOIN ${ct} c ON s.customer_id = c.id
                 WHERE s.customer_id IN (${inList})
                 ORDER BY s.created_at DESC NULLS LAST
                 LIMIT 400`,
                p,
            );
            if (!sales.length) return [];
            const saleIds = sales.map((s: { id: string }) => s.id);
            const saleParts = filterUuidIds(saleIds);
            if (!saleParts.length) return sales.map((s: BeautySale) => ({ ...s, items: [] }));
            const saleIn = saleParts.map((_, i) => `$${i + 1}`).join(', ');
            const { rows: allItems } = await postgres.query(
                `SELECT * FROM ${it} WHERE sale_id IN (${saleIn})`,
                saleParts,
            );
            const bySale = new Map<string, BeautySaleItem[]>();
            for (const row of allItems) {
                const arr = bySale.get(row.sale_id) ?? [];
                arr.push(row as BeautySaleItem);
                bySale.set(row.sale_id, arr);
            }
            return sales.map((s: BeautySale) => ({ ...s, items: bySale.get(s.id) ?? [] }));
        };
        let out = await loadSales(parts);
        if (!out.length && opts?.name && String(opts.name).trim().length >= 8) {
            const extra = await fetchCustomerIdsByExactFirmName(String(opts.name).trim());
            const merged = filterUuidIds([...parts, ...extra]);
            if (merged.length > parts.length) {
                out = await loadSales(merged);
            }
        }
        try {
            const voided = await beautyService.syncVoidOrphanBeautySalesAfterCancelledErp(parts);
            if (voided > 0) {
                out = await loadSales(parts);
                try {
                    const { repairCariLedgerConsistency } = await import('./api/accountLedgerRepair');
                    await repairCariLedgerConsistency();
                } catch (e) {
                    console.warn('[beautyService] orphan void sonrası cari onarım:', e);
                }
            }
        } catch (e) {
            console.warn('[beautyService] getSalesByCustomer orphan sync:', e);
        }
        return beautyService.enrichSalesWithLinkedAppointments(out);
    },

    async enrichSalesWithLinkedAppointments(sales: BeautySale[]): Promise<BeautySale[]> {
        if (!sales.length) return sales;
        const aptIds = [
            ...new Set(
                sales
                    .map((s) => beautyService.parseRexAppointmentIdFromNotes(s.notes))
                    .filter((id): id is string => Boolean(id)),
            ),
        ];
        if (!aptIds.length) return sales;

        type AptLinkRow = {
            id: string;
            specialist_id: string | null;
            treatment_shots: string | null;
            treatment_degree: string | null;
        };
        const aptMap = new Map<string, AptLinkRow>();
        const spNames = new Map<string, string>();

        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const aptPath = `/rex_${fn}_${pn}_beauty_appointments`;
                const spPath = `/rex_${fn}_beauty_specialists`;
                const aptRows: AptLinkRow[] = [];
                for (let i = 0; i < aptIds.length; i += BEAUTY_PGREST_CHUNK) {
                    const chunk = aptIds.slice(i, i + BEAUTY_PGREST_CHUNK);
                    const inList = chunk.join(',');
                    try {
                        const part = await postgrest.get<AptLinkRow[]>(
                            aptPath,
                            {
                                select: 'id,specialist_id,treatment_shots,treatment_degree',
                                id: `in.(${inList})`,
                                limit: chunk.length,
                            },
                            { schema: 'beauty' },
                        );
                        if (Array.isArray(part)) aptRows.push(...part);
                    } catch {
                        /* */
                    }
                }
                for (const r of aptRows) aptMap.set(String(r.id), r);
                const spIds = [...new Set(aptRows.map((r) => String(r.specialist_id ?? '').trim()).filter(Boolean))];
                for (let i = 0; i < spIds.length; i += BEAUTY_PGREST_CHUNK) {
                    const chunk = spIds.slice(i, i + BEAUTY_PGREST_CHUNK);
                    const inList = chunk.join(',');
                    try {
                        const part = await postgrest.get<{ id: string; name: string }[]>(
                            spPath,
                            { select: 'id,name', id: `in.(${inList})`, limit: chunk.length },
                            { schema: 'beauty' },
                        );
                        for (const r of Array.isArray(part) ? part : []) {
                            spNames.set(String(r.id), String(r.name ?? '').trim() || '—');
                        }
                    } catch {
                        /* */
                    }
                }
            } catch (e) {
                console.warn('[beautyService] enrichSalesWithLinkedAppointments PostgREST:', e);
            }
        } else {
        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const spTable = postgres.getCardTableName('beauty_specialists', 'beauty');
        const inList = aptIds.map((_, i) => `$${i + 1}`).join(', ');
        const { rows: aptRows } = await postgres.query<AptLinkRow>(
            `SELECT a.id::text AS id, a.specialist_id::text AS specialist_id,
                    a.treatment_shots, a.treatment_degree
             FROM ${aptTable} a WHERE a.id IN (${inList})`,
            aptIds,
        );
        for (const r of aptRows) aptMap.set(String(r.id), r);
        const spIds = [...new Set(aptRows.map((r) => String(r.specialist_id ?? '').trim()).filter(Boolean))];
        if (spIds.length) {
            const spIn = spIds.map((_, i) => `$${i + 1}`).join(', ');
            const { rows: spRows } = await postgres.query<{ id: string; name: string }>(
                `SELECT id::text AS id, name FROM ${spTable} WHERE id IN (${spIn})`,
                spIds,
            );
            for (const r of spRows) spNames.set(String(r.id), String(r.name ?? '').trim() || '—');
        }
        }

        return sales.map((s) => {
            const aid = beautyService.parseRexAppointmentIdFromNotes(s.notes);
            if (!aid) return s;
            const apt = aptMap.get(aid);
            if (!apt) return { ...s, linked_appointment_id: aid };
            const spId = String(apt.specialist_id ?? '').trim();
            return {
                ...s,
                linked_appointment_id: aid,
                linked_staff_name: spId ? (spNames.get(spId) ?? '—') : undefined,
                linked_treatment_shots: apt.treatment_shots,
                linked_treatment_degree: apt.treatment_degree,
            };
        });
    },

    /**
     * Günlük / Z raporu: yerel YYYY-MM-DD gününe düşen ödenmiş güzellik satışları (kalemler dahil).
     * Ana ERP `sales` tablosundan ayrı tutulduğu için rapor modülü burayı birleştirir.
     */
    async getSalesWithItemsForLocalCalendarDay(ymd: string): Promise<BeautySale[]> {
        // Bug 12.10.2026 — TZ-kayıtsız `tstz` aralığı (root-cause doc yukarıda).
        // Önceki `localYmdToIsoRange` UTC'ye çevirdiği için Postgres server-local
        // TZ'de `created_at` ile eşleşmiyordu; bugünkü satışlar eksik/diğer
        // günlerden taşma gelirdi (ör. bugün 30k KASA_GIRIS + 0 sales senaryosu).
        const { startIso, endIso } = localYmdToDayRangeTstz(ymd);
        if (shouldUseTenantPostgrestApi()) {
            try {
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
                const itemsPath = `/rex_${fn}_${pn}_beauty_sale_items`;
                const rawSales = await postgrestGetWithSelectFallback<BeautySale[]>(
                    salesPath,
                    {
                        and: `(created_at.gte.${startIso},created_at.lt.${endIso})`,
                        order: 'created_at.asc',
                        limit: 20000,
                    },
                    'beauty',
                    BEAUTY_SALES_DAY_SELECT,
                );
                const salesRows = (Array.isArray(rawSales) ? rawSales : []).filter((s) =>
                    isBeautySalePaidStatus(s.payment_status),
                );
                if (!salesRows.length) return [];
                const saleIds = salesRows.map((s) => String(s.id));
                const custIds = [
                    ...new Set(
                        salesRows
                            .map((s) => String(s.customer_id ?? '').trim())
                            .filter(Boolean),
                    ),
                ];
                const [custRows, allItems] = await Promise.all([
                    postgrestGetByIds<Record<string, unknown>>(
                        `/rex_${fn}_customers`,
                        custIds,
                        'public',
                        {},
                        CUSTOMERS_NAME_SELECT,
                    ),
                    postgrestGetByColumnIn<BeautySaleItem>(
                        itemsPath,
                        'sale_id',
                        saleIds,
                        'beauty',
                        BEAUTY_SALE_ITEMS_DAY_SELECT,
                        { limit: 10000 },
                    ),
                ]);
                const custName = new Map<string, string>();
                for (const c of custRows) {
                    custName.set(String(c.id), String(c.name ?? ''));
                }
                const bySale = new Map<string, BeautySaleItem[]>();
                for (const row of allItems) {
                    const sid = String(row.sale_id ?? '');
                    const arr = bySale.get(sid) ?? [];
                    arr.push(row);
                    bySale.set(sid, arr);
                }
                return salesRows.map((s) => ({
                    ...s,
                    customer_name: s.customer_id ? custName.get(String(s.customer_id)) : undefined,
                    items: bySale.get(s.id) ?? [],
                }));
            } catch (e) {
                console.warn('[beautyService] getSalesWithItemsForLocalCalendarDay PostgREST:', e);
            }
        }
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const { rows: salesRows } = await postgres.query(
            `SELECT s.*, c.name AS customer_name
             FROM ${st} s
             LEFT JOIN ${ct} c ON s.customer_id = c.id
             WHERE s.created_at >= $1 AND s.created_at < $2
               AND COALESCE(s.payment_status, 'paid') = 'paid'
             ORDER BY s.created_at ASC`,
            [startIso, endIso]
        );
        if (!salesRows.length) return [];
        const saleIds = salesRows.map((s: { id: string }) => s.id);
        const { rows: allItems } = await postgres.query(
            `SELECT * FROM ${it} WHERE sale_id = ANY($1::uuid[])`,
            [saleIds]
        );
        const bySale = new Map<string, BeautySaleItem[]>();
        for (const row of allItems) {
            const arr = bySale.get(row.sale_id) ?? [];
            arr.push(row as BeautySaleItem);
            bySale.set(row.sale_id, arr);
        }
        return salesRows.map((s: BeautySale) => ({ ...s, items: bySale.get(s.id) ?? [] }));
    },

    /**
     * Belirli bir gündeki iptal edilen güzellik satışlarının `invoice_number`
     * (receiptNumber) listesi. Kasa tarafındaki CH_TAHSILAT satırlarını
     * filtrelemek için kullanılır; aksi hâlde iptal edilen fişin tahsilatı
     * "ek nakit" olarak KPA'ya eklenir ve Klinik Paneli TAHSİLAT KPI'sı
     * hatalı şişer (Bug 13: 20.000 IQD görünüyordu). SQL sorgusu
     * `getSalesWithItemsForLocalCalendarDay` iptal edilen fişleri zaten
     * dışarıda bıraktığı için bu listeden gelen CH_TAHSILAT'lar
     * `extraCustomerCollectionsNotOnSales`'a eklenmemelidir.
     */
    async getCancelledReceiptNumbersForDay(ymd: string): Promise<string[]> {
        // Bug 12.10.2026 — TZ-kayıtsız `tstz` aralığı.
        const { startIso, endIso } = localYmdToDayRangeTstz(ymd);
        if (shouldUseTenantPostgrestApi()) {
            try {
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const rows = await postgrestGetWithSelectFallback<
                    Array<{ invoice_number?: string | null; payment_status?: string | null }>
                >(
                    `/rex_${fn}_${pn}_beauty_sales`,
                    {
                        and: `(created_at.gte.${startIso},created_at.lt.${endIso})`,
                        limit: 20000,
                    },
                    'beauty',
                    BEAUTY_CANCELLED_RECEIPT_SELECT,
                );
                const out: string[] = [];
                for (const r of Array.isArray(rows) ? rows : []) {
                    if (!isBeautyCancelledPaymentStatus(r.payment_status)) continue;
                    const v = String(r.invoice_number ?? '').trim();
                    if (v) out.push(v);
                }
                return out;
            } catch (e) {
                console.warn('[beautyService] getCancelledReceiptNumbersForDay PostgREST:', e);
            }
        }
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const { rows } = await postgres.query(
            `SELECT invoice_number FROM ${st}
             WHERE created_at >= $1 AND created_at < $2
               AND LOWER(COALESCE(payment_status, '')) IN
                   ('cancelled','canceled','refunded','void','iptal','silindi','deleted')`,
            [startIso, endIso]
        );
        const out: string[] = [];
        for (const r of rows) {
            const v = String((r as { invoice_number?: string }).invoice_number ?? '').trim();
            if (v) out.push(v);
        }
        return out;
    },

    /**
     * Bug ekleme (12.10.2026): Klinik Paneli REZERVASYON KPI'sı sıfır
     * gösteriyordu çünkü hesap yalnızca `beauty_sales` tablosundaki
     * `is_deposit` / `parent_sale_id` / notes-tag deposit fişlerinden
     * yapılıyordu. Oysa POS'tan alınan rezervasyon avansları
     * `avansService.recordAdvance` akışıyla `rex_<firmNr>_<periodNr>_cari_avans`
     * tablosuna (migration 194) yazılır — `beauty_sales` ile değil.
     *
     * Bu helper bugünkü `status=open` avansların tutar ve sayısını döner.
     * ClinicDashboard useEffect'i çağırır; KPI `Σ sales.deposit + Σ avans`.
     *
     * - `firmNr` / `periodNr` `ERP_SETTINGS`'ten gelir (ClinicDashboard
     *   zaten aynı pattern'i kullanıyor).
     * - `original_amount` (orijinal para birimindeki tutar, varsa) **değil**,
     *   `amount` (ana birime çevrilmiş tutar) toplanır — kullanıcının KPI
     *   formatıyla uyumlu.
     * - İdempotent: tablo yoksa / sorgu patlarsa `gracefully` `{ amount: 0,
     *   count: 0 }` döner; ClinicDashboard `stats.reservation = deposit +
     *   avans` formülünde "0" eklenmesi mevcut davranışı korur.
     */
    async getCariAvansForDay(ymd: string): Promise<{ amount: number; count: number }> {
        try {
            // Bug 12.10.2026 — Kök neden düzeltmesi: cari_avans tablosundaki
            // bugünkü açık avansları TZ-kayıtsız `tstz` aralığıyla çekiyoruz.
            // Önceki `localYmdToIsoRange` ile UTC'ye çevrilen aralık, Postgres
            // server-local TZ'de `created_at` ile eşleşmiyordu; bugün senaryosu
            // (12.10.2026) cari_avans toplamı 20k yerine ~50k dönüyordu → TAHSİLAT
            // KPI 80k (30 KASA_GIRIS + 50 yanlış cari_avans). Yardımcı: `Bug
            // 12.10.2026 — TZ-kayıtsız gün aralığı (root-cause doc yukarıda)`.
            //
            // Bug 16.10.2026 — Rezervasyon/Ön Ödeme Raporu'ndaki ile aynı
            // mantık: TAHSİLAT KPI'sı "müşterinin bugün fiilen ödediği toplam
            // avans" olmalı. Bu avans ya `open` (henüz satışa bağlanmamış)
            // ya da `applied` (randevu tamamlanınca satışa uygulanmış) olabilir.
            // Önceki `status = 'open'` filtresi tamamlanmış randevunun
            // avansını dışarıda bırakıyordu → TAHSİLAT 40k, REZERVASYON 0
            // yanlışlığına yol açıyordu. Şimdi her iki status dahil.
            const { startIso, endIso } = localYmdToDayRangeTstz(ymd);
            const firm = String(ERP_SETTINGS.firmNr ?? '001').trim().padStart(3, '0').slice(0, 10);
            const period = String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0').slice(0, 10);
            // Tablo adı firm_period düzeyinde; diğer firmaların avansları
            // sorguya girmez (her ClinicDashboard kendi firmPeriod'unda).
            const table = `rex_${firm}_${period}_cari_avans`;
            if (shouldUseTenantPostgrestApi()) {
                try {
                    const rows = await postgrestGetWithSelectFallback<
                        Array<{ amount?: unknown; status?: unknown }>
                    >(
                        `/${table}`,
                        {
                            and: `(created_at.gte.${startIso},created_at.lt.${endIso})`,
                            limit: 20000,
                        },
                        'public',
                        CARI_AVANS_DAY_AMOUNT_SELECT,
                    );
                    let amount = 0;
                    let count = 0;
                    for (const r of Array.isArray(rows) ? rows : []) {
                        if (!isCariAvansOpenOrApplied(r.status)) continue;
                        amount += Number(r.amount ?? 0) || 0;
                        count += 1;
                    }
                    return { amount: Math.max(0, amount), count: Math.max(0, count) };
                } catch (e) {
                    console.warn('[beautyService] getCariAvansForDay PostgREST:', e);
                }
            }
            const { rows } = await postgres.query(
                `SELECT COALESCE(SUM(amount), 0)::numeric AS total_amount,
                        COUNT(*)::int         AS total_count
                   FROM ${table}
                  WHERE created_at >= $1 AND created_at < $2
                    AND LOWER(TRIM(COALESCE(status, ''))) IN ('open', 'applied')`,
                [startIso, endIso]
            );
            const r = (rows ?? [])[0] as { total_amount?: unknown; total_count?: unknown } | undefined;
            const amount = Math.max(0, Number(r?.total_amount ?? 0) || 0);
            const count = Math.max(0, Number(r?.total_count ?? 0) || 0);
            return { amount, count };
        } catch {
            // Tablo yok / yok yetki / sorgu hatası → KPI sıfır kabul eder;
            // sessizce yutulur; CliniCDashboard catch ile aynı sonucu döner.
            return { amount: 0, count: 0 };
        }
    },

    /**
     * Klinik paneli rezervasyon kutusu için günün avans satırları.
     * Kutu kapanmamış ve iptal peşinatını sayar. Kapanmış peşinat
     * tahsilatın içindedir. Listenin tamamı tahsilata eklenmez.
     */
    async listCariAvansRowsForDay(ymd: string): Promise<Array<{
        id: string;
        amount: number;
        status: string;
        notes: string | null;
        created_at: string;
        applied_sale_id: string | null;
    }>> {
        try {
            const { startIso, endIso } = localYmdToDayRangeTstz(ymd);
            const firm = String(ERP_SETTINGS.firmNr ?? '001').trim().padStart(3, '0').slice(0, 10);
            const period = String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0').slice(0, 10);
            const table = `rex_${firm}_${period}_cari_avans`;
            if (shouldUseTenantPostgrestApi()) {
                try {
                    const rows = await postgrestGetWithSelectFallback<Array<Record<string, unknown>>>(
                        `/${table}`,
                        {
                            and: `(created_at.gte.${startIso},created_at.lt.${endIso})`,
                            limit: 20000,
                        },
                        'public',
                        CARI_AVANS_DAY_ROWS_SELECT,
                    );
                    return (Array.isArray(rows) ? rows : []).map((record) => ({
                        id: String(record.id ?? ''),
                        amount: Math.abs(Number(record.amount) || 0),
                        status: String(record.status ?? ''),
                        notes: record.notes == null ? null : String(record.notes),
                        created_at: String(record.created_at ?? ''),
                        applied_sale_id: record.applied_sale_id == null ? null : String(record.applied_sale_id),
                    }));
                } catch (e) {
                    console.warn('[beautyService] listCariAvansRowsForDay PostgREST:', e);
                }
            }
            const { rows } = await postgres.query(
                `SELECT id, amount, status, notes, created_at, applied_sale_id
                   FROM ${table}
                  WHERE created_at >= $1 AND created_at < $2`,
                [startIso, endIso],
            );
            return (Array.isArray(rows) ? rows : []).map((row) => {
                const record = row as {
                    id?: unknown;
                    amount?: unknown;
                    status?: unknown;
                    notes?: unknown;
                    created_at?: unknown;
                    applied_sale_id?: unknown;
                };
                return {
                    id: String(record.id ?? ''),
                    amount: Math.abs(Number(record.amount) || 0),
                    status: String(record.status ?? ''),
                    notes: record.notes == null ? null : String(record.notes),
                    created_at: String(record.created_at ?? ''),
                    applied_sale_id: record.applied_sale_id == null ? null : String(record.applied_sale_id),
                };
            });
        } catch {
            return [];
        }
    },

    /**
     * Excel / yedek: yerel gün aralığında güzellik satışları + kalemler + müşteri kodu.
     * `payment_status` filtresi yok (paid / pending / cancelled hepsi listelenir; Excel’de süzebilirsiniz).
     */
    async getSalesWithItemsForExportRange(startYmd: string, endYmd: string): Promise<BeautySale[]> {
        const { startIso } = localYmdToIsoRange(startYmd);
        const { endIso } = localYmdToIsoRange(endYmd);
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        const { rows: salesRows } = await postgres.query(
            `SELECT s.*, c.name AS customer_name, c.code AS customer_code
             FROM ${st} s
             LEFT JOIN ${ct} c ON s.customer_id = c.id AND lpad(trim(c.firm_nr::text), 3, '0') = $3
             WHERE s.created_at >= $1 AND s.created_at <= $2
             ORDER BY s.created_at DESC
             LIMIT 50000`,
            [startIso, endIso, fn]
        );
        if (!salesRows.length) return [];
        const saleIds = salesRows.map((s: { id: string }) => s.id);
        const { rows: allItems } = await postgres.query(
            `SELECT * FROM ${it} WHERE sale_id = ANY($1::uuid[])`,
            [saleIds]
        );
        const bySale = new Map<string, BeautySaleItem[]>();
        for (const row of allItems) {
            const arr = bySale.get(row.sale_id) ?? [];
            arr.push(row as BeautySaleItem);
            bySale.set(row.sale_id, arr);
        }
        return salesRows.map((s: BeautySale & { customer_code?: string }) => ({
            ...s,
            items: bySale.get(s.id) ?? [],
        }));
    },

    /**
     * Ürün satış raporu için dönemdeki satış iadeleri (ERP fiş).
     * Güzellik satış tablosuna iade satırı yazılmaz; iade `sales` içinde
     * trcode 2/3 veya return_invoice olarak, tutarı pozitif durur.
     * Yalnızca okunur. Hizmet ve depozito kalemleri çağıran tarafta elenir.
     */
    async getProductSalesReturnLines(startYmd: string, endYmd: string): Promise<BeautyProductReturnLine[]> {
        const salesTable = postgres.getMovementTableName('sales');
        const itemsTable = postgres.getMovementTableName('sale_items');
        try {
            const { rows } = await postgres.query<{
                sale_id?: string;
                fiche_no?: string;
                date?: string;
                customer_name?: string;
                payment_method?: string;
                cashier?: string;
                trcode?: number | string | null;
                fiche_type?: string;
                line_id?: string;
                product_id?: string;
                item_code?: string;
                item_name?: string;
                item_type?: string;
                quantity?: number | string | null;
                unit_price?: number | string | null;
                net_amount?: number | string | null;
                total_amount?: number | string | null;
            }>(
                `SELECT
                    s.id::text AS sale_id,
                    s.fiche_no,
                    s.date,
                    s.customer_name,
                    s.payment_method,
                    s.cashier,
                    s.trcode,
                    s.fiche_type,
                    si.id::text AS line_id,
                    si.product_id::text AS product_id,
                    si.item_code,
                    si.item_name,
                    si.item_type,
                    si.quantity,
                    si.unit_price,
                    si.net_amount,
                    si.total_amount
                 FROM ${salesTable} s
                 INNER JOIN ${itemsTable} si ON si.invoice_id = s.id
                 WHERE s.date::date >= $1::date AND s.date::date <= $2::date
                   AND COALESCE(s.is_cancelled, false) = false
                   AND LOWER(TRIM(COALESCE(s.status, ''))) NOT IN
                       ('cancelled', 'canceled', 'void', 'deleted', 'iptal', 'silindi')
                   AND COALESCE(s.trcode, 0) <> 6
                   AND LOWER(TRIM(COALESCE(s.fiche_type, ''))) NOT IN
                       ('purchase_invoice', 'a', 'opening_balance')
                   AND (
                     COALESCE(s.trcode, 0) IN (2, 3)
                     OR (
                       LOWER(TRIM(COALESCE(s.fiche_type, ''))) IN ('return_invoice', 'i')
                       AND COALESCE(s.trcode, 0) NOT IN (1, 4, 5, 6, 13, 26, 41, 42)
                     )
                   )
                 ORDER BY s.date ASC, s.fiche_no ASC
                 LIMIT 20000`,
                [startYmd, endYmd],
            );
            return (rows ?? []).map((row) => ({
                saleId: String(row.sale_id ?? ''),
                lineId: String(row.line_id ?? ''),
                ficheNo: String(row.fiche_no ?? ''),
                date: String(row.date ?? ''),
                customerName: String(row.customer_name ?? ''),
                paymentMethod: String(row.payment_method ?? ''),
                cashier: String(row.cashier ?? ''),
                trcode: row.trcode == null || row.trcode === '' ? null : Number(row.trcode),
                ficheType: String(row.fiche_type ?? ''),
                productId: String(row.product_id ?? ''),
                itemCode: String(row.item_code ?? ''),
                itemName: String(row.item_name ?? ''),
                itemType: String(row.item_type ?? ''),
                quantity: Number(row.quantity ?? 0) || 0,
                unitPrice: Number(row.unit_price ?? 0) || 0,
                netAmount: Number(row.net_amount ?? 0) || 0,
                totalAmount: Number(row.total_amount ?? 0) || 0,
            }));
        } catch (err) {
            console.warn('[beautyService] getProductSalesReturnLines:', err);
            return [];
        }
    },

    /**
     * Güzellik satışı + kalemler. `skipErpAndLoyalty`: yalnızca beauty şeması.
     * Kalem ayrı fiş açıksa her fatura kendi kasa satırını yazar; aynı müşteri
     * ve aynı gün tek fişte birleşmez. Peşinat ciro değildir. Prim tutara eklenmez.
     *
     * Plan §6 Adım 5 — opsiyonel peşinat/parent bağlantı parametreleri:
     *   - `linkedAppointmentId`: bu satışın bağlı olduğu randevu.
     *   - `parentSaleId`: peşinat sales id (bu fiş ana satış ise).
     *   - `saleGroupId`: peşinat + ana satışı gruplar.
     *   - `isDeposit`: bu fiş bir ön ödeme mi?
     * Tüm alanlar opsiyoneldir (default null/false).
     */
    async createSale(
        sale: Partial<BeautySale> & { payments?: Array<{ method?: string; amount?: number; currency?: string }> },
        items: Partial<BeautySaleItem>[],
        opts?: {
            skipErpAndLoyalty?: boolean;
            linkedAppointmentId?: string | null;
            parentSaleId?: string | null;
            saleGroupId?: string | null;
            isDeposit?: boolean;
            /**
             * Kullanıcı talebi 04.10.2026: skipInvoice=true modunda
             * bu fonksiyon hiçbir INSERT/UPDATE yapmaz (cari avans,
             * ERP sales, loyalty, kalemler dahil). Boş sonuç döner.
             * Frontend zaten `onComplete` skipInvoice=true ise bu
             * fonksiyonu çağırmıyor; bu ek savunma katmanıdır.
             */
            skipInvoice?: boolean;
            /** Bu satıştan sonra yazılacak peşinat sales fiş id (ana satışta). */
            depositSaleId?: string | null;
        },
    ): Promise<{ id: string; invoiceNumber: string }> {
        // skipInvoice: 04.10.2026 güncel karar — bu fonksiyon sadece
        // createSale rezervasyon sales fişi için çağrılır; fişsiz avans
        // modunda AppointmentPOS handlePayComplete bu fonksiyonu
        // çağırmıyor. Parametre imzası geriye uyumlu tutulur.
        const id = uuidv4();
        const invoiceNumber = await resolveBeautySaleInvoiceNumber(
            opts?.linkedAppointmentId,
            opts?.saleGroupId,
        );
        const docTotal = Number(sale.total ?? 0);
        const settlement = resolvePosCheckoutSettlement(docTotal, sale.payments ?? null);
        const hasPayRows = Array.isArray(sale.payments) && sale.payments.length > 0;
        // payments[] varsa kırılım yetkili kaynak — caller’ın 0/0 veya çoğunluk hatasını ezme
        const paidAmount = hasPayRows
            ? settlement.collected
            : (sale.paid_amount ?? settlement.collected);
        const remainingAmount = hasPayRows
            ? settlement.remaining
            : (sale.remaining_amount ?? settlement.remaining);
        // Kalan cari varken belge her zaman veresiye (payments yoksa settlement.cash yanılmasın)
        const pm = mapBeautyPaymentToErpMethod(
            hasPayRows
                ? settlement.paymentMethod
                : Math.abs(remainingAmount) > 1e-6
                    ? 'veresiye'
                    : String(sale.payment_method ?? settlement.paymentMethod),
        );
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            // Plan §6 Adım 5 — peşinat/parent/sale_group tag'lerini notes'a ekle
            const linkCtx: BeautyErpSyncContext = {
                invoiceNumber,
                beautySaleId: id,
                linkedAppointmentId: opts?.linkedAppointmentId ?? null,
                parentSaleId: opts?.parentSaleId ?? null,
                saleGroupId: opts?.saleGroupId ?? null,
                isDeposit: opts?.isDeposit ?? false,
            };
            const taggedNotes = encodeSaleLinkTags(sale.notes ?? null, linkCtx);
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_sales`,
                [
                    {
                        id,
                        invoice_number: invoiceNumber,
                        customer_id: pgUuidOrNull(sale.customer_id),
                        subtotal: sale.subtotal ?? 0,
                        discount: sale.discount ?? 0,
                        tax: sale.tax ?? 0,
                        total: sale.total ?? 0,
                        payment_method: pm,
                        payment_status: sale.payment_status ?? 'paid',
                        paid_amount: paidAmount,
                        remaining_amount: remainingAmount,
                        notes: taggedNotes || null,
                        // Migration 192 — peşinat/appointment bağlantı kolonları
                        // (beauty_sales eşdeğeri sales.182).
                        linked_appointment_id: pgUuidOrNull(opts?.linkedAppointmentId ?? null),
                        deposit_sale_id: pgUuidOrNull(opts?.depositSaleId ?? null),
                        parent_sale_id: pgUuidOrNull(opts?.parentSaleId ?? null),
                        sale_group_id: pgUuidOrNull(opts?.saleGroupId ?? null),
                        is_deposit: Boolean(opts?.isDeposit),
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            if (items.length > 0) {
                const payload = items.map((item) => ({
                    id: uuidv4(),
                    sale_id: id,
                    item_type: item.item_type ?? 'service',
                    item_id: pgUuidOrNull(item.item_id),
                    name: item.name ?? 'Kalem',
                    quantity: item.quantity ?? 1,
                    unit_price: item.unit_price ?? 0,
                    discount: item.discount ?? 0,
                    total: item.total ?? 0,
                    staff_id: pgUuidOrNull(item.staff_id),
                    commission_amount: item.commission_amount ?? 0,
                }));
                await postgrest.post(
                    `/rex_${fn}_${pn}_beauty_sale_items`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
        } else {
            const st = postgres.getMovementTableName('beauty_sales', 'beauty');
            const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
            // Plan §6 Adım 5 — peşinat/parent/sale_group tag'lerini notes'a ekle
            // (customerDebtCollection `notes::text LIKE '%rex_appt:...%'` parse edebilsin)
            const linkCtx: BeautyErpSyncContext = {
                invoiceNumber,
                beautySaleId: id,
                linkedAppointmentId: opts?.linkedAppointmentId ?? null,
                parentSaleId: opts?.parentSaleId ?? null,
                saleGroupId: opts?.saleGroupId ?? null,
                isDeposit: opts?.isDeposit ?? false,
            };
            const taggedNotes = encodeSaleLinkTags(sale.notes ?? null, linkCtx);
            await postgres.query(`
                INSERT INTO ${st}
                    (id, invoice_number, customer_id, subtotal, discount, tax, total,
                     payment_method, payment_status, paid_amount, remaining_amount, notes,
                     linked_appointment_id, deposit_sale_id, parent_sale_id, sale_group_id, is_deposit)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
            `, [id, invoiceNumber, pgUuidOrNull(sale.customer_id),
                sale.subtotal ?? 0, sale.discount ?? 0, sale.tax ?? 0, sale.total ?? 0,
                pm, sale.payment_status ?? 'paid',
                paidAmount,
                remainingAmount, taggedNotes || null,
                pgUuidOrNull(opts?.linkedAppointmentId ?? null),
                pgUuidOrNull(opts?.depositSaleId ?? null),
                pgUuidOrNull(opts?.parentSaleId ?? null),
                pgUuidOrNull(opts?.saleGroupId ?? null),
                Boolean(opts?.isDeposit)]);

            if (items.length > 0) {
                const values: unknown[] = [];
                const tuples: string[] = [];
                for (const item of items) {
                    const base = values.length;
                    values.push(
                        uuidv4(),
                        id,
                        item.item_type ?? 'service',
                        pgUuidOrNull(item.item_id),
                        item.name ?? 'Kalem',
                        item.quantity ?? 1,
                        item.unit_price ?? 0,
                        item.discount ?? 0,
                        item.total ?? 0,
                        pgUuidOrNull(item.staff_id),
                        item.commission_amount ?? 0,
                    );
                    tuples.push(
                        `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11})`,
                    );
                }
                await postgres.query(
                    `INSERT INTO ${it}
                        (id, sale_id, item_type, item_id, name, quantity, unit_price,
                         discount, total, staff_id, commission_amount)
                     VALUES ${tuples.join(', ')}`,
                    values,
                );
            }
        }

        if (!opts?.skipErpAndLoyalty) {
            await runBeautySaleErpAndLoyalty(
                {
                    ...sale,
                    payment_method: pm,
                    paid_amount: paidAmount,
                    remaining_amount: remainingAmount,
                    payments: hasPayRows ? settlement.payments : sale.payments,
                },
                items,
                {
                    invoiceNumber,
                    beautySaleId: id,
                    linkedAppointmentId: opts?.linkedAppointmentId ?? null,
                    parentSaleId: opts?.parentSaleId ?? null,
                    saleGroupId: opts?.saleGroupId ?? null,
                    isDeposit: opts?.isDeposit ?? false,
                },
            );
        }

        // Caller'lar (AppointmentPOS) hem id hem de fiche no'ya ihtiyaç duyar —
        // `Promise<string>` döndürürken obje property erişimi `undefined`
        // yapıyor ve `reservationSaleId / reservationSaleFicheNo` her iki
        // yerde null kalıyordu; bu da appointment'a deposit_* alanlarının
        // yazılmamasına yol açıyordu. Şimdi obje döndürüyoruz.

        // 16.10.2026 — KALıcı AVANS BAĞLAMA. Rezervasyon avansı rezervasyon
        // sales fişine (`isDeposit=true`) bağlanmaz; bu, GERÇEK hizmet
        // satışı (ana fiş) için çalışır. Müşterinin açık avanslarını FIFO
        // ile bu satışa bağla → "Veresiye Verilen" yanlışlıkla göstermez.
        // Hata durumunda logla ve devam et (fatura kesildi; avans kritik
        // değil, cari alacak bakiyesi olarak raporlara yansır).
        if (opts?.isDeposit !== true && sale.customer_id) {
            try {
                const { appliedCount, appliedAmount } = await applyOpenAdvancesToSale(
                    String(sale.customer_id),
                    id,
                    docTotal,
                );
                if (appliedCount > 0) {
                    // eslint-disable-next-line no-console
                    console.log(
                        `[beautyService.createSale] ${appliedCount} açık avans otomatik bağlandı ` +
                        `(toplam ${appliedAmount} IQD, sale=${invoiceNumber})`,
                    );
                }
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error(
                    `[beautyService.createSale] applyOpenAdvancesToSale hatası (sale=${invoiceNumber}):`,
                    e,
                );
            }
        }

        return { id, invoiceNumber };
    },

    /** Satış notundaki `rex_appt:<uuid>` bağlantısı */
    parseRexAppointmentIdFromNotes(notes?: string | null): string | null {
        const m = String(notes ?? '').match(/rex_appt:([0-9a-f-]{36})/i);
        return m ? m[1] : null;
    },

    /**
     * Satış notundaki `deposit:1` tag'i → bu fiş bir ön ödeme mi?
     * `is_deposit` kolonu eksik / null / false olan eski veya yazılamamış
     * peşinat kayıtlarını KPI dışı bırakmak için yedek tanımlayıcı.
     * `encodeSaleLinkTags` her peşinat satışında `deposit:1` tag'i üretir.
     */
    parseDepositFlagFromNotes(notes?: string | null): boolean {
        return /deposit:1(?:[|]|$)/i.test(String(notes ?? ''));
    },

    /**
     * Satış notundaki `parent_sale:<uuid>` tag'i → ana satışın bağlı olduğu
     * peşinat fiş kimliği. `parent_sale_id` kolonu eksik olan eski kayıtları
     * KPI dışı bırakmak için yedek tanımlayıcı.
     */
    parseParentSaleIdFromNotes(notes?: string | null): string | null {
        const m = String(notes ?? '').match(/parent_sale:([0-9a-f-]{36})/i);
        return m ? m[1] : null;
    },

    /**
     * POS açılışında fişin kalemleri.
     * Yalnız verilen randevu, satış no veya fiş no. Günün diğer fişi gelmez.
     */
    async listOpeningReceiptLines(input: {
        appointmentIds?: string[];
        saleIds?: string[];
        ficheNos?: string[];
    }): Promise<Array<{
        saleId: string;
        ficheNo: string;
        linkedAppointmentId: string;
        isDepositSale: boolean;
        itemType: string;
        itemId: string;
        name: string;
        unitPrice: number;
        qty: number;
    }>> {
        const appointmentIds = filterUuidIds(input.appointmentIds ?? []);
        const saleIds = filterUuidIds(input.saleIds ?? []);
        const ficheNos = [...new Set(
            (input.ficheNos ?? [])
                .map((no) => String(no ?? '').trim())
                .filter((no) => no.length > 0 && !/[,()*]/.test(no)),
        )];
        if (!appointmentIds.length && !saleIds.length && !ficheNos.length) return [];

        type SaleHead = {
            id: string;
            invoice_number?: string | null;
            linked_appointment_id?: string | null;
            is_deposit?: boolean | string | null;
            notes?: string | null;
        };
        type ItemRow = {
            sale_id: string;
            item_type?: string | null;
            item_id?: string | null;
            name?: string | null;
            unit_price?: number | string | null;
            quantity?: number | string | null;
        };
        const requestedAptLower = new Set(appointmentIds.map((id) => id.toLowerCase()));
        const mapLines = (sales: SaleHead[], items: ItemRow[]) => {
            const byId = new Map(sales.map((sale) => [String(sale.id), sale]));
            return items.flatMap((item) => {
                const sale = byId.get(String(item.sale_id));
                if (!sale) return [];
                const linked = beautySaleAppointmentIdForRequested(
                    requestedAptLower,
                    sale.linked_appointment_id,
                    sale.notes,
                );
                const depositFlag = sale.is_deposit === true || String(sale.is_deposit ?? '').toLowerCase() === 'true';
                return [{
                    saleId: String(sale.id),
                    ficheNo: String(sale.invoice_number ?? '').trim(),
                    linkedAppointmentId: linked,
                    isDepositSale: depositFlag,
                    itemType: String(item.item_type ?? ''),
                    itemId: String(item.item_id ?? '').trim(),
                    name: String(item.name ?? '').trim(),
                    unitPrice: Number(item.unit_price) || 0,
                    qty: Number(item.quantity) || 1,
                }];
            });
        };

        try {
            if (shouldUseTenantPostgrestApi()) {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
                const itemsPath = `/rex_${fn}_${pn}_beauty_sale_items`;
                const heads: SaleHead[] = [];
                const pull = async (query: Record<string, string>) => {
                    const part = await postgrest.get<SaleHead[]>(
                        salesPath,
                        {
                            select: 'id,invoice_number,linked_appointment_id,is_deposit,notes',
                            ...query,
                            limit: 500,
                        },
                        { schema: 'beauty' },
                    );
                    if (Array.isArray(part)) heads.push(...part);
                };
                if (appointmentIds.length) {
                    await pull({ linked_appointment_id: `in.(${appointmentIds.join(',')})` });
                    for (const orFilter of chunkBeautyAppointmentNotesOrFilters(appointmentIds)) {
                        if (!orFilter) continue;
                        try {
                            await pull({ or: orFilter });
                        } catch {
                            // notes süzgeci bazı tenantlarda yoksa bağlı kolon yeter
                        }
                    }
                }
                if (saleIds.length) await pull({ id: `in.(${saleIds.join(',')})` });
                if (ficheNos.length) await pull({ invoice_number: `in.(${ficheNos.join(',')})` });
                const unique = new Map<string, SaleHead>();
                for (const head of heads) unique.set(String(head.id), head);
                const ids = [...unique.keys()];
                if (!ids.length) return [];
                const items = await postgrest.get<ItemRow[]>(
                    itemsPath,
                    {
                        select: 'sale_id,item_type,item_id,name,unit_price,quantity',
                        sale_id: `in.(${ids.join(',')})`,
                        limit: 800,
                    },
                    { schema: 'beauty' },
                );
                return mapLines([...unique.values()], Array.isArray(items) ? items : []);
            }

            const st = postgres.getMovementTableName('beauty_sales', 'beauty');
            const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
            const params: unknown[] = [];
            const ors: string[] = [];
            if (appointmentIds.length) {
                params.push(appointmentIds);
                ors.push(`s.linked_appointment_id = ANY($${params.length}::uuid[])`);
                for (const id of appointmentIds) {
                    params.push(`%rex_appt:${id}%`);
                    ors.push(`COALESCE(s.notes, '') ILIKE $${params.length}`);
                }
            }
            if (saleIds.length) {
                params.push(saleIds);
                ors.push(`s.id = ANY($${params.length}::uuid[])`);
            }
            if (ficheNos.length) {
                params.push(ficheNos);
                ors.push(`s.invoice_number = ANY($${params.length}::text[])`);
            }
            const { rows: sales } = await postgres.query<SaleHead>(
                `SELECT s.id::text AS id,
                        s.invoice_number,
                        s.linked_appointment_id::text AS linked_appointment_id,
                        s.is_deposit,
                        s.notes
                   FROM ${st} s
                  WHERE ${ors.join(' OR ')}`,
                params,
            );
            if (!sales.length) return [];
            const ids = sales.map((sale) => String(sale.id));
            const { rows: items } = await postgres.query<ItemRow>(
                `SELECT sale_id::text AS sale_id,
                        item_type,
                        item_id::text AS item_id,
                        name,
                        unit_price,
                        quantity
                   FROM ${it}
                  WHERE sale_id = ANY($1::uuid[])`,
                [ids],
            );
            return mapLines(sales, items);
        } catch (err) {
            console.warn('[beautyService] listOpeningReceiptLines:', err);
            return [];
        }
    },

    /** Randevuya bağlı ürün adları (beauty_sales + sale_items) */
    async getProductLabelsByAppointmentIds(appointmentIds: string[]): Promise<Map<string, string[]>> {
        const out = new Map<string, string[]>();
        const ids = [...new Set(appointmentIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
        if (!ids.length) return out;

        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const salesPath = `/rex_${fn}_${pn}_beauty_sales`;
                const itemsPath = `/rex_${fn}_${pn}_beauty_sale_items`;
                const saleById = new Map<string, { id: string; notes: string | null; linked_appointment_id?: string | null }>();
                const ingestSales = (part: Array<{ id: string; notes: string | null; linked_appointment_id?: string | null }> | null) => {
                    for (const row of Array.isArray(part) ? part : []) {
                        const sid = String(row.id ?? '').trim();
                        if (!sid) continue;
                        saleById.set(sid, row);
                    }
                };
                const queryIds = filterUuidIds(ids);
                const linkedChunks = chunkBeautyPostgrestIds(queryIds, BEAUTY_PGREST_CHUNK);
                const linkedParts = await Promise.all(
                    linkedChunks.map(async (chunk) => {
                        try {
                            return await postgrest.get<Array<{ id: string; notes: string | null; linked_appointment_id?: string | null }>>(
                                salesPath,
                                {
                                    select: BEAUTY_SALE_LABEL_SALES_SELECT,
                                    linked_appointment_id: `in.(${chunk.join(',')})`,
                                    limit: 500,
                                },
                                { schema: 'beauty' },
                            );
                        } catch {
                            /* bağlı kolon yoksa notes yedeği */
                            return [];
                        }
                    }),
                );
                for (const part of linkedParts) ingestSales(part);
                const noteFilters = chunkBeautyAppointmentNotesOrFilters(queryIds, BEAUTY_APPT_NOTES_OR_CHUNK);
                const noteParts = await Promise.all(
                    noteFilters.map(async (orFilter) => {
                        if (!orFilter) return [];
                        try {
                            return await postgrest.get<Array<{ id: string; notes: string | null; linked_appointment_id?: string | null }>>(
                                salesPath,
                                {
                                    select: BEAUTY_SALE_LABEL_SALES_SELECT,
                                    or: orFilter,
                                    limit: 500,
                                },
                                { schema: 'beauty' },
                            );
                        } catch {
                            return [];
                        }
                    }),
                );
                for (const part of noteParts) ingestSales(part);
                const saleRows = [...saleById.values()];
                if (!saleRows.length) return out;
                const saleIds = saleRows.map((s) => String(s.id));
                const requested = new Set(ids.map((id) => id.toLowerCase()));
                const itemsBySale = new Map<string, string[]>();
                const saleChunks = chunkBeautyPostgrestIds(saleIds, BEAUTY_PGREST_CHUNK);
                const itemParts = await Promise.all(
                    saleChunks.map(async (chunk) => {
                        try {
                            return await postgrest.get<{ sale_id: string; name: string; item_type: string }[]>(
                                itemsPath,
                                {
                                    select: BEAUTY_SALE_LABEL_ITEMS_SELECT,
                                    sale_id: `in.(${chunk.join(',')})`,
                                    item_type: 'eq.product',
                                    limit: 500,
                                },
                                { schema: 'beauty' },
                            );
                        } catch {
                            return [];
                        }
                    }),
                );
                for (const items of itemParts) {
                    for (const row of Array.isArray(items) ? items : []) {
                        const nm = String(row.name ?? '').trim();
                        if (!nm) continue;
                        const arr = itemsBySale.get(row.sale_id) ?? [];
                        arr.push(nm);
                        itemsBySale.set(row.sale_id, arr);
                    }
                }
                for (const sale of saleRows) {
                    const aptId = beautySaleAppointmentIdForRequested(
                        requested,
                        sale.linked_appointment_id,
                        sale.notes,
                    );
                    if (!aptId) continue;
                    const labels = itemsBySale.get(sale.id) ?? [];
                    if (!labels.length) continue;
                    const prev = out.get(aptId) ?? [];
                    out.set(aptId, [...prev, ...labels]);
                }
            } catch (e) {
                console.warn('[beautyService] getProductLabelsByAppointmentIds PostgREST:', e);
            }
            return out;
        }

        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const uuidIds = filterUuidIds(ids);
        const likeParts = ids.map((_, i) => `COALESCE(notes, '') ILIKE $${i + 1}`);
        const likeParams: unknown[] = ids.map((id) => `%rex_appt:${id}%`);
        let where = likeParts.join(' OR ');
        if (uuidIds.length) {
            likeParams.push(uuidIds);
            where = `(linked_appointment_id = ANY($${likeParams.length}::uuid[]) OR ${where})`;
        }
        const { rows: sales } = await postgres.query<{
            id: string;
            notes: string | null;
            linked_appointment_id?: string | null;
        }>(
            `SELECT id, notes, linked_appointment_id FROM ${st} WHERE ${where}`,
            likeParams,
        );
        if (!sales.length) return out;
        const saleIds = sales.map((s) => s.id);
        const saleIn = saleIds.map((_, i) => `$${i + 1}`).join(', ');
        const { rows: items } = await postgres.query<{ sale_id: string; name: string; item_type: string }>(
            `SELECT sale_id, name, item_type FROM ${it}
             WHERE sale_id IN (${saleIn}) AND LOWER(TRIM(COALESCE(item_type::text, ''))) = 'product'`,
            saleIds,
        );
        const itemsBySale = new Map<string, string[]>();
        for (const row of items) {
            const nm = String(row.name ?? '').trim();
            if (!nm) continue;
            const arr = itemsBySale.get(row.sale_id) ?? [];
            arr.push(nm);
            itemsBySale.set(row.sale_id, arr);
        }
        const requested = new Set(ids.map((id) => id.toLowerCase()));
        for (const sale of sales) {
            const aptId = beautySaleAppointmentIdForRequested(
                requested,
                sale.linked_appointment_id,
                sale.notes,
            );
            if (!aptId) continue;
            const labels = itemsBySale.get(sale.id) ?? [];
            if (!labels.length) continue;
            const prev = out.get(aptId) ?? [];
            out.set(aptId, [...prev, ...labels]);
        }
        return out;
    },

    /** Müşterinin son tamamlanan randevusundaki shot / derece */
    async getLastCustomerTreatments(customerIds: string[]): Promise<Map<string, BeautyCustomerLastTreatment>> {
        const out = new Map<string, BeautyCustomerLastTreatment>();
        const ids = [...new Set(customerIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
        if (!ids.length) return out;

        if (shouldUseTenantPostgrestApi()) {
            try {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const pn = periodPaddedForBeauty();
                const aptPath = `/rex_${fn}_${pn}_beauty_appointments`;
                type AptRow = {
                    client_id: string;
                    treatment_shots: string | null;
                    treatment_degree: string | null;
                    appointment_date: string | null;
                    status: string | null;
                    updated_at?: string | null;
                };
                const rows: AptRow[] = [];
                const treatmentChunks = chunkBeautyPostgrestIds(ids, BEAUTY_PGREST_CHUNK);
                const treatmentParts = await Promise.all(
                    treatmentChunks.map(async (chunk) => {
                        const inList = chunk.join(',');
                        try {
                            const part = await postgrest.get<AptRow[]>(
                                aptPath,
                                {
                                    select: BEAUTY_LAST_TREATMENT_SELECT,
                                    client_id: `in.(${inList})`,
                                    status: 'eq.completed',
                                    order: 'appointment_date.desc,updated_at.desc',
                                    limit: 2000,
                                },
                                { schema: 'beauty' },
                            );
                            return Array.isArray(part) ? part : [];
                        } catch {
                            return [] as AptRow[];
                        }
                    }),
                );
                for (const part of treatmentParts) rows.push(...part);
                for (const r of rows) {
                    const cid = String(r.client_id ?? '').trim();
                    if (!cid || out.has(cid)) continue;
                    const shots = String(r.treatment_shots ?? '').trim();
                    const degree = String(r.treatment_degree ?? '').trim();
                    if (!shots && !degree) continue;
                    out.set(cid, {
                        customer_id: cid,
                        treatment_shots: r.treatment_shots,
                        treatment_degree: r.treatment_degree,
                        appointment_date: String(r.appointment_date ?? '').slice(0, 10) || null,
                    });
                }
            } catch (e) {
                console.warn('[beautyService] getLastCustomerTreatments PostgREST:', e);
            }
            return out;
        }

        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const inList = ids.map((_, i) => `$${i + 1}`).join(', ');
        const { rows } = await postgres.query<{
            client_id: string;
            treatment_shots: string | null;
            treatment_degree: string | null;
            appointment_date: string | null;
        }>(
            `SELECT DISTINCT ON (client_id)
                client_id::text AS client_id,
                treatment_shots,
                treatment_degree,
                appointment_date::text AS appointment_date
             FROM ${aptTable}
             WHERE client_id IN (${inList})
               AND LOWER(TRIM(COALESCE(status::text, ''))) = 'completed'
               AND (NULLIF(TRIM(COALESCE(treatment_shots::text, '')), '') IS NOT NULL
                    OR NULLIF(TRIM(COALESCE(treatment_degree::text, '')), '') IS NOT NULL)
             ORDER BY client_id, appointment_date DESC NULLS LAST, updated_at DESC NULLS LAST`,
            ids,
        );
        for (const r of rows) {
            const cid = String(r.client_id ?? '').trim();
            if (!cid) continue;
            out.set(cid, {
                customer_id: cid,
                treatment_shots: r.treatment_shots,
                treatment_degree: r.treatment_degree,
                appointment_date: r.appointment_date,
            });
        }
        return out;
    },

    /** Personel bazında günlük shot / derece raporu */
    async getStaffTreatmentReport(startYmd: string, endYmd: string): Promise<BeautyStaffTreatmentReport> {
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        const empty: BeautyStaffTreatmentReport = { start_ymd: start, end_ymd: end, rows: [] };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return empty;

        const apts = await beautyService.getAppointmentsInRange(start, end);
        const roster = await beautyService.getSpecialists().catch(() => [] as Awaited<ReturnType<typeof beautyService.getSpecialists>>);
        const spNames = new Map<string, string>();
        for (const sp of roster) {
            const id = String(sp.id ?? '').trim();
            if (id) spNames.set(id, String(sp.name ?? '').trim() || '—');
        }
        try {
            const spTable = postgres.getCardTableName('beauty_specialists', 'beauty');
            const { rows: spRows } = await postgres.query<{ id: string; name: string }>(
                `SELECT id::text AS id, name FROM ${spTable}`,
            );
            for (const r of spRows) {
                const id = String(r.id);
                if (!spNames.has(id)) spNames.set(id, String(r.name ?? '').trim() || '—');
            }
        } catch {
            /* roster yeterli */
        }

        const parseShots = (raw: string | null | undefined): number => {
            const s = String(raw ?? '').trim();
            if (!s) return 0;
            const m = s.match(/(\d+)/);
            return m ? Math.max(0, parseInt(m[1], 10)) : 0;
        };

        type Acc = {
            staff_id: string;
            staff_name: string;
            day_ymd: string;
            appointment_count: number;
            shots_count: number;
            degree_count: number;
            shots_samples: string[];
            degree_samples: string[];
        };
        const map = new Map<string, Acc>();

        for (const a of apts) {
            const day = String(a.appointment_date ?? a.date ?? '').slice(0, 10);
            if (!day || day < start || day > end) continue;
            const sid = String(a.staff_id ?? a.specialist_id ?? '').trim() || '__unassigned__';
            const shotsRaw = String(a.treatment_shots ?? '').trim();
            const degreeRaw = String(a.treatment_degree ?? '').trim();
            if (!shotsRaw && !degreeRaw) continue;
            const key = `${sid}|${day}`;
            let acc = map.get(key);
            if (!acc) {
                acc = {
                    staff_id: sid,
                    staff_name: sid === '__unassigned__' ? '—' : (spNames.get(sid) ?? a.specialist_name ?? a.staff_name ?? '—'),
                    day_ymd: day,
                    appointment_count: 0,
                    shots_count: 0,
                    degree_count: 0,
                    shots_samples: [],
                    degree_samples: [],
                };
                map.set(key, acc);
            }
            acc.appointment_count += 1;
            if (shotsRaw) {
                acc.shots_count += parseShots(shotsRaw);
                if (!acc.shots_samples.includes(shotsRaw)) acc.shots_samples.push(shotsRaw);
            }
            if (degreeRaw) {
                acc.degree_count += 1;
                if (!acc.degree_samples.includes(degreeRaw)) acc.degree_samples.push(degreeRaw);
            }
        }

        const rows = [...map.values()].sort((a, b) => {
            if (a.day_ymd !== b.day_ymd) return a.day_ymd.localeCompare(b.day_ymd);
            return a.staff_name.localeCompare(b.staff_name, 'tr');
        });
        return { start_ymd: start, end_ymd: end, rows };
    },

    /**
     * Eski birleşik tahsilat. Yeni ödeme her fatura numarasını ayrı keser;
     * bu fonksiyon ikinci bir toplam fiş açmasın diye randevu sepetinden çağrılmaz.
     * Tutarları ve peşinatı değiştirmez.
     */
    async syncBeautyCheckoutToErp(sale: Partial<BeautySale>, items: Partial<BeautySaleItem>[]): Promise<void> {
        const invoiceNumber = await allocateBeautyInvoiceNumber('checkout');
        await runBeautySaleErpAndLoyalty(sale, items, { invoiceNumber });
    },

    // =========================================================================
    // REPORT STATS  (aggregated analytics)
    // =========================================================================
    async getReportStats(opts?: { includeDeposit?: boolean }): Promise<{
        monthlyRevenue: number;
        transactionCount: number;
        newCustomers: number;
        avgCartValue: number;
        prevMonthRevenue: number;
        prevMonthTransactions: number;
        revenueTrend: { month: string; label: string; revenue: number; transactions: number }[];
        serviceDistribution: { category: string; count: number; revenue: number }[];
        staffPerformance: { specialist_id: string; name: string; commission_rate: number; transactions: number; revenue: number; commission: number }[];
        productStaffPerformance: { specialist_id: string; name: string; commission_rate: number; transactions: number; revenue: number; commission: number }[];
        /** includeDeposit=true iken dolar; aksi halde 0. (migration 181 VIEW'i) */
        totalDeposit?: number;
        /** includeDeposit=true iken dolar; aksi halde 0. */
        depositOnlyCount?: number;
    }> {
        const st  = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it  = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const spt = postgres.getCardTableName('beauty_specialists', 'beauty');
        const svt = postgres.getCardTableName('beauty_services', 'beauty');
        const svtFirm = postgres.getCardTableName('services');
        const pt = postgres.getCardTableName('products');
        const ct  = postgres.getCardTableName('customers');

        const MONTH_TR: Record<string, string> = {
            '01':'OCA','02':'ŞUB','03':'MAR','04':'NİS','05':'MAY','06':'HAZ',
            '07':'TEM','08':'AĞU','09':'EYL','10':'EKİ','11':'KAS','12':'ARA',
        };

        const pocketSql = `
            CASE
              WHEN COALESCE(paid_amount, 0) > 0.009 OR COALESCE(remaining_amount, 0) > 0.009
                THEN COALESCE(paid_amount, 0)
              WHEN LOWER(TRIM(COALESCE(payment_method, ''))) IN (
                'veresiye', 'credit', 'open_account', 'cari', 'açık hesap', 'acik hesap',
                'açık cari', 'acik cari', 'acik_cari', 'açık_cari'
              ) OR LOWER(TRIM(COALESCE(payment_method, ''))) LIKE '%veresiye%'
                THEN 0
              ELSE COALESCE(total, 0)
            END`;
        const [monthlyRes, prevRes, newCustRes, trendRes, svcRes, staffRes, productStaffRes, depositRes] = await Promise.all([
            // Current month stats — cebe giren (paid_amount), belge tutarı değil
            postgres.query(`
                SELECT
                    COALESCE(SUM(${pocketSql}), 0)::float  AS revenue,
                    COUNT(*)::int                    AS transactions,
                    COALESCE(AVG(${pocketSql}), 0)::float  AS avg_cart
                FROM ${st}
                WHERE payment_status = 'paid'
                  AND created_at >= date_trunc('month', CURRENT_DATE)
            `),
            // Previous month stats (for % change)
            postgres.query(`
                SELECT
                    COALESCE(SUM(${pocketSql}), 0)::float AS revenue,
                    COUNT(*)::int                   AS transactions
                FROM ${st}
                WHERE payment_status = 'paid'
                  AND created_at >= date_trunc('month', CURRENT_DATE - INTERVAL '1 month')
                  AND created_at <  date_trunc('month', CURRENT_DATE)
            `),
            // New customers this month
            postgres.query(`
                SELECT COUNT(*)::int AS count
                FROM ${ct}
                WHERE created_at >= date_trunc('month', CURRENT_DATE)
            `),
            // Revenue trend — last 6 months
            postgres.query(`
                SELECT
                    to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
                    COALESCE(SUM(${pocketSql}), 0)::float  AS revenue,
                    COUNT(*)::int                    AS transactions
                FROM ${st}
                WHERE payment_status = 'paid'
                  AND created_at >= (CURRENT_DATE - INTERVAL '6 months')
                GROUP BY date_trunc('month', created_at)
                ORDER BY date_trunc('month', created_at)
            `),
            // Service distribution (current month) — güzellik + hizmet kartı + malzeme=hizmet
            postgres.query(`
                SELECT
                    COALESCE(s.category, fs.category, p.category_code, p.categorycode, 'other') AS category,
                    COUNT(si.id)::int               AS count,
                    COALESCE(SUM(si.total), 0)::float AS revenue
                FROM ${it} si
                LEFT JOIN ${svt} s ON si.item_id = s.id
                LEFT JOIN ${svtFirm} fs ON si.item_id = fs.id AND fs.firm_nr = $1
                LEFT JOIN ${pt} p ON si.item_id = p.id AND p.firm_nr = $1
                  AND (
                    LOWER(TRIM(COALESCE(p.material_type, ''))) = 'service'
                    OR LOWER(TRIM(COALESCE(p.materialtype, ''))) = 'service'
                  )
                WHERE si.item_type = 'service'
                  AND si.created_at >= date_trunc('month', CURRENT_DATE - INTERVAL '1 month')
                GROUP BY COALESCE(s.category, fs.category, p.category_code, p.categorycode, 'other')
                ORDER BY revenue DESC
                LIMIT 6
            `, [String(ERP_SETTINGS.firmNr ?? '001').trim()]),
            // Staff performance (current month) — staff_id = kullanıcı veya eski uzman kartı UUID
            // İptal edilen randevuya bağlı satışlar `voidPaidBeautySalesLinkedToAppointment` ile
            // payment_status='cancelled' yapılır; burada JOIN ile bunları dışarıda bırakıyoruz.
            postgres.query(`
                SELECT
                    si.staff_id AS specialist_id,
                    COALESCE(sp.name, u.full_name, u.username) AS name,
                    CASE
                        WHEN COALESCE(SUM(si.total), 0) > 0
                            THEN ROUND((COALESCE(SUM(si.commission_amount), 0) / COALESCE(SUM(si.total), 0) * 100)::numeric, 2)::float
                        ELSE 0::float
                    END AS commission_rate,
                    COUNT(si.id)::int                       AS transactions,
                    COALESCE(SUM(si.total), 0)::float       AS revenue,
                    COALESCE(SUM(si.commission_amount), 0)::float AS commission
                FROM ${it} si
                JOIN ${st} s ON s.id = si.sale_id
                LEFT JOIN ${spt} sp ON si.staff_id = sp.id
                LEFT JOIN public.users u ON si.staff_id = u.id
                  AND lpad(trim(u.firm_nr::text), 3, '0') = $1
                WHERE si.created_at >= date_trunc('month', CURRENT_DATE)
                  AND si.staff_id IS NOT NULL
                  AND COALESCE(s.payment_status, 'paid') = 'paid'
                GROUP BY si.staff_id, COALESCE(sp.name, u.full_name, u.username), COALESCE(sp.commission_rate, 0)
                ORDER BY revenue DESC
                LIMIT 10
            `, [erpFirmNrForRow()]),
            postgres.query(`
                SELECT
                    si.staff_id AS specialist_id,
                    COALESCE(sp.name, u.full_name, u.username) AS name,
                    CASE
                        WHEN COALESCE(SUM(si.total), 0) > 0
                            THEN ROUND((COALESCE(SUM(si.commission_amount), 0) / COALESCE(SUM(si.total), 0) * 100)::numeric, 2)::float
                        ELSE 0::float
                    END AS commission_rate,
                    COUNT(si.id)::int                       AS transactions,
                    COALESCE(SUM(si.total), 0)::float       AS revenue,
                    COALESCE(SUM(si.commission_amount), 0)::float AS commission
                FROM ${it} si
                JOIN ${st} s ON s.id = si.sale_id
                LEFT JOIN ${spt} sp ON si.staff_id = sp.id
                LEFT JOIN public.users u ON si.staff_id = u.id
                  AND lpad(trim(u.firm_nr::text), 3, '0') = $1
                WHERE si.created_at >= date_trunc('month', CURRENT_DATE)
                  AND si.staff_id IS NOT NULL
                  AND si.item_type = 'product'
                  AND COALESCE(s.payment_status, 'paid') = 'paid'
                GROUP BY si.staff_id, COALESCE(sp.name, u.full_name, u.username), COALESCE(sp.commission_rate, 0)
                ORDER BY revenue DESC
                LIMIT 20
            `, [erpFirmNrForRow()]),
            // Rezervasyon deposit / peşinatlı sayısı (migration 181 VIEW'i).
            // Not: VIEW şu an tek firmaya sabit (rex_001_01_beauty_appointments);
            // multi-tenant iyileştirmesi ileride view'ı firm parametrize ederek yapılacak.
            // Mevcut ay filtresi `appointment_date` üzerinden — randevu tarihi.
            // includeDeposit=false ise sorguyu atla, 0 döndür.
            opts?.includeDeposit
                ? postgres.query(`
                    SELECT
                        COALESCE(SUM(pas.deposit_amount), 0)::float AS total_deposit,
                        COUNT(*) FILTER (WHERE pas.payment_state = 'deposit_only')::int AS deposit_only_count
                    FROM beauty.beauty_appointment_payment_status pas
                    WHERE pas.appointment_date >= date_trunc('month', CURRENT_DATE)
                      AND pas.appointment_date <  date_trunc('month', CURRENT_DATE + INTERVAL '1 month')
                `)
                : Promise.resolve({ rows: [{ total_deposit: 0, deposit_only_count: 0 }] } as any),
        ]);

        const trend = (trendRes.rows as any[]).map(r => ({
            month: r.month,
            label: MONTH_TR[r.month.split('-')[1]] ?? r.month,
            revenue: r.revenue,
            transactions: r.transactions,
        }));

        const depositRow = (depositRes as any)?.rows?.[0] ?? { total_deposit: 0, deposit_only_count: 0 };

        return {
            monthlyRevenue:       monthlyRes.rows[0]?.revenue      ?? 0,
            transactionCount:     monthlyRes.rows[0]?.transactions  ?? 0,
            avgCartValue:         monthlyRes.rows[0]?.avg_cart      ?? 0,
            newCustomers:         newCustRes.rows[0]?.count         ?? 0,
            prevMonthRevenue:     prevRes.rows[0]?.revenue          ?? 0,
            prevMonthTransactions:prevRes.rows[0]?.transactions     ?? 0,
            revenueTrend:         trend,
            serviceDistribution:  svcRes.rows  as any[],
            staffPerformance:     staffRes.rows as any[],
            productStaffPerformance: productStaffRes.rows as any[],
            totalDeposit:         Number(depositRow.total_deposit)    || 0,
            depositOnlyCount:     Number(depositRow.deposit_only_count) || 0,
        };
    },

    async getCommissionReport(
        startYmd: string,
        endYmd: string,
        opts?: { includeDeposit?: boolean },
    ): Promise<{
        rows: Array<{
            specialist_id: string;
            name: string;
            service_revenue: number;
            service_commission: number;
            service_rate_effective: number;
            product_revenue: number;
            product_commission: number;
            product_rate_effective: number;
            total_revenue: number;
            total_commission: number;
            total_transactions: number;
            /** includeDeposit=true iken dolar; aksi halde 0. */
            total_deposit?: number;
            /** includeDeposit=true iken dolar; aksi halde 0. */
            total_outstanding?: number;
        }>;
        history_rows: Array<{
            date_ymd: string;
            specialist_id: string;
            name: string;
            service_commission: number;
            product_commission: number;
            total_commission: number;
            /** Satırlardaki tek hizmet oranı. Karışıksa veya satır yoksa null. */
            service_rate: number | null;
            /** Satırlardaki tek ürün oranı. Karışıksa veya satır yoksa null. */
            product_rate: number | null;
            service_line_count: number;
            product_line_count: number;
        }>;
        totals: {
            service_revenue: number;
            service_commission: number;
            product_revenue: number;
            product_commission: number;
            total_revenue: number;
            total_commission: number;
            total_transactions: number;
            /** includeDeposit=true iken dolar; aksi halde 0. */
            total_deposit?: number;
            /** includeDeposit=true iken dolar; aksi halde 0. */
            total_outstanding?: number;
        };
    }> {
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const spt = postgres.getCardTableName('beauty_specialists', 'beauty');
        // Randevu kartı `specialist_id` tutar; satış satırı `staff_id`.
        // Peşinat bu raporda ciroya eklenmez, ayrı kolon olarak gelir.
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
            return {
                rows: [],
                history_rows: [],
                totals: {
                    service_revenue: 0,
                    service_commission: 0,
                    product_revenue: 0,
                    product_commission: 0,
                    total_revenue: 0,
                    total_commission: 0,
                    total_transactions: 0,
                    total_deposit: 0,
                    total_outstanding: 0,
                },
            };
        }

        const lineRateSql = `CASE WHEN ABS(COALESCE(si.total, 0)) <= 0.000000001 THEN 0 ELSE ROUND(((COALESCE(si.commission_amount, 0) / si.total) * 100)::numeric, 2) END`;
        const [staffRowsRes, historyRowsRes] = await Promise.all([
            postgres.query(
            `
            SELECT
                si.staff_id AS specialist_id,
                COALESCE(sp.name, u.full_name, u.username, '—') AS name,
                COALESCE(SUM(CASE WHEN si.item_type = 'service' THEN si.total ELSE 0 END), 0)::float AS service_revenue,
                COALESCE(SUM(CASE WHEN si.item_type = 'service' THEN si.commission_amount ELSE 0 END), 0)::float AS service_commission,
                COALESCE(SUM(CASE WHEN si.item_type = 'product' THEN si.total ELSE 0 END), 0)::float AS product_revenue,
                COALESCE(SUM(CASE WHEN si.item_type = 'product' THEN si.commission_amount ELSE 0 END), 0)::float AS product_commission,
                COALESCE(SUM(si.total), 0)::float AS total_revenue,
                COALESCE(SUM(si.commission_amount), 0)::float AS total_commission,
                COUNT(si.id)::int AS total_transactions,
                ${
                    // Peşinat ve kalan, randevu tablosundan uzman başına toplanır.
                    // Prim ve peşinat satış cirosuna eklenmez.
                    opts?.includeDeposit
                        ? `
                COALESCE(dps.total_deposit, 0)::float    AS total_deposit,
                COALESCE(dps.total_outstanding, 0)::float AS total_outstanding
                          `
                        : `
                0::float AS total_deposit,
                0::float AS total_outstanding
                          `
                }
            FROM ${it} si
            JOIN ${st} s ON s.id = si.sale_id
            LEFT JOIN ${spt} sp ON si.staff_id = sp.id
            LEFT JOIN public.users u ON si.staff_id = u.id
              AND lpad(trim(u.firm_nr::text), 3, '0') = $3
            ${
                opts?.includeDeposit
                    ? `
            LEFT JOIN (
                SELECT
                    a.specialist_id AS staff_id,
                    COALESCE(SUM(a.deposit_amount), 0)::float      AS total_deposit,
                    COALESCE(SUM(GREATEST(0, ROUND((a.total_price - a.deposit_amount - a.remainder_paid_amount)::numeric, 2))), 0)::float AS total_outstanding
                FROM ${apt} a
                WHERE a.specialist_id IS NOT NULL
                  AND a.appointment_date >= ($1::date)
                  AND a.appointment_date <  (($2::date) + INTERVAL '1 day')
                GROUP BY a.specialist_id
            ) dps ON dps.staff_id = si.staff_id
            `
                    : ''
            }
            WHERE si.staff_id IS NOT NULL
              AND COALESCE(s.payment_status, 'paid') = 'paid'
              AND s.created_at >= ($1::date)
              AND s.created_at < (($2::date) + INTERVAL '1 day')
            GROUP BY si.staff_id, COALESCE(sp.name, u.full_name, u.username, '—')${
                opts?.includeDeposit ? ', dps.total_deposit, dps.total_outstanding' : ''
            }
            ORDER BY total_commission DESC, total_revenue DESC
            `,
            [start, end, erpFirmNrForRow()],
            ),
            postgres.query(
            `
            SELECT
                to_char(s.created_at::date, 'YYYY-MM-DD') AS date_ymd,
                si.staff_id AS specialist_id,
                COALESCE(sp.name, u.full_name, u.username, '—') AS name,
                COALESCE(SUM(CASE WHEN si.item_type = 'service' THEN si.commission_amount ELSE 0 END), 0)::float AS service_commission,
                COALESCE(SUM(CASE WHEN si.item_type = 'product' THEN si.commission_amount ELSE 0 END), 0)::float AS product_commission,
                COALESCE(SUM(si.commission_amount), 0)::float AS total_commission,
                MIN(CASE WHEN si.item_type = 'service' THEN ${lineRateSql} END)::float AS service_rate_min,
                MAX(CASE WHEN si.item_type = 'service' THEN ${lineRateSql} END)::float AS service_rate_max,
                COUNT(CASE WHEN si.item_type = 'service' THEN 1 END)::int AS service_line_count,
                MIN(CASE WHEN si.item_type = 'product' THEN ${lineRateSql} END)::float AS product_rate_min,
                MAX(CASE WHEN si.item_type = 'product' THEN ${lineRateSql} END)::float AS product_rate_max,
                COUNT(CASE WHEN si.item_type = 'product' THEN 1 END)::int AS product_line_count
            FROM ${it} si
            JOIN ${st} s ON s.id = si.sale_id
            LEFT JOIN ${spt} sp ON si.staff_id = sp.id
            LEFT JOIN public.users u ON si.staff_id = u.id
              AND lpad(trim(u.firm_nr::text), 3, '0') = $3
            WHERE si.staff_id IS NOT NULL
              AND COALESCE(s.payment_status, 'paid') = 'paid'
              AND s.created_at >= ($1::date)
              AND s.created_at < (($2::date) + INTERVAL '1 day')
            GROUP BY to_char(s.created_at::date, 'YYYY-MM-DD'), si.staff_id, COALESCE(sp.name, u.full_name, u.username, '—')
            ORDER BY date_ymd DESC, total_commission DESC
            `,
            [start, end, erpFirmNrForRow()],
            ),
        ]);
        const rows = staffRowsRes.rows;

        const normalized = (rows as any[]).map((r) => {
            const serviceRevenue = Number(r.service_revenue) || 0;
            const serviceCommission = Number(r.service_commission) || 0;
            const productRevenue = Number(r.product_revenue) || 0;
            const productCommission = Number(r.product_commission) || 0;
            return {
                specialist_id: String(r.specialist_id ?? ''),
                name: String(r.name ?? '—'),
                service_revenue: serviceRevenue,
                service_commission: serviceCommission,
                service_rate_effective: serviceRevenue > 0 ? Number(((serviceCommission / serviceRevenue) * 100).toFixed(2)) : 0,
                product_revenue: productRevenue,
                product_commission: productCommission,
                product_rate_effective: productRevenue > 0 ? Number(((productCommission / productRevenue) * 100).toFixed(2)) : 0,
                total_revenue: Number(r.total_revenue) || 0,
                total_commission: Number(r.total_commission) || 0,
                total_transactions: Number(r.total_transactions) || 0,
                // includeDeposit=true ise SQL'den dolar; aksi halde 0. VIEW'de GREATEST(0,...)
                // floor uygulandığı için negatif gelmez; burada Math.max güvenlik.
                total_deposit: opts?.includeDeposit ? Math.max(0, Number(r.total_deposit) || 0) : 0,
                total_outstanding: opts?.includeDeposit ? Math.max(0, Number(r.total_outstanding) || 0) : 0,
            };
        });

        const totals = normalized.reduce(
            (acc, row) => {
                acc.service_revenue += row.service_revenue;
                acc.service_commission += row.service_commission;
                acc.product_revenue += row.product_revenue;
                acc.product_commission += row.product_commission;
                acc.total_revenue += row.total_revenue;
                acc.total_commission += row.total_commission;
                acc.total_transactions += row.total_transactions;
                if (opts?.includeDeposit) {
                    acc.total_deposit += row.total_deposit ?? 0;
                    acc.total_outstanding += row.total_outstanding ?? 0;
                }
                return acc;
            },
            {
                service_revenue: 0,
                service_commission: 0,
                product_revenue: 0,
                product_commission: 0,
                total_revenue: 0,
                total_commission: 0,
                total_transactions: 0,
                total_deposit: 0,
                total_outstanding: 0,
            },
        );

        const historyRows = (historyRowsRes.rows as any[]).map((r) => ({
            date_ymd: String(r.date_ymd ?? ''),
            specialist_id: String(r.specialist_id ?? ''),
            name: String(r.name ?? '—'),
            service_commission: Number(r.service_commission) || 0,
            product_commission: Number(r.product_commission) || 0,
            total_commission: Number(r.total_commission) || 0,
            service_rate: singleCommissionKindRate(r.service_rate_min, r.service_rate_max, r.service_line_count),
            product_rate: singleCommissionKindRate(r.product_rate_min, r.product_rate_max, r.product_line_count),
            service_line_count: Number(r.service_line_count) || 0,
            product_line_count: Number(r.product_line_count) || 0,
        }));

        // Tüm aktif personeli (uzman/kullanıcı) listede göster; cirosu olmayanlar 0 satır.
        try {
            const roster = await beautyService.getSpecialists();
            const byId = new Map(normalized.map((r) => [r.specialist_id, r]));
            for (const sp of roster) {
                const id = String(sp.id ?? '').trim();
                if (!id || byId.has(id)) continue;
                if (sp.is_active === false) continue;
                const zero = {
                    specialist_id: id,
                    name: String(sp.name ?? '').trim() || '—',
                    service_revenue: 0,
                    service_commission: 0,
                    service_rate_effective: 0,
                    product_revenue: 0,
                    product_commission: 0,
                    product_rate_effective: 0,
                    total_revenue: 0,
                    total_commission: 0,
                    total_transactions: 0,
                    total_deposit: 0,
                    total_outstanding: 0,
                };
                normalized.push(zero);
                byId.set(id, zero);
            }
            normalized.sort((a, b) => {
                if (b.total_commission !== a.total_commission) return b.total_commission - a.total_commission;
                return a.name.localeCompare(b.name, 'tr');
            });
        } catch (e) {
            console.warn('[beautyService] getCommissionReport roster merge:', e);
        }

        return { rows: normalized, history_rows: historyRows, totals };
    },

    /**
     * Prim raporu satır dökümü — bir uzmanın seçili aralıktaki hizmet ve ürün kalemleri.
     * Prim ciroya eklenmez. Peşinat fişi ve peşinat kalemi dönmez.
     * İade bir kez eksi işaretlenir.
     */
    async getCommissionReportLines(
        startYmd: string,
        endYmd: string,
        specialistId: string,
    ): Promise<CommissionReportLine[]> {
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        const staffId = String(specialistId || '').trim();
        if (!staffId || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
            return [];
        }
        const st = postgres.getMovementTableName('beauty_sales', 'beauty');
        const it = postgres.getMovementTableName('beauty_sale_items', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const { rows } = await postgres.query(
            `
            SELECT
                si.id::text AS line_id,
                si.staff_id::text AS specialist_id,
                to_char(s.created_at, 'YYYY-MM-DD') AS date_ymd,
                COALESCE(NULLIF(TRIM(c.name), ''), '') AS customer_name,
                COALESCE(NULLIF(TRIM(s.invoice_number), ''), '') AS fiche_no,
                COALESCE(NULLIF(TRIM(si.name), ''), '') AS item_name,
                COALESCE(si.item_type, '') AS item_type,
                COALESCE(si.total, 0)::float AS revenue,
                COALESCE(si.commission_amount, 0)::float AS commission_amount,
                COALESCE(s.is_deposit, false) AS is_deposit,
                COALESCE(s.payment_status, 'paid') AS payment_status
            FROM ${it} si
            JOIN ${st} s ON s.id = si.sale_id
            LEFT JOIN ${ct} c ON c.id = s.customer_id
            WHERE si.staff_id IS NOT NULL
              AND si.staff_id::text = $3
              AND COALESCE(s.payment_status, 'paid') = 'paid'
              AND COALESCE(s.is_deposit, false) = false
              AND s.created_at >= ($1::date)
              AND s.created_at < (($2::date) + INTERVAL '1 day')
            ORDER BY s.created_at ASC, si.created_at ASC, si.id ASC
            `,
            [start, end, staffId],
        );
        const lines: CommissionReportLine[] = [];
        for (const row of rows as Array<Record<string, unknown>>) {
            const line = mapCommissionReportLine({
                lineId: row.line_id == null ? '' : String(row.line_id),
                specialistId: row.specialist_id == null ? staffId : String(row.specialist_id),
                dateYmd: row.date_ymd == null ? '' : String(row.date_ymd),
                customerName: row.customer_name == null ? '' : String(row.customer_name),
                ficheNo: row.fiche_no == null ? '' : String(row.fiche_no),
                itemName: row.item_name == null ? '' : String(row.item_name),
                itemType: row.item_type == null ? '' : String(row.item_type),
                revenue: Number(row.revenue),
                commissionAmount: Number(row.commission_amount),
                isDeposit: isCommissionDepositFlag(row.is_deposit),
                paymentStatus: row.payment_status == null ? '' : String(row.payment_status),
            });
            if (line) lines.push(line);
        }
        return lines;
    },

    // =========================================================================
    // DEPOSIT / PRE-PAYMENT REPORT (Rezervasyon / Ön Ödeme Raporu)
    // -------------------------------------------------------------------------
    // 181 migration VIEW `beauty.beauty_appointment_payment_status` randevu
    // ödeme özetini (total_price, deposit_amount, remainder_paid_amount,
    // outstanding_amount, payment_state) zaten hesaplı veriyor. Müşteri/
    // uzman/hizmet/fiş no adları için firma-özgün `beauty_appointments`
    // tablosuna JOIN atıyoruz.
    // =========================================================================
    async getDepositPrePaymentReport(
        startYmd: string,
        endYmd: string,
        opts: {
            specialistId?: string;
            serviceId?: string;
            paymentState?: string;
            customerId?: string;
        } = {},
    ): Promise<Array<{
        appointment_id: string;
        appointment_date: string;
        appointment_time: string;
        customer_id: string | null;
        customer_name: string;
        specialist_id: string | null;
        specialist_name: string | null;
        service_id: string | null;
        service_name: string | null;
        total_price: number;
        deposit_amount: number;
        remainder_paid_amount: number;
        outstanding_amount: number;
        payment_state: 'no_amount' | 'unpaid' | 'deposit_only' | 'partial' | 'paid';
        // 10.10.2026 — Randevu kapanma durumu (appointment.saldumeranne durumu).
        // Rezervasyon raporundaki "Kalan" kolonu bu alana göre 0 olur:
        // tamamlanan / iptal edilen / gelmeyen randevularda artık alacak yoktur.
        status: string | null;
        currency: string;
        deposit_provider: string | null;
        deposit_sale_id: string | null;
        deposit_sale_fiche_no: string | null;
        sale_group_id: string | null;
        created_at: string | null;
        deposit_date: string | null;
        /** Kapanış günü. Erken gelen tamamlanmış hizmetin rapor tarihidir. */
        updated_at: string | null;
    }>> {
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
            return [];
        }
        const fn = erpFirmNrForRow();
        const aptTbl = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const custTbl = postgres.getCardTableName('customers');
        const specTbl = postgres.getCardTableName('beauty_specialists', 'beauty');
        const svcTbl = postgres.getCardTableName('beauty_services', 'beauty');
        const svcPublicTbl = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');
        // 16.10.2026 — cari_avans tablosu: randevuya bağlı olmayan avans
        // tahsilatlarını da "Alınan Ödeme" toplamına dahil etmek için
        // LEFT JOIN. Müşteri bazında açık + uygulanmış avans toplamı.
        const avansTbl = postgres.getMovementTableName('cari_avans');

        // Parametre sırası: $1=start, $2=end, sonra opsiyonel filtreler,
        // sonda $N=fn (firm filtresi) JOIN'ler için tek seferlik kullanılır.
        const params: unknown[] = [start, end];
        // Tarih kuralı prePaymentListedYmd ile aynıdır. Kapanan hizmet, işin
        // yapıldığı gündür. Erken gelen müşteride bu gün updated_at günüdür;
        // planlanan randevu günü kayıtta durur. Açık peşinat tahsilat günündedir.
        const listedDate = `
            CASE
                WHEN LOWER(TRIM(COALESCE(pas.status, ''))) IN ('completed', 'closed')
                     AND a.updated_at IS NOT NULL
                     AND a.updated_at::date < pas.appointment_date
                    THEN a.updated_at::date
                WHEN LOWER(TRIM(COALESCE(pas.status, ''))) IN ('completed', 'closed')
                    THEN pas.appointment_date
                WHEN pas.payment_state IN ('deposit_only', 'partial')
                     OR a.deposit_date IS NOT NULL
                     OR (pas.payment_state = 'paid' AND COALESCE(pas.deposit_amount, 0) <> 0)
                    THEN COALESCE(a.deposit_date::date, a.created_at::date, pas.appointment_date)
                ELSE pas.appointment_date
            END`;
        const where: string[] = [
            `(${listedDate}) >= ($1)::date`,
            `(${listedDate}) <= ($2)::date`,
        ];
        if (opts.specialistId && String(opts.specialistId).trim()) {
            params.push(String(opts.specialistId).trim());
            where.push(`a.specialist_id = ($${params.length})::uuid`);
        }
        if (opts.serviceId && String(opts.serviceId).trim()) {
            params.push(String(opts.serviceId).trim());
            where.push(`a.service_id = ($${params.length})::uuid`);
        }
        if (opts.customerId && String(opts.customerId).trim()) {
            params.push(String(opts.customerId).trim());
            where.push(`a.client_id = ($${params.length})::uuid`);
        }
        if (opts.paymentState && String(opts.paymentState).trim()) {
            params.push(String(opts.paymentState).trim());
            where.push(`pas.payment_state = $${params.length}`);
        }

        const sql = `
            SELECT
                pas.appointment_id::text                       AS appointment_id,
                to_char(pas.appointment_date, 'YYYY-MM-DD')   AS appointment_date,
                COALESCE(to_char(a.appointment_time, 'HH24:MI'), '') AS appointment_time,
                pas.customer_id::text                          AS customer_id,
                COALESCE(c.name, '—')                          AS customer_name,
                a.specialist_id::text                          AS specialist_id,
                COALESCE(sp.name, u.full_name, u.username, '—') AS specialist_name,
                a.service_id::text                             AS service_id,
                COALESCE(bs.name, rs.name, pr.name, '—')       AS service_name,
                -- 14.10.2026 20:00 — Rezervasyon / Ön Ödeme raporu
                -- "Toplam Tutar" kolonu. Kullanıcı kararı: brüt =
                -- hizmet kataloğundaki gerçek fiyat (örn. 50.000); DB'de
                -- total_price indirim sonrası / yanlış yazılmış olabilir.
                -- Fallback zinciri: pas.total_price → bs.price (katalog)
                -- → pr.price (ürün kataloğu). İlk 0 olmayan değer brüt
                -- olarak alınır (sıralama önemli: katalog ÖNCELİKLİ).
                COALESCE(
                    NULLIF(pas.total_price, 0),
                    NULLIF(bs.price, 0),
                    NULLIF(pr.price, 0)
                )::float                                       AS total_price,
                -- 14.10.2026 20:00 — Rezervasyon Tutarı (peşinat).
                -- pas.deposit_amount DB'de 15.000 olarak duruyor; bu
                -- doğru kullanılır. Önceki versiyon karışıklığı
                -- (deposit_amount "Rezervasyon Miktarı" kolonunda
                -- gösterilmesi) bu sütun sayesinde çözüldü.
                pas.deposit_amount::float                      AS deposit_amount,
                -- Rezervasyon miktarı (adet) — her randevu 1 adet
                -- (1 service line). İleride çoklu hizmet/miktar
                -- desteklenirse quantity üzerinden hesaplanabilir;
                -- şimdilik sabit 1.
                1::int                                         AS reservation_count,
                pas.remainder_paid_amount::float               AS remainder_paid_amount,
                pas.outstanding_amount::float                  AS outstanding_amount,
                pas.payment_state                              AS payment_state,
                NULLIF(LOWER(TRIM(COALESCE(pas.status, ''))), '') AS status,
                NULLIF(pas.deposit_provider, '')               AS deposit_provider,
                a.deposit_sale_id::text                        AS deposit_sale_id,
                a.deposit_sale_fiche_no                        AS deposit_sale_fiche_no,
                a.sale_group_id::text                          AS sale_group_id,
                a.created_at                                   AS created_at,
                a.deposit_date                                 AS deposit_date,
                to_char(a.updated_at::date, 'YYYY-MM-DD')      AS updated_at,
                -- 16.10.2026 — cari_avans toplamı (müşteri bazında).
                -- Randevuya deposit fişi bağlanmamış olsa bile cari_avans
                -- tablosunda açık/uygulanmış avans varsa "Alınan Ödeme"
                -- kolonuna yansır. "diğer yerdeki gibi" müşteri toplam
                -- tahsilatı (hizmet + avans) mantığı için.
                COALESCE(ca.avans_total, 0)::float             AS avans_total
            FROM beauty.beauty_appointment_payment_status pas
            JOIN ${aptTbl} a ON a.id = pas.appointment_id
            LEFT JOIN ${custTbl} c
                   ON c.id = pas.customer_id
                  AND lpad(trim(c.firm_nr::text), 3, '0') = $${params.length + 1}
            LEFT JOIN ${specTbl} sp
                   ON sp.id = a.specialist_id
            LEFT JOIN public.users u
                   ON u.id = a.specialist_id
                  AND lpad(trim(u.firm_nr::text), 3, '0') = $${params.length + 1}
            LEFT JOIN ${svcTbl} bs
                   ON bs.id = a.service_id
            LEFT JOIN ${svcPublicTbl} rs
                   ON rs.id = a.service_id
                  AND lpad(trim(rs.firm_nr::text), 3, '0') = $${params.length + 1}
            LEFT JOIN ${prodTbl} pr
                   ON pr.id = a.service_id
                  AND lpad(trim(pr.firm_nr::text), 3, '0') = $${params.length + 1}
                  AND (
                    LOWER(TRIM(COALESCE(pr.material_type, ''))) = 'service'
                    OR LOWER(TRIM(COALESCE(pr.materialtype, ''))) = 'service'
                  )
            -- 16.10.2026 — Müşteri bazında cari_avans toplamı (open + applied).
            -- "Alınan Ödeme" kolonunda hizmet + avans toplamı gösterilir.
            -- 16.10.2026 — İki kez düzeltildi: customer_id tipi pas ile
            -- uyumlu olmalı (UUID veya firm_nr-tagged). Hem subquery
            -- hem pas tarafı ::text cast edilir; eski sürümde tip
            -- uyumsuzluğu nedeniyle LEFT JOIN boş dönüyordu ve
            -- avans_total her zaman 0 geliyordu.
            LEFT JOIN (
                SELECT customer_id::text AS customer_id, SUM(amount)::float AS avans_total
                FROM ${avansTbl}
                WHERE LOWER(TRIM(COALESCE(status, ''))) IN ('open', 'applied')
                GROUP BY customer_id
            ) ca ON ca.customer_id = pas.customer_id::text
            WHERE ${where.join(' AND ')}
            ORDER BY (${listedDate}) DESC,
                     a.appointment_time DESC NULLS LAST,
                     a.created_at DESC NULLS LAST
            LIMIT 1000
        `;
        try {
            const { rows } = await postgres.query(sql, [...params, fn]);
            return (rows as any[]).map((r) => ({
                appointment_id: String(r.appointment_id ?? ''),
                appointment_date: String(r.appointment_date ?? '').slice(0, 10),
                appointment_time: String(r.appointment_time ?? '').slice(0, 5),
                customer_id: r.customer_id ? String(r.customer_id) : null,
                customer_name: String(r.customer_name ?? '—'),
                specialist_id: r.specialist_id ? String(r.specialist_id) : null,
                specialist_name: r.specialist_name ? String(r.specialist_name) : null,
                service_id: r.service_id ? String(r.service_id) : null,
                service_name: r.service_name ? String(r.service_name) : null,
                total_price: Number(r.total_price) || 0,
                deposit_amount: Number(r.deposit_amount) || 0,
                reservation_count: Number(r.reservation_count) || 1,
                remainder_paid_amount: Number(r.remainder_paid_amount) || 0,
                outstanding_amount: Number(r.outstanding_amount) || 0,
                payment_state: (String(r.payment_state ?? 'no_amount') as
                    | 'no_amount' | 'unpaid' | 'deposit_only' | 'partial' | 'paid'),
                status: r.status ? String(r.status) : null,
                currency: 'IQD',
                deposit_provider: r.deposit_provider ? String(r.deposit_provider) : null,
                deposit_sale_id: r.deposit_sale_id ? String(r.deposit_sale_id) : null,
                deposit_sale_fiche_no: r.deposit_sale_fiche_no ? String(r.deposit_sale_fiche_no) : null,
                sale_group_id: r.sale_group_id ? String(r.sale_group_id) : null,
                created_at: r.created_at ? String(r.created_at) : null,
                deposit_date: r.deposit_date ? String(r.deposit_date) : null,
                updated_at: r.updated_at ? String(r.updated_at).slice(0, 10) : null,
                // Müşteri avansı bilgi alanıdır. Toplam tutara eklenmez;
                // depozito payı rapor gösteriminde ayrıca bölünür.
                avans_total: Number(r.avans_total) || 0,
            }));
        } catch (e) {
            console.warn('[beautyService] getDepositPrePaymentReport:', e);
            return [];
        }
    },

    // =========================================================================
    // CLINIC OPERATIONS (şube, portal, bekleme, hatırlatma, SOAP, vb.)
    // =========================================================================

    async getClinicAnalytics(): Promise<BeautyClinicAnalytics> {
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const br = postgres.getMovementTableName('beauty_booking_requests', 'beauty');
        const wl = postgres.getMovementTableName('beauty_waitlist', 'beauty');
        const cul = postgres.getMovementTableName('beauty_consumable_usage_log', 'beauty');
        const [st, rq, wq, cu] = await Promise.all([
            postgres.query(`
                SELECT
                    COUNT(*) FILTER (WHERE status = 'no_show')::int AS ns,
                    COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cx,
                    COUNT(*) FILTER (WHERE status = 'completed')::int AS cp,
                    COUNT(*) FILTER (WHERE status IN ('scheduled','confirmed'))::int AS sc
                FROM ${apt}
                WHERE appointment_date >= CURRENT_DATE - INTERVAL '90 days'
            `),
            postgres.query(`SELECT COUNT(*)::int AS c FROM ${br} WHERE status = 'pending'`),
            postgres.query(`SELECT COUNT(*)::int AS c FROM ${wl} WHERE status = 'active'`),
            postgres.query(`SELECT COUNT(*)::int AS c FROM ${cul} WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'`),
        ]);
        const r0 = st.rows[0] as Record<string, number>;
        return {
            noShowCount: r0?.ns ?? 0,
            cancelledCount: r0?.cx ?? 0,
            completedCount: r0?.cp ?? 0,
            scheduledCount: r0?.sc ?? 0,
            pendingBookingRequests: rq.rows[0]?.c ?? 0,
            waitlistActive: wq.rows[0]?.c ?? 0,
            consumableUsage30d: cu.rows[0]?.c ?? 0,
        };
    },

    async appendAuditLog(
        tableName: string,
        action: string,
        recordId: string | null,
        userId: string | null,
        payload?: Record<string, unknown>
    ): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_audit_log`,
                [
                    {
                        id: uuidv4(),
                        table_name: tableName,
                        record_id: pgUuidOrNull(recordId),
                        action,
                        user_id: pgUuidOrNull(userId),
                        payload_json: payload ?? {},
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getMovementTableName('beauty_audit_log', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, table_name, record_id, action, user_id, payload_json)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
            [uuidv4(), tableName, recordId, action, userId, JSON.stringify(payload ?? {})]
        );
    },

    async getBranches(): Promise<BeautyBranch[]> {
        const t = postgres.getCardTableName('beauty_branches', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} ORDER BY sort_order, name`
        );
        return rows.map((row: BeautyBranch) => {
            const parsed = unpackBranchAddress(row.address);
            return { ...row, address: parsed.address, place: parsed.place };
        });
    },

    async upsertBranch(row: Partial<BeautyBranch> & { name: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        const storedAddress = row.place
            ? packBranchAddress(row.address, row.place)
            : (row.address ?? null);
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                name: row.name,
                address: storedAddress,
                phone: row.phone ?? null,
                is_active: row.is_active ?? true,
                sort_order: row.sort_order ?? 0,
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_branches`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_branches?id=eq.${encodeURIComponent(id)}`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_branches`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_branches', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, name, address, phone, is_active, sort_order, created_at)
             VALUES ($1,$2,$3,$4,COALESCE($5,true),COALESCE($6,0),NOW())
             ON CONFLICT (id) DO UPDATE SET
               name=EXCLUDED.name, address=EXCLUDED.address, phone=EXCLUDED.phone,
               is_active=EXCLUDED.is_active, sort_order=EXCLUDED.sort_order`,
            [id, row.name, storedAddress, row.phone ?? null, row.is_active, row.sort_order ?? 0]
        );
        return id;
    },

    async getRooms(): Promise<BeautyRoom[]> {
        const t = postgres.getCardTableName('beauty_rooms', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} ORDER BY name`);
        return rows;
    },

    async upsertRoom(row: Partial<BeautyRoom> & { name: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                branch_id: pgUuidOrNull(row.branch_id),
                name: row.name,
                capacity: row.capacity ?? 1,
                is_active: row.is_active ?? true,
                sort_order: row.sort_order ?? 0,
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_rooms`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_rooms?id=eq.${encodeURIComponent(id)}`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_rooms`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_rooms', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, branch_id, name, capacity, is_active, sort_order, created_at)
             VALUES ($1,$2,$3,COALESCE($4,1),COALESCE($5,true),COALESCE($6,0),NOW())
             ON CONFLICT (id) DO UPDATE SET
               branch_id=EXCLUDED.branch_id, name=EXCLUDED.name, capacity=EXCLUDED.capacity,
               is_active=EXCLUDED.is_active, sort_order=EXCLUDED.sort_order`,
            [id, pgUuidOrNull(row.branch_id), row.name, row.capacity, row.is_active, row.sort_order ?? 0]
        );
        return id;
    },

    async getPortalSettings(): Promise<BeautyPortalSettings | null> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const rows = await postgrest.get<BeautyPortalSettings[]>(
                `/rex_${fn}_beauty_portal_settings`,
                { select: '*', order: 'created_at.asc', limit: 1 },
                { schema: 'beauty' }
            );
            if (!rows[0]) {
                const generatedToken = uuidv4().replace(/-/g, '').slice(0, 32);
                await postgrest.post(
                    `/rex_${fn}_beauty_portal_settings`,
                    [{
                        id: uuidv4(),
                        online_booking_enabled: false,
                        public_token: generatedToken,
                        reminder_hours_before: 24,
                    }],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
                const refreshed = await postgrest.get<BeautyPortalSettings[]>(
                    `/rex_${fn}_beauty_portal_settings`,
                    { select: '*', order: 'created_at.asc', limit: 1 },
                    { schema: 'beauty' }
                );
                return refreshed[0] ?? null;
            }
            return rows[0] ?? null;
        }
        const t = postgres.getCardTableName('beauty_portal_settings', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} ORDER BY created_at LIMIT 1`);
        if (!rows[0]) {
            await postgres.query(
                `INSERT INTO ${t} (id, online_booking_enabled, public_token, reminder_hours_before)
                 VALUES ($1, false, encode(gen_random_bytes(24), 'hex'), 24)`,
                [uuidv4()]
            );
            const r2 = await postgres.query(`SELECT * FROM ${t} LIMIT 1`);
            return r2.rows[0] ?? null;
        }
        return rows[0];
    },

    async updatePortalSettings(data: Partial<BeautyPortalSettings>): Promise<void> {
        const cur = await beautyService.getPortalSettings();
        const id = cur?.id;
        if (!id) return;
        const merged: BeautyPortalSettings = { ...cur, ...data } as BeautyPortalSettings;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_portal_settings?id=eq.${encodeURIComponent(id)}`,
                {
                    online_booking_enabled: merged.online_booking_enabled,
                    public_slug: merged.public_slug ?? null,
                    public_token: merged.public_token,
                    reminder_hours_before: merged.reminder_hours_before ?? 24,
                    sms_template: merged.sms_template ?? null,
                    whatsapp_template: merged.whatsapp_template ?? null,
                    sms_provider: (merged.sms_provider || 'ATAK').toString().toUpperCase(),
                    sms_user: merged.sms_user ?? null,
                    sms_password: merged.sms_password ?? null,
                    sms_sender: merged.sms_sender ?? null,
                    sms_api_key: merged.sms_api_key ?? null,
                    sms_base_url: merged.sms_base_url ?? null,
                    whatsapp_provider: (merged.whatsapp_provider || 'NONE').toString().toUpperCase(),
                    whatsapp_base_url: merged.whatsapp_base_url ?? null,
                    whatsapp_token: merged.whatsapp_token ?? null,
                    whatsapp_instance_id: merged.whatsapp_instance_id ?? null,
                    whatsapp_phone_id: merged.whatsapp_phone_id ?? null,
                    default_reminder_channel: (merged.default_reminder_channel || 'sms').toString().toLowerCase(),
                    allow_staff_slot_overlap: merged.allow_staff_slot_overlap ?? false,
                    updated_at: new Date().toISOString(),
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_portal_settings', 'beauty');
        await postgres.query(
            `UPDATE ${t} SET
               online_booking_enabled = $2,
               public_slug = $3,
               public_token = $4,
               reminder_hours_before = $5,
               sms_template = $6,
               whatsapp_template = $7,
               sms_provider = $8,
               sms_user = $9,
               sms_password = $10,
               sms_sender = $11,
               sms_api_key = $12,
               sms_base_url = $13,
               whatsapp_provider = $14,
               whatsapp_base_url = $15,
               whatsapp_token = $16,
               whatsapp_instance_id = $17,
               whatsapp_phone_id = $18,
               default_reminder_channel = $19,
               allow_staff_slot_overlap = COALESCE($20, false),
               updated_at = NOW()
             WHERE id = $1`,
            [
                id,
                merged.online_booking_enabled,
                merged.public_slug ?? null,
                merged.public_token,
                merged.reminder_hours_before ?? 24,
                merged.sms_template ?? null,
                merged.whatsapp_template ?? null,
                (merged.sms_provider || 'ATAK').toString().toUpperCase(),
                merged.sms_user ?? null,
                merged.sms_password ?? null,
                merged.sms_sender ?? null,
                merged.sms_api_key ?? null,
                merged.sms_base_url ?? null,
                (merged.whatsapp_provider || 'NONE').toString().toUpperCase(),
                merged.whatsapp_base_url ?? null,
                merged.whatsapp_token ?? null,
                merged.whatsapp_instance_id ?? null,
                merged.whatsapp_phone_id ?? null,
                (merged.default_reminder_channel || 'sms').toString().toLowerCase(),
                merged.allow_staff_slot_overlap ?? false,
            ]
        );
    },

    async getAtakSmsBalance(): Promise<{ success: boolean; credit?: number; error?: string }> {
        const s = await beautyService.getPortalSettings();
        if (!s) return { success: false, error: 'Portal ayarı yok' };
        return getAtakBalance(s as ClinicMessagingPortalConfig);
    },

    /**
     * Yerel QR köprüsü: GET {baseUrl}/status — EMBEDDED sağlayıcı.
     * `override` ile kaydetmeden formdaki URL/token ile sorgulanabilir.
     */
    async getEmbeddedWhatsAppStatus(override?: {
        whatsapp_base_url?: string | null;
        whatsapp_token?: string | null;
    }): Promise<{
        ok: boolean;
        status?: string;
        qr?: string | null;
        error?: string;
    }> {
        if (override?.whatsapp_base_url != null && String(override.whatsapp_base_url).trim() !== '') {
            return getEmbeddedBridgeStatus({
                whatsapp_base_url: override.whatsapp_base_url,
                whatsapp_token: override.whatsapp_token ?? null,
            });
        }
        const s = await beautyService.getPortalSettings();
        if (!s) return { ok: false, error: 'Portal ayarı yok' };
        return getEmbeddedBridgeStatus({
            whatsapp_base_url: s.whatsapp_base_url,
            whatsapp_token: s.whatsapp_token,
        });
    },

    /**
     * Bildirim kuyruğundaki bekleyenleri Atak SMS veya Evolution/Meta ile gönderir (whatshapp akışı).
     */
    async processPendingNotifications(limit = 15): Promise<{ processed: number; errors: string[] }> {
        const sendBeautyWhatsApp = async (
            portal: ClinicMessagingPortalConfig,
            phone: string,
            ctx: { name: string; date: string; time: string; service: string }
        ) => {
            const provider = (portal.whatsapp_provider || 'NONE').toString().toUpperCase();
            if (provider === 'META') {
                const erpMsg = await messagingService.getSettings();
                const meta = buildMetaAppointmentQueuePayload(erpMsg || {}, ctx);
                const tpl = resolveMetaAppointmentTemplate(
                    erpMsg?.meta_appointment_template_name,
                    erpMsg?.meta_appointment_template_language
                );
                const text = previewMetaTemplateBody(tpl, meta.meta_body_parameters);
                return sendWhatsAppNotification(portal, phone, {
                    text,
                    metaTemplate: {
                        name: meta.meta_template_name,
                        language: meta.meta_template_language,
                        bodyParameters: meta.meta_body_parameters,
                    },
                });
            }
            const text = buildReminderText(
                (portal.whatsapp_template ?? portal.sms_template) ?? undefined,
                'whatsapp',
                ctx
            );
            return sendWhatsAppText(portal, phone, text);
        };
        const settings = (await beautyService.getPortalSettings()) as ClinicMessagingPortalConfig | null;
        if (!settings) return { processed: 0, errors: ['Portal ayarı yok'] };
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const pending = await postgrest.get<Record<string, unknown>[]>(
                `/rex_${fn}_${pn}_beauty_notification_queue`,
                {
                    select: '*',
                    status: 'eq.pending',
                    order: 'created_at.asc',
                    limit,
                },
                { schema: 'beauty' }
            );
            const errors: string[] = [];
            let processed = 0;
            for (const row of pending) {
                const qid = String(row.id ?? '');
                const appointmentId = row.appointment_id ? String(row.appointment_id) : null;
                const channel = String(row.channel || 'sms').toLowerCase();
                if (!qid) continue;
                if (!appointmentId) {
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_beauty_notification_queue?id=eq.${encodeURIComponent(qid)}`,
                        { status: 'failed', error_text: 'appointment_id yok' },
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                    errors.push(`${qid}: appointment_id yok`);
                    continue;
                }
                try {
                    const apptRows = await postgrest.get<Record<string, unknown>[]>(
                        `/rex_${fn}_${pn}_beauty_appointments`,
                        {
                            select: 'appointment_date,appointment_time,service_id,client_id',
                            id: `eq.${appointmentId}`,
                            limit: 1,
                        },
                        { schema: 'beauty' }
                    );
                    const appt = apptRows[0];
                    if (!appt) throw new Error('Randevu bulunamadı');
                    const customerId = String(appt.client_id ?? '').trim();
                    let customerName = 'Musteri';
                    let customerPhone = '';
                    if (customerId) {
                        const customerRows = await postgrest.get<Record<string, unknown>[]>(
                            `/rex_${fn}_customers`,
                            { select: 'name,phone', id: `eq.${customerId}`, limit: 1 },
                            { schema: 'public' }
                        );
                        if (customerRows[0]) {
                            customerName = customerRows[0].name != null ? String(customerRows[0].name) : 'Musteri';
                            customerPhone = customerRows[0].phone != null ? String(customerRows[0].phone).trim() : '';
                        }
                    }
                    if (!customerPhone) throw new Error('Müşteri telefonu yok');
                    let serviceName = 'Hizmet';
                    const serviceId = String(appt.service_id ?? '').trim();
                    if (serviceId) {
                        const serviceRows = await postgrest.get<Record<string, unknown>[]>(
                            `/rex_${fn}_beauty_services`,
                            { select: 'name', id: `eq.${serviceId}`, limit: 1 },
                            { schema: 'beauty' }
                        );
                        if (serviceRows[0]?.name != null) {
                            serviceName = String(serviceRows[0].name);
                        }
                    }
                    const timeStr = appt.appointment_time != null ? String(appt.appointment_time).slice(0, 5) : '';
                    const ctx = {
                        name: customerName,
                        date: appt.appointment_date != null ? String(appt.appointment_date) : '',
                        time: timeStr,
                        service: serviceName,
                    };
                    if (channel === 'sms') {
                        const text = buildReminderText(settings.sms_template ?? undefined, 'sms', ctx);
                        const r = await sendSms(settings, customerPhone, text);
                        if (!r.success) throw new Error(r.error || 'SMS gönderilemedi');
                    } else if (channel === 'whatsapp') {
                        const r = await sendBeautyWhatsApp(settings, customerPhone, ctx);
                        if (!r.success) throw new Error(r.error || 'WhatsApp gönderilemedi');
                    } else {
                        throw new Error(`Bilinmeyen kanal: ${channel}`);
                    }
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_beauty_notification_queue?id=eq.${encodeURIComponent(qid)}`,
                        { status: 'sent', sent_at: new Date().toISOString(), error_text: null },
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                    processed++;
                } catch (e: unknown) {
                    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
                    errors.push(msg);
                    await postgrest.patch(
                        `/rex_${fn}_${pn}_beauty_notification_queue?id=eq.${encodeURIComponent(qid)}`,
                        { status: 'failed', error_text: msg },
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                }
            }
            return { processed, errors };
        }
        const q = postgres.getMovementTableName('beauty_notification_queue', 'beauty');
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const ct = postgres.getCardTableName('customers');
        const svc = postgres.getCardTableName('beauty_services', 'beauty');
        const svcFirm = postgres.getCardTableName('services');

        const { rows: pending } = await postgres.query(
            `SELECT * FROM ${q} WHERE status = 'pending' ORDER BY created_at ASC LIMIT $1`,
            [limit]
        );
        const errors: string[] = [];
        let processed = 0;

        for (const row of pending as Record<string, unknown>[]) {
            const qid = String(row.id);
            const appointmentId = row.appointment_id ? String(row.appointment_id) : null;
            const channel = String(row.channel || 'sms').toLowerCase();
            if (!appointmentId) {
                await postgres.query(
                    `UPDATE ${q} SET status = 'failed', error_text = $2 WHERE id = $1`,
                    [qid, 'appointment_id yok']
                );
                errors.push(`${qid}: appointment_id yok`);
                continue;
            }

            try {
                const { rows: ar } = await postgres.query(
                    `SELECT a.appointment_date, a.appointment_time,
                            c.name AS customer_name, c.phone,
                            COALESCE(s.name, rs.name) AS service_name
                     FROM ${apt} a
                     LEFT JOIN ${ct} c ON a.client_id = c.id
                     LEFT JOIN ${svc} s ON a.service_id = s.id
                     LEFT JOIN ${svcFirm} rs ON a.service_id = rs.id AND rs.firm_nr = $2
                     WHERE a.id = $1`,
                    [appointmentId, String(ERP_SETTINGS.firmNr ?? '001').trim()]
                );
                const a = ar[0] as Record<string, unknown> | undefined;
                if (!a) throw new Error('Randevu bulunamadı');
                const phone = a.phone != null ? String(a.phone).trim() : '';
                if (!phone) throw new Error('Müşteri telefonu yok');

                const timeStr = a.appointment_time != null ? String(a.appointment_time).slice(0, 5) : '';
                const ctx = {
                    name: a.customer_name != null ? String(a.customer_name) : 'Musteri',
                    date: a.appointment_date != null ? String(a.appointment_date) : '',
                    time: timeStr,
                    service: a.service_name != null ? String(a.service_name) : 'Hizmet',
                };

                if (channel === 'sms') {
                    const text = buildReminderText(settings.sms_template ?? undefined, 'sms', ctx);
                    const r = await sendSms(settings, phone, text);
                    if (!r.success) throw new Error(r.error || 'SMS gönderilemedi');
                } else if (channel === 'whatsapp') {
                    const r = await sendBeautyWhatsApp(settings, phone, ctx);
                    if (!r.success) throw new Error(r.error || 'WhatsApp gönderilemedi');
                } else {
                    throw new Error(`Bilinmeyen kanal: ${channel}`);
                }

                await postgres.query(
                    `UPDATE ${q} SET status = 'sent', sent_at = NOW(), error_text = NULL WHERE id = $1`,
                    [qid]
                );
                processed++;
            } catch (e: unknown) {
                const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
                errors.push(msg);
                await postgres.query(
                    `UPDATE ${q} SET status = 'failed', error_text = $2 WHERE id = $1`,
                    [qid, msg]
                );
            }
        }

        return { processed, errors };
    },

    async sendTestSmsMessage(phone: string): Promise<{ success: boolean; error?: string }> {
        const s = await beautyService.getPortalSettings();
        if (!s) return { success: false, error: 'Portal ayarı yok' };
        return sendSms(s as ClinicMessagingPortalConfig, phone, 'RetailEX — SMS test mesajı.');
    },

    async sendTestWhatsAppMessage(phone: string): Promise<{ success: boolean; error?: string }> {
        const s = await beautyService.getPortalSettings();
        if (!s) return { success: false, error: 'Portal ayarı yok' };
        return sendWhatsAppText(
            s as ClinicMessagingPortalConfig,
            phone,
            'RetailEX — WhatsApp test mesajı.'
        );
    },

    async getPortalSettingsRaw(firmNr: string): Promise<BeautyPortalSettings | null> {
        const fn = firmNr.padStart(3, '0');
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const rows = await postgrest.get<BeautyPortalSettings[]>(
                `/rex_${fn}_beauty_portal_settings`,
                { select: '*', order: 'created_at.asc', limit: 1 },
                { schema: 'beauty' }
            );
            return rows[0] ?? null;
        }
        const full = `beauty.rex_${fn}_beauty_portal_settings`;
        const { rows } = await postgres.query(`SELECT * FROM ${full} ORDER BY created_at LIMIT 1`, [], { firmNr: fn });
        return rows[0] ?? null;
    },

    async submitPublicBookingRequest(
        firmNr: string,
        periodNr: string,
        token: string,
        body: {
            name: string;
            phone: string;
            email?: string;
            service_id?: string;
            requested_date: string;
            requested_time?: string;
            notes?: string;
        }
    ): Promise<void> {
        const fn = firmNr.padStart(3, '0');
        const pn = periodNr.padStart(2, '0');
        const settings = await beautyService.getPortalSettingsRaw(firmNr);
        if (!settings?.online_booking_enabled) throw new Error('Online randevu kapalı');
        if (!settings.public_token || settings.public_token !== token) throw new Error('Geçersiz bağlantı anahtarı');
        const timeVal = body.requested_time
            ? (String(body.requested_time).length === 5
                ? `${body.requested_time}:00`
                : String(body.requested_time))
            : null;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_booking_requests`,
                [
                    {
                        id: uuidv4(),
                        name: body.name,
                        phone: body.phone,
                        email: body.email ?? null,
                        service_id: pgUuidOrNull(body.service_id),
                        requested_date: body.requested_date,
                        requested_time: timeVal,
                        notes: body.notes ?? null,
                        status: 'pending',
                        public_token_used: token,
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const bt = `beauty.rex_${fn}_${pn}_beauty_booking_requests`;
        await postgres.query(
            `INSERT INTO ${bt}
             (id, name, phone, email, service_id, requested_date, requested_time, notes, status, public_token_used)
             VALUES ($1,$2,$3,$4,$5,$6,$7::time,$8,'pending',$9)`,
            [
                uuidv4(),
                body.name,
                body.phone,
                body.email ?? null,
                pgUuidOrNull(body.service_id),
                body.requested_date,
                timeVal,
                body.notes ?? null,
                token,
            ],
            { firmNr: firmNr.padStart(3, '0'), periodNr: periodNr.padStart(2, '0') }
        );
    },

    async listBookingRequests(): Promise<BeautyBookingRequest[]> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const rows = await postgrest.get<BeautyBookingRequest[]>(
                `/rex_${fn}_${pn}_beauty_booking_requests`,
                { select: '*', status: 'eq.pending', order: 'created_at.desc', limit: 500 },
                { schema: 'beauty' }
            );
            return rows;
        }
        const t = postgres.getMovementTableName('beauty_booking_requests', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} WHERE status = 'pending' ORDER BY created_at DESC`
        );
        return rows;
    },

    async approveBookingRequest(
        requestId: string,
        opts: { customerId?: string; specialistId?: string; userId?: string }
    ): Promise<string> {
        const bt = postgres.getMovementTableName('beauty_booking_requests', 'beauty');
        let req: BeautyBookingRequest | null = null;
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const rows = await postgrest.get<BeautyBookingRequest[]>(
                `/rex_${fn}_${pn}_beauty_booking_requests`,
                { select: '*', id: `eq.${requestId}`, limit: 1 },
                { schema: 'beauty' }
            );
            req = rows[0] ?? null;
        } else {
            const { rows } = await postgres.query(`SELECT * FROM ${bt} WHERE id = $1`, [requestId]);
            req = (rows[0] as BeautyBookingRequest | undefined) ?? null;
        }
        if (!req) throw new Error('Talep bulunamadı');

        let customerId = opts.customerId ?? null;
        if (!customerId) {
            if (shouldUseTenantPostgrestApi()) {
                const { postgrest } = await import('./api/postgrestClient');
                const fn = erpFirmNrForRow();
                const found = await postgrest.get<{ id: string }[]>(
                    `/rex_${fn}_customers`,
                    {
                        select: 'id',
                        phone: `eq.${String(req.phone ?? '').trim()}`,
                        limit: 1,
                    },
                    { schema: 'public' }
                );
                if (found[0]?.id) {
                    customerId = found[0].id;
                } else {
                    customerId = await beautyService.createCustomer({
                        name: req.name,
                        phone: req.phone,
                        email: req.email ?? undefined,
                    });
                }
            } else {
                const ct = postgres.getCardTableName('customers');
                const found = await postgres.query(
                    `SELECT id FROM ${ct} WHERE phone = $1 LIMIT 1`,
                    [req.phone]
                );
                if (found.rows[0]) {
                    customerId = found.rows[0].id;
                } else {
                    customerId = await beautyService.createCustomer({
                        name: req.name,
                        phone: req.phone,
                        email: req.email ?? undefined,
                    });
                }
            }
        }

        const svc = postgres.getCardTableName('beauty_services', 'beauty');
        const svcFirm = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');
        const fn = String(ERP_SETTINGS.firmNr ?? '001').trim();
        let price = 0;
        let duration = 30;
        if (req.service_id) {
            const pr = await postgres.query(`SELECT price, duration_min FROM ${svc} WHERE id = $1`, [req.service_id]);
            if (pr.rows[0]) {
                price = Number(pr.rows[0].price ?? 0);
                duration = Number(pr.rows[0].duration_min ?? 30);
            } else {
                const pr2 = await postgres.query(
                    `SELECT unit_price AS price, unit FROM ${svcFirm} WHERE id = $1 AND firm_nr = $2`,
                    [req.service_id, fn]
                );
                if (pr2.rows[0]) {
                    price = Number(pr2.rows[0].price ?? 0);
                    duration = inferDurationMinFromUnit(pr2.rows[0].unit);
                } else {
                    const pr3 = await postgres.query(
                        `SELECT price, unit FROM ${prodTbl}
                         WHERE id = $1 AND firm_nr = $2 AND is_active = true
                           AND (
                             LOWER(TRIM(COALESCE(material_type, ''))) = 'service'
                             OR LOWER(TRIM(COALESCE(materialtype, ''))) = 'service'
                           )`,
                        [req.service_id, fn]
                    );
                    if (pr3.rows[0]) {
                        price = Number(pr3.rows[0].price ?? 0);
                        duration = inferDurationMinFromUnit(pr3.rows[0].unit);
                    }
                }
            }
        }

        const apptId = await beautyService.createAppointment({
            customer_id: customerId!,
            service_id: req.service_id,
            staff_id: opts.specialistId,
            date: req.requested_date,
            time: req.requested_time ? String(req.requested_time).slice(0, 5) : '09:00',
            duration,
            total_price: price,
            status: AppointmentStatus.SCHEDULED,
            booking_channel: 'online',
            notes: req.notes ?? undefined,
        });

        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.patch(
                `/rex_${fn}_${pn}_beauty_booking_requests?id=eq.${encodeURIComponent(requestId)}`,
                {
                    status: 'approved',
                    processed_appointment_id: apptId,
                },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
        } else {
            await postgres.query(
                `UPDATE ${bt} SET status = 'approved', processed_appointment_id = $2 WHERE id = $1`,
                [requestId, apptId]
            );
        }
        await beautyService.appendAuditLog('beauty_booking_requests', 'approve', requestId, opts.userId ?? null, {
            appointment_id: apptId,
        });
        return apptId;
    },

    async listWaitlist(): Promise<BeautyWaitlistEntry[]> {
        const t = postgres.getMovementTableName('beauty_waitlist', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} WHERE status = 'active' ORDER BY created_at DESC`
        );
        return rows;
    },

    async addWaitlistEntry(row: Partial<BeautyWaitlistEntry>): Promise<string> {
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_waitlist`,
                [
                    {
                        id,
                        customer_id: pgUuidOrNull(row.customer_id),
                        service_id: pgUuidOrNull(row.service_id),
                        specialist_id: pgUuidOrNull(row.specialist_id),
                        preferred_date_from: pgDateOrNull(row.preferred_date_from),
                        preferred_date_to: pgDateOrNull(row.preferred_date_to),
                        notes: row.notes ?? null,
                        status: 'active',
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        const t = postgres.getMovementTableName('beauty_waitlist', 'beauty');
        await postgres.query(
            `INSERT INTO ${t}
             (id, customer_id, service_id, specialist_id, preferred_date_from, preferred_date_to, notes, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'active')`,
            [
                id,
                pgUuidOrNull(row.customer_id),
                pgUuidOrNull(row.service_id),
                pgUuidOrNull(row.specialist_id),
                pgDateOrNull(row.preferred_date_from),
                pgDateOrNull(row.preferred_date_to),
                row.notes ?? null,
            ]
        );
        return id;
    },

    async enqueueAppointmentReminders(_hoursBefore: number): Promise<number> {
        const ps = await beautyService.getPortalSettings();
        const ch = (ps?.default_reminder_channel || 'sms').toString().toLowerCase();
        const channels =
            ch === 'both' ? (['sms', 'whatsapp'] as const) : ch === 'whatsapp' ? (['whatsapp'] as const) : (['sms'] as const);
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            const targetDate = new Date();
            targetDate.setDate(targetDate.getDate() + 1);
            const tomorrowYmd = targetDate.toISOString().slice(0, 10);
            const rows = await postgrest.get<{ id: string }[]>(
                `/rex_${fn}_${pn}_beauty_appointments`,
                {
                    select: 'id',
                    status: 'in.(scheduled,confirmed)',
                    appointment_date: `eq.${tomorrowYmd}`,
                    reminder_sent_at: 'is.null',
                    limit: 3000,
                },
                { schema: 'beauty' }
            );
            let n = 0;
            for (const r of rows) {
                if (!r?.id) continue;
                for (const channel of channels) {
                    await postgrest.post(
                        `/rex_${fn}_${pn}_beauty_notification_queue`,
                        [{
                            id: uuidv4(),
                            appointment_id: r.id,
                            channel,
                            status: 'pending',
                            payload_json: {},
                            scheduled_at: new Date().toISOString(),
                        }],
                        { schema: 'beauty', prefer: 'return=minimal' }
                    );
                    n++;
                }
                await postgrest.patch(
                    `/rex_${fn}_${pn}_beauty_appointments?id=eq.${encodeURIComponent(r.id)}`,
                    { reminder_sent_at: new Date().toISOString() },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return n;
        }
        const apt = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const q = postgres.getMovementTableName('beauty_notification_queue', 'beauty');

        const { rows } = await postgres.query(`
            SELECT id FROM ${apt}
            WHERE status IN ('scheduled','confirmed')
              AND appointment_date = CURRENT_DATE + INTERVAL '1 day'
              AND reminder_sent_at IS NULL
        `);
        let n = 0;
        for (const r of rows as { id: string }[]) {
            for (const channel of channels) {
                await postgres.query(
                    `INSERT INTO ${q} (id, appointment_id, channel, status, payload_json, scheduled_at)
                     VALUES ($1,$2,$3,'pending', '{}'::jsonb, NOW())`,
                    [uuidv4(), r.id, channel]
                );
                n++;
            }
            await postgres.query(
                `UPDATE ${apt} SET reminder_sent_at = NOW() WHERE id = $1`,
                [r.id]
            );
        }
        return n;
    },

    async listNotificationQueue(limit = 50): Promise<{ id: string; appointment_id?: string; channel: string; status: string }[]> {
        const t = postgres.getMovementTableName('beauty_notification_queue', 'beauty');
        const { rows } = await postgres.query(
            `SELECT id, appointment_id, channel, status FROM ${t} ORDER BY created_at DESC LIMIT $1`,
            [limit]
        );
        return rows;
    },

    async markNotificationSent(id: string): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.patch(
                `/rex_${fn}_${pn}_beauty_notification_queue?id=eq.${encodeURIComponent(id)}`,
                { status: 'sent', sent_at: new Date().toISOString() },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getMovementTableName('beauty_notification_queue', 'beauty');
        await postgres.query(
            `UPDATE ${t} SET status = 'sent', sent_at = NOW() WHERE id = $1`,
            [id]
        );
    },

    async listConsentTemplates(): Promise<BeautyConsentTemplate[]> {
        const t = postgres.getCardTableName('beauty_consent_templates', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} ORDER BY sort_order, title`);
        return rows;
    },

    async saveConsentTemplate(row: Partial<BeautyConsentTemplate> & { title: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                title: row.title,
                body_html: row.body_html ?? null,
                is_active: row.is_active ?? true,
                sort_order: row.sort_order ?? 0,
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_consent_templates`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_consent_templates?id=eq.${encodeURIComponent(id)}`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_consent_templates`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_consent_templates', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, title, body_html, is_active, sort_order, created_at)
             VALUES ($1,$2,$3,COALESCE($4,true),COALESCE($5,0),NOW())
             ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, body_html=EXCLUDED.body_html,
               is_active=EXCLUDED.is_active, sort_order=EXCLUDED.sort_order`,
            [id, row.title, row.body_html ?? null, row.is_active, row.sort_order ?? 0]
        );
        return id;
    },

    async listCorporateAccounts(): Promise<BeautyCorporateAccount[]> {
        const t = postgres.getCardTableName('beauty_corporate_accounts', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} ORDER BY name`);
        return rows;
    },

    async saveCorporateAccount(row: Partial<BeautyCorporateAccount> & { name: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                name: row.name,
                tax_nr: row.tax_nr ?? null,
                discount_pct: row.discount_pct ?? 0,
                notes: row.notes ?? null,
                is_active: row.is_active ?? true,
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_corporate_accounts`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_corporate_accounts?id=eq.${encodeURIComponent(id)}`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_corporate_accounts`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_corporate_accounts', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, name, tax_nr, discount_pct, notes, is_active, created_at)
             VALUES ($1,$2,$3,$4,$5,COALESCE($6,true),NOW())
             ON CONFLICT (id) DO UPDATE SET
               name=EXCLUDED.name, tax_nr=EXCLUDED.tax_nr, discount_pct=EXCLUDED.discount_pct,
               notes=EXCLUDED.notes, is_active=EXCLUDED.is_active`,
            [id, row.name, row.tax_nr ?? null, row.discount_pct ?? 0, row.notes ?? null, row.is_active]
        );
        return id;
    },

    async listMemberships(): Promise<BeautyMembership[]> {
        const t = postgres.getCardTableName('beauty_memberships', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} WHERE is_active = true ORDER BY name`);
        return rows;
    },

    async createMembershipSubscription(customerId: string, membershipId: string): Promise<string> {
        const id = uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_membership_subscriptions`,
                [
                    {
                        id,
                        customer_id: customerId,
                        membership_id: membershipId,
                        start_date: new Date().toISOString().slice(0, 10),
                        status: 'active',
                        auto_renew: false,
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
        } else {
            const t = postgres.getMovementTableName('beauty_membership_subscriptions', 'beauty');
            await postgres.query(
                `INSERT INTO ${t} (id, customer_id, membership_id, start_date, status, auto_renew)
                 VALUES ($1,$2,$3,CURRENT_DATE,'active',false)`,
                [id, customerId, membershipId]
            );
        }
        await beautyService.appendAuditLog('beauty_membership_subscriptions', 'create', id, null, {
            customer_id: customerId,
            membership_id: membershipId,
        });
        return id;
    },

    async saveMembership(row: Partial<BeautyMembership> & { name: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                name: row.name,
                monthly_price: row.monthly_price ?? 0,
                session_credit: row.session_credit ?? 0,
                benefits_json: row.benefits_json ?? {},
                is_active: row.is_active ?? true,
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_memberships`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_memberships?id=eq.${encodeURIComponent(id)}`,
                    { ...payload, updated_at: new Date().toISOString() },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_memberships`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_memberships', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, name, monthly_price, session_credit, benefits_json, is_active, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5::jsonb,COALESCE($6,true),NOW(),NOW())
             ON CONFLICT (id) DO UPDATE SET
               name=EXCLUDED.name, monthly_price=EXCLUDED.monthly_price, session_credit=EXCLUDED.session_credit,
               benefits_json=EXCLUDED.benefits_json, is_active=EXCLUDED.is_active, updated_at=NOW()`,
            [id, row.name, row.monthly_price ?? 0, row.session_credit ?? 0, JSON.stringify(row.benefits_json ?? {}), row.is_active]
        );
        return id;
    },

    async listMarketingCampaigns(): Promise<BeautyMarketingCampaign[]> {
        const t = postgres.getCardTableName('beauty_marketing_campaigns', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} ORDER BY created_at DESC`);
        return rows;
    },

    async saveMarketingCampaign(row: Partial<BeautyMarketingCampaign> & { name: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                name: row.name,
                channel: row.channel ?? 'sms',
                segment_filter_json: row.segment_filter_json ?? {},
                message_template: row.message_template ?? null,
                scheduled_at: row.scheduled_at ?? null,
                status: row.status ?? 'draft',
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_marketing_campaigns`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_marketing_campaigns?id=eq.${encodeURIComponent(id)}`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_marketing_campaigns`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_marketing_campaigns', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, name, channel, segment_filter_json, message_template, scheduled_at, status, created_at)
             VALUES ($1,$2,$3,$4::jsonb,$5,$6,COALESCE($7,'draft'),NOW())
             ON CONFLICT (id) DO UPDATE SET
               name=EXCLUDED.name, channel=EXCLUDED.channel, segment_filter_json=EXCLUDED.segment_filter_json,
               message_template=EXCLUDED.message_template, scheduled_at=EXCLUDED.scheduled_at, status=EXCLUDED.status`,
            [
                id,
                row.name,
                row.channel ?? 'sms',
                JSON.stringify(row.segment_filter_json ?? {}),
                row.message_template ?? null,
                row.scheduled_at ?? null,
                row.status ?? 'draft',
            ]
        );
        return id;
    },

    async getIntegrationSettings(): Promise<BeautyIntegrationSettings | null> {
        const t = postgres.getCardTableName('beauty_integration_settings', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} WHERE id = 1`);
        return rows[0] ?? null;
    },

    async updateIntegrationSettings(data: Partial<BeautyIntegrationSettings>): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const ext = data.external_calendar_json ?? {};
            const rows = await postgrest.get<{ id: number }[]>(
                `/rex_${fn}_beauty_integration_settings`,
                { select: 'id', id: 'eq.1', limit: 1 },
                { schema: 'beauty' }
            );
            if (!rows[0]) {
                await postgrest.post(
                    `/rex_${fn}_beauty_integration_settings`,
                    [
                        {
                            id: 1,
                            google_calendar_id: data.google_calendar_id ?? null,
                            external_calendar_json: ext,
                        },
                    ],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
                return;
            }
            const patchBody = stripUndefinedFields({
                google_calendar_id: data.google_calendar_id,
                external_calendar_json: data.external_calendar_json,
                updated_at: new Date().toISOString(),
            });
            await postgrest.patch(
                `/rex_${fn}_beauty_integration_settings?id=eq.1`,
                patchBody,
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_integration_settings', 'beauty');
        const cur = await postgres.query(`SELECT id FROM ${t} WHERE id = 1`);
        const ext = JSON.stringify(data.external_calendar_json ?? {});
        if (!cur.rows[0]) {
            await postgres.query(
                `INSERT INTO ${t} (id, google_calendar_id, external_calendar_json, updated_at)
                 VALUES (1, $1, $2::jsonb, NOW())`,
                [data.google_calendar_id ?? null, ext]
            );
            return;
        }
        await postgres.query(
            `UPDATE ${t} SET
               google_calendar_id = COALESCE($1, google_calendar_id),
               external_calendar_json = COALESCE($2::jsonb, external_calendar_json),
               updated_at = NOW()
             WHERE id = 1`,
            [data.google_calendar_id ?? null, ext]
        );
    },

    async getCustomerHealth(customerId: string): Promise<BeautyCustomerHealth | null> {
        const t = postgres.getCardTableName('beauty_customer_health', 'beauty');
        const { rows } = await postgres.query(`SELECT * FROM ${t} WHERE customer_id = $1`, [customerId]);
        return rows[0] ?? null;
    },

    async saveCustomerHealth(customerId: string, data: Partial<BeautyCustomerHealth>): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const rows = await postgrest.get<{ customer_id: string }[]>(
                `/rex_${fn}_beauty_customer_health`,
                { select: 'customer_id', customer_id: `eq.${customerId}`, limit: 1 },
                { schema: 'beauty' }
            );
            const payload = {
                customer_id: customerId,
                allergies: data.allergies ?? null,
                medications: data.medications ?? null,
                pregnancy: data.pregnancy ?? false,
                chronic_notes: data.chronic_notes ?? null,
                warnings_banner: data.warnings_banner ?? null,
                kvkk_consent_at: data.kvkk_consent_at ?? null,
            };
            if (rows[0]) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_customer_health?customer_id=eq.${encodeURIComponent(customerId)}`,
                    { ...payload, updated_at: new Date().toISOString() },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_customer_health`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return;
        }
        const t = postgres.getCardTableName('beauty_customer_health', 'beauty');
        await postgres.query(
            `INSERT INTO ${t}
             (customer_id, allergies, medications, pregnancy, chronic_notes, warnings_banner, kvkk_consent_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
             ON CONFLICT (customer_id) DO UPDATE SET
               allergies=EXCLUDED.allergies, medications=EXCLUDED.medications, pregnancy=EXCLUDED.pregnancy,
               chronic_notes=EXCLUDED.chronic_notes, warnings_banner=EXCLUDED.warnings_banner,
               kvkk_consent_at=COALESCE(EXCLUDED.kvkk_consent_at, kvkk_consent_at),
               updated_at=NOW()`,
            [
                customerId,
                data.allergies ?? null,
                data.medications ?? null,
                data.pregnancy ?? false,
                data.chronic_notes ?? null,
                data.warnings_banner ?? null,
                data.kvkk_consent_at ?? null,
            ]
        );
    },

    async listServiceConsumables(serviceId?: string): Promise<BeautyServiceConsumableRow[]> {
        const t = postgres.getCardTableName('beauty_service_consumables', 'beauty');
        const p = postgres.getCardTableName('products');
        const q = serviceId
            ? `SELECT c.id, c.service_id, c.product_id, c.qty_per_service, c.created_at,
                      pr.name AS product_name, pr.unit AS product_unit
               FROM ${t} c
               LEFT JOIN ${p} pr ON pr.id = c.product_id
               WHERE c.service_id = $1 ORDER BY c.created_at`
            : `SELECT c.id, c.service_id, c.product_id, c.qty_per_service, c.created_at,
                      pr.name AS product_name, pr.unit AS product_unit
               FROM ${t} c
               LEFT JOIN ${p} pr ON pr.id = c.product_id
               ORDER BY c.created_at`;
        const { rows } = serviceId
            ? await postgres.query(q, [serviceId])
            : await postgres.query(q);
        return rows;
    },

    async setServiceConsumable(row: { service_id: string; product_id: string; qty_per_service: number }): Promise<string> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const rows = await postgrest.get<{ id: string }[]>(
                `/rex_${fn}_beauty_service_consumables`,
                {
                    select: 'id',
                    service_id: `eq.${row.service_id}`,
                    product_id: `eq.${row.product_id}`,
                    limit: 1,
                },
                { schema: 'beauty' }
            );
            if (rows[0]?.id) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_service_consumables?id=eq.${encodeURIComponent(rows[0].id)}`,
                    { qty_per_service: row.qty_per_service },
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
                return rows[0].id;
            }
            const id = uuidv4();
            await postgrest.post(
                `/rex_${fn}_beauty_service_consumables`,
                [{
                    id,
                    service_id: row.service_id,
                    product_id: row.product_id,
                    qty_per_service: row.qty_per_service,
                }],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        const t = postgres.getCardTableName('beauty_service_consumables', 'beauty');
        const dup = await postgres.query(
            `SELECT id FROM ${t} WHERE service_id = $1 AND product_id = $2 LIMIT 1`,
            [row.service_id, row.product_id]
        );
        if (dup.rows[0]?.id) {
            await postgres.query(
                `UPDATE ${t} SET qty_per_service = $2 WHERE id = $1`,
                [dup.rows[0].id, row.qty_per_service]
            );
            return dup.rows[0].id as string;
        }
        const id = uuidv4();
        await postgres.query(
            `INSERT INTO ${t} (id, service_id, product_id, qty_per_service) VALUES ($1,$2,$3,$4)`,
            [id, row.service_id, row.product_id, row.qty_per_service]
        );
        return id;
    },

    async updateServiceConsumable(id: string, qty_per_service: number): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.patch(
                `/rex_${fn}_beauty_service_consumables?id=eq.${encodeURIComponent(id)}`,
                { qty_per_service },
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_service_consumables', 'beauty');
        await postgres.query(`UPDATE ${t} SET qty_per_service = $2 WHERE id = $1`, [id, qty_per_service]);
    },

    async deleteServiceConsumable(id: string): Promise<void> {
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            await postgrest.delete(
                `/rex_${fn}_beauty_service_consumables?id=eq.${encodeURIComponent(id)}`,
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return;
        }
        const t = postgres.getCardTableName('beauty_service_consumables', 'beauty');
        await postgres.query(`DELETE FROM ${t} WHERE id = $1`, [id]);
    },

    async listProductBatches(productId?: string): Promise<BeautyProductBatch[]> {
        const t = postgres.getCardTableName('beauty_product_batches', 'beauty');
        const { rows } = productId
            ? await postgres.query(`SELECT * FROM ${t} WHERE product_id = $1 ORDER BY expiry_date NULLS LAST`, [productId])
            : await postgres.query(`SELECT * FROM ${t} ORDER BY expiry_date NULLS LAST`);
        return rows;
    },

    async saveProductBatch(row: Partial<BeautyProductBatch> & { product_id: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const payload = {
                id,
                product_id: row.product_id,
                lot_code: row.lot_code ?? null,
                expiry_date: row.expiry_date ?? null,
                qty: row.qty ?? 0,
                barcode: row.barcode ?? null,
            };
            if (await postgrestRowExists(`/rex_${fn}_beauty_product_batches`, 'beauty', id)) {
                await postgrest.patch(
                    `/rex_${fn}_beauty_product_batches?id=eq.${encodeURIComponent(id)}`,
                    payload,
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            } else {
                await postgrest.post(
                    `/rex_${fn}_beauty_product_batches`,
                    [payload],
                    { schema: 'beauty', prefer: 'return=minimal' }
                );
            }
            return id;
        }
        const t = postgres.getCardTableName('beauty_product_batches', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, product_id, lot_code, expiry_date, qty, barcode, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,NOW())
             ON CONFLICT (id) DO UPDATE SET
               lot_code=EXCLUDED.lot_code, expiry_date=EXCLUDED.expiry_date, qty=EXCLUDED.qty, barcode=EXCLUDED.barcode`,
            [
                id,
                row.product_id,
                row.lot_code ?? null,
                row.expiry_date ?? null,
                row.qty ?? 0,
                row.barcode ?? null,
            ]
        );
        return id;
    },

    async listClinicalNotesForAppointment(appointmentId: string): Promise<BeautyClinicalNote[]> {
        const t = postgres.getMovementTableName('beauty_clinical_notes', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} WHERE appointment_id = $1 ORDER BY created_at DESC`,
            [appointmentId]
        );
        return rows;
    },

    async saveClinicalNote(row: Partial<BeautyClinicalNote> & { appointment_id: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_clinical_notes`,
                [
                    {
                        id,
                        appointment_id: row.appointment_id,
                        customer_id: pgUuidOrNull(row.customer_id),
                        subjective: row.subjective ?? null,
                        objective: row.objective ?? null,
                        assessment: row.assessment ?? null,
                        plan: row.plan ?? null,
                        extra_json: row.extra_json ?? {},
                        created_by: pgUuidOrNull(row.created_by),
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        const t = postgres.getMovementTableName('beauty_clinical_notes', 'beauty');
        await postgres.query(
            `INSERT INTO ${t}
             (id, appointment_id, customer_id, subjective, objective, assessment, plan, extra_json, created_by, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,NOW())`,
            [
                id,
                row.appointment_id,
                pgUuidOrNull(row.customer_id),
                row.subjective ?? null,
                row.objective ?? null,
                row.assessment ?? null,
                row.plan ?? null,
                JSON.stringify(row.extra_json ?? {}),
                pgUuidOrNull(row.created_by),
            ]
        );
        return id;
    },

    async listPatientPhotos(customerId: string): Promise<BeautyPatientPhoto[]> {
        const t = postgres.getMovementTableName('beauty_patient_photos', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} WHERE customer_id = $1 ORDER BY created_at DESC`,
            [customerId]
        );
        return rows;
    },

    async addPatientPhoto(row: Partial<BeautyPatientPhoto> & { customer_id: string; storage_url: string }): Promise<string> {
        const id = row.id ?? uuidv4();
        if (shouldUseTenantPostgrestApi()) {
            const { postgrest } = await import('./api/postgrestClient');
            const fn = erpFirmNrForRow();
            const pn = erpPeriodNrForRow();
            await postgrest.post(
                `/rex_${fn}_${pn}_beauty_patient_photos`,
                [
                    {
                        id,
                        customer_id: row.customer_id,
                        appointment_id: pgUuidOrNull(row.appointment_id),
                        kind: row.kind ?? 'before',
                        storage_url: row.storage_url,
                        caption: row.caption ?? null,
                        taken_at: row.taken_at ?? null,
                    },
                ],
                { schema: 'beauty', prefer: 'return=minimal' }
            );
            return id;
        }
        const t = postgres.getMovementTableName('beauty_patient_photos', 'beauty');
        await postgres.query(
            `INSERT INTO ${t} (id, customer_id, appointment_id, kind, storage_url, caption, taken_at, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
            [
                id,
                row.customer_id,
                pgUuidOrNull(row.appointment_id),
                row.kind ?? 'before',
                row.storage_url,
                row.caption ?? null,
                row.taken_at ?? null,
            ]
        );
        return id;
    },

    async listAuditLog(limit = 100): Promise<BeautyAuditLogEntry[]> {
        const t = postgres.getMovementTableName('beauty_audit_log', 'beauty');
        const { rows } = await postgres.query(
            `SELECT * FROM ${t} ORDER BY created_at DESC LIMIT $1`,
            [limit]
        );
        return rows;
    },

    async applyConsumableDeductionForAppointment(appointmentId: string): Promise<void> {
        const apt = await beautyService.getAppointmentById(appointmentId);
        if (!apt?.service_id) return;
        const lines = await beautyService.listServiceConsumables(apt.service_id);
        if (!lines.length) return;
        const logT = postgres.getMovementTableName('beauty_consumable_usage_log', 'beauty');
        const batchT = postgres.getCardTableName('beauty_product_batches', 'beauty');
        const prodT = postgres.getCardTableName('products');
        for (const line of lines) {
            const qty = Number(line.qty_per_service ?? 1);
            await postgres.query(
                `INSERT INTO ${logT} (id, appointment_id, product_id, qty) VALUES ($1,$2,$3,$4)`,
                [uuidv4(), appointmentId, line.product_id, qty]
            );
            const batches = await postgres.query(
                `SELECT id, qty FROM ${batchT} WHERE product_id = $1 AND qty > 0 ORDER BY expiry_date NULLS LAST LIMIT 1`,
                [line.product_id]
            );
            const b = batches.rows[0] as { id: string; qty: number } | undefined;
            if (b) {
                const next = Math.max(0, Number(b.qty) - qty);
                await postgres.query(`UPDATE ${batchT} SET qty = $1 WHERE id = $2`, [next, b.id]);
            }
            try {
                await postgres.query(
                    `UPDATE ${prodT} SET stock = COALESCE(stock,0) - $2::numeric WHERE id = $1`,
                    [line.product_id, qty]
                );
            } catch {
                /* ürün tablosu yoksa atla */
            }
        }
        await beautyService.appendAuditLog('beauty_appointments', 'consumable_deduct', appointmentId, null, {
            service_id: apt.service_id,
        });
    },

    /**
     * Bir randevu tamamlandığında veya paket hizmeti kullanıldığında
     * `beauty_package_purchases.used_sessions` alanını artırır / azaltır.
     *
     * Kök sebep (D2): `used_sessions` hiç artırılmıyordu — bu fonksiyon eksik
     * parçayı doldurur.
     *
     * Idempotency: `beauty_session_logs` tablosu (master şemada zaten var)
     * her (package_purchase_id, appointment_id) çifti için tek bir log satırı
     * tutar. delta=+1 ile aynı appointment için ikinci kez çağrıldır
     * "zaten tüketilmiş" sayılır, used_sessions iki kez artırılmaz. delta=-1
     * ile çağrıldığında log silinir; böylece tekrar completed yapılırsa
     * tekrar tüketim uygulanabilir.
     *
     * Güvenli sınırlar:
     *   - delta=+1 → used_sessions += 1 (total_sessions'ı aşamaz)
     *   - delta=-1 → used_sessions -= 1 (0'ın altına inemez)
     *   - Paket bulunamazsa veya customer_id uyuşmazsa sessizce no-op.
     */
    async consumeBeautyPackageSession(params: {
        packagePurchaseId: string;
        appointmentId: string;
        delta?: 1 | -1;
    }): Promise<{ ok: boolean; newUsedSessions?: number; newRemainingSessions?: number; error?: string }> {
        const delta: 1 | -1 = params.delta === -1 ? -1 : 1;
        const apt = await beautyService.getAppointmentById(params.appointmentId);
        const saleTable = postgres.getMovementTableName('beauty_package_purchases', 'beauty');
        const sessionLogT = postgres.getMovementTableName('beauty_session_logs', 'beauty');
        try {
            const { rows: prow } = await postgres.query(
                `SELECT id, customer_id, total_sessions, used_sessions, remaining_sessions, status
                 FROM ${saleTable} WHERE id = $1`,
                [params.packagePurchaseId]
            );
            const purchase = prow[0] as Record<string, unknown> | undefined;
            if (!purchase) {
                return { ok: false, error: 'Paket satış kaydı bulunamadı' };
            }
            // Müşteri doğrulaması — yanlış pakete tüketim yazılmasın
            if (apt) {
                const aptCust = String(apt.customer_id ?? apt.client_id ?? '').trim();
                const pkgCust = String(purchase.customer_id ?? '').trim();
                if (aptCust && pkgCust && aptCust !== pkgCust) {
                    return { ok: false, error: 'Randevu ve paket farklı müşterilere ait' };
                }
            }
            const total = Math.max(0, Math.round(Number(purchase.total_sessions ?? 0)));
            let used = Math.max(0, Math.round(Number(purchase.used_sessions ?? 0)));

            // İdempotency: aynı appointment için mevcut log var mı?
            const { rows: logRows } = await postgres.query(
                `SELECT id FROM ${sessionLogT}
                  WHERE package_purchase_id = $1
                    AND appointment_id     = $2
                  LIMIT 1`,
                [params.packagePurchaseId, params.appointmentId]
            );
            const existingLog = logRows[0] as { id: string } | undefined;

            if (delta === 1) {
                if (existingLog) {
                    // Zaten tüketilmiş — no-op (idempotent)
                    return {
                        ok: true,
                        newUsedSessions: used,
                        newRemainingSessions: Math.max(0, total - used),
                    };
                }
                if (used >= total) {
                    return { ok: false, error: 'Paket seansları tükenmiş', newUsedSessions: used };
                }
                used = used + 1;

                // Önce log INSERT yap — başarısız olursa UPDATE'e hiç gitme.
                let newLogId: string;
                try {
                    const newId = uuidv4();
                    await postgres.query(
                        `INSERT INTO ${sessionLogT} (id, package_purchase_id, appointment_id, session_number, recorded_at)
                         VALUES ($1, $2, $3, $4, NOW())`,
                        [newId, params.packagePurchaseId, params.appointmentId, used]
                    );
                    newLogId = newId;
                } catch (e: unknown) {
                    return { ok: false, error: `Log insert başarısız: ${e instanceof Error ? e.message : String(e)}` };
                }

                // Sonra UPDATE — başarısız olursa log'u geri al (DELETE).
                const remaining = Math.max(0, total - used);
                try {
                    await postgres.query(
                        `UPDATE ${saleTable}
                            SET used_sessions = $2,
                                remaining_sessions = $3,
                                updated_at = NOW()
                          WHERE id = $1`,
                        [params.packagePurchaseId, used, remaining]
                    );
                } catch (e: unknown) {
                    // Rollback: yazılan log'u geri al; bakiye tutarlı kalsın.
                    try {
                        await postgres.query(
                            `DELETE FROM ${sessionLogT} WHERE id = $1`,
                            [newLogId]
                        );
                    } catch (rbErr) {
                        console.warn('[consumeBeautyPackageSession] log rollback delete failed:', rbErr);
                    }
                    return {
                        ok: false,
                        error: `Update başarısız, log rollback yapıldı: ${e instanceof Error ? e.message : String(e)}`,
                    };
                }

                return {
                    ok: true,
                    newUsedSessions: used,
                    newRemainingSessions: remaining,
                };
            }

            // delta === -1: geri al
            if (!existingLog) {
                // Hiç tüketilmemiş — geri alınacak bir şey yok
                return {
                    ok: true,
                    newUsedSessions: used,
                    newRemainingSessions: Math.max(0, total - used),
                };
            }
            used = Math.max(0, used - 1);

            // Önce log DELETE — başarısız olursa bakiye düşürme.
            try {
                await postgres.query(
                    `DELETE FROM ${sessionLogT} WHERE id = $1`,
                    [existingLog.id]
                );
            } catch (e: unknown) {
                return { ok: false, error: `Log delete başarısız: ${e instanceof Error ? e.message : String(e)}` };
            }

            // Sonra UPDATE — başarısız olursa log'u geri ekle (INSERT).
            const remaining = Math.max(0, total - used);
            try {
                await postgres.query(
                    `UPDATE ${saleTable}
                        SET used_sessions = $2,
                            remaining_sessions = $3,
                            updated_at = NOW()
                      WHERE id = $1`,
                    [params.packagePurchaseId, used, remaining]
                );
            } catch (e: unknown) {
                // Rollback: silinen log'u geri yaz (eski id ile).
                try {
                    await postgres.query(
                        `INSERT INTO ${sessionLogT} (id, package_purchase_id, appointment_id, session_number, recorded_at)
                         VALUES ($1, $2, $3, $4, NOW())`,
                        [existingLog.id, params.packagePurchaseId, params.appointmentId, used + 1]
                    );
                } catch (rbErr) {
                    console.warn('[consumeBeautyPackageSession] log rollback insert failed:', rbErr);
                }
                return {
                    ok: false,
                    error: `Update başarısız, log rollback yapıldı: ${e instanceof Error ? e.message : String(e)}`,
                };
            }

            return {
                ok: true,
                newUsedSessions: used,
                newRemainingSessions: remaining,
            };
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            console.warn('[consumeBeautyPackageSession] failed:', msg);
            return { ok: false, error: msg };
        }
    },

    async getSurveyResultsReport(
        startYmd: string,
        endYmd: string,
        opts?: { surveyId?: string | null; lang?: SatisfactionLangCode },
    ): Promise<BeautySurveyResultsReport> {
        const empty: BeautySurveyResultsReport = {
            start_ymd: startYmd,
            end_ymd: endYmd,
            survey_options: [],
            selected_survey_id: opts?.surveyId ?? null,
            summary: {
                response_count: 0,
                avg_overall_rating: 0,
                would_recommend_count: 0,
                would_recommend_pct: 0,
                completed_appointments: 0,
                response_rate_pct: 0,
                legacy_avg_service: null,
                legacy_avg_staff: null,
                legacy_avg_cleanliness: null,
            },
            question_stats: [],
            responses: [],
        };
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
            return empty;
        }
        const lang = opts?.lang ?? 'tr';
        const surveyFilter = opts?.surveyId?.trim() || null;

        const surveyOptions = await beautyService.getSatisfactionSurveys();

        let rawRows: Array<
            BeautyCustomerFeedback & {
                customer_name?: string;
                customer_phone?: string | null;
                appointment_date?: string | null;
                appointment_time?: string | null;
                specialist_name?: string | null;
                service_name?: string | null;
                survey_name?: string | null;
                survey_answers?: unknown;
            }
        >;
        let completedAppointments: number;

        const pgCtx = await buildSurveyFeedbackContextPostgrest(start, end, surveyFilter);
        if (pgCtx) {
            rawRows = pgCtx.enriched;
            completedAppointments = pgCtx.completedTotal;
        } else if (surveyReportBlocksSqlFallback()) {
            return empty;
        } else {
            const fbTable = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
            const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
            const custTable = postgres.getCardTableName('customers');
            const surveyTable = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
            const spTable = postgres.getCardTableName('beauty_specialists', 'beauty');
            const bsTable = postgres.getCardTableName('beauty_services', 'beauty');
            const rsTable = postgres.getCardTableName('services');
            const prodTbl = postgres.getCardTableName('products');
            const fn = erpFirmNrForRow();

            const fbParams: unknown[] = [start, end, fn];
            let surveySql = '';
            if (surveyFilter) {
                fbParams.push(surveyFilter);
                surveySql = ` AND f.survey_id = $${fbParams.length}::uuid`;
            }

            const [fbRes, completedRes] = await Promise.all([
                postgres.query(
                    `SELECT
                       f.*,
                       c.name AS customer_name,
                       COALESCE(NULLIF(TRIM(c.phone::text), ''), NULLIF(TRIM(c.phone2::text), '')) AS customer_phone,
                       a.appointment_date::text AS appointment_date,
                       to_char(a.appointment_time, 'HH24:MI') AS appointment_time,
                       sv.name AS survey_name,
                       COALESCE(sp.name, u.full_name, u.username) AS specialist_name,
                       COALESCE(bs.name, rs.name, pr.name) AS service_name
                     FROM ${fbTable} f
                     LEFT JOIN ${custTable} c ON f.customer_id = c.id
                     LEFT JOIN ${aptTable} a ON f.appointment_id = a.id
                     LEFT JOIN ${surveyTable} sv ON f.survey_id = sv.id
                     LEFT JOIN ${spTable} sp ON a.specialist_id = sp.id
                     LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = $3
                     LEFT JOIN ${bsTable} bs ON a.service_id = bs.id
                     LEFT JOIN ${rsTable} rs ON a.service_id = rs.id AND rs.firm_nr = $3
                     LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = $3
                     WHERE f.created_at >= $1::date
                       AND f.created_at < ($2::date + INTERVAL '1 day')
                       ${surveySql}
                     ORDER BY f.created_at DESC`,
                    fbParams,
                ),
                postgres.query(
                    `SELECT COUNT(*)::int AS cnt
                     FROM ${aptTable} a
                     WHERE LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                       AND a.appointment_date >= $1::date
                       AND a.appointment_date <= $2::date`,
                    [start, end],
                ),
            ]);

            rawRows = fbRes.rows as typeof rawRows;
            completedAppointments = Number(
                (completedRes.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0,
            );
        }

        const parsedRows = rawRows.map((r) => beautyService.parseFeedbackRow(r));

        const responses: BeautySurveyResponseRow[] = rawRows.map((raw, i) => {
            const r = parsedRows[i];
            return {
                id: String(r.id),
                created_at: String(r.created_at ?? ''),
                customer_id: r.customer_id ?? null,
                customer_name: String(raw.customer_name ?? '').trim() || '—',
                customer_phone: raw.customer_phone?.trim() || null,
                appointment_id: r.appointment_id ?? null,
                appointment_date: raw.appointment_date?.slice(0, 10) ?? null,
                appointment_time: raw.appointment_time?.trim() || null,
                specialist_name: raw.specialist_name?.trim() || null,
                service_name: raw.service_name?.trim() || null,
                overall_rating: Number(r.overall_rating ?? 0),
                would_recommend: Boolean(r.would_recommend),
                comment: r.comment?.trim() || null,
                survey_id: r.survey_id ?? null,
                survey_name: raw.survey_name?.trim() || null,
                survey_answers: Array.isArray(r.survey_answers) ? r.survey_answers : [],
            };
        });

        const responseCount = responses.length;
        const avgOverall =
            responseCount > 0
                ? responses.reduce((s, r) => s + r.overall_rating, 0) / responseCount
                : 0;
        const recommendCount = responses.filter((r) => r.would_recommend).length;
        const recommendPct = responseCount > 0 ? Math.round((recommendCount / responseCount) * 100) : 0;
        const responseRatePct =
            completedAppointments > 0
                ? Math.round((responseCount / completedAppointments) * 100)
                : responseCount > 0
                  ? 100
                  : 0;

        let legacyServiceSum = 0;
        let legacyStaffSum = 0;
        let legacyCleanSum = 0;
        let legacyLegacyCount = 0;
        for (const r of parsedRows) {
            if (r.survey_answers?.length) continue;
            legacyLegacyCount += 1;
            legacyServiceSum += Number(r.service_rating ?? 0);
            legacyStaffSum += Number(r.staff_rating ?? 0);
            legacyCleanSum += Number(r.cleanliness_rating ?? 0);
        }

        const surveyIds = [
            ...new Set(
                responses.map((r) => r.survey_id).filter((id): id is string => Boolean(id?.trim())),
            ),
        ];
        const questionMeta = new Map<
            string,
            { label: string; question_type: string; scale_max: number; sort_order: number }
        >();
        for (const sid of surveyIds) {
            const questions = await beautyService.getSatisfactionQuestions(sid);
            for (const q of questions) {
                const label =
                    q.labels_json[lang] ||
                    q.labels_json.tr ||
                    q.labels_json.en ||
                    Object.values(q.labels_json)[0] ||
                    q.id.slice(0, 8);
                questionMeta.set(q.id, {
                    label,
                    question_type: String(q.question_type ?? 'rating'),
                    scale_max: Number(q.scale_max ?? 5),
                    sort_order: Number(q.sort_order ?? 0),
                });
            }
        }

        type Acc = {
            label: string;
            question_type: string;
            scale_max: number;
            sort_order: number;
            count: number;
            ratingSum: number;
            ratingCount: number;
            ratingBuckets: number[];
            yes: number;
            no: number;
            texts: string[];
        };
        const accMap = new Map<string, Acc>();

        const ensureAcc = (qid: string, fallbackLabel?: string) => {
            let acc = accMap.get(qid);
            if (!acc) {
                const meta = questionMeta.get(qid);
                acc = {
                    label: meta?.label ?? fallbackLabel ?? qid.slice(0, 8),
                    question_type: meta?.question_type ?? 'rating',
                    scale_max: meta?.scale_max ?? 5,
                    sort_order: meta?.sort_order ?? 999,
                    count: 0,
                    ratingSum: 0,
                    ratingCount: 0,
                    ratingBuckets: Array.from({ length: meta?.scale_max ?? 5 }, () => 0),
                    yes: 0,
                    no: 0,
                    texts: [],
                };
                accMap.set(qid, acc);
            }
            return acc;
        };

        for (const row of responses) {
            for (const ans of row.survey_answers) {
                const qid = String(ans.question_id ?? '').trim();
                if (!qid) continue;
                const acc = ensureAcc(qid, ans.label_snapshot);
                acc.count += 1;
                if (typeof ans.rating === 'number' && !Number.isNaN(ans.rating)) {
                    acc.ratingSum += ans.rating;
                    acc.ratingCount += 1;
                    const star = Math.min(
                        acc.scale_max,
                        Math.max(1, Math.round(ans.rating)),
                    );
                    if (acc.ratingBuckets[star - 1] != null) {
                        acc.ratingBuckets[star - 1] += 1;
                    }
                }
                if (typeof ans.yes_no === 'boolean') {
                    if (ans.yes_no) acc.yes += 1;
                    else acc.no += 1;
                }
                const txt = ans.text?.trim();
                if (txt && acc.texts.length < 5) acc.texts.push(txt);
            }
        }

        const question_stats: BeautySurveyQuestionStat[] = [...accMap.entries()]
            .map(([question_id, acc]) => ({
                question_id,
                label: acc.label,
                question_type: acc.question_type,
                scale_max: acc.scale_max,
                response_count: acc.count,
                avg_rating:
                    acc.ratingCount > 0
                        ? Math.round((acc.ratingSum / acc.ratingCount) * 10) / 10
                        : null,
                yes_count: acc.yes + acc.no > 0 ? acc.yes : null,
                no_count: acc.yes + acc.no > 0 ? acc.no : null,
                yes_pct:
                    acc.yes + acc.no > 0
                        ? Math.round((acc.yes / (acc.yes + acc.no)) * 100)
                        : null,
                text_samples: acc.texts,
                rating_breakdown:
                    acc.ratingCount > 0 ? [...acc.ratingBuckets] : undefined,
            }))
            .sort((a, b) => {
                const ao = accMap.get(a.question_id)?.sort_order ?? 999;
                const bo = accMap.get(b.question_id)?.sort_order ?? 999;
                return ao - bo;
            });

        return {
            start_ymd: start,
            end_ymd: end,
            survey_options: surveyOptions,
            selected_survey_id: surveyFilter,
            summary: {
                response_count: responseCount,
                avg_overall_rating: Math.round(avgOverall * 10) / 10,
                would_recommend_count: recommendCount,
                would_recommend_pct: recommendPct,
                completed_appointments: completedAppointments,
                response_rate_pct: responseRatePct,
                legacy_avg_service:
                    legacyLegacyCount > 0
                        ? Math.round((legacyServiceSum / legacyLegacyCount) * 10) / 10
                        : null,
                legacy_avg_staff:
                    legacyLegacyCount > 0
                        ? Math.round((legacyStaffSum / legacyLegacyCount) * 10) / 10
                        : null,
                legacy_avg_cleanliness:
                    legacyLegacyCount > 0
                        ? Math.round((legacyCleanSum / legacyLegacyCount) * 10) / 10
                        : null,
            },
            question_stats,
            responses,
        };
    },

    async getSurveyTrendReport(
        startYmd: string,
        endYmd: string,
        opts?: { surveyId?: string | null },
    ): Promise<BeautySurveyTrendReport> {
        const empty: BeautySurveyTrendReport = {
            start_ymd: startYmd,
            end_ymd: endYmd,
            survey_options: [],
            selected_survey_id: opts?.surveyId ?? null,
            points: [],
            summary: { response_count: 0, avg_overall_rating: 0, would_recommend_pct: 0 },
        };
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return empty;

        const surveyFilter = opts?.surveyId?.trim() || null;
        const surveyOptions = await beautyService.getSatisfactionSurveys();

        const pgCtx = await buildSurveyFeedbackContextPostgrest(start, end, surveyFilter);
        if (pgCtx) {
            const fbByDay = new Map<
                string,
                { count: number; ratingSum: number; recommend: number }
            >();
            for (const f of pgCtx.feedback) {
                const dayKey = surveyFeedbackDayKey(f.created_at);
                if (!dayKey) continue;
                const acc = fbByDay.get(dayKey) ?? { count: 0, ratingSum: 0, recommend: 0 };
                acc.count += 1;
                acc.ratingSum += Number(f.overall_rating ?? 0);
                if (f.would_recommend) acc.recommend += 1;
                fbByDay.set(dayKey, acc);
            }

            const points: BeautySurveyTrendPoint[] = [...fbByDay.entries()]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([dayKey, acc]) => {
                    const responseCount = acc.count;
                    const completed = pgCtx.completedByDay.get(dayKey) ?? 0;
                    return {
                        day_key: dayKey,
                        response_count: responseCount,
                        avg_overall_rating:
                            responseCount > 0
                                ? Math.round((acc.ratingSum / responseCount) * 100) / 100
                                : 0,
                        would_recommend_pct:
                            responseCount > 0
                                ? Math.round((acc.recommend / responseCount) * 100)
                                : 0,
                        completed_appointments: completed,
                        response_rate_pct:
                            completed > 0
                                ? Math.round((responseCount / completed) * 100)
                                : responseCount > 0
                                  ? 100
                                  : 0,
                    };
                });

            const totalResponses = points.reduce((s, p) => s + p.response_count, 0);
            const avgOverall =
                totalResponses > 0
                    ? points.reduce((s, p) => s + p.avg_overall_rating * p.response_count, 0) /
                      totalResponses
                    : 0;
            const totalRecommend = pgCtx.feedback.filter((f) => f.would_recommend).length;

            return {
                start_ymd: start,
                end_ymd: end,
                survey_options: surveyOptions,
                selected_survey_id: surveyFilter,
                points,
                summary: {
                    response_count: totalResponses,
                    avg_overall_rating: Math.round(avgOverall * 10) / 10,
                    would_recommend_pct:
                        totalResponses > 0
                            ? Math.round((totalRecommend / totalResponses) * 100)
                            : 0,
                },
            };
        }

        if (surveyReportBlocksSqlFallback()) {
            return empty;
        }

        const fbTable = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');

        const fbParams: unknown[] = [start, end];
        let surveySql = '';
        if (surveyFilter) {
            fbParams.push(surveyFilter);
            surveySql = ` AND f.survey_id = $${fbParams.length}::uuid`;
        }

        const [fbRes, aptRes] = await Promise.all([
            postgres.query(
                `SELECT
                   DATE(f.created_at)::text AS day_key,
                   COUNT(*)::int AS response_count,
                   ROUND(AVG(f.overall_rating)::numeric, 2)::float AS avg_overall_rating,
                   SUM(CASE WHEN f.would_recommend THEN 1 ELSE 0 END)::int AS would_recommend_count
                 FROM ${fbTable} f
                 WHERE f.created_at >= $1::date
                   AND f.created_at < ($2::date + INTERVAL '1 day')
                   ${surveySql}
                 GROUP BY DATE(f.created_at)
                 ORDER BY day_key`,
                fbParams,
            ),
            postgres.query(
                `SELECT a.appointment_date::text AS day_key, COUNT(*)::int AS cnt
                 FROM ${aptTable} a
                 WHERE LOWER(TRIM(COALESCE(a.status::text, ''))) = 'completed'
                   AND a.appointment_date >= $1::date
                   AND a.appointment_date <= $2::date
                 GROUP BY a.appointment_date
                 ORDER BY day_key`,
                [start, end],
            ),
        ]);

        const completedByDay = new Map<string, number>();
        for (const row of aptRes.rows as Array<{ day_key?: string; cnt?: number }>) {
            const key = String(row.day_key ?? '').slice(0, 10);
            if (key) completedByDay.set(key, Number(row.cnt ?? 0));
        }

        const points: BeautySurveyTrendPoint[] = (fbRes.rows as Array<{
            day_key?: string;
            response_count?: number;
            avg_overall_rating?: number;
            would_recommend_count?: number;
        }>).map((r) => {
            const dayKey = String(r.day_key ?? '').slice(0, 10);
            const responseCount = Number(r.response_count ?? 0);
            const recommendCount = Number(r.would_recommend_count ?? 0);
            const completed = completedByDay.get(dayKey) ?? 0;
            return {
                day_key: dayKey,
                response_count: responseCount,
                avg_overall_rating: Number(r.avg_overall_rating ?? 0),
                would_recommend_pct:
                    responseCount > 0 ? Math.round((recommendCount / responseCount) * 100) : 0,
                completed_appointments: completed,
                response_rate_pct:
                    completed > 0
                        ? Math.round((responseCount / completed) * 100)
                        : responseCount > 0
                          ? 100
                          : 0,
            };
        });

        const totalResponses = points.reduce((s, p) => s + p.response_count, 0);
        const avgOverall =
            totalResponses > 0
                ? points.reduce((s, p) => s + p.avg_overall_rating * p.response_count, 0) / totalResponses
                : 0;
        const totalRecommend = (fbRes.rows as Array<{ would_recommend_count?: number }>).reduce(
            (s, r) => s + Number(r.would_recommend_count ?? 0),
            0,
        );

        return {
            start_ymd: start,
            end_ymd: end,
            survey_options: surveyOptions,
            selected_survey_id: surveyFilter,
            points,
            summary: {
                response_count: totalResponses,
                avg_overall_rating: Math.round(avgOverall * 10) / 10,
                would_recommend_pct:
                    totalResponses > 0 ? Math.round((totalRecommend / totalResponses) * 100) : 0,
            },
        };
    },

    async getSurveyStaffReport(
        startYmd: string,
        endYmd: string,
        opts?: { surveyId?: string | null },
    ): Promise<BeautySurveyStaffReport> {
        const empty: BeautySurveyStaffReport = {
            start_ymd: startYmd,
            end_ymd: endYmd,
            survey_options: [],
            selected_survey_id: opts?.surveyId ?? null,
            rows: [],
        };
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return empty;

        const surveyFilter = opts?.surveyId?.trim() || null;
        const surveyOptions = await beautyService.getSatisfactionSurveys();

        const pgCtx = await buildSurveyFeedbackContextPostgrest(start, end, surveyFilter);
        if (pgCtx) {
            type StaffAcc = {
                id: string;
                name: string;
                count: number;
                overallSum: number;
                staffSum: number;
                staffCnt: number;
                recommend: number;
                low: number;
            };
            const accMap = new Map<string, StaffAcc>();
            for (const r of pgCtx.enriched) {
                if (!r.appointment_id) continue;
                const id = r.specialist_id?.trim() || 'unknown';
                const name = r.specialist_name?.trim() || '—';
                let acc = accMap.get(id);
                if (!acc) {
                    acc = {
                        id,
                        name,
                        count: 0,
                        overallSum: 0,
                        staffSum: 0,
                        staffCnt: 0,
                        recommend: 0,
                        low: 0,
                    };
                    accMap.set(id, acc);
                }
                acc.count += 1;
                acc.overallSum += Number(r.overall_rating ?? 0);
                const sr = r.staff_rating;
                if (sr != null && !Number.isNaN(Number(sr))) {
                    acc.staffSum += Number(sr);
                    acc.staffCnt += 1;
                }
                if (r.would_recommend) acc.recommend += 1;
                if (Number(r.overall_rating ?? 0) <= 2) acc.low += 1;
            }

            const breakdownRows: BeautySurveyBreakdownRow[] = [...accMap.values()]
                .map((acc) => ({
                    id: acc.id,
                    name: acc.name,
                    response_count: acc.count,
                    avg_overall_rating: Math.round((acc.overallSum / acc.count) * 10) / 10,
                    avg_staff_rating:
                        acc.staffCnt > 0
                            ? Math.round((acc.staffSum / acc.staffCnt) * 10) / 10
                            : null,
                    would_recommend_pct:
                        acc.count > 0 ? Math.round((acc.recommend / acc.count) * 100) : 0,
                    low_score_count: acc.low,
                }))
                .sort(
                    (a, b) =>
                        b.avg_overall_rating - a.avg_overall_rating ||
                        b.response_count - a.response_count,
                );

            return {
                start_ymd: start,
                end_ymd: end,
                survey_options: surveyOptions,
                selected_survey_id: surveyFilter,
                rows: breakdownRows,
            };
        }

        if (surveyReportBlocksSqlFallback()) {
            return empty;
        }

        const fn = erpFirmNrForRow();
        const fbTable = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const spTable = postgres.getCardTableName('beauty_specialists', 'beauty');

        const params: unknown[] = [start, end, fn];
        let surveySql = '';
        if (surveyFilter) {
            params.push(surveyFilter);
            surveySql = ` AND f.survey_id = $${params.length}::uuid`;
        }

        const { rows } = await postgres.query(
            `SELECT
               COALESCE(a.specialist_id::text, '') AS specialist_id,
               COALESCE(sp.name, u.full_name, u.username, '—') AS specialist_name,
               COUNT(f.id)::int AS response_count,
               ROUND(AVG(f.overall_rating)::numeric, 1)::float AS avg_overall_rating,
               ROUND(AVG(f.staff_rating)::numeric, 1)::float AS avg_staff_rating,
               SUM(CASE WHEN f.would_recommend THEN 1 ELSE 0 END)::int AS would_recommend_count,
               SUM(CASE WHEN f.overall_rating <= 2 THEN 1 ELSE 0 END)::int AS low_score_count
             FROM ${fbTable} f
             INNER JOIN ${aptTable} a ON f.appointment_id = a.id
             LEFT JOIN ${spTable} sp ON a.specialist_id = sp.id
             LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = $3
             WHERE f.created_at >= $1::date
               AND f.created_at < ($2::date + INTERVAL '1 day')
               ${surveySql}
             GROUP BY a.specialist_id, specialist_name
             HAVING COUNT(f.id) > 0
             ORDER BY avg_overall_rating DESC NULLS LAST, response_count DESC`,
            params,
        );

        const breakdownRows: BeautySurveyBreakdownRow[] = (rows as Array<{
            specialist_id?: string;
            specialist_name?: string;
            response_count?: number;
            avg_overall_rating?: number;
            avg_staff_rating?: number | null;
            would_recommend_count?: number;
            low_score_count?: number;
        }>).map((r) => {
            const cnt = Number(r.response_count ?? 0);
            const rec = Number(r.would_recommend_count ?? 0);
            return {
                id: String(r.specialist_id ?? '').trim() || 'unknown',
                name: String(r.specialist_name ?? '').trim() || '—',
                response_count: cnt,
                avg_overall_rating: Number(r.avg_overall_rating ?? 0),
                avg_staff_rating:
                    r.avg_staff_rating != null && !Number.isNaN(Number(r.avg_staff_rating))
                        ? Number(r.avg_staff_rating)
                        : null,
                would_recommend_pct: cnt > 0 ? Math.round((rec / cnt) * 100) : 0,
                low_score_count: Number(r.low_score_count ?? 0),
            };
        });

        return {
            start_ymd: start,
            end_ymd: end,
            survey_options: surveyOptions,
            selected_survey_id: surveyFilter,
            rows: breakdownRows,
        };
    },

    async getSurveyServiceReport(
        startYmd: string,
        endYmd: string,
        opts?: { surveyId?: string | null },
    ): Promise<BeautySurveyServiceReport> {
        const empty: BeautySurveyServiceReport = {
            start_ymd: startYmd,
            end_ymd: endYmd,
            survey_options: [],
            selected_survey_id: opts?.surveyId ?? null,
            rows: [],
        };
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return empty;

        const surveyFilter = opts?.surveyId?.trim() || null;
        const surveyOptions = await beautyService.getSatisfactionSurveys();

        const pgCtx = await buildSurveyFeedbackContextPostgrest(start, end, surveyFilter);
        if (pgCtx) {
            type SvcAcc = {
                id: string;
                name: string;
                count: number;
                overallSum: number;
                svcSum: number;
                svcCnt: number;
                recommend: number;
                low: number;
            };
            const accMap = new Map<string, SvcAcc>();
            for (const r of pgCtx.enriched) {
                if (!r.appointment_id) continue;
                const id = r.service_id?.trim() || 'unknown';
                const name = r.service_name?.trim() || '—';
                let acc = accMap.get(id);
                if (!acc) {
                    acc = {
                        id,
                        name,
                        count: 0,
                        overallSum: 0,
                        svcSum: 0,
                        svcCnt: 0,
                        recommend: 0,
                        low: 0,
                    };
                    accMap.set(id, acc);
                }
                acc.count += 1;
                acc.overallSum += Number(r.overall_rating ?? 0);
                const svr = r.service_rating;
                if (svr != null && !Number.isNaN(Number(svr))) {
                    acc.svcSum += Number(svr);
                    acc.svcCnt += 1;
                }
                if (r.would_recommend) acc.recommend += 1;
                if (Number(r.overall_rating ?? 0) <= 2) acc.low += 1;
            }

            const breakdownRows: BeautySurveyBreakdownRow[] = [...accMap.values()]
                .map((acc) => ({
                    id: acc.id,
                    name: acc.name,
                    response_count: acc.count,
                    avg_overall_rating: Math.round((acc.overallSum / acc.count) * 10) / 10,
                    avg_staff_rating:
                        acc.svcCnt > 0 ? Math.round((acc.svcSum / acc.svcCnt) * 10) / 10 : null,
                    would_recommend_pct:
                        acc.count > 0 ? Math.round((acc.recommend / acc.count) * 100) : 0,
                    low_score_count: acc.low,
                }))
                .sort(
                    (a, b) =>
                        b.avg_overall_rating - a.avg_overall_rating ||
                        b.response_count - a.response_count,
                );

            return {
                start_ymd: start,
                end_ymd: end,
                survey_options: surveyOptions,
                selected_survey_id: surveyFilter,
                rows: breakdownRows,
            };
        }

        if (surveyReportBlocksSqlFallback()) {
            return empty;
        }

        const fn = erpFirmNrForRow();
        const fbTable = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const bsTable = postgres.getCardTableName('beauty_services', 'beauty');
        const rsTable = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');

        const params: unknown[] = [start, end, fn];
        let surveySql = '';
        if (surveyFilter) {
            params.push(surveyFilter);
            surveySql = ` AND f.survey_id = $${params.length}::uuid`;
        }

        const { rows } = await postgres.query(
            `SELECT
               COALESCE(a.service_id::text, '') AS service_id,
               COALESCE(bs.name, rs.name, pr.name, '—') AS service_name,
               COUNT(f.id)::int AS response_count,
               ROUND(AVG(f.overall_rating)::numeric, 1)::float AS avg_overall_rating,
               ROUND(AVG(f.service_rating)::numeric, 1)::float AS avg_service_rating,
               SUM(CASE WHEN f.would_recommend THEN 1 ELSE 0 END)::int AS would_recommend_count,
               SUM(CASE WHEN f.overall_rating <= 2 THEN 1 ELSE 0 END)::int AS low_score_count
             FROM ${fbTable} f
             INNER JOIN ${aptTable} a ON f.appointment_id = a.id
             LEFT JOIN ${bsTable} bs ON a.service_id = bs.id
             LEFT JOIN ${rsTable} rs ON a.service_id = rs.id AND rs.firm_nr = $3
             LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = $3
             WHERE f.created_at >= $1::date
               AND f.created_at < ($2::date + INTERVAL '1 day')
               ${surveySql}
             GROUP BY a.service_id, service_name
             HAVING COUNT(f.id) > 0
             ORDER BY avg_overall_rating DESC NULLS LAST, response_count DESC`,
            params,
        );

        const breakdownRows: BeautySurveyBreakdownRow[] = (rows as Array<{
            service_id?: string;
            service_name?: string;
            response_count?: number;
            avg_overall_rating?: number;
            avg_service_rating?: number | null;
            would_recommend_count?: number;
            low_score_count?: number;
        }>).map((r) => {
            const cnt = Number(r.response_count ?? 0);
            const rec = Number(r.would_recommend_count ?? 0);
            return {
                id: String(r.service_id ?? '').trim() || 'unknown',
                name: String(r.service_name ?? '').trim() || '—',
                response_count: cnt,
                avg_overall_rating: Number(r.avg_overall_rating ?? 0),
                avg_staff_rating:
                    r.avg_service_rating != null && !Number.isNaN(Number(r.avg_service_rating))
                        ? Number(r.avg_service_rating)
                        : null,
                would_recommend_pct: cnt > 0 ? Math.round((rec / cnt) * 100) : 0,
                low_score_count: Number(r.low_score_count ?? 0),
            };
        });

        return {
            start_ymd: start,
            end_ymd: end,
            survey_options: surveyOptions,
            selected_survey_id: surveyFilter,
            rows: breakdownRows,
        };
    },

    async getSurveyNpsReport(
        startYmd: string,
        endYmd: string,
        opts?: { surveyId?: string | null },
    ): Promise<BeautySurveyNpsReport> {
        const empty: BeautySurveyNpsReport = {
            start_ymd: startYmd,
            end_ymd: endYmd,
            survey_options: [],
            selected_survey_id: opts?.surveyId ?? null,
            summary: {
                response_count: 0,
                nps_score: 0,
                promoter_count: 0,
                passive_count: 0,
                detractor_count: 0,
                promoter_pct: 0,
                passive_pct: 0,
                detractor_pct: 0,
                would_recommend_pct: 0,
                avg_overall_rating: 0,
            },
        };
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return empty;

        const surveyFilter = opts?.surveyId?.trim() || null;
        const surveyOptions = await beautyService.getSatisfactionSurveys();

        const pgCtx = await buildSurveyFeedbackContextPostgrest(start, end, surveyFilter);
        if (pgCtx) {
            let promoters = 0;
            let passives = 0;
            let detractors = 0;
            let recommendCount = 0;
            let ratingSum = 0;

            for (const raw of pgCtx.feedback) {
                const rating = Math.min(5, Math.max(1, Math.round(Number(raw.overall_rating ?? 0))));
                ratingSum += rating;
                if (raw.would_recommend) recommendCount += 1;
                if (rating >= 5) promoters += 1;
                else if (rating >= 4) passives += 1;
                else detractors += 1;
            }

            const total = pgCtx.feedback.length;
            const npsScore = total > 0 ? Math.round(((promoters - detractors) / total) * 100) : 0;

            return {
                start_ymd: start,
                end_ymd: end,
                survey_options: surveyOptions,
                selected_survey_id: surveyFilter,
                summary: {
                    response_count: total,
                    nps_score: npsScore,
                    promoter_count: promoters,
                    passive_count: passives,
                    detractor_count: detractors,
                    promoter_pct: total > 0 ? Math.round((promoters / total) * 100) : 0,
                    passive_pct: total > 0 ? Math.round((passives / total) * 100) : 0,
                    detractor_pct: total > 0 ? Math.round((detractors / total) * 100) : 0,
                    would_recommend_pct:
                        total > 0 ? Math.round((recommendCount / total) * 100) : 0,
                    avg_overall_rating:
                        total > 0 ? Math.round((ratingSum / total) * 10) / 10 : 0,
                },
            };
        }

        if (surveyReportBlocksSqlFallback()) {
            return empty;
        }

        const fbTable = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');

        const params: unknown[] = [start, end];
        let surveySql = '';
        if (surveyFilter) {
            params.push(surveyFilter);
            surveySql = ` AND f.survey_id = $${params.length}::uuid`;
        }

        const { rows } = await postgres.query(
            `SELECT f.overall_rating, f.would_recommend
             FROM ${fbTable} f
             WHERE f.created_at >= $1::date
               AND f.created_at < ($2::date + INTERVAL '1 day')
               ${surveySql}`,
            params,
        );

        let promoters = 0;
        let passives = 0;
        let detractors = 0;
        let recommendCount = 0;
        let ratingSum = 0;

        for (const raw of rows as Array<{ overall_rating?: number; would_recommend?: boolean }>) {
            const rating = Math.min(5, Math.max(1, Math.round(Number(raw.overall_rating ?? 0))));
            ratingSum += rating;
            if (raw.would_recommend) recommendCount += 1;
            if (rating >= 5) promoters += 1;
            else if (rating >= 4) passives += 1;
            else detractors += 1;
        }

        const total = rows.length;
        const npsScore =
            total > 0 ? Math.round(((promoters - detractors) / total) * 100) : 0;

        return {
            start_ymd: start,
            end_ymd: end,
            survey_options: surveyOptions,
            selected_survey_id: surveyFilter,
            summary: {
                response_count: total,
                nps_score: npsScore,
                promoter_count: promoters,
                passive_count: passives,
                detractor_count: detractors,
                promoter_pct: total > 0 ? Math.round((promoters / total) * 100) : 0,
                passive_pct: total > 0 ? Math.round((passives / total) * 100) : 0,
                detractor_pct: total > 0 ? Math.round((detractors / total) * 100) : 0,
                would_recommend_pct: total > 0 ? Math.round((recommendCount / total) * 100) : 0,
                avg_overall_rating: total > 0 ? Math.round((ratingSum / total) * 10) / 10 : 0,
            },
        };
    },

    async getSurveyCommentsReport(
        startYmd: string,
        endYmd: string,
        opts?: { surveyId?: string | null; maxRating?: number },
    ): Promise<BeautySurveyCommentsReport> {
        const empty: BeautySurveyCommentsReport = {
            start_ymd: startYmd,
            end_ymd: endYmd,
            survey_options: [],
            selected_survey_id: opts?.surveyId ?? null,
            summary: { total_with_comment: 0, low_score_count: 0, avg_rating_comments: null },
            rows: [],
        };
        const start = String(startYmd || '').trim();
        const end = String(endYmd || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return empty;

        const surveyFilter = opts?.surveyId?.trim() || null;
        const maxRating = Math.min(5, Math.max(1, Number(opts?.maxRating ?? 3)));
        const surveyOptions = await beautyService.getSatisfactionSurveys();

        const pgCtx = await buildSurveyFeedbackContextPostgrest(start, end, surveyFilter);
        if (pgCtx) {
            const filtered = pgCtx.enriched.filter((r) => {
                const comment = String(r.comment ?? '').trim();
                return comment.length > 0 || Number(r.overall_rating ?? 0) <= maxRating;
            });

            const commentRows: BeautySurveyCommentRow[] = filtered
                .sort(
                    (a, b) =>
                        Number(a.overall_rating ?? 0) - Number(b.overall_rating ?? 0) ||
                        String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
                )
                .map((r) => ({
                    id: String(r.id ?? ''),
                    created_at: String(r.created_at ?? ''),
                    customer_name: String(r.customer_name ?? '').trim() || '—',
                    appointment_date: r.appointment_date?.slice(0, 10) ?? null,
                    overall_rating: Number(r.overall_rating ?? 0),
                    would_recommend: Boolean(r.would_recommend),
                    comment: String(r.comment ?? '').trim(),
                    specialist_name: r.specialist_name?.trim() || null,
                    service_name: r.service_name?.trim() || null,
                    survey_name: r.survey_name?.trim() || null,
                }));

            const withComment = commentRows.filter((r) => r.comment.length > 0);
            const lowScore = commentRows.filter((r) => r.overall_rating <= maxRating);
            const avgCommentRating =
                withComment.length > 0
                    ? Math.round(
                          (withComment.reduce((s, r) => s + r.overall_rating, 0) / withComment.length) *
                              10,
                      ) / 10
                    : null;

            return {
                start_ymd: start,
                end_ymd: end,
                survey_options: surveyOptions,
                selected_survey_id: surveyFilter,
                summary: {
                    total_with_comment: withComment.length,
                    low_score_count: lowScore.length,
                    avg_rating_comments: avgCommentRating,
                },
                rows: commentRows,
            };
        }

        if (surveyReportBlocksSqlFallback()) {
            return empty;
        }

        const fn = erpFirmNrForRow();
        const fbTable = postgres.getMovementTableName('beauty_customer_feedback', 'beauty');
        const aptTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const custTable = postgres.getCardTableName('customers');
        const surveyTable = postgres.getCardTableName('beauty_satisfaction_surveys', 'beauty');
        const spTable = postgres.getCardTableName('beauty_specialists', 'beauty');
        const bsTable = postgres.getCardTableName('beauty_services', 'beauty');
        const rsTable = postgres.getCardTableName('services');
        const prodTbl = postgres.getCardTableName('products');

        const params: unknown[] = [start, end, fn, maxRating];
        let surveySql = '';
        if (surveyFilter) {
            params.push(surveyFilter);
            surveySql = ` AND f.survey_id = $${params.length}::uuid`;
        }

        const { rows } = await postgres.query(
            `SELECT
               f.id,
               f.created_at,
               f.overall_rating,
               f.would_recommend,
               f.comment,
               c.name AS customer_name,
               a.appointment_date::text AS appointment_date,
               sv.name AS survey_name,
               COALESCE(sp.name, u.full_name, u.username) AS specialist_name,
               COALESCE(bs.name, rs.name, pr.name) AS service_name
             FROM ${fbTable} f
             LEFT JOIN ${custTable} c ON f.customer_id = c.id
             LEFT JOIN ${aptTable} a ON f.appointment_id = a.id
             LEFT JOIN ${surveyTable} sv ON f.survey_id = sv.id
             LEFT JOIN ${spTable} sp ON a.specialist_id = sp.id
             LEFT JOIN users u ON a.specialist_id = u.id AND lpad(trim(u.firm_nr::text), 3, '0') = $3
             LEFT JOIN ${bsTable} bs ON a.service_id = bs.id
             LEFT JOIN ${rsTable} rs ON a.service_id = rs.id AND rs.firm_nr = $3
             LEFT JOIN ${prodTbl} pr ON pr.id = a.service_id AND pr.firm_nr = $3
             WHERE f.created_at >= $1::date
               AND f.created_at < ($2::date + INTERVAL '1 day')
               AND (
                 NULLIF(TRIM(COALESCE(f.comment, '')), '') IS NOT NULL
                 OR f.overall_rating <= $4
               )
               ${surveySql}
             ORDER BY f.overall_rating ASC, f.created_at DESC`,
            params,
        );

        const commentRows: BeautySurveyCommentRow[] = (rows as Array<{
            id?: string;
            created_at?: string;
            overall_rating?: number;
            would_recommend?: boolean;
            comment?: string | null;
            customer_name?: string;
            appointment_date?: string | null;
            survey_name?: string | null;
            specialist_name?: string | null;
            service_name?: string | null;
        }>).map((r) => ({
            id: String(r.id ?? ''),
            created_at: String(r.created_at ?? ''),
            customer_name: String(r.customer_name ?? '').trim() || '—',
            appointment_date: r.appointment_date?.slice(0, 10) ?? null,
            overall_rating: Number(r.overall_rating ?? 0),
            would_recommend: Boolean(r.would_recommend),
            comment: String(r.comment ?? '').trim(),
            specialist_name: r.specialist_name?.trim() || null,
            service_name: r.service_name?.trim() || null,
            survey_name: r.survey_name?.trim() || null,
        }));

        const withComment = commentRows.filter((r) => r.comment.length > 0);
        const lowScore = commentRows.filter((r) => r.overall_rating <= maxRating);
        const avgCommentRating =
            withComment.length > 0
                ? Math.round(
                      (withComment.reduce((s, r) => s + r.overall_rating, 0) / withComment.length) * 10,
                  ) / 10
                : null;

        return {
            start_ymd: start,
            end_ymd: end,
            survey_options: surveyOptions,
            selected_survey_id: surveyFilter,
            summary: {
                total_with_comment: withComment.length,
                low_score_count: lowScore.length,
                avg_rating_comments: avgCommentRating,
            },
            rows: commentRows,
        };
    },

    /**
     * Beauty POS — bugün (veya verilen tarihte) durumu `in_progress` olan
     * randevuları listeler. POS açıldığında "Devam Eden Randevular" bölümünde
     * göstermek için kullanılır; kullanıcı randevuyu seçince `existingAppointment`
     * olarak açar.
     *
     * Müşteri adı / hizmet adı için `beauty_services` ve `customers` JOIN edilir.
     * Dönen randevuya ek olarak `remaining_amount` (total_price − deposit −
     * remainder_paid_amount) hesaplanır — UI bu alanı okuyabilir.
     */
    async listInProgressAppointments(
        dayYmd?: string,
    ): Promise<BeautyAppointment[]> {
        const day = (dayYmd ?? formatLocalYmd(new Date())).slice(0, 10);
        const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const svcBeauty = postgres.getCardTableName('beauty_services', 'beauty');
        const svcFirm = postgres.getCardTableName('services');
        const ct = postgres.getCardTableName('customers');
        const fn = erpFirmNrForRow();
        const { rows } = await postgres.query(
            `SELECT
                a.id, a.client_id AS customer_id, a.service_id,
                a.specialist_id AS staff_id, a.device_id,
                a.appointment_date AS date, a.appointment_time AS time, a.appointment_time,
                a.duration, a.status, a.notes, a.total_price,
                a.deposit_amount, a.remainder_paid_amount, a.deposit_date, a.remainder_payment_date,
                a.commission_amount, a.is_package_session, a.package_purchase_id,
                a.session_series_id, a.appointment_date, a.appointment_time,
                c.name AS customer_name, c.phone AS customer_phone,
                COALESCE(bs.name, rs.name, pr.name) AS service_name,
                -- bs.color: beauty_services (güzellik); rs.color/products.color
                -- bu tablolarda yok (master 2631-2670) — bs NULL ise fallback #6366f1
                bs.color AS service_color,
                sp.name AS staff_name,
                COALESCE(sp.color, '#9333ea') AS specialist_color,
                d.name AS device_name
             FROM ${table} a
             LEFT JOIN ${ct} c ON a.client_id = c.id
             LEFT JOIN ${svcBeauty} bs ON a.service_id = bs.id
             LEFT JOIN ${svcFirm} rs ON a.service_id = rs.id AND rs.firm_nr = $2
             LEFT JOIN products pr ON pr.id = a.service_id AND pr.firm_nr = $2
             LEFT JOIN ${postgres.getCardTableName('beauty_specialists', 'beauty')} sp ON a.specialist_id = sp.id
             LEFT JOIN ${postgres.getCardTableName('beauty_devices', 'beauty')} d ON a.device_id = d.id
             WHERE a.status = 'in_progress'
               AND a.appointment_date <= $1::date
               AND COALESCE(a.remainder_paid_amount, 0) < a.total_price
             ORDER BY a.appointment_time ASC, a.created_at ASC`,
            [day, fn],
        );
        return (rows as Array<Record<string, unknown>>).map((r) => {
            const total = Number(r.total_price ?? 0);
            const deposit = Number(r.deposit_amount ?? 0);
            const paidRemainder = Number(r.remainder_paid_amount ?? 0);
            return {
                id: String(r.id),
                customer_id: r.customer_id ? String(r.customer_id) : undefined,
                customer_name: String(r.customer_name ?? '').trim() || undefined,
                customer_phone: r.customer_phone ? String(r.customer_phone) : undefined,
                service_id: r.service_id ? String(r.service_id) : undefined,
                service_name: String(r.service_name ?? '').trim() || undefined,
                service_color: r.service_color ? String(r.service_color) : undefined,
                staff_id: r.staff_id ? String(r.staff_id) : undefined,
                staff_name: r.staff_name ? String(r.staff_name) : undefined,
                specialist_color: r.specialist_color ? String(r.specialist_color) : undefined,
                device_id: r.device_id ? String(r.device_id) : undefined,
                device_name: r.device_name ? String(r.device_name) : undefined,
                date: r.date ? String(r.date).slice(0, 10) : undefined,
                appointment_date: r.appointment_date ? String(r.appointment_date).slice(0, 10) : undefined,
                appointment_time: r.appointment_time ? String(r.appointment_time).slice(0, 5) : undefined,
                time: r.time ? String(r.time).slice(0, 5) : undefined,
                duration: Number(r.duration ?? 30),
                status: 'in_progress' as AppointmentStatus,
                notes: r.notes ? String(r.notes) : undefined,
                total_price: total,
                is_package_session: Boolean(r.is_package_session),
                package_purchase_id: r.package_purchase_id ? String(r.package_purchase_id) : undefined,
                session_series_id: r.session_series_id ? String(r.session_series_id) : undefined,
                commission_amount: Number(r.commission_amount ?? 0),
                deposit_amount: deposit,
                remainder_paid_amount: paidRemainder,
            } as BeautyAppointment;
        }).map((apt) => {
            const total = Number(apt.total_price ?? 0);
            const deposit = Number(apt.deposit_amount ?? 0);
            const paidRemainder = Number(apt.remainder_paid_amount ?? 0);
            const remaining = Math.max(0, total - deposit - paidRemainder);
            return Object.assign(apt, { remaining_amount: remaining });
        });
    },

    /**
     * Beauty POS — `in_progress` randevunun kalan ödemesini tahsil eder.
     *
     * Muhasebe etkisi (90 yıllık kıdemli gözüyle):
     *     • cash_lines (CH_TAHSILAT, sign=+1) → kasa bakiyesi ↑, cari borç ↓
     *     • beauty_appointments.remainder_paid_amount ↑, remainder_payment_date set
     *     • beauty_appointment_payments (payment_kind='remainder') → audit trail
     *     • **Plan §6 Adım 4** — ayrıca `sales` tablosuna ana hizmet fişi
     *       INSERT edilir (BEAUTY-MAIN-{aptId}-{ts}). Bu fiş, daha önce
     *       `createAppointmentDeposit` ile yazılan peşinat fişine
     *       `deposit_sale_id` ile bağlanır (`sale_group_id` aynı).
     *
     * Idempotent değildir; her çağrı yeni bir kasa satırı yazar. UI tarafı yalnızca
     * 1 kez tetiklemeli. Önceki turda Peşinatlı satışta deposit_amount + veresiye
     * yazılmıştı; bu fonksiyon **ek bir ödeme alır** (CH_TAHSILAT) ve deposit
     * + kalan tamamlanınca cari borç sıfırlanmış olur (stok düşümü ayrıca
     * `completeAppointmentWithRemainder` ile tetiklenir).
     */
    async collectAppointmentRemainder(input: {
        appointmentId: string;
        amount: number;
        paymentMethod?: 'cash' | 'card';
        cashRegisterId?: string | null;
        cashier?: string | null;
        notes?: string | null;
    }): Promise<{ ok: boolean; paymentId?: string; saleId?: string; ficheNo?: string; error?: string }> {
        const aptId = String(input.appointmentId ?? '').trim();
        const amount = Math.abs(Number(input.amount ?? 0));
        if (!aptId) return { ok: false, error: 'appointmentId zorunlu' };
        if (!(amount > 0)) return { ok: false, error: 'Geçerli bir tutar girilmeli' };
        const paymentMethod = (input.paymentMethod === 'card' ? 'card' : 'cash');
        const cashier = String(input.cashier ?? '').trim();
        const notes = String(input.notes ?? '').trim();
        const firmNr = String(ERP_SETTINGS.firmNr ?? '001').padStart(3, '0');
        const periodNr = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');
        const appointmentTable = postgres.getMovementTableName('beauty_appointments', 'beauty');
        const paymentsTable = postgres.getMovementTableName('beauty_appointment_payments', 'beauty');
        const cashRegistersTable = `rex_${firmNr}_cash_registers`;

        try {
            // 1) Randevuyu oku — customer_id, deposit_amount, total_price,
            //    deposit_sale_id (varsa — peşinat fişi bağlantısı), service_name
            const { rows: aptRows } = await postgres.query(
                `SELECT a.id, a.client_id AS customer_id, a.total_price, a.deposit_amount,
                        a.remainder_paid_amount, a.deposit_sale_id, a.sale_group_id,
                        a.service_name, c.name AS customer_name
                   FROM ${appointmentTable} a
                   LEFT JOIN rex_${firmNr}_customers c
                          ON c.id::text = a.client_id::text
                  WHERE a.id = $1::text::uuid`,
                [aptId],
            );
            const apt = aptRows[0] as
                | {
                    id: string;
                    customer_id?: string | null;
                    total_price?: number | null;
                    deposit_amount?: number | null;
                    remainder_paid_amount?: number | null;
                    deposit_sale_id?: string | null;
                    sale_group_id?: string | null;
                    service_name?: string | null;
                    customer_name?: string | null;
                }
                | undefined;
            if (!apt) return { ok: false, error: 'Randevu bulunamadı' };
            const customerId = apt.customer_id ? String(apt.customer_id) : null;
            if (!customerId) return { ok: false, error: 'Randevuya bağlı müşteri yok' };
            const depositSaleId = apt.deposit_sale_id ? String(apt.deposit_sale_id) : null;
            // sale_group_id: sales tablosunda UUID tipinde. apt.sale_group_id text
            // olduğu için ya oradan valid UUID al ya da yeni üret. Geçersiz
            // string UUID sütununa atanamaz.
            let saleGroupId: string;
            const aptSaleGroup = apt.sale_group_id ? String(apt.sale_group_id) : '';
            if (aptSaleGroup && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(aptSaleGroup)) {
                saleGroupId = aptSaleGroup;
            } else {
                // Yeni UUID üret (gen_random_uuid fonksiyonu PostgreSQL/PostgREST'te mevcut)
                const newId = await postgres.query<{ id: string }>('SELECT gen_random_uuid()::text AS id');
                saleGroupId = String(newId.rows?.[0]?.id ?? '').trim();
            }
            if (!saleGroupId) {
                return { ok: false, error: 'sale_group_id üretilemedi' };
            }
            const serviceName = apt.service_name ? String(apt.service_name) : 'Güzellik Hizmeti';
            const customerName = apt.customer_name ? String(apt.customer_name) : '';

            // 1.5) Hizmet cost_price'ını çek (K/Z dağılımı için).
            //      appointment.service_id üzerinden beauty_services tablosuna
            //      bakılır. Bulunamazsa maliyet=0 kabul edilir (güvenli taraf).
            let serviceCost = 0;
            try {
                const svcRes = await postgres.query<{ cost_price: number | string | null }>(
                    `SELECT cost_price FROM ${appointmentTable.replace(/_appointments$/, '_services')}
                      WHERE id = (SELECT service_id::text::uuid FROM ${appointmentTable}
                                   WHERE id = $1::text::uuid)
                      LIMIT 1`,
                    [aptId],
                );
                const v = svcRes.rows?.[0]?.cost_price;
                if (v != null) serviceCost = Math.max(0, Number(v));
            } catch (e) {
                console.warn('[collectAppointmentRemainder] service cost lookup failed:', e);
                serviceCost = 0;
            }

            // 2) Hedef kasa: verilen cashRegisterId, yoksa aktif MERKEZ/PATRON kasa
            let targetRegisterId: string | null = input.cashRegisterId ? String(input.cashRegisterId) : null;
            if (targetRegisterId) {
                const v = await postgres.query<{ id: string }>(
                    `SELECT id FROM ${cashRegistersTable}
                     WHERE id = $1::text::uuid AND is_active = true LIMIT 1`,
                    [targetRegisterId],
                );
                if (!v.rows?.[0]?.id) targetRegisterId = null;
            }
            if (!targetRegisterId) {
                const fb = await postgres.query<{ id: string }>(
                    `SELECT id FROM ${cashRegistersTable}
                     WHERE is_active = true
                     ORDER BY (name ILIKE 'MERKEZ KASA') DESC,
                              (name ILIKE 'PATRON KASA') DESC,
                              code ASC
                     LIMIT 1`,
                );
                targetRegisterId = fb.rows?.[0]?.id ?? null;
            }
            if (!targetRegisterId) {
                return { ok: false, error: 'Aktif kasa bulunamadı — kasa tanımı yapılmadan tahsilat alınamaz' };
            }

            // 3) cash_lines INSERT — CH_TAHSILAT, sign=+1
            //    cash_lines postgres.query tarafından otomatik prefixlenir.
            //    UNIQUE(fiche_no) → idempotent edit senkronizasyonu (invoices.ts ile uyumlu).
            const ficheNo = `BEAUTY-REMAINDER-${aptId}`;
            const tarih = new Date().toISOString().slice(0, 10);
            const aciklama = `Güzellik randevu kalan ödeme — ${aptId}${cashier ? ` (${cashier})` : ''}${notes ? ` — ${notes}` : ''}`;
            const cashActor = resolveCashLineActorWrite({
                cashier,
                createdByUserId: currentLoginUserId(),
            });
            const cashLineParams = [
                firmNr,
                periodNr,
                targetRegisterId,
                ficheNo,
                tarih,
                amount,
                aciklama,
                1, // sign = +1 (tahsilat kasaya girer)
                customerId,
            ];
            const cashLineSql = (withActor: boolean) => `INSERT INTO cash_lines (
                    firm_nr, period_nr, register_id, fiche_no, date, amount, sign,
                    definition, transaction_type,
                    customer_id, party_id, currency_code, exchange_rate, f_amount,
                    transfer_status, special_code,
                    target_register_id, bank_id, bank_account_id, expense_card_id,
                    tax_rate, withholding_tax_rate
                    ${withActor ? ', cashier, created_by_user_id' : ''}
                ) VALUES (
                    $1::text, $2::text, $3::text::uuid, $4::text, $5::text,
                    $6::numeric, $8::integer,
                    $7::text, 'CH_TAHSILAT',
                    $9::text::uuid, NULL, 'YEREL', 1, 0,
                    0, '',
                    NULL, NULL, NULL, NULL,
                    0, 0
                    ${withActor ? ', $10::text, $11::text::uuid' : ''}
                )
                ON CONFLICT (fiche_no) DO UPDATE
                  SET amount = EXCLUDED.amount,
                      date = EXCLUDED.date,
                      definition = EXCLUDED.definition,
                      register_id = EXCLUDED.register_id,
                      transaction_type = EXCLUDED.transaction_type,
                      customer_id = EXCLUDED.customer_id
                      ${withActor ? `, cashier = COALESCE(NULLIF(BTRIM(cash_lines.cashier), ''), EXCLUDED.cashier),
                      created_by_user_id = COALESCE(cash_lines.created_by_user_id, EXCLUDED.created_by_user_id)` : ''}
                RETURNING id, (xmax = 0) AS inserted`;
            let upsert: { rows?: Array<{ id: string; inserted: boolean }> };
            try {
                upsert = await postgres.query<{ id: string; inserted: boolean }>(
                    cashLineSql(true),
                    [...cashLineParams, cashActor.cashier || null, cashActor.createdByUserId || null],
                );
            } catch (actorErr) {
                const msg = String((actorErr as Error)?.message || actorErr);
                if (!/cashier|created_by_user_id|42703|column/i.test(msg)) throw actorErr;
                upsert = await postgres.query<{ id: string; inserted: boolean }>(
                    cashLineSql(false),
                    cashLineParams,
                );
            }
            const inserted = upsert.rows?.[0]?.inserted === true;
            if (inserted) {
                // Kasa bakiyesi güncelle
                await postgres.query(
                    `UPDATE ${cashRegistersTable}
                        SET balance = COALESCE(balance, 0) + $1::numeric,
                            updated_at = NOW()
                      WHERE id = $2::text::uuid`,
                    [amount, targetRegisterId],
                );
                // Müşteri cari bakiyesi — Peşinatlı Cari Düzeltmesi (madde 4):
                //   Peşinatlı randevuda ana satış fişi `remaining_amount=0` ile
                //   yazıldığı için cari henüz oluşmamıştır. Burada
                //     • cari yaratma:  += (total − deposit − paidRemainderBefore)
                //     • tahsilat simetrisi: −= amount (CH_TAHSILAT)
                //   tek sorguda birleştirilir. Yeni `customerDelta` = kalan kısım.
                //   Eğer amount = kalan → net 0 (tam tahsilat). Kısmi tahsilatta
                //   net pozitif (kalan borç cari olarak kalır).
                //   Bug ARZ düzeltmesi — kasa simetrisi ile entegre.
                //   (kasa.ts:1672 ile aynı desen — invoice.ts:984 paraleli).
                const totalPrice = Number(apt.total_price ?? 0);
                const depositAmt = Number(apt.deposit_amount ?? 0);
                const paidRemainderBefore = Number(apt.remainder_paid_amount ?? 0);
                const remainingAfter = Math.max(0, totalPrice - depositAmt - paidRemainderBefore - amount);
                const customerDelta = remainingAfter;
                if (customerDelta !== 0) {
                    const customersTable = `rex_${firmNr}_customers`;
                    await postgres
                        .query(
                            `UPDATE ${customersTable}
                                SET balance = COALESCE(balance, 0) + $1::numeric,
                                    updated_at = NOW()
                              WHERE id = $2::text::uuid`,
                            [customerDelta, customerId],
                        )
                        .catch((custErr: unknown) => {
                            const detail = custErr instanceof Error ? custErr.message : String(custErr);
                            console.warn('[collectAppointmentRemainder] customer balance update failed:', detail);
                        });
                }
            }

            // 3.5) Plan §6 Adım 4 — ana hizmet sales fişi INSERT.
            //      Peşinat fişi ile aynı `sale_group_id`, `deposit_sale_id` bağı.
            //      Tauri uyumu: ham SQL, `DO $$` YOK.
            //      Hata durumunda ana akışı bozmaz; sadece loglanır.
            //
            // Tek satış faturası (9.10.2026 kök düzeltme): `total_*` alanlarına
            // hizmet tam fiyatı (`apt.total_price` = 75.000) yazılır —
            // `amount` (kalan ödeme = 50.000) DEĞİL. Aksi halde "Toplam Harcama"
            // raporları avansı (`cari_avans` ayrı tabloda) saymadığı için
            // hizmet toplamı yalnızca kalan ödeme (50.000) olarak görünüyordu.
            //
            //   * `total_net / total_gross / net_amount` = hizmet tam fiyatı
            //   * `paid_amount` = alınan toplam = `deposit_amount + amount` (75.000)
            //   * `credit_amount` = 0 (tam ödeme — veresiye kalmadı)
            //   * `status = 'paid'` ve `payment_status` zaten cash_lines ile
            //     mutabık (90 yıllık kıdemli muhasebe denetimi: borç/alacak
            //     tek yönde, cari bakiye net 0).
            //   * `payment_method` — toplam ödemenin yöntemi (cash|transfer|card);
            //     birden fazla yöntemde revenueInPriceNotes: 'karışık' bırakılır.
            const salesTable = `rex_${firmNr}_${periodNr}_sales`;
            const saleItemsTable = `rex_${firmNr}_${periodNr}_sale_items`;
            const mainFicheNo = `BEAUTY-MAIN-${aptId}-${new Date().toISOString()
                .replace(/[-:]/g, '')
                .replace(/\..+/, '')
                .replace('T', '')
                .slice(0, 14)}`;
            const trcode = 7;
            const ficheType = 'sales_invoice';
            const paymentMethodLabel = paymentMethod === 'card' ? 'card' : 'cash';
            // Tam hizmet fiyatı (75.000); avans dahil toplam — kalan ödeme
            // (`amount`) DEĞİL. total_price 0 ise fallback olarak amount
            // (eski davranış) — bu istisna korunur.
            const totalPriceForSale = Math.max(0, Number(apt.total_price ?? 0));
            const depositAmtForSale = Math.max(0, Number(apt.deposit_amount ?? 0));
            const paidRemainderBeforeForSale = Math.max(0, Number(apt.remainder_paid_amount ?? 0));
            const paidAfter = Math.min(
                totalPriceForSale || amount,
                depositAmtForSale + paidRemainderBeforeForSale + amount,
            );
            const saleGross = totalPriceForSale || amount;
            const creditAfter = Math.max(0, saleGross - paidAfter);
            const saleStatus = creditAfter <= 0 ? 'paid' : 'completed';
            const mainNotes = `Güzellik hizmet — toplam fatura (avans dahil) — ${aptId}${notes ? ` (${notes})` : ''}`;
            let mainSaleId: string | null = null;
            try {
                const salesInsert = await postgres.query<{ id: string; fiche_no: string }>(
                    `INSERT INTO ${salesTable}
                        (id, firm_nr, period_nr, fiche_no, document_no, trcode, fiche_type,
                         customer_id, customer_name, total_net, total_vat, total_gross,
                         total_discount, net_amount,
                         total_cost, gross_profit, profit_margin,
                         paid_amount, credit_amount,
                         currency, currency_rate,
                         status, payment_method, notes, header_fields,
                         linked_appointment_id, deposit_sale_id, parent_sale_id, sale_group_id,
                         is_deposit, created_at, updated_at)
                     VALUES
                        (gen_random_uuid(), $1::text, $2::text,
                         $3::text, $3::text, $4::int, $5::text,
                         $6::text::uuid, $7::text,
                         $8::numeric, 0::numeric, $8::numeric,
                         0::numeric, $8::numeric,
                         $11::numeric, $12::numeric, $13::numeric,
                         $9::numeric, $10::numeric,
                         'IQD'::text, 1::numeric,
                         $14::text, $15::text, $16::text, '{}'::jsonb,
                         $17::text::uuid, $18::text::uuid, NULL, $19::text,
                         false::boolean, NOW(), NOW())
                     ON CONFLICT (fiche_no) DO NOTHING
                     RETURNING id, fiche_no`,
                    [
                        firmNr,         // 1
                        periodNr,       // 2
                        mainFicheNo,    // 3
                        trcode,         // 4
                        ficheType,      // 5
                        customerId,     // 6
                        customerName,   // 7
                        saleGross,      // 8
                        paidAfter,      // 9
                        creditAfter,    // 10
                        serviceCost,    // 11 — total_cost
                        (saleGross - serviceCost), // 12 — gross_profit
                        saleGross > 0 ? Math.round(((saleGross - serviceCost) / saleGross) * 10000) / 100 : 0, // 13 — profit_margin (%)
                        saleStatus,     // 14
                        paymentMethodLabel, // 15
                        mainNotes,      // 16
                        aptId,          // 17 — linked_appointment_id
                        depositSaleId,  // 18
                        saleGroupId,    // 19
                    ],
                );
                const insertedRows = (salesInsert.rows ?? []) as Array<{ id: string; fiche_no: string }>;
                if (insertedRows[0]?.id) {
                    mainSaleId = insertedRows[0].id;
                    // Hizmet toplam tutarı (satır) — yine tam hizmet fiyatı,
                    // `amount` değil; böylece invoice preview / fatura PDF
                    // 75.000'lik tek kalem gösterir.
                    // K/Z: hizmet satırının maliyeti = serviceCost, kâr = saleGross - serviceCost.
                    await postgres.query(
                        `INSERT INTO ${saleItemsTable}
                            (id, invoice_id, product_id, quantity, unit_price, vat_rate,
                             discount_rate, discount_amount, total_amount, net_amount,
                             unit_cost, total_cost, gross_profit, item_type, item_name)
                         VALUES
                            (gen_random_uuid(), $1::text::uuid, NULL, 1, $2::numeric, 0,
                             0, 0, $2::numeric, $2::numeric,
                             $3::numeric, $3::numeric, ($2::numeric - $3::numeric), 'service'::text, $4::text)`,
                        [mainSaleId, saleGross, serviceCost, serviceName],
                    );

                    // Depozito (Peşinat Avansı) — 2. satır.
                    // Sadece deposit_amount > 0 ise eklenir.
                    // Brüt toplamı iki kez saymamak için K/Z'ye etki etmez (cost=0, profit=0).
                    // item_type='deposit' → fatura önizleme brütten düşer
                    // (Net = brüt − peşinat).
                    if (depositAmtForSale > 0) {
                        await postgres.query(
                            `INSERT INTO ${saleItemsTable}
                                (id, invoice_id, product_id, quantity, unit_price, vat_rate,
                                 discount_rate, discount_amount, total_amount, net_amount,
                                 unit_cost, total_cost, gross_profit, item_type, item_name)
                             VALUES
                                (gen_random_uuid(), $1::text::uuid, NULL, 1, $2::numeric, 0,
                                 0, 0, $2::numeric, $2::numeric,
                                 0, 0, 0, $3::text, $4::text)`,
                            [mainSaleId, depositAmtForSale, RES_ITEM_TYPE, RES_ITEM_NAME],
                        );
                    }
                    // randevuya remainder_sale_id + fiche_no geri yaz
                    await postgres.query(
                        `UPDATE ${appointmentTable}
                            SET remainder_sale_id = $2::text::uuid,
                                remainder_sale_fiche_no = $3::text,
                                sale_group_id = $4::text,
                                updated_at = NOW()
                          WHERE id = $1::text::uuid`,
                        [aptId, mainSaleId, mainFicheNo, saleGroupId],
                    );
                }
            } catch (salesErr) {
                const detail = salesErr instanceof Error ? salesErr.message : String(salesErr);
                console.warn('[collectAppointmentRemainder] main sale INSERT failed:', detail);
            }

            // 4) appointment_payments INSERT — payment_kind='remainder' audit trail
            const paymentId = uuidv4();
            await postgres.query(
                `INSERT INTO ${paymentsTable} (
                    id, appointment_id, customer_id, payment_kind, amount, currency,
                    provider, cash_register_id, cash_register_code, notes, paid_at, created_at
                ) VALUES (
                    $1::text::uuid, $2::text::uuid, $3::text::uuid, 'remainder', $4::numeric, 'IQD',
                    $5, $6::text::uuid, NULL, $7, NOW(), NOW()
                )`,
                [
                    paymentId,
                    aptId,
                    customerId,
                    amount,
                    paymentMethod === 'card' ? 'card' : 'cash',
                    targetRegisterId,
                    notes || `Beauty remainder payment (${paymentMethod})`,
                ],
            );

            // 5) appointment.remainder_paid_amount UPDATE
            await postgres.query(
                `UPDATE ${appointmentTable}
                    SET remainder_paid_amount = COALESCE(remainder_paid_amount, 0) + $1::numeric,
                        remainder_payment_date = NOW(),
                        updated_at = NOW()
                  WHERE id = $2::text::uuid`,
                [amount, aptId],
            );

            const result: { ok: boolean; paymentId?: string; saleId?: string; ficheNo?: string; error?: string } = {
                ok: true,
                paymentId,
            };
            if (mainSaleId) {
                result.saleId = mainSaleId;
                result.ficheNo = mainFicheNo;
            }
            return result;
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            console.warn('[collectAppointmentRemainder] failed:', msg);
            return { ok: false, error: msg };
        }
    },

    /**
     * Beauty POS — `in_progress` randevuyu kalan ödeme ile birlikte tek seferde
     * tamamlar. Atomik akış:
     *     1) collectAppointmentRemainder → cash_lines CH_TAHSILAT + remainder_paid_amount
     *     2) updateAppointmentStatus('completed') → status=COMPLETED + stok düşümü
     *        + paket seans tüketimi (mevcut yan etkiler)
     *
     * UI tarafı tek tıklama ile bu akışı tetikler; kalan tutar yetersizse UI
     * hata gösterir, kısmi tahsilat için `collectAppointmentRemainder` doğrudan
     * çağrılabilir (bu fonksiyon `amount >= remaining` zorunluluğu koymaz).
     */
    async completeAppointmentWithRemainder(input: {
        appointmentId: string;
        amount: number;
        paymentMethod?: 'cash' | 'card';
        cashRegisterId?: string | null;
        cashier?: string | null;
        notes?: string | null;
    }): Promise<{ ok: boolean; paymentId?: string; appointmentId?: string; error?: string }> {
        const aptId = String(input.appointmentId ?? '').trim();
        if (!aptId) return { ok: false, error: 'appointmentId zorunlu' };

        const collected = await beautyService.collectAppointmentRemainder(input);
        if (!collected.ok) return { ok: false, error: collected.error };

        try {
            await beautyService.updateAppointmentStatus(aptId, AppointmentStatus.COMPLETED);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            // Ödeme alındı ama status güncellenemedi — UI'a yansıt; operatör manuel tamamlar
            return {
                ok: false,
                appointmentId: aptId,
                paymentId: collected.paymentId,
                error: `Ödeme alındı ama tamamlama başarısız: ${msg}`,
            };
        }

        return { ok: true, appointmentId: aptId, paymentId: collected.paymentId };
    },
};
