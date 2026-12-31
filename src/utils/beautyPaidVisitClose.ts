/**
 * Ödenmiş hizmet fişi, bağlı randevu kimliği kayıtsa bile aynı ziyareti kapatır.
 * Peşinat fişi kapatmaz. Tutar veya hizmet kalemi tutmayan açık randevu açık kalır.
 */

import { postedServiceSaleClosesAppointment, type PostedServiceSaleRow } from './beautyPosCheckoutStatus';

const MATCH_EPS = 1;
const CREATED_BEFORE_MS = 30 * 60 * 1000;
const CREATED_AFTER_MS = 5 * 60 * 1000;

export type PaidVisitAppointment = {
  id?: string | null;
  client_id?: string | null;
  customer_id?: string | null;
  service_id?: string | null;
  sale_group_id?: string | null;
  status?: string | null;
  total_price?: number | string | null;
  created_at?: string | null;
};

export type PaidVisitSale = PostedServiceSaleRow & {
  id?: string | null;
  customerId?: string | null;
  customer_id?: string | null;
  linkedAppointmentId?: string | null;
  createdAt?: string | null;
  created_at?: string | null;
};

export type PaidVisitSaleItem = {
  saleId?: string | null;
  sale_id?: string | null;
  itemId?: string | null;
  item_id?: string | null;
  itemType?: string | null;
  item_type?: string | null;
};

const TERMINAL = new Set([
  'completed',
  'closed',
  'cancelled',
  'canceled',
  'no_show',
  'no-show',
  'void',
]);

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function money(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function customerOf(row: PaidVisitAppointment): string {
  return text(row.client_id || row.customer_id).toLowerCase();
}

function isOpen(row: PaidVisitAppointment): boolean {
  const id = text(row.id);
  if (!id) return false;
  return !TERMINAL.has(text(row.status).toLowerCase());
}

function saleCustomer(sale: PaidVisitSale): string {
  return text(sale.customerId || sale.customer_id).toLowerCase();
}

function saleCreatedMs(sale: PaidVisitSale): number {
  const raw = text(sale.createdAt || sale.created_at);
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

function appointmentCreatedMs(row: PaidVisitAppointment): number {
  const ms = Date.parse(text(row.created_at));
  return Number.isFinite(ms) ? ms : 0;
}

function serviceIdsForSale(saleId: string, items: readonly PaidVisitSaleItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    const sid = text(item.saleId || item.sale_id);
    if (sid !== saleId) continue;
    const type = text(item.itemType || item.item_type).toLowerCase();
    if (type && type !== 'service') continue;
    const itemId = text(item.itemId || item.item_id).toLowerCase();
    if (itemId) ids.add(itemId);
  }
  return ids;
}

function nearSale(row: PaidVisitAppointment, saleMs: number): boolean {
  if (!(saleMs > 0)) return true;
  const created = appointmentCreatedMs(row);
  if (!(created > 0)) return true;
  return created >= saleMs - CREATED_BEFORE_MS && created <= saleMs + CREATED_AFTER_MS;
}

function groupKey(row: PaidVisitAppointment): string {
  return text(row.sale_group_id) || text(row.id);
}

/**
 * Açık randevulardan, kayıp bağlantılı ödenmiş hizmet fişinin kapattığı kimlikler.
 * `knownAppointmentIds` fişin bağlı kimliği hâlâ duruyorsa boş döner; doğrudan eşleşme ayrıdır.
 */
export function appointmentIdsClosedByOrphanPaidVisit(input: {
  appointments: readonly PaidVisitAppointment[];
  sales: readonly PaidVisitSale[];
  items: readonly PaidVisitSaleItem[];
  knownAppointmentIds: ReadonlySet<string>;
}): string[] {
  const open = input.appointments.filter(isOpen);
  if (open.length === 0) return [];
  const known = new Set([...input.knownAppointmentIds].map((id) => id.toLowerCase()));
  const closed = new Set<string>();

  for (const sale of input.sales) {
    if (!postedServiceSaleClosesAppointment(sale)) continue;
    const linked = text(sale.linkedAppointmentId || sale.appointmentId).toLowerCase();
    if (linked && known.has(linked)) continue;
    const customer = saleCustomer(sale);
    const saleId = text(sale.id);
    const saleTotal = Math.abs(money(sale.total));
    if (!customer || !saleId || !(saleTotal > MATCH_EPS)) continue;
    const services = serviceIdsForSale(saleId, input.items);
    if (services.size === 0) continue;
    const saleMs = saleCreatedMs(sale);

    const candidates = open.filter((row) => {
      if (customerOf(row) !== customer) return false;
      if (!nearSale(row, saleMs)) return false;
      const service = text(row.service_id).toLowerCase();
      return Boolean(service) && services.has(service);
    });

    const groups = new Map<string, PaidVisitAppointment[]>();
    for (const row of candidates) {
      const key = groupKey(row);
      const list = groups.get(key) ?? [];
      list.push(row);
      groups.set(key, list);
    }

    for (const rows of groups.values()) {
      const sum = rows.reduce((acc, row) => acc + Math.abs(money(row.total_price)), 0);
      if (Math.abs(sum - saleTotal) > MATCH_EPS) continue;
      const groupServices = new Set(rows.map((row) => text(row.service_id).toLowerCase()).filter(Boolean));
      let covers = true;
      for (const service of services) {
        if (!groupServices.has(service)) {
          covers = false;
          break;
        }
      }
      if (!covers) continue;
      for (const row of rows) closed.add(text(row.id));
    }
  }

  return [...closed];
}

export type PaidVisitRepairReason = 'open_linked' | 'missing_link';

export type PaidVisitRepairCandidate = {
  saleId: string;
  invoiceNumber: string;
  customerId: string;
  createdAt: string;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  linkedAppointmentId: string;
  appointmentIds: string[];
  reason: PaidVisitRepairReason;
};

function appointmentById(
  appointments: readonly PaidVisitAppointment[],
): Map<string, PaidVisitAppointment> {
  const map = new Map<string, PaidVisitAppointment>();
  for (const row of appointments) {
    const id = text(row.id).toLowerCase();
    if (id) map.set(id, row);
  }
  return map;
}

function openGroupAppointmentIds(
  linked: PaidVisitAppointment,
  appointments: readonly PaidVisitAppointment[],
): string[] {
  const linkedId = text(linked.id);
  const group = text(linked.sale_group_id);
  const customer = customerOf(linked);
  if (!group || !customer) return linkedId ? [linkedId] : [];
  const ids: string[] = [];
  for (const row of appointments) {
    if (!isOpen(row)) continue;
    if (customerOf(row) !== customer) continue;
    if (text(row.sale_group_id) !== group) continue;
    const id = text(row.id);
    if (id) ids.push(id);
  }
  return ids.length > 0 ? ids : (linkedId ? [linkedId] : []);
}

/**
 * Ödemesi alınmış hizmet fişi ile hâlâ açık duran randevuyu eşler.
 * Peşinat, iptal fişi ve tamamlanmış / iptal randevu listelenmez.
 * Aynı randevu ikinci fişe yazılmaz.
 */
export function listPaidVisitRepairCandidates(input: {
  appointments: readonly PaidVisitAppointment[];
  sales: ReadonlyArray<PaidVisitSale & {
    invoiceNumber?: string | null;
    invoice_number?: string | null;
    remainingAmount?: number | string | null;
    remaining_amount?: number | string | null;
    paidAmount?: number | string | null;
    paid_amount?: number | string | null;
  }>;
  items: readonly PaidVisitSaleItem[];
  knownAppointmentIds: ReadonlySet<string>;
}): PaidVisitRepairCandidate[] {
  const byId = appointmentById(input.appointments);
  const known = new Set(
    [...input.knownAppointmentIds, ...byId.keys()].map((id) => id.toLowerCase()),
  );
  const used = new Set<string>();
  const out: PaidVisitRepairCandidate[] = [];
  const sales = [...input.sales].sort((a, b) => saleCreatedMs(a) - saleCreatedMs(b));

  for (const sale of sales) {
    if (!postedServiceSaleClosesAppointment(sale)) continue;
    const saleId = text(sale.id);
    const customer = saleCustomer(sale);
    if (!saleId || !customer) continue;
    const linked = text(sale.linkedAppointmentId || sale.appointmentId);
    const linkedRow = linked ? byId.get(linked.toLowerCase()) : undefined;
    let appointmentIds: string[] = [];
    let reason: PaidVisitRepairReason | null = null;

    if (linkedRow && isOpen(linkedRow)) {
      appointmentIds = openGroupAppointmentIds(linkedRow, input.appointments);
      reason = 'open_linked';
    } else if (linkedRow && (text(linkedRow.status).toLowerCase() === 'completed' || text(linkedRow.status).toLowerCase() === 'closed')) {
      const saleServices = serviceIdsForSale(saleId, input.items);
      appointmentIds = openGroupAppointmentIds(linkedRow, input.appointments).filter((id) => {
        const row = byId.get(id.toLowerCase());
        if (!row || !isOpen(row)) return false;
        const service = text(row.service_id).toLowerCase();
        return Boolean(service) && saleServices.has(service);
      });
      reason = appointmentIds.length > 0 ? 'open_linked' : null;
    } else if (!linkedRow || text(linkedRow.status).toLowerCase() === 'cancelled' || text(linkedRow.status).toLowerCase() === 'canceled') {
      appointmentIds = appointmentIdsClosedByOrphanPaidVisit({
        appointments: input.appointments,
        sales: [sale],
        items: input.items,
        knownAppointmentIds: known,
      });
      reason = appointmentIds.length > 0 ? 'missing_link' : null;
    }

    const free = appointmentIds.filter((id) => !used.has(id.toLowerCase()));
    if (!reason || free.length === 0) continue;
    for (const id of free) used.add(id.toLowerCase());
    out.push({
      saleId,
      invoiceNumber: text(sale.invoiceNumber || sale.invoice_number),
      customerId: customer,
      createdAt: text(sale.createdAt || sale.created_at),
      total: Math.abs(money(sale.total)),
      paidAmount: Math.abs(money(sale.paidAmount ?? sale.paid_amount)),
      remainingAmount: Math.abs(money(sale.remainingAmount ?? sale.remaining_amount)),
      linkedAppointmentId: linked,
      appointmentIds: free,
      reason,
    });
  }

  return out;
}

/** POS tahsilatında fişe yazılacak gerçek randevu kimliği. Kayıp kimlik kullanılmaz. */
export function resolveBeautyCheckoutLinkedAppointmentId(input: {
  existingAppointmentId?: string | null;
  createdAppointmentIds?: readonly string[] | null;
  lineAppointmentIds?: readonly (string | null | undefined)[] | null;
  knownAppointmentIds?: ReadonlySet<string> | null;
}): string {
  const known = input.knownAppointmentIds;
  const accept = (raw: unknown): string => {
    const id = text(raw);
    if (!id) return '';
    if (known && known.size > 0 && !known.has(id) && !known.has(id.toLowerCase())) return '';
    return id;
  };
  const existing = accept(input.existingAppointmentId);
  if (existing) return existing;
  for (const id of input.createdAppointmentIds ?? []) {
    const hit = accept(id);
    if (hit) return hit;
  }
  for (const id of input.lineAppointmentIds ?? []) {
    const hit = accept(id);
    if (hit) return hit;
  }
  return '';
}
