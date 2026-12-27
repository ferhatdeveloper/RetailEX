/**
 * Randevu POS oturum yükü.
 * Katalog veya gün randevuları bellekteyse aynı oturumda yeniden çekilmez.
 * Ödeme sonrası takvim satırı yerinde yamanır; fiyat ve tahsilat hesabı değişmez.
 */

import { beautyAppointmentDateKey } from './dateLocal';

export type BeautyPosAppointmentRange = { start: string; end: string } | null;

export type BeautyPosDayAppointment = {
    id?: string | null;
    date?: string;
    appointment_date?: string;
};

/** Store `*Loaded` ise katalog bu oturumda yeniden istenmez. */
export function shouldSkipBeautyPosCatalogReload(loaded: boolean): boolean {
    return loaded === true;
}

export function beautyPosRangeCoversDay(
    range: BeautyPosAppointmentRange,
    dayYmd: string,
): boolean {
    const day = String(dayYmd ?? '').trim().slice(0, 10);
    if (!range || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    const start = String(range.start ?? '').trim().slice(0, 10);
    const end = String(range.end ?? '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
    return start <= day && day <= end;
}

export function beautyPosAppointmentsOnDay<T extends BeautyPosDayAppointment>(
    rows: readonly T[],
    dayYmd: string,
): T[] {
    const day = String(dayYmd ?? '').trim().slice(0, 10);
    if (!day) return [];
    return (rows || []).filter((row) => beautyAppointmentDateKey(row) === day);
}

/**
 * Takvim o günü zaten yüklediyse POS gün havuzunu bellekten alır.
 * Aralık henüz bitmediyse ve birincil randevu yoksa ağ gerekir.
 */
export function reuseBeautyPosDayAppointments<T extends BeautyPosDayAppointment>(input: {
    dayYmd: string;
    lastRange: BeautyPosAppointmentRange;
    storeAppointments: readonly T[];
    storeLoading?: boolean;
    primaryId?: string | null;
}): T[] | null {
    const day = String(input.dayYmd ?? '').trim().slice(0, 10);
    if (!beautyPosRangeCoversDay(input.lastRange, day)) return null;
    const dayRows = beautyPosAppointmentsOnDay(input.storeAppointments, day);
    const primaryId = String(input.primaryId ?? '').trim();
    if (primaryId) {
        const hit = (input.storeAppointments || []).some(
            (row) => String(row.id ?? '').trim() === primaryId,
        );
        if (hit) {
            if (dayRows.some((row) => String(row.id ?? '').trim() === primaryId)) return dayRows;
            return [...input.storeAppointments];
        }
        if (input.storeLoading) return null;
        return null;
    }
    if (input.storeLoading && dayRows.length === 0 && (input.storeAppointments || []).length === 0) {
        return null;
    }
    return dayRows;
}

type DayPoolCache<T> = { day: string; rows: T[] };

let sessionDayPool: DayPoolCache<BeautyPosDayAppointment> | null = null;
const inflightDayPool = new Map<string, Promise<BeautyPosDayAppointment[]>>();

export function peekBeautyPosSessionDayPool<T extends BeautyPosDayAppointment>(
    dayYmd: string,
): T[] | null {
    const day = String(dayYmd ?? '').trim().slice(0, 10);
    if (!sessionDayPool || sessionDayPool.day !== day) return null;
    return sessionDayPool.rows as T[];
}

export function rememberBeautyPosSessionDayPool<T extends BeautyPosDayAppointment>(
    dayYmd: string,
    rows: readonly T[],
): void {
    const day = String(dayYmd ?? '').trim().slice(0, 10);
    if (!day) return;
    sessionDayPool = { day, rows: [...rows] };
}

export function invalidateBeautyPosSessionDayPool(): void {
    sessionDayPool = null;
}

/**
 * Aynı gün için uçuştaki isteği paylaşır; bellek varsa ağı çağırmaz.
 */
export async function resolveBeautyPosDayAppointments<T extends BeautyPosDayAppointment>(input: {
    dayYmd: string;
    lastRange: BeautyPosAppointmentRange;
    storeAppointments: readonly T[];
    storeLoading?: boolean;
    primaryId?: string | null;
    fetchRange: (start: string, end: string) => Promise<T[]>;
}): Promise<T[]> {
    const day = String(input.dayYmd ?? '').trim().slice(0, 10);
    const reused = reuseBeautyPosDayAppointments(input);
    if (reused) {
        rememberBeautyPosSessionDayPool(day, reused);
        return reused;
    }
    const cached = peekBeautyPosSessionDayPool<T>(day);
    if (cached) return cached;
    const pending = inflightDayPool.get(day);
    if (pending) return pending as Promise<T[]>;
    const request = (async () => {
        const rows = await input.fetchRange(day, day);
        rememberBeautyPosSessionDayPool(day, rows);
        return rows;
    })().finally(() => {
        inflightDayPool.delete(day);
    });
    inflightDayPool.set(day, request as Promise<BeautyPosDayAppointment[]>);
    return request;
}

export type BeautyPosAppointmentPatch = {
    id: string;
    [key: string]: unknown;
};

/** Takvim satırını yerinde günceller. Id yoksa liste aynı kalır. */
export function applyBeautyPosAppointmentPatches<T extends { id?: string | null }>(
    rows: readonly T[],
    patches: readonly BeautyPosAppointmentPatch[],
): T[] {
    if (!patches.length) return [...rows];
    const byId = new Map<string, BeautyPosAppointmentPatch>();
    for (const patch of patches) {
        const id = String(patch?.id ?? '').trim();
        if (id) byId.set(id, patch);
    }
    if (byId.size === 0) return [...rows];
    return (rows || []).map((row) => {
        const id = String(row.id ?? '').trim();
        const patch = id ? byId.get(id) : undefined;
        if (!patch) return row;
        const { id: _ignored, ...rest } = patch;
        return { ...row, ...rest };
    });
}

/** Ödeme kaydı bittikten sonra tam aralık yenilemesi gerekmez. */
export function shouldReloadSchedulerRangeAfterPosPayment(): boolean {
    return false;
}

/**
 * POS kapanınca takvim aralığı store'da duruyorsa tam aralık yenilenmez.
 * Aralık yoksa veya tahta aralığı değiştiyse dar yükleme gerekir.
 */
export function shouldSkipSchedulerReloadAfterPosClose(
    lastRange: BeautyPosAppointmentRange,
    boardRange: { start: string; end: string } | null | undefined,
): boolean {
    if (!lastRange || !boardRange) return false;
    const lastStart = String(lastRange.start ?? '').trim().slice(0, 10);
    const lastEnd = String(lastRange.end ?? '').trim().slice(0, 10);
    const boardStart = String(boardRange.start ?? '').trim().slice(0, 10);
    const boardEnd = String(boardRange.end ?? '').trim().slice(0, 10);
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(lastStart)
        || !/^\d{4}-\d{2}-\d{2}$/.test(lastEnd)
        || !/^\d{4}-\d{2}-\d{2}$/.test(boardStart)
        || !/^\d{4}-\d{2}-\d{2}$/.test(boardEnd)
    ) {
        return false;
    }
    return lastStart === boardStart && lastEnd === boardEnd;
}

/**
 * Tek gün satırlarını mevcut aralık listesine birleştirir.
 * Hafta/ay görünümünde diğer günler yerinde kalır; tahta boşalmaz.
 */
export function mergeBeautyDayAppointmentsIntoRange<T extends BeautyPosDayAppointment>(
    storeRows: readonly T[],
    dayYmd: string,
    dayRows: readonly T[],
): T[] {
    const day = String(dayYmd ?? '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [...(storeRows || [])];
    const kept = (storeRows || []).filter((row) => beautyAppointmentDateKey(row) !== day);
    return [...kept, ...(dayRows || [])];
}

type CategoryMaster = { code?: string | null; name?: string | null };

const categoryMastersByFirm = new Map<string, CategoryMaster[]>();
const categoryMastersInflight = new Map<string, Promise<CategoryMaster[]>>();

export function peekBeautyPosCategoryMasters(firmKey: string): CategoryMaster[] | null {
    const key = String(firmKey ?? '').trim() || '_';
    return categoryMastersByFirm.get(key) ?? null;
}

export async function loadBeautyPosCategoryMasters(
    firmKey: string,
    fetchAll: () => Promise<Array<{ code?: string | null; name?: string | null }>>,
): Promise<CategoryMaster[]> {
    const key = String(firmKey ?? '').trim() || '_';
    const cached = categoryMastersByFirm.get(key);
    if (cached) return cached;
    const pending = categoryMastersInflight.get(key);
    if (pending) return pending;
    const request = fetchAll()
        .then((rows) => {
            const mapped = (rows || []).map((row) => ({ code: row.code, name: row.name }));
            categoryMastersByFirm.set(key, mapped);
            return mapped;
        })
        .finally(() => {
            categoryMastersInflight.delete(key);
        });
    categoryMastersInflight.set(key, request);
    return request;
}

/**
 * Ürün kataloğu bu oturumda bir kez yüklendiyse (liste boş olsa bile) POS
 * açılışında getAll yeniden istenmez. Store doluysa da atlanır.
 */
export function shouldSkipBeautyPosProductCatalogSessionLoad(input: {
    productCount: number;
    sessionLoaded: boolean;
}): boolean {
    if (input.sessionLoaded) return true;
    return Number(input.productCount) > 0;
}

let productCatalogSessionLoaded = false;

export function peekBeautyPosProductCatalogLoaded(): boolean {
    return productCatalogSessionLoaded;
}

export function markBeautyPosProductCatalogLoaded(): void {
    productCatalogSessionLoaded = true;
}

/** Test yalıtımı. */
export function resetBeautyPosSessionLoadForTests(): void {
    sessionDayPool = null;
    inflightDayPool.clear();
    categoryMastersByFirm.clear();
    categoryMastersInflight.clear();
    productCatalogSessionLoaded = false;
}
