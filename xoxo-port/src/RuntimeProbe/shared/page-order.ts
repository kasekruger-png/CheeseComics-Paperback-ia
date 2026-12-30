// Natural page sorting and archive entry filtering.

export function naturalCompare(a: string, b: string): number {
    const sa = a.split(/(\d+)/).filter(Boolean)
    const sb = b.split(/(\d+)/).filter(Boolean)
    const n = Math.max(sa.length, sb.length)
    for (let i = 0; i < n; i++) {
        if (sa[i] === undefined) return -1
        if (sb[i] === undefined) return 1
        if (sa[i] === sb[i]) continue
        const na = Number(sa[i]), nb = Number(sb[i])
        const bothNum = /^\d+$/.test(sa[i]) && /^\d+$/.test(sb[i])
        if (bothNum && na !== nb) return na - nb
        return sa[i] < sb[i] ? -1 : 1
    }
    return 0
}

export function isHiddenOrMetadata(path: string): boolean {
    const norm = path.replace(/\\/g, '/')
    if (norm.startsWith('__MACOSX/') || norm.includes('/__MACOSX/')) return true
    const base = norm.split('/').pop() ?? ''
    if (!base || base.startsWith('.')) return true
    const lower = base.toLowerCase()
    return lower === 'comicinfo.xml' || lower === 'thumbs.db' || lower === 'ds_store'
}
