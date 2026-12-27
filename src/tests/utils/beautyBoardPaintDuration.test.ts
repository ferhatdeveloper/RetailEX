import { describe, expect, it } from 'vitest';
import { AppointmentStatus, type BeautyAppointment } from '../../types/beauty';
import {
    beautyBoardPaintDurationMin,
    beautyBoardPaintedInterval,
    beautyBookedLineDurationMin,
    buildBeautySpanPlacements,
} from '../../utils/beautyScheduleGrid';

function apt(partial: Partial<BeautyAppointment> & Pick<BeautyAppointment, 'id'>): BeautyAppointment {
    return {
        duration: 60,
        status: AppointmentStatus.SCHEDULED,
        total_price: 0,
        is_package_session: false,
        appointment_time: '10:00',
        time: '10:00',
        ...partial,
    };
}

const slots = ['10:00', '11:00', '12:00'];

function bucket(raw: string): string {
    const m = String(raw).match(/^(\d{1,2}):(\d{2})/);
    if (!m) return '';
    return `${m[1].padStart(2, '0')}:00`;
}

describe('tahta kartı bir saat yuvasında kalır', () => {
    it('120 ve 420 dakikalık kayıt kartı bir saate indirir', () => {
        expect(beautyBoardPaintDurationMin(120, 15)).toBe(60);
        expect(beautyBoardPaintDurationMin(420, 15)).toBe(60);
        expect(beautyBoardPaintDurationMin(60, 15)).toBe(60);
        expect(beautyBoardPaintDurationMin(5, 15)).toBe(15);
        expect(beautyBoardPaintDurationMin(5)).toBe(5);
    });

    it('adet hizmet süresini uzatmaz', () => {
        expect(beautyBookedLineDurationMin(60)).toBe(60);
        expect(beautyBookedLineDurationMin(5)).toBe(5);
        expect(beautyBookedLineDurationMin(undefined)).toBe(30);
    });

    it('10:00 randevusu 120 dakika olsa da sonraki saat satırını kaplamaz', () => {
        const placements = buildBeautySpanPlacements(
            [apt({ id: 'long', duration: 120 })],
            slots,
            60,
            bucket,
        );
        expect(placements).toHaveLength(1);
        expect(placements[0]?.startIdx).toBe(0);
        expect(placements[0]?.span).toBe(1);
    });

    it('kısa kart saat satırında okunur kalır ve sonraki saate taşmaz', () => {
        const short = beautyBoardPaintedInterval(10 * 60, 15, 9 * 60, 23 * 60, 15);
        expect(short).toEqual({ start: 10 * 60, end: 11 * 60 });
        const late = beautyBoardPaintedInterval(10 * 60 + 30, 15, 9 * 60, 23 * 60, 15);
        expect(late?.end).toBe(11 * 60);
        const long = beautyBoardPaintedInterval(10 * 60, 120, 9 * 60, 23 * 60, 15);
        expect(long).toEqual({ start: 10 * 60, end: 11 * 60 });
    });
});
