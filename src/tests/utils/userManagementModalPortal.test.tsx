import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { MODAL_OVERLAY_Z } from '../../components/shared/FullscreenBodyPortal';
import { UserManagementModule } from '../../components/system/UserManagementModule';

vi.mock('../../contexts/LanguageContext', () => ({
  useLanguage: () => ({
    tm: (key: string) => key,
    language: 'tr',
  }),
}));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'session-user' } }),
}));

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ darkMode: false, setDarkMode: () => {}, toggleDarkMode: () => {} }),
}));

vi.mock('../../services/api', () => ({
  userAPI: {
    getAll: vi.fn(async () => [
      {
        id: 'u1',
        username: 'rania',
        full_name: 'rania',
        email: 'ahmet@example.com',
        phone: '+964 750 123 4567',
        role_id: 'r1',
        role_name: 'reception',
        is_active: true,
      },
    ]),
    update: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
  },
  roleAPI: {
    getAll: vi.fn(async () => [{ id: 'r1', name: 'reception' }]),
  },
}));

vi.mock('../../services/api/organization', () => ({
  organizationAPI: {
    getFirmsWithPeriodsAndStores: vi.fn(async () => ({
      firms: [{ firm_nr: '001', name: 'RANIA NAILS & SPA' }],
      periodsByFirmNr: { '001': [{ nr: '01' }] },
      storesByFirmNr: { '001': [{ id: 's1', code: 'S1', name: 'RANIA NAILS & SPA' }] },
    })),
  },
}));

vi.mock('../../services/loggingService', () => ({
  logger: { crudError: vi.fn() },
}));

vi.mock('../../components/shared/DevExDataGrid', () => ({
  DevExDataGrid: () => (
    <div>
      <div>kullanıcı listesi</div>
      <div data-testid="grid-pager">صفحة 1 من 4</div>
    </div>
  ),
}));

describe('kullanıcı yönetimi modal portalı', () => {
  beforeEach(() => {
    document.body.style.overflow = '';
  });

  it('kaynak PercentBodyModal kullanır; eski sayfa içi overlay yoktur', () => {
    const src = readFileSync('src/components/system/UserManagementModule.tsx', 'utf8');
    expect(src).toContain('PercentBodyModal');
    expect(src).toContain('PercentBodyModalScrollBody');
    expect(src).toContain('can_login_web');
    expect(src).toContain('can_login_desktop');
    expect(src).toContain('can_login_mobile');
    expect(src).not.toContain('fixed inset-0');
    expect(src).not.toContain('z-[9999]');
  });

  it('yeni kullanıcı diyaloğu document.body üzerinde MODAL_OVERLAY_Z ile durur', async () => {
    const { container } = render(
      <div>
        <div data-testid="layout-header" style={{ position: 'relative', zIndex: 100 }}>
          RetailEX header
        </div>
        <UserManagementModule />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('newUser')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('newUser'));

    const dialog = await screen.findByRole('dialog', { name: 'createUser' });
    expect(dialog.parentElement).toBe(document.body);
    expect(Number((dialog as HTMLElement).style.zIndex)).toBe(MODAL_OVERLAY_Z);
    expect(MODAL_OVERLAY_Z).toBeGreaterThan(100);
    expect(container.contains(dialog)).toBe(false);
    expect(screen.getByTestId('grid-pager')).toBeInTheDocument();
    expect(dialog.contains(screen.getByTestId('grid-pager'))).toBe(false);
    expect(screen.getByTitle('close')).toBeInTheDocument();
  });
});
