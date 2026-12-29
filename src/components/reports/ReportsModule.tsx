import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { BarChart3, TrendingUp, Banknote, ShoppingCart, Calendar, Download, FileText, Clock, User, Package, TrendingDown, Award, PieChart as PieChartIcon, CreditCard, AlertCircle, Percent, AlertTriangle, ClipboardList, MessageSquare, LineChart as LineChartLucide, Users, Scissors, ThumbsUp, PhoneMissed, X, Trash2, UserX, CalendarClock } from 'lucide-react';
import type { Sale, Product } from '../../App';
import { MaterialMovementReport } from './MaterialMovementReport';
import { ProfitLossReport } from './ProfitLossReport';
import { PeriodSummaryReport } from './PeriodSummaryReport';
import {
  omitRepeatedPeriodSummaryUnderFinance,
  omitUnlistedFinancialReports,
  UNLISTED_FINANCIAL_REPORT_KEYS,
} from '../../utils/reportMenuPeriodSummary';
import { ReportChatAI } from './ReportChatAI';
import { DayEndZStatementPanel } from './DayEndZStatementPanel';
import './DayEndZReportLayout.css';
import { SalesTrendReport } from './SalesTrendReport';
import { SalesTargetReport } from './SalesTargetReport';
import { formatNumber } from '../../utils/formatNumber';
import {
  dailySalesDetailNetAmount,
  displayedDailySalesDetailNet,
  sumDisplayedDailySalesDetailNet,
} from '../../utils/dailySalesDetailNet';
import {
  buildDailySalesDetailExpenseRows,
  dailySalesDetailBeforeDiscountContribution,
  dailySalesDetailDiscountContribution,
} from '../../utils/dailySalesDetailCashBalance';
import { resolveExpenseCategoryLabel } from '../../utils/expenseCategoryLabel';
import { reportDisplayNet } from '../../utils/periodSummaryNet';
import {
  appointmentIdFromAvansNotes,
  isForfeitedUnrefundedDeposit,
} from '../../utils/forfeitedReservationCash';
import { dailyReservationFicheLabel } from '../../utils/reservationSaleFiche';
import {
  assembleDailySalesDetailRows,
  beautyCancelledSaleGross,
  beautyPeriodFicheToCanceledSale,
  beautyPeriodFicheToSale,
  isCancelledBeautyPaymentStatus,
  mergeUnmirroredPeriodFiches,
  passesDailySalesDetailList,
} from '../../utils/dailySalesDetailRows';
import { ficheIsCancelTarget } from '../../utils/dailySalesDetailFicheSet';
import { reportFicheShowsCancel } from '../../utils/beautyAppointmentCancel';
import {
  dailyNetSaleRevenue,
  dailyRevenueDiscount,
} from '../../utils/dailyReportKpis';
import {
  DAILY_REPORT_RETURN_COUNT_LABEL_KEY,
  DAILY_REPORT_REVENUE_QTY_LABEL_KEY,
  DAILY_REPORT_SCREEN_CARD_LABEL_KEY,
  dailyReportReturnCardSummary,
  dailyReportReturnCountHint,
  dailyReportRevenueQuantityHint,
  sumDailyReportLineQuantity,
  visibleDailyReportScreenCardKeys,
  type DailyReportScreenCardKey,
} from '../../utils/dailyReportScreenCards';
import { DailyReportKpiGrid, type DailyReportKpiCardModel } from './DailyReportKpiGrid';
import { EXPENSE_NOTES_EMPTY, resolveDailyExpenseRowClick, type DailyExpenseDetailModel } from '../../utils/dailyExpenseRowClick';
import { formatCashRegisterLabel, formatStoredExpenseFiche } from '../../utils/expenseFicheNo';
import { dailySalesDetailKindLabel, isDailySalesDetailReturn } from '../../utils/dailySalesDetailKind';
import { dailyAvansPaymentLabel } from '../../utils/dailySalesDetailPaymentLabel';
import {
  dailySalesDetailInvoiceDateLabel,
  dailySalesDetailInvoiceDateRaw,
} from '../../utils/dailySalesDetailInvoiceDate';
import { getCurrencyDecimalPlaces, getFirmLedgerCurrency, formatLedgerAmount } from '../../utils/currency';
import { baseEquivalentFromStoredLine, reportAmountInBase, summarizeReportFx } from '../../utils/cashFxPosting';
import { getAppDefaultCurrency } from '../../services/postgres';
import { useProductStore, useCustomerStore } from '../../store';
import { expiryReportsAPI, type ExpiringPurchaseItem } from '../../services/api/expiryReports';
import { productAPI } from '../../services/api/products';
import {
  productCardReportFields,
  specialCodeColumnHeader,
  productCardGroupHeader,
  DEFAULT_SPECIAL_CODE_COLUMN_VISIBILITY_SNAKE,
} from '../../utils/productCardReportFields';
import { useClinicMenuPalette } from '../beauty/clinicMenuPalette';
import { useFirmaDonem } from '../../contexts/FirmaDonemContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { moduleTranslations, translate as translateModule, type Language as ModuleLanguage } from '../../locales/module-translations';
import {
  BarChart, Bar, LineChart, Line, PieChart as RePieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from 'recharts';
import { RestaurantService } from '../../services/restaurant';
import { beautyService } from '../../services/beautyService';
import {
  netBeautyProductSaleRows,
  summarizeBeautyProductSales,
  type BeautyProductReturnLine,
} from '../../utils/beautyProductSalesNet';
import { expenseAPI } from '../../services/api/expenses';
import { fetchKasaIslemleri, fetchKasalar, deleteKasaIslemi, type Kasa, type KasaIslemi } from '../../services/api/kasa';
import { userAPI } from '../../services/api/users';
import { ReportColumnTable, type ReportColumnTableCol } from './shared/ReportDataGrid';
import { DevExDataGrid } from '../shared/DevExDataGrid';
import { ReportKpiStrip } from './shared/ReportKpiStrip';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../shared/PercentBodyModal';
import {
  CashRegisterDrawerGrid,
  CashStatusFigures,
  type CashStatusFigureLabels,
  type CashStatusMovementLabels,
} from './CashStatusFigures';
import {
  displayUserCashierName,
  isPlaceholderCashierName,
  isPlaceholderDeviceName,
  resolveCashierDisplayName,
  resolveWriteCashierName,
} from '../../utils/loginCashierName';
import { mergeExpensesWithCashOuts, mergeExpensesWithCashIns, reportCashInCategory, expenseEnteredBy } from '../../utils/reportUnifiedExpenses';
import { productCardUnitCost } from '../../utils/productCardUnitCost';
import type { BeautyAppointment, BeautySale, BeautyService, BeautyStaffTreatmentReport } from '../../types/beauty';
import {
  beautyReportCategoryLabel,
  beautyServiceMainKey,
  beautyServiceSubKey,
  type BeautyCategoryNameSource,
} from '../beauty/beautyServiceCategoryUtils';
import { useBeautyCategoryCatalog } from '../beauty/useBeautyCategoryCatalog';
import { localCalendarDateKey, localTodayDateKey, formatIsoDateTr, istanbulTodayDateKey } from '../../utils/localCalendarDate';
import { formatDateTimeShort, formatPrintDateRange, formatPrintTime, formatReportDateCell, formatShortDate } from '../../utils/dateLocale';
import {
  formatSaleWallClockDateTime,
  formatSaleWallClockTime,
  isBusinessDayClockAnchor,
  saleWallClockHourLocal,
  saleWallClockRaw,
  saleWallClockTimestamp,
} from '../../utils/saleWallClock';
import {
  buildCashStatusRange,
  cashStatusBalanceHintKey,
  emptyCashStatusDate,
  resolveCashStatusQuery,
  type CashStatusDateValue,
  type ReportDatePreset,
  type ReportDateRangeValue,
} from '../../utils/reportDatePresets';
import { ReportDateRangePresets, ReportYmdDatePicker } from '../shared/ReportDateRangePresets';
import { buildErpServiceBreakdownGroups, type ErpServiceBreakdownLine } from '../../utils/serviceBreakdownReport';
  import {
  addAnalysisSplitAmount,
  allocateSaleKindAmounts,
  classifyAnalysisSaleLine,
  resolveAnalysisSaleCategory,
  type AnalysisCategoryLookupRow,
  type AnalysisSaleLineKind,
  type SaleKindBucket,
} from '../../utils/analysisSaleLine';
import { summarizeRankNet } from '../../utils/analysisRankNet';
import {
  analysisRankPresetRange,
  analysisRankQueryWindow,
  filterSalesForAnalysisRange,
} from '../../utils/analysisRankDateRange';
import { AnalysisRankDateFilter, type AnalysisRankFilterLabels } from './AnalysisRankDateFilter';

/** Kategori Analizi ve En Çok Satanlar — aynı ekranda görünen aralık etiketleri. */
function analysisRankFilterLabels(tm: (key: string) => string): AnalysisRankFilterLabels {
  return {
    from: tm('dateFrom') || 'Başlangıç',
    to: tm('dateTo') || 'Bitiş',
    today: tm('bCallBoardToday') || 'Bugün',
    week: tm('bCallBoardWeek') || 'Bu hafta',
    month: tm('bCallBoardMonth') || 'Bu ay',
    lastMonth: tm('reportDatePresetLastMonth') || 'Geçen ay',
  };
}
import {
  summarizePurchasePromotionReport,
  type PurchasePromotionReportLine,
} from '../../utils/purchasePromotionReport';
import { accumulateComparisonProducts } from '../../utils/periodComparisonProducts';
import {
  applyExtraCashCollections,
  buildPosZReportForRange,
  clipReservationToDayEndRange,
  composeDayEndZStatementForRange,
  isCanceledSale,
  isReturnSale,
  resolveDayEndZDateRange,
  restOrderToDayEndSale,
} from '../../utils/posZReport';
import { detailedSalesLineMoney } from '../../utils/detailedSalesLineSign';
import {
  beautySaleReceiptByAppointmentId,
  resolveBeautyAppointmentReceiptNumber,
} from '../../utils/beautyAppointmentReceipt';
import { normalizePaymentMethodBucket, paymentMethodBucketTranslationKey, PAYMENT_FORM_CODE_META, type PaymentFormCode } from '../../utils/paymentMethodUtils';
import { extraCustomerCollectionsNotOnSales, extraReservationCustomerCollections, saleCollectedSplit, dailyPaymentKind, beautySalePocketCollected } from '../../utils/saleCollectedAmounts';
import { saleCollected as saleActualCollected } from '../../utils/computeActualCollected';
import { filterForRevenue, filterForCash, filterForDeposit, isCompletedAppointmentStatus, isDepositSale } from '../../utils/reportDepositFilter';
import {
  allocateBeautyVisitDeposits,
  appointmentDepositRef,
  foldSaleItemsWithDeposits,
  type FicheDepositRef,
} from '../../utils/beautyDepositAllocation';
import { beautyServiceReportLineMoney } from '../../utils/beautyServiceReportLineTotal';
import {
  absorbReservationFromRemainings,
  detachReservationFromOpenAccount,
  reservationCashByCashier,
  reservationOutsideSaleSplit,
  reservationRegisterTopUp,
} from '../../utils/reservationVeresiyeOffset';
import { renderCustomerCell, customerNameText } from '../../utils/customerDisplay';
import {
  buildPaymentTypeDistribution,
  buildPaymentTypeMovements,
  type PaymentTypeMovement,
} from '../../utils/paymentTypeDistribution';
import {
  cashRefundsFromSales,
  cashRegisterDrawerLines,
  cashRegisterExpenseGaps,
  cashRegisterStatusFromLedger,
  cashStatusMovementNet,
  cashStatusMovementRows,
  cashStatusPeriodRegisterLines,
  cashStatusThreeBoxes,
  cashStatusWithVouchers,
  foldReservationIntoCashStatus,
  type CashStatusPaymentLine,
} from '../../utils/cashStatusTotals';
import { BeautyServiceReportCrmModal } from './BeautyServiceReportCrmModal';
import {
  CariAgingReport,
  CashBankMovementReport,
  PurchaseSummaryReport,
  SupplierPurchaseReturnsReport,
  CollectionDueReport,
  SalesReturnsReport,
  ProductGrossProfitReport,
  CariExtractReport,
  CriticalStockReport,
  WarehouseStockReport,
} from './ErpCoreReports';
import { CariDebtorsReport, CariCreditorsReport } from './CariDebtorCreditorReport';
import {
  PartyPeriodSalesCustomerReport,
  PartyPeriodSalesSupplierReport,
} from './PartySalesPeriodReport';
import { ProductSalesByPeriodReport } from './ProductSalesByPeriodReport';
import { CashLedgerReport } from './CashLedgerReport';
import { ContactAccountLegacyReport } from './ContactAccountLegacyReport';
import { InvoiceItemsDetailReport } from './InvoiceItemsDetailReport';
import {
  clampReportBusinessType,
  resolveEnabledReportBusinessTypes,
  type ReportBusinessType,
} from './reportBusinessLineOptions';

import { useBeautyStore } from '../beauty/store/useBeautyStore';
import { CommissionReport } from '../beauty/components/CommissionReport';
import { DepositPrePaymentReport } from '../beauty/components/DepositPrePaymentReport';
import { SurveyResultsReport } from '../beauty/components/SurveyResultsReport';
import {
  SurveyTrendReport,
  SurveyStaffReport,
  SurveyServiceReport,
  SurveyNpsReport,
  SurveyCommentsReport,
} from '../beauty/components/SurveyExtraReports';
import { OverdueUncalledFollowUpReport } from '../beauty/components/OverdueUncalledFollowUpReport';
import { InactiveCustomersReport } from '../beauty/components/InactiveCustomersReport';
import { AppointmentDetailReport } from '../beauty/components/AppointmentDetailReport';
import { AppointmentReport } from '../beauty/components/AppointmentReport';
import {
  getRuntimeReportMenuParams,
  isReportMenuParamEnabled,
  isReportTabHiddenByParams,
  loadReportMenuParams,
  reportNetAfterOptionalExpense,
  subscribeReportMenuParams,
  type ReportMenuParams,
} from '../../services/reportMenuParamsService';
import {
  canAccessBeautySurveyScreens,
  isBeautySurveyReportTab,
  isBeautySurveyReportVisible,
} from '../../utils/beautySurveyReportVisibility';
import {
  canViewReportTab,
  firstPermittedReportTabKey,
  reportPermissionIdForTab,
} from '../../services/rbac/reportPermissionCatalog';
import { reservationPendingForRange } from '../../utils/reportReservationPending';
import { recordedCustomerName } from '../../utils/recordedCustomerName';
import {
  cancelledUnclosedReservationBox,
  dailyReservationAvansList,
  dailyReservationAvansNet,
  isClosedReservationAvansHidden,
} from '../../utils/cancelledReservationBox';
import { Layout, Menu, ConfigProvider, theme, Input, Button, Dropdown, Modal, Spin, Select } from 'antd';
import { toast } from 'sonner';
import { usePermission } from '../../shared/hooks/usePermission';
import { useResponsive } from '../../hooks/useResponsive';
import { buildReceipt80mmPrintHtml } from '../../utils/receipt80mmPrintHtml';
import { RECEIPT_80MM_DOCUMENT_CSS } from '../../utils/receipt80mmDocumentCss';
import { buildDayEndZReportPrintHtml } from '../../utils/dayEndZReportPrint';
import { loadCenteredFirmHeader } from '../../utils/printFirmHeader';
import {
  printReportHtml,
  shouldPreviewReportPrint,
} from '../../utils/reportHtmlPrint';
import { getReceiptSettings } from '../../services/receiptSettingsService';
import { retailexAntdThemeWithPrimary } from '../../theme/retailexAntdTheme';
import { ReportHtmlPrintPreviewModal } from './ReportHtmlPrintPreviewModal';
import { ReportFiltersProvider } from '../../contexts/ReportFiltersContext';
import type { ColumnsType } from 'antd/es/table';
import {
  RobotOutlined,
  CalendarOutlined,
  PrinterOutlined,
  SwapOutlined,
  LineChartOutlined,
  PieChartOutlined,
  ClockCircleOutlined,
  TeamOutlined,
  RiseOutlined,
  ThunderboltOutlined,
  AccountBookOutlined,
  TransactionOutlined,
  HistoryOutlined,
  AuditOutlined,
  DatabaseOutlined,
  HourglassOutlined,
  RetweetOutlined,
  ApartmentOutlined,
  DeploymentUnitOutlined,
  ExclamationCircleOutlined,
  TagsOutlined,
  BankOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  MenuOutlined,
  FilterOutlined,
  MailOutlined,
  FilePdfOutlined,
  FileExcelOutlined,
  CaretDownOutlined,
  ReloadOutlined,
} from '@ant-design/icons';

/** Hizmet katalogundan ana / alt kategori görünen adları. */
function resolveBeautyServiceCategoryLabels(
  serviceId: unknown,
  byId: Map<string, BeautyService>,
  masters?: ReadonlyArray<BeautyCategoryNameSource> | null,
): { categoryName: string; subCategoryName: string } {
  const svc = byId.get(String(serviceId ?? '').trim());
  if (!svc) return { categoryName: '—', subCategoryName: '—' };
  const main = beautyServiceMainKey(svc);
  const sub = beautyServiceSubKey(svc);
  const hasParent = String(svc.parent_category ?? '').trim().length > 0;
  return {
    categoryName: beautyReportCategoryLabel(main, masters),
    subCategoryName: hasParent ? beautyReportCategoryLabel(sub, masters) : '—',
  };
}

/** Hizmet Bazlı Rapor — düz grid satırı (Malzemeler / DevEx). */
type ServiceBreakdownFlatRow = {
  id: string;
  serviceName: string;
  categoryName: string;
  subCategoryName: string;
  date: string;
  time: string;
  customerName: string;
  staffName: string;
  deviceName: string;
  receiptNumber: string;
  amount: number;
  // Rezervasyon payı — bilgi kolonu. Ciroya eklenmez.
  depositAmount: number;
  // Toplam tutar = hizmet tutarı. Peşinat eklenmez.
  lineTotal: number;
  appointment?: BeautyAppointment;
};

/** İptal randevu satırı — DevEx flat grid */
type BeautyCancelledAppointmentRow = {
  id: string;
  serviceName: string;
  categoryName: string;
  subCategoryName: string;
  date: string;
  time: string;
  customerName: string;
  staffName: string;
  deviceName: string;
  amount: number;
  appointment: BeautyAppointment;
};

/** İptal/iade ödeme satırı — DevEx flat grid */
type BeautyCancelledPaymentRow = {
  id: string;
  date: string;
  customerName: string;
  paymentMethod: string;
  amount: number;
};

const { Sider, Content } = Layout;

/** Mobil çekmece: yönetim içerik alanı z-[10], üst çubuk z-[100] — menü bunların üstünde */
const REPORTS_MOBILE_BACKDROP_Z = 105;
const REPORTS_MOBILE_DRAWER_Z = 110;
const REPORTS_SELECT_POPUP_Z = 200;

/** Kapalı siparişte `total_amount` bazen güncellenmemiş kalabiliyor; grafik/istatistik için kalemlerden yedek toplam. */
function sumRestOrderItemsSubtotal(o: { items?: unknown }): number {
  const items = o.items;
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum: number, it: any) => {
    if (it?.is_void === true) return sum;
    return sum + Number(it?.subtotal ?? 0);
  }, 0);
}

function restOrderNetAmount(o: { total_amount?: unknown; discount_amount?: unknown; items?: unknown }): number {
  const disc = Number(o.discount_amount ?? 0);
  const header = Number(o.total_amount ?? 0) - disc;
  if (Number.isFinite(header) && header > 0) return header;
  const fromItems = sumRestOrderItemsSubtotal(o) - disc;
  if (Number.isFinite(fromItems) && fromItems > 0) return fromItems;
  return Number.isFinite(header) ? header : 0;
}

/** Adisyon: indirim öncesi tutar (kalem toplamı veya net + indirim). */
function restOrderBeforeDiscount(o: { total_amount?: unknown; discount_amount?: unknown; items?: unknown }): number {
  const itemsSum = sumRestOrderItemsSubtotal(o);
  if (itemsSum > 0) return itemsSum;
  const net = restOrderNetAmount(o);
  const disc = Number((o as any).discount_amount ?? (o as any).discountAmount ?? 0) || 0;
  return net + disc;
}

/** ERP fişi: indirim öncesi — `subtotal` doluysa o, değilse net + indirim. */
function erpSaleBeforeDiscount(s: Sale): number {
  const sub = Number(s.subtotal) || 0;
  if (sub > 0) return sub;
  return (Number(s.total) || 0) + (Number(s.discount) || 0);
}

/** Günlük/Z raporu — adisyon ödeme tipi (ERP `cash` ile hizalı) */
function isRestaurantPaymentCashLike(m: string): boolean {
  return /NAK[İI]T|CASH|^cash$/i.test(String(m || ''));
}
function isRestaurantPaymentCardLike(m: string): boolean {
  return /kredi\s*kart|credit\s*card|\bkart\b|\bcard\b|gateway|\bpos\b/i.test(String(m || ''));
}
function isRestaurantPaymentCreditLike(m: string): boolean {
  const s = String(m || '').trim();
  if (!s || isRestaurantPaymentCardLike(s)) return false;
  return /veresiye|açık\s*cari|acik\s*cari|açık\s*hesap|acik\s*hesap|open[\s_-]*account|^credit$|^cari$/i.test(s);
}
function restaurantPaymentBucket(pm: string): 'cash' | 'card' | 'credit' | 'other' {
  if (isRestaurantPaymentCreditLike(pm)) return 'credit';
  if (isRestaurantPaymentCardLike(pm)) return 'card';
  if (isRestaurantPaymentCashLike(pm)) return 'cash';
  return 'other';
}
function dailyRowShowsCreditSplit(row: { paymentMethod?: string; remaining?: number }): boolean {
  if (Number(row.remaining) > 0.009) return true;
  return normalizePaymentMethodBucket(row.paymentMethod) === 'credit';
}

/** Net tutar alt satırı: kısa T:/K: + hover’da tam etiket */
function dailyCreditSplitDisplay(
  collected: number,
  remaining: number,
  currency: string,
  labelCollected: string,
  labelRemaining: string,
): { short: string; title: string } {
  const cur = String(currency || 'IQD').trim() || 'IQD';
  const cAmt = formatNumber(Number(collected) || 0, 2, false);
  const rAmt = formatNumber(Number(remaining) || 0, 2, false);
  return {
    short: `T: ${cAmt} ${cur} · K: ${rAmt} ${cur}`,
    title: `${labelCollected}: ${cAmt} ${cur} · ${labelRemaining}: ${rAmt} ${cur}`,
  };
}

/** Rapor yazdırma / Z başlığı: her dilde `01.11.2026` veya `01.11.2026 - 03.11.2026`. */
function formatReportsDateRangeTr(fromKey: string, toKey: string): string {
  return formatPrintDateRange(fromKey, toKey);
}

function reportHtmlTitleDateSegment(fromKey: string, toKey: string): string {
  return fromKey === toKey ? fromKey : `${fromKey}_${toKey}`;
}

function restOrderPaymentMethod(o: any): string {
  const raw = o?.payment_method ?? o?.paymentMethod;
  if (raw == null || String(raw).trim() === '') return 'NAKİT';
  return String(raw);
}

/** Kapalı adisyon satırı → 80mm fiş HTML’i için `Sale` (ERP fişi yokken). */
function restOrderToSaleForReceipt(o: any): Sale {
  const items = (Array.isArray(o?.items) ? o.items : [])
    .filter((it: any) => it?.is_void !== true)
    .map((it: any) => ({
      productId: String(it.product_id ?? it.productId ?? ''),
      productName: String(it.product_name ?? it.productName ?? 'Ürün'),
      quantity: Number(it.quantity) || 0,
      price: Number(it.unit_price ?? it.unitPrice ?? it.price) || 0,
      discount: Number(it.discount_pct ?? it.discount ?? 0) || 0,
      total: Number(it.subtotal ?? it.total) || 0,
    }));
  const pm = restOrderPaymentMethod(o);
  const paymentMethod = restaurantPaymentBucket(pm);
  const id = String(o.id || '');
  return {
    id,
    receiptNumber: String(o.order_no || o.orderNo || `ADİSYON-${id.slice(0, 8)}`),
    date: String(o.closed_at ?? o.closedAt ?? o.opened_at ?? new Date().toISOString()),
    customerName: o.customer_name || o.customerName,
    items,
    subtotal: restOrderBeforeDiscount(o),
    discount: Number(o.discount_amount ?? o.discountAmount ?? 0) || 0,
    total: restOrderNetAmount(o),
    paymentMethod,
    cashier: isPlaceholderCashierName(o.waiter) ? '—' : String(o.waiter || '').trim() || '—',
    status: 'completed',
  } as Sale;
}

function isSaleRowUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || '').trim());
}

function isRemovedSaleStatus(status: unknown): boolean {
  const st = String(status ?? '').toLowerCase();
  return st === 'cancelled' || st === 'canceled' || st === 'refunded';
}

function extractCancelReason(notes: unknown): string {
  const text = String(notes ?? '').trim();
  if (!text) return '';
  const tagged = text.match(/\[CANCEL_REASON\]\s*(.+)$/im);
  if (tagged?.[1]) return tagged[1].trim();
  const labeled = text.match(/iptal nedeni\s*:\s*(.+)$/im);
  if (labeled?.[1]) return labeled[1].trim();
  return '';
}

function extractBeautyAppointmentIdFromSaleNotes(notes: unknown): string {
  const text = String(notes ?? '');
  if (!text) return '';
  const match = text.match(/rex_appt\s*[:=]\s*([0-9a-fA-F-]+)/i);
  return match?.[1]?.trim().toLowerCase() || '';
}

function resolveDailyRowDeviceName(...values: unknown[]): string {
  for (const value of values) {
    const raw = String(value ?? '').trim();
    if (!raw || isPlaceholderDeviceName(raw)) continue;
    return raw;
  }
  return '—';
}

/** `closed_at` / `opened_at` null iken `new Date(null)` epoch (1970) üretir; raporda gösterme. */
/** Stok raporu: DB’de `name` boş veya eski cache’te eksikse name2 / kod / barkod */
function productLabelForReport(p: Product, unnamedLabel: string): string {
  const parts: (string | undefined)[] = [p.name, p.name2, p.name_tr, p.name_en, p.code, p.barcode];
  for (const x of parts) {
    if (typeof x === 'string' && x.trim()) return x.trim();
  }
  return unnamedLabel;
}

function productCategoryForReport(p: Product): string {
  const c = (p.category && String(p.category).trim()) || (p.categoryCode && String(p.categoryCode).trim()) || '';
  return c || '—';
}

function formatRestReportDateTime(value: unknown): string {
  if (value == null || value === '') return '—';
  if (typeof value === 'string' && value.trim() === '') return '—';
  if (typeof value === 'string' && isBusinessDayClockAnchor(value)) {
    return formatShortDate(value) || '—';
  }
  const d = value instanceof Date ? value : new Date(value as string | number);
  const t = d.getTime();
  if (!Number.isFinite(t) || t <= 0) return '—';
  if (t < 86400000) return '—';
  return formatDateTimeShort(d);
}

function dailyRowWallClockSource(row: {
  date?: string;
  erpSale?: Sale | null;
  restOrder?: { closed_at?: string; closedAt?: string; opened_at?: string; created_at?: string } | null;
}) {
  const rest = row.restOrder;
  const restCreated =
    rest?.closed_at || rest?.closedAt || rest?.created_at || rest?.opened_at || undefined;
  return {
    date: row.date,
    created_at: row.erpSale?.created_at || restCreated || undefined,
  };
}

type AnalysisReportKind =
  | 'sales-by-month'
  | 'user-turnover'
  | 'category-monthly-revenue'
  | 'product-monthly-qty'
  | 'product-sales-range'
  | 'category-monthly-qty'
  | 'section-turnover'
  | 'region-turnover'
  | 'table-turnover'
  | 'collections-by-month';

function analysisMonthKeyFromOrder(o: { closed_at?: unknown; opened_at?: unknown }): string {
  const raw = o.closed_at ?? o.opened_at;
  if (raw == null || raw === '') return '';
  const d = raw instanceof Date ? raw : new Date(raw as string | number);
  const t = d.getTime();
  if (!Number.isFinite(t) || t <= 0 || t < 86400000) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatAnalysisMonthTr(ym: string): string {
  const parts = ym.split('-');
  const y = Number(parts[0]);
  const mo = Number(parts[1]) || 1;
  const names = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  return `${names[mo - 1] ?? ym} ${Number.isFinite(y) ? y : ''}`.trim();
}

function saleMonthKeyFromDate(date: string): string {
  const k = localCalendarDateKey(date);
  if (k.length < 7) return '';
  return k.slice(0, 7);
}

function eachRestOrderItem(order: any, fn: (item: any) => void) {
  for (const it of order?.items || []) {
    if (it?.is_void === true) continue;
    fn(it);
  }
}

/** Yerel takvim günü anahtarına gün ekler (YYYY-MM-DD). */
function calendarKeyAddDays(isoKey: string, deltaDays: number): string {
  const parts = isoKey.split('-').map((x) => parseInt(x, 10));
  const y = parts[0];
  const m = parts[1] || 1;
  const d = parts[2] || 1;
  const dt = new Date(y, m - 1, d + deltaDays);
  return localCalendarDateKey(dt);
}

type ComparisonWindows = {
  currentFrom: string;
  currentTo: string;
  previousFrom: string;
  previousTo: string;
};

/** Hafta: son 7 gün vs önceki 7 gün. Ay: aybaşı–bugün vs geçen ayın aynı gün aralığı. */
function buildComparisonWindows(period: 'week' | 'month', todayKey: string): ComparisonWindows {
  if (period === 'week') {
    const currentTo = todayKey;
    const currentFrom = calendarKeyAddDays(todayKey, -6);
    const previousTo = calendarKeyAddDays(todayKey, -7);
    const previousFrom = calendarKeyAddDays(todayKey, -13);
    return {
      currentFrom,
      currentTo,
      previousFrom,
      previousTo,
    };
  }
  const [y, m, d] = todayKey.split('-').map(Number);
  const currentFrom = `${y}-${String(m).padStart(2, '0')}-01`;
  const currentTo = todayKey;
  const prevRef = new Date(y, m - 1, 0);
  const py = prevRef.getFullYear();
  const pm = prevRef.getMonth() + 1;
  const dimPrev = prevRef.getDate();
  const dayClamped = Math.min(d, dimPrev);
  const previousFrom = `${py}-${String(pm).padStart(2, '0')}-01`;
  const previousTo = `${py}-${String(pm).padStart(2, '0')}-${String(dayClamped).padStart(2, '0')}`;
  return {
    currentFrom,
    currentTo,
    previousFrom,
    previousTo,
  };
}

type BusinessType = ReportBusinessType;

const REPORTS_BUSINESS_TYPE_STORAGE_KEY = 'retailex_reports_business_type';

function parseStoredReportsBusinessType(): BusinessType | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = localStorage.getItem(REPORTS_BUSINESS_TYPE_STORAGE_KEY);
    if (v === 'retail' || v === 'market' || v === 'restaurant' || v === 'beauty') return v;
  } catch {
    /* ignore */
  }
  return null;
}

function resolveInitialReportsBusinessType(initial: BusinessType): BusinessType {
  if (initial !== 'retail') return initial;
  return parseStoredReportsBusinessType() ?? 'retail';
}

/** Detaylı satış — DevEx satırı (fatura kalemi). */
type DetailedSaleLineRow = {
  id: string;
  open: string;
  close: string;
  invoiceNo: string;
  table: string;
  product: string;
  cari: string;
  qty: number;
  price: number;
  total: number;
  /** DevEx DEFAULT_HIDDEN — kolon menüsünden açılır */
  status: string;
  note: string;
};

/** Restoran sipariş kalemlerinden düz fatura satırları. */
function buildRestaurantDetailedSaleLines(orders: any[], tm: (key: string) => string): DetailedSaleLineRow[] {
  const out: DetailedSaleLineRow[] = [];
  orders.forEach((order: any, orderIdx: number) => {
    const rawItems = Array.isArray(order.items) ? order.items : [];
    const visibleItems = rawItems.filter((it: any) => it?.is_void !== true);
    const open = formatRestReportDateTime(order.opened_at ?? order.openedAt);
    const close = formatRestReportDateTime(order.closed_at ?? order.closedAt);
    const tableLabel =
      order.table_number != null && String(order.table_number).trim() !== ''
        ? String(order.table_number)
        : order.table_id != null
          ? String(order.table_id)
          : '—';
    const invoiceNo = String(order.order_no ?? order.id ?? '—');
    const cari =
      order.customer_name != null && String(order.customer_name).trim() !== ''
        ? String(order.customer_name)
        : tm('resTicketWalkIn');
    const statusClosed = order.status === 'closed';
    const statusLabel = statusClosed ? tm('closed') : tm('active');
    visibleItems.forEach((it: any, lineIdx: number) => {
      out.push({
        id: `${invoiceNo}-${orderIdx}-${lineIdx}`,
        open,
        close,
        invoiceNo,
        table: tableLabel,
        product: String(it.product_name ?? it.productName ?? '—'),
        cari,
        qty: Number(it.quantity ?? 0),
        price: Number(it.unit_price ?? it.unitPrice ?? 0),
        total: Number(it.subtotal ?? 0),
        status: statusLabel,
        note: String(it.notes ?? it.note ?? it.special_request ?? '').trim() || '—',
      });
    });
  });
  return out;
}

/** ERP fişlerinden detaylı satış kalemleri (perakende / market / güzellik). */
function foldedErpSaleItems(sale: Sale, refs: FicheDepositRef[]) {
  return foldSaleItemsWithDeposits(sale.items || [], {
    id: sale.id,
    total: Number(sale.total) || 0,
    linkedAppointmentId: sale.linkedAppointmentId,
    saleGroupId: sale.saleGroupId,
  }, refs);
}

function buildErpDetailedSaleLines(
  salesDay: Sale[],
  tm: (key: string) => string,
  refs: FicheDepositRef[] = [],
): DetailedSaleLineRow[] {
  const out: DetailedSaleLineRow[] = [];
  salesDay.forEach((sale, saleIdx) => {
    // Bug 28 follow-up — Rezervasyon peşinatı ve hizmet verilmemiş randevu
    // satışları detay satış listesine Hizmet satışı olarak yansımamalı;
    // kullanıcı açıkça "henüz hizmet verilmedi" diye Hariç tutulmasını istedi.
    if (isDepositSale(sale)) return;
    const linkedApptId = (sale as Sale & { linkedAppointmentId?: string | null })
      .linkedAppointmentId;
    if (linkedApptId && String(linkedApptId).trim() !== '') {
      if (!isCompletedAppointmentStatus(sale.status)) return;
    }
    const invoiceNo = String(sale.receiptNumber ?? sale.id ?? '—');
    const wall = formatSaleWallClockDateTime(sale);
    const open = wall;
    const close = wall;
    const tableLabel = sale.table != null && String(sale.table).trim() !== '' ? String(sale.table) : '—';
    const cari =
      sale.customerName != null && String(sale.customerName).trim() !== ''
        ? String(sale.customerName)
        : tm('resTicketWalkIn');
    foldedErpSaleItems(sale, refs).forEach((it, lineIdx) => {
      // Kalemler artı durur. Satış iadesi (trcode 2/3 veya durum return)
      // miktar ve satır toplamında bir kez eksi yazılır; grup ve genel
      // toplam bu eksi tutarı düşer. Birim fiyat satış fiyatı kalır.
      const money = detailedSalesLineMoney(sale, it);
      let statusLabel = tm('reportsDetStatusCompleted');
      if (money.isReturn) statusLabel = tm('reportsDetStatusRefunded');
      else if (sale.status === 'cancelled') statusLabel = tm('reportsDetStatusCancelled');
      else if (sale.status === 'refunded') statusLabel = tm('reportsDetStatusRefunded');
      out.push({
        id: `${invoiceNo}-${saleIdx}-${lineIdx}`,
        open,
        close,
        invoiceNo,
        table: tableLabel,
        product: String(it.productName ?? '—'),
        cari,
        qty: money.qty,
        price: money.price,
        total: money.total,
        status: statusLabel,
        note: '—',
      });
    });
  });
  return out;
}

/** Kasa durumu: yalnızca seçili gün bugünse POS/restoran persist açılış tutarı. */
function readOpeningCashForReports(businessType: BusinessType): number {
  if (typeof window === 'undefined') return 0;
  try {
    if (businessType === 'restaurant') {
      const raw = localStorage.getItem('restaurant-storage');
      if (!raw) return 0;
      const j = JSON.parse(raw) as { state?: { registerOpeningCash?: unknown } };
      const v = j?.state?.registerOpeningCash;
      return typeof v === 'number' && Number.isFinite(v) ? v : 0;
    }
    const r = localStorage.getItem('retailos_opening_cash');
    if (r == null || String(r).trim() === '') return 0;
    const n = parseFloat(String(r).replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** Günlük rapor tablosu satırı — fiş önizleme / ERP silme için kaynak bilgisi */
type DailyUnifiedRow = {
  key: string;
  source: 'erp' | 'rest' | 'avans' | 'expense';
  receiptNumber: string;
  date: string;
  cashier?: string;
  deviceName?: string;
  customerName?: string;
  beforeDiscount: number;
  total: number;
  discount: number;
  paymentMethod: string;
  status?: string;
  cancelReason?: string;
  collected?: number;
  remaining?: number;
  /** Bu satır bir randevuya bağlı peşinat fişi mi? (Bug 28) */
  isDeposit?: boolean;
  /** AVANS → FATURA (Basit Model): cari avanslardan gelen sanal satır */
  isAvans?: boolean;
  /**
   * İptal edilmiş, iade edilmemiş peşinat.
   * Hizmet satışı değildir. Net nakde bir kez yazılır.
   */
  isForfeitedDeposit?: boolean;
  /**
   * Kapanmış peşinat. Satış detayında görünmez.
   * Tutar hizmet cirosundadır, rezervasyon kutusuna ikinci kez girmez.
   */
  settledDeposit?: boolean;
  /** Gider pusulası / kasa çıkışı. Net eksi; indirim ve ciro değildir. */
  isExpense?: boolean;
  erpSale?: Sale;
  restOrder?: any;
  kind: SaleKindBucket;
  serviceTotal: number;
  productTotal: number;
  serviceDiscount: number;
  productDiscount: number;
  serviceBefore: number;
  productBefore: number;
  /**
   * 16.10.2026 — Avans satırının bağlı olduğu randevu ID'si (notes
   * alanından "Randevu No <uuid>" parse edilir). İleride randevu
   * tamamlandığında (status='completed') bu avansı otomatik
   * uygulama / fatura kesme akışı için temel alan.
   */
  linkedAppointmentId?: string;
  /** Bağlı satış faturasının numarası. Satır tutarı bu alandan okunmaz. */
  linkedSaleFiche?: string;
};

/** Izgara satırı. Kimlik bir kez. Müşteri adı eski fişi ezmez. Dilim yok. */
function listDailyDetailGridRows<T extends { key?: string; id?: string | null }>(rows: readonly T[]): T[] {
  return assembleDailySalesDetailRows(rows.map((row) => ({
    ...row,
    id: String(row.id || row.key || '').trim(),
  })));
}

type DailyKindFilter = 'all' | 'service' | 'product' | 'reservation';

function dailyKindAmountShare(row: DailyUnifiedRow, filter: DailyKindFilter): number {
  if (filter === 'all') return 1;
  const serviceAmt = Math.abs(Number(row.serviceTotal) || 0);
  const productAmt = Math.abs(Number(row.productTotal) || 0);
  const sum = serviceAmt + productAmt;
  if (sum < 0.0001) return 0;
  return filter === 'service' ? serviceAmt / sum : productAmt / sum;
}

function applyDailyKindFilter(row: DailyUnifiedRow, filter: DailyKindFilter): DailyUnifiedRow | null {
  // Tümü: dönemdeki bütün fişler. Yeni fiş eskisini düşürmez.
  // Açık ve mahsup avans bilgi satırıdır; nete ikinci kez yazılmaz.
  // İade edilmeyen iptal peşinatı Tümü listesinde kalır.
  // Hizmet ve Ürün sekmeleri avansı satış sanmaz.
  if (!passesDailySalesDetailList(row, filter)) return null;
  if (row.isAvans === true || row.isForfeitedDeposit === true) return row;
  if (filter === 'all') return row;
  // 09.10.2026 — Eski not (korundu): Hizmet/Ürün filtresinde de avans
  // hariç — yukarıdaki erken dönüş zaten bunu da karşılıyor.
  const share = dailyKindAmountShare(row, filter);
  if (filter === 'service') {
    if (Math.abs(Number(row.serviceTotal) || 0) < 0.0001) return null;
    return {
      ...row,
      kind: 'service',
      total: row.serviceTotal,
      discount: row.serviceDiscount,
      beforeDiscount: row.serviceBefore,
      collected: (Number(row.collected) || 0) * share,
      remaining: (Number(row.remaining) || 0) * share,
    };
  }
  if (Math.abs(Number(row.productTotal) || 0) < 0.0001) return null;
  return {
    ...row,
    kind: 'product',
    total: row.productTotal,
    discount: row.productDiscount,
    beforeDiscount: row.productBefore,
    collected: (Number(row.collected) || 0) * share,
    remaining: (Number(row.remaining) || 0) * share,
  };
}

function kindFieldsFromItems(
  items: Array<{ productId?: string; productName?: string; lineType?: string; item_type?: string; total?: number }>,
  headerNet: number,
  headerDiscount: number,
  headerBefore: number,
  products: Array<Pick<Product, 'id' | 'code' | 'name' | 'isService' | 'materialType'>>,
  serviceKeys?: Set<string>,
): Pick<
  DailyUnifiedRow,
  'kind' | 'serviceTotal' | 'productTotal' | 'serviceDiscount' | 'productDiscount' | 'serviceBefore' | 'productBefore'
> {
  const split = allocateSaleKindAmounts(items, headerNet, headerDiscount, headerBefore, products, serviceKeys);
  return {
    kind: split.kind,
    serviceTotal: split.serviceNet,
    productTotal: split.productNet,
    serviceDiscount: split.serviceDiscount,
    productDiscount: split.productDiscount,
    serviceBefore: split.serviceBefore,
    productBefore: split.productBefore,
  };
}

/** Günlük rapor gider satırı: gider pusulası + kasa çıkışları (maaş/avans/cari). */
type DailyExpenseRow = {
  key: string;
  /** Silme hedefi: gider tablosu veya kasa satırı */
  sourceKind: 'expense' | 'cash';
  sourceId: string;
  date: string;
  ficheNo: string;
  /** Kullanıcının yazdığı belge no. Fiş no değildir. */
  documentNo: string;
  /** Gider formundaki not. Kasa tipi burada durmaz. */
  notes: string;
  cashRegisterLabel: string;
  /**
   * Ciro eşlemesi: belge doluysa belge, değilse bağlı kasa fişi.
   * Ekrandaki 000001 fiş no’su bu anahtarın yerine geçmez.
   */
  ledgerFicheNo: string;
  typeCode: string;
  category: string;
  description: string;
  partyName: string;
  amount: number;
  /** Kasa para birimi. Boşsa eski satır. */
  currencyCode: string;
  exchangeRate: number | null;
  /** Ana para karşılığı. Kur yoksa null; IQD tutarı USD yazılmaz. */
  baseAmount: number | null;
  paymentMethod: string;
  isCash: boolean;
  /** expenses.created_at veya bağlı kasa satırının oluşturulma anı */
  createdAt: string;
  /** expenses.created_by veya kasa satırındaki kullanıcı kimliği. İkisi de boşsa boş */
  enteredById: string;
  /** Kasa satırında yazılı kullanıcı adı. Yoksa boş; kimlik ad listesinden çözülür */
  enteredByName: string;
};

type BeautyAppointmentProductRow = {
  id: string;
  key: string;
  saleId: string;
  appointmentId: string;
  createdAt: string;
  appointmentDate: string;
  appointmentTime: string;
  customerName: string;
  productId: string;
  productName: string;
  productCode: string;
  productBarcode: string;
  productCodeDisplay: string;
  categoryName: string;
  subCategoryName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  staffName: string;
  paymentMethod: string;
  crmAppointment: BeautyAppointment | null;
  /** Satış iadesi: miktar ve tutar eksi. İşlem sayısına girmez. */
  isReturn?: boolean;
};

type BeautyProductReportSearchMode = 'all' | 'name' | 'code';
type BeautyProductReportViewMode = 'detail' | 'grouped';

type BeautyProductCatalogEntry = {
  code: string;
  barcode: string;
  categoryName: string;
  subCategoryName: string;
};

function beautyProductCatalogLookup(products: Product[]): Map<string, BeautyProductCatalogEntry> {
  const map = new Map<string, BeautyProductCatalogEntry>();
  for (const p of products) {
    const id = String(p.id ?? '').trim().toLowerCase();
    if (!id) continue;
    const categoryName = productCategoryForReport(p);
    const sub =
      String(p.subGroupCode ?? '').trim() ||
      String(p.groupCode ?? '').trim() ||
      '';
    map.set(id, {
      code: String(p.code ?? p.sku ?? '').trim(),
      barcode: String(p.barcode ?? '').trim(),
      categoryName,
      subCategoryName: sub || '—',
    });
  }
  return map;
}

interface ReportsModuleProps {
  sales: Sale[];
  products: Product[];
  /** Gömülü modül için iş kolu (varsayılan: perakende ERP satışları). Restoran modülü `restaurant` geçmeli. */
  initialBusinessType?: BusinessType;
  /** Güzellik gömülü modda açılış sekmesi (örn. anket sonuç raporu) */
  initialReportTab?: ReportTab;
}

type ReportTab =
  // AI & Genel
  'chat-ai' | 'daily' | 'monthly-days-summary' | 'yearly-months-summary' | 'z-report' | 'comparison' |
  // Restoran Otomasyon Özel
  'end-of-day' | 'product-reports' | 'category-reports' | 'staff-reports' | 'table-reports' | 'payment-reports' | 'discount-reports' | 'detailed-sales' | 'sales-movements' | 'receipts' | 'courier-reports' | 'cash-register-reports' | 'turnover-reports' | 'analysis' |
  // Satış Raporları
  'top-products' | 'category-analysis' | 'hourly-analysis' | 'cashiers' | 'sales-trend' | 'sales-target' | 'sales-returns' | 'product-gross-profit' |
  // Finansal Raporlar
  'profit-loss' | 'cash-flow' | 'debt-aging' | 'cari-debtors' | 'cari-creditors' | 'purchase-summary' | 'supplier-purchase-returns' | 'collection-due' | 'cari-extract' | 'party-customer-sales' | 'party-supplier-purchases' | 'product-sales-by-period' |
  // VIVA SOLAR — yeni ERP raporları
  'cash-ledger' | 'contact-account-legacy' | 'invoice-items-detail' |
  // Stok Raporları
  'stock-status' | 'stock-aging' | 'stock-turnover' | 'stock-abc' | 'materials' | 'purchase-promotion-report' | 'expiring-products' | 'critical-stock' | 'warehouse-stock' |
  // Ödeme & İşlem — Ödeme Dağılımı sekmesi kalktı
  'discount-report' | 'cash-status' | 'commission' |
  // Güzellik özel
  'beauty-service-report' | 'beauty-appointment-report' | 'beauty-cancelled-report' | 'beauty-appointment-product-report' | 'beauty-commission-report' | 'beauty-staff-treatment-report' | 'beauty-survey-report' | 'beauty-survey-trend-report' | 'beauty-survey-staff-report' | 'beauty-survey-service-report' | 'beauty-survey-nps-report' | 'beauty-survey-comments-report' | 'beauty-overdue-uncalled-report' | 'beauty-deposit-prepayment-report' | 'beauty-inactive-customers-report' | 'beauty-appointment-detail-report';

/** Sol menüde gösterilmez: ekranı yok, gizlenen rapor veya yalnızca “yakında” placeholder idi. */
const REPORT_TABS_HIDDEN_FROM_MENU = new Set<string>([
  'design-center',
  'commission',
  'staff-reports',
  'staff-performance',
  'table-reports',
  'payment-reports',
  'discount-reports',
  'sales-movements',
  'receipts',
  'courier-reports',
  'cash-register-reports',
  'turnover-reports',
  'stock-abc', // Stok ABC Analizi — menüden gizlendi; rapor kodu duruyor
  'end-of-day', // Gün Sonu Raporu — menüden gizlendi; rapor kodu duruyor
  'customer-sales', // Müşteri Satış — menü ve sayfa bağı kesildi; bileşen dosyası duruyor
  'cash-registers', // Kasalar raporu — menü ve sayfa kaldırıldı; Kasa Durumu içindeki kasalar tablosu duruyor
  'payment-distribution', // Ödeme Dağılımı — menü ve sayfa kaldırıldı; kasa hesabı duruyor
  // Eski müşteriler / devam eden alacaklar — menüden kaldırıldı; bileşen dosyası duruyor
  ...UNLISTED_FINANCIAL_REPORT_KEYS,
]);

/** Yalnızca iş kolu Restoran iken menüde / sekmede anlamlı */
const RESTAURANT_ONLY_REPORT_KEYS = new Set<string>([
  'product-reports',
  'category-reports',
  'staff-reports',
  'staff-performance',
  'table-reports',
  'payment-reports',
  'discount-reports',
  'sales-movements',
  'receipts',
  'courier-reports',
  'cash-register-reports',
  'turnover-reports',
]);

const BEAUTY_ONLY_REPORT_KEYS = new Set<string>([
  'beauty-appointment-report',
  'beauty-cancelled-report',
  'beauty-appointment-product-report',
  'beauty-commission-report',
  'beauty-staff-treatment-report',
  'beauty-survey-report',
  'beauty-survey-trend-report',
  'beauty-survey-staff-report',
  'beauty-survey-service-report',
  'beauty-survey-nps-report',
  'beauty-survey-comments-report',
  'beauty-overdue-uncalled-report',
  'beauty-deposit-prepayment-report',
  'beauty-inactive-customers-report',
  'beauty-appointment-detail-report',
]);

const ALWAYS_VISIBLE_BEAUTY_REPORTS = new Set([
  'beauty-overdue-uncalled-report',
  'beauty-inactive-customers-report',
  'beauty-appointment-detail-report',
]);

function beautyReportMenuItems(
  tm: (key: string) => string,
  reportMenuParams: ReportMenuParams,
  canAccessSurveys: boolean,
  hasPermission: (module: string, action?: string) => boolean,
) {
  return [
    { key: 'beauty-service-report', label: tm('beautyServiceBreakdownReport'), icon: <DeploymentUnitOutlined /> },
    { key: 'beauty-appointment-report', label: tm('beautyAppointmentReport'), icon: <Calendar className="w-4 h-4" /> },
    { key: 'beauty-appointment-detail-report', label: tm('bCrcAppointmentDetailTitle'), icon: <CalendarClock className="w-4 h-4" /> },
    { key: 'beauty-cancelled-report', label: tm('beautyCancelledOnlyReport'), icon: <AlertTriangle /> },
    { key: 'beauty-appointment-product-report', label: tm('beautyAppointmentProductSalesReport'), icon: <ShoppingCart className="w-4 h-4" /> },
    { key: 'beauty-commission-report', label: tm('bShellNavCommissionReport'), icon: <SafetyCertificateOutlined /> },
    { key: 'beauty-deposit-prepayment-report', label: tm('bDepositPrePaymentReport'), icon: <Banknote className="w-4 h-4" /> },
    { key: 'beauty-staff-treatment-report', label: tm('beautyStaffTreatmentReport'), icon: <Users className="w-4 h-4" /> },
    { key: 'beauty-inactive-customers-report', label: tm('bInactiveCustomersReport'), icon: <UserX className="w-4 h-4" /> },
    { key: 'beauty-overdue-uncalled-report', label: tm('bOverdueUncalledReportMenu'), icon: <PhoneMissed className="w-4 h-4" /> },
    { key: 'beauty-survey-report', label: tm('bShellNavSurveyReport'), icon: <ClipboardList className="w-4 h-4" /> },
    { key: 'beauty-survey-trend-report', label: tm('bSurveyTrendReportMenu'), icon: <LineChartLucide className="w-4 h-4" /> },
    { key: 'beauty-survey-staff-report', label: tm('bSurveyStaffReportMenu'), icon: <Users className="w-4 h-4" /> },
    { key: 'beauty-survey-service-report', label: tm('bSurveyServiceReportMenu'), icon: <Scissors className="w-4 h-4" /> },
    { key: 'beauty-survey-nps-report', label: tm('bSurveyNpsReportMenu'), icon: <ThumbsUp className="w-4 h-4" /> },
    { key: 'beauty-survey-comments-report', label: tm('bSurveyCommentsReportMenu'), icon: <MessageSquare className="w-4 h-4" /> },
  ].filter((item) => {
    if (!canViewReportTab(hasPermission, item.key)) return false;
    if (isBeautySurveyReportTab(item.key)) {
      return isBeautySurveyReportVisible(item.key, reportMenuParams, canAccessSurveys);
    }
    return ALWAYS_VISIBLE_BEAUTY_REPORTS.has(item.key) || !isReportTabHiddenByParams(item.key, reportMenuParams);
  });
}

function resolveInitialReportTab(
  initialBusinessType: BusinessType,
  initialReportTab?: ReportTab,
): ReportTab {
  const requested = String(initialReportTab ?? '');
  if (
    initialReportTab &&
    requested !== 'customer-sales' &&
    requested !== 'cash-registers' &&
    requested !== 'payment-distribution'
  ) {
    return initialReportTab;
  }
  if (initialBusinessType === 'beauty') return 'beauty-service-report';
  if (initialBusinessType === 'restaurant') return 'product-reports';
  return 'daily';
}

function filterReportMenuGroups(
  groups: { type?: string; children?: { key?: string }[]; [k: string]: unknown }[],
  reportMenuParams?: ReportMenuParams,
  hasPermission?: (module: string, action?: string) => boolean,
): any[] {
  return groups.map((group) => {
    if (group?.type === 'group' && Array.isArray(group.children)) {
      return {
        ...group,
        children: group.children.filter((child) => {
          if (child?.key == null) return false;
          const key = String(child.key);
          if (REPORT_TABS_HIDDEN_FROM_MENU.has(key)) return false;
          if (hasPermission && !canViewReportTab(hasPermission, key)) return false;
          if (isReportTabHiddenByParams(key, reportMenuParams)) return false;
          return true;
        }),
      };
    }
    return group;
  }).filter((group) => group?.type !== 'group' || (Array.isArray(group.children) && group.children.length > 0));
}

/** Menü etiketi → arama metni (ReactNode / string). */
function reportMenuLabelText(label: unknown): string {
  if (label == null || label === false) return '';
  if (typeof label === 'string' || typeof label === 'number') return String(label);
  if (typeof label === 'object' && label !== null && 'props' in (label as object)) {
    const kids = (label as { props?: { children?: unknown } }).props?.children;
    if (typeof kids === 'string' || typeof kids === 'number') return String(kids);
    if (Array.isArray(kids)) return kids.map(reportMenuLabelText).join(' ');
  }
  return '';
}

/** Rapor menüsünü grup / öğe adına göre filtrele (tr locale). */
function filterReportMenuBySearch(
  groups: { type?: string; label?: unknown; children?: { label?: unknown; key?: string }[]; [k: string]: unknown }[],
  query: string,
): any[] {
  const q = query.trim().toLocaleLowerCase('tr');
  if (!q) return groups;
  return groups
    .map((group) => {
      if (group?.type === 'group' && Array.isArray(group.children)) {
        const groupLabel = reportMenuLabelText(group.label).toLocaleLowerCase('tr');
        const groupMatches = groupLabel.includes(q);
        const children = groupMatches
          ? group.children
          : group.children.filter((child) =>
              reportMenuLabelText(child?.label).toLocaleLowerCase('tr').includes(q),
            );
        if (children.length === 0) return null;
        return { ...group, children };
      }
      const label = reportMenuLabelText(group?.label).toLocaleLowerCase('tr');
      return label.includes(q) ? group : null;
    })
    .filter(Boolean);
}

function fillReportTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => vars[key] ?? '');
}

/** Gider kolonuna yazılmayan kasa çıkışının adı. Kod, kaydın gerçek tipidir. */
function cashDrawerOutflowLabel(code: string, tm: (key: string) => string): string {
  const keyByCode: Record<string, string> = {
    BANKA_YATIRILAN: 'bankDepositDesc',
    VIRMAN: 'cashStatusOutflowVirman',
    VERILEN_SERBEST_MESLEK: 'cashStatusOutflowProfession',
    MUSTAHSIL_MAKBUZU: 'cashStatusOutflowProducer',
    ACILIS_ALACAK: 'openingCredit',
    KUR_FARKI_ALACAK: 'cashStatusOutflowFx',
    ORTAK_PARA_CIKIS: 'cashStatusOutflowPartnerCash',
    ORTAK_SERMAYE_CIKIS: 'cashStatusOutflowPartnerCapital',
    ALIS_FATURASI: 'cashPurchaseInvoice',
    CH_ODEME: 'chPayment',
    KASA_CIKIS: 'cashOut',
    GIDER_PUSULASI: 'expenseVoucher',
    MAAS_ODEME: 'cashStatusOutflowSalary',
    AVANS_ODEME: 'cashStatusOutflowAdvance',
  };
  const key = keyByCode[code];
  if (!key) return code;
  const text = tm(key);
  return text && text !== key ? text : code;
}

export function ReportsModule({
  sales,
  products,
  initialBusinessType = 'retail',
  initialReportTab,
}: ReportsModuleProps) {
  const { language, t, tm: globalTm } = useLanguage();
  const { darkMode } = useTheme();
  const { isMobile } = useResponsive();
  const clinicPalette = useClinicMenuPalette();
  const tm = useCallback((key: string) => moduleTranslations[key]?.[language] || globalTm(key), [language, globalTm]);

  const labelDailyExpenseType = useCallback((code: string) => {
    switch (String(code || '').toUpperCase()) {
      case 'GIDER_PUSULASI':
        return tm('dailyExpenseTypeVoucher');
      case 'MAAS_ODEME':
        return tm('dailyExpenseTypeSalary');
      case 'AVANS_ODEME':
        return tm('dailyExpenseTypeAdvance');
      case 'CH_ODEME':
        return tm('dailyExpenseTypeCariPay');
      case 'KASA_CIKIS':
        return tm('dailyExpenseTypeCashOut');
      case 'ORTAK_DAGITIM_KAR':
        return tm('dailyExpenseTypePartnerDist');
      case 'ORTAK_SERMAYE_ODEME':
        return tm('dailyExpenseTypePartnerCapital');
      default:
        return code || tm('dailyExpenseTypeVoucher');
    }
  }, [tm]);
  const { hasPermission } = usePermission();
  const canDeleteErpSale = hasPermission('sales-invoices', 'DELETE');
  const canAccessSurveys = canAccessBeautySurveyScreens(hasPermission);

  const { selectedFirm, selectedPeriod } = useFirmaDonem();
  /** Defter tutarı — firma ana para (IQD); raporlama USD yok, kur çevrimi yok. */
  const amountCurrency = getFirmLedgerCurrency(selectedFirm, getAppDefaultCurrency());
  const reportCurrency = amountCurrency;
  /** Stok değeri: ağırlıklı ort. alış (Malzeme Değer ile aynı kaynak) */
  const [avgCostByProductId, setAvgCostByProductId] = useState<Map<string, number>>(() => new Map());
  const [avgCostByCode, setAvgCostByCode] = useState<Map<string, number>>(() => new Map());
  const [avgCostLoading, setAvgCostLoading] = useState(false);
  const enabledBusinessTypes = useMemo(
    () => resolveEnabledReportBusinessTypes(selectedFirm),
    [selectedFirm?.enabled_modules, selectedFirm?.firm_nr],
  );
  const [selectedTab, setSelectedTab] = useState<ReportTab>(() =>
    resolveInitialReportTab(initialBusinessType, initialReportTab),
  );
  const [cashStatusPane, setCashStatusPane] = useState<'summary' | 'registers'>('summary');
  const [reportMenuParams, setReportMenuParams] = useState<ReportMenuParams>(() =>
    getRuntimeReportMenuParams(),
  );
  const [selectedDateFrom, setSelectedDateFrom] = useState(localTodayDateKey);
  const [selectedDateTo, setSelectedDateTo] = useState(localTodayDateKey);
  /** Z raporu tarihi. Boşsa seçili rapor dönemi kalır. */
  const [zReportDateFrom, setZReportDateFrom] = useState('');
  const [zReportDateTo, setZReportDateTo] = useState('');
  const zReportRange = useMemo(
    () => resolveDayEndZDateRange(zReportDateFrom, zReportDateTo, selectedDateFrom, selectedDateTo),
    [zReportDateFrom, zReportDateTo, selectedDateFrom, selectedDateTo],
  );
  const [dailyReportDatePreset, setDailyReportDatePreset] = useState<ReportDatePreset>('today');
  const [dailyReportMonthOffset, setDailyReportMonthOffset] = useState(0);
  const dailyReportDateRange = useMemo<ReportDateRangeValue>(
    () => ({
      preset: dailyReportDatePreset,
      monthOffset: dailyReportMonthOffset,
      from: selectedDateFrom,
      to: selectedDateTo,
    }),
    [dailyReportDatePreset, dailyReportMonthOffset, selectedDateFrom, selectedDateTo],
  );
  const setDailyReportDateRange = useCallback((next: ReportDateRangeValue) => {
    setDailyReportDatePreset(next.preset);
    setDailyReportMonthOffset(next.monthOffset);
    setSelectedDateFrom(next.from);
    setSelectedDateTo(next.to);
  }, []);
  /** Kasa Durumu kendi filtresidir. Açılışta hazır aralık seçili değildir. */
  const [cashStatusDate, setCashStatusDate] = useState<CashStatusDateValue>(() => emptyCashStatusDate());
  const cashStatusQuery = resolveCashStatusQuery(cashStatusDate);
  const cashStatusActive = selectedTab === 'cash-status';
  const zReportActive = selectedTab === 'z-report';
  const ledgerFrom = cashStatusActive
    ? cashStatusQuery.from
    : zReportActive
      ? zReportRange.from
      : selectedDateFrom;
  const ledgerTo = cashStatusActive
    ? cashStatusQuery.to
    : zReportActive
      ? zReportRange.to
      : selectedDateTo;
  /** Kasa defteri bu anahtarla gelir. Aralık değişince eski satırlar ekrana yazılmaz. */
  const cashStatusRangeKey = `${ledgerFrom}|${ledgerTo}`;
  const [cashStatusLoadedRangeKey, setCashStatusLoadedRangeKey] = useState('');
  const cashStatusRangeReady = cashStatusLoadedRangeKey === cashStatusRangeKey;
  const cashExpenseTicketRef = useRef(0);
  /** Avans ve randevu. Z sekmesinde filtrenin aralığı, diğer sekmelerde mevcut dönem. */
  const movementFrom = zReportActive ? zReportRange.from : selectedDateFrom;
  const movementTo = zReportActive ? zReportRange.to : selectedDateTo;
  const reportDateInputMin = '1990-01-01';
  const reportDateInputMax = '2100-12-31';
  const [categoryRankRange, setCategoryRankRange] = useState<ReportDateRangeValue>(() => ({
    preset: 'today',
    monthOffset: 0,
    ...analysisRankPresetRange('today'),
  }));
  const [topRankRange, setTopRankRange] = useState<ReportDateRangeValue>(() => ({
    preset: 'today',
    monthOffset: 0,
    ...analysisRankPresetRange('today'),
  }));
  /** Günlük/Z raporu: seçili tarih aralığı — bellekteki son N satış değil, DB sorgusu */
  const [reportRangeSales, setReportRangeSales] = useState<Sale[]>([]);
  const [reportRangeCanceledSales, setReportRangeCanceledSales] = useState<Sale[]>([]);
  const [loadingReportRangeSales, setLoadingReportRangeSales] = useState(false);
  /** Karşılaştırma / analiz sekmeleri — bellekteki son 500 satış yerine DB */
  const [comparisonSales, setComparisonSales] = useState<Sale[]>([]);
  const [rangeDepositRefs, setRangeDepositRefs] = useState<FicheDepositRef[]>([]);
  const [analysisRangeSales, setAnalysisRangeSales] = useState<Sale[]>([]);
  /** Trend/hedef/müşteri raporları — son 12 ay DB (bellekteki son 500 kayıt yeterli değil) */
  const [catalogSales, setCatalogSales] = useState<Sale[]>([]);
  const [refreshingReports, setRefreshingReports] = useState(false);
  const [lastReportRefreshAt, setLastReportRefreshAt] = useState<Date | null>(null);
  const [dailyShowOnlyRemoved, setDailyShowOnlyRemoved] = useState(false);
  const [dailyKindFilter, setDailyKindFilter] = useState<DailyKindFilter>('all');
  const [userNameById, setUserNameById] = useState<Map<string, string>>(() => new Map());
  const [reportConfirmOpen, setReportConfirmOpen] = useState(false);
  const [reportConfirmMessage, setReportConfirmMessage] = useState('');
  const [reportConfirmReason, setReportConfirmReason] = useState('');
  const reportConfirmResolverRef = useRef<((result: { approved: boolean; reason: string }) => void) | null>(null);
  const [kasaLinesForSelectedDate, setKasaLinesForSelectedDate] = useState<KasaIslemi[]>([]);
  /** Kasalar sekmesi — dönem sonuna kadar kasa kartı. Z raporu bu listeyi okumaz. */
  const [cashRegisterLedgerLines, setCashRegisterLedgerLines] = useState<KasaIslemi[]>([]);
  const [cashRegisterCards, setCashRegisterCards] = useState<Kasa[]>([]);
  const [dailyExpenseRows, setDailyExpenseRows] = useState<DailyExpenseRow[]>([]);
  const [comparisonPeriod, setComparisonPeriod] = useState<'week' | 'month'>('week');
  const [comparisonOrders, setComparisonOrders] = useState<any[]>([]);
  const [loadingComparisonOrders, setLoadingComparisonOrders] = useState(false);
  const [expiringProducts, setExpiringProducts] = useState<any[]>([]);
  const [expiringDays, setExpiringDays] = useState<number>(30);
  const [loadingExpiring, setLoadingExpiring] = useState(false);
  const [expiringColumnVisibility, setExpiringColumnVisibility] = useState<Record<string, boolean>>(
    () => ({ ...DEFAULT_SPECIAL_CODE_COLUMN_VISIBILITY_SNAKE }),
  );
  const [collapsed, setCollapsed] = useState(false);
  const [reportMenuSearch, setReportMenuSearch] = useState('');
  const prevIsMobileRef = useRef(false);
  useEffect(() => {
    if (isMobile && !prevIsMobileRef.current) {
      setCollapsed(true);
    }
    prevIsMobileRef.current = isMobile;
  }, [isMobile]);
  useEffect(() => {
    let cancelled = false;
    const firmNr = selectedFirm?.firm_nr != null ? String(selectedFirm.firm_nr) : undefined;
    void fetchKasalar({ aktif: true, firm_nr: firmNr })
      .then((rows) => {
        if (!cancelled) setCashRegisterCards(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setCashRegisterCards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedFirm?.firm_nr]);
  const [businessType, setBusinessType] = useState<BusinessType>(() =>
    resolveInitialReportsBusinessType(initialBusinessType)
  );

  useEffect(() => {
    setBusinessType((prev) => clampReportBusinessType(prev, enabledBusinessTypes));
  }, [enabledBusinessTypes]);

  const businessLineSelectOptions = useMemo(
    () =>
      enabledBusinessTypes.map((value) => ({
        value,
        label:
          value === 'retail'
            ? tm('resTileRetail')
            : value === 'market'
              ? tm('reportsBizMarket')
              : value === 'restaurant'
                ? tm('restaurant')
                : tm('bCatBeauty'),
      })),
    [enabledBusinessTypes, tm],
  );

  useEffect(() => {
    const requested = String(initialReportTab ?? '');
    if (
      initialReportTab &&
      requested !== 'customer-sales' &&
      requested !== 'cash-registers' &&
      requested !== 'payment-distribution'
    ) {
      setSelectedTab(initialReportTab);
    }
  }, [initialReportTab]);

  useEffect(() => {
    if (initialBusinessType !== 'retail') {
      setBusinessType(clampReportBusinessType(initialBusinessType, enabledBusinessTypes));
      if (!initialReportTab) {
        setSelectedTab(resolveInitialReportTab(initialBusinessType));
      }
    }
  }, [initialBusinessType, initialReportTab, enabledBusinessTypes]);

  useEffect(() => {
    try {
      localStorage.setItem(REPORTS_BUSINESS_TYPE_STORAGE_KEY, businessType);
    } catch {
      /* ignore */
    }
  }, [businessType]);

  useEffect(() => {
    if (RESTAURANT_ONLY_REPORT_KEYS.has(selectedTab) && businessType !== 'restaurant') {
      setSelectedTab('daily');
      return;
    }
    if (BEAUTY_ONLY_REPORT_KEYS.has(selectedTab) && businessType !== 'beauty') {
      setSelectedTab('daily');
    }
  }, [businessType, selectedTab]);

  const [restOrders, setRestOrders] = useState<any[]>([]);
  const [rankRangeSales, setRankRangeSales] = useState<Sale[]>([]);
  const [rankRestOrders, setRankRestOrders] = useState<any[]>([]);
  const [loadingRankRange, setLoadingRankRange] = useState(false);
  const [rankLoadedKey, setRankLoadedKey] = useState('');
  const rankTicketRef = useRef(0);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [detailedSalesSearch, setDetailedSalesSearch] = useState('');

  const rememberDepositRefs = useCallback(async (from: string, to: string) => {
    if (!from || !to) return;
    try {
      const rows = await beautyService.getAppointmentsInRange(from, to);
      const next = (Array.isArray(rows) ? rows : [])
        .map((row) => appointmentDepositRef(row))
        .filter((row): row is FicheDepositRef => !!row);
      if (next.length === 0) return;
      setRangeDepositRefs((prev) => {
        const map = new Map(prev.map((row) => [row.id, row]));
        for (const row of next) map.set(row.id, row);
        return Array.from(map.values());
      });
    } catch (err) {
      console.warn('[ReportsModule] Depozito dağıtımı için randevular okunamadı:', err);
    }
  }, []);

  const loadReportRangeSales = useCallback(async () => {
    setLoadingReportRangeSales(true);
    try {
      const { salesAPI } = await import('../../services/api/sales');
      const [rows, canceledRows] = await Promise.all([
        salesAPI.getForDailyReport(ledgerFrom, ledgerTo),
        salesAPI.getForDailyReport(ledgerFrom, ledgerTo, { includeCancelled: true }),
        rememberDepositRefs(ledgerFrom, ledgerTo),
      ]);
      const erpRows = Array.isArray(rows) ? rows : [];
      let merged = erpRows;
      let canceledBeauty: Sale[] = [];
      try {
        const beautyRows = await beautyService.getSalesInRange(ledgerFrom, ledgerTo);
        const beautyList = Array.isArray(beautyRows) ? beautyRows : [];
        const extras = beautyList
          .map((row) => beautyPeriodFicheToSale(row))
          .filter((row): row is Sale => row != null);
        merged = mergeUnmirroredPeriodFiches(erpRows, extras);
        canceledBeauty = beautyList
          .map((row) => beautyPeriodFicheToCanceledSale(row))
          .filter((row): row is Sale => row != null);
      } catch (beautyErr) {
        console.warn('[ReportsModule] Güzellik fişleri günlük listeye eklenemedi:', beautyErr);
      }
      const inPeriod = merged.filter((sale) => {
        const day = localCalendarDateKey(sale.date);
        return day >= ledgerFrom && day <= ledgerTo;
      });
      setReportRangeSales(assembleDailySalesDetailRows(inPeriod));
      const canceledInPeriod = (Array.isArray(canceledRows) ? canceledRows : []).filter((sale) => {
        const day = localCalendarDateKey(sale.date);
        return isCanceledSale(sale) && day >= ledgerFrom && day <= ledgerTo;
      });
      const canceledBeautyInPeriod = canceledBeauty.filter((sale) => {
        const day = localCalendarDateKey(sale.date);
        return day >= ledgerFrom && day <= ledgerTo;
      });
      setReportRangeCanceledSales(
        assembleDailySalesDetailRows(mergeUnmirroredPeriodFiches(canceledInPeriod, canceledBeautyInPeriod)),
      );
    } catch (err) {
      console.error('[ReportsModule] Seçili dönem satışları yüklenemedi:', err);
      setReportRangeSales([]);
      setReportRangeCanceledSales([]);
    } finally {
      setLoadingReportRangeSales(false);
    }
  }, [ledgerFrom, ledgerTo, rememberDepositRefs]);

  const loadRankRangeSales = useCallback(async (from: string, to: string): Promise<Sale[]> => {
    const { salesAPI } = await import('../../services/api/sales');
    const rows = await salesAPI.getForDailyReport(from, to);
    const erpRows = Array.isArray(rows) ? rows : [];
    let merged = erpRows;
    try {
      const beautyRows = await beautyService.getSalesInRange(from, to);
      const extras = (Array.isArray(beautyRows) ? beautyRows : [])
        .map((row) => beautyPeriodFicheToSale(row))
        .filter((row): row is Sale => row != null);
      merged = mergeUnmirroredPeriodFiches(erpRows, extras);
    } catch (beautyErr) {
      console.warn('[ReportsModule] Güzellik fişleri seçili aralığa eklenemedi:', beautyErr);
    }
    return assembleDailySalesDetailRows(filterSalesForAnalysisRange(merged, from, to));
  }, []);

  const loadActiveRankReport = useCallback(async (
    tab: 'category-analysis' | 'top-products',
    from: string,
    to: string,
  ) => {
    const ticket = ++rankTicketRef.current;
    const key = `${tab}|${businessType}|${from}|${to}|${selectedFirm?.firm_nr ?? ''}`;
    setLoadingRankRange(true);
    try {
      if (businessType === 'restaurant') {
        if (!selectedFirm) {
          if (ticket !== rankTicketRef.current) return;
          setRankRestOrders([]);
          setRankLoadedKey(key);
          return;
        }
        const queryWindow = analysisRankQueryWindow(from, to);
        const data = await RestaurantService.getOrderHistory({
          fromDate: queryWindow.fromDate,
          toDate: queryWindow.toDate,
          status: 'closed',
          dateField: 'closed_at',
        });
        if (ticket !== rankTicketRef.current) return;
        setRankRestOrders(Array.isArray(data) ? data : []);
        setRankLoadedKey(key);
        return;
      }
      const sales = await loadRankRangeSales(from, to);
      if (ticket !== rankTicketRef.current) return;
      setRankRangeSales(sales);
      setRankLoadedKey(key);
    } catch (err) {
      console.error('[ReportsModule] Kategori / çok satan aralığı yüklenemedi:', err);
      if (ticket !== rankTicketRef.current) return;
      if (businessType === 'restaurant') setRankRestOrders([]);
      else setRankRangeSales([]);
      setRankLoadedKey(key);
    } finally {
      if (ticket === rankTicketRef.current) setLoadingRankRange(false);
    }
  }, [businessType, loadRankRangeSales, selectedFirm?.firm_nr, selectedFirm?.id]);

  const loadComparisonSales = useCallback(async () => {
    try {
      const { salesAPI } = await import('../../services/api/sales');
      const todayKey = localTodayDateKey();
      const w = buildComparisonWindows(comparisonPeriod, todayKey);
      const [rows] = await Promise.all([
        salesAPI.getByDateRange(w.previousFrom, w.currentTo),
        rememberDepositRefs(w.previousFrom, w.currentTo),
      ]);
      setComparisonSales(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error('[ReportsModule] Karşılaştırma satışları yüklenemedi:', err);
      setComparisonSales([]);
    }
  }, [comparisonPeriod, rememberDepositRefs]);

  const loadCashExpenses = useCallback(async () => {
    const rangeKey = `${ledgerFrom}|${ledgerTo}`;
    const ticket = ++cashExpenseTicketRef.current;
    try {
      const [expenseRows, cashLines, ledgerLines, registerRows] = await Promise.all([
        expenseAPI.getAll({ startDate: ledgerFrom, endDate: ledgerTo }),
        fetchKasaIslemleri({
          baslangic_tarihi: ledgerFrom,
          bitis_tarihi: `${ledgerTo}T23:59:59`,
        }).catch(() => []),
        fetchKasaIslemleri({
          bitis_tarihi: `${ledgerTo}T23:59:59`,
        }).catch(() => null),
        fetchKasalar().catch(() => [] as Kasa[]),
      ]);
      const registerLabelById = new Map<string, string>();
      for (const kasa of Array.isArray(registerRows) ? registerRows : []) {
        const label = formatCashRegisterLabel(kasa.kasa_kodu, kasa.kasa_adi);
        if (kasa.id && label) registerLabelById.set(String(kasa.id), label);
      }
      const unifiedSrc = mergeExpensesWithCashOuts(
        Array.isArray(expenseRows) ? expenseRows : [],
        Array.isArray(cashLines) ? cashLines : [],
        // Silinen kasa fişinin gider aynası (cash_line_id listede yok) sayılmaz.
        { omitOrphanCashMirrors: true },
      );

      const unified: DailyExpenseRow[] = unifiedSrc.map((e) => {
        const method = String(e.payment_method ?? '').trim();
        const methodLc = method.toLowerCase();
        const isCash = methodLc === 'cash' || methodLc === 'nakit';
        const rawId = String(e.id || '').trim();
        const isCashOut = rawId.startsWith('cash-');
        const cashLineId = String(e.cash_line_id || '').trim();
        const sourceId = isCashOut
          ? (cashLineId || rawId.replace(/^cash-/, ''))
          : rawId;
        const typeCode = isCashOut
          ? String(e.notes || '').trim().toUpperCase() || 'KASA_CIKIS'
          : 'GIDER_PUSULASI';
        const slipNo = formatStoredExpenseFiche(e.fiche_no);
        const belgeRaw = String(e.document_number || '').trim();
        const belgeShown = !belgeRaw || belgeRaw === '—' || belgeRaw === '-' ? '' : belgeRaw;
        const ledger = String(e.ledger_fiche_no || '').trim();
        const legacyFiche = belgeShown || ledger;
        const createdAt = String(e.created_at || '').trim();
        const enteredBy = expenseEnteredBy(e);
        const registerId = String(e.cash_register_id || '').trim();
        return {
          key: isCashOut ? rawId : `exp-${rawId}`,
          sourceKind: isCashOut ? 'cash' : 'expense',
          sourceId,
          date: String(e.expense_date || e.created_at || ''),
          ficheNo: isCashOut ? (belgeShown || '—') : (slipNo || '—'),
          documentNo: isCashOut ? '—' : (belgeShown || '—'),
          notes: isCashOut ? '' : String(e.notes || '').trim(),
          cashRegisterLabel: registerLabelById.get(registerId) || '—',
          ledgerFicheNo: legacyFiche,
          typeCode,
          category: String(e.category || ''),
          description: String(e.description || ''),
          partyName: String(e.cost_center_name || ''),
          amount: Number(e.amount) || 0,
          currencyCode: String(e.currency_code || '').trim(),
          exchangeRate: e.exchange_rate != null && Number.isFinite(Number(e.exchange_rate))
            ? Number(e.exchange_rate)
            : null,
          baseAmount: String(e.currency_code || '').trim()
            ? baseEquivalentFromStoredLine({
                amount: Number(e.amount) || 0,
                currency: e.currency_code,
                baseCurrency: reportCurrency,
                exchangeRate: e.exchange_rate,
              })
            : null,
          paymentMethod: method || 'cash',
          isCash: isCashOut ? true : isCash,
          createdAt,
          enteredById: enteredBy.id,
          enteredByName: enteredBy.name,
        };
      });

      if (ticket !== cashExpenseTicketRef.current) return;
      unified.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      setDailyExpenseRows(unified);

      setKasaLinesForSelectedDate(Array.isArray(cashLines) ? cashLines : []);
      setCashRegisterLedgerLines(
        Array.isArray(ledgerLines) ? ledgerLines : (Array.isArray(cashLines) ? cashLines : []),
      );
      setCashStatusLoadedRangeKey(rangeKey);
    } catch {
      if (ticket !== cashExpenseTicketRef.current) return;
      setDailyExpenseRows([]);
      setKasaLinesForSelectedDate([]);
      setCashRegisterLedgerLines([]);
      setCashStatusLoadedRangeKey(rangeKey);
    }
  }, [ledgerFrom, ledgerTo, reportCurrency]);

  const [deletingExpenseKey, setDeletingExpenseKey] = useState<string | null>(null);
  const [dailyExpenseDetail, setDailyExpenseDetail] = useState<DailyExpenseDetailModel | null>(null);

  const deleteDailyExpenseRow = useCallback(
    async (row: DailyExpenseRow) => {
      const id = String(row.sourceId || '').trim();
      if (!id) {
        toast.error(tm('deleteError') || 'Silinemedi');
        return;
      }
      const ok = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: tm('expenseDeleteConfirm'),
          content: `${row.ficheNo} · ${formatLedgerAmount(row.amount, reportCurrency)}`,
          okText: tm('delete') || 'Sil',
          cancelText: tm('cancel') || 'İptal',
          okButtonProps: { danger: true },
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!ok) return;
      setDeletingExpenseKey(row.key);
      try {
        if (row.sourceKind === 'cash') {
          await deleteKasaIslemi(id);
        } else {
          const deleted = await expenseAPI.delete(id);
          if (!deleted) throw new Error('expense delete failed');
        }
        toast.success(tm('transactionDeleted'));
        await loadCashExpenses();
      } catch (err) {
        console.error('[ReportsModule] Gider satırı silinemedi:', err);
        toast.error(tm('deleteError') || 'Silinemedi');
      } finally {
        setDeletingExpenseKey(null);
      }
    },
    [loadCashExpenses, reportCurrency, tm],
  );

  /** ERP satışları: DB aralığı esas; yükleme bitince boş dizi de geçerli (bellek yedeği yalnızca yükleme sırasında) */
  const erpSalesForReportPeriod = useMemo(() => {
    if (!loadingReportRangeSales) return reportRangeSales;
    if (!sales?.length) return [] as Sale[];
    return sales.filter((s) => {
      const k = localCalendarDateKey(s.date);
      return k >= ledgerFrom && k <= ledgerTo;
    });
  }, [reportRangeSales, sales, ledgerFrom, ledgerTo, loadingReportRangeSales]);

  /** Trend/hedef/müşteri — DB katalog; yedek bellek */
  const effectiveCatalogSales = useMemo(() => {
    if (catalogSales.length > 0) return catalogSales;
    return sales ?? [];
  }, [catalogSales, sales]);

  /** Restoran — Ürün Satış Adedi: kapalı adisyon, tarih aralığı (DB) */
  const [restProductQtyFrom, setRestProductQtyFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [restProductQtyTo, setRestProductQtyTo] = useState(() => localTodayDateKey());
  const [restProductQtyPreset, setRestProductQtyPreset] = useState<ReportDatePreset>('month');
  const [restProductQtyMonthOffset, setRestProductQtyMonthOffset] = useState(0);
  const restProductQtyDateRange = useMemo<ReportDateRangeValue>(
    () => ({
      preset: restProductQtyPreset,
      monthOffset: restProductQtyMonthOffset,
      from: restProductQtyFrom,
      to: restProductQtyTo,
    }),
    [restProductQtyPreset, restProductQtyMonthOffset, restProductQtyFrom, restProductQtyTo],
  );
  const setRestProductQtyDateRange = useCallback((next: ReportDateRangeValue) => {
    setRestProductQtyPreset(next.preset);
    setRestProductQtyMonthOffset(next.monthOffset);
    setRestProductQtyFrom(next.from);
    setRestProductQtyTo(next.to);
  }, []);
  const [restProductQtyRows, setRestProductQtyRows] = useState<
    Array<{ productId: string | null; productName: string; quantity: number; revenue: number }>
  >([]);
  const [loadingRestProductQty, setLoadingRestProductQty] = useState(false);
  const [restProductQtyError, setRestProductQtyError] = useState<string | null>(null);

  /** Günlük satış satırı — fiş önizleme / yetkili silme */
  const [dailyRowReceiptModal, setDailyRowReceiptModal] = useState<DailyUnifiedRow | null>(null);
  const [dailyRowReceiptHtml, setDailyRowReceiptHtml] = useState('');
  const [dailyRowReceiptLoading, setDailyRowReceiptLoading] = useState(false);
  /** Fiş önizleme iframe yüksekliği (tam belge; iç içe HTML hatası düzeltildi) */
  const [dailyRowReceiptPreviewH, setDailyRowReceiptPreviewH] = useState(520);
  /** Mobil: yazdırmadan önce rapor HTML önizlemesi */
  const [reportPrintPreview, setReportPrintPreview] = useState<{ html: string; title: string } | null>(null);

  const [analysisDateFrom, setAnalysisDateFrom] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 11);
    d.setDate(1);
    return localCalendarDateKey(d);
  });
  const [analysisDateTo, setAnalysisDateTo] = useState(() => localTodayDateKey());
  const [analysisDatePreset, setAnalysisDatePreset] = useState<ReportDatePreset>('custom');
  const [analysisMonthOffset, setAnalysisMonthOffset] = useState(0);
  const analysisDateRange = useMemo<ReportDateRangeValue>(
    () => ({
      preset: analysisDatePreset,
      monthOffset: analysisMonthOffset,
      from: analysisDateFrom,
      to: analysisDateTo,
    }),
    [analysisDatePreset, analysisMonthOffset, analysisDateFrom, analysisDateTo],
  );
  const setAnalysisDateRange = useCallback((next: ReportDateRangeValue) => {
    setAnalysisDatePreset(next.preset);
    setAnalysisMonthOffset(next.monthOffset);
    setAnalysisDateFrom(next.from);
    setAnalysisDateTo(next.to);
  }, []);
  const [analysisOrders, setAnalysisOrders] = useState<any[]>([]);
  const [loadingAnalysisOrders, setLoadingAnalysisOrders] = useState(false);
  const [floorNameById, setFloorNameById] = useState<Record<string, string>>({});
  const [analysisModal, setAnalysisModal] = useState<{ kind: AnalysisReportKind; title: string } | null>(null);
  const [paymentTypeDetailCode, setPaymentTypeDetailCode] = useState<PaymentFormCode | null>(null);

  const [beautyServiceFrom, setBeautyServiceFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return localCalendarDateKey(d);
  });
  const [beautyServiceTo, setBeautyServiceTo] = useState(() => localTodayDateKey());
  const [beautyServicePreset, setBeautyServicePreset] = useState<ReportDatePreset>('month');
  const [beautyServiceMonthOffset, setBeautyServiceMonthOffset] = useState(0);
  const beautyServiceDateRange = useMemo<ReportDateRangeValue>(
    () => ({
      preset: beautyServicePreset,
      monthOffset: beautyServiceMonthOffset,
      from: beautyServiceFrom,
      to: beautyServiceTo,
    }),
    [beautyServicePreset, beautyServiceMonthOffset, beautyServiceFrom, beautyServiceTo],
  );
  const setBeautyServiceDateRange = useCallback((next: ReportDateRangeValue) => {
    setBeautyServicePreset(next.preset);
    setBeautyServiceMonthOffset(next.monthOffset);
    setBeautyServiceFrom(next.from);
    setBeautyServiceTo(next.to);
  }, []);
  const [beautySurveyReloadKey, setBeautySurveyReloadKey] = useState(0);
  const [beautyServiceAppointments, setBeautyServiceAppointments] = useState<BeautyAppointment[]>([]);
  const depositRefs = useMemo(() => {
    const map = new Map<string, FicheDepositRef>();
    for (const row of rangeDepositRefs) map.set(row.id, row);
    for (const row of beautyServiceAppointments) {
      const ref = appointmentDepositRef(row);
      if (ref) map.set(ref.id, ref);
    }
    return Array.from(map.values());
  }, [rangeDepositRefs, beautyServiceAppointments]);
  const [beautyServiceSales, setBeautyServiceSales] = useState<BeautySale[]>([]);
  const [beautyProductReturnLines, setBeautyProductReturnLines] = useState<BeautyProductReturnLine[]>([]);
  const [erpServiceBreakdownSales, setErpServiceBreakdownSales] = useState<Sale[]>([]);
  const [erpHizmetSaleIds, setErpHizmetSaleIds] = useState<Set<string>>(() => new Set());
  const [erpServiceCards, setErpServiceCards] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [loadingBeautyServiceReport, setLoadingBeautyServiceReport] = useState(false);
  const [purchasePromoFrom, setPurchasePromoFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return localCalendarDateKey(d);
  });
  const [purchasePromoTo, setPurchasePromoTo] = useState(() => localTodayDateKey());
  const [purchasePromoPreset, setPurchasePromoPreset] = useState<ReportDatePreset>('month');
  const [purchasePromoMonthOffset, setPurchasePromoMonthOffset] = useState(0);
  const purchasePromoDateRange = useMemo<ReportDateRangeValue>(
    () => ({
      preset: purchasePromoPreset,
      monthOffset: purchasePromoMonthOffset,
      from: purchasePromoFrom,
      to: purchasePromoTo,
    }),
    [purchasePromoPreset, purchasePromoMonthOffset, purchasePromoFrom, purchasePromoTo],
  );
  const setPurchasePromoDateRange = useCallback((next: ReportDateRangeValue) => {
    setPurchasePromoPreset(next.preset);
    setPurchasePromoMonthOffset(next.monthOffset);
    setPurchasePromoFrom(next.from);
    setPurchasePromoTo(next.to);
  }, []);
  const [purchasePromoLines, setPurchasePromoLines] = useState<PurchasePromotionReportLine[]>([]);
  const [loadingPurchasePromoReport, setLoadingPurchasePromoReport] = useState(false);
  const [beautyCrmModalAppointment, setBeautyCrmModalAppointment] = useState<BeautyAppointment | null>(null);
  /** Boş = tüm ana kategoriler; aksi halde parent_category / category anahtarı */
  const [beautyMainCategoryFilter, setBeautyMainCategoryFilter] = useState('');
  const [beautySubCategoryFilter, setBeautySubCategoryFilter] = useState('');

  const [beautyStaffTreatmentFrom, setBeautyStaffTreatmentFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return localCalendarDateKey(d);
  });
  const [beautyStaffTreatmentTo, setBeautyStaffTreatmentTo] = useState(() => localTodayDateKey());
  const [beautyStaffTreatmentPreset, setBeautyStaffTreatmentPreset] = useState<ReportDatePreset>('month');
  const [beautyStaffTreatmentMonthOffset, setBeautyStaffTreatmentMonthOffset] = useState(0);
  const beautyStaffTreatmentDateRange = useMemo<ReportDateRangeValue>(
    () => ({
      preset: beautyStaffTreatmentPreset,
      monthOffset: beautyStaffTreatmentMonthOffset,
      from: beautyStaffTreatmentFrom,
      to: beautyStaffTreatmentTo,
    }),
    [beautyStaffTreatmentPreset, beautyStaffTreatmentMonthOffset, beautyStaffTreatmentFrom, beautyStaffTreatmentTo],
  );
  const setBeautyStaffTreatmentDateRange = useCallback((next: ReportDateRangeValue) => {
    setBeautyStaffTreatmentPreset(next.preset);
    setBeautyStaffTreatmentMonthOffset(next.monthOffset);
    setBeautyStaffTreatmentFrom(next.from);
    setBeautyStaffTreatmentTo(next.to);
  }, []);
  const [staffTreatmentReport, setStaffTreatmentReport] = useState<BeautyStaffTreatmentReport | null>(null);
  const [loadingStaffTreatmentReport, setLoadingStaffTreatmentReport] = useState(false);
  /** Boş = tüm ürünler; aksi halde product id */
  const [beautyProductFilterId, setBeautyProductFilterId] = useState('');
  const [beautyProductSearchQuery, setBeautyProductSearchQuery] = useState('');
  const [beautyProductSearchMode, setBeautyProductSearchMode] = useState<BeautyProductReportSearchMode>('all');
  const [beautyProductViewMode, setBeautyProductViewMode] = useState<BeautyProductReportViewMode>('detail');
  const beautyServicesCatalog = useBeautyStore((s) => s.services);
  const beautyCategoryCatalog = useBeautyCategoryCatalog();
  const beautyServiceById = useMemo(() => {
    const m = new Map<string, BeautyService>();
    for (const s of beautyServicesCatalog) {
      const id = String(s.id ?? '').trim();
      if (id) m.set(id, s);
    }
    return m;
  }, [beautyServicesCatalog]);
  const storeProducts = useProductStore((s) => s.products);
  const catalogProducts = storeProducts.length > 0 ? storeProducts : products;
  /** Kategori Analizi / analiz raporları — id/code → ad */
  const [reportCategoryLookup, setReportCategoryLookup] = useState<AnalysisCategoryLookupRow[]>([]);
  const analysisServiceKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const s of beautyServicesCatalog) {
      const id = String(s.id ?? '').trim().toLowerCase();
      if (id) keys.add(id);
    }
    for (const c of erpServiceCards) {
      const id = String(c.id ?? '').trim().toLowerCase();
      const code = String(c.code ?? '').trim().toLowerCase();
      if (id) keys.add(id);
      if (code) keys.add(code);
    }
    return keys;
  }, [beautyServicesCatalog, erpServiceCards]);

  useEffect(() => {
    let cancelled = false;
    void userAPI.getAll().then((users) => {
      if (cancelled) return;
      const m = new Map<string, string>();
      for (const u of users) {
        const name = displayUserCashierName({ full_name: u.full_name, username: u.username });
        if (u.id && name && !isPlaceholderCashierName(name)) m.set(String(u.id), name);
      }
      setUserNameById(m);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const beautyMainCategoryOptions = useMemo(() => {
    const keys = new Set<string>();
    for (const s of beautyServicesCatalog) {
      if (s.is_active === false) continue;
      keys.add(beautyServiceMainKey(s));
    }
    return [...keys]
      .map((k) => ({
        value: k,
        label: beautyReportCategoryLabel(k, beautyCategoryCatalog.length ? beautyCategoryCatalog : reportCategoryLookup),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
  }, [beautyServicesCatalog, beautyCategoryCatalog, reportCategoryLookup]);

  const beautySubCategoryOptions = useMemo(() => {
    if (!beautyMainCategoryFilter) return [];
    const keys = new Set<string>();
    for (const s of beautyServicesCatalog) {
      if (s.is_active === false) continue;
      if (beautyServiceMainKey(s) !== beautyMainCategoryFilter) continue;
      keys.add(beautyServiceSubKey(s));
    }
    return [...keys]
      .map((k) => ({
        value: k,
        label: beautyReportCategoryLabel(k, beautyCategoryCatalog.length ? beautyCategoryCatalog : reportCategoryLookup),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
  }, [beautyServicesCatalog, beautyMainCategoryFilter, beautyCategoryCatalog, reportCategoryLookup]);

  useEffect(() => {
    setBeautySubCategoryFilter('');
  }, [beautyMainCategoryFilter]);

  const appointmentMatchesMainCategory = useCallback(
    (apt: BeautyAppointment) => {
      if (!beautyMainCategoryFilter && !beautySubCategoryFilter) return true;
      const svc = beautyServicesCatalog.find((s) => String(s.id) === String(apt.service_id ?? ''));
      if (!svc) return false;
      if (beautyMainCategoryFilter && beautyServiceMainKey(svc) !== beautyMainCategoryFilter) return false;
      if (beautySubCategoryFilter && beautyServiceSubKey(svc) !== beautySubCategoryFilter) return false;
      return true;
    },
    [beautyMainCategoryFilter, beautySubCategoryFilter, beautyServicesCatalog],
  );

  const reloadStaffTreatmentReport = useCallback((): Promise<void> => {
    if (businessType !== 'beauty' || selectedTab !== 'beauty-staff-treatment-report' || !selectedFirm) {
      return Promise.resolve();
    }
    setLoadingStaffTreatmentReport(true);
    return beautyService
      .getStaffTreatmentReport(beautyStaffTreatmentFrom, beautyStaffTreatmentTo)
      .then((r) => setStaffTreatmentReport(r))
      .catch((err: unknown) => {
        console.error('[ReportsModule] Personel shot/derece raporu:', err);
        setStaffTreatmentReport(null);
      })
      .finally(() => setLoadingStaffTreatmentReport(false));
  }, [businessType, selectedTab, selectedFirm, beautyStaffTreatmentFrom, beautyStaffTreatmentTo]);

  const loadBeautyServicesCatalog = useBeautyStore((s) => s.loadServices);

  useEffect(() => {
    let cancelled = false;
    void loadReportMenuParams().then((p) => {
      if (!cancelled) setReportMenuParams(p);
    });
    const unsub = subscribeReportMenuParams((p) => setReportMenuParams(p));
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  useEffect(() => {
    const preferred = [
      businessType === 'beauty' ? 'beauty-service-report' : '',
      businessType === 'restaurant' ? 'product-reports' : '',
      'daily',
    ].filter(Boolean);
    const fallbackTab = (firstPermittedReportTabKey(hasPermission, preferred)
      || (businessType === 'beauty' ? 'beauty-service-report' : 'daily')) as ReportTab;
    if (reportPermissionIdForTab(selectedTab) && !canViewReportTab(hasPermission, selectedTab)) {
      if (selectedTab !== fallbackTab) setSelectedTab(fallbackTab);
      return;
    }
    if (
      isBeautySurveyReportTab(selectedTab)
      && !isBeautySurveyReportVisible(selectedTab, reportMenuParams, canAccessSurveys)
    ) {
      if (selectedTab !== fallbackTab) setSelectedTab(fallbackTab);
      return;
    }
    // initialReportTab ile açılan sekmeleri koruyoruz (örn. anket sonuç raporu butonu)
    if (initialReportTab && selectedTab === initialReportTab) {
      return;
    }
    // Her zaman görünür güzellik raporları için yönlendirme yapma
    if (ALWAYS_VISIBLE_BEAUTY_REPORTS.has(selectedTab)) {
      return;
    }
    if (
      REPORT_TABS_HIDDEN_FROM_MENU.has(selectedTab) ||
      isReportTabHiddenByParams(selectedTab, reportMenuParams)
    ) {
      if (selectedTab !== fallbackTab) setSelectedTab(fallbackTab);
    }
  }, [selectedTab, reportMenuParams, businessType, initialReportTab, canAccessSurveys, hasPermission]);

  const reloadBeautyServiceReport = useCallback((): Promise<void> => {
    const isServiceReportTab = selectedTab === 'beauty-service-report';
    const isOtherBeautyReportTab =
      selectedTab === 'beauty-cancelled-report' ||
      selectedTab === 'beauty-appointment-product-report' ||
      selectedTab === 'beauty-commission-report';

    if (!selectedFirm) {
      return Promise.resolve();
    }

    if (isServiceReportTab && businessType !== 'beauty') {
      setLoadingBeautyServiceReport(true);
      return (async () => {
        try {
          const { salesAPI } = await import('../../services/api/sales');
          const { serviceAPI } = await import('../../services/serviceAPI');
          const [source, cards] = await Promise.all([
            salesAPI.getServiceBreakdownSource(beautyServiceFrom, beautyServiceTo),
            serviceAPI.getAll(),
          ]);
          setErpServiceBreakdownSales(source.sales);
          setErpHizmetSaleIds(source.hizmetSaleIds);
          void rememberDepositRefs(beautyServiceFrom, beautyServiceTo);
          setErpServiceCards(
            cards.map((c) => ({
              id: String(c.id ?? ''),
              code: String(c.code ?? ''),
              name: String(c.name ?? ''),
            })),
          );
          setBeautyServiceAppointments([]);
          setBeautyServiceSales([]);
          setBeautyProductReturnLines([]);
        } catch (err) {
          console.error('[ReportsModule] Hizmet bazlı rapor (ERP):', err);
          setErpServiceBreakdownSales([]);
          setErpHizmetSaleIds(new Set());
        } finally {
          setLoadingBeautyServiceReport(false);
        }
      })();
    }

    if (businessType !== 'beauty' || (!isServiceReportTab && !isOtherBeautyReportTab)) {
      return Promise.resolve();
    }
    setLoadingBeautyServiceReport(true);
    const wantProductReturns = selectedTab === 'beauty-appointment-product-report';
    return Promise.allSettled([
      beautyService.getAppointmentsInRange(beautyServiceFrom, beautyServiceTo),
      beautyService.getSalesWithItemsForExportRange(beautyServiceFrom, beautyServiceTo),
      wantProductReturns
        ? beautyService.getProductSalesReturnLines(beautyServiceFrom, beautyServiceTo)
        : Promise.resolve([] as BeautyProductReturnLine[]),
    ])
      .then(([appointmentsResult, salesResult, returnsResult]) => {
        if (appointmentsResult.status === 'fulfilled') {
          setBeautyServiceAppointments(Array.isArray(appointmentsResult.value) ? appointmentsResult.value : []);
        } else {
          setBeautyServiceAppointments([]);
        }

        if (salesResult.status === 'fulfilled') {
          setBeautyServiceSales(Array.isArray(salesResult.value) ? salesResult.value : []);
        } else {
          setBeautyServiceSales([]);
        }
        if (wantProductReturns && returnsResult.status === 'fulfilled') {
          setBeautyProductReturnLines(Array.isArray(returnsResult.value) ? returnsResult.value : []);
        } else {
          setBeautyProductReturnLines([]);
        }
        setErpServiceBreakdownSales([]);
        setErpHizmetSaleIds(new Set());
      })
      .finally(() => setLoadingBeautyServiceReport(false));
  }, [businessType, selectedTab, selectedFirm, beautyServiceFrom, beautyServiceTo, rememberDepositRefs]);

  const reloadPurchasePromoReport = useCallback((): Promise<void> => {
    if (selectedTab !== 'purchase-promotion-report' || !selectedFirm) {
      return Promise.resolve();
    }
    setLoadingPurchasePromoReport(true);
    return (async () => {
      try {
        const { invoicesAPI } = await import('../../services/api/invoices');
        const rows = await invoicesAPI.getPurchasePromotionReport(purchasePromoFrom, purchasePromoTo, {
          firmNr: selectedFirm.logicalref,
        });
        setPurchasePromoLines(Array.isArray(rows) ? rows : []);
      } catch (err) {
        console.error('[ReportsModule] Alış promosyon raporu:', err);
        setPurchasePromoLines([]);
      } finally {
        setLoadingPurchasePromoReport(false);
      }
    })();
  }, [selectedTab, selectedFirm, purchasePromoFrom, purchasePromoTo]);

  const purchasePromoSummary = useMemo(
    () => summarizePurchasePromotionReport(purchasePromoLines),
    [purchasePromoLines],
  );

  const getBusinessConfig = () => {
    switch (businessType) {
      case 'market':
        return {
          color: '#10b981',
          lightColor: '#ecfdf5',
          icon: <ShoppingCart className="text-white w-5 h-5" />,
          title: tm('marketAutomation'),
          groupLabel: tm('marketSpecial')
        };
      case 'restaurant':
        return {
          color: '#f59e0b',
          lightColor: '#fffbeb',
          icon: <BarChart3 className="text-white w-5 h-5" />,
          title: tm('reportsAnalysis'),
          groupLabel: tm('restaurantSpecial')
        };
      case 'beauty':
        return {
          color: '#ec4899',
          lightColor: '#fdf2f8',
          icon: <User className="text-white w-5 h-5" />,
          title: tm('beautyCenter'),
          groupLabel: tm('beautySpecial')
        };
      default:
        return {
          color: '#2563eb',
          lightColor: '#eff6ff',
          icon: <BarChart3 className="text-white w-5 h-5" />,
          title: tm('retailSales'),
          groupLabel: tm('storeSpecial')
        };
    }
  };

  const bizConfig = getBusinessConfig();
  const { token } = theme.useToken();

  const loadProducts = useProductStore((s) => s.loadProducts);
  const stockReportLoading = useProductStore((s) => s.isLoading);
  const reportCustomers = useCustomerStore((s) => s.customers);

  // Stok raporlarında ürünleri DB’den tazele (isim/stok mağaza cache’inden sapmasın)
  useEffect(() => {
    if (
      selectedTab === 'stock-status' ||
      selectedTab === 'stock-aging' ||
      selectedTab === 'stock-turnover' ||
      selectedTab === 'stock-abc' ||
      selectedTab === 'beauty-appointment-product-report'
    ) {
      void loadProducts(true);
    }
  }, [selectedTab, loadProducts]);

  // Stok değeri — alış satırlarından ağırlıklı ortalama birim maliyet (satış fiyatı değil)
  useEffect(() => {
    if (selectedTab !== 'stock-status' && selectedTab !== 'stock-abc') return;
    let cancelled = false;
    setAvgCostLoading(true);
    void (async () => {
      try {
        const { fetchWeightedAverageUnitCosts } = await import('../../services/weightedAverageUnitCost');
        const maps = await fetchWeightedAverageUnitCosts({
          firmNr: selectedFirm?.firm_nr,
          periodNr: selectedPeriod?.nr,
        });
        if (cancelled) return;
        setAvgCostByProductId(maps.byProductId);
        setAvgCostByCode(maps.byCode);
      } catch (err) {
        console.error('[ReportsModule] weighted avg unit cost failed', err);
        if (!cancelled) {
          setAvgCostByProductId(new Map());
          setAvgCostByCode(new Map());
        }
      } finally {
        if (!cancelled) setAvgCostLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedTab, selectedFirm?.firm_nr, selectedPeriod?.nr]);

  const mapExpiringPurchaseToReportRow = useCallback((
    item: ExpiringPurchaseItem,
    card?: {
      specialCode?: string;
      specialCode1?: string;
      specialCode2?: string;
      specialCode3?: string;
      specialCode4?: string;
      specialCode5?: string;
      specialCode6?: string;
      brand?: string;
      group?: string;
      category?: string;
    },
  ) => ({
    id: `${item.productId || item.itemCode}|${item.expiryDate}|${item.batchNo || ''}|${item.saleItemId || item.invoiceId || ''}`,
    product_code: item.itemCode || '-',
    product_name: item.itemName || '-',
    special_code: card?.specialCode1 || card?.specialCode || '',
    special_code_1: card?.specialCode1 || card?.specialCode || '',
    special_code_2: card?.specialCode2 || '',
    special_code_3: card?.specialCode3 || '',
    special_code_4: card?.specialCode4 || '',
    special_code_5: card?.specialCode5 || '',
    special_code_6: card?.specialCode6 || '',
    brand: card?.brand || '',
    group: card?.group || '',
    category: card?.category || '',
    lot_no: item.batchNo || '',
    serial_no: '',
    warehouse_name: '-',
    available_quantity: Number(item.quantity) || 0,
    expiry_date: item.expiryDate,
    // Fatura satırı `unitPrice` snapshot'ı yerine ürünün tüm aktif alış
    // faturalarının ağırlıklı ortalama net birim maliyeti
    // (SUM(net)/SUM(qty)). Fatura güncellendiğinde/indirim değiştiğinde
    // anında yenilenir; snapshot tutmaz. Boşsa fallback olarak satır
    // birim fiyatı kullanılır.
    unit_cost: (item.weightedAvgUnitCost != null && item.weightedAvgUnitCost > 0)
      ? item.weightedAvgUnitCost
      : Number(item.unitPrice) || 0,
  }), []);

  // SKT Yaklaşanlar: ürün kartı + alış satırı + lot (süresi geçmiş + sonraki N gün)
  useEffect(() => {
    if (selectedTab === 'expiring-products' && selectedFirm?.id) {
      setLoadingExpiring(true);
      Promise.all([
        expiryReportsAPI.getExpiringPurchaseItems(expiringDays, { includeExpired: true }),
        productAPI.getAllForReports({ firmNr: selectedFirm?.firm_nr }).catch(() => []),
      ])
        .then(([data, products]) => {
          const byId = new Map(products.map((p) => [String(p.id), p]));
          const byCode = new Map(
            products.filter((p) => p.code).map((p) => [String(p.code), p]),
          );
          setExpiringProducts(
            Array.isArray(data)
              ? data.map((item) => {
                  const p =
                    byId.get(String(item.productId || '')) ||
                    byCode.get(String(item.itemCode || ''));
                  return mapExpiringPurchaseToReportRow(item, productCardReportFields(p));
                })
              : [],
          );
          setLoadingExpiring(false);
        })
        .catch((error: unknown) => {
          console.error('Error fetching expiring products:', error);
          setExpiringProducts([]);
          setLoadingExpiring(false);
        });
    }
  }, [selectedTab, selectedFirm, expiringDays, selectedFirm?.id, selectedFirm?.firm_nr, mapExpiringPurchaseToReportRow]);

  const loadRestOrdersForSelectedDate = useCallback(() => {
    if (businessType !== 'restaurant' || !selectedFirm) {
      return Promise.resolve();
    }
    setLoadingOrders(true);
    const fromDate = movementFrom + 'T00:00:00Z';
    const toDate = movementTo + 'T23:59:59Z';
    return RestaurantService.getOrderHistory({
      fromDate,
      toDate,
      status: 'closed',
      dateField: 'closed_at',
    })
      .then((data: any) => {
        setRestOrders(Array.isArray(data) ? data : []);
      })
      .catch((err: any) => {
        console.error('[ReportsModule] Error fetching rest orders:', err);
        setRestOrders([]);
      })
      .finally(() => {
        setLoadingOrders(false);
      });
  }, [businessType, movementFrom, movementTo, selectedFirm]);

  const loadAnalysisRangeSales = useCallback(async () => {
    try {
      const { salesAPI } = await import('../../services/api/sales');
      const [rows] = await Promise.all([
        salesAPI.getByDateRange(analysisDateFrom, analysisDateTo),
        rememberDepositRefs(analysisDateFrom, analysisDateTo),
      ]);
      setAnalysisRangeSales(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error('[ReportsModule] Analiz dönemi satışları yüklenemedi:', err);
      setAnalysisRangeSales([]);
    }
  }, [analysisDateFrom, analysisDateTo, rememberDepositRefs]);

  const loadCatalogSales = useCallback(async () => {
    try {
      const { salesAPI } = await import('../../services/api/sales');
      const todayKey = localTodayDateKey();
      const d = new Date(`${todayKey}T12:00:00`);
      d.setMonth(d.getMonth() - 12);
      d.setDate(1);
      const fromKey = localCalendarDateKey(d);
      const rows = await salesAPI.getByDateRange(fromKey, todayKey);
      setCatalogSales(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error('[ReportsModule] Katalog satışları yüklenemedi:', err);
      setCatalogSales([]);
    }
  }, []);

  useEffect(() => {
    void loadReportRangeSales();
    void loadCatalogSales();
  }, [loadReportRangeSales, loadCatalogSales, selectedFirm?.firm_nr]);

  const activeRankFrom = selectedTab === 'top-products'
    ? topRankRange.from
    : selectedTab === 'category-analysis'
      ? categoryRankRange.from
      : '';
  const activeRankTo = selectedTab === 'top-products'
    ? topRankRange.to
    : selectedTab === 'category-analysis'
      ? categoryRankRange.to
      : '';
  const rankRequestKey = `${selectedTab}|${businessType}|${activeRankFrom}|${activeRankTo}|${selectedFirm?.firm_nr ?? ''}`;
  const rankViewReady =
    (selectedTab === 'category-analysis' || selectedTab === 'top-products')
    && !loadingRankRange
    && rankLoadedKey === rankRequestKey;

  useEffect(() => {
    if (selectedTab !== 'category-analysis' && selectedTab !== 'top-products') return;
    void loadActiveRankReport(selectedTab, activeRankFrom, activeRankTo);
  }, [selectedTab, activeRankFrom, activeRankTo, loadActiveRankReport]);

  const refreshAllReportsData = useCallback(async () => {
    setRefreshingReports(true);
    try {
      const { useSaleStore } = await import('../../store');
      const tasks: Promise<unknown>[] = [
        loadReportRangeSales(),
        useSaleStore.getState().loadSales(500),
        loadCatalogSales(),
        loadCashExpenses(),
        loadProducts(true),
      ];
      if (businessType === 'restaurant') {
        tasks.push(loadRestOrdersForSelectedDate());
      }
      if (selectedTab === 'category-analysis' || selectedTab === 'top-products') {
        const range = selectedTab === 'top-products' ? topRankRange : categoryRankRange;
        tasks.push(loadActiveRankReport(selectedTab, range.from, range.to));
      }
      tasks.push(loadComparisonSales());
      if (businessType !== 'restaurant') {
        tasks.push(loadAnalysisRangeSales());
      }
      if (
        selectedTab === 'beauty-service-report' ||
        (businessType === 'beauty' &&
          (selectedTab === 'beauty-cancelled-report' ||
            selectedTab === 'beauty-appointment-product-report' ||
            selectedTab === 'beauty-commission-report'))
      ) {
        tasks.push(reloadBeautyServiceReport());
      }
      if (selectedTab === 'purchase-promotion-report') {
        tasks.push(reloadPurchasePromoReport());
      }
      if (selectedTab === 'expiring-products' && selectedFirm?.id) {
        tasks.push(
          Promise.all([
            expiryReportsAPI.getExpiringPurchaseItems(expiringDays, { includeExpired: true }),
            productAPI.getAllForReports({ firmNr: selectedFirm?.firm_nr }).catch(() => []),
          ])
            .then(([data, products]) => {
              const byId = new Map(products.map((p) => [String(p.id), p]));
              const byCode = new Map(
                products.filter((p) => p.code).map((p) => [String(p.code), p]),
              );
              setExpiringProducts(
                Array.isArray(data)
                  ? data.map((item) => {
                      const p =
                        byId.get(String(item.productId || '')) ||
                        byCode.get(String(item.itemCode || ''));
                      return mapExpiringPurchaseToReportRow(item, productCardReportFields(p));
                    })
                  : [],
              );
            })
            .catch(() => setExpiringProducts([])),
        );
      }
      await Promise.all(tasks);
      setLastReportRefreshAt(new Date());
      toast.success(tm('reportsDataRefreshed'));
    } catch (e) {
      console.error('[ReportsModule] refreshAllReportsData:', e);
      toast.error(tm('reportsRefreshFailed'));
    } finally {
      setRefreshingReports(false);
    }
  }, [
    businessType,
    categoryRankRange,
    expiringDays,
    loadActiveRankReport,
    loadAnalysisRangeSales,
    loadCashExpenses,
    loadCatalogSales,
    loadComparisonSales,
    loadProducts,
    loadReportRangeSales,
    loadRestOrdersForSelectedDate,
    mapExpiringPurchaseToReportRow,
    reloadBeautyServiceReport,
    reloadPurchasePromoReport,
    selectedFirm?.id,
    selectedTab,
    tm,
    topRankRange,
  ]);

  // Fetch Restaurant Orders (günlük rapor + iptal sonrası tazeleme)
  useEffect(() => {
    void loadRestOrdersForSelectedDate();
  }, [loadRestOrdersForSelectedDate]);

  // Gün sonu / kasa durumu / Z raporu için: seçili gün gider toplamları
  useEffect(() => {
    void loadCashExpenses();
  }, [loadCashExpenses, selectedTab, selectedFirm?.firm_nr]);

  useEffect(() => {
    if (selectedTab === 'comparison') {
      void loadComparisonSales();
    }
  }, [selectedTab, loadComparisonSales, comparisonPeriod]);

  // 2026-10-21 kullanıcı talebi: Günlük raporda otomatik yenileme KAPALI.
  // Veri yalnızca kullanıcının "Yenile" butonuna basmasıyla güncellenecek;
  // 30 saniyede bir yapılan refreshAllReportsData çağrısı kaldırıldı.
  useEffect(() => {
    if (selectedTab !== 'daily') return;
    return undefined;
  }, [selectedTab]);

  useEffect(() => {
    if (selectedTab === 'analysis' && businessType !== 'restaurant') {
      void loadAnalysisRangeSales();
    }
  }, [selectedTab, businessType, loadAnalysisRangeSales, analysisDateFrom, analysisDateTo]);

  // Restoran — Ürün Satış Adedi (ürün raporları sekmesi)
  useEffect(() => {
    if (selectedTab !== 'product-reports' || businessType !== 'restaurant' || !selectedFirm) {
      return;
    }
    let cancelled = false;
    setLoadingRestProductQty(true);
    setRestProductQtyError(null);
    RestaurantService.getProductSalesByClosedDateRange(restProductQtyFrom, restProductQtyTo)
      .then((data) => {
        if (!cancelled) setRestProductQtyRows(Array.isArray(data) ? data : []);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setRestProductQtyRows([]);
          setRestProductQtyError(e instanceof Error ? e.message : String(e));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRestProductQty(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTab, businessType, selectedFirm, restProductQtyFrom, restProductQtyTo]);

  // Dönem karşılaştırması: restoranda ERP fişi yoksa kapalı adisyonları dönem aralığında çek
  useEffect(() => {
    if (selectedTab !== 'comparison' || businessType !== 'restaurant' || !selectedFirm) {
      setComparisonOrders([]);
      setLoadingComparisonOrders(false);
      return;
    }
    const todayKey = localTodayDateKey();
    const w = buildComparisonWindows(comparisonPeriod, todayKey);
    const salesInUnion = comparisonSales.length > 0
      ? comparisonSales
      : (sales || []).filter((s) => {
          const k = localCalendarDateKey(s.date);
          return k >= w.previousFrom && k <= w.currentTo;
        });
    if (salesInUnion.length > 0) {
      setComparisonOrders([]);
      setLoadingComparisonOrders(false);
      return;
    }
    setLoadingComparisonOrders(true);
    const fromDate = `${w.previousFrom}T00:00:00.000Z`;
    const toDate = `${w.currentTo}T23:59:59.999Z`;
    RestaurantService.getOrderHistory({
      fromDate,
      toDate,
      status: 'closed',
      dateField: 'closed_at',
    })
      .then((data: any) => setComparisonOrders(Array.isArray(data) ? data : []))
      .catch(() => setComparisonOrders([]))
      .finally(() => setLoadingComparisonOrders(false));
  }, [selectedTab, businessType, selectedFirm, comparisonPeriod, comparisonSales, sales]);

  useEffect(() => {
    if (selectedTab !== 'analysis') {
      setAnalysisModal(null);
      return;
    }
    if (!selectedFirm || businessType !== 'restaurant') {
      setAnalysisOrders([]);
      setLoadingAnalysisOrders(false);
      return;
    }
    setLoadingAnalysisOrders(true);
    const fromDate = `${analysisDateFrom}T00:00:00.000Z`;
    const toDate = `${analysisDateTo}T23:59:59.999Z`;
    Promise.all([
      RestaurantService.getOrderHistory({ fromDate, toDate, status: 'closed' }),
      RestaurantService.getFloors(),
    ])
      .then(([orders, floors]) => {
        setAnalysisOrders(Array.isArray(orders) ? orders : []);
        const m: Record<string, string> = {};
        for (const f of floors || []) {
          if (f?.id != null) m[String(f.id)] = String(f.name ?? f.id);
        }
        setFloorNameById(m);
      })
      .catch((err: unknown) => {
        console.error('[ReportsModule] Analiz siparişleri yüklenemedi:', err);
        setAnalysisOrders([]);
      })
      .finally(() => setLoadingAnalysisOrders(false));
  }, [selectedTab, businessType, selectedFirm, analysisDateFrom, analysisDateTo]);

  useEffect(() => {
    reloadBeautyServiceReport();
  }, [reloadBeautyServiceReport]);

  useEffect(() => {
    void reloadPurchasePromoReport();
  }, [reloadPurchasePromoReport]);

  useEffect(() => {
    void reloadStaffTreatmentReport();
  }, [reloadStaffTreatmentReport]);

  useEffect(() => {
    const needsBeautyCatalog =
      selectedTab === 'category-analysis' ||
      selectedTab === 'analysis' ||
      (businessType === 'beauty' &&
        (selectedTab === 'beauty-service-report' ||
          selectedTab === 'beauty-cancelled-report' ||
          selectedTab === 'beauty-appointment-product-report' ||
          selectedTab === 'beauty-commission-report'));
    if (!needsBeautyCatalog) return;
    void loadBeautyServicesCatalog();
  }, [businessType, selectedTab, loadBeautyServicesCatalog]);

  useEffect(() => {
    const needsCategoryNames =
      selectedTab === 'category-analysis' ||
      selectedTab === 'analysis' ||
      (businessType === 'beauty' &&
        (selectedTab === 'beauty-service-report' ||
          selectedTab === 'beauty-cancelled-report' ||
          selectedTab === 'beauty-appointment-product-report'));
    if (!needsCategoryNames) return;
    let cancelled = false;
    void import('../../services/api/masterData')
      .then(({ categoryAPI }) => categoryAPI.getCatalogForLabels())
      .then((rows) => {
        if (cancelled) return;
        setReportCategoryLookup(
          (Array.isArray(rows) ? rows : []).map((c: { id?: string; code?: string; name?: string }) => ({
            id: String(c.id ?? '').trim(),
            code: String(c.code ?? '').trim(),
            name: String(c.name ?? '').trim(),
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setReportCategoryLookup([]);
      });
    return () => {
      cancelled = true;
    };
  }, [businessType, selectedTab, selectedFirm?.firm_nr]);

  const beautyServiceGrouped = useMemo(() => {
    const rows = beautyServiceAppointments.filter((a) => {
      // Bug 26 — Yalnızca tamamlanmış randevular raporlara yansır.
      // Tamamlanmamış (scheduled/confirmed/pre_paid/in_progress/cancelled/no_show)
      // satırlar ciro/performans verisinden Hariç.
      if (!isCompletedAppointmentStatus(a.status)) return false;
      if (beautyMainCategoryFilter && !appointmentMatchesMainCategory(a)) return false;
      return true;
    });
    const map = new Map<string, BeautyAppointment[]>();
    for (const a of rows) {
      const name = (a.service_name && String(a.service_name).trim()) || '—';
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(a);
    }
    for (const arr of map.values()) {
      arr.sort((x, y) => {
        const dx = String(x.date ?? x.appointment_date ?? '');
        const dy = String(y.date ?? y.appointment_date ?? '');
        if (dx !== dy) return dx.localeCompare(dy);
        return String(x.time ?? x.appointment_time ?? '').localeCompare(String(y.time ?? y.appointment_time ?? ''));
      });
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'tr'))
      .map(([serviceName, items]) => ({
        serviceName,
        items,
        sum: items.reduce((s, it) => s + Number(it.total_price ?? 0), 0),
      }));
  }, [beautyServiceAppointments, beautyMainCategoryFilter, beautySubCategoryFilter, appointmentMatchesMainCategory]);

  const erpServiceBreakdownGrouped = useMemo(
    () =>
      buildErpServiceBreakdownGroups(
        erpServiceBreakdownSales.map((sale) => ({
          ...sale,
          items: foldedErpSaleItems(sale, depositRefs),
        })),
        catalogProducts,
        erpServiceCards,
        beautyServiceFrom,
        beautyServiceTo,
        erpHizmetSaleIds,
      ),
    [
      erpServiceBreakdownSales,
      depositRefs,
      catalogProducts,
      erpServiceCards,
      beautyServiceFrom,
      beautyServiceTo,
      erpHizmetSaleIds,
    ],
  );

  const serviceBreakdownGrouped = businessType === 'beauty' ? beautyServiceGrouped : erpServiceBreakdownGrouped;

  const beautyDepositShareById = useMemo(() => {
    if (businessType !== 'beauty') return new Map<string, number>();
    const completed = beautyServiceAppointments.filter((a) => isCompletedAppointmentStatus(a.status));
    return allocateBeautyVisitDeposits(completed);
  }, [businessType, beautyServiceAppointments]);

  const beautyReceiptByAppointmentId = useMemo(
    () => beautySaleReceiptByAppointmentId(beautyServiceSales),
    [beautyServiceSales],
  );

  const serviceBreakdownFlatRows = useMemo((): ServiceBreakdownFlatRow[] => {
    const rows: ServiceBreakdownFlatRow[] = [];
    for (const g of serviceBreakdownGrouped) {
      for (const item of g.items) {
        if (businessType === 'beauty') {
          const a = item as BeautyAppointment;
          const cats = resolveBeautyServiceCategoryLabels(
            a.service_id,
            beautyServiceById,
            beautyCategoryCatalog.length ? beautyCategoryCatalog : reportCategoryLookup,
          );
          const rawDeposit = Number((a as BeautyAppointment & { deposit_amount?: number }).deposit_amount ?? 0);
          const depositShare = beautyDepositShareById.get(String(a.id ?? '')) ?? rawDeposit;
          const money = beautyServiceReportLineMoney(a.total_price ?? 0, depositShare);
          rows.push({
            id: String(a.id ?? `${g.serviceName}-${rows.length}`),
            serviceName: g.serviceName,
            categoryName: cats.categoryName,
            subCategoryName: cats.subCategoryName,
            date: String(a.date ?? a.appointment_date ?? ''),
            time: String(a.time ?? a.appointment_time ?? ''),
            customerName: String(a.customer_name ?? '').trim() || '—',
            staffName: String(a.specialist_name ?? a.staff_name ?? '').trim() || '—',
            deviceName: String(a.device_name ?? '').trim() || '—',
            receiptNumber: resolveBeautyAppointmentReceiptNumber(a, beautyReceiptByAppointmentId) || '—',
            amount: money.amount,
            depositAmount: money.depositAmount,
            lineTotal: money.lineTotal,
            appointment: a,
          });
        } else {
          const a = item as ErpServiceBreakdownLine;
          rows.push({
            id: a.id,
            serviceName: a.serviceName || g.serviceName,
            categoryName: '—',
            subCategoryName: '—',
            date: a.date,
            time: '',
            customerName: a.customerName,
            staffName: a.staffName,
            deviceName: a.deviceName,
            receiptNumber: a.receiptNumber,
            amount: a.amount,
            depositAmount: 0, // ERP'de depozito alanı yok
            lineTotal: a.amount,
          });
        }
      }
    }
    return rows;
  }, [serviceBreakdownGrouped, businessType, beautyServiceById, beautyDepositShareById, reportCategoryLookup, beautyCategoryCatalog, beautyReceiptByAppointmentId]);

  /** Randevu iptalleri — flat DevEx satırları (ciro raporundan ayrı; ödeme alınmış olsa bile) */
  const beautyCancelledAppointmentRows = useMemo((): BeautyCancelledAppointmentRow[] => {
    const rows = beautyServiceAppointments.filter((a) => {
      const st = String(a.status ?? '').toLowerCase();
      if (st !== 'cancelled') return false;
      if (beautyMainCategoryFilter && !appointmentMatchesMainCategory(a)) return false;
      return true;
    });
    return rows
      .map((a) => {
        const cats = resolveBeautyServiceCategoryLabels(
          a.service_id,
          beautyServiceById,
          beautyCategoryCatalog.length ? beautyCategoryCatalog : reportCategoryLookup,
        );
        return {
          id: String(a.id ?? ''),
          serviceName: (a.service_name && String(a.service_name).trim()) || '—',
          categoryName: cats.categoryName,
          subCategoryName: cats.subCategoryName,
          date: String(a.date ?? a.appointment_date ?? ''),
          time: String(a.time ?? a.appointment_time ?? ''),
          customerName: String(a.customer_name ?? '').trim() || '—',
          staffName: String(a.specialist_name ?? a.staff_name ?? '').trim() || '—',
          deviceName: String(a.device_name ?? '').trim() || '—',
          amount: Number(a.total_price ?? 0),
          appointment: a,
        };
      })
      .sort((x, y) => {
        if (x.serviceName !== y.serviceName) return x.serviceName.localeCompare(y.serviceName, 'tr');
        if (x.date !== y.date) return x.date.localeCompare(y.date);
        return x.time.localeCompare(y.time);
      });
  }, [
    beautyServiceAppointments,
    beautyMainCategoryFilter,
    beautySubCategoryFilter,
    appointmentMatchesMainCategory,
    beautyServiceById,
    beautyCategoryCatalog,
    reportCategoryLookup,
  ]);

  /** İptal edilen ödemeler — Z iptal durumu ile aynı: cancelled / canceled / void. İade ayrı satırdır. */
  const beautyCancelledPaymentRows = useMemo((): BeautyCancelledPaymentRow[] => {
    return (beautyServiceSales || [])
      .filter((s) => {
        if (!isCancelledBeautyPaymentStatus((s as { payment_status?: string }).payment_status)) return false;
        if (beautyMainCategoryFilter || beautySubCategoryFilter) {
          const items = Array.isArray(s.items) ? s.items : [];
          const hasService = items.some((it) => {
            if (String(it.item_type ?? '').toLowerCase() !== 'service') return false;
            const svc = beautyServicesCatalog.find((x) => String(x.id) === String(it.item_id ?? ''));
            if (!svc) return false;
            if (beautyMainCategoryFilter && beautyServiceMainKey(svc) !== beautyMainCategoryFilter) return false;
            if (beautySubCategoryFilter && beautyServiceSubKey(svc) !== beautySubCategoryFilter) return false;
            return true;
          });
          if (!hasService) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
      .map((s) => ({
        id: String(s.id ?? ''),
        date: String(s.created_at ?? ''),
        customerName: String(s.customer_name ?? '').trim() || '—',
        paymentMethod: String(s.payment_method ?? '').trim() || '—',
        amount: beautyCancelledSaleGross(s),
      }));
  }, [beautyServiceSales, beautyMainCategoryFilter, beautySubCategoryFilter, beautyServicesCatalog]);

  /** Z iptal tutarı ile aynı baz: iptal fiş brütü. İade/refunded ve tahsilatsız randevu girmez. */
  const beautyCancelledSaleAmount = useMemo(() => {
    return (beautyServiceSales || []).reduce((sum, s) => {
      if (!isCancelledBeautyPaymentStatus((s as { payment_status?: string }).payment_status)) return sum;
      if (beautyMainCategoryFilter || beautySubCategoryFilter) {
        const items = Array.isArray(s.items) ? s.items : [];
        const hasService = items.some((it) => {
          if (String(it.item_type ?? '').toLowerCase() !== 'service') return false;
          const svc = beautyServicesCatalog.find((x) => String(x.id) === String(it.item_id ?? ''));
          if (!svc) return false;
          if (beautyMainCategoryFilter && beautyServiceMainKey(svc) !== beautyMainCategoryFilter) return false;
          if (beautySubCategoryFilter && beautyServiceSubKey(svc) !== beautySubCategoryFilter) return false;
          return true;
        });
        if (!hasService) return sum;
      }
      return sum + beautyCancelledSaleGross(s);
    }, 0);
  }, [beautyServiceSales, beautyMainCategoryFilter, beautySubCategoryFilter, beautyServicesCatalog]);

  const beautyProductCatalogById = useMemo(
    () => beautyProductCatalogLookup(catalogProducts),
    [catalogProducts],
  );

  const beautyAppointmentProductRowsRaw = useMemo<BeautyAppointmentProductRow[]>(() => {
    const appointmentById = new Map<string, BeautyAppointment>();
    const specialistNameById = new Map<string, string>();
    for (const appt of beautyServiceAppointments) {
      const apptId = String(appt.id ?? '').trim().toLowerCase();
      if (apptId) appointmentById.set(apptId, appt);
      const sid = String(appt.staff_id ?? appt.specialist_id ?? '').trim().toLowerCase();
      const sname = String(appt.specialist_name ?? appt.staff_name ?? '').trim();
      if (sid && sname && !specialistNameById.has(sid)) {
        specialistNameById.set(sid, sname);
      }
    }

    const rows: BeautyAppointmentProductRow[] = [];
    for (const sale of beautyServiceSales || []) {
      const paymentStatus = String(sale.payment_status ?? '').trim().toLowerCase();
      if (paymentStatus !== 'paid') continue;

      const appointmentId = extractBeautyAppointmentIdFromSaleNotes(sale.notes);
      const appointment = appointmentId ? appointmentById.get(appointmentId) ?? null : null;
      // created_at ISO/UTC — slice(11,16) UTC saatini yereldeymiş gibi gösterir (TR +3 kayması).
      // Yerel gün/saat: localCalendarDateKey + Date getHours/getMinutes (saleWallClock ile aynı mantık).
      const createdAt = String(sale.created_at ?? '').trim();
      const createdWall = createdAt ? new Date(createdAt) : null;
      const createdWallOk = createdWall != null && Number.isFinite(createdWall.getTime());
      const createdDate = createdWallOk
        ? localCalendarDateKey(createdWall)
        : localCalendarDateKey(createdAt);
      const createdTime =
        createdWallOk && !isBusinessDayClockAnchor(createdAt)
          ? `${String(createdWall.getHours()).padStart(2, '0')}:${String(createdWall.getMinutes()).padStart(2, '0')}`
          : '';
      const customerName =
        String(appointment?.customer_name ?? '').trim() ||
        String(sale.customer_name ?? '').trim() ||
        '—';
      const paymentMethod = String(sale.payment_method ?? '').trim() || '—';
      const appointmentDate = appointment
        ? String(appointment?.date ?? appointment?.appointment_date ?? '').trim() || createdDate || '—'
        : createdDate || '—';
      const appointmentTimeRaw = appointment
        ? String(appointment?.time ?? appointment?.appointment_time ?? '').trim()
        : '';
      const appointmentTime = appointmentTimeRaw
        ? appointmentTimeRaw.slice(0, 5)
        : createdTime;

      for (const [idx, item] of (sale.items ?? []).entries()) {
        if (String(item.item_type ?? '').toLowerCase() !== 'product') continue;
        const sid = String(item.staff_id ?? '').trim().toLowerCase();
        const staffName =
          (sid && specialistNameById.get(sid)) ||
          String(appointment?.specialist_name ?? appointment?.staff_name ?? '').trim() ||
          '—';
        const productId = String(item.item_id ?? '').trim();
        const productName = String(item.name ?? '').trim() || productId || '—';
        const catalog = productId ? beautyProductCatalogById.get(productId.toLowerCase()) : undefined;
        const productCode = catalog?.code ?? '';
        const productBarcode = catalog?.barcode ?? '';
        const productCodeDisplay = productCode || productBarcode || '—';
        const rowId = `${sale.id}-${item.id || idx}`;
        rows.push({
          id: rowId,
          key: rowId,
          saleId: String(sale.id),
          appointmentId,
          createdAt,
          appointmentDate,
          appointmentTime,
          customerName,
          productId,
          productName,
          productCode,
          productBarcode,
          productCodeDisplay,
          categoryName: catalog?.categoryName ?? '—',
          subCategoryName: catalog?.subCategoryName ?? '—',
          quantity: Number(item.quantity ?? 0) || 0,
          unitPrice: Number(item.unit_price ?? 0) || 0,
          total: Number(item.total ?? 0) || 0,
          staffName,
          paymentMethod,
          crmAppointment: appointment,
          isReturn: false,
        });
      }
    }

    // İade kaydı aynı ürünün satış satırından bir kez düşülür.
    // Ayrı eksi satır açılmaz; müşteri ve personel satış satırında kalır.
    const netted = netBeautyProductSaleRows(rows, beautyProductReturnLines);
    netted.sort((a, b) => {
      if (a.appointmentDate !== b.appointmentDate) {
        return b.appointmentDate.localeCompare(a.appointmentDate);
      }
      if (a.appointmentTime !== b.appointmentTime) {
        return b.appointmentTime.localeCompare(a.appointmentTime);
      }
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
    return netted;
  }, [beautyServiceSales, beautyServiceAppointments, beautyProductCatalogById, beautyProductReturnLines]);

  const beautyProductFilterOptions = useMemo(
    () =>
      Array.from(
        beautyAppointmentProductRowsRaw.reduce((map, row) => {
          if (!row.productId) return map;
          if (!map.has(row.productId)) {
            const code = row.productCode.trim();
            const label = code ? `${row.productName} · ${code}` : row.productName;
            map.set(row.productId, label);
          }
          return map;
        }, new Map<string, string>())
      )
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'tr'))
        .map(([value, label]) => ({ value, label })),
    [beautyAppointmentProductRowsRaw]
  );

  const beautyAppointmentProductRows = useMemo(() => {
    const q = beautyProductSearchQuery.trim().toLocaleLowerCase('tr');
    return beautyAppointmentProductRowsRaw.filter((row) => {
      if (beautyProductFilterId && row.productId !== beautyProductFilterId) return false;
      if (!q) return true;
      const name = String(row.productName ?? '').toLocaleLowerCase('tr');
      const code = String(row.productCode ?? '').toLocaleLowerCase('tr');
      const barcode = String(row.productBarcode ?? '').toLocaleLowerCase('tr');
      const id = String(row.productId ?? '').toLocaleLowerCase('tr');
      if (beautyProductSearchMode === 'name') return name.includes(q);
      if (beautyProductSearchMode === 'code') {
        return code.includes(q) || barcode.includes(q) || id.includes(q);
      }
      return name.includes(q) || code.includes(q) || barcode.includes(q) || id.includes(q);
    });
  }, [
    beautyAppointmentProductRowsRaw,
    beautyProductFilterId,
    beautyProductSearchQuery,
    beautyProductSearchMode,
  ]);

  const beautyAppointmentProductSourceInfo = useMemo(() => {
    let paidSales = 0;
    let noProductLine = 0;
    for (const sale of beautyServiceSales || []) {
      const paymentStatus = String(sale.payment_status ?? '').trim().toLowerCase();
      if (paymentStatus !== 'paid') continue;
      paidSales += 1;
      const hasProductLine = (sale.items ?? []).some(
        (item) => String(item.item_type ?? '').toLowerCase() === 'product'
      );
      if (!hasProductLine) noProductLine += 1;
    }
    return {
      paidSales,
      noProductLine,
    };
  }, [beautyServiceSales]);

  const beautyAppointmentProductSummary = useMemo(
    // İşlem = benzersiz satış fişi. Ürün satırı = iade düşülmüş satır (ayrı iade satırı yok).
    () => summarizeBeautyProductSales(beautyAppointmentProductRows),
    [beautyAppointmentProductRows],
  );

  /** Dönem karşılaştırması: ERP `sales` veya (restoran) fiş yoksa `comparisonOrders` */
  const comparisonBundle = useMemo(() => {
    const todayKey = localTodayDateKey();
    const windows = buildComparisonWindows(comparisonPeriod, todayKey);
    const lang = language as ModuleLanguage;
    const currentPeriodLabel = translateModule(
      comparisonPeriod === 'week' ? 'reportsPeriodThisWeek' : 'reportsPeriodThisMonth',
      lang
    );
    const previousPeriodLabel = translateModule(
      comparisonPeriod === 'week' ? 'reportsPeriodLastWeek' : 'reportsPeriodLastMonthSameRange',
      lang
    );
    const { currentFrom, currentTo, previousFrom, previousTo } = windows;

    const salesInUnion = comparisonSales.length > 0
      ? comparisonSales
      : (sales || []).filter((s) => {
          const k = localCalendarDateKey(s.date);
          return k >= previousFrom && k <= currentTo;
        });
    const useErp = businessType !== 'restaurant' || salesInUnion.length > 0;

    type Agg = {
      totalSales: number;
      totalRevenue: number;
      avgSale: number;
      customerCount: number;
      productMap: Map<string, { qty: number; revenue: number }>;
    };

    const aggregateErpRange = (from: string, to: string): Agg => {
      const list = salesInUnion.filter((s) => {
        const k = localCalendarDateKey(s.date);
        return k >= from && k <= to;
      });
      // B1: Net ciro = brüt − iade (iade satırları negatif değil, ayrı tutulur)
      const positiveSales = list.filter((s) => !isReturnSale(s));
      const returnSales = list.filter(isReturnSale);
      const totalSales = positiveSales.length;
      const grossRevenue = positiveSales.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
      const returnTotal = returnSales.reduce((sum, s) => sum + Math.abs(Number(s.total) || 0), 0);
      const totalRevenue = grossRevenue - returnTotal;
      const ids = new Set<string>();
      for (const s of list) {
        const id =
          (s.customerId && String(s.customerId).trim()) ||
          (s.customerName && String(s.customerName).trim()) ||
          '';
        if (id) ids.add(id);
      }
      const customerCount = ids.size > 0 ? ids.size : totalSales;
      const avgSale = totalSales > 0 ? totalRevenue / totalSales : 0;
      // Ürün tablosu: iade kalemi artı gelse bile bir kez düşülür. KPI başlığı ayrı kalır.
      const productMap = accumulateComparisonProducts(list, (s) => foldedErpSaleItems(s, depositRefs));
      return { totalSales, totalRevenue, avgSale, customerCount, productMap };
    };

    const aggregateRestRange = (orders: any[], from: string, to: string): Agg => {
      const list = orders.filter((o: any) => {
        const raw = o.closed_at ?? o.closedAt ?? o.opened_at;
        const k = localCalendarDateKey(raw);
        return k >= from && k <= to;
      });
      const totalSales = list.length;
      const totalRevenue = list.reduce((sum, o) => sum + restOrderNetAmount(o), 0);
      const ids = new Set<string>();
      for (const o of list) {
        const id =
          (o.customer_id && String(o.customer_id).trim()) ||
          (o.customer_name && String(o.customer_name).trim()) ||
          '';
        if (id) ids.add(id);
      }
      const customerCount = ids.size > 0 ? ids.size : totalSales;
      const avgSale = totalSales > 0 ? totalRevenue / totalSales : 0;
      const productMap = new Map<string, { qty: number; revenue: number }>();
      for (const o of list) {
        eachRestOrderItem(o, (it: any) => {
          const name =
            (it.product_name && String(it.product_name).trim()) ||
            (it.productName && String(it.productName).trim()) ||
            String(it.product_id || '—');
          const cur = productMap.get(name) || { qty: 0, revenue: 0 };
          cur.qty += Number(it.quantity) || 0;
          cur.revenue += Number(it.subtotal ?? it.total ?? 0) || 0;
          productMap.set(name, cur);
        });
      }
      return { totalSales, totalRevenue, avgSale, customerCount, productMap };
    };

    let dataSource: 'erp' | 'restaurant_orders' = 'erp';
    let curr: Agg;
    let prev: Agg;
    if (useErp) {
      curr = aggregateErpRange(currentFrom, currentTo);
      prev = aggregateErpRange(previousFrom, previousTo);
    } else {
      dataSource = 'restaurant_orders';
      const orders = comparisonOrders || [];
      curr = aggregateRestRange(orders, currentFrom, currentTo);
      prev = aggregateRestRange(orders, previousFrom, previousTo);
    }

    const pct = (a: number, b: number) => {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
      if (a === 0) return b === 0 ? 0 : 100;
      return Math.round(((b - a) / a) * 1000) / 10;
    };

    const chartCountData = [
      { name: translateModule('reportsComparisonChartSalesQty', lang), onceki: prev.totalSales, guncel: curr.totalSales },
      { name: translateModule('reportsComparisonChartCustomer', lang), onceki: prev.customerCount, guncel: curr.customerCount },
    ];
    const chartMoneyData = [
      { name: translateModule('reportsComparisonChartRevenue', lang), onceki: prev.totalRevenue, guncel: curr.totalRevenue },
      { name: translateModule('reportsComparisonChartAvgTicket', lang), onceki: prev.avgSale, guncel: curr.avgSale },
    ];

    const productKeys = new Set<string>();
    curr.productMap.forEach((_, k) => productKeys.add(k));
    prev.productMap.forEach((_, k) => productKeys.add(k));
    const productRows = Array.from(productKeys)
      .map((key) => {
        const c = curr.productMap.get(key) || { qty: 0, revenue: 0 };
        const p = prev.productMap.get(key) || { qty: 0, revenue: 0 };
        const maxRev = Math.max(c.revenue, p.revenue);
        return {
          key,
          name: key,
          currQty: c.qty,
          prevQty: p.qty,
          currRev: c.revenue,
          prevRev: p.revenue,
          revPct: pct(p.revenue, c.revenue),
          qtyPct: pct(p.qty, c.qty),
          maxRev,
        };
      })
      .sort((a, b) => b.maxRev - a.maxRev)
      .slice(0, 60);

    return {
      windows,
      dataSource,
      current: {
        period: currentPeriodLabel,
        totalSales: curr.totalSales,
        totalRevenue: curr.totalRevenue,
        avgSale: curr.avgSale,
        customerCount: curr.customerCount,
      },
      previous: {
        period: previousPeriodLabel,
        totalSales: prev.totalSales,
        totalRevenue: prev.totalRevenue,
        avgSale: prev.avgSale,
        customerCount: prev.customerCount,
      },
      change: {
        sales: pct(prev.totalSales, curr.totalSales),
        revenue: pct(prev.totalRevenue, curr.totalRevenue),
        avgSale: pct(prev.avgSale, curr.avgSale),
        customerCount: pct(prev.customerCount, curr.customerCount),
      },
      chartCountData,
      chartMoneyData,
      productRows,
    };
  }, [comparisonSales, sales, comparisonPeriod, businessType, comparisonOrders, language, depositRefs]);

  const salesForAnalysis = useMemo(() => {
    if (analysisRangeSales.length > 0) return analysisRangeSales;
    if (!sales?.length) return [] as Sale[];
    return sales.filter(s => {
      const k = localCalendarDateKey(s.date);
      return k >= analysisDateFrom && k <= analysisDateTo;
    });
  }, [analysisRangeSales, sales, analysisDateFrom, analysisDateTo]);

  // Daily sales — seçili aralık DB'den; yükleme bitince yalnızca o aralık (varsayılan bugün)
  const getDailySales = () => {
    const source = erpSalesForReportPeriod;
    if (!source || !Array.isArray(source)) return [];
    return source.filter((s) => {
      const k = localCalendarDateKey(s.date);
      return k >= ledgerFrom && k <= ledgerTo;
    });
  };

  const dailySales = getDailySales();
  /**
   * Bug 23 + Bug 24: Ciro / Veresiye / Adet toplamlarına dahil edilecek
   * satış listesi. Rezervasyon peşinatları (`is_deposit=true`) ve
   * `payment_status=pending` olanlar Hariç tutulur.
   *  - src/utils/reportDepositFilter.ts → `filterForRevenue`
   *  - Bug 23: pending/awaiting_service Hariç
   *  - Bug 24: peşinat fişi Hariç
   */
  const dailySalesActive = useMemo(
    () => filterForRevenue(dailySales),
    [dailySales],
  );

  /**
   * Bug 24: Kasa/Collected hesabı için liste — iptal Hariç, ama PEŞİNAT
   * (`is_deposit=true`) DAHİL. Tahsil edilen nakit zaten kasaya girmiştir;
   * TAHSİL EDİLEN / Kasa Para Girişi bu avansı göstermelidir.
   *  - src/utils/reportDepositFilter.ts → `filterForCash`
   */
  const dailySalesForCash = useMemo(
    () => filterForCash(dailySales),
    [dailySales],
  );

  // 16.10.2026 — TDZ koruması: `dailyAppliedAvans` Map'i 2810+
  // satırlarındaki `reduce` çağrılarında kullanılıyor. Hook sırasını
  // bozmamak için tüm useState/useEffect'ler bu noktadan ÖNCE tanımlanmalı
  // (Hooks kuralı: hooks her render'da aynı sırada çağrılmalı).
  // Önce state, sonra effect.
  const [dailyAppliedAvans, setDailyAppliedAvans] = useState<Map<string, number>>(
    new Map(),
  );
  const [dailyAvansList, setDailyAvansList] = useState<any[]>([]);
  // 16.10.2026 — Bu aralıkta `cari_avans.status='open'` avanslara bağlı
  // `cash_line_id` Set'i. extraReservationCustomerCollections'a geçilir;
  // uygulanmış avanslar (DUBLE senaryosu 10k) Nakit'te mükerrer sayılmasın.
  const [, setOpenAvansCashLineIds] = useState<Set<string>>(
    new Set(),
  );
  // 16.10.2026 — Bu aralıkta `cari_avans.status='applied'` avanslara bağlı
  // `cash_line_id` Set'i. `extraCustomerCollectionsNotOnSales`'a geçilir;
  // avansın kasa hareketi `saleCollectedSplit(appliedAvans=...)` ile Nakit'e
  // zaten eklendiği için, burada mükerrer sayılmasın (DUBLE senaryosu:
  // 10k avans uygulandı → satış cash=50k + avans CH_TAHSILAT 10k çift
  // sayım → Nakit 60k yerine 50k).
  const [appliedAvansCashLineIds, setAppliedAvansCashLineIds] = useState<Set<string>>(
    new Set(),
  );

  /** Seçili takvim gününde kapanan adisyonlar (Z raporu ile aynı mantık; opened_at aralığından bağımsız) */
  const restOrdersClosedOnSelectedDate = useMemo(() => {
    if (businessType !== 'restaurant') return [] as any[];
    return restOrders.filter((o: any) => {
      const d = o.closed_at ?? o.closedAt ?? o.date;
      if (!d) return false;
      const k = localCalendarDateKey(d);
      return k >= movementFrom && k <= movementTo;
    });
  }, [businessType, restOrders, movementFrom, movementTo]);

  let dailyTotal: number;
  let dailyCash: number;
  let dailyCard: number;
  let dailyDiscount: number;
  // Net ciro = brüt satış − iade, bir kez. Eksi iade satırı toplama
  // katılıp bir de mutlak değeri düşülmez (110 + 20 − 10 − 10 = 110 hatası).
  // Peşinat bu toplama girmez.
  if (businessType === 'restaurant') {
    /** Perakende Satışlar / fatura listesi ile aynı tutar: önce ERP `sales` (REST-* dahil); yoksa yalnız kapalı adisyon */
    if (dailySalesActive.length > 0) {
      dailyTotal = dailyNetSaleRevenue(dailySalesActive);
      // İade satırında total negatif; split.cash zaten işaretli — tekrar düşme
      // Bug 24: Kasa/Card tahsilatı `dailySalesForCash` üzerinden — peşinat
      // (`is_deposit=true`) henüz hizmet verilmemiş olsa bile KASAYA
      // girmiştir; TAHSİL EDİLEN / Kasa Para Girişi bu avansı göstermeli.
      // 16.10.2026: appliedAvans (cari_avans.status='applied' → applied_sale_id)
      // satışa uygulanan avans tutarı; DUBLE senaryosu gibi peşinat ile
      // ödenen kısmın "kalan/veresiye" olarak görünmesini engeller.
      dailyCash = dailySalesForCash
        .reduce((sum, s) => sum + (Number(saleCollectedSplit(s, dailyAppliedAvans.get(String(s.id)) || 0).cash) || 0), 0);
      dailyCard = dailySalesForCash
        .reduce((sum, s) => sum + (Number(saleCollectedSplit(s, dailyAppliedAvans.get(String(s.id)) || 0).card) || 0), 0);
      dailyDiscount = dailySalesForCash.reduce((sum, s) => sum + (Number(s.discount) || 0), 0);
    } else {
      // Restoran adisyonlarında iade kavramı `trcode=3` ile ayrı ele alınmaz; mevcut brüt toplam korunur.
      dailyTotal = restOrdersClosedOnSelectedDate.reduce((sum, o) => sum + restOrderNetAmount(o), 0);
      let restCash = 0;
      let restCard = 0;
      restOrdersClosedOnSelectedDate.forEach((o: any) => {
        const n = restOrderNetAmount(o);
        const split = saleCollectedSplit({
          total: n,
          paymentMethod: restaurantPaymentBucket(restOrderPaymentMethod(o)),
        });
        restCash += Number(split.cash) || 0;
        restCard += Number(split.card) || 0;
      });
      dailyCash = restCash;
      dailyCard = restCard;
      dailyDiscount = restOrdersClosedOnSelectedDate.reduce(
        (sum, o) => sum + Number((o as any).discount_amount || 0),
        0
      );
    }
  } else {
    dailyTotal = dailyNetSaleRevenue(dailySalesActive);
    // Bug 24: Kasa/Card tahsilatı `dailySalesForCash` üzerinden — peşinat
    // dahil edilir (kasaya zaten girmiştir).
    // 16.10.2026: appliedAvans ile peşinat ödenen kısım veresiye olarak
    // şişmesin. (cari_avans.status='applied' → applied_sale_id map)
    dailyCash = dailySalesForCash
      .reduce((sum, s) => sum + (Number(saleCollectedSplit(s, dailyAppliedAvans.get(String(s.id)) || 0).cash) || 0), 0);
    dailyCard = dailySalesForCash
      .reduce((sum, s) => sum + (Number(saleCollectedSplit(s, dailyAppliedAvans.get(String(s.id)) || 0).card) || 0), 0);
    dailyDiscount = dailySalesForCash.reduce((sum, s) => sum + s.discount, 0);
  }

  // Bug 28 — Peşinat / Ana fiş ayrımı:
  // Brüt satış adedi ve ciro YALNIZCA ana fişleri (`isDeposit=false`) sayar;
  // peşinat (`isDeposit=true`) ayrı bir kartta gösterilir.
  const dailyDepositSales = useMemo(
    () => filterForDeposit(dailySales),
    [dailySales],
  );
  const dailyMainSales = useMemo(
    () => filterForRevenue(dailySales).filter((s) => !isDepositSale(s)),
    [dailySales],
  );
  const dailyDepositTotal = dailyDepositSales.reduce(
    (sum, s) => sum + (Number(s.total) || 0),
    0,
  );
  // 16.10.2026 — AVANS → FATURA (Basit Model): cari_avans kayıtları
  // (status='open' + 'applied') bilgi amaçlı "Peşinat (Avans)" kartına
  // eklenir. Deposit sales fişi kesilmemiş peşinatlar burada görünür
  // (kullanıcı talebi 16.10.2026). Ciro'ya yansıyan avanslar (status='applied')
  // dahil edilir — kullanıcı "rezervasyon tutarını burda görmek istiyor".
  const dailyAvansInfoTotal = useMemo(() => {
    return dailyAvansList.reduce(
      (sum, a) => sum + Math.abs(Number((a as any).amount) || 0),
      0,
    );
  }, [dailyAvansList]);
  const dailyRevenueQuantity = useMemo(() => {
    if (businessType === 'restaurant' && dailySalesActive.length === 0) {
      return sumDailyReportLineQuantity(
        restOrdersClosedOnSelectedDate.map((order) => ({
          status: 'completed',
          total: restOrderNetAmount(order),
          items: (Array.isArray(order.items) ? order.items : [])
            .filter((item: { is_void?: boolean }) => item?.is_void !== true)
            .map((item: { quantity?: number; qty?: number; total?: number; subtotal?: number; unit_price?: number; unitPrice?: number }) => ({
              quantity: Number(item.quantity ?? item.qty ?? 0),
              total: Number(item.subtotal ?? item.total ?? 0),
              price: Number(item.unit_price ?? item.unitPrice ?? 0),
            })),
        })),
      );
    }
    return sumDailyReportLineQuantity(dailyMainSales);
  }, [businessType, dailySalesActive.length, restOrdersClosedOnSelectedDate, dailyMainSales]);

  const extraCollections = extraCustomerCollectionsNotOnSales(
    kasaLinesForSelectedDate,
    dailySalesForCash,
    appliedAvansCashLineIds,
  );
  dailyCash += extraCollections;
  /**
   * Rezervasyon avansı (henüz hizmet verilmemiş peşinat) — Ciro'ya dahil
   * değildir (pasif/alınan avans), ancak KASA'ya fiilen giren KASAYA
   * giren nakit olarak tanınır. Tahsil Edilen / Kasa Para Girişi /
   * Cebe Giren Nakit KPI'larına `+ extraReservation` eklenir (10.10.2026).
   * NOT: Ciro (dailyTotal) ve İşlem Sayacı'na katılmaz; ayrı
   * "Alınan Avans" kalemi olarak gösterilir. ROZA senaryosu: 50k ciro
   + 10k rezervasyon avansı → Kasa Para Girişi 50k, Tahsil Edilen 50k,
   * Cebe Giren Nakit 50k (avans ayrılan ayrı gösterilir).
   */
  // 16.10.2026 — openAvansCashLineIds filtresi: uygulanan avanslara bağlı
  // cash_lines Nakit'te mükerrer sayılmasın. DUBLE senaryosu: 10k avans
  // status='applied' → cash_lines'taki 10k zaten fatura tahsilatına
  // dahil (saleCollectedSplit(appliedAvans=10k)); Nakit'te 130k yerine
  // 100k görünür.
  // Satış nakitine işlenmiş avansın kasa satırı ikinci kez eklenmez.
  // İşlenmemiş rezervasyon (kasa satırı filtrelense bile) kasaya yazılır:
  // 35.000 hizmet + 15.000 rezervasyon = 50.000.
  const appliedCashBySaleId = new Map<string, number>();
  for (const s of dailySalesForCash) {
    if (isReturnSale(s)) continue;
    const id = String(s.id);
    const applied = dailyAppliedAvans.get(id) || 0;
    if (applied <= 0.004) continue;
    const withCash = Number(saleCollectedSplit(s, applied).cash) || 0;
    const withoutCash = Number(saleCollectedSplit(s, 0).cash) || 0;
    const increase = Math.max(0, withCash - withoutCash);
    if (increase > 0.004) appliedCashBySaleId.set(id, increase);
  }
  const creditedAppliedCashLineIds = new Set<string>();
  let appliedCashIncrease = 0;
  for (const increase of appliedCashBySaleId.values()) appliedCashIncrease += increase;
  let avansCashShown = 0;
  let avansCardShown = 0;
  for (const row of dailyAvansList) {
    const amount = Math.abs(Number((row as { amount?: number }).amount) || 0);
    if (amount <= 0.004) continue;
    const bucket = normalizePaymentMethodBucket((row as { payment_method?: string }).payment_method);
    if (bucket === 'card') {
      avansCardShown += amount;
      continue;
    }
    avansCashShown += amount;
    const status = String((row as { status?: string }).status || '').trim().toLowerCase();
    const saleId = String((row as { applied_sale_id?: string }).applied_sale_id || '').trim();
    const cashLineId = String((row as { cash_line_id?: string }).cash_line_id || '').trim();
    if (status === 'applied' && saleId && cashLineId && (appliedCashBySaleId.get(saleId) || 0) > 0.004) {
      creditedAppliedCashLineIds.add(cashLineId);
    }
  }
  const extraReservation = extraReservationCustomerCollections(
    kasaLinesForSelectedDate,
    null,
    creditedAppliedCashLineIds,
  );
  const reservationTopUp = reservationRegisterTopUp({
    avansCashShown,
    avansCardShown,
    appliedCashIncrease,
    cashLineReservation: extraReservation,
  });
  // Rezervasyon avansı ciroya eklenmez. Kasaya giren tutar nakit, tahsil ve kasa girişine yazılır.
  dailyCash += reservationTopUp.cash;
  dailyCard += reservationTopUp.card;

  // Veresiye = satış kalanı − rezervasyon kartı.
  // Rezervasyon tutarı (avans veya peşinat) asla kalan cariye yazılmaz.
  // Satış kırılımına zaten işlenmiş avans ikinci kez düşülmez.
  // 50.000 belge, 35.000 nakit, kalan 15.000, rezervasyon 15.000 → veresiye 0.
  const rawSaleRemainings = dailySalesActive
    .filter((s) => !isReturnSale(s))
    .map((s) => {
      const id = String(s.id);
      const applied = dailyAppliedAvans.get(id) || 0;
      const withApplied = Number(saleCollectedSplit(s, applied).remaining) || 0;
      const withoutApplied = applied > 0.004
        ? Number(saleCollectedSplit(s, 0).remaining) || 0
        : withApplied;
      return {
        id,
        remaining: withApplied,
        appliedCredited: Math.max(0, withoutApplied - withApplied),
      };
    });
  const reservationShown = Math.max(0, dailyDepositTotal + dailyAvansInfoTotal);
  const appliedAlreadyCredited = rawSaleRemainings.reduce(
    (sum, row) => sum + row.appliedCredited,
    0,
  );
  const reservationOutsideSplit = reservationOutsideSaleSplit(reservationShown, appliedAlreadyCredited);
  const reservationRemainingBySale = absorbReservationFromRemainings(rawSaleRemainings, reservationShown);
  const dailyRemaining = rawSaleRemainings.reduce((sum, row) => {
    const adjusted = reservationRemainingBySale.get(row.id);
    return sum + (adjusted != null ? adjusted : Math.max(0, row.remaining));
  }, 0);

  /** Günlük tablo + özet kartlar: restoranda Perakende Satışlar (ERP) ile birebir; ERP yoksa kapalı adisyonlar */
  // AVANS → FATURA (Basit Model): seçilen gün için cari_avans kayıtlarını
  // yükle ve sanal satır olarak dailyUnifiedRows'a ekle.
  // 16.10.2026 — Yukarıdaki TDZ koruması: state tanımları
  // `dailySalesForCash`'ten hemen sonra taşındı (useState/useEffect
  // çağrılarının sayısı ve sırası her render'da AYNI olmalı — Hook
  // kuralı). Burada sadece effect gövdesi bırakıldı.
  React.useEffect(() => {
    // Rapor tarih filtresi değiştiğinde cari_avans'ı çek
    const fromIso = movementFrom;
    const toIso = movementTo;
    if (!fromIso || !toIso) return;
    let cancelled = false;
    (async () => {
      try {
        const { postgres, ERP_SETTINGS } = await import('../../services/postgres');
        const firm = String(ERP_SETTINGS.firmNr || '001').padStart(3, '0');
        const period = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0');
        const tbl = `rex_${firm}_${period}_cari_avans`;
        // 16.10.2026 — Tüm avansları çek (open + applied); "Peşinat (Avans)"
        // kartı bilgi amaçlı tüm alınan avansları gösterir. completed
        // rezervasyon avansı Ciro'ya yansımış olsa bile kart kullanıcıya
        // bilgi verir (kullanıcı talebi 16.10.2026).
        const { rows } = await postgres.query<any>(
          `SELECT id, customer_id, amount, payment_method, status, reference_no, created_at, cash_line_id, applied_sale_id, notes
             FROM ${tbl}
            WHERE created_at >= $1::date
              AND created_at < ($2::date + INTERVAL '1 day')
            ORDER BY created_at DESC`,
          [fromIso, toIso],
        );
        if (cancelled) return;
        let avansRowsForList = Array.isArray(rows) ? rows : [];
        try {
          const { attachAvansLinkedSaleFiche } = await import('../../services/reservationSaleFicheStore');
          avansRowsForList = await attachAvansLinkedSaleFiche(avansRowsForList);
        } catch (linkErr) {
          console.warn('[ReportsModule] satış fiş bağı okunamadı:', linkErr);
        }
        if (cancelled) return;
        setDailyAvansList(avansRowsForList);
        // 16.10.2026 — Açık avanslara bağlı cash_line_id'leri Set'e al
        // (`extraReservationCustomerCollections` beyaz liste).
        // Uygulanan avanslara bağlı cash_line_id'ler ayrı Set'e alınır
        // (kara liste, mükerrer sayım önlemi).
        const openIds = new Set<string>();
        for (const r of Array.isArray(rows) ? rows : []) {
          const status = String((r as any).status || '').trim().toLowerCase();
          const cid = String((r as any).cash_line_id || '').trim();
          if (!cid) continue;
          if (status === 'open') {
            openIds.add(cid);
          } else if (status === 'applied') {
            // appliedAvansCashLineIds ayrı effect'te dolduruluyor;
            // burada sadece openIds güncellenir.
          }
        }
        setOpenAvansCashLineIds(openIds);
      } catch (e) {
        if (cancelled) return;
        console.warn('[ReportsModule] daily avans fetch failed:', e);
        setDailyAvansList([]);
        setOpenAvansCashLineIds(new Set());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [movementFrom, movementTo]);

  // 16.10.2026 — Bu aralıkta `cari_avans.status='applied'` avanslara bağlı
  // `cash_line_id` Set'i. `extraCustomerCollectionsNotOnSales`'a geçilir;
  // avansın kasa hareketi `saleCollectedSplit(appliedAvans=...)` ile Nakit'e
  // zaten eklendi, burada mükerrer sayılmasın (DUBLE senaryosu: 10k avans
  // uygulandı → Nakit 60k yerine 50k olmalı).
  React.useEffect(() => {
    const fromIso = movementFrom;
    const toIso = movementTo;
    if (!fromIso || !toIso) return;
    let cancelled = false;
    (async () => {
      try {
        const { postgres, ERP_SETTINGS } = await import('../../services/postgres');
        const firm = String(ERP_SETTINGS.firmNr || '001').padStart(3, '0');
        const period = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0');
        const tbl = `rex_${firm}_${period}_cari_avans`;
        const { rows } = await postgres.query<{ cash_line_id: string | null }>(
          `SELECT cash_line_id FROM ${tbl}
            WHERE created_at >= $1::date
              AND created_at < ($2::date + INTERVAL '1 day')
              AND status = 'applied'
              AND cash_line_id IS NOT NULL`,
          [fromIso, toIso],
        );
        if (cancelled) return;
        const ids = new Set<string>();
        for (const r of Array.isArray(rows) ? rows : []) {
          const cid = String((r as any).cash_line_id || '').trim();
          if (cid) ids.add(cid);
        }
        setAppliedAvansCashLineIds(ids);
      } catch (e) {
        if (cancelled) return;
        console.warn('[ReportsModule] daily applied avans cash_lines fetch failed:', e);
        setAppliedAvansCashLineIds(new Set());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [movementFrom, movementTo]);

  // 16.10.2026 — Bu aralıkta `status='applied'` avansları çek
  // (`sale.id` → appliedAvans) map. saleCollectedSplit zincirinde
  // peşinat ile ödenen kısmın "kalan/veresiye" olarak görünmesini
  // engeller. DUBLE senaryosu: 50.000 fatura + 10.000 avans + 40.000
  // nakit → veresiye 0, kalan 0.
  React.useEffect(() => {
    const fromIso = movementFrom;
    const toIso = movementTo;
    if (!fromIso || !toIso) return;
    let cancelled = false;
    (async () => {
      try {
        const { postgres, ERP_SETTINGS } = await import('../../services/postgres');
        const firm = String(ERP_SETTINGS.firmNr || '001').padStart(3, '0');
        const period = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0');
        const tbl = `rex_${firm}_${period}_cari_avans`;
        const { rows } = await postgres.query<{
          applied_sale_id: string;
          amount: number | string;
        }>(
          `SELECT applied_sale_id, amount FROM ${tbl}
            WHERE created_at >= $1::date
              AND created_at < ($2::date + INTERVAL '1 day')
              AND status = 'applied'
              AND applied_sale_id IS NOT NULL`,
          [fromIso, toIso],
        );
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const r of Array.isArray(rows) ? rows : []) {
          const sid = String((r as any).applied_sale_id || '').trim();
          if (!sid) continue;
          map.set(sid, (map.get(sid) || 0) + Math.abs(Number((r as any).amount) || 0));
        }
        setDailyAppliedAvans(map);
      } catch (e) {
        if (cancelled) return;
        console.warn('[ReportsModule] daily applied avans fetch failed:', e);
        setDailyAppliedAvans(new Map());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [movementFrom, movementTo]);

  // 14.10.2026 — Rezervasyon (henüz faturası kesilmemiş randevu)
  // brüt/kalan. Günlük Rapor, POS Z Raporu, Beauty Raporu'nda Net
  // Kalan'a eklenir. beautyService.getAppointmentsInRange
  // merkezi (PostgREST + direct PG) olduğu için tek query yeterli.
  const [dailyAppointments, setDailyAppointments] = useState<any[]>([]);
  React.useEffect(() => {
    const fromIso = movementFrom;
    const toIso = movementTo;
    if (!fromIso || !toIso) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await beautyService.getAppointmentsInRange(fromIso, toIso, {
          includeDepositCollected: true,
        });
        if (cancelled) return;
        setDailyAppointments(Array.isArray(rows) ? rows : []);
      } catch (e) {
        if (cancelled) return;
        console.warn('[ReportsModule] daily appointments fetch failed:', e);
        setDailyAppointments([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [movementFrom, movementTo]);

  const dailyUnifiedRows = useMemo((): DailyUnifiedRow[] => {
    const mapErpSale = (s: Sale): DailyUnifiedRow => {
      // 16.10.2026 — `appliedAvans` parametresi: bu satışa uygulanan cari
      // avans toplamı (cari_avans.status='applied' AND applied_sale_id).
      // DUBLE senaryosu: 50k fatura + 10k avans + 40k nakit → split.remaining
      // 0 olur; aksi halde "Ödeme" kolonunda yanlışlıkla "10.000 veresiye"
      // yazılırdı.
      const split = saleCollectedSplit(
        s,
        dailyAppliedAvans.get(String(s.id)) || 0,
      );
      const net = Number(s.total) || 0;
      const discount = Number(s.discount) || 0;
      const before = erpSaleBeforeDiscount(s);
      // Rezervasyon avansı (deposit) — İndirim Öncesi ve İndirim hücreleri
      // boş ("—") gösteriliyor; footerSum ham değeri topladığı için
      // deposit satırlarda bu alanları 0'a çekiyoruz. Aksi halde dip toplam
      // deposit brüt tutarını da içerir.
      const isDepositRow =
        isDepositSale(s as Partial<Sale>) ||
        (s as Sale & { isDeposit?: boolean | null }).isDeposit === true;
      // AVANS → FATURA (Basit Model): Cari avanslardan gelen satışlar
      // (`isAvans=true` ve `avansId` set) ayrı rozet — İndirim Öncesi/Net
      // Tutar 0 (henüz fatura yok), Ödeme = avans tutarı, Kalan = 0.
      const isAvansRow = (s as Sale & { isAvans?: boolean }).isAvans === true;
      return {
        key: isAvansRow ? `avans-${s.id}` : `erp-${s.id}`,
        source: isAvansRow ? ('avans' as const) : ('erp' as const),
        receiptNumber: s.receiptNumber,
        date: s.date,
        cashier: resolveCashierDisplayName(s.cashier, s.userId, userNameById),
        deviceName: resolveDailyRowDeviceName(
          (s as Sale & { beautyDeviceName?: string; device_name?: string; terminal_name?: string }).beautyDeviceName,
          (s as Sale & { device_name?: string }).device_name,
          (s as Sale & { terminal_name?: string }).terminal_name,
          s.storeId,
        ),
        customerName: s.customerName,
        beforeDiscount: (isDepositRow || isAvansRow) ? 0 : before,
        total: (isDepositRow || isAvansRow) ? 0 : net,
        discount: (isDepositRow || isAvansRow) ? 0 : discount,
        paymentMethod: normalizePaymentMethodBucket(s.paymentMethod),
        status: String(s.status ?? 'completed'),
        cancelReason: extractCancelReason(s.notes),
        collected: isAvansRow ? net : split.collected,
        remaining: 0,
        // Bug 28: randevuya bağlı peşinat ayrımı
        isDeposit: isDepositRow,
        isAvans: isAvansRow,
        erpSale: s,
        ...kindFieldsFromItems(
          foldedErpSaleItems(s, depositRefs).map((it) => ({
            productId: it.productId,
            productName: it.productName,
            lineType: it.lineType,
            item_type: (it as { item_type?: string }).item_type,
            total: Number(it.total) || 0,
          })),
          net,
          discount,
          before,
          catalogProducts,
          analysisServiceKeys,
        ),
      };
    };

    // AVANS → FATURA: cari_avans satırlarını sanal satırlara dönüştür
    // 16.10.2026 — Müşteri adı reportCustomers'tan, randevu ID notes'tan
    // çıkarılır. Bu useMemo **useEffect ile aynı render'da declare
    // edildi** (TDZ koruması — ayrı useMemo eklemek React Strict Mode /
    // HMR'da Cannot access 'X' before initialization hatası üretir).
    // Map burada lokal oluşturulur (küçük veri, performans sorunu değil).
    const localCustomerMap = new Map<string, string>();
    for (const c of (reportCustomers as Array<{ id?: string; name?: string }>) || []) {
      const id = String(c?.id || '').trim();
      const name = String(c?.name || '').trim();
      if (id && name) localCustomerMap.set(id, name);
    }
    const appointmentStatusById = new Map<string, string>();
    const appointmentNameById = new Map<string, string>();
    const appointmentNameByCustomerId = new Map<string, string>();
    for (const appointment of dailyAppointments as Array<{
      id?: string;
      status?: string;
      customer_name?: string;
      customerName?: string;
      customer_id?: string;
      client_id?: string;
    }>) {
      const id = String(appointment?.id || '').trim().toLowerCase();
      if (id) appointmentStatusById.set(id, String(appointment?.status || ''));
      const name = recordedCustomerName(appointment?.customer_name, appointment?.customerName);
      if (name !== '—') {
        if (id) appointmentNameById.set(id.toLowerCase(), name);
        const customerKey = String(appointment?.customer_id || appointment?.client_id || '').trim();
        if (customerKey) appointmentNameByCustomerId.set(customerKey, name);
      }
    }
    const mapAvans = (a: any): DailyUnifiedRow => {
      const amount = Number(a.amount || 0);
      const ref = a.reference_no || `AVANS-${String(a.id).slice(0, 8)}`;
      const customerId = String(a.customer_id || '').trim();
      const noteStr = String(a.notes ?? '');
      const linkedAppointmentId = appointmentIdFromAvansNotes(noteStr);
      const customerName = recordedCustomerName(
        linkedAppointmentId ? appointmentNameById.get(linkedAppointmentId.toLowerCase()) : '',
        customerId ? appointmentNameByCustomerId.get(customerId) : '',
        a.customer_name,
        customerId ? localCustomerMap.get(customerId) : '',
      );
      const avansStatus = String(a.status || '').trim().toLowerCase();
      const appliedSaleId = String(a.applied_sale_id || '').trim();
      const appointmentStatus = linkedAppointmentId
        ? (appointmentStatusById.get(linkedAppointmentId.toLowerCase()) || '')
        : '';
      const ownCancel = avansStatus === 'kept_on_cancel'
        || (appointmentStatus !== '' && isForfeitedUnrefundedDeposit({
          amount,
          status: avansStatus,
          notes: noteStr,
          appliedSaleId,
          appointmentStatus,
        }));
      const cancelTargets = ownCancel ? [String(a.id || ''), ref] : [];
      const forfeited = isForfeitedUnrefundedDeposit({
        amount,
        status: avansStatus,
        notes: noteStr,
        appliedSaleId,
        appointmentStatus,
      }) && ficheIsCancelTarget(
        { id: String(a.id || ''), receiptNumber: ref, customerName },
        cancelTargets,
      );
      const settledDeposit = !forfeited && isClosedReservationAvansHidden({
        amount,
        status: avansStatus,
        notes: noteStr,
        appliedSaleId,
        appointmentStatus,
      }) && dailyReservationAvansNet({
        amount,
        status: avansStatus,
        notes: noteStr,
        appliedSaleId,
        appointmentStatus,
      }) === 0;
      return {
        key: `avans-${a.id}`,
        source: 'avans' as const,
        receiptNumber: ref,
        date: a.created_at,
        customerName,
        beforeDiscount: forfeited ? 0 : amount,
        total: amount,
        discount: 0,
        paymentMethod: String(a.payment_method ?? 'cash'),
        status: forfeited ? 'kept_on_cancel' : 'avans_open',
        collected: amount,
        remaining: 0,
        isAvans: true,
        isForfeitedDeposit: forfeited,
        settledDeposit,
        erpSale: {
          id: a.id,
          receiptNumber: ref,
          date: a.created_at,
          customerId: a.customer_id,
          total: amount,
          paymentMethod: a.payment_method,
          status: 'avans_open',
          items: [],
          isAvans: true,
          notes: a.notes ?? undefined,
        } as unknown as Sale,
        kind: 'unknown' as const,
        serviceTotal: 0,
        productTotal: forfeited ? 0 : amount,
        serviceDiscount: 0,
        productDiscount: 0,
        serviceBefore: 0,
        productBefore: forfeited ? 0 : amount,
        // Rezervasyon bağlantısı (kısa vadede salt bilgi; ileride
        // randevu tamamlandığında avans otomatik uygulama akışı için)
        linkedAppointmentId: linkedAppointmentId || undefined,
        linkedSaleFiche: String(a.linked_sale_fiche || '').trim() || undefined,
      };
    };
    // Kapanmış randevunun avans satırı listede yoktur. Peşinat hizmet cirosundadır.
    // Yeni fiş eskisini silmez. Açık ve iptal satırı kendi peşinat tutarıyla kalır.
    // Gizleme müşteri adına göre değildir.
    const avansRows = dailyReservationAvansList(
      dailyAvansList.map((raw) => {
        const noteStr = String(raw?.notes ?? '');
        const linkedAppointmentId = appointmentIdFromAvansNotes(noteStr);
        return {
          ...raw,
          appointmentStatus: linkedAppointmentId
            ? (appointmentStatusById.get(linkedAppointmentId.toLowerCase()) || '')
            : '',
        };
      }),
    ).map(mapAvans);

    if (businessType !== 'restaurant') {
      return [...dailySales.map(mapErpSale), ...avansRows].sort(
        (a, b) =>
          saleWallClockTimestamp(dailyRowWallClockSource(a)) -
          saleWallClockTimestamp(dailyRowWallClockSource(b)),
      );
    }
    if (dailySales.length > 0) {
      return [...dailySales.map(mapErpSale), ...avansRows].sort(
        (a, b) =>
          saleWallClockTimestamp(dailyRowWallClockSource(a)) -
          saleWallClockTimestamp(dailyRowWallClockSource(b)),
      );
    }
    return [
      ...restOrdersClosedOnSelectedDate
        .map((o: any) => {
          const pm = restOrderPaymentMethod(o);
          const paymentMethod = restaurantPaymentBucket(pm);
          const disc = Number(o.discount_amount ?? o.discountAmount ?? 0) || 0;
          const net = restOrderNetAmount(o);
          const before = restOrderBeforeDiscount(o);
          const split = saleCollectedSplit({ total: net, paymentMethod });
          const restItems = (Array.isArray(o.items) ? o.items : [])
            .filter((it: any) => it?.is_void !== true)
            .map((it: any) => ({
              productId: String(it.product_id ?? it.productId ?? ''),
              productName: String(it.product_name ?? it.productName ?? ''),
              lineType: String(it.line_type ?? it.lineType ?? it.item_type ?? ''),
              item_type: String(it.item_type ?? ''),
              total: Number(it.subtotal ?? (it.total || 0)),
            }));
          return {
            key: `rest-${o.id}`,
            source: 'rest' as const,
            receiptNumber: String(o.order_no || `ADİSYON-${String(o.id).slice(0, 8)}`),
            date: o.closed_at || o.closedAt || o.opened_at,
            cashier: resolveCashierDisplayName(o.waiter, o.user_id ?? o.created_by, userNameById),
            deviceName: resolveDailyRowDeviceName(
              (o as any).device_name,
              (o as any).terminal_name,
              (o as any).table_no,
            ),
            customerName: o.customer_name || '-',
            beforeDiscount: before,
            total: net,
            discount: disc,
            paymentMethod,
            status: 'completed',
            collected: split.collected,
            remaining: split.remaining,
            restOrder: o,
            ...kindFieldsFromItems(restItems, net, disc, before, catalogProducts, analysisServiceKeys),
          };
        }),
      ...avansRows,
    ].sort(
      (a, b) =>
        saleWallClockTimestamp(dailyRowWallClockSource(a)) -
        saleWallClockTimestamp(dailyRowWallClockSource(b)),
    );
  }, [
    businessType,
    dailySales,
    restOrdersClosedOnSelectedDate,
    userNameById,
    catalogProducts,
    analysisServiceKeys,
    dailyAvansList,
    reportCustomers,
    dailyAppointments,
  ]);

  const dailySalesForAi = useMemo((): Sale[] => {
    if (businessType !== 'restaurant') return dailySales;
    return dailyUnifiedRows.map(
      (r) =>
        ({
          id: r.key,
          receiptNumber: r.receiptNumber,
          date: r.date,
          customerName: r.customerName,
          items: [],
          subtotal: r.beforeDiscount ?? ((Number(r.total) || 0) + (Number(r.discount) || 0)),
          discount: r.discount ?? 0,
          total: r.total,
          paymentMethod: r.paymentMethod === 'other' ? 'transfer' : r.paymentMethod,
          cashier: isPlaceholderCashierName(r.cashier) ? '—' : r.cashier || '—',
          status: 'completed',
        }) as Sale
    );
  }, [businessType, dailySales, dailyUnifiedRows]);

  const dailyVisibleRows = useMemo(() => {
    if (!dailyShowOnlyRemoved) return dailyUnifiedRows.filter((r) => !isRemovedSaleStatus(r.status));
    return dailyUnifiedRows.filter((r) => isRemovedSaleStatus(r.status));
  }, [dailyUnifiedRows, dailyShowOnlyRemoved]);

  const dailyKindVisibleRows = useMemo(() => {
    const out: DailyUnifiedRow[] = [];
    for (const row of dailyVisibleRows) {
      const next = applyDailyKindFilter(row, dailyKindFilter);
      if (next) out.push(next);
    }
    return out;
  }, [dailyVisibleRows, dailyKindFilter]);

  const dailyActiveRows = useMemo(
    () => dailyUnifiedRows.filter((r) => !isRemovedSaleStatus(r.status)),
    [dailyUnifiedRows]
  );

  const dailyKindActiveRows = useMemo(() => {
    const out: DailyUnifiedRow[] = [];
    for (const row of dailyActiveRows) {
      // Yazdırma özeti ham `total` toplar. Açık ve mahsup avans bilgi satırıdır;
      // buraya girerse peşinat ikinci kez yazılır. Ekran listesi onları gösterir.
      // İade edilmeyen iptal peşinatı nete bir kez yazılmak üzere kalır.
      if (
        (row as { isAvans?: boolean }).isAvans === true
        && (row as { isForfeitedDeposit?: boolean }).isForfeitedDeposit !== true
      ) continue;
      const next = applyDailyKindFilter(row, dailyKindFilter);
      if (next) out.push(next);
    }
    return out;
  }, [dailyActiveRows, dailyKindFilter]);

  const dailyKindGridRows = useMemo(() => {
    const kindLabels = {
      service: tm('reportsDailyKindService'),
      product: tm('reportsDailyKindProduct'),
      mixed: tm('reportsDailyKindMixed'),
      all: tm('reportsDailyKindAll'),
      reservation: tm('reportsDailyKindReservation') || 'Rezervasyon',
      return: tm('reportsDailyKindReturn') || 'İade',
      expense: tm('reportsDailyKindExpense') || 'Gider',
      cancelled: tm('reportsDetStatusCancelled') || 'İptal',
    };
    return dailyKindVisibleRows.map((row) => {
      const hour = formatSaleWallClockTime(dailyRowWallClockSource(row));
      const bucket = normalizePaymentMethodBucket(row.paymentMethod);
      const st = String(row.status ?? 'completed').toLowerCase();
      const isCancelled = st === 'cancelled' || st === 'canceled';
      const isRefunded = st === 'refunded';
      const isReturn = st === 'return';
      // Bug 14: header `paymentMethod='veresiye'` olsa bile payments[]
      // üzerinden tahsil/kısmıtahsil/kalan ayrımı yap; Ödeme kolonu
      // tek "Veresiye" yazmasın. ARAM: 50.000 brüt + 5.000 peşin +
      // 45.000 kalan → "Karma (5.000 peşin + 45.000 veresiye)".
      // Bug 2026-10-13 aqua: Sale.discount (brüt - net) rapora aktarılmazsa
      // kalan = brüt - tahsilat = iskonto → "veresiye" gibi görünüyor.
      const erpForKind = row.erpSale;
      const kindInfo = dailyPaymentKind({
        total: Number(row.total) || 0,
        paymentMethod: erpForKind?.paymentMethod ?? row.paymentMethod,
        payments: erpForKind?.payments ?? undefined,
        discount: Number(erpForKind?.discount ?? row.discount ?? 0) || 0,
      });
      const reservationAdjusted = erpForKind?.id
        ? reservationRemainingBySale.get(String(erpForKind.id))
        : undefined;
      if (reservationAdjusted != null && reservationAdjusted + 0.004 < kindInfo.remaining) {
        kindInfo.remaining = reservationAdjusted;
        if (reservationAdjusted <= 0.004) kindInfo.kind = 'cash';
        else if (kindInfo.collected > 0) kindInfo.kind = 'mixed';
      }
      let paymentLabelText = tm(paymentMethodBucketTranslationKey(bucket));
      if (kindInfo.total > 0 && kindInfo.kind === 'mixed') {
        // X peşin + Y veresiye — sıra: önce peşin (tahsil edilen), sonra kalan
        const paidStr = formatNumber(kindInfo.collected, 0, false);
        const remStr = formatNumber(kindInfo.remaining, 0, false);
        paymentLabelText = tm('dailyPaymentMixed')
          .replace('{paid}', paidStr)
          .replace('{remaining}', remStr);
      } else if (kindInfo.kind === 'cash') {
        paymentLabelText = tm('dailyPaymentCashOnly');
      } else if (kindInfo.kind === 'credit') {
        paymentLabelText = tm('dailyPaymentCreditOnly');
      }
      // Rezervasyon peşinatı (is_deposit=true veya notes'ta parent_sale/sale_group):
      // "Nakit/Peşin" yerine "Rezervasyon Tutarı" göster. Kullanıcı
      // isteği — ödeme kolonunda fişin türü net olmalı.
      if (isDepositSale(row.erpSale as Partial<Sale> | undefined) || row.isDeposit) {
        paymentLabelText = tm('paymentLabelReservationDeposit') || 'Rezervasyon Tutarı';
      }
      // AVANS → FATURA (Basit Model): cari avansı ayrı rozet
      if (row.isAvans && row.isForfeitedDeposit !== true) {
        paymentLabelText = tm('paymentLabelAvans') || 'Rezervasyon Tutarı';
      }
      return {
        ...row,
        hour,
        invoiceDate: dailySalesDetailInvoiceDateRaw({
          date: row.date,
          erpSale: row.erpSale,
        }),
        // 09.10.2026 — cari_avans satırları için TÜR kolonu "Rezervasyon"
        // rozeti gösterir (eskiden `kind='product'` üzerinden "Ürün"
        // yazıyordu). İade fişi de ürün/hizmet kind'inde kalır; etiket
        // "İade" olur. Tutar alanları burada değişmez.
        kindLabel: dailySalesDetailKindLabel(row, kindLabels),
        paymentLabel: paymentLabelText,
        statusLabel: row.isForfeitedDeposit && reportFicheShowsCancel(row)
          ? (tm('reportsDetStatusCancelled') || 'İptal')
          : isReturn
            ? 'Satış İade'
            : isCancelled && reportFicheShowsCancel(row)
              ? (tm('reportsDetStatusCancelled') || 'İptal')
              : isRefunded
                ? tm('reportsDetStatusRefunded')
                : tm('reportsDetStatusCompleted'),
      };
    });
  }, [dailyKindVisibleRows, tm, reservationRemainingBySale]);

  /** Param kapalıysa CH_ODEME (tedarikçi/cari ödeme) günlük giderden çıkarılır */
  const showDailySupplierPayments = isReportMenuParamEnabled(
    'daily-report-supplier-payments',
    reportMenuParams,
  );
  const showDailyCardTotalSales = isReportMenuParamEnabled(
    'daily-report-card-total-sales',
    reportMenuParams,
  );
  const showDailyCardTotalRevenue = isReportMenuParamEnabled(
    'daily-report-card-total-revenue',
    reportMenuParams,
  );
  const showDailyCardTotalDiscount = isReportMenuParamEnabled(
    'daily-report-card-total-discount',
    reportMenuParams,
  );
  const showDailyCardCash = isReportMenuParamEnabled('daily-report-card-cash', reportMenuParams);
  const showDailyCardCard = isReportMenuParamEnabled('daily-report-card-card', reportMenuParams);
  const showDailyCardSalesReturn = isReportMenuParamEnabled(
    'daily-report-card-sales-return',
    reportMenuParams,
  );
  const showDailyCardAmountCollected = isReportMenuParamEnabled(
    'daily-report-card-amount-collected',
    reportMenuParams,
  );
  const showDailyCardRemainingAccount = isReportMenuParamEnabled(
    'daily-report-card-remaining-account',
    reportMenuParams,
  );
  const showDailyCardTotalExpense = isReportMenuParamEnabled(
    'daily-report-card-total-expense',
    reportMenuParams,
  );
  const showDailyCardNet = isReportMenuParamEnabled('daily-report-card-net', reportMenuParams);
  const dailyExpenseRowsForReport = useMemo(() => {
    if (showDailySupplierPayments) return dailyExpenseRows;
    return dailyExpenseRows.filter((r) => r.typeCode !== 'CH_ODEME');
  }, [dailyExpenseRows, showDailySupplierPayments]);
  const expenseFxSummary = useMemo(
    () => summarizeReportFx(
      dailyExpenseRowsForReport.map((row) => ({
        amount: row.amount,
        currency: row.currencyCode,
        exchangeRate: row.exchangeRate,
      })),
      reportCurrency,
    ),
    [dailyExpenseRowsForReport, reportCurrency],
  );
  const totalExpensesForReport = useMemo(
    () => reportAmountInBase(
      dailyExpenseRowsForReport.map((row) => ({
        amount: row.amount,
        currency: row.currencyCode,
        exchangeRate: row.exchangeRate,
      })),
      reportCurrency,
    ),
    [dailyExpenseRowsForReport, reportCurrency],
  );
  const cashExpensesForReport = useMemo(
    () => dailyExpenseRowsForReport.reduce((sum, row) => sum + (row.isCash ? row.amount : 0), 0),
    [dailyExpenseRowsForReport],
  );
  const dailySalesDetailGridRows = useMemo(() => {
    if (dailyKindFilter !== 'all' || dailyShowOnlyRemoved) return dailyKindGridRows;
    const expenseRows = buildDailySalesDetailExpenseRows(
      dailyKindGridRows,
      dailyExpenseRowsForReport.map((row) => ({
        key: row.key,
        ficheNo: row.ledgerFicheNo || '—',
        amount: row.amount,
        date: row.date,
        createdAt: row.createdAt,
        enteredById: row.enteredById,
        enteredByName: row.enteredByName,
        description: row.description,
        category: resolveExpenseCategoryLabel(row.category, { translate: tm }) || row.category,
        partyName: row.partyName,
        paymentMethod: row.paymentMethod,
        isCash: row.isCash,
      })),
      tm('reportsDailyKindExpense') || 'Gider',
      userNameById,
    );
    if (expenseRows.length === 0) return listDailyDetailGridRows(dailyKindGridRows);
    const mapped = expenseRows.map((row) => {
      const bucket = normalizePaymentMethodBucket(row.paymentMethod);
      const paymentLabel = row.isCash || bucket === 'cash'
        ? tm('cashLabel')
        : bucket === 'card'
          ? tm('cardLabel')
          : bucket === 'transfer'
            ? tm('reportsPaymentPieTransfer')
            : tm('reportsPaymentOther');
      const unified: DailyUnifiedRow = {
        key: row.key,
        source: 'expense',
        receiptNumber: row.receiptNumber,
        date: row.date,
        customerName: row.customerName,
        beforeDiscount: 0,
        total: Number(row.total) || 0,
        discount: 0,
        paymentMethod: row.paymentMethod,
        status: 'outflow',
        collected: 0,
        remaining: 0,
        isExpense: true,
        isDeposit: false,
        isAvans: false,
        kind: 'unknown',
        serviceTotal: 0,
        productTotal: 0,
        serviceDiscount: 0,
        productDiscount: 0,
        serviceBefore: 0,
        productBefore: 0,
      };
      return {
        ...unified,
        cashier: row.cashier,
        hour: row.hour,
        invoiceDate: row.invoiceDate || dailySalesDetailInvoiceDateRaw({ date: row.date }),
        kindLabel: row.kindLabel,
        paymentLabel,
        statusLabel: tm('out') || 'Çıkış',
      };
    });
    return listDailyDetailGridRows([...dailyKindGridRows, ...mapped]);
  }, [dailyKindFilter, dailyShowOnlyRemoved, dailyKindGridRows, dailyExpenseRowsForReport, tm, userNameById]);

  /**
   * Net (Nakit) = brüt ciro + rezervasyon kutusu − iade − indirim − gider.
   * Günlük ciro iadeyi bir kez düşmüş hâldedir; iade kartı tekrar düşülmez.
   * Ciro brüt belge tutarıdır. İndirim ayrıdır ve bir kez düşülür.
   * Adisyon neti indirimi zaten düşmüşse ikinci kez düşülmez.
   * Rezervasyon kutusu açık ve iptal peşinatıdır, bir kez eklenir.
   * Kapanan peşinat kutudan çıkar, hizmet tutarı cirodadır, ikinci kez yok.
   * Gider bir kez düşer. Virman gider değildir.
   */
  const reservationForRange = useMemo(
    () => clipReservationToDayEndRange({
      appointments: dailyAppointments,
      avansRows: dailyAvansList,
      depositSales: dailyDepositSales,
    }, movementFrom, movementTo),
    [dailyAppointments, dailyAvansList, dailyDepositSales, movementFrom, movementTo],
  );

  const dailyNetNakitAlways = useMemo(
    () => {
      const adisyonNet = businessType === 'restaurant' && dailySalesActive.length === 0;
      return reportDisplayNet({
        revenue: dailyTotal,
        discount: adisyonNet ? 0 : dailyRevenueDiscount(dailySalesActive),
        reservationAmount: cancelledUnclosedReservationBox(reservationForRange).amount,
        returnDeduction: 0,
        expenses: totalExpensesForReport,
        expenseEnabled: true,
      });
    },
    [businessType, dailySalesActive, dailyTotal, reservationForRange, totalExpensesForReport],
  );

  const dailyExpenseGridRows = useMemo(() => {
    return dailyExpenseRowsForReport.map((row) => {
      const createdAt = String(row.createdAt || '').trim();
      const hasClock = Boolean(createdAt) && !isBusinessDayClockAnchor(createdAt);
      let timeLabel: string;
      if (hasClock) {
        timeLabel = selectedDateFrom !== selectedDateTo
          ? formatSaleWallClockDateTime({ date: row.date, created_at: createdAt })
          : formatSaleWallClockTime({ date: row.date, created_at: createdAt });
      } else {
        const dateRaw = String(row.date || '');
        const parsed = new Date(dateRaw);
        if (Number.isNaN(parsed.getTime())) {
          timeLabel = dateRaw.slice(11, 19) || dateRaw.slice(0, 10) || '—';
        } else if (isBusinessDayClockAnchor(dateRaw)) {
          timeLabel =
            selectedDateFrom !== selectedDateTo
              ? formatShortDate(dateRaw) || '—'
              : '—';
        } else if (selectedDateFrom !== selectedDateTo) {
          timeLabel = parsed.toLocaleString('tr-TR');
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(dateRaw.slice(0, 10)) && dateRaw.length <= 10) {
          timeLabel = '—';
        } else {
          timeLabel = parsed.toLocaleTimeString('tr-TR');
        }
      }
      const bucket = normalizePaymentMethodBucket(row.paymentMethod);
      const payLabel =
        row.isCash || bucket === 'cash'
          ? tm('cashLabel')
          : bucket === 'card'
            ? tm('cardLabel')
            : bucket === 'transfer'
              ? tm('reportsPaymentPieTransfer')
              : tm('reportsPaymentOther');
      const storedCategory = String(row.category || '').trim();
      const categoryLabel = storedCategory
        ? resolveExpenseCategoryLabel(storedCategory, { translate: tm })
        : '';
      return {
        ...row,
        timeLabel,
        typeLabel: labelDailyExpenseType(row.typeCode),
        category: categoryLabel || row.partyName || '—',
        payLabel,
      };
    });
  }, [dailyExpenseRowsForReport, selectedDateFrom, selectedDateTo, tm, labelDailyExpenseType]);

  const dailyReturnRows = useMemo(
    () => dailySales.filter((s) => isReturnSale(s)),
    [dailySales],
  );
  const dailyReturnTotal = useMemo(
    () => dailyReturnRows.reduce((sum, s) => sum + Math.abs(Number(s.total) || 0), 0),
    [dailyReturnRows],
  );

  const closeDailyRowReceiptModal = useCallback(() => {
    setDailyRowReceiptModal(null);
    setDailyRowReceiptHtml('');
    setDailyRowReceiptLoading(false);
    setDailyRowReceiptPreviewH(520);
  }, []);

  const openDailyRowReceiptModal = useCallback(
    async (row: DailyUnifiedRow) => {
      if (row.isExpense || row.source === 'expense') return;
      setDailyRowReceiptModal(row);
      setDailyRowReceiptLoading(true);
      setDailyRowReceiptHtml('');
      try {
        const sale: Sale | null =
          row.source === 'erp' && row.erpSale
            ? row.erpSale
            : row.source === 'rest' && row.restOrder
              ? restOrderToSaleForReceipt(row.restOrder)
              : null;
        if (!sale) {
          toast.error(tm('reportToastReceiptMissing'));
          closeDailyRowReceiptModal();
          return;
        }
        const firmNrForReceipt =
          (selectedFirm?.firm_nr && String(selectedFirm.firm_nr).trim()) ||
          (selectedFirm?.nr != null ? String(selectedFirm.nr).padStart(3, '0') : undefined);
        const rs = await getReceiptSettings(firmNrForReceipt);
        const total = Number(sale.total) || 0;
        const bucket = normalizePaymentMethodBucket(sale.paymentMethod);
        const methodForReceipt =
          bucket === 'card' ? 'card'
            : bucket === 'credit' ? 'veresiye'
              : bucket === 'transfer' ? 'transfer'
                : bucket === 'cash' ? 'cash'
                  : 'veresiye';
        const split = saleCollectedSplit(sale);
        const receiptPayments = Array.isArray(sale.payments) && sale.payments.length > 0 && Math.abs(split.collected) > 1e-9
          ? sale.payments.map((p) => ({
              method: String(p.method || methodForReceipt),
              amount: Number(p.amount) || 0,
              currency: p.currency || reportCurrency || 'IQD',
            }))
          : [{ method: methodForReceipt, amount: total, currency: reportCurrency || 'IQD' }];
        const html = buildReceipt80mmPrintHtml({
          sale,
          paymentData: {
            payments: receiptPayments,
            totalPaid: receiptPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
            change: Number(sale.change) || 0,
          },
          receiptSettings: rs,
          companyNameFallback: selectedFirm?.name?.trim() || selectedFirm?.title?.trim() || 'RetailEX',
          firmTitle: selectedFirm?.title?.trim() || selectedFirm?.name?.trim() || '',
          locale: language === 'en' || language === 'ar' || language === 'ku' ? language : 'tr',
          currencyCode: reportCurrency || selectedFirm?.ana_para_birimi || undefined,
        });
        setDailyRowReceiptHtml(html);
        setDailyRowReceiptPreviewH(400);
      } catch (e: any) {
        console.error('[ReportsModule] Fiş önizleme:', e);
        toast.error(e?.message || tm('reportToastReceiptLoadFail'));
        closeDailyRowReceiptModal();
      } finally {
        setDailyRowReceiptLoading(false);
      }
    },
    [closeDailyRowReceiptModal, language, reportCurrency, selectedFirm, tm]
  );

  const printDailyRowReceipt = useCallback(() => {
    if (!dailyRowReceiptHtml) return;
    void printReportHtml(dailyRowReceiptHtml, {
      preferMainDocument: shouldPreviewReportPrint(isMobile),
    }).catch(() => toast.error(tm('reportToastPrintFrameFail')));
  }, [dailyRowReceiptHtml, isMobile, tm]);

  const confirmReportAction = useCallback((message: string) => {
    return new Promise<{ approved: boolean; reason: string }>((resolve) => {
      reportConfirmResolverRef.current = resolve;
      setReportConfirmMessage(message);
      setReportConfirmReason('');
      setReportConfirmOpen(true);
    });
  }, []);

  const resolveReportConfirm = useCallback((approved: boolean) => {
    setReportConfirmOpen(false);
    const resolver = reportConfirmResolverRef.current;
    reportConfirmResolverRef.current = null;
    if (resolver) resolver({ approved, reason: reportConfirmReason.trim() });
    setReportConfirmReason('');
  }, [reportConfirmReason]);

  const handleDeleteDailyErpSale = useCallback(async () => {
    const inv = dailyRowReceiptModal?.erpSale;
    const id = inv?.id && isSaleRowUuid(String(inv.id)) ? String(inv.id).trim() : '';
    if (!id || !inv?.receiptNumber) return;
    const { approved, reason } = await confirmReportAction(
      tm('reportConfirmDeleteErpSale').replace('{n}', String(inv.receiptNumber))
    );
    if (!approved) return;
    try {
      const { invoicesAPI } = await import('../../services/api/invoices');
      // Fiziksel silme yerine iade/iptal: kayıt raporlarda görünmeye devam eder.
      const ok = await invoicesAPI.refund(id, {
        firmNr: (inv as any).firmNr,
        periodNr: (inv as any).periodNr,
        receiptNumber: inv.receiptNumber,
        reason,
      });
      if (!ok) {
        console.error('[ReportsModule] refund returned false', { id, receipt: inv.receiptNumber });
        toast.error(tm('reportToastCancelOrderFail'));
        return;
      }
      const { useSaleStore } = await import('../../store');
      await Promise.all([
        useSaleStore.getState().loadSales(500),
        loadReportRangeSales(),
      ]);
      if (businessType === 'restaurant') {
        await loadRestOrdersForSelectedDate();
      }
      toast.success(tm('invoiceCancelled'));
      closeDailyRowReceiptModal();
    } catch (e: any) {
      console.error('[ReportsModule] Fatura silme:', e);
      toast.error(e?.message || tm('reportToastDeleteFail'));
    }
  }, [businessType, closeDailyRowReceiptModal, confirmReportAction, dailyRowReceiptModal?.erpSale, loadReportRangeSales, loadRestOrdersForSelectedDate, tm]);

  /** Günlük rapor fişinden satış iade (trcode 3) formu — alış iade (6) değil */
  const handleCreateSalesReturnFromDailyRow = useCallback(async () => {
    const sale = dailyRowReceiptModal?.erpSale;
    if (!sale) {
      toast.error(tm('reportsCreateSalesReturnFail'));
      return;
    }
    const id = sale.id && isSaleRowUuid(String(sale.id)) ? String(sale.id).trim() : '';
    if (!id) {
      toast.error(tm('reportsCreateSalesReturnFail'));
      return;
    }
    if (isReturnSale(sale) || isRemovedSaleStatus(sale.status)) {
      toast.error(tm('reportsCreateSalesReturnAlreadyReturn'));
      return;
    }
    try {
      toast.info(tm('reportsCreateSalesReturnOpening'));
      const { invoicesAPI } = await import('../../services/api/invoices');
      const full = await invoicesAPI.getById(id);
      const src = full ?? null;
      const receiptNo = String(sale.receiptNumber || src?.invoice_no || '').trim();
      const items = Array.isArray(src?.items)
        ? src!.items.map((it: any) => ({ ...it }))
        : Array.isArray(sale.items)
          ? sale.items.map((it: any, index: number) => ({
              id: `ret-${index}`,
              type: 'Malzeme',
              code: it.productId || it.productCode || it.code || '',
              productId: it.productId,
              productName: it.productName,
              description: it.productName || it.description || '',
              quantity: Math.abs(Number(it.quantity) || 0),
              unit: it.unit || 'Adet',
              unitPrice: Number(it.price ?? it.unitPrice) || 0,
              price: Number(it.price ?? it.unitPrice) || 0,
              discount: Number(it.discount) || 0,
              discountPercent: Number(it.discount) || 0,
              total: Math.abs(Number(it.total) || 0),
              netAmount: Math.abs(Number(it.total) || 0),
              multiplier: it.multiplier || 1,
            }))
          : [];
      const editData: Record<string, unknown> = {
        // Yeni fatura — kaynak fiş no'sunu invoice_no olarak taşıma (yeni numara üretilsin)
        customer_id: src?.customer_id || sale.customerId,
        customer_name: src?.customer_name || sale.customerName,
        customer_code: (src as any)?.customer_code,
        payment_method: src?.payment_method || sale.paymentMethod || 'ACIK_CARI',
        currency: src?.currency || reportCurrency,
        currency_rate: src?.currency_rate ?? 1,
        document_no: receiptNo || undefined,
        notes: receiptNo ? `Satış iade — Fiş: ${receiptNo}` : 'Satış iade',
        cashier: resolveWriteCashierName(
          (src as any)?.cashier || sale.cashier || '',
        ),
        store_id:
          (src?.store_id && !isPlaceholderDeviceName(String(src.store_id))
            ? String(src.store_id)
            : sale.storeId && !isPlaceholderDeviceName(String(sale.storeId))
              ? String(sale.storeId)
              : undefined),
        source: 'daily-report-return',
        items,
      };
      closeDailyRowReceiptModal();
      const detail = {
        screen: 'sales-invoice-return' as const,
        posSalesReturn: { editData, openForm: true },
      };
      window.dispatchEvent(new CustomEvent('switchToManagement'));
      window.dispatchEvent(new CustomEvent('navigateToScreen', { detail }));
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('navigateToScreen', { detail }));
      }, 150);
    } catch (e: any) {
      console.error('[ReportsModule] Satış iade oluştur:', e);
      toast.error(e?.message || tm('reportsCreateSalesReturnFail'));
    }
  }, [closeDailyRowReceiptModal, dailyRowReceiptModal?.erpSale, reportCurrency, tm]);

  const handleDeleteDailyRestOrder = useCallback(async () => {
    const o = dailyRowReceiptModal?.restOrder;
    const id = o?.id != null ? String(o.id).trim() : '';
    const orderNo = dailyRowReceiptModal?.receiptNumber || id;
    if (!id) return;
    const { approved } = await confirmReportAction(
      tm('reportConfirmCancelRestOrder').replace('{n}', String(orderNo))
    );
    if (!approved) {
      return;
    }
    try {
      await RestaurantService.cancelOrder(id);
      toast.success(tm('reportToastOrderCancelled'));
      closeDailyRowReceiptModal();
      await loadRestOrdersForSelectedDate();
    } catch (e: any) {
      console.error('[ReportsModule] Adisyon iptal:', e);
      toast.error(e?.message || tm('reportToastCancelOrderFail'));
    }
  }, [closeDailyRowReceiptModal, confirmReportAction, dailyRowReceiptModal, loadRestOrdersForSelectedDate, tm]);

  // Ad: `reservationAggregate` (production build minify çakışmasını
  // önlemek için açık isim). Günlük özet satırı brüt / kalan gösterir.
  const reservationAggregate = useMemo(
    () => reservationPendingForRange(
      reservationForRange.appointments,
      movementFrom,
      movementTo,
    ),
    [reservationForRange, movementFrom, movementTo],
  );

  // Z Report — ERP satış + satış iade (trcode 3); restoranda adisyon yedek
  const generateZReport = () => {
    const zFrom = zReportRange.from;
    const zTo = zReportRange.to;
    const inReportPeriod = (k: string) => k >= zFrom && k <= zTo;
    const dateLabel = formatReportsDateRangeTr(zFrom, zTo);
    const allDaySales = reportRangeSales.filter((s) => inReportPeriod(localCalendarDateKey(s.date)));
    const zSalesWithCanceled = [
      ...reportRangeSales,
      ...reportRangeCanceledSales.filter((sale) => !reportRangeSales.some((row) => row.id === sale.id)),
    ];
    const zExpenses = dailyExpenseRowsForReport.map((row) => ({ date: row.date, amount: row.amount }));
    const reservationSource = reservationForRange;
    const buildFromErpSales = () => {
      const extraCash = extraCustomerCollectionsNotOnSales(kasaLinesForSelectedDate, allDaySales);
      const base = applyExtraCashCollections(
        buildPosZReportForRange(reportRangeSales, zFrom, zTo, dateLabel),
        extraCash,
      );
      const statement = composeDayEndZStatementForRange({
        sales: zSalesWithCanceled,
        expenses: zExpenses,
        dateFrom: zFrom,
        dateTo: zTo,
        dateLabel,
        reservation: reservationSource,
      });
      return {
        dateFrom: zFrom,
        dateTo: zTo,
        dateLabel,
        totalSales: statement.transactionCount,
        returnCount: allDaySales.filter((s) => isReturnSale(s)).length,
        amountBeforeDiscount: statement.grossSales,
        totalAmount: base.totalAmount,
        netSales: statement.netSales,
        netCash: statement.netCash,
        totalExpenses: statement.expense,
        reservationDeposit: statement.reservationAmount,
        cashAmount: base.cashAmount + reservationTopUp.cash,
        cardAmount: base.cardAmount + reservationTopUp.card,
        creditAmount: dailyRemaining,
        otherAmount: base.otherAmount,
        totalDiscount: statement.discount,
        refundAmount: statement.salesReturn,
        canceledSales: statement.cancelCount,
        canceledAmount: statement.cancelAmount,
        firstSale: base.firstSale,
        lastSale: base.lastSale,
        cashierStats: statement.cashierStats,
      };
    };

    if (businessType === 'restaurant') {
      const erpPositive = allDaySales.filter((s) => !isReturnSale(s) && !isRemovedSaleStatus(s.status));
      const erpReturns = allDaySales.filter(isReturnSale);
      if (erpPositive.length > 0 || erpReturns.length > 0) {
        return buildFromErpSales();
      }
      let cashAmount = 0;
      let cardAmount = 0;
      let creditAmount = 0;
      restOrdersClosedOnSelectedDate.forEach((o: any) => {
        const split = saleCollectedSplit({
          total: restOrderNetAmount(o),
          paymentMethod: restaurantPaymentBucket(restOrderPaymentMethod(o)),
        });
        cashAmount += Number(split.cash) || 0;
        cardAmount += Number(split.card) || 0;
        creditAmount += Number(split.credit) || 0;
      });
      const extraCash = extraCustomerCollectionsNotOnSales(kasaLinesForSelectedDate, reportRangeSales);
      cashAmount += extraCash + reservationTopUp.cash;
      cardAmount += reservationTopUp.card;
      creditAmount = Math.max(0, creditAmount - extraCash - reservationOutsideSplit);
      const ro = [...restOrdersClosedOnSelectedDate].sort(
        (a: any, b: any) =>
          new Date(a.closed_at || a.closedAt || a.opened_at).getTime() -
          new Date(b.closed_at || b.closedAt || b.opened_at).getTime()
      );
      const statement = composeDayEndZStatementForRange({
        sales: [
          ...restOrdersClosedOnSelectedDate.map((order) => restOrderToDayEndSale(order)),
          ...reportRangeCanceledSales,
        ],
        expenses: zExpenses,
        dateFrom: zFrom,
        dateTo: zTo,
        dateLabel,
        reservation: reservationSource,
      });
      return {
        dateFrom: zFrom,
        dateTo: zTo,
        dateLabel,
        totalSales: statement.transactionCount,
        returnCount: 0,
        amountBeforeDiscount: statement.grossSales,
        totalAmount: statement.netSales + statement.salesReturn + statement.expense,
        netSales: statement.netSales,
        netCash: statement.netCash,
        totalExpenses: statement.expense,
        reservationDeposit: statement.reservationAmount,
        cashAmount,
        cardAmount,
        creditAmount,
        otherAmount: 0,
        totalDiscount: statement.discount,
        firstSale: ro.length > 0 ? String(ro[0].order_no || ro[0].id || '-') : '-',
        lastSale: ro.length > 0 ? String(ro[ro.length - 1].order_no || ro[ro.length - 1].id || '-') : '-',
        canceledSales: statement.cancelCount,
        refundAmount: statement.salesReturn,
        canceledAmount: statement.cancelAmount,
        cashierStats: statement.cashierStats,
      };
    }

    return buildFromErpSales();
  };

  // En Çok Satanlar + Kategori Performansı. İade satırı artı gelse de bir kez düşülür.
  // Peşinat ciroya yazılmaz. Stok katalogdan okunur, bu hesap stoku değiştirmez.
  const erpAnalysisRank = (salesSource?: Sale[]) => {
    const periodSales = salesSource === undefined ? erpSalesForReportPeriod : salesSource;
    if (!periodSales || !Array.isArray(periodSales)) {
      return summarizeRankNet([], { categoryOf: () => '—' });
    }
    const catalog = catalogProducts?.length ? catalogProducts : products || [];
    const otherCat = tm('bCatOther') || 'Diğer';
    const serviceCat = tm('rptAnalysisColService') || tm('service') || 'Hizmet';
    const beautyCatalog = beautyServicesCatalog.map((service) => ({
      id: service.id,
      name: service.name,
      parent_category: service.parent_category ?? undefined,
      category: service.category != null ? String(service.category) : undefined,
    }));
    const findCatalogProduct = (productId: string) => {
      const key = String(productId ?? '').trim();
      if (!key) return undefined;
      const lower = key.toLowerCase();
      return catalog.find(
        (p) =>
          String(p.id ?? '').trim() === key ||
          String(p.id ?? '').trim().toLowerCase() === lower ||
          String(p.code ?? '').trim().toLowerCase() === lower,
      );
    };
    return summarizeRankNet(periodSales, {
      categoryOf: (line) =>
        resolveAnalysisSaleCategory(
          {
            productId: line.productId,
            productName: line.productName,
            lineType: line.lineType,
            item_type: line.itemType,
          },
          catalog,
          beautyCatalog,
          { other: otherCat, service: serviceCat, tm },
          analysisServiceKeys,
          reportCategoryLookup,
        ),
      productKeyOf: (line) => {
        const hit = findCatalogProduct(line.productId);
        return (String(hit?.id ?? '').trim() || line.productId || line.productName || '—').trim() || '—';
      },
      productNameOf: (line) => {
        const hit = findCatalogProduct(line.productId);
        return String(hit?.name || line.productName || '—');
      },
      inTopSellers: (line) => (products || []).some((p) => p.id === line.productId),
    });
  };

  // Product sales analysis
  const getProductSales = (source?: { sales?: Sale[]; orders?: any[] }) => {
    if (businessType === 'restaurant') {
      const productMap = new Map<string, {
        product: any;
        quantity: number;
        revenue: number;
        discount: number;
      }>();

      const orderList = source?.orders ?? restOrders;
      orderList.forEach(order => {
        (order.items || []).forEach((item: any) => {
          if (item?.is_void === true) return;
          const pid = item.product_id != null && String(item.product_id).trim() !== '' ? String(item.product_id) : '';
          const key = pid || `name:${String(item.product_name ?? '—')}`;
          const existing = productMap.get(key);
          if (existing) {
            existing.quantity += Number(item.quantity || 0);
            existing.revenue += Number(item.subtotal || 0);
            existing.discount += Number(item.discount_amount || 0);
          } else {
            productMap.set(key, {
              product: { id: item.product_id, name: item.product_name, category: item.category_name },
              quantity: Number(item.quantity || 0),
              revenue: Number(item.subtotal || 0),
              discount: Number(item.discount_amount || 0)
            });
          }
        });
      });
      return Array.from(productMap.values()).sort((a, b) => b.revenue - a.revenue);
    }

    return erpAnalysisRank(source?.sales).products
      .flatMap((row) => {
        const product = products.find((p) => p.id === row.productId);
        if (!product) return [];
        return [{
          product,
          quantity: row.quantity,
          revenue: row.revenue,
          discount: row.discount,
        }];
      })
      .sort((a, b) => b.revenue - a.revenue);
  };

  const getPaymentDistribution = () => {
    // Bug-fix: Rezervasyon avansı (henüz hizmet verilmemiş peşinat) satırları
    // `dailyActiveRows` içinde `isDeposit=true` olarak yer alır ve tutarı
    // `extraReservation` üzerinden zaten `REZERVASYON_AVANS` bucket'ına
    // yazılır (cash_lines CH_TAHSILAT + ozel_kod=REZERVASYON). Bu satırlar
    // `saleInputs`'a dahil edilirse — özellikle henüz `is_deposit=true` yazılmamış
    // eski fişlerde — aynı tutar hem NAKIT'e hem REZERVASYON_AVANS'a yazılır ve
    // TOPLAM çift olur (kullanıcı şikâyeti 2026-10-10: "10 nakit rezervasyondan,
    // diptoplam 20 ediyor ama aslında 10"). Çözüm: deposit satırları saleInputs'tan
    // çıkar; çift sayımı engelle. `mapErpSale` deposit fişleri `total=0`
    // yazdığı için zaten bucket'a ekleme yapmaz ama yine de defensive filtre.
    const nonDepositRows = dailyActiveRows.filter(
      (row) => !isDepositSale(row.erpSale as Partial<Sale> | undefined) && row.isDeposit !== true,
    );
    const saleInputs = nonDepositRows.map((row) => ({
      id: row.key,
      total: Number(row.total) || 0,
      paymentMethod: row.erpSale?.paymentMethod ?? row.paymentMethod,
      payments: row.erpSale?.payments ?? null,
      receiptNumber: row.receiptNumber,
      date: saleWallClockRaw(dailyRowWallClockSource(row)) || row.date,
      cashier: row.cashier,
      customerName: row.customerName,
      description: row.customerName || row.receiptNumber || '—',
      // Rezervasyon avansı (henüz hizmet verilmemiş peşinat) — Açık Cari
      // bucket'ına yazılmaz; tutarı Nakit'e kaydırılır. Bu satır deposit
      // filtresinden geçtiği için deposit fişler buraya gelmez; bilgi amaçlı.
      isDeposit: false,
      notes: row.erpSale?.notes,
      // Brüt fiş − net tahsilat = iskonto ise açık cariye yazılmaz.
      // payments[] içindeki ACIK_CARI satırı da bu iskontoysa kovaya girmez.
      // Restoran satırında total zaten nettir; iskonto ikinci kez düşülmez.
      discount: Math.max(
        0,
        Math.abs(Number(row.erpSale?.discount) || 0),
        Math.abs(Number(row.discount) || 0),
      ),
    }));
    const dist = buildPaymentTypeDistribution(saleInputs, {
      extraCash: extraCollections,
      // Rezervasyon avansı ayrı bucket'a (REZERVASYON_AVANS) yazılır;
      // Nakit'i şişirmez. Kullanıcı şikâyeti: 25.000+25.000=50.000 düzeltmesi.
      extraReservation,
      includeZero: true,
    });
    const acik = dist.byCode.ACIK_CARI;
    if (acik && reservationOutsideSplit > 0.004 && acik.amount > 0.004) {
      const detached = detachReservationFromOpenAccount({
        openAccount: acik.amount,
        distributionTotal: dist.totalAmount,
        reservationOutsideSplit,
      });
      acik.amount = detached.openAccount;
      if (detached.openAccount <= 0.004) acik.count = 0;
      dist.totalAmount = detached.distributionTotal;
      for (const row of dist.types) {
        if (row.code === 'ACIK_CARI') {
          row.amount = detached.openAccount;
          if (detached.openAccount <= 0.004) row.count = 0;
        }
        row.percentage = dist.totalAmount !== 0 ? (row.amount / dist.totalAmount) * 100 : 0;
      }
      dist.chartData = dist.chartData
        .map((row) => (row.code === 'ACIK_CARI' ? { ...row, value: detached.openAccount } : row))
        .filter((row) => Math.abs(row.value) > 1e-9);
    }
    const cash = dist.byCode.NAKIT;
    const card = dist.byCode.KREDIKARTI;
    const transfer = dist.byCode.HAVAL;
    const hidden = new Set(['CEK', 'SENET']);
    const visible = dist.types
      .filter((t) => !hidden.has(t.code))
      .map((t) => ({ ...t, label: tm(t.nameKey) }));
    const serviceCash = dist.byCode.NAKIT?.amount ?? 0;
    const reservationDeposit = dist.byCode.REZERVASYON_AVANS?.amount ?? 0;
    // Gider: gider yönetimi (klinik) + kasa çıkış fişi. Bağlı pusula
    // mergeExpensesWithCashOuts ile bir kez sayılır. Kayıt yoksa 0.
    // Nakit tahsilattan bir kez düşülür. Kasa bakiyesi bu çıkışı zaten
    // netlediği için genel toplam bakiyeden gideri ikinci kez düşmez.
    const cashExpenseRows = dailyExpenseRowsForReport.filter(
      (row) => row.isCash && Math.abs(Number(row.amount) || 0) > 0.004,
    );
    // Rezervasyon nakdi çekmecedeki nakittir. Nakit satırına bir kez eklenir.
    // Ayrı satır bilgi olarak kalır; listedTotal ikinci kez saymaz.
    const folded = foldReservationIntoCashStatus({
      openingCash: 0,
      serviceCash,
      cardAmount: dist.byCode.KREDIKARTI?.amount ?? 0,
      transferAmount: dist.byCode.HAVAL?.amount ?? 0,
      reservationCash: reservationDeposit,
      cashOut: 0,
      expense: cashExpensesForReport,
      expenseCount: cashExpenseRows.length,
      paymentTypes: visible,
    });
    const saleReceiptKeys = new Set<string>();
    const rememberReceipt = (value: unknown) => {
      // Fiş no koddur: FIS-138 ile fis-138 aynı tahsilattır.
      const key = String(value ?? '').trim().replace(/İ/g, 'I').toLowerCase();
      if (!key || key === '—' || key === '-') return;
      saleReceiptKeys.add(key);
    };
    for (const row of nonDepositRows) rememberReceipt(row.receiptNumber);
    for (const sale of dailySalesForCash) rememberReceipt(sale.receiptNumber);
    const voucherLines = cashRegisterLedgerLines.length > 0
      ? cashRegisterLedgerLines
      : kasaLinesForSelectedDate;
    const countedExpenseKeys = new Set<string>();
    const rememberExpenseKey = (value: unknown) => {
      const key = String(value ?? '').trim().replace(/İ/g, 'I').toLowerCase();
      if (!key || key === '—' || key === '-') return;
      countedExpenseKeys.add(key);
    };
    for (const row of dailyExpenseRowsForReport) {
      if (!row.isCash) continue;
      rememberExpenseKey(row.ledgerFicheNo);
      rememberExpenseKey(row.sourceId);
    }
    // Satış nakdi (rezervasyon bir kez içinde) durur. Açılış alacak ve
    // satışta olmayan kasa fişleri kendi işaretleriyle eklenir.
    const voucher = cashStatusWithVouchers({
      salesCash: folded.todayCash,
      card: dist.byCode.KREDIKARTI?.amount ?? 0,
      openAccount: acik?.amount ?? dist.byCode.ACIK_CARI?.amount ?? 0,
      transfer: dist.byCode.HAVAL?.amount ?? 0,
      reservation: reservationDeposit,
      expense: cashExpensesForReport,
      countedExpenseKeys,
      lines: voucherLines,
      dateFrom: ledgerFrom,
      dateTo: ledgerTo,
      saleReceiptKeys,
      customerCollectionsInSalesCash: true,
    });
    const flow = cashStatusThreeBoxes({
      salesCash: folded.todayCash,
      reservation: reservationDeposit,
      discount: 0,
      expense: cashExpensesForReport,
      countedExpenseKeys,
      lines: voucherLines,
      dateFrom: ledgerFrom,
      dateTo: ledgerTo,
      saleReceiptKeys,
      customerCollectionsInSalesCash: true,
      balanceFromRegisters: cashStatusActive ? cashStatusQuery.balanceFromRegisters : undefined,
      // Giren ve çıkan kasa fişidir. Kasada olmayan hizmet ve gider yazılmaz.
      countLedgerInflows: true,
    });
    const registerNames: Record<string, string> = {};
    const registerCodes: Record<string, string> = {};
    for (const kasa of cashRegisterCards) {
      const id = String(kasa.id || '').trim();
      if (!id) continue;
      const name = String(kasa.kasa_adi || '').trim();
      const code = String(kasa.kasa_kodu || '').trim();
      if (name && name !== id) registerNames[id] = name;
      if (code && code !== id) registerCodes[id] = code;
    }
    const movements = cashStatusMovementRows({
      salesCash: folded.todayCash,
      reservation: reservationDeposit,
      expense: cashExpensesForReport,
      countedExpenseKeys,
      lines: voucherLines,
      dateFrom: ledgerFrom,
      dateTo: ledgerTo,
      saleReceiptKeys,
      customerCollectionsInSalesCash: true,
      registerNames,
      registerCodes,
    });
    const voucherAmount = (code: string, fallback: number) => {
      if (code === 'NAKIT') return voucher.todayCash;
      if (code === 'KREDIKARTI') return voucher.card;
      if (code === 'ACIK_CARI') return voucher.openAccount;
      if (code === 'HAVAL') return voucher.transfer;
      if (code === 'GIDER') return voucher.expense;
      return fallback;
    };
    const collectionBase = Math.round(
      (voucher.todayCash + voucher.card + voucher.openAccount + voucher.transfer + Number.EPSILON) * 100,
    ) / 100;
    const types = folded.paymentTypes.map((row) => {
      const source = visible.find((item) => item.code === row.code);
      const label = row.deduction
        ? (tm('cashStatusExpense') || 'Gider')
        : (source?.label || row.label || row.code);
      const amount = voucherAmount(row.code, Number(row.amount) || 0);
      const percentage = row.informational || row.deduction || collectionBase === 0
        ? 0
        : (amount / collectionBase) * 100;
      return {
        ...(source || {}),
        ...row,
        amount,
        percentage,
        label,
      };
    });
    const chartData = types
      .filter((row) => !row.informational && !row.deduction && Math.abs(Number(row.amount) || 0) > 1e-9)
      .map((row) => ({
        name: row.label,
        value: row.amount,
        count: row.count || 0,
        code: row.code,
        color: row.color,
      }));
    return {
      ...dist,
      chartData,
      cash: cash ? { ...cash, amount: voucher.todayCash } : cash,
      card: card ? { ...card, amount: voucher.card } : card,
      transfer: transfer ? { ...transfer, amount: voucher.transfer } : transfer,
      types,
      listedTotal: voucher.grandTotal,
      collectionTotal: collectionBase,
      expense: voucher.expense,
      serviceCash,
      reservationDeposit,
      todayCash: voucher.todayCash,
      openingCash: voucher.openingCash,
      closingCash: voucher.closingCash,
      totalIn: flow.totalIn,
      totalOut: flow.totalOut,
      priorBalance: flow.priorBalance,
      formulaBalance: flow.balance,
      movements,
    };
  };

  const getPaymentTypeMovements = (code: PaymentFormCode): PaymentTypeMovement[] => {
    // Bug-fix 2026-10-10: deposit satırları saleInputs'tan çıkar (getPaymentDistribution
    // ile aynı neden — çift sayım). Burada sadece deposit olanlar filtrelenir;
    // `extraReservation` ile REZERVASYON_AVANS koduna eklenen cash_lines ayrıca
    // buildPaymentTypeMovements içinde kendi satırı olarak eklenir (id=
    // 'extra-reservation-collect').
    const nonDepositRows = dailyActiveRows.filter(
      (row) => !isDepositSale(row.erpSale as Partial<Sale> | undefined) && row.isDeposit !== true,
    );
    const saleInputs = nonDepositRows.map((row) => ({
      id: row.key,
      total: Number(row.total) || 0,
      paymentMethod: row.erpSale?.paymentMethod ?? row.paymentMethod,
      payments: row.erpSale?.payments ?? null,
      receiptNumber: row.receiptNumber,
      date: saleWallClockRaw(dailyRowWallClockSource(row)) || row.date,
      cashier: row.cashier,
      customerName: row.customerName,
      description: row.customerName || row.receiptNumber || '—',
      isDeposit: false,
      notes: row.erpSale?.notes,
      discount: Math.max(
        0,
        Math.abs(Number(row.erpSale?.discount) || 0),
        Math.abs(Number(row.discount) || 0),
      ),
    }));
    const rows = buildPaymentTypeMovements(saleInputs, code, {
      extraCash: extraCollections,
      extraCashLabel: tm('reportsExtraCashCollections') || 'Ek tahsilat (CH)',
      extraReservation,
      extraReservationLabel: tm('reportsExtraReservationCollections') || 'Rezervasyon avansı tahsilatı',
    });
    // Nakit satırı rezervasyonu içerir; hareket dökümü de aynı tutarı göstermeli.
    if (code === 'NAKIT' && Math.abs(extraReservation) > 0.004) {
      const reservationRows = buildPaymentTypeMovements(saleInputs, 'REZERVASYON_AVANS', {
        extraReservation,
        extraReservationLabel: tm('reportsExtraReservationCollections') || 'Rezervasyon avansı tahsilatı',
      });
      for (const row of reservationRows) {
        rows.push({ ...row, id: `${row.id}-in-cash`, methodCode: 'NAKIT' });
      }
    }
    return rows;
  };

  const getCashierPerformance = () => {
    const cashierMap = new Map<string, any>();
    const saleCashierById = new Map<string, string>();
    dailyActiveRows.forEach((row) => {
      // Rezervasyon avansı (henüz hizmet verilmemiş peşinat) Ciro/işlem
      // sayacına katılmamalı — kullanıcı isteği: "işlem sayısı 1 ama
      // buradaya rezervasyonu da işlem gibi almış".
      // AVANS → FATURA (Basit Model): cari_avans'tan gelen sanal satırlar da
      // işlem/ciro sayacına katılmamalı — avans zaten ilgili sales satırının
      // peşinatıdır; aksi halde aynı hizmet için 2x işlem + avans tutarı
      // + net tutarı toplanır (kullanıcı şikayeti 2026-10-09 guzel DB).
      if (
        isDepositSale(row.erpSale as Partial<Sale> | undefined) ||
        row.isDeposit === true ||
        row.isAvans === true
      ) {
        return;
      }
      const rawName = String(row.cashier || '').trim();
      const name = rawName && !isPlaceholderCashierName(rawName) ? rawName : '—';
      const existing = cashierMap.get(name) || { name, salesCount: 0, totalRevenue: 0, avgSale: 0, cashSales: 0, cardSales: 0 };
      existing.salesCount += 1;
      // Ciro = hizmet başına tam fiyat (avans dahil). `row.total` mapInvoiceToSale'den
      // `sales.net_amount` (peşinat düşülmüş tahsilat) ile geliyor; tam ciro için
      // `sale.subtotal` = `sales.total_net` (avans + net) kullanılır.
      // Kullanıcı isteği 2026-10-09 guzel DB: "3 randevu, 1'er işlem, tam ciro
      // 200.000 tek satır olmalı" (örn. 75K hizmet için avans 25K + net 50K).
      const sale = row.erpSale as (Partial<Sale> & { total_net?: number | null }) | undefined;
      const net = Number(sale?.subtotal ?? row.total) || 0;
      existing.totalRevenue += net;
      existing.avgSale = existing.totalRevenue / existing.salesCount;
      // Kasa/kart tahsilatı ise peşinat (avans) dahil **tahsil edilen** tutar —
      // burada avans zaten ayrı sanal satır olarak düşürüldü, geriye kalan ana
      // fiş tahsilatı (saleCollectedSplit `sale.total`'a değil `payments`'a bakar;
      // tahsilat alanı doluysa doğru yansır).
      const split = row.erpSale
        ? saleCollectedSplit(row.erpSale)
        : saleCollectedSplit({ total: net, paymentMethod: row.paymentMethod });
      existing.cashSales += Number(split.cash) || 0;
      existing.cardSales += Number(split.card) || 0;
      const saleId = String(row.erpSale?.id || '').trim();
      if (saleId) saleCashierById.set(saleId, name);
      cashierMap.set(name, existing);
    });
    // Kasaya giren rezervasyon nakdi, fiş kırılımında yoksa kasiyere yazılır.
    // Toplam ciro ve işlem sayısı aynı kalır (50.000 ciro, nakit 35.000 + 15.000).
    const shares = reservationCashByCashier({
      cashierNames: Array.from(cashierMap.keys()),
      avans: dailyAvansList.map((row) => ({
        amount: Number((row as { amount?: number }).amount) || 0,
        method: (row as { payment_method?: string }).payment_method,
        appliedSaleId: (row as { applied_sale_id?: string }).applied_sale_id,
        status: (row as { status?: string }).status,
      })),
      saleCashierById,
      appliedCashBySaleId,
      topUp: reservationTopUp,
      isCard: (method) => normalizePaymentMethodBucket(method) === 'card',
    });
    for (const [name, share] of shares) {
      const existing = cashierMap.get(name);
      if (!existing) continue;
      existing.cashSales += share.cash;
      existing.cardSales += share.card;
    }
    return Array.from(cashierMap.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);
  };

  /** Seçili günün birleşik satırından özet — tüm iş kolu yapıları (ERP + gerekiyorsa restoran). */
  const computeDayReportStats = () => {
    const totalSales = dailyActiveRows.reduce((sum, r) => sum + r.total, 0);
    const payments = dailyActiveRows.reduce((acc: Record<string, number>, r) => {
      // 16.10.2026 — appliedAvans ile DUBLE senaryosu gibi peşinat ile
      // ödenen kısım veresiye olarak şişmesin.
      const applied = r.erpSale
        ? dailyAppliedAvans.get(String(r.erpSale.id)) || 0
        : 0;
      const split = r.erpSale
        ? saleCollectedSplit(r.erpSale, applied)
        : saleCollectedSplit({ total: Number(r.total) || 0, paymentMethod: r.paymentMethod }, applied);
      acc['NAKİT'] = (acc['NAKİT'] || 0) + (split.cash || 0);
      acc['POS'] = (acc['POS'] || 0) + (split.card || 0);
      if (split.remaining > 0) acc['VERESİYE'] = (acc['VERESİYE'] || 0) + split.remaining;
      return acc;
    }, {});
    const discountTotal = dailyActiveRows.reduce((sum, r) => sum + (Number(r.discount) || 0), 0);
    return {
      totalSales,
      payments,
      discountTotal,
      orderCount: dailyActiveRows.length,
    };
  };

  const restStats = computeDayReportStats();
  const zReport = generateZReport();
  const productSales = getProductSales();
  const cashierPerformance = getCashierPerformance();

  // Top Products Report (En Çok Satan Ürünler) — yalnızca gerçek satış/kalem verisi; sahte örnek yok
  const getTopProducts = (limit: number = 20, source?: ReturnType<typeof getProductSales>) => {
    const list = source ? [...source] : productSales;
    return list
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, limit)
      .map((item, index) => {
        const pid = item.product?.id;
        const catalog = Array.isArray(products) && pid ? products.find(p => p.id === pid) : undefined;
        const qty = Number(item.quantity || 0);
        const rev = Number(item.revenue || 0);
        return {
          id: String(pid ?? `${item.product?.name}-${index}`),
          rank: index + 1,
          name: String(item.product?.name ?? '—'),
          category: String(item.product?.category ?? '—'),
          quantity: qty,
          revenue: rev,
          avgPrice: qty > 0 ? rev / qty : 0,
          stock: catalog?.stock ?? (item.product as any)?.stock ?? 0,
        };
      });
  };

  // Category Analysis
  type CategoryAnalysisItem = { product_name: string; quantity: number; subtotal: number };
  type CategoryAnalysis = {
    name: string;
    totalRevenue: number;
    totalQuantity: number;
    productCount: number;
    avgPrice: number;
    items?: CategoryAnalysisItem[];
  };

  const getCategoryAnalysis = (source?: { sales?: Sale[]; orders?: any[] }): CategoryAnalysis[] => {
    if (businessType === 'restaurant') {
      const categoryMap = new Map<string, {
        name: string;
        totalRevenue: number;
        totalQuantity: number;
        productCount: number;
        avgPrice: number;
        productIds: Set<string>;
        items?: CategoryAnalysisItem[];
      }>();

      const orderList = source?.orders ?? restOrders;
      orderList.forEach(order => {
        (order.items || []).forEach((item: any) => {
          const categoryName = item.category_name || 'Diğer';
          const existing = categoryMap.get(categoryName);
          // Distinct SKU — quantity/stok değil
          const productKey = String(
            item.product_id ?? item.productId ?? item.menu_item_id ?? item.product_code ?? item.productCode ?? item.product_name ?? item.productName ?? ''
          ).trim() || '—';
          if (existing) {
            existing.totalRevenue += Number(item.subtotal || 0);
            existing.totalQuantity += Number(item.quantity || 0);
            existing.avgPrice = existing.totalQuantity > 0 ? existing.totalRevenue / existing.totalQuantity : 0;
            existing.productIds.add(productKey);
            existing.productCount = existing.productIds.size;
            if (!existing.items) existing.items = [];
            existing.items.push({
              product_name: String(item.product_name ?? item.productName ?? '—'),
              quantity: Number(item.quantity ?? 0),
              subtotal: Number(item.subtotal ?? 0),
            });
          } else {
            categoryMap.set(categoryName, {
              name: categoryName,
              totalRevenue: Number(item.subtotal || 0),
              totalQuantity: Number(item.quantity || 0),
              productCount: 1,
              productIds: new Set([productKey]),
              avgPrice: Number(item.unit_price || 0),
              items: [
                {
                  product_name: String(item.product_name ?? item.productName ?? '—'),
                  quantity: Number(item.quantity ?? 0),
                  subtotal: Number(item.subtotal ?? 0),
                },
              ],
            });
          }
        });
      });
      return Array.from(categoryMap.values())
        .map(({ productIds: _ids, ...rest }) => rest)
        .sort((a, b) => b.totalRevenue - a.totalRevenue);
    }

    return erpAnalysisRank(source?.sales).categories;
  };

  // Hourly Analysis — seçili güne göre (restoranda günlük birleşik satır saatleri)
  // Avans (`isAvans === true`) Hariç: cari_avans kayıtları hizmet tamamlandığında
  // oluşan ana fişin peşinat parçasıdır; aynı randevu için avans + ana fiş çifti
  // tek işlem sayılır (1 randevu = 1 işlem). Aksi halde 14:00 → 2, 15:00 → 4
  // gibi iki katı şişmiş işlem sayısı raporlanır.
  const getHourlyAnalysis = () => {
    const hourlyMap = new Map<number, { hour: number; sales: number; revenue: number; count: number }>();

    const bump = (hour: number, total: number) => {
      const existing = hourlyMap.get(hour);
      if (existing) {
        existing.sales += 1;
        existing.revenue += total;
        existing.count += 1;
      } else {
        hourlyMap.set(hour, { hour, sales: 1, revenue: total, count: 1 });
      }
    };

    for (const row of dailyUnifiedRows) {
      // Avans kayıtlarını (cari_avans sanal satırları) atla; bunlar ana fişin
      // peşinatıdır ve saatlik analizde ayrı işlem olarak sayılmamalıdır.
      // Yalnızca `isAvans` işaretli sanal satırları değil, ERP satışlarının
      // içinden de deposit (`isDeposit`) fişlerini çıkarıyoruz ki aynı randevu
      // hem deposit hem ana fişle 2 kez sayılmasın.
      if (row.isAvans === true) continue;
      if (row.isDeposit === true) continue;
      const hour = saleWallClockHourLocal(dailyRowWallClockSource(row));
      if (hour == null) continue;
      // Bug-fix 2026-10-11 — Ciro = "tahsil edilen nakit" (saatlik analiz).
      // Önceki: `Number(row.total)` (hizmet tam tutarı, brüt).
      // Yeni: ERP satışında paid_amount / payments → nakit/kart/havale toplamı
      //       (kalan cari borç Ciro sayılmaz; iptal = 0).
      // `row.collected` kaynak tarafında zaten hesaplanıyor olabilir, ancak
      // beauty/special durumlar veya rest kaynaklı satırlar için de tutarlı
      // olsun diye merkezi helper'a düşürüyoruz.
      let ciro = 0;
      if (row.erpSale) {
        const s = row.erpSale as Sale & {
          paid_amount?: number | null;
          payment_status?: string | null;
        };
        ciro = saleActualCollected({
          total: Number(s.total) || 0,
          total_price: Number(s.total) || 0,
          paid_amount: Number(s.paid_amount) || 0,
          deposit_amount: Number((s as any).deposit_amount) || 0,
          remainder_paid_amount: Number((s as any).remainder_paid_amount) || 0,
          status: s.status,
          payment_status: s.payment_status,
          payment_method: s.paymentMethod,
        });
      } else if (typeof row.collected === 'number' && Number.isFinite(row.collected)) {
        // ERP satışı dışındaki satırlar (restoran vb.) için merkezi tahsilat alanı.
        ciro = Math.max(0, row.collected);
      } else {
        ciro = Math.max(0, Number(row.total) || 0);
      }
      bump(hour, ciro);
    }

    return Array.from(hourlyMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => ({
        ...v,
        label: `${v.hour.toString().padStart(2, '0')}:00`,
      }));
  };

  // Cash Status Report — seçili dönem + getPaymentDistribution ile aynı ödeme tipi listesi
  const getCashStatus = () => {
    const dist = getPaymentDistribution();
    const cardTotal = dist.card.amount;
    const transferTotal = dist.transfer.amount;
    /**
     * Rezervasyon peşinatı kasadaki gerçek nakittir. Günlük nakit ve kapanış
     * bu tutarı bir kez içerir. Ayrı kart bilgi olarak kalır; ciroya eklenmez.
     * 35.000 hizmet + 15.000 rezervasyon → günlük nakit 50.000, genel toplam 50.000.
     */
    const serviceCash = Number(dist.serviceCash) || 0;
    const reservationDeposit = Number(dist.reservationDeposit) || 0;
    /**
     * Günlük nakit, satış tahsilatı artı dönem kasa fişleridir.
     * Açılış alacak bu tutardan bir kez düşer. Rezervasyon ayrıca eklenmez.
     */
    const todayCash = Number(dist.todayCash) || 0;
    /**
     * Açık cari henüz tahsil edilmemiş alacaktır; kasa toplamına girmez.
     * Rezervasyon nakdi ise tahsil edilmiştir ve todayCash içindedir.
     */
    const acikCariAmount = dist.byCode.ACIK_CARI?.amount ?? 0;
    const collectionBeforeExpense = Number(dist.collectionTotal ?? dist.listedTotal) || 0;
    const todayTotal = collectionBeforeExpense - acikCariAmount;

    const todayKey = istanbulTodayDateKey();
    const ledgerReady = cashRegisterLedgerLines.length > 0 || kasaLinesForSelectedDate.length > 0;
    const openingCash = ledgerReady
      ? (Number(dist.openingCash) || 0)
      : (
        ledgerFrom === todayKey && ledgerTo === todayKey
          ? readOpeningCashForReports(businessType)
          : 0
      );
    const expenses = Number(dist.expense) || 0;
    const closingFromVouchers = Number(dist.closingCash);
    const closingCash = ledgerReady && Number.isFinite(closingFromVouchers)
      ? closingFromVouchers
      : Math.round(((openingCash + todayCash - expenses) + Number.EPSILON) * 100) / 100;
    const netCashMovement = todayCash - expenses;
    const totalCollection = todayCash + cardTotal + transferTotal;

    const map = new Map<string, number>();
    for (const row of dailyUnifiedRows) {
      if (row.paymentMethod !== 'card' && row.paymentMethod !== 'gateway') continue;
      const label = row.paymentMethod === 'gateway' ? tm('reportsVirtualPos') : tm('creditCard');
      map.set(label, (map.get(label) || 0) + (Number(row.total) || 0));
    }

    let cards = Array.from(map.entries())
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount);

    if (cardTotal > 0 && cards.length === 0) {
      cards = [{ name: tm('creditCard'), amount: cardTotal }];
    }

    return {
      openingCash,
      todayCash,
      todayCard: cardTotal,
      todayTransfer: transferTotal,
      todayTotal,
      reservationDeposit,
      serviceCash,
      totalCollection,
      netCashMovement,
      expenses,
      closingCash,
      cashDifference: 0,
      cards,
      paymentTypes: dist.types as CashStatusPaymentLine[],
      distributionTotal: Number(dist.listedTotal) || 0,
      totalIn: Number(dist.totalIn) || 0,
      totalOut: Number(dist.totalOut) || 0,
      priorBalance: Number(dist.priorBalance) || 0,
      formulaBalance: Number(dist.formulaBalance) || 0,
      movements: dist.movements,
    };
  };

  const cashStatusMovementLabels = (): CashStatusMovementLabels => ({
    title: tm('cashStatusMovementsTitle'),
    empty: tm('cashStatusMovementsEmpty'),
    total: tm('cashStatusMovementsTotal'),
    date: tm('cashStatusColDate'),
    flow: tm('cashStatusColFlow'),
    party: tm('cashStatusColParty'),
    description: tm('cashStatusColDescription'),
    method: tm('cashStatusColMethod'),
    register: tm('cashStatusColRegister'),
    amount: tm('cashStatusColAmount'),
    flowIn: tm('cashStatusFlowIn'),
    flowOut: tm('cashStatusFlowOut'),
    methodCash: tm('cashStatusMethodCash'),
    methodCard: tm('cashStatusMethodCard'),
    methodTransfer: tm('cashStatusMethodHavale'),
    categories: {
      sale: tm('cashStatusCatSale'),
      deposit: tm('cashStatusCatDeposit'),
      collection: tm('cashStatusCatCollection'),
      openingDebit: tm('cashStatusCatOpeningDebit'),
      openingCredit: tm('cashStatusCatOpeningCredit'),
      expense: tm('cashStatusCatExpense'),
      payment: tm('cashStatusCatPayment'),
      virman: tm('cashStatusCatVirman'),
      bankIn: tm('cashStatusCatBankIn'),
      bankOut: tm('cashStatusCatBankOut'),
      cashIn: tm('cashStatusCatCashIn'),
      cashOut: tm('cashStatusCatCashOut'),
      other: tm('cashStatusCatOther'),
    },
  });

  const cashStatusFigureLabels = (): CashStatusFigureLabels => ({
    totalIn: tm('cashStatusTotalIn'),
    totalInHint: cashStatusQuery.filtered ? tm('cashStatusTotalInHint') : tm('cashStatusTotalInYearHint'),
    totalOut: tm('cashStatusTotalOut'),
    totalOutHint: cashStatusQuery.filtered ? tm('cashStatusTotalOutHint') : tm('cashStatusTotalOutYearHint'),
    balance: tm('cashStatusBalance'),
    balanceHint: tm(cashStatusBalanceHintKey(cashStatusQuery.filtered)),
    registersTitle: tm('cashStatusTabRegisters'),
    registerName: tm('rptCashRegisterName'),
    registerAmount: tm('cashStatusRegisterAmount'),
    registersTotal: tm('cashStatusRegistersTotal'),
    registersEmpty: tm('cashStatusRegistersEmpty'),
  });

  const getCashRegisterStatusRows = () => {
    const ledger = cashRegisterLedgerLines.length > 0
      ? cashRegisterLedgerLines
      : kasaLinesForSelectedDate;
    const saleReceiptKeys = new Set<string>();
    const rememberReceipt = (value: unknown) => {
      const key = String(value ?? '').trim().replace(/İ/g, 'I').toLowerCase();
      if (!key || key === '—' || key === '-') return;
      saleReceiptKeys.add(key);
    };
    for (const row of dailyActiveRows) {
      if (isDepositSale(row.erpSale as Partial<Sale> | undefined) || row.isDeposit === true) continue;
      rememberReceipt(row.receiptNumber);
    }
    for (const sale of dailySalesForCash) rememberReceipt(sale.receiptNumber);
    return cashRegisterStatusFromLedger({
      registers: cashRegisterCards.map((kasa) => ({
        id: kasa.id,
        code: kasa.kasa_kodu,
        name: kasa.kasa_adi || kasa.kasa_kodu || kasa.id,
      })),
      lines: ledger,
      dateFrom: ledgerFrom,
      dateTo: ledgerTo,
      unassignedLabel: tm('cashStatusUnassignedRegister'),
      cashRefunds: cashRefundsFromSales(dailySalesForCash, dailyAppliedAvans),
      saleReceiptKeys,
    });
  };

  const renderCashRegisterPanels = () => {
    const rows = getCashRegisterStatusRows();
    const moneyText = (amount: number) => `${formatNumber(amount, 2, false)} ${reportCurrency}`;
    const gapHint = cashRegisterExpenseGaps(rows).map((gap) => {
      const detail = gap.otherCashOuts
        .map((slice) => `${cashDrawerOutflowLabel(slice.code, tm)} ${moneyText(slice.amount)}`)
        .join(', ');
      const parts = [
        fillReportTemplate(tm('cashStatusDrawerGapLead'), {
          register: gap.label,
          gap: moneyText(gap.gap),
        }),
      ];
      if (detail) {
        parts.push(fillReportTemplate(tm('cashStatusDrawerGapOther'), { detail }));
      }
      if (Math.abs(gap.residual) > 0.004) {
        parts.push(fillReportTemplate(tm('cashStatusDrawerGapResidual'), {
          amount: moneyText(gap.residual),
        }));
      }
      parts.push(tm('cashStatusDrawerGapKept'));
      return parts.join(' ');
    }).join(' ');
    const hint = [tm('cashStatusDrawerHint'), gapHint].filter((part) => String(part || '').trim()).join(' ');
    return (
      <CashRegisterDrawerGrid
        rows={cashRegisterDrawerLines(rows)}
        currency={reportCurrency}
        labels={{
          registerName: tm('rptCashRegisterName'),
          cash: tm('paymentCash'),
          card: tm('paymentCreditCard'),
          openAccount: tm('paymentOpenAccount'),
          transfer: tm('paymentTransfer'),
          expense: tm('cashStatusExpense'),
          reservation: tm('paymentReservationDeposit'),
          balance: tm('cashStatusRegisterBalance'),
          footer: tm('cashStatusRegistersTotal'),
          hint,
          empty: tm('cashStatusRegistersEmpty'),
        }}
      />
    );
  };

  // Discount Report
  const getDiscountReport = () => {
    if (!erpSalesForReportPeriod || !Array.isArray(erpSalesForReportPeriod)) return [];
    const discountMap = new Map<string, {
      name: string;
      discountAmount: number;
      salesCount: number;
      avgDiscount: number;
      isFallback: boolean;
    }>();

    // E3: "Genel İndirim" tek fallback tüm indirimleri yutuyordu; kategori
    // belirsizse artık ayrı "Diğer İndirim" sütununda göster. Yalnızca gerçekten
    // boş string/null/undefined için fallback uygulanır.
    const FALLBACK_KEY = tm('reportsOtherDiscount');

    erpSalesForReportPeriod.forEach(sale => {
      if (sale.discount > 0) {
        const rawReason = (sale as any).discountReason;
        const isUnset =
          rawReason == null ||
          (typeof rawReason === 'string' && rawReason.trim() === '');
        const discountReason = isUnset ? FALLBACK_KEY : String(rawReason);
        const existing = discountMap.get(discountReason);
        if (existing) {
          existing.discountAmount += sale.discount;
          existing.salesCount += 1;
          existing.avgDiscount = existing.discountAmount / existing.salesCount;
          if (isUnset) existing.isFallback = true;
        } else {
          discountMap.set(discountReason, {
            name: discountReason,
            discountAmount: sale.discount,
            salesCount: 1,
            avgDiscount: sale.discount,
            isFallback: isUnset,
          });
        }
      }
    });

    return Array.from(discountMap.values()).sort((a, b) => b.discountAmount - a.discountAmount);
  };

  // Stock Status Report
  const getStockStatus = () => {
    const lowStockThreshold = 30;

    const safeNumber = (v: unknown): number => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      const n = parseFloat(String(v ?? '').replace(',', '.'));
      return Number.isFinite(n) ? n : 0;
    };

    const minLevelFor = (p: Product) => {
      const m = p.minStock ?? p.min_stock ?? p.criticalStock;
      const mm = safeNumber(m);
      return mm > 0 ? mm : lowStockThreshold;
    };

    const stockOf = (p: Product) => safeNumber(p.stock);

    const outOfStock = products.filter(p => stockOf(p) <= 0);
    const lowStock = products.filter(p => {
      const s = stockOf(p);
      return s > 0 && s <= minLevelFor(p);
    });
    const normalStock = products.filter(p => stockOf(p) > minLevelFor(p));

    // Envanter stok değeri = qty × ort. alış (ağırlıklı ort. → kart cost/purchase_price).
    // Satış fiyatına ASLA düşülmez — aksi halde bilanço/malzeme değer şişer.
    const unitCostOf = (p: Product): number => {
      const id = String(p.id || '');
      const code = String((p as Product & { code?: string }).code || '').trim();
      const fromAvg =
        (id && avgCostByProductId.get(id)) ||
        (code && avgCostByCode.get(code)) ||
        0;
      if (fromAvg > 0) return fromAvg;
      return productCardUnitCost(p as Product & { cost?: number; purchase_price?: number });
    };
    const totalStockValue = products.reduce((sum, p) => {
      const s = stockOf(p);
      const unitCost = unitCostOf(p);
      // Negatif stok izinliyken eksi miktar eksi değere yansır (sıfırlama yok)
      return sum + s * unitCost;
    }, 0);

    const lowStockItems = lowStock.slice(0, 20).map(p => {
      const s = stockOf(p);
      const price = safeNumber(p.price);
      const unitCost = unitCostOf(p);
      const minStock = minLevelFor(p);
      return {
        name: productLabelForReport(p, tm('reportsUnnamedProduct')),
        category: productCategoryForReport(p),
        stock: s,
        minStock,
        price,
        unitCost,
        value: s * unitCost
      };
    });

    return {
      totalProducts: products.length,
      totalStockValue: Number.isFinite(totalStockValue) ? totalStockValue : 0,
      outOfStock: outOfStock.length,
      lowStock: lowStock.length,
      normalStock: normalStock.length,
      lowStockItems,
      lowStockThreshold
    };
  };

  /** Raporlarda satış verisinin kaç güne yayıldığı (devir yıllıklandırma için) */
  const getSalesPeriodDays = (): number => {
    if (businessType === 'restaurant') {
      if (restOrders.length === 0) return 1;
      const keys = new Set<string>();
      restOrders.forEach((o: any) => {
        const d = o.closed_at ?? o.closedAt ?? o.date;
        const k = d ? localCalendarDateKey(d) : '';
        if (k) keys.add(k);
      });
      return Math.max(1, keys.size);
    }
    if (!erpSalesForReportPeriod || erpSalesForReportPeriod.length === 0) return 1;
    const keys = new Set<string>();
    erpSalesForReportPeriod.forEach(s => {
      const k = localCalendarDateKey(s.date);
      if (k) keys.add(k);
    });
    return Math.max(1, keys.size);
  };

  const getLastSaleTimeByProductId = (): Map<string, number> => {
    const map = new Map<string, number>();
    const upd = (id: string, ms: number) => {
      if (!id || !Number.isFinite(ms) || ms < 86400000) return;
      const p = map.get(id);
      if (p == null || ms > p) map.set(id, ms);
    };
    if (businessType === 'restaurant') {
      restOrders.forEach((o: any) => {
        const raw = o.closed_at ?? o.closedAt ?? o.date;
        const t = raw instanceof Date ? raw.getTime() : new Date(raw).getTime();
        if (!Number.isFinite(t)) return;
        eachRestOrderItem(o, (it: any) => upd(String(it.product_id ?? ''), t));
      });
    } else {
      effectiveCatalogSales.forEach(s => {
        const t = saleWallClockTimestamp(s);
        if (!Number.isFinite(t) || t <= 0) return;
        s.items.forEach(it => upd(String(it.productId), t));
      });
    }
    return map;
  };

  const getStockAgingReport = () => {
    const lowStockThreshold = 30;
    const safeNumber = (v: unknown): number => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      const n = parseFloat(String(v ?? '').replace(',', '.'));
      return Number.isFinite(n) ? n : 0;
    };
    const stockOf = (p: Product) => safeNumber(p.stock);
    const lastSale = getLastSaleTimeByProductId();
    const now = Date.now();
    const dayMs = 86400000;

    const rows = products
      .filter(p => !(p as any).isService && !(p as any).is_service)
      .filter(p => stockOf(p) !== 0)
      .map(p => {
        const sid = String(p.id);
        const last = lastSale.get(sid);
        let days: number;
        if (last != null) days = Math.floor((now - last) / dayMs);
        else if (p.updated_at) {
          const t = new Date(p.updated_at).getTime();
          days = Number.isFinite(t) ? Math.floor((now - t) / dayMs) : 3650;
        } else if (p.created_at) {
          const t = new Date(p.created_at).getTime();
          days = Number.isFinite(t) ? Math.floor((now - t) / dayMs) : 3650;
        } else days = 9999;

        let bucket: string;
        let bucketKey: 'fresh' | 'normal' | 'slow' | 'critical';
        if (days <= 30) {
          bucket = tm('reportsStockAgeBucketFreshLong');
          bucketKey = 'fresh';
        } else if (days <= 90) {
          bucket = tm('reportsStockAgeBucket31');
          bucketKey = 'normal';
        } else if (days <= 180) {
          bucket = tm('reportsStockAgeBucket91180');
          bucketKey = 'slow';
        } else {
          bucket = tm('reportsStockAgeBucket180');
          bucketKey = 'critical';
        }

        const stk = stockOf(p);
        const price = safeNumber(p.price);
        // B5: Stok yaşlandırma raporu — değer sütunu maliyet üzerinden
        const c = safeNumber((p as Product & { cost?: number }).cost);
        const unitCost = c > 0 ? c : price;
        return {
          id: sid,
          name: productLabelForReport(p, tm('reportsUnnamedProduct')),
          category: productCategoryForReport(p),
          stock: stk,
          daysSinceMovement: days,
          bucket,
          bucketKey,
          unitCost,
          value: stk * unitCost,
        };
      })
      .sort((a, b) => b.daysSinceMovement - a.daysSinceMovement);

    const summary = {
      fresh: rows.filter(r => r.bucketKey === 'fresh').length,
      normal: rows.filter(r => r.bucketKey === 'normal').length,
      slow: rows.filter(r => r.bucketKey === 'slow').length,
      critical: rows.filter(r => r.bucketKey === 'critical').length,
      totalSkus: rows.length,
      totalValue: rows.reduce((s, r) => s + r.value, 0),
      hint:
        businessType === 'restaurant' ? tm('reportsStockAgeHintRest') : tm('reportsStockAgeHintRetail'),
    };
    return { rows, summary, lowStockThreshold };
  };

  const getStockTurnoverReport = () => {
    const periodDays = getSalesPeriodDays();
    const safeNumber = (v: unknown): number => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      const n = parseFloat(String(v ?? '').replace(',', '.'));
      return Number.isFinite(n) ? n : 0;
    };
    const stockOf = (p: Product) => safeNumber(p.stock);

    const soldById = new Map<string, { qty: number; revenue: number }>();
    productSales.forEach(item => {
      const id = String(item.product?.id ?? '');
      if (!id) return;
      soldById.set(id, {
        qty: Number(item.quantity || 0),
        revenue: Number(item.revenue || 0),
      });
    });

    const seen = new Set<string>();
    type TurnRow = {
      id: string;
      name: string;
      category: string;
      soldQty: number;
      revenue: number;
      stock: number;
      periodDays: number;
      ratio: number | null;
      annualizedTurnover: number | null;
      daysCover: number | null;
    };
    const rows: TurnRow[] = [];

    productSales.forEach(item => {
      const id = String(item.product?.id ?? '');
      if (!id) return;
      seen.add(id);
      const catalog = products.find(p => p.id === id);
      const soldQty = Number(item.quantity || 0);
      const revenue = Number(item.revenue || 0);
      const stock = catalog ? stockOf(catalog) : 0;
      const ratio = stock > 0 ? soldQty / stock : soldQty > 0 ? null : 0;
      const dailySales = soldQty / periodDays;
      const annualizedTurnover =
        stock > 0 && dailySales > 0 ? (dailySales * 365) / stock : stock > 0 && soldQty === 0 ? 0 : null;
      const daysCover = dailySales > 0 && stock > 0 ? stock / dailySales : null;
      rows.push({
        id,
        name: catalog ? productLabelForReport(catalog, tm('reportsUnnamedProduct')) : String(item.product?.name ?? '—'),
        category: catalog ? productCategoryForReport(catalog) : String(item.product?.category ?? '—'),
        soldQty,
        revenue,
        stock,
        periodDays,
        ratio,
        annualizedTurnover,
        daysCover,
      });
    });

    products.forEach(p => {
      if ((p as any).isService || (p as any).is_service) return;
      const id = p.id;
      if (seen.has(id)) return;
      const stk = stockOf(p);
      if (stk === 0) return;
      seen.add(id);
      rows.push({
        id,
        name: productLabelForReport(p, tm('reportsUnnamedProduct')),
        category: productCategoryForReport(p),
        soldQty: 0,
        revenue: 0,
        stock: stk,
        periodDays,
        ratio: stk > 0 ? 0 : null,
        annualizedTurnover: stk > 0 ? 0 : null,
        daysCover: null,
      });
    });

    rows.sort((a, b) => (b.annualizedTurnover ?? -1) - (a.annualizedTurnover ?? -1));

    return {
      rows,
      periodDays,
      hint:
        businessType === 'restaurant'
          ? tm('reportsStockTurnHintRest').replace('{n}', String(periodDays))
          : tm('reportsStockTurnHintRetail').replace('{n}', String(periodDays)),
    };
  };

  const getStockAbcReport = () => {
    const safeNumber = (v: unknown): number => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      const n = parseFloat(String(v ?? '').replace(',', '.'));
      return Number.isFinite(n) ? n : 0;
    };
    const stockOf = (p: Product) => safeNumber(p.stock);

    const revenueById = new Map<string, number>();
    productSales.forEach(item => {
      const id = String(item.product?.id ?? '');
      if (!id) return;
      revenueById.set(id, Number(item.revenue || 0));
    });

    type AbcRow = {
      id: string;
      name: string;
      category: string;
      revenue: number;
      stock: number;
      stockValue: number;
      metric: number;
      cumPct: number;
      abc: 'A' | 'B' | 'C';
    };

    const unitCostOf = (p: Product): number => {
      const id = String(p.id || '');
      const code = String((p as Product & { code?: string }).code || '').trim();
      const fromAvg =
        (id && avgCostByProductId.get(id)) ||
        (code && avgCostByCode.get(code)) ||
        0;
      if (fromAvg > 0) return fromAvg;
      return productCardUnitCost(p as Product & { cost?: number; purchase_price?: number });
    };

    const rowsRaw = products
      .filter(p => !(p as any).isService && !(p as any).is_service)
      .map(p => {
        const revenue = revenueById.get(p.id) || 0;
        const stk = stockOf(p);
        const stockValue = stk * unitCostOf(p);
        const metric = revenue > 0 ? revenue : stockValue;
        return {
          id: p.id,
          name: productLabelForReport(p, tm('reportsUnnamedProduct')),
          category: productCategoryForReport(p),
          revenue,
          stock: stk,
          stockValue,
          metric,
        };
      })
      .filter(r => r.metric > 0)
      .sort((a, b) => b.metric - a.metric);

    const totalMetric = rowsRaw.reduce((s, r) => s + r.metric, 0);
    let running = 0;
    const rows: AbcRow[] = rowsRaw.map(r => {
      running += r.metric;
      const cumPct = totalMetric > 0 ? (running / totalMetric) * 100 : 100;
      let abc: 'A' | 'B' | 'C' = 'C';
      if (totalMetric <= 0) abc = 'C';
      else if (cumPct <= 80) abc = 'A';
      else if (cumPct <= 95) abc = 'B';
      else abc = 'C';
      return { ...r, cumPct, abc };
    });

    const valueByClass = { A: 0, B: 0, C: 0 };
    rows.forEach(r => {
      valueByClass[r.abc] += r.metric;
    });

    const chartData = [
      { name: tm('reportsAbcClassGroupA'), value: valueByClass.A, fill: '#16a34a' },
      { name: tm('reportsAbcClassGroupB'), value: valueByClass.B, fill: '#ca8a04' },
      { name: tm('reportsAbcClassGroupC'), value: valueByClass.C, fill: '#64748b' },
    ].filter(d => d.value > 0);

    return {
      rows,
      totalMetric,
      valueByClass,
      chartData,
      hint: tm('reportsAbcHint'),
    };
  };

  // Payment Distribution Summary — seçili gün, birleşik satır (tüm yapılar)
  const getPaymentSummary = () => {
    const stats = restStats;
    const totalSales = stats.totalSales;
    const cashAmount = stats.payments['NAKİT'] || 0;
    const cardAmount = stats.payments['POS'] || 0;
    const otherAmount = Math.max(0, totalSales - cashAmount - cardAmount);

    return {
      total: stats.orderCount,
      cash: { count: 0, amount: cashAmount, percentage: totalSales > 0 ? (cashAmount / totalSales) * 100 : 0 },
      card: { count: 0, amount: cardAmount, percentage: totalSales > 0 ? (cardAmount / totalSales) * 100 : 0 },
      transfer: { count: 0, amount: otherAmount, percentage: totalSales > 0 ? (otherAmount / totalSales) * 100 : 0 },
      chartData: [
        { name: tm('reportsPaymentPieCash'), value: cashAmount, count: 0, fill: '#10b981' },
        { name: tm('reportsPaymentPieCard'), value: cardAmount, count: 0, fill: '#3b82f6' },
        { name: tm('reportsPaymentOther'), value: otherAmount, count: 0, fill: '#f59e0b' },
      ],
    };
  };

  const escHtml = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  type DailyReportPrintFormat = 'a4' | '80mm';

  /** Günlük rapor — A4 veya 80 mm termal */
  const printDailySalesReport = async (format: DailyReportPrintFormat) => {
    const firmNrForPrint =
      (selectedFirm?.firm_nr && String(selectedFirm.firm_nr).trim()) ||
      (selectedFirm?.nr != null ? String(selectedFirm.nr).padStart(3, '0') : undefined);
    const dailyFirmHeader = await loadCenteredFirmHeader({
      firmNr: firmNrForPrint,
      firm: {
        firmaAdi: selectedFirm?.firma_adi,
        title: selectedFirm?.title,
        name: selectedFirm?.name,
      },
    });
    const firmHeaderHtml = dailyFirmHeader.html;
    const lang = language as ModuleLanguage;
    const L = (key: string) => translateModule(key, lang);
    const dateLabel = formatReportsDateRangeTr(selectedDateFrom, selectedDateTo);
    const titleDates = reportHtmlTitleDateSegment(selectedDateFrom, selectedDateTo);
    const restBlockDateParam =
      selectedDateFrom === selectedDateTo ? selectedDateFrom : `${selectedDateFrom} – ${selectedDateTo}`;

    const removedRows = dailyUnifiedRows.filter((r) => isRemovedSaleStatus(r.status));
    const kindPrintLabel = (row: DailyUnifiedRow) =>
      dailySalesDetailKindLabel(row, {
        service: L('reportsDailyKindService'),
        product: L('reportsDailyKindProduct'),
        mixed: L('reportsDailyKindMixed'),
        all: L('reportsDailyKindAll'),
        reservation: L('reportsDailyKindReservation'),
        return: L('reportsDailyKindReturn'),
      });
    const printKindFilterLabel =
      dailyKindFilter === 'service'
        ? L('reportsDailyKindService')
        : dailyKindFilter === 'product'
          ? L('reportsDailyKindProduct')
          : L('reportsDailyKindAll');
    const printNet = dailyKindActiveRows.reduce((sum, r) => sum + (Number(r.total) || 0), 0);
    const printDisc = dailyKindActiveRows.reduce((sum, r) => sum + (Number(r.discount) || 0), 0);
    let printCash = dailyCash;
    let printCard = dailyCard;
    let printVeresiye = dailyRemaining;
    /** Tahsil edilen (nakit+kart+havale) — print brüt/nakit Net ayrımı için */
    let printCollected = printCash + printCard;
    if (dailyKindFilter !== 'all') {
      printCash = 0;
      printCard = 0;
      printVeresiye = 0;
      printCollected = 0;
      for (const row of dailyKindActiveRows) {
        const share = dailyKindAmountShare(row, dailyKindFilter);
        const split = row.erpSale
          ? saleCollectedSplit(row.erpSale)
          : saleCollectedSplit({ total: Number(row.total) || 0, paymentMethod: row.paymentMethod });
        printCash += (Number(split.cash) || 0) * share;
        printCard += (Number(split.card) || 0) * share;
        printCollected += (Number(split.collected) || 0) * share;
        if (row.erpSale ? !isReturnSale(row.erpSale) : String(row.status || '').toLowerCase() !== 'return') {
          const adjustedRem = row.erpSale?.id != null
            ? reservationRemainingBySale.get(String(row.erpSale.id))
            : undefined;
          const rem = adjustedRem != null ? adjustedRem : (Number(split.remaining) || 0);
          printVeresiye += Math.max(0, rem) * share;
        }
      }
    }

    const dailyPrintPayLabel = (row: DailyUnifiedRow) =>
      L(paymentMethodBucketTranslationKey(normalizePaymentMethodBucket(row.paymentMethod)));
    const dailyPrintNetCell = (row: DailyUnifiedRow) => {
      const netTxt = formatNumber(displayedDailySalesDetailNet(row), 2, false);
      if (!dailyRowShowsCreditSplit(row)) return netTxt;
      const remaining = Number(row.remaining) > 0.009
        ? Number(row.remaining)
        : Number(row.total) || 0;
      const split = dailyCreditSplitDisplay(
        Number(row.collected) || 0,
        remaining,
        reportCurrency,
        L('tahsilEdilen'),
        L('kalanCari'),
      );
      return `${netTxt}<div style="font-size:10px;color:#b45309" title="${escHtml(split.title)}">${escHtml(split.short)}</div>`;
    };

    const saleRowsA4 = dailyKindActiveRows
      .map((row) => {
        const pmLabel = dailyPrintPayLabel(row);
        const before = row.beforeDiscount ?? ((Number(row.total) || 0) + (Number(row.discount) || 0));
        const cashier = isPlaceholderCashierName(row.cashier) ? '—' : String(row.cashier || '').trim() || '—';
        const device = isPlaceholderDeviceName(row.deviceName) ? '—' : String(row.deviceName || '').trim() || '—';
        return `
        <tr>
          <td>${escHtml(row.receiptNumber)}</td>
          <td>${escHtml(dailySalesDetailInvoiceDateLabel({ date: row.date, erpSale: row.erpSale }))}</td>
          <td>${escHtml(formatSaleWallClockTime(dailyRowWallClockSource(row)))}</td>
          <td>${escHtml(kindPrintLabel(row))}</td>
          <td>${escHtml(cashier)}</td>
          <td>${escHtml(device)}</td>
          <td>${escHtml(customerNameText(row.customerName))}</td>
          <td style="text-align:right">${formatNumber(before, 2, false)}</td>
          <td style="text-align:right">${formatNumber(row.discount ?? 0, 2, false)}</td>
          <td style="text-align:right">${dailyPrintNetCell(row)}</td>
          <td>${pmLabel}</td>
        </tr>`;
      })
      .join('');

    let restBlockA4 = '';
    if (businessType !== 'restaurant' && restOrders.length > 0) {
      const oRows = restOrders
        .map(
          (o: any) => `
        <tr>
          <td>${escHtml(String(o.order_no || o.id || '—'))}</td>
          <td style="text-align:right">${formatNumber(Number(o.total_amount || 0), 2, false)}</td>
          <td>${escHtml(String(o.payment_method || '—'))}</td>
        </tr>`
        )
        .join('');
      restBlockA4 = `
        <h3 style="margin-top:20px;font-size:14px">${escHtml(L('reportsPrintRestOrdersBlock').replace('{date}', restBlockDateParam))}</h3>
        <table class="t">
          <thead><tr><th>${escHtml(L('reportsPrintReceiptSlashNo'))}</th><th style="text-align:right">${escHtml(L('reportsPrintAmount'))}</th><th>${escHtml(L('paymentLabel_rep'))}</th></tr></thead>
          <tbody>${oRows}</tbody>
        </table>`;
    }

    const saleBlocks80 = dailyKindActiveRows
      .map((row) => {
        const pm = dailyPrintPayLabel(row);
        const net = formatNumber(displayedDailySalesDetailNet(row), 2, false);
        const disc = formatNumber(row.discount ?? 0, 2, false);
        const before = formatNumber(row.beforeDiscount ?? ((Number(row.total) || 0) + (Number(row.discount) || 0)), 2, false);
        const cashier = isPlaceholderCashierName(row.cashier) ? '—' : String(row.cashier || '').trim() || '—';
        const device = isPlaceholderDeviceName(row.deviceName) ? '—' : String(row.deviceName || '').trim() || '—';
        const remaining = Number(row.remaining) > 0.009
          ? Number(row.remaining)
          : Number(row.total) || 0;
        const creditSplit = dailyRowShowsCreditSplit(row)
          ? dailyCreditSplitDisplay(
              Number(row.collected) || 0,
              remaining,
              reportCurrency,
              L('tahsilEdilen'),
              L('kalanCari'),
            )
          : null;
        const creditLine = creditSplit
          ? `<div class="row sub"><span title="${escHtml(creditSplit.title)}">${escHtml(creditSplit.short)}</span></div>`
          : '';
        return `
    <div class="sale-block">
      <div class="row"><span class="wrap">${escHtml(row.receiptNumber)}</span><span>${escHtml(dailySalesDetailInvoiceDateLabel({ date: row.date, erpSale: row.erpSale }))} ${escHtml(formatSaleWallClockTime(dailyRowWallClockSource(row)))}</span></div>
      <div class="sub wrap">${escHtml(kindPrintLabel(row))} · ${escHtml(cashier)} · ${escHtml(device)} · ${escHtml(customerNameText(row.customerName))}</div>
      <div class="row"><span>${escHtml(L('reportsPrintBefore'))}</span><span>${before}</span></div>
      <div class="row"><span>${escHtml(L('reportsColDiscount'))}</span><span>${disc}</span></div>
      <div class="row bold"><span>${escHtml(L('reportsPrintNetWithPm').replace('{pm}', pm))}</span><span>${net}</span></div>
      ${creditLine}
    </div>
    <div class="divider light"></div>`;
      })
      .join('');

    let restBlock80 = '';
    if (businessType !== 'restaurant' && restOrders.length > 0) {
      const oBlocks = restOrders
        .map((o: any) => {
          const no = escHtml(String(o.order_no || o.id || '—'));
          const pay = escHtml(String(o.payment_method || '—'));
          const tot = formatNumber(Number(o.total_amount || 0), 2, false);
          return `<div class="row"><span class="wrap">${no}</span><span>${tot}</span></div>
      <div class="row sub"><span></span><span>${pay}</span></div>
      <div class="divider light"></div>`;
        })
        .join('');
      restBlock80 = `
        <div class="divider"></div>
        <div class="center bold">${escHtml(L('reportsPrintRestOrdersBlock80').replace('{date}', restBlockDateParam))}</div>
        ${oBlocks}`;
    }

    const removedRowsA4 = removedRows
      .map((row) => {
        const before = row.beforeDiscount ?? ((Number(row.total) || 0) + (Number(row.discount) || 0));
        const st = String(row.status ?? '').toLowerCase();
        const statusLabel = st === 'refunded' ? L('reportsDetStatusRefunded') : L('reportsDetStatusCancelled');
        return `
        <tr>
          <td>${escHtml(row.receiptNumber)}</td>
          <td>${escHtml(dailySalesDetailInvoiceDateLabel({ date: row.date, erpSale: row.erpSale }))}</td>
          <td>${escHtml(formatSaleWallClockTime(dailyRowWallClockSource(row)))}</td>
          <td>${escHtml(statusLabel)}</td>
          <td style="text-align:right">${formatNumber(before, 2, false)}</td>
          <td style="text-align:right">${formatNumber(row.total, 2, false)}</td>
        </tr>`;
      })
      .join('');

    const emptySales80 =
      dailyKindActiveRows.length === 0
        ? `<div class="center muted" style="margin:3mm 0">${escHtml(L('reportsPrintNoRecords'))}</div>`
        : saleBlocks80;

    const expenseRowsA4 = dailyExpenseRowsForReport
      .map((row) => {
        const bucket = normalizePaymentMethodBucket(row.paymentMethod);
        const payLabel =
          row.isCash || bucket === 'cash'
            ? L('cashLabel')
            : bucket === 'card'
              ? L('cardLabel')
              : L('reportsPaymentOther');
        return `
        <tr>
          <td>${escHtml(row.ficheNo)}</td>
          <td>${escHtml(labelDailyExpenseType(row.typeCode))}</td>
          <td>${escHtml(resolveExpenseCategoryLabel(row.category, { translate: L }) || row.partyName || '—')}</td>
          <td>${escHtml(row.description || '—')}</td>
          <td style="text-align:right">${formatNumber(row.amount, 2, false)}</td>
          <td>${escHtml(payLabel)}</td>
        </tr>`;
      })
      .join('');

    const expenseBlockA4 = `
  <h3 style="font-size:14px;margin:16px 0 8px">${escHtml(L('expenseDetails'))}</h3>
  <table class="t">
    <thead><tr>
      <th>${escHtml(L('receiptFicheNo'))}</th>
      <th>${escHtml(L('type'))}</th>
      <th>${escHtml(L('category'))}</th>
      <th>${escHtml(L('description'))}</th>
      <th style="text-align:right">${escHtml(L('amountLabel_rep'))}</th>
      <th>${escHtml(L('paymentLabel_rep'))}</th>
    </tr></thead>
    <tbody>${expenseRowsA4 || `<tr><td colspan="6" style="text-align:center;color:#64748b">${escHtml(L('reportsPrintNoRecords'))}</td></tr>`}</tbody>
  </table>`;

    const expenseBlocks80 =
      dailyExpenseRowsForReport.length === 0
        ? `<div class="center muted" style="margin:3mm 0">${escHtml(L('reportsPrintNoRecords'))}</div>`
        : dailyExpenseRowsForReport
            .map(
              (row) => `
  <div class="sale-block">
    <div class="row"><span class="wrap">${escHtml(row.ficheNo)}</span><span>${formatNumber(row.amount, 2, false)}</span></div>
    <div class="sub">${escHtml(labelDailyExpenseType(row.typeCode))}${row.description ? ` · ${escHtml(row.description)}` : ''}</div>
  </div>`
            )
            .join('');

    const htmlA4 = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>${escHtml(L('reportsPrintDailyTitle'))} — ${escHtml(titleDates)}</title>
<style>
  @media print {
    @page { size: A4 portrait; margin: 12mm; }
    body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
  body { font-family: system-ui, sans-serif; font-size: 12px; color: #111; padding: 16px; max-width: 210mm; margin: 0 auto; }
  h1 { font-size: 18px; margin: 0 0 8px; }
  .muted { color: #64748b; font-size: 11px; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; }
  .t { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
  .t th, .t td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
  .t thead { background: #f8fafc; }
</style></head><body>
  ${firmHeaderHtml}
  <h1>${escHtml(L('reportsPrintDailyTitle'))}</h1>
  <p class="muted">${escHtml(dateLabel)} · ${escHtml(printKindFilterLabel)}</p>
  <div class="grid">
    ${showDailyCardTotalSales ? `<div class="card"><div>${escHtml(L('reportsPrintSummaryTxnCount'))}</div><strong>${dailyKindActiveRows.length}</strong></div>` : ''}
    <div class="card"><div>${escHtml(`${L('reportsDetStatusCancelled')} / ${L('reportsDetStatusRefunded')}`)}</div><strong>${removedRows.length}</strong></div>
    ${showDailyCardTotalRevenue ? `<div class="card"><div>${escHtml(L('reportsPrintSummaryTotalRev'))}</div><strong>${formatNumber(printNet, 2, false)}</strong></div>` : ''}
    ${showDailyCardAmountCollected ? `<div class="card"><div>${escHtml(L('tahsilEdilen'))}</div><strong>${formatNumber(printCollected, 2, false)}</strong></div>` : ''}
    ${showDailyCardTotalDiscount ? `<div class="card"><div>${escHtml(L('reportsPrintSummaryTotalDisc'))}</div><strong>${formatNumber(printDisc, 2, false)}</strong></div>` : ''}
    ${showDailyCardCash ? `<div class="card"><div>${escHtml(L('cashLabel'))}</div><strong>${formatNumber(printCash, 2, false)}</strong></div>` : ''}
    ${showDailyCardCard ? `<div class="card"><div>${escHtml(L('cardLabel'))}</div><strong>${formatNumber(printCard, 2, false)}</strong></div>` : ''}
    ${showDailyCardRemainingAccount ? `<div class="card"><div>${escHtml(L('veresiyeVerilen'))}</div><strong>${formatNumber(printVeresiye, 2, false)}</strong></div>` : ''}
    ${showDailyCardTotalExpense ? `<div class="card"><div>${escHtml(L('totalExpense'))}</div><strong>${formatNumber(totalExpensesForReport, 2, false)}</strong></div>` : ''}
    ${showDailyCardNet ? `<div class="card"><div>${escHtml(L('dailyNetAfterExpenseBrut'))}</div><strong>${formatNumber(reportNetAfterOptionalExpense(printNet, totalExpensesForReport, showDailyCardTotalExpense), 2, false)}</strong><div style="font-size:10px;color:#64748b;margin-top:4px">${escHtml(L('dailyNetAfterExpenseNakit'))}: <strong>${formatNumber(reportNetAfterOptionalExpense(printCollected, totalExpensesForReport, showDailyCardTotalExpense), 2, false)}</strong></div></div>` : ''}
  </div>
  <h3 style="font-size:14px;margin:0 0 8px">${escHtml(L('reportsPrintPosLinesTitle'))}</h3>
  <table class="t">
    <thead><tr><th>${escHtml(L('receiptFicheNo'))}</th><th>${escHtml(L('dateLabel'))}</th><th>${escHtml(L('hourLabel'))}</th><th>${escHtml(L('reportsDailyKindLabel'))}</th><th>${escHtml(L('cashierLabel'))}</th><th>${escHtml(L('reportsDeviceLabel'))}</th><th>${escHtml(L('customerLabel_rep'))}</th><th style="text-align:right">${escHtml(L('reportsBeforeDiscount'))}</th><th style="text-align:right">${escHtml(L('reportsColDiscount'))}</th><th style="text-align:right">${escHtml(L('reportsNetAmount'))}</th><th>${escHtml(L('paymentLabel_rep'))}</th></tr></thead>
    <tbody>${saleRowsA4 || `<tr><td colspan="11" style="text-align:center;color:#64748b">${escHtml(L('reportsPrintNoRecords'))}</td></tr>`}</tbody>
  </table>
  ${
    removedRowsA4
      ? `<h3 style="font-size:14px;margin:16px 0 8px">${escHtml(`${L('reportsDetStatusCancelled')} / ${L('reportsDetStatusRefunded')}`)}</h3>
  <table class="t">
    <thead><tr><th>${escHtml(L('receiptFicheNo'))}</th><th>${escHtml(L('dateLabel'))}</th><th>${escHtml(L('hourLabel'))}</th><th>${escHtml(L('status'))}</th><th style="text-align:right">${escHtml(L('reportsBeforeDiscount'))}</th><th style="text-align:right">${escHtml(L('reportsNetAmount'))}</th></tr></thead>
    <tbody>${removedRowsA4}</tbody>
  </table>`
      : ''
  }
  ${expenseBlockA4}
  ${restBlockA4}
  <p class="muted" style="margin-top:20px;font-size:10px;text-align:center">${escHtml(L('reportsPrintFooter'))}</p>
</body></html>`;

    const html80 = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>${escHtml(L('reportsPrintDailyTitle'))} — ${escHtml(titleDates)}</title>
<style>
  ${RECEIPT_80MM_DOCUMENT_CSS}
  .center { text-align: center; }
  .bold { font-weight: 600; }
  .large { font-size: 14px; font-weight: 600; }
  .small { font-size: 12px; margin-top: 1mm; color: #000; }
  .muted { color: #000; }
  .wrap { overflow-wrap: anywhere; word-break: break-word; }
  .divider { border-top: 1px dashed #000; margin: 1.5mm 0; }
  .divider.light { border-top: 1px dashed #000; margin: 1mm 0; }
  .row { display: flex; justify-content: space-between; gap: 2mm; margin: 0; line-height: 1.2; }
  .row span:first-child { flex: 1; min-width: 0; }
  .row span:last-child { flex-shrink: 0; text-align: right; }
  .sub { font-size: 12px; color: #000; margin: 0; }
  .sale-block { margin-top: 1mm; }
  .section-title { margin: 1.5mm 0 1mm; text-align: center; font-weight: 600; font-size: 13px; color: #000; }
</style></head><body>
  ${firmHeaderHtml}
  <div class="center bold large">${escHtml(L('reportsPrintDailyTitle80'))}</div>
  <div class="center small">${escHtml(dateLabel)} · ${escHtml(printKindFilterLabel)}</div>
  <div class="divider"></div>
  ${showDailyCardTotalSales ? `<div class="row"><span>${escHtml(L('reportsPrintSummaryTxnCount'))}</span><span class="bold">${dailyKindActiveRows.length}</span></div>` : ''}
  <div class="row"><span>${escHtml(`${L('reportsDetStatusCancelled')} / ${L('reportsDetStatusRefunded')}`)}</span><span class="bold">${removedRows.length}</span></div>
  ${showDailyCardTotalRevenue ? `<div class="row"><span>${escHtml(L('reportsPrintSummaryTotalRev'))}</span><span class="bold">${formatNumber(printNet, 2, false)}</span></div>` : ''}
  ${showDailyCardTotalDiscount ? `<div class="row"><span>${escHtml(L('reportsPrintSummaryTotalDisc'))}</span><span>${formatNumber(printDisc, 2, false)}</span></div>` : ''}
  ${showDailyCardCash ? `<div class="row"><span>${escHtml(L('cashLabel'))}</span><span>${formatNumber(printCash, 2, false)}</span></div>` : ''}
  ${showDailyCardCard ? `<div class="row"><span>${escHtml(L('cardLabel'))}</span><span>${formatNumber(printCard, 2, false)}</span></div>` : ''}
  ${showDailyCardRemainingAccount ? `<div class="row"><span>${escHtml(L('veresiyeVerilen'))}</span><span>${formatNumber(printVeresiye, 2, false)}</span></div>` : ''}
  ${showDailyCardTotalExpense ? `<div class="row"><span>${escHtml(L('totalExpense'))}</span><span class="bold">${formatNumber(totalExpensesForReport, 2, false)}</span></div>` : ''}
  ${showDailyCardNet ? `<div class="row"><span>${escHtml(L('dailyNetAfterExpenseBrut'))}</span><span class="bold">${formatNumber(reportNetAfterOptionalExpense(printNet, totalExpensesForReport, showDailyCardTotalExpense), 2, false)}</span></div><div class="row"><span>${escHtml(L('dailyNetAfterExpenseNakit'))}</span><span class="bold">${formatNumber(reportNetAfterOptionalExpense(printCollected, totalExpensesForReport, showDailyCardTotalExpense), 2, false)}</span></div>` : ''}
  <div class="divider"></div>
  <div class="section-title">${escHtml(L('reportsPrintPosDetail80'))}</div>
  ${emptySales80}
  ${restBlock80}
  <div class="divider"></div>
  <div class="section-title">${escHtml(L('expenseDetails'))}</div>
  ${expenseBlocks80}
  <div class="divider"></div>
  <div class="center small" style="margin-top:2mm">${escHtml(L('reportsPrintFooter'))}</div>
</body></html>`;

    const html = format === 'a4' ? htmlA4 : html80;
    const previewTitle = `${L('reportsPrintDailyTitle')} — ${titleDates}`;
    if (shouldPreviewReportPrint(isMobile)) {
      setReportPrintPreview({ html, title: previewTitle });
      return;
    }
    void printReportHtml(html).catch(() => toast.error(tm('reportToastPrintFrameFail')));
  };

  // Print Z Report
  const printZReport = async () => {
    const restaurantProductBlock =
      businessType === 'restaurant' && productSales.length > 0
        ? `
        <div class="divider"></div>
        <div class="center bold">${escHtml(tm('reportsZPrintSoldProducts'))}</div>
        ${productSales
          .map((item: any) => {
            const name = escHtml(item.product?.name || '—');
            const qty = formatNumber(item.quantity, 2, false);
            const rev = formatNumber(item.revenue, 2, false);
            return `<div class="row"><span>${name}</span><span>${qty} / ${rev}</span></div>`;
          })
          .join('')}
        `
        : '';

    const firmNrForZ =
      (selectedFirm?.firm_nr && String(selectedFirm.firm_nr).trim()) ||
      (selectedFirm?.nr != null ? String(selectedFirm.nr).padStart(3, '0') : undefined);
    const zFirmHeader = await loadCenteredFirmHeader({
      firmNr: firmNrForZ,
      firm: {
        firmaAdi: selectedFirm?.firma_adi,
        title: selectedFirm?.title,
        name: selectedFirm?.name,
      },
    });

    const reportHTML = buildDayEndZReportPrintHtml({
      firmName: zFirmHeader.firmName,
      logoDataUrl: zFirmHeader.logoDataUrl,
      docTitle: tm('reportsZPrintDocTitle'),
      headerTitle: tm('reportsZPrintHeader'),
      storeSystem: tm('reportsZPrintStoreSystem'),
      dateCaption: tm('dateLabel'),
      dateLabel: zReport.dateLabel,
      reportTimeCaption: tm('reportsZPrintReportTime'),
      reportTime: formatPrintTime(new Date()),
      txnCaption: tm('reportsZTxnCount'),
      txnCount: String(zReport.totalSales),
      grossCaption: tm('reportsZGrossSales'),
      grossSales: formatNumber(zReport.amountBeforeDiscount, 2, false),
      discountCaption: tm('reportsTotalDiscount'),
      discount: formatNumber(zReport.totalDiscount, 2, false),
      returnCaption: tm('reportsZSalesReturnAmount'),
      salesReturn: formatNumber(zReport.refundAmount, 2, false),
      cancelCaption: tm('reportsZCancelAmount'),
      cancelAmount: formatNumber(zReport.canceledAmount, 2, false),
      cancelCountCaption: tm('reportsZPrintCancelCount'),
      cancelCount: String(zReport.canceledSales),
      expenseCaption: tm('totalExpense'),
      expense: formatNumber(zReport.totalExpenses, 2, false),
      netSalesCaption: tm('reportsZNetSalesAmount'),
      netSales: formatNumber(zReport.netSales, 2, false),
      reservationCaption: tm('dailyDepositCollected'),
      reservation: formatNumber(zReport.reservationDeposit ?? 0, 2, false),
      netCashCaption: tm('reportsZNetCashAmount'),
      netCash: formatNumber(zReport.netCash, 2, false),
      restaurantProductsHtml: restaurantProductBlock,
      autoGenerated: tm('reportsZPrintAutoGenerated'),
      versionLine: 'EXFIN',
    });

    const previewTitle = `${tm('reportsZPrintDocTitle')} — ${zReport.dateLabel}`;
    if (shouldPreviewReportPrint(isMobile)) {
      setReportPrintPreview({ html: reportHTML, title: previewTitle });
      return;
    }
    void printReportHtml(reportHTML).catch(() => toast.error(tm('reportToastPrintFrameFail')));
  };

  const getAnalysisColumnsAndData = (kind: AnalysisReportKind): {
    columns: ColumnsType<Record<string, unknown>>;
    dataSource: Record<string, unknown>[];
    chartData?: { name: string; value: number }[];
  } => {
    const moneyDecimals = getCurrencyDecimalPlaces(amountCurrency);
    const moneyCol = (title: string, key: string): ColumnsType<Record<string, unknown>>[number] => ({
      title,
      dataIndex: key,
      key,
      align: 'right',
      render: (v: unknown) => formatNumber(Number(v ?? 0), moneyDecimals, moneyDecimals > 0),
    });
    const colMonth = tm('rptAnalysisColMonth') || 'Ay';
    const colCategory = tm('rptAnalysisColCategory') || tm('category') || 'Kategori';
    const colService = tm('rptAnalysisColService') || 'Hizmet';
    const colProduct = tm('rptAnalysisColProduct') || 'Ürün';
    const colTotal = tm('rptAnalysisColTotal') || tm('total') || 'Toplam';
    const otherCat = tm('bCatOther') || 'Diğer';
    const serviceCatFallback = colService;
    const splitMoneyColumns = (): ColumnsType<Record<string, unknown>> => [
      moneyCol(`${colService} (${amountCurrency})`, 'serviceAmount'),
      moneyCol(`${colProduct} (${amountCurrency})`, 'productAmount'),
      moneyCol(`${colTotal} (${amountCurrency})`, 'total'),
    ];

    if (businessType === 'restaurant') {
      const orders = analysisOrders;
      switch (kind) {
        case 'sales-by-month': {
          const map = new Map<string, number>();
          for (const o of orders) {
            const mk = analysisMonthKeyFromOrder(o);
            if (!mk) continue;
            map.set(mk, (map.get(mk) || 0) + restOrderNetAmount(o));
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([mk, total]) => ({ key: mk, month: formatAnalysisMonthTr(mk), total }));
          return {
            columns: [
              { title: colMonth, dataIndex: 'month', key: 'month' },
              moneyCol(`Tutar (${amountCurrency})`, 'total'),
            ],
            dataSource: rows,
            chartData: rows.map(r => ({ name: String(r.month), value: Number(r.total) })),
          };
        }
        case 'user-turnover': {
          const map = new Map<string, number>();
          for (const o of orders) {
            const w = String(o.waiter ?? 'Genel').trim() || 'Genel';
            map.set(w, (map.get(w) || 0) + restOrderNetAmount(o));
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([user, total]) => ({ key: user, user, total }));
          return {
            columns: [{ title: 'Kullanıcı / Garson', dataIndex: 'user', key: 'user' }, moneyCol(`Ciro (${amountCurrency})`, 'total')],
            dataSource: rows,
            chartData: rows.slice(0, 16).map(r => ({ name: String(r.user), value: Number(r.total) })),
          };
        }
        case 'category-monthly-revenue': {
          const map = new Map<string, { service: number; product: number }>();
          for (const o of orders) {
            const mk = analysisMonthKeyFromOrder(o);
            if (!mk) continue;
            eachRestOrderItem(o, (it: any) => {
              const cat = String(it.category_name ?? otherCat).trim() || otherCat;
              const k = `${mk}\t${cat}`;
              addAnalysisSplitAmount(
                map,
                k,
                classifyAnalysisSaleLine(
                  {
                    productId: String(it.product_id ?? it.productId ?? ''),
                    productName: String(it.product_name ?? it.productName ?? ''),
                    lineType: String(it.line_type ?? it.lineType ?? it.item_type ?? ''),
                  },
                  catalogProducts,
                ),
                Number(it.subtotal ?? 0),
              );
            });
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([compound, v]) => {
              const [ym, cat] = compound.split('\t');
              return {
                key: compound,
                month: formatAnalysisMonthTr(ym),
                category: cat,
                serviceAmount: v.service,
                productAmount: v.product,
                total: v.service + v.product,
              };
            });
          return {
            columns: [
              { title: colMonth, dataIndex: 'month', key: 'month' },
              { title: colCategory, dataIndex: 'category', key: 'category' },
              ...splitMoneyColumns(),
            ],
            dataSource: rows,
          };
        }
        case 'product-monthly-qty': {
          const map = new Map<string, number>();
          for (const o of orders) {
            const mk = analysisMonthKeyFromOrder(o);
            if (!mk) continue;
            eachRestOrderItem(o, (it: any) => {
              const name = String(it.product_name ?? '—').trim() || '—';
              const k = `${mk}\t${name}`;
              map.set(k, (map.get(k) || 0) + Number(it.quantity ?? 0));
            });
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([compound, qty]) => {
              const [ym, name] = compound.split('\t');
              return { key: compound, month: formatAnalysisMonthTr(ym), product: name, qty };
            });
          return {
            columns: [
              { title: colMonth, dataIndex: 'month', key: 'month' },
              { title: 'Ürün', dataIndex: 'product', key: 'product' },
              { title: 'Miktar', dataIndex: 'qty', key: 'qty', align: 'right', render: (v: unknown) => formatNumber(Number(v ?? 0), 2, false) },
            ],
            dataSource: rows,
          };
        }
        case 'product-sales-range': {
          const kindService = tm('resProductKindService') || tm('rptAnalysisColService') || 'Hizmet';
          const kindMaterial = tm('resProductKindMaterial') || tm('material') || 'Malzeme';
          const map = new Map<string, { product: string; productCode: string; kind: AnalysisSaleLineKind; qty: number; revenue: number }>();
          for (const o of orders) {
            eachRestOrderItem(o, (it: any) => {
              const pid = it.product_id != null && String(it.product_id).trim() !== '' ? String(it.product_id) : '';
              const pname = String(it.product_name ?? '—').trim() || '—';
              const lineIn = {
                productId: pid,
                productName: pname,
                lineType: String(it.line_type ?? it.lineType ?? it.item_type ?? ''),
              };
              const kind = classifyAnalysisSaleLine(lineIn, catalogProducts, analysisServiceKeys);
              const fromItem = String(it.product_code ?? it.productCode ?? '').trim();
              const fromCatalog = catalogProducts.find(
                (p) =>
                  String(p.id ?? '').trim() === pid ||
                  String(p.code ?? '').trim().toLowerCase() === pid.toLowerCase(),
              );
              const fromBeauty = beautyServicesCatalog.find(
                (s) => String(s.id ?? '').trim() === pid || String(s.id ?? '').trim().toLowerCase() === pid.toLowerCase(),
              );
              const fromErpSvc = erpServiceCards.find(
                (c) =>
                  String(c.id ?? '').trim() === pid ||
                  String(c.code ?? '').trim().toLowerCase() === pid.toLowerCase(),
              );
              const productCode =
                fromItem ||
                String(fromCatalog?.code ?? '').trim() ||
                String(fromBeauty?.code ?? '').trim() ||
                String(fromErpSvc?.code ?? '').trim();
              const k = `${kind}\t${pid || `name:${pname}`}`;
              const cur = map.get(k) || { product: pname, productCode, kind, qty: 0, revenue: 0 };
              cur.qty += Number(it.quantity ?? 0);
              cur.revenue += Number(it.subtotal ?? 0);
              cur.product = pname;
              if (!cur.productCode && productCode) cur.productCode = productCode;
              map.set(k, cur);
            });
          }
          const rows = Array.from(map.values())
            .sort((a, b) => b.qty - a.qty)
            .map((r, i) => ({
              key: `p-${i}`,
              kindLabel: r.kind === 'service' ? kindService : kindMaterial,
              productCode: r.productCode || '—',
              product: r.product,
              qty: r.qty,
              revenue: r.revenue,
              avg: r.qty > 0 ? r.revenue / r.qty : 0,
            }));
          return {
            columns: [
              { title: tm('resProductColKind'), dataIndex: 'kindLabel', key: 'kindLabel' },
              { title: tm('resProductColCode'), dataIndex: 'productCode', key: 'productCode' },
              { title: tm('resProductColProduct'), dataIndex: 'product', key: 'product' },
              {
                title: tm('resProductColQty'),
                dataIndex: 'qty',
                key: 'qty',
                align: 'right',
                render: (v: unknown) => formatNumber(Number(v ?? 0), 2, false),
              },
              moneyCol(tm('resProductColRevenue'), 'revenue'),
              moneyCol(tm('resProductColAvgPrice'), 'avg'),
            ],
            dataSource: rows,
            chartData: rows.slice(0, 16).map((r) => ({ name: String(r.product), value: Number(r.qty) })),
          };
        }
        case 'category-monthly-qty': {
          const map = new Map<string, number>();
          for (const o of orders) {
            const mk = analysisMonthKeyFromOrder(o);
            if (!mk) continue;
            eachRestOrderItem(o, (it: any) => {
              const cat = String(it.category_name ?? otherCat).trim() || otherCat;
              const k = `${mk}\t${cat}`;
              map.set(k, (map.get(k) || 0) + Number(it.quantity ?? 0));
            });
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([compound, qty]) => {
              const [ym, cat] = compound.split('\t');
              return { key: compound, month: formatAnalysisMonthTr(ym), category: cat, qty };
            });
          return {
            columns: [
              { title: colMonth, dataIndex: 'month', key: 'month' },
              { title: colCategory, dataIndex: 'category', key: 'category' },
              { title: 'Miktar', dataIndex: 'qty', key: 'qty', align: 'right', render: (v: unknown) => formatNumber(Number(v ?? 0), 2, false) },
            ],
            dataSource: rows,
          };
        }
        case 'section-turnover': {
          const map = new Map<string, number>();
          for (const o of orders) {
            eachRestOrderItem(o, (it: any) => {
              const sec = String(it.course ?? 'Genel').trim() || 'Genel';
              map.set(sec, (map.get(sec) || 0) + Number(it.subtotal ?? 0));
            });
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([section, total]) => ({ key: section, section, total }));
          return {
            columns: [{ title: 'Bölüm (course)', dataIndex: 'section', key: 'section' }, moneyCol(`Tutar (${amountCurrency})`, 'total')],
            dataSource: rows,
            chartData: rows.map(r => ({ name: String(r.section), value: Number(r.total) })),
          };
        }
        case 'region-turnover': {
          const map = new Map<string, number>();
          for (const o of orders) {
            const fid = o.floor_id != null ? String(o.floor_id) : '';
            const label = fid ? floorNameById[fid] || `Kat ${fid.slice(0, 8)}…` : 'Kat atanmamış';
            map.set(label, (map.get(label) || 0) + restOrderNetAmount(o));
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([region, total]) => ({ key: region, region, total }));
          return {
            columns: [{ title: 'Kat / Bölge', dataIndex: 'region', key: 'region' }, moneyCol(`Ciro (${amountCurrency})`, 'total')],
            dataSource: rows,
            chartData: rows.map(r => ({ name: String(r.region), value: Number(r.total) })),
          };
        }
        case 'table-turnover': {
          const map = new Map<string, number>();
          for (const o of orders) {
            const t = String(o.table_number ?? '—').trim() || '—';
            map.set(t, (map.get(t) || 0) + restOrderNetAmount(o));
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([table, total]) => ({ key: table, table, total }));
          return {
            columns: [{ title: 'Masa', dataIndex: 'table', key: 'table' }, moneyCol(`Ciro (${amountCurrency})`, 'total')],
            dataSource: rows,
            chartData: rows.slice(0, 20).map(r => ({ name: String(r.table), value: Number(r.total) })),
          };
        }
        case 'collections-by-month': {
          const map = new Map<string, { total: number; cash: number; card: number; other: number }>();
          for (const o of orders) {
            const mk = analysisMonthKeyFromOrder(o);
            if (!mk) continue;
            const net = restOrderNetAmount(o);
            const row = map.get(mk) || { total: 0, cash: 0, card: 0, other: 0 };
            const split = saleCollectedSplit({
              total: net,
              paymentMethod: restaurantPaymentBucket(restOrderPaymentMethod(o)),
            });
            row.cash += Number(split.cash) || 0;
            row.card += Number(split.card) || 0;
            row.other += Number(split.remaining) + Number(split.transfer);
            row.total += Number(split.collected) || 0;
            map.set(mk, row);
          }
          const rows = Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([mk, v]) => ({
              key: mk,
              month: formatAnalysisMonthTr(mk),
              cash: v.cash,
              card: v.card,
              other: v.other,
              total: v.total,
            }));
          return {
            columns: [
              { title: colMonth, dataIndex: 'month', key: 'month' },
              moneyCol(`Nakit (${amountCurrency})`, 'cash'),
              moneyCol(`Kart (${amountCurrency})`, 'card'),
              moneyCol(`Diğer (${amountCurrency})`, 'other'),
              moneyCol(`Toplam (${amountCurrency})`, 'total'),
            ],
            dataSource: rows,
            chartData: rows.map(r => ({ name: String(r.month), value: Number(r.total) })),
          };
        }
        default:
          return { columns: [], dataSource: [] };
      }
    }

    const retailSales = salesForAnalysis;
    const classifyItem = (it: { productId?: string; productName?: string; lineType?: string; item_type?: string }) =>
      classifyAnalysisSaleLine(it, catalogProducts, analysisServiceKeys);
    const categoryOfItem = (it: { productId?: string; productName?: string; lineType?: string; item_type?: string }) =>
      resolveAnalysisSaleCategory(it, catalogProducts, beautyServicesCatalog, {
        other: otherCat,
        service: serviceCatFallback,
        tm,
      }, analysisServiceKeys, reportCategoryLookup);

    switch (kind) {
      case 'sales-by-month': {
        const map = new Map<string, { service: number; product: number }>();
        for (const s of retailSales) {
          const mk = saleMonthKeyFromDate(s.date);
          if (!mk) continue;
          const rawCount = (s.items || []).length;
          const items = foldedErpSaleItems(s, depositRefs);
          if (rawCount === 0) {
            addAnalysisSplitAmount(map, mk, 'product', Number(s.total ?? 0));
            continue;
          }
          for (const it of items) {
            addAnalysisSplitAmount(map, mk, classifyItem(it), Number(it.total ?? 0));
          }
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([mk, v]) => ({
            key: mk,
            month: formatAnalysisMonthTr(mk),
            serviceAmount: v.service,
            productAmount: v.product,
            total: v.service + v.product,
          }));
        return {
          columns: [
            { title: colMonth, dataIndex: 'month', key: 'month' },
            ...splitMoneyColumns(),
          ],
          dataSource: rows,
          chartData: rows.map(r => ({ name: String(r.month), value: Number(r.total) })),
        };
      }
      case 'user-turnover': {
        const map = new Map<string, number>();
        for (const s of retailSales) {
          const w = String(s.cashier ?? 'Genel').trim() || 'Genel';
          map.set(w, (map.get(w) || 0) + Number(s.total ?? 0));
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([user, total]) => ({ key: user, user, total }));
        return {
          columns: [{ title: 'Kasiyer', dataIndex: 'user', key: 'user' }, moneyCol(`Ciro (${amountCurrency})`, 'total')],
          dataSource: rows,
          chartData: rows.slice(0, 16).map(r => ({ name: String(r.user), value: Number(r.total) })),
        };
      }
      case 'category-monthly-revenue': {
        const map = new Map<string, { service: number; product: number }>();
        for (const s of retailSales) {
          const mk = saleMonthKeyFromDate(s.date);
          if (!mk) continue;
          for (const it of foldedErpSaleItems(s, depositRefs)) {
            const cat = categoryOfItem(it);
            const k = `${mk}\t${cat}`;
            addAnalysisSplitAmount(map, k, classifyItem(it), Number(it.total ?? 0));
          }
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([compound, v]) => {
            const [ym, cat] = compound.split('\t');
            return {
              key: compound,
              month: formatAnalysisMonthTr(ym),
              category: cat,
              serviceAmount: v.service,
              productAmount: v.product,
              total: v.service + v.product,
            };
          });
        return {
          columns: [
            { title: colMonth, dataIndex: 'month', key: 'month' },
            { title: colCategory, dataIndex: 'category', key: 'category' },
            ...splitMoneyColumns(),
          ],
          dataSource: rows,
        };
      }
      case 'product-monthly-qty': {
        const map = new Map<string, number>();
        for (const s of retailSales) {
          const mk = saleMonthKeyFromDate(s.date);
          if (!mk) continue;
          for (const it of foldedErpSaleItems(s, depositRefs)) {
            const name = String(it.productName ?? '—').trim() || '—';
            const k = `${mk}\t${name}`;
            map.set(k, (map.get(k) || 0) + Number(it.quantity ?? 0));
          }
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([compound, qty]) => {
            const [ym, name] = compound.split('\t');
            return { key: compound, month: formatAnalysisMonthTr(ym), product: name, qty };
          });
        return {
          columns: [
            { title: colMonth, dataIndex: 'month', key: 'month' },
            { title: colProduct, dataIndex: 'product', key: 'product' },
            { title: tm('rptAnalysisColQty') || 'Miktar', dataIndex: 'qty', key: 'qty', align: 'right', render: (v: unknown) => formatNumber(Number(v ?? 0), 2, false) },
          ],
          dataSource: rows,
        };
      }
      case 'product-sales-range': {
        const kindService = tm('resProductKindService') || tm('rptAnalysisColService') || 'Hizmet';
        const kindMaterial = tm('resProductKindMaterial') || tm('material') || 'Malzeme';
        const map = new Map<string, { product: string; productCode: string; kind: AnalysisSaleLineKind; qty: number; revenue: number }>();
        for (const s of retailSales) {
          for (const it of foldedErpSaleItems(s, depositRefs)) {
            const pid = it.productId != null && String(it.productId).trim() !== '' ? String(it.productId) : '';
            const pname = String(it.productName ?? '—').trim() || '—';
            const kind = classifyItem(it);
            const fromItem = String(it.productCode ?? '').trim();
            const fromCatalog = catalogProducts.find(
              (p) =>
                String(p.id ?? '').trim() === pid ||
                String(p.code ?? '').trim().toLowerCase() === pid.toLowerCase(),
            );
            const fromBeauty = beautyServicesCatalog.find(
              (s) => String(s.id ?? '').trim() === pid || String(s.id ?? '').trim().toLowerCase() === pid.toLowerCase(),
            );
            const fromErpSvc = erpServiceCards.find(
              (c) =>
                String(c.id ?? '').trim() === pid ||
                String(c.code ?? '').trim().toLowerCase() === pid.toLowerCase(),
            );
            const productCode =
              fromItem ||
              String(fromCatalog?.code ?? '').trim() ||
              String(fromBeauty?.code ?? '').trim() ||
              String(fromErpSvc?.code ?? '').trim();
            const k = `${kind}\t${pid || `name:${pname}`}`;
            const cur = map.get(k) || { product: pname, productCode, kind, qty: 0, revenue: 0 };
            cur.qty += Number(it.quantity ?? 0);
            cur.revenue += Number(it.total ?? 0);
            cur.product = pname;
            if (!cur.productCode && productCode) cur.productCode = productCode;
            map.set(k, cur);
          }
        }
        const rows = Array.from(map.values())
          .sort((a, b) => b.qty - a.qty)
          .map((r, i) => ({
            key: `rp-${i}`,
            kindLabel: r.kind === 'service' ? kindService : kindMaterial,
            productCode: r.productCode || '—',
            product: r.product,
            qty: r.qty,
            revenue: r.revenue,
            avg: r.qty > 0 ? r.revenue / r.qty : 0,
          }));
        return {
          columns: [
            { title: tm('resProductColKind'), dataIndex: 'kindLabel', key: 'kindLabel' },
            { title: tm('resProductColCode'), dataIndex: 'productCode', key: 'productCode' },
            { title: tm('resProductColProduct'), dataIndex: 'product', key: 'product' },
            {
              title: tm('resProductColQty'),
              dataIndex: 'qty',
              key: 'qty',
              align: 'right',
              render: (v: unknown) => formatNumber(Number(v ?? 0), 2, false),
            },
            moneyCol(tm('resProductColRevenue'), 'revenue'),
            moneyCol(tm('resProductColAvgPrice'), 'avg'),
          ],
          dataSource: rows,
          chartData: rows.slice(0, 16).map((r) => ({ name: String(r.product), value: Number(r.qty) })),
        };
      }
      case 'category-monthly-qty': {
        const map = new Map<string, { service: number; product: number }>();
        for (const s of retailSales) {
          const mk = saleMonthKeyFromDate(s.date);
          if (!mk) continue;
          for (const it of foldedErpSaleItems(s, depositRefs)) {
            const cat = categoryOfItem(it);
            const k = `${mk}\t${cat}`;
            addAnalysisSplitAmount(map, k, classifyItem(it), Number(it.quantity ?? 0));
          }
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([compound, v]) => {
            const [ym, cat] = compound.split('\t');
            return {
              key: compound,
              month: formatAnalysisMonthTr(ym),
              category: cat,
              serviceQty: v.service,
              productQty: v.product,
              qty: v.service + v.product,
            };
          });
        const qtyCol = (title: string, key: string): ColumnsType<Record<string, unknown>>[number] => ({
          title,
          dataIndex: key,
          key,
          align: 'right',
          render: (v: unknown) => formatNumber(Number(v ?? 0), 2, false),
        });
        return {
          columns: [
            { title: colMonth, dataIndex: 'month', key: 'month' },
            { title: colCategory, dataIndex: 'category', key: 'category' },
            qtyCol(colService, 'serviceQty'),
            qtyCol(colProduct, 'productQty'),
            qtyCol(tm('rptAnalysisColQty') || 'Miktar', 'qty'),
          ],
          dataSource: rows,
        };
      }
      case 'section-turnover': {
        const map = new Map<string, { service: number; product: number }>();
        for (const s of retailSales) {
          for (const it of foldedErpSaleItems(s, depositRefs)) {
            const sec = categoryOfItem(it);
            addAnalysisSplitAmount(map, sec, classifyItem(it), Number(it.total ?? 0));
          }
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => (b[1].service + b[1].product) - (a[1].service + a[1].product))
          .map(([section, v]) => ({
            key: section,
            section,
            serviceAmount: v.service,
            productAmount: v.product,
            total: v.service + v.product,
          }));
        return {
          columns: [
            { title: colCategory, dataIndex: 'section', key: 'section' },
            ...splitMoneyColumns(),
          ],
          dataSource: rows,
          chartData: rows.map(r => ({ name: String(r.section), value: Number(r.total) })),
        };
      }
      case 'region-turnover': {
        const map = new Map<string, number>();
        for (const s of retailSales) {
          const label = s.storeId ? String(s.storeId) : 'Mağaza';
          map.set(label, (map.get(label) || 0) + Number(s.total ?? 0));
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([region, total]) => ({ key: region, region, total }));
        return {
          columns: [{ title: 'Mağaza / Alan', dataIndex: 'region', key: 'region' }, moneyCol(`Ciro (${amountCurrency})`, 'total')],
          dataSource: rows,
          chartData: rows.map(r => ({ name: String(r.region), value: Number(r.total) })),
        };
      }
      case 'table-turnover': {
        const map = new Map<string, number>();
        for (const s of retailSales) {
          const t = String(s.table ?? '—').trim() || '—';
          map.set(t, (map.get(t) || 0) + Number(s.total ?? 0));
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([table, total]) => ({ key: table, table, total }));
        return {
          columns: [{ title: 'Masa / Not', dataIndex: 'table', key: 'table' }, moneyCol(`Tutar (${amountCurrency})`, 'total')],
          dataSource: rows,
          chartData: rows.slice(0, 20).map(r => ({ name: String(r.table), value: Number(r.total) })),
        };
      }
      case 'collections-by-month': {
        const map = new Map<string, { total: number; cash: number; card: number; other: number }>();
        for (const s of retailSales) {
          const mk = saleMonthKeyFromDate(s.date);
          if (!mk) continue;
          const split = saleCollectedSplit(s);
          const row = map.get(mk) || { total: 0, cash: 0, card: 0, other: 0 };
          row.cash += split.cash;
          row.card += split.card;
          row.other += split.remaining + split.transfer;
          row.total += split.collected;
          map.set(mk, row);
        }
        const rows = Array.from(map.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([mk, v]) => ({
            key: mk,
            month: formatAnalysisMonthTr(mk),
            cash: v.cash,
            card: v.card,
            other: v.other,
            total: v.total,
          }));
        return {
          columns: [
            { title: colMonth, dataIndex: 'month', key: 'month' },
            moneyCol(`Nakit (${amountCurrency})`, 'cash'),
            moneyCol(`Kart (${amountCurrency})`, 'card'),
            moneyCol(`Diğer (${amountCurrency})`, 'other'),
            moneyCol(`Toplam (${amountCurrency})`, 'total'),
          ],
          dataSource: rows,
          chartData: rows.map(r => ({ name: String(r.month), value: Number(r.total) })),
        };
      }
      default:
        return { columns: [], dataSource: [] };
    }
  };

  // Menu Groups Based on Business Type
  const getMenuItems = (): any[] => {
    const commonGroups = [
      {
        key: 'grp-general',
        label: tm('genelYapayZeka'),
        type: 'group',
        children: [
          { key: 'chat-ai', label: tm('aiAsistan'), icon: <RobotOutlined /> },
          { key: 'daily', label: tm('gunlukRapor'), icon: <CalendarOutlined /> },
          { key: 'monthly-days-summary', label: tm('aylikGunOzeti'), icon: <CalendarOutlined /> },
          { key: 'yearly-months-summary', label: tm('yillikAyOzeti'), icon: <BarChart3 /> },
          { key: 'end-of-day', label: tm('gunSonuRaporu'), icon: <HistoryOutlined /> },
          { key: 'z-report', label: tm('zRaporu'), icon: <PrinterOutlined /> },
          { key: 'comparison', label: tm('donemKarsilastirma'), icon: <SwapOutlined /> },
        ],
      },
      {
        key: 'grp-sales',
        label: tm('satisAnalizleri'),
        type: 'group',
        children: [
          { key: 'top-products', label: tm('enCokSatanlar'), icon: <LineChartOutlined /> },
          { key: 'category-analysis', label: tm('kategoriAnalizi'), icon: <PieChartOutlined /> },
          { key: 'hourly-analysis', label: tm('saatlikAnaliz'), icon: <ClockCircleOutlined /> },
          { key: 'cashiers', label: tm('kasiyerPerformansi'), icon: <TeamOutlined /> },
          { key: 'sales-trend', label: tm('satisTrendAnalizi'), icon: <RiseOutlined /> },
          { key: 'sales-target', label: tm('hedefVsGerceklesen'), icon: <ThunderboltOutlined /> },
          { key: 'sales-returns', label: tm('erpSalesReturnsTitle'), icon: <RetweetOutlined /> },
          { key: 'product-gross-profit', label: tm('erpProductProfitTitle'), icon: <AccountBookOutlined /> },
          ...(businessType !== 'beauty'
            ? [{ key: 'beauty-service-report', label: tm('beautyServiceBreakdownReport'), icon: <DeploymentUnitOutlined /> }]
            : []),
          { key: 'detailed-sales', label: tm('detayliSatisRaporu'), icon: <LineChartOutlined /> },
        ],
      },
      {
        key: 'grp-financial',
        label: tm('finansalRaporlar'),
        type: 'group',
        children: [
          { key: 'profit-loss', label: tm('karZararRaporu'), icon: <AccountBookOutlined /> },
          // Aylık gün / yıllık ay özeti yalnızca genel grupta; burada tekrarlanmaz.
          { key: 'cash-flow', label: tm('nakitAkisRaporu'), icon: <TransactionOutlined /> },
          { key: 'debt-aging', label: tm('borcAlacakYaslandirma'), icon: <HistoryOutlined /> },
          { key: 'cari-debtors', label: tm('cariDebtorsReportTitle'), icon: <BankOutlined /> },
          { key: 'cari-creditors', label: tm('cariCreditorsReportTitle'), icon: <BankOutlined /> },
          { key: 'party-customer-sales', label: tm('partyPeriodSalesCustomerTitle'), icon: <ShoppingCart className="w-4 h-4" /> },
          { key: 'party-supplier-purchases', label: tm('partyPeriodSalesSupplierTitle'), icon: <ShoppingCart className="w-4 h-4" /> },
          { key: 'product-sales-by-period', label: tm('productPeriodSalesTitle'), icon: <Package className="w-4 h-4" /> },
          { key: 'cari-extract', label: tm('erpCariExtractTitle'), icon: <AuditOutlined /> },
          { key: 'collection-due', label: tm('erpCollectionDueTitle'), icon: <HourglassOutlined /> },
          { key: 'cash-ledger', label: tm('rprCashLedgerTitle') || 'Kasa Defteri', icon: <TransactionOutlined /> },
          { key: 'invoice-items-detail', label: tm('rprInvoiceItemsDetailTitle') || 'Fatura Kalem Detayı', icon: <ShoppingCart className="w-4 h-4" /> },
        ],
      },
      {
        key: 'grp-purchase',
        label: tm('erpPurchaseReportsGroup'),
        type: 'group',
        children: [
          { key: 'purchase-summary', label: tm('erpPurchaseSummaryTitle'), icon: <TagsOutlined /> },
          { key: 'supplier-purchase-returns', label: tm('erpSupplierPurchaseReturnsTitle'), icon: <TagsOutlined /> },
        ],
      },
      {
        key: 'grp-inventory',
        label: tm('stokRaporlari'),
        type: 'group',
        children: [
          { key: 'stock-status', label: tm('stockStatus'), icon: <DatabaseOutlined /> },
          { key: 'critical-stock', label: tm('erpCriticalStockTitle'), icon: <ExclamationCircleOutlined /> },
          { key: 'warehouse-stock', label: tm('erpWarehouseStockTitle'), icon: <ApartmentOutlined /> },
          { key: 'stock-aging', label: tm('stokYaslandirma'), icon: <HourglassOutlined /> },
          { key: 'stock-turnover', label: tm('stokDonusHizi'), icon: <RetweetOutlined /> },
          { key: 'stock-abc', label: tm('stokAbcAnalizi'), icon: <ApartmentOutlined /> },
          { key: 'materials', label: tm('malHareketRaporu'), icon: <DeploymentUnitOutlined /> },
          { key: 'purchase-promotion-report', label: tm('purchasePromotionReport'), icon: <TagsOutlined /> },
          { key: 'expiring-products', label: tm('sktYaklasanlar'), icon: <ExclamationCircleOutlined /> },
        ],
      },
      {
        key: 'grp-payment',
        label: tm('odemeVeIslemler'),
        type: 'group',
        children: [
          { key: 'discount-report', label: tm('indirimRaporu'), icon: <TagsOutlined /> },
          { key: 'cash-status', label: tm('kasaDurumu'), icon: <BankOutlined /> },
          { key: 'commission', label: tm('komisyonRaporu'), icon: <SafetyCertificateOutlined /> },
        ],
      },
    ];

    return filterReportMenuGroups(
      omitUnlistedFinancialReports(
        omitRepeatedPeriodSummaryUnderFinance([
          ...(businessType === 'beauty'
            ? [
                {
                  key: 'grp-beauty-reports',
                  label: tm('bBeautyReportsMenu'),
                  type: 'group',
                  children: beautyReportMenuItems(tm, reportMenuParams, canAccessSurveys, hasPermission),
                },
              ]
            : []),
          ...commonGroups,
          {
            key: 'grp-business-specific',
            label: bizConfig.groupLabel,
            type: 'group',
            children: businessType === 'restaurant' ? [
              { key: 'product-reports', label: tm('resProductQtyReportTitle'), icon: <ShoppingCart className="w-4 h-4" /> },
              { key: 'category-reports', label: tm('kategoriRaporlari'), icon: <PieChartIcon className="w-4 h-4" /> },
              { key: 'staff-reports', label: tm('personelRaporlari'), icon: <User className="w-4 h-4" /> },
              { key: 'staff-performance', label: tm('staffPerformance'), icon: <TrendingUp className="w-4 h-4" /> },
              { key: 'table-reports', label: tm('masaRaporlari'), icon: <ApartmentOutlined /> },
              { key: 'payment-reports', label: tm('odemeRaporlari'), icon: <CreditCard className="w-4 h-4" /> },
              { key: 'discount-reports', label: tm('indirimRaporlari'), icon: <Percent className="w-4 h-4" /> },
              { key: 'sales-movements', label: tm('satisHareketRaporu'), icon: <RiseOutlined /> },
              { key: 'receipts', label: tm('adisyonlar'), icon: <FileText className="w-4 h-4" /> },
              { key: 'courier-reports', label: tm('kuryeRaporlari'), icon: <Package className="w-4 h-4" /> },
              { key: 'cash-register-reports', label: tm('yazarkasaRaporlari'), icon: <PrinterOutlined /> },
              { key: 'turnover-reports', label: tm('ciroRaporlari'), icon: <Banknote className="w-4 h-4" /> },
            ] : []
          },
        ]),
      ),
      reportMenuParams,
      hasPermission,
    );
  };

  const allMenuItems = getMenuItems();
  const menuItems = filterReportMenuBySearch(allMenuItems, reportMenuSearch);
  const isBeautyServiceReportTab = selectedTab === 'beauty-service-report';
  const isBeautyAppointmentReportTab = selectedTab === 'beauty-appointment-report';
  const isErpServiceBreakdown = businessType !== 'beauty' && isBeautyServiceReportTab;
  const isBeautyCancelledReportTab = selectedTab === 'beauty-cancelled-report';
  const isBeautyAppointmentProductReportTab = selectedTab === 'beauty-appointment-product-report';
  const isBeautyCommissionReportTab = selectedTab === 'beauty-commission-report';
  const isBeautyDepositPrePaymentReportTab = selectedTab === 'beauty-deposit-prepayment-report';
  const isBeautyStaffTreatmentReportTab = selectedTab === 'beauty-staff-treatment-report';
  const isBeautySurveyResultsReportTab = selectedTab === 'beauty-survey-report';
  const isBeautySurveyTrendReportTab = selectedTab === 'beauty-survey-trend-report';
  const isBeautySurveyStaffReportTab = selectedTab === 'beauty-survey-staff-report';
  const isBeautySurveyServiceReportTab = selectedTab === 'beauty-survey-service-report';
  const isBeautySurveyNpsReportTab = selectedTab === 'beauty-survey-nps-report';
  const isBeautySurveyCommentsReportTab = selectedTab === 'beauty-survey-comments-report';
  const isBeautyOverdueUncalledReportTab = selectedTab === 'beauty-overdue-uncalled-report';
  const isBeautyInactiveCustomersReportTab = selectedTab === 'beauty-inactive-customers-report';
  const isBeautyAppointmentDetailReportTab = selectedTab === 'beauty-appointment-detail-report';
  const isAnyBeautySurveyReportTab =
    isBeautySurveyResultsReportTab ||
    isBeautySurveyTrendReportTab ||
    isBeautySurveyStaffReportTab ||
    isBeautySurveyServiceReportTab ||
    isBeautySurveyNpsReportTab ||
    isBeautySurveyCommentsReportTab;
  const beautySurveyEmbed = useMemo(
    () => ({
      startYmd: beautyServiceFrom,
      endYmd: beautyServiceTo,
      embedded: true as const,
      reloadKey: beautySurveyReloadKey,
    }),
    [beautyServiceFrom, beautyServiceTo, beautySurveyReloadKey],
  );
  const defaultOpenKeys = businessType === 'beauty'
    ? ['grp-beauty-reports', 'grp-general', 'grp-sales']
    : ['grp-general', 'grp-design', 'grp-sales'];

  const dailyReportReturnCard = dailyReportReturnCardSummary(dailySalesDetailGridRows);
  const cancelledReservationBox = cancelledUnclosedReservationBox(reservationForRange);
  const dailyReportKpiByKey: Record<DailyReportScreenCardKey, DailyReportKpiCardModel> = {
    'total-revenue': {
      key: 'total-revenue',
      label: tm(DAILY_REPORT_SCREEN_CARD_LABEL_KEY['total-revenue']),
      value: formatNumber(dailyTotal, 2, false),
      hint: dailyReportRevenueQuantityHint(tm(DAILY_REPORT_REVENUE_QTY_LABEL_KEY), dailyRevenueQuantity),
    },
    'reservation-amount': {
      key: 'reservation-amount',
      label: tm(DAILY_REPORT_SCREEN_CARD_LABEL_KEY['reservation-amount']),
      value: formatNumber(cancelledReservationBox.amount, 2, false),
      hint: `${tm('dailyDepositCountShort') || 'Adet'}: ${cancelledReservationBox.count}${
        cancelledReservationBox.count > 0 ? ' · rezervasyon' : ''
      }`,
      testId: 'daily-deposit-card',
    },
    'return-amount': {
      key: 'return-amount',
      label: tm(DAILY_REPORT_SCREEN_CARD_LABEL_KEY['return-amount']),
      value: formatNumber(dailyReportReturnCard.amount, 2, false),
      hint: dailyReportReturnCountHint(
        tm(DAILY_REPORT_RETURN_COUNT_LABEL_KEY) || 'iade adedi',
        dailyReportReturnCard.count,
      ),
    },
    'total-discount': {
      key: 'total-discount',
      label: tm(DAILY_REPORT_SCREEN_CARD_LABEL_KEY['total-discount']),
      value: formatNumber(dailyDiscount, 2, false),
    },
    'total-expense': {
      key: 'total-expense',
      label: tm(DAILY_REPORT_SCREEN_CARD_LABEL_KEY['total-expense']),
      value: formatNumber(totalExpensesForReport, 2, false),
      hint: expenseFxSummary.splitsCurrencies
        ? `${expenseFxSummary.byCurrency.map((part) => `${formatNumber(part.total, 2, false)} ${part.currency}`).join(' · ')}${
            expenseFxSummary.baseTotal != null
              ? ` · ${tm('fxBaseEquivalent')} ${formatNumber(expenseFxSummary.baseTotal, 2, false)} ${reportCurrency}`
              : ''
          }`
        : `${tm('expenseCount')}: ${dailyExpenseRowsForReport.length}`,
    },
    'net-cash': {
      key: 'net-cash',
      label: tm(DAILY_REPORT_SCREEN_CARD_LABEL_KEY['net-cash']),
      value: formatNumber(dailyNetNakitAlways, 2, false),
      hint: tm('dailyNetAfterExpenseHint'),
    },
  };
  const dailyReportKpiCards = visibleDailyReportScreenCardKeys().map((key) => dailyReportKpiByKey[key]);

  const mobileMenuOpen = isMobile && !collapsed;

  return (
    <ReportFiltersProvider>
      <ConfigProvider
        theme={retailexAntdThemeWithPrimary(bizConfig.color, darkMode)}
        select={{ styles: { popup: { root: { zIndex: REPORTS_SELECT_POPUP_Z } as React.CSSProperties } } }}
      >
        <Layout className={`h-full min-w-0 overflow-hidden ${darkMode ? 'bg-slate-900' : 'bg-slate-50'}`}>
          {mobileMenuOpen && (
          <button
            type="button"
            className="fixed inset-0 border-0 p-0 md:hidden bg-black/45 cursor-default"
            style={{ zIndex: REPORTS_MOBILE_BACKDROP_Z }}
            aria-label={tm('close')}
            onClick={() => setCollapsed(true)}
          />
        )}
        {/* Sol Sidebar */}
        <Sider
          collapsible
          collapsed={collapsed}
          onCollapse={(value) => setCollapsed(value)}
          width={280}
          collapsedWidth={isMobile ? 0 : 80}
          breakpoint="md"
          trigger={isMobile ? null : undefined}
          theme={darkMode ? 'dark' : 'light'}
          className={`shadow-sm ${mobileMenuOpen ? 'fixed left-0 top-0 bottom-0 h-full' : 'relative z-10'} ${darkMode ? 'border-r border-slate-700' : 'border-r border-slate-200'}`}
          style={{
            overflow: 'auto',
            height: '100%',
            zIndex: mobileMenuOpen ? REPORTS_MOBILE_DRAWER_Z : undefined,
          }}
        >
          <div className={`p-4 border-b flex items-center gap-3 sticky top-0 z-20 h-[72px] ${darkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shadow-lg shrink-0"
              style={{ backgroundColor: bizConfig.color, boxShadow: `0 10px 15px -3px ${bizConfig.color}44` }}>
              {bizConfig.icon}
            </div>
            {!collapsed && (
              <div className="overflow-hidden">
                <h2 className={`text-base font-black leading-tight truncate ${darkMode ? 'text-slate-100' : 'text-slate-800'}`}>{bizConfig.title}</h2>
                <p className={`text-[10px] font-bold uppercase tracking-wider truncate ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>{tm('analizStats')}</p>
              </div>
            )}
          </div>
          {!collapsed && (
            <div className={`px-3 py-2 border-b sticky top-[72px] z-20 ${darkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-100'}`}>
              <Input
                allowClear
                size="middle"
                value={reportMenuSearch}
                onChange={(e) => setReportMenuSearch(e.target.value)}
                placeholder={tm('reportsMenuSearchPlaceholder')}
                prefix={<SearchOutlined className={darkMode ? 'text-slate-500' : 'text-slate-400'} />}
                aria-label={tm('reportsMenuSearchPlaceholder')}
              />
            </div>
          )}
          {menuItems.length === 0 && !collapsed && reportMenuSearch.trim() ? (
            <p className={`px-4 py-3 text-xs ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>
              {tm('reportsMenuSearchEmpty')}
            </p>
          ) : (
            <Menu
              mode="inline"
              selectedKeys={[selectedTab]}
              defaultOpenKeys={defaultOpenKeys}
              onClick={({ key }) => {
                const tabKey = String(key);
                if (tabKey === 'customer-sales' || REPORT_TABS_HIDDEN_FROM_MENU.has(tabKey)) return;
                setSelectedTab(tabKey as ReportTab);
                if (isMobile) setCollapsed(true);
              }}
              items={menuItems}
              className="border-none py-2"
            />
          )}
        </Sider>

        <Layout className="h-full min-w-0 flex flex-col overflow-hidden bg-slate-50 relative z-0">
          {/* Header */}
          <div className="bg-white border-b border-slate-200 px-3 py-3 sm:px-6 sm:py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between shadow-sm shrink-0 sm:h-[72px] min-h-0 relative z-[1]">
            <div className="flex items-start gap-2 min-w-0 w-full sm:w-auto">
              {isMobile && (
                <Button
                  type="text"
                  className="shrink-0 !px-2"
                  icon={<MenuOutlined className="text-lg" />}
                  onClick={() => setCollapsed((c) => !c)}
                  aria-label={tm('mainMenu')}
                  title={tm('mainMenu')}
                />
              )}
              <div className="min-w-0 flex-1">
                <h1 className={`font-black text-slate-800 flex items-center gap-2 leading-tight ${selectedTab === 'profit-loss' ? 'text-base sm:text-lg' : 'text-lg sm:text-xl'}`}>
                  {allMenuItems.flatMap(g => g.children).find(i => i?.key === selectedTab)?.label || tm('report')}
                </h1>
                {selectedTab !== 'profit-loss' ? (
                  <p className="text-xs text-slate-500 font-medium mt-0.5">{tm('checkDataAndPerformance')}</p>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto justify-end">
              {lastReportRefreshAt && (
                <span className="text-[10px] text-slate-400 w-full sm:w-auto text-right sm:text-left order-last sm:order-none">
                  {tm('reportsLastRefreshed').replace(
                    '{time}',
                    lastReportRefreshAt.toLocaleTimeString(tm('localeCode'), { hour: '2-digit', minute: '2-digit' }),
                  )}
                </span>
              )}
              <Button
                type="default"
                icon={<ReloadOutlined spin={refreshingReports} />}
                loading={refreshingReports}
                onClick={() => void refreshAllReportsData()}
                className="shrink-0"
                aria-label={tm('reportsRefresh')}
              >
                {tm('reportsRefresh')}
              </Button>
{/* İş kolu seçici gizlendi */}
            </div>
          </div>

          <Content className="flex-1 overflow-y-auto p-3 sm:p-6 min-w-0" style={{ scrollbarWidth: 'thin' }}>
            {(refreshingReports || loadingReportRangeSales) && (
              <div className="mb-3 flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-800">
                <Spin size="small" />
                <span>{tm('reportsRefresh')}</span>
              </div>
            )}

            {selectedTab === 'daily' && (
              <div className="space-y-4">
                {/* Date Selector */}
                <div className="bg-white rounded-lg border p-4" style={{ borderColor: clinicPalette.accentEdge }}>
                  <div className="flex flex-row flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-row flex-wrap items-center gap-3 sm:gap-4 min-w-0 flex-1">
                      <Calendar className="w-5 h-5 shrink-0 hidden sm:block" style={{ color: clinicPalette.accent }} aria-hidden />
                      <ReportDateRangePresets
                        value={dailyReportDateRange}
                        onChange={setDailyReportDateRange}
                        tm={tm}
                        min={reportDateInputMin}
                        max={reportDateInputMax}
                        className="min-w-0 flex-1"
                        accentColor={clinicPalette.accent}
                        accentText={clinicPalette.onAccent}
                      />
                    </div>
                    <div className="flex flex-row flex-nowrap items-center gap-2 shrink-0">
                      <Button
                        icon={<ReloadOutlined spin={refreshingReports || loadingReportRangeSales} />}
                        loading={refreshingReports || loadingReportRangeSales}
                        onClick={() => void refreshAllReportsData()}
                        className="shrink-0"
                      >
                        {tm('reportsRefresh')}
                      </Button>
                      <Dropdown
                        menu={{
                          items: [
                            { key: 'a4', label: tm('reportsPrintA4') },
                            { key: '80mm', label: tm('reportsPrint80mm') },
                          ],
                          onClick: ({ key }) =>
                            printDailySalesReport(key as 'a4' | '80mm'),
                        }}
                        trigger={['click']}
                      >
                        <Button
                          type="primary"
                          icon={<PrinterOutlined />}
                          className="shrink-0"
                          style={{
                            background: clinicPalette.accent,
                            borderColor: clinicPalette.accent,
                            color: clinicPalette.onAccent,
                          }}
                        >
                          {t.print} <CaretDownOutlined />
                        </Button>
                      </Dropdown>
                    </div>
                  </div>
                </div>

                <DailyReportKpiGrid cards={dailyReportKpiCards} />

                {cancelledReservationBox.count > 0 ? (
                  <p
                    className="px-1 text-xs leading-relaxed text-slate-600"
                    data-testid="daily-reservation-summary"
                  >
                    <span className="font-medium text-slate-700">
                      {tm('reservationGrossLabel') || 'Rezervasyon Brüt'}: {formatNumber(reservationAggregate.gross, 2, false)}
                    </span>
                    {' · '}
                    {tm('reservationCountLabel') || 'Rezervasyon Miktarı'}: {cancelledReservationBox.count} {tm('dailyDepositCountShort') || 'adet'}
                    {' · '}
                    {tm('dailyDepositCollected') || 'Rezervasyon Tutarı'}: {formatNumber(cancelledReservationBox.amount, 2, false)}
                    {' · '}
                    {tm('reservationPendingLabel') || 'Kalan'}: {formatNumber(reservationAggregate.pending, 2, false)}
                  </p>
                ) : null}

                {/* Sales List */}
                <div className="bg-white rounded-lg border" style={{ borderColor: clinicPalette.accentEdge }}>
                  <div className="p-4 border-b flex flex-wrap items-center justify-between gap-2" style={{ borderColor: clinicPalette.accentEdge }}>
                    <div>
                      <h3 className="text-lg font-semibold" style={{ color: clinicPalette.accent }}>{tm('salesDetails')}</h3>
                      <p className="text-xs text-slate-500 mt-1">{tm('reportsClickRowReceiptPreview')}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{tm('reportsDailyKindHint')}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div
                        className="inline-flex rounded-lg overflow-hidden text-xs font-medium border"
                        style={{ borderColor: clinicPalette.accentEdge }}
                      >
                        {([
                          ['all', tm('reportsDailyKindAll')],
                          ['service', tm('reportsDailyKindService')],
                          ['product', tm('reportsDailyKindProduct')],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setDailyKindFilter(key)}
                            className={`px-3 py-1.5 ${dailyKindFilter === key ? '' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
                            style={dailyKindFilter === key
                              ? { backgroundColor: clinicPalette.accent, color: clinicPalette.onAccent }
                              : undefined}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={dailyShowOnlyRemoved}
                          onChange={(e) => setDailyShowOnlyRemoved(e.target.checked)}
                        />
                        {tm('reportsDetStatusCancelled')} / {tm('reportsDetStatusRefunded')}
                      </label>
                    </div>
                  </div>
                  <div className="p-2">
                    <ReportColumnTable
                      data={dailySalesDetailGridRows}
                      height={560}
                      onRowClick={(row) => void openDailyRowReceiptModal(row)}
                      footerLabel={tm('totalSales')}
                      columns={[
                        {
                          key: 'receiptNumber',
                          header: tm('receiptFicheNo'),
                          size: 140,
                          cell: (row) => dailyReservationFicheLabel(row, dailySalesDetailGridRows),
                        },
                        {
                          key: 'invoiceDate',
                          header: tm('dateLabel'),
                          type: 'date',
                          size: 110,
                          cell: (row) => dailySalesDetailInvoiceDateLabel(
                            row.invoiceDate || { date: row.date, erpSale: row.erpSale },
                          ),
                        },
                        { key: 'hour', header: tm('hourLabel'), size: 100 },
                        {
                          key: 'kindLabel',
                          header: tm('reportsDailyKindLabel'),
                          size: 100,
                          cell: (row) => {
                            // 09.10.2026 — Rezervasyon avansı (cari_avans)
                            // satırları için ayrı cyan rozet. Aksi halde
                            // "Ürün" rozeti ile karışır ve kullanıcı
                            // "avanslar ürün satışına dahil" şikayetinde
                            // bulunuyor (WhatsApp 09.10.2026 guzel DB).
                            if (row.isExpense) {
                              return (
                                <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-100 text-rose-800">
                                  {row.kindLabel}
                                </span>
                              );
                            }
                            if (row.isForfeitedDeposit) {
                              return (
                                <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-900">
                                  {row.kindLabel}
                                </span>
                              );
                            }
                            if (row.isAvans) {
                              return (
                                <span className="px-2 py-0.5 rounded text-xs font-semibold bg-cyan-100 text-cyan-800">
                                  {row.kindLabel}
                                </span>
                              );
                            }
                            if (isDailySalesDetailReturn(row)) {
                              return (
                                <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-100 text-rose-800">
                                  {row.kindLabel}
                                </span>
                              );
                            }
                            const kind = row.kind;
                            const cls =
                              kind === 'service'
                                ? 'bg-violet-100 text-violet-800'
                                : kind === 'product'
                                  ? 'bg-sky-100 text-sky-800'
                                  : kind === 'mixed'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-700';
                            return <span className={`px-2 py-0.5 rounded text-xs font-semibold ${cls}`}>{row.kindLabel}</span>;
                          },
                        },
                        { key: 'cashier', header: tm('cashierLabel'), size: 140, cell: (row) => (isPlaceholderCashierName(row.cashier) ? '—' : row.cashier || '—') },
                        { key: 'deviceName', header: tm('reportsDeviceLabel'), size: 110, cell: (row) => (isPlaceholderDeviceName(row.deviceName) ? '—' : row.deviceName || '—') },
                        { key: 'customerName', header: tm('customerLabel_rep'), size: 150, cell: (row) => renderCustomerCell(row.customerName) },
                        {
                          key: 'beforeDiscount',
                          header: tm('reportsBeforeDiscount'),
                          type: 'number',
                          align: 'right',
                          size: 120,
                          footerSum: true,
                          // footerSum ham satır değerini toplar; deposit ve avans
                          // satırları hariç tutmak için footerFormat'ta rows
                          // üzerinden yeniden hesaplanır. Avans brüt tutarını
                          // İndirim Öncesi toplamına katmamak gerek — aksi halde
                          // (hizmet brüt + avans) gibi "uydurma" bir rakam
                          // görünür ve gerçek brüt hizmet cirosu bulunamaz.
                          // Avans tutarı zaten "Net" kolonunda ve cari bakiyede
                          // ayrı izlenir; burada brüt hizmet cirosu = hizmet brüt.
                          footerFormat: (_n, rows) => {
                            const total = (rows as Array<{ erpSale?: Sale; isDeposit?: boolean; isAvans?: boolean; isExpense?: boolean; isForfeitedDeposit?: boolean; beforeDiscount?: number; total?: number; discount?: number }>).reduce(
                              (acc, r) => acc + dailySalesDetailBeforeDiscountContribution(r),
                              0,
                            );
                            return formatLedgerAmount(total, reportCurrency);
                          },
                          cell: (row) => {
                            if (row.isExpense) return '—';
                            // Rezervasyon avansı (henüz hizmet verilmemiş peşinat):
                            // belge karşılığı yok, "İndirim Öncesi" boş bırakılır —
                            // aksi halde iki kez yazılmış gibi görünür.
                            if (isDepositSale(row.erpSale as Partial<Sale> | undefined) || row.isDeposit === true) {
                              return '—';
                            }
                            // AVANS → FATURA: cari_avans satırlarında brüt tutar
                            // hizmet brütünü değil avans tutarını taşır. İndirim
                            // Öncesi toplamı yalnızca hizmet brütünü yansıtmalı;
                            // avans ayrı izlendiği için burada "—" gösterilir.
                            if ((row as { isAvans?: boolean }).isAvans === true) {
                              return '—';
                            }
                            return formatNumber(row.beforeDiscount ?? ((Number(row.total) || 0) + (Number(row.discount) || 0)), 2, false);
                          },
                        },
                        {
                          key: 'discount',
                          header: tm('reportsColDiscount'),
                          type: 'number',
                          align: 'right',
                          size: 110,
                          footerSum: true,
                          // Deposit satırlarda 0 gösteriliyor; aynı şekilde footer
                          // toplamı da deposit'i katmamalı.
                          footerFormat: (_n, rows) => {
                            const total = (rows as Array<{ isDeposit?: boolean; isAvans?: boolean; isExpense?: boolean; isForfeitedDeposit?: boolean; discount?: number }>).reduce(
                              (acc, r) => acc + dailySalesDetailDiscountContribution(r),
                              0,
                            );
                            return formatLedgerAmount(total, reportCurrency);
                          },
                          cell: (row) => {
                            if (row.isExpense) return '—';
                            if (isDepositSale(row.erpSale as Partial<Sale> | undefined) || row.isDeposit === true) {
                              return '—';
                            }
                            return formatNumber(Number(row.discount) || 0, 2, false);
                          },
                        },
                        {
                          key: 'total',
                          header: tm('reportsNetAmount'),
                          type: 'number',
                          align: 'right',
                          size: 140,
                          footerSum: true,
                          // Dip toplam görünen net tutarı toplar. Brüt 15.000 net diye yazılmaz.
                          // İndirim satır netinde bir kez düşülmüştür; tekrar düşülmez.
                          footerGetValue: (row) => displayedDailySalesDetailNet(row),
                          accessor: (row) => displayedDailySalesDetailNet(row),
                          footerFormat: (sum) => formatLedgerAmount(sum, reportCurrency),
                          cell: (row) => {
                            if (row.isExpense) {
                              return (
                                <div className="font-medium text-rose-700 tabular-nums">
                                  {formatNumber(dailySalesDetailNetAmount(row), 2, false)}
                                </div>
                              );
                            }
                            if (row.isForfeitedDeposit) {
                              return (
                                <div className="font-medium tabular-nums">
                                  {formatNumber(Number(row.total) || 0, 2, false)}
                                </div>
                              );
                            }
                            if (isDepositSale(row.erpSale as Partial<Sale> | undefined) || row.isDeposit === true) {
                              return '—';
                            }
                            // Açık veya iptal avans satırı: net hücre bu fişin peşinatıdır.
                            // Kapanmış peşinat satırı listeye girmez. Tutar hizmet cirosundadır.
                            // Dip toplam bu tutarı rezervasyon kutusu üzerinden bir kez yazar.
                            if (row.isAvans && row.settledDeposit) {
                              return '—';
                            }
                            if (row.isAvans) {
                              return (
                                <div className="font-medium tabular-nums">
                                  {formatNumber(Number(row.total) || 0, 2, false)}
                                </div>
                              );
                            }
                            // Net = indirim öncesi − indirim. İndirim 0 iken net = indirim öncesi.
                            // İade satırında indirim öncesi eksi ise net de eksi (−10.000).
                            // Math.max(0, row.total − indirim) iadeyi 0 veya +10.000 yapıyordu.
                            const netAmount = dailySalesDetailNetAmount(row);
                            const remaining = Number(row.remaining) > 0.009
                              ? Number(row.remaining)
                              : dailyRowShowsCreditSplit(row)
                                ? netAmount
                                : 0;
                            const split = dailyRowShowsCreditSplit(row)
                              ? dailyCreditSplitDisplay(
                                  Number(row.collected) || 0,
                                  remaining,
                                  reportCurrency,
                                  tm('tahsilEdilen'),
                                  tm('kalanCari'),
                                )
                              : null;
                            return (
                            <div>
                              <div>{formatNumber(netAmount, 2, false)}</div>
                              {split && (
                                <div
                                  className="text-[11px] font-normal text-amber-700 mt-0.5 cursor-help"
                                  title={split.title}
                                >
                                  {split.short}
                                </div>
                              )}
                            </div>
                            );
                          },
                        },
                        {
                          key: 'paymentLabel',
                          header: tm('paymentLabel_rep'),
                          size: 160,
                          cell: (row) => {
                            if (row.isExpense) {
                              const bucket = normalizePaymentMethodBucket(row.paymentMethod);
                              const cls = bucket === 'card'
                                ? 'bg-blue-100 text-blue-700'
                                : bucket === 'cash' || row.paymentMethod === 'cash'
                                  ? 'bg-green-100 text-green-700'
                                  : 'bg-slate-100 text-slate-700';
                              return (
                                <span className={`px-2 py-1 rounded text-xs font-semibold whitespace-nowrap ${cls}`}>
                                  {row.paymentLabel}
                                </span>
                              );
                            }
                            const bucket = normalizePaymentMethodBucket(row.paymentMethod);
                            // Karma ödeme için kırmızı-turuncu vurgu; diğerleri bucket renginde
                            const erpForKind = row.erpSale;
                            const kindInfo = dailyPaymentKind({
                              total: Number(row.total) || 0,
                              paymentMethod: erpForKind?.paymentMethod ?? row.paymentMethod,
                              payments: erpForKind?.payments ?? undefined,
                              // Bug 2026-10-13 aqua: discount iletilmezse iskonto
                              // kalan (veresiye) sanılıyor; Sale.discount'ı aktar.
                              discount: Number(erpForKind?.discount ?? row.discount ?? 0) || 0,
                            });
                            // Rezervasyon avansı (deposit) — beforeDiscount
                            // hücresinde "—" döndüren satırlar burada da
                            // "Rezervasyon Tutarı" rozeti göstermeli.
                            // Avans rozeti yalnızca etikettir. Parantez içi tutar
                            // yazılmaz; tutar Net kolonunda kalır.
                            const depositRow =
                              isDepositSale(erpForKind as Partial<Sale> | undefined) ||
                              (row as { isDeposit?: boolean }).isDeposit === true;
                            const displayLabel = depositRow
                              ? (tm('paymentLabelReservationDeposit') || 'Rezervasyon Tutarı')
                              : row.isAvans
                                ? dailyAvansPaymentLabel(tm('paymentLabelAvans'))
                                : row.paymentLabel;
                            const cls = kindInfo.kind === 'mixed'
                              ? 'bg-orange-100 text-orange-800'
                              : depositRow
                                ? 'bg-cyan-100 text-cyan-800'
                                : kindInfo.kind === 'cash' || bucket === 'cash'
                                  ? 'bg-green-100 text-green-700'
                                  : bucket === 'card'
                                    ? 'bg-blue-100 text-blue-700'
                                  : bucket === 'credit'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-700';
                            return (
                              <span
                                className={`px-2 py-1 rounded text-xs font-semibold whitespace-nowrap ${cls}`}
                                title={kindInfo.kind === 'mixed'
                                  ? `${tm('dailyPaymentMixedTitle')} — T:${formatNumber(kindInfo.collected, 0, false)} / K:${formatNumber(kindInfo.remaining, 0, false)}`
                                  : undefined}
                              >
                                {displayLabel}
                              </span>
                            );
                          },
                        },
                        {
                          key: 'statusLabel',
                          header: tm('status'),
                          size: 130,
                          cell: (row) => {
                            if (row.isExpense) {
                              return (
                                <span className="inline-block px-2 py-1 rounded text-xs font-semibold bg-rose-100 text-rose-800">
                                  {row.statusLabel}
                                </span>
                              );
                            }
                            const st = String(row.status ?? 'completed').toLowerCase();
                            const isCancelled = st === 'cancelled' || st === 'canceled';
                            const isRefunded = st === 'refunded';
                            const isReturn = st === 'return';
                            const cls = isReturn || isCancelled
                              ? 'bg-red-100 text-red-700'
                              : isRefunded
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-emerald-100 text-emerald-700';
                            const reasonText = row.cancelReason?.trim();
                            return (
                              <div className="space-y-1">
                                <span className={`inline-block px-2 py-1 rounded text-xs font-semibold ${cls}`}>{row.statusLabel}</span>
                                {(isCancelled || isRefunded) && reasonText && (
                                  <div className="max-w-[240px] truncate text-[11px] text-slate-500" title={reasonText}>{reasonText}</div>
                                )}
                              </div>
                            );
                          },
                        },
                      ]}
                    />
                  </div>
                </div>
                <div className="bg-white rounded-lg border">
                  <div className="p-4 border-b">
                    <h3 className="text-lg">{tm('expenseDetails')}</h3>
                    <p className="text-xs text-slate-500 mt-1">{tm('dailyExpenseDetailsHint')}</p>
                    <p className="text-xs text-slate-500 mt-1">{tm('dailyExpenseClickToDeleteHint')}</p>
                  </div>
                  <div className="p-2">
                    <ReportColumnTable
                      data={dailyExpenseGridRows}
                      height={480}
                      footerLabel={tm('totalExpense')}
                      onRowClick={(row) => {
                        const resolved = resolveDailyExpenseRowClick(row);
                        if (resolved.action !== 'detail') return;
                        setDailyExpenseDetail(resolved.detail);
                      }}
                      columns={[
                        { key: 'ficheNo', header: tm('receiptFicheNo'), size: 110 },
                        { key: 'documentNo', header: tm('documentNo'), size: 140, cell: (row) => row.documentNo || '—' },
                        { key: 'timeLabel', header: tm('hourLabel'), size: 120 },
                        { key: 'typeLabel', header: tm('type'), size: 140 },
                        { key: 'category', header: tm('category'), size: 140 },
                        { key: 'description', header: tm('description'), size: 180, cell: (row) => row.description || '—' },
                        {
                          key: 'amount',
                          header: tm('fxOriginalAmount'),
                          type: 'number',
                          align: 'right',
                          size: 140,
                          footerSum: false,
                          cell: (row) => (
                            <span className="font-medium text-rose-700 tabular-nums">
                              {formatNumber(row.amount, 2, false)}
                              {row.currencyCode ? ` ${row.currencyCode}` : ''}
                            </span>
                          ),
                        },
                        {
                          key: 'baseAmount',
                          header: `${tm('fxBaseEquivalent')} (${reportCurrency})`,
                          type: 'number',
                          align: 'right',
                          size: 140,
                          footerSum: true,
                          footerGetValue: (row) => (row.baseAmount != null && Number.isFinite(row.baseAmount) ? row.baseAmount : 0),
                          footerFormat: (sum, rows) => {
                            const any = rows.some((row) => row.baseAmount != null && Number.isFinite(Number(row.baseAmount)));
                            return any ? formatLedgerAmount(sum, reportCurrency) : '—';
                          },
                          cell: (row) => (
                            <span className="font-medium tabular-nums text-slate-700">
                              {row.baseAmount != null && Number.isFinite(row.baseAmount)
                                ? formatNumber(row.baseAmount, 2, false)
                                : '—'}
                            </span>
                          ),
                        },
                        {
                          key: 'payLabel',
                          header: tm('paymentLabel_rep'),
                          size: 120,
                          cell: (row) => {
                            const bucket = normalizePaymentMethodBucket(row.paymentMethod);
                            const cls =
                              row.isCash || bucket === 'cash'
                                ? 'bg-green-100 text-green-700'
                                : bucket === 'card'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-slate-100 text-slate-700';
                            return <span className={`px-2 py-1 rounded text-xs ${cls}`}>{row.payLabel}</span>;
                          },
                        },
                        {
                          key: 'actions',
                          header: tm('actions') || '',
                          size: 72,
                          enableColumnFilter: false,
                          cell: (row) => (
                            <button
                              type="button"
                              title={tm('delete') || 'Sil'}
                              aria-label={tm('delete') || 'Sil'}
                              disabled={deletingExpenseKey === row.key}
                              onClick={(e) => {
                                e.stopPropagation();
                                void deleteDailyExpenseRow(row);
                              }}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          ),
                        },
                      ]}
                    />
                  </div>
                </div>
              </div>
            )}

            {dailyExpenseDetail ? (
              <PercentBodyModal
                onClose={() => setDailyExpenseDetail(null)}
                size="list"
                ariaLabel={tm('expenseDetails')}
              >
                <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-4 text-white flex items-center justify-between shrink-0">
                  <div>
                    <h3 className="text-base font-extrabold tracking-tight">{tm('expenseDetails')}</h3>
                    <p className="text-[11px] font-semibold text-blue-100/90 mt-0.5">{dailyExpenseDetail.ficheNo}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDailyExpenseDetail(null)}
                    className="p-1.5 rounded-lg hover:bg-white/15 active:scale-95 transition"
                    aria-label={t.close}
                  >
                    <X size={18} />
                  </button>
                </div>
                <PercentBodyModalScrollBody className="p-6">
                  <ul className="space-y-2 text-[13px] text-slate-600">
                    {(
                      [
                        [tm('receiptFicheNo'), dailyExpenseDetail.ficheNo],
                        [tm('documentNo'), dailyExpenseDetail.documentNo],
                        [tm('hourLabel'), dailyExpenseDetail.timeLabel],
                        [tm('type'), dailyExpenseDetail.typeLabel],
                        [tm('category'), dailyExpenseDetail.category],
                        [tm('description'), dailyExpenseDetail.description || '—'],
                        [
                          tm('notes'),
                          dailyExpenseDetail.notes && dailyExpenseDetail.notes !== EXPENSE_NOTES_EMPTY
                            ? dailyExpenseDetail.notes
                            : (tm('expenseNotesEmpty') || EXPENSE_NOTES_EMPTY),
                        ],
                        [
                          tm('fxOriginalAmount'),
                          `${formatNumber(dailyExpenseDetail.amount, 2, false)}${dailyExpenseDetail.currencyCode ? ` ${dailyExpenseDetail.currencyCode}` : ''}`,
                        ],
                        [
                          `${tm('fxBaseEquivalent')} (${reportCurrency})`,
                          dailyExpenseDetail.baseAmount != null && Number.isFinite(dailyExpenseDetail.baseAmount)
                            ? formatNumber(dailyExpenseDetail.baseAmount, 2, false)
                            : '—',
                        ],
                        [tm('paymentLabel_rep'), dailyExpenseDetail.paymentLabel],
                        [tm('costCenterCashRegister'), dailyExpenseDetail.cashRegisterLabel || '—'],
                      ] as Array<[string, string]>
                    ).map(([label, value]) => (
                      <li key={label} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2">
                        <span className="font-semibold text-slate-500 shrink-0">{label}</span>
                        <span className="font-bold text-slate-800 text-right break-words whitespace-pre-wrap">{value}</span>
                      </li>
                    ))}
                  </ul>
                </PercentBodyModalScrollBody>
                <div className="p-5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-end shrink-0">
                  <button
                    type="button"
                    onClick={() => setDailyExpenseDetail(null)}
                    className="h-10 px-5 rounded-2xl bg-blue-600 text-white font-bold uppercase text-[12px] tracking-wider shadow-lg shadow-blue-200/50 hover:bg-blue-700 active:scale-[0.98]"
                  >
                    {t.close}
                  </button>
                </div>
              </PercentBodyModal>
            ) : null}

            <Modal
              open={reportConfirmOpen}
              title={tm('reportsConfirmTitle')}
              onOk={() => resolveReportConfirm(true)}
              onCancel={() => resolveReportConfirm(false)}
              okText={tm('resVoidStockYes')}
              cancelText={tm('cancelBtn')}
              okButtonProps={{ disabled: !reportConfirmReason.trim() }}
              destroyOnClose
            >
              <div className="whitespace-pre-line text-sm text-slate-700">{reportConfirmMessage}</div>
              <div className="mt-4">
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  {tm('reportsCancelReasonRequired')}
                </label>
                <Input.TextArea
                  value={reportConfirmReason}
                  onChange={(e) => setReportConfirmReason(e.target.value)}
                  placeholder={tm('reportsCancelReasonPlaceholder')}
                  autoSize={{ minRows: 3, maxRows: 5 }}
                />
              </div>
            </Modal>

            <Modal
              title={
                dailyRowReceiptModal
                  ? `${t.receiptTitle} — ${dailyRowReceiptModal.receiptNumber}`
                  : t.receiptTitle
              }
              open={dailyRowReceiptModal != null}
              onCancel={closeDailyRowReceiptModal}
              width={560}
              styles={{ body: { maxHeight: 'min(88vh, 900px)', overflow: 'auto' } }}
              destroyOnClose
              footer={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {dailyRowReceiptModal?.source === 'erp' &&
                    dailyRowReceiptModal.erpSale &&
                    isSaleRowUuid(String(dailyRowReceiptModal.erpSale.id)) &&
                    !isReturnSale(dailyRowReceiptModal.erpSale) &&
                    !isRemovedSaleStatus(dailyRowReceiptModal.erpSale.status) && (
                      <Button onClick={() => void handleCreateSalesReturnFromDailyRow()}>
                        {tm('reportsCreateSalesReturnBtn')}
                      </Button>
                    )}
                  {canDeleteErpSale &&
                    dailyRowReceiptModal?.source === 'erp' &&
                    dailyRowReceiptModal.erpSale &&
                    isSaleRowUuid(String(dailyRowReceiptModal.erpSale.id)) && (
                      <Button danger onClick={() => void handleDeleteDailyErpSale()}>
                        {tm('reportsDeleteInvoiceBtn')}
                      </Button>
                    )}
                  {canDeleteErpSale &&
                    dailyRowReceiptModal?.source === 'rest' &&
                    dailyRowReceiptModal.restOrder?.id != null &&
                    String(dailyRowReceiptModal.restOrder.id).trim() !== '' && (
                      <Button danger onClick={() => void handleDeleteDailyRestOrder()}>
                        {tm('reportsCancelRestOrderBtn')}
                      </Button>
                    )}
                  <Button onClick={printDailyRowReceipt} disabled={!dailyRowReceiptHtml || dailyRowReceiptLoading}>
                    {t.print}
                  </Button>
                  <Button type="primary" onClick={closeDailyRowReceiptModal}>
                    {t.close}
                  </Button>
                </div>
              }
            >
              {dailyRowReceiptLoading ? (
                <div className="flex justify-center py-12">
                  <Spin />
                </div>
              ) : dailyRowReceiptModal?.source === 'rest' ? (
                <p className="text-xs text-amber-700 mb-2">
                  Bu satır yalnızca adisyon kaydıdır (ERP satış faturası yok). Yetkiliyseniz aşağıdan adisyon kaydını iptal edebilirsiniz; iptal edilen kayıt kapalı sipariş
                  listesinde görünmez. ERP fişi olan satırlarda silme, alttaki «Faturayı sil» düğmesiyle yapılır.
                </p>
              ) : null}
              {dailyRowReceiptHtml ? (
                <div
                  className="border border-slate-200 rounded-lg bg-white"
                  style={{ maxWidth: '100%' }}
                >
                  <iframe
                    key={`${dailyRowReceiptModal?.receiptNumber ?? 'r'}-${dailyRowReceiptHtml.length}`}
                    title={tm('reportsReceiptPreviewTitle')}
                    className="w-full border-0 bg-white"
                    style={{ height: dailyRowReceiptPreviewH, minHeight: 280, display: 'block' }}
                    srcDoc={dailyRowReceiptHtml}
                    onLoad={(e) => {
                      const iframe = e.currentTarget;
                      requestAnimationFrame(() => {
                        try {
                          const d = iframe.contentDocument;
                          const inner =
                            d?.documentElement?.scrollHeight ?? d?.body?.scrollHeight ?? 520;
                          const cap =
                            typeof window !== 'undefined'
                              ? Math.floor(window.innerHeight * 0.82)
                              : 720;
                          setDailyRowReceiptPreviewH(Math.min(Math.max(inner + 24, 320), cap));
                        } catch {
                          setDailyRowReceiptPreviewH(720);
                        }
                      });
                    }}
                  />
                </div>
              ) : !dailyRowReceiptLoading ? (
                <p className="text-sm text-slate-500">{tm('reportsNoPreview')}</p>
              ) : null}
            </Modal>

            {selectedTab === 'z-report' && (
              <div className="space-y-4">
                <div className="bg-white rounded-lg border">
                  <div className="p-6 border-b flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xl">{tm('reportsZReportDayEndTitle')}</h3>
                      <p className="text-sm text-gray-600 mt-1">{zReport.dateLabel}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div
                        data-testid="z-report-date-filter"
                        className="flex items-center gap-2"
                      >
                        <label className="flex items-center gap-1.5 text-xs text-gray-600">
                          <span>{tm('bCallBoardRangeFrom')}</span>
                          <ReportYmdDatePicker
                            value={zReportDateFrom || selectedDateFrom}
                            onChange={setZReportDateFrom}
                            allowClear
                            min={reportDateInputMin}
                            max={reportDateInputMax}
                            className="min-w-[9.5rem]"
                            placeholder={tm('reportsFilterBarStartDate')}
                          />
                        </label>
                        <span className="text-gray-400" aria-hidden>–</span>
                        <label className="flex items-center gap-1.5 text-xs text-gray-600">
                          <span>{tm('bCallBoardRangeTo')}</span>
                          <ReportYmdDatePicker
                            value={zReportDateTo || selectedDateTo}
                            onChange={setZReportDateTo}
                            allowClear
                            min={reportDateInputMin}
                            max={reportDateInputMax}
                            className="min-w-[9.5rem]"
                            placeholder={tm('reportsFilterBarEndDate')}
                          />
                        </label>
                      </div>
                      <button
                        onClick={printZReport}
                        className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                      >
                        <Download className="w-5 h-5" />
                        {t.print}
                      </button>
                    </div>
                  </div>

                  <div className="p-6 space-y-6">
                    <DayEndZStatementPanel
                      darkMode={darkMode}
                      transactionCount={zReport.totalSales}
                      grossSales={zReport.amountBeforeDiscount}
                      discount={zReport.totalDiscount}
                      salesReturn={zReport.refundAmount}
                      cancelCount={zReport.canceledSales}
                      cancelAmount={zReport.canceledAmount}
                      expense={zReport.totalExpenses}
                      netSales={zReport.netSales}
                      reservationAmount={zReport.reservationDeposit ?? 0}
                      netCash={zReport.netCash}
                      title={tm('reportsZPieTitle')}
                      labels={{
                        transactionCount: tm('reportsZTxnCount'),
                        grossSales: tm('reportsZGrossSales'),
                        discount: tm('reportsTotalDiscount'),
                        salesReturn: tm('reportsZSalesReturnAmount'),
                        cancelCount: tm('reportsZCancelCount'),
                        cancelAmount: tm('reportsZCancelAmount'),
                        expense: tm('totalExpense'),
                        netSales: tm('reportsZNetSalesAmount'),
                        reservation: tm('dailyDepositCollected'),
                        netCash: tm('reportsZNetCashAmount'),
                      }}
                    />

                    <div className="space-y-2">
                        {(zReport.cashierStats?.length ?? 0) > 0 && (
                          <div className="mt-4">
                            <h4 className="text-sm text-gray-600 mb-3">Kasiyer / personel cirosu</h4>
                            <ReportColumnTable
                              data={(zReport.cashierStats ?? []) as Array<{
                                name: string;
                                salesCount: number;
                                grossRevenue: number;
                                returnTotal: number;
                                netRevenue: number;
                              }>}
                              height={320}
                              storageNamespace="z-report-cashiers"
                              footerLabel={tm('reportsTotalsRow')}
                              columns={[
                                { key: 'name', header: tm('cashierLabel'), size: 160 },
                                {
                                  key: 'salesCount',
                                  header: tm('reportsThReceipts'),
                                  type: 'number',
                                  align: 'right',
                                  size: 100,
                                  footerSum: true,
                                  cell: (row) => formatNumber(row.salesCount, 0, false),
                                },
                                {
                                  key: 'grossRevenue',
                                  header: tm('reportsThGross'),
                                  type: 'number',
                                  align: 'right',
                                  size: 120,
                                  footerSum: true,
                                  footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                  cell: (row) => formatNumber(row.grossRevenue, 2, false),
                                },
                                {
                                  key: 'returnTotal',
                                  header: tm('reportsThReturn'),
                                  type: 'number',
                                  align: 'right',
                                  size: 120,
                                  footerSum: true,
                                  footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                  cell: (row) => (
                                    <span className="text-red-600">{formatNumber(row.returnTotal, 2, false)}</span>
                                  ),
                                },
                                {
                                  key: 'netRevenue',
                                  header: tm('reportsThNet'),
                                  type: 'number',
                                  align: 'right',
                                  size: 120,
                                  footerSum: true,
                                  footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                  cell: (row) => (
                                    <span className="font-semibold">{formatNumber(row.netRevenue, 2, false)}</span>
                                  ),
                                },
                              ]}
                            />
                          </div>
                        )}
                    </div>

                    {/* Receipt Range */}
                    <div>
                      <h4 className="text-sm text-gray-600 mb-3">{tm('reportsReceiptRangeSection')}</h4>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="p-4 bg-gray-50 rounded-lg">
                          <p className="text-sm text-gray-600">{tm('reportsFirstReceipt')}</p>
                          <p className="text-lg mt-1">{zReport.firstSale}</p>
                        </div>
                        <div className="p-4 bg-gray-50 rounded-lg">
                          <p className="text-sm text-gray-600">{tm('reportsLastReceipt')}</p>
                          <p className="text-lg mt-1">{zReport.lastSale}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedTab === 'cashiers' && (() => {
              const rows = cashierPerformance.map((c) => ({
                name: c.name,
                salesCount: c.salesCount,
                totalRevenue: c.totalRevenue,
                avgSale: c.avgSale,
                cashSales: c.cashSales,
                cardSales: c.cardSales,
              }));
              return (
                <div className="bg-white rounded-lg border">
                  <div className="p-4 border-b">
                    <h3 className="text-lg">{tm('cashierPerformanceReport')}</h3>
                  </div>
                  <div className="p-2">
                    <ReportColumnTable
                      data={rows}
                      height={560}
                      storageNamespace="cashiers"
                      footerLabel={tm('reportsTotalsRow')}
                      columns={[
                        {
                          key: 'name',
                          header: tm('cashierLabel'),
                          size: 180,
                          cell: (cashier) => (
                            <div className="flex items-center gap-2">
                              <div className="w-8 h-8 bg-blue-600 rounded flex items-center justify-center text-white text-sm">
                                {cashier.name && cashier.name.length > 0 ? cashier.name.charAt(0).toUpperCase() : '?'}
                              </div>
                              <span>{cashier.name}</span>
                            </div>
                          ),
                        },
                        {
                          key: 'salesCount',
                          header: tm('transactionCount'),
                          type: 'number',
                          align: 'right',
                          size: 120,
                          footerSum: true,
                          cell: (row) => (
                            <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm">{row.salesCount}</span>
                          ),
                        },
                        {
                          key: 'totalRevenue',
                          header: tm('totalRevenueLabel'),
                          type: 'number',
                          align: 'right',
                          size: 140,
                          footerSum: true,
                          footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                          cell: (row) => (
                            <span className="text-lg text-green-600">{formatNumber(row.totalRevenue, 2, false)}</span>
                          ),
                        },
                        {
                          key: 'avgSale',
                          header: tm('avgSaleLabel'),
                          type: 'number',
                          align: 'right',
                          size: 140,
                          cell: (row) => formatNumber(row.avgSale, 2, false),
                        },
                        {
                          key: 'cashSales',
                          header: tm('cashLabel'),
                          type: 'number',
                          align: 'right',
                          size: 120,
                          footerSum: true,
                          footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                          cell: (row) => formatNumber(row.cashSales, 2, false),
                        },
                        {
                          key: 'cardSales',
                          header: tm('cardLabel'),
                          type: 'number',
                          align: 'right',
                          size: 120,
                          footerSum: true,
                          footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                          cell: (row) => formatNumber(row.cardSales, 2, false),
                        },
                      ]}
                    />
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'top-products' && (() => {
              const rankSource = businessType === 'restaurant'
                ? { orders: rankRestOrders }
                : { sales: rankRangeSales };
              const topProductsAll = rankViewReady ? getTopProducts(20, getProductSales(rankSource)) : [];
              const rows = topProductsAll.map((p) => ({
                id: p.id,
                rank: p.rank,
                name: p.name,
                category: p.category,
                quantity: p.quantity,
                revenue: p.revenue,
                avgPrice: p.avgPrice,
                stock: p.stock,
              }));
              return (
                <div className="space-y-4" data-testid="top-products-screen">
                  <AnalysisRankDateFilter
                    value={topRankRange}
                    onChange={setTopRankRange}
                    tm={tm}
                    labels={analysisRankFilterLabels(tm)}
                  />
                  <div className="bg-white rounded-lg border p-4">
                    <h3 className="text-lg mb-4 flex items-center gap-2">
                      <Award className="w-5 h-5 text-yellow-600" />
                      {tm('enCokSatanlar')} (TOP 20)
                    </h3>
                    {!rankViewReady ? (
                      <p className="text-sm text-slate-500 py-8 text-center">{tm('reportsLoadingShort')}</p>
                    ) : topProductsAll.length === 0 ? (
                      <p className="text-sm text-slate-500 py-8 text-center" data-testid="top-products-empty">
                        Seçili tarih aralığında satış kalemi yok. Tarihi değiştirin veya restoran modunda kapalı siparişlerin yüklendiğinden emin olun.
                      </p>
                    ) : (
                      <ReportColumnTable
                        data={rows}
                        height={560}
                        storageNamespace="top-products"
                        footerLabel={tm('reportsTotalsRow')}
                        columns={[
                          {
                            key: 'rank',
                            header: tm('rankLabel'),
                            type: 'number',
                            align: 'center',
                            size: 90,
                            cell: (product) => (
                              <div
                                className={`w-8 h-8 rounded flex items-center justify-center text-white text-sm font-bold ${
                                  product.rank <= 3 ? 'bg-yellow-500' : 'bg-gray-400'
                                }`}
                              >
                                {product.rank}
                              </div>
                            ),
                          },
                          { key: 'name', header: tm('productNameLabel'), size: 180 },
                          { key: 'category', header: tm('categoryLabel'), size: 140 },
                          {
                            key: 'quantity',
                            header: tm('salesQuantityLabel'),
                            type: 'number',
                            align: 'right',
                            size: 120,
                            footerSum: true,
                            cell: (row) => (
                              <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm font-semibold">
                                {row.quantity}
                              </span>
                            ),
                          },
                          {
                            key: 'revenue',
                            header: tm('totalRevenueLabel'),
                            type: 'number',
                            align: 'right',
                            size: 140,
                            footerSum: true,
                            footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                            cell: (row) => (
                              <span className="text-green-600 font-semibold">
                                {formatNumber(row.revenue, 2, false)} {reportCurrency}
                              </span>
                            ),
                          },
                          {
                            key: 'avgPrice',
                            header: tm('avgPriceLabel'),
                            type: 'number',
                            align: 'right',
                            size: 120,
                            cell: (row) => `${formatNumber(row.avgPrice, 2, false)} ${reportCurrency}`,
                          },
                          {
                            key: 'stock',
                            header: tm('stockLabel'),
                            type: 'number',
                            align: 'right',
                            size: 110,
                            footerSum: true,
                            cell: (row) => (
                              <span
                                className={`px-2 py-1 rounded text-sm ${
                                  row.stock < 30 ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                                }`}
                              >
                                {row.stock}
                              </span>
                            ),
                          },
                        ]}
                      />
                    )}
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'category-analysis' && (() => {
              const rankSource = businessType === 'restaurant'
                ? { orders: rankRestOrders }
                : { sales: rankRangeSales };
              const categories = rankViewReady ? getCategoryAnalysis(rankSource) : [];
              const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884D8', '#82CA9D', '#FFC658', '#FF7300'];
              return (
                <div className="space-y-4" data-testid="category-analysis-screen">
                  <AnalysisRankDateFilter
                    value={categoryRankRange}
                    onChange={setCategoryRankRange}
                    tm={tm}
                    labels={analysisRankFilterLabels(tm)}
                  />
                  <p className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2" data-testid="category-analysis-range-hint">
                    {tm('reportsCategoryByDateHint') || 'Kategori dağılımı, seçili başlangıç ve bitiş tarihine göre hesaplanır.'}
                  </p>
                  {!rankViewReady ? (
                    <div className="bg-white rounded-lg border p-12 text-center text-slate-500">
                      {tm('reportsLoadingShort')}
                    </div>
                  ) : categories.length === 0 ? (
                    <div className="bg-white rounded-lg border p-12 text-center text-slate-500" data-testid="category-analysis-empty">
                      {tm('reportsCategoryNoSalesEmpty') || 'Seçili tarih aralığında kategori satışı bulunamadı (veya ürün-kategori eşlemesi yok).'}
                    </div>
                  ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-white rounded-lg border p-4">
                      <h3 className="text-lg mb-4 flex items-center gap-2">
                        <PieChartIcon className="w-5 h-5 text-blue-600" />
                        {tm('categoryDistributionRevenue')}
                      </h3>
                      <ResponsiveContainer width="100%" height={300}>
                        <RePieChart>
                          <Pie
                            data={categories.slice(0, 8).map((c, i) => ({ name: c.name, value: c.totalRevenue, fill: COLORS[i % COLORS.length] }))}
                            cx="50%"
                            cy="50%"
                            labelLine={false}
                            label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                            outerRadius={100}
                            fill="#8884d8"
                            dataKey="value"
                          >
                            {categories.slice(0, 8).map((_, index) => (
                              <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(value: number) => formatNumber(value, 2, false)} />
                        </RePieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="bg-white rounded-lg border p-4">
                      <h3 className="text-lg mb-4 flex items-center gap-2">
                        <BarChart3 className="w-5 h-5 text-green-600" />
                        {tm('categoryPerformance')}
                      </h3>
                      {(() => {
                        const rows = categories.map((c, idx) => ({
                          name: c.name,
                          totalRevenue: c.totalRevenue,
                          totalQuantity: c.totalQuantity,
                          productCount: c.productCount,
                          avgPrice: c.avgPrice,
                          colorIdx: idx,
                        }));
                        return (
                          <ReportColumnTable
                            data={rows}
                            height={320}
                            storageNamespace="category-analysis"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              {
                                key: 'name',
                                header: tm('categoryLabel'),
                                size: 180,
                                cell: (cat) => (
                                  <div className="flex items-center gap-2">
                                    <div
                                      className="w-3 h-3 rounded"
                                      style={{ backgroundColor: COLORS[cat.colorIdx % COLORS.length] }}
                                    />
                                    {cat.name}
                                  </div>
                                ),
                              },
                              {
                                key: 'totalRevenue',
                                header: tm('totalRevenueLabel'),
                                type: 'number',
                                align: 'right',
                                size: 140,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (row) => (
                                  <span className="font-semibold text-green-600">
                                    {formatNumber(row.totalRevenue, 2, false)} {reportCurrency}
                                  </span>
                                ),
                              },
                              {
                                key: 'productCount',
                                header: tm('erpColSkuCount'),
                                type: 'number',
                                align: 'right',
                                size: 100,
                                footerSum: true,
                                cell: (row) => (
                                  <span className="px-2 py-1 bg-slate-100 text-slate-700 rounded text-sm">
                                    {row.productCount}
                                  </span>
                                ),
                              },
                              {
                                key: 'totalQuantity',
                                header: tm('salesQuantityLabel'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                cell: (row) => (
                                  <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm">
                                    {row.totalQuantity}
                                  </span>
                                ),
                              },
                              {
                                key: 'avgPrice',
                                header: tm('avgPriceLabel'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (row) => `${formatNumber(row.avgPrice, 2, false)} ${reportCurrency}`,
                              },
                            ]}
                          />
                        );
                      })()}
                    </div>
                  </div>
                  )}
                </div>
              );
            })()}

            {selectedTab === 'hourly-analysis' && (() => {
              const hourlyData = getHourlyAnalysis();
              return (
                <div className="space-y-4">
                  <p className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                    {tm('reportsHourlyByDateHint')}
                  </p>
                  {hourlyData.length === 0 ? (
                    <div className="bg-white rounded-lg border p-12 text-center text-slate-500">
                      {tm('reportsHourlyNoSalesEmpty')}
                    </div>
                  ) : (
                  <>
                  <div className="bg-white rounded-lg border p-4">
                    <h3 className="text-lg mb-4 flex items-center gap-2">
                      <Clock className="w-5 h-5 text-purple-600" />
                      {tm('hourlySalesAnalysis')}
                    </h3>
                    <ResponsiveContainer width="100%" height={400}>
                      <BarChart data={hourlyData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="label" />
                        <YAxis yAxisId="left" orientation="left" stroke="#8884d8" />
                        <YAxis yAxisId="right" orientation="right" stroke="#82ca9d" />
                        <Tooltip />
                        <Legend />
                        <Bar yAxisId="left" dataKey="sales" fill="#3b82f6" name={tm('transactionCount')} />
                        <Bar yAxisId="right" dataKey="revenue" fill="#10b981" name={tm('totalRevenueLabel') + ' (' + reportCurrency + ')'} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b">
                      <h4 className="text-md">{tm('detailedHourlyData')}</h4>
                    </div>
                    <div className="p-2">
                      <ReportColumnTable
                        data={hourlyData.map((h) => ({
                          hour: h.hour,
                          label: h.label,
                          sales: h.sales,
                          revenue: h.revenue,
                          avgSale: h.sales > 0 ? h.revenue / h.sales : 0,
                        }))}
                        height={480}
                        storageNamespace="hourly-analysis"
                        footerLabel={tm('reportsTotalsRow')}
                        columns={[
                          { key: 'label', header: tm('hourLabel'), size: 140 },
                          {
                            key: 'sales',
                            header: tm('transactionCount'),
                            type: 'number',
                            align: 'right',
                            size: 140,
                            footerSum: true,
                            cell: (row) => (
                              <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm">{row.sales}</span>
                            ),
                          },
                          {
                            key: 'revenue',
                            header: tm('totalRevenueLabel'),
                            type: 'number',
                            align: 'right',
                            size: 140,
                            footerSum: true,
                            footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                            cell: (row) => (
                              <span className="text-green-600 font-semibold">
                                {formatNumber(row.revenue, 2, false)} {reportCurrency}
                              </span>
                            ),
                          },
                          {
                            key: 'avgSale',
                            header: tm('avgSaleLabel'),
                            type: 'number',
                            align: 'right',
                            size: 140,
                            cell: (row) => `${formatNumber(row.avgSale, 2, false)} ${reportCurrency}`,
                          },
                        ]}
                      />
                    </div>
                  </div>
                  </>
                  )}
                </div>
              );
            })()}

            {selectedTab === 'cash-status' && (() => {
              const cashStatus = getCashStatus();
              const movements = cashStatus.movements || [];
              const registerLines = cashStatusPeriodRegisterLines({
                movements,
                registers: cashRegisterCards.map((kasa) => ({
                  id: String(kasa.id || ''),
                  code: kasa.kasa_kodu,
                  name: kasa.kasa_adi || kasa.kasa_kodu || kasa.id,
                })),
                unassignedLabel: tm('cashStatusUnassignedRegister'),
              });
              const balance = cashStatusMovementNet(movements);
              return (
                <div className="space-y-4">
                  <div className="bg-white rounded-lg border p-4">
                    <div className="flex flex-row flex-wrap items-center gap-3 sm:gap-4 min-w-0">
                      <Calendar className="w-5 h-5 text-gray-600 shrink-0 hidden sm:block" aria-hidden />
                      <ReportDateRangePresets
                        value={cashStatusDate}
                        onChange={setCashStatusDate}
                        buildRange={(preset, monthOffset, from, to) => buildCashStatusRange(preset, monthOffset, from, to)}
                        allowEmpty
                        alwaysShowDates
                        tm={tm}
                        min={reportDateInputMin}
                        max={reportDateInputMax}
                        className="min-w-0 flex-1"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setCashStatusPane('summary')}
                      className={`px-4 py-2 rounded-lg text-sm font-semibold border ${cashStatusPane === 'summary' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
                    >
                      {tm('kasaDurumu')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCashStatusPane('registers')}
                      className={`px-4 py-2 rounded-lg text-sm font-semibold border ${cashStatusPane === 'registers' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
                    >
                      {tm('cashStatusTabRegisters')}
                    </button>
                  </div>

                  {!cashStatusRangeReady ? (
                    <div
                      data-testid="cash-status-loading"
                      className="bg-white rounded-lg border p-8 text-center text-sm text-slate-500"
                    >
                      {tm('reportsLoadingShort')}
                    </div>
                  ) : cashStatusPane === 'registers' ? renderCashRegisterPanels() : (
                    <CashStatusFigures
                      totalIn={cashStatus.totalIn}
                      totalOut={cashStatus.totalOut}
                      balance={balance}
                      currency={reportCurrency}
                      registerLines={registerLines}
                      movementRows={cashStatus.movements}
                      movementLabels={cashStatusMovementLabels()}
                      onRegisterRowClick={() => setCashStatusPane('registers')}
                      labels={cashStatusFigureLabels()}
                    />
                  )}
                </div>
              );
            })()}

            {selectedTab === 'discount-report' && (() => {
              const discounts = getDiscountReport();
              const totalDiscount = discounts.reduce((sum, d) => sum + d.discountAmount, 0);
              const totalCount = discounts.reduce((sum, d) => sum + d.salesCount, 0);
              return (
                <div className="space-y-4">
                  <p className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                    {tm('reportsDiscountReportIntro')}
                  </p>
                  <div className="bg-white rounded-lg border-2 border-orange-200 p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-gray-600">{tm('reportsDiscountTotalAmountCol')}</p>
                        <p className="text-3xl text-orange-600 mt-1 font-bold">{formatNumber(totalDiscount, 2, false)} {reportCurrency}</p>
                        <p className="text-xs text-gray-500 mt-1">{tm('reportsDiscountAppliedCount').replace('{count}', String(totalCount))}</p>
                      </div>
                      <Percent className="w-16 h-16 text-orange-600 opacity-20" />
                    </div>
                  </div>

                  {discounts.length === 0 ? (
                    <div className="bg-white rounded-lg border p-12 text-center text-slate-500">
                      {tm('reportsDiscountNoLinesEmpty')}
                    </div>
                  ) : (
                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b">
                      <h3 className="text-lg flex items-center gap-2">
                        <Percent className="w-5 h-5 text-orange-600" />
                        {tm('reportsDiscountDetailsTitle')}
                      </h3>
                    </div>
                    {(() => {
                      const rows = discounts.map((d) => ({
                        name: d.name,
                        salesCount: d.salesCount,
                        discountAmount: d.discountAmount,
                        avgDiscount: d.avgDiscount,
                        ratePct: totalDiscount > 0 ? (d.discountAmount / totalDiscount) * 100 : 0,
                      }));
                      return (
                        <div className="p-2">
                          <ReportColumnTable
                            data={rows}
                            height={560}
                            storageNamespace="discount-report"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              { key: 'name', header: tm('reportsDiscountTypeCol'), size: 180 },
                              {
                                key: 'salesCount',
                                header: tm('transactionCount'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                cell: (row) => (
                                  <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm">{row.salesCount}</span>
                                ),
                              },
                              {
                                key: 'discountAmount',
                                header: tm('reportsTotalDiscount'),
                                type: 'number',
                                align: 'right',
                                size: 140,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (row) => (
                                  <span className="text-orange-600 font-semibold">
                                    {formatNumber(row.discountAmount, 2, false)} {reportCurrency}
                                  </span>
                                ),
                              },
                              {
                                key: 'avgDiscount',
                                header: tm('reportsAverageDiscountCol'),
                                type: 'number',
                                align: 'right',
                                size: 140,
                                cell: (row) => `${formatNumber(row.avgDiscount, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'ratePct',
                                header: tm('reportsRatePercentCol'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (row) => (
                                  <span className="px-2 py-1 bg-green-100 text-green-700 rounded text-sm">
                                    {row.ratePct.toFixed(1)}%
                                  </span>
                                ),
                              },
                            ]}
                          />
                        </div>
                      );
                    })()}
                  </div>
                  )}
                </div>
              );
            })()}

            {selectedTab === 'stock-status' && (() => {
              const stockStatus = getStockStatus();
              return (
                <div className="space-y-4">
                  {(stockReportLoading || avgCostLoading) && (
                    <div className="flex items-center gap-2 text-sm text-gray-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                      <Spin size="small" />
                      {stockReportLoading
                        ? tm('reportsStockLoadingProducts')
                        : tm('reportsStockLoadingAvgCost')}
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-4">
                    <div className="bg-white rounded-lg border-2 border-blue-200 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm text-gray-600">{tm('reportsTotalProducts')}</p>
                          <p className="text-3xl text-blue-600 mt-1 font-bold">{stockStatus.totalProducts}</p>
                        </div>
                        <Package className="w-12 h-12 text-blue-600 opacity-20" />
                      </div>
                    </div>
                    <div className="bg-white rounded-lg border-2 border-red-200 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm text-gray-600">{tm('reportsOutOfStock')}</p>
                          <p className="text-3xl text-red-600 mt-1 font-bold">{stockStatus.outOfStock}</p>
                        </div>
                        <AlertCircle className="w-12 h-12 text-red-600 opacity-20" />
                      </div>
                    </div>
                    <div className="bg-white rounded-lg border-2 border-orange-200 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm text-gray-600">{tm('reportsLowStock')}</p>
                          <p className="text-3xl text-orange-600 mt-1 font-bold">{stockStatus.lowStock}</p>
                        </div>
                        <TrendingDown className="w-12 h-12 text-orange-600 opacity-20" />
                      </div>
                    </div>
                    <div className="bg-white rounded-lg border-2 border-green-200 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm text-gray-600">{tm('stockValueCost') || tm('reportsStockValue')}</p>
                          <p className="text-xl text-green-600 mt-1 font-bold">{formatNumber(stockStatus.totalStockValue, 2, false)} {reportCurrency}</p>
                        </div>
                        <Banknote className="w-12 h-12 text-green-600 opacity-20" />
                      </div>
                    </div>
                  </div>

                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b flex items-center justify-between">
                      <h3 className="text-lg flex items-center gap-2">
                        <AlertCircle className="w-5 h-5 text-orange-600" />
                        {tm('reportsLowStockAlertsTitle')}
                      </h3>
                      <span className="text-sm text-gray-600">
                        {tm('reportsLowStockThresholdHint').replace('{n}', String(stockStatus.lowStockThreshold))}
                      </span>
                    </div>
                    {(() => {
                      const rows = stockStatus.lowStockItems.map((it) => ({
                        name: it.name,
                        category: it.category,
                        stock: it.stock,
                        minStock: it.minStock,
                        price: it.price,
                        unitCost: it.unitCost,
                        value: it.value,
                        status: it.stock <= 0 ? tm('reportsOutOfStock') : tm('reportsLowBadge'),
                      }));
                      return (
                        <div className="p-2">
                          <ReportColumnTable
                            data={rows}
                            height={560}
                            storageNamespace="stock-status"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              { key: 'name', header: tm('productNameLabel'), size: 180 },
                              { key: 'category', header: tm('categoryLabel'), size: 140 },
                              {
                                key: 'stock',
                                header: tm('reportsCurrentStock'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                cell: (item) => (
                                  <span
                                    className={`px-2 py-1 rounded text-sm font-semibold ${
                                      item.stock <= 0
                                        ? 'bg-red-100 text-red-700'
                                        : item.stock <= item.minStock
                                          ? 'bg-orange-100 text-orange-700'
                                          : 'bg-green-100 text-green-700'
                                    }`}
                                  >
                                    {item.stock}
                                  </span>
                                ),
                              },
                              {
                                key: 'minStock',
                                header: tm('reportsMinStockCol'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                              },
                              {
                                key: 'price',
                                header: tm('salePrice') || tm('reportsPriceCol'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (row) => `${formatNumber(row.price, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'unitCost',
                                header: tm('avgUnitCost') || tm('unitCost'),
                                type: 'number',
                                align: 'right',
                                size: 130,
                                cell: (row) => `${formatNumber(row.unitCost, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'value',
                                header: tm('reportsStockValue'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (row) => `${formatNumber(row.value, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'status',
                                header: tm('reportsStatusCol'),
                                align: 'center',
                                size: 120,
                                cell: (item) =>
                                  item.stock <= 0 ? (
                                    <span className="px-2 py-1 bg-red-100 text-red-700 rounded text-xs">
                                      {tm('reportsOutOfStock')}
                                    </span>
                                  ) : (
                                    <span className="px-2 py-1 bg-orange-100 text-orange-700 rounded text-xs">
                                      {tm('reportsLowBadge')}
                                    </span>
                                  ),
                              },
                            ]}
                          />
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'comparison' && (() => {
              const comparison = comparisonBundle;
              const w = comparison.windows;
              const rangeLine = `${formatIsoDateTr(w.previousFrom)} – ${formatIsoDateTr(w.previousTo)} · ${formatIsoDateTr(w.currentFrom)} – ${formatIsoDateTr(w.currentTo)}`;
              const srcLabel =
                comparison.dataSource === 'erp'
                  ? tm('reportsComparisonSourceErp')
                  : tm('reportsComparisonSourceRest');
              const trendClass = (ch: number) =>
                ch > 0 ? 'text-green-600' : ch < 0 ? 'text-red-600' : 'text-gray-500';
              const trendArrow = (ch: number) => (ch > 0 ? '↑' : ch < 0 ? '↓' : '→');

              return (
                <div className="space-y-4">
                  {businessType === 'restaurant' && loadingComparisonOrders && (
                    <div className="flex items-center gap-2 text-sm text-gray-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      <Spin size="small" />
                      {tm('reportsLoadingClosedOrders')}
                    </div>
                  )}
                  <div className="bg-white rounded-lg border p-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                      <div>
                        <h3 className="text-lg flex items-center gap-2">
                          <BarChart3 className="w-5 h-5 text-purple-600" />
                          {tm('reportsPeriodComparisonTitle')}
                        </h3>
                        <p className="text-xs text-gray-500 mt-1">{rangeLine}</p>
                        <p className="text-xs text-gray-400 mt-0.5">{srcLabel}</p>
                      </div>
                      <select
                        value={comparisonPeriod}
                        onChange={(e) => setComparisonPeriod(e.target.value as 'week' | 'month')}
                        className="px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 shrink-0"
                      >
                        <option value="week">{tm('reportsPeriodWeekly')}</option>
                        <option value="month">{tm('reportsPeriodMonthly')}</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                      <div className="bg-gray-50 rounded-lg p-4 border-2 border-blue-200">
                        <p className="text-sm text-gray-600 mb-2">{tm('totalSales')}</p>
                        <div className="flex items-baseline gap-2">
                          <p className="text-2xl font-bold text-blue-600">{comparison.current.totalSales}</p>
                          <span className={`text-sm font-semibold ${trendClass(comparison.change.sales)}`}>
                            {trendArrow(comparison.change.sales)} {Math.abs(comparison.change.sales)}%
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1">{comparison.previous.period}: {comparison.previous.totalSales}</p>
                      </div>

                      <div className="bg-gray-50 rounded-lg p-4 border-2 border-green-200">
                        <p className="text-sm text-gray-600 mb-2">{tm('totalRevenueLabel')}</p>
                        <div className="flex items-baseline gap-2">
                          <p className="text-2xl font-bold text-green-600">{formatNumber(comparison.current.totalRevenue, 0, false)} {reportCurrency}</p>
                          <span className={`text-sm font-semibold ${trendClass(comparison.change.revenue)}`}>
                            {trendArrow(comparison.change.revenue)} {Math.abs(comparison.change.revenue)}%
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1">{comparison.previous.period}: {formatNumber(comparison.previous.totalRevenue, 0, false)} {reportCurrency}</p>
                      </div>

                      <div className="bg-gray-50 rounded-lg p-4 border-2 border-purple-200">
                        <p className="text-sm text-gray-600 mb-2">{tm('reportsAvgSaleShort')}</p>
                        <div className="flex items-baseline gap-2">
                          <p className="text-2xl font-bold text-purple-600">{formatNumber(comparison.current.avgSale, 0, false)} {reportCurrency}</p>
                          <span className={`text-sm font-semibold ${trendClass(comparison.change.avgSale)}`}>
                            {trendArrow(comparison.change.avgSale)} {Math.abs(comparison.change.avgSale)}%
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1">{comparison.previous.period}: {formatNumber(comparison.previous.avgSale, 0, false)} {reportCurrency}</p>
                      </div>

                      <div className="bg-gray-50 rounded-lg p-4 border-2 border-orange-200">
                        <p className="text-sm text-gray-600 mb-2">{tm('reportsCustomerCountLabel')}</p>
                        <div className="flex items-baseline gap-2">
                          <p className="text-2xl font-bold text-orange-600">{comparison.current.customerCount}</p>
                          <span className={`text-sm font-semibold ${trendClass(comparison.change.customerCount)}`}>
                            {trendArrow(comparison.change.customerCount)} {Math.abs(comparison.change.customerCount)}%
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1">{comparison.previous.period}: {comparison.previous.customerCount}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                      <div>
                        <p className="text-sm font-medium text-gray-700 mb-2">{tm('reportCompareQtyChartTitle')}</p>
                        <div className="h-56 w-full min-h-[14rem]">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={comparison.chartCountData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                              <YAxis tick={{ fontSize: 11 }} />
                              <Tooltip />
                              <Legend wrapperStyle={{ fontSize: 12 }} />
                              <Bar dataKey="onceki" name={tm('reportChartPrevPeriod')} fill="#94a3b8" radius={[4, 4, 0, 0]} />
                              <Bar dataKey="guncel" name={tm('reportChartCurrentPeriod')} fill="#6366f1" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-gray-700 mb-2">{tm('reportCompareAmountChartTitle').replace('{c}', reportCurrency)}</p>
                        <div className="h-56 w-full min-h-[14rem]">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={comparison.chartMoneyData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                              <YAxis tick={{ fontSize: 11 }} />
                              <Tooltip formatter={(v: number | string) => formatNumber(Number(v), 2, false)} />
                              <Legend wrapperStyle={{ fontSize: 12 }} />
                              <Bar dataKey="onceki" name={tm('reportChartPrevPeriod')} fill="#94a3b8" radius={[4, 4, 0, 0]} />
                              <Bar dataKey="guncel" name={tm('reportChartCurrentPeriod')} fill="#10b981" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="bg-white rounded-lg border overflow-hidden">
                    <div className="p-4 border-b flex items-center justify-between gap-2">
                      <h3 className="text-lg font-semibold text-gray-800">{tm('reportProductCompareTitle')}</h3>
                      <span className="text-xs text-gray-500">{tm('reportProductCompareSubtitle')}</span>
                    </div>
                    {(() => {
                      const rows = comparison.productRows.map((r) => ({
                        name: r.name,
                        prevQty: r.prevQty,
                        currQty: r.currQty,
                        qtyPct: r.qtyPct,
                        prevRev: r.prevRev,
                        currRev: r.currRev,
                        revPct: r.revPct,
                      }));
                      return (
                        <div className="p-2">
                          <ReportColumnTable
                            data={rows}
                            height={420}
                            storageNamespace="period-comparison-products"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              {
                                key: 'name',
                                header: tm('reportColProduct'),
                                size: 180,
                                cell: (row) => (
                                  <span className="font-medium text-gray-900 truncate" title={row.name}>
                                    {row.name}
                                  </span>
                                ),
                              },
                              {
                                key: 'prevQty',
                                header: tm('reportColPrevQty'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                cell: (row) => formatNumber(row.prevQty, 2, false),
                              },
                              {
                                key: 'currQty',
                                header: tm('reportColCurrQty'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                cell: (row) => formatNumber(row.currQty, 2, false),
                              },
                              {
                                key: 'qtyPct',
                                header: tm('reportColQtyDelta'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (row) => (
                                  <span className={`font-medium ${trendClass(row.qtyPct)}`}>
                                    {trendArrow(row.qtyPct)} {Math.abs(row.qtyPct)}%
                                  </span>
                                ),
                              },
                              {
                                key: 'prevRev',
                                header: tm('reportColPrevRev'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (row) => formatNumber(row.prevRev, 2, false),
                              },
                              {
                                key: 'currRev',
                                header: tm('reportColCurrRev'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (row) => formatNumber(row.currRev, 2, false),
                              },
                              {
                                key: 'revPct',
                                header: tm('reportColRevDelta'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (row) => (
                                  <span className={`font-medium ${trendClass(row.revPct)}`}>
                                    {trendArrow(row.revPct)} {Math.abs(row.revPct)}%
                                  </span>
                                ),
                              },
                            ]}
                          />
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'materials' && <MaterialMovementReport />}

            {selectedTab === 'purchase-promotion-report' && (
              <div className="space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-4 shadow-sm">
                  <ReportDateRangePresets
                    value={purchasePromoDateRange}
                    onChange={setPurchasePromoDateRange}
                    tm={tm}
                  />
                  <Button type="primary" loading={loadingPurchasePromoReport} onClick={() => void reloadPurchasePromoReport()}>
                    {tm('refresh')}
                  </Button>
                  <p className="text-xs text-slate-500 flex-1 min-w-[200px]">{tm('purchasePromotionReportHint')}</p>
                </div>

                <ReportKpiStrip
                  columns={4}
                  items={[
                    {
                      key: 'lines',
                      label: tm('purchasePromotionReport'),
                      value: purchasePromoSummary.lineCount,
                    },
                    {
                      key: 'invoices',
                      label: tm('purchasePromotionInvoiceCount'),
                      value: purchasePromoSummary.invoiceCount,
                    },
                    {
                      key: 'qty',
                      label: tm('quantity'),
                      value: formatNumber(purchasePromoSummary.totalQuantity, 2, false),
                    },
                    {
                      key: 'cost',
                      label: tm('purchasePromotionAllocatedCost'),
                      value: `${formatNumber(purchasePromoSummary.totalAllocatedCost, 2, false)} ${reportCurrency}`,
                    },
                  ]}
                />

                <Spin spinning={loadingPurchasePromoReport}>
                  {(() => {
                    const rows = purchasePromoLines.map((r) => ({
                      invoiceDate: r.invoiceDate,
                      invoiceNo: r.invoiceNo,
                      supplierName: r.supplierName,
                      productCode: r.productCode,
                      productName: r.productName,
                      quantity: r.quantity,
                      unit: r.unit ?? '',
                      allocatedUnitCost: r.allocatedUnitCost,
                      allocatedTotalCost: r.allocatedTotalCost,
                      invoicePaidTotal: r.invoicePaidTotal,
                    }));
                    return (
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                        <ReportColumnTable
                          data={rows}
                          height={520}
                          storageNamespace="purchase-promotion-report"
                          footerLabel={tm('reportsTotalsRow')}
                          columns={[
                            { key: 'invoiceDate', header: tm('date'), type: 'date', size: 140 },
                            { key: 'invoiceNo', header: tm('invoiceNo'), size: 120 },
                            { key: 'supplierName', header: tm('supplier'), size: 160 },
                            {
                              key: 'productCode',
                              header: tm('productGridColCode'),
                              size: 120,
                              cell: (row) => <span className="font-mono text-xs">{row.productCode}</span>,
                            },
                            { key: 'productName', header: tm('productName'), size: 160 },
                            {
                              key: 'quantity',
                              header: tm('quantity'),
                              type: 'number',
                              align: 'right',
                              size: 100,
                              footerSum: true,
                              cell: (row) => `${formatNumber(row.quantity, 2, false)} ${row.unit}`,
                            },
                            {
                              key: 'allocatedUnitCost',
                              header: tm('unitCost'),
                              type: 'number',
                              align: 'right',
                              size: 120,
                              cell: (row) => `${formatNumber(row.allocatedUnitCost, 2, false)} ${reportCurrency}`,
                            },
                            {
                              key: 'allocatedTotalCost',
                              header: tm('purchasePromotionAllocatedCost'),
                              type: 'number',
                              align: 'right',
                              size: 140,
                              footerSum: true,
                              footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                              cell: (row) => `${formatNumber(row.allocatedTotalCost, 2, false)} ${reportCurrency}`,
                            },
                            {
                              key: 'invoicePaidTotal',
                              header: tm('purchasePromotionInvoicePaid'),
                              type: 'number',
                              align: 'right',
                              size: 140,
                              footerSum: true,
                              footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                              cell: (row) => `${formatNumber(row.invoicePaidTotal, 2, false)} ${reportCurrency}`,
                            },
                          ]}
                        />
                      </div>
                    );
                  })()}
                </Spin>
              </div>
            )}

            {selectedTab === 'expiring-products' && (() => {
              const getDaysUntilExpiry = (expiryDate: string) => {
                const today = new Date();
                const expiry = new Date(expiryDate);
                const diffTime = expiry.getTime() - today.getTime();
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                return diffDays;
              };

              const getExpiryStatus = (expiryDate: string) => {
                const days = getDaysUntilExpiry(expiryDate);
                if (days < 0) return { status: 'expired', color: 'red', label: tm('reportsExpiringStatusExpired') };
                if (days <= 7) return { status: 'critical', color: 'red', label: tm('reportsExpiringStatusCritical') };
                if (days <= 30) return { status: 'warning', color: 'orange', label: tm('reportsExpiringStatusSoon') };
                return { status: 'normal', color: 'yellow', label: tm('reportsExpiringStatusNormal') };
              };

              const expiredCount = expiringProducts.filter(p => p.expiry_date && getDaysUntilExpiry(p.expiry_date) < 0).length;
              const criticalCount = expiringProducts.filter(p => {
                if (!p.expiry_date) return false;
                const days = getDaysUntilExpiry(p.expiry_date);
                return days >= 0 && days <= 7;
              }).length;
              const warningCount = expiringProducts.filter(p => {
                if (!p.expiry_date) return false;
                const days = getDaysUntilExpiry(p.expiry_date);
                return days > 7 && days <= 30;
              }).length;

              const totalValue = expiringProducts.reduce((sum, p) => {
                return sum + ((p.unit_cost || 0) * (p.available_quantity || 0));
              }, 0);

              return (
                <div className="space-y-4">
                  {/* Filter & Stats */}
                  <div className="bg-white rounded-lg border p-4">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg flex items-center gap-2">
                        <AlertTriangle className="w-5 h-5 text-orange-600" />
                        {tm('reportsExpiringTitle')}
                      </h3>
                      <div className="flex items-center gap-3">
                        <label className="text-sm text-gray-600">{tm('reportsExpiringDayColon')}</label>
                        <select
                          value={expiringDays}
                          onChange={(e) => setExpiringDays(Number(e.target.value))}
                          className="px-3 py-2 border rounded-lg focus:outline-none focus:border-blue-500 text-sm"
                        >
                          <option value={7}>{tm('reportsExpiringDaysOption').replace('{n}', '7')}</option>
                          <option value={15}>{tm('reportsExpiringDaysOption').replace('{n}', '15')}</option>
                          <option value={30}>{tm('reportsExpiringDaysOption').replace('{n}', '30')}</option>
                          <option value={60}>{tm('reportsExpiringDaysOption').replace('{n}', '60')}</option>
                          <option value={90}>{tm('reportsExpiringDaysOption').replace('{n}', '90')}</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-4">
                      <div className="bg-red-50 rounded-lg border-2 border-red-200 p-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm text-gray-600">{tm('reportsExpiringExpired')}</p>
                            <p className="text-3xl text-red-600 mt-1 font-bold">{expiredCount}</p>
                          </div>
                          <AlertCircle className="w-12 h-12 text-red-600 opacity-20" />
                        </div>
                      </div>
                      <div className="bg-orange-50 rounded-lg border-2 border-orange-200 p-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm text-gray-600">{tm('reportsExpiringCritical7')}</p>
                            <p className="text-3xl text-orange-600 mt-1 font-bold">{criticalCount}</p>
                          </div>
                          <AlertTriangle className="w-12 h-12 text-orange-600 opacity-20" />
                        </div>
                      </div>
                      <div className="bg-yellow-50 rounded-lg border-2 border-yellow-200 p-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm text-gray-600">{tm('reportsExpiringSoon30')}</p>
                            <p className="text-3xl text-yellow-600 mt-1 font-bold">{warningCount}</p>
                          </div>
                          <Clock className="w-12 h-12 text-yellow-600 opacity-20" />
                        </div>
                      </div>
                      <div className="bg-blue-50 rounded-lg border-2 border-blue-200 p-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-sm text-gray-600">{tm('reportsExpiringTotalValue')}</p>
                            <p className="text-xl text-blue-600 mt-1 font-bold">{formatNumber(totalValue, 2, false)} {reportCurrency}</p>
                          </div>
                          <Banknote className="w-12 h-12 text-blue-600 opacity-20" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Products Table */}
                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b flex items-center justify-between">
                      <h4 className="text-md font-semibold">{tm('reportsExpiringProductList')}</h4>
                      {loadingExpiring && (
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                          {tm('reportsExpiringLoading')}
                        </div>
                      )}
                    </div>
                    {loadingExpiring ? (
                      <div className="p-8 text-center">
                        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
                        <p className="text-gray-600">{tm('reportsExpiringLoading')}</p>
                      </div>
                    ) : expiringProducts.length === 0 ? (
                      <div className="p-8 text-center">
                        <Package className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                        <p className="text-gray-600">{tm('reportsExpiringEmpty').replace('{n}', String(expiringDays))}</p>
                      </div>
                    ) : (
                      <div className="p-2">
                        {(() => {
                          const rows = expiringProducts
                            .filter((p) => p.expiry_date)
                            .sort((a, b) => {
                              if (!a.expiry_date) return 1;
                              if (!b.expiry_date) return -1;
                              return new Date(a.expiry_date).getTime() - new Date(b.expiry_date).getTime();
                            })
                            .map((product) => {
                              const days = getDaysUntilExpiry(product.expiry_date!);
                              const statusInfo = getExpiryStatus(product.expiry_date!);
                              const productValue = (product.unit_cost || 0) * (product.available_quantity || 0);
                              return {
                                id: product.id,
                                product_code: product.product_code || '-',
                                product_name: product.product_name || '-',
                                special_code: product.special_code || product.special_code_1 || '',
                                special_code_1: product.special_code_1 || product.special_code || '',
                                special_code_2: product.special_code_2 || '',
                                special_code_3: product.special_code_3 || '',
                                special_code_4: product.special_code_4 || '',
                                special_code_5: product.special_code_5 || '',
                                special_code_6: product.special_code_6 || '',
                                brand: product.brand || '',
                                group: product.group || '',
                                category: product.category || '',
                                lot_no: product.lot_no || '',
                                serial_no: product.serial_no || '',
                                warehouse: product.warehouse_name || '-',
                                available_quantity: product.available_quantity || 0,
                                expiry_date: product.expiry_date!,
                                remainingDays: days,
                                unit_cost: product.unit_cost || 0,
                                productValue,
                                status: statusInfo.label,
                                statusColor: statusInfo.color,
                              };
                            });
                          const noExpiryCount = expiringProducts.filter((p) => !p.expiry_date).length;
                          return (
                            <>
                              <ReportColumnTable
                                data={rows}
                                height={520}
                                storageNamespace="expiring-products"
                                footerLabel={tm('reportsFooterTotalUpper')}
                                columnVisibility={expiringColumnVisibility}
                                onColumnVisibilityChange={setExpiringColumnVisibility}
                                columns={[
                                  { key: 'product_code', header: tm('reportsExpiringThProductCode'), size: 140 },
                                  { key: 'product_name', header: tm('reportsThProductName'), size: 180 },
                                  { key: 'special_code_1', header: specialCodeColumnHeader(tm, 1), size: 100 },
                                  { key: 'brand', header: tm('brand') || 'Marka', size: 110 },
                                  { key: 'group', header: productCardGroupHeader(tm), size: 110 },
                                  { key: 'category', header: tm('category') || 'Kategori', size: 120 },
                                  { key: 'special_code_2', header: specialCodeColumnHeader(tm, 2), size: 100 },
                                  { key: 'special_code_3', header: specialCodeColumnHeader(tm, 3), size: 100 },
                                  { key: 'special_code_4', header: specialCodeColumnHeader(tm, 4), size: 100 },
                                  { key: 'special_code_5', header: specialCodeColumnHeader(tm, 5), size: 100 },
                                  { key: 'special_code_6', header: specialCodeColumnHeader(tm, 6), size: 100 },
                                  {
                                    key: 'lot_no',
                                    header: tm('reportsExpiringThLotSerial'),
                                    size: 140,
                                    cell: (row) => (
                                      <span>
                                        {row.lot_no ? (
                                          <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs">
                                            {tm('reportsExpiringLotPrefix')} {row.lot_no}
                                          </span>
                                        ) : null}
                                        {row.serial_no ? (
                                          <span className="px-2 py-1 bg-purple-100 text-purple-700 rounded text-xs ml-1">
                                            {tm('reportsExpiringSerialPrefix')} {row.serial_no}
                                          </span>
                                        ) : null}
                                      </span>
                                    ),
                                  },
                                  { key: 'warehouse', header: tm('warehouse'), size: 120 },
                                  {
                                    key: 'available_quantity',
                                    header: tm('reportsThQty'),
                                    type: 'number',
                                    align: 'right',
                                    size: 100,
                                    footerSum: true,
                                    cell: (row) => (
                                      <span className="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm font-semibold">
                                        {row.available_quantity}
                                      </span>
                                    ),
                                  },
                                  {
                                    key: 'expiry_date',
                                    header: tm('reportsExpiringThExpiryDate'),
                                    type: 'date',
                                    size: 140,
                                    cell: (row) => (
                                      <span className="inline-flex items-center gap-2 text-sm">
                                        <Calendar className="w-4 h-4 text-gray-400" />
                                        {formatShortDate(row.expiry_date)}
                                      </span>
                                    ),
                                  },
                                  {
                                    key: 'remainingDays',
                                    header: tm('reportsExpiringThRemainingDays'),
                                    type: 'number',
                                    align: 'right',
                                    size: 120,
                                    cell: (row) => {
                                      const days = row.remainingDays;
                                      return (
                                        <span
                                          className={`px-2 py-1 rounded text-sm font-semibold ${
                                            days < 0
                                              ? 'bg-red-100 text-red-700'
                                              : days <= 7
                                                ? 'bg-orange-100 text-orange-700'
                                                : days <= 30
                                                  ? 'bg-yellow-100 text-yellow-700'
                                                  : 'bg-green-100 text-green-700'
                                          }`}
                                        >
                                          {days < 0
                                            ? tm('reportsExpiringDaysOverdue').replace('{n}', String(Math.abs(days)))
                                            : tm('reportsDaysWithN').replace('{n}', String(days))}
                                        </span>
                                      );
                                    },
                                  },
                                  {
                                    key: 'unit_cost',
                                    header: tm('reportsColUnitCost'),
                                    type: 'number',
                                    align: 'right',
                                    size: 120,
                                    cell: (row) => `${formatNumber(row.unit_cost, 2, false)} ${reportCurrency}`,
                                  },
                                  {
                                    key: 'productValue',
                                    header: tm('reportsExpiringTotalValue'),
                                    type: 'number',
                                    align: 'right',
                                    size: 140,
                                    footerSum: true,
                                    footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                    cell: (row) => (
                                      <span className="font-semibold">
                                        {formatNumber(row.productValue, 2, false)} {reportCurrency}
                                      </span>
                                    ),
                                  },
                                  {
                                    key: 'status',
                                    header: tm('rptTargetColStatus'),
                                    align: 'center',
                                    size: 120,
                                    cell: (row) => (
                                      <span
                                        className={`px-2 py-1 rounded text-xs font-semibold ${
                                          row.statusColor === 'red'
                                            ? 'bg-red-100 text-red-700'
                                            : row.statusColor === 'orange'
                                              ? 'bg-orange-100 text-orange-700'
                                              : 'bg-yellow-100 text-yellow-700'
                                        }`}
                                      >
                                        {row.status}
                                      </span>
                                    ),
                                  },
                                ]}
                              />
                              {noExpiryCount > 0 && (
                                <p className="text-center text-sm text-gray-500 py-2">
                                  {tm('reportsExpiringNoExpiryNote').replace('{n}', String(noExpiryCount))}
                                </p>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'monthly-days-summary' && (
              <PeriodSummaryReport mode="monthly-days" currency={amountCurrency} />
            )}

            {selectedTab === 'yearly-months-summary' && (
              <PeriodSummaryReport mode="yearly-months" currency={amountCurrency} />
            )}

            {selectedTab === 'profit-loss' && <ProfitLossReport />}

            {selectedTab === 'debt-aging' && <CariAgingReport />}
            {selectedTab === 'cari-debtors' && <CariDebtorsReport />}
            {selectedTab === 'cari-creditors' && <CariCreditorsReport />}
            {selectedTab === 'party-customer-sales' && <PartyPeriodSalesCustomerReport />}
            {selectedTab === 'party-supplier-purchases' && <PartyPeriodSalesSupplierReport />}
            {selectedTab === 'product-sales-by-period' && <ProductSalesByPeriodReport />}
            {selectedTab === 'cash-flow' && <CashBankMovementReport />}
            {selectedTab === 'purchase-summary' && <PurchaseSummaryReport />}
            {selectedTab === 'supplier-purchase-returns' && <SupplierPurchaseReturnsReport />}
            {selectedTab === 'collection-due' && <CollectionDueReport />}
            {selectedTab === 'sales-returns' && <SalesReturnsReport />}
            {selectedTab === 'product-gross-profit' && <ProductGrossProfitReport />}
            {selectedTab === 'cari-extract' && <CariExtractReport />}
            {selectedTab === 'critical-stock' && <CriticalStockReport />}
            {selectedTab === 'warehouse-stock' && <WarehouseStockReport />}

            {selectedTab === 'cash-ledger' && <CashLedgerReport />}
            {selectedTab === 'contact-account-legacy' && <ContactAccountLegacyReport />}
            {selectedTab === 'invoice-items-detail' && <InvoiceItemsDetailReport />}

            {selectedTab === 'sales-trend' && (
              <SalesTrendReport sales={effectiveCatalogSales} />
            )}

            {selectedTab === 'sales-target' && (
              <SalesTargetReport sales={effectiveCatalogSales} />
            )}

            {selectedTab === 'stock-aging' && (() => {
              const ag = getStockAgingReport();
              const bucketStyle = (k: string) =>
                k === 'critical'
                  ? 'bg-red-100 text-red-800'
                  : k === 'slow'
                    ? 'bg-orange-100 text-orange-800'
                    : k === 'normal'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-green-100 text-green-800';
              return (
                <div className="space-y-4">
                  {stockReportLoading && (
                    <div className="flex items-center gap-2 text-sm text-gray-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                      <Spin size="small" />
                      {tm('reportsStockListUpdating')}
                    </div>
                  )}
                  <p className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">{ag.summary.hint}</p>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <div className="bg-white rounded-lg border border-green-200 p-3">
                      <p className="text-xs text-gray-600">{tm('reportsStockAgeCard03')}</p>
                      <p className="text-2xl font-bold text-green-700">{ag.summary.fresh}</p>
                      <p className="text-[10px] text-gray-500">{tm('reportsStockAgeSkuLabel')}</p>
                    </div>
                    <div className="bg-white rounded-lg border border-amber-200 p-3">
                      <p className="text-xs text-gray-600">{tm('reportsStockAgeCard3190')}</p>
                      <p className="text-2xl font-bold text-amber-700">{ag.summary.normal}</p>
                    </div>
                    <div className="bg-white rounded-lg border border-orange-200 p-3">
                      <p className="text-xs text-gray-600">{tm('reportsStockAgeCard91180')}</p>
                      <p className="text-2xl font-bold text-orange-700">{ag.summary.slow}</p>
                    </div>
                    <div className="bg-white rounded-lg border border-red-200 p-3">
                      <p className="text-xs text-gray-600">{tm('reportsStockAgeCard180Plus')}</p>
                      <p className="text-2xl font-bold text-red-700">{ag.summary.critical}</p>
                    </div>
                    <div className="bg-white rounded-lg border border-blue-200 p-3 md:col-span-1 col-span-2">
                      <p className="text-xs text-gray-600">{tm('reportsStockAgeSkuValue')}</p>
                      <p className="text-lg font-bold text-blue-700">{ag.summary.totalSkus}</p>
                      <p className="text-sm font-semibold text-slate-700">{formatNumber(ag.summary.totalValue, 2, false)} {reportCurrency}</p>
                    </div>
                  </div>
                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b flex items-center gap-2">
                      <Clock className="w-5 h-5 text-red-600" />
                      <h3 className="text-lg font-semibold">{tm('reportsStockAgeDetailTitle')}</h3>
                    </div>
                    {(() => {
                      const rows = ag.rows.map((r) => ({
                        name: r.name,
                        category: r.category,
                        stock: r.stock,
                        daysSinceMovement: r.daysSinceMovement,
                        value: r.value,
                        bucket: r.bucket,
                        bucketKey: r.bucketKey,
                      }));
                      return (
                        <div className="p-2">
                          <ReportColumnTable
                            data={rows}
                            height={520}
                            storageNamespace="stock-aging"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              { key: 'name', header: tm('reportColProduct'), size: 180 },
                              { key: 'category', header: tm('reportsColCategory'), size: 140 },
                              {
                                key: 'stock',
                                header: tm('reportsColStock'),
                                type: 'number',
                                align: 'right',
                                size: 110,
                                footerSum: true,
                              },
                              {
                                key: 'daysSinceMovement',
                                header: tm('reportsStockAgeThLastMove'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (r) => tm('reportsDaysWithN').replace('{n}', String(r.daysSinceMovement)),
                              },
                              {
                                key: 'value',
                                header: tm('reportsColStockValue'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (r) => `${formatNumber(r.value, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'bucket',
                                header: tm('reportsStockAgeThBucket'),
                                align: 'center',
                                size: 140,
                                cell: (r) => (
                                  <span className={`px-2 py-1 rounded text-xs font-medium ${bucketStyle(r.bucketKey)}`}>
                                    {r.bucket}
                                  </span>
                                ),
                              },
                            ]}
                          />
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'stock-turnover' && (() => {
              const to = getStockTurnoverReport();
              return (
                <div className="space-y-4">
                  {stockReportLoading && (
                    <div className="flex items-center gap-2 text-sm text-gray-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                      <Spin size="small" />
                      {tm('reportsStockListUpdating')}
                    </div>
                  )}
                  <p className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">{to.hint}</p>
                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b flex items-center gap-2">
                      <TrendingUp className="w-5 h-5 text-blue-600" />
                      <h3 className="text-lg font-semibold">{tm('reportsStockTurnTitle')}</h3>
                      <span className="text-sm text-gray-500 ml-auto">
                        {tm('reportsStockTurnPeriodApprox').replace('{n}', String(to.periodDays))}
                      </span>
                    </div>
                    {(() => {
                      const rows = to.rows.map((r) => ({
                        name: r.name,
                        category: r.category,
                        soldQty: r.soldQty,
                        revenue: r.revenue,
                        stock: r.stock,
                        ratio: r.ratio,
                        annualizedTurnover: r.annualizedTurnover,
                        daysCover: r.daysCover,
                      }));
                      return (
                        <div className="p-2">
                          <ReportColumnTable
                            data={rows}
                            height={520}
                            storageNamespace="stock-turnover"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              { key: 'name', header: tm('reportColProduct'), size: 180 },
                              { key: 'category', header: tm('reportsColCategory'), size: 140 },
                              {
                                key: 'soldQty',
                                header: tm('reportsStockTurnThSoldQty'),
                                type: 'number',
                                align: 'right',
                                size: 110,
                                footerSum: true,
                              },
                              {
                                key: 'revenue',
                                header: tm('totalRevenueLabel'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (r) => `${formatNumber(r.revenue, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'stock',
                                header: tm('invCurrentStockLbl'),
                                type: 'number',
                                align: 'right',
                                size: 110,
                                footerSum: true,
                              },
                              {
                                key: 'ratio',
                                header: tm('reportsStockTurnThSalesStockRatio'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (r) => (r.ratio == null ? '—' : formatNumber(r.ratio, 2, false)),
                              },
                              {
                                key: 'annualizedTurnover',
                                header: tm('reportsStockTurnThAnnualTurn'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (r) =>
                                  r.annualizedTurnover == null ? '—' : formatNumber(r.annualizedTurnover, 2, false),
                              },
                              {
                                key: 'daysCover',
                                header: tm('reportsStockTurnThStockDays'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (r) =>
                                  r.daysCover == null
                                    ? '—'
                                    : tm('reportsDaysWithN').replace('{n}', formatNumber(r.daysCover, 1, false)),
                              },
                            ]}
                          />
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'stock-abc' && (() => {
              const abc = getStockAbcReport();
              const pieColors = ['#16a34a', '#ca8a04', '#64748b'];
              return (
                <div className="space-y-4">
                  {stockReportLoading && (
                    <div className="flex items-center gap-2 text-sm text-gray-600 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                      <Spin size="small" />
                      {tm('reportsStockListUpdating')}
                    </div>
                  )}
                  <p className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">{abc.hint}</p>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white rounded-lg border p-4">
                      <h3 className="text-lg mb-2 flex items-center gap-2">
                        <PieChartIcon className="w-5 h-5 text-amber-600" />
                        {tm('reportsAbcChartTitle')}
                      </h3>
                      {abc.chartData.length === 0 ? (
                        <p className="text-sm text-gray-500 py-8 text-center">{tm('reportsAbcNoChartData')}</p>
                      ) : (
                        <div className="h-[300px] w-full min-w-0">
                          <ResponsiveContainer width="100%" height="100%">
                            <RePieChart>
                              <Pie
                                data={abc.chartData}
                                cx="50%"
                                cy="50%"
                                innerRadius={56}
                                outerRadius={96}
                                paddingAngle={2}
                                dataKey="value"
                                nameKey="name"
                                label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                              >
                                {abc.chartData.map((entry, index) => (
                                  <Cell key={entry.name} fill={entry.fill || pieColors[index % pieColors.length]} />
                                ))}
                              </Pie>
                              <Tooltip formatter={(value: number) => formatNumber(value, 2, false) + ' ' + reportCurrency} />
                              <Legend />
                            </RePieChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>
                    <div className="bg-white rounded-lg border p-4">
                      <h3 className="text-lg mb-4 flex items-center gap-2">
                        <Award className="w-5 h-5 text-yellow-600" />
                        {tm('reportsAbcSummaryTitle')}
                      </h3>
                      <div className="space-y-3 text-sm">
                        <div className="flex justify-between border-b pb-2">
                          <span className="text-gray-600">{tm('reportsAbcTotalMetric')}</span>
                          <span className="font-semibold">{formatNumber(abc.totalMetric, 2, false)} {reportCurrency}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-green-700 font-medium">{tm('reportsAbcClassGroupA')}</span>
                          <span>{formatNumber(abc.valueByClass.A, 2, false)} {reportCurrency}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-amber-700 font-medium">{tm('reportsAbcClassGroupB')}</span>
                          <span>{formatNumber(abc.valueByClass.B, 2, false)} {reportCurrency}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 font-medium">{tm('reportsAbcClassGroupC')}</span>
                          <span>{formatNumber(abc.valueByClass.C, 2, false)} {reportCurrency}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="bg-white rounded-lg border">
                    <div className="p-4 border-b flex items-center gap-2">
                      <ApartmentOutlined className="text-lg text-orange-500" />
                      <h3 className="text-lg font-semibold">{tm('reportsAbcTableTitle')}</h3>
                    </div>
                    {(() => {
                      const rows = abc.rows.map((r) => ({
                        abc: r.abc,
                        name: r.name,
                        category: r.category,
                        revenue: r.revenue,
                        stock: r.stock,
                        stockValue: r.stockValue,
                        metric: r.metric,
                        cumPct: r.cumPct,
                      }));
                      return (
                        <div className="p-2">
                          <ReportColumnTable
                            data={rows}
                            height={400}
                            storageNamespace="stock-abc"
                            footerLabel={tm('reportsTotalsRow')}
                            columns={[
                              {
                                key: 'abc',
                                header: tm('reportsAbcThClass'),
                                size: 80,
                                cell: (r) => (
                                  <span
                                    className={`px-2 py-1 rounded text-xs font-bold ${
                                      r.abc === 'A'
                                        ? 'bg-green-100 text-green-800'
                                        : r.abc === 'B'
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-slate-100 text-slate-700'
                                    }`}
                                  >
                                    {r.abc}
                                  </span>
                                ),
                              },
                              { key: 'name', header: tm('reportColProduct'), size: 180 },
                              { key: 'category', header: tm('reportsColCategory'), size: 140 },
                              {
                                key: 'revenue',
                                header: tm('reportsAbcThRevenuePeriod'),
                                type: 'number',
                                align: 'right',
                                size: 140,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (r) => `${formatNumber(r.revenue, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'stock',
                                header: tm('reportsColStock'),
                                type: 'number',
                                align: 'right',
                                size: 100,
                                footerSum: true,
                              },
                              {
                                key: 'stockValue',
                                header: tm('reportsColStockValue'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (r) => `${formatNumber(r.stockValue, 2, false)} ${reportCurrency}`,
                              },
                              {
                                key: 'metric',
                                header: tm('reportsAbcThMetric'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                footerSum: true,
                                footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                cell: (r) => (
                                  <span className="font-medium">
                                    {formatNumber(r.metric, 2, false)} {reportCurrency}
                                  </span>
                                ),
                              },
                              {
                                key: 'cumPct',
                                header: tm('reportsAbcThCumPct'),
                                type: 'number',
                                align: 'right',
                                size: 120,
                                cell: (r) => `${formatNumber(r.cumPct, 1, false)}%`,
                              },
                            ]}
                          />
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}

            {(isBeautyServiceReportTab ||
              (businessType === 'beauty' &&
                (isBeautyCancelledReportTab || isBeautyAppointmentProductReportTab || isAnyBeautySurveyReportTab))) && (
              <div className="space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-4 shadow-sm">
                  <ReportDateRangePresets
                    value={beautyServiceDateRange}
                    onChange={setBeautyServiceDateRange}
                    tm={tm}
                  />
                  {businessType === 'beauty' && (isBeautyServiceReportTab || isBeautyCancelledReportTab) && (
                    <div className="flex flex-col gap-1 min-w-[220px]">
                      <span className="text-xs font-semibold text-slate-500">{tm('beautyMainCategoryFilterLabel')}</span>
                      <Select
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder={tm('beautyMainCategoryFilterPlaceholder')}
                        value={beautyMainCategoryFilter || undefined}
                        onChange={(v) => setBeautyMainCategoryFilter(v != null && String(v).length > 0 ? String(v) : '')}
                        className="min-w-[220px]"
                        options={beautyMainCategoryOptions}
                      />
                    </div>
                  )}
                  {(isBeautyServiceReportTab || isBeautyCancelledReportTab) && businessType === 'beauty' && beautyMainCategoryFilter && beautySubCategoryOptions.length > 0 && (
                    <div className="flex flex-col gap-1 min-w-[220px]">
                      <span className="text-xs font-semibold text-slate-500">{tm('beautySubCategoryFilterLabel')}</span>
                      <Select
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder={tm('beautySubCategoryFilterPlaceholder')}
                        value={beautySubCategoryFilter || undefined}
                        onChange={(v) => setBeautySubCategoryFilter(v != null && String(v).length > 0 ? String(v) : '')}
                        className="min-w-[220px]"
                        options={beautySubCategoryOptions}
                      />
                    </div>
                  )}
                  {businessType === 'beauty' && isBeautyAppointmentProductReportTab && (
                    <>
                      <div className="flex flex-col gap-1 min-w-[200px] flex-1 sm:max-w-[260px]">
                        <span className="text-xs font-semibold text-slate-500">
                          {tm('beautyAppointmentProductSearchLabel')}
                        </span>
                        <Input
                          allowClear
                          prefix={<SearchOutlined className="text-slate-400" />}
                          placeholder={
                            beautyProductSearchMode === 'code'
                              ? tm('beautyAppointmentProductSearchPlaceholderCode')
                              : beautyProductSearchMode === 'name'
                                ? tm('beautyAppointmentProductSearchPlaceholderName')
                                : tm('beautyAppointmentProductSearchPlaceholder')
                          }
                          value={beautyProductSearchQuery}
                          onChange={(e) => setBeautyProductSearchQuery(e.target.value)}
                          className="min-w-[200px]"
                        />
                      </div>
                      <div className="flex flex-col gap-1 min-w-[160px]">
                        <span className="text-xs font-semibold text-slate-500">
                          {tm('beautyAppointmentProductSearchModeLabel')}
                        </span>
                        <Select<BeautyProductReportSearchMode>
                          value={beautyProductSearchMode}
                          onChange={(v) => setBeautyProductSearchMode(v)}
                          className="min-w-[160px]"
                          options={[
                            { value: 'all', label: tm('beautyAppointmentProductSearchModeAll') },
                            { value: 'name', label: tm('beautyAppointmentProductSearchModeName') },
                            { value: 'code', label: tm('beautyAppointmentProductSearchModeCode') },
                          ]}
                        />
                      </div>
                      <div className="flex flex-col gap-1 min-w-[180px]">
                        <span className="text-xs font-semibold text-slate-500">
                          {tm('beautyAppointmentProductViewModeLabel')}
                        </span>
                        <Select<BeautyProductReportViewMode>
                          value={beautyProductViewMode}
                          onChange={(v) => setBeautyProductViewMode(v)}
                          className="min-w-[180px]"
                          options={[
                            { value: 'detail', label: tm('beautyAppointmentProductViewDetail') },
                            { value: 'grouped', label: tm('beautyAppointmentProductViewGrouped') },
                          ]}
                        />
                      </div>
                      <div className="flex flex-col gap-1 min-w-[220px]">
                        <span className="text-xs font-semibold text-slate-500">
                          {tm('beautyAppointmentProductFilterLabel')}
                        </span>
                        <Select
                          allowClear
                          showSearch
                          optionFilterProp="label"
                          placeholder={tm('beautyAppointmentProductFilterPlaceholder')}
                          value={beautyProductFilterId || undefined}
                          onChange={(v) => setBeautyProductFilterId(v != null && String(v).length > 0 ? String(v) : '')}
                          className="min-w-[220px]"
                          options={beautyProductFilterOptions}
                        />
                      </div>
                    </>
                  )}
                  <Button
                    type="primary"
                    loading={isAnyBeautySurveyReportTab ? false : loadingBeautyServiceReport}
                    onClick={() => {
                      if (isAnyBeautySurveyReportTab) {
                        setBeautySurveyReloadKey((k) => k + 1);
                        return;
                      }
                      reloadBeautyServiceReport();
                    }}
                  >
                    {tm('refresh')}
                  </Button>
                  {!isBeautyServiceReportTab &&
                    !isBeautyCancelledReportTab &&
                    !isBeautyAppointmentProductReportTab && (
                    <p className="text-xs text-slate-500 flex-1 min-w-[200px]">
                      {isAnyBeautySurveyReportTab ? tm('bSurveyReportDateHint') : null}
                    </p>
                  )}
                </div>

                {isBeautyServiceReportTab && (
                  <Spin spinning={loadingBeautyServiceReport}>
                    {serviceBreakdownFlatRows.length === 0 ? (
                      <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500">
                        {tm('noDataFound')}
                      </div>
                    ) : (
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                        <ReportColumnTable
                          data={serviceBreakdownFlatRows}
                          height={560}
                          footerLabel={tm('grandTotal')}
                          onRowClick={
                            isErpServiceBreakdown
                              ? undefined
                              : (row) => {
                                  if (row.appointment) setBeautyCrmModalAppointment(row.appointment);
                                }
                          }
                          columns={
                            (isErpServiceBreakdown
                              ? [
                                  { key: 'serviceName', header: tm('service'), size: 180 },
                                  {
                                    key: 'date',
                                    header: tm('date'),
                                    type: 'date',
                                    size: 140,
                                    cell: (row) => formatReportDateCell(row.date),
                                  },
                                  { key: 'customerName', header: tm('customer'), size: 160 },
                                  { key: 'staffName', header: tm('cashier'), size: 140 },
                                  { key: 'receiptNumber', header: tm('reportsThOrderNo'), size: 120 },
                                  {
                                    key: 'amount',
                                    header: tm('amount'),
                                    type: 'number',
                                    align: 'right',
                                    size: 130,
                                    footerSum: true,
                                    footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                    cell: (row) => formatLedgerAmount(row.amount, reportCurrency),
                                  },
                                ]
                              : [
                                  { key: 'categoryName', header: tm('categoryLabel'), size: 120 },
                                  { key: 'subCategoryName', header: tm('beautySubCategoryFilterLabel'), size: 120 },
                                  {
                                    key: 'date',
                                    header: tm('date'),
                                    type: 'date',
                                    size: 150,
                                    cell: (row) => formatReportDateCell(row.date, row.time || undefined),
                                  },
                                  { key: 'customerName', header: tm('customer'), size: 160 },
                                  { key: 'staffName', header: tm('bStaffView'), size: 140 },
                                  { key: 'deviceName', header: tm('bDeviceView'), size: 120 },
                                  { key: 'receiptNumber', header: tm('receiptFicheNo'), size: 140 },
                                  // 19.10.2026 — Depozito/rezervasyon tutarı kolonu
                                  {
                                    key: 'depositAmount',
                                    header: tm('dailyDepositCollected') || 'Depozito',
                                    type: 'number',
                                    align: 'right',
                                    size: 120,
                                    footerSum: true,
                                    footerFormat: (n) => n > 0 ? formatLedgerAmount(n, reportCurrency) : '—',
                                    cell: (row) => row.depositAmount > 0
                                      ? <span className="text-cyan-700 font-semibold">{formatLedgerAmount(row.depositAmount, reportCurrency)}</span>
                                      : <span className="text-slate-300">—</span>,
                                  },
                                  {
                                    key: 'amount',
                                    header: tm('amount'),
                                    type: 'number',
                                    align: 'right',
                                    size: 130,
                                    footerSum: true,
                                    footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                    cell: (row) => formatLedgerAmount(row.amount, reportCurrency),
                                  },
                                  {
                                    key: 'lineTotal',
                                    header: tm('bTotalAmountCol') || 'Toplam',
                                    type: 'number',
                                    align: 'right',
                                    size: 140,
                                    footerSum: true,
                                    footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                    cell: (row) => (
                                      <span className="font-semibold">{formatLedgerAmount(row.lineTotal, reportCurrency)}</span>
                                    ),
                                  },
                                ]) as ReportColumnTableCol<ServiceBreakdownFlatRow>[]
                          }
                        />
                      </div>
                    )}
                  </Spin>
                )}

                {isBeautyAppointmentProductReportTab && (
                  <Spin spinning={loadingBeautyServiceReport}>
                    {beautyAppointmentProductRows.length === 0 ? (
                      <div className="space-y-3">
                        {(beautyProductFilterId || beautyProductSearchQuery.trim()) &&
                          beautyAppointmentProductRowsRaw.length > 0 && (
                          <div className="bg-amber-50 rounded-xl border border-amber-200 p-3 text-sm text-amber-900">
                            {tm('beautyAppointmentProductFilterNoMatch')}
                          </div>
                        )}
                        {!beautyProductFilterId && beautyAppointmentProductRowsRaw.length === 0 && beautyAppointmentProductSourceInfo.paidSales > 0 && (
                          <div className="bg-amber-50 rounded-xl border border-amber-200 p-4 text-sm text-amber-900 space-y-1">
                            <p className="font-semibold">{tm('beautyAppointmentProductDataQualityHint')}</p>
                            <p>
                              {tm('beautyAppointmentProductStatPaidSales')}: {formatNumber(beautyAppointmentProductSourceInfo.paidSales, 0, false)} ·{' '}
                              {tm('beautyAppointmentProductStatNoProductLine')}: {formatNumber(beautyAppointmentProductSourceInfo.noProductLine, 0, false)}
                            </p>
                          </div>
                        )}
                        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500">
                          {tm('noDataFound')}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <ReportKpiStrip
                          columns={4}
                          items={[
                            {
                              key: 'tx',
                              label: tm('transactionCount'),
                              value: formatNumber(beautyAppointmentProductSummary.transactionCount, 0, false),
                            },
                            {
                              key: 'lines',
                              label: tm('beautyAppointmentProductLineCount'),
                              value: formatNumber(beautyAppointmentProductSummary.lineCount, 0, false),
                            },
                            {
                              key: 'qty',
                              label: tm('quantity'),
                              value: formatNumber(beautyAppointmentProductSummary.totalQty, 2, false),
                            },
                            {
                              key: 'rev',
                              label: tm('totalRevenueLabel'),
                              value: `${formatNumber(beautyAppointmentProductSummary.totalRevenue, 2, false)} ${reportCurrency}`,
                            },
                          ]}
                        />
                        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                          <ReportColumnTable
                            data={beautyAppointmentProductRows}
                            height={560}
                            footerLabel={tm('grandTotal')}
                            storageNamespace="beauty-appointment-product-sales"
                            groupByColumnId={beautyProductViewMode === 'grouped' ? 'productName' : null}
                            onRowClick={(row) => {
                              if (row.crmAppointment) setBeautyCrmModalAppointment(row.crmAppointment);
                            }}
                            columns={
                              [
                                {
                                  key: 'appointmentDate',
                                  header: tm('date'),
                                  type: 'date',
                                  size: 150,
                                  cell: (row) => {
                                    // Randevu saati veya yerel created_at yedeği → gg.aa.yyyy - HH:mm
                                    const hm = String(row.appointmentTime || '').trim();
                                    if (hm) {
                                      return formatReportDateCell(row.appointmentDate, hm);
                                    }
                                    // Saat yoksa tam ISO → formatDateTimeShort (yerel, iptal ödeme raporu ile aynı)
                                    return row.createdAt
                                      ? formatReportDateCell(row.createdAt)
                                      : formatReportDateCell(row.appointmentDate);
                                  },
                                },
                                { key: 'customerName', header: tm('customer'), size: 160 },
                                { key: 'productName', header: tm('product'), size: 160 },
                                { key: 'productCodeDisplay', header: tm('code'), size: 130 },
                                { key: 'categoryName', header: tm('categoryLabel'), size: 140 },
                                { key: 'subCategoryName', header: tm('beautySubCategoryFilterLabel'), size: 140 },
                                {
                                  key: 'quantity',
                                  header: tm('quantity'),
                                  type: 'number',
                                  align: 'right',
                                  size: 100,
                                  footerSum: true,
                                  footerFormat: (n) => formatNumber(n, 2, false),
                                  cell: (row) => {
                                    const text = formatNumber(row.quantity, 2, false);
                                    return row.quantity < 0
                                      ? <span className="text-rose-700 font-semibold">{text}</span>
                                      : text;
                                  },
                                },
                                {
                                  key: 'unitPrice',
                                  header: tm('price'),
                                  type: 'number',
                                  align: 'right',
                                  size: 120,
                                  cell: (row) => formatLedgerAmount(row.unitPrice, reportCurrency),
                                },
                                {
                                  key: 'total',
                                  header: tm('amount'),
                                  type: 'number',
                                  align: 'right',
                                  size: 130,
                                  footerSum: true,
                                  footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                                  cell: (row) => {
                                    const text = formatLedgerAmount(row.total, reportCurrency);
                                    return row.total < 0
                                      ? <span className="text-rose-700 font-semibold">{text}</span>
                                      : text;
                                  },
                                },
                                { key: 'staffName', header: tm('bStaffView'), size: 140 },
                                { key: 'paymentMethod', header: tm('paymentType'), size: 120 },
                              ] as ReportColumnTableCol<BeautyAppointmentProductRow>[]
                            }
                          />
                        </div>
                      </div>
                    )}
                  </Spin>
                )}

                {isBeautyCancelledReportTab && (
                  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tm('reportsZCancelAmount')}</div>
                    <div className="mt-1 text-2xl font-extrabold text-rose-700" data-testid="beauty-cancelled-sale-amount">
                      {formatLedgerAmount(beautyCancelledSaleAmount, reportCurrency)}
                    </div>
                    <p className="mt-2 text-sm text-slate-600">{tm('beautyCancelledSaleAmountHint')}</p>
                  </div>
                )}

                {isBeautyCancelledReportTab &&
                  beautyCancelledAppointmentRows.length === 0 &&
                  beautyCancelledPaymentRows.length === 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500">
                    {tm('noDataFound')}
                  </div>
                )}

                {isBeautyCancelledReportTab && beautyCancelledAppointmentRows.length > 0 && (
                  <div className="space-y-4 mt-10">
                    <h3 className="text-xl font-extrabold tracking-tight text-slate-900">{tm('beautyCancelledAppointmentsSection')}</h3>
                    <p className="text-sm text-slate-600">{tm('beautyCancelledAppointmentsHint')}</p>
                    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                      <ReportColumnTable
                        data={beautyCancelledAppointmentRows}
                        height={560}
                        footerLabel={tm('grandTotal')}
                        storageNamespace="beauty-cancelled-appointments"
                        groupByColumnId="serviceName"
                        onRowClick={(row) => setBeautyCrmModalAppointment(row.appointment)}
                        columns={
                          [
                            { key: 'serviceName', header: tm('service'), size: 180 },
                            { key: 'categoryName', header: tm('categoryLabel'), size: 140 },
                            { key: 'subCategoryName', header: tm('beautySubCategoryFilterLabel'), size: 140 },
                            {
                              key: 'date',
                              header: tm('date'),
                              type: 'date',
                              size: 150,
                              cell: (row) => formatReportDateCell(row.date, row.time || undefined),
                            },
                            { key: 'customerName', header: tm('customer'), size: 160 },
                            { key: 'staffName', header: tm('bStaffView'), size: 140 },
                            { key: 'deviceName', header: tm('bDeviceView'), size: 140 },
                            {
                              key: 'amount',
                              header: tm('amount'),
                              type: 'number',
                              align: 'right',
                              size: 110,
                              footerSum: true,
                              footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                              cell: (row) => formatLedgerAmount(row.amount, reportCurrency),
                            },
                          ] as ReportColumnTableCol<BeautyCancelledAppointmentRow>[]
                        }
                      />
                    </div>
                  </div>
                )}

                {isBeautyCancelledReportTab && beautyCancelledPaymentRows.length > 0 && (
                  <div className="space-y-4 mt-10">
                    <h3 className="text-xl font-extrabold tracking-tight text-slate-900">{tm('beautyCancelledPaymentsSection')}</h3>
                    <p className="text-sm text-slate-600">{tm('beautyCancelledPaymentsHint')}</p>
                    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                      <ReportColumnTable
                        data={beautyCancelledPaymentRows}
                        height={420}
                        footerLabel={tm('grandTotal')}
                        storageNamespace="beauty-cancelled-payments"
                        columns={
                          [
                            {
                              key: 'date',
                              header: tm('date'),
                              type: 'date',
                              size: 150,
                              cell: (row) => formatReportDateCell(row.date),
                            },
                            { key: 'customerName', header: tm('customer'), size: 160 },
                            { key: 'paymentMethod', header: tm('paymentType'), size: 140 },
                            {
                              key: 'amount',
                              header: tm('amount'),
                              type: 'number',
                              align: 'right',
                              size: 110,
                              footerSum: true,
                              footerFormat: (n) => formatLedgerAmount(n, reportCurrency),
                              cell: (row) => formatLedgerAmount(row.amount, reportCurrency),
                            },
                          ] as ReportColumnTableCol<BeautyCancelledPaymentRow>[]
                        }
                      />
                    </div>
                  </div>
                )}

                <BeautyServiceReportCrmModal
                  open={beautyCrmModalAppointment != null}
                  onClose={() => setBeautyCrmModalAppointment(null)}
                  appointment={beautyCrmModalAppointment}
                  accentColor={bizConfig.color}
                  onSaved={reloadBeautyServiceReport}
                />
              </div>
            )}

            {isBeautyStaffTreatmentReportTab && (
              <div className="space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-4 shadow-sm">
                  <ReportDateRangePresets
                    value={beautyStaffTreatmentDateRange}
                    onChange={setBeautyStaffTreatmentDateRange}
                    tm={tm}
                  />
                  <Button type="primary" loading={loadingStaffTreatmentReport} onClick={() => void reloadStaffTreatmentReport()}>
                    {tm('refresh')}
                  </Button>
                  <p className="text-xs text-slate-500 flex-1 min-w-[200px]">{tm('beautyStaffTreatmentReportHint')}</p>
                </div>
                <Spin spinning={loadingStaffTreatmentReport}>
                  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                    <ReportColumnTable
                      data={(staffTreatmentReport?.rows ?? []).map((r) => ({
                        day_ymd: r.day_ymd,
                        staff_name: r.staff_name,
                        appointment_count: r.appointment_count,
                        shots_count: r.shots_count,
                        degree_count: r.degree_count,
                        samples: [
                          ...(r.shots_samples ?? []).map((s) => `${tm('bReceiptTreatmentShots')}: ${s}`),
                          ...(r.degree_samples ?? []).map((d) => `${tm('bReceiptTreatmentDegree')}: ${d}`),
                        ].join(' · ') || '—',
                        staff_id: r.staff_id,
                      }))}
                      height={520}
                      storageNamespace="beauty-staff-treatment"
                      columns={[
                        { key: 'day_ymd', header: tm('date'), type: 'date', size: 120 },
                        { key: 'staff_name', header: tm('bStaffView'), size: 160 },
                        {
                          key: 'appointment_count',
                          header: tm('beautyStaffTreatmentApptCount'),
                          type: 'number',
                          align: 'right',
                          size: 110,
                          footerSum: true,
                        },
                        {
                          key: 'shots_count',
                          header: tm('bReceiptTreatmentShots'),
                          type: 'number',
                          align: 'right',
                          size: 100,
                          footerSum: true,
                        },
                        {
                          key: 'degree_count',
                          header: tm('bReceiptTreatmentDegree'),
                          type: 'number',
                          align: 'right',
                          size: 100,
                          footerSum: true,
                        },
                        { key: 'samples', header: tm('beautyStaffTreatmentSamples'), size: 280 },
                      ]}
                    />
                  </div>
                </Spin>
              </div>
            )}

            {isBeautyCommissionReportTab && (
              <CommissionReport />
            )}

            {isBeautyDepositPrePaymentReportTab && (
              <DepositPrePaymentReport />
            )}

            {isBeautyAppointmentReportTab && (
              <AppointmentReport />
            )}

            {isBeautyOverdueUncalledReportTab && (
              <OverdueUncalledFollowUpReport />
            )}

            {isBeautyInactiveCustomersReportTab && (
              <InactiveCustomersReport />
            )}

            {isBeautyAppointmentDetailReportTab && (
              <AppointmentDetailReport />
            )}

            {isBeautySurveyResultsReportTab && (
              <SurveyResultsReport {...beautySurveyEmbed} />
            )}

            {isBeautySurveyTrendReportTab && (
              <SurveyTrendReport {...beautySurveyEmbed} />
            )}

            {isBeautySurveyStaffReportTab && (
              <SurveyStaffReport {...beautySurveyEmbed} />
            )}

            {isBeautySurveyServiceReportTab && (
              <SurveyServiceReport {...beautySurveyEmbed} />
            )}

            {isBeautySurveyNpsReportTab && (
              <SurveyNpsReport {...beautySurveyEmbed} />
            )}

            {isBeautySurveyCommentsReportTab && (
              <SurveyCommentsReport {...beautySurveyEmbed} />
            )}

            {selectedTab === 'chat-ai' && (
              <ReportChatAI
                sales={effectiveCatalogSales}
                products={products}
                dailySales={dailySalesForAi}
                dailyTotal={dailyTotal}
                dailyCash={dailyCash}
                dailyCard={dailyCard}
                productSales={productSales}
                cashierPerformance={cashierPerformance}
                categoryAnalysis={getCategoryAnalysis()}
                hourlyAnalysis={getHourlyAnalysis()}
              />
            )}


            {selectedTab === 'end-of-day' && (() => {
              const paymentDist: any = getPaymentDistribution();
              const pieData = paymentDist.chartData as { name: string; value: number }[];
              const st = restStats;
              const paySum = Object.values(st.payments).reduce((a: number, v: any) => a + Number(v || 0), 0);
              const grossSales = st.totalSales + st.discountTotal;
              const paymentRows = Object.entries(st.payments)
                .filter(([, v]) => Number(v) > 0)
                .sort((a, b) => Number(b[1]) - Number(a[1]));
              const COLORS = ['#90caf9', '#81c784', '#ce93d8', '#ffab91', '#4db6ac'];
              const paymentBucketLabel = (rawKey: string) => {
                const x = String(rawKey || '').trim();
                if (isRestaurantPaymentCashLike(x)) return tm('reportsExecCashUpper');
                if (x.toUpperCase() === 'POS') return tm('reportsExecPos');
                if (/MULT[İI]NET/i.test(x)) return tm('reportsExecMultinet');
                if (isRestaurantPaymentCardLike(x)) return tm('reportsPaymentPieCard');
                return x;
              };
              return (
                <div className="space-y-6 w-full min-w-0">
                  {/* Top Summary Cards — restoran: adisyon kanalı; diğer yapılar: seçili gün ERP birleşik özet */}
                  <div
                    className={
                      businessType === 'restaurant'
                        ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4'
                        : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4'
                    }
                  >
                    {businessType === 'restaurant'
                      ? (() => {
                          const totalGuests = restOrders.reduce((sum, o) => sum + (o.guest_count || 2), 0);
                          const totalItems = restOrders.reduce((sum, o) => sum + (o.items?.length || 0), 0);
                          const takeawayOrders = restOrders.filter((o) => o.table_id === 'TAKEAWAY');
                          const tableOrders = restOrders.filter((o) => o.table_id !== 'TAKEAWAY' && o.table_id !== 'RETAIL');
                          const retailOrders = restOrders.filter((o) => o.table_id === 'RETAIL');

                          return [
                            { label: tm('reportsEodGuestCount'), value: totalGuests, icon: <TeamOutlined className="text-blue-200" />, color: 'border-blue-50' },
                            {
                              label: tm('reportsEodTotalOrders'),
                              value: dailyUnifiedRows.length,
                              sub: tm('reportsEodProductCountTicket').replace('{n}', String(totalItems)),
                              icon: <HistoryOutlined className="text-purple-200" />,
                              color: 'border-purple-50',
                            },
                            {
                              label: tm('reportsEodChannelTableService'),
                              value: tableOrders.length,
                              sub: tm('reportsEodProductCountOnly').replace(
                                '{n}',
                                String(tableOrders.reduce((s, o) => s + (o.items?.length || 0), 0))
                              ),
                              icon: <ApartmentOutlined className="text-orange-200" />,
                              color: 'border-orange-50',
                            },
                            {
                              label: tm('reportsEodChannelPackage'),
                              value: takeawayOrders.length,
                              sub: tm('reportsEodProductCountOnly').replace(
                                '{n}',
                                String(takeawayOrders.reduce((s, o) => s + (o.items?.length || 0), 0))
                              ),
                              icon: <Package className="text-red-200" />,
                              color: 'border-red-50',
                            },
                            {
                              label: tm('reportsEodChannelRetail'),
                              value: retailOrders.length,
                              sub: tm('reportsEodProductCountOnly').replace(
                                '{n}',
                                String(retailOrders.reduce((s, o) => s + (o.items?.length || 0), 0))
                              ),
                              icon: <ShoppingCart className="text-green-200" />,
                              color: 'border-green-50',
                            },
                            {
                              label: tm('reportsEodChannelSelfService'),
                              value: '0',
                              sub: tm('reportsEodProductCountZero'),
                              icon: <PieChartIcon className="text-pink-200" />,
                              color: 'border-pink-50',
                            },
                          ].map((card, i) => (
                            <div
                              key={i}
                              className={`bg-white rounded-xl border-2 ${card.color} p-4 shadow-sm text-center relative overflow-hidden group hover:scale-105 transition-transform`}
                            >
                              <div className="absolute -right-2 -top-2 opacity-10 group-hover:opacity-20 transition-opacity">
                                {React.cloneElement(card.icon as any, { className: 'w-16 h-16' })}
                              </div>
                              <p className="text-[11px] font-bold text-slate-400 mb-1">{card.label}</p>
                              <p className="text-2xl font-black text-blue-600">{card.value}</p>
                              {card.sub && <p className="text-[10px] text-slate-400 font-medium">{card.sub}</p>}
                              <div className="mt-2 flex justify-center">{React.cloneElement(card.icon as any, { className: 'w-4 h-4' })}</div>
                            </div>
                          ));
                        })()
                      : [
                          {
                            label: tm('reportsEodErpSlipLines'),
                            value: dailyUnifiedRows.length,
                            sub: tm('reportsEodSelectedDay'),
                            icon: <HistoryOutlined className="text-purple-200" />,
                            color: 'border-purple-50',
                          },
                          {
                            label: tm('reportsEodNetRevenue'),
                            value: formatNumber(st.totalSales, 2, false),
                            sub: reportCurrency,
                            icon: <Banknote className="text-amber-200" />,
                            color: 'border-amber-50',
                          },
                          {
                            label: tm('reportsPaymentPieCash'),
                            value: formatNumber(st.payments['NAKİT'] || 0, 2, false),
                            sub: reportCurrency,
                            icon: <Banknote className="text-green-200" />,
                            color: 'border-green-50',
                          },
                          {
                            label: tm('reportsEodCardPosShort'),
                            value: formatNumber(st.payments['POS'] || 0, 2, false),
                            sub: reportCurrency,
                            icon: <CreditCard className="text-blue-200" />,
                            color: 'border-blue-50',
                          },
                          {
                            label: tm('reportsEodDiscountShort'),
                            value: formatNumber(st.discountTotal, 2, false),
                            sub: reportCurrency,
                            icon: <TagsOutlined className="text-orange-200" />,
                            color: 'border-orange-50',
                          },
                        ].map((card, i) => (
                          <div
                            key={`erp-${i}`}
                            className={`bg-white rounded-xl border-2 ${card.color} p-4 shadow-sm text-center relative overflow-hidden group hover:scale-105 transition-transform`}
                          >
                            <div className="absolute -right-2 -top-2 opacity-10 group-hover:opacity-20 transition-opacity">
                              {React.cloneElement(card.icon as any, { className: 'w-16 h-16' })}
                            </div>
                            <p className="text-[11px] font-bold text-slate-400 mb-1">{card.label}</p>
                            <p className="text-2xl font-black text-blue-600">{card.value}</p>
                            {card.sub && <p className="text-[10px] text-slate-400 font-medium">{card.sub}</p>}
                            <div className="mt-2 flex justify-center">{React.cloneElement(card.icon as any, { className: 'w-4 h-4' })}</div>
                          </div>
                        ))}
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 w-full min-w-0">
                    <div className="xl:col-span-6 min-w-0 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-500 tracking-wider mb-6">{tm('reportsPaymentTypeDistribution')}</h3>
                      <div className="h-[350px] min-h-[280px] w-full min-w-0">
                        {pieData.length === 0 ? (
                          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-slate-400">
                            {businessType === 'restaurant' ? tm('reportsEodPieEmptyRestaurant') : tm('reportsEodPieEmptyRetail')}
                          </div>
                        ) : (
                          <ResponsiveContainer width="100%" height="100%">
                            <RePieChart>
                              <Pie
                                data={pieData}
                                cx="50%"
                                cy="50%"
                                outerRadius={120}
                                paddingAngle={2}
                                dataKey="value"
                                nameKey="name"
                              >
                                {pieData.map((entry: any, index: number) => (
                                  <Cell key={`cell-${entry.name}-${index}`} fill={COLORS[index % COLORS.length]} />
                                ))}
                              </Pie>
                              <Tooltip formatter={(value: number) => formatNumber(value, 2, false)} />
                              <Legend />
                            </RePieChart>
                          </ResponsiveContainer>
                        )}
                      </div>
                    </div>
                    <div className="xl:col-span-6 min-w-0 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                      <div className="space-y-1">
                        {[
                          {
                            label: tm('reportsExecTransferredToCurrent'),
                            value: 0,
                            sub: tm('reportsExecNoIntegrationData'),
                            color: 'text-slate-600',
                          },
                          ...paymentRows.map(([label, val]) => ({
                            label: paymentBucketLabel(label),
                            value: Number(val),
                            sub: tm('reportsEodRowSubTahsilat').replace('{amount}', formatNumber(Number(val), 2, false)),
                            color: isRestaurantPaymentCashLike(label) ? 'text-slate-800 font-black' : 'text-slate-800',
                          })),
                          { label: tm('reportsExecServiceFee'), value: 0, color: 'text-red-500' },
                          {
                            label: tm('reportsExecOpenTables'),
                            value: 0,
                            sub: tm('reportsExecOpenTablesSub'),
                            color: 'text-green-500',
                          },
                          { label: tm('reportsExecGrandTotal'), value: st.totalSales, color: 'text-amber-500 font-black' },
                          { label: tm('reportsExecCollectionTotal'), value: paySum, color: 'text-red-500' },
                          {
                            label: tm('reportsEodSalesGrossTotal'),
                            value: grossSales,
                            sub: tm('reportsEodNetTurnoverPlusDiscount'),
                            color: 'text-blue-500',
                          },
                        ].map((item, i) => (
                          <div
                            key={i}
                            className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-slate-50 py-2 items-start ${item.color}`}
                          >
                            <div className="min-w-0">
                              <p className="text-sm leading-snug">{item.label}</p>
                              {item.sub && (
                                <p className="text-[10px] text-slate-400 italic leading-snug mt-0.5">{item.sub}</p>
                              )}
                            </div>
                            <p className="text-sm tabular-nums text-right whitespace-nowrap shrink-0 self-center">
                              {formatNumber(item.value, 2, false)}
                            </p>
                          </div>
                        ))}
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 items-center pt-3 border-t border-slate-100 text-purple-600 font-bold">
                          <div className="flex items-center gap-2 min-w-0">
                            <TagsOutlined className="shrink-0" />
                            <span className="text-sm font-black">{tm('reportsExecDiscountTotal')}</span>
                          </div>
                          <span className="text-sm tabular-nums text-right whitespace-nowrap shrink-0">
                            {formatNumber(st.discountTotal, 2, false)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'product-reports' && (() => {
              if (businessType === 'restaurant') {
                const chartData = restProductQtyRows.slice(0, 14).map((r, i) => ({
                  name:
                    r.productName.length > 22 ? `${r.productName.slice(0, 20)}…` : r.productName,
                  value: r.quantity,
                  fill: `hsl(${22 + i * 16}, 72%, 52%)`,
                }));
                const totalQ = restProductQtyRows.reduce((s, r) => s + r.quantity, 0);
                const totalRev = restProductQtyRows.reduce((s, r) => s + r.revenue, 0);
                return (
                  <div className="space-y-6">
                    <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-4 shadow-sm">
                      <ReportDateRangePresets
                        value={restProductQtyDateRange}
                        onChange={setRestProductQtyDateRange}
                        tm={tm}
                      />
                      <p className="text-xs text-slate-500 pb-1 max-w-xl leading-relaxed">{tm('resProductQtyReportSubtitle')}</p>
                    </div>
                    {restProductQtyError && (
                      <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{restProductQtyError}</div>
                    )}
                    {loadingRestProductQty ? (
                      <div className="flex flex-col items-center justify-center gap-3 py-24 text-slate-500">
                        <Spin size="large" />
                        <span>{tm('loading')}</span>
                      </div>
                    ) : (
                      <>
                        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                          <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-4">
                            {tm('resProductQtyReportTitle')} — {tm('enCokSatanlar')}
                          </h3>
                          <div className="h-[300px]">
                            {chartData.length === 0 ? (
                              <div className="h-full flex items-center justify-center text-slate-400 text-sm">{tm('resProductNoData')}</div>
                            ) : (
                              <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={chartData}>
                                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 9 }} interval={0} angle={-28} textAnchor="end" height={68} />
                                  <YAxis axisLine={false} tickLine={false} />
                                  <Tooltip
                                    formatter={(val: number) => [
                                      formatNumber(val, 2, false),
                                      tm('resProductColQty'),
                                    ]}
                                  />
                                  <Bar dataKey="value" radius={[4, 4, 0, 0]} barSize={22} />
                                </BarChart>
                              </ResponsiveContainer>
                            )}
                          </div>
                        </div>

                        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                          <div
                            className="p-3 flex justify-between items-center text-white font-bold"
                            style={{ backgroundColor: bizConfig.color }}
                          >
                            <div className="flex items-center gap-2">
                              <ShoppingCart className="w-4 h-4" />
                              <span>{tm('resProductColProduct')}</span>
                            </div>
                            <div className="flex gap-20">
                              <span>{tm('resProductColQty')}</span>
                              <span>{tm('resProductColRevenue')}</span>
                            </div>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {restProductQtyRows.map((row, i) => (
                              <div
                                key={`${row.productId ?? 'x'}-${row.productName}-${i}`}
                                className="p-3 flex justify-between items-center gap-4 hover:bg-slate-50/90"
                              >
                                <span className="font-semibold text-slate-800 text-sm flex-1 min-w-0 break-words">{row.productName}</span>
                                <div className="flex gap-16 shrink-0 font-bold text-sm tabular-nums">
                                  <span>{formatNumber(row.quantity, 2, false)}</span>
                                  <span>{formatNumber(row.revenue, 2, false)}</span>
                                </div>
                              </div>
                            ))}
                            <div className="p-3 flex justify-between items-center bg-slate-100 font-bold border-t-2 border-slate-200">
                              <span className="text-sm text-slate-700">{tm('totalUppercase')}</span>
                              <div className="flex gap-16 shrink-0">
                                <span className="text-sm">{formatNumber(totalQ, 2, false)}</span>
                                <span className="text-sm">{formatNumber(totalRev, 2, false)}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              }

              const productSalesData = getProductSales();
              const chartData = productSalesData.slice(0, 10).map((p, i) => ({
                name: p.product.name,
                value: p.revenue,
                fill: `hsl(${25 + i * 20}, 70%, 60%)`
              }));

              return (
                <div className="space-y-6">
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                    <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-6">{tm('reportsTopSellingProductsTitle')}</h3>
                    <div className="h-[300px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} />
                          <YAxis axisLine={false} tickLine={false} />
                          <Tooltip formatter={(val: number) => formatNumber(val, 2, false)} />
                          <Bar dataKey="value" radius={[4, 4, 0, 0]} barSize={25} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                    <div className="p-3 flex justify-between items-center text-white font-bold" style={{ backgroundColor: bizConfig.color }}>
                      <div className="flex items-center gap-2">
                        <ShoppingCart className="w-4 h-4" />
                        <span>{tm('reportsThProductName')}</span>
                      </div>
                      <div className="flex gap-20">
                        <span>{tm('reportsThQty')}</span>
                        <span>{tm('reportsTotalAmountQty')}</span>
                      </div>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {productSalesData.map((prod, i) => (
                        <React.Fragment key={i}>
                          <div className="p-2 text-white font-bold text-[10px] uppercase pl-4" style={{ backgroundColor: `${bizConfig.color}cc` }}>{prod.product.name}</div>
                          <div className="p-2 flex justify-between items-center pl-8 border-b" style={{ backgroundColor: `${bizConfig.color}11`, borderColor: `${bizConfig.color}22` }}>
                            <span className="text-xs font-bold text-slate-500">{tm('reportsProductSalesRowLabel')}</span>
                            <div className="flex gap-20 font-bold text-xs">
                              <span>{tm('reportsQtyWithUnit').replace('{n}', formatNumber(prod.quantity, 2, false))}</span>
                              <span>{formatNumber(prod.revenue, 2, false)}</span>
                            </div>
                          </div>
                        </React.Fragment>
                      ))}
                      <div className="p-3 flex justify-between items-center bg-slate-100 font-bold border-t-2 border-slate-200">
                        <span className="text-sm font-bold text-slate-700">{tm('reportsGrandTotal')}</span>
                        <div className="flex gap-20">
                          <span className="text-sm font-bold">{formatNumber(productSalesData.reduce((s: number, p: any) => s + (p.quantity || 0), 0), 2, false)}</span>
                          <span className="text-sm font-bold">{formatNumber(productSalesData.reduce((s: number, p: any) => s + (p.revenue || 0), 0), 2, false)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'category-reports' && (() => {
              const categories = getCategoryAnalysis();
              const COLORS = ['#f06292', '#d4e157', '#64b5f6', '#9575cd', '#4db6ac', '#ffb74d'];

              return (
                <div className="space-y-6">
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                    <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-6">{tm('kategoriRaporlari')}</h3>
                    <div className="h-[300px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={categories.map((c, i) => ({ name: c.name, value: c.totalRevenue, fill: COLORS[i % COLORS.length] }))}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} />
                          <YAxis axisLine={false} tickLine={false} />
                          <Tooltip formatter={(val: number) => formatNumber(val, 2, false)} />
                          <Bar dataKey="value" radius={[4, 4, 0, 0]} barSize={40} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                    <div className="p-3 flex justify-between items-center text-white font-bold" style={{ backgroundColor: bizConfig.color }}>
                      <div className="flex items-center gap-2">
                        <PieChartIcon className="w-4 h-4" />
                        <span>{tm('reportsCategoryNameCol')}</span>
                      </div>
                      <div className="flex gap-20">
                        <span>{tm('reportsThQty')}</span>
                        <span>{tm('reportsTotalAmountQty')}</span>
                      </div>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {categories.map((cat, i) => (
                        <React.Fragment key={i}>
                          <div className="bg-orange-400 p-2 text-white font-bold text-xs uppercase pl-4">{cat.name}</div>
                          {cat.items && cat.items.slice(0, 3).map((item, j) => (
                            <div key={j} className="p-2 flex justify-between items-center bg-orange-50 pl-8 border-b border-orange-100 border-l-4 border-l-orange-200">
                              <span className="text-[11px] font-medium text-slate-600">{item.product_name}</span>
                              <div className="flex gap-20 font-bold text-[11px]">
                                <span>{formatNumber(item.quantity, 0, false)}</span>
                                <span>{formatNumber(item.subtotal, 2, false)}</span>
                              </div>
                            </div>
                          ))}
                          <div className="p-2 flex justify-between items-center bg-amber-50 pl-8 font-bold border-b border-amber-200">
                            <span className="text-xs text-amber-700">{tm('reportsCategoryTotalLine')}</span>
                            <div className="flex gap-20 text-xs text-amber-700">
                              <span>{formatNumber(cat.totalQuantity, 2, false)}</span>
                              <span>{formatNumber(cat.totalRevenue, 2, false)}</span>
                            </div>
                          </div>
                        </React.Fragment>
                      ))}
                      <div className="p-3 flex justify-between items-center bg-purple-100 font-bold">
                        <span className="text-sm">{tm('reportsGrandTotal')}</span>
                        <div className="flex gap-20">
                          <span>{formatNumber(categories.reduce((s, c) => s + c.totalQuantity, 0), 2, false)}</span>
                          <span>{formatNumber(categories.reduce((s, c) => s + c.totalRevenue, 0), 2, false)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {selectedTab === 'detailed-sales' && (() => {
              const allLines: DetailedSaleLineRow[] =
                businessType === 'restaurant'
                  ? buildRestaurantDetailedSaleLines(restOrders, tm)
                  : buildErpDetailedSaleLines(dailySales, tm, depositRefs);

              const q = detailedSalesSearch.trim().toLocaleLowerCase('tr-TR');
              const detailedLines = !q
                ? allLines
                : allLines.filter((row) => {
                    const hay = [
                      row.invoiceNo,
                      row.product,
                      row.cari,
                      row.table,
                      row.open,
                      row.close,
                      row.note,
                      row.status,
                    ]
                      .join(' ')
                      .toLocaleLowerCase('tr-TR');
                    return hay.includes(q);
                  });

              const detailedColumns: ReportColumnTableCol<DetailedSaleLineRow>[] = [
                { key: 'open', header: tm('reportsThOpenTime'), size: 120 },
                { key: 'close', header: tm('reportsThCloseTime'), size: 120 },
                { key: 'invoiceNo', header: tm('invoiceNo'), size: 130 },
                { key: 'table', header: tm('reportsThTableName'), size: 90 },
                { key: 'product', header: tm('reportsThProductName'), size: 180 },
                { key: 'cari', header: tm('reportsThCari'), size: 140 },
                {
                  key: 'qty',
                  header: tm('reportsThQty'),
                  type: 'number',
                  align: 'right',
                  size: 90,
                  footerSum: true,
                  footerFormat: (n) => formatNumber(n, 2, false),
                  cell: (row) => formatNumber(row.qty, 2, false),
                },
                {
                  key: 'price',
                  header: tm('reportsThUnitPrice'),
                  type: 'number',
                  align: 'right',
                  size: 110,
                  cell: (row) => formatNumber(row.price, 2, false),
                },
                {
                  key: 'total',
                  header: tm('reportsThLineTotal'),
                  type: 'number',
                  align: 'right',
                  size: 120,
                  footerSum: true,
                  footerFormat: (n) => formatNumber(n, 2, false),
                  cell: (row) => formatNumber(row.total, 2, false),
                },
                { key: 'status', header: tm('rptTargetColStatus'), size: 100 },
                { key: 'note', header: tm('reportsThLineNote'), size: 140 },
              ];

              return (
                <div className="space-y-3">
                  <div className="flex items-center gap-3 flex-wrap bg-white p-2.5 rounded-xl border border-slate-200 shadow-sm">
                    <ReportDateRangePresets
                      value={dailyReportDateRange}
                      onChange={setDailyReportDateRange}
                      tm={tm}
                      min={reportDateInputMin}
                      max={reportDateInputMax}
                    />
                    <Input
                      allowClear
                      value={detailedSalesSearch}
                      onChange={(e) => setDetailedSalesSearch(e.target.value)}
                      placeholder={tm('reportsSearchKeywordPlaceholder')}
                      prefix={<SearchOutlined className="text-slate-400" />}
                      className="max-w-sm border-slate-200"
                    />
                    {loadingOrders && businessType === 'restaurant' && (
                      <span className="text-xs text-amber-600 flex items-center gap-1.5">
                        <Spin size="small" /> {tm('reportsLoadingShort')}
                      </span>
                    )}
                    <span className="text-xs text-slate-500 ml-auto">
                      {tm('reportsTotalRecordsCount').replace('{n}', String(detailedLines.length))}
                    </span>
                  </div>

                  {businessType === 'restaurant' && loadingOrders && detailedLines.length === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
                      {tm('reportsOrdersLoading')}
                    </div>
                  ) : detailedLines.length === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
                      {businessType === 'restaurant'
                        ? tm('reportsNoOrdersForDate')
                        : tm('reportsNoSalesForDate')}
                    </div>
                  ) : (
                    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm p-2">
                      <ReportColumnTable
                        data={detailedLines}
                        columns={detailedColumns}
                        height={560}
                        footerLabel={tm('grandTotal')}
                        storageNamespace="reports-detailed-sales"
                        groupByColumnId="invoiceNo"
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            {selectedTab === 'analysis' && (() => {
              const baseCards: { title: string; kind: AnalysisReportKind }[] = [
                { title: tm('rptAnalysisSalesByMonth'), kind: 'sales-by-month' },
                { title: tm('rptAnalysisUserTurnover'), kind: 'user-turnover' },
                { title: tm('rptAnalysisCategoryMonthlyRevenue'), kind: 'category-monthly-revenue' },
                { title: tm('rptAnalysisProductMonthlyQty'), kind: 'product-monthly-qty' },
                { title: tm('resProductQtyAnalysisCard'), kind: 'product-sales-range' },
                { title: tm('rptAnalysisCategoryMonthlyQty'), kind: 'category-monthly-qty' },
                { title: tm('rptAnalysisSectionTurnover'), kind: 'section-turnover' },
                { title: tm('rptAnalysisRegionTurnover'), kind: 'region-turnover' },
                { title: tm('rptAnalysisTableTurnover'), kind: 'table-turnover' },
                { title: tm('rptAnalysisCollectionsByMonth'), kind: 'collections-by-month' },
              ];
              const cards =
                businessType === 'restaurant'
                  ? baseCards
                  : businessType === 'beauty'
                    ? baseCards.map((c) =>
                        c.kind === 'user-turnover'
                          ? { ...c, title: tm('rptAnalysisBeautyStaffTurnover') }
                          : c
                      )
                    : baseCards.map((c) => {
                        if (c.kind === 'section-turnover')
                          return { ...c, title: tm('rptAnalysisErpCategoryProductTurnover') };
                        if (c.kind === 'table-turnover') return { ...c, title: tm('rptAnalysisErpTableNoteTurnover') };
                        if (c.kind === 'user-turnover') return { ...c, title: tm('rptAnalysisErpCashierTurnover') };
                        return c;
                      });
              return (
                <div className="space-y-4">
                  <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-4">
                    <ReportDateRangePresets
                      value={analysisDateRange}
                      onChange={setAnalysisDateRange}
                      tm={tm}
                    />
                    {businessType === 'restaurant' && loadingAnalysisOrders && (
                      <span className="text-xs text-slate-500 flex items-center gap-2 pb-2">
                        <Spin size="small" /> {tm('reportsAnalysisDataLoading')}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {cards.map(({ title, kind }) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setAnalysisModal({ kind, title })}
                        className="bg-white p-8 rounded-2xl border border-slate-100 shadow-sm flex flex-col items-center justify-center gap-4 hover:shadow-md hover:border-red-200 transition-all cursor-pointer group text-left"
                      >
                        <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center group-hover:scale-110 transition-transform">
                          <PieChartIcon className="text-red-600 w-6 h-6" />
                        </div>
                        <span className="text-[13px] font-bold text-slate-600 text-center leading-snug">{title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            {analysisModal && (
            <PercentBodyModal
              onClose={() => setAnalysisModal(null)}
              size="wide"
              ariaLabel={analysisModal.title}
            >
              <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-4 text-white shrink-0 flex items-center justify-between gap-3">
                <h2 className="text-lg font-black truncate min-w-0">{analysisModal.title}</h2>
                <button
                  type="button"
                  onClick={() => setAnalysisModal(null)}
                  className="shrink-0 w-9 h-9 rounded-xl border border-white/30 bg-white/10 text-white hover:bg-white/20 flex items-center justify-center"
                  aria-label={tm('close')}
                >
                  <X size={16} />
                </button>
              </div>
              <PercentBodyModalScrollBody className="p-4 flex flex-col gap-4 min-h-0">
                {(() => {
                    const showRestaurantSpinner = businessType === 'restaurant' && loadingAnalysisOrders;
                    const { columns, dataSource, chartData } = showRestaurantSpinner
                      ? { columns: [] as ColumnsType<Record<string, unknown>>, dataSource: [], chartData: undefined as { name: string; value: number }[] | undefined }
                      : getAnalysisColumnsAndData(analysisModal.kind);
                    const gridCols: ReportColumnTableCol<Record<string, unknown>>[] = columns.map((col) => {
                      const c = col as {
                        key?: React.Key;
                        dataIndex?: string | string[];
                        title?: React.ReactNode;
                        align?: 'left' | 'right' | 'center';
                        render?: (value: unknown, record: Record<string, unknown>, index: number) => React.ReactNode;
                      };
                      const dataIndex = Array.isArray(c.dataIndex) ? String(c.dataIndex[0] ?? '') : String(c.dataIndex ?? '');
                      const key = String(c.key ?? dataIndex);
                      return {
                        key,
                        header: typeof c.title === 'string' ? c.title : key,
                        type: c.align === 'right' ? 'number' : 'text',
                        align: c.align,
                        cell: c.render
                          ? (row) => c.render!(dataIndex ? row[dataIndex] : undefined, row, 0)
                          : undefined,
                      };
                    });
                    return showRestaurantSpinner ? (
                      <div className="flex flex-col items-center justify-center gap-3 py-24 text-slate-500">
                        <Spin size="large" />
                        <span>{tm('reportsAnalysisDataLoading') || 'Siparişler yükleniyor…'}</span>
                      </div>
                    ) : (
                      <>
                        {chartData && chartData.length > 0 && (
                          <div className="bg-white rounded-xl border border-slate-100 p-4 h-[min(240px,28vh)] shrink-0">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} interval={0} angle={-35} textAnchor="end" height={70} />
                                <YAxis axisLine={false} tickLine={false} width={48} />
                                <Tooltip formatter={(val: number) => formatNumber(val, 2, false)} />
                                <Bar dataKey="value" fill={bizConfig.color} radius={[4, 4, 0, 0]} maxBarSize={48} />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        )}
                        <div className="min-h-[320px] flex-1">
                          <ReportColumnTable
                            data={dataSource}
                            columns={gridCols}
                            height={chartData && chartData.length > 0 ? 420 : 520}
                          />
                        </div>
                      </>
                    );
                  })()}
              </PercentBodyModalScrollBody>
              <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setAnalysisModal(null)}
                  className="rounded-2xl bg-blue-600 text-white font-bold uppercase text-sm tracking-wider px-6 py-2.5 shadow-lg shadow-blue-200/50 hover:bg-blue-700 active:scale-[0.98]"
                >
                  {tm('close')}
                </button>
              </div>
            </PercentBodyModal>
            )}

            {paymentTypeDetailCode && (() => {
              const meta = PAYMENT_FORM_CODE_META[paymentTypeDetailCode];
              const title = tm(meta.nameKey);
              const movements = getPaymentTypeMovements(paymentTypeDetailCode);
              const movementRows = movements.map((m) => ({
                ...m,
                dateLabel: m.date ? formatReportDateCell(m.date) : '—',
                amountDisplay: formatNumber(m.amount, 2, false),
              }));
              const movementTotal = movementRows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
              return (
                <PercentBodyModal
                  onClose={() => setPaymentTypeDetailCode(null)}
                  size="wide"
                  ariaLabel={title}
                >
                  <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-4 text-white shrink-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-lg font-black truncate">{title}</h2>
                      <p className="text-xs text-white/80 mt-0.5">
                        {formatReportsDateRangeTr(selectedDateFrom, selectedDateTo)} · {movements.length}{' '}
                        {tm('transactionCount') || 'işlem'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPaymentTypeDetailCode(null)}
                      className="shrink-0 w-9 h-9 rounded-xl border border-white/30 bg-white/10 text-white hover:bg-white/20 flex items-center justify-center"
                      aria-label={tm('close')}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <PercentBodyModalScrollBody className="p-4 flex flex-col min-h-0">
                    {movements.length === 0 ? (
                      <div className="py-16 text-center text-slate-500 text-sm">{tm('noDataFound')}</div>
                    ) : (
                      <>
                          <div className="min-h-[360px] flex-1">
                            <DevExDataGrid
                              data={movementRows}
                              enableSorting
                              enableFiltering
                              enablePagination
                              pageSize={20}
                              columns={[
                                {
                                  id: 'date',
                                  accessorKey: 'date',
                                  header: tm('date') || 'Tarih',
                                  size: 140,
                                  meta: { filterKind: 'date', format: 'date', type: 'date' },
                                  cell: ({ row }) => row.original.dateLabel,
                                },
                                {
                                  id: 'receiptNumber',
                                  accessorKey: 'receiptNumber',
                                  header: tm('receiptNo') || tm('documentNo') || 'Fiş No',
                                  size: 140,
                                },
                                {
                                  id: 'description',
                                  accessorKey: 'description',
                                  header: tm('description') || 'Açıklama',
                                  size: 220,
                                },
                                {
                                  id: 'customerName',
                                  accessorKey: 'customerName',
                                  header: tm('customer') || 'Müşteri',
                                  size: 160,
                                },
                                {
                                  id: 'cashier',
                                  accessorKey: 'cashier',
                                  header: tm('cashier') || 'Kasiyer',
                                  size: 120,
                                },
                                {
                                  id: 'amount',
                                  accessorKey: 'amount',
                                  header: tm('amount') || 'Tutar',
                                  size: 140,
                                  meta: { align: 'right' },
                                  cell: ({ row }) => (
                                    <span className="font-semibold tabular-nums">
                                      {row.original.amountDisplay} {reportCurrency}
                                    </span>
                                  ),
                                },
                              ]}
                              footerSumColumns={[
                                {
                                  columnId: 'amount',
                                  getValue: (r: { amount: number }) => Number(r.amount) || 0,
                                  format: (sum: number) => (
                                    <span className="font-bold text-green-700">
                                      {formatNumber(sum, 2, false)} {reportCurrency}
                                    </span>
                                  ),
                                },
                              ]}
                            />
                          </div>
                          <div className="mt-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs shrink-0">
                            <span className="text-slate-600">{tm('totalLabel_rep') || 'Toplam'}</span>
                            <span className="font-bold text-green-700 tabular-nums">
                              {formatNumber(movementTotal, 2, false)} {reportCurrency}
                            </span>
                          </div>
                        </>
                    )}
                  </PercentBodyModalScrollBody>
                  <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex justify-end shrink-0">
                    <button
                      type="button"
                      onClick={() => setPaymentTypeDetailCode(null)}
                      className="rounded-2xl bg-blue-600 text-white font-bold uppercase text-sm tracking-wider px-6 py-2.5 shadow-lg shadow-blue-200/50 hover:bg-blue-700 active:scale-[0.98]"
                    >
                      {tm('close')}
                    </button>
                  </div>
                </PercentBodyModal>
              );
            })()}
          </Content>
        </Layout>
      </Layout>
      {reportPrintPreview && (
        <ReportHtmlPrintPreviewModal
          html={reportPrintPreview.html}
          title={reportPrintPreview.title}
          onClose={() => setReportPrintPreview(null)}
          darkMode={darkMode}
          printLabel={t.print}
          closeLabel={t.close}
          hintLabel={tm('reportsPrintPreviewHint')}
        />
      )}
      </ConfigProvider>
    </ReportFiltersProvider>
  );
}

export default ReportsModule;
