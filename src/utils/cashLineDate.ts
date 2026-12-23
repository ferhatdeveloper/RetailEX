/**
 * cash_lines.date / TIMESTAMPTZ için güvenli ISO damgası.
 * Fatura formu `23.12.2026` gönderirse PostgREST 22008 ile INSERT'i reddeder;
 * kasa satırı silinmiş kalır.
 */
const TR_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function normalizeCashLineTimestamptz(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  const s = String(raw ?? '').trim();
  if (!s) return new Date().toISOString();

  const tr = s.match(TR_DATE);
  if (tr) {
    const day = tr[1].padStart(2, '0');
    const month = tr[2].padStart(2, '0');
    const year = tr[3];
    return `${year}-${month}-${day}T00:00:00.000Z`;
  }

  if (ISO_DATE.test(s)) return `${s}T00:00:00.000Z`;

  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  return new Date().toISOString();
}
