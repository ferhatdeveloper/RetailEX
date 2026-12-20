/**
 * Malzeme Yönetim Fişi Editörü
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
    Package,
    Plus,
    Save,
    Search,
    Trash2,
    X,
    AlertCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '../../../contexts/LanguageContext';
import { productAPI } from '../../../services/api/products';
import type { Product } from '../../../core/types';
import {
    stockMovementAPI,
    STOCK_SLIP_TRCODES,
    type MaterialSlipAddMenuItem,
} from '../../../services/stockMovementAPI';
import { PercentBodyModal, PercentBodyModalScrollBody } from '../../shared/PercentBodyModal';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { formatNumber } from '../../../utils/formatNumber';

interface SlipLine {
    uid: string;
    productId: string;
    productCode: string;
    productName: string;
    unit: string;
    qty: string;
    unitPrice: string;
    currentStock: number;
    currentCost: number;
}

function num(raw: string): number {
    const x = parseFloat(String(raw).replace(',', '.'));
    return Number.isFinite(x) ? x : 0;
}

function newLine(): SlipLine {
    return {
        uid: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        productId: '',
        productCode: '',
        productName: '',
        unit: 'Adet',
        qty: '',
        unitPrice: '',
        currentStock: 0,
        currentCost: 0,
    };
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

    const [lines, setLines] = useState<SlipLine[]>(() => [newLine()]);
    const [docDate, setDocDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
    const [warehouseId, setWarehouseId] = useState<string>(() => warehouses[0]?.id || '');
    const [targetWarehouseId, setTargetWarehouseId] = useState<string>('');
    const [description, setDescription] = useState<string>('');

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
            return filtered.length === 0 ? [newLine()] : filtered;
        });
    };

    const addLine = () => {
        setLines((prev) => [...prev, newLine()]);
    };

    const validLines = lines.filter((ln) => ln.productId && num(ln.qty) > 0);

    const totals = useMemo(() => {
        let totalQty = 0;
        let totalAmount = 0;
        for (const ln of validLines) {
            const q = num(ln.qty);
            const p = num(ln.unitPrice);
            totalQty += q;
            totalAmount += q * p;
        }
        return { totalQty, totalAmount };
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

    return (
        <PercentBodyModal onClose={onClose} size="wide" ariaLabel={slipTypeLabel}>
            {/* Header */}
            <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-4 flex items-center justify-between shrink-0 text-white">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 bg-white/20 rounded-lg flex items-center justify-center backdrop-blur-sm shrink-0">
                        <Package className="w-6 h-6 text-white" />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-lg font-bold truncate">{slipTypeLabel}</h2>
                        <p className="text-blue-100 text-sm">
                            {isEntry
                                ? 'Stok Giriş'
                                : isExit
                                  ? 'Stok Çıkış'
                                  : 'Transfer'}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    className="w-8 h-8 rounded-lg hover:bg-white/20 flex items-center justify-center transition-colors shrink-0"
                >
                    <X className="w-5 h-5 text-white" />
                </button>
            </div>

            <PercentBodyModalScrollBody className="p-4 space-y-4">
                {/* Fiş Başlık Bilgileri */}
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
                    <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wide">
                        Fiş Bilgileri
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        <div>
                            <label className="block text-xs font-semibold text-slate-500 mb-1">
                                {tm('date')} *
                            </label>
                            <Input
                                type="date"
                                value={docDate}
                                onChange={(e) => setDocDate(e.target.value)}
                                className="h-9"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-slate-500 mb-1">
                                {isTransfer ? 'Kaynak Depo' : tm('warehouse')} *
                            </label>
                            <div className="relative">
                                <select
                                    value={warehouseId}
                                    onChange={(e) => setWarehouseId(e.target.value)}
                                    className="w-full h-9 px-3 pr-8 border border-slate-200 rounded-lg text-sm appearance-none bg-white"
                                >
                                    {warehouses.map((w) => (
                                        <option key={w.id} value={w.id}>
                                            {w.name}
                                        </option>
                                    ))}
                                </select>
                                <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                            </div>
                        </div>
                        {isTransfer && (
                            <div>
                                <label className="block text-xs font-semibold text-slate-500 mb-1">
                                    Hedef Depo *
                                </label>
                                <div className="relative">
                                    <select
                                        value={targetWarehouseId}
                                        onChange={(e) => setTargetWarehouseId(e.target.value)}
                                        className="w-full h-9 px-3 pr-8 border border-slate-200 rounded-lg text-sm appearance-none bg-white"
                                    >
                                        <option value="">Seçiniz...</option>
                                        {warehouses
                                            .filter((w) => w.id !== warehouseId)
                                            .map((w) => (
                                                <option key={w.id} value={w.id}>
                                                    {w.name}
                                                </option>
                                            ))}
                                    </select>
                                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                                </div>
                            </div>
                        )}
                        <div className={isTransfer ? '' : 'col-span-2'}>
                            <label className="block text-xs font-semibold text-slate-500 mb-1">
                                {tm('description')}
                            </label>
                            <Input
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="Açıklama..."
                                className="h-9"
                            />
                        </div>
                    </div>
                </div>

                {/* Ürün Satırları */}
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                    <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wide">
                            Ürünler ({validLines.length})
                        </h3>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={addLine}
                            className="h-7 text-xs"
                        >
                            <Plus className="w-3.5 h-3.5 mr-1" />
                            Satır Ekle
                        </Button>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-slate-50 text-slate-600">
                                <tr>
                                    <th className="text-left px-3 py-2 font-semibold w-10">#</th>
                                    <th className="text-left px-3 py-2 font-semibold min-w-[200px]">
                                        Ürün
                                    </th>
                                    <th className="text-left px-3 py-2 font-semibold w-20">Birim</th>
                                    <th className="text-right px-3 py-2 font-semibold w-24">
                                        Mevcut Stok
                                    </th>
                                    <th className="text-right px-3 py-2 font-semibold w-28">
                                        Miktar *
                                    </th>
                                    <th className="text-right px-3 py-2 font-semibold w-32">
                                        Birim Fiyat
                                    </th>
                                    <th className="text-right px-3 py-2 font-semibold w-32">
                                        Tutar
                                    </th>
                                    <th className="w-10"></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {lines.map((ln, idx) => {
                                    const lineTotal = num(ln.qty) * num(ln.unitPrice);
                                    const isSearchOpen = searchLineUid === ln.uid;
                                    return (
                                        <tr key={ln.uid} className="hover:bg-slate-50/50">
                                            <td className="px-3 py-2 text-slate-400 font-mono">
                                                {idx + 1}
                                            </td>
                                            <td className="px-3 py-2 relative">
                                                {ln.productId ? (
                                                    <div>
                                                        <div className="font-medium text-slate-800">
                                                            {ln.productName}
                                                        </div>
                                                        <div className="text-xs text-slate-400">
                                                            {ln.productCode}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="relative">
                                                        <div className="relative">
                                                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                                                            <Input
                                                                value={isSearchOpen ? searchQ : ''}
                                                                onChange={(e) => {
                                                                    setSearchLineUid(ln.uid);
                                                                    setSearchQ(e.target.value);
                                                                }}
                                                                onFocus={() => setSearchLineUid(ln.uid)}
                                                                placeholder="Ürün ara..."
                                                                className="h-8 pl-8 text-sm"
                                                            />
                                                        </div>
                                                        {isSearchOpen && searchResults.length > 0 && (
                                                            <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl max-h-60 overflow-y-auto">
                                                                {searchResults.map((p) => (
                                                                    <button
                                                                        key={p.id}
                                                                        type="button"
                                                                        onClick={() =>
                                                                            selectProduct(p, ln.uid)
                                                                        }
                                                                        className="w-full text-left px-3 py-2 hover:bg-blue-50 border-b border-slate-100 last:border-0"
                                                                    >
                                                                        <div className="font-medium text-slate-800">
                                                                            {p.name}
                                                                        </div>
                                                                        <div className="text-xs text-slate-400">
                                                                            {p.item_code || p.barcode} |{' '}
                                                                            Stok: {p.stock ?? 0}
                                                                        </div>
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        )}
                                                        {isSearchOpen && searching && (
                                                            <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl p-3 text-center text-slate-500 text-sm">
                                                                Aranıyor...
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-3 py-2 text-slate-600">{ln.unit}</td>
                                            <td className="px-3 py-2 text-right font-mono text-slate-500">
                                                {ln.productId
                                                    ? formatNumber(ln.currentStock, 2)
                                                    : '-'}
                                            </td>
                                            <td className="px-3 py-2">
                                                <Input
                                                    type="number"
                                                    value={ln.qty}
                                                    onChange={(e) =>
                                                        updateLine(ln.uid, 'qty', e.target.value)
                                                    }
                                                    placeholder="0"
                                                    className="h-8 text-right font-mono"
                                                    min={0}
                                                    step="any"
                                                />
                                            </td>
                                            <td className="px-3 py-2">
                                                <Input
                                                    type="number"
                                                    value={ln.unitPrice}
                                                    onChange={(e) =>
                                                        updateLine(ln.uid, 'unitPrice', e.target.value)
                                                    }
                                                    placeholder="0.00"
                                                    className="h-8 text-right font-mono"
                                                    min={0}
                                                    step="any"
                                                />
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono font-semibold text-slate-800">
                                                {formatNumber(lineTotal, 2)}
                                            </td>
                                            <td className="px-3 py-2">
                                                <button
                                                    type="button"
                                                    onClick={() => removeLine(ln.uid)}
                                                    className="p-1 text-slate-400 hover:text-red-500 transition-colors"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            <tfoot className="bg-slate-50 font-semibold">
                                <tr>
                                    <td colSpan={4} className="px-3 py-3 text-right text-slate-600">
                                        Toplam:
                                    </td>
                                    <td className="px-3 py-3 text-right font-mono text-slate-800">
                                        {formatNumber(totals.totalQty, 2)}
                                    </td>
                                    <td className="px-3 py-3"></td>
                                    <td className="px-3 py-3 text-right font-mono text-blue-600 text-lg">
                                        {formatNumber(totals.totalAmount, 2)}
                                    </td>
                                    <td></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                {/* Bilgi Kutusu */}
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <div className="flex gap-3">
                        <AlertCircle className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
                        <div className="text-sm text-blue-800">
                            <p className="font-semibold mb-1">
                                {isEntry
                                    ? 'Giriş Fişi'
                                    : isExit
                                      ? 'Çıkış Fişi'
                                      : 'Transfer Fişi'}
                            </p>
                            <p className="text-blue-700">
                                {isEntry &&
                                    'Bu fiş stoku artıracak ve ağırlıklı ortalama maliyeti yeniden hesaplayacaktır.'}
                                {isExit &&
                                    'Bu fiş stoku azaltacak ve mevcut maliyet ile çıkış maliyeti oluşturacaktır.'}
                                {isTransfer &&
                                    'Bu fiş toplam stoku değiştirmez, sadece depolar arası aktarım yapar.'}
                            </p>
                        </div>
                    </div>
                </div>
            </PercentBodyModalScrollBody>

            {/* Footer */}
            <div className="border-t bg-slate-50/50 px-6 py-4 flex items-center justify-between shrink-0">
                <Button variant="outline" onClick={onClose} className="px-6 rounded-2xl">
                    <X className="w-4 h-4 mr-2" />
                    {tm('cancel')}
                </Button>
                <Button
                    className="px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl"
                    onClick={handleSave}
                    disabled={saving || validLines.length === 0}
                >
                    <Save className="w-4 h-4 mr-2" />
                    {saving ? 'Kaydediliyor...' : tm('save')}
                </Button>
            </div>
        </PercentBodyModal>
    );
}
