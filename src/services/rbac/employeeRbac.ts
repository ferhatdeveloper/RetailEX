/**
 * EXFIN PDKS personel alan / kapsam RBAC — RetailEX staff kartına uyarlanmış.
 */

import type { Permission } from '../rbacService';
import { isPdksPermissionCode, type EmployeeFieldGroup } from './pdksPermissionCodes';

export type EmployeeRowScope = 'all' | 'department' | 'self';

function permissionModules(permissions: Array<Permission | string> | undefined): Set<string> {
  const out = new Set<string>();
  for (const p of permissions || []) {
    if (typeof p === 'string') {
      out.add(p);
      continue;
    }
    if (p?.module) out.add(String(p.module));
  }
  return out;
}

export function collectGrantedCodes(
  permissions: Array<Permission | string> | undefined,
): Set<string> {
  return permissionModules(permissions);
}

export function hasAnyFieldGroupPermission(codes: Set<string>): boolean {
  for (const c of codes) {
    if (c.startsWith('employee.fields.')) return true;
  }
  return false;
}

export function canViewEmployeeField(
  codes: Set<string>,
  group: EmployeeFieldGroup,
  opts?: { isAdmin?: boolean },
): boolean {
  if (opts?.isAdmin) return true;
  if (hasAnyFieldGroupPermission(codes)) {
    return codes.has(`employee.fields.${group}.view`) || codes.has(`employee.fields.${group}.edit`);
  }
  return (
    codes.has('employee.read') ||
    codes.has('employee.list') ||
    codes.has('hr') ||
    codes.has('*')
  );
}

export function canEditEmployeeField(
  codes: Set<string>,
  group: EmployeeFieldGroup,
  opts?: { isAdmin?: boolean },
): boolean {
  if (opts?.isAdmin) return true;
  if (hasAnyFieldGroupPermission(codes)) {
    return codes.has(`employee.fields.${group}.edit`);
  }
  return codes.has('employee.update') || codes.has('hr') || codes.has('*');
}

export function resolveEmployeeScope(
  codes: Set<string>,
  opts?: { isAdmin?: boolean; isPrivileged?: boolean },
): EmployeeRowScope {
  if (opts?.isAdmin || opts?.isPrivileged) return 'all';
  if (codes.has('employee.scope.all')) return 'all';
  if (codes.has('employee.scope.department')) return 'department';
  if (codes.has('employee.scope.self')) return 'self';
  if (codes.has('employee.read') || codes.has('employee.list') || codes.has('hr') || codes.has('*')) return 'all';
  return 'self';
}

export function grantedCodesFromRoles(
  roles: Array<{ permissions?: Array<Permission | string> }> | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const role of roles || []) {
    for (const p of role.permissions || []) {
      if (typeof p === 'string') {
        if (p === '*') out.add('*');
        else out.add(p.replace(/\.\*$/, ''));
        continue;
      }
      if (p?.module) {
        if (p.module === '*') out.add('*');
        else if ((p.actions || []).length > 0) out.add(String(p.module));
      }
    }
  }
  return out;
}

export function filterStaffByScope<T extends { email?: string | null; department?: string | null; departmentId?: string | null; code?: string | null }>(
  rows: T[],
  scope: EmployeeRowScope,
  actor: { email?: string | null; username?: string | null; department?: string | null; departmentId?: string | null },
): T[] {
  if (scope === 'all') return rows;
  if (scope === 'department') {
    const deptId = String(actor.departmentId || '').trim();
    const dept = String(actor.department || '').trim().toLocaleLowerCase('tr-TR');
    if (!deptId && !dept) return filterStaffByScope(rows, 'self', actor);
    return rows.filter((r) => {
      if (deptId && String(r.departmentId || '') === deptId) return true;
      if (dept && String(r.department || '').toLocaleLowerCase('tr-TR') === dept) return true;
      return false;
    });
  }
  const email = String(actor.email || '').trim().toLocaleLowerCase('tr-TR');
  const username = String(actor.username || '').trim().toLocaleLowerCase('tr-TR');
  if (!email && !username) return [];
  return rows.filter((r) => {
    const rowEmail = String(r.email || '').trim().toLocaleLowerCase('tr-TR');
    const rowCode = String(r.code || '').trim().toLocaleLowerCase('tr-TR');
    if (email && rowEmail && rowEmail === email) return true;
    if (username && rowCode && rowCode === username) return true;
    return false;
  });
}

export function roleHasMenuViewGrants(
  permissions: Array<Permission | string> | undefined,
  knownScreenIds: Set<string>,
): boolean {
  for (const p of permissions || []) {
    const moduleId = typeof p === 'string' ? p.replace(/\.\*$/, '') : String(p?.module || '');
    if (!moduleId || moduleId === '*') continue;
    if (knownScreenIds.has(moduleId)) return true;
    if (isPdksPermissionCode(moduleId)) continue;
  }
  return false;
}
