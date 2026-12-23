import { describe, expect, it } from 'vitest';
import {
    surveyStarBadgeClass,
    surveyStarBarClass,
    surveyStarChipClass,
    surveyStarTone,
} from '../../utils/surveyStarColors';

describe('anket yıldız renkleri', () => {
    it('5 yeşil, 4 sarı, 3 turuncu, 2 mavi, 1 kırmızı bardır', () => {
        expect(surveyStarTone(5)).toBe(5);
        expect(surveyStarTone(4)).toBe(4);
        expect(surveyStarTone(3)).toBe(3);
        expect(surveyStarTone(2)).toBe(2);
        expect(surveyStarTone(1)).toBe(1);
        expect(surveyStarBarClass(5)).toBe('bg-green-500');
        expect(surveyStarBarClass(4)).toBe('bg-yellow-400');
        expect(surveyStarBarClass(3)).toBe('bg-orange-500');
        expect(surveyStarBarClass(2)).toBe('bg-blue-500');
        expect(surveyStarBarClass(1)).toBe('bg-red-500');
        expect(surveyStarBarClass(4)).not.toBe(surveyStarBarClass(5));
    });

    it('rozet ve filtre aynı yıldız rengini kullanır', () => {
        expect(surveyStarBadgeClass(5)).toContain('green');
        expect(surveyStarBadgeClass(4)).toContain('yellow');
        expect(surveyStarBadgeClass(3)).toContain('orange');
        expect(surveyStarBadgeClass(2)).toContain('blue');
        expect(surveyStarBadgeClass(1)).toContain('red');
        expect(surveyStarChipClass(4, true)).toContain('yellow');
        expect(surveyStarChipClass(4, false)).toContain('yellow');
    });
});
