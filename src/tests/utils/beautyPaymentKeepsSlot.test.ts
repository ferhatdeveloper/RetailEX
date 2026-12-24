import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('ödeme randevu yerini ve personel rengini korur', () => {
    it('kayıtlı randevu ödemesi saat ve süreyi yeniden yazmaz', () => {
        const src = readFileSync('src/components/beauty/components/AppointmentPOS.tsx', 'utf8');
        const payBlock = src.slice(src.indexOf('const handlePayComplete'), src.indexOf('const handlePayComplete') + 18000);
        const marker = payBlock.indexOf('Ödeme randevu saatini ve süresini yazmaz');
        expect(marker).toBeGreaterThan(-1);
        const existingPay = payBlock.slice(marker, marker + 1600);
        expect(existingPay).toContain('status: finalAptStatus');
        expect(existingPay).not.toContain('appointment_time:');
        expect(existingPay).not.toContain('duration:');
    });

    it('güncellemede çok satırlı ziyaret toplam süreyi tek karta yazmaz', () => {
        const src = readFileSync('src/components/beauty/components/AppointmentPOS.tsx', 'utf8');
        expect(src).toContain('appointmentBookLines.length <= 1');
        expect(src).toContain('beautyBookedLineDurationMin(primaryLine?.duration_min)');
        expect(src).not.toContain('Number(primaryLine?.duration_min ?? 30) * primaryQty');
    });

    it('adet randevu süresini çarpmaz', () => {
        const src = readFileSync('src/components/beauty/components/AppointmentPOS.tsx', 'utf8');
        expect(src).toContain('beautyBookedLineDurationMin(l.duration_min)');
        expect(src).not.toContain('(l.duration_min ?? 0) * l.qty');
        expect(src).not.toContain('duration_min ?? 30) * qty');
        expect(src).not.toContain('duration_min ?? 30) * lineQty');
    });

    it('takvim kartı tamamlanınca zemin personel renginde kalır, sol çizgi yeşile döner', () => {
        const scheduler = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        expect(scheduler).toContain('Kart zemini personel rengi. Sol çizgi işlem durumu: tamamlandı yeşil.');
        expect(scheduler).toContain("background: `${p.apt.specialist_color ?? p.apt.service_color ?? '#7c3aed'}50`");
        expect(scheduler).toContain("STATUS_CFG.completed?.color ?? '#059669'");
        expect(scheduler).not.toContain("borderLeft: `10px solid ${p.apt.specialist_color ?? p.apt.service_color ?? '#7c3aed'}`");
    });
});
