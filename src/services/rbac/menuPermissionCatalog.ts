/**
 * RetailEX menü ağacından PDKS tarzı menü yetki kataloğu üretir.
 * Görünürlük: ekran id üzerinde READ (menu.view eşdeğeri).
 */

import { getStaticMenuSections } from '../../config/staticMenuConfig';
import { translations as localeTranslations, type Translations } from '../../locales/translations';
import { SCREEN_RELATED_OPERATION_CODES } from './pdksPermissionCodes';
import {
  catalogGroupIdsForStructure,
  detectRbacStructureContext,
  menuSectionIdsForRoleEditor,
  menuSectionIdsForStructure,
  shellVisibleInMenu,
  type RbacStructureContext,
} from './structureTypeRbac';
import { BEAUTY_MENU_PERMISSION_GROUPS } from './beautyMenuPermissionCatalog';
import { isReportPermission, REPORT_PERMISSION_GROUPS } from './reportPermissionCatalog';

export interface MenuPermissionNode {
  id: string;
  title: string;
  screenId?: string;
  children: MenuPermissionNode[];
  relatedOperationCodes: string[];
  isGroup: boolean;
}

export function collectViewScreenIds(nodes: MenuPermissionNode[]): string[] {
  const out: string[] = [];
  const walk = (list: MenuPermissionNode[]) => {
    for (const n of list) {
      if (n.screenId) out.push(n.screenId);
      if (n.children.length) walk(n.children);
    }
  };
  walk(nodes);
  return Array.from(new Set(out));
}

function relatedForScreen(screenId: string): string[] {
  return SCREEN_RELATED_OPERATION_CODES[screenId] ? [...SCREEN_RELATED_OPERATION_CODES[screenId]] : [];
}

function fromMenuItem(item: Record<string, unknown>, fallbackId: string): MenuPermissionNode | null {
  const screen = String(item.screen || item.id || '').trim();
  const title = String(item.label || item.title || screen || fallbackId);
  const rawChildren = (item.children || item.items) as unknown;
  const children: MenuPermissionNode[] = Array.isArray(rawChildren)
    ? rawChildren
        .map((child, i) => fromMenuItem(child as Record<string, unknown>, `${fallbackId}-${i}`))
        .filter((n): n is MenuPermissionNode => Boolean(n))
    : [];

  if (!screen && children.length === 0) return null;

  return {
    id: screen || fallbackId,
    title,
    screenId: screen || undefined,
    children,
    relatedOperationCodes: screen ? relatedForScreen(screen) : [],
    isGroup: children.length > 0,
  };
}

function shellNodes(ctx: RbacStructureContext, tm: (k: string) => string): MenuPermissionNode[] {
  const nodes: MenuPermissionNode[] = [];
  if (shellVisibleInMenu('pos', ctx)) {
    nodes.push({
      id: 'shell-pos',
      title: tm('roleLandingPos'),
      children: [
        {
          id: 'pos',
          title: tm('rbac_nm_pos') !== 'rbac_nm_pos' ? tm('rbac_nm_pos') : 'POS',
          screenId: 'pos',
          children: [],
          relatedOperationCodes: [
            'pos.discount',
            'pos.refund',
            'pos.cancel_sale',
            'pos.change_price',
            'pos.open_drawer',
          ],
          isGroup: false,
        },
      ],
      relatedOperationCodes: [],
      isGroup: true,
    });
  }
  if (shellVisibleInMenu('restaurant', ctx)) {
    nodes.push({
      id: 'shell-restaurant',
      title: tm('roleLandingRestaurant'),
      screenId: 'restaurant',
      children: [
        'restaurant.pos',
        'restaurant.smart_table',
        'restaurant.delivery',
        'restaurant.takeaway',
        'restaurant.selfservice',
        'restaurant.orders',
        'restaurant.kds',
        'restaurant.recipes',
        'restaurant.reservations',
        'restaurant.reports',
        'restaurant.settings',
      ].map((id) => ({
        id,
        title: tm(`rbac_nm_${id.replace(/\./g, '_')}`),
        screenId: id,
        children: [],
        relatedOperationCodes: [],
        isGroup: false,
      })),
      relatedOperationCodes: [],
      isGroup: true,
    });
  }
  if (shellVisibleInMenu('wms', ctx)) {
    nodes.push({
      id: 'shell-wms',
      title: tm('roleLandingWms'),
      screenId: 'wms',
      children: [],
      relatedOperationCodes: [],
      isGroup: false,
    });
  }
  if (shellVisibleInMenu('beauty', ctx)) {
    const beautyTitle = (key: string, fallback: string) => {
      const label = tm(key);
      return label && label !== key ? label : fallback;
    };
    nodes.push({
      id: 'shell-beauty',
      title: tm('roleLandingBeauty'),
      screenId: 'beauty',
      children: BEAUTY_MENU_PERMISSION_GROUPS.map((group) => ({
        id: group.id,
        title: beautyTitle(group.labelKey, group.id),
        children: group.items.map((entry) => ({
          id: entry.permissionId,
          title: beautyTitle(entry.labelKey, entry.tabId),
          screenId: entry.permissionId,
          children: [],
          relatedOperationCodes: relatedForScreen(entry.permissionId),
          isGroup: false,
        })),
        relatedOperationCodes: [],
        isGroup: true,
      })),
      relatedOperationCodes: [],
      isGroup: true,
    });
  }
  return nodes;
}

function reportPermissionNodes(
  ctx: RbacStructureContext,
  tm: (k: string) => string,
): MenuPermissionNode {
  const beautyOn = shellVisibleInMenu('beauty', ctx);
  const restaurantOn = shellVisibleInMenu('restaurant', ctx);
  const titleOf = (key: string, fallback: string) => {
    const label = tm(key);
    return label && label !== key ? label : fallback;
  };
  const groups = REPORT_PERMISSION_GROUPS.filter((group) => {
    if (group.id === 'report-group-beauty' || group.id === 'report-group-clinic') return beautyOn;
    if (group.id === 'report-group-restaurant') return restaurantOn;
    return true;
  });
  return {
    id: 'shell-reports',
    title: titleOf('bShellNavReports', 'Raporlar'),
    children: groups.map((group) => ({
      id: group.id,
      title: titleOf(group.labelKey, group.id),
      children: group.items.map((entry) => ({
        id: entry.permissionId,
        title: titleOf(entry.labelKey, entry.tabKey),
        screenId: entry.permissionId,
        children: [],
        relatedOperationCodes: [],
        isGroup: false,
      })),
      relatedOperationCodes: [],
      isGroup: true,
    })),
    relatedOperationCodes: [],
    isGroup: true,
  };
}

export function buildMenuPermissionTree(
  translations: Translations,
  tm: (k: string) => string,
  ctx: RbacStructureContext = detectRbacStructureContext(),
  options?: { forRoleEditor?: boolean },
): MenuPermissionNode[] {
  const allowedSections = options?.forRoleEditor
    ? menuSectionIdsForRoleEditor(ctx)
    : menuSectionIdsForStructure(ctx);
  const menuTranslations =
    translations && (translations as Translations).menu
      ? translations
      : (localeTranslations.tr as Translations);
  const sections = getStaticMenuSections(menuTranslations) as Array<{
    id?: string;
    title?: string;
    items?: unknown[];
  }>;

  const managementNodes: MenuPermissionNode[] = [];
  for (const section of sections) {
    const sectionId = String(section.id || '');
    if (allowedSections && !allowedSections.includes(sectionId)) continue;
    const items = Array.isArray(section.items) ? section.items : [];
    const children = items
      .map((item, i) => fromMenuItem(item as Record<string, unknown>, `${sectionId}-${i}`))
      .filter((n): n is MenuPermissionNode => Boolean(n));
    if (children.length === 0) continue;
    managementNodes.push({
      id: sectionId || String(section.title || 'section'),
      title: String(section.title || sectionId),
      children,
      relatedOperationCodes: [],
      isGroup: true,
    });
  }

  const shells = shellNodes(ctx, tm);
  const reportsNode = reportPermissionNodes(ctx, tm);
  if (shellVisibleInMenu('management', ctx) || ctx.enabledShells.length === 0) {
    return [
      ...shells,
      reportsNode,
      {
        id: 'shell-management',
        title: tm('roleLandingManagement'),
        screenId: 'management',
        children: managementNodes,
        relatedOperationCodes: [],
        isGroup: true,
      },
    ];
  }
  return [...shells, reportsNode];
}

export function knownMenuScreenIds(
  translations: Translations,
  tm: (k: string) => string,
  ctx?: RbacStructureContext,
): Set<string> {
  return new Set(
    collectViewScreenIds(buildMenuPermissionTree(translations, tm, ctx)).filter(
      (id) => !isReportPermission(id),
    ),
  );
}

export function filterCatalogGroupsByStructure<T extends { id: string }>(
  groups: T[],
  ctx: RbacStructureContext = detectRbacStructureContext(),
): T[] {
  const allowed = new Set(catalogGroupIdsForStructure(ctx));
  const filtered = groups.filter((g) => allowed.has(g.id));
  return filtered.length > 0 ? filtered : groups;
}
