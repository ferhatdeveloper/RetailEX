import { useEffect } from 'react';
import { useFirmaDonem } from '../../contexts/FirmaDonemContext';
import { useBeautyStore } from './store/useBeautyStore';
import type { BeautyCategoryNameSource } from './beautyServiceCategoryUtils';

/** Tüm güzellik ekranları aynı kategori kataloğunu kullanır. */
export function useBeautyCategoryCatalog(): BeautyCategoryNameSource[] {
    const catalog = useBeautyStore((s) => s.serviceCategoryCatalog);
    const load = useBeautyStore((s) => s.loadServiceCategoryCatalog);
    const { selectedFirm } = useFirmaDonem();

    useEffect(() => {
        void load();
    }, [load, selectedFirm?.firm_nr]);

    return catalog;
}
