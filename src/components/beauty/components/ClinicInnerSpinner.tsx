import { Loader2 } from 'lucide-react';
import { useLanguage } from '../../../contexts/LanguageContext';

/** Kabuk içi lazy ekran: tam uygulama splash’i değil, içerik alanında kompakt spinner. */
export function ClinicInnerSpinner({ overlay = false }: { overlay?: boolean }) {
    const { tm } = useLanguage();
    const body = (
        <div
            className="h-full min-h-[12rem] flex flex-col items-center justify-center gap-2"
            role="status"
            aria-live="polite"
            aria-busy="true"
        >
            <Loader2 className="w-8 h-8 text-violet-600 animate-spin" aria-hidden />
            <span className="text-sm font-semibold text-slate-500">{tm('loading')}</span>
        </div>
    );
    if (!overlay) return body;
    return (
        <div
            className="fixed inset-0 z-[100001] flex items-center justify-center bg-black/20"
            role="presentation"
        >
            {body}
        </div>
    );
}
