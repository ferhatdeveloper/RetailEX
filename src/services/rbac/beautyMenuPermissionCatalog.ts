/**
 * Güzellik / klinik kabuğunun kendi menüsü — yetki kataloğu.
 * Sekme kimliği `dashboard` yönetim Dashboard ile çakışmasın diye `beauty.<sekme>` saklanır.
 * Memnuniyet anketi mevcut `beauty.surveys` anahtarını korur.
 */

export const BEAUTY_SHELL_PERMISSION = 'beauty';
export const BEAUTY_SURVEY_PERMISSION = 'beauty.surveys';

export type BeautyPermissionAction = 'READ' | 'CREATE' | 'UPDATE' | 'DELETE' | 'EXECUTE';

const BEAUTY_VIEW_ACTIONS: BeautyPermissionAction[] = ['READ'];
const BEAUTY_REPORT_ACTIONS: BeautyPermissionAction[] = ['READ', 'EXECUTE'];
const BEAUTY_FULL_ACTIONS: BeautyPermissionAction[] = ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE'];

const BEAUTY_VIEW_ONLY_PERMISSION_IDS = new Set([
  BEAUTY_SHELL_PERMISSION,
  'beauty.dashboard',
  'beauty.clinic_board',
  'beauty.doctor_screen',
]);

const BEAUTY_REPORT_PERMISSION_IDS = new Set([
  'beauty.reports',
  'beauty.clinic_reports',
]);

/** Rol matrisinde seçilebilen işlemler. Görüntüleme menüyü açar; diğerleri kayıt işlemini açar. */
export function beautyPermissionAvailableActions(permissionId: string): BeautyPermissionAction[] {
  const id = String(permissionId || '').trim();
  if (BEAUTY_VIEW_ONLY_PERMISSION_IDS.has(id)) return [...BEAUTY_VIEW_ACTIONS];
  if (BEAUTY_REPORT_PERMISSION_IDS.has(id)) return [...BEAUTY_REPORT_ACTIONS];
  return [...BEAUTY_FULL_ACTIONS];
}

export type BeautyMenuPermissionItem = {
  tabId: string;
  permissionId: string;
  labelKey: string;
};

export type BeautyMenuPermissionGroup = {
  id: string;
  labelKey: string;
  items: BeautyMenuPermissionItem[];
};

function item(tabId: string, labelKey: string, permissionId?: string): BeautyMenuPermissionItem {
  return {
    tabId,
    permissionId: permissionId ?? beautyMenuPermissionId(tabId),
    labelKey,
  };
}

/** Sekme → kayıtlı yetki anahtarı. Anket ayrı kalır. */
export function beautyMenuPermissionId(tabId: string): string {
  const id = String(tabId || '').trim();
  if (!id) return BEAUTY_SHELL_PERMISSION;
  if (id === 'surveys' || id === BEAUTY_SURVEY_PERMISSION) return BEAUTY_SURVEY_PERMISSION;
  if (id.startsWith('beauty.')) return id;
  return `beauty.${id}`;
}

export const BEAUTY_MENU_PERMISSION_GROUPS: readonly BeautyMenuPermissionGroup[] = [
  {
    id: 'beauty-menu-general',
    labelKey: 'bShellMenuGeneral',
    items: [
      item('dashboard', 'bClinicV2RailHome'),
      item('clinic_board', 'bClinicBoardNav'),
    ],
  },
  {
    id: 'beauty-menu-appointments',
    labelKey: 'bShellMenuOperations',
    items: [
      item('calendar', 'bShellNavCalendar'),
      item('share_open_slots', 'bShareOpenSlotsNav'),
      item('clients', 'bShellNavClients'),
      item('doctor_screen', 'bShellNavDoctorScreen'),
    ],
  },
  {
    id: 'beauty-menu-clinical',
    labelKey: 'bShellMenuClinicalTools',
    items: [
      item('dental_chart', 'bShellNavDental'),
      item('physio_body', 'bShellNavPhysio'),
      item('obstetrics', 'bShellNavObstetrics'),
      item('dietitian', 'bShellNavDietitian'),
    ],
  },
  {
    id: 'beauty-menu-definitions',
    labelKey: 'bShellMenuDefinitions',
    items: [
      item('services', 'bShellNavServices'),
      item('product_sales', 'bShellNavProductSales'),
      item('packages', 'bShellNavPackages'),
      item('devices', 'bShellNavDevices'),
      item('service_recipes', 'bShellNavServiceRecipes'),
      item('surveys', 'bSatisfactionSurveysTitle', BEAUTY_SURVEY_PERMISSION),
    ],
  },
  {
    id: 'beauty-menu-customers',
    labelKey: 'bClinicV2RailClients',
    items: [
      item('leads', 'bShellNavLeads'),
      item('clinic_inbox', 'bClinicV2Inbox'),
    ],
  },
  {
    id: 'beauty-menu-management',
    labelKey: 'bShellMenuManagement',
    items: [
      item('staff', 'bShellNavStaff'),
      item('expenses', 'bShellNavExpenses'),
      item('reports', 'bShellNavReports'),
      item('clinic_reports', 'bCrcTitle'),
      item('clinic_ops', 'bClinicV2RailSettings'),
    ],
  },
  {
    id: 'beauty-menu-settings',
    labelKey: 'bClinicV2RailSettings',
    items: [
      item('clinic_ops.branch', 'bClinicV2SetBranchInfo'),
      item('clinic_ops.staff', 'bClinicV2SetStaff'),
      item('clinic_ops.services', 'bClinicV2OpenServices'),
      item('clinic_ops.online', 'bClinicV2QaOnline'),
      item('clinic_ops.calendar', 'bClinicV2SetCalendar'),
      item('clinic_ops.notify', 'bClinicV2QaNotify'),
      item('clinic_ops.instagram', 'bClinicV2SetInstagram'),
      item('clinic_ops.whatsapp', 'bClinicV2SetWhatsapp'),
      item('clinic_ops.branchList', 'bClinicV2SetBranchList'),
      item('clinic_ops.branchAdd', 'bClinicV2SetBranchAdd'),
    ],
  },
];

export const BEAUTY_MENU_PERMISSION_ITEMS: readonly BeautyMenuPermissionItem[] =
  BEAUTY_MENU_PERMISSION_GROUPS.flatMap((group) => group.items);

export const BEAUTY_MENU_PERMISSION_IDS: readonly string[] = Array.from(
  new Set(BEAUTY_MENU_PERMISSION_ITEMS.map((entry) => entry.permissionId)),
);

const BEAUTY_MENU_PERMISSION_ID_SET = new Set(BEAUTY_MENU_PERMISSION_IDS);

/** Anket dışındaki güzellik menü anahtarları. Eski `beauty` okuması bunları kapsar. */
export const BEAUTY_LEGACY_INHERIT_PERMISSION_IDS: readonly string[] =
  BEAUTY_MENU_PERMISSION_IDS.filter((id) => id !== BEAUTY_SURVEY_PERMISSION);

export function isBeautySurveyPermission(moduleId: string): boolean {
  const id = String(moduleId || '').trim();
  return id === BEAUTY_SURVEY_PERMISSION || id.startsWith(`${BEAUTY_SURVEY_PERMISSION}.`);
}

export function isBeautyMenuTabPermission(moduleId: string): boolean {
  const id = String(moduleId || '').trim();
  if (!id || id === BEAUTY_SHELL_PERMISSION || isBeautySurveyPermission(id)) return false;
  if (BEAUTY_MENU_PERMISSION_ID_SET.has(id)) return true;
  return id.startsWith('beauty.');
}

type PermissionLike = {
  module?: string;
  actions?: readonly string[];
};

function permissionModule(entry: unknown): string {
  if (typeof entry === 'string') {
    const key = entry.trim();
    return key.endsWith('.*') ? key.slice(0, -2) : key;
  }
  if (entry && typeof entry === 'object' && 'module' in entry) {
    return String((entry as PermissionLike).module || '').trim();
  }
  return '';
}

function permissionHasRead(entry: unknown): boolean {
  if (typeof entry === 'string') return true;
  if (entry && typeof entry === 'object' && 'actions' in entry) {
    const actions = (entry as PermissionLike).actions || [];
    return actions.includes('READ') || actions.includes('*');
  }
  return false;
}

/** Rol kaydında güzellik menü satırı varsa ekranlar tek tek okunur; yoksa eski `beauty` okuması tüm menüyü açar. */
export function permissionsUseGranularBeautyMenu(
  permissions: readonly unknown[] | null | undefined,
): boolean {
  return (permissions || []).some((entry) => isBeautyMenuTabPermission(permissionModule(entry)));
}

export function rolesUseGranularBeautyMenu(
  roles: ReadonlyArray<{ permissions?: readonly unknown[] | null }>,
): boolean {
  return roles.some((role) => permissionsUseGranularBeautyMenu(role.permissions));
}

export function beautyMenuParentInheritAllowed(
  roles: ReadonlyArray<{ permissions?: readonly unknown[] | null }>,
  moduleId: string,
): boolean {
  if (!isBeautyMenuTabPermission(moduleId)) return true;
  return !rolesUseGranularBeautyMenu(roles);
}

type MutablePermission = { module: string; actions: string[] };

/**
 * Eski rolde yalnızca `beauty` okuması varsa menü ağacında satırlar işaretli görünsün.
 * Anket satırı eklenmez.
 */
export function expandLegacyBeautyMenuReads<T extends MutablePermission>(
  permissions: readonly T[],
): T[] {
  const list = permissions.map((entry) => ({ ...entry, actions: [...(entry.actions || [])] })) as T[];
  if (permissionsUseGranularBeautyMenu(list)) return list;
  const beauty = list.find((entry) => entry.module === BEAUTY_SHELL_PERMISSION);
  if (!beauty || !permissionHasRead(beauty)) return list;
  for (const permissionId of BEAUTY_LEGACY_INHERIT_PERMISSION_IDS) {
    const inherited = beautyPermissionAvailableActions(permissionId);
    const existing = list.find((entry) => entry.module === permissionId);
    if (existing) {
      for (const action of inherited) {
        if (!existing.actions.includes(action)) existing.actions.push(action);
      }
    } else {
      list.push({ module: permissionId, actions: [...inherited] } as T);
    }
  }
  return list;
}
