/**
 * Güzellik müşteri kataloğu yükleme: randevu istatistiği ihtiyacı ve atlama kuralları.
 * Dashboard ay serisi için hafif liste yeter; CRM tam agregat ister.
 */

export type BeautyCustomersLoadOpts = {
    force?: boolean;
    /** Varsayılan true — CRM/POS mevcut davranışı. false ise randevu sayımı atlanır. */
    includeAppointmentStats?: boolean;
};

export type BeautyCustomersLoadState = {
    customersLoaded: boolean;
    customersAppointmentStatsLoaded: boolean;
};

/** `true` veya `{ force: true }` yeniden çeker. */
export function beautyCustomersLoadForced(
    opts?: BeautyCustomersLoadOpts | boolean,
): boolean {
    return opts === true || (typeof opts === 'object' && opts != null && opts.force === true);
}

/** Çağıran randevu agregatı istiyor mu? Boolean / boş = evet (varsayılan). */
export function beautyCustomersNeedAppointmentStats(
    opts?: BeautyCustomersLoadOpts | boolean,
): boolean {
    if (typeof opts === 'object' && opts != null && opts.includeAppointmentStats === false) {
        return false;
    }
    return true;
}

/**
 * Katalog atlama:
 * - force ise atlama yok
 * - henüz yüklenmediyse atlama yok
 * - tam istatistik zaten varsa (hafif çağrı dahil) atla
 * - hafif yüklendiyse ve çağıran istatistik istemiyorsa atla
 * - hafif yüklendiyse ve çağıran istatistik istiyorsa atlama (tam listeyi çek)
 */
export function shouldSkipBeautyCustomersLoad(
    state: BeautyCustomersLoadState,
    opts?: BeautyCustomersLoadOpts | boolean,
): boolean {
    if (beautyCustomersLoadForced(opts)) return false;
    if (!state.customersLoaded) return false;
    if (state.customersAppointmentStatsLoaded) return true;
    return !beautyCustomersNeedAppointmentStats(opts);
}
