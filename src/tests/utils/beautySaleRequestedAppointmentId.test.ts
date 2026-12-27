import { describe, expect, it } from 'vitest';
import {
    beautySaleAppointmentIdForRequested,
    beautySaleNotesAppointmentId,
} from '../../utils/beautySaleRequestedAppointmentId';

const APT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('beautySaleRequestedAppointmentId', () => {
    it('notes içinden rex_appt kimliğini okur', () => {
        expect(beautySaleNotesAppointmentId(`x | rex_appt:${APT_A}|deposit:1`)).toBe(APT_A);
        expect(beautySaleNotesAppointmentId('')).toBe('');
    });

    it('kolon istenen listedeyse onu kullanır', () => {
        const requested = new Set([APT_A.toLowerCase(), APT_B.toLowerCase()]);
        expect(beautySaleAppointmentIdForRequested(requested, APT_A, `rex_appt:${APT_B}`)).toBe(APT_A);
    });

    it('kolon başka randevuysa notes yedeğine düşer', () => {
        const requested = new Set([APT_B.toLowerCase()]);
        expect(beautySaleAppointmentIdForRequested(requested, APT_A, `rex_appt:${APT_B}`)).toBe(APT_B);
    });

    it('istenen küme boşsa kolon yoksa notes döner', () => {
        expect(beautySaleAppointmentIdForRequested(new Set(), '', `rex_appt:${APT_A}`)).toBe(APT_A);
        expect(beautySaleAppointmentIdForRequested(new Set(), APT_B, `rex_appt:${APT_A}`)).toBe(APT_B);
    });
});
