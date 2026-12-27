import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Permission, PermissionAction } from '../../../services/rbacService';
import type { MenuPermissionNode } from '../../../services/rbac/menuPermissionCatalog';
import { collectViewScreenIds } from '../../../services/rbac/menuPermissionCatalog';
import { isReportPermission } from '../../../services/rbac/reportPermissionCatalog';

type Props = {
  nodes: MenuPermissionNode[];
  permissions: Permission[];
  darkMode: boolean;
  readOnly?: boolean;
  tm: (k: string) => string;
  onChange: (next: Permission[]) => void;
  locked?: (moduleId: string) => boolean;
};

function hasRead(permissions: Permission[], moduleId: string): boolean {
  if (isReportPermission(moduleId)) {
    const row = permissions.find((p) => p.module === moduleId);
    if (!row) return true;
    return row.actions.includes('READ');
  }
  return permissions.some((p) => p.module === moduleId && p.actions.includes('READ'));
}

function hasCode(permissions: Permission[], code: string): boolean {
  return permissions.some(
    (p) => p.module === code && (p.actions.includes('EXECUTE') || p.actions.includes('READ')),
  );
}

function setRead(permissions: Permission[], moduleId: string, on: boolean): Permission[] {
  const next = permissions.map((p) => ({ ...p, actions: [...p.actions] }));
  const idx = next.findIndex((p) => p.module === moduleId);
  if (on) {
    if (idx >= 0) {
      if (!next[idx].actions.includes('READ')) next[idx].actions.push('READ');
    } else {
      next.push({ module: moduleId, actions: ['READ'] });
    }
  } else if (isReportPermission(moduleId)) {
    if (idx >= 0) next[idx].actions = [];
    else next.push({ module: moduleId, actions: [] });
  } else if (idx >= 0) {
    if (moduleId.startsWith('beauty.')) {
      next.splice(idx, 1);
    } else {
      next[idx].actions = next[idx].actions.filter((a) => a !== 'READ');
      if (next[idx].actions.length === 0) next.splice(idx, 1);
    }
  }
  return next;
}

function setCode(permissions: Permission[], code: string, on: boolean): Permission[] {
  const next = permissions.map((p) => ({ ...p, actions: [...p.actions] }));
  const idx = next.findIndex((p) => p.module === code);
  if (on) {
    if (idx >= 0) {
      if (!next[idx].actions.includes('EXECUTE')) next[idx].actions.push('EXECUTE');
    } else {
      next.push({ module: code, actions: ['EXECUTE'] });
    }
  } else if (idx >= 0) {
    next.splice(idx, 1);
  }
  return next;
}

function NodeTile({
  node,
  depth,
  permissions,
  darkMode,
  readOnly,
  tm,
  onChange,
  locked,
}: {
  node: MenuPermissionNode;
  depth: number;
} & Omit<Props, 'nodes'>) {
  const [open, setOpen] = useState(depth < 2);
  const viewIds = useMemo(() => collectViewScreenIds([node]), [node]);
  const allOn = viewIds.length > 0 && viewIds.every((id) => hasRead(permissions, id));
  const anyOn = viewIds.some((id) => hasRead(permissions, id));
  const selfOn = node.screenId ? hasRead(permissions, node.screenId) : allOn;
  const muted = darkMode ? 'text-gray-400' : 'text-gray-500';

  const toggleGroup = () => {
    if (readOnly) return;
    let next = permissions;
    const turnOn = !allOn;
    for (const id of viewIds) {
      if (locked?.(id)) continue;
      next = setRead(next, id, turnOn);
    }
    onChange(next);
  };

  const toggleSelf = () => {
    if (readOnly || !node.screenId || locked?.(node.screenId)) return;
    onChange(setRead(permissions, node.screenId, !selfOn));
  };

  return (
    <div className={depth === 0 ? 'mb-1' : ''}>
      <div
        className={`flex items-start gap-2 px-2 py-1.5 ${
          darkMode ? 'hover:bg-gray-800' : 'hover:bg-gray-50'
        }`}
        style={{ paddingLeft: 8 + depth * 16 }}
      >
        {node.children.length > 0 ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={`mt-0.5 ${muted}`}
            aria-label={open ? 'collapse' : 'expand'}
          >
            {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        ) : (
          <span className="w-4" />
        )}
        <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
          <input
            type="checkbox"
            checked={node.children.length > 0 ? allOn : selfOn}
            ref={(el) => {
              if (el) el.indeterminate = node.children.length > 0 && anyOn && !allOn;
            }}
            disabled={readOnly}
            onChange={node.children.length > 0 ? toggleGroup : toggleSelf}
          />
          <span className={`text-sm truncate ${darkMode ? 'text-gray-100' : 'text-gray-800'}`}>
            {node.title}
          </span>
        </label>
      </div>
      {selfOn && node.relatedOperationCodes.length > 0 && (
        <div className="flex flex-wrap gap-1 pb-1" style={{ paddingLeft: 40 + depth * 16 }}>
          {node.relatedOperationCodes.map((code) => {
            const on = hasCode(permissions, code);
            return (
              <button
                key={code}
                type="button"
                disabled={readOnly}
                onClick={() => onChange(setCode(permissions, code, !on))}
                className={`px-2 py-0.5 text-[10px] font-semibold border rounded ${
                  on
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : darkMode
                      ? 'border-gray-600 text-gray-300'
                      : 'border-gray-300 text-gray-600'
                }`}
              >
                {tm(`rbac_nm_${code.replace(/\./g, '_')}`) !== `rbac_nm_${code.replace(/\./g, '_')}`
                  ? tm(`rbac_nm_${code.replace(/\./g, '_')}`)
                  : code}
              </button>
            );
          })}
        </div>
      )}
      {open &&
        node.children.map((child) => (
          <NodeTile
            key={child.id}
            node={child}
            depth={depth + 1}
            permissions={permissions}
            darkMode={darkMode}
            readOnly={readOnly}
            tm={tm}
            onChange={onChange}
            locked={locked}
          />
        ))}
    </div>
  );
}

export function MenuPermissionTree(props: Props) {
  if (props.nodes.length === 0) {
    return <p className="text-sm p-4">{props.tm('menuPermissionTreeEmpty')}</p>;
  }
  return (
    <div data-testid="role-form-menu-tree" className="py-2">
      {props.nodes.map((n) => (
        <NodeTile key={n.id} node={n} depth={0} {...props} />
      ))}
    </div>
  );
}

export type { PermissionAction };
