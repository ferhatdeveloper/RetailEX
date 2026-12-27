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

/** Ad, saat, telefon ve altındaki hizmet satırı sığsın; kart yine de bir saat satırını aşmasın. */
export const BEAUTY_BOARD_READABLE_MIN = 60;

/**
 * Tahta kartı başlangıç saat satırının içinde kalır.
 * Kısa randevu şerit gibi kesilmesin diye satır içinde okunur taban uygulanır.
 */
export function beautyBoardPaintedInterval(
    startMin: number,
    duration: unknown,
    dayStartMin: number,
    dayEndMin: number,
    minMin = 15,
): { start: number; end: number } | null {
    if (!Number.isFinite(startMin)) return null;
    if (startMin >= dayEndMin || startMin + 1 <= dayStartMin) return null;
    const start = Math.max(startMin, dayStartMin);
    const hourEnd = Math.min(dayEndMin, (Math.floor(start / 60) + 1) * 60);
    if (hourEnd <= start) return null;
    const capped = beautyBoardPaintDurationMin(duration, minMin);
    let end = Math.min(start + capped, hourEnd, dayEndMin);
    const readable = Math.min(BEAUTY_BOARD_READABLE_MIN, hourEnd - start);
    end = Math.max(end, start + readable);
    end = Math.min(end, hourEnd, dayEndMin);
    if (end <= start) return null;
    return { start, end };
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

/** Yan yana duran randevu kartının okunur en dar genişliği. */
export const BEAUTY_BOARD_CARD_MIN_PX = 156;

/** Aynı anda yan yana düşen en fazla kart sayısı. */
export function beautyBoardMaxOverlapCols(
    assign: Iterable<{ cols: number }> | Map<string, { cols: number }>,
): number {
    const values = assign instanceof Map ? assign.values() : assign;
    let max = 1;
    for (const item of values) {
        const cols = Math.round(Number(item?.cols));
        if (Number.isFinite(cols) && cols > max) max = cols;
    }
    return max;
}

/** Çakışan kartlar daralmaz; sütun en az bu genişlikte kalır. */
export function beautyBoardOverlapLaneMinWidth(
    overlapCols: number,
    cardMinPx = BEAUTY_BOARD_CARD_MIN_PX,
): number {
    const cols = Math.max(1, Math.round(Number(overlapCols)) || 1);
    const card = Math.max(96, Math.round(Number(cardMinPx)) || BEAUTY_BOARD_CARD_MIN_PX);
    return cols * card;
}

/** Tahta genelinde tek şerit sayısı: en yoğun çakışma. */
export function beautyBoardUniformLaneCount(overlapCols: number): number {
    return Math.max(1, Math.round(Number(overlapCols)) || 1);
}

/**
 * Her kart aynı şerit kutusunu kullanır.
 * Yerel küme 2 sütun olsa bile genişlik tüm günün en yoğun şeridine göredir.
 */
export function beautyBoardUniformLaneBox(
    col: number,
    laneCount: number,
): { insetInlineStart: string; width: string } {
    const lanes = beautyBoardUniformLaneCount(laneCount);
    const widthPct = 100 / lanes;
    const idx = Math.max(0, Math.min(lanes - 1, Math.round(Number(col)) || 0));
    return {
        insetInlineStart: `${idx * widthPct}%`,
        width: `${widthPct}%`,
    };
}

/** Kaynak sütunları şerit sayısıyla orantılı büyür; kart genişliği her sütunda aynı kalır. */
export function beautyBoardGroupedColumnFlex(overlapCols: number, cardMinPx = BEAUTY_BOARD_CARD_MIN_PX): string {
    const lanes = beautyBoardUniformLaneCount(overlapCols);
    return `${lanes} 0 ${beautyBoardOverlapLaneMinWidth(lanes, cardMinPx)}px`;
}
