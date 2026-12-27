/**
 * Satış fişini istenen randevu kimliğine bağlar.
 * `linked_appointment_id` listedeyse onu, değilse notes içindeki `rex_appt:` kullanır.
 */

const REX_APPT_RE = /rex_appt:([0-9a-f-]{36})/i;

export function beautySaleNotesAppointmentId(notes?: string | null): string {
    const m = String(notes ?? '').match(REX_APPT_RE);
    return m?.[1] ? String(m[1]).trim() : '';
}

/**
 * İstenen kimlik kümesi boşsa kolon, yoksa notes.
 * Küme doluysa yalnızca listedeki kimliği döner (kolon başka randevuya bakıyorsa notes yedeği).
 */
export function beautySaleAppointmentIdForRequested(
    requestedLower: ReadonlySet<string>,
    linkedAppointmentId?: string | null,
    notes?: string | null,
): string {
    const linked = String(linkedAppointmentId ?? '').trim();
    const fromNotes = beautySaleNotesAppointmentId(notes);
    if (requestedLower.size === 0) return linked || fromNotes;
    if (linked && requestedLower.has(linked.toLowerCase())) return linked;
    if (fromNotes && requestedLower.has(fromNotes.toLowerCase())) return fromNotes;
    return '';
}
