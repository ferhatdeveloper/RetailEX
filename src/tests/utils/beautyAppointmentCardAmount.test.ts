import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('randevu kartında işlem tutarı', () => {
    it('Detay gör sağında tutar gösterir', () => {
        const src = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        const detailButtons = src.split("{tm('bCardDetailView')}").length - 1;
        const amountMarks = src.split('data-testid="appointment-card-amount"').length - 1;
        expect(detailButtons).toBe(3);
        expect(amountMarks).toBe(3);
        expect(src).toContain('appointmentCardAmount(apt)');
        expect(src).toContain('appointmentCardAmount(p.apt)');
        expect(src).toContain("marginLeft: 'auto'");
        expect(src).toContain('appointmentCardAmountColor(apt)');
        expect(src).toContain('appointmentCardAmountColor(p.apt)');
        expect(src).toContain("completed:   { label: tm('bAppointmentCompleted'), color: '#059669'");
    });
});
