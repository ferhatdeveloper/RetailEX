/**
 * Belge tutarı (ciro) ≠ cebe giren nakit.
 *
 * Veresiye 100 / tahsil 40 / kalan 60:
 * - Ciro / belge = 100 (müşteri borcu)
 * - Nakit KPI = 40 (CH_TAHSILAT veya nakit satır)
 * - Kalan cari = 60
 *
 * Peşin nakit satış zaten kasada (KASA_GIRIS); aynı fişe hayalet tahsilat eklenmez.
 */
import type { Sale } from '../core/types';
import { normalizePaymentMethodBucket, paymentMethodImpliesCustomerDebt } from './paymentMethodUtils';

const FX: Record<string, number> = { IQD: 1, USD: 1310, EUR: 1450 };

// Bug fix 2026-10-12: 1 IQD tolerans — küçük yuvarlama farkları
// (numpad yazım hatası, 250 IQD kademe, kur dönüşümü) artık otomatik
// veresiye yazmıyor; küçük fark kasaya yansır. Kullanıcı onayladı.
const ROUNDING_TOLERANCE_IQD = 1;
// Float hassasiyeti için ayrı eşik (yazılım içi matematik; UI’a yansımaz)
const FLOAT_EPSILON = 1e-6;

/**
 * Açık cari tavanı: brüt belge − peşin tahsilat − iskonto.
 * İskonto cari borç değildir. Peşin satır (nakit/kart/havale) değiştirilmez.
 * `payments[]` içindeki ACIK_CARI satırı bu tavanı aşarsa iskonto o satırdadır.
 */
export function receivableAfterDiscount(
  absDocument: number,
  collectedNonCredit: number,
  discount: number,
): number {
  const discountAbs = Math.max(0, Math.abs(Number(discount) || 0));
  const gap = Math.abs(Number(absDocument) || 0)
    - Math.max(0, Number(collectedNonCredit) || 0)
    - discountAbs;
  const tolerance = discountAbs > 0 ? ROUNDING_TOLERANCE_IQD : FLOAT_EPSILON;
  return gap > tolerance ? gap : 0;
}

export type SaleCollectedSplit = {
  document: number;
  cash: number;
  card: number;
  transfer: number;
  credit: number;
  /** Nakit + kart + havale (cariye yazılmayan tahsilat) */
  collected: number;
  remaining: number;
};

export type SalePaymentRow = {
  method?: string;
  amount?: number;
  currency?: string;
};

function toLocalAmount(amount: number, currency?: string): number {
  const ccy = String(currency || 'IQD').trim().toUpperCase();
  const rate = FX[ccy] || 1;
  return Math.abs(Number(amount) || 0) * rate;
}

/**
 * Ödeme yöntemi boş/NULL kalmış ama tahsilat kapanmış peşin satış.
 * Güzellik POS aynasında `payment_method` yazılmayınca kolon boş kalır;
 * `paid_amount` belgeyi karşılıyor ve `credit_amount` ~0 ise satış nakittir.
 * Tahsilat alanı yoksa boş yöntem eski kuralda kalır: ödenmemiş cari.
 */
export function paymentMethodForCollectedSplit(
  paymentMethod: unknown,
  documentTotal: number,
  paidAmount?: unknown,
  creditAmount?: unknown,
): unknown {
  if (String(paymentMethod ?? '').trim()) return paymentMethod;
  if (paidAmount == null || paidAmount === '') return paymentMethod;
  const total = Math.abs(Number(documentTotal) || 0);
  const paid = Math.abs(Number(paidAmount) || 0);
  if (!(total > 0) || paid + ROUNDING_TOLERANCE_IQD < total) return paymentMethod;
  if (
    creditAmount != null
    && creditAmount !== ''
    && Math.abs(Number(creditAmount) || 0) > ROUNDING_TOLERANCE_IQD
  ) {
    return paymentMethod;
  }
  return 'cash';
}

export function splitPaymentRows(
  documentTotal: number,
  payments?: SalePaymentRow[] | null,
  paymentMethod?: unknown,
  /**
   * Belge iskonto tutarı (IQD, mutlak). İskonto cari borç DEĞİLDİR —
   * `remaining` hesabında belge brütten düşülür, böylece iskonto
   * otomatik olarak "veresiye" yazılmaz (Bug 2026-10-13 aqua).
   * `total` (= `total_net` brüt Ciro) zaten iskonto Hariç olduğunda
   * 0 geçilebilir; çağıran taraf Sale.discount'i aktarmalıdır.
   */
  discount: number = 0,
  /**
   * 16.10.2026 — Bu faturaya uygulanmış cari avans toplamı (IQD, mutlak).
   * `cash` (tahsilat) hesabına otomatik eklenir; kalan gerçek cari borç
   * hesaplanırken düşülür. Rezervasyon peşinatı ile ödenen kısım burada
   * "tahsil edilen" olarak sayılmalı.
   */
  appliedAvans: number = 0,
): SaleCollectedSplit {
  const signedDoc = Number(documentTotal) || 0;
  const sign = signedDoc < 0 ? -1 : 1;
  const document = signedDoc;
  const discountAbs = Math.max(0, Math.abs(Number(discount) || 0));
  // document: brüt Ciro (Sale.total = total_net, iskonto Hariç)
  // Kalan gerçek cari borç: max(0, document - tahsilat - iskonto)

  const rows = Array.isArray(payments) ? payments.filter((p) => p != null) : [];
  if (rows.length > 0) {
    let cash = 0;
    let card = 0;
    let transfer = 0;
    let credit = 0;
    for (const row of rows) {
      const amt = toLocalAmount(Number(row.amount) || 0, row.currency);
      if (!(amt > 0)) continue;
      const bucket = normalizePaymentMethodBucket(row.method);
      if (bucket === 'cash') cash += amt;
      else if (bucket === 'card') card += amt;
      else if (bucket === 'transfer') transfer += amt;
      // Peşinat (`pesinatli`) ilk taksit tahsilatıdır: gerçek para kasaya girer.
      // Bu yüzden `collected` toplamına (cash gibi) eklenir; kalan cari
      // farkı aşağıdaki `remaining = belge − collected − iskonto` ile
      // hesaplanır (iskonto cari borç değildir, kalan yalnızca
      // henüz tahsil edilmemiş kısımdır).
      // Muhasebeci gözü: pesinat = kasa tahsilatı (CH_TAHSILAT), kalan = cari borç.
      else if (bucket === 'pesinatli') cash += amt;
      else credit += amt;
    }
    // Rezervasyon peşinatı, belgede henüz nakit satırı yoksa tahsilata eklenir.
    // Örnek: 50.000 fatura, 40.000 nakit, 10.000 avans → nakit 50.000.
    // Nakit satırı belgeyi zaten karşılıyorsa avans ikinci kez eklenmez
    // (50.000 nakit + 10.000 avans → 60.000 olmaz). İskonto bu odaya yazılmaz.
    const avansAbs = Math.abs(Number(appliedAvans) || 0);
    const collectedBeforeAvans = cash + card + transfer;
    const avansRoom = Math.max(0, Math.abs(document) - discountAbs - collectedBeforeAvans);
    cash += Math.min(avansAbs, avansRoom);
    let collected = cash + card + transfer;
    let remaining = credit;
    let cashOut = cash;
    let cardOut = card;
    let transferOut = transfer;
    const methodIsCredit =
      normalizePaymentMethodBucket(paymentMethod) === 'credit' ||
      paymentMethodImpliesCustomerDebt(String(paymentMethod ?? ''));

    // Bug fix 2026-10-12: 1 IQD tolerans — küçük yuvarlama farkları kasaya yansır,
    // otomatik veresiye olarak yazılmaz (numpad yazım hatası, 250 IQD kademe, kur dönüşümü).
    // Bug fix 2026-10-13: `remaining = belge − tahsilat − iskonto` — iskonto
    // cari borç değildir; 50.000 brüt + 40.000 ödenen + 10.000 iskonto →
    // remaining=0 (eskiden 10.000 yanlışlıkla veresiye sayılıyordu).
    if (methodIsCredit && remaining <= FLOAT_EPSILON) {
      const gap = Math.abs(document) - collected - discountAbs;
      if (gap > ROUNDING_TOLERANCE_IQD) {
        // Kısmi peşin + üst bilgi veresiye: kalan = belge − tahsilat − iskonto
        remaining = Math.max(0, gap);
      } else if (discountAbs > FLOAT_EPSILON) {
        // İskonto varsa + ödeme tamamlanmış (gap ≈ 0): iskonto cari DEĞİL,
        // ödeme gerçekten tahsil edildi → nakit kasaya girsin, kalan 0.
        // (Eski kod burada nakit'i silip kalan'a atıyordu — Bug 2026-10-13 aqua.)
        remaining = 0;
      } else if (collected > FLOAT_EPSILON && Math.abs(gap) <= ROUNDING_TOLERANCE_IQD) {
        // Ödeme=Veresiye ama payments[] tam belgeyi nakit/kart yazmış — kasa şişmesin.
        // Yalnızca collected ≈ document (1 IQD tolerans içinde) ve iskonto yok.
        // (Eski bozuk kayıt koruması: header yanlışlıkla "veresiye" yazılmış.)
        cashOut = 0;
        cardOut = 0;
        transferOut = 0;
        collected = 0;
        remaining = Math.abs(document);
      }
    } else if (remaining <= FLOAT_EPSILON && Math.abs(document) - collected - discountAbs > ROUNDING_TOLERANCE_IQD) {
      remaining = Math.max(0, Math.abs(document) - collected - discountAbs);
    }
    // İskonto payments[] içinde veresiye / açık cari satırıysa kalan bu tavanı aşamaz.
    // Nakit satırı (iskonto zaten düşülmüş net) ikinci kez değişmez.
    if (discountAbs > FLOAT_EPSILON && remaining > FLOAT_EPSILON) {
      const ceiling = receivableAfterDiscount(Math.abs(document), collected, discountAbs);
      if (remaining > ceiling + ROUNDING_TOLERANCE_IQD) remaining = ceiling;
    }
    return {
      document,
      cash: cashOut * sign,
      card: cardOut * sign,
      transfer: transferOut * sign,
      credit: remaining * sign,
      collected: collected * sign,
      remaining: remaining * sign,
    };
  }

  const bucket = normalizePaymentMethodBucket(paymentMethod);
  if (bucket === 'credit' || paymentMethodImpliesCustomerDebt(String(paymentMethod ?? ''))) {
    // Veresiye etiket + iskonto: kalan = belge − iskonto (iskonto cari değil)
    const creditRemaining = Math.max(0, Math.abs(document) - discountAbs);
    return {
      document,
      cash: 0,
      card: 0,
      transfer: 0,
      credit: creditRemaining,
      collected: 0,
      remaining: creditRemaining,
    };
  }
  if (bucket === 'cash') {
    return {
      document,
      cash: document,
      card: 0,
      transfer: 0,
      credit: 0,
      collected: document,
      remaining: 0,
    };
  }
  if (bucket === 'card') {
    return {
      document,
      cash: 0,
      card: document,
      transfer: 0,
      credit: 0,
      collected: document,
      remaining: 0,
    };
  }
  if (bucket === 'transfer') {
    return {
      document,
      cash: 0,
      card: 0,
      transfer: document,
      credit: 0,
      collected: document,
      remaining: 0,
    };
  }
  return {
    document,
    cash: 0,
    card: 0,
    transfer: 0,
    credit: document,
    collected: 0,
    remaining: document,
  };
}

export function saleCollectedSplit(
  sale: Pick<Sale, 'total' | 'paymentMethod' | 'payments'> & { discount?: number | null },
  /**
   * 16.10.2026 — Bu faturaya uygulanmış cari avans toplamı (IQD, mutlak).
   * Rezervasyon peşinatı ile ödenen kısım burada "tahsil edilen" olarak
   * sayılmalı; aksi halde DUBLE senaryosu gibi `remaining` faturanın
   * ödenmemiş kısmı olarak görünür, veresiye/Yapılacak şişer.
   * Örnek: 50.000 fatura + 10.000 avans + 40.000 nakit → remaining=0
   * (eski: 50k-40k=10k yanlışlıkla veresiye).
   * Opsiyonel; geriye dönük uyumlu (default 0).
   */
  appliedAvans: number = 0,
): SaleCollectedSplit {
  return splitPaymentRows(
    Number(sale.total) || 0,
    sale.payments,
    sale.paymentMethod,
    Number(sale.discount) || 0,
    appliedAvans,
  );
}

export type PosCheckoutPaymentRow = SalePaymentRow & {
  cash_register_id?: string | null;
  cash_register_name?: string | null;
  cash_register_code?: string | null;
};

export type PosCheckoutSettlement = SaleCollectedSplit & {
  /** Belge başlığı: kalan cari varsa her zaman veresiye (çoğunluk peşin olsa bile) */
  paymentMethod: 'cash' | 'card' | 'transfer' | 'veresiye';
  payments: PosCheckoutPaymentRow[];
};

/**
 * POS / güzellik ödeme onayı — peşin + kalan cari kırılımı.
 * Çoğunluk kuralı peşin yöntem seçiminde kullanılır; herhangi bir veresiye satırı
 * veya kalan > 0 ise belge payment_method = veresiye (cari borç + CH_TAHSILAT).
 */
export function resolvePosCheckoutSettlement(
  documentTotal: number,
  payments?: PosCheckoutPaymentRow[] | null,
): PosCheckoutSettlement {
  const rows = (Array.isArray(payments) ? payments : [])
    .filter((p) => p != null)
    .map((p) => {
      const methodRaw = String(p.method || 'cash').trim().toLowerCase();
      const method =
        methodRaw === 'gateway' || methodRaw === 'kart' ? 'card' : methodRaw;
      return {
        ...p,
        method,
        amount: Number(p.amount) || 0,
        currency: p.currency,
      };
    });

  let prepaidDominant: 'cash' | 'card' | 'transfer' = 'cash';
  let bestPrepaid = 0;
  let hasCredit = false;
  let hasPesinatli = false;
  for (const row of rows) {
    const amt = toLocalAmount(Number(row.amount) || 0, row.currency);
    if (!(amt > 0)) continue;
    const bucket = normalizePaymentMethodBucket(row.method);
    if (bucket === 'credit') {
      hasCredit = true;
      continue;
    }
    if (bucket === 'pesinatli') {
      // Peşinat = ilk taksit tahsilatı; kasaya yansır (cash gibi sayılır).
      hasPesinatli = true;
      if (amt > bestPrepaid) {
        bestPrepaid = amt;
        prepaidDominant = 'cash';
      }
      continue;
    }
    if (bucket === 'card' || bucket === 'transfer' || bucket === 'cash') {
      if (amt > bestPrepaid) {
        bestPrepaid = amt;
        prepaidDominant = bucket;
      }
    }
  }

  const headerGuess = hasCredit ? 'veresiye' : prepaidDominant;
  const split = splitPaymentRows(documentTotal, rows, headerGuess);
  // Bug fix 2026-10-12: 1 IQD tolerans — küçük yuvarlama farkları (numpad
  // hatası / 250 IQD kademe / kur dönüşümü) artık otomatik "veresiye" olarak
  // yazılmıyor; pay-in için header yöntemi (nakit/kart/havale) kalır. Kullanıcı
  // bilinçli "credit" satırı eklediyse `hasCredit` korunur ve yine veresiye.
  const paymentMethod: PosCheckoutSettlement['paymentMethod'] =
    hasCredit || Math.abs(split.remaining) > ROUNDING_TOLERANCE_IQD ? 'veresiye' : prepaidDominant;

  return {
    ...split,
    paymentMethod,
    payments: rows,
  };
}

/**
 * Satır bazlı ödeme tipi etiketi — Günlük Rapor Ödeme kolonu.
 *
 * `payments[]` veya `paid_amount`/`remaining_amount` üzerinden üç net durum:
 *  - Tamamen peşin tahsil edildi (collected == total) → "Peşin"
 *  - Hiç tahsil edilmedi, kalan cari borç (collected == 0) → "Veresiye"
 *  - Kısmi peşin + kısmi veresiye (0 < collected < total) → "Karma"
 *
 * Önceki bug: `paymentMethod='veresiye'` (header) + `payments=[{cash, 5000}]`
 * olduğunda sütunda yalnızca "Veresiye" görünüyordu; ARAM satışının
 * 5.000 peşinatı rapor yok sayıyordu. Bu helper header + satır
 * kırılımını birleştirir. 90 yıllık muhasebeci: brüt ciro = tahsilat +
 * kalan cari; peşin + veresiye eksiksiz görünmeli.
 */
export type DailyPaymentKind = 'cash' | 'credit' | 'mixed';

export function dailyPaymentKind(
  sale: Pick<Sale, 'total' | 'paymentMethod' | 'payments'> & { discount?: number | null },
): { kind: DailyPaymentKind; collected: number; remaining: number; total: number } {
  const split = saleCollectedSplit({
    total: Number(sale.total) || 0,
    paymentMethod: sale.paymentMethod,
    payments: sale.payments,
    discount: Number(sale.discount) || 0,
  });
  const total = Math.abs(Number(sale.total) || 0);
  let collected = Math.abs(Number(split.collected) || 0);
  let remaining = Math.abs(Number(split.remaining) || 0);
  // Yuvarlama: float epsilon altında farkları sıfırla — `splitPaymentRows`
  // zaten 1 IQD ödeme toleransını uyguladı; burası yalnızca float temizliği.
  if (collected < FLOAT_EPSILON) collected = 0;
  if (remaining < FLOAT_EPSILON) remaining = 0;
  // Bütçe kontrolü: total = collected + remaining (muhasebe çift yönü)
  const sumGap = Math.abs(total - collected - remaining);
  if (sumGap < FLOAT_EPSILON) {
    if (remaining < FLOAT_EPSILON && total > 0) collected = total;
    if (collected < FLOAT_EPSILON && total > 0) remaining = total;
  }
  let kind: DailyPaymentKind;
  if (remaining < FLOAT_EPSILON && collected > 0) kind = 'cash';
  else if (collected < FLOAT_EPSILON && remaining > 0) kind = 'credit';
  else kind = 'mixed';
  return { kind, collected, remaining, total };
}

export type KasaCollectionLine = {
  islem_tipi?: string;
  tutar?: number;
  islem_no?: string;
};

function receiptKey(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** İptal edilmiş / iade edilmiş satış payment_status değerleri (case-insensitive). */
const CANCELLED_PAYMENT_STATUSES = new Set(['cancelled', 'canceled', 'refunded', 'void', 'iptal', 'silindi', 'deleted']);

/** Sale.payment_status iptal/iptal-vari mu? — KPI'lardan düşmek için. */
export function isBeautySaleCancelled(sale: { payment_status?: string | null } | null | undefined): boolean {
  const st = String(sale?.payment_status ?? '').trim().toLowerCase();
  return st !== '' && CANCELLED_PAYMENT_STATUSES.has(st);
}

/** Güzellik/klinik satış: kayıtlı tahsilat varsa o; yoksa belge kırılımı.
 * İptal edilmiş satışlar (`payment_status` cancelled/void vb.) 0 döndürür
 * (iptal sonrası ciro ve cari KPA'larına katılmaz). Bug 12: dashboard
 * günlük satış KPI'sında iptal edilen randevunun cari 55.000'i hâlâ
 * görünüyordu — bu filtre ile artık iptal edilen kayıtlar hariç tutulur.
 */
export function beautySalePocketCollected(sale: {
  total?: number;
  payment_method?: string;
  paid_amount?: number;
  remaining_amount?: number;
  payments?: SalePaymentRow[] | null;
  payment_status?: string | null;
}): number {
  if (isBeautySaleCancelled(sale)) return 0;
  const paid = Number(sale.paid_amount);
  const rem = Number(sale.remaining_amount);
  // payments[] varsa her zaman kırılımdan (eski 0/0 + veresiye yanlış KPI’yı düzeltir)
  if (Array.isArray(sale.payments) && sale.payments.length > 0) {
    return Math.max(
      0,
      saleCollectedSplit({
        total: Number(sale.total) || 0,
        paymentMethod: sale.payment_method,
        payments: sale.payments,
      }).collected,
    );
  }
  if (Number.isFinite(paid) && (Math.abs(paid) > 1e-9 || Math.abs(rem) > 1e-9)) {
    return Math.max(0, paid);
  }
  return Math.max(
    0,
    saleCollectedSplit({
      total: Number(sale.total) || 0,
      paymentMethod: sale.payment_method,
      payments: sale.payments,
    }).collected,
  );
}

export function beautySaleRemainingCari(sale: {
  total?: number;
  payment_method?: string;
  paid_amount?: number;
  remaining_amount?: number;
  payments?: SalePaymentRow[] | null;
  payment_status?: string | null;
}): number {
  // İptal edilen satışta cari borç da KPA'ya yansımaz (cari reversal/negation
  // `cancelAppointmentWithRevert` içinde ayrıca uygulanır).
  if (isBeautySaleCancelled(sale)) return 0;
  const paid = Number(sale.paid_amount);
  const rem = Number(sale.remaining_amount);
  if (Array.isArray(sale.payments) && sale.payments.length > 0) {
    return Math.max(
      0,
      saleCollectedSplit({
        total: Number(sale.total) || 0,
        paymentMethod: sale.payment_method,
        payments: sale.payments,
      }).remaining,
    );
  }
  if (Number.isFinite(rem) && (Math.abs(paid) > 1e-9 || Math.abs(rem) > 1e-9)) {
    return Math.max(0, rem);
  }
  return Math.max(
    0,
    saleCollectedSplit({
      total: Number(sale.total) || 0,
      paymentMethod: sale.payment_method,
      payments: sale.payments,
    }).remaining,
  );
}

/**
 * Aynı gün peşin satış / payments[] nakit satırı zaten KPI'da.
 * Buraya yalnızca:
 * - fişi o günün satışında olmayan CH_TAHSILAT (sonradan tahsilat)
 * - veresiye kaydı paid_amount/payments olmadan duran eski karma satışın CH_TAHSILAT'ı
 *
 * Güzellik checkout `paid_amount` yazar ve aynı anda CH_TAHSILAT üretir —
 * ikisini birden eklemek TAHSİLAT KPI'sını 2× şişirir (ör. 55k kasa → 110k dashboard).
 */
export type ExtraCollectionSaleRef = {
  total?: number;
  paymentMethod?: string | null;
  payments?: SalePaymentRow[] | null;
  receiptNumber?: string | null;
  paid_amount?: number | null;
  remaining_amount?: number | null;
  /** CH_TAHSILAT satırı rezervasyon avansı mı? (special_code='REZERVASYON') */
  is_reservation_deposit?: boolean | null;
  /** Ham `special_code` — rezervasyon tespiti için */
  ozel_kod?: string | null;
};

export function extraCustomerCollectionsNotOnSales(
  cashLines: KasaCollectionLine[] | null | undefined,
  sales: Array<ExtraCollectionSaleRef | Pick<Sale, 'total' | 'paymentMethod' | 'payments' | 'receiptNumber'>>,
  /**
   * 16.10.2026 — `cari_avans.status='applied'` olan avanslara bağlı
   * `cash_line_id` Set'i. Yalnızca bu listedeki `CH_TAHSILAT` satırları
   * Nakit'ten Hariç tutulur (mükerrer sayım önlemi). Avans verildiğinde
   * yazılan kasa hareketi, satışa uygulandığında `saleCollectedSplit
   * (appliedAvans=...)` üzerinden Nakit'e zaten dahil edildi; burada
   * tekrar eklenmesin.
   * Opsiyonel: geçilirse eski davranış (tüm CH_TAHSILAT'ı say) korunur.
   */
  appliedAvansCashLineIds?: Set<string> | null,
): number {
  if (!Array.isArray(cashLines) || cashLines.length === 0) return 0;
  const byReceipt = new Map<string, ExtraCollectionSaleRef>();
  for (const s of sales) {
    const k = receiptKey((s as ExtraCollectionSaleRef).receiptNumber ?? (s as Sale).receiptNumber);
    if (k) byReceipt.set(k, s as ExtraCollectionSaleRef);
  }
  let extra = 0;
  for (const line of cashLines) {
    const tip = String(line.islem_tipi || '').trim().toUpperCase();
    if (tip !== 'CH_TAHSILAT') continue;
    const amt = Math.abs(Number(line.tutar) || 0);
    if (!(amt > 0)) continue;
    // 16.10.2026 — Uygulanmış avanslara bağlı cash_lines Hariç:
    // avansın kasa hareketi satış tahsilatına `saleCollectedSplit
    // (appliedAvans=...)` ile zaten eklendi; burada mükerrer olmasın.
    if (appliedAvansCashLineIds && appliedAvansCashLineIds.size > 0) {
      const lid = String(
        (line as KasaCollectionLine & { id?: string | null }).id ?? '',
      ).trim();
      if (lid && appliedAvansCashLineIds.has(lid)) continue;
    }
    // Rezervasyon avansı Ciro'ya değil, REZERVASYON_AVANS bucket'ına yazılır
    // (`extraReservationCustomerCollections` ile). Burada Nakit'e dahil
    // edilmez (Bug-fix: 25k+25k=50k rapor hatası).
    const specialCode = String(
      (line as KasaCollectionLine & { ozel_kod?: string | null; special_code?: string | null }).ozel_kod ??
      (line as KasaCollectionLine & { ozel_kod?: string | null; special_code?: string | null }).special_code ??
      ''
    )
      .trim()
      .toUpperCase();
    if (specialCode === 'REZERVASYON' || specialCode === 'AVANS') continue;
    const sale = byReceipt.get(receiptKey(line.islem_no));
    if (!sale) {
      extra += amt;
      continue;
    }
    const pocketAlready = beautySalePocketCollected({
      total: Number(sale.total) || 0,
      payment_method: sale.paymentMethod ?? undefined,
      paid_amount: sale.paid_amount ?? undefined,
      remaining_amount: sale.remaining_amount ?? undefined,
      payments: sale.payments,
    });
    // Checkout peşin kısım + CH_TAHSILAT: paid_amount/payments KPI'da — ekleme.
    if (pocketAlready > 1e-9) continue;

    const split = saleCollectedSplit({
      total: Number(sale.total) || 0,
      paymentMethod: sale.paymentMethod ?? undefined,
      payments: sale.payments,
    });
    const hasPaymentRows = Array.isArray(sale.payments) && sale.payments.length > 0;
    if (!hasPaymentRows && Math.abs(split.remaining) > 1e-9 && Math.abs(split.cash) < 1e-9) {
      extra += amt;
    }
  }
  return extra;
}

/**
 * Rezervasyon avansı tahsilatları (henüz hizmet verilmemiş peşinat).
 * `cash_lines` içinde `transaction_type = 'CH_TAHSILAT'` VE
 * `special_code = 'REZERVASYON'` olan satırlar Ciro'ya değil, **alınan avans**
 * bakiyesine yazılır. Kasa bakiyesinden ayrıştırılır; Toplam Nakit'e dahil
 * edilmez. Kullanıcı şikâyeti Bug-fix: 25.000 + 25.000 = 50.000 yanlışlığı.
 *
 * @returns Rezervasyon avansı tutarı (IQD/YEREL).
 */
export function extraReservationCustomerCollections(
  cashLines: KasaCollectionLine[] | null | undefined,
  /**
   * 16.10.2026 — `cari_avans.status='open'` olan avanslara bağlı
   * `cash_line_id` Set'i. Yalnızca bu listedeki cash_lines "henüz
   * hizmet verilmemiş peşinat" sayılır. `applied` avanslar
   * (DUBLE senaryosu: 10k avans → fatura 50k) artık
   * `saleCollectedSplit(appliedAvans=10k)` ile **fatura tahsilatına
   * katılıyor**; burada mükerrer sayılmasın.
   * Opsiyonel: geçilirse tüm CH_TAHSILAT/REZERVASYON/AVANS sayılır
   * (geriye dönük uyumlu eski davranış).
   */
  openAvansCashLineIds?: Set<string> | null,
  /**
   * 16.10.2026 — `cari_avans.status='applied'` olan avanslara bağlı
   * `cash_line_id` Set'i. Bu listedeki cash_lines **her durumda**
   * Hariç (kara liste). `applied` avansların kasa hareketi zaten
   * `saleCollectedSplit(appliedAvans=...)` ile Nakit'e eklendi.
   * Set sağlanmamışsa eski davranış (sadece beyaz liste kontrolü).
   */
  appliedAvansCashLineIds?: Set<string> | null,
): number {
  if (!Array.isArray(cashLines) || cashLines.length === 0) return 0;
  let total = 0;
  for (const line of cashLines) {
    const tip = String(line.islem_tipi || '').trim().toUpperCase();
    if (tip !== 'CH_TAHSILAT') continue;
    const lineId = String(
      (line as KasaCollectionLine & { id?: string | null }).id ?? '',
    ).trim();
    // 16.10.2026 — Kara liste: applied avansların kasa hareketi
    // mükerrer sayılmasın. Her durumda önce bu kontrol uygulanır
    // (Set sağlandığında). Set boş olsa bile mükerrer sayım
    // önlenmiş olur (initial render / henüz yüklenmedi senaryosu).
    if (
      appliedAvansCashLineIds &&
      appliedAvansCashLineIds.size > 0 &&
      lineId &&
      appliedAvansCashLineIds.has(lineId)
    ) {
      continue;
    }
    const specialCode = String(
      (line as KasaCollectionLine & { ozel_kod?: string | null; special_code?: string | null }).ozel_kod ??
      (line as KasaCollectionLine & { ozel_kod?: string | null; special_code?: string | null }).special_code ??
      ''
    )
      .trim()
      .toUpperCase();
    // Hem `special_code='REZERVASYON'` hem `transaction_type='CH_TAHSILAT'+REZERVASYON`
    // durumlarını yakala (UI rename sonrası `transaction_type` hâlâ CH_TAHSILAT).
    if (specialCode !== 'REZERVASYON' && specialCode !== 'AVANS') continue;
    // 16.10.2026 — Filtre: yalnızca açık avanslara bağlı cash_lines
    // sayılır. `applied` avansların kasa hareketi zaten fatura tahsilatına
    // dahil (saleCollectedSplit(appliedAvans=...)). Set sağlanmamışsa
    // eski davranış (tüm REZERVASYON/AVANS sayılır) korunur.
    if (openAvansCashLineIds && openAvansCashLineIds.size > 0) {
      if (lineId && !openAvansCashLineIds.has(lineId)) continue;
    }
    const amt = Math.abs(Number(line.tutar) || 0);
    if (!(amt > 0)) continue;
    total += amt;
  }
  return total;
}
