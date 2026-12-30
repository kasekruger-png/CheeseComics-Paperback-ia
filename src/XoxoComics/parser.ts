// Pure helpers for XOXO Comics. Paperback-specific APIs live in XoxoComics.ts.
export const BASE_URL = 'https://xoxocomic.com'
export const SEARCH_PATH = '/search-comic'
export const POPULAR_PATH = '/hot-comic'
export const LATEST_PATH = '/comic-update'

export const STATUS_FILTERS: [label: string, value: string][] = [
    ['All', 'all'],
    ['Ongoing', '1'],
    ['Completed', '2'],
]

export interface ComicCard { id: string; title: string; image?: string }
export interface ComicChapter { id: string; name: string; time?: Date }

/** Turns any site link into a root-relative path ("/comic/x?y=1"). Accepts xoxocomic.com and www. */
export function sitePath(value: string): string {
    const v = value.trim()
    if (!v || /^(javascript|data):/i.test(v)) throw new Error('XOXO Comics returned an invalid link')
    if (v.startsWith('/') && !v.startsWith('//')) return v
    const m = /^(?:https?:)?\/\/([^/?#]+)([^#]*)/i.exec(v)
    if (!m) return `/${v}`
    const host = m[1]!.toLowerCase().replace(/^www\./, '')
    if (host !== 'xoxocomic.com') throw new Error('XOXO Comics returned a link outside its website')
    return m[2] || '/'
}

export function absoluteUrl(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${BASE_URL}${sitePath(path)}`
}

export function imageUrl(value: string | undefined): string | undefined {
    const v = value?.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    if (v.startsWith('//')) return `https:${v}`
    if (/^https?:\/\//i.test(v)) return v
    return `${BASE_URL}${v.startsWith('/') ? '' : '/'}${v}`
}

/** MM/dd/yyyy, as used by the site's chapter list. */
export function parseDate(value: string): Date | undefined {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim())
    if (!m) return undefined
    const d = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])))
    return Number.isNaN(d.getTime()) ? undefined : d
}

/** Pulls "12" or "12.5" out of names like "Batman Issue #12.5"; undefined if none. */
export function chapterNumber(name: string): number | undefined {
    const m = /(?:#|issue|chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i.exec(name) ?? /(\d+(?:\.\d+)?)\s*$/.exec(name)
    return m ? Number(m[1]) : undefined
}

/**
 * The site's image host answers HTTP 404 even when it sends the image (the original Mihon source rewrites
 * those to 200 for the same reason). Returns the response with status 200 in that one case, untouched otherwise.
 */
export function fixImageStatus<T extends { status: number; headers?: Record<string, unknown> }>(response: T): T {
    if (response.status !== 404) return response
    const type = Object.entries(response.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]
    return /^image\//i.test(String(type ?? '')) ? { ...response, status: 200 } : response
}
