import { beforeEach, describe, expect, it } from 'vitest';
import { applyFirmShellModules, applyShellModulesAsDefault } from '../../utils/firmShellModules';
import {
  getShellModuleDisplayOrder,
  isMainModuleVisible,
} from '../../utils/mainModuleVisibility';

function setTenant(partial: Record<string, unknown>) {
  localStorage.setItem('retailex_web_config', JSON.stringify(partial));
}

describe('kiracı kabuk görünürlüğü', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('restoran kiracısında restoran ve POS görünür, güzellik kapalı kalır', () => {
    setTenant({ tenant_module: 'restaurant', system_type: 'restaurant' });
    localStorage.setItem(
      'retailex_enabled_modules',
      JSON.stringify(['pos', 'restaurant', 'management']),
    );

    expect(isMainModuleVisible('restaurant')).toBe(true);
    expect(isMainModuleVisible('pos')).toBe(true);
    expect(isMainModuleVisible('management')).toBe(true);
    expect(isMainModuleVisible('beauty')).toBe(false);
    expect(getShellModuleDisplayOrder()).toEqual(
      expect.arrayContaining(['restaurant', 'pos', 'management']),
    );
    expect(getShellModuleDisplayOrder()).not.toContain('beauty');
  });

  it('restoran kiracısında eski güzellik önbelleği restoran kabuğunu gizlemez', () => {
    setTenant({
      tenant_module: 'restaurant',
      system_type: 'restaurant',
      enabled_modules: ['beauty', 'management'],
    });
    localStorage.setItem('retailex_enabled_modules', JSON.stringify(['beauty', 'management']));

    expect(isMainModuleVisible('restaurant')).toBe(true);
    expect(isMainModuleVisible('pos')).toBe(true);
    expect(isMainModuleVisible('beauty')).toBe(false);
  });

  it('klinik kiracısında güzellik görünür, restoran kapalı kalır', () => {
    setTenant({ tenant_module: 'clinic', system_type: 'beauty' });
    applyShellModulesAsDefault(['beauty', 'management']);

    expect(isMainModuleVisible('beauty')).toBe(true);
    expect(isMainModuleVisible('restaurant')).toBe(false);
    expect(isMainModuleVisible('pos')).toBe(false);
  });

  it('firma enabled_modules boş restoran kiracısında tenant kabuğunu yazar', () => {
    setTenant({ tenant_module: 'restaurant', system_type: 'restaurant' });
    localStorage.setItem('retailex_enabled_modules', JSON.stringify(['beauty', 'management']));

    const mods = applyFirmShellModules({ enabled_modules: null, firm_nr: '001' });
    expect(mods).toEqual(expect.arrayContaining(['pos', 'restaurant', 'management']));
    expect(mods).not.toContain('beauty');
  });
});
