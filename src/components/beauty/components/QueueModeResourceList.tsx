/**
 * Personel / cihaz sütunlarında sıra modu: saat ızgarası yerine üst üste kart listesi.
 */
import React from 'react';
import { Plus } from 'lucide-react';
import type { BeautyAppointment, BeautyCustomerLastTreatment } from '../../../types/beauty';
import {
    groupBeautyQueueByCustomer,
    mergeQueueGroupForCardDisplay,
} from '../../../utils/beautyQueueOrder';
import { beautyStaffTimelineBoxTone } from '../../../utils/beautyStaffTimelineStatus';
import { beautyAptVisibleOnSchedule } from '../../../utils/beautyAppointmentVisibility';
import {
    beautySchedulerResourceDragOverAllowDrop,
    beautySchedulerResourceDragStartHandler,
} from '../../../utils/beautySchedulerDragDrop';
import { resolveAppointmentProductLabels } from '../../../utils/beautyAppointmentProducts';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useBeautyTimeFormat } from '../../../hooks/useBeautyTimeFormat';
import { AppointmentCardAmount } from './AppointmentCardAmount';

export interface QueueModeResourceListProps {
    appointments: BeautyAppointment[];
    accent: string;
    onAppointmentClick: (apt: BeautyAppointment) => void;
    onAddClick: () => void;
    /** Tamamlanmış randevu için yeşil ton (cihaz görünümü ile uyumlu) */
    useStatusTint?: boolean;
    /** Sürükleyerek başka cihaz / personel sütununa taşıma */
    resourceDragKind?: 'device' | 'staff';
    /** Sürükle-bırak ipucu (ör. çeviri metni) */
    dragResourceTitle?: string;
    productLabelsByAppointmentId?: Map<string, string[]>;
    lastTreatmentByCustomerId?: Map<string, BeautyCustomerLastTreatment>;
}

function AptCardMetaLines({
    apt,
    productLabelsByAppointmentId,
    lastTreatmentByCustomerId,
}: {
    apt: BeautyAppointment;
    productLabelsByAppointmentId?: Map<string, string[]>;
    lastTreatmentByCustomerId?: Map<string, BeautyCustomerLastTreatment>;
}) {
    const { tm } = useLanguage();
    const productLabels = resolveAppointmentProductLabels(apt.id, apt.notes, productLabelsByAppointmentId);
    const custId = String(apt.customer_id ?? apt.client_id ?? '').trim();
    const lastTreat = custId ? lastTreatmentByCustomerId?.get(custId) : undefined;
    const lastShots = String(lastTreat?.treatment_shots ?? '').trim();
    const lastDegree = String(lastTreat?.treatment_degree ?? '').trim();

    return (
        <>
            {productLabels.length > 0 ? (
                <div style={{ fontSize: 10, color: '#0d9488', fontWeight: 600, marginTop: 4, lineHeight: 1.35 }}>
                    {tm('bAptCardProducts')}: {productLabels.join(', ')}
                </div>
            ) : null}
            {(lastShots || lastDegree) ? (
                <div style={{ fontSize: 10, color: '#7c3aed', fontWeight: 600, marginTop: 4, lineHeight: 1.35 }}>
                    {tm('bAptCardLastTreatment')}
                    {lastShots ? ` · ${tm('bReceiptTreatmentShots')}: ${lastShots}` : ''}
                    {lastDegree ? ` · ${tm('bReceiptTreatmentDegree')}: ${lastDegree}` : ''}
                </div>
            ) : null}
        </>
    );
}

export function QueueModeResourceList({
    appointments,
    accent,
    onAppointmentClick,
    onAddClick,
    useStatusTint = false,
    resourceDragKind,
    dragResourceTitle,
    productLabelsByAppointmentId,
    lastTreatmentByCustomerId,
}: QueueModeResourceListProps) {
    const { formatTime } = useBeautyTimeFormat();
    const visible = appointments.filter(beautyAptVisibleOnSchedule);
    const groups = groupBeautyQueueByCustomer(visible);
    const allowDropProps = resourceDragKind ? beautySchedulerResourceDragOverAllowDrop() : {};
    return (
        <div
            style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}
            {...allowDropProps}
        >
            {groups.map((group, idx) => {
                const display = mergeQueueGroupForCardDisplay(group);
                const primary = group[0];
                const timeLabel = formatTime(display.appointment_time ?? display.time);
                const specColor = display.specialist_color ?? primary.specialist_color ?? display.service_color ?? primary.service_color ?? accent;
                // Kart tutarı ve detay paneli birleşik kartın görünen durumunu okur.
                // Yan çizgi aynı duruma göre yeşile döner (completed / closed).
                const done = useStatusTint && beautyStaffTimelineBoxTone(display.status).completed;
                const bar = done ? '#059669' : '#7c3aed';
                const bg = `${specColor}50`;
                const cardStyle: React.CSSProperties = {
                    textAlign: 'left',
                    border: `1px solid ${specColor}40`,
                    borderLeft: `10px solid ${bar}`,
                    borderRadius: 6,
                    padding: '8px 10px',
                    background: bg,
                    cursor: resourceDragKind ? 'grab' : 'pointer',
                    font: 'inherit',
                    width: '100%',
                    boxSizing: 'border-box',
                };
                const dragIds = group.map(g => g.id);
                const onDragStart = resourceDragKind
                    ? beautySchedulerResourceDragStartHandler(resourceDragKind, dragIds)
                    : undefined;
                const activateCard = () => onAppointmentClick(primary);
                const keyNav: React.KeyboardEventHandler = e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        activateCard();
                    }
                };
                const meta = (
                    <AptCardMetaLines
                        apt={primary}
                        productLabelsByAppointmentId={productLabelsByAppointmentId}
                        lastTreatmentByCustomerId={lastTreatmentByCustomerId}
                    />
                );
                return resourceDragKind ? (
                    <div
                        key={primary.id}
                        role="button"
                        tabIndex={0}
                        title={dragResourceTitle}
                        draggable
                        {...beautySchedulerResourceDragOverAllowDrop()}
                        onDragStart={onDragStart}
                        onKeyDown={keyNav}
                        onClick={activateCard}
                        style={cardStyle}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'baseline',
                                justifyContent: 'space-between',
                                gap: 8,
                                marginBottom: 2,
                            }}
                        >
                            <span style={{ fontSize: 10, fontWeight: 800, color: '#9ca3af' }}>#{idx + 1}</span>
                            {timeLabel ? (
                                <span
                                    style={{
                                        fontSize: 10,
                                        fontWeight: 700,
                                        color: '#6b7280',
                                        fontVariantNumeric: 'tabular-nums',
                                        flexShrink: 0,
                                    }}
                                >
                                    {timeLabel}
                                </span>
                            ) : null}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 12, color: '#111827', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{display.customer_name ?? '—'}</div>
                            <AppointmentCardAmount apt={display} fontSize={11} />
                        </div>
                        <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, lineHeight: 1.35 }}>{display.service_name ?? '—'}</div>
                        {meta}
                    </div>
                ) : (
                    <button
                        key={primary.id}
                        type="button"
                        onClick={activateCard}
                        style={cardStyle}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'baseline',
                                justifyContent: 'space-between',
                                gap: 8,
                                marginBottom: 2,
                            }}
                        >
                            <span style={{ fontSize: 10, fontWeight: 800, color: '#9ca3af' }}>#{idx + 1}</span>
                            {timeLabel ? (
                                <span
                                    style={{
                                        fontSize: 10,
                                        fontWeight: 700,
                                        color: '#6b7280',
                                        fontVariantNumeric: 'tabular-nums',
                                        flexShrink: 0,
                                    }}
                                >
                                    {timeLabel}
                                </span>
                            ) : null}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 12, color: '#111827', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{display.customer_name ?? '—'}</div>
                            <AppointmentCardAmount apt={display} fontSize={11} />
                        </div>
                        <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, lineHeight: 1.35 }}>{display.service_name ?? '—'}</div>
                        {meta}
                    </button>
                );
            })}
            <div
                role="button"
                tabIndex={0}
                onClick={onAddClick}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onAddClick(); }}
                style={{
                    border: '1px dashed #e5e7eb',
                    borderRadius: 6,
                    padding: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    color: '#d1d5db',
                }}
            >
                <Plus size={14} />
            </div>
        </div>
    );
}
