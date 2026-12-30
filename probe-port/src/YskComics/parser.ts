// Pure helpers and types for YSK Comics. No URL/URLSearchParams globals (Paperback JSCore lacks them).

export const WEB_URL = 'https://www.ysk-comics.com'
export const API_URL = 'https://api.ysk-comics.com/api/v1'

export function urlHost(url: string): string {
    const m = /^https?:\/\/([^/?#]+)/i.exec(url.trim())
    return m ? m[1].toLowerCase().replace(/:\d+$/, '') : ''
}

export function bestComicsUrl(): string {
    return `${API_URL}/home/best-comics`
}

export function latestComicsUrl(page: number): string {
    return `${API_URL}/home/latest-comics?page=${Math.max(1, Math.floor(page) || 1)}`
}

export function comicUrl(slug: string): string {
    return `${API_URL}/comics/${encodeURIComponent(slug)}`
}

export function chaptersUrl(slug: string, page: number): string {
    const p = Math.max(1, Math.floor(page) || 1)
    return `${API_URL}/comics/${encodeURIComponent(slug)}/chapters${p > 1 ? `?page=${p}` : ''}`
}

export function chapterImagesUrl(chapterSlug: string): string {
    return `${API_URL}/chapters/${encodeURIComponent(chapterSlug)}/images`
}

export function searchUrl(page: number, query?: string): string {
    const p = Math.max(1, Math.floor(page) || 1)
    const q = query?.trim()
    return `${API_URL}/filter/comics?page=${p}${q ? `&comic_name=${encodeURIComponent(q)}` : ''}`
}

export function imageUrl(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined
    const v = value.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    return /^https?:\/\//i.test(v) ? v : undefined
}

/** "yyyy-MM-dd" or "yyyy-MM-dd HH:mm:ss" as UTC date. */
export function parseApiDate(value: string | undefined): Date | undefined {
    if (!value) return undefined
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/.exec(value.trim())
    if (!m) return undefined
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)))
    return Number.isNaN(d.getTime()) ? undefined : d
}

export interface WriterDto {
    name?: string
}

export interface GenreDto {
    name?: string
}

export interface YskComic {
    id: number
    slug: string
    full_name: string
    image?: string
    description?: string
    status?: string
    writer?: WriterDto | string | null
    artists?: WriterDto[]
    genres?: GenreDto[]
    published_at?: string
}

export interface YskChapterItem {
    id: number
    name?: string
    slug: string
    rank?: string
    image?: string
}

export interface YskMeta {
    current_page?: number
    total_pages?: number
}

export interface PaginatedBlock<T> {
    data_messages: T[]
    meta?: YskMeta
}

export function writerName(w: WriterDto | string | null | undefined): string {
    if (!w) return ''
    return typeof w === 'string' ? w : (w.name ?? '')
}

/** Higher sortingIndex = newer in Paperback. */
export function chapterSortingIndexes(items: YskChapterItem[]): Map<string, number> {
    const allNumeric = items.length > 0 && items.every(c => c.rank !== undefined && c.rank.trim() !== '' && !Number.isNaN(Number(c.rank)))
    const out = new Map<string, number>()
    items.forEach((c, i) => {
        out.set(c.slug, allNumeric ? Math.round(Number(c.rank) * 100) : (i + 1) * 100)
    })
    return out
}
