import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { APP_SEMVER, APP_VERSION } from '../../core/version';

describe('app version single source', () => {
  it('yayınlanan sürüm package.json ile aynı kalır', () => {
    expect(APP_SEMVER).toBe(pkg.version);
    expect(APP_VERSION.full).toBe(pkg.version);
    expect(APP_VERSION.display).toBe(`v${pkg.version}`);
  });

  it('işlem sayacı yayınlanan sürümü değiştirmez', () => {
    const before = APP_VERSION.full;
    APP_VERSION.increment();
    expect(APP_VERSION.full).toBe(before);
    expect(APP_VERSION.build).toBe(Number(String(pkg.version).split('.')[2]));
  });
});
