import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Shield, CheckCircle, AlertCircle } from 'lucide-react';
import { roleAPI, Role as RoleType } from '../../services/api/roles';
import { Permission, PermissionAction } from '../../services/rbacService';
import {
  builtinRolePermissionPreset,
  cashierShellHasClinic,
  isCashierRoleIdentity,
  landingRouteForCashierRole,
  permissionEntryIsCashierExcludedClinicNav,
  permissionEntryIsManagementEntry,
  readCashierShellHintFromStorage,
  sanitizePermissionsForRole,
  SURVEY_PERMISSION_MODULE,
  type BuiltinRolePresetId,
} from '../../services/rbacRolePresets';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { logger } from '../../services/loggingService';
import { buildRbacModuleGroups } from '../../locales/rbacCatalog';
import {
  buildMenuPermissionTree,
  collectViewScreenIds,
  filterCatalogGroupsByStructure,
} from '../../services/rbac/menuPermissionCatalog';
import {
  detectRbacStructureContext,
  landingRoutesForStructure,
} from '../../services/rbac/structureTypeRbac';
import { FIRM_SHELL_MODULES_CHANGED_EVENT } from '../../utils/firmShellModules';
import { expandLegacyBeautyMenuReads } from '../../services/rbac/beautyMenuPermissionCatalog';
import { isReportPermission } from '../../services/rbac/reportPermissionCatalog';
import { MenuPermissionTree } from './rbac/MenuPermissionTree';
import { ActionPermissionMatrix } from './rbac/ActionPermissionMatrix';

type RoleEditTab = 'general' | 'menu' | 'action';

/** Landing route → yetki matrisi grubu */
function groupForLanding(landing: string): string {
  switch (String(landing || '').trim()) {
    case 'restaurant':
      return 'rest';
    case 'pos':
      return 'pos';
    case 'wms':
      return 'wms';
    case 'beauty':
      return 'beauty';
    case 'management':
    default:
      return 'backoffice';
  }
}

export type RoleFormProps = {
  /** Gömülü kullanım (ManagementModule içinde) */
  embeddedRoleId?: string | null;
  embeddedMode?: 'new' | 'edit';
  onEmbeddedClose?: () => void;
  /** Varsayılan yetki grubu — Sistem Yönetimi'nden gelince backoffice */
  defaultGroupId?: string;
};

export function RoleForm(props: RoleFormProps = {}) {
  const navigate = useNavigate();
  const { id: routeId } = useParams();
  const [searchParams] = useSearchParams();
  const { darkMode } = useTheme();
  const { language, tm, t } = useLanguage();

  const embedded = Boolean(props.onEmbeddedClose);
  const id = embedded
    ? props.embeddedMode === 'edit'
      ? props.embeddedRoleId || undefined
      : undefined
    : routeId;
  const isEditing = Boolean(id);

  const [structureCtx, setStructureCtx] = useState(() => detectRbacStructureContext());
  useEffect(() => {
    const refresh = () => setStructureCtx(detectRbacStructureContext());
    window.addEventListener(FIRM_SHELL_MODULES_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(FIRM_SHELL_MODULES_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  const ALL_MODULE_GROUPS = useMemo(() => buildRbacModuleGroups(tm), [language, tm]);
  const MODULE_GROUPS = useMemo(
    () => filterCatalogGroupsByStructure(ALL_MODULE_GROUPS, structureCtx),
    [ALL_MODULE_GROUPS, structureCtx],
  );
  const MENU_TREE = useMemo(
    () => buildMenuPermissionTree(t, tm, structureCtx, { forRoleEditor: true }),
    [t, tm, structureCtx, language],
  );
  const MENU_SCREEN_IDS = useMemo(() => collectViewScreenIds(MENU_TREE), [MENU_TREE]);

  const LANDING_OPTIONS: { value: string; label: string }[] = useMemo(() => {
    const labels: Record<string, string> = {
      restaurant: tm('roleLandingRestaurant'),
      pos: tm('roleLandingPos'),
      management: tm('roleLandingManagement'),
      wms: tm('roleLandingWms'),
      beauty: tm('roleLandingBeauty'),
    };
    return [
      { value: '', label: tm('landingDefault') },
      ...landingRoutesForStructure(structureCtx).map((value) => ({
        value,
        label: labels[value] || value,
      })),
    ];
  }, [language, tm, structureCtx]);

  const initialGroup =
    props.defaultGroupId ||
    searchParams.get('group') ||
    'backoffice';

  const [loading, setLoading] = useState(isEditing);
  const [saving, setSaving] = useState(false);
  const [role, setRole] = useState<RoleType | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    permissions: [] as Permission[],
    color: '#3B82F6',
    landing_route: '' as string,
  });
  const [editTab, setEditTab] = useState<RoleEditTab>('general');
  const [activeCategoryTab, setActiveCategoryTab] = useState(() => {
    const exists = MODULE_GROUPS.some((g) => g.id === initialGroup);
    return exists ? initialGroup : MODULE_GROUPS[0]?.id || 'backoffice';
  });

  useEffect(() => {
    if (isEditing && id) void loadRole(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const goBack = () => {
    if (props.onEmbeddedClose) {
      props.onEmbeddedClose();
      return;
    }
    navigate(-1);
  };

  const loadRole = async (roleId: string) => {
    try {
      const roles = await roleAPI.getAll();
      const existingRole = roles.find((r) => r.id === roleId);

      if (existingRole) {
        setRole(existingRole);
        const rawPerms = existingRole.permissions || [];
        let normalizedPermissions: Permission[] = [];
        const isSuperAdmin = rawPerms.some((p: any) => p === '*' || p.module === '*');

        if (isSuperAdmin) {
          ALL_MODULE_GROUPS.forEach((g) => {
            g.modules.forEach((m) => {
              normalizedPermissions.push({ module: m.id, actions: [...m.availableActions] });
            });
          });
          MENU_SCREEN_IDS.forEach((screenId) => {
            if (!normalizedPermissions.some((p) => p.module === screenId && p.actions.includes('READ'))) {
              const existing = normalizedPermissions.find((p) => p.module === screenId);
              if (existing) existing.actions = Array.from(new Set([...existing.actions, 'READ']));
              else normalizedPermissions.push({ module: screenId, actions: ['READ'] });
            }
          });
        } else {
          normalizedPermissions = rawPerms.map((p: any) => {
            if (typeof p === 'string') {
              if (p.endsWith('.*')) {
                const pureModule = p.replace('.*', '');
                return {
                  module: pureModule,
                  actions: ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE'] as PermissionAction[],
                };
              }
              return {
                module: p,
                actions: ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE'] as PermissionAction[],
              };
            }
            return p as Permission;
          });
          normalizedPermissions = expandLegacyBeautyMenuReads(normalizedPermissions);
        }

        const landing = landingRouteForCashierRole(
          existingRole.name,
          existingRole.id,
          existingRole.landing_route ?? '',
        );
        setFormData({
          name: existingRole.name,
          description: existingRole.description || '',
          permissions: sanitizePermissionsForRole(normalizedPermissions, {
            name: existingRole.name,
            id: existingRole.id,
          }),
          color: existingRole.color || '#3B82F6',
          landing_route: landing,
        });
        setActiveCategoryTab(groupForLanding(landing || 'management'));
      } else {
        alert(tm('roleFormRoleNotFound'));
        goBack();
      }
    } catch (error) {
      console.error('Error loading role:', error);
      alert(tm('roleFormLoadError'));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!formData.name.trim()) {
      alert(tm('roleNamePlaceholder'));
      return;
    }
    setSaving(true);
    try {
      const cleanedData = {
        ...formData,
        name: formData.name.trim(),
        landing_route: landingRouteForCashierRole(formData.name, role?.id, formData.landing_route),
        permissions: sanitizePermissionsForRole(
          formData.permissions.filter((p) => p.actions.length > 0 || isReportPermission(p.module)),
          { name: formData.name, id: role?.id },
        ),
      };
      if (isEditing && id) {
        await roleAPI.update(id, cleanedData);
      } else {
        await roleAPI.create(cleanedData);
      }
      goBack();
    } catch (error) {
      logger.crudError('RoleForm', isEditing ? 'updateRole' : 'createRole', error);
      alert(tm('roleFormSaveError'));
    } finally {
      setSaving(false);
    }
  };

  const applyBuiltinPreset = (presetId: BuiltinRolePresetId) => {
    const permissions = expandLegacyBeautyMenuReads(builtinRolePermissionPreset(presetId));
    const cashierLanding = landingRouteForCashierRole('Kasiyer', 'cashier', '');
    const clinicCashier = cashierShellHasClinic(readCashierShellHintFromStorage());
    setFormData((prev) => ({
      ...prev,
      permissions,
      name:
        prev.name.trim()
          ? prev.name
          : presetId === 'cashier'
            ? 'Kasiyer'
            : presetId === 'survey'
              ? 'Anket'
              : 'admin',
      description:
        prev.description.trim()
          ? prev.description
          : presetId === 'cashier'
            ? tm(clinicCashier ? 'roleBuiltinPresetCashierClinicDesc' : 'roleBuiltinPresetCashierDesc')
            : presetId === 'survey'
              ? tm('roleBuiltinPresetSurveyDesc')
              : prev.description,
      landing_route:
        presetId === 'cashier'
          ? cashierLanding
          : presetId === 'survey'
            ? 'beauty'
            : prev.landing_route,
    }));
    if (presetId === 'cashier') setActiveCategoryTab(groupForLanding(cashierLanding));
    if (presetId === 'survey') setActiveCategoryTab('beauty');
    if (presetId === 'admin') setActiveCategoryTab('backoffice');
  };

  const cashierModuleLocked = (moduleId: string) => {
    if (!isCashierRoleIdentity(formData.name, role?.id)) return false;
    if (permissionEntryIsManagementEntry({ module: moduleId })) return true;
    if (permissionEntryIsCashierExcludedClinicNav({ module: moduleId })) return true;
    return moduleId === SURVEY_PERMISSION_MODULE && !cashierShellHasClinic(readCashierShellHintFromStorage());
  };

  const toggleAction = (moduleId: string, action: PermissionAction) => {
    if (cashierModuleLocked(moduleId)) return;
    setFormData((prev) => {
      const existingModuleIndex = prev.permissions.findIndex((p) => p.module === moduleId);
      const newPermissions = [...prev.permissions];
      if (existingModuleIndex >= 0) {
        const existingActions = newPermissions[existingModuleIndex].actions;
        if (existingActions.includes(action)) {
          const remaining = existingActions.filter((a) => a !== action);
          newPermissions[existingModuleIndex].actions =
            action === 'READ' && moduleId.startsWith('beauty.') ? [] : remaining;
        } else {
          const nextActions = [...existingActions, action];
          if (action !== 'READ' && moduleId.startsWith('beauty.') && !nextActions.includes('READ')) {
            nextActions.push('READ');
          }
          newPermissions[existingModuleIndex].actions = nextActions;
        }
      } else {
        const nextActions: PermissionAction[] = [action];
        if (action !== 'READ' && moduleId.startsWith('beauty.')) nextActions.push('READ');
        newPermissions.push({ module: moduleId, actions: nextActions });
      }
      return { ...prev, permissions: newPermissions };
    });
  };

  const toggleAllInModule = (moduleId: string, availableActions: PermissionAction[]) => {
    if (cashierModuleLocked(moduleId)) return;
    setFormData((prev) => {
      const existingModuleIndex = prev.permissions.findIndex((p) => p.module === moduleId);
      const newPermissions = [...prev.permissions];
      if (existingModuleIndex >= 0) {
        const modulePerm = newPermissions[existingModuleIndex];
        if (modulePerm.actions.length === availableActions.length) {
          newPermissions[existingModuleIndex].actions = [];
        } else {
          newPermissions[existingModuleIndex].actions = [...availableActions];
        }
      } else {
        newPermissions.push({ module: moduleId, actions: [...availableActions] });
      }
      return { ...prev, permissions: newPermissions };
    });
  };

  const totalSelected = formData.permissions.reduce((acc, p) => acc + p.actions.length, 0);

  const shell = darkMode ? 'bg-gray-900 text-gray-100' : 'bg-gray-50 text-gray-900';
  const panel = darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200';
  const inputCls = darkMode
    ? 'w-full px-3 py-2 bg-gray-900 border border-gray-600 rounded text-sm text-gray-100 placeholder:text-gray-500 focus:outline-none focus:border-blue-500'
    : 'w-full px-3 py-2 bg-white border border-gray-300 rounded text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-blue-500';
  const muted = darkMode ? 'text-gray-400' : 'text-gray-500';
  const labelCls = `text-[10px] font-semibold tracking-wide uppercase ${muted}`;

  if (loading) {
    return (
      <div className={`flex h-full min-h-0 items-center justify-center ${shell}`}>
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div
      data-testid="role-form-page"
      className={`flex h-full min-h-0 flex-col overflow-hidden ${shell}`}
    >
      {/* Üst çubuk sabit; kaydırma yalnızca alttaki gövdede */}
      <div
        data-testid="role-form-header"
        className={`shrink-0 border-b px-4 py-3 flex items-center justify-between gap-3 ${panel}`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={goBack}
            className={`w-9 h-9 flex items-center justify-center border rounded ${
              darkMode
                ? 'border-gray-600 text-gray-300 hover:bg-gray-700'
                : 'border-gray-300 text-gray-600 hover:bg-gray-100'
            }`}
            title={tm('goBack')}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <p className={`text-[10px] uppercase tracking-wide ${muted}`}>
              {tm('roleMgmtTitle')} · {tm('permissionMatrix')}
            </p>
            <h2 className={`text-base font-semibold truncate ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>
              {isEditing ? tm('roleUpdateTitle') : tm('roleCreateTitle')}
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`hidden sm:inline text-xs px-2.5 py-1.5 border rounded ${
              darkMode ? 'border-gray-600 text-gray-300' : 'border-gray-300 text-gray-600'
            }`}
          >
            {tm('totalPermSelected').replace('{n}', String(totalSelected))}
          </span>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={saving}
            className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-2"
          >
            {saving ? (
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <CheckCircle className="h-4 w-4" />
            )}
            {isEditing ? tm('saveChanges') : tm('createRole')}
          </button>
        </div>
      </div>

      <div
        data-testid="role-form-tabs"
        className={`shrink-0 border-b px-4 flex gap-1 ${panel}`}
      >
        {([
          ['general', tm('roleGeneralTab')],
          ['menu', tm('roleMenuPermissionsTab')],
          ['action', tm('roleActionPermissionsTab')],
        ] as Array<[RoleEditTab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setEditTab(id)}
            className={`px-3 py-2 text-sm font-semibold border-b-2 ${
              editTab === id
                ? 'border-blue-600 text-blue-700'
                : `border-transparent ${muted}`
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        data-testid="role-form-scroll"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {editTab === 'general' && (
          <div className="p-4 max-w-xl space-y-3">
            <div className={`flex items-center gap-1.5 ${labelCls}`}>
              <Shield className="w-3 h-3" />
              {tm('roleInfo')}
            </div>
            <input
              type="text"
              value={formData.name}
              disabled={Boolean(role?.is_system_role)}
              onChange={(e) => {
                const name = e.target.value;
                setFormData((prev) => ({
                  ...prev,
                  name,
                  permissions: sanitizePermissionsForRole(prev.permissions, { name, id: role?.id }),
                }));
              }}
              className={inputCls}
              placeholder={tm('roleNamePlaceholder')}
              required
            />
            {!isEditing && (
              <div>
                <label className={`block mb-1 ${labelCls}`}>{tm('roleBuiltinPresetLabel')}</label>
                <select
                  value=""
                  onChange={(e) => {
                    const presetId = e.target.value as BuiltinRolePresetId | '';
                    if (presetId === 'cashier' || presetId === 'survey' || presetId === 'admin') {
                      applyBuiltinPreset(presetId);
                    }
                  }}
                  className={inputCls}
                >
                  <option value="">{tm('roleBuiltinPresetNone')}</option>
                  <option value="cashier">{tm('roleBuiltinPresetCashier')}</option>
                  <option value="survey">{tm('roleBuiltinPresetSurvey')}</option>
                  <option value="admin">{tm('roleBuiltinPresetAdmin')}</option>
                </select>
              </div>
            )}
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              className={`${inputCls} min-h-[72px] resize-none`}
              placeholder={tm('roleDescPlaceholder')}
            />
            <div
              className={`flex items-center gap-2 px-3 py-2 border rounded ${
                darkMode ? 'border-gray-600' : 'border-gray-300'
              }`}
            >
              <span className={`flex-1 text-sm ${darkMode ? 'text-gray-200' : 'text-gray-700'}`}>
                {tm('roleColorLabel')}
              </span>
              <input
                type="color"
                value={formData.color}
                onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                className="w-8 h-8 border-0 bg-transparent cursor-pointer p-0"
              />
            </div>
            <div>
              <label className={`block mb-1 ${labelCls}`}>{tm('landingPage')}</label>
              <select
                value={formData.landing_route}
                onChange={(e) => {
                  const landing_route = e.target.value;
                  setFormData({ ...formData, landing_route });
                  setActiveCategoryTab(groupForLanding(landing_route || 'management'));
                }}
                className={inputCls}
              >
                {LANDING_OPTIONS.map((opt) => (
                  <option key={opt.value || 'default'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {role?.is_system_role && (
              <div
                className={`p-3 text-xs flex gap-2 border rounded ${
                  darkMode
                    ? 'bg-amber-950/40 text-amber-200 border-amber-800'
                    : 'bg-amber-50 text-amber-900 border-amber-200'
                }`}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>{tm('systemRoleEditHint')}</div>
              </div>
            )}
            <p className={`text-xs ${muted}`}>
              {tm('rbacStructureHint')
                .replace('{type}', structureCtx.structureType)
                .replace('{modules}', structureCtx.enabledShells.join(', ') || '—')}
            </p>
          </div>
        )}

        {editTab === 'menu' && (
          <MenuPermissionTree
            nodes={MENU_TREE}
            permissions={formData.permissions}
            darkMode={darkMode}
            tm={tm}
            locked={cashierModuleLocked}
            onChange={(permissions) =>
              setFormData((prev) => ({
                ...prev,
                permissions: sanitizePermissionsForRole(permissions, {
                  name: prev.name,
                  id: role?.id,
                }),
              }))
            }
          />
        )}

        {editTab === 'action' && (
          <div className="p-4">
            <ActionPermissionMatrix
              groups={MODULE_GROUPS}
              permissions={formData.permissions}
              darkMode={darkMode}
              languageTick={language}
              tm={tm}
              locked={cashierModuleLocked}
              onToggle={toggleAction}
              onToggleAll={toggleAllInModule}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default RoleForm;
