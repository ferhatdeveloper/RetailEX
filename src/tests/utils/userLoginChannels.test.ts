import { describe, expect, it } from 'vitest';
import {
  assertUserMayLoginOnChannel,
  isLoginChannelDenied,
  loginChannelDeniedMessage,
  normalizeLoginChannelFlag,
  userMayLoginOnChannel,
} from '../../utils/userLoginChannels';

describe('kullanıcı giriş kanalları', () => {
  it('kolon yoksa veya boşsa izin verir', () => {
    expect(normalizeLoginChannelFlag(undefined)).toBe(true);
    expect(normalizeLoginChannelFlag(null)).toBe(true);
    expect(userMayLoginOnChannel({}, 'web')).toBe(true);
    expect(userMayLoginOnChannel(null, 'desktop')).toBe(true);
  });

  it('false / f / 0 kanalı kapatır', () => {
    expect(normalizeLoginChannelFlag(false)).toBe(false);
    expect(normalizeLoginChannelFlag('f')).toBe(false);
    expect(normalizeLoginChannelFlag(0)).toBe(false);
    expect(userMayLoginOnChannel({ can_login_web: false }, 'web')).toBe(false);
    expect(userMayLoginOnChannel({ can_login_desktop: false }, 'desktop')).toBe(false);
    expect(userMayLoginOnChannel({ can_login_mobile: false }, 'mobile')).toBe(false);
  });

  it('bir kanal kapalıyken diğerleri açık kalır', () => {
    const flags = { can_login_web: true, can_login_desktop: false, can_login_mobile: true };
    expect(userMayLoginOnChannel(flags, 'web')).toBe(true);
    expect(userMayLoginOnChannel(flags, 'desktop')).toBe(false);
    expect(userMayLoginOnChannel(flags, 'mobile')).toBe(true);
  });

  it('kapalı kanalda LoginChannelDeniedError fırlatır', () => {
    try {
      assertUserMayLoginOnChannel({ can_login_web: false }, 'web');
      throw new Error('beklenen hata yok');
    } catch (err) {
      expect(isLoginChannelDenied(err)).toBe(true);
      expect((err as Error).message).toBe(loginChannelDeniedMessage('web'));
    }
  });
});
