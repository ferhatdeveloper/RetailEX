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
        expect(src).toContain('Number(primaryLine?.duration_min ?? 30) * primaryQty');
    });

    it('takvim kartı tamamlanınca personel rengini bırakmaz', () => {
        const scheduler = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        expect(scheduler).toContain('Ödeme / tamamlandı personel rengini değiştirmez');
        expect(scheduler).not.toContain('completed = yeşil');
        expect(scheduler).toContain("borderLeft: `10px solid ${p.apt.specialist_color ?? p.apt.service_color ?? '#7c3aed'}`");
    });
});
