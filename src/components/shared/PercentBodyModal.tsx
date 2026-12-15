import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FullscreenBodyPortal, MODAL_OVERLAY_NESTED_Z, MODAL_OVERLAY_Z } from './FullscreenBodyPortal';

/**
 * Overlay: koyu yarı saydam. `backdrop-blur` yok —
 * Chromium/Tauri’de `backdrop-filter` ata üzerinde native `<select>` açılmaz
 * (gider formu kasa/kategori seçilemez gibi “salt görüntü” kalır).
 */
export const PERCENT_BODY_MODAL_PORTAL_CLASS =
  'overflow-y-auto overflow-x-hidden bg-black/60 flex items-center justify-center p-3 sm:p-4 py-6';

export const PERCENT_BODY_MODAL_SIZES = {
  list: {
    width: 'min(92vw, 56rem)',
    height: 'min(85vh, calc(100dvh - 2rem))',
    maxHeight: 'calc(100dvh - 2rem)',
  },
  wide: {
    width: 'min(94vw, 72rem)',
    height: 'min(88vh, calc(100dvh - 2rem))',
    maxHeight: 'calc(100dvh - 2rem)',
  },
  /** Tam ekrana yakın genişlik — fatura/cari düzenleme gibi sıkışık formlarda 12-col hissi verir */
  full: {
    width: 'min(98vw, 96rem)',
    height: 'min(92vh, calc(100dvh - 2rem))',
    maxHeight: 'calc(100dvh - 2rem)',
  },
  /** Form: yükseklik içeriğe göre; taşınca gövde kayar, başlık/footer sabit */
  form: {
    width: 'min(92vw, 42rem)',
    maxHeight: 'min(90vh, calc(100dvh - 2rem))',
  },
  compact: {
    width: 'min(92vw, 28rem)',
    maxHeight: 'calc(100dvh - 2rem)',
  },
} as const satisfies Record<string, CSSProperties>;

export type PercentBodyModalSize = keyof typeof PERCENT_BODY_MODAL_SIZES;

/**
 * Açık modallar. En son açılan (dizinin sonu) ESC ile kapanır.
 * İç içe pencerede alttaki form açık kalır.
 */
const modalEscapeClosers: Array<() => void> = [];

type PercentBodyModalProps = {
  children: ReactNode;
  onClose?: () => void;
  size?: PercentBodyModalSize;
  shellClassName?: string;
  ariaLabel?: string;
  /** Katalog üstünde oluşturma gibi iç içe diyalog */
  nested?: boolean;
};

export function PercentBodyModal({
  children,
  onClose,
  size = 'list',
  shellClassName = '',
  ariaLabel,
  nested = false,
}: PercentBodyModalProps) {
  /** Satır tıklamasıyla açılınca aynı click overlay’e “düşüp” hemen kapanmasın. */
  const [overlayCloseArmed, setOverlayCloseArmed] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const arm = window.setTimeout(() => setOverlayCloseArmed(true), 80);
    return () => {
      document.body.style.overflow = prev;
      window.clearTimeout(arm);
    };
  }, []);

  useEffect(() => {
    if (typeof onCloseRef.current !== 'function') return;
    const entry = () => {
      onCloseRef.current?.();
    };
    modalEscapeClosers.push(entry);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (typeof onCloseRef.current !== 'function') return;
      if (modalEscapeClosers[modalEscapeClosers.length - 1] !== entry) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      entry();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      const idx = modalEscapeClosers.lastIndexOf(entry);
      if (idx >= 0) modalEscapeClosers.splice(idx, 1);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <FullscreenBodyPortal
      zIndex={nested ? MODAL_OVERLAY_NESTED_Z : MODAL_OVERLAY_Z}
      className={PERCENT_BODY_MODAL_PORTAL_CLASS}
      role="dialog"
      aria-modal
      aria-label={ariaLabel}
      onClick={overlayCloseArmed ? onClose : undefined}
    >
      <div
        className={`flex flex-col shadow-2xl overflow-hidden rounded-xl isolate bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 min-h-0 [&>form]:flex [&>form]:h-full [&>form]:min-h-0 [&>form]:flex-col [&>form]:overflow-hidden ${shellClassName}`}
        style={PERCENT_BODY_MODAL_SIZES[size]}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </FullscreenBodyPortal>
  );
}

/** Sabit kabuk içinde kaydırılabilir liste alanı */
export function PercentBodyModalScrollBody({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex-1 min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] ${className}`}
    >
      {children}
    </div>
  );
}
