/**
 * Randevu satış notu `rex_appt:<uuid>` için PostgREST `or` süzgeci.
 * N randevu için N ayrı `notes=like.*rex_appt:id*` yerine URL-güvenli parça sorgusu.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Notes `or` parçası — 20 kimlik URL uzunluğu için güvenli. */
export const BEAUTY_APPT_NOTES_OR_CHUNK = 20;

/** UUID listesi (tekrar yok, URL için güvenli). */
export function filterBeautyAppointmentNoteIds(ids: string[]): string[] {
    return [...new Set((ids ?? []).map((id) => String(id ?? '').trim()))].filter((id) => UUID_RE.test(id));
}

/**
 * Tek parça PostgREST `or` değeri.
 * Örnek: `(notes.like.*rex_appt:ID1*,notes.like.*rex_appt:ID2*)`
 * Boş / geçersiz listede boş string döner.
 */
export function buildBeautyAppointmentNotesOrFilter(ids: string[]): string {
    const uuidIds = filterBeautyAppointmentNoteIds(ids);
    if (!uuidIds.length) return '';
    return `(${uuidIds.map((id) => `notes.like.*rex_appt:${id}*`).join(',')})`;
}

/** Kimlikleri `chunkSize` (varsayılan 20) parçalara bölüp `or` süzgeçleri üretir. */
export function chunkBeautyAppointmentNotesOrFilters(
    ids: string[],
    chunkSize: number = BEAUTY_APPT_NOTES_OR_CHUNK,
): string[] {
    const uuidIds = filterBeautyAppointmentNoteIds(ids);
    const size = Math.max(1, Math.min(40, Math.floor(Number(chunkSize) || BEAUTY_APPT_NOTES_OR_CHUNK)));
    const out: string[] = [];
    for (let i = 0; i < uuidIds.length; i += size) {
        const filter = buildBeautyAppointmentNotesOrFilter(uuidIds.slice(i, i + size));
        if (filter) out.push(filter);
    }
    return out;
}
