/**
 * Yıl sonu / fiziksel sayım Excel aktarımı.
 * Excel miktarı = sayılan stok; fark Sayım Fazlası (26) / Eksiği (50) fişi ile yazılır.
 * Mevcut stoğun üzerine EKLEMEZ — wmsStockCount.applyStockCount ile SET eder.
 */
import { productAPI } from './api/products';
import { wmsStockCount } from './wmsStockCount';

export interface StockCountExcelRow {
  code?: string;
  barcode?: string;
  countedQty: number;
  rowNum: number;
}

export interface StockCountExcelApplyResult {
  total: number;
  success: number;
  failed: number;
  surplus: number;
  shortage: number;
  slipId?: string;
  ficheNo?: string;
  errors: { row: number; message: string }[];
}

function num(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v).trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function str(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

/** Excel satırından ürün kodu / barkod / sayılan miktar çıkar. */
export function parseStockCountExcelRow(
  row: Record<string, unknown>,
  rowNum: number
): StockCountExcelRow | { error: string; rowNum: number } {
  const code = str(
    row['Ürün Kodu*'] ??
      row['Ürün Kodu'] ??
      row['Product Code'] ??
      row['Code'] ??
      row['Kod']
  );
  const barcode = str(row['Barkod'] ?? row['Barcode'] ?? row['barkod']);
  const countedRaw =
    row['Sayılan Miktar*'] ??
    row['Sayılan Miktar'] ??
    row['Counted Qty*'] ??
    row['Counted Qty'] ??
    row['Sayilan'] ??
    row['Miktar'] ??
    row['Qty'];
  const countedQty = num(countedRaw);

  if (!code && !barcode) {
    return { error: 'Ürün Kodu veya Barkod zorunlu', rowNum };
  }
  if (countedQty === undefined) {
    return { error: 'Sayılan Miktar zorunlu', rowNum };
  }
  if (countedQty < 0) {
    return { error: 'Sayılan Miktar negatif olamaz', rowNum };
  }
  return { code: code || undefined, barcode: barcode || undefined, countedQty, rowNum };
}

/**
 * Excel satırlarından sayım fişi oluşturur, fark fişlerini yazar, stoğu sayılana ayarlar.
 */
export async function applyStockCountFromExcelRows(
  rawRows: Record<string, unknown>[],
  options?: { onLog?: (line: string) => void; storeId?: string; description?: string }
): Promise<StockCountExcelApplyResult> {
  const log = options?.onLog;
  const result: StockCountExcelApplyResult = {
    total: rawRows.length,
    success: 0,
    failed: 0,
    surplus: 0,
    shortage: 0,
    errors: [],
  };

  const stores = await wmsStockCount.getStores();
  const storeId = options?.storeId || stores[0]?.id;
  if (!storeId) {
    result.failed = rawRows.length;
    result.errors.push({ row: 0, message: 'NO_STORE' });
    log?.('[ERROR] Aktif mağaza/depo yok');
    return result;
  }

  const slip = await wmsStockCount.createSlip({
    store_id: storeId,
    count_type: 'full',
    description: options?.description || 'Excel yıl sonu sayım',
  });
  result.slipId = slip.id;
  result.ficheNo = slip.fiche_no;
  log?.(`[SLIP] ${slip.fiche_no} oluşturuldu`);

  for (let i = 0; i < rawRows.length; i++) {
    const rowNum = i + 2;
    const parsed = parseStockCountExcelRow(rawRows[i], rowNum);
    if ('error' in parsed) {
      result.failed++;
      result.errors.push({ row: rowNum, message: parsed.error });
      log?.(`[ROW ${rowNum}] SKIP - ${parsed.error}`);
      continue;
    }

    try {
      let product: { id: string; name?: string; code?: string; barcode?: string; stock?: number } | null =
        null;
      if (parsed.barcode) {
        product = (await productAPI.getByBarcode(parsed.barcode)) as any;
      }
      if (!product && parsed.code) {
        product = (await productAPI.getByCode(parsed.code)) as any;
      }
      if (!product?.id) {
        result.failed++;
        result.errors.push({ row: rowNum, message: 'PRODUCT_NOT_FOUND' });
        log?.(`[ROW ${rowNum}] SKIP - ürün yok (${parsed.code || parsed.barcode})`);
        continue;
      }

      const expected = await wmsStockCount.getProductStock(String(product.id));
      await wmsStockCount.upsertLine(slip.id, {
        product_id: String(product.id),
        barcode: product.barcode || parsed.barcode || product.code || undefined,
        product_name: product.name || parsed.code,
        expected_qty: expected,
        counted_qty: parsed.countedQty,
        base_counted_qty: parsed.countedQty,
        notes: 'Excel sayım',
      });
      result.success++;
      log?.(
        `[ROW ${rowNum}] OK - ${product.code || parsed.code}: beklenen=${expected}, sayılan=${parsed.countedQty}`
      );
    } catch (err: any) {
      result.failed++;
      const msg = err?.message || String(err);
      result.errors.push({ row: rowNum, message: msg });
      log?.(`[ROW ${rowNum}] ERROR - ${msg}`);
    }
  }

  if (result.success === 0) {
    log?.('[END] Uygulanacak satır yok — fiş taslak kaldı');
    return result;
  }

  const applied = await wmsStockCount.applyStockCount(slip.id);
  result.surplus = applied.surplus;
  result.shortage = applied.shortage;
  log?.(
    `[APPLY] işlenen=${applied.processed}, fazla=${applied.surplus}, eksi=${applied.shortage}`
  );
  return result;
}
