/**
 * Menü screen_id ↔ RBAC katalog modül id eşlemesi.
 * ManagementModule `hasPermission(item.id, 'READ')` kullanır; RoleForm ise
 * katalog id’leri kaydeder. Bu tablo iki tarafı birleştirir.
 */

/** İstenen modül için kontrol edilecek tüm aday id’ler (kendisi dahil). */
export function expandRbacModuleIds(moduleId: string): string[] {
  const id = String(moduleId || '').trim();
  if (!id) return [];

  const map: Record<string, string[]> = {
    // Faturalar
    invoices: ['invoices', 'salesinvoice', 'purchaseinvoice', 'serviceinvoice'],
    salesinvoice: ['salesinvoice', 'invoices'],
    purchaseinvoice: ['purchaseinvoice', 'invoices', 'purchase'],
    serviceinvoice: ['serviceinvoice', 'invoices'],
    salesreturn: ['salesreturn', 'sales-returns', 'invoices'],
    purchasereturn: ['purchasereturn', 'sales-returns', 'invoices'],
    'sales-returns': ['sales-returns', 'salesreturn', 'purchasereturn'],
    // Sipariş / teklif / irsaliye
    salesorder: ['salesorder', 'invoices'],
    purchaseorder: ['purchaseorder', 'purchase', 'invoices'],
    salesquote: ['salesquote', 'invoices'],
    waybill: ['waybill', 'invoices'],
    // Finans
    'finance.cash': ['finance.cash', 'kasalar', 'cash'],
    kasalar: ['kasalar', 'finance.cash'],
    cash: ['cash', 'finance.cash', 'kasalar'],
    'finance.bank': ['finance.bank', 'banks', 'bank'],
    banks: ['banks', 'finance.bank'],
    bank: ['bank', 'finance.bank', 'banks'],
    // Stok / WMS
    stock: ['stock', 'stockmovements', 'materials'],
    stockmovements: ['stockmovements', 'stock'],
    'store-transfer': ['store-transfer', 'warehousetransfer', 'material-transfers'],
    warehousetransfer: ['warehousetransfer', 'store-transfer'],
    'inventory-check': ['inventory-check', 'stockcount', 'stockcount_store'],
    stockcount: ['stockcount', 'inventory-check'],
    'warehouse-definitions': ['warehouse-definitions', 'stock'],
    // Cari
    suppliers: ['suppliers', 'suppliers_def', 'cari-yonetimi'],
    suppliers_def: ['suppliers_def', 'suppliers'],
    'cari-yonetimi': ['cari-yonetimi', 'suppliers', 'customers'],
    customers: ['customers', 'cari-yonetimi'],
    // Rapor / sistem
    reports: ['reports', 'reports.advanced'],
    'reports.advanced': ['reports.advanced', 'reports'],
    'users.roles': ['users.roles', 'users', 'roles', 'roleauth', 'usermanagement', 'role.manage'],
    users: ['users', 'users.roles', 'usermanagement'],
    roleauth: ['roleauth', 'users.roles', 'roles', 'role.manage'],
    usermanagement: ['usermanagement', 'users.roles', 'users'],
    'settings.system': ['settings.system', 'settings', 'system', 'settings.read', 'settings.update', 'generalsettings'],
    generalsettings: ['generalsettings', 'settings.system', 'settings.read'],
    // Menü görünürlüğü ekran READ (PDKS menu.view). İşlem kodları ekranı açmaz.
    hr: ['hr', 'pdks'],
    attendance: ['attendance', 'hr'],
    payroll: ['payroll', 'hr'],
    performance: ['performance', 'hr'],
    'employee.read': ['employee.read', 'employee.list'],
    'employee.list': ['employee.list', 'employee.read'],
    'employee.create': ['employee.create'],
    'employee.update': ['employee.update'],
    'employee.delete': ['employee.delete'],
    'leave.read': ['leave.read'],
    'leave.approve': ['leave.approve'],
    'payroll.read': ['payroll.read'],
    'payroll.update': ['payroll.update'],
    'role.manage': ['role.manage', 'users.roles', 'roleauth'],
    logaudit: ['logaudit', 'audit.read'],
    'audit.read': ['audit.read', 'logaudit'],
    customreports: ['customreports', 'reports.advanced', 'report.read'],
    products: ['products', 'material-classes', 'unit-sets', 'variants'],
    'material-classes': ['material-classes', 'products'],
    dashboard: ['dashboard', 'management'],
  };

  const extras = map[id] || [id];
  return Array.from(new Set([id, ...extras]));
}

/**
 * Üst modül alt granüler yetkiyi kapsamaz.
 * Memnuniyet anketi (`beauty.surveys`) güzellik kasasından ayrıdır;
 * `beauty` okuma yetkisi anket yönetimini açmaz.
 * Güzellik menü satırları (`beauty.calendar` vb.) eski rollerde `beauty` ile açılır;
 * rolde tek tek menü satırı varsa üst kasa o satırı açmaz.
 */
const RBAC_PARENT_EXCEPTIONS = new Set(['beauty.surveys']);

/** Üst modülün alt granüler yetkiyi kapsayıp kapsamadığı (pos → pos.discount). */
export function isRbacParentModule(parent: string, child: string): boolean {
  const p = String(parent || '').trim();
  const c = String(child || '').trim();
  if (!p || !c || p === c) return false;
  if (RBAC_PARENT_EXCEPTIONS.has(c)) return false;
  if (c === 'beauty.surveys' || c.startsWith('beauty.surveys.')) return false;
  return c.startsWith(`${p}.`);
}

/** Granüler istek üst modül yetkisiyle de karşılanır mı (pos.discount → pos). Anket hariç. */
export function rbacGranularInheritsParent(moduleId: string): boolean {
  const id = String(moduleId || '').trim();
  if (!id.includes('.')) return false;
  if (RBAC_PARENT_EXCEPTIONS.has(id) || id === 'beauty.surveys' || id.startsWith('beauty.surveys.')) {
    return false;
  }
  // PDKS işlem kodları üst "employee" / "leave" modülünden gelmez.
  if (
    id.startsWith('employee.') ||
    id.startsWith('leave.') ||
    id.startsWith('payroll.') ||
    id.startsWith('report.') ||
    id.startsWith('settings.') ||
    id.startsWith('role.') ||
    id.startsWith('audit.') ||
    id.startsWith('department.') ||
    id.startsWith('shift.')
  ) {
    return false;
  }
  return true;
}

/** POS özel aksiyonları — EXECUTE’a ezilmeden ayrı modül olarak tutulur. */
export const RBAC_POS_GRANULAR_ACTIONS = new Set([
  'discount',
  'refund',
  'cancel_sale',
  'change_price',
  'open_drawer',
  'void',
]);
