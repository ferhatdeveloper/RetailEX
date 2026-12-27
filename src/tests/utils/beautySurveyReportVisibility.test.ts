import { describe, expect, it } from 'vitest';
import { defaultReportMenuParams } from '../../services/reportMenuParamsService';
import {
  BEAUTY_SURVEY_REPORT_TAB_KEYS,
  isBeautySurveyReportVisible,
} from '../../utils/beautySurveyReportVisibility';

describe('anket rapor görünürlüğü', () => {
  it('parametre kapalıysa yönetici de anket raporunu görmez', () => {
    const params = defaultReportMenuParams();
    for (const key of BEAUTY_SURVEY_REPORT_TAB_KEYS) {
      params[key] = false;
      expect(isBeautySurveyReportVisible(key, params, true)).toBe(false);
    }
  });

  it('parametre açık ve anket yetkisi varsa rapor görünür', () => {
    const params = defaultReportMenuParams();
    expect(isBeautySurveyReportVisible('beauty-survey-report', params, true)).toBe(true);
  });

  it('anket yetkisi yoksa parametre açık olsa da rapor gizlenir', () => {
    const params = defaultReportMenuParams();
    expect(isBeautySurveyReportVisible('beauty-survey-nps-report', params, false)).toBe(false);
  });

  it('anket raporu dışındaki sekmeyi bu kural gizlemez', () => {
    const params = defaultReportMenuParams();
    expect(isBeautySurveyReportVisible('beauty-service-report', params, false)).toBe(true);
  });
});
