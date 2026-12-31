import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Lock, User, CheckCircle, Store, MoreHorizontal, Grid3x3, Languages, AlertCircle, Building2, Settings as Gear, Loader2, ArrowRight, ArrowLeft, Maximize2, ShieldCheck, Shield, X as CloseIcon, Activity, ChevronRight, Terminal, Trash2, Download, Search, RotateCcw, Database, Save, RefreshCw, Moon, Sun, Server, Wand2 } from 'lucide-react';
import { HybridSyncPanel } from './HybridSyncPanel';
import { DeviceRegistrationForm } from './DeviceRegistrationForm';
import { logger, LogEntry } from '../../services/loggingService';
import type { User as UserType } from '../../core/types';
import { APP_VERSION } from '../../core/version';
import { REMOTE_PG_DEFAULTS, formatRemotePgEndpoint, DEFAULT_REMOTE_REST_URL } from '../../core/remotePgDefaults';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTheme } from '../../contexts/ThemeContext';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { NeonLogo } from '../ui/NeonLogo';
import { readNeonProductLineFromStorage } from '../../utils/neonProductLine';
import { isCapacitorNative, isCapacitorAndroid } from '../../utils/capacitorPlatform';
import { LanguageSelectionModal } from './LanguageSelectionModal';
import type {
  ConnectionProvider,
  ConnectionMode,
  HybridReadPreference,
  HybridSyncDirection,
  HybridSyncTransport,
} from '../../services/postgres';

interface LoginProps {
  onLogin: (user: UserType) => void;
}

const INFRA_PASS = "10021993";
const IT_PASS = "30031993";

import { supabase } from '../../utils/supabase/client';
import {
  parseSaaSOrCustomPostgrestUrl,
  buildSaaSTenantPostgrestUrl,
  DEFAULT_SAAS_TENANT_POSTGREST_ORIGIN,
} from '../../services/merkezTenantRegistry';
import {
  markForceSetupWizard,
  requestOpenSetupWizard,
} from '../../utils/setupWizardGate';
import { isTauriApp } from '../../utils/env';

const isProduction = import.meta.env.PROD;

/** firms.firm_nr ile aynı biçim (örn. 2 → 002) — tenant ön seçimi için */
function normalizeTenantFirmNr(v: string | number | undefined | null): string {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return '';
  return d.length <= 3 ? d.padStart(3, '0') : d;
}

export function Login({ onLogin }: LoginProps) {
  const { t, tm, language, setLanguage } = useLanguage();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [store, setStore] = useState('');
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showUserSearch, setShowUserSearch] = useState(false);
  const [showStoreSearch, setShowStoreSearch] = useState(false);
  const [showNumpad, setShowNumpad] = useState(false);
  const [showLanguageSelector, setShowLanguageSelector] = useState(false);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [setupFirmId, setSetupFirmId] = useState('');
  const [isSetupLoading, setIsSetupLoading] = useState(false);
  const [isEnteringFullSetup, setIsEnteringFullSetup] = useState(false);
  const [showCloudOrgFetch, setShowCloudOrgFetch] = useState(false);
  const [setupSuccessData, setSetupSuccessData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceGateStatus, setDeviceGateStatus] = useState<string | null>(null);
  const [loginStep, setLoginStep] = useState<'tenant' | 'credentials' | 'organization'>(() => {
    if (typeof window === 'undefined') return 'tenant';
    // DeskApp/portable: kurulum SetupWizard’da; Login’de bulut tenant adımı zorunlu değil
    if (isTauriApp()) return 'credentials';
    try {
      const rawCfg = localStorage.getItem('retailex_web_config');
      if (!rawCfg) return 'tenant';
      const cfg = JSON.parse(rawCfg) as {
        merkez_tenant_code?: string;
        remote_rest_url?: string;
      };
      if (String(cfg.merkez_tenant_code || '').trim()) return 'credentials';
      const rest = String(cfg.remote_rest_url || '').trim();
      if (rest && parseSaaSOrCustomPostgrestUrl(rest).kind === 'saas_single_slug') return 'credentials';
    } catch { /* ignore */ }
    return 'tenant';
  });
  const [showLogs, setShowLogs] = useState(false);
  const [systemLogs, setSystemLogs] = useState<LogEntry[]>([]);
  const [showDbSettings, setShowDbSettings] = useState(false);
  const [dbConfig, setDbConfig] = useState({
    host: '127.0.0.1',
    port: 5432,
    database: 'retailex_local',
    user: 'postgres',
    password: ''
  });
  /** Hibrit / online: uzak PostgreSQL (merkez PG) — REMOTE_CONFIG / remote-pg.defaults.json */
  const [remoteDbConfig, setRemoteDbConfig] = useState({
    host: REMOTE_PG_DEFAULTS.host,
    port: REMOTE_PG_DEFAULTS.port,
    database: REMOTE_PG_DEFAULTS.database,
    user: REMOTE_PG_DEFAULTS.user,
    password: REMOTE_PG_DEFAULTS.password,
  });
  const [connectionProvider, setConnectionProvider] = useState<ConnectionProvider>('rest_api');
  const [remoteRestUrl, setRemoteRestUrl] = useState<string>(DEFAULT_REMOTE_REST_URL);
  /** Veritabanı modalı: RetailEX bulutunda yalnızca server segmenti vs tam URL */
  const [tenantPostgrestEntryMode, setTenantPostgrestEntryMode] = useState<'retailex_cloud' | 'custom_url'>(
    'retailex_cloud',
  );
  const [tenantPostgrestSlug, setTenantPostgrestSlug] = useState('');
  /** Tauri: online = uzak PG, offline/hybrid = bu formdaki host (yerel veya LAN) */
  const [dbConnectionMode, setDbConnectionMode] = useState<ConnectionMode>('hybrid');
  const [hybridReadPreference, setHybridReadPreference] = useState<HybridReadPreference>('local_first');
  const [hybridSyncDirection, setHybridSyncDirection] = useState<HybridSyncDirection>('local_to_remote');
  const [hybridSyncIntervalSec, setHybridSyncIntervalSec] = useState(8);
  const [hybridSyncTransport, setHybridSyncTransport] = useState<HybridSyncTransport>('both');
  const [isDbTestLoading, setIsDbTestLoading] = useState(false);
  const [isHybridSyncLoading, setIsHybridSyncLoading] = useState(false);
  /** Veritabanı modalında test sonucu (toast’a ek; ekranda kalıcı) */
  const [dbTestFeedback, setDbTestFeedback] = useState<
    | null
    | {
        phase: 'loading' | 'ok' | 'err';
        title: string;
        detail?: string;
        /** Hangi hedef denendi (örn. uzak host:port/db) */
        target: string;
      }
  >(null);
  /** Veritabanı modalı: adım adım sihirbaz (uzun scroll yerine) */
  const [dbSettingsStep, setDbSettingsStep] = useState(0);
  type DbSettingsWizardStepId = 'mode' | 'local_pg' | 'remote_pg' | 'postgrest' | 'sync' | 'single_pg';
  const dbSettingsWizardSteps = useMemo((): { id: DbSettingsWizardStepId; label: string }[] => {
    const steps: { id: DbSettingsWizardStepId; label: string }[] = [
      { id: 'mode', label: tm('loginStepMode') },
    ];
    if (dbConnectionMode === 'hybrid') {
      steps.push({ id: 'local_pg', label: tm('loginStepLocal') });
      steps.push({ id: 'postgrest', label: 'REST' });
      steps.push({ id: 'sync', label: tm('loginStepSync') });
    } else if (connectionProvider === 'rest_api') {
      steps.push({ id: 'postgrest', label: 'PostgREST' });
    } else {
      steps.push({ id: 'single_pg', label: 'PostgreSQL' });
    }
    return steps;
  }, [dbConnectionMode, connectionProvider, tm]);
  const currentDbSettingsStepId =
    dbSettingsWizardSteps[Math.min(dbSettingsStep, dbSettingsWizardSteps.length - 1)]?.id ?? 'mode';

  const { login: authLogin } = useAuth();
  const navigate = useNavigate();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [rtlMode, setRtlMode] = useState(false);
  const [activeOrgTab, setActiveOrgTab] = useState<'firm' | 'database'>('firm');
  const [showFactoryResetModal, setShowFactoryResetModal] = useState(false);
  /** Varsayılan kapalı: C:\RetailEX silinsin mi */
  const [factoryResetDeleteCRetailex, setFactoryResetDeleteCRetailex] = useState(false);

  const [firms, setFirms] = useState<any[]>([]);
  const [selectedFirmNr, setSelectedFirmNr] = useState<string>('');
  const [showFirmSearch, setShowFirmSearch] = useState(false);
  const [loadingFirms, setLoadingFirms] = useState(false);
  const [stores, setStores] = useState<any[]>([]);
  const [loadingStores, setLoadingStores] = useState(false);

  const { darkMode, toggleDarkMode } = useTheme();

  const applyRemoteRestUrlToTenantInputs = (rest: string) => {
    const p = parseSaaSOrCustomPostgrestUrl(rest);
    if (p.kind === 'saas_single_slug') {
      setTenantPostgrestEntryMode('retailex_cloud');
      setTenantPostgrestSlug(p.slug);
    } else {
      setTenantPostgrestEntryMode('custom_url');
      setTenantPostgrestSlug('');
    }
  };

  const isTenantResolvedForWeb = () => {
    if (typeof window === 'undefined') return true;
    try {
      if (localStorage.getItem('exretail_firma_donem_configured') === 'true') return true;
      const rawCfg = localStorage.getItem('retailex_web_config');
      if (!rawCfg) return false;
      const cfg = JSON.parse(rawCfg) as {
        merkez_tenant_code?: string;
        merkez_tenant_id?: string;
        remote_rest_url?: string;
      };
      if (String(cfg.merkez_tenant_code || '').trim() || String(cfg.merkez_tenant_id || '').trim()) {
        return true;
      }
      const rest = String(cfg.remote_rest_url || '').trim();
      return rest.length > 0 && parseSaaSOrCustomPostgrestUrl(rest).kind === 'saas_single_slug';
    } catch {
      return false;
    }
  };

  useEffect(() => {
    // DeskApp: modül yüklenirken tenant adımında kalmışsa kimlik adımına al
    if (isTauriApp()) {
      setLoginStep((step) => (step === 'tenant' ? 'credentials' : step));
    }

    // Web production akışında tenant_registry uygulanmadan firma/kullanıcı sorgusu başlatma.
    if (!isTauriApp() && isProduction && !isTenantResolvedForWeb()) {
      return;
    }
    loadFirms();
    loadUsers();

    // Load existing configuration to persist license display
    const loadCurrentConfig = async () => {
      let config: any = null;
      if (isTauriApp()) {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          config = await invoke('get_app_config');
        } catch (e) { }
      } else {
        const saved = localStorage.getItem('retailex_web_config');
        if (saved) {
          try {
            config = JSON.parse(saved);
          } catch (e) { }
        }
      }

      if (config && config.is_configured) {
        setSetupSuccessData(config);
      }
    };
    loadCurrentConfig();

    // Subscribe to logs
    const unsubscribe = logger.subscribe((newLog) => {
      setSystemLogs(logger.getLogs());
    });
    setSystemLogs(logger.getLogs());

    const savedUser = localStorage.getItem('retailos_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        setUsername(parsed.username || '');
        setRememberMe(true);
      } catch (e) { }
    }

    // Auto-prompt Setup on Web / Mobile if not configured
    const isConfiguredFromStorage = localStorage.getItem('exretail_firma_donem_configured') === 'true';
    const hasWebConfig = !!localStorage.getItem('retailex_web_config');
    const isMobileNative = !isTauriApp() && isCapacitorNative();

    // DeskApp: App.tsx yanlışlıkla Login'e düştüyse siyah SetupWizard'a geç (mavi UUID modal değil)
    // ÖNEMLİ: Tauri'de her mount'ta config.db'nin gerçek is_configured durumunu kontrol et.
    // Sadece localStorage flag'ine güvenmek, eski/bozuk config.db + flag=true senaryosunda
    // kullanıcıyı online girişe zorlar; wizard otomatik açılmalı.
    if (isTauriApp()) {
      void (async () => {
        let needWizard = !isConfiguredFromStorage;
        if (!needWizard) {
          // Flag true olsa bile Rust config.db'ye sor — bozuk/yanlış cache'i ez
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            const cfg: any = await invoke('get_app_config');
            if (cfg?.is_configured === true) {
              // config.db onaylıyor → Login normal devam
              localStorage.setItem('exretail_firma_donem_configured', 'true');
              return;
            }
            // config.db "yapılandırılmadı" diyor → flag yalan, wizard gerekli
            needWizard = true;
          } catch {
            // config.db yok / erişilemez → flag'e güvenme, wizard tetikle
            needWizard = true;
          }
        }
        if (needWizard) {
          requestOpenSetupWizard();
        }
      })();
    }

    // Android/iOS ilk kurulum: REST (PostgREST) bağlantı sihirbazını aç
    if (isMobileNative && !isConfiguredFromStorage && !hasWebConfig) {
      setConnectionProvider('rest_api');
      setDbConnectionMode('online');
      setShowDbSettings(true);
    }

    // Load DB Settings for the quick modal
    import('../../services/postgres').then(({ LOCAL_CONFIG, REMOTE_CONFIG, DB_SETTINGS }) => {
      setDbConfig({
        host: LOCAL_CONFIG.host,
        port: LOCAL_CONFIG.port,
        database: LOCAL_CONFIG.database,
        user: LOCAL_CONFIG.user,
        password: LOCAL_CONFIG.password
      });
      setRemoteDbConfig({
        host: REMOTE_CONFIG.host,
        port: REMOTE_CONFIG.port,
        database: REMOTE_CONFIG.database,
        user: REMOTE_CONFIG.user,
        password: REMOTE_CONFIG.password,
      });
      setConnectionProvider(DB_SETTINGS.connectionProvider);
      const restLoaded = DB_SETTINGS.remoteRestUrl || '';
      setRemoteRestUrl(restLoaded || DEFAULT_REMOTE_REST_URL);
      applyRemoteRestUrlToTenantInputs(restLoaded);
      setDbConnectionMode(DB_SETTINGS.activeMode);
      setHybridReadPreference(DB_SETTINGS.hybridReadPreference);
      setHybridSyncDirection(DB_SETTINGS.hybridSyncDirection);
      setHybridSyncIntervalSec(DB_SETTINGS.hybridSyncIntervalSec ?? 8);
      setHybridSyncTransport(DB_SETTINGS.hybridSyncTransport ?? 'both');
    });
  }, []);

  // Modal açılınca güncel modu tekrar oku (Yönetim’den değişmiş olabilir)
  useEffect(() => {
    if (!showDbSettings) return;
    import('../../services/postgres').then(({ LOCAL_CONFIG, REMOTE_CONFIG, DB_SETTINGS }) => {
      setDbConnectionMode(DB_SETTINGS.activeMode);
      const provider =
        DB_SETTINGS.activeMode === 'hybrid' ? 'rest_api' : DB_SETTINGS.connectionProvider;
      setConnectionProvider(provider);
      const restLoaded = DB_SETTINGS.remoteRestUrl || '';
      setRemoteRestUrl(restLoaded || DEFAULT_REMOTE_REST_URL);
      applyRemoteRestUrlToTenantInputs(restLoaded);
      setHybridReadPreference(DB_SETTINGS.hybridReadPreference);
      setHybridSyncDirection(DB_SETTINGS.hybridSyncDirection);
      setHybridSyncIntervalSec(DB_SETTINGS.hybridSyncIntervalSec ?? 8);
      setHybridSyncTransport(DB_SETTINGS.hybridSyncTransport ?? 'both');
      setDbConfig({
        host: LOCAL_CONFIG.host,
        port: LOCAL_CONFIG.port,
        database: LOCAL_CONFIG.database,
        user: LOCAL_CONFIG.user,
        password: LOCAL_CONFIG.password
      });
      setRemoteDbConfig({
        host: REMOTE_CONFIG.host,
        port: REMOTE_CONFIG.port,
        database: REMOTE_CONFIG.database,
        user: REMOTE_CONFIG.user,
        password: REMOTE_CONFIG.password,
      });
      setDbTestFeedback(null);
      const postgrestStepIdx = dbSettingsWizardSteps.findIndex((s) => s.id === 'postgrest');
      const openOnRest =
        !isTauriApp() &&
        isCapacitorNative() &&
        !restLoaded.trim() &&
        postgrestStepIdx >= 0;
      setDbSettingsStep(openOnRest ? postgrestStepIdx : 0);
    });
  }, [showDbSettings]);

  useEffect(() => {
    setDbSettingsStep((prev) => Math.min(prev, Math.max(0, dbSettingsWizardSteps.length - 1)));
  }, [dbSettingsWizardSteps.length]);

  useEffect(() => {
    if (selectedFirmNr) {
      loadStores(selectedFirmNr);
      localStorage.setItem('exretail_selected_firma_id', selectedFirmNr);
    }
  }, [selectedFirmNr]);

  const loadFirms = async () => {
    try {
      if (!isTauriApp() && isProduction && !isTenantResolvedForWeb()) {
        setFirms([]);
        return;
      }
      setLoadingFirms(true);
      const { DB_SETTINGS } = await import('../../services/postgres');

      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        try {
          const { postgrest } = await import('../../services/api/postgrestClient');
          const rows = await postgrest.get(
            '/firms',
            { select: '*', order: 'firm_nr.asc' },
            { schema: 'public' }
          );
          const safeRows: any[] = Array.isArray(rows) ? rows : [];
          setFirms(safeRows.filter((f) => f.is_active !== false && f.is_active !== 0));
          if (safeRows.length > 0) {
            const active = safeRows.filter((f) => f.is_active !== false && f.is_active !== 0);
            const pool = active.length > 0 ? active : safeRows;
            const lastFirm = localStorage.getItem('exretail_selected_firma_id');
            const next = (lastFirm && pool.find(f => f.firm_nr === lastFirm)) ? lastFirm : pool[0].firm_nr;
            if (next) setSelectedFirmNr(next);
          }
          return;
        } catch (restErr: any) {
          console.warn('[Login] PostgREST /firms failed, fallback to SQL:', restErr?.message || restErr);
          // Bazı tenant DB'lerinde public.firms yerine prefixli firm tabloları kullanılıyor.
          // Bu durumda postgres.query SQL rewrite ile doğru tabloya yönlendirir.
          const { postgres } = await import('../../services/postgres');
          const result = await postgres.query(`SELECT * FROM firms ORDER BY firm_nr ASC`, []);
          const rows = ((result.rows || []) as any[]).filter((f) => f.is_active !== false && f.is_active !== 0);
          setFirms(rows as any[]);
          if (rows.length > 0) {
            const lastFirm = localStorage.getItem('exretail_selected_firma_id');
            if (lastFirm && (rows as any[]).find((f: any) => f.firm_nr === lastFirm)) {
              setSelectedFirmNr(lastFirm);
            } else {
              setSelectedFirmNr((rows as any[])[0].firm_nr);
            }
          }
          return;
        }
      }

      const { postgres } = await import('../../services/postgres');
      const result = await postgres.query(`SELECT * FROM firms ORDER BY firm_nr ASC`, []);
      const rows = ((result.rows || []) as any[]).filter((f) => f.is_active !== false && f.is_active !== 0);
      setFirms(rows);
      
      if (rows.length > 0) {
        const lastFirm = localStorage.getItem('exretail_selected_firma_id');
        if (lastFirm && rows.find(f => f.firm_nr === lastFirm)) {
          setSelectedFirmNr(lastFirm);
        } else {
          setSelectedFirmNr(rows[0].firm_nr);
        }
      }
    } catch (error) {
      console.error('Firms load error:', error);
    } finally {
      setLoadingFirms(false);
    }
  };

  const [dbUsers, setDbUsers] = useState<any[]>([]);
  const loadUsers = async () => {
    try {
      if (!isTauriApp() && isProduction && !isTenantResolvedForWeb()) {
        setDbUsers([]);
        return;
      }
      const { DB_SETTINGS } = await import('../../services/postgres');
      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        try {
          const { postgrest } = await import('../../services/api/postgrestClient');
          const rows = await postgrest.get(
            '/users',
            {
              select: 'username,full_name,role',
              is_active: 'eq.true',
              order: 'full_name.asc',
            },
            { schema: 'public' }
          );
          setDbUsers(
            (Array.isArray(rows) ? rows : []).map((r: any) => ({
              username: r.username,
              fullName: r.full_name,
              role: r.role,
            }))
          );
        } catch {
          // PostgREST tarafında users tablosu/rule erişimi yoksa login autocomplete'i sessizce boş bırak.
          setDbUsers([]);
        }
        return;
      }
      const { postgres } = await import('../../services/postgres');
      // Önce public.users (Kullanıcı Yönetimi) — garson vb. tüm tanımlı kullanıcılar burada
      try {
        const result = await postgres.query(
          `SELECT u.username, u.full_name AS "fullName", COALESCE(r.name, u.role) AS role
           FROM public.users u
           LEFT JOIN public.roles r ON r.id = u.role_id
           WHERE u.is_active = true
           ORDER BY u.full_name ASC`,
          []
        );
        if (result.rows && result.rows.length > 0) {
          setDbUsers(result.rows);
          return;
        }
      } catch (_) {
        // public.users yoksa veya hata varsa auth.users'a düş
      }
      // Fallback: auth.users (eski / Supabase auth)
      const authResult = await postgres.query(
        `SELECT 
            raw_user_meta_data->>'username' as username, 
            raw_user_meta_data->>'full_name' as "fullName", 
            raw_user_meta_data->>'role' as role 
         FROM auth.users 
         ORDER BY raw_user_meta_data->>'full_name' ASC`,
        []
      );
      setDbUsers(authResult.rows || []);
    } catch (e) {
      console.error('Failed to load users for login:', e);
    }
  };

  /** Gerçek SetupWizard: fabrika sıfırlama ile aynı — kaydet + force + yenile (event yarışına güvenme) */
  const enterDesktopSetupWizard = async () => {
    if (isEnteringFullSetup) return;
    setIsEnteringFullSetup(true);
    try {
      if (isTauriApp()) {
        toast.success(tm('loginWizardOpening'));
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          let current: Record<string, unknown> = {};
          try {
            current = (await invoke('get_app_config')) as Record<string, unknown>;
          } catch {
            current = {};
          }
          await invoke('save_app_config', {
            config: {
              ...current,
              is_configured: false,
            },
          });
        } catch (saveErr) {
          console.warn('enterDesktopSetupWizard save_app_config:', saveErr);
        }
        setShowSetupWizard(false);
        markForceSetupWizard();
        // Event’e güvenme — Login’de kalıyordu; yenileme force bayrağı ile SetupWizard açar
        window.location.reload();
        return;
      }

      try {
        const raw = localStorage.getItem('retailex_web_config');
        const prev = raw ? JSON.parse(raw) : {};
        localStorage.setItem(
          'retailex_web_config',
          JSON.stringify({ ...prev, is_configured: false }),
        );
      } catch {
        localStorage.removeItem('retailex_web_config');
      }
      setShowSetupWizard(false);
      setShowDbSettings(true);
      setIsEnteringFullSetup(false);
      toast.message(tm('loginContinueDbSettings'));
    } catch (err: any) {
      console.error('enterDesktopSetupWizard failed:', err);
      toast.error(tm('loginWizardOpenFailed') + (err?.message || String(err)));
      setIsEnteringFullSetup(false);
    }
  };

  const handleSetup = async () => {
    if (!setupFirmId.trim()) {
      toast.error(tm('loginEnterFirmId'));
      return;
    }

    try {
      setIsSetupLoading(true);

      // 1. Fetch from Supabase using firma_id
      const { data, error } = await supabase
        .from('firmalar')
        .select('*')
        .eq('firma_id', setupFirmId.trim())
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error(tm('loginFirmNotFound'));

      // 2. Fetch current config to preserve other fields
      let currentConfig: any = {};

      if (isTauriApp()) {
        const { invoke } = await import('@tauri-apps/api/core');
        currentConfig = await invoke('get_app_config');
      } else {
        const saved = localStorage.getItem('retailex_web_config');
        if (saved) currentConfig = JSON.parse(saved);
      }

      // 3. Prepare Updated Config from connection_config
      const conn = data.connection_config || {};
      const updatedConfig = {
        ...currentConfig,
        is_configured: true,
        db_mode: "hybrid",
        remote_db: formatRemotePgEndpoint(
          conn.host || REMOTE_PG_DEFAULTS.host,
          conn.port || REMOTE_PG_DEFAULTS.port,
          conn.database || REMOTE_PG_DEFAULTS.database,
        ),
        pg_remote_user: conn.username || REMOTE_PG_DEFAULTS.user,
        pg_remote_pass: conn.password || REMOTE_PG_DEFAULTS.password,
        erp_firm_nr: data.firma_id,
        terminal_name: data.firma_adi || '',
        // License Info (User Rights & Expiry)
        license_expiry: data.license_expiry || data.lisans_bitis || '2026-12-31',
        max_users: data.max_users || data.kullanici_hakki || 5,
      };

      // 4. Save to Local Backend (Tauri) or LocalStorage (Web)
      if (isTauriApp()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('save_app_config', { config: updatedConfig });
      } else {
        localStorage.setItem('retailex_web_config', JSON.stringify(updatedConfig));
        localStorage.setItem('exretail_firma_donem_configured', 'true');
      }

      // 5. Re-initialize Postgres Service with new config
      const { initializeFromSQLite } = await import('../../services/postgres');
      await initializeFromSQLite();
      const { ensureTenantDatabaseFromRegistry } = await import('../../services/postgres');
      await ensureTenantDatabaseFromRegistry();

      toast.success(tm('loginFirmConfigDone'));
      setSetupSuccessData(updatedConfig);
      // setShowSetupWizard(false); // Hide the input modal but keep the success view

      // 6. Force reload to apply new settings in some contexts, or just let state handle it
      if (isTauriApp()) {
        setTimeout(() => window.location.reload(), 1500);
      } else {
        // In web, we might not need a full reload if Postgres service is re-initialized
        // But for stability, a quick reload is safer
        setTimeout(() => window.location.reload(), 800);
      }

    } catch (err: any) {
      console.error('Setup failed:', err);
      toast.error(tm('loginResetFailed') + err);
    } finally {
      setIsSetupLoading(false);
    }
  };

  const executeFactoryReset = async (deleteCRetailexFolder: boolean) => {
    try {
      if (isTauriApp()) {
        const { removeRetailexWindowsServicesIfTauri, deleteCRetailexFolderIfTauri } = await import('../../utils/env');
        const svc = await removeRetailexWindowsServicesIfTauri();
        if (!svc.ok) {
          console.warn('[Fabrika sıfırlama] Windows hizmetleri kaldırılamadı:', svc.detail);
        }
        if (deleteCRetailexFolder) {
          const del = await deleteCRetailexFolderIfTauri();
          if (!del.ok) {
            toast.error(tm('loginDeleteCRetailExFailed') + (del.detail || ''));
          } else if (del.detail) {
            toast.success(del.detail);
          }
        }
      }
      // 1. Reset Backend Config
      const defaultConfig = {
        is_configured: false,
        db_mode: "hybrid",
        local_db: "localhost:5432/retailex_local",
        remote_db: "127.0.0.1:5432/retailex_local",
        terminal_name: "",
        store_id: "001",
        erp_firm_nr: "001",
        erp_period_nr: "01",
        erp_method: "mssql",
        erp_host: "localhost",
        erp_user: "",
        erp_pass: "",
        erp_db: "LOGO_DB",
        pg_local_user: "postgres",
        pg_local_pass: "Yq7xwQpt6c",
        pg_remote_user: "postgres",
        pg_remote_pass: "Yq7xwQpt6c",
        system_type: "retail",
        selected_firms: ["001"],
        central_api_url: "https://api.retailex.com/sync",
        central_ws_url: "wss://api.retailex.com/ws",
        role: "terminal",
        device_id: "",
        backup_config: {
          enabled: false,
          daily_backup: false,
          hourly_backup: false,
          periodic_min: 0,
          backup_path: "C:\\RetailEx\\Backups",
          last_run: null
        }
      };

      if (isTauriApp()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('save_app_config', { config: defaultConfig });
      } else {
        localStorage.setItem('retailex_web_config', JSON.stringify(defaultConfig));
        localStorage.removeItem('exretail_firma_donem_configured');
      }

      // 2. Clear LocalStorage
      localStorage.clear();
      markForceSetupWizard();

      // 3. Reload — App force bayrağı ile SetupWizard
      window.location.reload();
    } catch (err) {
      console.error('Reset failed:', err);
      toast.error(tm('loginResetFailed') + err);
    }
  };

  // handleMigrateUsers removed - public.users is gone.

  /** Kaydetmeden önce: PostgREST URL veya bu modal formundaki PostgreSQL alanları (kayıtlı uzak/online ayrımı yok). */
  const fmtPgTarget = (h: string, p: number, d: string) => `${h}:${p}/${d}`;

  const handleTestPostgrestEndpoint = async () => {
    const { testPostgrestUrl } = await import('../../services/postgres');
    const url = (remoteRestUrl || '').trim() || '(boş URL)';
    setDbTestFeedback({
      phase: 'loading',
      title: tm('loginPostgrestTrying'),
      target: url,
    });
    const pr = await testPostgrestUrl(remoteRestUrl);
    if (pr.connected) {
      const normalizedHint =
        pr.baseUrl && pr.baseUrl !== url && url !== '(boş URL)'
          ? `Port otomatik eklendi: ${pr.baseUrl}`
          : undefined;
      const msg = `Erişilebilir (HTTP ${pr.httpStatus ?? '—'})`;
      setDbTestFeedback({
        phase: 'ok',
        title: msg,
        detail: normalizedHint || pr.baseUrl,
        target: pr.baseUrl,
      });
      if (pr.baseUrl && pr.baseUrl !== (remoteRestUrl || '').trim()) {
        setRemoteRestUrl(pr.baseUrl);
      }
      toast.success(tm('loginPostgrestPrefix') + msg, { description: normalizedHint || pr.baseUrl });
    } else {
      setDbTestFeedback({
        phase: 'err',
        title: pr.error || tm('loginPostgrestNoResponse'),
        detail: pr.baseUrl && pr.baseUrl !== url ? `Denenen: ${pr.baseUrl}` : undefined,
        target: pr.baseUrl || url,
      });
      toast.error(pr.error || tm('loginPostgrestUnreachable'), { description: pr.baseUrl, duration: 8000 });
    }
  };

  const handleTestPostgresEndpointCfg = async (
    cfg: { host: string; port: number; database: string; user: string; password: string },
    titlePrefix: string
  ) => {
    const { testPostgresEndpoint } = await import('../../services/postgres');
    const targetStr = fmtPgTarget(cfg.host, cfg.port, cfg.database);
    setDbTestFeedback({
      phase: 'loading',
      title: `${titlePrefix} deneniyor…`,
      target: targetStr,
    });
    const res = await testPostgresEndpoint(cfg);
    if (res.connected) {
      const ver = (res.version || '').slice(0, 200);
      const onlineHint =
        isTauriApp() && dbConnectionMode === 'online'
          ? ' Online modda oturum açıkken sorgular kayıtlı uzak sunucuya gidebilir; bu formu merkez adresiyle doldurup Kaydedin veya Hybrid/Offline kullanın.'
          : '';
      setDbTestFeedback({
        phase: 'ok',
        title: `${titlePrefix}: bağlantı başarılı`,
        detail: ver ? `${ver}${onlineHint}` : onlineHint || undefined,
        target: targetStr,
      });
      toast.success(`${titlePrefix}${tm('loginConnSuccessSuffix')}`, { description: ver || targetStr });
    } else {
      setDbTestFeedback({
        phase: 'err',
        title: res.error || tm('loginConnFailed'),
        detail:
          isTauriApp() && dbConnectionMode === 'online'
            ? tm('loginOnlineHybridHint')
            : undefined,
        target: targetStr,
      });
      toast.error(res.error || tm('loginConnFailed'), { description: targetStr });
    }
  };

  const handleTestDbConnection = async () => {
    setIsDbTestLoading(true);
    try {
      if (dbConnectionMode === 'hybrid') {
        if (connectionProvider === 'rest_api') {
          await handleTestPostgrestEndpoint();
        } else {
          await handleTestPostgresEndpointCfg(
            {
              host: dbConfig.host,
              port: dbConfig.port,
              database: dbConfig.database,
              user: dbConfig.user,
              password: dbConfig.password,
            },
            tm('loginLocalPg')
          );
        }
        return;
      }

      if (connectionProvider === 'rest_api') {
        await handleTestPostgrestEndpoint();
        return;
      }

      await handleTestPostgresEndpointCfg(
        {
          host: dbConfig.host,
          port: dbConfig.port,
          database: dbConfig.database,
          user: dbConfig.user,
          password: dbConfig.password,
        },
        'PostgreSQL'
      );
    } catch (e: any) {
      const msg = e?.message || String(e);
      setDbTestFeedback({
        phase: 'err',
        title: tm('loginTestError'),
        detail: msg,
        target:
          connectionProvider === 'rest_api'
            ? remoteRestUrl
            : fmtPgTarget(dbConfig.host, dbConfig.port, dbConfig.database),
      });
      toast.error(tm('loginTestFailed') + msg);
    } finally {
      setIsDbTestLoading(false);
    }
  };

  const handleTestRemotePgConnection = async () => {
    setIsDbTestLoading(true);
    try {
      await handleTestPostgresEndpointCfg(
        {
          host: remoteDbConfig.host,
          port: remoteDbConfig.port,
          database: remoteDbConfig.database,
          user: remoteDbConfig.user,
          password: remoteDbConfig.password,
        },
        tm('loginRemotePgLan')
      );
    } catch (e: any) {
      const msg = e?.message || String(e);
      setDbTestFeedback({
        phase: 'err',
        title: tm('loginRemotePgTestError'),
        detail: msg,
        target: fmtPgTarget(remoteDbConfig.host, remoteDbConfig.port, remoteDbConfig.database),
      });
      toast.error(tm('loginRemotePgTest') + msg);
    } finally {
      setIsDbTestLoading(false);
    }
  };

  const handleTestHybridLocalPg = async () => {
    setIsDbTestLoading(true);
    try {
      await handleTestPostgresEndpointCfg(
        {
          host: dbConfig.host,
          port: dbConfig.port,
          database: dbConfig.database,
          user: dbConfig.user,
          password: dbConfig.password,
        },
        tm('loginLocalPg')
      );
    } catch (e: any) {
      const msg = e?.message || String(e);
      setDbTestFeedback({
        phase: 'err',
        title: tm('loginLocalPgTestError'),
        detail: msg,
        target: fmtPgTarget(dbConfig.host, dbConfig.port, dbConfig.database),
      });
      toast.error(tm('loginLocalPgTest') + msg);
    } finally {
      setIsDbTestLoading(false);
    }
  };

  const handleTestHybridPostgrest = async () => {
    setIsDbTestLoading(true);
    try {
      await handleTestPostgrestEndpoint();
    } catch (e: any) {
      const msg = e?.message || String(e);
      setDbTestFeedback({
        phase: 'err',
        title: tm('loginPostgrestTestError'),
        detail: msg,
        target: remoteRestUrl,
      });
      toast.error(tm('loginPostgrestTest') + msg);
    } finally {
      setIsDbTestLoading(false);
    }
  };

  const handleHybridSyncNow = async () => {
    setIsHybridSyncLoading(true);
    try {
      const { postgres } = await import('../../services/postgres');
      const r = await postgres.sync({
        mode: dbConnectionMode,
        hybridSyncDirection,
      });
      if (!r.success) {
        toast.error(r.message || tm('loginSyncStartFailed'));
        return;
      }
      const detail =
        r.totalSynced != null && r.totalSynced > 0
          ? `Eşlenen kayıt: ${r.totalSynced}`
          : r.direction
            ? `Yön: ${r.direction}`
            : undefined;
      if (r.totalSynced != null && r.totalSynced > 0) {
        toast.success(r.message || tm('loginSyncDone'), detail ? { description: detail } : undefined);
      } else {
        toast.info(r.message || tm('loginSyncNoPending'), detail ? { description: detail } : undefined);
      }
    } catch (e: any) {
      toast.error(tm('loginSyncError') + (e?.message || String(e)));
    } finally {
      setIsHybridSyncLoading(false);
    }
  };

  const openDbSettingsAtPostgrest = () => {
    setShowDbSettings(true);
    const idx = dbSettingsWizardSteps.findIndex((s) => s.id === 'postgrest');
    setDbSettingsStep(idx >= 0 ? idx : 0);
    applyRemoteRestUrlToTenantInputs(remoteRestUrl);
  };

  const handleSaveDbSettings = async () => {
    try {
      const { updateConfigs, initializeFromSQLite, normalizeStoredRemoteRestUrl } = await import(
        '../../services/postgres'
      );
      const { persistTenantFieldsFromRestUrl } = await import('../../services/merkezTenantRegistry');
      const restUrlToSave = normalizeStoredRemoteRestUrl(remoteRestUrl);
      if (restUrlToSave !== (remoteRestUrl || '').trim()) {
        setRemoteRestUrl(restUrlToSave);
      }
      await updateConfigs({
        local: {
          host: dbConfig.host,
          port: dbConfig.port,
          database: dbConfig.database,
          user: dbConfig.user,
          password: dbConfig.password,
          isConfigured: true
        },
        remote: {
          host: remoteDbConfig.host,
          port: remoteDbConfig.port,
          database: remoteDbConfig.database,
          user: remoteDbConfig.user,
          password: remoteDbConfig.password,
        },
        settings: {
          activeMode: dbConnectionMode,
          connectionProvider: dbConnectionMode === 'hybrid' ? 'rest_api' : connectionProvider,
          remoteRestUrl: restUrlToSave,
          hybridReadPreference,
          hybridSyncDirection,
          hybridSyncIntervalSec,
          hybridSyncTransport,
          merkezTenantCode: tenantPostgrestSlug.trim() || undefined,
        }
      });

      const tenantResult = await persistTenantFieldsFromRestUrl(restUrlToSave, {
        forTauri: isTauriApp(),
        preserveDbMode: dbConnectionMode,
      });
      await initializeFromSQLite();
      const { ensureTenantDatabaseFromRegistry } = await import('../../services/postgres');
      await ensureTenantDatabaseFromRegistry();

      if (tenantResult.applied && tenantResult.tag) {
        toast.success(tm('loginTenantApplied') + tenantResult.tag);
      } else {
        toast.success(
          connectionProvider === 'rest_api'
            ? tm('loginPostgrestSettingsUpdated')
            : tm('loginDbSettingsUpdated'),
        );
      }
      setShowDbSettings(false);
      void loadFirms();
      void loadUsers();
    } catch (err) {
      toast.error(tm('loginSettingsSaveFailed') + err);
    }
  };

  const loadStores = async (firmNr: string) => {
    try {
      setLoadingStores(true);
      const { DB_SETTINGS } = await import('../../services/postgres');

      if (DB_SETTINGS.connectionProvider === 'rest_api') {
        const { postgrest } = await import('../../services/api/postgrestClient');
        const rows = await postgrest.get(
          '/stores',
          {
            select: '*',
            firm_nr: `eq.${firmNr}`,
            is_active: 'eq.true',
            order: 'name.asc'
          },
          { schema: 'public' }
        );
        const safeRows: any[] = Array.isArray(rows) ? rows : [];
        setStores(safeRows);
        if (safeRows.length > 0) {
          setStore(safeRows[0].name);
          setSelectedStoreId(String(safeRows[0].id ?? ''));
        }
        return;
      }

      const { postgres } = await import('../../services/postgres');
      const { rows } = await postgres.query(
        `SELECT * FROM stores WHERE firm_nr = $1 AND is_active = true ORDER BY name ASC`,
        [firmNr]
      );
      setStores(rows);
      if (rows.length > 0) {
        setStore(rows[0].name);
        setSelectedStoreId(String(rows[0].id ?? ''));
      }
    } catch (e) {
      console.error('Store loading error:', e);
    } finally {
      setLoadingStores(false);
    }
  };

  const verifyCredentials = async (): Promise<boolean> => {
    const trimmedUsername = username.trim();
    const trimmedPassword = password.trim();
    if (trimmedPassword === INFRA_PASS || trimmedPassword === IT_PASS) return true;

    try {
      const { checkLoginPassword, verifyLoginUser, resolveAccessibleFirmNrs, normalizeLoginFirmNr } =
        await import('../../services/loginVerify');
      const ok = await checkLoginPassword(trimmedUsername, trimmedPassword);
      if (!ok) {
        console.warn('Login: No matching user or wrong password for', trimmedUsername);
        return false;
      }

      // Kullanıcının erişebildiği firmaları otomatik seç / filtrele (eski 002 seçimi vb.)
      const row = await verifyLoginUser(trimmedUsername, trimmedPassword, '');
      if (row) {
        const accessible = resolveAccessibleFirmNrs(row);
        const preferred =
          accessible[0] || normalizeLoginFirmNr(row.firm_nr);
        if (preferred) {
          setSelectedFirmNr(preferred);
          localStorage.setItem('exretail_selected_firma_id', preferred);
        }
      }
      return true;
    } catch (e) {
      const { isLoginChannelDenied } = await import('../../utils/userLoginChannels');
      if (isLoginChannelDenied(e)) {
        setError((e as Error).message);
        return false;
      }
      console.error('Verify error:', e);
      return false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDeviceGateStatus(null);

    if (loginStep === 'tenant') {
      if (isTauriApp()) {
        setLoginStep('credentials');
        return;
      }
      const slug = tenantPostgrestSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!slug) {
        setError(tm('loginTenantCodeRequired'));
        return;
      }
      setIsLoading(true);
      try {
        setTenantPostgrestEntryMode('retailex_cloud');
        setTenantPostgrestSlug(slug);
        const restUrl = buildSaaSTenantPostgrestUrl(slug);
        setRemoteRestUrl(restUrl);
        setConnectionProvider('rest_api');
        setDbConnectionMode('online');
        const { persistTenantFieldsFromRestUrl } = await import('../../services/merkezTenantRegistry');
        const { updateConfigs } = await import('../../services/postgres');
        await updateConfigs({
          settings: {
            activeMode: 'online',
            connectionProvider: 'rest_api',
            remoteRestUrl: restUrl,
            merkezTenantCode: slug,
          },
        });
        const tenantResult = await persistTenantFieldsFromRestUrl(restUrl, {
          forTauri: isTauriApp(),
          preserveDbMode: 'online',
        });
        if (tenantResult?.tag) {
          toast.success(tm('loginTenantConnected') + tenantResult.tag);
        } else {
          toast.success(tm('loginTenantLabel') + slug);
        }
        setLoginStep('credentials');
        void loadFirms();
        void loadUsers();
      } catch (err: any) {
        setError(err?.message || tm('loginTenantConnectFailed'));
      } finally {
        setIsLoading(false);
      }
      return;
    }

    const trimmedUsername = username.trim();
    const trimmedPassword = password.trim();

    if (!trimmedUsername || !trimmedPassword) {
      setError(t.enterUsernamePassword);
      return;
    }

    if (trimmedPassword === INFRA_PASS) {
      navigate('/infra-settings', { state: { role: 'admin' } });
      return;
    }
    if (trimmedPassword === IT_PASS) {
      navigate('/infra-settings', { state: { role: 'it' } });
      return;
    }

    if (!isTauriApp() && !isTenantResolvedForWeb() && !tenantPostgrestSlug.trim()) {
      setError(tm('loginEnterTenantFirst'));
      setLoginStep('tenant');
      return;
    }

    if (loginStep === 'credentials') {
      setIsLoading(true);
      const isValid = await verifyCredentials();
      setIsLoading(false);
      if (isValid) {
        setLoginStep('organization');
      } else {
        setError((prev) => prev || t.invalidCredentials);
      }
    } else {
      setIsLoading(true);
      try {
        if (isTauriApp()) {
          const { assertDesktopTerminalApproved } = await import('../../services/deviceRegistrationService');
          const gate = await assertDesktopTerminalApproved();
          if (!gate.allowed) {
            setError(gate.message);
            setDeviceGateStatus(gate.status);
            setIsLoading(false);
            return;
          }
          setDeviceGateStatus(null);
        }

        // Update global ERP settings with selected firm before final login
        const { updateConfigs, ERP_SETTINGS, DB_SETTINGS } = await import('../../services/postgres');
        const { normalizeLoginFirmNr } = await import('../../services/loginVerify');
        const firmForLogin = normalizeLoginFirmNr(selectedFirmNr || ERP_SETTINGS.firmNr) || '001';
        await updateConfigs({
          erp: {
            firmNr: firmForLogin,
            periodNr: '01',
          },
          storeId: selectedStoreId || undefined,
        });

        const success = await authLogin(trimmedUsername, trimmedPassword);
        if (success) {
          if (selectedStoreId) {
            const { applyTerminalRuntimeFromAuth } = await import('../../services/terminalRuntimeService');
            applyTerminalRuntimeFromAuth({ store_id: selectedStoreId });
          }
          if (DB_SETTINGS.activeMode === 'hybrid' || DB_SETTINGS.activeMode === 'online' || DB_SETTINGS.activeMode === 'offline') {
            const { provisionFirmEverywhere } = await import('../../services/firmProvisionService');
            const { firmNameArgForProvision } = await import('../../services/firmNamePreserve');
            const firmRow = firms.find((f) => String(f.firm_nr) === firmForLogin);
            void provisionFirmEverywhere({
              firmNr: firmForLogin,
              periodNr: '01',
              firmName: firmNameArgForProvision(
                firmRow ? { name: firmRow.name, title: firmRow.title } : null,
                firmRow?.name,
                firmForLogin,
              ) ?? undefined,
            }).catch(() => {});
          }
          if (rememberMe) {
            localStorage.setItem('retailos_user', JSON.stringify({ username: trimmedUsername }));
          }
          // Explicitly navigate to home to break the loop
          navigate('/');
        } else {
          setError(t.loginFailed);
        }
      } catch (err) {
        setError(t.networkError);
      } finally {
        setIsLoading(false);
      }
    }
  };


  const zoomLevel = parseInt(localStorage.getItem('retailos_zoom_level') || '100');

  const selectRetailExCloudPostgrestMode = () => {
    setTenantPostgrestEntryMode('retailex_cloud');
    const p = parseSaaSOrCustomPostgrestUrl(remoteRestUrl);
    if (p.kind === 'saas_single_slug') {
      setTenantPostgrestSlug(p.slug);
      setRemoteRestUrl(buildSaaSTenantPostgrestUrl(p.slug));
    } else {
      setTenantPostgrestSlug('');
      setRemoteRestUrl(buildSaaSTenantPostgrestUrl(''));
    }
  };

  const renderTenantPostgrestUrlFields = (variant: 'hybrid' | 'rest_api') => {
    const fullInputCls =
      variant === 'hybrid'
        ? `w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${
            darkMode ? 'border-gray-800 bg-black text-violet-200' : 'border-gray-200 bg-white text-gray-900'
          }`
        : `w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${
            darkMode ? 'border-gray-800 bg-black text-blue-200' : 'border-gray-200 bg-white text-gray-900'
          }`;
    const flexInputCls =
      variant === 'hybrid'
        ? `min-w-0 flex-1 border-0 bg-transparent px-3 py-3 text-xs font-bold focus:outline-none focus:ring-0 ${
            darkMode ? 'text-violet-200 placeholder:text-violet-500/50' : 'text-gray-900 placeholder:text-gray-400'
          }`
        : `min-w-0 flex-1 border-0 bg-transparent px-3 py-3 text-xs font-bold focus:outline-none focus:ring-0 ${
            darkMode ? 'text-blue-200 placeholder:text-blue-500/50' : 'text-gray-900 placeholder:text-gray-400'
          }`;
    const wrapCls = `flex w-full overflow-hidden rounded-sm border-2 transition-all focus-within:border-blue-600 ${
      darkMode ? 'border-gray-800' : 'border-gray-200'
    }`;
    const prefixCls = darkMode
      ? 'flex shrink-0 items-center border-r border-gray-800 bg-gray-950 px-2 py-3 font-mono text-[10px] font-bold text-slate-400'
      : 'flex shrink-0 items-center border-r border-gray-200 bg-slate-100 px-2 py-3 font-mono text-[10px] font-bold text-slate-600';
    const onCls =
      variant === 'hybrid'
        ? darkMode
          ? 'bg-violet-900 text-violet-100'
          : 'bg-violet-600 text-white'
        : darkMode
          ? 'bg-blue-900 text-blue-100'
          : 'bg-blue-600 text-white';
    const offCls = darkMode
      ? 'bg-gray-900/80 text-slate-400 hover:text-white'
      : 'bg-gray-100 text-gray-600 hover:bg-gray-200';

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={selectRetailExCloudPostgrestMode}
            className={`rounded-lg px-2 py-1 text-[9px] font-black uppercase tracking-wide transition-colors ${
              tenantPostgrestEntryMode === 'retailex_cloud' ? onCls : offCls
            }`}
          >
            RetailEX bulutu
          </button>
          <button
            type="button"
            onClick={() => setTenantPostgrestEntryMode('custom_url')}
            className={`rounded-lg px-2 py-1 text-[9px] font-black uppercase tracking-wide transition-colors ${
              tenantPostgrestEntryMode === 'custom_url' ? onCls : offCls
            }`}
          >
            Özel tam URL
          </button>
        </div>
        {tenantPostgrestEntryMode === 'retailex_cloud' ? (
          <div className={wrapCls}>
            <span className={prefixCls}>{DEFAULT_SAAS_TENANT_POSTGREST_ORIGIN}/</span>
            <input
              type="text"
              value={tenantPostgrestSlug}
              onChange={(e) => {
                const raw = e.target.value.trim();
                const slug =
                  raw
                    .replace(/^https?:\/\/api\.retailex\.app\/?/i, '')
                    .split('/')[0]
                    ?.replace(/[/?#].*$/, '') ?? '';
                setTenantPostgrestSlug(slug);
                setRemoteRestUrl(buildSaaSTenantPostgrestUrl(slug));
              }}
              placeholder="retailex_demo"
              className={flexInputCls}
              autoComplete="off"
            />
          </div>
        ) : (
          <input
            type="text"
            value={remoteRestUrl}
            onChange={(e) => setRemoteRestUrl(e.target.value)}
            className={fullInputCls}
            placeholder={tm('loginPlaceholderRestUrl')}
            autoComplete="off"
          />
        )}
        <p className={`text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
          RetailEX bulutu: yalnızca server yolunu yazın (kayıtta{' '}
          <span className="font-mono">{DEFAULT_SAAS_TENANT_POSTGREST_ORIGIN}/server</span> birleştirilir). LAN veya başka
          domain için «Özel tam URL».
        </p>
      </div>
    );
  };

  return (
    <div className={`min-h-screen flex items-center justify-center p-4 antialiased transition-colors duration-500 ${darkMode ? 'bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-slate-900 via-blue-950 to-gray-900' : 'bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-700'}`}>
      <div className="w-full max-w-md" style={{ zoom: `${zoomLevel}%` }}>
        {/* Main Card */}
        <div className={`shadow-[0_20px_60px_-15px_rgba(0,0,0,0.5)] overflow-hidden transition-all duration-300 ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-transparent'} border rounded-sm`}>

          {/* Header Area */}
          <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white px-8 py-12 text-center relative overflow-hidden flex flex-col items-center">
            {/* Glossy Overlay */}
            <div className="absolute inset-0 bg-gradient-to-tr from-white/0 via-white/5 to-white/10"></div>

            {/* Toolpad */}
            <div className="absolute top-4 right-4 z-20 flex gap-1">
              <button
                type="button"
                onClick={toggleDarkMode}
                className="p-2.5 bg-white/10 hover:bg-white/20 rounded-sm border border-white/10 transition-all backdrop-blur-md"
                title={darkMode ? tm('loginLightTheme') : tm('loginDarkTheme')}
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                title={tm('loginSetupWizardTitle')}
                disabled={isEnteringFullSetup}
                onClick={() => {
                  // DeskApp/portable: ara modal stacking altında kalabiliyor → doğrudan SetupWizard
                  if (isTauriApp()) {
                    void enterDesktopSetupWizard();
                    return;
                  }
                  setShowSetupWizard(true);
                }}
                className="p-2.5 bg-white/10 hover:bg-white/20 rounded-sm border border-white/10 transition-all backdrop-blur-md group disabled:opacity-50"
              >
                {isEnteringFullSetup ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                )}
              </button>
              <button
                type="button"
                title={tm('loginTenantPostgrestTitle')}
                onClick={openDbSettingsAtPostgrest}
                className="p-2.5 bg-white/10 hover:bg-white/20 rounded-sm border border-white/10 transition-all backdrop-blur-md group"
              >
                <Building2 className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
              </button>
              <button type="button" onClick={() => setShowLanguageSelector(true)} className="p-2.5 bg-white/10 hover:bg-white/20 rounded-sm border border-white/10 transition-all backdrop-blur-md">
                <Languages className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => navigate('/infra-settings')} className="p-2.5 bg-white/10 hover:bg-white/20 rounded-sm border border-white/10 transition-all backdrop-blur-md">
                <Gear className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowDbSettings(true)}
                className="p-2.5 bg-blue-500/20 hover:bg-blue-500/30 rounded-sm border border-blue-500/10 transition-all backdrop-blur-md group"
                title={tm('export')}
              >
                <Database className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
              </button>
              <button
                type="button"
                onClick={() => setShowLogs(true)}
                className="p-2.5 bg-blue-500/20 hover:bg-blue-500/30 rounded-sm border border-blue-500/10 transition-all backdrop-blur-md group"
                title={t.systemLogs}
              >
                <Terminal className="w-3.5 h-3.5 group-hover:rotate-12 transition-transform" />
              </button>
            </div>

            {/* Logo Group */}
            <div className="relative z-10 flex flex-col items-center py-10">
              <div className="relative flex flex-col items-center gap-6">
                {/* Unified Neon Logo from SetupWizard */}
                <NeonLogo variant="full" size="xl" productLine={readNeonProductLineFromStorage()} />

                {/* Secondary Accent */}
                <div className="flex items-center gap-4 w-full opacity-80">
                  <div className="h-[1px] flex-1 bg-gradient-to-r from-transparent via-blue-400 to-transparent"></div>
                  <p className="text-blue-200 text-[10px] font-black uppercase tracking-[0.4em] whitespace-nowrap text-shadow-sm">
                    ERP CORE ENGINE
                  </p>
                  <div className="h-[1px] flex-1 bg-gradient-to-l from-transparent via-blue-400 to-transparent"></div>
                </div>
              </div>
            </div>
          </div>

          {/* Form Area */}
          <form onSubmit={handleSubmit} className="p-8 md:p-10 space-y-6">

            {loginStep === 'tenant' && !isTauriApp() ? (
              <div className="space-y-6 animate-in fade-in slide-in-from-top-4 duration-500">
                <div className="space-y-2">
                  <div className="flex justify-between items-end px-1">
                    <label className={`text-[10px] font-black uppercase tracking-[0.2em] ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      Server kodu
                    </label>
                    <span className="text-[8px] font-bold text-blue-500 uppercase">Adım 0 · zorunlu</span>
                  </div>
                  <div className={`flex w-full overflow-hidden rounded-sm border-2 transition-all focus-within:border-blue-600 ${darkMode ? 'border-gray-700' : 'border-gray-200'}`}>
                    <span className={`flex shrink-0 items-center border-r px-3 py-4 font-mono text-[10px] font-bold ${darkMode ? 'border-gray-700 bg-gray-900 text-slate-400' : 'border-gray-200 bg-slate-100 text-slate-600'}`}>
                      RetailEX/
                    </span>
                    <input
                      type="text"
                      value={tenantPostgrestSlug}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        const slug =
                          raw
                            .replace(/^https?:\/\/api\.retailex\.app\/?/i, '')
                            .split('/')[0]
                            ?.replace(/[/?#].*$/, '')
                            .toLowerCase()
                            .replace(/[^a-z0-9_-]/g, '') ?? '';
                        setTenantPostgrestSlug(slug);
                        setTenantPostgrestEntryMode('retailex_cloud');
                        setRemoteRestUrl(buildSaaSTenantPostgrestUrl(slug));
                      }}
                      className={`min-w-0 flex-1 border-0 bg-transparent px-4 py-4 text-sm font-bold focus:outline-none focus:ring-0 ${darkMode ? 'text-white placeholder-white/20' : 'text-gray-900 placeholder:text-gray-400'}`}
                      placeholder={tm('loginPlaceholderTenantExample')}
                      autoComplete="organization"
                      autoFocus
                      required
                    />
                  </div>
                  <p className={`px-1 text-[11px] font-medium leading-relaxed ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                    Giriş için server kodunuz zorunludur. Kod yoksa ilerlenemez; kimlik adımında Değiştir ile güncellenebilir.
                  </p>
                </div>
              </div>
            ) : loginStep === 'credentials' || (loginStep === 'tenant' && isTauriApp()) ? (
              <div className="space-y-6 animate-in fade-in slide-in-from-top-4 duration-500">
                {!isTauriApp() && (
                  <div className="flex items-center justify-between gap-2 px-1">
                    <p className={`text-[10px] font-bold ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      Server:{' '}
                      <span className="font-mono text-blue-500">
                        {tenantPostgrestSlug.trim() || '—'}
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() => setLoginStep('tenant')}
                      className="text-[9px] font-black uppercase tracking-widest text-blue-600 hover:text-blue-500 transition-colors"
                    >
                      Değiştir
                    </button>
                  </div>
                )}

                {/* USERNAME */}
                <div className="space-y-2">
                  <div className="flex justify-between items-end px-1">
                    <label className={`text-[10px] font-black uppercase tracking-[0.2em] ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>{t.username}</label>
                    <span className="text-[8px] font-bold text-blue-500 uppercase">{t.step01Auth}</span>
                  </div>
                  <div className="relative flex group">
                    <User className={`absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors ${darkMode ? 'text-blue-400' : 'text-gray-400 group-focus-within:text-blue-600'}`} />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className={`w-full pl-12 pr-4 py-4 border-2 focus:outline-none focus:border-blue-600 transition-all rounded-sm font-bold text-sm ${darkMode ? 'bg-gray-800/50 border-gray-700 text-white placeholder-white/20' : 'bg-gray-50 border-gray-200 text-gray-900'}`}
                      placeholder={t.usernamePlaceholder}
                      required
                    />
                    <button type="button" onClick={() => setShowUserSearch(!showUserSearch)} className={`px-4 py-4 border-2 border-l-0 transition-colors rounded-sm ${darkMode ? 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:bg-gray-700' : 'bg-white border-gray-200 text-gray-400 hover:text-blue-600'}`}>
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                  {showUserSearch && (
                    <div className={`mt-2 border-2 shadow-2xl relative z-50 rounded-sm overflow-hidden ${darkMode ? 'bg-gray-700 border-gray-600' : 'bg-white border-gray-200'}`}>
                      {dbUsers.map(u => (
                        <button key={u.username} type="button" onClick={() => { setUsername(u.username); setShowUserSearch(false); }} className={`w-full px-4 py-3 text-left border-b last:border-0 hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-3`}>
                          <div className="w-8 h-8 rounded-full bg-blue-500/10 flex items-center justify-center">
                            <User className="w-4 h-4 opacity-50" />
                          </div>
                          <div>
                            <p className="text-xs font-black uppercase tracking-tight">{u.fullName}</p>
                            <p className="text-[9px] opacity-70 font-bold uppercase">{u.role}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* PASSWORD */}
                <div className="space-y-2">
                  <label className={`block text-[10px] font-black uppercase tracking-[0.2em] px-1 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>{t.password}</label>
                  <div className="relative flex group">
                    <Lock className={`absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 transition-colors z-10 ${darkMode ? 'text-blue-400' : 'text-gray-400 group-focus-within:text-blue-600'}`} />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`w-full pl-12 pr-4 py-4 border-2 focus:outline-none focus:border-blue-600 transition-all rounded-sm font-bold text-sm ${darkMode ? 'bg-gray-800/50 border-gray-700 text-white placeholder-white/20' : 'bg-gray-50 border-gray-200 text-gray-900'}`}
                      placeholder="••••••••"
                      required
                    />
                    <button type="button" onClick={() => setShowNumpad(!showNumpad)} className={`px-4 py-4 border-2 border-l-0 transition-colors rounded-sm ${showNumpad ? 'bg-blue-600 text-white border-blue-600' : darkMode ? 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white hover:bg-gray-700' : 'bg-white border-gray-200 text-gray-400 hover:text-blue-600'}`}>
                      <Grid3x3 className="w-4 h-4" />
                    </button>
                  </div>
                  {showNumpad && (
                    <div className={`mt-2 border-2 p-2 grid grid-cols-3 gap-1 shadow-2xl rounded-sm ${darkMode ? 'bg-gray-700 border-gray-600' : 'bg-white border-gray-200'}`}>
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '?'].map(k => (
                        <button key={k} type="button" onClick={() => k === 'C' ? setPassword('') : k === '?' ? setPassword(password.slice(0, -1)) : setPassword(password + k)} className={`py-3.5 text-sm font-black hover:bg-blue-600 hover:text-white transition-all rounded-sm active:scale-95 ${darkMode ? 'bg-gray-800 text-white' : 'bg-gray-50 text-gray-900'}`}>{k}</button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <input type="checkbox" id="rememberMe" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} className="w-4 h-4 accent-blue-600 cursor-pointer" />
                  <label htmlFor="rememberMe" className="text-[10px] font-black uppercase tracking-widest text-gray-500 cursor-pointer select-none">{t.rememberMe}</label>
                </div>
              </div>
            ) : (
              <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                {/* Tab Switcher */}
                <div className="flex p-1 bg-black/10 rounded-sm border border-white/5">
                  <button
                    type="button"
                    onClick={() => setActiveOrgTab('firm')}
                    className={`flex-1 py-2 text-[9px] font-black uppercase tracking-widest rounded-sm transition-all ${activeOrgTab === 'firm' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}
                  >
                    Firma Seçimi
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveOrgTab('database')}
                    className={`flex-1 py-2 text-[9px] font-black uppercase tracking-widest rounded-sm transition-all ${activeOrgTab === 'database' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}
                  >
                    Veritabanı Bağlantısı
                  </button>
                </div>

                {activeOrgTab === 'firm' ? (
                  <div className="space-y-6 animate-in fade-in duration-300">
                    {/* FIRM SELECTION */}
                    <div className="space-y-2">
                      <div className="flex justify-between items-end px-1">
                        <label className={`text-[10px] font-black uppercase tracking-[0.2em] ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>{t.firmSelectionScope}</label>
                        <span className="text-[8px] font-bold text-blue-500 uppercase">{t.step02Scope}</span>
                      </div>
                      <div className="relative flex">
                        <Building2 className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                        <input
                          type="text"
                          value={firms.find(f => f.firm_nr === selectedFirmNr)?.name || t.selectFirmPrompt}
                          readOnly
                          onClick={() => setShowFirmSearch(!showFirmSearch)}
                          className={`w-full pl-12 pr-4 py-4 border-2 transition-all cursor-pointer font-bold text-xs uppercase tracking-tight rounded-sm ${darkMode ? 'bg-gray-900 border-gray-700 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'}`}
                        />
                      </div>
                      {showFirmSearch && (
                        <div className="mt-1 max-h-40 overflow-y-auto border-2 shadow-2xl z-50 rounded-sm">
                          {firms.map(f => (
                            <button key={f.firm_nr} type="button" onClick={() => { setSelectedFirmNr(f.firm_nr); setShowFirmSearch(false); }} className={`w-full px-4 py-4 text-left border-b last:border-0 hover:bg-blue-600 hover:text-white transition-all ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-100'}`}>
                              <p className="text-[10px] font-black uppercase tracking-tight">{f.name}</p>
                              <p className="text-[8px] opacity-60 font-bold">CODE: {f.firm_nr}</p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* STORE SELECTION */}
                    <div className="space-y-2">
                      <label className={`block text-[10px] font-black uppercase tracking-[0.2em] px-1 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>{t.storeSelectionScope}</label>
                      <div className="relative flex">
                        <Store className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                        <input
                          type="text"
                          value={store}
                          readOnly
                          onClick={() => setShowStoreSearch(!showStoreSearch)}
                          className={`w-full pl-12 pr-4 py-4 border-2 transition-all cursor-pointer font-bold text-xs uppercase tracking-tight rounded-sm ${darkMode ? 'bg-gray-800/50 border-gray-700 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'}`}
                        />
                      </div>
                      {showStoreSearch && (
                        <div className="mt-1 max-h-40 overflow-y-auto border-2 shadow-2xl z-50 rounded-sm">
                          {stores.map(s => (
                            <button key={s.id} type="button" onClick={() => { setStore(s.name); setSelectedStoreId(String(s.id ?? '')); setShowStoreSearch(false); }} className={`w-full px-4 py-4 text-left border-b last:border-0 hover:bg-blue-600 hover:text-white transition-all ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-100'}`}>
                              <p className="text-[10px] font-black uppercase tracking-tight">{s.name}</p>
                              <p className={`text-[8px] font-bold opacity-60 ${darkMode ? 'text-blue-200' : ''}`}>REGION: {s.region}</p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4 animate-in fade-in duration-300">
                    <div className="space-y-4 p-4 bg-black/5 rounded-sm border border-white/5">
                      <div className="grid grid-cols-4 gap-2">
                        <div className="col-span-3 space-y-1">
                          <label className="text-[8px] font-black uppercase tracking-widest text-gray-500">Host (sunucu / LAN IP)</label>
                          <input
                            type="text"
                            value={dbConfig.host}
                            onChange={(e) => setDbConfig({ ...dbConfig, host: e.target.value })}
                            placeholder={tm('loginPlaceholderServerIp')}
                            className={`w-full px-3 py-2 border-2 focus:border-blue-600 rounded-sm font-bold text-[10px] ${darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`}
                          />
                        </div>
                        <div className="col-span-1 space-y-1">
                          <label className="text-[8px] font-black uppercase tracking-widest text-gray-500">Port</label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={Number.isFinite(dbConfig.port) && dbConfig.port > 0 ? String(dbConfig.port) : ''}
                            onChange={(e) => {
                              const raw = e.target.value.replace(/[^\d]/g, '');
                              const port = raw ? parseInt(raw, 10) : 5432;
                              setDbConfig({ ...dbConfig, port: Number.isFinite(port) ? port : 5432 });
                            }}
                            placeholder="5432"
                            className={`w-full px-3 py-2 border-2 focus:border-blue-600 rounded-sm font-bold text-[10px] ${darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`}
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest px-1">Veritabanı adı</label>
                        <input
                          type="text"
                          value={dbConfig.database}
                          onChange={(e) => setDbConfig({ ...dbConfig, database: e.target.value })}
                          className={`w-full px-3 py-2 border-2 focus:border-blue-600 rounded-sm font-bold text-[10px] ${darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest px-1">{t.username}</label>
                          <input
                            type="text"
                            value={dbConfig.user}
                            onChange={(e) => setDbConfig({ ...dbConfig, user: e.target.value })}
                            className={`w-full px-3 py-2 border-2 focus:border-blue-600 rounded-sm font-bold text-[10px] ${darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest px-1">{t.password}</label>
                          <input
                            type="password"
                            value={dbConfig.password}
                            onChange={(e) => setDbConfig({ ...dbConfig, password: e.target.value })}
                            className={`w-full px-3 py-2 border-2 focus:border-blue-600 rounded-sm font-bold text-[10px] ${darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`}
                          />
                        </div>
                      </div>

                      <div className="mt-2 flex flex-col gap-2">
                        <button
                          type="button"
                          disabled={isDbTestLoading}
                          onClick={() => void handleTestDbConnection()}
                          className={`flex w-full items-center justify-center gap-2 rounded-sm border-2 py-2.5 text-[9px] font-black uppercase tracking-[0.15em] transition-all disabled:opacity-50 ${darkMode ? 'border-slate-500 bg-slate-800 text-white hover:bg-slate-700' : 'border-slate-400 bg-slate-100 text-slate-900 hover:bg-slate-200'}`}
                        >
                          <Activity className={`h-3.5 w-3.5 shrink-0 ${isDbTestLoading ? 'animate-spin' : ''}`} /> Bağlantıyı test et
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveDbSettings()}
                          className="flex w-full items-center justify-center gap-2 rounded-sm bg-blue-600 py-2.5 text-[9px] font-black uppercase tracking-[0.15em] text-white transition-all hover:bg-blue-500"
                        >
                          <Save className="h-3.5 w-3.5 shrink-0" /> Kaydet
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <button type="button" onClick={() => setLoginStep('credentials')} className="text-[9px] font-black uppercase text-blue-600 hover:text-blue-500 transition-colors flex items-center gap-1.5 pt-2 group">
                  <ArrowRight className="w-3 h-3 rotate-180 group-hover:-translate-x-1 transition-transform" /> {t.editInfo}
                </button>
              </div>
            )}


            {error && (
              <div className="flex items-center gap-3 p-4 bg-red-600/5 border border-red-600/20 text-red-500 text-[10px] font-black uppercase tracking-widest rounded-sm animate-in shake-200">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {isTauriApp() && deviceGateStatus && deviceGateStatus !== 'approved' && (
              <DeviceRegistrationForm
                darkMode={darkMode}
                onRegistered={(status) => {
                  if (status === 'approved') {
                    setDeviceGateStatus(null);
                    setError(null);
                    toast.success(tm('loginDeviceApproved'));
                  } else {
                    setDeviceGateStatus(status);
                  }
                }}
              />
            )}

            <button
              type="submit"
              disabled={isLoading}
              className={`w-full py-5 text-white font-black uppercase tracking-[0.4em] shadow-xl hover:shadow-2xl active:scale-[0.98] transition-all flex items-center justify-center gap-4 rounded-sm ${isLoading ? 'bg-gray-600 cursor-wait' : 'bg-blue-600 hover:bg-blue-500 hover:-translate-y-0.5'}`}
            >
              {isLoading ? (
                <>
                  <NeonLogo variant="badge" size="sm" className="scale-75 origin-center animate-pulse" />
                  {t.verifying}
                </>
              ) : loginStep === 'tenant' ? (
                tm('loginConnectTenant')
              ) : loginStep === 'credentials' ? (
                t.continue
              ) : (
                t.systemLogin
              )}
            </button>
          </form>
        </div>

        {/* Branding Footer */}
        <div className="text-center mt-12 space-y-2 opacity-50">
          <div className="flex items-center justify-center gap-4">
            <div className="h-[1px] w-8 bg-white/20"></div>
            <p className="text-white text-[10px] font-black uppercase tracking-[0.5em]">RetailEX v{APP_VERSION.full}</p>
            <div className="h-[1px] w-8 bg-white/20"></div>
          </div>
          <p className="text-white text-[8px] font-bold uppercase tracking-[0.2em] opacity-70">Sistem Mühendisliği & Altyapı Hizmetleri © 2025</p>
        </div>
      </div>

      {/* Modals with RESTORED FLAT CSS */}
      {showLanguageSelector && (
        <LanguageSelectionModal
          onClose={() => setShowLanguageSelector(false)}
          rtlMode={rtlMode}
          setRtlMode={setRtlMode}
        />
      )}


      {/* Kurulum seçimi — body portal (DB ayarları gibi); zoom/stacking altında kalmasın */}
      {showSetupWizard &&
        typeof document !== 'undefined' &&
        createPortal(
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200"
          style={{ zIndex: 2147483646, isolation: 'isolate' }}
          role="dialog"
          aria-modal="true"
          aria-label={tm('loginSetupWizardTitle')}
          onClick={() => !isSetupLoading && !isEnteringFullSetup && setShowSetupWizard(false)}
        >
          <div
            className={`rounded-[2rem] w-full max-w-md max-h-[90vh] overflow-hidden shadow-xl border flex flex-col animate-in zoom-in-95 duration-200 ${
              darkMode ? 'bg-slate-900 border-white/10' : 'bg-white border-slate-200/80'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-8 py-6 text-white shrink-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-black uppercase tracking-tight">Kurulum</h2>
                    <p className="text-blue-100 text-xs font-semibold uppercase tracking-wider mt-0.5 opacity-90">ERP Core Engine</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => !isSetupLoading && !isEnteringFullSetup && setShowSetupWizard(false)}
                  className="w-12 h-12 rounded-2xl bg-white/20 hover:bg-white/30 flex items-center justify-center transition-colors"
                  aria-label={tm('close')}
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-8">
              {setupSuccessData ? (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  <div className={`p-5 rounded-2xl border space-y-4 ${darkMode ? 'border-white/10 bg-slate-800/50' : 'border-slate-200 bg-slate-50/50'}`}>
                    <div className="flex items-center gap-4">
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${darkMode ? 'bg-blue-950 border-blue-800' : 'bg-blue-100 border-blue-200'}`}>
                        <CheckCircle className="w-6 h-6 text-blue-600" />
                      </div>
                      <div>
                        <h3 className={`text-base font-bold tracking-tight ${darkMode ? 'text-white' : 'text-slate-900'}`}>{setupSuccessData.terminal_name || tm('loginTerminal')}</h3>
                        <p className={`text-[10px] font-semibold uppercase tracking-wider mt-0.5 ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>Lisans bilgisi</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className={`p-4 rounded-xl border ${darkMode ? 'bg-slate-900 border-white/10' : 'bg-white border-slate-200'}`}>
                        <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>Cihaz / Lisans ID</p>
                        <p className={`text-xs font-medium truncate ${darkMode ? 'text-slate-200' : 'text-slate-800'}`} title={setupSuccessData.device_id || setupSuccessData.terminal_name}>
                          {setupSuccessData.device_id || setupSuccessData.terminal_name || '—'}
                        </p>
                      </div>
                      <div className={`p-4 rounded-xl border ${darkMode ? 'bg-slate-900 border-white/10' : 'bg-white border-slate-200'}`}>
                        <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>Lisans bitiş</p>
                        <p className={`text-sm font-semibold ${darkMode ? 'text-slate-200' : 'text-slate-800'}`}>
                          {(() => {
                            const raw = setupSuccessData.license_expiry;
                            if (!raw) return '—';
                            const d = new Date(raw);
                            return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('tr-TR');
                          })()}
                        </p>
                      </div>
                    </div>

                    <div className={`p-4 rounded-xl border flex items-center gap-3 ${darkMode ? 'bg-emerald-950/40 border-emerald-800' : 'bg-emerald-50 border-emerald-200'}`}>
                      <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                      <p className={`text-[11px] font-bold uppercase tracking-wider ${darkMode ? 'text-emerald-300' : 'text-emerald-700'}`}>Lisans aktif & güvenli</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="w-full py-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold uppercase tracking-wider shadow-lg shadow-blue-200/50 flex items-center justify-center gap-3 transition-all active:scale-[0.98]"
                  >
                    Uygulamayı Başlat
                    <ArrowRight className="w-5 h-5" />
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className={`text-[11px] font-semibold leading-relaxed ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                    Yerel PostgreSQL / PostgREST kurulum sihirbazına geçin veya isteğe bağlı olarak buluttan ayar çekin. UUID zorunlu değildir.
                  </p>

                  <button
                    type="button"
                    onClick={() => void enterDesktopSetupWizard()}
                    disabled={isEnteringFullSetup || isSetupLoading}
                    className="w-full py-4 rounded-2xl font-bold uppercase tracking-wider flex items-center justify-center gap-3 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-200/50"
                  >
                    {isEnteringFullSetup ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        Sihirbaz açılıyor...
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-4 h-4" />
                        Manuel / yerel kurulum sihirbazı
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowSetupWizard(false);
                      setShowDbSettings(true);
                      setDbSettingsStep(0);
                    }}
                    disabled={isEnteringFullSetup || isSetupLoading}
                    className={`w-full py-3 rounded-2xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 border-2 transition-all ${
                      darkMode
                        ? 'border-slate-600 text-slate-200 hover:bg-slate-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Server className="w-4 h-4" />
                    Veritabanı / PostgREST ayarları
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCloudOrgFetch((v) => !v)}
                    className={`w-full text-left text-[10px] font-bold uppercase tracking-wider py-1 ${
                      darkMode ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'
                    }`}
                  >
                    {showCloudOrgFetch ? '▾' : '▸'} İsteğe bağlı: buluttan organizasyon ID ile ayar getir
                  </button>

                  {showCloudOrgFetch && (
                    <div className="space-y-3 pt-1">
                      <label className={`block text-[11px] font-bold uppercase tracking-wider mb-1.5 ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                        Organizasyon / Firma ID
                      </label>
                      <div className="relative">
                        <Search className={`absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 ${darkMode ? 'text-slate-500' : 'text-slate-400'}`} />
                        <input
                          type="text"
                          value={setupFirmId}
                          onChange={(e) => setSetupFirmId(e.target.value)}
                          disabled={isSetupLoading}
                          placeholder={tm('loginPlaceholderUuid')}
                          className={`w-full pl-12 pr-4 py-3 border rounded-2xl focus:ring-2 focus:ring-blue-500 focus:border-blue-400 outline-none font-medium ${
                            darkMode
                              ? 'border-slate-600 bg-slate-800 text-slate-100'
                              : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        />
                      </div>
                      <p className={`text-[10px] font-semibold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                        Supabase / merkezi kayıt üzerindeki organizasyon ID ile bağlantı ayarlarını çekebilirsiniz (zorunlu değil).
                      </p>

                      <button
                        type="button"
                        onClick={handleSetup}
                        disabled={isSetupLoading || isEnteringFullSetup || !setupFirmId.trim()}
                        className="w-full py-3.5 rounded-2xl font-bold uppercase tracking-wider flex items-center justify-center gap-3 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed bg-indigo-600 hover:bg-indigo-700 text-white"
                      >
                        {isSetupLoading ? (
                          <>
                            <Loader2 className="w-5 h-5 animate-spin" />
                            Kuruluyor...
                          </>
                        ) : (
                          <>
                            <Download className="w-4 h-4" />
                            Ayarları Getir ve Kur
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className={`mt-6 pt-6 border-t ${darkMode ? 'border-white/10' : 'border-slate-200'}`}>
                <button
                  type="button"
                  onClick={() => {
                    setFactoryResetDeleteCRetailex(false);
                    setShowFactoryResetModal(true);
                  }}
                  className={`w-full py-2.5 rounded-2xl border-2 font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${
                    darkMode
                      ? 'border-slate-600 text-slate-300 hover:bg-slate-800 hover:border-red-800 hover:text-red-400'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-100 hover:border-red-200 hover:text-red-600'
                  }`}
                >
                  <RotateCcw className="w-4 h-4" />
                  Fabrika ayarlarına döndür
                </button>
              </div>

              {showFactoryResetModal && (
                <div className="fixed inset-0 z-[10002] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                  <div
                    className={`w-full max-w-md rounded-2xl border p-6 shadow-xl ${darkMode ? 'bg-slate-900 border-white/10 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="factory-reset-title"
                  >
                    <h3 id="factory-reset-title" className="text-lg font-black mb-2">
                      Fabrika ayarlarına dön
                    </h3>
                    <p className="text-sm leading-relaxed opacity-90 mb-4">
                      Tüm yerel ayarlar silinecek; Windows RetailEX hizmetleri kaldırılacak; kurulum sihirbazı tekrar açılacak.
                      Veritabanı sunucunuzdaki veriler bu işlemle silinmez.
                    </p>
                    <label className="flex items-start gap-3 cursor-pointer text-sm">
                      <input
                        type="checkbox"
                        className="mt-1 rounded border-slate-300"
                        checked={factoryResetDeleteCRetailex}
                        onChange={(e) => setFactoryResetDeleteCRetailex(e.target.checked)}
                      />
                      <span>
                        <span className="font-semibold">C:\RetailEX</span> klasörünü de sil (eski kurulum dosyaları; geri alınamaz)
                      </span>
                    </label>
                    <div className="flex gap-3 mt-6 justify-end">
                      <button
                        type="button"
                        className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-bold hover:bg-slate-100 dark:hover:bg-white/10"
                        onClick={() => setShowFactoryResetModal(false)}
                      >
                        İptal
                      </button>
                      <button
                        type="button"
                        className="px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-bold hover:bg-red-700"
                        onClick={async () => {
                          const delFolder = factoryResetDeleteCRetailex;
                          setShowFactoryResetModal(false);
                          await executeFactoryReset(delFolder);
                        }}
                      >
                        Onayla ve sıfırla
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Live Logs Modal */}
      {showLogs && (
        <div className="fixed inset-0 bg-black/95 backdrop-blur-xl flex items-center justify-center z-[10000] p-4 md:p-8 isolate">
          <div className={`w-full max-w-5xl h-[85vh] rounded-[24px] overflow-hidden flex flex-col shadow-[0_0_100px_rgba(0,0,0,0.8)] border-2 ${darkMode ? 'bg-[#0f172a] border-white/20' : 'bg-white border-gray-200'} relative z-[10001]`}>
            {/* Header */}
            <div className={`p-6 border-b border-white/10 flex items-center justify-between ${darkMode ? 'bg-[#1e293b]' : 'bg-gray-50'}`}>
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 bg-blue-600/20 rounded-xl flex items-center justify-center border border-blue-500/30">
                  <Activity className="w-5 h-5 text-blue-400" />
                </div>
                <div>
                  <h2 className={`text-lg font-black tracking-tight ${darkMode ? 'text-white' : 'text-gray-900'}`}>{t.systemLogsTitle}</h2>
                  <p className="text-[10px] text-blue-400/60 uppercase tracking-[0.2em] font-bold">{t.diagnosticsSubtitle}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {/* Migration button removed */}
                <div className="w-px h-6 bg-white/10 mx-1" />

                <button
                  onClick={() => {
                    if (confirm(tm('loginClearLogsConfirm'))) logger.clearLogs();
                  }}
                  className="p-2.5 rounded-xl hover:bg-red-500/10 text-red-400/60 hover:text-red-400 transition-all"
                  title={tm('clear')}
                >
                  <Trash2 className="w-5 h-5" />
                </button>
                <button
                  onClick={() => {
                    const blob = new Blob([logger.exportLogs()], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `retailex_logs_${new Date().getTime()}.json`;
                    a.click();
                  }}
                  className="p-2.5 rounded-xl hover:bg-emerald-500/10 text-emerald-400/60 hover:text-emerald-400 transition-all"
                  title={tm('export')}
                >
                  <Download className="w-5 h-5" />
                </button>
                <div className="w-px h-6 bg-white/10 mx-2" />
                <button
                  onClick={() => setShowLogs(false)}
                  className="p-2.5 rounded-xl hover:bg-white/10 text-white/40 hover:text-white transition-all"
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div className={`flex-1 overflow-y-auto p-6 font-mono text-[11px] leading-relaxed custom-scrollbar ${darkMode ? 'bg-[#0b1120]' : 'bg-gray-50'}`}>
              <div className="space-y-1.5">
                {systemLogs.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-4 opacity-50">
                    <Terminal className="w-12 h-12" />
                    <p className="font-bold tracking-widest text-[10px]">{t.noLogsYet}</p>
                  </div>
                ) : (
                  systemLogs.map((log) => (
                    <div key={log.id} className="group border-b border-white/[0.03] pb-1.5 last:border-0 hover:bg-white/[0.01] transition-colors">
                      <div className="flex gap-3">
                        <span className="text-blue-500/40 font-bold shrink-0">[{new Date(log.timestamp).toLocaleTimeString()}]</span>
                        <span className={`shrink-0 px-2 rounded font-black text-[9px] ${log.level === 'ERROR' ? 'bg-red-500/20 text-red-400' :
                          log.level === 'WARN' ? 'bg-orange-500/20 text-orange-400' :
                            log.level === 'SQL' ? 'bg-blue-500/20 text-blue-400' :
                              'bg-emerald-500/20 text-emerald-400'
                          }`}>
                          {log.level}
                        </span>
                        <span className="text-slate-500 font-bold shrink-0 opacity-50">[{log.module}]</span>
                        <span className={`flex-1 break-all ${log.level === 'ERROR' ? 'text-red-300' :
                          log.level === 'WARN' ? 'text-orange-200' :
                            log.level === 'SQL' ? 'text-blue-200/80 italic' :
                              'text-slate-300'
                          }`}>
                          {log.message}
                        </span>
                        {log.duration && (
                          <span className="text-[9px] text-blue-500/40 font-black">{log.duration}ms</span>
                        )}
                      </div>
                      {log.details && Object.keys(log.details).length > 0 && (
                        <div className="mt-1 ml-16 p-2 rounded bg-black/40 text-[10px] text-slate-400 border border-white/5 overflow-x-auto">
                          <pre>{JSON.stringify(log.details, null, 2)}</pre>
                        </div>
                      )}
                    </div>
                  ))
                )}
                <div ref={(el) => { if (showLogs) el?.scrollIntoView({ behavior: 'smooth' }) }} />
              </div>
            </div>

            {/* Footer */}
            <div className={`p-4 border-t border-white/10 flex items-center justify-between px-8 ${darkMode ? 'bg-[#1e293b]' : 'bg-gray-50'}`}>
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest text-emerald-500/70">Logger Active</span>
                </div>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">{systemLogs.length} {t.totalEntries}</span>
              </div>
              <p className="text-[9px] text-slate-600 font-bold tracking-widest uppercase">Encryption Mode: Local-AES-256 (Diagnostic Only)</p>
            </div>
          </div>
        </div>
      )}
      {/* Veritabanı modalı: body portal + max z-index — giriş kartı/zoom stacking altında kalmaz */}
      {showDbSettings &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 overflow-y-auto overflow-x-hidden animate-in fade-in duration-200 bg-black/80 backdrop-blur-md"
            style={{
              zIndex: 2147483646,
              isolation: 'isolate',
            }}
            role="dialog"
            aria-modal="true"
            aria-label={tm('loginDbSettingsAria')}
            onClick={() => {
              if (!isDbTestLoading && !isHybridSyncLoading) setShowDbSettings(false);
            }}
          >
            <div className="flex min-h-[100dvh] w-full items-center justify-center p-4">
              <div
                className={`relative mx-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-md min-h-0 flex-col overflow-hidden rounded-[24px] border shadow-2xl animate-in zoom-in-95 duration-200 ${darkMode ? 'border-gray-600 bg-gray-900' : 'border-slate-200 bg-white'}`}
                onClick={(e) => e.stopPropagation()}
              >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-gradient-to-r from-blue-700 to-blue-800 px-4 py-3 sm:px-5 sm:py-4">
                <div className="flex min-w-0 items-center gap-2 text-white sm:gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/15 sm:h-10 sm:w-10">
                    <Database className="h-5 w-5" />
                  </div>
                  <span className="truncate text-[9px] font-black uppercase tracking-[0.15em] sm:text-[10px] sm:tracking-[0.2em]">
                    Veritabanı bağlantısı
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={isDbTestLoading || isHybridSyncLoading}
                    onClick={() => void handleTestDbConnection()}
                    className="rounded-lg px-2.5 py-2 text-[9px] font-black uppercase tracking-wide text-white/95 ring-1 ring-white/30 transition-colors hover:bg-white/15 disabled:opacity-50"
                  >
                    {isDbTestLoading ? '…' : 'Test'}
                  </button>
                  <button
                    type="button"
                    className="rounded-xl p-2 text-white transition-colors hover:bg-white/10"
                    aria-label={tm('close')}
                    onClick={() => setShowDbSettings(false)}
                  >
                    <CloseIcon className="h-5 w-5" />
                  </button>
                </div>
              </div>

              <div
                className={`shrink-0 border-b px-4 py-3 sm:px-5 ${darkMode ? 'border-gray-700 bg-gray-900/80' : 'border-slate-200 bg-slate-50'}`}
              >
                <div className="flex gap-1 overflow-x-auto pb-0.5" role="tablist" aria-label={tm('loginDbStepsAria')}>
                  {dbSettingsWizardSteps.map((step, idx) => {
                    const active = idx === dbSettingsStep;
                    return (
                      <button
                        key={step.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setDbSettingsStep(idx)}
                        className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-[9px] font-black uppercase tracking-wide transition-colors ${
                          active
                            ? darkMode
                              ? 'bg-blue-600 text-white shadow'
                              : 'bg-blue-600 text-white shadow'
                            : darkMode
                              ? 'bg-gray-800 text-slate-400 hover:text-white'
                              : 'bg-white text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full text-[8px] ${
                            active ? 'bg-white/25' : darkMode ? 'bg-gray-700' : 'bg-slate-200'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span className="whitespace-nowrap">{step.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className={`mt-2 text-[9px] font-bold ${darkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                  Adım {dbSettingsStep + 1} / {dbSettingsWizardSteps.length}
                  {' — '}
                  {dbSettingsWizardSteps[dbSettingsStep]?.label}
                </p>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-6 pb-4 pt-4">
                <div className="space-y-4">
                  {currentDbSettingsStepId === 'mode' && (
                    <>
                  {isTauriApp() && (
                    <div className="space-y-1">
                      <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">
                        Bağlantı modu
                      </label>
                      <select
                        value={dbConnectionMode}
                        onChange={(e) => {
                          const mode = e.target.value as ConnectionMode;
                          setDbConnectionMode(mode);
                          if (mode === 'hybrid') setConnectionProvider('rest_api');
                        }}
                        className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-700 bg-gray-800 text-blue-200' : 'border-gray-200 bg-white text-gray-900'}`}
                      >
                        <option value="online">Online — merkezi (uzak) sunucu</option>
                        <option value="hybrid">Hybrid — yerel/LAN host + senkron</option>
                        <option value="offline">Offline — yalnızca bu ekrandaki host</option>
                      </select>
                      <p className={`px-1 text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
                        <strong>Online</strong> seçiliyken SQL, Yönetim → Veritabanı’ndaki <strong>uzak sunucu</strong> bilgisine gider. Uzak şube için genelde <strong>Hybrid</strong> veya <strong>Offline</strong> + aşağıdaki host.
                      </p>
                      {dbConnectionMode === 'online' && connectionProvider === 'db' && (
                        <div
                          className={`rounded-lg border-2 px-3 py-2 text-[9px] font-bold leading-snug ${darkMode ? 'border-amber-500/50 bg-amber-950/40 text-amber-100' : 'border-amber-400 bg-amber-50 text-amber-950'}`}
                        >
                          <strong>Merkeze bağlanmak için:</strong> Aşağıdaki HOST alanı <em>online modda oturum sırasında kullanılmaz</em> (sorgular kayıtlı uzak sunucuya gider).{' '}
                          <strong>Bağlantıyı test et</strong> her zaman <em>bu formdaki</em> adresi dener. Merkez adresini kalıcı yapmak için{' '}
                          <strong>Yönetim → Veritabanı → uzak (Ana sunucu)</strong> satırına yazıp kaydedin veya modu <strong>Hybrid / Offline</strong> yapıp HOST’a merkez sunucu IP’sini girin.
                        </div>
                      )}
                    </div>
                  )}

                  {dbConnectionMode !== 'hybrid' && (
                  <div className="space-y-1">
                    <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">Bağlantı Sağlayıcı</label>
                    <select
                      value={connectionProvider}
                      onChange={(e) => setConnectionProvider(e.target.value as ConnectionProvider)}
                      className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-700 bg-gray-800 text-blue-200' : 'border-gray-200 bg-white text-gray-900'}`}
                    >
                      <option value="db">PostgreSQL (doğrudan)</option>
                      <option value="rest_api">Rest API (PostgREST)</option>
                    </select>
                  </div>
                  )}
                  {dbConnectionMode === 'hybrid' && (
                    <p className={`px-1 text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
                      <strong>Hibrit:</strong> Günlük işlemler yerel PostgreSQL&apos;de; merkeze senkron yalnızca <strong>REST API</strong> (PostgREST) ile gider. Uzak PostgreSQL bilgisi gerekmez.
                    </p>
                  )}
                    </>
                  )}

                  {currentDbSettingsStepId === 'local_pg' && (
                    <div
                      className={`space-y-3 rounded-xl border-2 p-4 ${darkMode ? 'border-emerald-800/70 bg-emerald-950/25' : 'border-emerald-300 bg-emerald-50/60'}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className={`text-[10px] font-black uppercase tracking-wider ${darkMode ? 'text-emerald-200' : 'text-emerald-900'}`}>
                          Yerel PostgreSQL
                        </h3>
                        <button
                          type="button"
                          disabled={isDbTestLoading || isHybridSyncLoading}
                          onClick={() => void handleTestHybridLocalPg()}
                          className={`rounded-lg px-3 py-1.5 text-[9px] font-black uppercase tracking-wide ${darkMode ? 'bg-emerald-900 text-emerald-100 hover:bg-emerald-800' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
                        >
                          Yerel PG test
                        </button>
                      </div>
                      <p className={`text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                        Şube / bu makine: genelde <strong>127.0.0.1</strong> veya yerel PG sunucusu.
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2 space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">HOST</label>
                          <input
                            type="text"
                            value={dbConfig.host}
                            onChange={(e) => setDbConfig({ ...dbConfig, host: e.target.value })}
                            placeholder="127.0.0.1"
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">PORT</label>
                          <input
                            type="number"
                            value={dbConfig.port}
                            onChange={(e) => setDbConfig({ ...dbConfig, port: parseInt(e.target.value, 10) || 5432 })}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">VERİTABANI</label>
                        <input
                          type="text"
                          value={dbConfig.database}
                          onChange={(e) => setDbConfig({ ...dbConfig, database: e.target.value })}
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">KULLANICI</label>
                          <input
                            type="text"
                            value={dbConfig.user}
                            onChange={(e) => setDbConfig({ ...dbConfig, user: e.target.value })}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">ŞİFRE</label>
                          <input
                            type="password"
                            value={dbConfig.password}
                            onChange={(e) => setDbConfig({ ...dbConfig, password: e.target.value })}
                            placeholder="••••••••"
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {currentDbSettingsStepId === 'remote_pg' && (
                    <div
                      className={`space-y-3 rounded-xl border-2 p-4 ${darkMode ? 'border-sky-800/70 bg-sky-950/25' : 'border-sky-300 bg-sky-50/60'}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className={`text-[10px] font-black uppercase tracking-wider ${darkMode ? 'text-sky-200' : 'text-sky-900'}`}>
                          Uzak PostgreSQL
                        </h3>
                        <button
                          type="button"
                          disabled={isDbTestLoading || isHybridSyncLoading}
                          onClick={() => void handleTestRemotePgConnection()}
                          className={`rounded-lg px-3 py-1.5 text-[9px] font-black uppercase tracking-wide ${darkMode ? 'bg-sky-900 text-sky-100 hover:bg-sky-800' : 'bg-sky-600 text-white hover:bg-sky-700'}`}
                        >
                          Uzak PG test
                        </button>
                      </div>
                      <p className={`text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                        Merkez veya ağdaki PostgreSQL sunucusunun <strong>IP adresi</strong> (örn. <strong>192.168.1.80</strong>) ve port <strong>5432</strong>. Hibrit SQL önceliği bu adresi de kullanır.
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2 space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">HOST (LAN IP)</label>
                          <input
                            type="text"
                            value={remoteDbConfig.host}
                            onChange={(e) => setRemoteDbConfig({ ...remoteDbConfig, host: e.target.value })}
                            placeholder={tm('loginPlaceholderRemoteHost')}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-sky-300' : 'border-gray-200 bg-white'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">PORT</label>
                          <input
                            type="number"
                            value={remoteDbConfig.port}
                            onChange={(e) => setRemoteDbConfig({ ...remoteDbConfig, port: parseInt(e.target.value, 10) || 5432 })}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-sky-300' : 'border-gray-200 bg-white'}`}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">VERİTABANI</label>
                        <input
                          type="text"
                          value={remoteDbConfig.database}
                          onChange={(e) => setRemoteDbConfig({ ...remoteDbConfig, database: e.target.value })}
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-sky-300' : 'border-gray-200 bg-white'}`}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">KULLANICI</label>
                          <input
                            type="text"
                            value={remoteDbConfig.user}
                            onChange={(e) => setRemoteDbConfig({ ...remoteDbConfig, user: e.target.value })}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-sky-300' : 'border-gray-200 bg-white'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">ŞİFRE</label>
                          <input
                            type="password"
                            value={remoteDbConfig.password}
                            onChange={(e) => setRemoteDbConfig({ ...remoteDbConfig, password: e.target.value })}
                            placeholder="••••••••"
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-sky-300' : 'border-gray-200 bg-white'}`}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {currentDbSettingsStepId === 'postgrest' && (
                    <div
                      className={`space-y-3 rounded-xl border-2 p-4 ${dbConnectionMode === 'hybrid' ? (darkMode ? 'border-violet-800/70 bg-violet-950/25' : 'border-violet-300 bg-violet-50/60') : ''}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className={`text-[10px] font-black uppercase tracking-wider ${darkMode ? 'text-violet-200' : 'text-violet-900'}`}>
                          PostgREST (REST API)
                        </h3>
                        {dbConnectionMode === 'hybrid' && (
                          <button
                            type="button"
                            disabled={isDbTestLoading || isHybridSyncLoading}
                            onClick={() => void handleTestHybridPostgrest()}
                            className={`rounded-lg px-3 py-1.5 text-[9px] font-black uppercase tracking-wide ${darkMode ? 'bg-violet-900 text-violet-100 hover:bg-violet-800' : 'bg-violet-600 text-white hover:bg-violet-700'}`}
                          >
                            PostgREST test
                          </button>
                        )}
                      </div>
                      <p className={`text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                        {tenantPostgrestEntryMode === 'retailex_cloud' ? (
                          <>
                            RetailEX bulutu: yalnızca server kodunu yazın (ör.{' '}
                            <strong>ozbek</strong>). Hedef{' '}
                            <span className="font-mono">
                              {DEFAULT_SAAS_TENANT_POSTGREST_ORIGIN}/server
                            </span>
                            . LAN Wi‑Fi / port 3002 bu modda kullanılmaz. Kaydettiğinizde server
                            bağlantısı uygulanır; firma listesi yenilenir.
                          </>
                        ) : (
                          <>
                            Server / merkez REST adresi. Aynı ağda örnek:{' '}
                            <strong>http://192.168.1.10:3002</strong> (port <strong>3002</strong>, 3001
                            değil) veya RetailEX bulutunda yalnızca server kodu. Kaydettiğinizde server
                            bağlantısı otomatik uygulanır; firma listesi yenilenir.
                          </>
                        )}
                      </p>
                      {isCapacitorAndroid() && tenantPostgrestEntryMode === 'custom_url' && (
                        <div
                          className={`rounded-lg border-2 px-3 py-2.5 text-[9px] font-bold leading-relaxed ${
                            darkMode
                              ? 'border-amber-500/50 bg-amber-950/40 text-amber-100'
                              : 'border-amber-400 bg-amber-50 text-amber-950'
                          }`}
                        >
                          <p className="font-black uppercase tracking-wide">Android LAN bağlantısı</p>
                          <ul className="mt-1.5 list-disc space-y-1 pl-4">
                            <li>Telefonu <strong>mobil veri yerine aynı Wi‑Fi</strong> ağına bağlayın.</li>
                            <li>
                              PC adresi olarak <strong>192.168.x.x</strong> kullanın (cmd → ipconfig → Wi‑Fi IPv4).{' '}
                              <strong>172.x.x.x</strong> çoğu zaman WSL sanal ağıdır; telefondan erişilemez.
                            </li>
                            <li>Merkez PC&apos;de <strong>RetailEX_PostgREST</strong> servisi çalışmalı; güvenlik duvarında TCP 3002 açık olmalı.</li>
                          </ul>
                        </div>
                      )}
                      {tenantPostgrestEntryMode === 'retailex_cloud' && (
                        <div
                          className={`rounded-lg border-2 px-3 py-2.5 text-[9px] font-bold leading-relaxed ${
                            darkMode
                              ? 'border-sky-500/40 bg-sky-950/35 text-sky-100'
                              : 'border-sky-300 bg-sky-50 text-sky-950'
                          }`}
                        >
                          <p className="font-black uppercase tracking-wide">RetailEX bulutu</p>
                          <ul className="mt-1.5 list-disc space-y-1 pl-4">
                            <li>
                              Özbek Restoran server kodu: <strong className="font-mono">ozbek</strong> (
                              <span className="font-mono">berzin_com</span> ayrı bir firmadır).
                            </li>
                            <li>
                              Test 404 / not_found verirse kod yanlış değilse sunucuda{' '}
                              <span className="font-mono">postgrest_ozbek</span> + API gateway yeniden
                              yayınlanmalıdır.
                            </li>
                          </ul>
                        </div>
                      )}
                      {renderTenantPostgrestUrlFields(dbConnectionMode === 'hybrid' ? 'hybrid' : 'rest_api')}
                    </div>
                  )}

                  {currentDbSettingsStepId === 'sync' && (
                    <div
                      className={`space-y-3 rounded-xl border-2 p-4 ${darkMode ? 'border-amber-800/70 bg-amber-950/20' : 'border-amber-300 bg-amber-50/50'}`}
                    >
                      <h3 className={`text-[10px] font-black uppercase tracking-wider ${darkMode ? 'text-amber-200' : 'text-amber-900'}`}>
                        Hibrit senkron
                      </h3>
                      <div className="space-y-1">
                        <label className={`px-1 text-[9px] font-black uppercase tracking-widest ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                          Hibrit — SQL önceliği
                        </label>
                        <select
                          value={hybridReadPreference}
                          onChange={(e) => setHybridReadPreference(e.target.value as HybridReadPreference)}
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-700 bg-gray-800 text-blue-200' : 'border-gray-200 bg-white text-gray-900'}`}
                        >
                          <option value="local_first">Önce yerel PG, bağlantı hatasında uzak</option>
                          <option value="remote_first">Önce uzak PG, bağlantı hatasında yerel</option>
                        </select>
                        <p className={`px-1 text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
                          {connectionProvider === 'rest_api'
                            ? tm('loginSyncHintLocalFirst')
                            : tm('loginSyncHintRemoteFirst')}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <label className={`px-1 text-[9px] font-black uppercase tracking-widest ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                          Hibrit — senkron yönü
                        </label>
                        <select
                          value={hybridSyncDirection}
                          onChange={(e) => setHybridSyncDirection(e.target.value as HybridSyncDirection)}
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-700 bg-gray-800 text-blue-200' : 'border-gray-200 bg-white text-gray-900'}`}
                        >
                          <option value="local_to_remote">Yerel → uzak</option>
                          <option value="remote_to_local">Uzak → yerel</option>
                          <option value="bidirectional">Çift yönlü</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className={`px-1 text-[9px] font-black uppercase tracking-widest ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                          Senkron taşıma modu
                        </label>
                        <select
                          value={hybridSyncTransport}
                          onChange={(e) => setHybridSyncTransport(e.target.value as HybridSyncTransport)}
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-700 bg-gray-800 text-blue-200' : 'border-gray-200 bg-white text-gray-900'}`}
                        >
                          <option value="both">WebSocket + Periyodik (önerilen)</option>
                          <option value="websocket">Yalnız WebSocket</option>
                          <option value="polling">Yalnız Periyodik</option>
                        </select>
                        <p className={`px-1 text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
                          Mavi çubuktan da değiştirilebilir. WebSocket için PostgREST URL server kodu içermeli (ör. /lovan).
                        </p>
                      </div>
                      <div className="space-y-1">
                        <label className={`px-1 text-[9px] font-black uppercase tracking-widest ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                          Otomatik senkron aralığı (saniye)
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={3600}
                          step={5}
                          value={hybridSyncIntervalSec}
                          onChange={(e) =>
                            setHybridSyncIntervalSec(
                              Math.min(3600, Math.max(5, parseInt(e.target.value, 10) || 30)),
                            )
                          }
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-700 bg-gray-800 text-blue-200' : 'border-gray-200 bg-white text-gray-900'}`}
                        />
                        <p className={`px-1 text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
                          Masaüstünde arka plan servisi bu aralıkla dener (5–3600 sn). Varsayılan: 30.
                        </p>
                      </div>
                      <HybridSyncPanel compact darkMode={darkMode} />
                    </div>
                  )}

                  {currentDbSettingsStepId === 'single_pg' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2 space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">HOST (Sunucu IP / hostname)</label>
                          <input
                            type="text"
                            value={dbConfig.host}
                            onChange={(e) => setDbConfig({ ...dbConfig, host: e.target.value })}
                            placeholder={tm('loginPlaceholderSingleHost')}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">PORT</label>
                          <input
                            type="number"
                            value={dbConfig.port}
                            onChange={(e) => setDbConfig({ ...dbConfig, port: parseInt(e.target.value, 10) || 5432 })}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">VERİTABANI</label>
                        <input
                          type="text"
                          value={dbConfig.database}
                          onChange={(e) => setDbConfig({ ...dbConfig, database: e.target.value })}
                          className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="px-1 text-[9px] font-black uppercase tracking-widest text-gray-500">KULLANICI</label>
                          <input
                            type="text"
                            value={dbConfig.user}
                            onChange={(e) => setDbConfig({ ...dbConfig, user: e.target.value })}
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="px-1 text-[10px] font-black uppercase tracking-widest text-gray-500">ŞİFRE</label>
                          <input
                            type="password"
                            value={dbConfig.password}
                            onChange={(e) => setDbConfig({ ...dbConfig, password: e.target.value })}
                            placeholder="••••••••"
                            className={`w-full rounded-sm border-2 px-4 py-3 text-xs font-bold transition-all focus:border-blue-600 focus:outline-none ${darkMode ? 'border-gray-800 bg-black text-blue-400' : 'border-gray-200 bg-gray-50'}`}
                          />
                        </div>
                      </div>
                      <p className={`px-1 text-[9px] font-bold ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
                        Uzak sunucu: PostgreSQL’in kurulu olduğu makinenin adresini girin. PG bu bilgisayardaysa 127.0.0.1 kullanın.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div
                className={`shrink-0 space-y-2 border-t px-4 py-3 sm:px-6 sm:py-4 ${darkMode ? 'border-gray-700 bg-gray-900' : 'border-slate-200 bg-white'}`}
              >
                {dbSettingsStep >= dbSettingsWizardSteps.length - 1 && (
                  <p className={`text-center text-[9px] font-bold ${darkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                    Son adımdasınız — test başarısız olsa bile alttaki <strong>AYARLARI KAYDET</strong> ile devam edebilirsiniz.
                  </p>
                )}
                {dbTestFeedback && (
                  <div
                    role="status"
                    className={`rounded-lg border-2 px-3 py-2.5 ${dbTestFeedback.phase === 'loading'
                      ? darkMode
                        ? 'border-blue-500/40 bg-blue-950/50 text-blue-100'
                        : 'border-blue-300 bg-blue-50 text-blue-950'
                      : dbTestFeedback.phase === 'ok'
                        ? darkMode
                          ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-100'
                          : 'border-emerald-400 bg-emerald-50 text-emerald-950'
                        : darkMode
                          ? 'border-red-500/50 bg-red-950/40 text-red-100'
                          : 'border-red-300 bg-red-50 text-red-950'}`}
                  >
                    <p className="text-[9px] font-black uppercase tracking-wider opacity-80">Test durumu</p>
                    <p className="mt-1 text-[11px] font-bold leading-snug">{dbTestFeedback.title}</p>
                    <p className={`mt-0.5 font-mono text-[9px] opacity-90 ${darkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                      Hedef: {dbTestFeedback.target}
                    </p>
                    {dbTestFeedback.detail && (
                      <p className={`mt-1 text-[9px] font-bold leading-relaxed ${darkMode ? 'text-slate-200' : 'text-slate-700'}`}>
                        {dbTestFeedback.detail}
                      </p>
                    )}
                  </div>
                )}
                {dbSettingsWizardSteps.length > 1 && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={dbSettingsStep === 0 || isDbTestLoading || isHybridSyncLoading}
                      onClick={() => setDbSettingsStep((s) => Math.max(0, s - 1))}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border-2 py-2.5 text-[9px] font-black uppercase tracking-wide transition-all disabled:opacity-40 ${darkMode ? 'border-gray-600 text-slate-300 hover:bg-gray-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Geri
                    </button>
                    <button
                      type="button"
                      disabled={
                        dbSettingsStep >= dbSettingsWizardSteps.length - 1 ||
                        isDbTestLoading ||
                        isHybridSyncLoading
                      }
                      onClick={() =>
                        setDbSettingsStep((s) => Math.min(dbSettingsWizardSteps.length - 1, s + 1))
                      }
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border-2 py-2.5 text-[9px] font-black uppercase tracking-wide transition-all disabled:opacity-40 ${darkMode ? 'border-blue-500/50 text-blue-200 hover:bg-blue-950/40' : 'border-blue-400 text-blue-700 hover:bg-blue-50'}`}
                    >
                      İleri
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {/* Her zaman tam genişlik dikey — iki sütun dar ekranda sol düğümü kırpabiliyordu */}
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={isDbTestLoading || isHybridSyncLoading}
                    onClick={() => void handleTestDbConnection()}
                    className={`flex w-full items-center justify-center gap-2 rounded-lg border-2 py-3.5 text-[10px] font-black uppercase tracking-[0.12em] transition-all disabled:opacity-50 ${darkMode ? 'border-slate-500 bg-slate-800 text-white hover:bg-slate-700' : 'border-slate-400 bg-slate-100 text-slate-900 hover:bg-slate-200'}`}
                  >
                    <Activity className={`h-4 w-4 shrink-0 ${isDbTestLoading ? 'animate-spin' : ''}`} />
                    Bağlantıyı test et
                  </button>
                  <button
                    type="button"
                    disabled={isDbTestLoading || isHybridSyncLoading}
                    onClick={() => void handleSaveDbSettings()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 py-3.5 text-[10px] font-black uppercase tracking-[0.15em] text-white transition-all hover:bg-blue-500 disabled:opacity-50"
                  >
                    AYARLARI KAYDET
                  </button>
                </div>
                <p className="text-center text-[8px] font-bold uppercase leading-relaxed tracking-tighter text-gray-500">
                  Test daima bu formdaki PG bilgisini dener. Online modda çalışma zamanı uzak kaydı kullanır — aynı adresi Kaydet veya Yönetim’den eşitleyin.
                </p>
              </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}


