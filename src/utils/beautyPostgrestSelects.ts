/**
 * Klinik PostgREST dar `select` listeleri ve 40'lık kimlik parçası yardımcısı.
 * Eksik kolon 400'ünde çağıran taraf `select=*` yedeğine düşer.
 */

export const BEAUTY_PGREST_ID_CHUNK = 40;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Randevu aralığı — `enrich:false` ile aynı dar liste (deposit / remainder / klinik alanlar dahil). */
export const BEAUTY_APPOINTMENT_RANGE_SELECT =
    'id,client_id,service_id,specialist_id,device_id,body_region_id,appointment_date,appointment_time,duration,status,type,notes,total_price,commission_amount,is_package_session,package_purchase_id,session_series_id,reminder_sent,branch_id,room_id,tele_meeting_url,booking_channel,corporate_account_id,reminder_sent_at,last_notification_channel,confirmation_call_at,pre_visit_activity_at,treatment_degree,treatment_shots,clinical_data,deposit_amount,deposit_date,deposit_provider,deposit_sale_id,deposit_sale_fiche_no,remainder_sale_id,remainder_sale_fiche_no,sale_group_id,remainder_paid_amount,created_at,updated_at';

export const BEAUTY_SERVICES_CATALOG_SELECT =
    'id,name,category,parent_category,duration_min,price,cost_price,color,commission_rate,description,requires_device,expected_shots,default_sessions,follow_up_reminder_days,is_active';

export const ERP_SERVICES_CATALOG_SELECT =
    'id,name,category,unit,unit_price,purchase_price,description,is_active,firm_nr';

export const PRODUCTS_SERVICE_CATALOG_SELECT =
    'id,name,material_type,materialtype,category_code,categorycode,unit,price,cost,description,is_active,firm_nr';

export const BEAUTY_SPECIALISTS_CATALOG_SELECT =
    'id,name,phone,email,specialty,color,commission_rate,product_unit_commission,is_active,avatar_url,working_hours';

export const BEAUTY_DEVICES_CATALOG_SELECT =
    'id,name,is_active,device_type,serial_number,manufacturer,model,total_shots,max_shots,maintenance_due,last_maintenance,status,purchase_date,warranty_expiry,notes';

export const BEAUTY_PACKAGES_CATALOG_SELECT =
    'id,name,description,service_id,total_sessions,price,cost_price,discount_pct,validity_days,color,is_active';

export const BEAUTY_SERVICES_NAME_SELECT = 'id,name,color';
export const PRODUCTS_NAME_SELECT = 'id,name';
export const BEAUTY_SPECIALISTS_NAME_SELECT = 'id,name,color';
export const CUSTOMERS_NAME_PHONE_SELECT = 'id,name,phone,phone2';
export const CUSTOMERS_NAME_SELECT = 'id,name';
export const BEAUTY_DEVICES_NAME_SELECT = 'id,name';
export const ERP_SERVICES_NAME_SELECT = 'id,name';
export const USERS_SPECIALIST_SELECT = 'id,full_name,username,phone,email';

export const BEAUTY_SALES_DAY_SELECT =
    'id,invoice_number,customer_id,subtotal,discount,tax,total,payment_method,payment_status,paid_amount,remaining_amount,notes,created_at,linked_appointment_id,deposit_sale_id,parent_sale_id,sale_group_id,is_deposit';

export const BEAUTY_SALE_ITEMS_DAY_SELECT =
    'id,sale_id,item_type,item_id,name,quantity,unit_price,discount,total,staff_id,commission_amount';

/** Takvim ürün etiketi — satış başlığı */
export const BEAUTY_SALE_LABEL_SALES_SELECT = 'id,notes,linked_appointment_id';

/** Takvim ürün etiketi — kalem adı */
export const BEAUTY_SALE_LABEL_ITEMS_SELECT = 'sale_id,name,item_type';

/** Takvim son işlem (shot / derece) */
export const BEAUTY_LAST_TREATMENT_SELECT =
    'client_id,treatment_shots,treatment_degree,appointment_date,status,updated_at';

/** Anket zenginleştirme — randevu başlığı */
export const BEAUTY_SURVEY_APPOINTMENT_SELECT =
    'id,specialist_id,service_id,appointment_date,appointment_time';

export const BEAUTY_SURVEY_NAME_SELECT = 'id,name';

export const CARI_AVANS_DAY_AMOUNT_SELECT = 'amount,status';
export const CARI_AVANS_DAY_ROWS_SELECT = 'id,amount,status,notes,created_at,applied_sale_id';

export const BEAUTY_CANCELLED_RECEIPT_SELECT = 'invoice_number,payment_status';

export const BEAUTY_CANCELLED_PAYMENT_STATUSES = [
    'cancelled',
    'canceled',
    'refunded',
    'void',
    'iptal',
    'silindi',
    'deleted',
] as const;

/** UUID listesi — tekrar yok, PostgREST `in.()` için güvenli. */
export function filterBeautyPostgrestUuidIds(ids: string[]): string[] {
    return [...new Set((ids ?? []).map((id) => String(id ?? '').trim()))].filter((id) => UUID_RE.test(id));
}

/** Kimlikleri sabit boyutlu parçalara böler. Boş listede boş dizi. */
export function chunkBeautyPostgrestIds(
    ids: string[],
    chunkSize: number = BEAUTY_PGREST_ID_CHUNK,
): string[][] {
    const size = Math.max(1, Math.floor(Number(chunkSize) || BEAUTY_PGREST_ID_CHUNK));
    const list = ids ?? [];
    if (!list.length) return [];
    const out: string[][] = [];
    for (let i = 0; i < list.length; i += size) {
        out.push(list.slice(i, i + size));
    }
    return out;
}

/**
 * Parçaları Promise.all ile çeker. Bir parça hata verirse diğerleri korunur.
 */
export async function fetchBeautyPostgrestChunksParallel<T>(
    chunks: string[][],
    fetchChunk: (chunk: string[]) => Promise<T[] | null | undefined>,
): Promise<T[]> {
    if (!chunks.length) return [];
    const parts = await Promise.all(
        chunks.map(async (chunk) => {
            try {
                const rows = await fetchChunk(chunk);
                return Array.isArray(rows) ? rows : [];
            } catch {
                return [] as T[];
            }
        }),
    );
    const out: T[] = [];
    for (const part of parts) out.push(...part);
    return out;
}

/** PostgREST 400 / eksik kolon — dar select yedeği için. */
export function isPostgrestMissingColumnError(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error ?? '');
    if (!msg) return false;
    if (/PGRST204/i.test(msg)) return true;
    if (/\b42703\b/.test(msg)) return true;
    if (/Could not find the ['"`]?[\w]+['"`]? column/i.test(msg)) return true;
    if (/column [\w."]+ does not exist/i.test(msg)) return true;
    if (/schema cache/i.test(msg) && /column/i.test(msg)) return true;
    if (/\b400\b/.test(msg) && /column|PGRST|schema cache/i.test(msg)) return true;
    return false;
}

export function isBeautySalePaidStatus(paymentStatus: unknown): boolean {
    const raw = paymentStatus == null ? 'paid' : String(paymentStatus);
    return raw === 'paid';
}

export function isBeautyCancelledPaymentStatus(paymentStatus: unknown): boolean {
    const key = String(paymentStatus ?? '').toLowerCase();
    return (BEAUTY_CANCELLED_PAYMENT_STATUSES as readonly string[]).includes(key);
}

export function isCariAvansOpenOrApplied(status: unknown): boolean {
    const key = String(status ?? '').trim().toLowerCase();
    return key === 'open' || key === 'applied';
}
