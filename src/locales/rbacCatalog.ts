/**
 * RBAC modül ağacı — RoleManagement & RoleForm ortak.
 */
import type { PermissionAction } from '../services/rbacService';
import {
  BEAUTY_MENU_PERMISSION_ITEMS,
  beautyPermissionAvailableActions,
} from '../services/rbac/beautyMenuPermissionCatalog';

export interface RbacModuleConfig {
  id: string;
  name: string;
  description: string;
  availableActions: PermissionAction[];
}

export interface RbacModuleGroup {
  id: string;
  name: string;
  icon: string;
  color: string;
  modules: RbacModuleConfig[];
}

export const RBAC_ACTION_TM_KEYS: Record<PermissionAction, string> = {
  READ: 'rbacActionRead',
  CREATE: 'rbacActionCreate',
  UPDATE: 'rbacActionUpdate',
  DELETE: 'rbacActionDelete',
  EXECUTE: 'rbacActionExecute',
};

function rbacNameKey(moduleId: string) {
  return `rbac_nm_${moduleId.replace(/\./g, '_')}`;
}
function rbacDescKey(moduleId: string) {
  return `rbac_ds_${moduleId.replace(/\./g, '_')}`;
}

export function buildRbacModuleGroups(tm: (k: string) => string): RbacModuleGroup[] {
  const m = (id: string, actions: PermissionAction[]): RbacModuleConfig => ({
    id,
    name: tm(rbacNameKey(id)),
    description: tm(rbacDescKey(id)),
    availableActions: actions,
  });
  return [
    {
      id: 'rest',
      name: tm('rbacGroupRest'),
      icon: '🍽️',
      color: 'rose',
      modules: [
        m('restaurant.pos', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('restaurant.smart_table', ['READ', 'UPDATE', 'EXECUTE']),
        m('restaurant.delivery', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('restaurant.takeaway', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('restaurant.selfservice', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('restaurant.orders', ['READ', 'EXECUTE']),
        m('restaurant.kds', ['READ', 'UPDATE', 'EXECUTE']),
        m('restaurant.recipes', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('restaurant.reservations', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('restaurant.reports', ['READ', 'EXECUTE']),
        m('restaurant.settings', ['READ', 'UPDATE']),
      ],
    },
    {
      id: 'pos',
      name: tm('rbacGroupRetail'),
      icon: '🛒',
      color: 'emerald',
      modules: [
        m('pos', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('pos.discount', ['EXECUTE']),
        m('pos.refund', ['EXECUTE']),
        m('pos.cancel_sale', ['EXECUTE']),
        m('pos.change_price', ['EXECUTE']),
        m('pos.open_drawer', ['EXECUTE']),
        m('sales-returns', ['READ', 'CREATE', 'EXECUTE']),
        m('campaigns', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('loyalty', ['READ', 'CREATE', 'UPDATE']),
        m('gift-cards', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
      ],
    },
    {
      id: 'wms',
      name: tm('rbacGroupWms'),
      icon: '📦',
      color: 'blue',
      modules: [
        m('products', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('product-list-sales-purchase-totals', ['READ']),
        m('stock', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('stockmovements', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('store-transfer', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('warehousetransfer', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('warehouse-definitions', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('purchase', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('inventory-check', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('stockcount', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
      ],
    },
    {
      id: 'finance',
      name: tm('rbacGroupFinance'),
      icon: '💰',
      color: 'orange',
      modules: [
        m('finance.cash', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('kasalar', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('finance.bank', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('banks', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('accounting', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('customers', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('suppliers', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('invoices', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('salesinvoice', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('purchaseinvoice', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('salesreturn', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('purchasereturn', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        /** Alış fiyatı, maliyet, satır kârı / marj (ürün kartı maliyeti dahil) */
        m('purchase-pricing', ['READ']),
        m('mizan', ['READ', 'EXECUTE']),
      ],
    },
    {
      id: 'beauty',
      name: tm('rbacGroupBeauty'),
      icon: '✨',
      color: 'violet',
      modules: [
        m('beauty', beautyPermissionAvailableActions('beauty')),
        ...BEAUTY_MENU_PERMISSION_ITEMS.map((entry) =>
          m(entry.permissionId, beautyPermissionAvailableActions(entry.permissionId)),
        ),
      ],
    },
    {
      id: 'hr',
      name: tm('rbacGroupHr'),
      icon: '👥',
      color: 'cyan',
      modules: [
        m('hr', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXECUTE']),
        m('attendance', ['READ', 'CREATE', 'UPDATE', 'EXECUTE']),
        m('payroll', ['READ', 'UPDATE', 'EXECUTE']),
        m('performance', ['READ', 'EXECUTE']),
        m('employee.create', ['EXECUTE']),
        m('employee.read', ['EXECUTE']),
        m('employee.update', ['EXECUTE']),
        m('employee.delete', ['EXECUTE']),
        m('employee.list', ['EXECUTE']),
        m('employee.export', ['EXECUTE']),
        m('employee.import', ['EXECUTE']),
        m('employee.scope.all', ['EXECUTE']),
        m('employee.scope.department', ['EXECUTE']),
        m('employee.scope.self', ['EXECUTE']),
        m('employee.fields.identity.view', ['EXECUTE']),
        m('employee.fields.identity.edit', ['EXECUTE']),
        m('employee.fields.contact.view', ['EXECUTE']),
        m('employee.fields.contact.edit', ['EXECUTE']),
        m('employee.fields.employment.view', ['EXECUTE']),
        m('employee.fields.employment.edit', ['EXECUTE']),
        m('employee.fields.salary.view', ['EXECUTE']),
        m('employee.fields.salary.edit', ['EXECUTE']),
        m('employee.fields.leave.view', ['EXECUTE']),
        m('employee.fields.leave.edit', ['EXECUTE']),
        m('employee.fields.documents.view', ['EXECUTE']),
        m('employee.fields.documents.edit', ['EXECUTE']),
        m('employee.fields.device.view', ['EXECUTE']),
        m('employee.fields.device.edit', ['EXECUTE']),
        m('leave.read', ['EXECUTE']),
        m('leave.approve', ['EXECUTE']),
        m('payroll.read', ['EXECUTE']),
        m('payroll.update', ['EXECUTE']),
        m('department.manage', ['EXECUTE']),
        m('shift.manage', ['EXECUTE']),
      ],
    },
    {
      id: 'backoffice',
      name: tm('rbacGroupAdmin'),
      icon: '🛡️',
      color: 'purple',
      modules: [
        m('dashboard', ['READ']),
        m('management', ['READ']),
        m('users.roles', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('role.manage', ['EXECUTE']),
        m('reports.advanced', ['READ', 'EXECUTE']),
        m('report.read', ['EXECUTE']),
        m('report.export', ['EXECUTE']),
        m('settings.system', ['READ', 'UPDATE']),
        m('settings.read', ['EXECUTE']),
        m('settings.update', ['EXECUTE']),
        m('audit.read', ['EXECUTE']),
        m('locale-files', ['READ', 'UPDATE']),
        m('beauty-paid-visit-repair', ['READ', 'UPDATE']),
        m('crm', ['READ', 'CREATE', 'UPDATE', 'DELETE']),
        m('mesaj-bildirim', ['READ', 'CREATE', 'EXECUTE']),
      ],
    },
  ];
}
