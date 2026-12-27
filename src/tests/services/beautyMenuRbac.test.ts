import { describe, expect, it } from 'vitest';
import { hasPermission, hasBeautyModuleAction, type Role } from '../../services/rbacService';
import {
  BEAUTY_MENU_PERMISSION_IDS,
  beautyMenuPermissionId,
  beautyPermissionAvailableActions,
  expandLegacyBeautyMenuReads,
  permissionsUseGranularBeautyMenu,
} from '../../services/rbac/beautyMenuPermissionCatalog';
import { buildMenuPermissionTree, collectViewScreenIds } from '../../services/rbac/menuPermissionCatalog';
import { translations } from '../../locales/translations';
import { buildRbacModuleGroups } from '../../locales/rbacCatalog';
import {
  canAccessBeautyTab,
  hasBeautyModuleAccess,
} from '../../components/beauty/clinicShellNavConfig';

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

describe('güzellik menü yetkileri', () => {
  it('sekme kimliğini beauty. önekiyle saklar; anket ayrı kalır', () => {
    expect(beautyMenuPermissionId('calendar')).toBe('beauty.calendar');
    expect(beautyMenuPermissionId('surveys')).toBe('beauty.surveys');
    expect(beautyMenuPermissionId('clinic_ops.branch')).toBe('beauty.clinic_ops.branch');
  });

  it('güzellik kabuğu açıkken menü ağacı randevu ve hizmet satırlarını içerir', () => {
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
    expect(ids).toContain('beauty');
    expect(ids).toContain('beauty.calendar');
    expect(ids).toContain('beauty.services');
    expect(ids).toContain('beauty.surveys');
    expect(ids).toContain('beauty.clinic_ops.whatsapp');
    expect(ids).not.toContain('calendar');
    expect(ids).not.toContain('pos');
    expect(ids).not.toContain('restaurant.pos');
    expect(ids).not.toContain('cashier-scale');
  });

  it('işlem kataloğu güzellik menü satırlarını listeler', () => {
    const beauty = buildRbacModuleGroups((k) => k).find((g) => g.id === 'beauty');
    const ids = beauty?.modules.map((m) => m.id) ?? [];
    expect(ids).toContain('beauty');
    expect(ids).toEqual(expect.arrayContaining([...BEAUTY_MENU_PERMISSION_IDS]));
  });

  it('randevu ve müşteri satırında görüntüleme, oluşturma, güncelleme ve silme seçilebilir', () => {
    const beauty = buildRbacModuleGroups((k) => k).find((g) => g.id === 'beauty');
    const calendar = beauty?.modules.find((m) => m.id === 'beauty.calendar');
    const clients = beauty?.modules.find((m) => m.id === 'beauty.clients');
    const dashboard = beauty?.modules.find((m) => m.id === 'beauty.dashboard');
    expect(calendar?.availableActions).toEqual(['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']);
    expect(clients?.availableActions).toEqual(['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']);
    expect(dashboard?.availableActions).toEqual(['READ']);
    expect(beautyPermissionAvailableActions('beauty.reports')).toEqual(['READ', 'EXECUTE']);
  });

  it('eski beauty okuması menü sekmelerini açar; anket açılmaz', () => {
    const legacy = role({
      id: 'resepsiyon',
      name: 'resepsiyon',
      permissions: [{ module: 'beauty', actions: ['READ'] }],
    });
    expect(hasPermission([legacy], 'beauty.calendar', 'READ')).toBe(true);
    expect(hasPermission([legacy], 'beauty.services', 'READ')).toBe(true);
    expect(hasPermission([legacy], 'beauty.surveys', 'READ')).toBe(false);
    expect(hasBeautyModuleAction([legacy], 'beauty.calendar', 'CREATE')).toBe(true);
    expect(hasBeautyModuleAction([legacy], 'beauty.calendar', 'UPDATE')).toBe(true);
    expect(hasBeautyModuleAction([legacy], 'beauty.calendar', 'DELETE')).toBe(true);
    expect(hasBeautyModuleAction([legacy], 'beauty.surveys', 'CREATE')).toBe(false);
    const hp = (module: string, action?: string) => hasPermission([legacy], module, action || 'READ');
    expect(canAccessBeautyTab(hp, 'calendar')).toBe(true);
    expect(canAccessBeautyTab(hp, 'surveys')).toBe(false);
    expect(hasBeautyModuleAccess(hp)).toBe(true);
  });

  it('tek tek menü satırı varsa yalnızca işaretli güzellik ekranı açılır', () => {
    const granular = role({
      id: 'randevu',
      name: 'randevu',
      permissions: [
        { module: 'beauty', actions: ['READ'] },
        { module: 'beauty.calendar', actions: ['READ'] },
      ],
    });
    expect(permissionsUseGranularBeautyMenu(granular.permissions)).toBe(true);
    expect(hasPermission([granular], 'beauty.calendar', 'READ')).toBe(true);
    expect(hasPermission([granular], 'beauty.services', 'READ')).toBe(false);
    expect(hasBeautyModuleAction([granular], 'beauty.calendar', 'CREATE')).toBe(false);
    expect(hasBeautyModuleAction([granular], 'beauty.calendar', 'UPDATE')).toBe(false);
    const hp = (module: string, action?: string) => hasPermission([granular], module, action || 'READ');
    expect(canAccessBeautyTab(hp, 'calendar')).toBe(true);
    expect(canAccessBeautyTab(hp, 'services')).toBe(false);
    expect(hasBeautyModuleAccess(hp)).toBe(true);
  });

  it('eski beauty okumasını menü satırlarına yayar; anket eklemez', () => {
    const expanded = expandLegacyBeautyMenuReads([{ module: 'beauty', actions: ['READ'] }]);
    expect(expanded.some((p) => p.module === 'beauty.calendar' && p.actions.includes('READ'))).toBe(true);
    expect(expanded.some((p) => p.module === 'beauty.calendar' && p.actions.includes('CREATE'))).toBe(true);
    expect(expanded.some((p) => p.module === 'beauty.calendar' && p.actions.includes('UPDATE'))).toBe(true);
    expect(expanded.some((p) => p.module === 'beauty.calendar' && p.actions.includes('DELETE'))).toBe(true);
    expect(expanded.some((p) => p.module === 'beauty.surveys')).toBe(false);
  });

  it('yönetici rolünde kapalı anket yetkisi menüyü açmaz; diğer ekranlar açık kalır', () => {
    const admin = role({
      id: 'admin',
      name: 'admin',
      permissions: [
        { module: 'beauty', actions: ['READ'] },
        { module: 'beauty.calendar', actions: ['READ'] },
        { module: 'beauty.services', actions: ['READ'] },
      ],
    });
    expect(hasPermission([admin], 'beauty.calendar', 'READ')).toBe(true);
    expect(hasPermission([admin], 'beauty.surveys', 'READ')).toBe(false);
    expect(hasPermission([admin], 'beauty.surveys', 'EXECUTE')).toBe(false);
    expect(hasBeautyModuleAction([admin], 'beauty.surveys', 'CREATE')).toBe(false);
    const hp = (module: string, action?: string) => hasPermission([admin], module, action || 'READ');
    expect(canAccessBeautyTab(hp, 'calendar', { id: 'admin', name: 'admin' })).toBe(true);
    expect(canAccessBeautyTab(hp, 'surveys', { id: 'admin', name: 'admin' })).toBe(false);
  });

  it('yönetici rolünde işaretli anket yetkisi menüyü açar', () => {
    const admin = role({
      id: 'admin',
      name: 'ADMIN',
      permissions: [
        { module: 'beauty.surveys', actions: ['READ', 'EXECUTE'] },
      ],
    });
    expect(hasPermission([admin], 'beauty.surveys', 'READ')).toBe(true);
    expect(hasPermission([admin], 'dashboard', 'READ')).toBe(true);
    const hp = (module: string, action?: string) => hasPermission([admin], module, action || 'READ');
    expect(canAccessBeautyTab(hp, 'surveys', { id: 'admin', name: 'ADMIN' })).toBe(true);
  });

  it('yönetici joker yetkisi anketi açık tutar', () => {
    const admin = role({
      id: 'admin',
      name: 'Sistem Yöneticisi',
      permissions: [{ module: '*', actions: ['CREATE', 'READ', 'UPDATE', 'DELETE', 'EXECUTE'] }],
    });
    expect(hasPermission([admin], 'beauty.surveys', 'READ')).toBe(true);
  });

  it('granüler rolde kayıtlı düzenleme ve silme işlemleri çalışır', () => {
    const granular = role({
      id: 'randevu',
      name: 'randevu',
      permissions: [
        { module: 'beauty.calendar', actions: ['READ', 'CREATE', 'UPDATE'] },
      ],
    });
    expect(hasBeautyModuleAction([granular], 'beauty.calendar', 'CREATE')).toBe(true);
    expect(hasBeautyModuleAction([granular], 'beauty.calendar', 'UPDATE')).toBe(true);
    expect(hasBeautyModuleAction([granular], 'beauty.calendar', 'DELETE')).toBe(false);
  });
});
