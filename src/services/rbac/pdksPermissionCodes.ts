/**
 * EXFIN PDKS ile birebir işlem / kapsam / alan yetki kodları.
 * RetailEX JSONB modelinde `{ module: kod, actions: ['EXECUTE'] }` olarak saklanır.
 */

export const PDKS_PERMISSION_CODES = [
  'employee.create',
  'employee.read',
  'employee.update',
  'employee.delete',
  'employee.list',
  'employee.export',
  'employee.import',
  'employee.scope.all',
  'employee.scope.department',
  'employee.scope.self',
  'employee.fields.identity.view',
  'employee.fields.identity.edit',
  'employee.fields.contact.view',
  'employee.fields.contact.edit',
  'employee.fields.employment.view',
  'employee.fields.employment.edit',
  'employee.fields.salary.view',
  'employee.fields.salary.edit',
  'employee.fields.leave.view',
  'employee.fields.leave.edit',
  'employee.fields.documents.view',
  'employee.fields.documents.edit',
  'employee.fields.device.view',
  'employee.fields.device.edit',
  'report.read',
  'report.export',
  'payroll.read',
  'payroll.update',
  'leave.approve',
  'leave.read',
  'settings.update',
  'settings.read',
  'role.manage',
  'audit.read',
  'department.manage',
  'shift.manage',
] as const;

export type PdksPermissionCode = (typeof PDKS_PERMISSION_CODES)[number];

export const PDKS_PERMISSION_CODE_SET = new Set<string>(PDKS_PERMISSION_CODES);

export function isPdksPermissionCode(code: string): boolean {
  return PDKS_PERMISSION_CODE_SET.has(String(code || '').trim());
}

/** Menü ekranı → ilgili işlem kodları (PDKS MenuPermissionCatalog.relatedOperationCodes). */
export const SCREEN_RELATED_OPERATION_CODES: Record<string, string[]> = {
  hr: [
    'employee.create',
    'employee.read',
    'employee.update',
    'employee.delete',
    'employee.list',
    'employee.export',
    'employee.import',
  ],
  attendance: ['leave.read', 'leave.approve', 'employee.list'],
  payroll: ['payroll.read', 'payroll.update'],
  performance: ['report.read'],
  roleauth: ['role.manage'],
  usermanagement: ['role.manage'],
  generalsettings: ['settings.read', 'settings.update'],
  logaudit: ['audit.read'],
  customreports: ['report.read', 'report.export'],
  excel: ['employee.export', 'employee.import', 'report.export'],
};

export type PdksActionCategory =
  | 'employeeCrud'
  | 'employeeScope'
  | 'employeeFields'
  | 'leave'
  | 'payroll'
  | 'reports'
  | 'system';

export const PDKS_ACTION_CATEGORY_ORDER: PdksActionCategory[] = [
  'employeeCrud',
  'employeeScope',
  'employeeFields',
  'leave',
  'payroll',
  'reports',
  'system',
];

export function pdksCodeGrantActions(code: string): Array<'CREATE' | 'READ' | 'UPDATE' | 'DELETE' | 'EXECUTE'> {
  if (code.endsWith('.create') || code === 'employee.create') return ['CREATE', 'EXECUTE', 'READ'];
  if (code.endsWith('.delete') || code === 'employee.delete') return ['DELETE', 'EXECUTE', 'READ'];
  if (code.endsWith('.update') || code.endsWith('.edit') || code === 'employee.update') {
    return ['UPDATE', 'EXECUTE', 'READ'];
  }
  if (code.endsWith('.read') || code.endsWith('.view') || code.endsWith('.list') || code === 'employee.read' || code === 'employee.list') {
    return ['READ', 'EXECUTE'];
  }
  return ['EXECUTE', 'READ'];
}

export function pdksActionCategory(code: string): PdksActionCategory {
  if (code.startsWith('employee.scope.')) return 'employeeScope';
  if (code.startsWith('employee.fields.')) return 'employeeFields';
  if (code.startsWith('employee.')) return 'employeeCrud';
  if (code.startsWith('leave.')) return 'leave';
  if (code.startsWith('payroll.')) return 'payroll';
  if (code.startsWith('report.')) return 'reports';
  return 'system';
}

/** PDKS kodu → RetailEX katalog modülü (geriye uyum). */
export const PDKS_CODE_TO_RETAILEX_MODULE: Record<string, string> = {
  'employee.create': 'hr',
  'employee.read': 'hr',
  'employee.update': 'hr',
  'employee.delete': 'hr',
  'employee.list': 'hr',
  'employee.export': 'hr',
  'employee.import': 'hr',
  'leave.read': 'attendance',
  'leave.approve': 'attendance',
  'payroll.read': 'payroll',
  'payroll.update': 'payroll',
  'report.read': 'reports.advanced',
  'report.export': 'reports.advanced',
  'settings.read': 'settings.system',
  'settings.update': 'settings.system',
  'role.manage': 'users.roles',
  'audit.read': 'logaudit',
};

export type EmployeeFieldGroup =
  | 'identity'
  | 'contact'
  | 'employment'
  | 'salary'
  | 'leave'
  | 'documents'
  | 'device';
