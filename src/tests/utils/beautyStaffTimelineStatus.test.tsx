import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AppointmentStatus, type BeautyAppointment } from '../../types/beauty';
import { translate } from '../../locales/module-translations';
import {
    beautyStaffTimelineBoxTone,
    staffTimelineAppointmentCards,
    staffTimelineStatusLabel,
} from '../../utils/beautyStaffTimelineStatus';

const DAY = '2026-10-26';
const CUSTOMER = 'aram-1';

function apt(partial: Partial<BeautyAppointment> & Pick<BeautyAppointment, 'id' | 'status'>): BeautyAppointment {
    return {
        duration: 60,
        total_price: 0,
        is_package_session: false,
        customer_id: CUSTOMER,
        client_id: CUSTOMER,
        customer_name: 'ARAM',
        staff_id: 'staff-1',
        appointment_date: DAY,
        date: DAY,
        service_color: '#22c55e',
        ...partial,
    };
}

describe('personel takvimi durum rengi', () => {
    it('tamamlanan ve kapanan kart yeşil sınıf ile Tamamlandı alır', () => {
        for (const status of ['completed', 'closed', AppointmentStatus.COMPLETED]) {
            const tone = beautyStaffTimelineBoxTone(status);
            expect(tone.className).toContain('beauty-staff-apt--green');
            expect(tone.background).toBe('#d1fae5');
            expect(tone.completed).toBe(true);
            expect(staffTimelineStatusLabel(tone, (key) => translate(key, 'tr'))).toBe('Tamamlandı');
        }
    });

    it('bekleyen kart yeşil olmaz ve Tamamlandı yazmaz', () => {
        for (const status of ['scheduled', 'pre_paid', AppointmentStatus.SCHEDULED, '']) {
            const tone = beautyStaffTimelineBoxTone(status);
            expect(tone.className).not.toContain('green');
            expect(tone.className).toContain('beauty-staff-apt--waiting');
            expect(tone.background).toBe('#ede9fe');
            expect(tone.background).not.toBe('#d1fae5');
            const label = staffTimelineStatusLabel(tone, (key) => translate(key, 'tr'));
            expect(label).toBe('Bekliyor');
            expect(label).not.toBe('Tamamlandı');
        }
    });

    it('iptal kırmızı, gelmedi gri, başladı ve onaylandı mevcut paletten ayrılır', () => {
        const tr = (key: string) => translate(key, 'tr');
        const cancelled = beautyStaffTimelineBoxTone('cancelled');
        const noShow = beautyStaffTimelineBoxTone('no_show');
        const started = beautyStaffTimelineBoxTone('in_progress');
        const confirmed = beautyStaffTimelineBoxTone('confirmed');
        expect(cancelled.background).toBe('#fee2e2');
        expect(staffTimelineStatusLabel(cancelled, tr)).toBe('İptal');
        expect(noShow.background).toBe('#f3f4f6');
        expect(staffTimelineStatusLabel(noShow, tr)).toBe('Gelmedi');
        expect(started.background).toBe('#fef3c7');
        expect(staffTimelineStatusLabel(started, tr)).toBe('Başladı');
        expect(confirmed.background).toBe('#e0f2fe');
        expect(staffTimelineStatusLabel(confirmed, tr)).toBe('Onaylandı');
        expect(cancelled.className).not.toContain('green');
        expect(noShow.className).not.toContain('green');
    });

    it('aynı müşterinin biri tamamlandı biri bekleyen iki randevusu ayrı boyanır', () => {
        const cards = staffTimelineAppointmentCards([
            apt({
                id: 'done',
                status: AppointmentStatus.COMPLETED,
                appointment_time: '09:00',
                time: '09:00',
                service_name: 'HIGHLIGHT',
                total_price: 25_000,
            }),
            apt({
                id: 'wait',
                status: AppointmentStatus.SCHEDULED,
                appointment_time: '10:00',
                time: '10:00',
                service_name: 'STRONG',
                total_price: 5_000,
            }),
        ], { mergeConsecutiveSameCustomer: true });

        expect(cards).toHaveLength(2);
        expect(cards.map((card) => card.customer_name)).toEqual(['ARAM', 'ARAM']);
        const tones = cards.map((card) => beautyStaffTimelineBoxTone(card.status));
        expect(tones[0]?.background).not.toBe(tones[1]?.background);
        expect(tones.map((tone) => tone.label).sort()).toEqual(['Bekliyor', 'Tamamlandı']);
        expect(tones.find((tone) => tone.label === 'Bekliyor')?.className).not.toContain('green');
        expect(cards.find((card) => card.id === 'wait')?.total_price).toBe(5_000);
        expect(cards.find((card) => card.id === 'done')?.total_price).toBe(25_000);
    });

    it('aynı durumdaki ardışık satırlar tek kartta kalır', () => {
        const cards = staffTimelineAppointmentCards([
            apt({
                id: '1',
                status: AppointmentStatus.COMPLETED,
                appointment_time: '09:00',
                time: '09:00',
                service_name: 'HIGHLIGHT',
                total_price: 20_000,
            }),
            apt({
                id: '2',
                status: AppointmentStatus.COMPLETED,
                appointment_time: '10:00',
                time: '10:00',
                service_name: 'STRONG',
                total_price: 5_000,
            }),
        ], { mergeConsecutiveSameCustomer: true });
        expect(cards).toHaveLength(1);
        expect(cards[0]?.service_name).toContain('HIGHLIGHT');
        expect(cards[0]?.service_name).toContain('STRONG');
        expect(cards[0]?.total_price).toBe(25_000);
        expect(beautyStaffTimelineBoxTone(cards[0]?.status).label).toBe('Tamamlandı');
    });
});

describe('StaffTimelineView durum boyası', () => {
    it('tamamlanan kart zemini personel renginde kalır, sol çizgi yeşile döner', () => {
        const timeline = readFileSync('src/components/beauty/components/StaffTimelineView.tsx', 'utf8');
        const queue = readFileSync('src/components/beauty/components/QueueModeResourceList.tsx', 'utf8');
        expect(timeline).toMatch(/queueMode\s*\?\s*\([\s\S]*?useStatusTint/);
        expect(timeline).toContain('const borderColor = tone.accent');
        expect(timeline).toContain('background: `${specColor}50`');
        expect(queue).toContain("const bar = done ? '#059669' : '#7c3aed'");
        expect(queue).toContain('beautyStaffTimelineBoxTone(display.status).completed');
        expect(queue).toContain('const bg = `${specColor}50`');
        expect(staffTimelineStatusLabel(beautyStaffTimelineBoxTone(AppointmentStatus.COMPLETED))).toBe('Tamamlandı');
        expect(beautyStaffTimelineBoxTone(AppointmentStatus.COMPLETED).accent).toBe('#059669');
    });
});
