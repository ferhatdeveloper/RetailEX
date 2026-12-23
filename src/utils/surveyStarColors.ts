/** Anket yıldız rengi. 5 yeşil, 4 sarı, 3 turuncu, 2 mavi, 1 kırmızı. */
export function surveyStarTone(star: number): 1 | 2 | 3 | 4 | 5 {
    const n = Math.round(Number(star) || 0);
    if (n >= 5) return 5;
    if (n === 4) return 4;
    if (n === 3) return 3;
    if (n === 2) return 2;
    return 1;
}

export function surveyStarBarClass(star: number): string {
    const tone = surveyStarTone(star);
    if (tone === 5) return 'bg-green-500';
    if (tone === 4) return 'bg-yellow-400';
    if (tone === 3) return 'bg-orange-500';
    if (tone === 2) return 'bg-blue-500';
    return 'bg-red-500';
}

export function surveyStarBadgeClass(star: number): string {
    const tone = surveyStarTone(star);
    if (tone === 5) return 'bg-green-100 text-green-800 border-green-200';
    if (tone === 4) return 'bg-yellow-100 text-yellow-800 border-yellow-200';
    if (tone === 3) return 'bg-orange-100 text-orange-800 border-orange-200';
    if (tone === 2) return 'bg-blue-100 text-blue-800 border-blue-200';
    return 'bg-red-100 text-red-800 border-red-200';
}

export function surveyStarLabelClass(star: number): string {
    const tone = surveyStarTone(star);
    if (tone === 5) return 'text-green-700';
    if (tone === 4) return 'text-yellow-700';
    if (tone === 3) return 'text-orange-700';
    if (tone === 2) return 'text-blue-700';
    return 'text-red-700';
}

export function surveyStarChipClass(star: number, active: boolean): string {
    const tone = surveyStarTone(star);
    if (active) {
        if (tone === 5) return 'bg-green-600 text-white border-green-600';
        if (tone === 4) return 'bg-yellow-500 text-yellow-950 border-yellow-500';
        if (tone === 3) return 'bg-orange-500 text-white border-orange-500';
        if (tone === 2) return 'bg-blue-600 text-white border-blue-600';
        return 'bg-red-600 text-white border-red-600';
    }
    if (tone === 5) return 'bg-green-50 text-green-800 border-green-200 hover:border-green-400';
    if (tone === 4) return 'bg-yellow-50 text-yellow-800 border-yellow-200 hover:border-yellow-400';
    if (tone === 3) return 'bg-orange-50 text-orange-800 border-orange-200 hover:border-orange-400';
    if (tone === 2) return 'bg-blue-50 text-blue-800 border-blue-200 hover:border-blue-400';
    return 'bg-red-50 text-red-800 border-red-200 hover:border-red-400';
}
