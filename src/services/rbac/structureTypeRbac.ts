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
  if (t === 'restaurant') return 'restaurant';
  if (t === 'wms') return 'wms';
  if (t === 'market' || systemType === 'market') return 'market';
  if (t === 'all' || t === 'full' || t === 'complete' || t === 'demo') return 'all';
  if (systemType === 'wms') return 'wms';
  if (systemType === 'beauty') return 'beauty';
  if (systemType === 'restaurant') return 'restaurant';
  return 'retail';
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

/** Katalog grupları — RoleForm işlem sekmesi. */
export function catalogGroupIdsForStructure(ctx: RbacStructureContext): string[] {
  const shells = new Set(ctx.enabledShells);
  const ids: string[] = [];
  const pdksFirst = ctx.structureType === 'pdks' || ctx.structureType === 'hrm';

  if (pdksFirst) ids.push('hr');

  if (shells.has('restaurant')) ids.push('rest');
  if (shells.has('pos')) ids.push('pos');
  if (shells.has('beauty') || ctx.structureType === 'clinic' || ctx.structureType === 'beauty') {
    ids.push('beauty');
  }
  if (shells.has('management') || shells.size === 0) {
    ids.push('wms', 'finance');
    if (!pdksFirst) ids.push('hr');
    ids.push('backoffice');
  } else if (!ids.includes('hr') && (pdksFirst || shells.has('management'))) {
    ids.push('hr');
  }

  return Array.from(new Set(ids));
}

/** Menü ağacı bölüm kimlikleri. */
export function menuSectionIdsForStructure(ctx: RbacStructureContext): string[] | null {
  if (ctx.structureType === 'pdks' || ctx.structureType === 'hrm') {
    return ['human-resources', 'reports-analysis', 'system-management'];
  }
  if (ctx.structureType === 'restaurant' && !ctx.enabledShells.includes('pos')) {
    return null;
  }
  return null;
}

export function shellVisibleInMenu(shellId: string, ctx: RbacStructureContext): boolean {
  if (ctx.enabledShells.length === 0) return true;
  return ctx.enabledShells.includes(shellId);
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
