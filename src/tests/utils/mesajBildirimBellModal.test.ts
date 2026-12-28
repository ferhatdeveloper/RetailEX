import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('yaklaşan bildirimler zil modalı', () => {
    it('üst bandı kaldırır, zil modalında WhatsApp gönderir', () => {
        const layout = readFileSync('src/components/system/MainLayout.tsx', 'utf8');
        const clinic = readFileSync('src/components/beauty/index.tsx', 'utf8');
        const bell = readFileSync('src/components/system/MesajBildirimBellButton.tsx', 'utf8');
        expect(layout).not.toContain('MesajBildirimTopBanner');
        expect(layout).toContain('MesajBildirimBellButton');
        expect(clinic).toContain('MesajBildirimBellButton');
        expect(bell).toContain('PercentBodyModal');
        expect(bell).toContain('enqueueNotification');
        expect(bell).toContain('processPendingQueue');
        expect(bell).toContain("tm('beautyWaSend')");
        expect(bell).toContain('msg-notify-bell-count');
        expect(bell).toContain('rex-bell-nudge');
        expect(bell).toContain('rex-badge-pulse');
        expect(bell).toContain("tm('msgNotifyBellAria')");
    });
});
