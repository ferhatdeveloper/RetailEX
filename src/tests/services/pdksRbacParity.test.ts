import { describe, expect, it } from 'vitest';
import { hasPermission, resolveDynamicPermissions, type Role } from '../../services/rbacService';
import { expandRbacModuleIds } from '../../utils/rbacPermissionMap';
import {
  catalogGroupIdsForStructure,
  landingRoutesForStructure,
  menuSectionIdsForRoleEditor,
  menuSectionIdsForStructure,
  pdksCoreMenuForcedVisible,
  resolveStructureType,
} from '../../services/rbac/structureTypeRbac';
import {
  canEditEmployeeField,
  canViewEmployeeField,
  filterStaffByScope,
  resolveEmployeeScope,
} from '../../services/rbac/employeeRbac';
import { isPdksPermissionCode } from '../../services/rbac/pdksPermissionCodes';
import { buildMenuPermissionTree, collectViewScreenIds } from '../../services/rbac/menuPermissionCatalog';
import { translations } from '../../locales/translations';

function role(partial: Partial<Role> & { permissions: Role['permissions'] }): Role {
  return {
    id: partial.id || 'custom',
    name: partial.name || 'custom',
    description: '',
    permissions: partial.permissions,
    isSystemRole: false,
    isActive: true,
    created_at: '',
    updated_at: '',
  };
}

describe('PDKS yetki kodları RetailEX JSONB çözümlemesi', () => {
  it('employee.fields.identity.view kodunu parçalamadan saklar', () => {
    const resolved = resolveDynamicPermissions(['employee.fields.identity.view']);
    expect(resolved.some((p) => p.module === 'employee.fields.identity.view')).toBe(true);
    expect(isPdksPermissionCode('employee.fields.identity.view')).toBe(true);
  });

  it('hr menü READ employee.create ile açılmaz', () => {
    expect(expandRbacModuleIds('hr')).not.toContain('employee.create');
    const r = role({
      permissions: [{ module: 'employee.create', actions: ['EXECUTE'] }],
    });
    expect(hasPermission([r], 'hr', 'READ')).toBe(false);
    expect(hasPermission([r], 'employee.create', 'EXECUTE')).toBe(true);
  });

  it('legacy hr READ menüyü açar', () => {
    const r = role({ permissions: [{ module: 'hr', actions: ['READ'] }] });
    expect(hasPermission([r], 'hr', 'READ')).toBe(true);
    expect(hasPermission([r], 'attendance', 'READ')).toBe(true);
  });
});

describe('yapı tipine göre katalog', () => {
  it('pdks tenant HR önce, menü IK/rapor/sistem', () => {
    expect(resolveStructureType('pdks', 'retail')).toBe('pdks');
    const ctx = {
      structureType: 'pdks' as const,
      tenantModule: 'pdks',
      systemType: 'retail',
      enabledShells: ['management'],
    };
    expect(catalogGroupIdsForStructure(ctx)[0]).toBe('hr');
    expect(menuSectionIdsForStructure(ctx)).toEqual([
      'human-resources',
      'reports-analysis',
      'system-management',
    ]);
    expect(pdksCoreMenuForcedVisible('hr', ctx)).toBe(true);
    expect(pdksCoreMenuForcedVisible('pos', ctx)).toBe(false);
  });

  it('perakende menü bölümlerini daraltmaz', () => {
    const ctx = {
      structureType: 'retail' as const,
      tenantModule: '',
      systemType: 'retail',
      enabledShells: ['pos', 'management'],
    };
    expect(menuSectionIdsForStructure(ctx)).toBeNull();
    expect(menuSectionIdsForRoleEditor(ctx)).toBeNull();
    expect(catalogGroupIdsForStructure(ctx)).toContain('pos');
    expect(catalogGroupIdsForStructure(ctx)).toContain('hr');
    expect(catalogGroupIdsForStructure(ctx)).not.toContain('beauty');
    expect(catalogGroupIdsForStructure(ctx)).not.toContain('rest');
  });

  it('klinik yapıda yalnızca güzellik ve yönetim katalogu', () => {
    const ctx = {
      structureType: 'clinic' as const,
      tenantModule: 'clinic',
      systemType: 'beauty',
      enabledShells: ['beauty', 'management'],
    };
    expect(catalogGroupIdsForStructure(ctx)).toEqual(
      expect.arrayContaining(['beauty', 'finance', 'backoffice']),
    );
    expect(catalogGroupIdsForStructure(ctx)).not.toContain('pos');
    expect(catalogGroupIdsForStructure(ctx)).not.toContain('rest');
    expect(landingRoutesForStructure(ctx)).toEqual(['management', 'beauty']);
    const sections = menuSectionIdsForRoleEditor(ctx) || [];
    expect(sections).toContain('finance-management');
    expect(sections).toContain('invoices');
    expect(sections).not.toContain('retail');
    expect(sections).not.toContain('delivery-management');
  });

  it('restoran kabuğu açıkken restoran katalogu ve self servis menüsü gelir', () => {
    const ctx = {
      structureType: 'restaurant' as const,
      tenantModule: 'restaurant',
      systemType: 'restaurant',
      enabledShells: ['pos', 'restaurant', 'management'],
    };
    expect(catalogGroupIdsForStructure(ctx)).toContain('rest');
    expect(catalogGroupIdsForStructure(ctx)).toContain('pos');
    expect(catalogGroupIdsForStructure(ctx)).not.toContain('beauty');
    const tree = buildMenuPermissionTree(translations.tr, (k) => k, ctx, { forRoleEditor: true });
    const ids = collectViewScreenIds(tree);
    expect(ids).toContain('restaurant.selfservice');
    expect(ids).toContain('restaurant.orders');
    expect(ids).not.toContain('beauty.calendar');
  });
});

describe('personel alan ve kapsam', () => {
  it('alan izni yoksa employee.read tüm grupları açar', () => {
    const codes = new Set(['employee.read']);
    expect(canViewEmployeeField(codes, 'salary')).toBe(true);
    expect(canEditEmployeeField(codes, 'salary')).toBe(false);
  });

  it('alan izni varsa yalnızca ilgili grup görünür', () => {
    const codes = new Set(['employee.fields.contact.view']);
    expect(canViewEmployeeField(codes, 'contact')).toBe(true);
    expect(canViewEmployeeField(codes, 'salary')).toBe(false);
  });

  it('self kapsam e-posta veya kod ile eşleşir', () => {
    const rows = [
      { email: 'ali@ornek.com', code: 'P01', department: 'IK' },
      { email: 'ayse@ornek.com', code: 'P02', department: 'IK' },
    ];
    expect(resolveEmployeeScope(new Set(['employee.scope.self']))).toBe('self');
    expect(filterStaffByScope(rows, 'self', { email: 'ali@ornek.com' })).toHaveLength(1);
    expect(filterStaffByScope(rows, 'self', { username: 'P02' })[0].code).toBe('P02');
  });
});

describe('menü yetki ağacı', () => {
  it('yapı tipine göre hr ekranını içerir', () => {
    const tree = buildMenuPermissionTree(translations.tr, (k) => k, {
      structureType: 'pdks',
      tenantModule: 'pdks',
      systemType: 'retail',
      enabledShells: ['management'],
    });
    const ids = collectViewScreenIds(tree);
    expect(ids).toContain('hr');
    expect(ids).toContain('attendance');
    expect(ids).not.toContain('pos');
  });

  it('güzellik kabuğu kendi menü satırlarını yetki ağacına ekler', () => {
    const tree = buildMenuPermissionTree(translations.tr, (k) => k, {
      structureType: 'beauty',
      tenantModule: 'clinic',
      systemType: 'beauty',
      enabledShells: ['beauty'],
    });
    const ids = collectViewScreenIds(tree);
    expect(ids).toContain('beauty.calendar');
    expect(ids).toContain('beauty.clients');
    expect(ids).toContain('beauty.services');
  });
});
