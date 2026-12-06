import { describe, expect, it } from 'vitest';
import { normalizeSmsProvider, sendSms } from '../../services/messaging/clinicMessaging';
import { HttpSmsService } from '../../services/messaging/httpSms';

describe('SMS provider (httpSMS)', () => {
  it('normalizeSmsProvider varsayılan ATAK', () => {
    expect(normalizeSmsProvider(undefined)).toBe('ATAK');
    expect(normalizeSmsProvider('httpsms')).toBe('HTTPSMS');
    expect(normalizeSmsProvider('NONE')).toBe('NONE');
    expect(normalizeSmsProvider('weird')).toBe('ATAK');
  });

  it('sendSms NONE hata döner', async () => {
    const r = await sendSms({ sms_provider: 'NONE' }, '+905551234567', 'x');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/kapalı/i);
  });

  it('HttpSmsService API key ve from doğrular', async () => {
    const emptyKey = await new HttpSmsService({ apiKey: '', from: '+905551234567' }).sendSms(
      '+905559999999',
      'hi',
    );
    expect(emptyKey.success).toBe(false);
    expect(emptyKey.error).toMatch(/API anahtarı/i);

    const badFrom = await new HttpSmsService({ apiKey: 'k', from: 'x' }).sendSms('+905559999999', 'hi');
    expect(badFrom.success).toBe(false);
    expect(badFrom.error).toMatch(/from/i);
  });
});
