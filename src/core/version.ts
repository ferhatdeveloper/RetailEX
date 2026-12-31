/**
 * Sürüm: kök package.json "version" alanından gelir (tek kaynak).
 * DeskApp (Tauri/Cargo) sürümü npm run build öncesi scripts/sync-app-version.mjs ile eşitlenir.
 * Yayınlanan semver çalışma anında artmaz; localStorage veya işlem sayacı bunu ezmez.
 */
import pkg from '../../package.json';

function parseSemver(s: string): { major: number; minor: number; patch: number } {
  const parts = s.split('.').map((x) => parseInt(x, 10));
  const [a, b, c] = parts;
  return {
    major: Number.isFinite(a) ? a : 0,
    minor: Number.isFinite(b) ? b : 0,
    patch: Number.isFinite(c) ? c : 0,
  };
}

const semver = parseSemver(pkg.version);

/** npm semver string (örn. "0.1.316") — UI ve güncelleme karşılaştırması bunu kullanır. */
export const APP_SEMVER = String(pkg.version || '').trim();

export const APP_VERSION = {
  major: semver.major,
  minor: semver.minor,
  /** Üçüncü semver segmenti; package.json dışından değiştirilmez. */
  get build(): number {
    return semver.patch;
  },

  get display(): string {
    return `v${APP_SEMVER}`;
  },

  get full(): string {
    return APP_SEMVER;
  },

  increment(): void {
    // Yayınlanan sürüm package.json’dadır; satış/sipariş işlemi semver’i değiştirmez.
  },
};

console.log(`🚀 RetailEX ${APP_VERSION.display} (${APP_SEMVER})`);
