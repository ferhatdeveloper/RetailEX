import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Apple,
  Baby,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Loader2,
  RefreshCw,
  Save,
  Smile,
  Stethoscope,
  User,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { beautyService } from '../../../services/beautyService';
import { useBeautyStore } from '../store/useBeautyStore';
import { useClinicErpSpecialty } from '../context/ClinicErpSpecialtyContext';
import type { BeautyAppointment, BeautyAppointmentClinicalData, ClinicErpSpecialty } from '../../../types/beauty';
import { formatLocalYmd } from '../../../utils/dateLocal';
import { DentalChartScreen } from '../specialty/DentalChartScreen';
import { PhysioBodyScreen } from '../specialty/PhysioBodyScreen';
import { ObstetricsScreen } from '../specialty/ObstetricsScreen';
import { DietitianScreen } from '../specialty/DietitianScreen';
import { cn } from '../../ui/utils';

type DoctorAppointmentRow = {
  id: string;
  time: string;
  customerName: string;
  customerId: string;
  serviceName: string;
  status: string;
  duration: number;
  notes: string;
  clinicalData: BeautyAppointmentClinicalData | null;
};

function statusIcon(status: string) {
  switch (status.toLowerCase()) {
    case 'completed': return <CheckCircle2 className="w-4 h-4 text-emerald-600" />;
    case 'in_progress': return <Clock className="w-4 h-4 text-amber-600" />;
    case 'cancelled': return <XCircle className="w-4 h-4 text-red-500" />;
    case 'no_show': return <XCircle className="w-4 h-4 text-orange-500" />;
    default: return <Clock className="w-4 h-4 text-blue-500" />;
  }
}

function statusLabel(status: string, tm: (k: string) => string): string {
  switch (status.toLowerCase()) {
    case 'scheduled': return tm('bStatusScheduled');
    case 'confirmed': return tm('bStatusConfirmed');
    case 'pre_paid': return tm('bStatusPrePaid');
    case 'in_progress': return tm('bStatusInProgress');
    case 'completed': return tm('bStatusCompleted');
    case 'cancelled': return tm('bStatusCancelled');
    case 'no_show': return tm('bStatusNoShow');
    default: return status || '—';
  }
}

function specialtyIcon(specialty: ClinicErpSpecialty) {
  switch (specialty) {
    case 'dental': return Smile;
    case 'physiotherapy': return Activity;
    case 'obstetrics': return Baby;
    case 'dietitian': return Apple;
    default: return Stethoscope;
  }
}

function specialtyLabel(specialty: ClinicErpSpecialty, tm: (k: string) => string): string {
  switch (specialty) {
    case 'dental': return tm('bDoctorSpecialtyDental');
    case 'physiotherapy': return tm('bDoctorSpecialtyPhysio');
    case 'obstetrics': return tm('bDoctorSpecialtyObstetrics');
    case 'dietitian': return tm('bDoctorSpecialtyDietitian');
    default: return tm('bDoctorSpecialtyGeneral');
  }
}

export function DoctorScreen() {
  const { tm, language } = useLanguage();
  const { darkMode } = useTheme();
  const { specialty } = useClinicErpSpecialty();
  const { appointments, specialists, updateAppointment, loadAppointments } = useBeautyStore();
  
  const [selectedDate, setSelectedDate] = useState(() => formatLocalYmd(new Date()));
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [selectedAppointmentId, setSelectedAppointmentId] = useState<string | null>(null);
  const [examNotes, setExamNotes] = useState('');
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLoading(true);
    loadAppointments(selectedDate).finally(() => setLoading(false));
  }, [selectedDate, loadAppointments]);

  const filteredAppointments = useMemo((): DoctorAppointmentRow[] => {
    return appointments
      .filter((apt) => {
        const aptDate = apt.date || apt.appointment_date || '';
        if (!aptDate.startsWith(selectedDate)) return false;
        if (selectedStaffId && (apt.staff_id || apt.specialist_id) !== selectedStaffId) return false;
        return true;
      })
      .map((apt) => ({
        id: apt.id,
        time: (apt.time || apt.appointment_time || '').slice(0, 5),
        customerName: apt.customer_name || '—',
        customerId: apt.client_id || apt.customer_id || '',
        serviceName: apt.service_name || '—',
        status: apt.status || 'scheduled',
        duration: apt.duration || 0,
        notes: apt.notes || '',
        clinicalData: apt.clinical_data || null,
      }))
      .sort((a, b) => a.time.localeCompare(b.time));
  }, [appointments, selectedDate, selectedStaffId]);

  const selectedAppointment = useMemo(() => {
    if (!selectedAppointmentId) return null;
    return appointments.find((a) => a.id === selectedAppointmentId) || null;
  }, [appointments, selectedAppointmentId]);

  useEffect(() => {
    if (selectedAppointment) {
      setExamNotes(selectedAppointment.notes || '');
      setTreatmentPlan('');
    }
  }, [selectedAppointment]);

  const handleSelectAppointment = (id: string) => {
    setSelectedAppointmentId(id);
  };

  const handleSaveNotes = useCallback(async () => {
    if (!selectedAppointmentId) return;
    setSaving(true);
    try {
      await updateAppointment(selectedAppointmentId, { notes: examNotes });
    } finally {
      setSaving(false);
    }
  }, [selectedAppointmentId, examNotes, updateAppointment]);

  const handlePatchClinical = useCallback(
    async (patch: Partial<BeautyAppointmentClinicalData>) => {
      if (!selectedAppointmentId) return;
      const apt = appointments.find((a) => a.id === selectedAppointmentId);
      const prev = apt?.clinical_data || {};
      await updateAppointment(selectedAppointmentId, {
        clinical_data: { ...prev, ...patch } as BeautyAppointmentClinicalData,
      });
    },
    [selectedAppointmentId, appointments, updateAppointment],
  );

  const handleStartExam = useCallback(async () => {
    if (!selectedAppointmentId) return;
    await updateAppointment(selectedAppointmentId, { status: 'in_progress' as any });
  }, [selectedAppointmentId, updateAppointment]);

  const handleCompleteExam = useCallback(async () => {
    if (!selectedAppointmentId) return;
    await updateAppointment(selectedAppointmentId, { status: 'completed' as any });
  }, [selectedAppointmentId, updateAppointment]);

  const SpecialtyIcon = specialtyIcon(specialty);

  const renderClinicalTools = () => {
    if (!selectedAppointment) {
      return (
        <div className={cn(
          'flex flex-col items-center justify-center py-16 rounded-xl border',
          darkMode ? 'bg-gray-800 border-gray-700' : 'bg-slate-50 border-slate-200'
        )}>
          <Stethoscope className={cn('w-12 h-12 mb-3', darkMode ? 'text-slate-500' : 'text-slate-400')} />
          <p className={cn('text-lg font-medium', darkMode ? 'text-slate-400' : 'text-slate-500')}>
            {tm('bDoctorSelectPatient')}
          </p>
          <p className={cn('text-sm', darkMode ? 'text-slate-500' : 'text-slate-400')}>
            {tm('bDoctorSelectPatientHint')}
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {/* Patient Info Header */}
        <div className={cn(
          'flex items-center gap-4 p-4 rounded-xl border',
          darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
        )}>
          <div className={cn(
            'w-14 h-14 rounded-full flex items-center justify-center text-xl font-bold',
            darkMode ? 'bg-violet-900 text-violet-300' : 'bg-violet-100 text-violet-700'
          )}>
            {selectedAppointment.customer_name?.charAt(0).toUpperCase() || 'H'}
          </div>
          <div className="flex-1 min-w-0">
            <h3 className={cn('text-lg font-bold truncate', darkMode ? 'text-white' : 'text-slate-900')}>
              {selectedAppointment.customer_name || '—'}
            </h3>
            <p className={cn('text-sm', darkMode ? 'text-slate-400' : 'text-slate-600')}>
              {selectedAppointment.service_name} • {(selectedAppointment.time || selectedAppointment.appointment_time || '').slice(0, 5)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {selectedAppointment.status !== 'in_progress' && selectedAppointment.status !== 'completed' && (
              <button
                onClick={handleStartExam}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
              >
                <Stethoscope className="w-4 h-4" />
                {tm('bDoctorStartExam')}
              </button>
            )}
            {selectedAppointment.status === 'in_progress' && (
              <button
                onClick={handleCompleteExam}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
              >
                <CheckCircle2 className="w-4 h-4" />
                {tm('bDoctorCompleteExam')}
              </button>
            )}
          </div>
        </div>

        {/* Clinical Tool based on Specialty */}
        <div className={cn(
          'rounded-xl border overflow-hidden',
          darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
        )}>
          <div className={cn(
            'flex items-center gap-2 px-4 py-3 border-b',
            darkMode ? 'bg-gray-700 border-gray-600' : 'bg-slate-50 border-slate-200'
          )}>
            <SpecialtyIcon className="w-5 h-5 text-violet-600" />
            <span className={cn('font-semibold', darkMode ? 'text-white' : 'text-slate-900')}>
              {specialtyLabel(specialty, tm)}
            </span>
          </div>
          <div className="p-4">
            {specialty === 'dental' && (
              <DentalChartScreen
                compact
                showHeader={false}
                initialDental={selectedAppointment.clinical_data?.dental}
                onPersistDental={(dental) => handlePatchClinical({ dental })}
              />
            )}
            {specialty === 'physiotherapy' && (
              <PhysioBodyScreen
                embed
                initialActiveZone={selectedAppointment.clinical_data?.physiotherapy?.active_zone ?? null}
                onPersistZone={(zone) => handlePatchClinical({ physiotherapy: { active_zone: zone } })}
              />
            )}
            {specialty === 'obstetrics' && (
              <ObstetricsScreen
                embed
                initialWeeks={selectedAppointment.clinical_data?.obstetrics?.weeks}
                onPersistWeeks={(weeks) => handlePatchClinical({ obstetrics: { weeks } })}
              />
            )}
            {specialty === 'dietitian' && (
              <DietitianScreen
                embed
                initialKcal={selectedAppointment.clinical_data?.dietitian?.kcal}
                onPersistKcal={(kcal) => handlePatchClinical({ dietitian: { kcal } })}
              />
            )}
            {specialty === 'beauty_default' && (
              <div className={cn(
                'text-center py-8 text-sm',
                darkMode ? 'text-slate-400' : 'text-slate-500'
              )}>
                {tm('bDoctorNoClinicalTool')}
              </div>
            )}
          </div>
        </div>

        {/* Exam Notes */}
        <div className={cn(
          'rounded-xl border',
          darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
        )}>
          <div className={cn(
            'flex items-center justify-between gap-2 px-4 py-3 border-b',
            darkMode ? 'bg-gray-700 border-gray-600' : 'bg-slate-50 border-slate-200'
          )}>
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              <span className={cn('font-semibold', darkMode ? 'text-white' : 'text-slate-900')}>
                {tm('bDoctorExamNotes')}
              </span>
            </div>
            <button
              onClick={handleSaveNotes}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? tm('bSaving') : tm('bSave')}
            </button>
          </div>
          <div className="p-4">
            <textarea
              value={examNotes}
              onChange={(e) => setExamNotes(e.target.value)}
              placeholder={tm('bDoctorExamNotesPlaceholder')}
              rows={4}
              className={cn(
                'w-full px-3 py-2 rounded-lg border text-sm resize-none',
                darkMode
                  ? 'bg-gray-700 border-gray-600 text-white placeholder-slate-500'
                  : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
              )}
            />
          </div>
        </div>

        {/* Treatment Plan */}
        <div className={cn(
          'rounded-xl border',
          darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
        )}>
          <div className={cn(
            'flex items-center gap-2 px-4 py-3 border-b',
            darkMode ? 'bg-gray-700 border-gray-600' : 'bg-slate-50 border-slate-200'
          )}>
            <Stethoscope className="w-5 h-5 text-emerald-600" />
            <span className={cn('font-semibold', darkMode ? 'text-white' : 'text-slate-900')}>
              {tm('bDoctorTreatmentPlan')}
            </span>
          </div>
          <div className="p-4">
            <textarea
              value={treatmentPlan}
              onChange={(e) => setTreatmentPlan(e.target.value)}
              placeholder={tm('bDoctorTreatmentPlanPlaceholder')}
              rows={3}
              className={cn(
                'w-full px-3 py-2 rounded-lg border text-sm resize-none',
                darkMode
                  ? 'bg-gray-700 border-gray-600 text-white placeholder-slate-500'
                  : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
              )}
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={cn('flex flex-col h-full', darkMode ? 'bg-gray-900' : 'bg-slate-50')}>
      {/* Header */}
      <div className={cn(
        'flex flex-wrap items-center justify-between gap-4 px-4 py-3 border-b',
        darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
      )}>
        <div className="flex items-center gap-3">
          <div className={cn(
            'w-10 h-10 rounded-xl flex items-center justify-center',
            darkMode ? 'bg-violet-900' : 'bg-violet-100'
          )}>
            <Stethoscope className="w-5 h-5 text-violet-600" />
          </div>
          <div>
            <h1 className={cn('text-lg font-bold', darkMode ? 'text-white' : 'text-slate-900')}>
              {tm('bDoctorScreenTitle')}
            </h1>
            <p className={cn('text-xs', darkMode ? 'text-slate-400' : 'text-slate-500')}>
              {specialtyLabel(specialty, tm)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className={cn(
              'px-3 py-2 rounded-lg border text-sm font-medium',
              darkMode
                ? 'bg-gray-700 border-gray-600 text-white'
                : 'bg-white border-slate-200 text-slate-700'
            )}
          />
          <select
            value={selectedStaffId}
            onChange={(e) => setSelectedStaffId(e.target.value)}
            className={cn(
              'px-3 py-2 rounded-lg border text-sm font-medium',
              darkMode
                ? 'bg-gray-700 border-gray-600 text-white'
                : 'bg-white border-slate-200 text-slate-700'
            )}
          >
            <option value="">{tm('bDoctorAllStaff')}</option>
            {specialists.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <button
            onClick={() => loadAppointments(selectedDate)}
            disabled={loading}
            className={cn(
              'inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium',
              darkMode
                ? 'bg-gray-700 text-white hover:bg-gray-600'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            )}
          >
            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Panel - Appointments List */}
        <div className={cn(
          'w-80 shrink-0 border-r overflow-y-auto',
          darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
        )}>
          <div className={cn(
            'sticky top-0 px-4 py-3 border-b',
            darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-slate-200'
          )}>
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span className={cn('font-semibold text-sm', darkMode ? 'text-white' : 'text-slate-900')}>
                {tm('bDoctorTodayPatients')}
              </span>
              <span className={cn(
                'ml-auto px-2 py-0.5 rounded-full text-xs font-bold',
                darkMode ? 'bg-blue-900 text-blue-300' : 'bg-blue-100 text-blue-700'
              )}>
                {filteredAppointments.length}
              </span>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          ) : filteredAppointments.length === 0 ? (
            <div className={cn(
              'flex flex-col items-center justify-center py-12 px-4 text-center',
              darkMode ? 'text-slate-500' : 'text-slate-400'
            )}>
              <Users className="w-10 h-10 mb-2" />
              <p className="text-sm font-medium">{tm('bDoctorNoPatients')}</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-gray-700">
              {filteredAppointments.map((apt) => (
                <button
                  key={apt.id}
                  onClick={() => handleSelectAppointment(apt.id)}
                  className={cn(
                    'w-full flex items-center gap-3 px-4 py-3 text-left transition-colors',
                    selectedAppointmentId === apt.id
                      ? (darkMode ? 'bg-violet-900/50' : 'bg-violet-50')
                      : (darkMode ? 'hover:bg-gray-700' : 'hover:bg-slate-50')
                  )}
                >
                  <div className={cn(
                    'w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shrink-0',
                    darkMode ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                  )}>
                    {apt.customerName.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={cn(
                        'font-semibold text-sm truncate',
                        darkMode ? 'text-white' : 'text-slate-900'
                      )}>
                        {apt.customerName}
                      </span>
                      {statusIcon(apt.status)}
                    </div>
                    <p className={cn(
                      'text-xs truncate',
                      darkMode ? 'text-slate-400' : 'text-slate-500'
                    )}>
                      {apt.time} • {apt.serviceName}
                    </p>
                  </div>
                  <ChevronRight className={cn(
                    'w-4 h-4 shrink-0',
                    darkMode ? 'text-slate-500' : 'text-slate-400'
                  )} />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Panel - Clinical Tools */}
        <div className="flex-1 overflow-y-auto p-4">
          {renderClinicalTools()}
        </div>
      </div>
    </div>
  );
}
