import { describe, expect, it } from 'vitest';
import {
  beautyCategoryChipLabel,
  beautyCategoryRowLabel,
  beautyMainCategoryKeysFromServices,
  beautyReportCategoryLabel,
  beautyServiceCategoryPathLabel,
  buildBeautyCategoryLabelMap,
  createBeautyCategoryRecord,
  resolveBeautyCategoryLabel,
} from '../../components/beauty/beautyServiceCategoryUtils';

describe('beauty category label', () => {
  it('returns the arabic name that was typed, not a generated code', () => {
    const arabic = 'حلاقة';
    const saved = createBeautyCategoryRecord(arabic);
    expect(saved.name).toBe(arabic);
    expect(saved.label).toBe(arabic);
    expect(saved.label).not.toMatch(/^cat_/i);
    expect(resolveBeautyCategoryLabel(saved.code, [saved])).toBe(arabic);
    expect(beautyServiceCategoryPathLabel({ category: saved.code }, [saved])).toBe(arabic);
  });

  it('keeps arabic letters and combining marks on the label', () => {
    const arabic = 'ح\u064Eل\u0627\u0642\u064E\u0629';
    const saved = createBeautyCategoryRecord(arabic);
    expect(saved.name).toBe(arabic);
    expect(saved.label).toBe(arabic);
    expect(saved.label.includes('\u064E')).toBe(true);
    expect(resolveBeautyCategoryLabel(saved.code, [saved])).toBe(arabic);
  });

  it('returns a turkish name unchanged', () => {
    const turkish = 'Saç Bakımı';
    const saved = createBeautyCategoryRecord(turkish);
    expect(saved.name).toBe(turkish);
    expect(saved.label).toBe(turkish);
    expect(resolveBeautyCategoryLabel(saved.code, [saved])).toBe(turkish);
    expect(createBeautyCategoryRecord('İğdır Kaşı').label).toBe('İğdır Kaşı');
  });

  it('returns an english name unchanged', () => {
    const english = 'Nail';
    const saved = createBeautyCategoryRecord(english);
    expect(saved.name).toBe(english);
    expect(saved.label).toBe(english);
    expect(resolveBeautyCategoryLabel(saved.code, [saved])).toBe(english);
    expect(beautyServiceCategoryPathLabel({ category: saved.code }, [saved])).toBe(english);
  });

  it('shows the stored name when the service key is a generated code', () => {
    const arabic = 'أظافر';
    const row = { code: 'CAT_MVXM7YX1', name: arabic };
    expect(resolveBeautyCategoryLabel('CAT_MVXM7YX1', [row])).toBe(arabic);
    expect(resolveBeautyCategoryLabel('cat_mvxm7yx1', [{ code: 'cat_mvxm7yx1', name: arabic }])).toBe(arabic);
    expect(beautyServiceCategoryPathLabel(
      { category: 'cat_mvxm7yx1' },
      [{ code: 'cat_mvxm7yx1', name: arabic }],
    )).toBe(arabic);
  });

  it('keeps the code when the row has no name', () => {
    const row = { code: 'CAT_MVXM7YX1', name: '' };
    expect(beautyCategoryRowLabel(row)).toBe('CAT_MVXM7YX1');
    expect(beautyCategoryRowLabel({ code: 'CAT_MVXM7YX1', name: '   ' })).toBe('CAT_MVXM7YX1');
    expect(resolveBeautyCategoryLabel('CAT_MVXM7YX1', [row])).toBe('CAT_MVXM7YX1');
    expect(resolveBeautyCategoryLabel('cat_mvxm7yx1', [{ code: 'cat_mvxm7yx1', name: null }])).toBe('cat_mvxm7yx1');
    expect(beautyServiceCategoryPathLabel({ category: 'CAT_MVXM7YX1' }, [row])).toBe('CAT_MVXM7YX1');
  });

  it('keeps built-in labels when no master name is stored', () => {
    expect(resolveBeautyCategoryLabel('beauty', [], { beauty: 'Güzellik' })).toBe('Güzellik');
    expect(resolveBeautyCategoryLabel('nails', [], { nails: 'Tırnak' })).toBe('Tırnak');
  });

  it('shows the arabic category name on the service report instead of the generated code', () => {
    const arabic = 'قسم الاظافر';
    const masters = [{ code: 'cat_mxu2o8vr', name: arabic }];
    expect(beautyReportCategoryLabel('cat_mxu2o8vr', masters)).toBe(arabic);
    expect(beautyReportCategoryLabel('cat_mxu2o8vr', masters)).not.toMatch(/^cat_/i);
    expect(beautyReportCategoryLabel('uncategorized', masters)).toBe('—');
    expect(beautyReportCategoryLabel('', masters)).toBe('—');
  });

  it('resolves rania slug cat_my8ept49 to the stored Arabic name, never CAT_*', () => {
    const arabic = 'ريتاج';
    const catalog = [{ code: 'cat_my8ept49', name: arabic, id: 'cat-row-1' }];
    const keys = ['cat_my8ept49', 'CAT_MY8EPT49', 'Cat_My8ept49'];
    for (const key of keys) {
      const chip = beautyCategoryChipLabel(key, catalog);
      const resolved = resolveBeautyCategoryLabel(key, catalog);
      expect(chip).toBe(arabic);
      expect(resolved).toBe(arabic);
      expect(chip).not.toMatch(/^CAT_/i);
      expect(resolved).not.toMatch(/^cat_/i);
    }
    expect(beautyServiceCategoryPathLabel(
      { category: 'cat_my8ept49', parent_category: 'cat_my8ept49' },
      catalog,
    )).toBe(`${arabic} › ${arabic}`);
    const map = buildBeautyCategoryLabelMap(catalog);
    expect(map.cat_my8ept49).toBe(arabic);
    expect(beautyCategoryChipLabel('CAT_MY8EPT49', catalog)).toBe(arabic);
  });

  it('reads uppercase catalog columns and does not return the code while a name exists', () => {
    const arabic = 'قسم الاظافر';
    const row = { CODE: 'cat_mxu2o8vr', NAME: arabic, ID: 'uuid-nails' } as unknown as { code: string; name: string };
    expect(beautyCategoryChipLabel('CAT_MXU2O8VR', [row])).toBe(arabic);
    expect(resolveBeautyCategoryLabel('cat_mxu2o8vr', [row])).toBe(arabic);
    expect(beautyCategoryChipLabel('CAT_MXU2O8VR', [row])).not.toMatch(/^CAT_/i);
  });

  it('lists a child master key as main when the service has no parent_category', () => {
    const keys = beautyMainCategoryKeysFromServices([
      { category: 'laser', parent_category: undefined, is_active: true },
      { category: 'cat_child', parent_category: '', is_active: true },
      { category: 'leaf', parent_category: 'laser', is_active: true },
      { category: 'hidden', parent_category: undefined, is_active: false },
    ]);
    expect(keys).toContain('laser');
    expect(keys).toContain('cat_child');
    expect(keys).not.toContain('leaf');
    expect(keys).not.toContain('hidden');
  });
});
