/**
 * Merkez lisans bitişine 15 gün kala üst geri sayım bandı.
 * Dil değişince metin LanguageContext üzerinden yenilenir. Girişi kilitlemez.
 */
import React, { useEffect, useState } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';
import { loadAuthoritativeFirmLicenseExpiry } from '../../services/firmLicenseExpiry';
import {
  resolveFirmLicenseCountdown,
  type FirmLicenseCountdownState,
} from '../../utils/firmLicenseCountdown';

const REFRESH_MS = 60_000;

function fillDays(template: string, days: number): string {
  return String(template || '').replace(/\{n\}/g, String(days));
}

export function FirmLicenseCountdownBanner() {
  const { tm, language } = useLanguage();
  const [state, setState] = useState<FirmLicenseCountdownState>({
    kind: 'hidden',
    remainingDays: null,
    expiryDateKey: null,
  });

  useEffect(() => {
    let cancelled = false;

    const apply = (expiry: string | null) => {
      if (cancelled) return;
      setState(resolveFirmLicenseCountdown(expiry));
    };

    const load = async () => {
      try {
        const expiry = await loadAuthoritativeFirmLicenseExpiry();
        apply(expiry);
      } catch {
        apply(null);
      }
    };

    void load();
    const id = window.setInterval(() => {
      void load();
    }, REFRESH_MS);
    const onFocus = () => {
      void load();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (state.kind === 'hidden') return null;

  const remaining = state.remainingDays ?? 0;
  const expired = state.kind === 'expired';
  const today = state.kind === 'countdown' && remaining === 0;

  let message: string;
  if (expired) {
    message = tm('firmLicenseCountdownExpired');
  } else if (today) {
    message = tm('firmLicenseCountdownToday');
  } else if (remaining === 1) {
    message = tm('firmLicenseCountdownOneDay');
  } else {
    message = fillDays(tm('firmLicenseCountdownDays'), remaining);
  }

  const aria = fillDays(tm('firmLicenseCountdownAria'), Math.max(0, remaining));

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={expired ? tm('firmLicenseCountdownExpired') : aria}
      data-testid="firm-license-countdown"
      data-kind={state.kind}
      data-remaining={String(remaining)}
      data-lang={language}
      className={
        expired
          ? 'relative z-[110] shrink-0 flex items-center justify-center gap-2 px-3 py-1.5 text-center text-white bg-red-700 border-b border-red-900 shadow-sm'
          : remaining <= 3
            ? 'relative z-[110] shrink-0 flex items-center justify-center gap-2 px-3 py-1.5 text-center text-white bg-amber-600 border-b border-amber-800 shadow-sm'
            : 'relative z-[110] shrink-0 flex items-center justify-center gap-2 px-3 py-1.5 text-center text-amber-950 bg-amber-300 border-b border-amber-500 shadow-sm'
      }
    >
      {expired ? (
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
      ) : (
        <Clock className="w-4 h-4 shrink-0" aria-hidden />
      )}
      {!expired && (
        <span className="tabular-nums font-black text-base sm:text-lg leading-none min-w-[1.25rem]">
          {remaining}
        </span>
      )}
      <span className="text-xs sm:text-sm font-bold leading-snug">{message}</span>
    </div>
  );
}

export default FirmLicenseCountdownBanner;
