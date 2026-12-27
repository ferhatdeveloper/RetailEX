/**
 * ExRetailOS - Kasa Service (Direct PostgreSQL Integration)
 * Refactored to use logic.cash_registers and logic.cash_lines
 */

import { postgres, ERP_SETTINGS, DB_SETTINGS } from '../postgres';
import { shouldUseTenantPostgrestApi } from '../../config/postgrest.config';
import { parseDecimalStringForInput } from '../../utils/numberFormatter';
import {
  cariCashStoredBalanceDelta,
  normalizeFirmTableNr,
} from './accountBalance';
import {
  cashLineCariLedgerAmount,
  parsePositiveAmount,
  resolveVirmanTargetAmount,
} from '../../utils/cashLineFx';
import { ensureCariAccountInCurrentFirm } from './cariAccountResolve';
import { ensurePartyPeriodTables } from './ensurePartyPeriodTables';
import { assertPeriodOpen } from '../periodControl';
import {
  detectReservationDepositFiches,
  isBeautyFicheNo,
  type SalesRowForDepositCheck,
} from '../../utils/cashLineReservationDeposit';
import {
  copyCashLineActorFields,
  resolveCashLineActorWrite,
} from '../../utils/cashLineActor';

function padKasaFirmNr(): string {
  return String(ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0').slice(0, 10);
}
function padKasaPeriodNr(): string {
  return String(ERP_SETTINGS.periodNr || '01').trim().padStart(2, '0').slice(0, 10);
}

/**
 * Kasa listesi REST `select` çekirdeği.
 * mapDbIslemToIslem + cari lookup + peşinat tespiti + aktör kopyası için gereken kolonlar.
 */
export const CASH_LINES_LIST_CORE_COLUMNS = [
  'id',
  'register_id',
  'fiche_no',
  'date',
  'transaction_type',
  'amount',
  'definition',
  'payment_method',
  'customer_id',
  'party_id',
  'currency_code',
  'exchange_rate',
  'sign',
  'f_amount',
  'special_code',
  'target_register_id',
  'bank_id',
  'bank_account_id',
  'expense_card_id',
  'tax_rate',
  'withholding_tax_rate',
  'created_at',
] as const;

/**
 * Kasa tablosundaki gerçek aktör kolonları.
 * `olusturan` / `user_id` gibi takma adlar yoksa PostgREST 400 döner;
 * dar select bu yüzden yalnızca `cashier` ve `created_by_user_id` ister.
 * Eksik kolon 400'ünde çağıran `select=*` yedeğine düşer.
 */
export const CASH_LINES_LIST_ACTOR_COLUMNS = ['cashier', 'created_by_user_id'] as const;

/** PostgREST cash_lines liste select listesi (çekirdek + şema aktör kolonları). */
export function buildCashLinesListSelect(): string {
  return [...CASH_LINES_LIST_CORE_COLUMNS, ...CASH_LINES_LIST_ACTOR_COLUMNS].join(',');
}

/** Dar select 400 / eksik kolon: listeyi `select=*` ile yeniden dene. */
export function shouldRetryCashLinesListSelectStar(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (!msg) return false;
  if (/\b400\b/.test(msg)) return true;
  return /column|PGRST204|does not exist/i.test(msg);
}

/** REST `sales` satırlarını peşinat tespitine hazırlar; kural değişmez. */
export function mapRestSalesRowsForDepositCheck(rows: unknown): SalesRowForDepositCheck[] {
  if (!Array.isArray(rows)) return [];
  const out: SalesRowForDepositCheck[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const fiche = row.fiche_no != null ? String(row.fiche_no).trim() : '';
    out.push({
      fiche_no: fiche || null,
      is_deposit: row.is_deposit === true ? true : row.is_deposit === false ? false : null,
      notes: row.notes != null ? String(row.notes) : null,
    });
  }
  return out;
}

function chunkIds<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Kasa satırı yazımı: exchange_rate varsayılan 1 (aynı döviz / eski çağrı). */
function resolveKasaExchangeRate(islem: Pick<KasaIslemi, 'exchange_rate'>): number {
  const r = Number(islem.exchange_rate);
  return Number.isFinite(r) && r > 0 ? r : 1;
}

function fxRateAbsent(islem: Pick<KasaIslemi, 'fx_rate_absent'>): boolean {
  return islem.fx_rate_absent === true;
}

/** Kur yoksa null. Aksi halde belge→ana para kuru. */
function storedExchangeRate(islem: Pick<KasaIslemi, 'exchange_rate' | 'fx_rate_absent'>): number | null {
  if (fxRateAbsent(islem)) return null;
  return resolveKasaExchangeRate(islem);
}

/** Kur yoksa ana para karşılığı boş. Aksi halde cari/defter tutarı. */
function storedFAmount(
  islem: Pick<KasaIslemi, 'tutar' | 'dovizli_tutar' | 'exchange_rate' | 'fx_rate_absent'>,
): number | null {
  if (fxRateAbsent(islem)) return null;
  return resolveKasaCariAmount(islem);
}

/**
 * Party bakiyesine yazılacak tutar.
 * hesap_tutari sayıysa o (hesap para birimi); null ise 0; yoksa kasa tutarı.
 */
function partyLedgerAmount(islem: Pick<KasaIslemi, 'tutar' | 'hesap_tutari'>): number {
  if (islem.hesap_tutari === null) return 0;
  if (typeof islem.hesap_tutari === 'number' && Number.isFinite(islem.hesap_tutari)) {
    return Math.abs(islem.hesap_tutari);
  }
  return Math.abs(Number(islem.tutar) || 0);
}

/**
 * Cari bakiye / party_ledger tutarı.
 * Çapraz dövizde dovizli_tutar (f_amount); aksi halde tutar.
 */
function resolveKasaCariAmount(islem: Pick<KasaIslemi, 'tutar' | 'dovizli_tutar' | 'exchange_rate'>): number {
  const rate = resolveKasaExchangeRate(islem);
  const cashAmt = parsePositiveAmount(islem.tutar);
  const ledgerAmt = parsePositiveAmount(islem.dovizli_tutar);
  return cashLineCariLedgerAmount(cashAmt, ledgerAmt > 0 ? ledgerAmt : cashAmt, rate);
}

/** Virman: hedef kasaya yazılacak tutar (çaprazda dovizli_tutar). */
function resolveVirmanTargetCashAmount(
  islem: Pick<KasaIslemi, 'tutar' | 'dovizli_tutar' | 'exchange_rate'>,
): number {
  return resolveVirmanTargetAmount(islem.tutar, resolveKasaExchangeRate(islem), islem.dovizli_tutar);
}

let cashLineActorColumnsReady = false;

/** Dönem kasa satırına ekleyen kişi kolonları. Kolon yoksa gider kaydı yine yazılır. */
export async function ensureCashLineActorColumns(): Promise<boolean> {
  if (cashLineActorColumnsReady) return true;
  if (DB_SETTINGS.connectionProvider === 'rest_api') return false;
  try {
    await postgres.query(`ALTER TABLE cash_lines ADD COLUMN IF NOT EXISTS cashier VARCHAR(120)`);
    await postgres.query(`ALTER TABLE cash_lines ADD COLUMN IF NOT EXISTS created_by_user_id UUID`);
    cashLineActorColumnsReady = true;
    return true;
  } catch (err) {
    console.warn('[Kasa] Ekleyen kişi kolonları eklenemedi:', (err as Error)?.message || err);
    return false;
  }
}

function cashLineActorPayload(islem: Pick<KasaIslemi, 'cashier' | 'created_by_user_id' | 'created_by' | 'user_id'>): {
  cashier: string | null;
  created_by_user_id: string | null;
} {
  const actor = resolveCashLineActorWrite({
    cashier: islem.cashier,
    createdByUserId: islem.created_by_user_id || islem.created_by || islem.user_id,
  });
  return {
    cashier: actor.cashier || null,
    created_by_user_id: actor.createdByUserId || null,
  };
}

async function sendCashLineRest(
  method: 'post' | 'patch',
  path: string,
  body: Record<string, unknown>,
  prefer: 'return=representation' | 'return=minimal' = 'return=representation',
): Promise<any> {
  const { postgrest } = await import('./postgrestClient');
  const run = (payload: Record<string, unknown>) =>
    method === 'post'
      ? postgrest.post<any[]>(path, payload, { schema: 'public', prefer })
      : postgrest.patch<any[]>(path, payload, { schema: 'public', prefer });
  try {
    return await run(body);
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    const hasActor = Object.prototype.hasOwnProperty.call(body, 'cashier')
      || Object.prototype.hasOwnProperty.call(body, 'created_by_user_id');
    if (!hasActor || !/cashier|created_by_user_id|PGRST204|schema cache|42703|column/i.test(msg)) throw err;
    const next = { ...body };
    delete next.cashier;
    delete next.created_by_user_id;
    return await run(next);
  }
}

async function postCashLine(
  path: string,
  body: Record<string, unknown>,
  prefer: 'return=representation' | 'return=minimal' = 'return=representation',
): Promise<any> {
  return sendCashLineRest('post', path, body, prefer);
}

function storedCariTypeFromKind(
  kind: 'customer' | 'supplier' | 'employee' | 'partner' | null | undefined,
): 'customer' | 'supplier' {
  return kind === 'supplier' ? 'supplier' : 'customer';
}

/**
 * Kasa tutarı: TR binlik "450.000" → 450000. Number/parseFloat("450.000")=450 yapmaz.
 */
export function parseKasaAmount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value == null || value === '') return 0;
  const n = parseDecimalStringForInput(String(value).trim());
  return Number.isFinite(n) ? n : 0;
}

function expenseTableSqlKasa(): string {
  return `rex_${padKasaFirmNr()}_expenses`;
}

function expenseTablePathKasa(): string {
  return `/${expenseTableSqlKasa()}`;
}

type ExpenseMirrorRow = {
  id: string;
  cash_line_id?: string | null;
  amount?: number;
  description?: string;
  expense_date?: string;
  document_number?: string | null;
};

/** Aynı gün + aynı açıklama eşlemesi (EYLUL KIRASI / Eylül Kirası). */
export function normalizeGiderAciklama(value: unknown): string {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
}

function isGiderPusulasiType(type: unknown): boolean {
  return String(type || '').trim().toUpperCase() === 'GIDER_PUSULASI';
}

function partyLedgerTable(): string {
  const firm = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
  const period = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10);
  return `rex_${firm}_${period}_party_ledger_movements`;
}

/**
 * Personel/Şirket Ortağı için party_id → card_type ('employee' | 'partner' | 'customer' | 'supplier') çözümler.
 * Bulunamazsa varsayılan 'employee' döner — silme ters kayıt audit için yine de yazılır.
 */
async function resolvePartyCardType(partyId: string): Promise<string> {
  try {
    const tbl = `rex_${normalizeFirmTableNr(ERP_SETTINGS.firmNr)}_parties`;
    const { rows } = await postgres.query(
      `SELECT card_type FROM ${tbl} WHERE id = $1::text::uuid LIMIT 1`,
      [partyId],
    );
    return String(rows?.[0]?.card_type || 'employee');
  } catch {
    return 'employee';
  }
}

const PARTY_CANCEL_TYPES = new Set<string>([
  'MAAS_ODEME',
  'MAAS_HAKKEDIS',
  'BONUS_HAKKEDIS',
  'CEZA_ODEME',
  'AVANS_ODEME',
  'AVANS_MAHSUP',
  'ORTAK_DAGITIM_KAR',
  'ORTAK_DAGITIM_ZARAR',
  'ORTAK_SERMAYE_TAHSILAT',
  'ORTAK_SERMAYE_ODEME',
  'ORTAK_PARA_GIRIS',
  'ORTAK_PARA_CIKIS',
  'ORTAK_SERMAYE_CIKIS',
  // CH_ODEME_PARTNER: CH_ODEME satırına party_id eklendiğinde createKasaIslemi içinde
  // party_ledger_movements'a CH_ODEME_PARTNER kaydı açılır. deleteKasaIslemi'de ters yazılır.
  'CH_ODEME_PARTNER',
]);

async function writePartyLedgerCancel(opts: {
  partyId: string;
  cardType: string;
  trType: string;
  amount: number;
  sign: number;
  definition?: string | null;
  cashLineId: string;
}): Promise<void> {
  await ensurePartyPeriodTables();
  const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
  const period = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10);
  // Idempotent: aynı cash_line_id için daha önce CANCELLED kaydı açıldıysa yeniden açma
  const { rows: existing } = await postgres.query(
    `SELECT 1 FROM ${partyLedgerTable()}
       WHERE cash_line_id = $1::text::uuid AND source_module = 'cash_delete' LIMIT 1`,
    [opts.cashLineId],
  );
  if (existing?.length) return;

  await postgres.query(
    `INSERT INTO ${partyLedgerTable()} (
       firm_nr, period_nr, party_id, card_type, trcode, transaction_type,
       date, amount, sign, definition, source_module, source_id, cash_line_id
     ) VALUES (
       $1::text, $2::text, $3::text::uuid, $4::text, 0, $5::text,
       NOW(), $6::text::numeric, $7::integer, $8::text, 'cash_delete', $9::text::uuid, $10::text::uuid
     )`,
    [
      firmNr,
      period,
      opts.partyId,
      opts.cardType,
      `CANCELLED_${opts.trType}`,
      Math.abs(opts.amount).toString(),
      -opts.sign,
      `İptal: ${opts.definition || ''}`.trim(),
      opts.cashLineId,
      opts.cashLineId,
    ],
  );
}

/**
 * Parties (Personel / Şirket Ortağı) için bakiye delta hesabı.
 *
 * Bakiye yönü:
 *   Personel pozitif = ödenmemiş maaş alacağı (hakkediş − ödeme/avans).
 *   Ortağı pozitif = ortağın işletmeden alacağı (dağıtılmamış kâr payı).
 *
 * İşlem       | Kasa sign | Party balance delta
 * -----------|-----------|--------------------
 * MAAS_HAKKEDIS |  0      |   +tutar (kasa yok; payroll API yazar)
 * BONUS_HAKKEDIS|  0      |   +tutar (kasa yok; bordro bonusu)
 * MAAS_ODEME  |   -1      |   −tutar (ödenen maaş)
 * AVANS_ODEME |   -1      |   −tutar (avans)
 * CEZA_ODEME  |    0      |   −tutar (kasa yok; bordro cezası/kesinti)
 * AVANS_MAHSUP|    0      |    0     (belge; avans zaten düştü)
 * ORTAK_DAGITIM_KAR  |  0 | +tutar (hesaba kâr payı; kasa yok)
 * ORTAK_DAGITIM_ZARAR|  0 | -tutar (hesaba zarar; kasa yok)
 * ORTAK_SERMAYE_TAHSILAT | +1 | +tutar (para girişi: ortak kasaya koyar)
 * ORTAK_SERMAYE_ODEME    | -1 | -tutar (para çıkışı: ortak kasadan çeker)
 * CH_ODEME_PARTNER       | -1 | -tutar (tedarikçi ödemesi firma ortak adına yapıldı;
 *                                     ortağın firmadan alacağı azalır).
 *
 * CH_ODEME_PARTNER cash_lines.transaction_type='CH_ODEME' olan bir satıra party_id eklendiğinde
 * uygulanır. Kasa sign = -1 (mevcut CH_ODEME davranışı) korunur; ek olarak party_ledger_movements'a
 * CH_ODEME_PARTNER kaydı açılır. Silme anında CANCELLED_CH_ODEME_PARTNER ile ters yazılır.
 */
export function computePartyBalanceDelta(tutar: number, islemTipi: string): number {
  const amt = Math.abs(parseFloat(String(tutar ?? 0)) || 0);
  if (!amt) return 0;
  switch (String(islemTipi || '').toUpperCase().trim()) {
    case 'MAAS_HAKKEDIS':
    case 'BONUS_HAKKEDIS':
    case 'ORTAK_DAGITIM_KAR':
    case 'ORTAK_SERMAYE_TAHSILAT':
    case 'ORTAK_PARA_GIRIS':
      return amt;
    case 'MAAS_ODEME':
    case 'AVANS_ODEME':
    case 'CEZA_ODEME':
    case 'ORTAK_DAGITIM_ZARAR':
    case 'ORTAK_SERMAYE_ODEME':
    case 'ORTAK_PARA_CIKIS':
    case 'ORTAK_SERMAYE_CIKIS':
    case 'CH_ODEME_PARTNER':
      return -amt;
    case 'AVANS_MAHSUP':
      return 0;
    default:
      return 0;
  }
}

/**
 * cari_hesap_id verilen bir UUID'nin hangi tabloya ait olduğunu tespit eder.
 * CH_ODEME / CH_TAHSILAT işlemlerinde hangi kolona (`customer_id` mı `party_id` mi)
 * yazılacağını ve hangi tablonun `balance` alanının güncelleneceğini belirler.
 *
 *   - 'customer' → cash_lines.customer_id'ye yaz, customers.balance güncelle
 *   - 'supplier' → cash_lines.party_id'ye yaz, suppliers.balance güncelle
 *   - 'employee' | 'partner' → cash_lines.party_id'ye yaz, parties.balance güncelle
 *   - null      → UUID hiçbir yerde yok; insert'i yine de yap ama balance güncelleme
 *
 * ESKİ MİRAS DÜZELTMESİ: Daha önce tedarikçi ödemeleri `customer_id` kolonuna
 * yanlışlıkla yazılıyordu (ARZENGROUP vakası). Bu tespit sayesinde INSERT'ten
 * önce doğru kolon seçilir ve `customer_id` ile `party_id` artık karışmaz.
 */
type CariAccountKind = 'customer' | 'supplier' | 'employee' | 'partner' | null;

export async function resolveCariAccountKind(
  accountId: string | null | undefined,
  callerHint?: 'supplier' | 'customer' | null,
): Promise<CariAccountKind> {
  if (!accountId) return null;
  const id = String(accountId).trim();
  if (!id) return null;
  const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);

  // callerHint === 'supplier' ise müşteri yerine önce tedarikçi tablosuna bak.
  // Sebep: aynı UUID hem customers hem suppliers tablosunda olabilir (legacy merge
  // yapılmamış cariler — ör. kasap BADIA). CH_ODEME bağlamında caller zaten
  // "bu tedarikçi ödemesidir" biliyor; müşteri tarafı öncelik kazanmamalı.
  const probeOrder: CariAccountKind[] =
    callerHint === 'supplier'
      ? ['supplier', 'customer', 'partner', 'employee']
      : callerHint === 'customer'
      ? ['customer', 'supplier', 'partner', 'employee']
      : ['customer', 'supplier', 'partner', 'employee'];

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    try {
      const { postgrest } = await import('./postgrestClient');
      // Sırayla ara: callerHint varsa ona göre, yoksa müşteri önce
      for (const kind of probeOrder) {
        if (kind === 'customer') {
          const c = await postgrest.get<any[]>(
            `/rex_${firmNr}_customers`,
            { select: 'id', id: `eq.${id}`, limit: '1' },
            { schema: 'public' },
          );
          if (Array.isArray(c) && c.length > 0) return 'customer';
        } else if (kind === 'supplier') {
          const s = await postgrest.get<any[]>(
            `/rex_${firmNr}_suppliers`,
            { select: 'id', id: `eq.${id}`, limit: '1' },
            { schema: 'public' },
          );
          if (Array.isArray(s) && s.length > 0) return 'supplier';
        } else if (kind === 'employee' || kind === 'partner') {
          const p = await postgrest.get<any[]>(
            `/rex_${firmNr}_parties`,
            { select: 'id,card_type', id: `eq.${id}`, limit: '1' },
            { schema: 'public' },
          );
          if (Array.isArray(p) && p.length > 0) {
            const ct = String(p[0]?.card_type || '').toLowerCase();
            if (kind === 'partner' && ct === 'partner') return 'partner';
            if (kind === 'employee' && ct !== 'partner') return 'employee';
            return ct === 'partner' ? 'partner' : 'employee';
          }
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  try {
    const { rows } = await postgres.query(
      `SELECT
         EXISTS(SELECT 1 FROM rex_${firmNr}_customers WHERE id = $1::uuid) AS is_customer,
         EXISTS(SELECT 1 FROM rex_${firmNr}_suppliers WHERE id = $1::uuid) AS is_supplier,
         (SELECT card_type FROM rex_${firmNr}_parties WHERE id = $1::uuid LIMIT 1) AS party_card_type`,
      [id],
    );
    const r = rows?.[0] || {};
    if (callerHint === 'supplier') {
      if (r.is_supplier) return 'supplier';
      if (r.is_customer) return 'customer';
    } else {
      if (r.is_customer) return 'customer';
      if (r.is_supplier) return 'supplier';
    }
    if (r.party_card_type) {
      return String(r.party_card_type).toLowerCase() === 'partner' ? 'partner' : 'employee';
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * cash_lines INSERT body'sinde `customer_id` ve `party_id` kolonlarını cari türüne göre doldurur.
 * Tedarikçi ödemelerinde party_id, müşteri tahsilatlarında customer_id set edilir.
 */
export function splitCariAccountForCashLine(
  kind: CariAccountKind,
  accountId: string | null | undefined
): { customer_id: string | null; party_id: string | null } {
  if (!accountId) return { customer_id: null, party_id: null };
  const id = String(accountId).trim();
  if (!id) return { customer_id: null, party_id: null };
  switch (kind) {
    case 'customer':
      return { customer_id: id, party_id: null };
    case 'supplier':
    case 'employee':
    case 'partner':
      return { customer_id: null, party_id: id };
    default:
      // Tür tespit edilemedi — geriye dönük uyumluluk için customer_id'ye yaz (eski davranış).
      return { customer_id: id, party_id: null };
  }
}

// ===== TYPES =====

export interface Kasa {
  id: string;
  firma_id: string;
  kasa_kodu: string;
  kasa_adi: string;
  aciklama?: string;
  bakiye: number;
  id_bakiye: number;
  id_doviz_kodu: string;
  aktif: boolean;
  olusturma_tarihi: string;
  guncelleme_tarihi: string;
}

export interface KasaIslemi {
  id?: string;
  firma_id: string;
  donem_id?: string;
  kasa_id: string;
  islem_no?: string;
  islem_tarihi: string;
  islem_saati?: string;
  duzenlenme_tarihi?: string;
  islem_tipi: string;
  tutar: number;
  islem_aciklamasi?: string;
  cari_hesap_id?: string;
  cari_hesap_kodu?: string;
  cari_hesap_unvani?: string;
  doviz_kodu?: string;
  /**
   * 1 birim kasa dövizi → kaç birim firma ana para (cash_lines.exchange_rate).
   * Aynı dövizde 1; çapraz tahsilatta örn. IQD→USD ≈ 1/1310.
   */
  exchange_rate?: number;
  /** cash_lines.sign. Virman hedef satırında +1, kaynakta −1. */
  sign?: number;
  /**
   * Cari/defter tutarı (firma ana para). Çapraz dövizde amount ≠ dovizli_tutar.
   * cash_lines.f_amount olarak yazılır.
   */
  dovizli_tutar?: number;
  /**
   * true: çapraz kur yok. exchange_rate ve f_amount boş kalır;
   * kasa tutarı ana para diye yazılmaz.
   */
  fx_rate_absent?: boolean;
  /**
   * Hesap para birimindeki tutar (maaş borcu, ortak).
   * undefined: eski davranış (kasa tutarı).
   * null: kur yok, hesaba yabancı sayı yazılmaz.
   */
  hesap_tutari?: number | null;
  olusturma_tarihi?: string;
  guncelleme_tarihi?: string;
  ozel_kod?: string;
  /** Geçmiş tarihe işlem kaydı audit bayrağı (UI onayı ile set edilir). */
  is_back_dated?: boolean | string | number;
  /** Detay modalında gösterilen ek alanlar (Logo/ERP uyumluluğu) */
  makbuz_no?: string;
  durumu?: string;
  ticari_islem_grubu?: string;
  kullanilacak_para_birimi?: string;
  nakit_indirimli?: boolean | string | number;
  teminat_riskini_etkileyecek?: boolean | string;
  riski_etkileyecek?: boolean | string;
  isyeri_adi?: string;
  isyeri_kodu?: string;
  satis_elemani_kodu?: string;
  yetki_kodu?: string;
  kasa_aciklamasi?: string;
  muhasebe_fis_no?: string;
  // New fields for Virman / Bank / Expense
  target_register_id?: string;
  target_register_name?: string; // Add this line
  /** Çapraz döviz virman: hedef kasa para birimi (kaynak doviz_kodu ile farklı olabilir). */
  target_doviz_kodu?: string;
  bank_id?: string;
  bank_account_id?: string;
  expense_card_id?: string;
  /**
   * Gider Yönetimi expenses satırını zaten yazdıysa kasa ikinci gider açmasın.
   * Yalnızca expenseAPI.create nakit yolunda true.
   */
  skipExpenseMirror?: boolean;
  tax_rate?: number;
  withholding_tax_rate?: number;
  /**
   * Kasa İşlemleri UI: bağlı `sales.fiche_no` rezervasyon peşinatı mı?
   * `fetchKasaIslemleri` içinde `sales.is_deposit=true` olan fişler için true
   * set edilir. Sadece bilgi amaçlı; bakiye/borç hesaplarına etki etmez.
   * (Bkz. `src/utils/cashLineReservationDeposit.ts` — Bug 22 / Plan §6)
   */
  is_reservation_deposit?: boolean;
  /** Bağlı satış faturasının fiş numarası. Kasa anahtarı islem_no olarak kalır. */
  linked_sale_fiche?: string;
  /**
   * Kasa İşlemleri UI: bu satırın `cash_lines.payment_method` ham değeri
   * (cash / card / credit / transfer vb.). Yeni "Ödeme Tipi" kolonu için.
   * DB'de yazılı değer genelde POS: 'cash' | 'card' | 'veresiye'; fatura
   * tahsilatlarında 'Nakit' / 'Kredi Kartı' / 'Veresiye' / 'Havale' da olabilir.
   * (Bkz. `src/utils/cashLinePaymentType.ts`)
   */
  payment_method?: string | null;
  /** Polimorfik cari ref — Personel/Şirket Ortağı işlemleri için (customer_id ayrı tutulur) */
  party_id?: string;
  party_code?: string;
  party_name?: string;
  /**
   * Ekleyen kişi. Satış fişindeki `cashier` / `created_by_user_id` ile aynı kaynak.
   * Şemada kolon yoksa SELECT bunları döndürmez; rapor o zaman boş bırakır.
   */
  cashier?: string;
  olusturan?: string;
  kaydeden?: string;
  username?: string;
  user_name?: string;
  kullanici_adi?: string;
  kullanici?: string;
  created_by_name?: string;
  created_by_user_id?: string;
  user_id?: string;
  created_by?: string;
  olusturan_id?: string;
  kaydeden_id?: string;
}

/** Kasa → mevcut faturaya tahsilat/ödeme (fatura motoru ayrı; yalnızca kasa satırı). */
export const KASA_INVOICE_ISLEM_TIPLERI = [
  'SATIS_FATURASI',
  'ALIS_FATURASI',
  'HIZMET_FATURASI',
  'SATIS_IADE_FATURASI',
  'ALIS_IADE_FATURASI',
] as const;
export type KasaInvoiceIslemTipi = (typeof KASA_INVOICE_ISLEM_TIPLERI)[number];

export type KasaIslemTipi =
  | 'CH_TAHSILAT'
  | 'CH_ODEME'
  | 'KASA_GIRIS'
  | 'KASA_CIKIS'
  | 'BANKA_YATIRILAN'
  | 'BANKADAN_CEKILEN'
  | 'VIRMAN'
  | 'GIDER_PUSULASI'
  | 'VERILEN_SERBEST_MESLEK'
  | 'ALINAN_SERBEST_MESLEK'
  | 'MUSTAHSIL_MAKBUZU'
  | 'ACILIS_BORC'
  | 'ACILIS_ALACAK'
  | 'KUR_FARKI_BORC'
  | 'KUR_FARKI_ALACAK'
  | KasaInvoiceIslemTipi;

export function isKasaInvoiceIslemTipi(tip: string | null | undefined): tip is KasaInvoiceIslemTipi {
  const t = String(tip || '').trim().toUpperCase();
  return (KASA_INVOICE_ISLEM_TIPLERI as readonly string[]).includes(t);
}

export function invoiceCategoryForKasaIslem(tip: KasaInvoiceIslemTipi): 'Satis' | 'Alis' | 'Hizmet' | 'Iade' {
  if (tip === 'SATIS_IADE_FATURASI' || tip === 'ALIS_IADE_FATURASI') return 'Iade';
  if (tip === 'ALIS_FATURASI') return 'Alis';
  if (tip === 'HIZMET_FATURASI') return 'Hizmet';
  return 'Satis';
}

/** Satış iade listesi trcode 3, alış iade listesi trcode 6. Diğerlerinde kategori yeter. */
export function invoiceTypeForKasaIslem(tip: KasaInvoiceIslemTipi): number | undefined {
  if (tip === 'SATIS_IADE_FATURASI') return 3;
  if (tip === 'ALIS_IADE_FATURASI') return 6;
  return undefined;
}

/**
 * Satış/hizmet tahsilatı CH_TAHSILAT (+); alış ödemesi CH_ODEME (−).
 * Satış iadesi kendi tipi ve işaret −1; alış iadesi kendi tipi ve işaret +1.
 * İade cari kartını ikinci kez oynatmaz.
 */
export function postedCashTypeForInvoiceIslem(
  tip: KasaInvoiceIslemTipi,
): 'CH_TAHSILAT' | 'CH_ODEME' | 'SATIS_IADE_FATURASI' | 'ALIS_IADE_FATURASI' {
  if (tip === 'ALIS_FATURASI') return 'CH_ODEME';
  if (tip === 'SATIS_IADE_FATURASI') return 'SATIS_IADE_FATURASI';
  if (tip === 'ALIS_IADE_FATURASI') return 'ALIS_IADE_FATURASI';
  return 'CH_TAHSILAT';
}

export function invoiceCashDescriptionPrefix(tip: KasaInvoiceIslemTipi): string {
  if (tip === 'ALIS_FATURASI') return 'Alış faturası';
  if (tip === 'HIZMET_FATURASI') return 'Hizmet faturası';
  if (tip === 'SATIS_IADE_FATURASI') return 'Satış iade';
  if (tip === 'ALIS_IADE_FATURASI') return 'Alış iade';
  return 'Satış faturası';
}

// ===== API FUNCTIONS =====

/**
 * Get active table name helpers
 */
// getKasaTableName removed - using rewriter

// getLinesTableName removed - using rewriter

/**
 * Tüm kasaları getir
 */
export async function fetchKasalar(params?: {
  aktif?: boolean;
  firm_nr?: string;
}): Promise<Kasa[]> {
  try {
    // If firm_nr is provided, temporarily sync it (safety)
    if (params?.firm_nr) {
      ERP_SETTINGS.firmNr = params.firm_nr;
    }

    // Rely on postgres.query rewriter for multi-tenancy (rex_{firm}_cash_registers)
    const table = 'cash_registers';

    // DEBUG LOG
    console.log(`[KasaService] Fetching from table: ${table}, Current FirmNr: ${ERP_SETTINGS.firmNr}`);

    // params?.aktif !== false means it defaults to true if not provided.
    const isActive = params?.aktif !== false;

    let rows: any[] = [];
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      rows = await postgrest.get<any[]>(
        `/rex_${padKasaFirmNr()}_cash_registers`,
        {
          select: '*',
          is_active: `eq.${isActive ? 'true' : 'false'}`,
          order: 'code.asc',
        },
        { schema: 'public' }
      );
    } else {
      const result = await postgres.query(
        `SELECT * FROM ${table} WHERE is_active = ${isActive} ORDER BY code ASC`
      );
      rows = result.rows || [];
    }

    console.log(`[KasaService] Rows found: ${rows?.length || 0}`);

    const mapped = (rows || []).map(mapDbKasaToKasa);
    // "İlk eklenen kasa varsayılan" kuralı: DB ORDER BY code ASC ile gelir, ancak
    // code manuel verilebildiği için sıra DB'ye eklenme sırasıyla eşleşmez.
    // Burada created_at (yoksa guncelleme_tarihi) artan şekilde sıralayıp
    // deterministik bir "ilk eklenen kasa" listesini tüm tüketicilere (modal,
    // POS, fatura formu) aynı biçimde sunuyoruz.
    return [...mapped].sort((a, b) => {
      const ta = Date.parse(a.olusturma_tarihi || a.guncelleme_tarihi || '') || 0;
      const tb = Date.parse(b.olusturma_tarihi || b.guncelleme_tarihi || '') || 0;
      if (ta !== tb) return ta - tb;
      // Son çare: id'ye göre artan (UUID sıralaması tahmin edilebilirliği bozar ama tutarlı)
      return String(a.id).localeCompare(String(b.id));
    });
  } catch (error: any) {
    console.error('[Kasa] Fetch error:', error);
    // Throw error so component catch block handles it (e.g. mock data or toast)
    throw error;
  }
}

/**
 * Kasa detayını getir
 */
export async function fetchKasa(id: string): Promise<Kasa> {
  try {
    const table = 'cash_registers';
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const rows = await postgrest.get<any[]>(
        `/rex_${padKasaFirmNr()}_cash_registers`,
        { select: '*', id: `eq.${id}`, limit: 1 },
        { schema: 'public' }
      );
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) throw new Error('Kasa bulunamadı');
      return mapDbKasaToKasa(row);
    }
    const { rows } = await postgres.query(
      `SELECT * FROM ${table} WHERE id = $1`,
      [id]
    );

    if (rows.length === 0) throw new Error('Kasa bulunamadı');
    return mapDbKasaToKasa(rows[0]);
  } catch (error: any) {
    console.error('[Kasa] Fetch detail error:', error);
    throw error;
  }
}

/**
 * Yeni kasa oluştur
 */
export async function createKasa(kasa: Omit<Kasa, 'id'>): Promise<string> {
  try {
    const table = 'cash_registers';
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const body: Record<string, unknown> = {
        firm_nr: ERP_SETTINGS.firmNr,
        code: kasa.kasa_kodu || '',
        name: kasa.kasa_adi || '',
        currency_code: kasa.id_doviz_kodu || 'IQD',
        balance: kasa.bakiye || 0,
        is_active: true,
      };
      const rows = await postgrest.post<any[]>(
        `/rex_${padKasaFirmNr()}_cash_registers`,
        body,
        { schema: 'public', prefer: 'return=representation' }
      );
      const row = Array.isArray(rows) ? rows[0] : rows;
      return String(row?.id || '');
    }
    const { rows } = await postgres.query(
      `INSERT INTO ${table} (firm_nr, code, name, currency_code, balance, is_active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        ERP_SETTINGS.firmNr,
        kasa.kasa_kodu || '',
        kasa.kasa_adi || '',
        kasa.id_doviz_kodu || 'IQD',
        kasa.bakiye || 0,
        true
      ]
    );

    return rows[0].id; // Assuming the ID is returned
  } catch (error: any) {
    console.error('[Kasa] Create error:', error);
    throw error;
  }
}

export async function cloneKasa(source: Kasa): Promise<string> {
  const suffix = '-K';
  let code = `${source.kasa_kodu || 'KASA'}${suffix}`;
  let name = `${source.kasa_adi || 'Kasa'} (Kopya)`;
  let n = 2;
  while (n < 50) {
    try {
      return await createKasa({
        firma_id: source.firma_id,
        kasa_kodu: code,
        kasa_adi: name,
        aciklama: source.aciklama,
        bakiye: 0,
        id_bakiye: 0,
        id_doviz_kodu: source.id_doviz_kodu || 'IQD',
        aktif: true,
        olusturma_tarihi: new Date().toISOString(),
        guncelleme_tarihi: new Date().toISOString(),
      });
    } catch {
      code = `${source.kasa_kodu || 'KASA'}${suffix}${n}`;
      name = `${source.kasa_adi || 'Kasa'} (Kopya ${n})`;
      n += 1;
    }
  }
  throw new Error('Kasa klonlanamadı — benzersiz kod üretilemedi.');
}

/**
 * Kasa güncelle
 */
export async function updateKasa(id: string, kasa: Partial<Kasa>): Promise<Kasa> {
  try {
    const table = 'cash_registers';
    const fields: string[] = [];
    const values: any[] = [];
    let i = 1;

    if (kasa.kasa_adi) { fields.push(`name = $${i++}`); values.push(kasa.kasa_adi); }
    if (kasa.kasa_kodu) { fields.push(`code = $${i++}`); values.push(kasa.kasa_kodu); }
    if (kasa.aktif !== undefined) { fields.push(`is_active = ${kasa.aktif}`); }

    values.push(id);
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const patchBody: Record<string, unknown> = {};
      if (kasa.kasa_adi) patchBody.name = kasa.kasa_adi;
      if (kasa.kasa_kodu) patchBody.code = kasa.kasa_kodu;
      if (kasa.aktif !== undefined) patchBody.is_active = kasa.aktif;
      if (Object.keys(patchBody).length === 0) return fetchKasa(id);
      const rows = await postgrest.patch<any[]>(
        `/rex_${padKasaFirmNr()}_cash_registers?id=eq.${encodeURIComponent(id)}`,
        patchBody,
        { schema: 'public', prefer: 'return=representation' }
      );
      const row = Array.isArray(rows) ? rows[0] : rows;
      return mapDbKasaToKasa(row);
    }
    const { rows } = await postgres.query(
      `UPDATE ${table} SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
      values
    );

    return mapDbKasaToKasa(rows[0]);
  } catch (error: any) {
    console.error('[Kasa] Update error:', error);
    throw error;
  }
}

/**
 * Kasa sil
 */
export async function deleteKasa(id: string): Promise<void> {
  try {
    const table = 'cash_registers';
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      await postgrest.patch(
        `/rex_${padKasaFirmNr()}_cash_registers?id=eq.${encodeURIComponent(id)}`,
        { is_active: false },
        { schema: 'public', prefer: 'return=minimal' }
      );
      return;
    }
    await postgres.query(`UPDATE ${table} SET is_active = false WHERE id = $1`, [id]);
  } catch (error: any) {
    console.error('[Kasa] Delete error:', error);
    throw error;
  }
}

/** Cari kod + unvan gösterimi (liste / detay / özet). */
export function formatKasaCariLabel(islem: Pick<KasaIslemi, 'cari_hesap_kodu' | 'cari_hesap_unvani'>): string {
  const code = String(islem.cari_hesap_kodu || '').trim();
  const name = String(islem.cari_hesap_unvani || '').trim();
  if (code && name) return `${code} — ${name}`;
  return name || code || '';
}

type CashLineAccountLookup = { code?: string; name?: string; kind?: string };

/**
 * REST / eksik JOIN sonrası customer_id + party_id → kod/unvan.
 * Açıklama (definition) asla cari unvanı yerine konmaz.
 */
async function resolveCashLineAccountLookups(
  rows: Array<{ customer_id?: string | null; party_id?: string | null }>,
): Promise<{
  byCustomer: Map<string, CashLineAccountLookup>;
  byParty: Map<string, CashLineAccountLookup>;
}> {
  const byCustomer = new Map<string, CashLineAccountLookup>();
  const byParty = new Map<string, CashLineAccountLookup>();
  const customerIds = Array.from(
    new Set(rows.map((r) => String(r.customer_id || '').trim()).filter(Boolean)),
  );
  let partyIds = Array.from(
    new Set(rows.map((r) => String(r.party_id || '').trim()).filter(Boolean)),
  );
  if (customerIds.length === 0 && partyIds.length === 0) {
    return { byCustomer, byParty };
  }

  const firmNr = padKasaFirmNr();

  /** customer_id'de kalan tedarikçi UUID'leri (eski alış/hizmet satırları) için party aramasına ekle */
  const mergeUnresolvedCustomerIdsIntoPartyLookup = () => {
    for (const id of customerIds) {
      if (!byCustomer.has(id) && !partyIds.includes(id)) partyIds.push(id);
    }
  };

  if (shouldUseTenantPostgrestApi()) {
    const { postgrest } = await import('./postgrestClient');
    const customerChunks = chunkIds(customerIds, 80);
    const customerFetched = await Promise.all(
      customerChunks.map((ids) =>
        postgrest
          .get<any[]>(
            `/rex_${firmNr}_customers`,
            { select: 'id,code,name', id: `in.(${ids.join(',')})` },
            { schema: 'public' },
          )
          .catch(() => [] as any[]),
      ),
    );
    for (const fetched of customerFetched) {
      for (const row of Array.isArray(fetched) ? fetched : []) {
        if (!row?.id) continue;
        byCustomer.set(String(row.id), {
          code: row.code != null ? String(row.code) : undefined,
          name: row.name != null ? String(row.name) : undefined,
          kind: 'customer',
        });
      }
    }
    mergeUnresolvedCustomerIdsIntoPartyLookup();
    const partyChunks = chunkIds(partyIds, 80);
    const supplierFetched = await Promise.all(
      partyChunks.map((ids) =>
        postgrest
          .get<any[]>(
            `/rex_${firmNr}_suppliers`,
            { select: 'id,code,name', id: `in.(${ids.join(',')})` },
            { schema: 'public' },
          )
          .catch(() => [] as any[]),
      ),
    );
    for (const suppliers of supplierFetched) {
      for (const row of Array.isArray(suppliers) ? suppliers : []) {
        if (!row?.id) continue;
        byParty.set(String(row.id), {
          code: row.code != null ? String(row.code) : undefined,
          name: row.name != null ? String(row.name) : undefined,
          kind: 'supplier',
        });
      }
    }
    const missingPartyIds = partyIds.filter((id) => !byParty.has(id));
    const missingChunks = chunkIds(missingPartyIds, 80);
    const partiesFetched = await Promise.all(
      missingChunks.map((ids) =>
        postgrest
          .get<any[]>(
            `/rex_${firmNr}_parties`,
            { select: 'id,code,name,card_type', id: `in.(${ids.join(',')})` },
            { schema: 'public' },
          )
          .catch(() => [] as any[]),
      ),
    );
    for (const parties of partiesFetched) {
      for (const row of Array.isArray(parties) ? parties : []) {
        if (!row?.id) continue;
        byParty.set(String(row.id), {
          code: row.code != null ? String(row.code) : undefined,
          name: row.name != null ? String(row.name) : undefined,
          kind: row.card_type != null ? String(row.card_type) : 'employee',
        });
      }
    }
    return { byCustomer, byParty };
  }

  if (customerIds.length > 0) {
    const { rows: custRows } = await postgres.query<{ id: string; code?: string; name?: string }>(
      `SELECT id, code, name FROM customers WHERE id = ANY($1::uuid[])`,
      [customerIds],
    );
    for (const row of custRows || []) {
      byCustomer.set(String(row.id), {
        code: row.code != null ? String(row.code) : undefined,
        name: row.name != null ? String(row.name) : undefined,
        kind: 'customer',
      });
    }
  }
  mergeUnresolvedCustomerIdsIntoPartyLookup();
  if (partyIds.length > 0) {
    const { rows: supRows } = await postgres.query<{ id: string; code?: string; name?: string }>(
      `SELECT id, code, name FROM suppliers WHERE id = ANY($1::uuid[])`,
      [partyIds],
    );
    for (const row of supRows || []) {
      byParty.set(String(row.id), {
        code: row.code != null ? String(row.code) : undefined,
        name: row.name != null ? String(row.name) : undefined,
        kind: 'supplier',
      });
    }
    const missing = partyIds.filter((id) => !byParty.has(id));
    if (missing.length > 0) {
      const { rows: partyRows } = await postgres.query<{
        id: string;
        code?: string;
        name?: string;
        card_type?: string;
      }>(
        `SELECT id, code, name, card_type FROM parties WHERE id = ANY($1::uuid[])`,
        [missing],
      );
      for (const row of partyRows || []) {
        byParty.set(String(row.id), {
          code: row.code != null ? String(row.code) : undefined,
          name: row.name != null ? String(row.name) : undefined,
          kind: row.card_type != null ? String(row.card_type) : 'employee',
        });
      }
    }
  }
  return { byCustomer, byParty };
}

function applyCashLineAccountLookups(
  row: any,
  lookups: {
    byCustomer: Map<string, CashLineAccountLookup>;
    byParty: Map<string, CashLineAccountLookup>;
  },
): any {
  const custId = String(row.customer_id || '').trim();
  const partyId = String(row.party_id || '').trim();
  const cust = custId ? lookups.byCustomer.get(custId) : undefined;
  // party_id yoksa veya customer_id yanlışlıkla tedarikçi UUID taşıyorsa party map'ten çöz
  const party =
    (!cust && partyId ? lookups.byParty.get(partyId) : undefined) ||
    (!cust && custId ? lookups.byParty.get(custId) : undefined);
  const hit = cust || party;
  if (!hit) return row;
  const resolvedId = cust ? custId : partyId || custId;
  return {
    ...row,
    current_account_name: row.current_account_name || hit.name,
    current_account_code: row.current_account_code || hit.code,
    current_account_resolved_id:
      row.current_account_resolved_id || resolvedId || undefined,
    current_account_kind: row.current_account_kind || hit.kind,
  };
}

/**
 * Kasa işlemlerini getir
 */
export async function fetchKasaIslemleri(params?: {
  kasa_id?: string;
  baslangic_tarihi?: string;
  bitis_tarihi?: string;
  firm_nr?: string;
  period_nr?: string;
}): Promise<KasaIslemi[]> {
  try {
    if (params?.firm_nr) ERP_SETTINGS.firmNr = params.firm_nr;
    if (params?.period_nr) ERP_SETTINGS.periodNr = params.period_nr;

    const table = 'cash_lines';
    // customers ve suppliers tablolarını join yap
    // Not: Dinamik tablo isimleri postgres.ts içindeki rewriter tarafından halledilir (rex_ prefixleri)
    let sql = `
      SELECT
        cl.*,
        COALESCE(c.name, s.name, p.name) as current_account_name,
        COALESCE(c.code, s.code, p.code) as current_account_code,
        COALESCE(c.id, s.id, p.id) as current_account_resolved_id,
        CASE
          WHEN c.id IS NOT NULL THEN 'customer'
          WHEN s.id IS NOT NULL THEN 'supplier'
          WHEN p.id IS NOT NULL THEN COALESCE(p.card_type, 'employee')
          ELSE NULL
        END as current_account_kind,
        target_kasa.name as target_register_name,
        target_kasa.code as target_register_code
      FROM ${table} cl
      LEFT JOIN customers c ON cl.customer_id = c.id
      LEFT JOIN suppliers s ON cl.party_id = s.id
        OR (c.id IS NULL AND cl.customer_id IS NOT NULL AND cl.customer_id = s.id)
      LEFT JOIN parties p ON (
          (cl.party_id IS NOT NULL AND cl.party_id = p.id)
          OR (c.id IS NULL AND s.id IS NULL AND cl.customer_id IS NOT NULL AND cl.customer_id = p.id)
        )
        AND s.id IS NULL
      LEFT JOIN cash_registers target_kasa ON cl.target_register_id = target_kasa.id
      WHERE 1=1
    `;

    const values: any[] = [];
    let i = 1;

    if (params?.kasa_id) {
      sql += ` AND cl.register_id = $${i++}::text::uuid`;
      values.push(params.kasa_id);
    }

    if (params?.baslangic_tarihi) {
      sql += ` AND cl.date >= $${i++}`;
      values.push(params.baslangic_tarihi);
    }

    if (params?.bitis_tarihi) {
      sql += ` AND cl.date <= $${i++}`;
      values.push(params.bitis_tarihi);
    }

    let rows: any[] = [];
    if (shouldUseTenantPostgrestApi()) {
      const { postgrest } = await import('./postgrestClient');
      const tableName = `/rex_${padKasaFirmNr()}_${padKasaPeriodNr()}_cash_lines`;
      const query: Record<string, string> = {
        select: buildCashLinesListSelect(),
        order: 'date.desc',
      };
      if (params?.kasa_id) query.register_id = `eq.${params.kasa_id}`;
      // SQL ile aynı sınırlar: date >= baslangic AND date <= bitis.
      // Çift `date` anahtarı çakışmasın diye her iki uç varsa `and=(...)`.
      const dateFrom = params?.baslangic_tarihi;
      const dateTo = params?.bitis_tarihi;
      if (dateFrom && dateTo) {
        query.and = `(date.gte.${dateFrom},date.lte.${dateTo})`;
      } else if (dateFrom) {
        query.date = `gte.${dateFrom}`;
      } else if (dateTo) {
        query.date = `lte.${dateTo}`;
      }
      let fetched: any[];
      try {
        fetched = await postgrest.get<any[]>(tableName, query, { schema: 'public' });
      } catch (selectErr) {
        if (!shouldRetryCashLinesListSelectStar(selectErr)) throw selectErr;
        fetched = await postgrest.get<any[]>(
          tableName,
          { ...query, select: '*' },
          { schema: 'public' },
        );
      }
      rows = (Array.isArray(fetched) ? fetched : []).filter((r: any) => {
        const d = String(r?.date || '').slice(0, 10);
        if (params?.baslangic_tarihi && d < String(params.baslangic_tarihi).slice(0, 10)) return false;
        if (params?.bitis_tarihi && d > String(params.bitis_tarihi).slice(0, 10)) return false;
        return true;
      });
    } else {
      const result = await postgres.query(sql + ` ORDER BY cl.date DESC`, values);
      rows = result.rows || [];
    }

    const needsLookup = rows.some(
      (r) =>
        (r.customer_id || r.party_id) &&
        (!r.current_account_name || !r.current_account_code),
    );
    if (needsLookup) {
      const lookups = await resolveCashLineAccountLookups(rows);
      rows = rows.map((r) => applyCashLineAccountLookups(r, lookups));
    }

    // 4) Rezervasyon peşinatı tespiti (Bug 22 / Plan §6).
    //    `cash_lines.fiche_no` ile eşleşen `sales` satırları içinden
    //    `is_deposit=true` veya `notes LIKE '%deposit:1%'` olanlar
    //    rezervasyon peşinatıdır. Yalnızca `BEA-*` / `BEAUTY-PESINAT-*`
    //    önekli fişler için DB sorgusu atılır; binlerce satırlık kasa
    //    listesinde gereksiz JOIN engellenir.
    const beautyFiches = Array.from(
      new Set(
        rows
          .map((r) => String(r.fiche_no ?? '').trim())
          .filter((f) => isBeautyFicheNo(f)),
      ),
    );
    if (beautyFiches.length > 0) {
      try {
        let salesRows: SalesRowForDepositCheck[] = [];
        let usedRestDeposit = false;
        if (shouldUseTenantPostgrestApi()) {
          try {
            const { postgrest } = await import('./postgrestClient');
            const salesPath = `/rex_${padKasaFirmNr()}_${padKasaPeriodNr()}_sales`;
            const salesChunks = chunkIds(beautyFiches, 80);
            const fetchedChunks = await Promise.all(
              salesChunks.map((fiches) =>
                postgrest.get<any[]>(
                  salesPath,
                  {
                    select: 'fiche_no,is_deposit,notes',
                    fiche_no: `in.(${fiches.join(',')})`,
                  },
                  { schema: 'public' },
                ),
              ),
            );
            for (const part of fetchedChunks) {
              salesRows.push(...mapRestSalesRowsForDepositCheck(part));
            }
            usedRestDeposit = true;
          } catch (restErr) {
            console.warn(
              '[Kasa] rezervasyon peşinatı REST okunamadı, SQL denenecek:',
              (restErr as any)?.message || restErr,
            );
          }
        }
        if (!usedRestDeposit) {
          const salesTable = `rex_${padKasaFirmNr()}_${padKasaPeriodNr()}_sales`;
          const { rows: sqlSalesRows } = await postgres.query<SalesRowForDepositCheck>(
            `SELECT fiche_no, is_deposit, notes
               FROM ${salesTable}
              WHERE fiche_no = ANY($1::text[])`,
            [beautyFiches],
          );
          salesRows = sqlSalesRows || [];
        }
        const depositSet = detectReservationDepositFiches(beautyFiches, salesRows);
        if (depositSet.size > 0) {
          rows = rows.map((r) => {
            const fn = String(r.fiche_no ?? '').trim();
            if (depositSet.has(fn)) {
              return { ...r, is_reservation_deposit: true };
            }
            return r;
          });
        }
      } catch (e) {
        // Sütun eksik (migration 182/182 uygulanmamış) olabilir; UI'ı bozma,
        // sadece logla — Tür kolonu "Satış faturası" etiketiyle kalır.
        console.warn('[Kasa] rezervasyon peşinatı tespiti atlandı:', (e as any)?.message || e);
      }
    }

    // 4b) `special_code='REZERVASYON'` + `transaction_type='CH_TAHSILAT'` →
    // fişsiz rezervasyon tahsilatı (skipInvoice modu). `recordAdvance`
    // (`avansService`) bu kodu nakit/kart/transfer kayıtlarında set eder;
    // skipInvoice modunda sales fişi yazılmadığı için yukarıdaki
    // `sales.is_deposit` tespitine düşmez. Bu blok tutarın Kasa
    // İşlemleri listesinde 🗓 Rezervasyon Peşinatı badge'i ile
    // görünmesini sağlar (CH_TAHSILAT Ciro'dan Hariç, ayrı bölümde
    // gösterilir — kullanıcı datası korunur; sadece etiket/badge eklenir).
    // 07.10.2026 — UI rename: 'AVANS' → 'REZERVASYON'. `transaction_type`
    // hâlâ 'CH_TAHSILAT' (muhasebe semantiği); `special_code` serbest
    // string — UI etiket değişikliği için yeterli.
    rows = rows.map((r) => {
      if ((r as { is_reservation_deposit?: boolean }).is_reservation_deposit === true) return r;
      const code = String((r as { special_code?: string | null }).special_code ?? '').trim().toUpperCase();
      const txType = String((r as { transaction_type?: string | null }).transaction_type ?? '').trim().toUpperCase();
      if (code === 'REZERVASYON' && txType === 'CH_TAHSILAT') {
        return { ...r, is_reservation_deposit: true };
      }
      return r;
    });

    console.log('[Kasa] Fetched cash transactions:', rows.length);

    // Cari unvanı = gerçek cari; definition yalnızca islem_aciklamasi olarak kalır.
    const mapped = rows.map((row) => ({
      ...mapDbIslemToIslem(row),
      cari_hesap_unvani: row.current_account_name || undefined,
      cari_hesap_kodu: row.current_account_code || undefined,
      target_register_name: row.target_register_name,
    }));
    try {
      const { attachKasaReservationFiches } = await import('../reservationSaleFicheStore');
      return await attachKasaReservationFiches(mapped);
    } catch (linkErr) {
      console.warn('[Kasa] satış fiş bağı okunamadı:', linkErr instanceof Error ? linkErr.message : linkErr);
      return mapped;
    }
  } catch (error: any) {
    console.error('[Kasa] İşlem fetch error:', error);
    return [];
  }
}

/** Fatura fiş no ile kasa satırı var mı (peşin yazım veya önceki tahsilat/ödeme). */
export async function cashLineExistsForFicheNo(ficheNo: string): Promise<boolean> {
  const trimmed = String(ficheNo || '').trim();
  if (!trimmed) return false;
  try {
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const path = `/rex_${padKasaFirmNr()}_${padKasaPeriodNr()}_cash_lines`;
      const exact = await postgrest.get<any[]>(
        path,
        { select: 'id', fiche_no: `eq.${trimmed}`, limit: 1 },
        { schema: 'public' },
      );
      if (Array.isArray(exact) && exact[0]?.id) return true;
      const prefixed = await postgrest.get<any[]>(
        path,
        { select: 'id', fiche_no: `like.${trimmed}-*`, limit: 1 },
        { schema: 'public' },
      );
      return Array.isArray(prefixed) && !!prefixed[0]?.id;
    }
    const { rows } = await postgres.query<{ id: string }>(
      `SELECT id FROM cash_lines
        WHERE fiche_no::text = $1::text OR fiche_no::text LIKE $2::text
        LIMIT 1`,
      [trimmed, `${trimmed}-%`],
    );
    return !!rows?.[0]?.id;
  } catch (err) {
    console.warn('[Kasa] cashLineExistsForFicheNo:', err);
    return false;
  }
}

/** Aynı fiş ve `fiş-%` satırlarının mutlak tutarı. Kalan iade bunu aşmaz. */
export async function postedCashAmountForFicheNo(ficheNo: string): Promise<number> {
  const trimmed = String(ficheNo || '').trim();
  if (!trimmed) return 0;
  const sumRows = (rows: Array<{ amount?: unknown; fiche_no?: unknown }> | null | undefined): number => {
    let total = 0;
    for (const row of rows || []) {
      const no = String(row?.fiche_no || '').trim();
      if (no !== trimmed && !no.startsWith(`${trimmed}-`)) continue;
      total += Math.abs(Number(row?.amount) || 0);
    }
    return Math.round((total + Number.EPSILON) * 100) / 100;
  };
  try {
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const path = `/rex_${padKasaFirmNr()}_${padKasaPeriodNr()}_cash_lines`;
      const exact = await postgrest.get<Array<{ amount?: unknown; fiche_no?: unknown }>>(
        path,
        { select: 'amount,fiche_no', fiche_no: `eq.${trimmed}`, limit: 20 },
        { schema: 'public' },
      );
      const prefixed = await postgrest.get<Array<{ amount?: unknown; fiche_no?: unknown }>>(
        path,
        { select: 'amount,fiche_no', fiche_no: `like.${trimmed}-*`, limit: 20 },
        { schema: 'public' },
      );
      return sumRows([...(exact || []), ...(prefixed || [])]);
    }
    const { rows } = await postgres.query<{ total: string | number }>(
      `SELECT COALESCE(SUM(ABS(amount)), 0) AS total
         FROM cash_lines
        WHERE fiche_no::text = $1::text OR fiche_no::text LIKE $2::text`,
      [trimmed, `${trimmed}-%`],
    );
    return Math.round((Number(rows?.[0]?.total) || 0) * 100) / 100;
  } catch (err) {
    console.warn('[Kasa] postedCashAmountForFicheNo:', err);
    return 0;
  }
}

/** PostgREST: kasa hareketi + bakiyeler (atomik DEĞİL; `rest_api` için) */
async function createKasaIslemiViaPostgrest(
  islem: KasaIslemi,
  sign: number,
  ficheNo: string
): Promise<KasaIslemi> {
  const { postgrest } = await import('./postgrestClient');
  const fn = padKasaFirmNr();
  const pn = padKasaPeriodNr();
  const linesPath = `/rex_${fn}_${pn}_cash_lines`;
  const kasaPath = `/rex_${fn}_cash_registers`;
  const bankLinesPath = `/rex_${fn}_${pn}_bank_lines`;
  const bankRegPath = `/rex_${fn}_bank_registers`;

  // cari_hesap_id türünü INSERT'ten ÖNCE tespit et (tedarikçi → party_id, müşteri → customer_id).
  // CH_ODEME bağlamında caller "bu tedarikçi ödemesidir" bildiği için supplier hint'i veriyoruz;
  // aynı UUID hem customers hem suppliers tablosunda olsa bile doğru tablo seçilir.
  const callerHint: 'supplier' | 'customer' | null =
    islem.islem_tipi === 'CH_ODEME' ? 'supplier'
    : islem.islem_tipi === 'CH_TAHSILAT' ? 'customer'
    : null;
  const cariKind = await resolveCariAccountKind(islem.cari_hesap_id, callerHint);
  // Caller zaten party_id gönderdiyse (örn. CH_ODEME_PARTNER), onu koru; aksi halde türüne göre ayır.
  const cariSplit = islem.party_id
    ? { customer_id: null, party_id: islem.party_id }
    : splitCariAccountForCashLine(cariKind, islem.cari_hesap_id);

  const lineBody: Record<string, unknown> = {
    firm_nr: String(ERP_SETTINGS.firmNr),
    period_nr: String(ERP_SETTINGS.periodNr || '01'),
    register_id: islem.kasa_id || null,
    fiche_no: ficheNo,
    date: islem.islem_tarihi || new Date().toISOString(),
    amount: islem.tutar || 0,
    sign,
    definition: islem.islem_aciklamasi || '',
    transaction_type: islem.islem_tipi || '',
    customer_id: cariSplit.customer_id || (cariKind === 'customer' || !cariKind ? islem.cari_hesap_id : null) || null,
    party_id: cariSplit.party_id || islem.party_id || null,
    currency_code: islem.doviz_kodu || 'YEREL',
    exchange_rate: storedExchangeRate(islem),
    f_amount: storedFAmount(islem),
    transfer_status: 0,
    special_code: islem.ozel_kod || '',
    target_register_id: islem.target_register_id || null,
    bank_id: islem.bank_id || null,
    bank_account_id: islem.bank_account_id || null,
    expense_card_id: islem.expense_card_id || null,
    tax_rate: islem.tax_rate || 0,
    withholding_tax_rate: islem.withholding_tax_rate || 0,
    is_back_dated: Boolean(islem.is_back_dated),
  };
  const actorCols = cashLineActorPayload(islem);
  if (actorCols.cashier) lineBody.cashier = actorCols.cashier;
  if (actorCols.created_by_user_id) lineBody.created_by_user_id = actorCols.created_by_user_id;

  const rows = await postCashLine(linesPath, lineBody);
  const mainRow = Array.isArray(rows) ? rows[0] : rows;

  const bumpKasaBalance = async (registerId: string | undefined, delta: number) => {
    if (!registerId || Number.isNaN(delta) || delta === 0) return;
    const cur = await postgrest.get<any[]>(
      kasaPath,
      { select: 'balance', id: `eq.${registerId}`, limit: 1 },
      { schema: 'public' }
    );
    const row = Array.isArray(cur) ? cur[0] : null;
    if (!row) return;
    const nb = Number(row.balance ?? 0) + delta;
    await postgrest.patch(
      `${kasaPath}?id=eq.${encodeURIComponent(String(registerId))}`,
      { balance: nb },
      { schema: 'public', prefer: 'return=minimal' }
    );
  };

  await bumpKasaBalance(islem.kasa_id, Number(islem.tutar || 0) * sign);

  if (islem.party_id) {
    const partyAmt = partyLedgerAmount(islem);
    let partyDelta = computePartyBalanceDelta(partyAmt, islem.islem_tipi);
    let ledgerTrType: string | null = null;
    if (islem.islem_tipi === 'CH_ODEME') {
      ledgerTrType = 'CH_ODEME_PARTNER';
      partyDelta = partyAmt > 0 ? -partyAmt : 0;
    }
    if (partyDelta !== 0) {
      try {
        const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
        const partyPath = `/rex_${firmNr}_parties`;
        const rs = await postgrest.get<any[]>(
          partyPath,
          { select: 'balance', id: `eq.${islem.party_id}`, limit: '1' },
          { schema: 'public' },
        );
        const r = Array.isArray(rs) ? rs[0] : null;
        if (r) {
          await postgrest.patch(
            `${partyPath}?id=eq.${encodeURIComponent(String(islem.party_id))}`,
            { balance: Number(r.balance ?? 0) + partyDelta },
            { schema: 'public', prefer: 'return=minimal' },
          );
        }
      } catch {
        /* payroll API ledger recomputes card balance */
      }
    }
    // CH_ODEME_PARTNER ledger kaydı (audit + hesap ekstresinde görünür)
    if (ledgerTrType) {
      try {
        await ensurePartyPeriodTables();
        const cardType = await resolvePartyCardType(islem.party_id);
        const ledgerPath = `/rex_${fn}_${pn}_party_ledger_movements`;
        const mainRowId = (Array.isArray(mainRow) ? mainRow : (mainRow as any))?.id || null;
        await postgrest.post(
          ledgerPath,
          {
            firm_nr: String(ERP_SETTINGS.firmNr || ''),
            period_nr: String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10),
            party_id: islem.party_id,
            card_type: cardType,
            trcode: 0,
            transaction_type: ledgerTrType,
            date: new Date().toISOString(),
            amount: partyLedgerAmount(islem),
            sign: -1,
            definition: `Ortak adına tedarikçi ödemesi: ${islem.islem_aciklamasi || ''}`.trim(),
            source_module: 'cash_create',
            source_id: mainRowId,
            cash_line_id: mainRowId,
          },
          { schema: 'public', prefer: 'return=minimal' },
        );
      } catch (e) {
        console.warn('[Kasa] CH_ODEME_PARTNER ledger insert (PostgREST) failed:', (e as any)?.message || e);
      }
    }
  }

  if (islem.cari_hesap_id && (islem.islem_tipi === 'CH_ODEME' || islem.islem_tipi === 'CH_TAHSILAT')) {
    const delta = cariCashStoredBalanceDelta(
      resolveKasaCariAmount(islem),
      islem.islem_tipi,
      storedCariTypeFromKind(cariKind),
    );
    if (delta !== 0) {
      const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
      const partnerId = String(islem.cari_hesap_id).trim();
      // Tespit sonucuna göre DOĞRU tabloya yaz. "Önce customer dene" stratejisi tedarikçi
      // ödemelerini müşteri tablosuna düşürüyordu. Şimdi INSERT'te de doğru kolona yazıldı.
      const tryPatch = async (path: string, withFirm: boolean): Promise<boolean> => {
        try {
          const q: Record<string, string> = {
            select: 'balance',
            id: `eq.${partnerId}`,
            limit: '1',
          };
          if (withFirm) q.firm_nr = `eq.${firmNr}`;
          const rs = await postgrest.get<any[]>(path, q, { schema: 'public' });
          const r = Array.isArray(rs) ? rs[0] : null;
          if (!r) return false;
          const nb = Number(r.balance ?? 0) + delta;
          const url = withFirm
            ? `${path}?id=eq.${encodeURIComponent(partnerId)}&firm_nr=eq.${encodeURIComponent(firmNr)}`
            : `${path}?id=eq.${encodeURIComponent(partnerId)}`;
          await postgrest.patch(url, { balance: nb }, { schema: 'public', prefer: 'return=minimal' });
          return true;
        } catch {
          return false;
        }
      };
      if (cariKind === 'customer') {
        await tryPatch(`/rex_${firmNr}_customers`, true);
      } else if (cariKind === 'supplier') {
        await tryPatch(`/rex_${firmNr}_suppliers`, false);
      } else if (cariKind === 'employee' || cariKind === 'partner') {
        // Parties için balance güncellemesi yukarıdaki party_id bloğunda yapıldı.
      } else {
        // Tür tespit edilemedi — fallback: önce customer, yoksa supplier (geriye dönük uyumluluk).
        const patched = await tryPatch(`/rex_${firmNr}_customers`, true);
        if (!patched) await tryPatch(`/rex_${firmNr}_suppliers`, false);
      }
    }

    // Çift yazım: party_ledger_movements (cari tarafı) + account_movements (kasa tarafı).
    // CH_TAHSILAT/CH_ODEME ekstre/raporlarının okuduğu tek kaynak cash_lines olsa da,
    // party_ledger_movements + account_movements aynı bilgiyi denormalize ederek:
    //  - PartnerDetailReportModal (partner/personel) doğrudan buradan okuyor.
    //  - partyStatements.getPartyStatement (employee/partner) UNION ALL buradan okuyor.
    //  - partyMerge/customerMerge UPDATEs bu tablolara yazıyor.
    // Bu yazım olmadan partner/personel kartlarında CH_TAHSILAT/CH_ODEME hareketleri eksik.
    // İşaret yönü (90 yıllık muhasebeci):
    //   customer CH_TAHSILAT (tahsilat, bizim alacağımız azalır) → party_ledger sign: -1
    //   customer CH_ODEME    (müşteriye iade/avans, bizim alacağımız artar)   → party_ledger sign: +1
    //   supplier CH_ODEME    (tedarikçiye ödeme, bizim borcumuz azalır)        → party_ledger sign: +1
    //   supplier CH_TAHSILAT (tedarikçiden iade, bizim borcumuz artar)         → party_ledger sign: -1
    //   account_movements (kasa tarafı) → CH_TAHSILAT +1, CH_ODEME -1.
    // Sadece customer/supplier için yaz; party_id (personel/ortak) zaten üstteki blokta ele alınıyor.
    if (cariKind === 'customer' || cariKind === 'supplier') {
      try {
        await ensurePartyPeriodTables();
        const firmNrP = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
        const periodP = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10);
        const ledgerPath = `/rex_${firmNrP}_${periodP}_party_ledger_movements`;
        const accountPath = `/rex_${firmNrP}_${periodP}_account_movements`;
        const cariAmount = resolveKasaCariAmount(islem);
        const cashAmount = parsePositiveAmount(islem.tutar);
        if (cariAmount > 0 || cashAmount > 0) {
          const customerSign =
            cariKind === 'customer'
              ? (islem.islem_tipi === 'CH_TAHSILAT' ? -1 : 1) // customer CH_TAHSILAT -1 (alacak), CH_ODEME +1 (borç)
              : (islem.islem_tipi === 'CH_ODEME' ? 1 : -1); // supplier CH_ODEME +1 (borç azaltıcı), CH_TAHSILAT -1 (borç artırıcı)
          const cashLineId = (Array.isArray(mainRow) ? mainRow : (mainRow as any))?.id || null;
          // party_ledger_movements: cari tarafı — çapraz dövizde defter (f_amount) tutarı.
          if (cariAmount > 0) {
            await postgrest.post(
              ledgerPath,
              {
                firm_nr: String(ERP_SETTINGS.firmNr || ''),
                period_nr: periodP,
                party_id: islem.cari_hesap_id,
                card_type: cariKind,
                trcode: 0,
                transaction_type: islem.islem_tipi,
                date: islem.islem_tarihi || new Date().toISOString(),
                amount: cariAmount,
                sign: customerSign,
                definition: (islem.islem_aciklamasi || '').trim() || (islem.islem_tipi === 'CH_TAHSILAT' ? 'Cari Tahsilat' : 'Cari Ödeme'),
                source_module: 'cash_create',
                source_id: cashLineId,
                cash_line_id: cashLineId,
              },
              { schema: 'public', prefer: 'return=minimal' },
            );
          }
          // account_movements: kasa tarafı (nakit tutarı).
          if (cashAmount > 0) {
            await postgrest.post(
              accountPath,
              {
                firm_nr: String(ERP_SETTINGS.firmNr || ''),
                period_nr: periodP,
                ref_id: null,
                client_ref: null,
                customer_id: cariKind === 'customer' ? islem.cari_hesap_id : null,
                supplier_id: cariKind === 'supplier' ? islem.cari_hesap_id : null,
                fiche_no: ficheNo,
                date: islem.islem_tarihi || new Date().toISOString(),
                amount: cashAmount,
                sign: islem.islem_tipi === 'CH_TAHSILAT' ? 1 : -1,
                trcode: 0,
                module_nr: 0,
                definition: (islem.islem_aciklamasi || '').trim() || (islem.islem_tipi === 'CH_TAHSILAT' ? 'Cari Tahsilat (Kasa)' : 'Cari Ödeme (Kasa)'),
              },
              { schema: 'public', prefer: 'return=minimal' },
            );
          }
        }
      } catch (e) {
        // Sembolik: cash_lines ve kart balance zaten yazıldı; ledger yazımı başarısız olursa
        // konsola uyarı bırakıp devam ediyoruz (bakiyeler tutar, rapor geç eksik olur).
        console.warn('[Kasa] CH_TAHSILAT/CH_ODEME ledger dual-write (PostgREST) failed:', (e as any)?.message || e);
      }
    }
  }

  if (islem.islem_tipi === 'VIRMAN' && islem.target_register_id) {
    const sourceAmt = parsePositiveAmount(islem.tutar);
    const targetAmt = resolveVirmanTargetCashAmount(islem);
    const sourceRate = resolveKasaExchangeRate(islem);
    const targetCur = String(islem.target_doviz_kodu || islem.doviz_kodu || 'YEREL').trim().toUpperCase();
    const counterBody: Record<string, unknown> = {
      firm_nr: String(ERP_SETTINGS.firmNr),
      period_nr: String(ERP_SETTINGS.periodNr || '01'),
      register_id: islem.target_register_id,
      fiche_no: `${ficheNo}-VRM`,
      date: islem.islem_tarihi || new Date().toISOString(),
      amount: targetAmt,
      sign: 1,
      definition: `${islem.islem_aciklamasi || ''} (Virman Alındı)`,
      transaction_type: 'VIRMAN',
      customer_id: null,
      currency_code: targetCur,
      // Hedef satırda kur: 1 hedef → kaç kaynak (ters); aynı dövizde 1
      exchange_rate: sourceRate !== 1 && sourceRate > 0 ? 1 / sourceRate : 1,
      f_amount: sourceAmt,
      transfer_status: 0,
      special_code: islem.ozel_kod || '',
      target_register_id: islem.kasa_id,
    };
    if (actorCols.cashier) counterBody.cashier = actorCols.cashier;
    if (actorCols.created_by_user_id) counterBody.created_by_user_id = actorCols.created_by_user_id;
    // Çift ayak atomikliği: karşı satır INSERT başarısızsa ana INSERT'i geri al.
    try {
      await postCashLine(linesPath, counterBody, 'return=minimal');
    } catch (e) {
      try {
        await postgrest.delete(
          `${linesPath}?id=eq.${encodeURIComponent(String(mainRow?.id || ''))}`,
          { schema: 'public', prefer: 'return=minimal' },
        );
      } catch { /* best-effort rollback */ }
      throw new Error('Virman karşı satırı yazılamadı; ana satır geri alındı: ' + ((e as any)?.message || e));
    }
    // Hedef kasa bakiyesini güncelle; başarısız olursa her iki satırı temizle ve kaynak kasayı geri al.
    try {
      await bumpKasaBalance(islem.target_register_id, targetAmt);
    } catch (e) {
      try {
        await bumpKasaBalance(islem.kasa_id, -sourceAmt * sign);
      } catch { /* ignore */ }
      try {
        await postgrest.delete(
          `${linesPath}?id=eq.${encodeURIComponent(String(mainRow?.id || ''))}`,
          { schema: 'public', prefer: 'return=minimal' },
        );
      } catch { /* ignore */ }
      try {
        await postgrest.delete(
          `${linesPath}?fiche_no=eq.${encodeURIComponent(`${ficheNo}-VRM`)}`,
          { schema: 'public', prefer: 'return=minimal' },
        );
      } catch { /* ignore */ }
      throw new Error('Virman hedef kasa bakiyesi güncellenemedi; işlem geri alındı: ' + ((e as any)?.message || e));
    }
  } else if (islem.islem_tipi === 'VIRMAN') {
    console.warn('[Kasa] VIRMAN logic SKIPPED. Target register ID missing or falsy:', islem.target_register_id);
  }

  if ((islem.islem_tipi === 'BANKA_YATIRILAN' || islem.islem_tipi === 'BANKADAN_CEKILEN') && islem.bank_id) {
    let bankSign = 0;
    let bankTransType = '';
    if (islem.islem_tipi === 'BANKA_YATIRILAN') {
      bankSign = 1;
      bankTransType = 'BANKA_GIRIS';
    } else {
      bankSign = -1;
      bankTransType = 'BANKA_CIKIS';
    }
    await postgrest.post(
      bankLinesPath,
      {
        firm_nr: String(ERP_SETTINGS.firmNr),
        period_nr: String(ERP_SETTINGS.periodNr || '01'),
        register_id: islem.bank_id,
        fiche_no: islem.islem_no || '',
        date: islem.islem_tarihi || new Date().toISOString(),
        amount: islem.tutar,
        sign: bankSign,
        definition: `${islem.islem_aciklamasi || ''} (Kasa Entegrasyon)`,
        transaction_type: bankTransType,
      },
      { schema: 'public', prefer: 'return=minimal' }
    );
    const curB = await postgrest.get<any[]>(
      bankRegPath,
      { select: 'balance', id: `eq.${islem.bank_id}`, limit: 1 },
      { schema: 'public' }
    );
    const br = Array.isArray(curB) ? curB[0] : null;
    if (br) {
      const nb = Number(br.balance ?? 0) + Number(islem.tutar) * bankSign;
      await postgrest.patch(
        `${bankRegPath}?id=eq.${encodeURIComponent(String(islem.bank_id))}`,
        { balance: nb },
        { schema: 'public', prefer: 'return=minimal' }
      );
    }
  }

  return {
    ...mapDbIslemToIslem(mainRow),
    cari_hesap_id:
      islem.cari_hesap_id ||
      (mainRow as any)?.customer_id ||
      (mainRow as any)?.party_id ||
      undefined,
    cari_hesap_kodu: islem.cari_hesap_kodu,
    cari_hesap_unvani: islem.cari_hesap_unvani,
  };
}

/**
 * Yeni kasa işlemi oluştur
 */
export async function createKasaIslemi(incoming: KasaIslemi): Promise<KasaIslemi> {
  try {
    const skipExpenseMirror = Boolean(incoming.skipExpenseMirror);
    const actorSeed = resolveCashLineActorWrite({
      cashier: incoming.cashier,
      createdByUserId: incoming.created_by_user_id || incoming.created_by || incoming.user_id,
    });
    let islem = {
      ...incoming,
      islem_tipi: String(incoming.islem_tipi || '').trim().toUpperCase(),
      tutar: Math.abs(parseKasaAmount(incoming.tutar)),
      ...(actorSeed.cashier ? { cashier: actorSeed.cashier } : {}),
      ...(actorSeed.createdByUserId ? { created_by_user_id: actorSeed.createdByUserId } : {}),
    };
    delete (islem as { skipExpenseMirror?: boolean }).skipExpenseMirror;
    // Fiş No (fiche_no): caller `islem_no` veya `fiche_no` set etmişse onu kullan;
    // aksi halde benzersiz bir değer üret. cash_lines.fiche_no sütunu UNIQUE ama
    // NULL olabilir; boş bırakırsak Postgres'te UNIQUE constraint no-op sayılır ve
    // cash_lines listeleme/ekstre sorguları boş fiche_no görür. Bu nedenle her
    // zaman dolu bir ficheNo üretiyoruz.
    const explicitNo = String(
      (incoming as { islem_no?: string; fiche_no?: string }).islem_no
      || (incoming as { islem_no?: string; fiche_no?: string }).fiche_no
      || ''
    ).trim();
    const ts = Date.now().toString(36).toUpperCase();
    const rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
    const generated = `KL-${ts}-${rnd}`;
    const ficheNo = explicitNo || generated;
    islem.islem_no = ficheNo;
    // Dönem kontrolü — kapalı dönemde yazma engellenir (PeriodControl entegrasyonu).
    await assertPeriodOpen(
      ERP_SETTINGS.firmNr,
      ERP_SETTINGS.periodNr,
      islem.islem_tarihi || new Date().toISOString(),
    );
    if (
      (islem.islem_tipi === 'CH_TAHSILAT' || islem.islem_tipi === 'CH_ODEME') &&
      !islem.cari_hesap_id
    ) {
      throw new Error('Cari hesap seçilmeden tahsilat/ödeme kaydedilemez');
    }

    if (
      islem.cari_hesap_id &&
      (islem.islem_tipi === 'CH_TAHSILAT' || islem.islem_tipi === 'CH_ODEME')
    ) {
      const canon = await ensureCariAccountInCurrentFirm(islem.cari_hesap_id, {
        code: islem.cari_hesap_kodu,
        name: islem.cari_hesap_unvani,
      });
      if (canon.id) {
        islem = {
          ...islem,
          cari_hesap_id: canon.id,
          cari_hesap_kodu: islem.cari_hesap_kodu || canon.code,
        };
      }
      // Kod/unvan eksikse karttan tamamla (liste Cari kolonu JOIN ile dolar)
      if (!islem.cari_hesap_kodu || !islem.cari_hesap_unvani) {
        const lookups = await resolveCashLineAccountLookups([
          { customer_id: islem.cari_hesap_id, party_id: islem.party_id },
        ]);
        const hit =
          lookups.byCustomer.get(String(islem.cari_hesap_id)) ||
          (islem.party_id ? lookups.byParty.get(String(islem.party_id)) : undefined);
        if (hit) {
          islem = {
            ...islem,
            cari_hesap_kodu: islem.cari_hesap_kodu || hit.code,
            cari_hesap_unvani: islem.cari_hesap_unvani || hit.name,
          };
        }
      }
    }

    const table = 'cash_lines';
    const kasaTable = 'cash_registers';

    let sign = 0;
    switch (islem.islem_tipi) {
      case 'CH_TAHSILAT':
      case 'KASA_GIRIS':
      case 'ALIS_IADE_FATURASI':
      case 'BANKADAN_CEKILEN':
      case 'ALINAN_SERBEST_MESLEK':
      case 'ACILIS_BORC':
      case 'KUR_FARKI_BORC':
      case 'ORTAK_DAGITIM_ZARAR':
      case 'ORTAK_SERMAYE_TAHSILAT':
      case 'ORTAK_PARA_GIRIS':
        sign = 1;
        break;
      case 'CH_ODEME':
      case 'KASA_CIKIS':
      case 'SATIS_IADE_FATURASI':
      case 'BANKA_YATIRILAN':
      case 'VIRMAN':
      case 'GIDER_PUSULASI':
      case 'VERILEN_SERBEST_MESLEK':
      case 'MUSTAHSIL_MAKBUZU':
      case 'ACILIS_ALACAK':
      case 'KUR_FARKI_ALACAK':
      case 'MAAS_ODEME':
      case 'AVANS_ODEME':
      case 'ORTAK_DAGITIM_KAR':
      case 'ORTAK_SERMAYE_ODEME':
      case 'ORTAK_PARA_CIKIS':
      case 'ORTAK_SERMAYE_CIKIS':
        sign = -1;
        break;
      case 'AVANS_MAHSUP':
      case 'MAAS_HAKKEDIS':
      case 'BONUS_HAKKEDIS':
      case 'CEZA_ODEME':
        sign = 0;
        break;
      default:
        sign = islem.islem_tipi.includes('CIKIS') || islem.islem_tipi.includes('ODEME') ? -1 : 1;
    }

    // cari_hesap_id türünü INSERT'ten ÖNCE tespit et (tedarikçi → party_id, müşteri → customer_id).
    // CH_ODEME bağlamında caller supplier hint'i verir; UUID her iki tabloda olsa bile doğru yazılır.
    const callerHint: 'supplier' | 'customer' | null =
      islem.islem_tipi === 'CH_ODEME' ? 'supplier'
      : islem.islem_tipi === 'CH_TAHSILAT' ? 'customer'
      : null;
    const cariKind = await resolveCariAccountKind(islem.cari_hesap_id, callerHint);
    const cariSplit = islem.party_id
      ? { customer_id: null as string | null, party_id: islem.party_id }
      : (() => {
          const s = splitCariAccountForCashLine(cariKind, islem.cari_hesap_id);
          return { customer_id: s.customer_id, party_id: s.party_id };
        })();
    if (cariSplit.customer_id) islem = { ...islem, cari_hesap_id: cariSplit.customer_id };
    if (cariSplit.party_id && !islem.party_id) islem = { ...islem, party_id: cariSplit.party_id };

    if (isGiderPusulasiType(islem.islem_tipi) && !skipExpenseMirror) {
      const redirected = await redirectGiderPusulasiCreate(islem);
      if (redirected) return redirected;
    }

    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      console.log('[Kasa] PostgREST işlem. Type:', islem.islem_tipi, 'Target:', islem.target_register_id);
      const created = await createKasaIslemiViaPostgrest(islem, sign, ficheNo);
      if (isGiderPusulasiType(islem.islem_tipi) && !skipExpenseMirror && created?.id) {
        await upsertExpenseLinkedToCashLine({
          cashLineId: String(created.id),
          amount: islem.tutar,
          definition: islem.islem_aciklamasi || 'Gider',
          date: islem.islem_tarihi || new Date().toISOString(),
          registerId: islem.kasa_id,
          ficheNo: created.islem_no || ficheNo,
          category: islem.ozel_kod || '',
        });
      }
      return created;
    }

    // Start transaction
    const writeActor = await ensureCashLineActorColumns();
    const actorColsPg = cashLineActorPayload(islem);
    await postgres.query('BEGIN');
    console.log('[Kasa] Transaction STARTED. Type:', islem.islem_tipi, 'Target:', islem.target_register_id);

    const { rows } = await postgres.query(
      `INSERT INTO ${table} (
         firm_nr, period_nr, register_id, fiche_no, date, amount, sign, definition, transaction_type,
         customer_id, party_id, currency_code, exchange_rate, f_amount, transfer_status, special_code,
         target_register_id, bank_id, bank_account_id, expense_card_id, tax_rate, withholding_tax_rate,
         is_back_dated${writeActor ? ', cashier, created_by_user_id' : ''}
       )
         VALUES (
           $1::text,
           $2::text,
           $3::text::uuid,
           $4::text,
           $5::text::date,
           $6::text::numeric,
           $7::text::integer,
           $8::text,
           $9::text,
           $10::text::uuid,
           $11::text::uuid,
           $12::text,
           $13::text::numeric,
           $14::text::numeric,
           0,
           $15::text,
           $16::text::uuid,
           $17::text::uuid,
           $18::text::uuid,
           $19::text::uuid,
           $20::text::numeric,
           $21::text::numeric,
           $22::boolean${writeActor ? ', $23::text, $24::text::uuid' : ''}
         ) RETURNING *`,
      [
        ERP_SETTINGS.firmNr,
        ERP_SETTINGS.periodNr || '01',
        islem.kasa_id || null,
        ficheNo,
        islem.islem_tarihi || new Date().toISOString(),
        islem.tutar || 0,
        sign,
        islem.islem_aciklamasi || '',
        islem.islem_tipi || '',
        cariSplit.customer_id || islem.cari_hesap_id || null,
        cariSplit.party_id || islem.party_id || null,
        islem.doviz_kodu || 'YEREL',
        storedExchangeRate(islem),
        storedFAmount(islem),
        islem.ozel_kod || '',
        islem.target_register_id || null,
        islem.bank_id || null,
        islem.bank_account_id || null,
        islem.expense_card_id || null,
        islem.tax_rate || 0,
        islem.withholding_tax_rate || 0,
        Boolean(islem.is_back_dated),
        ...(writeActor ? [actorColsPg.cashier, actorColsPg.created_by_user_id] : []),
      ]
    );

    // Update kasa balance
    await postgres.query(
      `UPDATE ${kasaTable} SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
      [(islem.tutar * sign).toString(), islem.kasa_id]
    );

    if (islem.islem_tipi === 'VIRMAN' && islem.target_register_id === islem.kasa_id) {
      throw new Error('Kaynak ve hedef kasa aynı olamaz (virman)');
    }

    // Update current account balance for CH_ODEME and CH_TAHSILAT
    // Önemli: Kasa sign (+1/-1) cariye uygulanmaz. Tahsilat/ödeme açık bakiyeyi düşürür (-ABS).
    // CH_TAHSILAT: müşteriden tahsilat → alacak → borç ↓
    // CH_ODEME: tedarikçiye/müşteriye ödeme → açık ↓
    // Çapraz döviz: cari delta = dovizli_tutar (firma ana para); kasa amount ayrı.
    // TÜR TESPİTİ: INSERT'te olduğu gibi burada da cariKind'e göre doğru tabloya yaz.
    // Eski "önce customer dene, yoksa supplier" yaklaşımı supplier ödemelerini müşteri tablosuna
    // düşürüyordu. cariKind=null ise (UUID hiçbir yerde yok) yine de fallback denenir.
    if (islem.cari_hesap_id && (islem.islem_tipi === 'CH_ODEME' || islem.islem_tipi === 'CH_TAHSILAT')) {
      const delta = cariCashStoredBalanceDelta(
        resolveKasaCariAmount(islem),
        islem.islem_tipi,
        storedCariTypeFromKind(cariKind),
      );
      if (delta !== 0) {
        const deltaStr = delta.toString();
        const partnerId = islem.cari_hesap_id;
        if (cariKind === 'customer') {
          await postgres.query(
            `UPDATE customers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid AND firm_nr = $3::text`,
            [deltaStr, partnerId, normalizeFirmTableNr(ERP_SETTINGS.firmNr)],
          );
        } else if (cariKind === 'supplier') {
          await postgres.query(
            `UPDATE suppliers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
            [deltaStr, partnerId],
          );
        } else if (cariKind === 'employee' || cariKind === 'partner') {
          // Parties bakiyesi yukarıdaki party_id bloğunda güncelleniyor.
        } else {
          // Tür tespit edilemedi — geriye dönük uyumluluk: önce customer, yoksa supplier.
          const { rowCount: custCount } = await postgres.query(
            `UPDATE customers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid AND firm_nr = $3::text`,
            [deltaStr, partnerId, normalizeFirmTableNr(ERP_SETTINGS.firmNr)],
          );
          if (!custCount) {
            await postgres.query(
              `UPDATE suppliers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
              [deltaStr, partnerId],
            );
          }
        }
      }
    }

    // Çift yazım (direct path): party_ledger_movements + account_movements.
    // CH_TAHSILAT/CH_ODEME için cari/kasa simetrisi aynı PostgREST path'teki gibi.
    // İşaret yönü (90 yıllık muhasebeci):
    //   customer CH_TAHSILAT → party_ledger sign: -1 (alacak/azaltıcı)
    //   customer CH_ODEME    → party_ledger sign: +1 (borç/artırıcı)
    //   supplier CH_ODEME    → party_ledger sign: +1 (borç/azaltıcı)
    //   supplier CH_TAHSILAT → party_ledger sign: -1 (borç/artırıcı)
    //   account_movements (kasa) → CH_TAHSILAT +1, CH_ODEME -1.
    if (cariKind === 'customer' || cariKind === 'supplier') {
      try {
        await ensurePartyPeriodTables();
        const cariAmount = resolveKasaCariAmount(islem);
        const cashAmount = parsePositiveAmount(islem.tutar);
        const partnerId = islem.cari_hesap_id;
        if ((cariAmount > 0 || cashAmount > 0) && partnerId) {
          const customerSign =
            cariKind === 'customer'
              ? (islem.islem_tipi === 'CH_TAHSILAT' ? -1 : 1)
              : (islem.islem_tipi === 'CH_ODEME' ? 1 : -1);
          const cashLineId = rows[0]?.id;
          if (cariAmount > 0) {
            await postgres.query(
              `INSERT INTO ${partyLedgerTable()} (
                 firm_nr, period_nr, party_id, card_type, trcode, transaction_type,
                 date, amount, sign, definition, source_module, source_id, cash_line_id
               ) VALUES (
                 $1::text, $2::text, $3::text::uuid, $4::text, 0, $5::text,
                 $6::text::timestamptz, $7::text::numeric, $8::integer, $9::text,
                 'cash_create', $10::text::uuid, $10::text::uuid
               )`,
              [
                String(ERP_SETTINGS.firmNr || ''),
                String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10),
                partnerId,
                cariKind,
                islem.islem_tipi,
                islem.islem_tarihi || new Date().toISOString(),
                cariAmount.toString(),
                customerSign,
                (islem.islem_aciklamasi || '').trim() || (islem.islem_tipi === 'CH_TAHSILAT' ? 'Cari Tahsilat' : 'Cari Ödeme'),
                cashLineId,
              ],
            );
          }
          // account_movements: kasa tarafı (nakit tutarı).
          if (cashAmount > 0) {
            await postgres.query(
              `INSERT INTO rex_${normalizeFirmTableNr(ERP_SETTINGS.firmNr)}_${String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10)}_account_movements (
                 firm_nr, period_nr, ref_id, client_ref, customer_id, supplier_id, fiche_no,
                 date, amount, sign, trcode, module_nr, definition
               ) VALUES (
                 $1::text, $2::text, NULL, NULL, $3::text::uuid, $4::text::uuid, $5::text,
                 $6::text::timestamptz, $7::text::numeric, $8::integer, 0, 0, $9::text
               )`,
              [
                String(ERP_SETTINGS.firmNr || ''),
                String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10),
                cariKind === 'customer' ? partnerId : null,
                cariKind === 'supplier' ? partnerId : null,
                ficheNo,
                islem.islem_tarihi || new Date().toISOString(),
                cashAmount.toString(),
                islem.islem_tipi === 'CH_TAHSILAT' ? 1 : -1,
                (islem.islem_aciklamasi || '').trim() || (islem.islem_tipi === 'CH_TAHSILAT' ? 'Cari Tahsilat (Kasa)' : 'Cari Ödeme (Kasa)'),
              ],
            );
          }
        }
      } catch (e) {
        // cash_lines + balance zaten yazıldı; ledger yazımı başarısızsa konsola uyarı bırakıp devam.
        console.warn('[Kasa] CH_TAHSILAT/CH_ODEME ledger dual-write (direct) failed:', (e as any)?.message || e);
      }
    }

    // Parties (Personel / Şirket Ortağı) — party_id ile polymorphic bakiye güncelleme.
    // Personel: MAAS_ODEME/AVANS_ODEME (−tutar, ödenmemiş maaş alacağı ↓).
    // Ortağı nakit: ORTAK_SERMAYE_TAHSILAT (kasa +, bakiye +), ORTAK_SERMAYE_ODEME (kasa −, bakiye −).
    // CH_ODEME + party_id → tedarikçi ödemesi firma ortak adına yapıldı; ortağın firmadan alacağı azalır.
    // Kâr/zarar dağıtımı kasa yazmaz; ledger + parties.balance partnerDistribution içinde güncellenir.
    if (islem.party_id) {
      const partyAmt = partyLedgerAmount(islem);
      let partyDelta = computePartyBalanceDelta(partyAmt, islem.islem_tipi);
      let ledgerTrType: string | null = null;
      // CH_ODEME_PARTNER: cash_lines.transaction_type CH_ODEME kalır; ek ledger CH_ODEME_PARTNER yazılır
      if (islem.islem_tipi === 'CH_ODEME') {
        ledgerTrType = 'CH_ODEME_PARTNER';
        partyDelta = partyAmt > 0 ? -partyAmt : 0;
      }
      if (partyDelta !== 0) {
        await postgres.query(
          `UPDATE rex_${normalizeFirmTableNr(ERP_SETTINGS.firmNr)}_parties SET balance = balance + $1::text::numeric, updated_at = NOW() WHERE id = $2::text::uuid`,
          [partyDelta.toString(), islem.party_id],
        );
      }
      if (ledgerTrType) {
        await ensurePartyPeriodTables();
        const cardType = await resolvePartyCardType(islem.party_id);
        await postgres.query(
          `INSERT INTO ${partyLedgerTable()} (
             firm_nr, period_nr, party_id, card_type, trcode, transaction_type,
             date, amount, sign, definition, source_module, source_id, cash_line_id
           ) VALUES (
             $1::text, $2::text, $3::text::uuid, $4::text, 0, $5::text,
             NOW(), $6::text::numeric, $7::integer, $8::text, 'cash_create', $9::text::uuid, $9::text::uuid
           )`,
          [
            String(ERP_SETTINGS.firmNr || ''),
            String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10),
            islem.party_id,
            cardType,
            ledgerTrType,
            partyLedgerAmount(islem).toString(),
            -1,
            `Ortak adına tedarikçi ödemesi: ${islem.islem_aciklamasi || ''}`.trim(),
            rows[0]?.id,
          ],
        );
      }
    }

    // VIRMAN Logic: Create counter transaction if target_register_id is present
    if (islem.islem_tipi === 'VIRMAN' && islem.target_register_id) {
      console.log('[Kasa] Executing VIRMAN Counter Transaction logic for target:', islem.target_register_id);
      const sourceAmt = parsePositiveAmount(islem.tutar);
      const targetAmt = resolveVirmanTargetCashAmount(islem);
      const sourceRate = resolveKasaExchangeRate(islem);
      const targetCur = String(islem.target_doviz_kodu || islem.doviz_kodu || 'YEREL').trim().toUpperCase();
      // Counter transaction: Money IN (+1) for Target Register (hedef döviz tutarı)
      await postgres.query(
        `INSERT INTO ${table} (
           firm_nr, period_nr, register_id, fiche_no, date, amount, sign, definition, transaction_type, 
           customer_id, currency_code, exchange_rate, f_amount, transfer_status, special_code,
           target_register_id${writeActor ? ', cashier, created_by_user_id' : ''}
         ) 
           VALUES (
             $1::text,
             $2::text,
             $3::text::uuid, 
             $4::text, 
             $5::text::date, 
             $6::text::numeric, 
             $7::text::integer, 
             $8::text, 
             $9::text, 
             $10::text::uuid, 
             $11::text, 
             $12::text::numeric, 
             $13::text::numeric, 
             0, 
             $14::text,
             $15::text::uuid${writeActor ? ', $16::text, $17::text::uuid' : ''}
           )`,
        [
          ERP_SETTINGS.firmNr,
          ERP_SETTINGS.periodNr || '01',
          islem.target_register_id, // Target Register
          `${ficheNo}-VRM`, // VIRMAN karşı işlemi için benzersiz fiche_no
          islem.islem_tarihi || new Date().toISOString(),
          targetAmt,
          1, // Sign is +1 (IN) for target
          `${islem.islem_aciklamasi || ''} (Virman Alındı)`, // Modify description
          'VIRMAN',
          null, // No customer
          targetCur,
          sourceRate !== 1 && sourceRate > 0 ? 1 / sourceRate : 1,
          sourceAmt,
          islem.ozel_kod || '',
          islem.kasa_id, // Link back to source register
          ...(writeActor ? [actorColsPg.cashier, actorColsPg.created_by_user_id] : []),
        ]
      );

      // Update Target Kasa Balance (hedef döviz tutarı)
      await postgres.query(
        `UPDATE ${kasaTable} SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
        [targetAmt.toString(), islem.target_register_id]
      );
      console.log('[Kasa] VIRMAN Counter Transaction COMPLETED');
    } else if (islem.islem_tipi === 'VIRMAN') {
      console.warn('[Kasa] VIRMAN logic SKIPPED. Target register ID missing or falsy:', islem.target_register_id);
    }

    // BANK INTEGRATION Logic
    if ((islem.islem_tipi === 'BANKA_YATIRILAN' || islem.islem_tipi === 'BANKADAN_CEKILEN') && islem.bank_id) {
      const bankTable = 'bank_registers';
      const bankLinesTable = 'bank_lines';

      // Determine Bank Transaction Type and Sign
      // BANKA_YATIRILAN: Cash OUT (-1), Bank IN (+1, BANKA_GIRIS)
      // BANKADAN_CEKILEN: Cash IN (+1), Bank OUT (-1, BANKA_CIKIS)

      let bankSign = 0;
      let bankTransType = '';

      if (islem.islem_tipi === 'BANKA_YATIRILAN') {
        bankSign = 1;
        bankTransType = 'BANKA_GIRIS';
      } else {
        bankSign = -1;
        bankTransType = 'BANKA_CIKIS';
      }

      await postgres.query(
        `INSERT INTO ${bankLinesTable} (
           firm_nr, period_nr, register_id, fiche_no, date, amount, sign, definition, transaction_type
         ) 
         VALUES ($1::text, $2::text, $3::text::uuid, $4::text, $5::text::date, $6::text::numeric, $7::text::integer, $8::text, $9::text)`,
        [
          ERP_SETTINGS.firmNr,
          ERP_SETTINGS.periodNr || '01',
          islem.bank_id,
          islem.islem_no || '',
          islem.islem_tarihi || new Date().toISOString(),
          islem.tutar,
          bankSign,
          `${islem.islem_aciklamasi || ''} (Kasa Entegrasyon)`,
          bankTransType
        ]
      );

      // Update Bank Balance
      await postgres.query(
        `UPDATE ${bankTable} SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
        [(islem.tutar * bankSign).toString(), islem.bank_id]
      );
    }

    await postgres.query('COMMIT');

    const mapped = mapDbIslemToIslem(rows[0]);
    mapped.cari_hesap_id = islem.cari_hesap_id || mapped.cari_hesap_id;
    mapped.cari_hesap_kodu = islem.cari_hesap_kodu || mapped.cari_hesap_kodu;
    mapped.cari_hesap_unvani = islem.cari_hesap_unvani || mapped.cari_hesap_unvani;
    if (isGiderPusulasiType(islem.islem_tipi) && !skipExpenseMirror && mapped?.id) {
      await upsertExpenseLinkedToCashLine({
        cashLineId: String(mapped.id),
        amount: islem.tutar,
        definition: islem.islem_aciklamasi || 'Gider',
        date: islem.islem_tarihi || new Date().toISOString(),
        registerId: islem.kasa_id,
        ficheNo: mapped.islem_no || ficheNo,
        category: islem.ozel_kod || '',
      });
    }
    return mapped;
  } catch (error: any) {
    try {
      await postgres.query('ROLLBACK');
    } catch {
      /* BEGIN yoksa veya zaten COMMIT */
    }
    console.error('[Kasa] İşlem create error:', error);
    throw error;
  }
}

function mapDbKasaToKasa(row: any): Kasa {
  return {
    id: row.id,
    firma_id: ERP_SETTINGS.firmNr,
    kasa_kodu: row.code,
    kasa_adi: row.name,
    bakiye: parseKasaAmount(row.balance),
    id_bakiye: parseKasaAmount(row.balance),
    id_doviz_kodu: row.currency_code || 'IQD',
    aktif: row.is_active,
    olusturma_tarihi: row.created_at,
    guncelleme_tarihi: row.updated_at
  };
}

function mapDbIslemToIslem(row: any): KasaIslemi {
  return {
    id: row.id,
    firma_id: ERP_SETTINGS.firmNr,
    kasa_id: row.register_id,
    islem_no: row.fiche_no,
    islem_tarihi: row.date,
    islem_tipi: row.transaction_type,
    tutar: Math.abs(parseKasaAmount(row.amount)),
    islem_aciklamasi: row.definition,
    // fetchKasaIslemleri sonradan reservation deposit tespitinde set eder
    is_reservation_deposit: row.is_reservation_deposit === true,
    // Ödeme Tipi kolonu: cash_lines.payment_method ham değeri (cash/card/veresiye/...)
    payment_method: row.payment_method ?? null,
    // cari_hesap_id: customer_id öncelikli; tedarikçi/personel için party_id fallback.
    // Bu sayede eski müşteri tahsilatları ve yeni tedarikçi ödemelerinin ikisi de
    // CariHesapSelector / CariHesapPicker bileşeninde doğru şekilde görünür.
    cari_hesap_id:
      row.current_account_resolved_id || row.customer_id || row.party_id || undefined,
    cari_hesap_unvani: row.current_account_name || undefined,
    cari_hesap_kodu: row.current_account_code || undefined,
    doviz_kodu: row.currency_code || undefined,
    exchange_rate: row.exchange_rate != null ? Number(row.exchange_rate) || 1 : 1,
    sign: row.sign != null && row.sign !== '' ? Number(row.sign) : undefined,
    dovizli_tutar: row.f_amount !== undefined ? parseFloat(row.f_amount || 0) : undefined,
    ozel_kod: row.special_code || undefined,
    target_register_id: row.target_register_id || undefined,
    bank_id: row.bank_id || undefined,
    bank_account_id: row.bank_account_id || undefined,
    expense_card_id: row.expense_card_id || undefined,
    tax_rate: row.tax_rate !== undefined ? parseFloat(row.tax_rate || 0) : undefined,
    withholding_tax_rate: row.withholding_tax_rate !== undefined ? parseFloat(row.withholding_tax_rate || 0) : undefined,
    party_id: row.party_id || undefined,
    olusturma_tarihi: row.created_at,
    ...copyCashLineActorFields(row),
  };
}

/**
 * Kasa işlemini sil — bakiye ters yönde geri alınır.
 * VIRMAN ise eşli karşı satır, banka entegrasyonu varsa bank_lines satırı,
 * CH_TAHSILAT/CH_ODEME ise cari/tedarikçi bakiyesi de tersine alınır.
 */
export async function deleteKasaIslemi(id: string): Promise<void> {
  if (!id) throw new Error('Silinecek işlem ID boş');

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    return await deleteKasaIslemiViaPostgrest(id);
  }

  const table = 'cash_lines';
  const kasaTable = 'cash_registers';

  // 1) Satırı oku
  const { rows: prevRows } = await postgres.query(
    `SELECT * FROM ${table} WHERE id = $1::text::uuid LIMIT 1`,
    [id]
  );
  const row = prevRows?.[0];
  if (!row) throw new Error('İşlem bulunamadı');

  const amount = Math.abs(parseKasaAmount(row.amount));
  const cariAmount = cashLineCariLedgerAmount(row.amount, row.f_amount, row.exchange_rate);
  const sign = effectiveKasaPostedSign(row.sign, row.transaction_type);
  const registerId = row.register_id;
  const targetRegisterId = row.target_register_id;
  const ficheNo = row.fiche_no || '';
  const trType = row.transaction_type || '';
  const customerId = row.customer_id;
  const bankId = row.bank_id;
  const partyId = row.party_id;

  await postgres.query('BEGIN');
  try {
    // 2) Kasa bakiyesini geri al
    if (registerId) {
      await postgres.query(
        `UPDATE ${kasaTable} SET balance = balance - $1::text::numeric WHERE id = $2::text::uuid`,
        [(amount * sign).toString(), registerId]
      );
    }

    // 3) Cari hesap entegrasyonu — orijinal işlem cari bakiyeyi -tutar ile değiştirmişti, geri al
    // DELETE tarafında da INSERT tarafıyla simetrik olmalı: customer_id → customers,
    // party_id (supplier/employee/partner) → suppliers veya parties. customerId+partyId
    // aynı satırda ikisi birden olamaz, ama eski veride yanlışlıkla customer_id'ye
    // tedarikçi UUID'si yazılmış olabilir — bu durumda partyId NULL'dır ve customerId
    // üzerinden tespit yaparız.
    // Çapraz döviz: geri alma tutarı f_amount (cari), kasa amount değil.
    if ((customerId || partyId) && (trType === 'CH_ODEME' || trType === 'CH_TAHSILAT')) {
        const probeId = String(partyId || customerId || '');
        // CH_ODEME → tedarikçi ödemesi, CH_TAHSILAT → müşteri tahsilatı.
        // Her iki yönde aynı UUID hem customers hem suppliers'da olabilir; caller hint
        // doğru tabloyu seçmeyi garantiler.
        const delHint: 'supplier' | 'customer' | null =
          trType === 'CH_ODEME' ? 'supplier'
          : trType === 'CH_TAHSILAT' ? 'customer'
          : null;
        const delKind = await resolveCariAccountKind(probeId, delHint);
        const delta = -cariCashStoredBalanceDelta(cariAmount, trType, storedCariTypeFromKind(delKind));
      if (delta !== 0) {
        const deltaStr = delta.toString();
        // Tedarikçi ödemelerinde party_id dolu (yeni davranış). Müşteri tahsilatlarında
        // customer_id dolu. Eski veride customer_id'ye tedarikçi UUID'si yazılmışsa
        // türü yeniden tespit edip doğru tabloya geri al.
        await ensurePartyPeriodTables();
        if (partyId && (delKind === 'employee' || delKind === 'partner')) {
          // Personel/Şirket ortağı kasa işlemleri için party bakiyesi zaten aşağıdaki
          // 4) adımda ters çevriliyor; burada ek bir şey yapma.
        } else if (delKind === 'supplier') {
          await postgres.query(
            `UPDATE suppliers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
            [deltaStr, probeId],
          );
        } else if (delKind === 'customer') {
          await postgres.query(
            `UPDATE customers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid AND firm_nr = $3::text`,
            [deltaStr, probeId, normalizeFirmTableNr(ERP_SETTINGS.firmNr)],
          );
        } else if (customerId) {
          // Fallback: eski davranış (önce customer, yoksa supplier)
          const { rowCount: custCount } = await postgres.query(
            `UPDATE customers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid AND firm_nr = $3::text`,
            [deltaStr, customerId, normalizeFirmTableNr(ERP_SETTINGS.firmNr)],
          );
          if (!custCount) {
            await postgres.query(
              `UPDATE suppliers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
              [deltaStr, customerId],
            );
          }
        }
      }
    }

    // 4) Party bakiyesini tersine al (Personel / Şirket Ortağı)
    if (partyId) {
      let partyDelta = -computePartyBalanceDelta(amount, trType);
      // CH_ODEME + party_id ise CH_ODEME_PARTNER ledger kaydı yazılmıştı; ters yönde al
      if (trType === 'CH_ODEME') {
        partyDelta = Math.abs(amount || 0);
      }
      if (partyDelta !== 0) {
        await postgres.query(
          `UPDATE rex_${normalizeFirmTableNr(ERP_SETTINGS.firmNr)}_parties SET balance = balance + $1::text::numeric, updated_at = NOW() WHERE id = $2::text::uuid`,
          [partyDelta.toString(), partyId],
        );
      }
    }

    // 5) VIRMAN karşı satırını ve hedef kasa bakiyesini temizle
    if (trType === 'VIRMAN' && targetRegisterId && sign === -1) {
      // Kaynak satırı: ficheNo / sign=-1. Karşı satır fiche_no = `${ficheNo}-VRM`
      const counterFiche = `${ficheNo}-VRM`;
      const { rows: ctr } = await postgres.query(
        `SELECT id, amount FROM ${table}
         WHERE fiche_no = $1::text AND register_id = $2::text::uuid AND transaction_type = 'VIRMAN'
         LIMIT 1`,
        [counterFiche, targetRegisterId]
      );
      const counter = ctr?.[0];
      if (counter) {
        await postgres.query(
          `UPDATE ${kasaTable} SET balance = balance - $1::text::numeric WHERE id = $2::text::uuid`,
          [(parseFloat(counter.amount || 0)).toString(), targetRegisterId]
        );
        await postgres.query(`DELETE FROM ${table} WHERE id = $1::text::uuid`, [counter.id]);
      }
      const { rows: legacyTarget } = await postgres.query(
        `SELECT id, amount FROM ${table}
         WHERE fiche_no = $1::text AND register_id = $2::text::uuid AND transaction_type = 'VIRMAN_TARGET'
         LIMIT 1`,
        [counterFiche, targetRegisterId]
      );
      const legacy = legacyTarget?.[0];
      if (legacy?.id) {
        await postgres.query(
          `UPDATE ${kasaTable} SET balance = balance - $1::text::numeric WHERE id = $2::text::uuid`,
          [(parseFloat(legacy.amount || 0)).toString(), targetRegisterId]
        );
        await postgres.query(`DELETE FROM ${table} WHERE id = $1::text::uuid`, [legacy.id]);
      }
    } else if (trType === 'VIRMAN' && sign === 1) {
      // Karşı tarafın kendisi siliniyorsa kaynak satırı bul ve onu da temizle.
      // Kaynak satırın fiche_no'su, karşı satırın fiche_no'sundan `-VRM` suffix'i atılarak elde edilir.
      if (ficheNo.endsWith('-VRM')) {
        const sourceFiche = ficheNo.slice(0, -4);
        const { rows: src } = await postgres.query(
          `SELECT id, register_id, amount, sign FROM ${table}
           WHERE fiche_no = $1::text AND transaction_type = 'VIRMAN'
           LIMIT 1`,
          [sourceFiche]
        );
        const s = src?.[0];
        if (s) {
          await postgres.query(
            `UPDATE ${kasaTable} SET balance = balance - $1::text::numeric WHERE id = $2::text::uuid`,
            [(parseFloat(s.amount || 0) * parseInt(s.sign || 0, 10)).toString(), s.register_id]
          );
          await postgres.query(`DELETE FROM ${table} WHERE id = $1::text::uuid`, [s.id]);
        }
      }
    }

    // 5) Banka entegrasyonu — orijinal createKasaIslemi'de bank_lines INSERT eklenmişti
    if ((trType === 'BANKA_YATIRILAN' || trType === 'BANKADAN_CEKILEN') && bankId) {
      const bankSign = trType === 'BANKA_YATIRILAN' ? 1 : -1;
      const bankLinesTable = 'bank_lines';
      const bankRegTable = 'bank_registers';
      // Banka satırını fiche_no ile eşleştir
      const { rows: bl } = await postgres.query(
        `SELECT id FROM ${bankLinesTable}
         WHERE fiche_no = $1::text AND register_id = $2::text::uuid
         ORDER BY created_at DESC NULLS LAST
         LIMIT 1`,
        [ficheNo, bankId]
      );
      if (bl?.[0]?.id) {
        await postgres.query(`DELETE FROM ${bankLinesTable} WHERE id = $1::text::uuid`, [bl[0].id]);
      }
      await postgres.query(
        `UPDATE ${bankRegTable} SET balance = balance - $1::text::numeric WHERE id = $2::text::uuid`,
        [(amount * bankSign).toString(), bankId]
      );
    }

    // 6) Party ledger iptal kaydı — Personel/Şirket Ortağı kasa işlemleri için.
    // createKasaIslemi + writePartyLedger çift-ayaklı yazıyor; silme ledger'ı yalnız bırakıyordu.
    // Burada aynı cash_line_id'ye ters işaretli yeni bir ledger satırı açıyoruz (audit trail korunur).
    // CH_ODEME + party_id ise createKasaIslemi'de CH_ODEME_PARTNER kaydı açılmıştı → iptalde bu sanal tip kullanılır.
    if (partyId) {
      let cancelType = trType;
      if (trType === 'CH_ODEME' && PARTY_CANCEL_TYPES.has('CH_ODEME_PARTNER')) {
        cancelType = 'CH_ODEME_PARTNER';
      }
      if (PARTY_CANCEL_TYPES.has(cancelType)) {
        const cardType = await resolvePartyCardType(partyId);
        await writePartyLedgerCancel({
          partyId,
          cardType,
          trType: cancelType,
          amount,
          sign,
          definition: row.definition,
          cashLineId: id,
        });
      }
    }

    // 7) Bağlı gider pusulası (Gider Yönetimi / güzellik) — önce expenses, sonra cash_line.
    // Bakiye yukarıda bir kez tersine alındı. Ayna silinirken tutar ikinci kez eklenmez.
    await deleteExpenseLinkedToCashLine(id, expenseMirrorFiche(trType, ficheNo));

    // 7b) Müşteri/tedarikçi CH_TAHSILAT/CH_ODEME ledger iptal kayıtları (direct path).
    // createKasaIslemi içinde yazılan party_ledger_movements (cash_line_id bağlı) ve
    // account_movements (fiche_no bağlı) satırları ters sign'li CANCELLED_ önekiyle
    // yeni satıra dönüşür (audit trail korunur). Personel/ortak (party_id) iptali
    // yukarıdaki 6. adımda yapıldı.
    if (!partyId && (trType === 'CH_ODEME' || trType === 'CH_TAHSILAT') && (customerId)) {
      try {
        await ensurePartyPeriodTables();
        const probeId2 = String(customerId || '');
        const delHint2: 'supplier' | 'customer' | null =
          trType === 'CH_ODEME' ? 'supplier' : 'CH_TAHSILAT' ? 'customer' : null;
        const delKind2 = await resolveCariAccountKind(probeId2, delHint2);
        if (delKind2 === 'customer' || delKind2 === 'supplier') {
          const customerSign =
            delKind2 === 'customer'
              ? (trType === 'CH_TAHSILAT' ? -1 : 1)
              : (trType === 'CH_ODEME' ? 1 : -1);
          const cancelType = `CANCELLED_${trType}`;
          // Idempotent: aynı cash_line_id + CANCELLED_ varsa tekrar yazma.
          const { rows: existing } = await postgres.query(
            `SELECT id FROM ${partyLedgerTable()}
              WHERE cash_line_id = $1::text::uuid
                AND transaction_type = $2::text
              LIMIT 1`,
            [id, cancelType],
          );
          if (!existing?.[0]?.id) {
            await postgres.query(
              `INSERT INTO ${partyLedgerTable()} (
                 firm_nr, period_nr, party_id, card_type, trcode, transaction_type,
                 date, amount, sign, definition, source_module, source_id, cash_line_id
               ) VALUES (
                 $1::text, $2::text, $3::text::uuid, $4::text, 0, $5::text,
                 NOW(), $6::text::numeric, $7::integer, $8::text,
                 'cash_delete', $9::text::uuid, $9::text::uuid
               )`,
              [
                String(ERP_SETTINGS.firmNr || ''),
                String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10),
                probeId2,
                delKind2,
                cancelType,
                Math.abs(parseKasaAmount(row.amount)).toString(),
                -customerSign,
                `İptal: ${row.definition || trType}`.trim(),
                id,
              ],
            );
          }
          // account_movements: aynı fiche_no ile yazılmış satırı sil (net etki = 0).
          await postgres.query(
            `DELETE FROM rex_${normalizeFirmTableNr(ERP_SETTINGS.firmNr)}_${String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10)}_account_movements
              WHERE fiche_no = $1::text
                AND (
                  ($2::text = 'customer' AND customer_id = $3::text::uuid)
                  OR ($2::text = 'supplier' AND supplier_id = $3::text::uuid)
                )`,
            [ficheNo, delKind2, probeId2],
          );
        }
      } catch (err) {
        console.warn('[Kasa] deleteKasaIslemi: customer/supplier ledger cancel (direct) yazılamadı', err);
      }
    }

    // 8) Ana satırı sil
    await postgres.query(`DELETE FROM ${table} WHERE id = $1::text::uuid`, [id]);

    await postgres.query('COMMIT');
  } catch (err: any) {
    try { await postgres.query('ROLLBACK'); } catch { /* ignore */ }
    console.error('[Kasa] deleteKasaIslemi failed:', err);
    throw err;
  }
}

async function deleteKasaIslemiViaPostgrest(id: string): Promise<void> {
  const { postgrest } = await import('./postgrestClient');
  const fn = padKasaFirmNr();
  const pn = padKasaPeriodNr();
  const linesPath = `/rex_${fn}_${pn}_cash_lines`;
  const kasaPath = `/rex_${fn}_cash_registers`;
  const bankLinesPath = `/rex_${fn}_${pn}_bank_lines`;
  const bankRegPath = `/rex_${fn}_bank_registers`;

  const rs = await postgrest.get<any[]>(
    linesPath,
    { select: '*', id: `eq.${id}`, limit: 1 },
    { schema: 'public' }
  );
  const row = Array.isArray(rs) ? rs[0] : null;
  if (!row) throw new Error('İşlem bulunamadı');

  const amount = Math.abs(parseKasaAmount(row.amount));
  const cariAmount = cashLineCariLedgerAmount(row.amount, row.f_amount, row.exchange_rate);
  const sign = effectiveKasaPostedSign(row.sign, row.transaction_type);
  const registerId = row.register_id;
  const targetRegisterId = row.target_register_id;
  const ficheNo = row.fiche_no || '';
  const trType = row.transaction_type || '';
  const customerId = row.customer_id;
  const partyIdFromRow = row.party_id;
  const bankId = row.bank_id;

  const bumpKasa = async (rid: string | undefined, delta: number) => {
    if (!rid || !Number.isFinite(delta) || delta === 0) return;
    const cur = await postgrest.get<any[]>(
      kasaPath,
      { select: 'balance', id: `eq.${rid}`, limit: 1 },
      { schema: 'public' }
    );
    const r = Array.isArray(cur) ? cur[0] : null;
    if (!r) return;
    await postgrest.patch(
      `${kasaPath}?id=eq.${encodeURIComponent(String(rid))}`,
      { balance: parseKasaAmount(r.balance) + delta },
      { schema: 'public', prefer: 'return=minimal' }
    );
  };

  // Kasa bakiyesini ters al
  await bumpKasa(registerId, -(amount * sign));

  // Cari hesap geri al
  // Tedarikçi ödemelerinde party_id dolu; müşteri tahsilatlarında customer_id dolu.
  // customerId veya partyIdFromRow → tür tespiti → doğru tablo.
  if ((customerId || partyIdFromRow) && (trType === 'CH_ODEME' || trType === 'CH_TAHSILAT')) {
      const probeId = String(partyIdFromRow || customerId || '');
      // CH_ODEME → tedarikçi ödemesi, CH_TAHSILAT → müşteri tahsilatı.
      // aynı UUID her iki tabloda olabilir → caller hint ile doğru tablo.
      const delHint: 'supplier' | 'customer' | null =
        trType === 'CH_ODEME' ? 'supplier'
        : trType === 'CH_TAHSILAT' ? 'customer'
        : null;
      const delKind = await resolveCariAccountKind(probeId, delHint);
    const delta = -cariCashStoredBalanceDelta(cariAmount, trType, storedCariTypeFromKind(delKind));
    if (delta !== 0) {
      const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
      const patchPartner = async (path: string, withFirm: boolean, partnerId: string) => {
        try {
          const q: Record<string, string> = { select: 'balance', id: `eq.${partnerId}`, limit: '1' };
          if (withFirm) q.firm_nr = `eq.${firmNr}`;
          const rsP = await postgrest.get<any[]>(path, q, { schema: 'public' });
          const rp = Array.isArray(rsP) ? rsP[0] : null;
          if (!rp) return false;
          const url = withFirm
            ? `${path}?id=eq.${encodeURIComponent(partnerId)}&firm_nr=eq.${encodeURIComponent(firmNr)}`
            : `${path}?id=eq.${encodeURIComponent(partnerId)}`;
          await postgrest.patch(
            url,
            { balance: Number(rp.balance ?? 0) + delta },
            { schema: 'public', prefer: 'return=minimal' },
          );
          return true;
        } catch {
          return false;
        }
      };
      if (delKind === 'supplier') {
        await patchPartner(`/rex_${firmNr}_suppliers`, false, probeId);
      } else if (delKind === 'customer') {
        await patchPartner(`/rex_${firmNr}_customers`, true, probeId);
      } else if (delKind === 'employee' || delKind === 'partner') {
        // parties bakiyesi aşağıdaki party_id bloğunda güncelleniyor.
      } else if (customerId) {
        // Fallback eski davranış
        const patched = await patchPartner(`/rex_${firmNr}_customers`, true, String(customerId));
        if (!patched) await patchPartner(`/rex_${firmNr}_suppliers`, false, String(customerId));
      }
    }
  }

  // VIRMAN karşı taraf temizle
  if (trType === 'VIRMAN' && targetRegisterId && sign === -1) {
    const counterFiche = `${ficheNo}-VRM`;
    const ctr = await postgrest.get<any[]>(
      linesPath,
      {
        select: 'id,amount',
        fiche_no: `eq.${counterFiche}`,
        register_id: `eq.${targetRegisterId}`,
        transaction_type: 'eq.VIRMAN',
        limit: 1,
      },
      { schema: 'public' }
    );
    const counter = Array.isArray(ctr) ? ctr[0] : null;
    if (counter?.id) {
      await bumpKasa(targetRegisterId, -Number(counter.amount || 0));
      await postgrest.delete(`${linesPath}?id=eq.${encodeURIComponent(String(counter.id))}`, { schema: 'public', prefer: 'return=minimal' });
    }
    const legacyRows = await postgrest.get<any[]>(
      linesPath,
      {
        select: 'id,amount',
        fiche_no: `eq.${counterFiche}`,
        register_id: `eq.${targetRegisterId}`,
        transaction_type: 'eq.VIRMAN_TARGET',
        limit: 1,
      },
      { schema: 'public' }
    );
    const legacy = Array.isArray(legacyRows) ? legacyRows[0] : null;
    if (legacy?.id) {
      await bumpKasa(targetRegisterId, -Number(legacy.amount || 0));
      await postgrest.delete(`${linesPath}?id=eq.${encodeURIComponent(String(legacy.id))}`, { schema: 'public', prefer: 'return=minimal' });
    }
  } else if (trType === 'VIRMAN' && sign === 1 && String(ficheNo).endsWith('-VRM')) {
    const sourceFiche = String(ficheNo).slice(0, -4);
    const src = await postgrest.get<any[]>(
      linesPath,
      {
        select: 'id,register_id,amount,sign',
        fiche_no: `eq.${sourceFiche}`,
        transaction_type: 'eq.VIRMAN',
        limit: 1,
      },
      { schema: 'public' }
    );
    const s = Array.isArray(src) ? src[0] : null;
    if (s?.id) {
      await bumpKasa(s.register_id, -(Number(s.amount || 0) * Number(s.sign || 0)));
      await postgrest.delete(`${linesPath}?id=eq.${encodeURIComponent(String(s.id))}`, { schema: 'public', prefer: 'return=minimal' });
    }
  }

  // Banka entegrasyonu
  if ((trType === 'BANKA_YATIRILAN' || trType === 'BANKADAN_CEKILEN') && bankId) {
    const bankSign = trType === 'BANKA_YATIRILAN' ? 1 : -1;
    const bl = await postgrest.get<any[]>(
      bankLinesPath,
      { select: 'id', fiche_no: `eq.${ficheNo}`, register_id: `eq.${bankId}`, limit: 1 },
      { schema: 'public' }
    );
    const bRow = Array.isArray(bl) ? bl[0] : null;
    if (bRow?.id) {
      await postgrest.delete(`${bankLinesPath}?id=eq.${encodeURIComponent(String(bRow.id))}`, { schema: 'public', prefer: 'return=minimal' });
    }
    const curB = await postgrest.get<any[]>(
      bankRegPath,
      { select: 'balance', id: `eq.${bankId}`, limit: 1 },
      { schema: 'public' }
    );
    const br = Array.isArray(curB) ? curB[0] : null;
    if (br) {
      await postgrest.patch(
        `${bankRegPath}?id=eq.${encodeURIComponent(String(bankId))}`,
        { balance: Number(br.balance ?? 0) - amount * bankSign },
        { schema: 'public', prefer: 'return=minimal' }
      );
    }
  }

  // Party ledger iptal kaydı — Personel/Şirket Ortağı kasa işlemleri için.
  // createKasaIslemi + writePartyLedger çift-ayaklı yazıyor; silme ledger'ı yalnız bırakıyordu.
  // Burada aynı cash_line_id'ye ters işaretli yeni bir ledger satırı açıyoruz.
  const partyId = row.party_id;
  if (partyId) {
    // Party bakiyesini tersine al
    let partyDelta = -computePartyBalanceDelta(amount, trType);
    if (trType === 'CH_ODEME') {
      // CH_ODEME + party_id ise createKasaIslemi'de CH_ODEME_PARTNER ledger kaydı yazılmıştı
      // (party bakiyesi -ABS olarak düşmüştü); geri al
      partyDelta = Math.abs(amount || 0);
    }
    if (partyDelta !== 0) {
      try {
        const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
        const partyPath = `/rex_${firmNr}_parties`;
        const rs = await postgrest.get<any[]>(
          partyPath,
          { select: 'balance', id: `eq.${partyId}`, limit: 1 },
          { schema: 'public' },
        );
        const r = Array.isArray(rs) ? rs[0] : null;
        if (r) {
          await postgrest.patch(
            `${partyPath}?id=eq.${encodeURIComponent(String(partyId))}`,
            { balance: Number(r.balance ?? 0) + partyDelta },
            { schema: 'public', prefer: 'return=minimal' },
          );
        }
      } catch (err) {
        console.warn('[Kasa] deleteKasaIslemiViaPostgrest: party balance revert failed:', err);
      }
    }

    // Ledger cancel kaydı
    let cancelType = trType;
    if (trType === 'CH_ODEME') cancelType = 'CH_ODEME_PARTNER';
    if (PARTY_CANCEL_TYPES.has(String(cancelType))) {
      try {
        const cardType = await resolvePartyCardType(partyId);
        const ledgerPath = `/rex_${fn}_${pn}_party_ledger_movements`;
        // Idempotent kontrol
        const existing = await postgrest.get<any[]>(
          ledgerPath,
          {
            select: 'id',
            cash_line_id: `eq.${id}`,
            source_module: 'eq.cash_delete',
            limit: 1,
          },
          { schema: 'public' },
        );
        if (!Array.isArray(existing) || existing.length === 0) {
          await postgrest.post(
            ledgerPath,
            {
              firm_nr: fn,
              period_nr: pn,
              party_id: partyId,
              card_type: cardType,
              trcode: 0,
              transaction_type: `CANCELLED_${String(cancelType)}`,
              date: new Date().toISOString(),
              amount: Math.abs(parseKasaAmount(row.amount)),
              sign: -Number(row.sign || 0),
              definition: `İptal: ${row.definition || ''}`.trim(),
              source_module: 'cash_delete',
              source_id: id,
              cash_line_id: id,
            },
            { schema: 'public', prefer: 'return=minimal' },
          );
        }
      } catch (err) {
        // Ledger iptal kaydı başarısız olursa cash_lines silinmesini engellememeli — audit log'a düş.
        console.warn('[Kasa] deleteKasaIslemiViaPostgrest: ledger cancel yazılamadı', err);
      }
    }
  }

  // Bağlı gider pusulası. Bakiye yukarıda bir kez tersine alındı.
  await deleteExpenseLinkedToCashLine(String(id), expenseMirrorFiche(trType, ficheNo));

  // Müşteri/tedarikçi CH_TAHSILAT/CH_ODEME ledger iptal kayıtları (PostgREST).
  // createKasaIslemi'de yazılan party_ledger_movements + account_movements satırları
  // cash_line_id bağlı; silme anında CANCELLED_ önekiyle ters sign'li yeni satır açılır.
  // (personel/ortak CH_ODEME_PARTNER iptali yukarıdaki blokta yapıldı.)
  if ((customerId || partyIdFromRow) && (trType === 'CH_ODEME' || trType === 'CH_TAHSILAT')) {
    const probeId = String(partyIdFromRow || customerId || '');
    const delHint: 'supplier' | 'customer' | null =
      trType === 'CH_ODEME' ? 'supplier'
      : trType === 'CH_TAHSILAT' ? 'customer'
      : null;
    const delKind = await resolveCariAccountKind(probeId, delHint);
    if (delKind === 'customer' || delKind === 'supplier') {
      try {
        await ensurePartyPeriodTables();
        const firmNrL = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
        const periodL = String(ERP_SETTINGS.periodNr || '01').padStart(2, '0').slice(0, 10);
        const ledgerPath = `/rex_${firmNrL}_${periodL}_party_ledger_movements`;
        const accountPath = `/rex_${firmNrL}_${periodL}_account_movements`;
        const cancelType = `CANCELLED_${trType}`;
        // Idempotent kontrol
        const existing = await postgrest.get<any[]>(
          ledgerPath,
          { select: 'id', cash_line_id: `eq.${id}`, transaction_type: `eq.${cancelType}`, limit: 1 },
          { schema: 'public' },
        );
        if (!Array.isArray(existing) || existing.length === 0) {
          const customerSign =
            delKind === 'customer'
              ? (trType === 'CH_TAHSILAT' ? -1 : 1)
              : (trType === 'CH_ODEME' ? 1 : -1);
          await postgrest.post(
            ledgerPath,
            {
              firm_nr: firmNrL,
              period_nr: periodL,
              party_id: probeId,
              card_type: delKind,
              trcode: 0,
              transaction_type: cancelType,
              date: new Date().toISOString(),
              amount: Math.abs(parseKasaAmount(row.amount)),
              sign: -customerSign, // ters sign
              definition: `İptal: ${row.definition || trType}`.trim(),
              source_module: 'cash_delete',
              source_id: id,
              cash_line_id: id,
            },
            { schema: 'public', prefer: 'return=minimal' },
          );
        }
        // account_movements için de CANCELLED_ kaydı (ekstre audit trail).
        const existingAcc = await postgrest.get<any[]>(
          accountPath,
          { select: 'id', fiche_no: `eq.${ficheNo}`, limit: 1 },
          { schema: 'public' },
        );
        const existingAccRows = Array.isArray(existingAcc) ? existingAcc : [];
        if (existingAccRows.length > 0) {
          // Önceki account_movements kaydını sil (net etki = sıfır).
          for (const a of existingAccRows) {
            if (a?.id) {
              await postgrest.delete(`${accountPath}?id=eq.${encodeURIComponent(String(a.id))}`, {
                schema: 'public',
                prefer: 'return=minimal',
              });
            }
          }
        }
      } catch (err) {
        console.warn('[Kasa] deleteKasaIslemiViaPostgrest: customer/supplier ledger cancel yazılamadı', err);
      }
    }
  }

  // Ana satırı sil
  await postgrest.delete(`${linesPath}?id=eq.${encodeURIComponent(String(id))}`, { schema: 'public', prefer: 'return=minimal' });
}

/**
 * Kasa işlemini güncelle — mevcut cash_line üzerinde yerinde delta (sil+yeniden oluştur YOK).
 * GIDER_PUSULASI düzenlemesinde rex_{firm}_expenses satırı da senkronlanır (B01/B23).
 */
export function computeKasaIslemiSign(islemTipi: string): number {
  const tip = String(islemTipi || '').trim().toUpperCase();
  switch (tip) {
    case 'CH_TAHSILAT':
    case 'KASA_GIRIS':
    case 'ALIS_IADE_FATURASI':
    case 'BANKADAN_CEKILEN':
    case 'ALINAN_SERBEST_MESLEK':
    case 'ACILIS_BORC':
    case 'KUR_FARKI_BORC':
    case 'ORTAK_DAGITIM_ZARAR':
    case 'ORTAK_SERMAYE_TAHSILAT':
    case 'ORTAK_PARA_GIRIS':
      return 1;
    case 'CH_ODEME':
    case 'KASA_CIKIS':
    case 'SATIS_IADE_FATURASI':
    case 'BANKA_YATIRILAN':
    case 'VIRMAN':
    case 'GIDER_PUSULASI':
    case 'VERILEN_SERBEST_MESLEK':
    case 'MUSTAHSIL_MAKBUZU':
    case 'ACILIS_ALACAK':
    case 'KUR_FARKI_ALACAK':
    case 'MAAS_ODEME':
    case 'AVANS_ODEME':
    case 'ORTAK_DAGITIM_KAR':
    case 'ORTAK_SERMAYE_ODEME':
    case 'ORTAK_PARA_CIKIS':
    case 'ORTAK_SERMAYE_CIKIS':
      return -1;
    case 'AVANS_MAHSUP':
    case 'MAAS_HAKKEDIS':
    case 'BONUS_HAKKEDIS':
    case 'CEZA_ODEME':
      return 0;
    default:
      return tip.includes('CIKIS') || tip.includes('ODEME') ? -1 : 1;
  }
}

/** Bakiye delta: (yeni tutar×sign) − (eski tutar×sign) — balance'a eklenir. */
export function kasaIslemiBalanceDeltaOnUpdate(
  oldAmount: number,
  oldSign: number,
  newAmount: number,
  newSign: number,
): number {
  const oa = Math.abs(parseKasaAmount(oldAmount));
  const na = Math.abs(parseKasaAmount(newAmount));
  return na * Number(newSign || 0) - oa * Number(oldSign || 0);
}

/**
 * cash_lines.sign 0/NULL/NaN ise create'in yazdığı tip işaretini kullan.
 * Aksi halde 450k→45k düzenlemede eski tutar terslenmez; silme yalnızca 45k alır (505k hayalet).
 */
export function effectiveKasaPostedSign(rowSign: unknown, trType: string): number {
  const n = Number(rowSign);
  if (Number.isFinite(n) && n !== 0) return n < 0 ? -1 : 1;
  return computeKasaIslemiSign(trType);
}

export function kasaIslemiPostedCash(amount: number, sign: number): number {
  return Math.abs(parseKasaAmount(amount)) * Number(sign || 0);
}

/** Silmede ledger'daki (tutar×sign) kadar bakiyeyi geri al. */
export function kasaIslemiBalanceDeltaOnDelete(amount: number, sign: number): number {
  return -kasaIslemiPostedCash(amount, sign);
}

export function isCariCashTransactionType(trType: string | null | undefined): boolean {
  const t = String(trType || '').trim().toUpperCase();
  return t === 'CH_TAHSILAT' || t === 'CH_ODEME';
}

/** Cari saklanan balance neti — create/delete ile aynı işaret (müşteri varsayılan). */
export function kasaIslemiCariDeltaOnUpdate(
  oldAmount: number,
  oldType: string,
  newAmount: number,
  newType: string,
  cariType: 'customer' | 'supplier' | null | undefined = 'customer',
): number {
  return (
    cariCashStoredBalanceDelta(newAmount, newType, cariType) -
    cariCashStoredBalanceDelta(oldAmount, oldType, cariType)
  );
}

export function cashRegisterDeltasOnUpdate(
  oldRegisterId: string | null | undefined,
  newRegisterId: string | null | undefined,
  oldPosted: number,
  newPosted: number,
): Array<{ registerId: string; delta: number }> {
  const o = String(oldRegisterId || '').trim();
  const n = String(newRegisterId || '').trim();
  const op = Number(oldPosted) || 0;
  const np = Number(newPosted) || 0;
  if (o && n && o === n) {
    const d = np - op;
    return Number.isFinite(d) && d !== 0 ? [{ registerId: o, delta: d }] : [];
  }
  const out: Array<{ registerId: string; delta: number }> = [];
  if (o && op) out.push({ registerId: o, delta: -op });
  if (n && np) out.push({ registerId: n, delta: np });
  return out;
}

function kasaIslemiPartyPostedDelta(
  amount: number,
  trType: string,
  partyId: string | null | undefined,
): number {
  if (!partyId) return 0;
  const t = String(trType || '').trim().toUpperCase();
  if (t === 'CH_ODEME') return -Math.abs(parseKasaAmount(amount));
  return computePartyBalanceDelta(amount, t);
}

async function applyCashRegisterBalanceDelta(
  registerId: string | null | undefined,
  delta: number,
): Promise<void> {
  const rid = String(registerId || '').trim();
  if (!rid || !Number.isFinite(delta) || delta === 0) return;
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const kasaPath = `/rex_${padKasaFirmNr()}_cash_registers`;
    const cur = await postgrest.get<any[]>(
      kasaPath,
      { select: 'balance', id: `eq.${rid}`, limit: 1 },
      { schema: 'public' },
    );
    const r = Array.isArray(cur) ? cur[0] : null;
    if (!r) {
      throw new Error('Kasa bakiyesi güncellenemedi — kasa bulunamadı');
    }
    await postgrest.patch(
      `${kasaPath}?id=eq.${encodeURIComponent(rid)}`,
      { balance: Number(r.balance ?? 0) + delta },
      { schema: 'public', prefer: 'return=minimal' },
    );
    return;
  }
  await postgres.query(
    `UPDATE cash_registers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
    [delta.toString(), rid],
  );
}

async function bumpCariStoredBalance(
  partnerId: string | null | undefined,
  trType: string,
  delta: number,
): Promise<void> {
  const id = String(partnerId || '').trim();
  if (!id || !Number.isFinite(delta) || delta === 0) return;
  const hint: 'supplier' | 'customer' | null =
    trType === 'CH_ODEME' ? 'supplier' : trType === 'CH_TAHSILAT' ? 'customer' : null;
  const kind = await resolveCariAccountKind(id, hint);
  if (kind === 'employee' || kind === 'partner') return;
  const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
  const deltaStr = delta.toString();
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const tryPatch = async (path: string, withFirm: boolean): Promise<boolean> => {
      try {
        const q: Record<string, string> = { select: 'balance', id: `eq.${id}`, limit: '1' };
        if (withFirm) q.firm_nr = `eq.${firmNr}`;
        const rs = await postgrest.get<any[]>(path, q, { schema: 'public' });
        const r = Array.isArray(rs) ? rs[0] : null;
        if (!r) return false;
        const url = withFirm
          ? `${path}?id=eq.${encodeURIComponent(id)}&firm_nr=eq.${encodeURIComponent(firmNr)}`
          : `${path}?id=eq.${encodeURIComponent(id)}`;
        await postgrest.patch(
          url,
          { balance: Number(r.balance ?? 0) + delta },
          { schema: 'public', prefer: 'return=minimal' },
        );
        return true;
      } catch {
        return false;
      }
    };
    if (kind === 'supplier') {
      await tryPatch(`/rex_${firmNr}_suppliers`, false);
    } else if (kind === 'customer') {
      await tryPatch(`/rex_${firmNr}_customers`, true);
    } else {
      const patched = await tryPatch(`/rex_${firmNr}_customers`, true);
      if (!patched) await tryPatch(`/rex_${firmNr}_suppliers`, false);
    }
    return;
  }
  if (kind === 'supplier') {
    await postgres.query(
      `UPDATE suppliers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
      [deltaStr, id],
    );
  } else if (kind === 'customer') {
    await postgres.query(
      `UPDATE customers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid AND firm_nr = $3::text`,
      [deltaStr, id, firmNr],
    );
  } else {
    const { rowCount: custCount } = await postgres.query(
      `UPDATE customers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid AND firm_nr = $3::text`,
      [deltaStr, id, firmNr],
    );
    if (!custCount) {
      await postgres.query(
        `UPDATE suppliers SET balance = balance + $1::text::numeric WHERE id = $2::text::uuid`,
        [deltaStr, id],
      );
    }
  }
}

async function bumpPartyCardBalance(partyId: string | null | undefined, delta: number): Promise<void> {
  const id = String(partyId || '').trim();
  if (!id || !Number.isFinite(delta) || delta === 0) return;
  const firmNr = normalizeFirmTableNr(ERP_SETTINGS.firmNr);
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const partyPath = `/rex_${firmNr}_parties`;
    const rs = await postgrest.get<any[]>(
      partyPath,
      { select: 'balance', id: `eq.${id}`, limit: 1 },
      { schema: 'public' },
    );
    const r = Array.isArray(rs) ? rs[0] : null;
    if (!r) return;
    await postgrest.patch(
      `${partyPath}?id=eq.${encodeURIComponent(id)}`,
      { balance: Number(r.balance ?? 0) + delta },
      { schema: 'public', prefer: 'return=minimal' },
    );
    return;
  }
  await postgres.query(
    `UPDATE rex_${firmNr}_parties SET balance = balance + $1::text::numeric, updated_at = NOW() WHERE id = $2::text::uuid`,
    [delta.toString(), id],
  );
}

async function applyCariAndPartyDeltasOnUpdate(opts: {
  oldPartnerId: string;
  newPartnerId: string;
  oldType: string;
  newType: string;
  oldAmount: number;
  newAmount: number;
  oldPartyId: string;
  newPartyId: string;
}): Promise<void> {
  const oldP = opts.oldPartnerId;
  const newP = opts.newPartnerId;
  const hintForType = (trType: string): 'supplier' | 'customer' | null =>
    trType === 'CH_ODEME' ? 'supplier' : trType === 'CH_TAHSILAT' ? 'customer' : null;
  if (oldP && newP && oldP === newP) {
    const hintType = isCariCashTransactionType(opts.oldType) ? opts.oldType : opts.newType;
    const kind = await resolveCariAccountKind(oldP, hintForType(hintType));
    await bumpCariStoredBalance(
      oldP,
      hintType,
      kasaIslemiCariDeltaOnUpdate(
        opts.oldAmount,
        opts.oldType,
        opts.newAmount,
        opts.newType,
        storedCariTypeFromKind(kind),
      ),
    );
  } else {
    if (oldP) {
      const kind = await resolveCariAccountKind(oldP, hintForType(opts.oldType));
      await bumpCariStoredBalance(
        oldP,
        opts.oldType,
        -cariCashStoredBalanceDelta(opts.oldAmount, opts.oldType, storedCariTypeFromKind(kind)),
      );
    }
    if (newP) {
      const kind = await resolveCariAccountKind(newP, hintForType(opts.newType));
      await bumpCariStoredBalance(
        newP,
        opts.newType,
        cariCashStoredBalanceDelta(opts.newAmount, opts.newType, storedCariTypeFromKind(kind)),
      );
    }
  }

  const oldParty = opts.oldPartyId;
  const newParty = opts.newPartyId;
  const oldPartyPosted = kasaIslemiPartyPostedDelta(opts.oldAmount, opts.oldType, oldParty);
  const newPartyPosted = kasaIslemiPartyPostedDelta(opts.newAmount, opts.newType, newParty);
  if (oldParty && newParty && oldParty === newParty) {
    await bumpPartyCardBalance(oldParty, newPartyPosted - oldPartyPosted);
  } else {
    if (oldParty) await bumpPartyCardBalance(oldParty, -oldPartyPosted);
    if (newParty) await bumpPartyCardBalance(newParty, newPartyPosted);
  }
}

async function listExpensesForMirrorDate(day: string): Promise<ExpenseMirrorRow[]> {
  const firm = padKasaFirmNr();
  const date = String(day || '').slice(0, 10);
  if (!date) return [];
  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const rows = await postgrest
      .get<any[]>(
        expenseTablePathKasa(),
        {
          select: 'id,cash_line_id,amount,description,expense_date,document_number',
          firm_nr: `eq.${firm}`,
          expense_date: `eq.${date}`,
          limit: '500',
        },
        { schema: 'public' },
      )
      .catch(() => [] as any[]);
    return Array.isArray(rows) ? rows : [];
  }
  try {
    const { rows } = await postgres.query(
      `SELECT id, cash_line_id, amount, description, expense_date, document_number
       FROM ${expenseTableSqlKasa()}
       WHERE firm_nr = $1 AND expense_date = $2::text::date
       LIMIT 500`,
      [firm, date],
    );
    return rows || [];
  } catch (err) {
    console.warn('[Kasa] listExpensesForMirrorDate failed:', err);
    return [];
  }
}

export function pickExpenseForKasaGider(
  rows: ExpenseMirrorRow[],
  opts: { cashLineId?: string; definition: string },
): ExpenseMirrorRow | null {
  const list = Array.isArray(rows) ? rows : [];
  const cid = String(opts.cashLineId || '').trim();
  if (cid) {
    const byLine = list.find((r) => String(r.cash_line_id || '').trim() === cid);
    if (byLine) return byLine;
  }
  const key = normalizeGiderAciklama(opts.definition);
  if (!key) return null;
  const matches = list.filter((r) => normalizeGiderAciklama(r.description) === key);
  if (!matches.length) return null;
  return matches.find((r) => String(r.cash_line_id || '').trim()) || matches[0];
}

async function upsertExpenseLinkedToCashLine(opts: {
  cashLineId: string;
  amount: number;
  definition: string;
  date: string;
  registerId?: string;
  ficheNo?: string;
  category?: string;
}): Promise<void> {
  const firm = padKasaFirmNr();
  const amt = Math.abs(parseKasaAmount(opts.amount));
  const day = String(opts.date || '').slice(0, 10);
  const def = String(opts.definition || '').trim() || 'Gider';
  const cashLineId = String(opts.cashLineId || '').trim();
  if (!cashLineId || !amt) return;

  const patchBody: Record<string, unknown> = {
    amount: amt,
    description: def,
    payment_method: 'cash',
    cash_line_id: cashLineId,
  };
  if (day) patchBody.expense_date = day;
  if (opts.registerId) patchBody.cash_register_id = opts.registerId;

  const rows = await listExpensesForMirrorDate(day || new Date().toISOString().slice(0, 10));
  const existing = pickExpenseForKasaGider(rows, { cashLineId, definition: def });
  const actor = resolveCashLineActorWrite();
  const createdBy = actor.createdByUserId || null;

  try {
    if (existing?.id) {
      if (!String(existing.document_number || '').trim() && opts.ficheNo) {
        patchBody.document_number = opts.ficheNo;
      }
      if (!String(existing.created_by || '').trim() && createdBy) {
        patchBody.created_by = createdBy;
      }
      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('./postgrestClient');
        await postgrest.patch(
          `${expenseTablePathKasa()}?id=eq.${encodeURIComponent(String(existing.id))}&firm_nr=eq.${encodeURIComponent(firm)}`,
          patchBody,
          { schema: 'public', prefer: 'return=minimal' },
        );
        return;
      }
      await postgres.query(
        `UPDATE ${expenseTableSqlKasa()}
         SET amount = $1::text::numeric,
             description = $2::text,
             expense_date = COALESCE($3::text::date, expense_date),
             payment_method = 'cash',
             cash_line_id = $4::text::uuid,
             cash_register_id = COALESCE($5::text::uuid, cash_register_id),
             document_number = COALESCE(NULLIF(document_number, ''), $6::text),
             created_by = COALESCE(created_by, $9::text::uuid)
         WHERE id = $7::text::uuid AND firm_nr = $8`,
        [
          amt,
          def,
          day || null,
          cashLineId,
          opts.registerId || null,
          opts.ficheNo || null,
          existing.id,
          firm,
          createdBy,
        ],
      );
      return;
    }

    const category = String(opts.category || '').trim() || 'other';
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      await postgrest.post(
        expenseTablePathKasa(),
        {
          category,
          description: def,
          amount: amt,
          payment_method: 'cash',
          document_number: opts.ficheNo || null,
          expense_date: day || new Date().toISOString().slice(0, 10),
          firm_nr: firm,
          cash_line_id: cashLineId,
          cash_register_id: opts.registerId || null,
          ...(createdBy ? { created_by: createdBy } : {}),
        },
        { schema: 'public', prefer: 'return=minimal' },
      );
      return;
    }
    await postgres.query(
      `INSERT INTO ${expenseTableSqlKasa()} (
         category, description, amount, payment_method, document_number,
         expense_date, firm_nr, cash_line_id, cash_register_id, created_by
       ) VALUES ($1, $2, $3::text::numeric, 'cash', $4, $5::text::date, $6, $7::text::uuid, $8::text::uuid, $9::text::uuid)`,
      [
        category,
        def,
        amt,
        opts.ficheNo || null,
        day || new Date().toISOString().slice(0, 10),
        firm,
        cashLineId,
        opts.registerId || null,
        createdBy,
      ],
    );
  } catch (err) {
    console.warn('[Kasa] upsertExpenseLinkedToCashLine failed:', err);
  }
}

/** Gider aynası yalnız kasa çıkış fişine bağlanır. Satış fiş no'su gider silmez. */
function expenseMirrorFiche(trType: string, ficheNo: string): string {
  const tip = String(trType || '').trim().toUpperCase();
  const fiche = String(ficheNo || '').trim();
  if (!fiche) return '';
  if (
    tip === 'GIDER_PUSULASI'
    || tip === 'KASA_CIKIS'
    || tip === 'MAAS_ODEME'
    || tip === 'AVANS_ODEME'
    || tip === 'CH_ODEME'
    || tip === 'ORTAK_DAGITIM_KAR'
    || tip === 'ORTAK_SERMAYE_ODEME'
  ) {
    return fiche;
  }
  return '';
}

async function deleteExpenseLinkedToCashLine(cashLineId: string, ficheNo = ''): Promise<void> {
  const id = String(cashLineId || '').trim();
  const fiche = String(ficheNo || '').trim();
  if (!id && !fiche) return;
  try {
    if (DB_SETTINGS.connectionProvider === 'rest_api') {
      const { postgrest } = await import('./postgrestClient');
      const path = expenseTablePathKasa();
      if (id) {
        await postgrest.delete(
          `${path}?cash_line_id=eq.${encodeURIComponent(id)}`,
          { schema: 'public', prefer: 'return=minimal' },
        );
      }
      // cash_line_id yazılmamış ayna: aynı fiş no. Başka kasa satırına bağlı kayıt kalır.
      if (fiche) {
        await postgrest.delete(
          `${path}?document_number=eq.${encodeURIComponent(fiche)}&cash_line_id=is.null`,
          { schema: 'public', prefer: 'return=minimal' },
        );
      }
      return;
    }
    // Mantıksal tablo adı: postgres rewriter rex_{firma}_expenses yazar.
    // Bakiye burada değişmez; deleteKasaIslemi tutarı bir kez geri almıştır.
    await postgres.query(
      `DELETE FROM expenses
       WHERE ($1::text <> '' AND cash_line_id = NULLIF($1::text, '')::uuid)
          OR (
            $2::text <> ''
            AND btrim(COALESCE(document_number, '')) = $2::text
            AND cash_line_id IS NULL
          )`,
      [id, fiche],
    );
  } catch (err) {
    console.warn('[Kasa] deleteExpenseLinkedToCashLine failed:', err);
  }
}

/** Aynı gün + açıklamadaki gider pusulası varsa yeni fiş açma — mevcut cash_line'ı güncelle. */
async function redirectGiderPusulasiCreate(islem: KasaIslemi): Promise<KasaIslemi | null> {
  const day = String(islem.islem_tarihi || '').slice(0, 10);
  const def = String(islem.islem_aciklamasi || '').trim();
  if (!day || !def) return null;
  const rows = await listExpensesForMirrorDate(day);
  const existing = pickExpenseForKasaGider(rows, { definition: def });
  let linkedId = String(existing?.cash_line_id || '').trim();
  if (!linkedId && islem.kasa_id) {
    try {
      const cashRows = await fetchKasaIslemleri({
        kasa_id: islem.kasa_id,
        baslangic_tarihi: day,
        bitis_tarihi: day,
      });
      const key = normalizeGiderAciklama(def);
      const match = (Array.isArray(cashRows) ? cashRows : []).find((r) => {
        const tip = String(r.islem_tipi || '').trim().toUpperCase();
        if (tip !== 'GIDER_PUSULASI' && tip !== 'KASA_CIKIS') return false;
        return normalizeGiderAciklama(r.islem_aciklamasi) === key;
      });
      if (match?.id) linkedId = String(match.id);
    } catch (err) {
      console.warn('[Kasa] redirectGiderPusulasiCreate: mevcut kasa satırı aranamadı:', err);
    }
  }
  if (!linkedId) return null;
  try {
    return await updateKasaIslemi(linkedId, islem);
  } catch (err) {
    console.warn('[Kasa] redirectGiderPusulasiCreate: mevcut satır güncellenemedi, yeni satır denenecek:', err);
    return null;
  }
}

/**
 * Kasa işlemini güncelle — aynı cash_line id üzerinde yerinde delta (sil+yeniden oluştur YOK).
 * GIDER_PUSULASI için bağlı expenses satırı da senkronlanır (B01/B23).
 * VIRMAN / banka tipi değişiminde güvenli yol: delete + create.
 */
export async function updateKasaIslemi(id: string, islem: KasaIslemi): Promise<KasaIslemi> {
  if (!id) throw new Error('Güncellenecek işlem ID boş');

  const newAmount = Math.abs(parseKasaAmount(islem.tutar));
  const newType = String(islem.islem_tipi || '').trim().toUpperCase();
  const newSign = computeKasaIslemiSign(newType);
  const newDate = islem.islem_tarihi || new Date().toISOString();
  const newDef = islem.islem_aciklamasi || '';

  await assertPeriodOpen(
    ERP_SETTINGS.firmNr,
    ERP_SETTINGS.periodNr,
    newDate,
  );

  if (DB_SETTINGS.connectionProvider === 'rest_api') {
    const { postgrest } = await import('./postgrestClient');
    const fn = padKasaFirmNr();
    const pn = padKasaPeriodNr();
    const linesPath = `/rex_${fn}_${pn}_cash_lines`;

    const rs = await postgrest.get<any[]>(
      linesPath,
      { select: '*', id: `eq.${id}`, limit: 1 },
      { schema: 'public' },
    );
    const row = Array.isArray(rs) ? rs[0] : null;
    if (!row) throw new Error('İşlem bulunamadı');

    const oldAmount = Math.abs(parseKasaAmount(row.amount));
    const oldType = String(row.transaction_type || '').toUpperCase();
    const oldSign = effectiveKasaPostedSign(row.sign, oldType);
    const oldRegisterId = String(row.register_id || islem.kasa_id || '').trim();
    const newRegisterId = String(islem.kasa_id || row.register_id || '').trim();

    // VIRMAN / banka tipi değişimi: güvenli yol delete+create (karşı satır karmaşık).
    const complex =
      oldType === 'VIRMAN' ||
      newType === 'VIRMAN' ||
      oldType === 'BANKA_YATIRILAN' ||
      oldType === 'BANKADAN_CEKILEN' ||
      newType === 'BANKA_YATIRILAN' ||
      newType === 'BANKADAN_CEKILEN' ||
      Boolean(islem.target_register_id && islem.target_register_id !== row.target_register_id);

    if (complex) {
      await deleteKasaIslemi(id);
      return await createKasaIslemi({ ...islem, id: undefined });
    }

    let customerId = row.customer_id || null;
    let partyId = row.party_id || null;
    if (islem.cari_hesap_id && isCariCashTransactionType(newType)) {
      const hint: 'supplier' | 'customer' | null =
        newType === 'CH_ODEME' ? 'supplier' : 'customer';
      const kind = await resolveCariAccountKind(islem.cari_hesap_id, hint);
      const split = islem.party_id
        ? { customer_id: null as string | null, party_id: islem.party_id }
        : splitCariAccountForCashLine(kind, islem.cari_hesap_id);
      customerId = split.customer_id;
      partyId = split.party_id || islem.party_id || null;
    }

    const cashDeltas = cashRegisterDeltasOnUpdate(
      oldRegisterId,
      newRegisterId,
      kasaIslemiPostedCash(oldAmount, oldSign),
      kasaIslemiPostedCash(newAmount, newSign),
    );
    const newCariAmount = resolveKasaCariAmount({
      tutar: newAmount,
      dovizli_tutar: islem.dovizli_tutar != null ? Math.abs(Number(islem.dovizli_tutar) || 0) : newAmount,
      exchange_rate: islem.exchange_rate ?? row.exchange_rate ?? 1,
    });
    const oldCariAmount = cashLineCariLedgerAmount(oldAmount, row.f_amount, row.exchange_rate);
    const patchBody: Record<string, unknown> = {
      amount: newAmount,
      f_amount: newCariAmount,
      exchange_rate: resolveKasaExchangeRate({
        exchange_rate: islem.exchange_rate ?? row.exchange_rate ?? 1,
      }),
      date: newDate,
      definition: newDef,
      transaction_type: newType || row.transaction_type,
      sign: newSign,
      special_code: islem.ozel_kod ?? row.special_code ?? '',
    };
    if (newRegisterId) patchBody.register_id = newRegisterId;
    if (customerId !== undefined) patchBody.customer_id = customerId;
    if (partyId !== undefined) patchBody.party_id = partyId;
    const actorColsRest = cashLineActorPayload(islem);
    if (!String(row.cashier || '').trim() && actorColsRest.cashier) patchBody.cashier = actorColsRest.cashier;
    if (!String(row.created_by_user_id || '').trim() && actorColsRest.created_by_user_id) {
      patchBody.created_by_user_id = actorColsRest.created_by_user_id;
    }

    // Nakit önce: satır tutarı değişip kasa bakiyesinin eski 450k'da kalmasını önle.
    for (const d of cashDeltas) {
      await applyCashRegisterBalanceDelta(d.registerId, d.delta);
    }

    let updatedRow: any;
    try {
      const patched = await sendCashLineRest(
        'patch',
        `${linesPath}?id=eq.${encodeURIComponent(id)}`,
        patchBody,
      );
      updatedRow = Array.isArray(patched) ? patched[0] : patched;
      await applyCariAndPartyDeltasOnUpdate({
        oldPartnerId: String(row.customer_id || row.party_id || '').trim(),
        newPartnerId: String(customerId || partyId || islem.cari_hesap_id || '').trim(),
        oldType,
        newType,
        oldAmount: oldCariAmount,
        newAmount: newCariAmount,
        oldPartyId: String(row.party_id || '').trim(),
        newPartyId: String(partyId || '').trim(),
      });
    } catch (err) {
      for (const d of cashDeltas) {
        try {
          await applyCashRegisterBalanceDelta(d.registerId, -d.delta);
        } catch {
          /* nakit geri alma en iyi çaba */
        }
      }
      throw err;
    }

    if (newType === 'GIDER_PUSULASI' || oldType === 'GIDER_PUSULASI') {
      await upsertExpenseLinkedToCashLine({
        cashLineId: id,
        amount: newAmount,
        definition: newDef || 'Gider',
        date: newDate,
        registerId: newRegisterId || undefined,
        ficheNo: String(updatedRow?.fiche_no || row.fiche_no || ''),
        category: islem.ozel_kod || String(row.special_code || ''),
      });
    }

    return mapDbIslemToIslem(updatedRow || { ...row, ...patchBody, id });
  }

  const table = 'cash_lines';
  const { rows: prevRows } = await postgres.query(
    `SELECT * FROM ${table} WHERE id = $1::text::uuid LIMIT 1`,
    [id],
  );
  const row = prevRows?.[0];
  if (!row) throw new Error('İşlem bulunamadı');

  const oldAmount = Math.abs(parseKasaAmount(row.amount));
  const oldType = String(row.transaction_type || '').toUpperCase();
  const oldSign = effectiveKasaPostedSign(row.sign, oldType);
  const oldRegisterId = String(row.register_id || islem.kasa_id || '').trim();
  const newRegisterId = String(islem.kasa_id || row.register_id || '').trim();

  const complex =
    oldType === 'VIRMAN' ||
    newType === 'VIRMAN' ||
    oldType === 'BANKA_YATIRILAN' ||
    oldType === 'BANKADAN_CEKILEN' ||
    newType === 'BANKA_YATIRILAN' ||
    newType === 'BANKADAN_CEKILEN' ||
    Boolean(islem.target_register_id && islem.target_register_id !== row.target_register_id);

  if (complex) {
    await deleteKasaIslemi(id);
    return await createKasaIslemi({ ...islem, id: undefined });
  }

  let customerId = row.customer_id || null;
  let partyId = row.party_id || null;
  if (islem.cari_hesap_id && isCariCashTransactionType(newType)) {
    const hint: 'supplier' | 'customer' | null =
      newType === 'CH_ODEME' ? 'supplier' : 'customer';
    const kind = await resolveCariAccountKind(islem.cari_hesap_id, hint);
    const split = islem.party_id
      ? { customer_id: null as string | null, party_id: islem.party_id }
      : splitCariAccountForCashLine(kind, islem.cari_hesap_id);
    customerId = split.customer_id;
    partyId = split.party_id || islem.party_id || null;
  }

  const cashDeltas = cashRegisterDeltasOnUpdate(
    oldRegisterId,
    newRegisterId,
    kasaIslemiPostedCash(oldAmount, oldSign),
    kasaIslemiPostedCash(newAmount, newSign),
  );
  const writeActorOnUpdate = await ensureCashLineActorColumns();
  const actorColsUpdate = writeActorOnUpdate ? cashLineActorPayload(islem) : null;

  const newCariAmountPg = resolveKasaCariAmount({
    tutar: newAmount,
    dovizli_tutar: islem.dovizli_tutar != null ? Math.abs(Number(islem.dovizli_tutar) || 0) : newAmount,
    exchange_rate: islem.exchange_rate ?? row.exchange_rate ?? 1,
  });
  const oldCariAmountPg = cashLineCariLedgerAmount(oldAmount, row.f_amount, row.exchange_rate);
  const newRatePg = resolveKasaExchangeRate({
    exchange_rate: islem.exchange_rate ?? row.exchange_rate ?? 1,
  });

  await postgres.query('BEGIN');
  try {
    const { rows } = await postgres.query(
      `UPDATE ${table}
       SET amount = $1::text::numeric,
           f_amount = $2::text::numeric,
           exchange_rate = $3::text::numeric,
           date = $4::text::date,
           definition = $5::text,
           transaction_type = $6::text,
           sign = $7::text::integer,
           special_code = $8::text,
           register_id = COALESCE($9::text::uuid, register_id),
           customer_id = $10::text::uuid,
           party_id = $11::text::uuid
           ${writeActorOnUpdate ? `,
           cashier = CASE
             WHEN NULLIF(BTRIM(COALESCE(cashier, '')), '') IS NULL THEN $13::text
             ELSE cashier
           END,
           created_by_user_id = COALESCE(created_by_user_id, $14::text::uuid)` : ''}
       WHERE id = $12::text::uuid
       RETURNING *`,
      [
        newAmount,
        newCariAmountPg,
        newRatePg,
        newDate,
        newDef,
        newType || row.transaction_type,
        newSign,
        islem.ozel_kod ?? row.special_code ?? '',
        newRegisterId || null,
        customerId,
        partyId,
        id,
        ...(writeActorOnUpdate ? [actorColsUpdate?.cashier ?? null, actorColsUpdate?.created_by_user_id ?? null] : []),
      ],
    );

    for (const d of cashDeltas) {
      await applyCashRegisterBalanceDelta(d.registerId, d.delta);
    }
    await applyCariAndPartyDeltasOnUpdate({
      oldPartnerId: String(row.customer_id || row.party_id || '').trim(),
      newPartnerId: String(customerId || partyId || islem.cari_hesap_id || '').trim(),
      oldType,
      newType,
      oldAmount: oldCariAmountPg,
      newAmount: newCariAmountPg,
      oldPartyId: String(row.party_id || '').trim(),
      newPartyId: String(partyId || '').trim(),
    });

    await postgres.query('COMMIT');

    if (newType === 'GIDER_PUSULASI' || oldType === 'GIDER_PUSULASI') {
      await upsertExpenseLinkedToCashLine({
        cashLineId: id,
        amount: newAmount,
        definition: newDef || 'Gider',
        date: newDate,
        registerId: newRegisterId || undefined,
        ficheNo: String(rows[0]?.fiche_no || row.fiche_no || ''),
        category: islem.ozel_kod || String(row.special_code || ''),
      });
    }

    return mapDbIslemToIslem(rows[0]);
  } catch (err) {
    try {
      await postgres.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
}

// ===== CASH BREAKDOWN =====
/**
 * Kasa bakiye breakdown — kart üzerinde hover'da gösterilecek matematik özeti.
 *
 * 50 yıllık muhasebeci gözüyle: "Bu kasa neden bu kadar?" sorusuna tek bakışta yanıt verir.
 * - Açılış (devir) = ACILIS / ACILIS_BORC / ACILIS_ALACAK neti (bu kasa)
 * - Toplam giriş / çıkış = açılış hariç operasyonel hareketler
 * - Hesaplanan = açılış + giriş − çıkış
 * - register_id NULL orphan'lar açılış sayılmaz; yalnızca uyarı
 */
export interface CashBreakdown {
  registerId: string;
  registerName: string;
  registerCode: string;
  currentBalance: number;
  /** Bu kasadaki açılış fişleri neti (ACILIS*) */
  openingBalance: number;
  totalIn: number;
  totalOut: number;
  netMovement: number; // totalIn - totalOut (açılış hariç)
  transactionCount: number;
  monthlyBreakdown: Array<{
    month: string;
    inAmount: number;
    outAmount: number;
    net: number;
  }>;
  topExpenses: Array<{
    date: string;
    amount: number;
    definition: string;
    transactionType: string;
  }>;
  warnings: string[];
}

/** Açılış / devir fiş tipleri — giriş-çıkış toplamlarına karışmamalı */
const CASH_OPENING_TYPES_SQL = `UPPER(TRIM(COALESCE(transaction_type, ''))) IN ('ACILIS', 'ACILIS_BORC', 'ACILIS_ALACAK')`;

export async function fetchCashBreakdown(registerId: string): Promise<CashBreakdown> {
  const table = 'cash_registers';
  const linesTable = 'cash_lines';
  const firm = padKasaFirmNr();
  const period = padKasaPeriodNr();

  // Register bilgisi
  const regRes = await postgres.query(
    `SELECT id, code, name, balance FROM ${table} WHERE id = $1::text::uuid LIMIT 1`,
    [registerId]
  );
  const reg = regRes.rows?.[0];
  if (!reg) {
    throw new Error('Kasa bulunamadı');
  }

  // Bu kasanın açılış / devir fişleri
  const openingRes = await postgres.query(
    `SELECT COALESCE(SUM(amount * sign), 0) AS opening_net,
            COUNT(*) AS opening_count
       FROM ${linesTable}
      WHERE register_id = $1::text::uuid
        AND firm_nr = $2::text
        AND period_nr = $3::text
        AND ${CASH_OPENING_TYPES_SQL}`,
    [registerId, firm, period]
  );
  const openingBalance = Number(openingRes.rows?.[0]?.opening_net || 0);

  // Legacy orphan (register_id NULL) — firma geneli; açılış değil, yalnızca uyarı
  const legacyRes = await postgres.query(
    `SELECT COALESCE(SUM(amount * sign), 0) AS legacy_net,
            COUNT(*) AS legacy_count
       FROM ${linesTable}
      WHERE register_id IS NULL
        AND firm_nr = $1::text
        AND period_nr = $2::text`,
    [firm, period]
  );
  const legacyNet = Number(legacyRes.rows?.[0]?.legacy_net || 0);

  // Toplam giriş / çıkış — açılış fişleri hariç; işlem sayısı tüm satırlar
  const totalsRes = await postgres.query(
    `SELECT
       COALESCE(SUM(CASE WHEN sign = 1 AND NOT (${CASH_OPENING_TYPES_SQL}) THEN amount ELSE 0 END), 0) AS total_in,
       COALESCE(SUM(CASE WHEN sign = -1 AND NOT (${CASH_OPENING_TYPES_SQL}) THEN amount ELSE 0 END), 0) AS total_out,
       COUNT(*) AS tx_count
     FROM ${linesTable}
     WHERE register_id = $1::text::uuid
       AND firm_nr = $2::text
       AND period_nr = $3::text`,
    [registerId, firm, period]
  );
  const totalIn = Number(totalsRes.rows?.[0]?.total_in || 0);
  const totalOut = Number(totalsRes.rows?.[0]?.total_out || 0);
  const txCount = Number(totalsRes.rows?.[0]?.tx_count || 0);

  // Aylık breakdown (son 6 ay) — açılış hariç
  const monthlyRes = await postgres.query(
    `SELECT
       TO_CHAR(date, 'YYYY-MM') AS month,
       COALESCE(SUM(CASE WHEN sign = 1 THEN amount ELSE 0 END), 0) AS in_amount,
       COALESCE(SUM(CASE WHEN sign = -1 THEN amount ELSE 0 END), 0) AS out_amount
     FROM ${linesTable}
     WHERE register_id = $1::text::uuid
       AND firm_nr = $2::text
       AND period_nr = $3::text
       AND date >= (CURRENT_DATE - INTERVAL '6 months')
       AND NOT (${CASH_OPENING_TYPES_SQL})
     GROUP BY 1
     ORDER BY 1 DESC`,
    [registerId, firm, period]
  );
  const monthlyBreakdown = (monthlyRes.rows || []).map((r: any) => ({
    month: String(r.month),
    inAmount: Number(r.in_amount),
    outAmount: Number(r.out_amount),
    net: Number(r.in_amount) - Number(r.out_amount),
  }));

  // En büyük 5 gider — açılış hariç
  const topRes = await postgres.query(
    `SELECT
       TO_CHAR(date, 'YYYY-MM-DD') AS date,
       amount,
       COALESCE(definition, '') AS definition,
       transaction_type
     FROM ${linesTable}
     WHERE register_id = $1::text::uuid
       AND firm_nr = $2::text
       AND period_nr = $3::text
       AND sign = -1
       AND NOT (${CASH_OPENING_TYPES_SQL})
     ORDER BY amount DESC
     LIMIT 5`,
    [registerId, firm, period]
  );
  const topExpenses = (topRes.rows || []).map((r: any) => ({
    date: String(r.date),
    amount: Number(r.amount),
    definition: String(r.definition || ''),
    transactionType: String(r.transaction_type || ''),
  }));

  // Uyarılar
  const warnings: string[] = [];
  const currentBalance = Number(reg.balance || 0);
  if (currentBalance < 0) {
    warnings.push(
      `⚠️ Kasa bakiyesi negatif (${currentBalance.toLocaleString('tr-TR')} IQD). Açılış bakiyesi eksik veya fazla gider girilmiş olabilir.`,
    );
  }
  if (legacyNet !== 0) {
    warnings.push(
      `📋 ${legacyRes.rows?.[0]?.legacy_count || 0} adet açılış öncesi kayıt (${legacyNet.toLocaleString('tr-TR')} IQD) register_id NULL olarak duruyor. Devir için düzeltme önerilir.`,
    );
  }
  const calculated = openingBalance + totalIn - totalOut;
  if (Math.abs(calculated - currentBalance) > 0.5) {
    warnings.push(
      `⚠️ Hesaplanan (${calculated.toLocaleString('tr-TR')}) ile kasa bakiyesi (${currentBalance.toLocaleString('tr-TR')}) uyuşmuyor.`,
    );
  }
  const negativeMonths = monthlyBreakdown.filter((m) => m.net < 0);
  if (negativeMonths.length >= 3) {
    warnings.push(
      `📉 Son 6 ayda ${negativeMonths.length} ay negatif kapandı. Sürdürülebilirlik riski.`,
    );
  }

  return {
    registerId: reg.id,
    registerName: reg.name,
    registerCode: reg.code,
    currentBalance,
    openingBalance,
    totalIn,
    totalOut,
    netMovement: totalIn - totalOut,
    transactionCount: txCount,
    monthlyBreakdown,
    topExpenses,
    warnings,
  };
}

/**
 * Aylık kasa net akışı (tüm registerlar toplamı veya belirli register).
 * PeriodSummary raporunda "Kasa Bakiyesi" kolonu için kullanılır.
 *
 * @param startDate YYYY-MM-DD (dahil)
 * @param endDate YYYY-MM-DD (dahil)
 * @param registerCode Opsiyonel: belirli register (ör. 'KASA.001'); null = tüm registerlar
 * @returns Her ay için { month: 'YYYY-MM', inAmount, outAmount, net }
 */
export interface CashMonthlyNetRow {
  month: string;
  inAmount: number;
  outAmount: number;
  net: number;
}

export async function getMonthlyCashNetFlow(
  startDate: string,
  endDate: string,
  registerCode?: string | null,
): Promise<CashMonthlyNetRow[]> {
  const firmNr = String(ERP_SETTINGS.firmNr ?? '001').padStart(3, '0');
  const periodNr = String(ERP_SETTINGS.periodNr ?? '01').padStart(2, '0');
  const linesTable = `rex_${firmNr}_${periodNr}_cash_lines`;

  let sql = `
    SELECT TO_CHAR(l.created_at, 'YYYY-MM') AS month,
           SUM(CASE WHEN l.sign = 1 THEN l.amount ELSE 0 END)::bigint AS in_amount,
           SUM(CASE WHEN l.sign = -1 THEN l.amount ELSE 0 END)::bigint AS out_amount,
           SUM(l.amount * l.sign)::bigint AS net
    FROM ${linesTable} l
    WHERE l.created_at::date >= $1::date
      AND l.created_at::date <= $2::date
  `;
  const params: any[] = [startDate, endDate];

  if (registerCode) {
    sql += `
      AND l.register_id IN (
        SELECT id FROM rex_${firmNr}_cash_registers WHERE code = $3
      )
    `;
    params.push(registerCode);
  }

  sql += ` GROUP BY 1 ORDER BY 1`;

  const { rows } = await postgres.query(sql, params);

  return rows.map((r: any) => ({
    month: String(r.month || ''),
    inAmount: Number(r.in_amount || 0),
    outAmount: Number(r.out_amount || 0),
    net: Number(r.net || 0),
  }));
}

