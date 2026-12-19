/**
 * Güzellik / Hizmet Yönetimi Excel içe aktarımı.
 *
 * Hizmetler için Excel şablonunu okur, veritabanına yazar.
 * Kategori, süre, fiyat, komisyon ve diğer hizmet özellikleri desteklenir.
 */
import * as XLSX from 'xlsx';

export const SERVICE_EXCEL_FILE_ACCEPT =
  '.xlsx,.xls,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type ServiceExcelImportError = { row: number; message: string };

export type ServiceExcelWriteValues = {
  category?: string;
  parent_category?: string;
  duration_min?: number;
  price?: number;
  cost_price?: number;
  commission_rate?: number;
  color?: string;
  description?: string;
  requires_device?: boolean;
  default_sessions?: number;
  follow_up_reminder_days?: number;
  is_active?: boolean;
};

export type ServiceExcelDraft = {
  excelRow: number;
  name: string;
  values: ServiceExcelWriteValues;
};

export type ServiceExcelParseResult = {
  drafts: ServiceExcelDraft[];
  errors: ServiceExcelImportError[];
  skipped: number;
  fileError?: string;
};

export type ServiceExcelIdentity = { id: string; name?: string | null };

export type ServiceExcelApi = {
  getByName: (name: string) => Promise<ServiceExcelIdentity | null>;
  create: (payload: Record<string, unknown>) => Promise<unknown>;
  update: (id: string, payload: Record<string, unknown>) => Promise<unknown>;
  ensureCategory?: (categoryName: string) => Promise<void>;
};

export type ServiceExcelImportOutcome = {
  created: number;
  updated: number;
  failed: number;
  skipped: number;
  errors: ServiceExcelImportError[];
  fileError?: string;
};

type FieldKey = 'name' | keyof ServiceExcelWriteValues;

const FIELD_ALIASES: Record<FieldKey, string[]> = {
  name: ['HIZMET ADI', 'SERVICE NAME', 'ISLEM ADI', 'NAME', 'ADI'],
  category: ['KATEGORI', 'CATEGORY', 'ANA KATEGORI', 'MAIN CATEGORY'],
  parent_category: ['UST KATEGORI', 'PARENT CATEGORY', 'PARENT'],
  duration_min: ['SURE (DK)', 'SURE', 'DURATION', 'DURATION (MIN)', 'DAKIKA', 'MINUTES'],
  price: ['FIYAT', 'PRICE', 'SATIS FIYATI', 'SALE PRICE', 'UCRET'],
  cost_price: ['MALIYET', 'COST', 'COST PRICE', 'ALIS FIYATI'],
  commission_rate: ['KOMISYON (%)', 'KOMISYON', 'COMMISSION', 'COMMISSION RATE'],
  color: ['RENK', 'COLOR'],
  description: ['ACIKLAMA', 'DESCRIPTION'],
  requires_device: ['CIHAZ GEREKLI', 'REQUIRES DEVICE', 'DEVICE'],
  default_sessions: ['SEANS SAYISI', 'SESSIONS', 'DEFAULT SESSIONS'],
  follow_up_reminder_days: ['TAKIP GUNU', 'FOLLOW UP DAYS', 'REMINDER DAYS'],
  is_active: ['AKTIF', 'ACTIVE', 'AKTIF (E/H)'],
};

const NUMERIC_FIELDS = new Set<FieldKey>([
  'duration_min',
  'price',
  'cost_price',
  'commission_rate',
  'default_sessions',
  'follow_up_reminder_days',
]);

const BOOLEAN_FIELDS = new Set<FieldKey>(['requires_device', 'is_active']);

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[İĞÜŞÖÇ]/g, (c) => ({ İ: 'I', Ğ: 'G', Ü: 'U', Ş: 'S', Ö: 'O', Ç: 'C' })[c] || c)
    .replace(/[^A-Z0-9%() ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchField(headerNorm: string): FieldKey | null {
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (const alias of aliases) {
      const aliasNorm = normalizeHeader(alias);
      if (headerNorm === aliasNorm) return field as FieldKey;
      if (headerNorm.includes(aliasNorm)) return field as FieldKey;
    }
  }
  return null;
}

function parseBoolean(val: unknown): boolean | undefined {
  if (val === true || val === false) return val;
  const str = String(val ?? '').trim().toLowerCase();
  if (!str) return undefined;
  if (['1', 'e', 'evet', 'yes', 'true', 'aktif', 'var'].includes(str)) return true;
  if (['0', 'h', 'hayir', 'no', 'false', 'pasif', 'yok'].includes(str)) return false;
  return undefined;
}

export function isServiceExcelFileName(name: string): boolean {
  const ext = name.toLowerCase().split('.').pop() || '';
  return ['xlsx', 'xls'].includes(ext);
}

export function parseServiceExcelBuffer(buffer: ArrayBuffer): ServiceExcelParseResult {
  const errors: ServiceExcelImportError[] = [];
  const drafts: ServiceExcelDraft[] = [];
  let skipped = 0;

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'array' });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Excel dosyası okunamadı.';
    return { drafts: [], errors: [], skipped: 0, fileError: msg };
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { drafts: [], errors: [], skipped: 0, fileError: 'Excel dosyasında sayfa bulunamadı.' };
  }
  const sheet = workbook.Sheets[sheetName];
  const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
  if (rows.length < 2) {
    return { drafts: [], errors: [], skipped: 0, fileError: 'En az bir başlık ve bir veri satırı gerekli.' };
  }

  const headerRow = rows[0] as unknown[];
  const fieldMap = new Map<number, FieldKey>();
  for (let col = 0; col < headerRow.length; col++) {
    const hdr = normalizeHeader(headerRow[col]);
    if (!hdr) continue;
    const field = matchField(hdr);
    if (field) fieldMap.set(col, field);
  }

  if (!Array.from(fieldMap.values()).includes('name')) {
    return { drafts: [], errors: [], skipped: 0, fileError: 'Zorunlu "Hizmet Adı" kolonu bulunamadı.' };
  }

  for (let rowIdx = 1; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx] as unknown[];
    const excelRow = rowIdx + 1;
    const draft: Partial<ServiceExcelDraft> = { excelRow, values: {} };

    for (const [col, field] of fieldMap) {
      const val = row[col];
      if (field === 'name') {
        draft.name = String(val ?? '').trim();
        continue;
      }
      if (NUMERIC_FIELDS.has(field)) {
        const num = typeof val === 'number' ? val : parseFloat(String(val ?? '').replace(',', '.').trim());
        if (!isNaN(num)) {
          (draft.values as Record<string, unknown>)[field] = num;
        }
        continue;
      }
      if (BOOLEAN_FIELDS.has(field)) {
        const bool = parseBoolean(val);
        if (bool !== undefined) {
          (draft.values as Record<string, unknown>)[field] = bool;
        }
        continue;
      }
      const str = String(val ?? '').trim();
      if (str) {
        (draft.values as Record<string, unknown>)[field] = str;
      }
    }

    if (!draft.name) {
      skipped++;
      continue;
    }

    drafts.push(draft as ServiceExcelDraft);
  }

  return { drafts, errors, skipped };
}

export async function importServiceExcelBuffer(
  buffer: ArrayBuffer,
  api: ServiceExcelApi,
): Promise<ServiceExcelImportOutcome> {
  const parsed = parseServiceExcelBuffer(buffer);
  if (parsed.fileError) {
    return {
      created: 0,
      updated: 0,
      failed: 0,
      skipped: parsed.skipped,
      errors: [],
      fileError: parsed.fileError,
    };
  }

  let created = 0;
  let updated = 0;
  let failed = 0;
  const errors: ServiceExcelImportError[] = [...parsed.errors];

  // Önce tüm kategorileri topla ve oluştur
  if (api.ensureCategory) {
    const categories = new Set<string>();
    for (const draft of parsed.drafts) {
      const cat = String(draft.values.category ?? '').trim();
      if (cat) categories.add(cat);
      const parentCat = String(draft.values.parent_category ?? '').trim();
      if (parentCat) categories.add(parentCat);
    }
    for (const cat of categories) {
      try {
        await api.ensureCategory(cat);
      } catch {
        // Kategori zaten varsa veya oluşturulamadıysa devam et
      }
    }
  }

  for (const draft of parsed.drafts) {
    try {
      const existing = await api.getByName(draft.name);
      const payload: Record<string, unknown> = {
        name: draft.name,
        ...draft.values,
      };

      if (existing) {
        await api.update(existing.id, payload);
        updated++;
      } else {
        await api.create(payload);
        created++;
      }
    } catch (e: unknown) {
      failed++;
      const msg = e instanceof Error ? e.message : 'İşlem sırasında hata oluştu.';
      errors.push({ row: draft.excelRow, message: `${draft.name}: ${msg}` });
    }
  }

  return { created, updated, failed, skipped: parsed.skipped, errors };
}

export function formatServiceExcelImportSummary(outcome: ServiceExcelImportOutcome): string {
  const parts: string[] = [];
  if (outcome.created > 0) parts.push(`${outcome.created} yeni hizmet eklendi`);
  if (outcome.updated > 0) parts.push(`${outcome.updated} hizmet güncellendi`);
  if (outcome.failed > 0) parts.push(`${outcome.failed} hata`);
  if (outcome.skipped > 0) parts.push(`${outcome.skipped} atlandı`);
  return parts.join(', ') || 'İşlem tamamlandı.';
}

export function downloadServiceExcelTemplate(): void {
  const headers = [
    'Hizmet Adı',
    'Kategori',
    'Süre (dk)',
    'Fiyat',
    'Maliyet',
    'Komisyon (%)',
    'Seans Sayısı',
    'Takip Günü',
    'Açıklama',
    'Aktif (E/H)',
  ];
  const exampleRow = ['Lazer Epilasyon', 'Lazer', '60', '500', '50', '10', '6', '30', 'Full body lazer', 'E'];

  const ws = XLSX.utils.aoa_to_sheet([headers, exampleRow]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Hizmetler');
  XLSX.writeFile(wb, 'hizmet_sablonu.xlsx');
}
