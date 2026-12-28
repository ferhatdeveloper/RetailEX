import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Klinik kabuk kod bölme', () => {
    it('ilk açılışta dashboard statik; rapor, POS, CRM ve uzmanlık ekranları lazy', () => {
        const indexSrc = readFileSync(resolve('src/components/beauty/index.tsx'), 'utf8');
        expect(indexSrc).toContain("import { ClinicDashboard } from './components/ClinicDashboard'");
        expect(indexSrc).toContain("import { LanguageSelectionModal } from '../system/LanguageSelectionModal'");
        expect(indexSrc).not.toContain("import { ReportsModule } from '../reports/ReportsModule'");
        expect(indexSrc).not.toContain("import { AppointmentPOS } from './components/AppointmentPOS'");
        expect(indexSrc).not.toContain("import { SmartScheduler } from './components/SmartScheduler'");
        expect(indexSrc).not.toContain("import { ClientCRM } from './components/ClientCRM'");
        expect(indexSrc).toContain("lazyWithChunkRecovery(() => import('../reports/ReportsModule'))");
        expect(indexSrc).toContain("import('./components/AppointmentPOS')");
        expect(indexSrc).toContain("import('./components/SmartScheduler')");
        expect(indexSrc).toContain('<Suspense fallback={<ClinicInnerSpinner />}');
        expect(indexSrc).toContain("activeTab === 'dashboard'");
        expect(indexSrc).toContain('<ClinicDashboard />');
    });

    it('takvim POS’u lazy yükler; caller-id beautyService dinamik import eder', () => {
        const scheduler = readFileSync(resolve('src/components/beauty/components/SmartScheduler.tsx'), 'utf8');
        expect(scheduler).not.toContain("import { AppointmentPOS } from './AppointmentPOS'");
        expect(scheduler).toContain("import('./AppointmentPOS')");
        expect(scheduler).toContain('<Suspense fallback={<ClinicInnerSpinner />}');

        const caller = readFileSync(resolve('src/hooks/useCallerIdBeautyAppointments.ts'), 'utf8');
        expect(caller).not.toContain("import { beautyService } from '../services/beautyService'");
        expect(caller).toContain("import('../services/beautyService')");
        expect(caller).toContain('getAppointmentsByCustomer');
    });

    it('panel CRM modalı açık bayrağında lazy; KPI hesapları yerinde', () => {
        const dash = readFileSync(resolve('src/components/beauty/components/ClinicDashboard.tsx'), 'utf8');
        const pair = readFileSync(resolve('src/components/beauty/components/ClinicV2ActivityPair.tsx'), 'utf8');
        expect(dash).not.toContain("import { BeautyServiceReportCrmModal } from '../../reports/BeautyServiceReportCrmModal'");
        expect(pair).toContain("import { BeautyServiceReportCrmModal } from '../../reports/BeautyServiceReportCrmModal'");
        expect(dash).toContain('<ClinicDashboardV2Board');
        expect(dash).toContain('computeClinicDayKpis');
        expect(dash).toContain('fetchKasaIslemleri');
        expect(dash).toContain('clinicDashboardTahsilatTotal');
    });
});
