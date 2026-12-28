import { useEffect, useMemo, useState } from 'react';
import type { BeautyAppointment, BeautySpecialist } from '../../../types/beauty';
import { stampClinicAppointmentDisplayNames } from '../../../utils/clinicAppointmentDisplayNames';
import { ClinicDashboardHero } from './ClinicDashboardHero';
import { ClinicDashboardV2Board } from './ClinicDashboardV2Board';
import {
    clinicDashboardChartSummaryBounds,
    clinicDashboardFirstPaintBounds,
    fetchClinicDashboardChartDateKeys,
    fetchClinicDashboardWidgetAppointments,
    scheduleClinicDashboardDeferred,
} from './clinicDashboardFetch';
import { useBeautyStore } from '../store/useBeautyStore';
import {
    readClinicV2CrmPanel,
    readClinicV2SurveyPanel,
    useClinicV2CrmMenu,
    writeClinicV2CrmPanel,
    writeClinicV2SurveyPanel,
} from '../clinicShellV2';

type Props = {
    /** Bugünün tahsilatı. Formül bu bileşende yeniden hesaplanmaz. */
    revenue: number;
    appointmentCount: number;
    cancelledCount: number;
    appointments: BeautyAppointment[];
    specialists: BeautySpecialist[];
    todayStr: string;
};

const PAGE = '#f3f6fb';

export function ClinicDashboardV2({
    revenue,
    appointmentCount,
    cancelledCount,
    appointments,
    specialists,
    todayStr,
}: Props) {
    const customers = useBeautyStore((s) => s.customers);
    const loadCustomers = useBeautyStore((s) => s.loadCustomers);
    const services = useBeautyStore((s) => s.services) ?? [];
    const loadServices = useBeautyStore((s) => s.loadServices);
    const [surveyOn, setSurveyOn] = useState(readClinicV2SurveyPanel);
    const [crmOn, setCrmOn] = useState(readClinicV2CrmPanel);
    const crmMenu = useClinicV2CrmMenu();
    const [fetched, setFetched] = useState<BeautyAppointment[] | null>(null);

    useEffect(() => {
        void loadCustomers({ includeAppointmentStats: false }).catch(() => {});
        void loadServices?.().catch(() => {});
    }, [loadCustomers, loadServices]);

    const paintRange = useMemo(() => clinicDashboardFirstPaintBounds(todayStr), [todayStr]);
    const chartRange = useMemo(() => clinicDashboardChartSummaryBounds(todayStr), [todayStr]);

    useEffect(() => {
        let cancel = false;
        fetchClinicDashboardWidgetAppointments(paintRange.start, paintRange.end)
            .then((rows) => {
                if (!cancel) setFetched(Array.isArray(rows) ? rows : []);
            })
            .catch(() => {
                if (!cancel) setFetched(null);
            });
        return () => {
            cancel = true;
        };
    }, [paintRange.start, paintRange.end]);

    useEffect(() => {
        let cancel = false;
        const stop = scheduleClinicDashboardDeferred(() => {
            fetchClinicDashboardChartDateKeys(chartRange.start, chartRange.end)
                .then(() => {
                    if (cancel) return;
                })
                .catch(() => {});
        });
        return () => {
            cancel = true;
            stop();
        };
    }, [chartRange.start, chartRange.end]);

    const source = useMemo(
        () => stampClinicAppointmentDisplayNames(fetched !== null ? fetched : appointments, {
            customers,
            services,
            specialists,
        }),
        [fetched, appointments, customers, services, specialists],
    );

    return (
        <div className="h-full min-h-0 overflow-y-auto" style={{ background: PAGE, color: '#0f172a' }}>
            <div className="mx-auto flex max-w-[1240px] flex-col gap-3 p-3">
                <ClinicDashboardHero
                    revenue={revenue}
                    appointmentCount={appointmentCount}
                    cancelledCount={cancelledCount}
                    appointments={source}
                    specialists={specialists}
                    todayStr={todayStr}
                    surveyPressed={surveyOn}
                    onSurveyClick={() => {
                        const next = !surveyOn;
                        setSurveyOn(next);
                        writeClinicV2SurveyPanel(next);
                    }}
                    crmVisible={crmMenu}
                    crmPressed={crmOn}
                    onCrmClick={() => {
                        const next = !crmOn;
                        setCrmOn(next);
                        writeClinicV2CrmPanel(next);
                    }}
                />
                <ClinicDashboardV2Board
                    revenue={revenue}
                    appointmentCount={appointmentCount}
                    appointments={source}
                    specialists={specialists}
                    todayStr={todayStr}
                    surveyOn={surveyOn}
                    crmOn={crmOn}
                    crmMenu={crmMenu}
                />
            </div>
        </div>
    );
}
