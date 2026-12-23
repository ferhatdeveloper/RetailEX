import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, Star, ThumbsUp, Users } from 'lucide-react';
import { beautyService } from '../../../services/beautyService';
import { useLanguage } from '../../../contexts/LanguageContext';
import { formatLocalYmd } from '../../../utils/dateLocal';
import { formatReportDateCell } from '../../../utils/dateLocale';
import type { BeautySurveyResponseRow, BeautySurveyResultsReport } from '../../../types/beauty';
import { SurveyReportToolbar } from './SurveyReportToolbar';
import { ReportKpiStrip } from '../../reports/shared/ReportKpiStrip';
import { ReportColumnTable, type ReportColumnTableCol } from '../../reports/shared/ReportDataGrid';
import type { BeautySurveyReportEmbedProps } from './SurveyExtraReports';
import {
    SurveyRatingRespondentsModal,
    filterSurveyResponsesForDrillDown,
    type SurveyRatingDrillDown,
} from './SurveyRatingRespondentsModal';
import { cn } from '../../ui/utils';
import {
    surveyStarBadgeClass,
    surveyStarBarClass,
    surveyStarChipClass,
    surveyStarLabelClass,
} from '../../../utils/surveyStarColors';

type RatingFilter = 'all' | '1' | '2' | '3' | '4' | '5';

function ratingStar(value: number): number {
    return Math.min(5, Math.max(1, Math.round(value)));
}


export function SurveyResultsReport(embed?: BeautySurveyReportEmbedProps) {
    const { tm, language } = useLanguage();
    const [internalStart, setInternalStart] = useState(() => {
        const d = new Date();
        d.setDate(1);
        return formatLocalYmd(d);
    });
    const [internalEnd, setInternalEnd] = useState(() => formatLocalYmd(new Date()));
    const startYmd = embed?.startYmd ?? internalStart;
    const endYmd = embed?.endYmd ?? internalEnd;
    const setStartYmd = embed?.embedded ? () => {} : setInternalStart;
    const setEndYmd = embed?.embedded ? () => {} : setInternalEnd;
    const hideDateRange = Boolean(embed?.embedded);
    const reloadKey = embed?.reloadKey ?? 0;
    const [surveyId, setSurveyId] = useState<string>('all');
    const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
    const [starDrillDown, setStarDrillDown] = useState<SurveyRatingDrillDown | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [data, setData] = useState<BeautySurveyResultsReport | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await beautyService.getSurveyResultsReport(startYmd, endYmd, {
                surveyId: surveyId === 'all' ? null : surveyId,
                lang: language,
            });
            setData(res);
            setRatingFilter('all');
            setStarDrillDown(null);
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, [startYmd, endYmd, surveyId, language, reloadKey]);

    useEffect(() => {
        void load();
    }, [load]);

    const summary = data?.summary;
    const questionStats = data?.question_stats ?? [];
    const responses = data?.responses ?? [];

    const formatDateTime = (iso: string) => formatReportDateCell(iso);

    const ratingDistribution = useMemo(() => {
        const buckets = [0, 0, 0, 0, 0];
        for (const r of responses) {
            buckets[ratingStar(r.overall_rating) - 1] += 1;
        }
        return buckets;
    }, [responses]);

    const filteredResponses = useMemo(() => {
        if (ratingFilter === 'all') return responses;
        const star = Number(ratingFilter);
        return responses.filter((r) => ratingStar(r.overall_rating) === star);
    }, [responses, ratingFilter]);

    const drillDownRows = useMemo(() => {
        if (!starDrillDown) return [];
        return filterSurveyResponsesForDrillDown(responses, starDrillDown).sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        );
    }, [responses, starDrillDown]);

    const openStarDrillDown = useCallback((drill: SurveyRatingDrillDown) => {
        setStarDrillDown(drill);
        setRatingFilter(String(drill.star) as RatingFilter);
    }, []);

    type SurveyResponseGridRow = BeautySurveyResponseRow & { rating_star: number; appt_when: string };

    const responseGridRows = useMemo<SurveyResponseGridRow[]>(
        () =>
            [...filteredResponses]
                .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
                .map((r) => ({
                    ...r,
                    rating_star: ratingStar(r.overall_rating),
                    appt_when: [r.appointment_date, r.appointment_time].filter(Boolean).join(' ') || '—',
                })),
        [filteredResponses],
    );

    const responseColumns = useMemo<ReportColumnTableCol<SurveyResponseGridRow>[]>(
        () => [
            {
                key: 'rating_star',
                header: tm('bSurveyReportScore'),
                type: 'number',
                size: 90,
                cell: (r) => (
                    <span
                        className={cn(
                            'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-black tabular-nums',
                            surveyStarBadgeClass(r.rating_star),
                        )}
                    >
                        <Star size={11} className="fill-current" />
                        {r.rating_star}
                    </span>
                ),
            },
            {
                key: 'created_at',
                header: tm('date'),
                type: 'date',
                size: 120,
                cell: (r) => formatDateTime(r.created_at),
            },
            { key: 'customer_name', header: tm('customer'), size: 160 },
            {
                key: 'customer_phone',
                header: tm('bSurveyReportCustomerPhone'),
                size: 130,
                cell: (r) => r.customer_phone ?? '—',
            },
            {
                key: 'service_name',
                header: tm('bSurveyReportLastService'),
                size: 160,
                cell: (r) => r.service_name ?? '—',
            },
            {
                key: 'specialist_name',
                header: tm('bSurveyReportLegacyStaff'),
                size: 140,
                cell: (r) => r.specialist_name ?? '—',
            },
            { key: 'appt_when', header: tm('bSurveyReportApptDate'), size: 140 },
            {
                key: 'survey_name',
                header: tm('bSurveyName'),
                size: 140,
                cell: (r) => r.survey_name ?? '—',
            },
            {
                key: 'overall_rating',
                header: tm('bSurveyReportAvgRating'),
                type: 'number',
                align: 'right',
                size: 100,
                cell: (r) => (
                    <span className="font-bold text-amber-700 tabular-nums">
                        {r.overall_rating.toFixed(1)}
                        {r.would_recommend ? ' ✓' : ''}
                    </span>
                ),
            },
            {
                key: 'comment',
                header: tm('bSurveyReportComment'),
                size: 220,
                cell: (r) => {
                    const ratingAnswers = r.survey_answers.filter((a) => typeof a.rating === 'number');
                    return (
                        <span className="text-gray-600 truncate block max-w-xs">
                            {r.comment ?? (ratingAnswers.length ? tm('bSurveyReportHasAnswers') : '—')}
                        </span>
                    );
                },
            },
        ],
        [tm],
    );

    return (
        <div className="p-6 space-y-6 bg-gray-50 min-h-full">
            <SurveyReportToolbar
                titleKey="bSurveyReportTitle"
                subtitleKey="bSurveyReportSubtitle"
                icon={<ClipboardList size={22} />}
                startYmd={startYmd}
                endYmd={endYmd}
                onStartChange={setStartYmd}
                onEndChange={setEndYmd}
                surveyId={surveyId}
                onSurveyChange={setSurveyId}
                surveyOptions={data?.survey_options ?? []}
                loading={loading}
                onRun={() => void load()}
                hideDateRange={hideDateRange}
            />

            {error && (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {error}
                </div>
            )}

            <ReportKpiStrip
                columns={4}
                items={[
                    {
                        key: 'resp',
                        label: tm('bSurveyReportResponses'),
                        value: summary?.response_count ?? 0,
                        valueClassName: 'text-violet-700',
                        hint: `${tm('bSurveyReportCompletedAppts')}: ${summary?.completed_appointments ?? 0}`,
                    },
                    {
                        key: 'avg',
                        label: tm('bSurveyReportAvgRating'),
                        value: (
                            <span className="inline-flex items-center gap-1">
                                <Star size={14} className="fill-amber-400 text-amber-400 shrink-0" />
                                {summary?.avg_overall_rating?.toFixed(1) ?? '0.0'}
                            </span>
                        ),
                        valueClassName: 'text-amber-600',
                        hint: tm('bSurveyReportOverallHint'),
                    },
                    {
                        key: 'rec',
                        label: tm('bSurveyReportRecommend'),
                        value: (
                            <span className="inline-flex items-center gap-1">
                                <ThumbsUp size={14} className="shrink-0" />
                                %{summary?.would_recommend_pct ?? 0}
                            </span>
                        ),
                        valueClassName: 'text-emerald-700',
                        hint: `${summary?.would_recommend_count ?? 0} / ${summary?.response_count ?? 0}`,
                    },
                    {
                        key: 'rate',
                        label: tm('bSurveyReportResponseRate'),
                        value: `%${summary?.response_rate_pct ?? 0}`,
                        valueClassName: 'text-blue-700',
                        hint: tm('bSurveyReportResponseRateHint'),
                    },
                ]}
            />

            <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                        <h3 className="text-sm font-black text-gray-800">{tm('bSurveyReportRatingDist')}</h3>
                        <p className="text-[11px] text-gray-400 mt-0.5">{tm('bSurveyReportClickStarHint')}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {(['all', '5', '4', '3', '2', '1'] as RatingFilter[]).map((key) => {
                            const active = ratingFilter === key;
                            const count =
                                key === 'all'
                                    ? responses.length
                                    : ratingDistribution[Number(key) - 1] ?? 0;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => {
                                        if (key === 'all') {
                                            setRatingFilter('all');
                                            setStarDrillDown(null);
                                        } else {
                                            openStarDrillDown({ star: Number(key) });
                                        }
                                    }}
                                    className={cn(
                                        'px-3 py-1.5 rounded-full text-xs font-bold border transition-colors',
                                        key === 'all'
                                            ? active
                                                ? 'bg-violet-600 text-white border-violet-600'
                                                : 'bg-white text-gray-600 border-gray-200 hover:border-violet-300'
                                            : surveyStarChipClass(Number(key), active),
                                    )}
                                >
                                    {key === 'all'
                                        ? `${tm('bSurveyReportRatingAll')} (${count})`
                                        : `${key}★ (${count})`}
                                </button>
                            );
                        })}
                    </div>
                </div>
                <div className="space-y-2">
                    {[...ratingDistribution].reverse().map((count, revIdx) => {
                        const star = 5 - revIdx;
                        const pct = responses.length > 0 ? Math.round((count / responses.length) * 100) : 0;
                        const active = ratingFilter === String(star);
                        return (
                            <button
                                key={star}
                                type="button"
                                disabled={count === 0}
                                onClick={() => {
                                    if (count === 0) return;
                                    openStarDrillDown({ star });
                                }}
                                className={cn(
                                    'w-full flex items-center gap-2 text-xs rounded-lg px-2 py-1 transition-colors text-left',
                                    active ? 'bg-violet-50 ring-1 ring-violet-200' : 'hover:bg-gray-50',
                                    count === 0 ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer',
                                )}
                            >
                                <span className={cn('w-8 font-bold', surveyStarLabelClass(star))}>{star}★</span>
                                <div className="flex-1 h-3 rounded-full bg-gray-100 overflow-hidden">
                                    <div
                                        data-testid={`survey-star-bar-${star}`}
                                        data-star={star}
                                        className={cn(
                                            'h-full rounded-full transition-all',
                                            surveyStarBarClass(star),
                                        )}
                                        style={{ width: `${pct}%` }}
                                    />
                                </div>
                                <span className="w-14 text-right tabular-nums text-gray-600 font-semibold">
                                    {count} ({pct}%)
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-1 gap-4">
                <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm overflow-hidden">
                    <h3 className="text-sm font-black text-gray-800 mb-4">{tm('bSurveyReportByQuestion')}</h3>
                    {questionStats.length === 0 ? (
                        <p className="text-sm text-gray-500 py-6 text-center">{tm('bSurveyReportNoQuestions')}</p>
                    ) : (
                        <div className="overflow-x-auto space-y-4">
                            {questionStats.map((q) => (
                                <div
                                    key={q.question_id}
                                    className="rounded-xl border border-gray-100 p-3 hover:bg-gray-50/50"
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                                        <p className="font-medium text-gray-800 text-sm">{q.label}</p>
                                        <div className="text-xs text-gray-500 flex items-center gap-2">
                                            <span>
                                                {q.question_type === 'yes_no'
                                                    ? tm('bSurveyTypeYesNo')
                                                    : q.question_type === 'text'
                                                      ? tm('bSurveyTypeText')
                                                      : tm('bSurveyTypeRating')}
                                            </span>
                                            <span className="font-bold tabular-nums">{q.response_count} {tm('bSurveyReportAnswers')}</span>
                                            {q.avg_rating != null && (
                                                <span className="font-bold text-amber-700">
                                                    Ø {q.avg_rating}/{q.scale_max}
                                                </span>
                                            )}
                                            {q.yes_pct != null && (
                                                <span className="font-bold text-emerald-700">%{q.yes_pct}</span>
                                            )}
                                        </div>
                                    </div>
                                    {q.rating_breakdown && q.rating_breakdown.some((n) => n > 0) && (
                                        <div className="space-y-1">
                                            {[...q.rating_breakdown].reverse().map((cnt, revIdx) => {
                                                const star = q.rating_breakdown!.length - revIdx;
                                                const pct =
                                                    q.response_count > 0
                                                        ? Math.round((cnt / q.response_count) * 100)
                                                        : 0;
                                                return (
                                                    <button
                                                        key={star}
                                                        type="button"
                                                        disabled={cnt === 0}
                                                        onClick={() => {
                                                            if (cnt === 0) return;
                                                            openStarDrillDown({
                                                                star,
                                                                questionId: q.question_id,
                                                                questionLabel: q.label,
                                                            });
                                                        }}
                                                        className={cn(
                                                            'w-full flex items-center gap-2 text-[11px] rounded-md px-1 py-0.5 text-left transition-colors',
                                                            cnt > 0
                                                                ? 'hover:bg-violet-50 cursor-pointer'
                                                                : 'opacity-40 cursor-not-allowed',
                                                        )}
                                                    >
                                                        <span className={cn('w-6 font-bold', surveyStarLabelClass(star))}>{star}★</span>
                                                        <div className="flex-1 h-2.5 rounded-full bg-gray-100 overflow-hidden">
                                                            <div
                                                                data-testid={`survey-question-star-bar-${q.question_id}-${star}`}
                                                                className={cn(
                                                                    'h-full rounded-full',
                                                                    surveyStarBarClass(star),
                                                                )}
                                                                style={{ width: `${pct}%` }}
                                                            />
                                                        </div>
                                                        <span className="w-12 text-right tabular-nums text-gray-500 font-semibold">
                                                            {cnt}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                    {q.question_type === 'text' && q.text_samples.length > 0 && (
                                        <p className="text-xs text-gray-500 italic mt-2">«{q.text_samples[0]}»</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
                    <Users size={16} className="text-violet-600" />
                    <h3 className="text-sm font-black text-gray-800">{tm('bSurveyReportByRatingList')}</h3>
                    <span className="text-xs text-gray-400">
                        ({filteredResponses.length}
                        {ratingFilter !== 'all' ? ` / ${responses.length}` : ''})
                    </span>
                </div>
                {responseGridRows.length === 0 ? (
                    <p className="text-sm text-gray-500 py-10 text-center">{tm('bSurveyReportNoData')}</p>
                ) : (
                    <div className="p-4">
                        <ReportColumnTable
                            data={responseGridRows}
                            columns={responseColumns}
                            height={560}
                            groupByColumnId="rating_star"
                            storageNamespace="beauty-survey-results-by-rating"
                        />
                    </div>
                )}
            </div>

            <SurveyRatingRespondentsModal
                drill={starDrillDown}
                rows={drillDownRows}
                onClose={() => setStarDrillDown(null)}
            />
        </div>
    );
}
