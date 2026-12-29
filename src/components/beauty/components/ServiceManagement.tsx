import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Table,
    Input,
    Button,
    Card,
    Space,
    Typography,
    InputNumber,
    Checkbox,
    Popconfirm,
    Tag,
    Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
    PlusOutlined,
    EditOutlined,
    DeleteOutlined,
    ClockCircleOutlined,
    ScissorOutlined,
    FormOutlined,
    InfoCircleOutlined,
    FileExcelOutlined,
} from '@ant-design/icons';
import { Percent as PercentOutlined } from 'lucide-react';
import { ChevronDown, Scissors } from 'lucide-react';
import { RetailExFlatModal, RetailExFlatFieldLabel } from '../../shared/RetailExFlatModal';
import { useBeautyStore } from '../store/useBeautyStore';
import { BeautyService, ServiceCategory } from '../../../types/beauty';
import {
    beautyCategoryIsTopLevel,
    beautyCategoryStoredValue,
    beautyMainCategoryKeysFromServices,
    beautyServiceMainKey,
    beautyServiceSubKey,
    createBeautyCategoryRecord,
    resolveBeautyCategoryLabel,
} from '../beautyServiceCategoryUtils';
import { formatMoneyAmount } from '../../../utils/formatMoney';
import { useLanguage } from '../../../contexts/LanguageContext';
import { usePermission } from '../../../shared/hooks/usePermission';
import { assertBeautyAction } from '../../../shared/hooks/beautyActionGuard';
import { useFirmaDonem } from '../../../contexts/FirmaDonemContext';
import { toast } from 'sonner';
import type { ColumnDef } from '@tanstack/react-table';
import { exportDataGridToExcel } from '../../../utils/gridExcelExport';
import { isBeautyServiceCatalogActive } from '../../../utils/beautyServiceCatalog';
import {
    SERVICE_EXCEL_FILE_ACCEPT,
    isServiceExcelFileName,
    importServiceExcelBuffer,
    formatServiceExcelImportSummary,
    downloadServiceExcelTemplate,
} from '../../../utils/beautyServiceExcelImport';
import { beautyService } from '../../../services/beautyService';
import { categoryAPI, type Category } from '../../../services/api/masterData';
import {
    RETAILEX_BORDER_SUBTLE,
    RETAILEX_PAGE_BG,
    RETAILEX_PRIMARY,
    RETAILEX_TEXT_PRIMARY,
} from '../../../theme/retailexAntdTheme';
import { ERP_SETTINGS } from '../../../services/postgres';
import { normalizeFirmEnabledModules } from '../../../utils/firmShellModules';

/** Sabit etiketler — yalnızca görüntüleme; CRUD serbest metin / masterData ile çalışır */
const CATEGORY_LABELS: Record<string, string> = {
    laser: 'Lazer',
    hair_salon: 'Kuaför',
    beauty: 'Güzellik',
    hair_transplant: 'Saç Ekimi',
    botox: 'Botoks',
    filler: 'Dolgu',
    physical_therapy: 'Fizyoterapi',
    massage: 'Masaj',
    skincare: 'Cilt Bakımı',
    makeup: 'Makyaj',
    nails: 'Tırnak',
    spa: 'Spa',
    facial: 'Yüz Bakımı',
    hair: 'Saç',
    nail: 'Tırnak',
};

function categoryDisplayLabel(
    key: string,
    masters?: ReadonlyArray<{ code?: string | null; name?: string | null }> | null,
): string {
    return resolveBeautyCategoryLabel(key, masters, CATEGORY_LABELS);
}

const EMPTY_FORM: Partial<BeautyService> = {
    name: '',
    category: '',
    parent_category: undefined,
    duration_min: 60,
    price: 0,
    cost_price: 0,
    commission_rate: 0,
    color: '#722ed1',
    description: '',
    requires_device: false,
    default_sessions: 1,
    follow_up_reminder_days: undefined,
    is_active: true,
};

export function ServiceManagement() {
    const { services, specialists, error, loadServices, createService, updateService, deleteService, loadSpecialists, loadServiceCategoryCatalog } = useBeautyStore();
    const [catalogLoading, setCatalogLoading] = useState(true);
    const prevFirmNrRef = useRef<string | null>(null);
    const { tm } = useLanguage();
    const { hasBeautyAction } = usePermission();
    const canCreateService = hasBeautyAction('beauty.services', 'CREATE');
    const canUpdateService = hasBeautyAction('beauty.services', 'UPDATE');
    const canDeleteService = hasBeautyAction('beauty.services', 'DELETE');
    const { selectedFirm } = useFirmaDonem();
    const firmNr = String(selectedFirm?.firm_nr || ERP_SETTINGS.firmNr || '001').trim().padStart(3, '0');
    const firmName = String(selectedFirm?.name || '').trim();
    const [backofficeCategories, setBackofficeCategories] = useState<Category[]>([]);
    const serviceCategoryCatalog = useBeautyStore((s) => s.serviceCategoryCatalog);
    const categoryLabelMasters = useMemo(
        () => (serviceCategoryCatalog.length > 0 ? serviceCategoryCatalog : backofficeCategories),
        [serviceCategoryCatalog, backofficeCategories],
    );
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
    const [bulkActionLoading, setBulkActionLoading] = useState(false);
    const [bulkUpdateModalOpen, setBulkUpdateModalOpen] = useState(false);
    const [bulkUpdateDuration, setBulkUpdateDuration] = useState(60);
    const [bulkUpdateSessions, setBulkUpdateSessions] = useState(1);
    const [bulkUpdateSaving, setBulkUpdateSaving] = useState(false);
    const [selectedMain, setSelectedMain] = useState<string>('all');
    const [selectedSub, setSelectedSub] = useState<string>('all');
    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState<Partial<BeautyService>>(EMPTY_FORM);
    const [isEdit, setIsEdit] = useState(false);
    const [saving, setSaving] = useState(false);
    /** Personel prim yüzdeleri modalı (hizmet bazında) */
    const [staffPctModalSvc, setStaffPctModalSvc] = useState<BeautyService | null>(null);
    const [staffPctDraft, setStaffPctDraft] = useState<Array<{ staff_id: string; percent: number }>>([]);
    const [staffPctSaving, setStaffPctSaving] = useState(false);
    const [staffPctLoaded, setStaffPctLoaded] = useState(false);
    const [categoryModalOpen, setCategoryModalOpen] = useState(false);
    const [categoryModalMode, setCategoryModalMode] = useState<'create' | 'edit'>('create');
    const [categoryModalName, setCategoryModalName] = useState('');
    const [categoryModalKey, setCategoryModalKey] = useState('');
    const [categoryModalColor, setCategoryModalColor] = useState('#9333ea');
    const [categoryModalSaving, setCategoryModalSaving] = useState(false);
    /** Yeni kategori hangi alana yazılsın: hizmet formu ana/alt veya liste filtresi */
    const [categoryCreateTarget, setCategoryCreateTarget] = useState<'parent' | 'sub' | 'filter'>('filter');
    const [reassignModalOpen, setReassignModalOpen] = useState(false);
    const [reassignFromKey, setReassignFromKey] = useState('');
    const [reassignTargetKey, setReassignTargetKey] = useState('');
    const [reassignSaving, setReassignSaving] = useState(false);
    /** Silme onayı — Popconfirm FlatModal üstünde güvenilir değil */
    const [categoryDeleteConfirmOpen, setCategoryDeleteConfirmOpen] = useState(false);
    const [categoryDeletePendingKey, setCategoryDeletePendingKey] = useState('');
    const [categoryDeleteSaving, setCategoryDeleteSaving] = useState(false);
    /**
     * Soft-delete / enum / orphan string sonrası dropdown’a geri düşmesin diye
     * oturum içinde gizlenen kategori anahtarları (code / name / value).
     */
    const [purgedCategoryKeys, setPurgedCategoryKeys] = useState<string[]>([]);

    /** Excel içe aktarma */
    const excelImportInputRef = useRef<HTMLInputElement>(null);
    const excelImportLockRef = useRef(false);
    const [excelImportBusy, setExcelImportBusy] = useState(false);

    const reloadBackofficeCategories = async () => {
        try {
            const rows = await categoryAPI.getCatalogForLabels();
            setBackofficeCategories(rows.filter(r => r.is_active !== false && String(r.name ?? '').trim().length > 0));
            await loadServiceCategoryCatalog();
        } catch {
            setBackofficeCategories([]);
        }
    };

    useEffect(() => {
        // Yanlış firmada (001 Market) boş liste çekilmesin — MainLayout ensureBeautyFirm sonrası yükle
        const hasBeauty = !!normalizeFirmEnabledModules(selectedFirm?.enabled_modules)?.includes('beauty');
        if (!hasBeauty) {
            setCatalogLoading(false);
            return;
        }
        let cancelled = false;
        setCatalogLoading(true);
        const firmChanged = prevFirmNrRef.current != null && prevFirmNrRef.current !== firmNr;
        prevFirmNrRef.current = firmNr;
        const loadOpts = firmChanged ? { force: true as const } : undefined;
        void Promise.all([
            loadServices(loadOpts),
            loadSpecialists(loadOpts),
        ]).finally(() => {
            if (!cancelled) setCatalogLoading(false);
        });
        return () => { cancelled = true; };
    }, [firmNr, selectedFirm?.enabled_modules, loadServices, loadSpecialists]);

    useEffect(() => {
        let mounted = true;
        (async () => {
            try {
                const rows = await categoryAPI.getCatalogForLabels();
                if (!mounted) return;
                setBackofficeCategories(rows.filter(r => r.is_active !== false && String(r.name ?? '').trim().length > 0));
                void loadServiceCategoryCatalog();
            } catch {
                if (!mounted) return;
                setBackofficeCategories([]);
            }
        })();
        return () => {
            mounted = false;
        };
    }, [firmNr, loadServiceCategoryCatalog]);

    useEffect(() => {
        setSelectedRowKeys(keys => keys.filter(k => services.some(s => s.id === k)));
    }, [services]);

    const findMasterCategory = useCallback((key: string): Category | undefined => {
        const k = String(key || '').trim();
        if (!k) return undefined;
        const folded = k.toLocaleLowerCase('tr-TR');
        return backofficeCategories.find((c) => {
            const code = String(c.code ?? '').trim();
            const name = String(c.name ?? '').trim();
            const id = String(c.id ?? '').trim();
            return code === k || name === k || id === k
                || (code && code.toLocaleLowerCase('tr-TR') === folded)
                || (name && name.toLocaleLowerCase('tr-TR') === folded)
                || (id && id.toLocaleLowerCase('tr-TR') === folded);
        });
    }, [backofficeCategories]);

    const canonicalCategoryValue = useCallback((key: string): string => {
        const k = String(key || '').trim();
        if (!k) return '';
        const master = findMasterCategory(k);
        return master ? beautyCategoryStoredValue(master) : k;
    }, [findMasterCategory]);

    const keysReferSameCategory = useCallback((a: string, b: string): boolean => {
        const left = String(a || '').trim();
        const right = String(b || '').trim();
        if (!left || !right) return false;
        if (left === right) return true;
        const ma = findMasterCategory(left);
        const mb = findMasterCategory(right);
        if (ma && mb) return ma.id === mb.id;
        if (ma) return beautyCategoryStoredValue(ma) === right || String(ma.name ?? '').trim() === right;
        if (mb) return beautyCategoryStoredValue(mb) === left || String(mb.name ?? '').trim() === left;
        return false;
    }, [findMasterCategory]);

    const markCategoryPurged = useCallback((key: string, master?: Category | null) => {
        const aliases = new Set<string>();
        const k = String(key || '').trim();
        if (k) aliases.add(k);
        if (master) {
            const stored = beautyCategoryStoredValue(master);
            if (stored) aliases.add(stored);
            const name = String(master.name ?? '').trim();
            if (name) aliases.add(name);
            const code = String(master.code ?? '').trim();
            if (code) aliases.add(code);
        }
        if (aliases.size === 0) return;
        setPurgedCategoryKeys(prev => {
            const next = new Set(prev);
            for (const a of aliases) next.add(a);
            return Array.from(next);
        });
    }, []);

    const isCategoryKeyPurged = useCallback(
        (key: string): boolean => {
            const k = String(key || '').trim();
            if (!k) return false;
            return purgedCategoryKeys.some(p => p === k || keysReferSameCategory(p, k));
        },
        [purgedCategoryKeys, keysReferSameCategory],
    );

    const categories = useMemo(() => {
        const byValue = new Map<string, string>();
        for (const cat of backofficeCategories) {
            const value = beautyCategoryStoredValue(cat);
            if (!value || isCategoryKeyPurged(value)) continue;
            byValue.set(value, categoryDisplayLabel(value, categoryLabelMasters));
        }
        for (const s of services) {
            if (!isBeautyServiceCatalogActive(s)) continue;
            const leaf = beautyServiceSubKey(s);
            if (leaf && leaf !== 'uncategorized' && !isCategoryKeyPurged(leaf) && !byValue.has(leaf)) {
                byValue.set(leaf, categoryDisplayLabel(leaf, categoryLabelMasters));
            }
            const main = beautyServiceMainKey(s);
            if (main && main !== 'uncategorized' && !isCategoryKeyPurged(main) && !byValue.has(main)) {
                byValue.set(main, categoryDisplayLabel(main, categoryLabelMasters));
            }
        }
        return Array.from(byValue.entries())
            .map(([value, label]) => ({ value, label }))
            .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
    }, [backofficeCategories, services, isCategoryKeyPurged, categoryLabelMasters]);

    const formMainCategoryOptions = useMemo(() => {
        const byValue = new Map<string, string>();
        // Yalnızca aktif master (üst seviye) + silinmemiş orphan hizmet anahtarları —
        // ServiceCategory enum soft-delete sonrası dropdown’a geri düşmesin.
        for (const cat of backofficeCategories) {
            if (!beautyCategoryIsTopLevel(cat)) continue;
            const value = beautyCategoryStoredValue(cat);
            if (!value || isCategoryKeyPurged(value)) continue;
            byValue.set(value, categoryDisplayLabel(value, categoryLabelMasters));
        }
        for (const main of beautyMainCategoryKeysFromServices(services)) {
            if (isCategoryKeyPurged(main)) continue;
            const canon = canonicalCategoryValue(main);
            if (canon && isCategoryKeyPurged(canon)) continue;
            if (!byValue.has(canon) && !byValue.has(main)) {
                byValue.set(canon || main, categoryDisplayLabel(main, categoryLabelMasters));
            }
        }
        return Array.from(byValue.entries())
            .map(([value, label]) => ({ value, label }))
            .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
    }, [
        backofficeCategories,
        services,
        canonicalCategoryValue,
        isCategoryKeyPurged,
        categoryLabelMasters,
    ]);

    const selectedFormParent = String(editing.parent_category ?? '').trim();

    const formSubCategoryOptions = useMemo(() => {
        if (!selectedFormParent) return [] as { value: string; label: string }[];
        const parentMaster = findMasterCategory(selectedFormParent);
        const byValue = new Map<string, string>();
        for (const cat of backofficeCategories) {
            if (beautyCategoryIsTopLevel(cat)) continue;
            const matchesParent = parentMaster
                ? String(cat.parent_id ?? '') === parentMaster.id
                : false;
            if (!matchesParent) continue;
            const value = beautyCategoryStoredValue(cat);
            if (!value || isCategoryKeyPurged(value)) continue;
            byValue.set(value, categoryDisplayLabel(value, categoryLabelMasters));
        }
        for (const s of services) {
            const main = beautyServiceMainKey(s);
            if (!keysReferSameCategory(main, selectedFormParent)) continue;
            const leaf = beautyServiceSubKey(s);
            if (!leaf || leaf === 'uncategorized') continue;
            if (keysReferSameCategory(leaf, selectedFormParent)) continue;
            if (isCategoryKeyPurged(leaf)) continue;
            const canon = canonicalCategoryValue(leaf);
            if (canon && isCategoryKeyPurged(canon)) continue;
            if (!byValue.has(canon) && !byValue.has(leaf)) {
                byValue.set(canon || leaf, categoryDisplayLabel(leaf, categoryLabelMasters));
            }
        }
        return Array.from(byValue.entries())
            .map(([value, label]) => ({ value, label }))
            .sort((a, b) => a.label.localeCompare(b.label, 'tr'));
    }, [
        selectedFormParent,
        backofficeCategories,
        services,
        findMasterCategory,
        keysReferSameCategory,
        canonicalCategoryValue,
        isCategoryKeyPurged,
        categoryLabelMasters,
    ]);

    const openCreateCategory = (target: 'parent' | 'sub' | 'filter' = 'filter') => {
        if (!assertBeautyAction(canCreateService, tm)) return;
        if (target === 'sub' && !String(editing.parent_category ?? '').trim()) {
            toast.error(tm('bSelectMainCategoryFirst'));
            return;
        }
        setCategoryCreateTarget(target);
        setCategoryModalMode('create');
        setCategoryModalName('');
        setCategoryModalKey('');
        setCategoryModalColor('#9333ea');
        setCategoryModalOpen(true);
    };

    const openEditCategory = (key: string) => {
        if (!assertBeautyAction(canUpdateService, tm)) return;
        const k = String(key || '').trim();
        if (!k || k === 'all') return;
        const master = findMasterCategory(k);
        setCategoryCreateTarget('filter');
        setCategoryModalMode('edit');
        setCategoryModalKey(k);
        setCategoryModalName(categoryDisplayLabel(k, categoryLabelMasters));
        setCategoryModalColor(master?.color || '#9333ea');
        setCategoryModalOpen(true);
    };

    /** Açık hizmet formundaki ana/alt kategori alanlarını yeniden adlandırma / silme ile hizala */
    const syncEditingCategoryKey = (from: string, to: string | null) => {
        const fromKey = String(from || '').trim();
        if (!fromKey) return;
        setEditing(p => {
            if (!p) return p;
            const next = { ...p };
            const parent = String(p.parent_category ?? '').trim();
            const leaf = String(p.category ?? '').trim();
            if (parent === fromKey || keysReferSameCategory(parent, fromKey)) {
                next.parent_category = to?.trim() ? to.trim() : undefined;
            }
            if (leaf === fromKey || keysReferSameCategory(leaf, fromKey)) {
                next.category = (to?.trim()
                    ? to.trim()
                    : '') as BeautyService['category'];
            }
            return next;
        });
    };

    const requestDeleteCategory = (key: string) => {
        const k = String(key || '').trim();
        if (!k || k === 'all') {
            toast.error(tm('bSelectCategoryToDelete'));
            return;
        }
        setCategoryDeletePendingKey(k);
        setCategoryDeleteConfirmOpen(true);
    };

    const finishDeleteCategoryKey = async (k: string, replaceWith: string | null = null) => {
        const master = findMasterCategory(k);
        if (master?.id) {
            const ok = await categoryAPI.delete(master.id);
            if (!ok) {
                toast.error(tm('error') || 'Kategori silinemedi');
                return false;
            }
        }
        // Master yoksa (yalnızca enum / orphan string) yine de UI’dan düşür
        markCategoryPurged(k, master);
        await reloadBackofficeCategories();
        syncEditingCategoryKey(k, replaceWith);
        if (selectedMain === k || keysReferSameCategory(selectedMain, k)) {
            setSelectedMain(replaceWith?.trim() || 'all');
            setSelectedSub('all');
        }
        if (selectedSub === k || keysReferSameCategory(selectedSub, k)) {
            setSelectedSub(replaceWith?.trim() || 'all');
        }
        toast.success(tm('bCategoryDeleted'));
        return true;
    };

    const handleDeleteCategory = async (key: string) => {
        if (!assertBeautyAction(canDeleteService, tm)) return;
        const k = String(key || '').trim();
        if (!k || k === 'all') return;
        const used = services.filter(
            s =>
                keysReferSameCategory(beautyServiceMainKey(s), k) ||
                keysReferSameCategory(beautyServiceSubKey(s), k),
        );
        if (used.length > 0) {
            setCategoryDeleteConfirmOpen(false);
            setReassignFromKey(k);
            setReassignTargetKey('');
            setReassignModalOpen(true);
            return;
        }
        await finishDeleteCategoryKey(k);
    };

    const handleCategoryModalSave = async () => {
        const name = categoryModalName.trim();
        if (!name) {
            toast.error(tm('bCategoryNameRequired'));
            throw new Error('validation');
        }
        setCategoryModalSaving(true);
        try {
            if (categoryModalMode === 'create') {
                const record = createBeautyCategoryRecord(name);
                const code = record.code;
                let parentId: string | null = null;
                let parentKey = '';
                if (categoryCreateTarget === 'sub') {
                    parentKey = String(editing.parent_category ?? '').trim();
                    let parentMaster = findMasterCategory(parentKey);
                    if (!parentKey) {
                        toast.error(tm('bSelectMainCategoryFirst'));
                        throw new Error('validation');
                    }
                    if (!parentMaster) {
                        const parentName = categoryDisplayLabel(parentKey, categoryLabelMasters) || parentKey;
                        const parentRecord = createBeautyCategoryRecord(parentName);
                        const parentCode = /^[a-z0-9_]+$/.test(parentKey)
                            ? parentKey
                            : parentRecord.code;
                        parentMaster = (await categoryAPI.create({
                            code: parentCode,
                            name: parentRecord.name,
                        })) ?? undefined;
                    }
                    if (!parentMaster?.id) {
                        toast.error(tm('bSelectMainCategoryFirst'));
                        throw new Error('validation');
                    }
                    parentId = parentMaster.id;
                    parentKey = beautyCategoryStoredValue(parentMaster);
                }
                const created = await categoryAPI.create({
                    code: record.code,
                    name: record.name,
                    parent_id: parentId,
                    color: categoryModalColor,
                });
                if (!created) {
                    toast.error(tm('error') || 'Kategori oluşturulamadı');
                    throw new Error('create failed');
                }
                const createdKey = beautyCategoryStoredValue(created) || code;
                await reloadBackofficeCategories();
                setPurgedCategoryKeys(prev =>
                    prev.filter(
                        p =>
                            p !== createdKey &&
                            p !== code &&
                            p !== name &&
                            p !== String(created.name ?? '').trim() &&
                            p !== String(created.code ?? '').trim(),
                    ),
                );
                if (categoryCreateTarget === 'parent') {
                    setEditing(p => ({
                        ...p,
                        parent_category: createdKey,
                        category: '',
                    }));
                } else if (categoryCreateTarget === 'sub') {
                    setEditing(p => ({
                        ...p,
                        parent_category: parentKey || p.parent_category,
                        category: createdKey as BeautyService['category'],
                    }));
                } else {
                    setSelectedMain(createdKey);
                    setSelectedSub('all');
                }
                toast.success(tm('bCategorySaved'));
            } else {
                const oldKey = categoryModalKey;
                const master = findMasterCategory(oldKey);
                let keepKey = oldKey;
                const record = createBeautyCategoryRecord(name);
                if (master?.id) {
                    const updated = await categoryAPI.update(master.id, { name: record.name, code: master.code || record.code, color: categoryModalColor });
                    if (!updated) {
                        toast.error(tm('error') || 'Kategori güncellenemedi');
                        throw new Error('update failed');
                    }
                    keepKey = beautyCategoryStoredValue(updated) || keepKey;
                } else {
                    // Master kaydı yoksa (yalnızca hizmet string’i) oluştur + hizmetleri yeni anahtara taşı
                    const created = await categoryAPI.create({
                        code: record.code,
                        name: record.name,
                        color: categoryModalColor,
                    });
                    if (!created) {
                        toast.error(tm('error') || 'Kategori güncellenemedi');
                        throw new Error('update failed');
                    }
                    keepKey = beautyCategoryStoredValue(created) || record.code;
                }
                const toRename = services.filter(
                    s =>
                        keysReferSameCategory(beautyServiceMainKey(s), oldKey) ||
                        keysReferSameCategory(beautyServiceSubKey(s), oldKey),
                );
                if (toRename.length > 0 && keepKey !== oldKey) {
                    await Promise.allSettled(
                        toRename.map(s => {
                            const patch: Partial<BeautyService> = { ...s };
                            if (keysReferSameCategory(String(s.parent_category ?? ''), oldKey)) {
                                patch.parent_category = keepKey;
                            }
                            if (keysReferSameCategory(String(s.category ?? ''), oldKey)) {
                                patch.category = keepKey as BeautyService['category'];
                            }
                            return updateService(s.id, patch);
                        }),
                    );
                    await loadServices({ force: true });
                }
                syncEditingCategoryKey(oldKey, keepKey);
                await reloadBackofficeCategories();
                if (selectedMain === oldKey || keysReferSameCategory(selectedMain, oldKey)) {
                    setSelectedMain(keepKey);
                }
                if (selectedSub === oldKey || keysReferSameCategory(selectedSub, oldKey)) {
                    setSelectedSub(keepKey);
                }
                toast.success(tm('bCategorySaved'));
            }
            setCategoryModalOpen(false);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg !== 'validation' && msg !== 'create failed' && msg !== 'update failed') {
                toast.error(msg);
            }
            throw e;
        } finally {
            setCategoryModalSaving(false);
        }
    };

    const handleReassignAndDelete = async () => {
        const from = reassignFromKey.trim();
        const to = reassignTargetKey.trim();
        if (!from || !to || from === to) {
            toast.error(tm('bCategoryReassignRequired'));
            throw new Error('validation');
        }
        setReassignSaving(true);
        try {
            const toRename = services.filter(
                s =>
                    keysReferSameCategory(beautyServiceMainKey(s), from) ||
                    keysReferSameCategory(beautyServiceSubKey(s), from),
            );
            if (toRename.length > 0) {
                await Promise.allSettled(
                    toRename.map(s => {
                        const patch: Partial<BeautyService> = { ...s };
                        if (keysReferSameCategory(String(s.parent_category ?? ''), from)) {
                            patch.parent_category = to;
                        }
                        if (keysReferSameCategory(String(s.category ?? ''), from)) {
                            patch.category = to as BeautyService['category'];
                        }
                        return updateService(s.id, patch);
                    }),
                );
                await loadServices({ force: true });
            }
            const ok = await finishDeleteCategoryKey(from, to);
            if (!ok) throw new Error('delete failed');
            setReassignModalOpen(false);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg !== 'validation' && msg !== 'delete failed') toast.error(msg);
            throw e;
        } finally {
            setReassignSaving(false);
        }
    };

    const serviceMainKeys = useMemo(() => {
        const set = new Set<string>();
        for (const main of beautyMainCategoryKeysFromServices(services.filter(s => isBeautyServiceCatalogActive(s)))) {
            if (isCategoryKeyPurged(main)) continue;
            const canon = canonicalCategoryValue(main) || main;
            if (isCategoryKeyPurged(canon)) continue;
            set.add(canon);
        }
        for (const cat of backofficeCategories) {
            if (!beautyCategoryIsTopLevel(cat)) continue;
            const value = beautyCategoryStoredValue(cat);
            if (value && !isCategoryKeyPurged(value)) set.add(value);
        }
        return Array.from(set).sort((a, b) =>
            categoryDisplayLabel(a, categoryLabelMasters).localeCompare(categoryDisplayLabel(b, categoryLabelMasters), 'tr'),
        );
    }, [
        services,
        backofficeCategories,
        canonicalCategoryValue,
        isCategoryKeyPurged,
        categoryLabelMasters,
    ]);

    const serviceSubKeysForMain = useMemo(() => {
        if (selectedMain === 'all') return [] as string[];
        const set = new Set<string>();
        const parentMaster = findMasterCategory(selectedMain);
        for (const s of services) {
            if (!isBeautyServiceCatalogActive(s)) continue;
            if (!keysReferSameCategory(beautyServiceMainKey(s), selectedMain)) continue;
            const leaf = beautyServiceSubKey(s);
            if (!leaf || leaf === 'uncategorized') continue;
            if (keysReferSameCategory(leaf, selectedMain)) continue;
            if (isCategoryKeyPurged(leaf)) continue;
            const canon = canonicalCategoryValue(leaf) || leaf;
            if (isCategoryKeyPurged(canon)) continue;
            set.add(canon);
        }
        if (parentMaster) {
            for (const cat of backofficeCategories) {
                if (String(cat.parent_id ?? '') !== parentMaster.id) continue;
                const value = beautyCategoryStoredValue(cat);
                if (value && !isCategoryKeyPurged(value)) set.add(value);
            }
        }
        return Array.from(set).sort((a, b) =>
            categoryDisplayLabel(a, categoryLabelMasters).localeCompare(categoryDisplayLabel(b, categoryLabelMasters), 'tr'),
        );
    }, [
        services,
        selectedMain,
        backofficeCategories,
        findMasterCategory,
        keysReferSameCategory,
        canonicalCategoryValue,
        isCategoryKeyPurged,
        categoryLabelMasters,
    ]);

    const filteredServices = useMemo(
        () =>
            services.filter(s => {
                if (!isBeautyServiceCatalogActive(s)) return false;
                const matchesSearch = s.name.toLocaleLowerCase('tr-TR').includes(searchTerm.toLocaleLowerCase('tr-TR'));
                const mainOk = selectedMain === 'all' || keysReferSameCategory(beautyServiceMainKey(s), selectedMain);
                const subOk = selectedSub === 'all' || keysReferSameCategory(beautyServiceSubKey(s), selectedSub);
                return matchesSearch && mainOk && subOk;
            }),
        [services, searchTerm, selectedMain, selectedSub, keysReferSameCategory],
    );

    useEffect(() => {
        if (selectedMain === 'all') setSelectedSub('all');
    }, [selectedMain]);

    const openCreate = () => {
        if (!assertBeautyAction(canCreateService, tm)) return;
        setEditing({ ...EMPTY_FORM });
        setIsEdit(false);
        setShowModal(true);
    };

    const openEdit = (svc: BeautyService) => {
        if (!assertBeautyAction(canUpdateService, tm)) return;
        const parentKey = String(svc.parent_category ?? '').trim();
        const leafKey = String(svc.category ?? '').trim();
        setEditing({
            ...svc,
            parent_category: parentKey ? canonicalCategoryValue(parentKey) : undefined,
            category: (leafKey ? canonicalCategoryValue(leafKey) : '') as BeautyService['category'],
        });
        setIsEdit(true);
        setShowModal(true);
    };

    const handleSave = async () => {
        if (!assertBeautyAction(isEdit ? canUpdateService : canCreateService, tm)) {
            throw new Error('validation');
        }
        if (!editing.name?.trim()) {
            toast.error(tm('bFillServiceNameToSave'));
            throw new Error('validation');
        }
        const parentKey = String(editing.parent_category ?? '').trim();
        const subKey = String(editing.category ?? '').trim();
        const payload: Partial<BeautyService> = {
            ...editing,
            parent_category: parentKey || undefined,
            category: (subKey || parentKey || ServiceCategory.BEAUTY) as BeautyService['category'],
        };
        setSaving(true);
        try {
            if (isEdit && editing.id) await updateService(editing.id, payload);
            else await createService(payload);
            setShowModal(false);
            toast.success(tm('bServiceSaved'));
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg !== 'validation') toast.error(msg);
            throw e;
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!assertBeautyAction(canDeleteService, tm)) return;
        try {
            await deleteService(id);
            toast.success(tm('bServiceDeleted'));
        } catch (e: unknown) {
            toast.error(e instanceof Error ? e.message : String(e));
        }
    };

    const openStaffPctModal = async (svc: BeautyService) => {
        setStaffPctModalSvc(svc);
        setStaffPctLoaded(false);
        const activeStaff = (await beautyService.getSpecialists().catch(() => []) as Array<{ id: string; is_active?: boolean }>);
        const staffList = activeStaff
            .filter(sp => sp?.is_active !== false)
            .map(sp => String(sp.id))
            .filter(Boolean);
        try {
            const rows = await beautyService.getServiceStaffCommissions(svc.id);
            const map = new Map(rows.map(r => [String(r.staff_id), Number(r.percent ?? 0) || 0]));
            setStaffPctDraft(
                staffList.map(sid => ({ staff_id: sid, percent: map.get(sid) ?? 0 })),
            );
        } catch {
            setStaffPctDraft(staffList.map(sid => ({ staff_id: sid, percent: 0 })));
        } finally {
            setStaffPctLoaded(true);
        }
    };

    const handleStaffPctSave = async () => {
        const svc = staffPctModalSvc;
        if (!svc) return;
        setStaffPctSaving(true);
        try {
            // Eski değerleri sıfırlayıp yeniden yazmak yerine yalnızca değişenleri upsert ediyoruz;
            // silinen (0'a düşen) personeller delete ile kaldırılır.
            for (const row of staffPctDraft) {
                const pct = Math.max(0, Math.min(100, Number(row.percent ?? 0) || 0));
                if (pct <= 0) {
                    await beautyService.deleteServiceStaffCommission(svc.id, row.staff_id).catch(() => undefined);
                } else {
                    await beautyService.upsertServiceStaffCommission(svc.id, row.staff_id, pct);
                }
            }
            toast.success(tm('bServiceStaffCommissionsSaved'));
            setStaffPctModalSvc(null);
            setStaffPctDraft([]);
        } catch (e: unknown) {
            toast.error(e instanceof Error ? e.message : String(e));
            throw e;
        } finally {
            setStaffPctSaving(false);
        }
    };

    const openBulkUpdateModal = () => {
        const firstKey = selectedRowKeys.length ? String(selectedRowKeys[0]) : '';
        const sample = firstKey ? services.find(s => s.id === firstKey) : undefined;
        setBulkUpdateDuration(Math.max(5, Number(sample?.duration_min) || 60));
        setBulkUpdateSessions(Math.max(1, Math.min(99, Math.round(Number(sample?.default_sessions ?? 1)))));
        setBulkUpdateModalOpen(true);
    };

    const handleBulkUpdateSave = async () => {
        const durRounded = Math.round(Number(bulkUpdateDuration));
        const sessionsRounded = Math.round(Number(bulkUpdateSessions));
        if (!Number.isFinite(durRounded) || durRounded < 5) {
            toast.error(tm('bBulkUpdateValidationDuration'));
            throw new Error('validation');
        }
        const dur = durRounded;
        const sessions = Number.isFinite(sessionsRounded)
            ? Math.max(1, Math.min(99, sessionsRounded))
            : 1;
        const keys = selectedRowKeys.map(String);
        if (keys.length === 0) {
            setBulkUpdateModalOpen(false);
            return;
        }
        setBulkUpdateSaving(true);
        try {
            const results = await Promise.allSettled(
                keys.map(async id => {
                    const s = services.find(x => x.id === id);
                    if (!s) throw new Error('notfound');
                    await beautyService.updateService(id, {
                        ...s,
                        duration_min: dur,
                        default_sessions: sessions,
                    });
                }),
            );
            await loadServices({ force: true });
            const ok = results.filter(r => r.status === 'fulfilled').length;
            const fail = results.length - ok;
            if (ok > 0) {
                toast.success(tm('bBulkUpdateSuccess').replace('{n}', String(ok)));
            }
            if (fail > 0) {
                toast.error(tm('bBulkUpdatePartial').replace('{ok}', String(ok)).replace('{fail}', String(fail)));
            }
            setBulkUpdateModalOpen(false);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg !== 'validation') toast.error(msg);
            throw e;
        } finally {
            setBulkUpdateSaving(false);
        }
    };

    const handleBulkDelete = async () => {
        const keys = selectedRowKeys.map(String);
        if (keys.length === 0) return;
        setBulkActionLoading(true);
        try {
            const results = await Promise.allSettled(keys.map(id => deleteService(id)));
            const ok = results.filter(r => r.status === 'fulfilled').length;
            const fail = results.length - ok;
            if (ok > 0) {
                toast.success(tm('bBulkServicesDeleted').replace('{n}', String(ok)));
            }
            if (fail > 0) {
                toast.error(tm('bBulkServicesDeletePartial').replace('{ok}', String(ok)).replace('{fail}', String(fail)));
            }
            setSelectedRowKeys(prev => {
                if (fail === 0) return [];
                const failedIds = new Set(
                    keys.filter((_, i) => results[i].status === 'rejected'),
                );
                return prev.filter(k => failedIds.has(String(k)));
            });
        } catch (e: unknown) {
            toast.error(e instanceof Error ? e.message : String(e));
        } finally {
            setBulkActionLoading(false);
        }
    };

    const formatCurrency = (amount: number) => formatMoneyAmount(amount, { minFrac: 0, maxFrac: 0 });

    const excelColumns = useMemo<ColumnDef<BeautyService, unknown>[]>(
        () => [
            { id: 'name', header: tm('bServiceLabel'), accessorFn: s => s.name },
            {
                id: 'parent_category',
                header: tm('bServiceMainCategoryFilter'),
                accessorFn: s =>
                    String(s.parent_category ?? '').trim()
                        ? categoryDisplayLabel(String(s.parent_category), categoryLabelMasters)
                        : '',
            },
            {
                id: 'category',
                header: tm('bServiceSubCategoryFilter'),
                accessorFn: s => categoryDisplayLabel(s.category, categoryLabelMasters),
            },
            { id: 'duration_min', header: tm('bDurationHeader'), accessorFn: s => s.duration_min },
            {
                id: 'default_sessions',
                header: tm('bServiceDefaultSessionsCol'),
                accessorFn: s => Math.max(1, Math.round(Number(s.default_sessions ?? 1))),
            },
            {
                id: 'follow_up_reminder_days',
                header: tm('bServiceFollowUpDaysShort'),
                accessorFn: s => {
                    const n = Number(s.follow_up_reminder_days);
                    return Number.isFinite(n) && n > 0 ? Math.round(n) : '';
                },
            },
            { id: 'price', header: tm('price'), accessorFn: s => s.price },
            { id: 'cost_price', header: tm('purchasePrice'), accessorFn: s => s.cost_price ?? 0 },
            {
                id: 'requires_device',
                header: tm('bDiagDevice'),
                accessorFn: s => (s.requires_device ? tm('bDiagDevice') : ''),
            },
            {
                id: 'is_active',
                header: tm('status'),
                accessorFn: s => (s.is_active ? tm('bStatusActive') : tm('inactive')),
            },
        ],
        [tm, categoryLabelMasters],
    );

    const handleExportExcel = () => {
        exportDataGridToExcel(
            filteredServices,
            excelColumns,
            tm('bServiceDefinitionsTitle') || 'hizmetler',
        );
    };

    const handleServiceExcelFile = useCallback(async (file: File | null) => {
        if (!file || excelImportLockRef.current) return;
        if (!isServiceExcelFileName(file.name)) {
            toast.error('Yalnızca Excel dosyası seçin (.xlsx veya .xls).');
            return;
        }
        excelImportLockRef.current = true;
        setExcelImportBusy(true);
        const toastId = 'service-excel-import';
        toast.loading('Hizmetler içe aktarılıyor…', { id: toastId });
        try {
            const outcome = await importServiceExcelBuffer(await file.arrayBuffer(), {
                getByName: async (name) => {
                    const found = services.find(s => s.name.toLowerCase() === name.toLowerCase());
                    return found ? { id: found.id, name: found.name } : null;
                },
                create: async (payload) => {
                    await createService(payload as Partial<BeautyService>);
                },
                update: async (id, payload) => {
                    await updateService(id, payload as Partial<BeautyService>);
                },
                ensureCategory: async (categoryName) => {
                    const existing = backofficeCategories.find(
                        c => String(c.name ?? '').trim().toLowerCase() === categoryName.toLowerCase() ||
                             String(c.code ?? '').trim().toLowerCase() === categoryName.toLowerCase()
                    );
                    if (!existing) {
                        await categoryAPI.create({ name: categoryName, code: categoryName });
                        await reloadBackofficeCategories();
                    }
                },
            });
            if (outcome.fileError) {
                toast.error(outcome.fileError, { id: toastId });
                return;
            }
            await loadServices({ force: true });
            const summary = formatServiceExcelImportSummary(outcome);
            if (outcome.created + outcome.updated === 0) {
                toast.error(outcome.errors[0]?.message || summary, { id: toastId });
            } else {
                toast.success(summary, { id: toastId });
            }
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : 'Excel içe aktarılamadı.';
            toast.error(message, { id: toastId });
        } finally {
            excelImportLockRef.current = false;
            setExcelImportBusy(false);
        }
    }, [services, backofficeCategories, createService, updateService, loadServices, reloadBackofficeCategories]);

    const columns: ColumnsType<BeautyService> = useMemo(
        () => [
            {
                title: tm('bServiceLabel'),
                key: 'name',
                ellipsis: true,
                render: (_, s) => {
                    const parentKey = String(s.parent_category ?? '').trim();
                    const catKey = s.category;
                    const catColor = parentKey
                        ? (findMasterCategory(parentKey)?.color || '#9333ea')
                        : (findMasterCategory(catKey)?.color || '#9333ea');
                    const catPath = parentKey
                        ? `${categoryDisplayLabel(parentKey, categoryLabelMasters)} › ${categoryDisplayLabel(catKey, categoryLabelMasters)}`
                        : categoryDisplayLabel(catKey, categoryLabelMasters);
                    return (
                    <Space direction="vertical" size={0}>
                        <Typography.Text strong className={!s.is_active ? 'text-[#bfbfbf]' : 'text-[#262626]'}>
                            {s.name}
                        </Typography.Text>
                        <div className="flex items-center gap-1.5">
                            <span style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: catColor, flexShrink: 0 }} />
                            <Typography.Text
                                type="secondary"
                                className="text-xs break-words [overflow-wrap:anywhere] line-clamp-2"
                                title={catPath}
                            >
                                {catPath}
                            </Typography.Text>
                        </div>
                    </Space>
                    );
                },
            },
            {
                title: tm('bDurationHeader'),
                dataIndex: 'duration_min',
                key: 'duration',
                width: 110,
                align: 'center',
                render: (min: number) => (
                    <Space size={6}>
                        <ClockCircleOutlined className="text-[#bfbfbf]" />
                        <span>{min} dk</span>
                    </Space>
                ),
            },
            {
                title: tm('bServiceDefaultSessionsCol'),
                dataIndex: 'default_sessions',
                key: 'default_sessions',
                width: 96,
                align: 'center',
                render: (n: number | undefined) => (
                    <Typography.Text>{Math.max(1, Math.round(Number(n ?? 1)))}</Typography.Text>
                ),
            },
            {
                title: tm('bServiceFollowUpDaysShort'),
                dataIndex: 'follow_up_reminder_days',
                key: 'follow_up_reminder_days',
                width: 120,
                align: 'center',
                render: (d: number | null | undefined) => {
                    const n = Number(d);
                    if (!Number.isFinite(n) || n <= 0) return <Typography.Text type="secondary">—</Typography.Text>;
                    return <Typography.Text>{Math.round(n)}</Typography.Text>;
                },
            },
            {
                title: tm('price'),
                dataIndex: 'price',
                key: 'price',
                width: 120,
                align: 'right',
                render: (p: number) => <Typography.Text strong>{formatCurrency(p)}</Typography.Text>,
            },
            {
                title: tm('purchasePrice'),
                dataIndex: 'cost_price',
                key: 'cost',
                width: 110,
                align: 'right',
                render: (p: number) => formatCurrency(p ?? 0),
            },
            {
                title: tm('bDiagDevice'),
                key: 'device',
                width: 120,
                align: 'center',
                render: (_, s) =>
                    s.requires_device ? <Tag color="blue">{tm('bDiagDevice')}</Tag> : <Typography.Text type="secondary">—</Typography.Text>,
            },
            {
                title: tm('status'),
                key: 'active',
                width: 100,
                align: 'center',
                render: (_, s) =>
                    s.is_active ? (
                        <Tag color="success">{tm('bStatusActive')}</Tag>
                    ) : (
                        <Tag>{tm('inactive')}</Tag>
                    ),
            },
            {
                title: '',
                key: 'actions',
                width: 160,
                fixed: 'right',
                align: 'center',
                render: (_, s) => (
                    <Space size={0}>
                        <Tooltip title={tm('bServiceStaffCommissionsOpenAria')}>
                            <Button
                                type="text"
                                size="small"
                                icon={<PercentOutlined />}
                                onClick={() => openStaffPctModal(s)}
                                aria-label={tm('bServiceStaffCommissionsOpenAria')}
                            />
                        </Tooltip>
                        {canUpdateService && (
                        <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEdit(s)} aria-label={tm('edit')} />
                        )}
                        {canDeleteService && (
                        <Popconfirm
                            title={tm('bServiceDeleteConfirm')}
                            okText={tm('delete')}
                            cancelText={tm('cancel')}
                            onConfirm={() => handleDelete(s.id)}
                        >
                            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={tm('delete')} />
                        </Popconfirm>
                        )}
                    </Space>
                ),
            },
        ],
        [tm, categoryLabelMasters, canUpdateService, canDeleteService],
    );

    const definedSubtitle = tm('bServicesPageSubtitle').replace(
        '{n}',
        String(services.filter(s => isBeautyServiceCatalogActive(s)).length),
    );

    return (
            <div className="flex min-h-0 w-full flex-col" style={{ backgroundColor: RETAILEX_PAGE_BG }}>
                <div className="w-full px-4 pb-4 pt-2">
                    <Card bordered className="!shadow-none" styles={{ body: { padding: 0 } }}>
                        <div
                            className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
                            style={{ borderColor: RETAILEX_BORDER_SUBTLE }}
                        >
                            <Space align="start" size={12}>
                                <div
                                    className="flex h-12 w-12 items-center justify-center rounded-md border bg-[#fafafa]"
                                    style={{ borderColor: RETAILEX_BORDER_SUBTLE, color: RETAILEX_PRIMARY }}
                                    aria-hidden
                                >
                                    <ScissorOutlined className="text-xl" />
                                </div>
                                <div>
                                    <Typography.Title
                                        level={5}
                                        className="!mb-0.5 !text-base !font-semibold"
                                        style={{ color: RETAILEX_TEXT_PRIMARY }}
                                    >
                                        {tm('bServiceDefinitionsTitle')}
                                    </Typography.Title>
                                    <Typography.Text type="secondary" className="text-xs">
                                        {catalogLoading ? tm('bLoading') : definedSubtitle}
                                    </Typography.Text>
                                </div>
                            </Space>
                            <Space size={8} wrap>
                                <Button
                                    icon={<FileExcelOutlined />}
                                    onClick={handleExportExcel}
                                    title={tm('exportExcel')}
                                    aria-label={tm('exportExcel')}
                                >
                                    {tm('exportExcel')}
                                </Button>
                                <Button
                                    icon={<FileExcelOutlined />}
                                    loading={excelImportBusy}
                                    onClick={() => excelImportInputRef.current?.click()}
                                    title="Excel'den İçe Aktar"
                                    aria-label="Excel'den İçe Aktar"
                                >
                                    {tm('import') || 'İçe Aktar'}
                                </Button>
                                <input
                                    ref={excelImportInputRef}
                                    type="file"
                                    accept={SERVICE_EXCEL_FILE_ACCEPT}
                                    className="hidden"
                                    aria-label="Excel dosyası seç"
                                    onChange={(event) => {
                                        const file = event.target.files?.[0] ?? null;
                                        event.target.value = '';
                                        void handleServiceExcelFile(file);
                                    }}
                                />
                                <Button
                                    onClick={downloadServiceExcelTemplate}
                                    title="Excel Şablonu İndir"
                                    aria-label="Excel Şablonu İndir"
                                >
                                    Şablon İndir
                                </Button>
                                {canCreateService && (
                                <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                                    {tm('bNewServiceAdd')}
                                </Button>
                                )}
                            </Space>
                        </div>

                        <div className="space-y-3 border-b px-4 py-3" style={{ borderColor: RETAILEX_BORDER_SUBTLE }}>
                            <Input.Search
                                allowClear
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                placeholder={tm('bSearchServicesPlaceholder')}
                                className="w-full"
                                size="middle"
                            />
                            <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <Typography.Text type="secondary" className="text-xs font-semibold">
                                        {tm('bServiceMainCategoryFilter')}
                                    </Typography.Text>
                                    <Space size={4} wrap>
                                        <Button type="dashed" size="small" icon={<PlusOutlined />} onClick={() => openCreateCategory()}>
                                            {tm('bNewCategory')}
                                        </Button>
                                        {selectedMain !== 'all' && (
                                            <>
                                                <Button
                                                    size="small"
                                                    icon={<EditOutlined />}
                                                    onClick={() => openEditCategory(selectedMain)}
                                                    aria-label={tm('bEditCategory')}
                                                >
                                                    {tm('edit')}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    danger
                                                    icon={<DeleteOutlined />}
                                                    aria-label={tm('bDeleteCategory')}
                                                    onClick={() => requestDeleteCategory(selectedMain)}
                                                >
                                                    {tm('delete')}
                                                </Button>
                                            </>
                                        )}
                                    </Space>
                                </div>
                                <Space wrap size={[8, 8]}>
                                    <Button
                                        type={selectedMain === 'all' ? 'primary' : 'default'}
                                        size="small"
                                        onClick={() => {
                                            setSelectedMain('all');
                                            setSelectedSub('all');
                                        }}
                                    >
                                        {tm('all')}
                                    </Button>
                                    {serviceMainKeys.map(mk => {
                                        const catColor = findMasterCategory(mk)?.color || '#9333ea';
                                        const isSelected = selectedMain === mk;
                                        return (
                                            <Button
                                                key={mk}
                                                type={isSelected ? 'primary' : 'default'}
                                                size="small"
                                                onClick={() => {
                                                    setSelectedMain(mk);
                                                    setSelectedSub('all');
                                                }}
                                                style={isSelected ? undefined : { 
                                                    backgroundColor: `${catColor}80`,
                                                    borderColor: 'transparent'
                                                }}
                                            >
                                                {categoryDisplayLabel(mk, categoryLabelMasters)}
                                            </Button>
                                        );
                                    })}
                                </Space>
                                {selectedMain !== 'all' && serviceSubKeysForMain.length > 1 && (
                                    <>
                                        <Typography.Text type="secondary" className="text-xs font-semibold block pt-1">
                                            {tm('bServiceSubCategoryFilter')}
                                        </Typography.Text>
                                        <Space wrap size={[8, 8]}>
                                            <Button
                                                type={selectedSub === 'all' ? 'primary' : 'default'}
                                                size="small"
                                                onClick={() => setSelectedSub('all')}
                                            >
                                                {tm('all')}
                                            </Button>
                                            {serviceSubKeysForMain.map(sk => {
                                                const subCatColor = findMasterCategory(sk)?.color || '#9333ea';
                                                const isSubSelected = selectedSub === sk;
                                                return (
                                                    <Button
                                                        key={sk}
                                                        type={isSubSelected ? 'primary' : 'default'}
                                                        size="small"
                                                        onClick={() => setSelectedSub(sk)}
                                                        style={isSubSelected ? undefined : {
                                                            backgroundColor: `${subCatColor}80`,
                                                            borderColor: 'transparent'
                                                        }}
                                                    >
                                                        {categoryDisplayLabel(sk, categoryLabelMasters)}
                                                    </Button>
                                                );
                                            })}
                                        </Space>
                                    </>
                                )}
                            </div>
                        </div>

                        {selectedRowKeys.length > 0 && (
                            <div
                                className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
                                style={{ borderColor: RETAILEX_BORDER_SUBTLE, backgroundColor: 'rgba(114, 46, 209, 0.06)' }}
                            >
                                <Typography.Text className="text-sm" style={{ color: RETAILEX_TEXT_PRIMARY }}>
                                    {tm('bBulkServicesSelected').replace('{n}', String(selectedRowKeys.length))}
                                </Typography.Text>
                                <Space wrap size="small">
                                    <Button size="small" onClick={() => setSelectedRowKeys([])}>
                                        {tm('bBulkClearSelection')}
                                    </Button>
                                    <Button size="small" type="primary" ghost icon={<FormOutlined />} onClick={openBulkUpdateModal}>
                                        {tm('bBulkUpdateDurationSessions')}
                                    </Button>
                                    <Popconfirm
                                        title={tm('bBulkDeleteServicesConfirm').replace('{n}', String(selectedRowKeys.length))}
                                        okText={tm('delete')}
                                        cancelText={tm('cancel')}
                                        okButtonProps={{ loading: bulkActionLoading }}
                                        onConfirm={handleBulkDelete}
                                    >
                                        <Button size="small" danger type="primary" ghost>
                                            {tm('bBulkDeleteSelected')}
                                        </Button>
                                    </Popconfirm>
                                </Space>
                            </div>
                        )}

                        <Table<BeautyService>
                            rowKey="id"
                            size="middle"
                            bordered
                            loading={catalogLoading}
                            columns={columns}
                            dataSource={filteredServices}
                            rowSelection={{
                                selectedRowKeys,
                                onChange: setSelectedRowKeys,
                                preserveSelectedRowKeys: true,
                                columnWidth: 48,
                            }}
                            rowClassName={record => (!record.is_active ? 'opacity-60' : '')}
                            pagination={{
                                defaultPageSize: 20,
                                showSizeChanger: true,
                                pageSizeOptions: [10, 20, 50, 100],
                                showTotal: (total, range) => `${range[0]}-${range[1]} / ${total}`,
                                className: 'px-4 py-3',
                            }}
                            locale={{
                                emptyText: (
                                    <div className="py-12">
                                        <ScissorOutlined className="mb-2 text-3xl text-[#d9d9d9]" />
                                        <Typography.Text type="secondary" className="block">
                                            {searchTerm || selectedMain !== 'all' || selectedSub !== 'all'
                                                ? tm('bServiceNotFound')
                                                : tm('bNoServicesDefined')}
                                        </Typography.Text>
                                        {!searchTerm && selectedMain === 'all' && selectedSub === 'all' && (
                                            <>
                                                <Typography.Text type="secondary" className="mt-2 block text-xs">
                                                    {String(tm('bNoServicesFirmHint') || '')
                                                        .replace('{firmNr}', firmNr)
                                                        .replace('{firmName}', firmName || firmNr)
                                                        .replace('{table}', `beauty.rex_${firmNr}_beauty_services`)}
                                                </Typography.Text>
                                                {error ? (
                                                    <Typography.Text type="danger" className="mt-2 block text-xs">
                                                        {error}
                                                    </Typography.Text>
                                                ) : null}
                                                {canCreateService && (
                                                <Button type="primary" className="mt-4" icon={<PlusOutlined />} onClick={openCreate}>
                                                    {tm('bNewServiceAdd')}
                                                </Button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                ),
                            }}
                            scroll={{ x: 1080 }}
                        />
                    </Card>
                </div>

                <RetailExFlatModal
                    open={categoryModalOpen}
                    onClose={() => setCategoryModalOpen(false)}
                    title={categoryModalMode === 'edit' ? tm('bEditCategory') : tm('bNewCategory')}
                    headerIcon={<FormOutlined className="text-xl" aria-hidden />}
                    maxWidthClass="max-w-md"
                    nested
                    cancelLabel={tm('cancel')}
                    confirmLabel={categoryModalSaving ? tm('bSaving') : tm('save')}
                    confirmLoading={categoryModalSaving}
                    onConfirm={async () => {
                        try {
                            await handleCategoryModalSave();
                        } catch {
                            /* handled */
                        }
                    }}
                >
                    <div className="flex w-full flex-col gap-4">
                        <div>
                            <RetailExFlatFieldLabel required>{tm('bCategoryName')}</RetailExFlatFieldLabel>
                            <Input
                                className="!rounded-2xl !px-4 !py-2.5"
                                value={categoryModalName}
                                onChange={e => setCategoryModalName(e.target.value)}
                                placeholder="Lazer"
                                autoFocus
                            />
                        </div>
                        <div>
                            <RetailExFlatFieldLabel>{tm('bColor') || 'Renk'}</RetailExFlatFieldLabel>
                            <div className="flex flex-wrap gap-2 mt-2">
                                {['#9333ea', '#6366f1', '#ec4899', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#14b8a6', '#8b5cf6', '#f43f5e', '#06b6d4', '#84cc16'].map(clr => (
                                    <button
                                        key={clr}
                                        type="button"
                                        onClick={() => setCategoryModalColor(clr)}
                                        className="rounded-full transition-transform hover:scale-110"
                                        style={{
                                            width: 28,
                                            height: 28,
                                            backgroundColor: clr,
                                            border: categoryModalColor === clr ? '3px solid #1f2937' : '2px solid #e5e7eb',
                                            boxShadow: categoryModalColor === clr ? '0 0 0 2px #fff inset' : 'none',
                                        }}
                                        title={clr}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>
                </RetailExFlatModal>

                <RetailExFlatModal
                    open={categoryDeleteConfirmOpen}
                    onClose={() => {
                        if (categoryDeleteSaving) return;
                        setCategoryDeleteConfirmOpen(false);
                        setCategoryDeletePendingKey('');
                    }}
                    title={tm('bDeleteCategory')}
                    subtitle={tm('bCategoryDeleteConfirm').replace(
                        '{name}',
                        categoryDisplayLabel(categoryDeletePendingKey, categoryLabelMasters),
                    )}
                    headerIcon={<DeleteOutlined className="text-xl" aria-hidden />}
                    maxWidthClass="max-w-md"
                    nested
                    cancelLabel={tm('cancel')}
                    confirmLabel={categoryDeleteSaving ? tm('bSaving') : tm('delete')}
                    confirmLoading={categoryDeleteSaving}
                    onConfirm={async () => {
                        setCategoryDeleteSaving(true);
                        try {
                            await handleDeleteCategory(categoryDeletePendingKey);
                            setCategoryDeleteConfirmOpen(false);
                            setCategoryDeletePendingKey('');
                        } catch {
                            /* handled */
                        } finally {
                            setCategoryDeleteSaving(false);
                        }
                    }}
                >
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                        {tm('bCategoryDeleteConfirm').replace(
                            '{name}',
                            categoryDisplayLabel(categoryDeletePendingKey, categoryLabelMasters),
                        )}
                    </p>
                </RetailExFlatModal>

                <RetailExFlatModal
                    open={reassignModalOpen}
                    onClose={() => setReassignModalOpen(false)}
                    title={tm('bCategoryReassignTitle')}
                    subtitle={tm('bCategoryInUse').replace(
                        '{n}',
                        String(
                            services.filter(
                                s =>
                                    keysReferSameCategory(beautyServiceMainKey(s), reassignFromKey) ||
                                    keysReferSameCategory(beautyServiceSubKey(s), reassignFromKey),
                            ).length,
                        ),
                    )}
                    headerIcon={<FormOutlined className="text-xl" aria-hidden />}
                    maxWidthClass="max-w-md"
                    nested
                    cancelLabel={tm('cancel')}
                    confirmLabel={reassignSaving ? tm('bSaving') : tm('bCategoryReassignDelete')}
                    confirmLoading={reassignSaving}
                    onConfirm={async () => {
                        try {
                            await handleReassignAndDelete();
                        } catch {
                            /* handled */
                        }
                    }}
                >
                    <div className="flex w-full flex-col gap-4">
                        <div>
                            <RetailExFlatFieldLabel required>{tm('bCategoryReassignTarget')}</RetailExFlatFieldLabel>
                            <select
                                className="w-full appearance-none rounded-2xl border border-slate-200 bg-white px-4 py-2.5 pr-11 text-sm font-medium text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500"
                                value={reassignTargetKey}
                                onChange={e => setReassignTargetKey(e.target.value)}
                            >
                                <option value="">{tm('bCategoryReassignPick')}</option>
                                {categories
                                    .filter(c => c.value !== reassignFromKey)
                                    .map(c => (
                                        <option key={c.value} value={c.value}>
                                            {c.label}
                                        </option>
                                    ))}
                            </select>
                        </div>
                    </div>
                </RetailExFlatModal>

                <RetailExFlatModal
                    open={bulkUpdateModalOpen}
                    onClose={() => setBulkUpdateModalOpen(false)}
                    title={tm('bBulkUpdateModalTitle')}
                    subtitle={tm('bBulkUpdateModalSubtitle').replace('{n}', String(selectedRowKeys.length))}
                    headerIcon={<ClockCircleOutlined className="text-xl" aria-hidden />}
                    maxWidthClass="max-w-md"
                    cancelLabel={tm('cancel')}
                    confirmLabel={bulkUpdateSaving ? tm('bSaving') : tm('bBulkUpdateApply')}
                    confirmLoading={bulkUpdateSaving}
                    onConfirm={async () => {
                        try {
                            await handleBulkUpdateSave();
                        } catch {
                            /* handled */
                        }
                    }}
                >
                    <div className="flex w-full flex-col gap-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                                <RetailExFlatFieldLabel required>{tm('bDurationMin')}</RetailExFlatFieldLabel>
                                <InputNumber
                                    className="w-full !rounded-2xl"
                                    min={5}
                                    value={bulkUpdateDuration}
                                    onChange={v => setBulkUpdateDuration(Math.max(5, Number(v) || 5))}
                                />
                            </div>
                            <div>
                                <RetailExFlatFieldLabel required>{tm('bServiceDefaultSessions')}</RetailExFlatFieldLabel>
                                <InputNumber
                                    className="w-full !rounded-2xl"
                                    min={1}
                                    max={99}
                                    value={bulkUpdateSessions}
                                    onChange={v => setBulkUpdateSessions(Math.max(1, Math.min(99, Number(v) || 1)))}
                                />
                            </div>
                        </div>
                    </div>
                </RetailExFlatModal>

                <RetailExFlatModal
                    open={!!staffPctModalSvc}
                    onClose={() => {
                        if (staffPctSaving) return;
                        setStaffPctModalSvc(null);
                        setStaffPctDraft([]);
                    }}
                    title={tm('bServiceStaffCommissionsTitle')}
                    subtitle={staffPctModalSvc?.name}
                    headerIcon={<PercentOutlined className="text-xl" aria-hidden />}
                    maxWidthClass="max-w-2xl"
                    cancelLabel={tm('cancel')}
                    confirmLabel={staffPctSaving ? tm('bSaving') : tm('bServiceStaffCommissionsSave')}
                    confirmLoading={staffPctSaving}
                    onConfirm={async () => {
                        try {
                            await handleStaffPctSave();
                        } catch {
                            /* handled */
                        }
                    }}
                >
                    <div className="flex w-full flex-col gap-3">
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {tm('bServiceStaffCommissionsSubtitle')}
                        </p>
                        {!staffPctLoaded ? (
                            <div className="py-6 text-center text-sm text-slate-400">{tm('bLoading')}</div>
                        ) : staffPctDraft.length === 0 ? (
                            <div className="py-6 text-center text-sm text-slate-400">{tm('bServiceStaffCommissionsEmpty')}</div>
                        ) : (
                            <div className="space-y-2 max-h-[min(60vh,420px)] overflow-y-auto pr-1">
                                {staffPctDraft.map(row => {
                                    const sid = row.staff_id;
                                    const sp = specialists.find(s => String(s.id) === sid);
                                    return (
                                        <div
                                            key={sid}
                                            className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                                        >
                                            <div className="flex-1 min-w-0">
                                                <div className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                                                    {sp?.name ?? sid}
                                                </div>
                                                <div className="text-[10px] text-slate-500 uppercase tracking-wider">
                                                    {sp?.specialty ?? '—'}
                                                </div>
                                            </div>
                                            <div className="w-32 shrink-0">
                                                <InputNumber
                                                    className="w-full !rounded-xl"
                                                    min={0}
                                                    max={100}
                                                    step={0.01}
                                                    value={row.percent}
                                                    onChange={v => {
                                                        const next = Math.max(0, Math.min(100, Number(v) || 0));
                                                        setStaffPctDraft(prev =>
                                                            prev.map(r => r.staff_id === sid ? { ...r, percent: next } : r),
                                                        );
                                                    }}
                                                    formatter={(value) => value != null ? `% ${value}` : ''}
                                                    parser={((value: string | undefined) => {
                                                        const num = String(value ?? '').replace(/[^\d.]/g, '');
                                                        return num === '' ? 0 : Number(num);
                                                    }) as any}
                                                    aria-label={tm('bServiceStaffCommissionsTitle')}
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        <p className="text-[11px] text-slate-400 leading-relaxed">
                            {tm('bServiceStaffCommissionsHelp')}
                        </p>
                    </div>
                </RetailExFlatModal>

                <RetailExFlatModal
                    open={showModal}
                    onClose={() => setShowModal(false)}
                    title={isEdit ? tm('bEditServiceTitle') : tm('bNewServiceTitle')}
                    headerIcon={<Scissors className="h-5 w-5" aria-hidden />}
                    maxWidthClass="max-w-3xl"
                    cancelLabel={tm('cancel')}
                    confirmLabel={saving ? tm('bSaving') : tm('save')}
                    confirmLoading={saving}
                    onConfirm={async () => {
                        try {
                            await handleSave();
                        } catch {
                            /* handled */
                        }
                    }}
                >
                    <div className="flex w-full flex-col gap-6">
                        <section className="space-y-4">
                            <div>
                                <RetailExFlatFieldLabel required useSentenceCase>
                                    {tm('bServiceLabel')}
                                </RetailExFlatFieldLabel>
                                <Input
                                    className="!rounded-2xl !px-4 !py-2.5"
                                    value={editing.name ?? ''}
                                    onChange={e => setEditing(p => ({ ...p, name: e.target.value }))}
                                    placeholder="Lazer epilasyon"
                                />
                            </div>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start">
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        <span className="inline-flex items-center gap-1.5">
                                            {tm('bServiceParentCategoryField')}
                                            <Tooltip title={tm('bServiceParentCategoryHint')}>
                                                <InfoCircleOutlined
                                                    className="text-slate-400 hover:text-blue-500 transition-colors"
                                                    aria-label={tm('bServiceParentCategoryHint')}
                                                />
                                            </Tooltip>
                                        </span>
                                    </RetailExFlatFieldLabel>
                                    <div className="flex items-center gap-2">
                                        <div className="relative min-w-0 flex-1">
                                            <select
                                                className="w-full appearance-none rounded-2xl border border-slate-200 bg-white px-4 py-2.5 pr-11 text-sm font-medium text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500"
                                                value={String(editing.parent_category ?? '')}
                                                onChange={e => {
                                                    const next = e.target.value.trim();
                                                    setEditing(p => ({
                                                        ...p,
                                                        parent_category: next || undefined,
                                                        category: '' as BeautyService['category'],
                                                    }));
                                                }}
                                                aria-label={tm('bServiceParentCategoryField')}
                                            >
                                                <option value="">{tm('bServiceMainCategoryPlaceholder')}</option>
                                                {formMainCategoryOptions.map(o => (
                                                    <option key={o.value} value={o.value}>
                                                        {o.label}
                                                    </option>
                                                ))}
                                                {selectedFormParent &&
                                                    !formMainCategoryOptions.some(
                                                        o =>
                                                            o.value === selectedFormParent ||
                                                            keysReferSameCategory(o.value, selectedFormParent),
                                                    ) && (
                                                        <option value={selectedFormParent}>
                                                            {categoryDisplayLabel(selectedFormParent, categoryLabelMasters)}
                                                        </option>
                                                    )}
                                            </select>
                                            <ChevronDown
                                                className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
                                                aria-hidden
                                            />
                                        </div>
                                        <Space size={4} className="shrink-0">
                                            <Tooltip title={tm('bNewCategory')}>
                                                <Button
                                                    type="dashed"
                                                    icon={<PlusOutlined />}
                                                    onClick={() => openCreateCategory('parent')}
                                                    aria-label={tm('bNewCategory')}
                                                />
                                            </Tooltip>
                                            <Tooltip title={tm('bEditCategory')}>
                                                <Button
                                                    type="default"
                                                    icon={<EditOutlined />}
                                                    disabled={!String(editing.parent_category ?? '').trim()}
                                                    onClick={() =>
                                                        openEditCategory(String(editing.parent_category ?? ''))
                                                    }
                                                    aria-label={tm('bEditCategory')}
                                                />
                                            </Tooltip>
                                            <Tooltip title={tm('bDeleteCategory')}>
                                                <Button
                                                    danger
                                                    icon={<DeleteOutlined />}
                                                    disabled={!String(editing.parent_category ?? '').trim()}
                                                    aria-label={tm('bDeleteCategory')}
                                                    onClick={() =>
                                                        requestDeleteCategory(String(editing.parent_category ?? ''))
                                                    }
                                                />
                                            </Tooltip>
                                        </Space>
                                    </div>
                                </div>
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('bServiceSubCategoryFilter')}
                                    </RetailExFlatFieldLabel>
                                    <div className="flex items-center gap-2">
                                        <div className="relative min-w-0 flex-1">
                                            <select
                                                className="w-full appearance-none rounded-2xl border border-slate-200 bg-white px-4 py-2.5 pr-11 text-sm font-medium text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400"
                                                value={selectedFormParent ? String(editing.category ?? '') : ''}
                                                disabled={!selectedFormParent}
                                                onChange={e =>
                                                    setEditing(p => ({
                                                        ...p,
                                                        category: e.target.value.trim() as BeautyService['category'],
                                                    }))
                                                }
                                                aria-label={tm('bServiceSubCategoryFilter')}
                                            >
                                                <option value="">
                                                    {selectedFormParent
                                                        ? tm('bServiceSubCategoryPlaceholder')
                                                        : tm('bSelectMainCategoryFirst')}
                                                </option>
                                                {formSubCategoryOptions.map(o => (
                                                    <option key={o.value} value={o.value}>
                                                        {o.label}
                                                    </option>
                                                ))}
                                                {selectedFormParent &&
                                                    String(editing.category ?? '').trim() &&
                                                    !formSubCategoryOptions.some(
                                                        o =>
                                                            o.value === String(editing.category ?? '').trim() ||
                                                            keysReferSameCategory(
                                                                o.value,
                                                                String(editing.category ?? ''),
                                                            ),
                                                    ) && (
                                                        <option value={String(editing.category ?? '')}>
                                                            {categoryDisplayLabel(
                                                                String(editing.category ?? ''),
                                                                categoryLabelMasters,
                                                            )}
                                                        </option>
                                                    )}
                                            </select>
                                            <ChevronDown
                                                className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
                                                aria-hidden
                                            />
                                        </div>
                                        <Space size={4} className="shrink-0">
                                            <Tooltip title={tm('bNewCategory')}>
                                                <Button
                                                    type="dashed"
                                                    icon={<PlusOutlined />}
                                                    disabled={!selectedFormParent}
                                                    onClick={() => openCreateCategory('sub')}
                                                    aria-label={tm('bNewCategory')}
                                                />
                                            </Tooltip>
                                            <Tooltip title={tm('bEditCategory')}>
                                                <Button
                                                    type="default"
                                                    icon={<EditOutlined />}
                                                    disabled={!String(editing.category ?? '').trim()}
                                                    onClick={() => openEditCategory(String(editing.category ?? ''))}
                                                    aria-label={tm('bEditCategory')}
                                                />
                                            </Tooltip>
                                            <Tooltip title={tm('bDeleteCategory')}>
                                                <Button
                                                    danger
                                                    icon={<DeleteOutlined />}
                                                    disabled={!String(editing.category ?? '').trim()}
                                                    aria-label={tm('bDeleteCategory')}
                                                    onClick={() =>
                                                        requestDeleteCategory(String(editing.category ?? ''))
                                                    }
                                                />
                                            </Tooltip>
                                        </Space>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <div className="h-px shrink-0 bg-slate-100 dark:bg-slate-700/80" aria-hidden />

                        <section className="space-y-4">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('bServiceDefaultSessions')}
                                    </RetailExFlatFieldLabel>
                                    <InputNumber
                                        className="w-full !rounded-2xl"
                                        min={1}
                                        max={99}
                                        value={editing.default_sessions ?? 1}
                                        onChange={v =>
                                            setEditing(p => ({ ...p, default_sessions: Math.max(1, Number(v) || 1) }))
                                        }
                                    />
                                </div>
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        <span className="inline-flex items-center gap-1.5">
                                            {tm('bServiceFollowUpDaysShort')}
                                            <Tooltip title={tm('bServiceFollowUpDaysHint')}>
                                                <InfoCircleOutlined
                                                    className="text-slate-400 hover:text-blue-500 transition-colors"
                                                    aria-label={tm('bServiceFollowUpDaysHint')}
                                                />
                                            </Tooltip>
                                        </span>
                                    </RetailExFlatFieldLabel>
                                    <InputNumber
                                        className="w-full !rounded-2xl"
                                        min={1}
                                        max={3650}
                                        placeholder="—"
                                        value={
                                            editing.follow_up_reminder_days != null &&
                                            Number.isFinite(Number(editing.follow_up_reminder_days)) &&
                                            Number(editing.follow_up_reminder_days) > 0
                                                ? Math.round(Number(editing.follow_up_reminder_days))
                                                : null
                                        }
                                        onChange={v =>
                                            setEditing(p => ({
                                                ...p,
                                                follow_up_reminder_days:
                                                    v == null || !Number.isFinite(Number(v)) || Number(v) <= 0
                                                        ? undefined
                                                        : Math.min(3650, Math.round(Number(v))),
                                            }))
                                        }
                                    />
                                </div>
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('bDurationMin')}
                                    </RetailExFlatFieldLabel>
                                    <InputNumber
                                        className="w-full !rounded-2xl"
                                        min={5}
                                        value={editing.duration_min ?? 60}
                                        onChange={v => setEditing(p => ({ ...p, duration_min: Number(v) || 0 }))}
                                    />
                                </div>
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('price')}
                                    </RetailExFlatFieldLabel>
                                    <InputNumber
                                        className="w-full !rounded-2xl"
                                        min={0}
                                        value={editing.price ?? 0}
                                        onChange={v => setEditing(p => ({ ...p, price: Number(v) || 0 }))}
                                    />
                                </div>
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('purchasePrice')}
                                    </RetailExFlatFieldLabel>
                                    <InputNumber
                                        className="w-full !rounded-2xl"
                                        min={0}
                                        value={editing.cost_price ?? 0}
                                        onChange={v => setEditing(p => ({ ...p, cost_price: Number(v) || 0 }))}
                                    />
                                </div>
                                <div className="min-w-0">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('bCommissionPercentShort')}
                                    </RetailExFlatFieldLabel>
                                    <InputNumber
                                        className="w-full !rounded-2xl"
                                        min={0}
                                        max={100}
                                        value={editing.commission_rate ?? 0}
                                        onChange={v => setEditing(p => ({ ...p, commission_rate: Number(v) || 0 }))}
                                    />
                                </div>
                            </div>
                        </section>

                        <div className="h-px shrink-0 bg-slate-100 dark:bg-slate-700/80" aria-hidden />

                        <section className="space-y-4">
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                                <div className="min-w-0 shrink-0 sm:w-48">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('bColorLabel')}
                                    </RetailExFlatFieldLabel>
                                    <div className="flex items-center gap-3">
                                        <input
                                            type="color"
                                            value={editing.color ?? RETAILEX_PRIMARY}
                                            onChange={e => setEditing(p => ({ ...p, color: e.target.value }))}
                                            className="h-10 w-16 shrink-0 cursor-pointer rounded-xl border border-slate-200 bg-transparent dark:border-slate-600"
                                        />
                                        <Typography.Text
                                            type="secondary"
                                            className="font-mono text-sm tabular-nums"
                                        >
                                            {editing.color ?? RETAILEX_PRIMARY}
                                        </Typography.Text>
                                    </div>
                                </div>
                                <div className="min-w-0 flex-1">
                                    <RetailExFlatFieldLabel useSentenceCase>
                                        {tm('description')}
                                    </RetailExFlatFieldLabel>
                                    <Input.TextArea
                                        className="!rounded-2xl !px-4 !py-2.5"
                                        rows={3}
                                        value={editing.description ?? ''}
                                        onChange={e => setEditing(p => ({ ...p, description: e.target.value }))}
                                    />
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-2xl border border-slate-100 bg-slate-50/80 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40">
                                <Checkbox
                                    checked={editing.requires_device ?? false}
                                    onChange={e => setEditing(p => ({ ...p, requires_device: e.target.checked }))}
                                >
                                    {tm('bDeviceZorunlu') ?? 'Cihaz zorunlu'}
                                </Checkbox>
                                <Checkbox
                                    checked={editing.is_active ?? true}
                                    onChange={e => setEditing(p => ({ ...p, is_active: e.target.checked }))}
                                >
                                    {tm('active')}
                                </Checkbox>
                            </div>
                        </section>
                    </div>
                </RetailExFlatModal>
            </div>
    );
}
