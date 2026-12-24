import type { BeautyAppointment } from '../types/beauty';

export interface BeautySpanPlacement {
    apt: BeautyAppointment;
    startIdx: number;
    span: number;
}

/** Tahta kartının çizileceği en uzun süre: bir saat yuvası. */
export const BEAUTY_BOARD_HOUR_CAP_MIN = 60;

/**
 * Randevu kartı tahtada bir saat satırını aşmaz.
 * Kayıtlı süre daha uzunsa (adet veya ziyaret toplamı) kart yerinde kalır.
 */
export function beautyBoardPaintDurationMin(duration: unknown, minMin = 1): number {
    const n = Math.round(Number(duration));
    const raw = Number.isFinite(n) && n > 0 ? n : 30;
    const floor = Math.max(1, Math.round(minMin) || 1);
    return Math.min(Math.max(floor, raw), BEAUTY_BOARD_HOUR_CAP_MIN);
}

/** Randevu süresi hizmet dakikasıdır. Adet fiyatı değiştirir, kartı uzatmaz. */
export function beautyBookedLineDurationMin(durationMin: unknown): number {
    const n = Math.round(Number(durationMin));
    if (!Number.isFinite(n) || n <= 0) return 30;
    return n;
}

/**
 * Randevuları slot satırlarına yayar: her satırda en fazla bir randevu (çakışanlar atlanır).
 */
export function buildBeautySpanPlacements(
    apts: BeautyAppointment[],
    slots: string[],
    intervalMin: number,
    slotBucket: (raw: string, interval: number) => string
): BeautySpanPlacement[] {
    const N = slots.length;
    const parseStart = (a: BeautyAppointment): number | null => {
        const raw = String(a.appointment_time ?? a.time ?? '').trim();
        const m = raw.match(/^(\d{1,2}):(\d{2})/);
        if (!m) return null;
        const hh = Number(m[1]);
        const mm = Number(m[2]);
        if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
        return hh * 60 + mm;
    };

    const sorted = [...apts].sort((a, b) => (parseStart(a) ?? 0) - (parseStart(b) ?? 0));
    const owner: (string | null)[] = Array(N).fill(null);
    const out: BeautySpanPlacement[] = [];

    for (const apt of sorted) {
        const bucket = slotBucket(String(apt.appointment_time ?? apt.time ?? ''), intervalMin);
        const startIdx = slots.indexOf(bucket);
        if (startIdx < 0) continue;
        const dur = beautyBoardPaintDurationMin(apt.duration ?? 30);
        const span = Math.min(Math.max(1, Math.ceil(dur / intervalMin)), N - startIdx);
        let conflict = false;
        for (let k = startIdx; k < startIdx + span; k++) {
            if (owner[k]) {
                conflict = true;
                break;
            }
        }
        if (conflict) continue;
        for (let k = startIdx; k < startIdx + span; k++) owner[k] = apt.id;
        out.push({ apt, startIdx, span });
    }
    return out;
}

export function isBeautySpanContinuation(i: number, placements: BeautySpanPlacement[]): boolean {
    return placements.some(p => i > p.startIdx && i < p.startIdx + p.span);
}
