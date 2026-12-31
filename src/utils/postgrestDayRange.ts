/**
 * PostgREST timestamptz kolonunda takvim günü aralığı.
 * `date.lte.2026-12-31` değeri gece yarısına çevrilir; aynı gün öğleden sonraki
 * fatura ve kasa satırı ekstrede düşer. Bitiş günü ertesi günün başlangıcından
 * küçük (`lt`) yazılır, böylece bitiş gününün tamamı dahil kalır.
 */

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

export function nextCalendarDayYmd(ymd: string): string {
  const raw = String(ymd || '').trim();
  const m = YMD.exec(raw);
  if (!m) return raw;
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  return next.toISOString().slice(0, 10);
}

export function applyPostgrestInclusiveDayRange(
  query: Record<string, string>,
  column: string,
  start?: string,
  end?: string,
): void {
  const from = String(start || '').trim();
  const to = String(end || '').trim();
  if (from && to) {
    query.and = `(${column}.gte.${from},${column}.lt.${nextCalendarDayYmd(to)})`;
    return;
  }
  if (from) {
    query[column] = `gte.${from}`;
    return;
  }
  if (to) {
    query[column] = `lt.${nextCalendarDayYmd(to)}`;
  }
}
