/**
 * Firma lisans bitişini merkez tenant_registry.license_expiry üzerinden okur.
 * Merkez yoksa veya erişilemezse uygulama config önbelleğine düşer; DB tarihi değiştirilmez.
 */

import { parseLicenseExpiryDateKey } from '../utils/firmLicenseCountdown';

const WEB_CONFIG_KEY = 'retailex_web_config';

function isTauriApp(): boolean {
  return typeof window !== 'undefined' && !!(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
}

async function readAppConfig(): Promise<Record<string, unknown>> {
  if (typeof window === 'undefined') return {};
  try {
    if (isTauriApp()) {
      const { invoke } = await import('@tauri-apps/api/core');
      return ((await invoke('get_app_config')) as Record<string, unknown>) || {};
    }
    const raw = window.localStorage.getItem(WEB_CONFIG_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function writeLicenseExpiryCache(expiry: string | null): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const prev = await readAppConfig();
    const next = { ...prev, license_expiry: expiry };
    if (isTauriApp()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('save_app_config', { config: next });
    }
    window.localStorage.setItem(WEB_CONFIG_KEY, JSON.stringify(next));
  } catch {
    /* önbellek isteğe bağlı */
  }
}

function cachedExpiryFromConfig(cfg: Record<string, unknown>): string | null {
  return parseLicenseExpiryDateKey(cfg.license_expiry ?? cfg.lisans_bitis ?? null);
}

/**
 * Yetkili bitiş tarihi: merkez tenant_registry.license_expiry.
 * Merkez kodu yoksa yalnızca config’te kayıtlı lisans tarihi kullanılır.
 */
export async function loadAuthoritativeFirmLicenseExpiry(): Promise<string | null> {
  const cfg = await readAppConfig();
  const code = String(cfg.merkez_tenant_code || '').trim();
  const id = String(cfg.merkez_tenant_id || '').trim();
  const cached = cachedExpiryFromConfig(cfg);

  if (!code && !id) {
    return cached;
  }

  try {
    const { fetchTenantRegistryRow } = await import('./merkezTenantRegistry');
    const row = await fetchTenantRegistryRow(code || id);
    const fromMerkez = parseLicenseExpiryDateKey(row.license_expiry ?? null);
    if (fromMerkez !== cached) {
      await writeLicenseExpiryCache(fromMerkez);
    }
    return fromMerkez;
  } catch {
    return cached;
  }
}
