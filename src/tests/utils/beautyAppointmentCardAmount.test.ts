import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AppointmentStatus, type BeautyAppointment } from '../../types/beauty';
import {
    beautyAppointmentCardAmountColor,
    beautyAppointmentCardAmountText,
    beautyAppointmentCardAmountValue,
} from '../../utils/beautyAppointmentCardAmount';

function apt(partial: Partial<BeautyAppointment> & Pick<BeautyAppointment, 'status'>): BeautyAppointment {
    return {
        id: 'apt-1',
        duration: 60,
        total_price: 0,
        is_package_session: false,
        ...partial,
    };
}

describe('randevu kartı işlem tutarı', () => {
    it('kayıtlı fiyatı yazar, yoksa katalog fiyatına düşer', () => {
        expect(beautyAppointmentCardAmountValue(apt({ status: AppointmentStatus.SCHEDULED, total_price: 40000 }))).toBe(40000);
        expect(beautyAppointmentCardAmountText(apt({ status: AppointmentStatus.COMPLETED, total_price: 40000 }))).toBe('40.000');
        expect(beautyAppointmentCardAmountValue(apt({
            status: AppointmentStatus.COMPLETED,
            total_price: 0,
            service_price: 30000,
        }))).toBe(30000);
        expect(beautyAppointmentCardAmountText(apt({ status: AppointmentStatus.COMPLETED, total_price: 0 }))).toBe('—');
    });

    it('tamamlanan kartta fiyat yeşil kalır', () => {
        expect(beautyAppointmentCardAmountColor(apt({ status: AppointmentStatus.COMPLETED, total_price: 40000 }))).toBe('#059669');
        expect(beautyAppointmentCardAmountColor(apt({ status: 'closed' as AppointmentStatus, total_price: 15000 }))).toBe('#059669');
        expect(beautyAppointmentCardAmountColor(apt({ status: AppointmentStatus.SCHEDULED, total_price: 40000 }))).toBe('#6366f1');
        expect(beautyAppointmentCardAmountColor(apt({ status: AppointmentStatus.COMPLETED, total_price: 0 }))).toBe('#9ca3af');
    });

    it('fiyat kartın görünen yüzünde durur, kırpılan alt satıra bağlı kalmaz', () => {
        const scheduler = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        const staff = readFileSync('src/components/beauty/components/StaffTimelineView.tsx', 'utf8');
        const queue = readFileSync('src/components/beauty/components/QueueModeResourceList.tsx', 'utf8');
        const mark = readFileSync('src/components/beauty/components/AppointmentCardAmount.tsx', 'utf8');
        const cardStart = scheduler.indexOf('const renderAptCard');
        const cardEnd = scheduler.indexOf('if (showNewPage)', cardStart + 1);
        const cardSrc = scheduler.slice(cardStart, cardEnd > cardStart ? cardEnd : cardStart + 12000);
        const amountAt = cardSrc.indexOf('<AppointmentCardAmount apt={apt}');
        const serviceAt = cardSrc.indexOf('data-testid="appointment-card-service"');
        const deviceStart = scheduler.indexOf('<AppointmentCardAmount apt={p.apt}');
        expect(mark).toContain('data-testid="appointment-card-amount"');
        expect(mark).toContain("marginLeft: 'auto'");
        expect(amountAt).toBeGreaterThan(0);
        expect(serviceAt).toBeGreaterThan(amountAt);
        expect(deviceStart).toBeGreaterThan(0);
        expect(scheduler).toContain('<AppointmentCardAmount apt={apt} fontSize={10} />');
        expect(scheduler).toContain("completed:   { label: tm('bAppointmentCompleted'), color: '#059669'");
        expect(staff).toContain('<AppointmentCardAmount apt={p.apt}');
        expect(queue).toContain('<AppointmentCardAmount apt={display}');
    });
});
