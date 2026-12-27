import { describe, expect, it } from 'vitest';
import {
    BEAUTY_APPT_NOTES_OR_CHUNK,
    buildBeautyAppointmentNotesOrFilter,
    chunkBeautyAppointmentNotesOrFilters,
    filterBeautyAppointmentNoteIds,
} from '../../utils/beautyAppointmentNotesOrFilter';

const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('beautyAppointmentNotesOrFilter', () => {
    it('geçersiz kimlikleri ve tekrarları atar', () => {
        expect(filterBeautyAppointmentNoteIds([ID_A, 'not-uuid', ID_A, '', ID_B])).toEqual([ID_A, ID_B]);
    });

    it('tek randevu için notes or süzgeci üretir', () => {
        expect(buildBeautyAppointmentNotesOrFilter([ID_A])).toBe(
            `(notes.like.*rex_appt:${ID_A}*)`,
        );
    });

    it('birden fazla kimliği virgülle or listesine yazar', () => {
        expect(buildBeautyAppointmentNotesOrFilter([ID_A, ID_B])).toBe(
            `(notes.like.*rex_appt:${ID_A}*,notes.like.*rex_appt:${ID_B}*)`,
        );
    });

    it('boş veya geçersiz listede boş string döner', () => {
        expect(buildBeautyAppointmentNotesOrFilter([])).toBe('');
        expect(buildBeautyAppointmentNotesOrFilter(['x', 'y'])).toBe('');
    });

    it('20 kimlikte tek parça, 21. kimlikte ikinci parça açar', () => {
        const ids = Array.from({ length: 21 }, (_, i) => {
            const hex = String(i).padStart(12, '0');
            return `aaaaaaaa-aaaa-4aaa-8aaa-${hex}`;
        });
        const chunks = chunkBeautyAppointmentNotesOrFilters(ids);
        expect(BEAUTY_APPT_NOTES_OR_CHUNK).toBe(20);
        expect(chunks).toHaveLength(2);
        expect(chunks[0]?.split('notes.like.').length).toBe(21);
        expect(chunks[1]).toBe(`(notes.like.*rex_appt:${ids[20]}*)`);
    });

    it('özel parça boyutu 40 üstünü kırpar', () => {
        const ids = [ID_A, ID_B, ID_C];
        expect(chunkBeautyAppointmentNotesOrFilters(ids, 2)).toHaveLength(2);
        expect(chunkBeautyAppointmentNotesOrFilters(ids, 99)).toHaveLength(1);
    });
});
