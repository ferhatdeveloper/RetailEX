import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchTenantRegistryLicenseExpiry,
  fetchTenantRegistryRow,
} from '../../services/merkezTenantRegistry';
import { loadAuthoritativeFirmLicenseExpiry } from '../../services/firmLicenseExpiry';

const LICENSE_ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'ornekfirma',
  display_name: 'Ornek Firma',
  module: 'retail',
  database_name: 'ornekfirma',
  connection_provider: 'rest_api',
  rest_base_url: null,
  db_host: null,
  db_port: null,
  db_user: null,
  db_pass: null,
  db_sslmode: null,
  is_active: true,
  license_expiry: '2027-01-05T00:00:00.000Z',
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('firmLicenseExpiry merkez okuma', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('rest_base_url boş olsa da license_expiry okur', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('tenant_registry');
      expect(url).toContain('code=eq.ornekfirma');
      expect(url).toMatch(/select=code(%2C|,)id(%2C|,)license_expiry/);
      return jsonResponse([
        { code: LICENSE_ROW.code, id: LICENSE_ROW.id, license_expiry: LICENSE_ROW.license_expiry },
      ]);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchTenantRegistryLicenseExpiry('ornekfirma')).resolves.toBe(
      LICENSE_ROW.license_expiry,
    );
    expect(fetchMock).toHaveBeenCalled();
  });

  it('bağlantı çözümlemesi rest_base_url yoksa hâlâ reddeder', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse([LICENSE_ROW])),
    );
    await expect(fetchTenantRegistryRow('ornekfirma')).rejects.toThrow(/rest_base_url/);
  });

  it('önbellek boşken merkez tarihini yükler', async () => {
    window.localStorage.setItem(
      'retailex_web_config',
      JSON.stringify({ merkez_tenant_code: 'ornekfirma' }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse([
          { code: LICENSE_ROW.code, id: LICENSE_ROW.id, license_expiry: LICENSE_ROW.license_expiry },
        ]),
      ),
    );

    await expect(loadAuthoritativeFirmLicenseExpiry()).resolves.toBe('2027-01-05');
    const cached = JSON.parse(window.localStorage.getItem('retailex_web_config') || '{}');
    expect(cached.license_expiry).toBe('2027-01-05');
  });
});
