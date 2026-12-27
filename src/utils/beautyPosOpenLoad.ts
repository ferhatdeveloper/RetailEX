/**
 * Güzellik POS açılış: ürün kataloğu atlama ve müşteri listesi sıralaması.
 * Picker bakiyesi cari overlay kullanmaz; checkout modalı ayrı bakiyeyi çeker.
 */

/** POS açılışında katalog zaten doluysa getAll (limit 15000) atlanır. */
export function shouldSkipBeautyPosProductCatalogLoad(productCount: number): boolean {
    return Number(productCount) > 0;
}

/** Müşteri seçici: store listesini ada göre (tr) sıralar. */
export function sortBeautyCustomersByNameTr<T extends { name?: string | null }>(
    rows: readonly T[],
): T[] {
    return [...rows].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'tr'));
}
