import type { BeautyService } from '../../types/beauty';

/** Ana kategori anahtarı: parent doluysa parent, değilse leaf (category). */
export function beautyServiceMainKey(s: Pick<BeautyService, 'parent_category' | 'category'>): string {
    const p = String(s.parent_category ?? '').trim();
    if (p.length > 0) return p;
    return String(s.category ?? '').trim() || 'uncategorized';
}

/** Alt kategori (leaf) — her zaman `category`. */
export function beautyServiceSubKey(s: Pick<BeautyService, 'category'>): string {
    return String(s.category ?? '').trim() || 'uncategorized';
}

export function beautyServiceActive(s: Pick<BeautyService, 'is_active'>): boolean {
    return s.is_active !== false;
}

/**
 * Select/API `value` — yalnızca kod/slug. Görünen ad (`name`) buraya yazılmaz.
 * Türkçe: `toLocaleLowerCase('tr-TR')` (İ→i, I→ı); görünür label ayrı tutulur.
 * Arapça ve birleşik işaretler bu kodda kalmaz; etiket `name` alanındadır.
 */
export function beautyCategorySlug(name: string): string {
    const base = String(name || '')
        .trim()
        .toLocaleLowerCase('tr-TR')
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ş/g, 's')
        .replace(/ı/g, 'i')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
    return base || `cat_${Date.now().toString(36)}`;
}

export type BeautyCategoryNameSource = {
    id?: string | null;
    code?: string | null;
    name?: string | null;
    label?: string | null;
};

/** Karşılaştırma anahtarı. Etiket bu katlanmış metin değildir. */
function foldBeautyCategoryKey(value: string): string {
    return value.toLocaleLowerCase('tr-TR');
}

/** Arapça addan üretilen iç kod: cat_my8ept49 / CAT_MY8EPT49. Kullanıcı etiketi değildir. */
export function isBeautyGeneratedCategoryCode(value: string): boolean {
    return /^cat_[a-z0-9]+$/i.test(String(value ?? '').trim());
}

function readCatalogField(row: Record<string, unknown>, keys: string[]): string {
    for (const key of keys) {
        const direct = row[key];
        if (direct != null && String(direct).trim()) return String(direct).trim();
    }
    const folded = new Map<string, unknown>();
    for (const [k, v] of Object.entries(row)) folded.set(k.toLocaleLowerCase('tr-TR'), v);
    for (const key of keys) {
        const hit = folded.get(key.toLocaleLowerCase('tr-TR'));
        if (hit != null && String(hit).trim()) return String(hit).trim();
    }
    return '';
}

/** Katalog satırını kod/ad/id olarak okur; büyük harf kolon adları da kabul edilir. */
export function normalizeBeautyCategoryCatalogRow(row: unknown): BeautyCategoryNameSource | null {
    if (!row || typeof row !== 'object') return null;
    const rec = row as Record<string, unknown>;
    const id = readCatalogField(rec, ['id']);
    const code = readCatalogField(rec, ['code', 'category_code', 'categoryCode']);
    const name = readCatalogField(rec, ['name', 'label', 'category_name', 'categoryName', 'name_ar', 'nameAr']);
    if (!id && !code && !name) return null;
    return { id: id || null, code: code || null, name: name || null, label: name || null };
}

export function normalizeBeautyCategoryCatalog(rows: unknown): BeautyCategoryNameSource[] {
    if (!Array.isArray(rows)) return [];
    const out: BeautyCategoryNameSource[] = [];
    for (const row of rows) {
        const normalized = normalizeBeautyCategoryCatalogRow(row);
        if (normalized) out.push(normalized);
    }
    return out;
}

/** Katalogdaki insan adı. Ad, üretilmiş CAT_* kodunun kendisiyse boş sayılır. */
export function beautyCategoryHumanName(row: BeautyCategoryNameSource | null | undefined): string {
    if (!row) return '';
    const name = String(row.name ?? row.label ?? '').trim();
    if (!name) return '';
    if (isBeautyGeneratedCategoryCode(name)) return '';
    return name;
}

/**
 * Kategori listesi ve kart alt satırı.
 * Ad doluysa kullanıcının yazdığı metin (Arapça, Türkçe, İngilizce).
 * Ad yoksa kod. Ad uydurulmaz.
 */
export function beautyCategoryRowLabel(row: BeautyCategoryNameSource): string {
    const human = beautyCategoryHumanName(row);
    if (human) return human;
    return String(row.code ?? '').trim();
}

/**
 * Yeni kategori kaydı. `code` anahtar/slug olabilir; `name` ve `label` yazılan metindir.
 * Arapça Latin harfe çevrilmez, birleşik işaretler atılmaz.
 */
export function createBeautyCategoryRecord(rawName: string): {
    code: string;
    name: string;
    label: string;
} {
    const name = String(rawName ?? '').trim();
    const code = beautyCategorySlug(name);
    return {
        code,
        name,
        label: beautyCategoryRowLabel({ code, name }),
    };
}

function findBeautyCategoryMaster(
    key: string,
    masters: ReadonlyArray<BeautyCategoryNameSource>,
): BeautyCategoryNameSource | undefined {
    const folded = foldBeautyCategoryKey(key);
    const rows = masters.map((row) => {
        const normalized = normalizeBeautyCategoryCatalogRow(row) ?? row;
        return {
            row: normalized,
            id: String(normalized.id ?? '').trim(),
            code: String(normalized.code ?? '').trim(),
            name: String(normalized.name ?? normalized.label ?? '').trim(),
        };
    });
    return (
        rows.find((entry) => entry.code === key)
        ?? rows.find((entry) => entry.name === key)
        ?? rows.find((entry) => entry.id === key)
        ?? rows.find((entry) => entry.code.length > 0 && foldBeautyCategoryKey(entry.code) === folded)
        ?? rows.find((entry) => entry.name.length > 0 && foldBeautyCategoryKey(entry.name) === folded)
        ?? rows.find((entry) => entry.id.length > 0 && foldBeautyCategoryKey(entry.id) === folded)
    )?.row;
}

function fallbackBeautyCategoryLabel(
    key: string,
    fallbackLabels?: Readonly<Record<string, string>> | null,
): string {
    if (!fallbackLabels) return '';
    const direct = fallbackLabels[key];
    if (direct && String(direct).trim() && !isBeautyGeneratedCategoryCode(direct)) {
        return String(direct).trim();
    }
    const folded = foldBeautyCategoryKey(key);
    for (const [labelKey, labelValue] of Object.entries(fallbackLabels)) {
        if (foldBeautyCategoryKey(labelKey) !== folded) continue;
        const label = String(labelValue ?? '').trim();
        if (label && !isBeautyGeneratedCategoryCode(label)) return label;
    }
    return '';
}

/**
 * Rapor hücresi ve filtre etiketi.
 * Boş veya `uncategorized` tire kalır; kod ise master addaki Arapça/Türkçe metin gösterilir.
 */
export function beautyReportCategoryLabel(
    storedKey: string,
    masters?: ReadonlyArray<BeautyCategoryNameSource> | null,
    fallbackLabels?: Readonly<Record<string, string>> | null,
): string {
    const key = String(storedKey ?? '').trim();
    if (!key || key === 'uncategorized') return '—';
    const label = resolveBeautyCategoryLabel(key, masters, fallbackLabels);
    return label || '—';
}

/**
 * Hizmet satırındaki kategori anahtarını görünen ada çevirir.
 * Katalogda Arapça/Türkçe/İngilizce ad varsa o ad; CAT_* kodu ekrana yazılmaz.
 * Master yoksa hazır çeviri (ör. beauty → Güzellik), o da yoksa anahtarın kendisi.
 */
export function resolveBeautyCategoryLabel(
    storedKey: string,
    masters?: ReadonlyArray<BeautyCategoryNameSource> | null,
    fallbackLabels?: Readonly<Record<string, string>> | null,
): string {
    const key = String(storedKey ?? '').trim();
    if (!key) return '';
    if (masters && masters.length > 0) {
        const master = findBeautyCategoryMaster(key, masters);
        if (master) {
            const human = beautyCategoryHumanName(master);
            if (human) return human;
        }
    }
    const fallback = fallbackBeautyCategoryLabel(key, fallbackLabels);
    if (fallback) return fallback;
    if (masters && masters.length > 0) {
        const master = findBeautyCategoryMaster(key, masters);
        if (master) {
            const code = String(master.code ?? '').trim();
            if (code) return code;
        }
    }
    return key;
}

/** Çip / kart / rapor için tek ekran etiketi. Ad varken CAT_* dönmez. */
export function beautyCategoryChipLabel(
    storedKey: string,
    masters?: ReadonlyArray<BeautyCategoryNameSource> | null,
    fallbackLabels?: Readonly<Record<string, string>> | null,
): string {
    return resolveBeautyCategoryLabel(storedKey, masters, fallbackLabels);
}

/**
 * Kod, ad ve id anahtarlarını insan adına bağlar.
 * Büyük/küçük harf farkı için katlanmış anahtar da yazılır.
 */
export function buildBeautyCategoryLabelMap(
    masters?: ReadonlyArray<BeautyCategoryNameSource> | null,
    fallbackLabels?: Readonly<Record<string, string>> | null,
): Record<string, string> {
    const labels: Record<string, string> = {};
    const put = (alias: string, label: string) => {
        const key = String(alias ?? '').trim();
        const value = String(label ?? '').trim();
        if (!key || !value) return;
        labels[key] = value;
        const folded = foldBeautyCategoryKey(key);
        if (folded !== key) labels[folded] = value;
    };
    if (fallbackLabels) {
        for (const [key, value] of Object.entries(fallbackLabels)) put(key, value);
    }
    if (masters) {
        for (const row of masters) {
            const normalized = normalizeBeautyCategoryCatalogRow(row) ?? row;
            const human = beautyCategoryHumanName(normalized);
            if (!human) continue;
            put(String(normalized.code ?? ''), human);
            put(String(normalized.name ?? ''), human);
            put(String(normalized.id ?? ''), human);
        }
    }
    return labels;
}

/** Kart alt satırındaki kategori yolu. Süre ve tutar eklenmez. */
export function beautyServiceCategoryPathLabel(
    service: { category?: string | null; parent_category?: string | null },
    masters?: ReadonlyArray<BeautyCategoryNameSource> | null,
    fallbackLabels?: Readonly<Record<string, string>> | null,
): string {
    const parent = String(service.parent_category ?? '').trim();
    const leaf = String(service.category ?? '').trim();
    const leafLabel = resolveBeautyCategoryLabel(leaf, masters, fallbackLabels);
    if (!parent) return leafLabel;
    const parentLabel = resolveBeautyCategoryLabel(parent, masters, fallbackLabels);
    return `${parentLabel} › ${leafLabel}`;
}

/** Master satırının select value/id’si: kod varsa kod, yoksa ad. */
export function beautyCategoryStoredValue(cat: { code?: string | null; name?: string | null }): string {
    return String(cat.code ?? '').trim() || String(cat.name ?? '').trim();
}

export function beautyCategoryIsTopLevel(cat: { parent_id?: string | null }): boolean {
    return !String(cat.parent_id ?? '').trim();
}

/**
 * Randevu oluşturma ile aynı ana kategori anahtarları.
 * Üst kategori boşsa hizmetin `category` alanı ana kategoridir;
 * master kayıt alt kategori olsa bile randevu ekranı onu ana grup olarak gösterir.
 */
export function beautyMainCategoryKeysFromServices(
    services: ReadonlyArray<Pick<BeautyService, 'parent_category' | 'category' | 'is_active'>>,
): string[] {
    const set = new Set<string>();
    for (const s of services) {
        if (s.is_active === false) continue;
        const main = beautyServiceMainKey(s);
        if (!main || main === 'uncategorized') continue;
        set.add(main);
    }
    return Array.from(set);
}
