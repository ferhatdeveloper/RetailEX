import React, { useCallback, useEffect, useRef, useState } from 'react';

type ScrollMetrics = {
    scrollLeft: number;
    scrollWidth: number;
    clientWidth: number;
};

const EMPTY: ScrollMetrics = { scrollLeft: 0, scrollWidth: 0, clientWidth: 0 };

/** Gün tahtası: kartlar daralmaz, taşınca altta yatay kaydırma çubuğu görünür. */
export function BeautyBoardScroll({
    children,
    minWidth,
    leading,
    leadingHeader,
    leadingWidth = 52,
}: {
    children: React.ReactNode;
    minWidth: number;
    /** Saat etiketleri; yatay kaydırmanın dışında kalır, kartların üstüne binmez. */
    leading?: React.ReactNode;
    leadingHeader?: React.ReactNode;
    leadingWidth?: number;
}) {
    const scrollerRef = useRef<HTMLDivElement>(null);
    const leadingBodyRef = useRef<HTMLDivElement>(null);
    const [metrics, setMetrics] = useState<ScrollMetrics>(EMPTY);

    const sync = useCallback(() => {
        const el = scrollerRef.current;
        if (!el) return;
        setMetrics({
            scrollLeft: el.scrollLeft,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
        });
        if (leadingBodyRef.current) {
            leadingBodyRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
        }
    }, []);

    useEffect(() => {
        const el = scrollerRef.current;
        if (!el) return;
        sync();
        const ro = new ResizeObserver(() => sync());
        ro.observe(el);
        if (el.firstElementChild) ro.observe(el.firstElementChild);
        el.addEventListener('scroll', sync, { passive: true });
        return () => {
            ro.disconnect();
            el.removeEventListener('scroll', sync);
        };
    }, [sync, minWidth, leading, leadingHeader]);

    const maxScroll = Math.max(0, metrics.scrollWidth - metrics.clientWidth);
    const overflow = maxScroll > 1;
    const trackWidth = Math.max(1, metrics.clientWidth);
    const thumbWidth = overflow
        ? Math.max(36, Math.round((metrics.clientWidth / metrics.scrollWidth) * trackWidth))
        : trackWidth;
    const thumbLeft = overflow && maxScroll > 0
        ? Math.round((metrics.scrollLeft / maxScroll) * (trackWidth - thumbWidth))
        : 0;

    const scrollToClientX = (clientX: number, track: HTMLDivElement) => {
        const el = scrollerRef.current;
        if (!el || maxScroll <= 0) return;
        const rect = track.getBoundingClientRect();
        const usable = Math.max(1, rect.width - thumbWidth);
        const ratio = Math.min(1, Math.max(0, (clientX - rect.left - thumbWidth / 2) / usable));
        el.scrollLeft = ratio * maxScroll;
    };

    return (
        <div
            style={{
                flex: 1,
                minHeight: 0,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
            }}
        >
            <div
                style={{
                    flex: 1,
                    minHeight: 0,
                    minWidth: 0,
                    display: 'flex',
                    overflow: 'hidden',
                }}
            >
                {leading != null && (
                    <div
                        data-testid="beauty-board-time-axis"
                        style={{
                            width: leadingWidth,
                            flexShrink: 0,
                            overflow: 'hidden',
                            position: 'relative',
                            zIndex: 3,
                            display: 'flex',
                            flexDirection: 'column',
                            background: '#faf9fd',
                            borderInlineEnd: '1px solid #e8e4f0',
                        }}
                    >
                        {leadingHeader}
                        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                            <div ref={leadingBodyRef}>{leading}</div>
                        </div>
                    </div>
                )}
                <div
                    ref={scrollerRef}
                    className="beauty-board-scroll"
                    style={{ flex: 1, minHeight: 0, minWidth: 0, overflow: 'auto' }}
                >
                    <div style={{ minWidth, width: '100%' }}>{children}</div>
                </div>
            </div>
            {overflow && (
                <div
                    role="scrollbar"
                    aria-label="Tahtayı sola sağa kaydır"
                    aria-orientation="horizontal"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(maxScroll)}
                    aria-valuenow={Math.round(metrics.scrollLeft)}
                    data-testid="beauty-board-hscroll"
                    onPointerDown={e => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        scrollToClientX(e.clientX, e.currentTarget);
                    }}
                    onPointerMove={e => {
                        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                        scrollToClientX(e.clientX, e.currentTarget);
                    }}
                    style={{
                        flexShrink: 0,
                        height: 14,
                        margin: '0 8px 6px',
                        borderRadius: 8,
                        background: '#e2e8f0',
                        position: 'relative',
                        cursor: 'pointer',
                        touchAction: 'none',
                    }}
                >
                    <div
                        style={{
                            position: 'absolute',
                            top: 2,
                            left: thumbLeft,
                            width: thumbWidth,
                            height: 10,
                            borderRadius: 8,
                            background: '#64748b',
                        }}
                    />
                </div>
            )}
        </div>
    );
}
