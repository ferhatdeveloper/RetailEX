import type { CSSProperties } from 'react';
import type { BeautyAppointment } from '../../../types/beauty';
import {
    beautyAppointmentCardAmountColor,
    beautyAppointmentCardAmountText,
} from '../../../utils/beautyAppointmentCardAmount';

export function AppointmentCardAmount({
    apt,
    fontSize = 11,
}: {
    apt: BeautyAppointment;
    fontSize?: number;
}) {
    const style: CSSProperties = {
        marginLeft: 'auto',
        fontSize,
        fontWeight: 800,
        lineHeight: 1.2,
        color: beautyAppointmentCardAmountColor(apt),
        whiteSpace: 'nowrap',
        textAlign: 'right',
        flexShrink: 0,
    };
    return (
        <span data-testid="appointment-card-amount" style={style}>
            {beautyAppointmentCardAmountText(apt)}
        </span>
    );
}
