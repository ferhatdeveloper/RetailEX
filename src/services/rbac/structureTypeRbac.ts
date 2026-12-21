/**
 * RetailEX yapı tipi — yetki listesi ve menü ağacı buna göre süzülür.
 * Firma enabled_modules + tenant_module + systemType.
 */

import { normalizeFirmEnabledModules } from '../../utils/firmShellModules';
import { shellEnabledModulesForTenantRegistryModule } from '../merkezTenantRegistry';

export type RbacStructureType =
  | 'retail'
  | 'market'
  | 'restaurant'
  | 'beauty'
  | 'clinic'
  | 'pdks'
  | 'hrm'
  | 'wms'
  | 'all';

export interface RbacStructureContext {
  structureType: RbacStructureType;
  tenantModule: string;
  systemType: string;
  enabledShells: string[];
}

const ALL_SHELLS = ['pos', 'management', 'restaurant', 'beauty'];

function readJson(key: string): Record<string, unknown> | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function readEnabledShells(): string[] {
  if (typeof localStorage === 'undefined') return [...ALL_SHELLS];
  try {
    const raw = localStorage.getItem('retailex_enabled_modules');
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      const fromStore = normalizeFirmEnabledModules(parsed);
      if (fromStore) return fromStore;
    }
  } catch {
    /* ignore */
  }
  const cfg = readJson('retailex_web_config');
  const fromCfg = normalizeFirmEnabledModules(cfg?.enabled_modules);
  if (fromCfg) return fromCfg;
  const tenant = String(cfg?.tenant_module || '').trim();
  if (tenant) {
    return shellEnabledModulesForTenantRegistryModule(tenant).filter(
      (m) => m !== 'wms' && m !== 'mobile-pos',
    );
  }
  return [...ALL_SHELLS];
}

export function readTenantModule(): string {
  const cfg = readJson('retailex_web_config');
  return String(cfg?.tenant_module || '').trim().toLowerCase();
}

export function readSystemType(): string {
  const cfg = readJson('retailex_web_config');
  return String(cfg?.system_type || cfg?.systemType || 'retail').trim().toLowerCase();
}

export function resolveStructureType(
  tenantModule: string,
  systemType: string,
): RbacStructureType {
  const t = tenantModule.toLowerCase();
  if (t === 'pdks' || t === 'hrm') return t;
  if (t === 'clinic') return 'clinic';
  if (t === 'beauty') return 'beauty';
  if (t === 'restaurant') return 'restaurant';
  if (t === 'wms') return 'wms';
  if (t === 'market' || systemType === 'market') return 'market';
  if (t === 'all' || t === 'full' || t === 'complete' || t === 'demo') return 'all';
  if (systemType === 'wms') return 'wms';
  if (systemType === 'beauty') return 'beauty';
  if (systemType === 'restaurant') return 'restaurant';
  return 'retail';
}

function shellsOf(ctx: RbacStructureContext): Set<string> {
  return new Set(ctx.enabledShells);
}

/** Kabuk açık mı — liste boşsa tüm kabuklar açık kabul edilir. */
export function structureHasShell(ctx: RbacStructureContext, shellId: string): boolean {
  const shells = shellsOf(ctx);
  if (shells.size === 0) return true;
  if (shells.has(shellId)) return true;
  if (shellId === 'wms' && ctx.structureType === 'wms') return true;
  return false;
}

export function detectRbacStructureContext(): RbacStructureContext {
  const tenantModule = readTenantModule();
  const systemType = readSystemType();
  return {
    tenantModule,
    systemType,
    structureType: resolveStructureType(tenantModule, systemType),
    enabledShells: readEnabledShells(),
  };
}

/** Katalog grupları — RoleForm işlem sekmesi. Açık kabuk + yapı tipi. */
export function catalogGroupIdsForStructure(ctx: RbacStructureContext): string[] {
  const shells = shellsOf(ctx);
  const ids: string[] = [];
  const pdksFirst = ctx.structureType === 'pdks' || ctx.structureType === 'hrm';

  if (pdksFirst) ids.push('hr');

  if (!pdksFirst && structureHasShell(ctx, 'restaurant')) ids.push('rest');
  if (!pdksFirst && structureHasShell(ctx, 'pos')) ids.push('pos');
  if (!pdksFirst && structureHasShell(ctx, 'beauty')) ids.push('beauty');

  const managementOn = shells.has('management') || shells.size === 0 || ctx.structureType === 'all';
  if (managementOn) {
    ids.push('wms', 'finance');
    if (!pdksFirst) ids.push('hr');
    ids.push('backoffice');
  } else if (!ids.includes('hr') && pdksFirst) {
    ids.push('hr');
  }

  if (pdksFirst) {
    return Array.from(new Set(ids.filter((id) => id === 'hr' || id === 'backoffice' || id === 'wms')));
  }

  return Array.from(new Set(ids));
}

const CORE_BACKOFFICE_SECTIONS = [
  'main-menu',
  'finance-management',
  'human-resources',
  'communication-notifications',
  'reports-analysis',
  'system-management',
];

/** Canlı yönetim menüsü — PDKS/HRM daraltması korunur. */
export function menuSectionIdsForStructure(ctx: RbacStructureContext): string[] | null {
  if (ctx.structureType === 'pdks' || ctx.structureType === 'hrm') {
    return ['human-resources', 'reports-analysis', 'system-management'];
  }
  return null;
}

/**
 * Rol editörü menü ağacı: yalnızca açık kabukların ihtiyaç duyduğu yönetim bölümleri.
 * `null` = tüm bölümler (perakende / tümü).
 */
export function menuSectionIdsForRoleEditor(ctx: RbacStructureContext): string[] | null {
  if (ctx.structureType === 'pdks' || ctx.structureType === 'hrm') {
    return ['human-resources', 'reports-analysis', 'system-management'];
  }
  if (ctx.structureType === 'all' || ctx.structureType === 'retail' || ctx.structureType === 'market') {
    const extraShell =
      structureHasShell(ctx, 'beauty') || structureHasShell(ctx, 'restaurant');
    if (!extraShell) return null;
  }

  const sections = new Set<string>(CORE_BACKOFFICE_SECTIONS);
  const posOn = structureHasShell(ctx, 'pos');
  const restOn = structureHasShell(ctx, 'restaurant');
  const beautyOn = structureHasShell(ctx, 'beauty');
  const wmsOn = ctx.structureType === 'wms' || structureHasShell(ctx, 'wms');

  if (posOn || restOn || beautyOn || wmsOn || ctx.structureType === 'retail' || ctx.structureType === 'market') {
    sections.add('material-management');
    sections.add('invoices');
  }
  if (posOn || restOn) {
    sections.add('delivery-management');
  }
  if (posOn || ctx.structureType === 'retail' || ctx.structureType === 'market') {
    sections.add('retail');
  }
  if (ctx.structureType === 'wms') {
    sections.add('material-management');
    sections.add('invoices');
  }

  return Array.from(sections);
}

export function shellVisibleInMenu(shellId: string, ctx: RbacStructureContext): boolean {
  if (shellId === 'management') {
    if (ctx.enabledShells.length === 0) return true;
    return ctx.enabledShells.includes('management');
  }
  if (shellId === 'wms') return ctx.structureType === 'wms' || ctx.enabledShells.includes('wms');
  return structureHasShell(ctx, shellId);
}

/** Rol formu açılış sayfası — yalnızca açık kabuklar. */
export function landingRoutesForStructure(ctx: RbacStructureContext): string[] {
  const routes: string[] = [];
  if (shellVisibleInMenu('restaurant', ctx)) routes.push('restaurant');
  if (shellVisibleInMenu('pos', ctx)) routes.push('pos');
  if (shellVisibleInMenu('management', ctx)) routes.push('management');
  if (shellVisibleInMenu('wms', ctx)) routes.push('wms');
  if (shellVisibleInMenu('beauty', ctx)) routes.push('beauty');
  return routes;
}

const PDKS_CORE_MENU_IDS = new Set([
  'human-resources',
  'hr',
  'personnel',
  'attendance',
  'payroll',
  'performance',
  'training',
]);

/** PDKS/HRM yapıda fabrika menü gizlemesi IK çekirdeğini kapatamaz. */
export function pdksCoreMenuForcedVisible(moduleId: string, ctx: RbacStructureContext): boolean {
  if (ctx.structureType !== 'pdks' && ctx.structureType !== 'hrm') return false;
  return PDKS_CORE_MENU_IDS.has(String(moduleId || '').trim());
}
