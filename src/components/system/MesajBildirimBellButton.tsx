/**
 * Zil bildirim alanı — yaklaşan doğum günü, özel gün ve planlı kuyruk.
 * Tıklanınca PercentBodyModal açılır; WhatsApp doğrudan gönderilir.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Cake, CalendarDays, ListOrdered, PartyPopper, X } from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '../../contexts/LanguageContext';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../shared/PercentBodyModal';
import {
  customerNotificationService,
  daysUntilBirthday,
  replaceMessagePlaceholders,
  type NotifyCustomerRow,
} from '../../services/messaging/customerNotificationService';
import { messagingService } from '../../services/messaging/messagingService';
import { specialDayService, specialDayOccurrenceDate, type SpecialDayRow } from '../../services/messaging/specialDayService';
import {
  messageTemplateService,
  resolveTemplateBody,
} from '../../services/messaging/messageTemplateService';
import {
  getFreeTextPresetTemplate,
  normalizeWhatsAppMessageLang,
} from '../../services/messaging/whatsappMessageLang';
import type { MessagingSettings, NotificationQueueRow } from '../../services/messaging/messagingTypes';

const DEFAULT_LOOKAHEAD_DAYS = 7;

function safeList<T>(p: Promise<unknown>): Promise<T[]> {
  return p.then((v) => (Array.isArray(v) ? (v as T[]) : [])).catch(() => []);
}

function customerLang(c: NotifyCustomerRow) {
  return normalizeWhatsAppMessageLang(c.lang);
}

async function sendWhatsAppNow(params: {
  customer: NotifyCustomerRow;
  messageText: string;
  eventType: string;
}): Promise<void> {
  const settings = await messagingService.getSettings();
  const provider = (settings?.whatsapp_provider || 'NONE').toString().toUpperCase();
  if (provider === 'NONE') {
    throw new Error('provider-off');
  }
  const id = await messagingService.enqueueNotification({
    event_type: params.eventType,
    channel: 'whatsapp',
    recipient_phone: params.customer.phone,
    recipient_name: params.customer.name,
    message_text: params.messageText,
    reference_type: 'customer',
    reference_id: params.customer.id,
  });
  if (!id) throw new Error('enqueue-failed');
  const proc = await messagingService.processPendingQueue(5);
  if (proc.errors.length > 0 && proc.processed === 0) {
    throw new Error(proc.errors[0] || 'send-failed');
  }
}

export interface MesajBildirimBellButtonProps {
  /** Klinik başlığı gibi açık zemin */
  tone?: 'light' | 'dark';
  compact?: boolean;
}

export function MesajBildirimBellButton({ tone = 'light', compact = false }: MesajBildirimBellButtonProps) {
  const { tm } = useLanguage();
  const [open, setOpen] = useState(false);
  const [customers, setCustomers] = useState<NotifyCustomerRow[]>([]);
  const [specialDays, setSpecialDays] = useState<SpecialDayRow[]>([]);
  const [settings, setSettings] = useState<MessagingSettings | null>(null);
  const [queueRows, setQueueRows] = useState<NotificationQueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [sentKeys, setSentKeys] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, s, q] = await Promise.all([
        safeList<NotifyCustomerRow>(customerNotificationService.listActiveCustomers()),
        safeList<SpecialDayRow>(specialDayService.list(true)),
        safeList<NotificationQueueRow>(messagingService.listQueue(200)),
      ]);
      setCustomers(c);
      setSpecialDays(s);
      setQueueRows(q);
      try {
        setSettings(await messagingService.getSettings());
      } catch {
        setSettings(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [load]);

  const lookahead = useMemo(() => {
    const n = Number(settings?.birthday_upcoming_days ?? DEFAULT_LOOKAHEAD_DAYS);
    return Number.isFinite(n) && n > 0 ? Math.min(60, Math.max(1, Math.round(n))) : DEFAULT_LOOKAHEAD_DAYS;
  }, [settings]);

  const todayBirthdays = useMemo(() => {
    return customers
      .filter((c) => daysUntilBirthday(c.birth_date) === 0)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [customers]);

  const upcomingBirthdays = useMemo(() => {
    return customers
      .map((c) => ({ c, days: daysUntilBirthday(c.birth_date) }))
      .filter((x): x is { c: NotifyCustomerRow; days: number } => x.days != null && x.days >= 1 && x.days <= lookahead)
      .sort((a, b) => a.days - b.days || a.c.name.localeCompare(b.c.name, 'tr'));
  }, [customers, lookahead]);

  const activeSpecialDays = useMemo(() => {
    const year = new Date().getFullYear();
    return specialDays
      .filter((d) => d.is_active !== false && Number(d.month) && Number(d.day))
      .map((d) => ({ day: d, date: specialDayOccurrenceDate(d, year) }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [specialDays]);

  const scheduledQueue = useMemo(() => {
    const now = Date.now();
    return queueRows.filter((r) => {
      if (r.status !== 'pending') return false;
      if (!r.scheduled_at) return false;
      const t = new Date(r.scheduled_at).getTime();
      return Number.isFinite(t) && t > now;
    });
  }, [queueRows]);

  const badgeCount = todayBirthdays.length + upcomingBirthdays.length + activeSpecialDays.length + scheduledQueue.length;

  const markSent = (key: string) => {
    setSentKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const sendBirthday = async (customer: NotifyCustomerRow) => {
    const key = `bday:${customer.id}`;
    if (!customer.phone) {
      toast.error(tm('msgNotifyNoPhone'));
      return;
    }
    setSendingKey(key);
    try {
      const lang = customerLang(customer);
      const gift = String(settings?.birthday_gift_text ?? '').trim();
      let template = getFreeTextPresetTemplate('aqua_birthday', lang);
      if (settings?.birthday_template_id) {
        const row = await messageTemplateService.getById(settings.birthday_template_id);
        const body = resolveTemplateBody(row, lang);
        if (body.trim()) template = body;
      }
      const messageText = replaceMessagePlaceholders(template, customer, { gift, service: gift });
      await sendWhatsAppNow({ customer, messageText, eventType: 'birthday_today' });
      markSent(key);
      toast.success(tm('msgNotifySentOk'));
    } catch (err) {
      const msg = err instanceof Error && err.message === 'provider-off'
        ? tm('msgNotifyProviderOff')
        : tm('msgNotifySendFailed');
      toast.error(msg);
    } finally {
      setSendingKey(null);
    }
  };

  const sendSpecialDay = async (day: SpecialDayRow) => {
    const key = `special:${day.id}`;
    setSendingKey(key);
    try {
      const gender = (day.gender_filter ?? '').trim().toLowerCase();
      const recipients =
        gender === 'female' || gender === 'male' || gender === 'other'
          ? await customerNotificationService.resolveRecipients({ mode: 'group_include', groupFilter: { gender } })
          : await customerNotificationService.resolveRecipients({ mode: 'bulk_all' });
      if (recipients.length === 0) {
        toast.error(tm('msgNotifyNoRecipients'));
        return;
      }
      const tpl = day.template_id ? await messageTemplateService.getById(day.template_id) : null;
      let queued = 0;
      let sent = 0;
      const errors: string[] = [];
      for (const customer of recipients) {
        const lang = customerLang(customer);
        const body = tpl
          ? resolveTemplateBody(tpl, lang)
          : getFreeTextPresetTemplate('customer_greeting', lang);
        const messageText = replaceMessagePlaceholders(
          body || getFreeTextPresetTemplate('customer_greeting', lang),
          customer,
          { special_day_name: day.name },
        );
        try {
          await sendWhatsAppNow({ customer, messageText, eventType: 'special_day' });
          queued += 1;
          sent += 1;
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
      if (sent === 0) {
        throw new Error(errors[0] || 'send-failed');
      }
      markSent(key);
      toast.success(
        tm('msgNotifySentSummary')
          .replace('{queued}', String(queued))
          .replace('{sent}', String(sent)),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tm('msgNotifySendFailed'));
    } finally {
      setSendingKey(null);
    }
  };

  const sendQueued = async (row: NotificationQueueRow) => {
    const key = `queue:${row.id}`;
    const phone = String(row.recipient_phone ?? '').trim();
    if (!phone) {
      toast.error(tm('msgNotifyNoPhone'));
      return;
    }
    setSendingKey(key);
    try {
      const text = String(row.message_text ?? '').trim();
      if (!text) throw new Error('empty');
      const id = await messagingService.enqueueNotification({
        event_type: String(row.event_type || 'manual'),
        channel: 'whatsapp',
        recipient_phone: phone,
        recipient_name: row.recipient_name ?? undefined,
        message_text: text,
        reference_type: row.reference_type ?? undefined,
        reference_id: row.reference_id ?? undefined,
        payload_json: row.payload_json ?? null,
      });
      if (!id) throw new Error('enqueue-failed');
      const proc = await messagingService.processPendingQueue(5);
      if (proc.processed === 0) throw new Error(proc.errors[0] || 'send-failed');
      markSent(key);
      toast.success(tm('msgNotifySentOk'));
      void load();
    } catch {
      toast.error(tm('msgNotifySendFailed'));
    } finally {
      setSendingKey(null);
    }
  };

  const light = tone === 'light';
  const size = compact ? 32 : 36;
  const hasItems = badgeCount > 0;
  const bellLabel = hasItems
    ? tm('msgNotifyBellAria').replace('{n}', String(badgeCount))
    : tm('msgNotifyBannerTitle');
  const badgeText = badgeCount > 99 ? '99+' : String(badgeCount);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        title={bellLabel}
        aria-label={bellLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative flex items-center justify-center overflow-visible"
        style={
          light
            ? { width: size, height: size, borderRadius: 6, background: hasItems ? '#fff7ed' : '#f9fafb', border: hasItems ? '1px solid #fdba74' : '1px solid #e5e7eb', color: hasItems ? '#c2410c' : '#6b7280', cursor: 'pointer' }
            : { width: size, height: size, borderRadius: 12, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', cursor: 'pointer' }
        }
      >
        <Bell size={compact ? 14 : 16} className={hasItems ? 'rex-bell-nudge' : undefined} />
        {hasItems ? (
          <span
            data-testid="msg-notify-bell-count"
            className="rex-badge-pulse"
            style={{
              position: 'absolute',
              top: -6,
              right: -6,
              minWidth: 18,
              height: 18,
              padding: '0 4px',
              background: '#ef4444',
              color: '#fff',
              borderRadius: 99,
              border: light ? '2px solid #fff' : '2px solid #1d4ed8',
              fontSize: 10,
              fontWeight: 800,
              lineHeight: '14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxSizing: 'border-box',
            }}
          >
            {badgeText}
          </span>
        ) : null}
      </button>

      {open ? (
        <PercentBodyModal onClose={() => setOpen(false)} size="list" ariaLabel={tm('msgNotifyBannerTitle')}>
          <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-4 text-white shrink-0 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-black uppercase tracking-wide">{tm('msgNotifyBannerTitle')}</h2>
              <p className="text-xs text-blue-100 mt-1">{tm('msgNotifyBellHint')}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0"
              aria-label={tm('close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <PercentBodyModalScrollBody className="p-4 space-y-4">
            {loading ? (
              <p className="text-sm text-slate-500">{tm('msgNotifyLoading')}</p>
            ) : (
              <>
                <section>
                  <div className="flex items-center gap-2 mb-2">
                    <Cake className="w-4 h-4 text-pink-600" />
                    <h3 className="text-xs font-black uppercase tracking-wide text-slate-600">{tm('msgNotifyBannerBirthdayToday')}</h3>
                  </div>
                  {todayBirthdays.length === 0 ? (
                    <p className="text-sm text-slate-500">{tm('msgNotifyBannerBirthdayTodayEmpty')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {todayBirthdays.map((c) => {
                        const key = `bday:${c.id}`;
                        return (
                          <li key={c.id} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-slate-800 truncate">{c.name}</p>
                              <p className="text-xs text-slate-500">{c.phone || tm('msgNotifyNoPhone')}</p>
                            </div>
                            <button
                              type="button"
                              disabled={sendingKey === key || sentKeys.has(key) || !c.phone}
                              onClick={() => void sendBirthday(c)}
                              className="shrink-0 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-1.5"
                            >
                              {sentKeys.has(key) ? tm('msgNotifySentOk') : tm('beautyWaSend')}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section>
                  <div className="flex items-center gap-2 mb-2">
                    <PartyPopper className="w-4 h-4 text-amber-600" />
                    <h3 className="text-xs font-black uppercase tracking-wide text-slate-600">{tm('msgNotifyBannerBirthdayUpcoming')}</h3>
                  </div>
                  {upcomingBirthdays.length === 0 ? (
                    <p className="text-sm text-slate-500">{tm('msgNotifyBannerBirthdayUpcomingEmpty')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {upcomingBirthdays.map(({ c, days }) => {
                        const key = `bday:${c.id}`;
                        return (
                          <li key={c.id} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-slate-800 truncate">{c.name}</p>
                              <p className="text-xs text-slate-500">
                                {tm('msgNotifyDaysLeft').replace('{n}', String(days))}
                                {c.phone ? ` · ${c.phone}` : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={sendingKey === key || sentKeys.has(key) || !c.phone}
                              onClick={() => void sendBirthday(c)}
                              className="shrink-0 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-1.5"
                            >
                              {sentKeys.has(key) ? tm('msgNotifySentOk') : tm('beautyWaSend')}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section>
                  <div className="flex items-center gap-2 mb-2">
                    <CalendarDays className="w-4 h-4 text-violet-600" />
                    <h3 className="text-xs font-black uppercase tracking-wide text-slate-600">{tm('msgNotifyBannerSpecialDays')}</h3>
                  </div>
                  {activeSpecialDays.length === 0 ? (
                    <p className="text-sm text-slate-500">{tm('msgNotifySpecialDaysEmpty')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {activeSpecialDays.map(({ day, date }) => {
                        const key = `special:${day.id}`;
                        return (
                          <li key={day.id} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-slate-800 truncate">{day.name}</p>
                              <p className="text-xs text-slate-500">{date}</p>
                            </div>
                            <button
                              type="button"
                              disabled={sendingKey === key || sentKeys.has(key)}
                              onClick={() => void sendSpecialDay(day)}
                              className="shrink-0 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-1.5"
                            >
                              {sentKeys.has(key) ? tm('msgNotifySentOk') : tm('beautyWaSend')}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section>
                  <div className="flex items-center gap-2 mb-2">
                    <ListOrdered className="w-4 h-4 text-blue-700" />
                    <h3 className="text-xs font-black uppercase tracking-wide text-slate-600">{tm('msgNotifyBannerScheduledQueue')}</h3>
                  </div>
                  {scheduledQueue.length === 0 ? (
                    <p className="text-sm text-slate-500">{tm('msgNotifyQueueEmpty')}</p>
                  ) : (
                    <ul className="space-y-2">
                      {scheduledQueue.map((row) => {
                        const key = `queue:${row.id}`;
                        return (
                          <li key={row.id} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-slate-800 truncate">{row.recipient_name || row.recipient_phone || '—'}</p>
                              <p className="text-xs text-slate-500 truncate">{row.message_text || row.scheduled_at}</p>
                            </div>
                            <button
                              type="button"
                              disabled={sendingKey === key || sentKeys.has(key)}
                              onClick={() => void sendQueued(row)}
                              className="shrink-0 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-1.5"
                            >
                              {sentKeys.has(key) ? tm('msgNotifySentOk') : tm('beautyWaSend')}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}
          </PercentBodyModalScrollBody>

          <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex justify-end shrink-0">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700"
            >
              {tm('close')}
            </button>
          </div>
        </PercentBodyModal>
      ) : null}
    </>
  );
}

export default MesajBildirimBellButton;
