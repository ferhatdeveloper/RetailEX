import { AppointmentStatus, appointmentStatusMatches, type BeautyAppointment } from '../types/beauty';
import { formatMoneyAmount } from './formatMoney';

const STATUS_AMOUNT_COLOR: Record<string, string> = {
    scheduled: '#6366f1',
    confirmed: '#0284c7',
    pre_paid: '#7c3aed',
    in_progress: '#d97706',
    completed: '#059669',
    closed: '#059669',
    cancelled: '#dc2626',
    canceled: '#dc2626',
    no_show: '#9ca3af',
    noshow: '#9ca3af',
};

type AppointmentPriceSource = BeautyAppointment & { service_price?: number | string | null };

function positiveMoney(value: unknown): number {
    const n = Number(value ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Kartta gösterilecek işlem tutarı. Kayıtlı fiyat yoksa katalog fiyatına düşer. */
export function beautyAppointmentCardAmountValue(apt: AppointmentPriceSource): number {
    const listed = positiveMoney(apt.total_price);
    if (listed > 0) return listed;
    return positiveMoney(apt.service_price);
}

export function beautyAppointmentCardAmountText(apt: AppointmentPriceSource): string {
    const n = beautyAppointmentCardAmountValue(apt);
    if (n <= 0) return '—';
    return formatMoneyAmount(n, { minFrac: 0, maxFrac: 0 });
}

/** Tamamlanan kartta fiyat yeşil kalır; tutar yoksa soluk gri. */
export function beautyAppointmentCardAmountColor(apt: AppointmentPriceSource): string {
    if (beautyAppointmentCardAmountValue(apt) <= 0) return '#9ca3af';
    if (appointmentStatusMatches(apt.status, AppointmentStatus.COMPLETED)) return '#059669';
    const key = String(apt.status ?? '').trim().toLowerCase();
    return STATUS_AMOUNT_COLOR[key] ?? STATUS_AMOUNT_COLOR.scheduled;
}
