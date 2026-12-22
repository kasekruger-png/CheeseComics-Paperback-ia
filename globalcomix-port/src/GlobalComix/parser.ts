// Pure helpers for GlobalComix. Paperback-specific APIs live in GlobalComix.ts.
// Ported from Keiyoushi's Mihon extension src/all/globalcomix (Apache-2.0); see NOTICE.

export const WEB_URL = 'https://globalcomix.com'
export const API_URL = 'https://api.globalcomix.com/v1'
export const CLIENT_ID = 'gck_d0f170d5729446dcb3b55e6b3ebc7bf6'

// The Keiyoushi extension is multi-language; this port is English-only.
export const LANG = 'en'

const SEARCH_URL = `${API_URL}/comics`

/** Mirrors the Mihon extension: sort can be "recent" (latest) or "relevance" (search). */
function queryString(pairs: Array<[string, string]>): string {
    // URLSearchParams is not available in Paperback's JavaScriptCore runtime.
    return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
}

export function searchUrl(page: number, sort?: string, query?: string): string {
    // The reference repeats this param per language: lang_id[]=en
    const pairs: Array<[string, string]> = [['lang_id[]', LANG], ['p', String(page)]]
    if (sort) pairs.push(['sort', sort])
    if (query) pairs.push(['q', query])
    return `${SEARCH_URL}?${queryString(pairs)}`
}

/** Extract a lowercase hostname without using the URL global (unavailable in Paperback). */
export function urlHost(url: string): string {
    const m = /^https?:\/\/([^/?#]+)/i.exec(url.trim())
    return m ? m[1].toLowerCase().replace(/:\d+$/, '') : ''
}

/** Comic details: payload is a single Comic entity (verified live: GET /v1/comics/{id}). */
export function comicUrl(id: string): string {
    return `${API_URL}/comics/${encodeURIComponent(id)}`
}

/** Chapter list. Note: the reference uses the singular `lang_id` here (unlike search). */
export function releasesUrl(id: string): string {
    return `${SEARCH_URL}/${encodeURIComponent(id)}/releases?${queryString([['lang_id', LANG], ['all', 'true']])}`
}

/** Pages of a chapter, keyed by the chapter UUID from the releases list. */
export function readV2Url(chapterKey: string): string {
    return `${API_URL}/readV2/${encodeURIComponent(chapterKey)}`
}

export interface PaginationState {
    page: number
    per_page: number
    total_pages: number
    total_results: number
}

export interface ArtistDto {
    name: string
    roman_name?: string
}

export interface ComicResult {
    id: number
    name: string
    description?: string
    status_name?: string
    category_name?: string
    image_url?: string
    artist?: ArtistDto
}

export interface ReleaseResult {
    id: number
    title: string
    chapter: string
    key: string
    premium_only?: number
    published_time: string
}

export interface PageObject {
    is_page_paid: boolean
    desktop_image_url: string
    mobile_image_url: string
}

/** Lowercase slug of a title, as used by /c/<slug> web URLs in the reference. */
export function titleToSlug(title: string): string {
    return title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** "yyyy-MM-dd HH:mm:ss" in UTC, the format of published_time. */
export function parseApiDate(value: string): Date | undefined {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value.trim())
    if (!m) return undefined
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])))
    return Number.isNaN(d.getTime()) ? undefined : d
}

/** Pages/covers may sit on any CDN host, but never data:/javascript:. */
export function imageUrl(value: string | undefined): string | undefined {
    const v = value?.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    if (v.startsWith('//')) return `https:${v}`
    return /^https?:\/\//i.test(v) ? v : undefined
}

export function isPremium(release: ReleaseResult): boolean {
    return release.premium_only === 1
}

/** "Ch.12 - Title", with a lock marker for Gold-only chapters (same as the reference). */
export function chapterDisplayName(release: ReleaseResult): string {
    const parts: string[] = []
    if (isPremium(release)) parts.push('🔒')
    if (release.chapter.trim()) parts.push(`Ch.${release.chapter.trim()}`)
    if (release.title.trim()) {
        if (parts.length) parts.push('-')
        parts.push(release.title.trim())
    }
    return parts.join(' ') || 'Untitled chapter'
}

/**
 * Paperback treats a HIGHER sortingIndex as NEWER.
 * Prefer the real chapter number when every release has one; otherwise fall back
 * to list position, assuming the API lists newest first (unverified against the live API).
 */
export function chapterSortingIndexes(releases: ReleaseResult[]): Map<string, number> {
    const everyHasNumber = releases.every(r => r.chapter.trim() !== '' && !Number.isNaN(Number(r.chapter)))
    const out = new Map<string, number>()
    releases.forEach((r, i) => {
        if (everyHasNumber) {
            out.set(r.key, Math.round(Number(r.chapter) * 100))
        } else {
            out.set(r.key, releases.length - i)
        }
    })
    return out
}
