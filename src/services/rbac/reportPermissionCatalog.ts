/**
 * Rapor menü satırları — rol ağacında tek tek kapatılabilir.
 * Kayıt yoksa rapor açıktır. Kapatmak için `report.<anahtar>` boş işlemle saklanır.
 */

export const REPORT_PERMISSION_PREFIX = 'report.';

export type ReportPermissionItem = {
  tabKey: string;
  permissionId: string;
  labelKey: string;
};

export type ReportPermissionGroup = {
  id: string;
  labelKey: string;
  items: ReportPermissionItem[];
};

function item(tabKey: string, labelKey: string): ReportPermissionItem {
  const key = String(tabKey || '').trim();
  return {
    tabKey: key,
    permissionId: `${REPORT_PERMISSION_PREFIX}${key}`,
    labelKey,
  };
}

export const REPORT_PERMISSION_GROUPS: readonly ReportPermissionGroup[] = [
  {
    id: 'report-group-beauty',
    labelKey: 'bBeautyReportsMenu',
    items: [
      item('beauty-service-report', 'beautyServiceBreakdownReport'),
      item('beauty-appointment-report', 'beautyAppointmentReport'),
      item('beauty-appointment-detail-report', 'bCrcAppointmentDetailTitle'),
      item('beauty-cancelled-report', 'beautyCancelledOnlyReport'),
      item('beauty-appointment-product-report', 'beautyAppointmentProductSalesReport'),
      item('beauty-commission-report', 'bShellNavCommissionReport'),
      item('beauty-deposit-prepayment-report', 'bDepositPrePaymentReport'),
      item('beauty-staff-treatment-report', 'beautyStaffTreatmentReport'),
      item('beauty-inactive-customers-report', 'bInactiveCustomersReport'),
      item('beauty-overdue-uncalled-report', 'bOverdueUncalledReportMenu'),
      item('beauty-survey-report', 'bShellNavSurveyReport'),
      item('beauty-survey-trend-report', 'bSurveyTrendReportMenu'),
      item('beauty-survey-staff-report', 'bSurveyStaffReportMenu'),
      item('beauty-survey-service-report', 'bSurveyServiceReportMenu'),
      item('beauty-survey-nps-report', 'bSurveyNpsReportMenu'),
      item('beauty-survey-comments-report', 'bSurveyCommentsReportMenu'),
    ],
  },
  {
    id: 'report-group-clinic',
    labelKey: 'bCrcTitle',
    items: [
      item('clinic.institution', 'bCrcInstitution'),
      item('clinic.income', 'bCrcIncome'),
      item('clinic.receivable', 'bCrcReceivable'),
      item('clinic.service', 'bCrcService'),
      item('clinic.categoryBreakdown', 'bCrcCategoryBreakdown'),
      item('clinic.customer', 'bCrcCustomer'),
      item('clinic.appointment', 'bCrcAppointment'),
      item('clinic.appointmentDetail', 'bCrcAppointmentDetail'),
      item('clinic.inactiveCustomers', 'bCrcInactiveCustomers'),
      item('clinic.staff', 'bCrcStaff'),
      item('clinic.audit', 'bCrcAudit'),
    ],
  },
  {
    id: 'report-group-general',
    labelKey: 'genelYapayZeka',
    items: [
      item('chat-ai', 'aiAsistan'),
      item('daily', 'gunlukRapor'),
      item('monthly-days-summary', 'aylikGunOzeti'),
      item('yearly-months-summary', 'yillikAyOzeti'),
      item('z-report', 'zRaporu'),
      item('comparison', 'donemKarsilastirma'),
    ],
  },
  {
    id: 'report-group-sales',
    labelKey: 'satisAnalizleri',
    items: [
      item('top-products', 'enCokSatanlar'),
      item('category-analysis', 'kategoriAnalizi'),
      item('hourly-analysis', 'saatlikAnaliz'),
      item('cashiers', 'kasiyerPerformansi'),
      item('sales-trend', 'satisTrendAnalizi'),
      item('sales-target', 'hedefVsGerceklesen'),
      item('sales-returns', 'erpSalesReturnsTitle'),
      item('product-gross-profit', 'erpProductProfitTitle'),
      item('detailed-sales', 'detayliSatisRaporu'),
    ],
  },
  {
    id: 'report-group-financial',
    labelKey: 'finansalRaporlar',
    items: [
      item('profit-loss', 'karZararRaporu'),
      item('cash-flow', 'nakitAkisRaporu'),
      item('debt-aging', 'borcAlacakYaslandirma'),
      item('cari-debtors', 'cariDebtorsReportTitle'),
      item('cari-creditors', 'cariCreditorsReportTitle'),
      item('party-customer-sales', 'partyPeriodSalesCustomerTitle'),
      item('party-supplier-purchases', 'partyPeriodSalesSupplierTitle'),
      item('product-sales-by-period', 'productPeriodSalesTitle'),
      item('cari-extract', 'erpCariExtractTitle'),
      item('collection-due', 'erpCollectionDueTitle'),
      item('cash-ledger', 'rprCashLedgerTitle'),
      item('invoice-items-detail', 'rprInvoiceItemsDetailTitle'),
    ],
  },
  {
    id: 'report-group-purchase',
    labelKey: 'erpPurchaseReportsGroup',
    items: [
      item('purchase-summary', 'erpPurchaseSummaryTitle'),
      item('supplier-purchase-returns', 'erpSupplierPurchaseReturnsTitle'),
    ],
  },
  {
    id: 'report-group-inventory',
    labelKey: 'stokRaporlari',
    items: [
      item('stock-status', 'stockStatus'),
      item('critical-stock', 'erpCriticalStockTitle'),
      item('warehouse-stock', 'erpWarehouseStockTitle'),
      item('stock-aging', 'stokYaslandirma'),
      item('stock-turnover', 'stokDonusHizi'),
      item('materials', 'malHareketRaporu'),
      item('purchase-promotion-report', 'purchasePromotionReport'),
      item('expiring-products', 'sktYaklasanlar'),
    ],
  },
  {
    id: 'report-group-payment',
    labelKey: 'odemeVeIslemler',
    items: [
      item('discount-report', 'indirimRaporu'),
      item('cash-status', 'kasaDurumu'),
    ],
  },
  {
    id: 'report-group-restaurant',
    labelKey: 'restaurantSpecial',
    items: [
      item('product-reports', 'resProductQtyReportTitle'),
      item('category-reports', 'kategoriRaporlari'),
    ],
  },
];

export const REPORT_PERMISSION_ITEMS: readonly ReportPermissionItem[] =
  REPORT_PERMISSION_GROUPS.flatMap((group) => group.items);

export const REPORT_PERMISSION_IDS: readonly string[] = REPORT_PERMISSION_ITEMS.map(
  (entry) => entry.permissionId,
);

const REPORT_PERMISSION_ID_SET = new Set(REPORT_PERMISSION_IDS);
const REPORT_TAB_KEY_SET = new Set(REPORT_PERMISSION_ITEMS.map((entry) => entry.tabKey));

export function isReportPermission(moduleId: string): boolean {
  const id = String(moduleId || '').trim();
  return id.startsWith(REPORT_PERMISSION_PREFIX) && REPORT_PERMISSION_ID_SET.has(id);
}

export function reportPermissionIdForTab(tabKey: string): string | null {
  const key = String(tabKey || '').trim();
  if (!key) return null;
  if (REPORT_TAB_KEY_SET.has(key)) return `${REPORT_PERMISSION_PREFIX}${key}`;
  if (key.startsWith(REPORT_PERMISSION_PREFIX) && REPORT_PERMISSION_ID_SET.has(key)) return key;
  return null;
}

export function clinicReportPermissionTabKey(reportId: string): string {
  return `clinic.${String(reportId || '').trim()}`;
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

function permissionActions(entry: unknown): string[] {
  if (typeof entry === 'string') return ['READ', 'EXECUTE'];
  if (entry && typeof entry === 'object' && 'actions' in entry) {
    return [...((entry as PermissionLike).actions || [])].map((action) => String(action));
  }
  return [];
}

function permissionGrantsRead(entry: unknown): boolean {
  const actions = permissionActions(entry);
  return actions.includes('READ') || actions.includes('*') || actions.includes('EXECUTE');
}

/**
 * Rapor görünür mü?
 * Satır yoksa açık. READ varsa açık. Satır duruyor ve READ yoksa kapalı.
 */
export function reportAccessGranted(
  roles: ReadonlyArray<{ permissions?: readonly unknown[] | null }> | null | undefined,
  moduleOrTab: string,
): boolean {
  const permissionId = reportPermissionIdForTab(moduleOrTab) || String(moduleOrTab || '').trim();
  if (!permissionId.startsWith(REPORT_PERMISSION_PREFIX)) return true;

  let granted = false;
  let denied = false;
  for (const role of roles || []) {
    for (const entry of role.permissions || []) {
      if (permissionModule(entry) !== permissionId) continue;
      if (permissionGrantsRead(entry)) granted = true;
      else denied = true;
    }
  }
  if (granted) return true;
  if (denied) return false;
  return true;
}

export function canViewReportTab(
  hasPermission: (module: string, action?: string) => boolean,
  tabKey: string,
): boolean {
  const permissionId = reportPermissionIdForTab(tabKey);
  if (!permissionId) return true;
  return hasPermission(permissionId, 'READ');
}

export function firstPermittedReportTabKey(
  hasPermission: (module: string, action?: string) => boolean,
  preferred: readonly string[],
): string | null {
  for (const key of preferred) {
    if (key && canViewReportTab(hasPermission, key)) return key;
  }
  for (const entry of REPORT_PERMISSION_ITEMS) {
    if (entry.tabKey.startsWith('clinic.')) continue;
    if (canViewReportTab(hasPermission, entry.tabKey)) return entry.tabKey;
  }
  return null;
}
