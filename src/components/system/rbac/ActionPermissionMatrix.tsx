import { Check } from 'lucide-react';
import type { Permission, PermissionAction } from '../../../services/rbacService';
import type { RbacModuleGroup } from '../../../locales/rbacCatalog';
import { RBAC_ACTION_TM_KEYS } from '../../../locales/rbacCatalog';

const ALL_ACTIONS: PermissionAction[] = ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE'];

type Props = {
  groups: RbacModuleGroup[];
  permissions: Permission[];
  darkMode: boolean;
  languageTick: string;
  tm: (k: string) => string;
  locked?: (moduleId: string) => boolean;
  onToggle: (moduleId: string, action: PermissionAction) => void;
  onToggleAll: (moduleId: string, available: PermissionAction[]) => void;
};

function hasAction(permissions: Permission[], moduleId: string, action: PermissionAction): boolean {
  return permissions.find((p) => p.module === moduleId)?.actions.includes(action) || false;
}

function allSelected(permissions: Permission[], moduleId: string, available: PermissionAction[]): boolean {
  const perm = permissions.find((p) => p.module === moduleId);
  if (!perm || perm.actions.length === 0) return false;
  return available.every((a) => perm.actions.includes(a));
}

export function ActionPermissionMatrix({
  groups,
  permissions,
  darkMode,
  tm,
  locked,
  onToggle,
  onToggleAll,
}: Props) {
  const muted = darkMode ? 'text-gray-400' : 'text-gray-500';
  const actionLabel = (a: PermissionAction) => tm(RBAC_ACTION_TM_KEYS[a]);

  return (
    <div data-testid="role-form-matrix" className="space-y-4">
      {groups.map((group) => (
        <section
          key={group.id}
          className={`border ${darkMode ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`}
        >
          <header
            className={`px-3 py-2 border-b flex items-center gap-2 ${
              darkMode ? 'border-gray-700' : 'border-gray-200'
            }`}
          >
            <span>{group.icon}</span>
            <h3 className={`text-sm font-semibold ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>
              {group.name}
            </h3>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[720px]">
              <thead>
                <tr
                  className={`text-[10px] font-semibold uppercase tracking-wide border-b ${
                    darkMode
                      ? 'bg-gray-800 text-gray-400 border-gray-700'
                      : 'bg-gray-100 text-gray-500 border-gray-200'
                  }`}
                >
                  <th className="p-3 text-left">{tm('roleFormThModule')}</th>
                  <th className="p-2 text-center w-16">{tm('roleFormThAll')}</th>
                  {ALL_ACTIONS.map((act) => (
                    <th key={act} className="p-2 text-center w-20">
                      {actionLabel(act)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.modules.map((module) => {
                  const selectedAll = allSelected(permissions, module.id, module.availableActions);
                  const surveyLocked = locked?.(module.id) || false;
                  return (
                    <tr
                      key={module.id}
                      className={`border-b last:border-b-0 ${
                        darkMode ? 'border-gray-700/80 hover:bg-gray-800/80' : 'border-gray-100 hover:bg-gray-50'
                      }`}
                    >
                      <td className="p-3 align-middle">
                        <p className={`text-sm font-medium ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                          {module.name}
                        </p>
                        <p className={`text-[11px] mt-0.5 ${muted}`}>{module.description}</p>
                        <p className="text-[10px] font-mono mt-0.5 opacity-60">{module.id}</p>
                      </td>
                      <td className="p-2 text-center align-middle">
                        <button
                          type="button"
                          disabled={surveyLocked}
                          onClick={() => onToggleAll(module.id, module.availableActions)}
                          className={`w-7 h-7 mx-auto flex items-center justify-center border rounded disabled:opacity-40 ${
                            selectedAll
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : darkMode
                                ? 'border-gray-600 text-gray-500 hover:border-gray-400'
                                : 'border-gray-300 text-gray-300 hover:border-gray-500'
                          }`}
                          title={tm('roleFormThAll')}
                        >
                          <Check className="w-3.5 h-3.5" strokeWidth={3} />
                        </button>
                      </td>
                      {ALL_ACTIONS.map((act) => {
                        const isAvailable = module.availableActions.includes(act);
                        const isChecked = hasAction(permissions, module.id, act);
                        if (!isAvailable) {
                          return (
                            <td key={act} className="p-2 text-center align-middle">
                              <span
                                className={`inline-block w-2 h-2 rounded-full ${
                                  darkMode ? 'bg-gray-700' : 'bg-gray-200'
                                }`}
                              />
                            </td>
                          );
                        }
                        return (
                          <td key={act} className="p-2 text-center align-middle">
                            <button
                              type="button"
                              disabled={surveyLocked}
                              onClick={() => onToggle(module.id, act)}
                              className={`w-7 h-7 mx-auto flex items-center justify-center border rounded disabled:opacity-40 ${
                                isChecked
                                  ? act === 'DELETE'
                                    ? 'bg-red-600 border-red-600 text-white'
                                    : 'bg-blue-600 border-blue-600 text-white'
                                  : darkMode
                                    ? 'border-gray-600 text-transparent hover:border-blue-500'
                                    : 'border-gray-300 text-transparent hover:border-blue-400'
                              }`}
                              aria-pressed={isChecked}
                              aria-label={`${module.name} ${actionLabel(act)}`}
                            >
                              <Check className="w-3.5 h-3.5" strokeWidth={3} />
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
