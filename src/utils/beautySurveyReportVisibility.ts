/**
 * Güzellik anket raporları: parametre kapalıysa veya anket yetkisi yoksa menüden gizlenir.
 * Yönetici de aynı kurala tabidir.
 */
import {
  isReportTabHiddenByParams,
  type ReportMenuParams,
} from '../services/reportMenuParamsService';

export const BEAUTY_SURVEY_REPORT_TAB_KEYS = [
  'beauty-survey-report',
  'beauty-survey-trend-report',
  'beauty-survey-staff-report',
  'beauty-survey-service-report',
  'beauty-survey-nps-report',
  'beauty-survey-comments-report',
] as const;

export type BeautySurveyReportTabKey = (typeof BEAUTY_SURVEY_REPORT_TAB_KEYS)[number];

const SURVEY_REPORT_KEY_SET = new Set<string>(BEAUTY_SURVEY_REPORT_TAB_KEYS);

export function isBeautySurveyReportTab(tabKey: string): boolean {
  return SURVEY_REPORT_KEY_SET.has(String(tabKey || ''));
}

export function canAccessBeautySurveyScreens(
  hasPermission: (module: string, action?: string) => boolean,
): boolean {
  return (
    hasPermission('beauty.surveys', 'READ')
    || hasPermission('beauty.surveys', 'EXECUTE')
  );
}

/** Anket raporu sekmesi menüde ve ekranda açık mı? */
export function isBeautySurveyReportVisible(
  tabKey: string,
  reportMenuParams: ReportMenuParams | undefined,
  canAccessSurveys: boolean,
): boolean {
  if (!isBeautySurveyReportTab(tabKey)) return true;
  if (!canAccessSurveys) return false;
  return !isReportTabHiddenByParams(tabKey, reportMenuParams);
}
