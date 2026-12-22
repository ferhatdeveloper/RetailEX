import type { Sale } from '../core/types';
import {
  cancelledUnclosedReservationBox,
  reservationCashDay,
  type CancelledReservationBoxInput,
} from './cancelledReservationBox';
import { formatNumber } from './formatNumber';
import { integerSharePercents } from './sharePercent';
import { localCalendarDateKey } from './localCalendarDate';
import { formatPrintDate, formatPrintTime } from './dateLocale';
import { saleCollectedSplit } from './saleCollectedAmounts';
import { isDepositSale } from './reportDepositFilter';
import { RECEIPT_80MM_DOCUMENT_CSS } from './receipt80mmDocumentCss';
import { buildCenteredFirmHeaderHtml, isProductPrintLine, resolvePrintFirmName } from './printFirmHeader';

export interface PosPaymentBreakdown {
  cash: number;
  card: number;
  credit: number;
  other: number;
  cashCount: number;
  cardCount: number;
  creditCount: number;
  otherCount: number;
}

export interface PosZReport {
  dateLabel: string;
  dateKey: string;
  totalSales: number;
  amountBeforeDiscount: number;
  totalDiscount: number;
  refundAmount: number;
  totalAmount: number;
  cashAmount: number;
  cardAmount: number;
  creditAmount: number;
  otherAmount: number;
  canceledSales: number;
  firstSale: string;
  lastSale: string;
  payments: PosPaymentBreakdown;
  cashierStats: CashierDayStats[];
}

export interface CashierDayStats {
  name: string;
  salesCount: number;
  grossRevenue: number;
  returnTotal: number;
  netRevenue: number;
  cashTotal: number;
  cardTotal: number;
  creditTotal: number;
  otherTotal: number;
}

export function isReturnSale(sale: Sale): boolean {
  const status = String(sale.status ?? '').toLowerCase();
  return Number(sale.total) < 0 || status === 'refunded' || status === 'return';
}

export function isCanceledSale(sale: Sale): boolean {
  const status = String(sale.status ?? '').toLowerCase();
  if (status === 'cancelled' || status === 'canceled' || status === 'iptal' || status === 'silindi') {
    return true;
  }
  return (sale as Sale & { isCancelled?: boolean; is_cancelled?: boolean }).isCancelled === true
    || (sale as Sale & { is_cancelled?: boolean }).is_cancelled === true;
}

function addSplitToBreakdown(result: PosPaymentBreakdown, sale: Sale): void {
  const split = saleCollectedSplit(sale);
  const cash = Math.abs(Number(split.cash) || 0);
  const card = Math.abs(Number(split.card) || 0);
  const credit = Math.abs(Number(split.credit) || 0);
  const other = Math.abs(Number(split.transfer) || 0);
  if (cash > 1e-9) {
    result.cash += cash;
    result.cashCount += 1;
  }
  if (card > 1e-9) {
    result.card += card;
    result.cardCount += 1;
  }
  if (credit > 1e-9) {
    result.credit += credit;
    result.creditCount += 1;
  }
  if (other > 1e-9) {
    result.other += other;
    result.otherCount += 1;
  }
}

/** Satışlardan ödeme kırılımı — belge tutarı değil tahsilat (saleCollectedSplit) */
export function aggregatePosPayments(sales: Sale[]): PosPaymentBreakdown {
  const result: PosPaymentBreakdown = {
    cash: 0,
    card: 0,
    credit: 0,
    other: 0,
    cashCount: 0,
    cardCount: 0,
    creditCount: 0,
    otherCount: 0,
  };

  for (const sale of sales) {
    if (isReturnSale(sale) || isCanceledSale(sale)) continue;
    const total = Math.abs(Number(sale.total) || 0);
    if (!(total > 0)) continue;
    // Bug 28 — Rezervasyon peşinatı (is_deposit=true) açık hesap (credit) veya
    // diğer ödeme kırılımlarına YAZILMAZ. Bu satış zaten kasa tahsilinde ayrı
    // bir "Peşinat" kovasında toplanıyor; cari bakiye ise peşinat kabul edilmez.
    if (isDepositSale(sale)) continue;
    addSplitToBreakdown(result, sale);
  }

  return result;
}

/** Satış iade fişlerinden ödeme kırılımı (nakit iade kasadan düşülür) */
export function aggregateReturnPayments(sales: Sale[]): PosPaymentBreakdown {
  const result: PosPaymentBreakdown = {
    cash: 0,
    card: 0,
    credit: 0,
    other: 0,
    cashCount: 0,
    cardCount: 0,
    creditCount: 0,
    otherCount: 0,
  };

  for (const sale of sales) {
    if (!isReturnSale(sale) || isCanceledSale(sale)) continue;
    const total = Math.abs(Number(sale.total) || 0);
    if (!(total > 0)) continue;
    addSplitToBreakdown(result, sale);
  }

  return result;
}

function addSplitToCashierStats(stats: CashierDayStats, sale: Sale): void {
  const split = saleCollectedSplit(sale);
  stats.cashTotal += Math.abs(Number(split.cash) || 0);
  stats.cardTotal += Math.abs(Number(split.card) || 0);
  stats.creditTotal += Math.abs(Number(split.credit) || 0);
  stats.otherTotal += Math.abs(Number(split.transfer) || 0);
}

/** Gün sonu — kasiyer / personel bazlı ciro özeti */
export function aggregateCashierPerformance(
  sales: Sale[],
  dateKey = localCalendarDateKey(new Date()),
  opts?: { dateTo?: string; prefiltered?: boolean },
): CashierDayStats[] {
  const daySales = opts?.prefiltered
    ? sales
    : opts?.dateTo
      ? sales.filter((s) => {
        const k = localCalendarDateKey(s.date);
        return k >= dateKey && k <= opts.dateTo!;
      })
      : sales.filter((s) => localCalendarDateKey(s.date) === dateKey);
  const map = new Map<string, CashierDayStats>();

  const ensure = (rawName: string): CashierDayStats => {
    const name = rawName.trim() || 'Bilinmeyen Kasiyer';
    const existing = map.get(name);
    if (existing) return existing;
    const created: CashierDayStats = {
      name,
      salesCount: 0,
      grossRevenue: 0,
      returnTotal: 0,
      netRevenue: 0,
      cashTotal: 0,
      cardTotal: 0,
      creditTotal: 0,
      otherTotal: 0,
    };
    map.set(name, created);
    return created;
  };

  for (const sale of daySales) {
    if (isCanceledSale(sale)) continue;
    const stats = ensure(String(sale.cashier || ''));

    if (isReturnSale(sale)) {
      const ret = Math.abs(Number(sale.total) || 0);
      stats.returnTotal += ret;
      stats.netRevenue = stats.grossRevenue - stats.returnTotal;
      continue;
    }

    const total = Math.abs(Number(sale.total) || 0);
    if (!(total > 0)) continue;

    stats.salesCount += 1;
    stats.grossRevenue += total;

    addSplitToCashierStats(stats, sale);

    stats.netRevenue = stats.grossRevenue - stats.returnTotal;
  }

  return Array.from(map.values()).sort((a, b) => b.netRevenue - a.netRevenue);
}

/**
 * Fiş brütü ve bir kez düşülecek indirim.
 *
 * `sale.total` / `total_net` indirim öncesi brüttür. İndirim `sale.discount`
 * alanındadır. Brüte indirim eklenmez; net = brüt − indirim.
 * Eski Z yolu brüte indirimi ekleyip geri çıkarınca net, indirim öncesi
 * tutara eşit kalıyordu. İndirim etikette duruyor, netin içinde kalıyordu.
 *
 * Satır zaten netse (liste 100, satır net 90, indirim 10) brüt satır
 * listesidir, net 90 kalır. İndirim ikinci kez düşülmez.
 * Başlık indirimi satır boşluğundan büyükse yalnız fark bir kez daha düşülür.
 * İndirim 0 ise net brüte eşittir.
 */
export interface DayEndZDocumentLine {
  quantity?: number | null;
  price?: number | null;
  unit_price?: number | null;
  total?: number | null;
  subtotal?: number | null;
  discount?: number | null;
  discount_amount?: number | null;
  discount_pct?: number | null;
  is_void?: boolean | null;
  is_complimentary?: boolean | null;
  isComplimentary?: boolean | null;
}

export interface DayEndZDocumentBasis {
  gross: number;
  discount: number;
  net: number;
}

const DAY_END_MONEY_EPS = 0.02;

function dayEndMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function dayEndNear(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(DAY_END_MONEY_EPS, Math.abs(b) * 1e-6);
}

export function resolveDayEndZDocument(input: {
  total?: number | null;
  subtotal?: number | null;
  discount?: number | null;
  items?: ReadonlyArray<DayEndZDocumentLine> | null;
}): DayEndZDocumentBasis {
  const headerDiscount = Math.abs(Number(input.discount) || 0);
  const headerTotal = Math.abs(Number(input.total) || 0);
  const headerSubtotal = Math.abs(Number(input.subtotal) || 0);

  let lineList = 0;
  let lineNet = 0;
  let lineCut = 0;
  let usedLine = false;

  for (const item of input.items || []) {
    if (!item || item.is_void === true) continue;
    const qty = Math.abs(Number(item.quantity) || 0);
    const price = Math.abs(Number(item.price ?? item.unit_price) || 0);
    const listed = qty > 0 && price > 0 ? qty * price : 0;
    const netField = item.total != null
      ? Math.abs(Number(item.total) || 0)
      : item.subtotal != null
        ? Math.abs(Number(item.subtotal) || 0)
        : listed;
    const comp = item.is_complimentary === true || item.isComplimentary === true;
    usedLine = true;
    if (comp) {
      const base = listed > DAY_END_MONEY_EPS ? listed : netField;
      lineList += base;
      lineCut += base;
      continue;
    }
    if (listed > netField + DAY_END_MONEY_EPS) {
      lineList += listed;
      lineNet += netField;
      lineCut += listed - netField;
      continue;
    }
    const pctRaw = item.discount_pct != null ? Number(item.discount_pct) : Number(item.discount);
    const pct = Number.isFinite(pctRaw) ? Math.abs(pctRaw) : 0;
    const moneyField = Math.abs(Number(item.discount_amount) || 0);
    if (listed > DAY_END_MONEY_EPS && pct > DAY_END_MONEY_EPS && pct <= 100 && dayEndNear(netField, listed)) {
      const cut = listed * (pct / 100);
      lineList += listed;
      lineCut += cut;
      lineNet += Math.max(0, listed - cut);
      continue;
    }
    if (moneyField > DAY_END_MONEY_EPS && (listed <= DAY_END_MONEY_EPS || dayEndNear(netField, listed))) {
      const base = listed > DAY_END_MONEY_EPS ? listed : netField + moneyField;
      lineList += base;
      lineCut += moneyField;
      lineNet += Math.max(0, base - moneyField);
      continue;
    }
    const base = listed > DAY_END_MONEY_EPS ? listed : netField;
    lineList += base;
    lineNet += netField;
  }

  if (usedLine && lineList > DAY_END_MONEY_EPS) {
    const embedded = dayEndMoney(lineCut);
    const extra = headerDiscount > embedded + DAY_END_MONEY_EPS
      ? dayEndMoney(headerDiscount - embedded)
      : 0;
    const discount = dayEndMoney(embedded + extra);
    const gross = dayEndMoney(lineList);
    const net = dayEndMoney(Math.max(0, lineNet - extra));
    return { gross, discount, net };
  }

  if (
    headerSubtotal > headerTotal + DAY_END_MONEY_EPS
    && headerDiscount > DAY_END_MONEY_EPS
    && dayEndNear(headerSubtotal - headerDiscount, headerTotal)
  ) {
    return {
      gross: dayEndMoney(headerSubtotal),
      discount: dayEndMoney(headerDiscount),
      net: dayEndMoney(headerTotal),
    };
  }

  const gross = dayEndMoney(
    headerSubtotal > DAY_END_MONEY_EPS ? Math.max(headerSubtotal, headerTotal) : headerTotal,
  );
  if (headerDiscount > DAY_END_MONEY_EPS && dayEndNear(headerTotal, headerSubtotal || headerTotal)) {
    return {
      gross,
      discount: dayEndMoney(headerDiscount),
      net: dayEndMoney(Math.max(0, gross - headerDiscount)),
    };
  }
  if (headerDiscount > DAY_END_MONEY_EPS && headerSubtotal <= DAY_END_MONEY_EPS) {
    return {
      gross: dayEndMoney(headerTotal + headerDiscount),
      discount: dayEndMoney(headerDiscount),
      net: dayEndMoney(headerTotal),
    };
  }
  return {
    gross,
    discount: dayEndMoney(headerDiscount),
    net: dayEndMoney(Math.max(0, gross - headerDiscount)),
  };
}

function isRestaurantPosSale(sale: Sale): boolean {
  const notes = String(sale.notes || '');
  const receipt = String(sale.receiptNumber || '');
  return notes.includes('RestoranPOS') || notes.includes('rest_order_id') || receipt.startsWith('REST-');
}

function dayEndBasisOfSale(sale: Sale): DayEndZDocumentBasis {
  const headerDiscount = Math.abs(Number(sale.discount) || 0);
  const headerTotal = Math.abs(Number(sale.total) || 0);
  const headerSubtotal = Math.abs(Number(sale.subtotal) || 0);
  if (!isRestaurantPosSale(sale)) {
    return resolveDayEndZDocument({
      total: headerTotal,
      subtotal: headerSubtotal,
      discount: headerDiscount,
      items: sale.items,
    });
  }
  const lineBasis = resolveDayEndZDocument({
    total: headerTotal,
    subtotal: headerSubtotal || headerTotal,
    discount: 0,
    items: sale.items,
  });
  const gross = lineBasis.gross > DAY_END_MONEY_EPS ? lineBasis.gross : headerTotal;
  const netBase = lineBasis.gross > DAY_END_MONEY_EPS ? lineBasis.net : headerTotal;
  return {
    gross: dayEndMoney(gross),
    discount: dayEndMoney(lineBasis.discount + headerDiscount),
    net: dayEndMoney(Math.max(0, netBase - headerDiscount)),
  };
}

/**
 * Kapalı adisyon, market ve güzellik fişiyle aynı güne sonu fonksiyonuna girer.
 * Kalem indirimi, ikram ve başlık indirimi bir kez düşülür.
 * Çıkan fişin `total` alanı brüttür; ikinci geçiş indirimi yeniden eklemez.
 */
export function restOrderToDayEndSale(order: {
  id?: unknown;
  order_no?: unknown;
  orderNo?: unknown;
  closed_at?: unknown;
  closedAt?: unknown;
  opened_at?: unknown;
  openedAt?: unknown;
  total_amount?: unknown;
  discount_amount?: unknown;
  discountAmount?: unknown;
  waiter?: unknown;
  items?: unknown;
}): Sale {
  const rawItems = Array.isArray(order.items) ? order.items : [];
  const lines: DayEndZDocumentLine[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (row.is_void === true) continue;
    lines.push({
      quantity: Number(row.quantity) || 0,
      price: Number(row.unit_price ?? row.unitPrice ?? row.price) || 0,
      total: row.subtotal != null ? Number(row.subtotal) : (row.total != null ? Number(row.total) : undefined),
      subtotal: row.subtotal != null ? Number(row.subtotal) : undefined,
      discount: Number(row.discount_pct ?? row.discountPct ?? row.discount) || 0,
      discount_pct: row.discount_pct != null ? Number(row.discount_pct) : (row.discountPct != null ? Number(row.discountPct) : undefined),
      discount_amount: row.discount_amount != null ? Number(row.discount_amount) : (row.discountAmount != null ? Number(row.discountAmount) : undefined),
      is_complimentary: row.is_complimentary === true || row.isComplimentary === true,
    });
  }
  const headerDiscount = Math.abs(Number(order.discount_amount ?? order.discountAmount) || 0);
  const headerTotal = Math.abs(Number(order.total_amount) || 0);
  const lineBasis = resolveDayEndZDocument({
    total: headerTotal,
    subtotal: headerTotal,
    discount: 0,
    items: lines,
  });
  const gross = lineBasis.gross > DAY_END_MONEY_EPS ? lineBasis.gross : headerTotal;
  const basis = {
    gross: dayEndMoney(gross),
    discount: dayEndMoney(lineBasis.discount + headerDiscount),
    net: dayEndMoney(Math.max(0, (lineBasis.gross > DAY_END_MONEY_EPS ? lineBasis.net : headerTotal) - headerDiscount)),
  };
  const id = String(order.id || '');
  return {
    id,
    receiptNumber: String(order.order_no || order.orderNo || id || '-'),
    date: String(order.closed_at ?? order.closedAt ?? order.opened_at ?? order.openedAt ?? ''),
    items: [],
    subtotal: basis.gross,
    discount: basis.discount,
    total: basis.gross,
    paymentMethod: 'cash',
    status: 'completed',
    cashier: String(order.waiter || '').trim() || '—',
  } as Sale;
}

function summarizePosZReportFromDaySales(
  daySales: Sale[],
  dateLabel: string,
  dateKey: string,
  dateTo?: string,
): PosZReport {
  const activeSales = daySales.filter((s) => !isCanceledSale(s));
  const positiveSales = activeSales.filter((s) => !isReturnSale(s));
  const returnSales = daySales.filter((s) => isReturnSale(s) && !isCanceledSale(s));

  let grossSales = 0;
  let totalDiscount = 0;
  let netBeforeReturn = 0;
  for (const sale of positiveSales) {
    const basis = dayEndBasisOfSale(sale);
    grossSales += basis.gross;
    totalDiscount += basis.discount;
    netBeforeReturn += basis.net;
  }
  const refundAmount = returnSales.reduce((sum, sale) => sum + dayEndBasisOfSale(sale).net, 0);
  grossSales = dayEndMoney(grossSales);
  totalDiscount = dayEndMoney(totalDiscount);
  netBeforeReturn = dayEndMoney(netBeforeReturn);
  const payments = aggregatePosPayments(positiveSales);
  const returnPayments = aggregateReturnPayments(returnSales);
  const cashierStats = aggregateCashierPerformance(daySales, dateKey, {
    prefiltered: true,
    ...(dateTo && dateTo !== dateKey ? { dateTo } : {}),
  });

  const sorted = [...positiveSales].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );

  const netPayments: PosPaymentBreakdown = {
    ...payments,
    cash: Math.max(0, payments.cash - returnPayments.cash),
    card: Math.max(0, payments.card - returnPayments.card),
    credit: Math.max(0, payments.credit - returnPayments.credit),
    other: Math.max(0, payments.other - returnPayments.other),
  };

  return {
    dateLabel,
    dateKey,
    totalSales: positiveSales.length,
    amountBeforeDiscount: grossSales,
    totalDiscount,
    refundAmount: dayEndMoney(refundAmount),
    totalAmount: netBeforeReturn,
    cashAmount: netPayments.cash,
    cardAmount: netPayments.card,
    creditAmount: netPayments.credit,
    otherAmount: netPayments.other,
    canceledSales: daySales.filter((s) => isCanceledSale(s)).length,
    firstSale: sorted.length > 0 ? String(sorted[0].receiptNumber || '-') : '-',
    lastSale: sorted.length > 0 ? String(sorted[sorted.length - 1].receiptNumber || '-') : '-',
    payments: netPayments,
    cashierStats,
  };
}

export function buildPosZReport(sales: Sale[], dateKey = localCalendarDateKey(new Date())): PosZReport {
  const daySales = sales.filter((s) => localCalendarDateKey(s.date) === dateKey);
  const dateLabel = formatPrintDate(dateKey);
  return summarizePosZReportFromDaySales(daySales, dateLabel, dateKey);
}

/** Günlük rapor / gün aralığı Z özeti */
export function buildPosZReportForRange(
  sales: Sale[],
  dateFrom: string,
  dateTo: string,
  dateLabel: string,
): PosZReport {
  const inRange = (s: Sale) => {
    const k = localCalendarDateKey(s.date);
    return k >= dateFrom && k <= dateTo;
  };
  const daySales = sales.filter(inRange);
  const dateKey = dateFrom === dateTo ? dateFrom : dateFrom;
  return summarizePosZReportFromDaySales(daySales, dateLabel, dateKey, dateTo);
}

/** Sonradan CH_TAHSILAT (satış satırında yok) — cebe nakit, belge tutarı değil. */
export function applyExtraCashCollections(report: PosZReport, extraCash: number): PosZReport {
  const extra = Math.max(0, Number(extraCash) || 0);
  if (!(extra > 1e-9)) return report;
  return {
    ...report,
    cashAmount: report.cashAmount + extra,
    creditAmount: Math.max(0, report.creditAmount - extra),
    payments: {
      ...report.payments,
      cash: report.payments.cash + extra,
      credit: Math.max(0, report.payments.credit - extra),
    },
  };
}

export function posZCollectedAmount(report: Pick<PosZReport, 'cashAmount' | 'cardAmount' | 'otherAmount'>): number {
  return (
    (Number(report.cashAmount) || 0) +
    (Number(report.cardAmount) || 0) +
    (Number(report.otherAmount) || 0)
  );
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface DayEndZReservationInput {
  /**
   * Kasa durumundaki rezervasyon nakdi (REZERVASYON_AVANS).
   * İşaret korunur: iade eksi kalır. Ciroya eklenmez.
   */
  reservationCash: number;
  /** Henüz faturası kesilmemiş randevu. Yoksa 0. */
  openGross?: number;
  openPending?: number;
  openDeposit?: number;
  openCount?: number;
}

export interface DayEndZTotals {
  netSales: number;
  /** Ciro − gider. Rezervasyon tutarı eklenmez. */
  netAfterExpenses: number;
  /** Kasadaki nakit. Rezervasyon zaten içindeyse ikinci kez eklenmez. */
  cashAmount: number;
  /** Bilgi. Net ciroya ve gider sonrası nete yazılmaz. */
  reservationDeposit: number;
  reservationGross: number;
  reservationPending: number;
  reservationCount: number;
}

/**
 * Eski bilgi kolonu. Z ekranı bunu kullanmaz.
 * Ekran satırları `composeDayEndZStatement` ve günlük rapor kutusudur.
 *
 * Rezervasyon peşinatı kazanılmamış avanstır: kasa durumundaki rezervasyon
 * nakdiyle aynı tutar bilgi kolonunda durur. Net ciro ve gider sonrası net
 * bu tutarı ikinci kez almaz. Nakit, çağıranın verdiği kasa tutarıdır
 * (rezervasyon dahilse bir kez).
 *
 * Açık randevu varsa brüt ve kalan o randevunun gerçek tutarıdır.
 * Hizmet ciroya girmişse (açık brüt yok) bilgi brütü alınan peşinatın
 * kendisidir; kalan 0'dır — peşinat kasadadır, ayrıca borç yazılmaz.
 */
export function composeDayEndZTotals(input: {
  netSales: number;
  totalExpenses?: number;
  subtractExpenses?: boolean;
  cashAmount: number;
  reservation: DayEndZReservationInput;
}): DayEndZTotals {
  const netSales = round2(Number(input.netSales) || 0);
  const expenses = input.subtractExpenses === false ? 0 : (Number(input.totalExpenses) || 0);
  const cashAmount = round2(Number(input.cashAmount) || 0);
  const src = input.reservation || { reservationCash: 0 };
  const signedCash = Number(src.reservationCash) || 0;
  const openGross = Math.max(0, Number(src.openGross) || 0);
  const openPending = Math.max(0, Number(src.openPending) || 0);
  const openDeposit = Math.max(0, Number(src.openDeposit) || 0);
  const openCount = Math.max(0, Math.trunc(Number(src.openCount) || 0));

  const deposit = Math.abs(signedCash) > 0.004 ? round2(signedCash) : round2(openDeposit);
  const gross = openGross > 0.004 ? round2(openGross) : round2(deposit);
  const pending = openGross > 0.004 ? round2(openPending) : 0;
  const count = openCount > 0 ? openCount : (Math.abs(deposit) > 0.004 ? 1 : 0);

  return {
    netSales,
    netAfterExpenses: round2(netSales - expenses),
    cashAmount,
    reservationDeposit: deposit,
    reservationGross: gross,
    reservationPending: pending,
    reservationCount: count,
  };
}

export interface DayEndZStatement {
  transactionCount: number;
  grossSales: number;
  discount: number;
  salesReturn: number;
  /** İptal fiş adedi. */
  cancelCount: number;
  /** İptal fiş brüt tutarı. Brüte eklenir ve brütten düşülür. */
  cancelAmount: number;
  expense: number;
  /** Brüt − indirim − iade − iptal − gider. Her tenzil bir kez. */
  netSales: number;
  /** Açık veya iptal peşinat. Kapanmış randevu 0. */
  reservationAmount: number;
  /** Net satış + rezervasyon. İade ve gider ikinci kez düşülmez. */
  netCash: number;
}

/**
 * Gün sonu Z ekranı.
 * Brüt satış iptal fişlerini de içerir; iptal tutarı brütten düşülür.
 * Net satış = brüt satış − indirim − satış iadesi − iptal − gider.
 * İndirim açık cari değildir; yalnız bu tenzildir.
 * Net nakit = net satış + rezervasyon tutarı.
 * Rezervasyon, günlük raporun `cancelledUnclosedReservationBox` kutusu.
 * Kimlik fiş / randevu kimliğidir. Müşteri adı küme anahtarı değildir.
 * Kapanmış peşinat hizmet satışının içindedir; satırda 0 kalır ve net nakde eklenmez.
 * İptal peşinatı iade değildir.
 */
export function composeDayEndZStatement(input: {
  transactionCount?: number;
  grossSales: number;
  discount?: number;
  salesReturn?: number;
  cancelCount?: number;
  cancelAmount?: number;
  expense?: number;
  reservation?: CancelledReservationBoxInput | null;
}): DayEndZStatement {
  const cancelCount = Math.max(0, Math.trunc(Number(input.cancelCount) || 0));
  const cancelAmount = round2(Math.abs(Number(input.cancelAmount) || 0));
  const grossSales = round2((Number(input.grossSales) || 0) + cancelAmount);
  const discount = round2(Math.abs(Number(input.discount) || 0));
  const salesReturn = round2(Math.abs(Number(input.salesReturn) || 0));
  const expense = round2(Math.abs(Number(input.expense) || 0));
  const netSales = round2(grossSales - discount - salesReturn - cancelAmount - expense);
  const reservationAmount = round2(
    cancelledUnclosedReservationBox(input.reservation || {}).amount,
  );
  const netCash = round2(netSales + reservationAmount);
  return {
    transactionCount: Math.max(0, Math.trunc(Number(input.transactionCount) || 0)),
    grossSales,
    discount,
    salesReturn,
    cancelCount,
    cancelAmount,
    expense,
    netSales,
    reservationAmount,
    netCash,
  };
}

export interface DayEndZDateRange {
  from: string;
  to: string;
  /** Kullanıcı en az bir sınır yazdı. */
  custom: boolean;
}

/**
 * Boş aralık mevcut dönemi bırakır.
 * Tek taraf boşsa o taraf dönemden gelir.
 * Başlangıç bitişten büyükse yer değiştirir.
 */
export function resolveDayEndZDateRange(
  overrideFrom: string,
  overrideTo: string,
  periodFrom: string,
  periodTo: string,
): DayEndZDateRange {
  const fromRaw = String(overrideFrom || '').trim();
  const toRaw = String(overrideTo || '').trim();
  if (!fromRaw && !toRaw) {
    return { from: periodFrom, to: periodTo, custom: false };
  }
  let from = fromRaw || periodFrom;
  let to = toRaw || periodTo;
  if (from > to) {
    const swap = from;
    from = to;
    to = swap;
  }
  return { from, to, custom: true };
}

export interface DayEndZRangeExpense {
  date: string;
  amount: number;
}

function datedInRange(raw: string | null | undefined, dateFrom: string, dateTo: string): boolean {
  const key = localCalendarDateKey(raw || '');
  if (!key) return true;
  return key >= dateFrom && key <= dateTo;
}

/** Aralık dışındaki gider toplama girmez. Tarihsiz satır dönem yüklemesinde kalır. */
export function sumExpensesInRange(
  expenses: readonly DayEndZRangeExpense[] | null | undefined,
  dateFrom: string,
  dateTo: string,
): number {
  let sum = 0;
  for (const row of expenses || []) {
    if (!datedInRange(row.date, dateFrom, dateTo)) continue;
    sum += Math.abs(Number(row.amount) || 0);
  }
  return round2(sum);
}

/**
 * Aralık dışındaki peşinat rezervasyon kutusuna girmez.
 * Açık peşinat, randevu günü aralıkta olsa bile kasa günü dışarıdaysa düşer.
 * Kasa günü aralıktaysa randevu ileri tarihte olsa da kalır.
 */
export function clipReservationToDayEndRange(
  input: CancelledReservationBoxInput | null | undefined,
  dateFrom: string,
  dateTo: string,
): CancelledReservationBoxInput {
  const src = input || {};
  return {
    ...src,
    appointments: (src.appointments || []).filter((row) =>
      datedInRange(reservationCashDay(row), dateFrom, dateTo),
    ),
    avansRows: (src.avansRows || []).filter((row) =>
      datedInRange(row.created_at || row.createdAt, dateFrom, dateTo),
    ),
    depositSales: (src.depositSales || []).filter((row) =>
      datedInRange(row.date || row.created_at, dateFrom, dateTo),
    ),
  };
}

export interface DayEndZRangeStatement extends DayEndZStatement {
  cashierStats: CashierDayStats[];
}

/**
 * Seçilen aralığın fişleri.
 * Aralık dışı fiş brüt, iade, iptal ve kasiyer toplamına girmez.
 * Brüt iptal tutarını içerir. Net satış = brüt − indirim − iade − iptal − gider.
 * Net nakit = net satış + rezervasyon.
 */
export function composeDayEndZStatementForRange(input: {
  sales: Sale[];
  expenses?: readonly DayEndZRangeExpense[] | null;
  dateFrom: string;
  dateTo: string;
  dateLabel?: string;
  reservation?: CancelledReservationBoxInput | null;
}): DayEndZRangeStatement {
  const base = buildPosZReportForRange(
    input.sales,
    input.dateFrom,
    input.dateTo,
    input.dateLabel || '',
  );
  const canceledInRange = (input.sales || []).filter((sale) => {
    if (!isCanceledSale(sale) || isReturnSale(sale)) return false;
    const key = localCalendarDateKey(sale.date);
    return key >= input.dateFrom && key <= input.dateTo;
  });
  const cancelAmount = canceledInRange.reduce(
    (sum, sale) => sum + dayEndBasisOfSale(sale).gross,
    0,
  );
  const statement = composeDayEndZStatement({
    transactionCount: base.totalSales,
    grossSales: base.amountBeforeDiscount,
    discount: base.totalDiscount,
    salesReturn: base.refundAmount,
    cancelCount: canceledInRange.length,
    cancelAmount,
    expense: sumExpensesInRange(input.expenses, input.dateFrom, input.dateTo),
    reservation: clipReservationToDayEndRange(input.reservation, input.dateFrom, input.dateTo),
  });
  return {
    ...statement,
    cashierStats: base.cashierStats,
  };
}

/** Pasta dilimi. Brüt, net nakit ve işlem sayısı bu kümede yoktur. */
export const DAY_END_Z_PIE_SLICE_ORDER = [
  'netSales',
  'reservation',
  'salesReturn',
  'cancel',
  'expense',
  'discount',
] as const;

export type DayEndZPieSliceKey = (typeof DAY_END_Z_PIE_SLICE_ORDER)[number];

export interface DayEndZPieSlice {
  key: DayEndZPieSliceKey;
  amount: number;
  /** Sıfır ve negatif tutar pastada yer kaplamaz. Açıklamada 0 kalabilir. */
  inChart: boolean;
  /** Dilim tutarı / grafikteki dilimlerin toplamı. Grafik dışı dilimde 0. */
  sharePercent: number;
}

/** Net satış yeşil, rezervasyon turuncu, iade kırmızı, iptal koyu kırmızı, gider bordo, indirim mor. */
export const DAY_END_Z_PIE_COLORS: Record<DayEndZPieSliceKey, string> = {
  netSales: '#15803d',
  reservation: '#ea580c',
  salesReturn: '#dc2626',
  cancel: '#be123c',
  expense: '#9f1239',
  discount: '#7c3aed',
};

/**
 * Günün birbirine eklenmeyen parçaları.
 * Dilimler toplanıp brüt, net satış veya net nakit edilmez.
 * Net satış zaten indirim, iade, iptal ve gider düşülmüş tutardır.
 * İptal ve indirim yalnız sıfırdan büyükse dilim olur. İşlem sayısı dilim değildir.
 */
export function buildDayEndZPieSlices(
  statement: Pick<DayEndZStatement, 'netSales' | 'reservationAmount' | 'salesReturn' | 'cancelAmount' | 'expense' | 'discount'>,
): DayEndZPieSlice[] {
  const amountOf: Record<DayEndZPieSliceKey, number> = {
    netSales: round2(Number(statement.netSales) || 0),
    reservation: round2(Number(statement.reservationAmount) || 0),
    salesReturn: round2(Number(statement.salesReturn) || 0),
    cancel: round2(Number(statement.cancelAmount) || 0),
    expense: round2(Number(statement.expense) || 0),
    discount: round2(Number(statement.discount) || 0),
  };
  const drafts = DAY_END_Z_PIE_SLICE_ORDER.map((key) => {
    const amount = amountOf[key];
    return { key, amount, inChart: amount > 0.004 };
  });
  const percents = integerSharePercents(drafts.map((slice) => (slice.inChart ? slice.amount : 0)));
  return drafts.map((slice, index) => ({
    ...slice,
    sharePercent: slice.inChart ? percents[index] : 0,
  }));
}

function escHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function printPosZReport(
  report: PosZReport,
  options?: {
    companyName?: string;
    logoDataUrl?: string | null;
    cashier?: string;
    openingCash?: number;
    actualCash?: number;
  },
): void {
  const rawCompany = String(options?.companyName || '').trim();
  const firmName =
    resolvePrintFirmName({
      receiptCompanyName: rawCompany,
      title: rawCompany,
      name: rawCompany,
    }) || (!isProductPrintLine(rawCompany) ? rawCompany : '');
  const firmHeaderHtml = buildCenteredFirmHeaderHtml({
    firmName,
    logoDataUrl: options?.logoDataUrl,
  });
  const cashier = options?.cashier ? escHtml(options.cashier) : '';
  const { payments, cashierStats } = report;

  const cashierRowsHtml = cashierStats.length > 0
    ? `
      <div class="divider"></div>
      <div class="section-title">KASİYER / PERSONEL CİROSU</div>
      ${cashierStats.map((c) => `
        <div class="row"><span class="bold">${escHtml(c.name)}</span><span>${c.salesCount} fiş</span></div>
        <div class="row"><span>Brüt ciro</span><span>${formatNumber(c.grossRevenue, 2, false)}</span></div>
        <div class="row"><span>İade (-)</span><span>${formatNumber(c.returnTotal, 2, false)}</span></div>
        <div class="row"><span>Net ciro</span><span>${formatNumber(c.netRevenue, 2, false)}</span></div>
        <div class="row"><span>Nakit / Kart</span><span>${formatNumber(c.cashTotal, 2, false)} / ${formatNumber(c.cardTotal, 2, false)}</span></div>
        <div class="divider"></div>
      `).join('')}
    `
    : '';

  const reportHTML = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <title>Z Raporu - ${escHtml(report.dateLabel)}</title>
      <style>
        ${RECEIPT_80MM_DOCUMENT_CSS}
        .center { text-align: center; }
        .bold { font-weight: 600; }
        .large { font-size: 14px; font-weight: 600; }
        .divider { border-top: 1px dashed #000; margin: 1.5mm 0; }
        .row { display: flex; justify-content: space-between; margin: 0; gap: 2mm; line-height: 1.2; }
        .row span:last-child { text-align: right; white-space: nowrap; }
        .section-title { text-align: center; font-weight: 600; margin: 1mm 0; }
        .final { border-top: 1px solid #000; padding-top: 1px; margin-top: 1px; font-size: 14px; font-weight: 600; }
      </style>
    </head>
    <body>
      ${firmHeaderHtml}
      <div class="center bold large">Z RAPORU</div>
      <div class="divider"></div>
      <div class="row"><span>Tarih:</span><span class="bold">${escHtml(report.dateLabel)}</span></div>
      <div class="row"><span>Saat:</span><span>${formatPrintTime(new Date())}</span></div>
      ${cashier ? `<div class="row"><span>Kasiyer:</span><span>${cashier}</span></div>` : ''}
      <div class="divider"></div>
      <div class="section-title">SATIŞ ÖZETİ</div>
      <div class="row"><span>Toplam İşlem:</span><span>${report.totalSales}</span></div>
      <div class="row"><span>Brüt Satış:</span><span>${formatNumber(report.amountBeforeDiscount, 2, false)}</span></div>
      <div class="row"><span>İndirim (-):</span><span>${formatNumber(report.totalDiscount, 2, false)}</span></div>
      <div class="row"><span>İade (-):</span><span>${formatNumber(report.refundAmount, 2, false)}</span></div>
      <div class="row"><span>İptal Adet:</span><span>${report.canceledSales}</span></div>
      <div class="row"><span>İlk Fiş:</span><span>${escHtml(report.firstSale)}</span></div>
      <div class="row"><span>Son Fiş:</span><span>${escHtml(report.lastSale)}</span></div>
      <div class="divider"></div>
      <div class="section-title">TAHSİLAT KIRILIMI</div>
      <div class="row"><span>Nakit (${payments.cashCount}):</span><span>${formatNumber(report.cashAmount, 2, false)}</span></div>
      <div class="row"><span>Kart (${payments.cardCount}):</span><span>${formatNumber(report.cardAmount, 2, false)}</span></div>
      <div class="row"><span>Veresiye/Cari (${payments.creditCount}):</span><span>${formatNumber(report.creditAmount, 2, false)}</span></div>
      <div class="row"><span>Diğer (${payments.otherCount}):</span><span>${formatNumber(report.otherAmount, 2, false)}</span></div>
      <div class="row final"><span>TOPLAM TAHSİLAT</span><span>${formatNumber(posZCollectedAmount(report), 2, false)}</span></div>
      ${cashierRowsHtml}
      ${
        options?.openingCash != null
          ? `
      <div class="divider"></div>
      <div class="section-title">KASA</div>
      <div class="row"><span>Açılış:</span><span>${formatNumber(options.openingCash, 2, false)}</span></div>
      <div class="row"><span>Nakit Tahsilat:</span><span>${formatNumber(report.cashAmount, 2, false)}</span></div>
      ${
        options.actualCash != null
          ? `<div class="row"><span>Sayılan:</span><span>${formatNumber(options.actualCash, 2, false)}</span></div>`
          : ''
      }
      `
          : ''
      }
      <div class="divider"></div>
      <div class="center" style="font-size:12px;color:#000;font-weight:500;">EXFIN POS Z Raporu</div>
    </body>
    </html>
  `;

  const printWindow = window.open('', '_blank', 'width=400,height=700');
  if (!printWindow) return;
  printWindow.document.write(reportHTML);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => {
    printWindow.print();
    printWindow.close();
  }, 300);
}
