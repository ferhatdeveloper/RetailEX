/** SMS sağlayıcı — WhatsApp `WhatsAppProviderKind` ile aynı desen. */
export type SmsProviderKind = 'ATAK' | 'HTTPSMS' | 'NONE';

export function normalizeSmsProvider(raw: string | null | undefined): SmsProviderKind {
  const k = (raw || 'ATAK').toString().toUpperCase();
  if (k === 'HTTPSMS' || k === 'NONE' || k === 'ATAK') return k;
  return 'ATAK';
}
