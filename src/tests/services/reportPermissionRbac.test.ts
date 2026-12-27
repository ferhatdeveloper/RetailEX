import { describe, expect, it } from 'vitest';
import { hasPermission, type Role } from '../../services/rbacService';
import {
  canViewReportTab,
  firstPermittedReportTabKey,
  isReportPermission,
  reportAccessGranted,
  reportPermissionIdForTab,
} from '../../services/rbac/reportPermissionCatalog';
import { buildMenuPermissionTree, collectViewScreenIds, knownMenuScreenIds } from '../../services/rbac/menuPermissionCatalog';
import { translations } from '../../locales/translations';

function role(partial: Pick<Role, 'id' | 'name' | 'permissions'>): Role {
  return {
    description: '',
    isSystemRole: false,
    isActive: true,
    created_at: '',
    updated_at: '',
    ...partial,
  };
}

describe('rapor yetkileri', () => {
  it('katalog kimliğini report. önekiyle üretir', () => {
    expect(reportPermissionIdForTab('daily')).toBe('report.daily');
    expect(reportPermissionIdForTab('clinic.institution')).toBe('report.clinic.institution');
    expect(isReportPermission('report.daily')).toBe(true);
    expect(isReportPermission('reports')).toBe(false);
  });

  it('kayıt yoksa rapor açıktır', () => {
    const cashier = role({
      id: 'kasiyer',
      name: 'Kasiyer',
      permissions: [{ module: 'pos', actions: ['READ'] }],
    });
    expect(hasPermission([cashier], 'report.daily', 'READ')).toBe(true);
    expect(reportAccessGranted([cashier], 'daily')).toBe(true);
    const hp = (module: string, action?: string) => hasPermission([cashier], module, action || 'READ');
    expect(canViewReportTab(hp, 'daily')).toBe(true);
  });

  it('kapatılan rapor satırı gizlenir; diğer raporlar açık kalır', () => {
    const cashier = role({
      id: 'kasiyer',
      name: 'Kasiyer',
      permissions: [
        { module: 'pos', actions: ['READ'] },
        { module: 'report.daily', actions: [] as Role['permissions'][number]['actions'] },
      ],
    });
    expect(hasPermission([cashier], 'report.daily', 'READ')).toBe(false);
    expect(hasPermission([cashier], 'report.z-report', 'READ')).toBe(true);
    const hp = (module: string, action?: string) => hasPermission([cashier], module, action || 'READ');
    expect(canViewReportTab(hp, 'daily')).toBe(false);
    expect(canViewReportTab(hp, 'z-report')).toBe(true);
    expect(firstPermittedReportTabKey(hp, ['daily', 'z-report'])).toBe('z-report');
  });

  it('yönetici kimliği ve joker yetki kapatılan raporu açmaz', () => {
    const admin = role({
      id: 'admin',
      name: 'admin',
      permissions: [
        { module: '*', actions: ['CREATE', 'READ', 'UPDATE', 'DELETE', 'EXECUTE'] },
        { module: 'report.daily', actions: [] as Role['permissions'][number]['actions'] },
      ],
    });
    expect(hasPermission([admin], 'report.daily', 'READ')).toBe(false);
    expect(hasPermission([admin], 'report.profit-loss', 'READ')).toBe(true);
    expect(hasPermission([admin], 'dashboard', 'READ')).toBe(true);
  });

  it('güzellik yapısında menü ağacı rapor satırlarını listeler', () => {
    const tree = buildMenuPermissionTree(
      translations.tr,
      (k) => k,
      {
        structureType: 'beauty',
        tenantModule: 'clinic',
        systemType: 'beauty',
        enabledShells: ['beauty', 'management'],
      },
      { forRoleEditor: true },
    );
    const ids = collectViewScreenIds(tree);
    expect(ids).toContain('report.daily');
    expect(ids).toContain('report.beauty-service-report');
    expect(ids).toContain('report.clinic.institution');
    expect(ids).not.toContain('report.product-reports');
    const known = knownMenuScreenIds(translations.tr, (k) => k, {
      structureType: 'beauty',
      tenantModule: 'clinic',
      systemType: 'beauty',
      enabledShells: ['beauty', 'management'],
    });
    expect(known.has('report.daily')).toBe(false);
    expect(known.has('beauty.calendar')).toBe(true);
  });
});
