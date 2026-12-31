/**
 * Ödemesi alınmış güzellik fişinin açık kalan randevusunu listeler ve kapatır.
 * Kasa satırı, ikinci satış fişi veya tahsilat yazılmaz.
 */

import { shouldUseTenantPostgrestApi } from '../config/postgrest.config';
import {
  listPaidVisitRepairCandidates,
  type PaidVisitRepairCandidate,
} from '../utils/beautyPaidVisitClose';
import { beautyService } from './beautyService';
import { ERP_SETTINGS, postgres } from './postgres';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 500;
const ID_CHUNK = 80;

export type PaidVisitRepairRow = PaidVisitRepairCandidate & {
  customerName: string;
  appointmentCount: number;
};

function firmNr(): string {
  return String(ERP_SETTINGS.firmNr ?? '001').trim().padStart(3, '0').slice(0, 10);
}

function periodNr(): string {
  return String(ERP_SETTINGS.periodNr ?? '01').trim().padStart(2, '0').slice(0, 10);
}

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function ymd(value: string): string {
  return text(value).slice(0, 10);
}

function nextDay(value: string): string {
  const day = ymd(value);
  const ms = Date.parse(`${day}T00:00:00`);
  if (!Number.isFinite(ms)) return day;
  const next = new Date(ms + 24 * 60 * 60 * 1000);
  const y = next.getFullYear();
  const m = String(next.getMonth() + 1).padStart(2, '0');
  const d = String(next.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

function inRange(createdAt: unknown, from: string, toExclusive: string): boolean {
  const raw = text(createdAt);
  if (!raw) return true;
  const day = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day >= from && day < toExclusive;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return true;
  return ms >= Date.parse(`${from}T00:00:00`) && ms < Date.parse(`${toExclusive}T00:00:00`);
}

async function pullPostgrestPages(
  path: string,
  query: Record<string, string | number>,
  schema: 'beauty' | 'public',
): Promise<Array<Record<string, unknown>>> {
  const { postgrest } = await import('./api/postgrestClient');
  const rows: Array<Record<string, unknown>> = [];
  for (let offset = 0; ; offset += PAGE) {
    const part = await postgrest.get<Array<Record<string, unknown>>>(
      path,
      { ...query, limit: PAGE, offset },
      { schema },
    );
    const chunkRows = Array.isArray(part) ? part : [];
    rows.push(...chunkRows);
    if (chunkRows.length < PAGE) break;
  }
  return rows;
}

async function loadSales(from: string, toExclusive: string): Promise<Array<Record<string, unknown>>> {
  const fn = firmNr();
  const pn = periodNr();
  if (shouldUseTenantPostgrestApi()) {
    const rows = await pullPostgrestPages(
      `/rex_${fn}_${pn}_beauty_sales`,
      {
        select: 'id,invoice_number,customer_id,linked_appointment_id,is_deposit,paid_amount,total,remaining_amount,payment_status,notes,created_at',
        created_at: `gte.${from}`,
        order: 'created_at.asc',
      },
      'beauty',
    );
    return rows.filter((row) => inRange(row.created_at, from, toExclusive));
  }
  const table = postgres.getMovementTableName('beauty_sales', 'beauty');
  const res = await postgres.query(
    `SELECT id::text AS id, invoice_number, customer_id::text AS customer_id,
            linked_appointment_id::text AS linked_appointment_id,
            COALESCE(is_deposit, false) AS is_deposit, paid_amount, total, remaining_amount,
            payment_status, notes, created_at
       FROM ${table}
      WHERE created_at >= $1::date AND created_at < $2::date
      ORDER BY created_at ASC`,
    [from, toExclusive],
  );
  return Array.isArray(res.rows) ? res.rows : [];
}

async function loadItems(saleIds: string[]): Promise<Array<Record<string, unknown>>> {
  if (saleIds.length === 0) return [];
  const fn = firmNr();
  const pn = periodNr();
  if (shouldUseTenantPostgrestApi()) {
    const rows: Array<Record<string, unknown>> = [];
    for (const part of chunk(saleIds, ID_CHUNK)) {
      rows.push(...await pullPostgrestPages(
        `/rex_${fn}_${pn}_beauty_sale_items`,
        {
          select: 'sale_id,item_id,item_type',
          sale_id: `in.(${part.join(',')})`,
        },
        'beauty',
      ));
    }
    return rows;
  }
  const table = postgres.getMovementTableName('beauty_sale_items', 'beauty');
  const res = await postgres.query(
    `SELECT sale_id::text AS sale_id, item_id::text AS item_id, item_type
       FROM ${table}
      WHERE sale_id = ANY($1::uuid[])`,
    [saleIds],
  );
  return Array.isArray(res.rows) ? res.rows : [];
}

async function loadAppointments(customerIds: string[]): Promise<Array<Record<string, unknown>>> {
  if (customerIds.length === 0) return [];
  const fn = firmNr();
  const pn = periodNr();
  if (shouldUseTenantPostgrestApi()) {
    const rows: Array<Record<string, unknown>> = [];
    for (const part of chunk(customerIds, ID_CHUNK)) {
      rows.push(...await pullPostgrestPages(
        `/rex_${fn}_${pn}_beauty_appointments`,
        {
          select: 'id,client_id,service_id,sale_group_id,status,total_price,created_at',
          client_id: `in.(${part.join(',')})`,
        },
        'beauty',
      ));
    }
    return rows;
  }
  const table = postgres.getMovementTableName('beauty_appointments', 'beauty');
  const res = await postgres.query(
    `SELECT id::text AS id, client_id::text AS client_id, service_id::text AS service_id,
            sale_group_id::text AS sale_group_id, status, total_price, created_at
       FROM ${table}
      WHERE client_id = ANY($1::uuid[])`,
    [customerIds],
  );
  return Array.isArray(res.rows) ? res.rows : [];
}

async function loadCustomerNames(customerIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (customerIds.length === 0) return names;
  const fn = firmNr();
  if (shouldUseTenantPostgrestApi()) {
    for (const part of chunk(customerIds, ID_CHUNK)) {
      const rows = await pullPostgrestPages(
        `/rex_${fn}_customers`,
        { select: 'id,name', id: `in.(${part.join(',')})` },
        'public',
      );
      for (const row of rows) {
        const id = text(row.id).toLowerCase();
        if (id) names.set(id, text(row.name));
      }
    }
    return names;
  }
  const table = postgres.getCardTableName('customers');
  const res = await postgres.query(
    `SELECT id::text AS id, name FROM ${table} WHERE id = ANY($1::uuid[])`,
    [customerIds],
  );
  for (const row of Array.isArray(res.rows) ? res.rows : []) {
    const id = text(row.id).toLowerCase();
    if (id) names.set(id, text(row.name));
  }
  return names;
}

export async function listPaidBeautyVisitRepairs(from: string, to: string): Promise<PaidVisitRepairRow[]> {
  const start = ymd(from);
  const end = ymd(to);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return [];
  const toExclusive = nextDay(end);
  const sales = await loadSales(start, toExclusive);
  const saleIds = sales.map((row) => text(row.id)).filter((id) => UUID_RE.test(id));
  const customerIds = [...new Set(
    sales.map((row) => text(row.customer_id)).filter((id) => UUID_RE.test(id)),
  )];
  const [items, appointments, names] = await Promise.all([
    loadItems(saleIds),
    loadAppointments(customerIds),
    loadCustomerNames(customerIds),
  ]);
  const known = new Set(
    appointments.map((row) => text(row.id).toLowerCase()).filter(Boolean),
  );
  const candidates = listPaidVisitRepairCandidates({
    appointments: appointments.map((row) => ({
      id: text(row.id),
      client_id: text(row.client_id),
      service_id: text(row.service_id),
      sale_group_id: text(row.sale_group_id),
      status: text(row.status),
      total_price: row.total_price as number | string | null,
      created_at: text(row.created_at),
    })),
    sales: sales.map((row) => ({
      id: text(row.id),
      customerId: text(row.customer_id),
      customer_id: text(row.customer_id),
      linkedAppointmentId: text(row.linked_appointment_id),
      appointmentId: text(row.linked_appointment_id),
      invoiceNumber: text(row.invoice_number),
      invoice_number: text(row.invoice_number),
      isDeposit: row.is_deposit === true,
      paidAmount: Number(row.paid_amount) || 0,
      paid_amount: Number(row.paid_amount) || 0,
      total: Number(row.total) || 0,
      remainingAmount: Number(row.remaining_amount) || 0,
      remaining_amount: Number(row.remaining_amount) || 0,
      paymentStatus: text(row.payment_status),
      notes: text(row.notes),
      createdAt: text(row.created_at),
      created_at: text(row.created_at),
    })),
    items: items.map((row) => ({
      saleId: text(row.sale_id),
      sale_id: text(row.sale_id),
      itemId: text(row.item_id),
      item_id: text(row.item_id),
      itemType: text(row.item_type),
      item_type: text(row.item_type),
    })),
    knownAppointmentIds: known,
  });
  return candidates.map((row) => ({
    ...row,
    customerName: names.get(row.customerId) || row.customerId,
    appointmentCount: row.appointmentIds.length,
  }));
}

export async function repairPaidBeautyVisit(row: PaidVisitRepairRow): Promise<string[]> {
  const ids = (row.appointmentIds ?? []).filter((id) => UUID_RE.test(id));
  if (ids.length === 0) return [];
  return beautyService.closePaidBeautyVisit({
    appointmentIds: ids,
    saleId: row.saleId,
    ficheNo: row.invoiceNumber,
    paidAt: row.createdAt || new Date().toISOString(),
  });
}
