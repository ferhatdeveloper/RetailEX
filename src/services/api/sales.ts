/**
 * Sales API - Dynamic Public Tables Implementation
 * Uses: rex_FIRM_PERIOD_sales, rex_FIRM_PERIOD_sale_items
 */

import { postgres, ERP_SETTINGS } from '../postgres';
import { SQL_COUNTABLE_SALE_STATUS_PLAIN } from '../../utils/saleInvoiceStatus';
import type { Sale, SaleItem } from '../../core/types/models';
import type { Invoice } from '../../core/types';

import { invoicesAPI } from './invoices';
import { batchCalculateFIFOCost } from '../../hooks/useFIFOCost';
import { fetchKasalar, createKasaIslemi, type KasaIslemi } from './kasa';
import { normalizeWeightProductQuantity, resolveStockQuantityFromLine } from '../../utils/scaleQuantity';
import { normalizePaymentMethodBucket, paymentMethodImpliesCustomerDebt } from '../../utils/paymentMethodUtils';
import { paymentMethodForCollectedSplit } from '../../utils/saleCollectedAmounts';
import { dbItemTypeToInvoiceLine } from '../../utils/invoiceLineType';
import {
  currentLoginUserId,
  isPlaceholderDeviceName,
  resolveWriteCashierName,
  sanitizeStoredCashierName,
} from '../../utils/loginCashierName';
import {
  isSalesReturnFiche,
  isServiceLineType,
  isUuidText,
  PURCHASE_RETURN_TRCODE,
  restServiceUnitCost,
  SALES_RETURN_TRCODES,
} from '../../utils/lastPurchaseCostSql';
import {
  assembleDailySalesDetailRows,
  widenDailyReportQueryRange,
} from '../../utils/dailySalesDetailRows';

function positiveUnitCost(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Satış kalemi. Hizmet SMM birimi `unit_cost`; doluysa sıfır yazılmaz. */
function mapSaleItemRow(item: any): SaleItem {
  const code = item.item_code != null ? String(item.item_code).trim() : '';
  return {
    productId: item.product_id != null ? String(item.product_id) : code,
    productName: item.item_name || '',
    productCode: code || undefined,
    quantity: Number(item.quantity || 0),
    price: Number(item.unit_price || 0),
    discount: Number(item.discount_rate || 0),
    total: Number(item.total_amount || item.net_amount || 0),
    unit: item.unit || 'Adet',
    lineType: dbItemTypeToInvoiceLine(item.item_type ?? item.type),
    cost: positiveUnitCost(item.unit_cost),
  };
}

/**
 * Satır unit_cost boşsa Kar-Zarar hizmet zincirinin kart adımı.
 * Satır birimi doluysa dokunulmaz. Sorgu düşerse kalemler yerinde kalır.
 */
async function fillServiceCardUnitCosts(sales: Sale[]): Promise<void> {
  const pending: SaleItem[] = [];
  const ids: string[] = [];
  const codes: string[] = [];
  for (const sale of sales) {
    for (const item of sale.items || []) {
      if (positiveUnitCost(item.cost) > 0) continue;
      if (!isServiceLineType(item.lineType)) continue;
      pending.push(item);
      const pid = String(item.productId || '').trim();
      if (isUuidText(pid)) ids.push(pid);
      const code = String(item.productCode || '').trim();
      if (code && !isUuidText(code)) codes.push(code);
    }
  }
  if (pending.length === 0) return;

  const purchaseById = new Map<string, number>();
  const purchaseByCode = new Map<string, number>();
  const beautyById = new Map<string, number>();

  if (ids.length > 0 || codes.length > 0) {
    try {
      const { rows } = await postgres.query<{ id: string; code: string; purchase_price: number | string }>(
        `SELECT id::text AS id, COALESCE(code, '') AS code, purchase_price
           FROM services
          WHERE ($1::uuid[] IS NOT NULL AND id = ANY($1::uuid[]))
             OR ($2::text[] IS NOT NULL AND NULLIF(TRIM(code), '') = ANY($2::text[]))`,
        [ids.length > 0 ? ids : null, codes.length > 0 ? codes : null],
      );
      for (const row of rows || []) {
        const price = positiveUnitCost(row.purchase_price);
        if (!(price > 0)) continue;
        if (row.id) purchaseById.set(String(row.id), price);
        const code = String(row.code || '').trim();
        if (code) purchaseByCode.set(code, price);
      }
    } catch (e) {
      console.warn('[SalesAPI] hizmet alış fiyatı okunamadı:', e);
    }
  }

  if (ids.length > 0) {
    try {
      const { rows } = await postgres.query<{ id: string; cost_price: number | string }>(
        `SELECT id::text AS id, cost_price
           FROM beauty_services
          WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      for (const row of rows || []) {
        const price = positiveUnitCost(row.cost_price);
        if (price > 0 && row.id) beautyById.set(String(row.id), price);
      }
    } catch (e) {
      console.warn('[SalesAPI] güzellik hizmet maliyeti okunamadı:', e);
    }
  }

  for (const item of pending) {
    const pid = String(item.productId || '').trim();
    const code = String(item.productCode || '').trim();
    const unit = restServiceUnitCost({
      lineUnitCost: item.cost,
      purchasePrice: (pid && purchaseById.get(pid)) || (code && purchaseByCode.get(code)) || 0,
      beautyCostPrice: pid ? beautyById.get(pid) : 0,
    });
    if (unit > 0) item.cost = unit;
  }
}

async function enrichSalesWithLineItems(sales: Sale[]): Promise<Sale[]> {
  if (!sales.length) return sales;
  const ids = sales.map((s) => s.id).filter(Boolean);
  if (!ids.length) return sales;

  try {
    const { rows } = await postgres.query(
      `SELECT * FROM sale_items WHERE invoice_id = ANY($1::uuid[])`,
      [ids],
    );
    const byInvoice = new Map<string, any[]>();
    for (const row of rows) {
      const key = String(row.invoice_id);
      if (!byInvoice.has(key)) byInvoice.set(key, []);
      byInvoice.get(key)!.push(row);
    }
    const enriched = sales.map((sale) => {
      const rawItems = byInvoice.get(sale.id) || [];
      const items: SaleItem[] = rawItems.map((item: any) => mapSaleItemRow(item));
      return { ...sale, items };
    });
    await fillServiceCardUnitCosts(enriched);
    return enriched;
  } catch (e) {
    console.warn('[SalesAPI] enrichSalesWithLineItems failed:', e);
    return sales;
  }
}

/** Verilen hizmet (trcode 9). Alınan hizmet ve sipariş belgeleri dönmez. */
async function fetchVerilenHizmetSales(startDate: string, endDate: string): Promise<Sale[]> {
  try {
    const pageSize = 5000;
    const all: Sale[] = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages) {
      const result = await invoicesAPI.getPaginated({
        page,
        startDate,
        endDate,
        invoiceCategory: 'Hizmet',
        pageSize,
      });
      const verilen = result.data.filter((inv) => {
        const tc = Number((inv as { trcode?: number }).trcode ?? inv.invoice_type ?? 0);
        return tc === 9;
      });
      all.push(...verilen.map(mapInvoiceToSale));
      totalPages = Math.max(1, result.totalPages || 1);
      if (!result.data.length) break;
      page += 1;
    }
    return enrichSalesWithLineItems(all);
  } catch (error) {
    console.error('[SalesAPI] verilen hizmet alınamadı:', error);
    return [];
  }
}

export const salesAPI = {
  /**
   * Create new sale
   * Uses invoicesAPI to ensure consistency with UniversalInvoiceForm
   *
   * `opts.skipInvoice` artık yoksayılır (04.10.2026 güncel karar):
   * "Fişsiz avans" modunda POSPaymentModal `onAvansRecorded` callback'i
   * tetikler → `recordAdvance` avans + cari + kasa + stok rezervasyonu
   * yazar. Parent (MarketPOS.handlePaymentComplete) `skipInvoice === true`
   * ise `onSaleComplete` çağırmaz, dolayısıyla `salesAPI.create` hiç
   * çağrılmaz. Parametre imzası geriye uyumlu tutulur.
   */
  async create(sale: Omit<Sale, 'id'>, _opts?: { skipInvoice?: boolean }): Promise<Sale | null> {
    try {
      if (import.meta.env.DEV) {
        console.log('[SalesAPI] Creating sale via invoicesAPI...', sale?.receiptNumber);
      }

      // Boş cashier guard — loginCashierName artık hardcoded fallback döndürmüyor.
      // MarketPOS ödeme tıklamasında kasiyer boşsa Personel Değiştir modali açıp
      // ödemeyi durduruyor; burada da boş cashier ile fiş yazılmasını engelle.
      const resolvedCashier = resolveWriteCashierName(sale.cashier);
      if (!resolvedCashier.trim()) {
        const msg = '[SalesAPI] cashier boş — fiş yazılmadı. Kasiyer seçilmeden ödeme tamamlanamaz.';
        console.error(msg, { receiptNumber: sale?.receiptNumber });
        throw new Error('Kasiyer seçilmeden satış tamamlanamaz');
      }

      const firmNr = sale.firmNr || ERP_SETTINGS.firmNr;
      const periodNr = sale.periodNr || ERP_SETTINGS.periodNr;

      // 1. Calculate Costs (FIFO) — stok miktarı (baseQuantity / normalize)
      const itemsForFIFO = sale.items.map(item => ({
        productId: item.productId,
        productCode: item.productId,
        quantity: resolveStockQuantityFromLine(item),
      })).filter(i => i.productId);

      let costMap = new Map<string, { unitCost: number; totalCost: number; available: boolean }>();

      const tFifo = import.meta.env.DEV ? '[SalesAPI] FIFOCost' : '';
      if (import.meta.env.DEV) console.time(tFifo);
      try {
        costMap = await batchCalculateFIFOCost({
          items: itemsForFIFO,
          firmaId: firmNr.toString(),
          donemId: periodNr.toString()
        });
      } catch (costError) {
        console.warn('[SalesAPI] Cost calculation failed, proceeding with zero cost:', costError);
      }
      if (import.meta.env.DEV) console.timeEnd(tFifo);

      // 2. Map Sale items to Invoice items with cost info
      const invoiceItems = sale.items.map(item => {
        const costInfo = costMap.get(item.productId || '');
        const unitCost = costInfo?.unitCost || 0;
        const totalCost = costInfo?.totalCost || 0;
        const netAmount = item.total || 0;
        const grossProfit = netAmount - totalCost;
        const unit = item.unit || 'Adet';
        const multiplier = item.multiplier || 1;
        const quantity = normalizeWeightProductQuantity(Number(item.quantity), unit);
        const baseQuantity = resolveStockQuantityFromLine({ ...item, quantity, unit, multiplier });

        return {
          productId: item.productId,
          code: item.productId,
          productName: item.productName,
          description: item.productName,
          quantity,
          unit,
          multiplier,
          baseQuantity,
          unitPrice: item.price,
          price: item.price,
          discount: item.discount,
          total: item.total ?? (quantity * item.price - (item.discount || 0)),
          netAmount: item.total ?? (quantity * item.price - (item.discount || 0)),
          unitCost,
          totalCost,
          grossProfit,
          type: item.lineType ?? (item as { type?: string }).type,
        };
      });

      // 3. Construct Invoice Data
      // MarketPOS sales are "Retail Invoices" -> fiche_type: 'sales_invoice', trcode: 7 (Retail) or 8 (Wholesale)
      // Usually POS is Retail (7). UniversalInvoiceForm uses category 'Satis' -> trcode 8 by default in InvoicesAPI if not specified? 
      // InvoicesAPI: if trcode=0, Satis -> 8. 
      // We should explicitly set trcode to 7 (Retail Sales Invoice) for POS if that's the distinction we want, or 8.
      // Let's stick to 7 for POS.

      const totalCost = invoiceItems.reduce((sum, item) => sum + item.totalCost, 0);
      const totalGrossProfit = invoiceItems.reduce((sum, item) => sum + item.grossProfit, 0);
      const profitMargin = sale.total > 0 ? (totalGrossProfit / sale.total) * 100 : 0;

      // Safety fallback for receiptNumber to prevent "undefined" in DB
      const finalReceiptNumber = sale.receiptNumber ||
        `SAL-${new Date().getTime()}-${Math.floor(Math.random() * 1000)}`;

      const invoiceData: any = {
        invoice_no: finalReceiptNumber,
        invoice_date: sale.date,
        invoice_type: 7, // Retail Sales Invoice
        invoice_category: 'Satis', // Category
        customer_id: sale.customerId || undefined,
        customer_name: sale.customerName || 'Peşin Müşteri',
        subtotal: sale.subtotal,
        discount: sale.discount,
        tax: sale.tax || 0,
        total_amount: sale.total,
        total: sale.total,
        total_cost: totalCost,
        gross_profit: totalGrossProfit,
        profit_margin: profitMargin,
        // paidAmount: peşinat + nakit + kart. Veresiye kısmı ayrı cash_lines'a
        // yazılır (CH_TAHSILAT); burada fiş başlığında veresiye düşülmez.
        // paymentRows henüz hesaplanmadı; aşağıda sonradan set edilecek.
        paidAmount: 0,

        // Metadata
        firma_id: firmNr,
        donem_id: periodNr,

        payment_method: sale.paymentMethod || 'Nakit',
        cashier: resolvedCashier,
        created_by_user_id: sale.userId || currentLoginUserId(),
        status: 'completed', // POS sales are completed immediately
        notes: sale.notes || 'MarketPOS Satışı',
        store_id: sale.storeId && !isPlaceholderDeviceName(sale.storeId) ? sale.storeId : undefined,

        items: invoiceItems
      };

      // Karma ödeme: veresiye + nakit/kart → faturayı veresiye yaz, peşin kısmı için anında CH_TAHSILAT
      const paymentRows = Array.isArray((sale as any).payments) ? (sale as any).payments : [];
      if (paymentRows.length > 0) {
        const existingHf = (((sale as any).header_fields as Record<string, unknown>) || {});
        // Bug fix 2026-10-13: payment.amount her zaman PEŞİN ÖDENEN (net) kısım
        // olmalı, brüt Ciro DEĞİL. Bazı caller'lar (eski BeautyPOS/MarketPOS
        // akışları) `payment.amount` olarak brüt tutar gönderiyordu; bu durumda
        // `Σ(payments) > sale.total` oluyor ve iskonto veresiye gibi yansıyordu
        // (Bug aqua 12-13.10.2026: 120k brüt + 35k iskonto + 85k ödenen →
        // payment.amount=120k → split fonksiyonu kalan 35k veresiye sayıyordu).
        //
        // Çözüm: caller'ın gönderdiği `payment.amount` toplamı `sale.total`'ı
        // aşıyorsa, her satırı oransal küçülterek `sale.total` sınırına çek
        // (BUE 12.10.2026: 120k brüt → 85k net; cashPortion=85k).
        const saleTotal = Math.max(0, Number(sale.total ?? 0));
        const paymentSumRaw = paymentRows.reduce(
          (s: number, p: { amount?: unknown }) => s + Math.abs(Number(p?.amount) || 0),
          0,
        );
        const overflow = paymentSumRaw > saleTotal + 1e-6 && saleTotal > 0;
        const scale = overflow ? saleTotal / paymentSumRaw : 1;
        invoiceData.header_fields = {
          ...existingHf,
          // invoicesAPI karma peşin CH_TAHSILAT yazmasın — POS tahsilatı sales.ts yazar
          source: existingHf.source ?? 'pos',
          payments: paymentRows.map((p: { method?: string; amount?: number; currency?: string; cash_register_id?: string | null }) => ({
            method: String(p.method || 'cash'),
            // Oransal küçültme (overflow=true ise brüt→net dönüşümü)
            amount: Math.round((Number(p.amount) || 0) * scale * 100) / 100,
            currency: p.currency || 'IQD',
            cash_register_id: p.cash_register_id ?? null,
          })),
        };
      }
      let cashPortion = 0;
      let cardPortion = 0;
      let veresiyePortion = 0;
      if (paymentRows.length > 0) {
        for (const p of paymentRows) {
          const amt = Math.abs(Number(p.amount) || 0);
          if (!amt) continue;
          let method = String(p.method || '').toLowerCase();
          if (method === 'gateway') method = 'card';
          if (paymentMethodImpliesCustomerDebt(method) || method === 'credit') veresiyePortion += amt;
          else if (method === 'card' || method === 'kart') cardPortion += amt;
          else cashPortion += amt;
        }
      }
      const hasMixedWithCredit = veresiyePortion > 0 && (cashPortion > 0 || cardPortion > 0);
      if (hasMixedWithCredit) {
        invoiceData.payment_method = 'veresiye';
      }

      // paid_amount: paymentRows varsa Σ(cash+card); yoksa tek ödeme modunda
      // tam tutar (peşin). Veresiye kısmı burada YOK.
      // net_amount mantığı: brüt=net (KDV=0, indirim=0 varsayımı). Peşinat
      // başlığa değil, ayrı cash_lines'a yazılır — başlıkta düşülmez.
      const computedPaidAmount =
        paymentRows.length > 0
          ? cashPortion + cardPortion
          : Number(sale.total || 0);
      invoiceData.paidAmount = Number(computedPaidAmount.toFixed(2));
      // net_amount: invoice.subtotal ile aynı (KDV=0, indirim başlıkta).
      // Eski kodda peşinat düşülmüş gibi yazılıyordu; bu yanlış.
      invoiceData.net_amount = Number(sale.subtotal || sale.total || 0);

      const tInv = import.meta.env.DEV ? '[SalesAPI] InvoicesAPI_Create' : '';
      if (import.meta.env.DEV) console.time(tInv);
      const savedInvoice = await invoicesAPI.create(invoiceData);

      if (!savedInvoice) throw new Error("Sale creation failed via InvoicesAPI");
      if (import.meta.env.DEV) console.timeEnd(tInv);

      if (import.meta.env.DEV) console.log('[SalesAPI] Sale created successfully:', savedInvoice.id);

      // 6. Kasa / kısmi tahsilat
      // - Saf nakit: KASA_GIRIS (tam tutar)
      // - Karma veresiye+peşin: CH_TAHSILAT (peşin kısım) + KASA_GIRIS (nakit kısım)
      const settledNonCredit = cashPortion + cardPortion;
      const needsCashIn =
        sale.paymentMethod === 'cash' ||
        (hasMixedWithCredit && cashPortion > 0) ||
        (!hasMixedWithCredit && cashPortion > 0 && veresiyePortion === 0);

      const createRegisterTx = async (
        islemTipi: 'KASA_GIRIS' | 'CH_TAHSILAT',
        tutar: number,
        aciklamaSuffix: string,
        preferredKasaId?: string | null,
      ) => {
        if (tutar <= 0) return;
        if (islemTipi === 'CH_TAHSILAT' && !sale.customerId) {
          console.warn('[SalesAPI] CH_TAHSILAT skipped — customerId missing');
          return;
        }
        let targetKasaId =
          (preferredKasaId && String(preferredKasaId).trim()) ||
          ERP_SETTINGS.selected_cash_registers?.[0];
        if (!targetKasaId) {
          const kasalar = await fetchKasalar({ firm_nr: String(firmNr), aktif: true });
          if (kasalar.length > 0) targetKasaId = kasalar[0].id;
        }
        if (!targetKasaId) {
          console.warn('[SalesAPI] No active cash register found for', islemTipi);
          return;
        }
        const kasaAciklama = String(sale.notes || '').includes('GüzellikPOS')
          ? `Güzellik Satışı - ${sale.receiptNumber}${aciklamaSuffix}`
          : `Market Satışı - ${sale.receiptNumber}${aciklamaSuffix}`;

        let cariKodu: string | undefined;
        let cariUnvan = sale.customerName || undefined;
        if (islemTipi === 'CH_TAHSILAT' && sale.customerId) {
          try {
            const { resolveCanonicalCariAccountId } = await import('./cariAccountResolve');
            const canon = await resolveCanonicalCariAccountId(String(sale.customerId));
            if (canon.code) cariKodu = String(canon.code);
            if (!cariUnvan) {
              const { rows } = await postgres.query<{ name?: string }>(
                `SELECT name FROM customers WHERE id = $1::uuid LIMIT 1`,
                [canon.id || sale.customerId],
              );
              if (rows[0]?.name) cariUnvan = String(rows[0].name);
            }
          } catch (cariLookupErr) {
            console.warn('[SalesAPI] Cari kod/unvan lookup failed:', cariLookupErr);
          }
        }

        const islem: KasaIslemi = {
          firma_id: String(firmNr),
          kasa_id: targetKasaId,
          islem_no: sale.receiptNumber,
          islem_tarihi: sale.date || new Date().toISOString(),
          islem_tipi: islemTipi,
          tutar,
          islem_aciklamasi: kasaAciklama,
          cari_hesap_id: sale.customerId || undefined,
          cari_hesap_kodu: cariKodu,
          cari_hesap_unvani: cariUnvan || (islemTipi === 'CH_TAHSILAT' ? 'Peşin Müşteri' : undefined),
          doviz_kodu: 'YEREL',
          dovizli_tutar: 0,
          target_register_id: undefined,
          cashier: resolvedCashier,
          created_by_user_id: sale.userId || currentLoginUserId(),
        };
        await createKasaIslemi(islem);
      };

      const prepaidKasaId = (() => {
        for (const p of paymentRows) {
          const method = String(p.method || '').toLowerCase();
          if (paymentMethodImpliesCustomerDebt(method) || method === 'credit' || method === 'veresiye') {
            continue;
          }
          const kid = p.cash_register_id != null ? String(p.cash_register_id).trim() : '';
          if (kid) return kid;
        }
        return null;
      })();

      try {
        if (hasMixedWithCredit && settledNonCredit > 0 && sale.customerId) {
          // Veresiye fatura tam tutarı borç yazdı; peşin kısmı tahsilat ile düş
          await createRegisterTx('CH_TAHSILAT', settledNonCredit, ' (kısmi tahsilat)', prepaidKasaId);
          if (cashPortion > 0) {
            // CH_TAHSILAT kasaya girmez; nakit kısmı için ayrıca KASA_GIRIS
            // Not: CH_TAHSILAT zaten kasa sign=+1 yapıyor createKasaIslemi içinde — çift yazmamak için
            // yalnızca kart+veresiye karışımında ekstra KASA_GIRIS gerekmez.
            // createKasaIslemi CH_TAHSILAT → kasa bakiyesi artar. Nakit için yeterli.
          }
        } else if (sale.paymentMethod === 'cash' || (needsCashIn && !hasMixedWithCredit)) {
          await createRegisterTx('KASA_GIRIS', sale.total, '', prepaidKasaId);
        }
      } catch (kasaError) {
        console.error('[SalesAPI] Failed to create cash transaction:', kasaError);
      }

      // Veresiye cari borcu: invoicesAPI.create içinde (paymentMethodImpliesCustomerDebt) tek kez güncellenir — burada tekrarlanmaz.

      // 5. Map back to Sale
      return {
        ...sale,
        id: savedInvoice.id,
        paymentMethod: hasMixedWithCredit ? 'veresiye' : sale.paymentMethod,
        status: 'completed'
      } as Sale;

    } catch (error: any) {
      console.error('[SalesAPI] create failed:', error);
      throw new Error(error.message || 'Satış kaydedilemedi');
    }
  },

  /**
   * POS iade — müşteri iade faturası (trcode 3, kategori Iade)
   */
  async createReturn(params: {
    originalReceiptNumber?: string;
    returnNumber: string;
    date: string;
    customerId?: string;
    customerName?: string;
    cashier: string;
    firmNr?: string;
    periodNr?: string;
    storeId?: string;
    paymentMethod?: string;
    returnReason?: string;
    items: Array<{
      productId: string;
      productName: string;
      productCode?: string;
      barcode?: string;
      quantity: number;
      price: number;
      unit?: string;
      multiplier?: number;
      variant?: SaleItem['variant'];
    }>;
  }): Promise<Sale | null> {
    try {
      const firmNr = params.firmNr || ERP_SETTINGS.firmNr;
      const periodNr = params.periodNr || ERP_SETTINGS.periodNr;

      // Boş cashier guard (iade için) — fiş yazılmamalı.
      const resolvedReturnCashier = resolveWriteCashierName(params.cashier);
      if (!resolvedReturnCashier.trim()) {
        const msg = '[SalesAPI] createReturn cashier boş — iade fişi yazılmadı.';
        console.error(msg, { returnNumber: params?.returnNumber });
        throw new Error('Kasiyer seçilmeden iade tamamlanamaz');
      }

      const invoiceItems = params.items.map((item) => {
        const unit = item.unit || 'Adet';
        const multiplier = item.multiplier || 1;
        const quantity = normalizeWeightProductQuantity(Number(item.quantity), unit);
        const baseQuantity = resolveStockQuantityFromLine({ ...item, quantity, unit, multiplier });
        const lineTotal = quantity * item.price;

        return {
          productId: item.productId,
          code: item.productId,
          productName: item.productName,
          description: item.productName,
          quantity,
          unit,
          multiplier,
          baseQuantity,
          unitPrice: item.price,
          price: item.price,
          discount: 0,
          total: lineTotal,
          netAmount: lineTotal,
          unitCost: 0,
          totalCost: 0,
          grossProfit: 0,
        };
      });

      const subtotal = invoiceItems.reduce((sum, row) => sum + row.total, 0);
      const reasonNote = params.returnReason
        ? `POS İade — ${params.returnReason}${params.originalReceiptNumber ? ` (Fiş: ${params.originalReceiptNumber})` : ''}`
        : `POS İade${params.originalReceiptNumber ? ` — Fiş: ${params.originalReceiptNumber}` : ''}`;

      const invoiceData: any = {
        invoice_no: params.returnNumber,
        invoice_date: params.date,
        invoice_type: 3,
        invoice_category: 'Iade',
        customer_id: params.customerId || undefined,
        customer_name: params.customerName || 'Peşin Müşteri',
        subtotal,
        discount: 0,
        tax: 0,
        total_amount: subtotal,
        total: subtotal,
        firma_id: firmNr,
        donem_id: periodNr,
        payment_method: params.paymentMethod || 'Nakit',
        cashier: resolvedReturnCashier,
        created_by_user_id: currentLoginUserId(),
        status: 'completed',
        notes: reasonNote,
        store_id: params.storeId && !isPlaceholderDeviceName(params.storeId) ? params.storeId : undefined,
        items: invoiceItems,
      };

      const savedInvoice = await invoicesAPI.create(invoiceData);
      if (!savedInvoice) throw new Error('İade faturası oluşturulamadı');

      if (params.paymentMethod === 'cash' || !params.paymentMethod) {
        try {
          let targetKasaId = ERP_SETTINGS.selected_cash_registers?.[0];
          if (!targetKasaId) {
            const kasalar = await fetchKasalar({ firm_nr: String(firmNr), aktif: true });
            if (kasalar.length > 0) targetKasaId = kasalar[0].id;
          }
          if (targetKasaId && subtotal > 0) {
            const islem: KasaIslemi = {
              firma_id: String(firmNr),
              kasa_id: targetKasaId,
              islem_no: params.returnNumber,
              islem_tarihi: params.date || new Date().toISOString(),
              islem_tipi: 'KASA_CIKIS',
              tutar: subtotal,
              islem_aciklamasi: `POS İade — ${params.returnNumber}`,
              cari_hesap_id: params.customerId || undefined,
              cari_hesap_unvani: params.customerName || 'Peşin Müşteri',
              doviz_kodu: 'YEREL',
              dovizli_tutar: 0,
              cashier: resolvedReturnCashier,
              created_by_user_id: currentLoginUserId(),
            };
            await createKasaIslemi(islem);
          }
        } catch (kasaError) {
          console.warn('[SalesAPI] Return cash transaction failed:', kasaError);
        }
      }

      return {
        id: savedInvoice.id || `RETURN-${Date.now()}`,
        receiptNumber: params.returnNumber,
        date: params.date,
        customerId: params.customerId,
        customerName: params.customerName,
        items: params.items.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          productCode: item.productCode,
          barcode: item.barcode,
          quantity: item.quantity,
          unit: item.unit,
          multiplier: item.multiplier,
          price: item.price,
          discount: 0,
          total: item.quantity * item.price,
          variant: item.variant,
        })),
        subtotal: -subtotal,
        discount: 0,
        total: -subtotal,
        paymentMethod: params.paymentMethod || 'cash',
        status: 'return',
        notes: reasonNote,
        cashier: resolveWriteCashierName(params.cashier),
        userId: currentLoginUserId(),
        firmNr: String(firmNr),
        periodNr: String(periodNr),
        storeId: params.storeId && !isPlaceholderDeviceName(params.storeId) ? params.storeId : undefined,
      } as Sale;
    } catch (error: any) {
      console.error('[SalesAPI] createReturn failed:', error);
      throw new Error(error.message || 'İade kaydedilemedi');
    }
  },

  /**
   * Get all sales
   */
  async getAll(limit: number = 100): Promise<Sale[]> {
    try {
      const [salesResult, returnsResult] = await Promise.all([
        invoicesAPI.getPaginated({
          page: 1,
          pageSize: limit,
          invoiceCategory: 'Satis',
        }),
        invoicesAPI.getPaginated({
          page: 1,
          pageSize: limit,
          invoiceCategory: 'Iade',
          invoiceType: 3,
        }),
      ]);

      const merged = [
        ...salesResult.data.map(mapInvoiceToSale),
        ...returnsResult.data.filter((inv) => !isPurchaseReturnInvoice(inv)).map(mapInvoiceToSale),
      ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      // Liste fişi kalemsiz gelir. Dashboard kârı satır unit_cost olmadan satışa eşitlenir.
      return enrichSalesWithLineItems(merged.slice(0, limit));
    } catch (error) {
      console.error('[SalesAPI] getAll failed:', error);
      return [];
    }
  },

  /**
   * Get sale by ID
   */
  async getById(id: string): Promise<Sale | null> {
    try {
      const invoice = await invoicesAPI.getById(id);
      if (!invoice) return null;
      return mapInvoiceToSale(invoice);
    } catch (error) {
      console.error('[SalesAPI] getById failed:', error);
      return null;
    }
  },

  /**
   * Get sales by date range
   */
  async getByDateRange(
    startDate: string,
    endDate: string,
    opts?: { includeCancelled?: boolean },
  ): Promise<Sale[]> {
    try {
      const includeCancelled = opts?.includeCancelled === true;
      const fetchCategory = async (
        invoiceCategory: 'Satis' | 'Iade',
        invoiceType?: number,
      ): Promise<Sale[]> => {
        const pageSize = 5000;
        const all: Sale[] = [];
        let page = 1;
        let totalPages = 1;
        while (page <= totalPages) {
          const result = await invoicesAPI.getPaginated({
            page,
            startDate,
            endDate,
            invoiceCategory,
            invoiceType,
            pageSize,
            includeCancelled,
          });
          all.push(
            ...result.data
              .filter((inv) => invoiceCategory !== 'Iade' || !isPurchaseReturnInvoice(inv))
              .map(mapInvoiceToSale),
          );
          totalPages = Math.max(1, result.totalPages || 1);
          if (!result.data.length) break;
          page += 1;
        }
        return all;
      };

      const [sales, returns] = await Promise.all([
        fetchCategory('Satis'),
        fetchCategory('Iade', 3),
      ]);

      const merged = [...sales, ...returns].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      );
      return enrichSalesWithLineItems(merged);
    } catch (error) {
      console.error('[SalesAPI] getByDateRange failed:', error);
      return [];
    }
  },

  /**
   * Günlük rapor fişleri. Satış, satış iadesi ve verilen hizmet (trcode 9).
   * Alınan hizmet (trcode 4) bu listeye girmez.
   * Sorgu bir gün genişler; ekran yerel takvim gününe göre keser.
   * Kimlik bir kez durur. Fiş numarası eski satırı ezmez.
   */
  async getForDailyReport(
    startDate: string,
    endDate: string,
    opts?: { includeCancelled?: boolean },
  ): Promise<Sale[]> {
    try {
      const span = widenDailyReportQueryRange(startDate, endDate);
      const [base, verilen] = await Promise.all([
        this.getByDateRange(span.from, span.to, opts),
        fetchVerilenHizmetSales(span.from, span.to),
      ]);
      return assembleDailySalesDetailRows([...base, ...verilen]);
    } catch (error) {
      console.error('[SalesAPI] getForDailyReport failed:', error);
      return [];
    }
  },

  /**
   * Ciro için sadece satış faturaları (iade Hariç).
   *
   * Bug 29 follow-up — Ciro kök neden:
   * - `getByDateRange` iade satırlarını döner (negatif `Sale.total`)
   * - PeriodSummaryReport.aggregateSales ise iade için Ciro'dan iki kez
   *   düşüyordu (önce negatifi topla, sonra absTotal düş). Bu double-counting
   *   Ciro'yu hatalı azaltıyordu (örn. 3.315.370 → 2.173.250).
   * - Ciro raporları (period summary, partner period net, hizmet bazlı rapor)
   *   için **yalnızca Satis kategorisi** döndürülür; iade ayrıca
   *   `getCustomerReturnsByDateRange` üzerinden alınabilir.
   * - POS Z raporu, katalog, müşteri bazlı raporlar **mevcut** iade-dahil
   *   davranışa bağlıdır — bu yüzden `getByDateRange` korunur.
   */
  async getSalesOnlyByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Sale[]> {
    try {
      const pageSize = 5000;
      const all: Sale[] = [];
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages) {
        const result = await invoicesAPI.getPaginated({
          page,
          startDate,
          endDate,
          invoiceCategory: 'Satis',
          pageSize,
        });
        all.push(...result.data.map(mapInvoiceToSale));
        totalPages = Math.max(1, result.totalPages || 1);
        if (!result.data.length) break;
        page += 1;
      }
      return enrichSalesWithLineItems(all);
    } catch (error) {
      console.error('[SalesAPI] getSalesOnlyByDateRange failed:', error);
      return [];
    }
  },

  /**
   * Müşteri satış iadeleri (trcode 2/3 veya return_invoice).
   * Alış iadesi (trcode 6) dönmez. Tutar mapInvoiceToSale içinde eksi işaretlenir.
   */
  async getCustomerReturnsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Sale[]> {
    try {
      const pageSize = 5000;
      const all: Sale[] = [];
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages) {
        const result = await invoicesAPI.getPaginated({
          page,
          startDate,
          endDate,
          invoiceCategory: 'Iade',
          pageSize,
        });
        all.push(
          ...result.data
            .filter((inv) => isCustomerSalesReturnInvoice(inv))
            .map(mapInvoiceToSale),
        );
        totalPages = Math.max(1, result.totalPages || 1);
        if (!result.data.length) break;
        page += 1;
      }
      return enrichSalesWithLineItems(all);
    } catch (error) {
      console.error('[SalesAPI] getCustomerReturnsByDateRange failed:', error);
      return [];
    }
  },

  /** Hizmet Bazlı Rapor — perakende / market / restoran: satış + hizmet faturaları */
  async getServiceBreakdownSource(
    startDate: string,
    endDate: string,
  ): Promise<{ sales: Sale[]; hizmetSaleIds: Set<string> }> {
    try {
      const pageSize = 5000;
      const fetchHizmet = async (): Promise<Sale[]> => {
        const all: Sale[] = [];
        let page = 1;
        let totalPages = 1;
        while (page <= totalPages) {
          const result = await invoicesAPI.getPaginated({
            page,
            startDate,
            endDate,
            invoiceCategory: 'Hizmet',
            pageSize,
          });
          const mapped = result.data.map(mapInvoiceToSale);
          all.push(...(await enrichSalesWithLineItems(mapped)));
          totalPages = Math.max(1, result.totalPages || 1);
          if (!result.data.length) break;
          page += 1;
        }
        return all;
      };

      const [salesRows, hizmetRows] = await Promise.all([
        this.getByDateRange(startDate, endDate),
        fetchHizmet(),
      ]);

      const hizmetSaleIds = new Set(hizmetRows.map((s) => s.id).filter(Boolean));
      const byId = new Map<string, Sale>();
      for (const s of [...salesRows, ...hizmetRows]) {
        if (s.id && !byId.has(s.id)) byId.set(s.id, s);
      }
      return { sales: [...byId.values()], hizmetSaleIds };
    } catch (error) {
      console.error('[SalesAPI] getServiceBreakdownSource failed:', error);
      return { sales: [], hizmetSaleIds: new Set() };
    }
  },

  /**
   * Get sales summary
   */
  async getSummary(startDate?: string, endDate?: string) {
    // Re-implement using same logic as previous but ensuring we target 'sales' table which invoicesAPI uses
    // invoicesAPI doesn't have a direct summary method yet, so keeping this custom query is fine 
    // BUT ensuring it uses same table and filtering logic as invoicesAPI (firm_nr, period_nr)
    try {
      let sql = `SELECT net_amount as total, total_discount as discount, total_vat as tax, payment_method FROM sales WHERE (fiche_type = 'sales_invoice' OR trcode = 7) AND ${SQL_COUNTABLE_SALE_STATUS_PLAIN}`;
      const params: any[] = [];

      if (startDate) {
        params.push(startDate);
        sql += ` AND date >= $${params.length}`;
      }
      if (endDate) {
        params.push(endDate);
        sql += ` AND date <= $${params.length}`;
      }

      params.push(ERP_SETTINGS.firmNr);
      sql += ` AND firm_nr = $${params.length}`;

      params.push(ERP_SETTINGS.periodNr);
      sql += ` AND period_nr = $${params.length}`;

      const { rows } = await postgres.query(sql, params);

      const summary = {
        totalSales: rows.length,
        totalRevenue: rows.reduce((sum, s) => sum + parseFloat(s.total || 0), 0),
        totalDiscount: rows.reduce((sum, s) => sum + parseFloat(s.discount || 0), 0),
        totalTax: rows.reduce((sum, s) => sum + parseFloat(s.tax || 0), 0),
        paymentMethods: {} as Record<string, number>,
      };

      rows.forEach((sale) => {
        const method = sale.payment_method || 'Unknown';
        summary.paymentMethods[method] =
          (summary.paymentMethods[method] || 0) + parseFloat(sale.total || 0);
      });

      return summary;
    } catch (error) {
      console.error('[SalesAPI] getSummary failed:', error);
      return {
        totalSales: 0,
        totalRevenue: 0,
        totalDiscount: 0,
        totalTax: 0,
        paymentMethods: {},
      };
    }
  },

  /**
   * Get daily and monthly sale counts for sequence numbering
   */
  async getSequenceCounts(): Promise<{ daily: number; monthly: number }> {
    try {
      const firmNr = ERP_SETTINGS.firmNr;
      const periodNr = ERP_SETTINGS.periodNr;
      const now = new Date();
      const todayStr = now.toISOString().split('T')[0];
      const monthStr = todayStr.substring(0, 7); // YYYY-MM

      // SQL for daily and monthly counts
      // Using universal sales table (rex_FIRM_PERIOD_sales via dynamic routing in postgres.ts)
      const dailySql = `SELECT COUNT(*) as count FROM sales WHERE date::date = $1::date AND firm_nr = $2 AND period_nr = $3`;
      const monthlySql = `SELECT COUNT(*) as count FROM sales WHERE date::text LIKE $1 || '%' AND firm_nr = $2 AND period_nr = $3`;

      const [dailyRes, monthlyRes] = await Promise.all([
        postgres.query(dailySql, [todayStr, String(firmNr), String(periodNr)]),
        postgres.query(monthlySql, [monthStr, String(firmNr), String(periodNr)])
      ]);

      return {
        daily: (parseInt(dailyRes.rows[0]?.count) || 0) + 1,
        monthly: (parseInt(monthlyRes.rows[0]?.count) || 0) + 1
      };
    } catch (error) {
      console.error('[SalesAPI] getSequenceCounts failed:', error);
      return { daily: 1, monthly: 1 };
    }
  },

  /**
   * Refund sale
   */
  async refund(id: string): Promise<boolean> {
    return await invoicesAPI.refund(id);
  },
};

// Helper to map Invoice to Sale

function resolveInvoiceTrcode(invoice: Invoice): number {
  return Number((invoice as Invoice & { trcode?: number }).trcode ?? invoice.invoice_type ?? 0);
}

/** Alış iadesi (trcode 6) — günlük satış ciro / detay listesine girmez */
function isPurchaseReturnInvoice(invoice: Invoice): boolean {
  return resolveInvoiceTrcode(invoice) === PURCHASE_RETURN_TRCODE;
}

/** Müşteri satış iadesi (trcode 2/3) — POS / Z / günlük rapor için negatif satış satırı */
function isCustomerSalesReturnInvoice(invoice: Invoice): boolean {
  if (isPurchaseReturnInvoice(invoice)) return false;
  const tr = resolveInvoiceTrcode(invoice);
  if ((SALES_RETURN_TRCODES as readonly number[]).includes(tr)) return true;
  return isSalesReturnFiche({
    fiche_type: (invoice as Invoice & { fiche_type?: string }).fiche_type,
    trcode: tr,
  });
}

/**
 * Bug 29 (2026-10-12) — Export edilir; testlerde brüt Ciro fallback
 * (total_net → total_amount → total) davranışı doğrulanır.
 */
export function mapInvoiceToSale(invoice: Invoice): Sale {
  const isCustomerReturn = isCustomerSalesReturnInvoice(invoice);
  // Bug 29 (2026-10-12) — Ciro brüt belge tutarı (Sale.total):
  // DB'de total_gross=0 invariant; brüt Ciro = total_net (indirim Hariç).
  // Fallback zinciri: total_net → total_amount (net_amount) → total (eski alan).
  const amount = Math.abs(
    Number(invoice.total_net ?? invoice.total_amount ?? invoice.total ?? 0),
  );
  const signedTotal = isCustomerReturn ? -amount : amount;
  const signedSubtotal = isCustomerReturn ? -Math.abs(Number(invoice.subtotal) || amount) : invoice.subtotal;
  const headerPayments = Array.isArray((invoice as Invoice & { header_fields?: { payments?: Array<{ method?: string; amount?: number; currency?: string }> } }).header_fields?.payments)
    ? (invoice as Invoice & { header_fields?: { payments?: Array<{ method?: string; amount?: number; currency?: string }> } }).header_fields!.payments
    : undefined;

  return {
    id: invoice.id || '',
    receiptNumber: invoice.invoice_no,
    date: invoice.invoice_date,
    // invoice_date kasıtlı olarak gün ortası (T12:00) — duvar saati için created_at
    created_at: invoice.created_at || undefined,
    customerId: invoice.customer_id,
    customerName: invoice.customer_name,
    storeId: invoice.store_id && !isPlaceholderDeviceName(invoice.store_id) ? invoice.store_id : undefined,
    cashier: sanitizeStoredCashierName(invoice.cashier),
    userId: (invoice as Invoice & { created_by_user_id?: string }).created_by_user_id,
    subtotal: signedSubtotal,
    discount: invoice.discount,
    tax: invoice.tax,
    total: signedTotal,
    profit: invoice.gross_profit || 0,
    paymentMethod: normalizePaymentMethodBucket(
      paymentMethodForCollectedSplit(
        invoice.payment_method,
        amount,
        (invoice as Invoice & { paid_amount?: unknown; paidAmount?: unknown }).paid_amount
          ?? (invoice as Invoice & { paidAmount?: unknown }).paidAmount,
        (invoice as Invoice & { credit_amount?: unknown }).credit_amount,
      ),
    ),
    payments: headerPayments?.map((p) => ({
      method: String(p.method || ''),
      amount: Number(p.amount) || 0,
      currency: p.currency,
    })),
    status: isCustomerReturn
      ? 'return'
      : ((invoice as Invoice & { is_cancelled?: boolean }).is_cancelled === true
        ? 'cancelled'
        : invoice.status),
    notes: invoice.notes,
    /**
     * Bug 24: Peşinat fiş bilgileri. `is_deposit=true` olan kayıtlar
     * (henüz hizmet verilmemiş rezervasyon) günlük rapor ciro / veresiye
     * toplamlarına dahil EDİLMEMELİ — kasa tahsilatı ayrı bir cash_lines
     * hesaplamasıdır (TAHSİL EDİLEN). reports/ReportsModule.tsx
     * `dailySalesActive` ve reports/CustomerSalesReport.tsx
     * `customerSales` bu alanı filtre olarak kullanır.
     */
    isDeposit: invoice.is_deposit ?? null,
    depositSaleId: invoice.deposit_sale_id ?? null,
    parentSaleId: invoice.parent_sale_id ?? null,
    saleGroupId: invoice.sale_group_id ?? null,
    linkedAppointmentId: invoice.linked_appointment_id ?? null,
    firmNr: invoice.firma_id,
    periodNr: invoice.donem_id,
    items: invoice.items.map(res => ({
      productId: res.productId || res.code,
      productName: res.productName || res.description,
      quantity: res.quantity,
      unit: res.unit || 'Adet',
      multiplier: (res as any).multiplier || 1,
      baseQuantity: (res as any).baseQuantity ?? res.quantity,
      price: res.unitPrice,
      discount: res.discount,
      cost: res.unitCost || 0,
      profit: res.grossProfit || 0,
      total: res.total,
      lineType: (res as { type?: string; lineType?: string }).type
        || (res as { lineType?: string }).lineType,
    }))
  } as Sale;
}


