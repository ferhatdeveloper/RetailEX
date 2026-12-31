/** Mobil giriş kanalı — kolon yoksa izinli (eski kiracı kilitlenmesin). */

export type UserLoginChannelFlags = {
  can_login_web?: unknown;
  can_login_desktop?: unknown;
  can_login_mobile?: unknown;
};

export function normalizeLoginChannelFlag(value: unknown): boolean {
  if (value === false || value === 0 || value === '0') return false;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'false' || v === 'f' || v === 'n' || v === 'no' || v === 'off') return false;
  }
  return value == null ? true : Boolean(value);
}

export function userMayLoginOnMobile(flags: UserLoginChannelFlags | null | undefined): boolean {
  if (!flags) return true;
  return normalizeLoginChannelFlag(flags.can_login_mobile);
}

export class LoginChannelDeniedError extends Error {
  constructor() {
    super('Bu kullanıcı mobil uygulamadan giriş yapamaz.');
    this.name = 'LoginChannelDeniedError';
  }
}

export function isLoginChannelDenied(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'LoginChannelDeniedError';
}

export function assertUserMayLoginOnMobile(flags: UserLoginChannelFlags | null | undefined): void {
  if (!userMayLoginOnMobile(flags)) {
    throw new LoginChannelDeniedError();
  }
}
