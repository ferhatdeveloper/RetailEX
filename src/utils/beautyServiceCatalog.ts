/** Katalog / POS listelerinde pasif hizmet kartı gösterilmez. Randevu adı JOIN ile durur. */
export function isBeautyServiceCatalogActive(row: { is_active?: boolean | null } | null | undefined): boolean {
    return row?.is_active !== false;
}
