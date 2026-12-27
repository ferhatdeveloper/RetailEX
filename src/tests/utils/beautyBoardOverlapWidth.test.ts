import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    BEAUTY_BOARD_CARD_MIN_PX,
    beautyBoardGroupedColumnFlex,
    beautyBoardMaxOverlapCols,
    beautyBoardOverlapLaneMinWidth,
    beautyBoardUniformLaneBox,
    beautyBoardUniformLaneCount,
} from '../../utils/beautyScheduleGrid';

describe('gün tahtası yatay genişlik', () => {
    it('çakışan kart sayısı kadar okunur genişlik ayırır', () => {
        expect(beautyBoardMaxOverlapCols(new Map())).toBe(1);
        expect(beautyBoardMaxOverlapCols([
            { cols: 1 },
            { cols: 8 },
            { cols: 3 },
        ])).toBe(8);
        expect(beautyBoardOverlapLaneMinWidth(1)).toBe(BEAUTY_BOARD_CARD_MIN_PX);
        expect(beautyBoardOverlapLaneMinWidth(8)).toBe(8 * BEAUTY_BOARD_CARD_MIN_PX);
    });

    it('tüm kartlar günün en yoğun şeridine göre aynı genişlikte kalır', () => {
        expect(beautyBoardUniformLaneCount(0)).toBe(1);
        expect(beautyBoardUniformLaneBox(0, 8)).toEqual({
            insetInlineStart: '0%',
            width: '12.5%',
        });
        expect(beautyBoardUniformLaneBox(1, 8)).toEqual({
            insetInlineStart: '12.5%',
            width: '12.5%',
        });
        expect(beautyBoardUniformLaneBox(0, 8).width).toBe(beautyBoardUniformLaneBox(3, 8).width);
        expect(beautyBoardUniformLaneBox(0, 2).width).not.toBe(beautyBoardUniformLaneBox(0, 8).width);
        expect(beautyBoardGroupedColumnFlex(2)).toBe(`2 0 ${2 * BEAUTY_BOARD_CARD_MIN_PX}px`);
        expect(beautyBoardGroupedColumnFlex(8)).toBe(`8 0 ${8 * BEAUTY_BOARD_CARD_MIN_PX}px`);
    });

    it('gün ızgarası kartı daraltmak yerine yatay kaydırır', () => {
        const day = readFileSync('src/components/beauty/components/DaySchedulerGrid.tsx', 'utf8');
        const grouped = readFileSync('src/components/beauty/components/ResourceGroupedViews.tsx', 'utf8');
        expect(day).toContain('BeautyBoardScroll');
        expect(day).toContain('minWidth={boardMinWidth}');
        expect(day).toContain('beautyBoardUniformLaneBox');
        expect(day).toContain("overflow: 'hidden'");
        expect(day).not.toContain('minHeight: 44');
        expect(day).toContain("width: '100%'");
        expect(day).toContain("height: '100%'");
        expect(grouped).toContain('beautyBoardOverlapLaneMinWidth');
        expect(grouped).toContain('beautyBoardGroupedColumnFlex');
        expect(grouped).toContain('beautyBoardUniformLaneBox');
        expect(grouped).not.toContain('minHeight: 40');
        expect(grouped).toContain('BeautyBoardScroll');
        expect(grouped).toContain('minWidth={minW}');
        expect(grouped).toContain("height: '100%'");
        const scroll = readFileSync('src/components/beauty/components/BeautyBoardScroll.tsx', 'utf8');
        expect(scroll).toContain('beauty-board-hscroll');
        expect(scroll).toContain('beauty-board-time-axis');
        expect(scroll).toContain("overflow: 'auto'");
    });

    it('telefon olsun olmasın kartta telefon satırı ayrılır', () => {
        const card = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        expect(card).toContain('data-testid="appointment-card-phone"');
        expect(card).toContain("data-has-phone={phone ? '1' : '0'}");
        expect(card).not.toContain('{phone ? (');
        expect(card).toContain("{phone || '\\u00a0'}");
        expect(card).toContain('height: 13');
        expect(card).toContain("textOverflow: 'ellipsis'");
    });

    it('telefonun altındaki hizmet satırı her kartta ayrılır', () => {
        const card = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        const day = readFileSync('src/components/beauty/components/DaySchedulerGrid.tsx', 'utf8');
        const grouped = readFileSync('src/components/beauty/components/ResourceGroupedViews.tsx', 'utf8');
        expect(card).toContain('data-testid="appointment-card-service"');
        expect(card).toContain("{serviceName || '\\u00a0'}");
        expect(card).toContain("whiteSpace: 'nowrap'");
        expect(card).toContain('pixelsPerHour={isMobile ? 56 : 68}');
        expect(day).toContain('const DEFAULT_PX_PER_HOUR = 68');
        expect(grouped).toContain('const PX_PER_HOUR = 68');
        expect(day).toContain('Math.min(72, pixelsPerHour)');
    });

    it('gün kartında durum saatin altında yazılır, para ikonu yoktur', () => {
        const card = readFileSync('src/components/beauty/components/SmartScheduler.tsx', 'utf8');
        const cardStart = card.indexOf('const renderAptCard');
        const cardEnd = card.indexOf('if (showNewPage)', cardStart + 1);
        const cardSrc = card.slice(cardStart, cardEnd > cardStart ? cardEnd : cardStart + 12000);
        const timeAt = cardSrc.indexOf('formatAptTime(apt.appointment_time ?? apt.time)');
        const statusAt = cardSrc.indexOf('data-testid="appointment-card-status"');
        const phoneAt = cardSrc.indexOf('data-testid="appointment-card-phone"');
        expect(timeAt).toBeGreaterThan(0);
        expect(statusAt).toBeGreaterThan(timeAt);
        expect(phoneAt).toBeGreaterThan(statusAt);
        expect(card).toContain("scheduled:   { label: tm('bAppointmentScheduled')");
        expect(card).toContain("completed:   { label: tm('bAppointmentCompleted')");
        expect(cardSrc).toContain('hourBoardCompact');
        expect(cardSrc).toContain('{statusLabel}');
        expect(cardSrc).not.toContain('<Banknote');
        expect(cardSrc).not.toContain('💰');
        expect(card).toContain('bAppointmentEarlyArrived');
        expect(card).toContain('pixelsPerHour={isMobile ? 56 : 68}');
    });
});
