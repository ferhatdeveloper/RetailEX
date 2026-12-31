/** Kullanıcı giriş kanalı: tarayıcı, masaüstü (Tauri) veya mobil uygulama. */

export type UserLoginChannel = 'web' | 'desktop' | 'mobile';

export type UserLoginChannelFlags = {
  can_login_web?: unknown;
  can_login_desktop?: unknown;
  can_login_mobile?: unknown;
};

/** PG / bridge boolean; kolon yok veya boşsa izinli (eski kiracı kilitlenmesin). */
export function normalizeLoginChannelFlag(value: unknown): boolean {
  if (value === false || value === 0 || value === '0') return false;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'false' || v === 'f' || v === 'n' || v === 'no' || v === 'off') return false;
  }
  return value == null ? true : Boolean(value);
}

export function userMayLoginOnChannel(
  flags: UserLoginChannelFlags | null | undefined,
  channel: UserLoginChannel,
): boolean {
  if (!flags) return true;
  if (channel === 'web') return normalizeLoginChannelFlag(flags.can_login_web);
  if (channel === 'desktop') return normalizeLoginChannelFlag(flags.can_login_desktop);
  return normalizeLoginChannelFlag(flags.can_login_mobile);
}

export function loginChannelDeniedMessage(channel: UserLoginChannel): string {
  if (channel === 'web') return 'Bu kullanıcı web üzerinden giriş yapamaz.';
  if (channel === 'desktop') return 'Bu kullanıcı masaüstü uygulamasından giriş yapamaz.';
  return 'Bu kullanıcı mobil uygulamadan giriş yapamaz.';
}

export class LoginChannelDeniedError extends Error {
  readonly channel: UserLoginChannel;

  constructor(channel: UserLoginChannel) {
    super(loginChannelDeniedMessage(channel));
    this.name = 'LoginChannelDeniedError';
    this.channel = channel;
  }
}

export function isLoginChannelDenied(err: unknown): err is LoginChannelDeniedError {
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'LoginChannelDeniedError';
}

export function assertUserMayLoginOnChannel(
  flags: UserLoginChannelFlags | null | undefined,
  channel: UserLoginChannel,
): void {
  if (!userMayLoginOnChannel(flags, channel)) {
    throw new LoginChannelDeniedError(channel);
  }
}
