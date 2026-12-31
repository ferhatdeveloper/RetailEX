import { describe, expect, it } from 'vitest';
import { getStaticMenuSections } from '../../config/staticMenuConfig';
import { translations } from '../../locales/translations';
import { buildRbacModuleGroups } from '../../locales/rbacCatalog';

const LABELS = {
  tr: 'Ödenmiş fiş onarımı',
  en: 'Paid receipt repair',
  ar: 'إصلاح الإيصال المدفوع',
  ku: 'پارەدراو پسوڵە چاککردنەوە',
} as const;

describe('ödenmiş fiş onarımı menüsü', () => {
  it('sistem yönetimi altında dört dilde görünür', () => {
    for (const lang of ['tr', 'en', 'ar', 'ku'] as const) {
      const sections = getStaticMenuSections(translations[lang]) as Array<{
        id?: string;
        items: Array<{ screen?: string; label?: string }>;
      }>;
      const system = sections.find((section) => section.id === 'system-management');
      const item = system?.items.find((entry) => entry.screen === 'beauty-paid-visit-repair');
      expect(item?.label, lang).toBe(LABELS[lang]);
    }
  });

  it('yetki grubu yönetim kapısındadır', () => {
    const groups = buildRbacModuleGroups((key) => key);
    const admin = groups.find((group) => group.id === 'backoffice');
    expect(admin?.modules.some((mod) => mod.id === 'beauty-paid-visit-repair')).toBe(true);
  });
});
