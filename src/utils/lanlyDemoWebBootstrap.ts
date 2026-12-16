/**
 * exfin.lanly.app — tester / dışa açık demoda sıfır ayar.
 * Tarayıcı PG’ye doğrudan bağlanmaz; Vite→bridge→Docker PG (127.0.0.1:5437).
 * Her ziyarette doğru offline PG + kimlik adımına düşecek alanlar yazılır
 * (eski 5432 / server-kodu kalıntısı tester’ı kilitlemesin).
 */

export const LANLY_DEMO_HOST = 'exfin.lanly.app';

export function isLanlyDemoHost(hostname?: string): boolean {
  const h = String(hostname ?? (typeof window !== 'undefined' ? window.location.hostname : ''))
    .trim()
    .toLowerCase();
  return h === LANLY_DEMO_HOST;
}

/** Tester demosu için sabit yerel PG (Docker :5437). */
export function buildLanlyDemoWebConfig(): Record<string, unknown> {
  return {
    db_mode: 'offline',
    system_type: 'retail',
    tenant_module: 'all',
    connection_provider: 'db',
    remote_rest_url: '',
    merkez_tenant_code: 'demo',
    merkez_display_name: 'Demo',
    enabled_modules: ['pos', 'management', 'restaurant', 'beauty'],
    is_configured: true,
    local_host: '127.0.0.1',
    local_port: 5437,
    local_db: 'retailex_local',
    pg_local_user: 'postgres',
    pg_local_pass: 'postgres',
    remote_host: '127.0.0.1',
    remote_port: 5437,
    pg_remote_user: 'postgres',
    pg_remote_pass: 'postgres',
    remote_db: 'retailex_local',
    erp_firm_nr: '001',
    erp_period_nr: '01',
    default_currency: 'IQD',
    bayi_seti: false,
    central_ws_url: '',
    central_api_url: '',
  };
}

/**
 * main.tsx’te React mount’tan önce çağır.
 * @returns true ise lanly demosu uygulandı
 */
export function ensureLanlyDemoWebBootstrap(): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
  if (!isLanlyDemoHost()) return false;

  const patch = buildLanlyDemoWebConfig();
  try {
    const prevRaw = localStorage.getItem('retailex_web_config');
    if (prevRaw) {
      const prev = JSON.parse(prevRaw) as Record<string, unknown>;
      if (prev.menu_preferences && typeof prev.menu_preferences === 'object') {
        patch.menu_preferences = prev.menu_preferences;
      }
    }
  } catch {
    /* ignore */
  }

  localStorage.setItem('exretail_pg_config', JSON.stringify(patch));
  localStorage.setItem('retailex_web_config', JSON.stringify(patch));
  localStorage.setItem('retailex_enabled_modules', JSON.stringify(patch.enabled_modules));
  localStorage.setItem('exretail_firma_donem_configured', 'true');
  localStorage.setItem('exretail_selected_tenant', 'demo');
  localStorage.setItem('retailex_bayi_seti', 'false');
  // Oturum yoksa tester her seferinde kimlik ekranından girer
  return true;
}
