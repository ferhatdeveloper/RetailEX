/**
 * Malzeme Yönetim Fişi Editörü - ERP Stil
 *
 * Fiş türleri (trcode):
 * - Giriş fişleri (stok artırır): Depo Giriş (51), Üretimden Giriş (2), Sayım Fazlası (26)
 * - Çıkış fişleri (stok azaltır): Depo Çıkış (52), Sarf (1), Fire (11), Sayım Eksiği (50)
 * - Transfer fişi (5): Toplam stok değişmez, depolar arası aktarım
 *
 * Maliyet hesaplama:
 * - Giriş fişleri: Ağırlıklı ortalama maliyet (WAC) yeniden hesaplanır
 * - Çıkış fişleri: Mevcut WAC ile çıkış maliyeti üretilir
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ChevronDown,
    FileText,
    Plus,
    Printer,
    Save,
    Search,
    Trash2,
    X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '../../../contexts/LanguageContext';
import { productAPI } from '../../../services/api/products';
import type { Product } from '../../../core/types';
import {
    stockMovementAPI,
    type MaterialSlipAddMenuItem,
} from '../../../services/stockMovementAPI';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../../shared/PercentBodyModal';
import { formatNumber } from '../../../utils/formatNumber';

interface SlipLine {
    uid: string;
    productId: string;
    productCode: string;
    productName: string;
    productDesc2: string;
    unit: string;
    qty: string;
    unitPrice: string;
    discountPercent: string;
    currentStock: number;
    currentCost: number;
    warehouseId: string;
}

function num(raw: string): number {
    const x = parseFloat(String(raw).replace(',', '.'));
    return Number.isFinite(x) ? x : 0;
}

function newLine(defaultWarehouseId: string): SlipLine {
    return {
        uid: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        productId: '',
        productCode: '',
        productName: '',
        productDesc2: '',
        unit: 'Adet',
        qty: '',
        unitPrice: '',
        discountPercent: '',
        currentStock: 0,
        currentCost: 0,
        warehouseId: defaultWarehouseId,
    };
}

function generateSlipNo(): string {
    const now = new Date();
    const y = now.getFullYear().toString().slice(-2);
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const r = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
    return `${y}${m}${d}${r}`;
}

function getCurrentTime(): string {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
}

export interface StockSlipEditorModalProps {
    open: boolean;
    onClose: () => void;
    slipConfig: MaterialSlipAddMenuItem;
    warehouses: Array<{ id: string; name: string }>;
    onSaved?: () => void;
}

export function StockSlipEditorModal({
    open,
    onClose,
    slipConfig,
    warehouses,
    onSaved,
}: StockSlipEditorModalProps) {
    const { tm } = useLanguage();

    const defaultWarehouseId = warehouses[0]?.id || '';

    const [slipNo] = useState(() => generateSlipNo());
    const [slipTime] = useState(() => getCurrentTime());
    const [lines, setLines] = useState<SlipLine[]>(() => [newLine(defaultWarehouseId)]);
    const [docDate, setDocDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
    const [warehouseId, setWarehouseId] = useState<string>(defaultWarehouseId);
    const [targetWarehouseId, setTargetWarehouseId] = useState<string>('');
    const [description, setDescription] = useState<string>('');
    const [docNo, setDocNo] = useState<string>('');

    const [searchQ, setSearchQ] = useState('');
    const [searchResults, setSearchResults] = useState<Product[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchLineUid, setSearchLineUid] = useState<string | null>(null);

    const [saving, setSaving] = useState(false);

    const isTransfer = slipConfig.movement_type === 'transfer';
    const isEntry = slipConfig.movement_type === 'in';
    const isExit = slipConfig.movement_type === 'out';

    const slipTypeLabel = useMemo(() => {
        const fallbacks: Record<string, string> = {
            slipInterWarehouseTransfer: 'Depolar Arası Transfer Fişi',
            slipWarehouseEntry: 'Depo Giriş Fişi',
            slipWarehouseExit: 'Depo Çıkış Fişi',
            slipCountSurplus: 'Sayım Fazlası Fişi',
            slipCountDeficit: 'Sayım Eksiği Fişi',
            slipConsumption: 'Sarf Fişi',
            slipWastage: 'Fire Fişi',
            slipProductionEntry: 'Üretimden Giriş Fişi',
        };
        return tm(slipConfig.labelKey) || fallbacks[slipConfig.labelKey] || slipConfig.labelKey;
    }, [tm, slipConfig.labelKey]);

    useEffect(() => {
        if (warehouses.length > 0 && !warehouseId) {
            setWarehouseId(warehouses[0].id);
        }
    }, [warehouses, warehouseId]);

    const searchProducts = useCallback(async (q: string) => {
        if (!q.trim()) {
            setSearchResults([]);
            return;
        }
        setSearching(true);
        try {
            const all = await productAPI.getAll();
            const lq = q.toLowerCase();
            const hits = all
                .filter(
                    (p) =>
                        p.name?.toLowerCase().includes(lq) ||
                        p.barcode?.toLowerCase().includes(lq) ||
                        p.item_code?.toLowerCase().includes(lq)
                )
                .slice(0, 20);
            setSearchResults(hits);
        } catch {
            setSearchResults([]);
        } finally {
            setSearching(false);
        }
    }, []);

    useEffect(() => {
        const timer = setTimeout(() => {
            if (searchQ) searchProducts(searchQ);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchQ, searchProducts]);

    const selectProduct = (product: Product, lineUid: string) => {
        setLines((prev) =>
            prev.map((ln) =>
                ln.uid === lineUid
                    ? {
                          ...ln,
                          productId: product.id,
                          productCode: product.item_code || product.barcode || '',
                          productName: product.name || '',
                          productDesc2: '',
                          unit: product.unit || 'Adet',
                          currentStock: Number(product.stock) || 0,
                          currentCost: Number(product.cost) || 0,
                          unitPrice: isEntry ? '' : String(product.cost || ''),
                      }
                    : ln
            )
        );
        setSearchQ('');
        setSearchResults([]);
        setSearchLineUid(null);
    };

    const updateLine = (uid: string, field: keyof SlipLine, value: string) => {
        setLines((prev) =>
            prev.map((ln) => (ln.uid === uid ? { ...ln, [field]: value } : ln))
        );
    };

    const removeLine = (uid: string) => {
        setLines((prev) => {
            const filtered = prev.filter((ln) => ln.uid !== uid);
            return filtered.length === 0 ? [newLine(warehouseId)] : filtered;
        });
    };

    const addLine = () => {
        setLines((prev) => [...prev, newLine(warehouseId)]);
    };

    const validLines = lines.filter((ln) => ln.productId && num(ln.qty) > 0);

    const totals = useMemo(() => {
        let totalQty = 0;
        let totalGross = 0;
        let totalDiscount = 0;
        let totalNet = 0;
        for (const ln of validLines) {
            const q = num(ln.qty);
            const p = num(ln.unitPrice);
            const disc = num(ln.discountPercent);
            const gross = q * p;
            const discAmount = gross * (disc / 100);
            totalQty += q;
            totalGross += gross;
            totalDiscount += discAmount;
            totalNet += gross - discAmount;
        }
        return { totalQty, totalGross, totalDiscount, totalNet };
    }, [validLines]);

    const handleSave = async () => {
        if (validLines.length === 0) {
            toast.error(tm('addAtLeastOneProduct') || 'En az bir ürün ekleyin');
            return;
        }
        if (!warehouseId) {
            toast.error(tm('selectWarehouse') || 'Depo seçiniz');
            return;
        }
        if (isTransfer && !targetWarehouseId) {
            toast.error(tm('selectTargetWarehouse') || 'Hedef depo seçiniz');
            return;
        }
        if (isTransfer && targetWarehouseId === warehouseId) {
            toast.error(tm('targetWarehouseDifferent') || 'Hedef depo kaynak depodan farklı olmalı');
            return;
        }

        setSaving(true);
        try {
            const items = validLines.map((ln) => ({
                product_id: ln.productId,
                quantity: num(ln.qty),
                unit_price: num(ln.unitPrice),
                cost_price: isEntry ? num(ln.unitPrice) : ln.currentCost,
                unit_name: ln.unit,
            }));

            await stockMovementAPI.create(
                {
                    movement_type: slipConfig.movement_type,
                    trcode: slipConfig.trcode,
                    warehouse_id: warehouseId,
                    target_warehouse_id: isTransfer ? targetWarehouseId : undefined,
                    movement_date: docDate,
                    description,
                    status: 'completed',
                },
                items
            );

            toast.success(tm('slipSaved') || 'Fiş kaydedildi');
            onSaved?.();
            onClose();
        } catch (err) {
            console.error('Fiş kaydetme hatası:', err);
            toast.error(tm('errorOccurred') || 'Hata oluştu');
        } finally {
            setSaving(false);
        }
    };

    if (!open) return null;

    const getWarehouseName = (id: string) => warehouses.find(w => w.id === id)?.name || '';

    return (
        <PercentBodyModal onClose={onClose} size="wide" ariaLabel={slipTypeLabel}>
            {/* Header - Tab Style */}
            <div className="bg-gradient-to-r from-blue-600 to-blue-700 shrink-0">
                <div className="flex items-center">
                    <div className="flex">
                        <button className="px-5 py-3 text-white font-medium border-b-2 border-white bg-blue-700/50">
                            <FileText className="w-4 h-4 inline mr-2" />
                            Fiş
                        </button>
                        <button className="px-5 py-3 text-blue-200 hover:text-white font-medium">
                            Detaylar
                        </button>
                        <button className="px-5 py-3 text-blue-200 hover:text-white font-medium">
                            Ekler
                        </button>
                    </div>
                    <div className="ml-auto pr-4 flex items-center gap-2">
                        <span className="text-white/80 text-sm">{slipTypeLabel}</span>
                        <button
                            type="button"
                            onClick={onClose}
                            className="w-8 h-8 rounded-full hover:bg-white/20 flex items-center justify-center transition-colors"
                        >
                            <X className="w-5 h-5 text-white" />
                        </button>
                    </div>
                </div>
            </div>

            <PercentBodyModalScrollBody className="bg-slate-100">
                {/* Fiş Bilgileri Panel */}
                <div className="bg-white border-b border-slate-200 p-4">
                    <div className="text-xs font-semibold text-slate-500 mb-3 uppercase tracking-wider">
                        Fiş Bilgileri
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-x-6 gap-y-3">
                        {/* Fiş No */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-16">FİŞ NO</label>
                            <input
                                type="text"
                                value={slipNo}
                                readOnly
                                className="flex-1 h-8 px-2 text-sm border border-slate-300 rounded bg-slate-50 text-slate-700 font-mono"
                            />
                        </div>
                        {/* Tarih */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-12">TARİH</label>
                            <input
                                type="date"
                                value={docDate}
                                onChange={(e) => setDocDate(e.target.value)}
                                className="flex-1 h-8 px-2 text-sm border border-slate-300 rounded"
                            />
                        </div>
                        {/* Saat */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-10">SAAT</label>
                            <input
                                type="text"
                                value={slipTime}
                                readOnly
                                className="flex-1 h-8 px-2 text-sm border border-slate-300 rounded bg-slate-50 text-slate-600 font-mono"
                            />
                        </div>
                        {/* Belge No */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-16">BELGE NO</label>
                            <input
                                type="text"
                                value={docNo}
                                onChange={(e) => setDocNo(e.target.value)}
                                placeholder="..."
                                className="flex-1 h-8 px-2 text-sm border border-slate-300 rounded"
                            />
                        </div>
                        {/* Ambar / Kaynak Depo */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-14">
                                {isTransfer ? 'KAYNAK' : 'AMBAR'}
                            </label>
                            <div className="relative flex-1">
                                <select
                                    value={warehouseId}
                                    onChange={(e) => setWarehouseId(e.target.value)}
                                    className="w-full h-8 px-2 pr-7 text-sm border border-slate-300 rounded appearance-none bg-white"
                                >
                                    {warehouses.map((w) => (
                                        <option key={w.id} value={w.id}>{w.name}</option>
                                    ))}
                                </select>
                                <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                            </div>
                        </div>
                        {/* Hedef Depo (sadece transfer) */}
                        {isTransfer && (
                            <div className="flex items-center gap-2">
                                <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-12">HEDEF</label>
                                <div className="relative flex-1">
                                    <select
                                        value={targetWarehouseId}
                                        onChange={(e) => setTargetWarehouseId(e.target.value)}
                                        className="w-full h-8 px-2 pr-7 text-sm border border-slate-300 rounded appearance-none bg-white"
                                    >
                                        <option value="">Seçiniz...</option>
                                        {warehouses.filter((w) => w.id !== warehouseId).map((w) => (
                                            <option key={w.id} value={w.id}>{w.name}</option>
                                        ))}
                                    </select>
                                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                                </div>
                            </div>
                        )}
                        {/* Açıklama */}
                        <div className="flex items-center gap-2 col-span-2">
                            <label className="text-xs font-medium text-slate-500 whitespace-nowrap w-16">AÇIKLAMA</label>
                            <input
                                type="text"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="Açıklama..."
                                className="flex-1 h-8 px-2 text-sm border border-slate-300 rounded"
                            />
                        </div>
                    </div>
                </div>

                {/* Ürün Tablosu */}
                <div className="p-4">
                    <div className="bg-white rounded-lg border border-slate-200 overflow-hidden shadow-sm">
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="bg-slate-100 border-b border-slate-200">
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 w-10"></th>
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 w-16">Tür</th>
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 w-28">Kodu</th>
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 min-w-[180px]">Açıklama</th>
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 w-32">Açıklama2</th>
                                        <th className="text-right px-2 py-2.5 font-semibold text-slate-600 w-24">Miktar</th>
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 w-16">Birim</th>
                                        <th className="text-right px-2 py-2.5 font-semibold text-slate-600 w-24">Fiyat</th>
                                        <th className="text-right px-2 py-2.5 font-semibold text-slate-600 w-24">Brüt</th>
                                        <th className="text-center px-2 py-2.5 font-semibold text-slate-600 w-16">%</th>
                                        <th className="text-right px-2 py-2.5 font-semibold text-cyan-700 w-24">İndirim</th>
                                        <th className="text-right px-2 py-2.5 font-semibold text-cyan-700 w-28">Net Toplam</th>
                                        <th className="text-left px-2 py-2.5 font-semibold text-slate-600 w-28">Ambar</th>
                                        <th className="w-10"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {lines.map((ln, idx) => {
                                        const q = num(ln.qty);
                                        const p = num(ln.unitPrice);
                                        const disc = num(ln.discountPercent);
                                        const gross = q * p;
                                        const discAmount = gross * (disc / 100);
                                        const net = gross - discAmount;
                                        const isSearchOpen = searchLineUid === ln.uid;
                                        
                                        return (
                                            <tr key={ln.uid} className="border-b border-slate-100 hover:bg-blue-50/30">
                                                <td className="px-2 py-1.5 text-slate-400 text-xs">{idx + 1}</td>
                                                <td className="px-2 py-1.5">
                                                    <div className="relative">
                                                        <select className="w-full h-7 px-1 text-xs border border-slate-200 rounded appearance-none bg-white">
                                                            <option>Malzeme</option>
                                                        </select>
                                                        <ChevronDown className="absolute right-1 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-400 pointer-events-none" />
                                                    </div>
                                                </td>
                                                <td className="px-2 py-1.5 relative">
                                                    {ln.productId ? (
                                                        <span className="text-xs font-mono text-slate-700">{ln.productCode}</span>
                                                    ) : (
                                                        <div className="relative">
                                                            <div className="relative flex items-center">
                                                                <Search className="absolute left-1.5 w-3 h-3 text-slate-400" />
                                                                <input
                                                                    value={isSearchOpen ? searchQ : ''}
                                                                    onChange={(e) => {
                                                                        setSearchLineUid(ln.uid);
                                                                        setSearchQ(e.target.value);
                                                                    }}
                                                                    onFocus={() => setSearchLineUid(ln.uid)}
                                                                    placeholder="Kod/ad/barkod..."
                                                                    className="w-full h-7 pl-6 pr-2 text-xs border border-slate-200 rounded"
                                                                />
                                                            </div>
                                                            {isSearchOpen && searchResults.length > 0 && (
                                                                <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl max-h-48 overflow-y-auto min-w-[280px]">
                                                                    {searchResults.map((p) => (
                                                                        <button
                                                                            key={p.id}
                                                                            type="button"
                                                                            onClick={() => selectProduct(p, ln.uid)}
                                                                            className="w-full text-left px-3 py-2 hover:bg-blue-50 border-b border-slate-100 last:border-0"
                                                                        >
                                                                            <div className="font-medium text-slate-800 text-xs">{p.name}</div>
                                                                            <div className="text-[10px] text-slate-400">
                                                                                {p.item_code || p.barcode} | Stok: {p.stock ?? 0}
                                                                            </div>
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            )}
                                                            {isSearchOpen && searching && (
                                                                <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl p-2 text-center text-slate-500 text-xs">
                                                                    Aranıyor...
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-2 py-1.5">
                                                    {ln.productId ? (
                                                        <span className="text-xs text-slate-700">{ln.productName}</span>
                                                    ) : null}
                                                </td>
                                                <td className="px-2 py-1.5">
                                                    <input
                                                        type="text"
                                                        value={ln.productDesc2}
                                                        onChange={(e) => updateLine(ln.uid, 'productDesc2', e.target.value)}
                                                        className="w-full h-7 px-2 text-xs border border-slate-200 rounded"
                                                    />
                                                </td>
                                                <td className="px-2 py-1.5">
                                                    <input
                                                        type="number"
                                                        value={ln.qty}
                                                        onChange={(e) => updateLine(ln.uid, 'qty', e.target.value)}
                                                        placeholder="0"
                                                        className="w-full h-7 px-2 text-xs text-right border border-slate-200 rounded font-mono"
                                                        min={0}
                                                        step="any"
                                                    />
                                                </td>
                                                <td className="px-2 py-1.5 text-xs text-slate-600">{ln.unit}</td>
                                                <td className="px-2 py-1.5">
                                                    <input
                                                        type="number"
                                                        value={ln.unitPrice}
                                                        onChange={(e) => updateLine(ln.uid, 'unitPrice', e.target.value)}
                                                        placeholder="0,00"
                                                        className="w-full h-7 px-2 text-xs text-right border border-slate-200 rounded font-mono"
                                                        min={0}
                                                        step="any"
                                                    />
                                                </td>
                                                <td className="px-2 py-1.5 text-right text-xs font-mono text-slate-700">
                                                    {formatNumber(gross, 2)}
                                                </td>
                                                <td className="px-2 py-1.5">
                                                    <input
                                                        type="number"
                                                        value={ln.discountPercent}
                                                        onChange={(e) => updateLine(ln.uid, 'discountPercent', e.target.value)}
                                                        placeholder="%"
                                                        className="w-full h-7 px-1 text-xs text-center border border-slate-200 rounded"
                                                        min={0}
                                                        max={100}
                                                    />
                                                </td>
                                                <td className="px-2 py-1.5 text-right text-xs font-mono text-cyan-700">
                                                    {discAmount > 0 ? formatNumber(discAmount, 2) : ''}
                                                </td>
                                                <td className="px-2 py-1.5 text-right text-xs font-mono font-semibold text-cyan-700">
                                                    {formatNumber(net, 2)}
                                                </td>
                                                <td className="px-2 py-1.5 text-xs text-slate-500">
                                                    {getWarehouseName(warehouseId) || '-'}
                                                </td>
                                                <td className="px-2 py-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => removeLine(ln.uid)}
                                                        className="p-1 text-slate-400 hover:text-red-500 transition-colors"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {/* Boş satır ekle row */}
                                    <tr className="border-b border-slate-100">
                                        <td colSpan={14} className="px-2 py-1.5">
                                            <button
                                                type="button"
                                                onClick={addLine}
                                                className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800"
                                            >
                                                <Plus className="w-3.5 h-3.5" />
                                                Satır Ekle
                                            </button>
                                        </td>
                                    </tr>
                                </tbody>
                                {/* Dip Toplam */}
                                <tfoot>
                                    <tr className="bg-slate-50 border-t-2 border-slate-200">
                                        <td colSpan={5} className="px-2 py-2 text-xs font-semibold text-slate-600">
                                            Dip Toplam ({validLines.length})
                                        </td>
                                        <td className="px-2 py-2 text-right text-xs font-mono font-semibold text-slate-700">
                                            {formatNumber(totals.totalQty, 2)}
                                        </td>
                                        <td></td>
                                        <td></td>
                                        <td className="px-2 py-2 text-right text-xs font-mono font-semibold text-slate-700">
                                            {formatNumber(totals.totalGross, 2)}
                                        </td>
                                        <td></td>
                                        <td className="px-2 py-2 text-right text-xs font-mono font-semibold text-cyan-700">
                                            {totals.totalDiscount > 0 ? formatNumber(totals.totalDiscount, 2) : ''}
                                        </td>
                                        <td className="px-2 py-2 text-right text-xs font-mono font-bold text-cyan-700">
                                            {formatNumber(totals.totalNet, 2)}
                                        </td>
                                        <td colSpan={2}></td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>

                    {/* Bilgi Kutusu */}
                    <div className="mt-4 bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start gap-2">
                        <FileText className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                        <div className="text-xs text-blue-800">
                            <span className="font-semibold">
                                {isEntry ? 'Giriş Fişi' : isExit ? 'Çıkış Fişi' : 'Transfer Fişi'}
                            </span>
                            <span className="text-blue-600 ml-1">
                                {isEntry && '— Bu fiş stoku artıracak ve ağırlıklı ortalama maliyeti yeniden hesaplayacaktır.'}
                                {isExit && '— Bu fiş stoku azaltacak ve mevcut maliyet ile çıkış maliyeti oluşturacaktır.'}
                                {isTransfer && '— Bu fiş toplam stoku değiştirmez, sadece depolar arası aktarım yapar.'}
                            </span>
                        </div>
                    </div>
                </div>
            </PercentBodyModalScrollBody>

            {/* Footer */}
            <div className="border-t bg-white px-4 py-3 flex items-center justify-between shrink-0">
                <div className="text-xs text-slate-500">
                    IQD
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 border border-slate-300 rounded-lg flex items-center gap-2"
                    >
                        <X className="w-4 h-4" />
                        İptal
                    </button>
                    <button
                        type="button"
                        className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 border border-slate-300 rounded-lg flex items-center gap-2"
                    >
                        <Printer className="w-4 h-4" />
                        Yazdır
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving || validLines.length === 0}
                        className="px-5 py-2 text-sm text-white bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 rounded-lg flex items-center gap-2 font-medium"
                    >
                        <Save className="w-4 h-4" />
                        {saving ? 'Kaydediliyor...' : 'Kaydet'}
                    </button>
                </div>
            </div>
        </PercentBodyModal>
    );
}
