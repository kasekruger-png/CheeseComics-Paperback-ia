// Pure helpers for BatCave (batcave.biz). Paperback-specific APIs live in BatCave.ts.
export const BASE_URL = 'https://batcave.biz'

export interface ChapterData { id: number; posi: number; title: string; date: string }
export interface ChaptersPayload { news_id: number; chapters?: ChapterData[]; xhash?: string }
export interface FilterValue { id: number; value: string }

/** Turns a site link into a root-relative path. Accepts batcave.biz and www.batcave.biz. */
export function sitePath(value: string): string {
    const v = value.trim()
    if (!v || /^(javascript|data):/i.test(v)) throw new Error('BatCave returned an invalid link')
    if (v.startsWith('/') && !v.startsWith('//')) return v
    const m = /^(?:https?:)?\/\/([^/?#]+)([^#]*)/i.exec(v)
    if (!m) return `/${v}`
    if (m[1]!.toLowerCase().replace(/^www\./, '') !== 'batcave.biz') throw new Error('BatCave returned a link outside its website')
    return m[2] || '/'
}

export function absoluteUrl(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${BASE_URL}${sitePath(path)}`
}

/** List pages only carry tiny previews; the full poster is keyed by the numeric id at the start of the slug. */
export function posterUrl(mangaPath: string): string {
    const slug = sitePath(mangaPath).split('?')[0]!.split('/').pop() ?? ''
    return `${BASE_URL}/uploads/posts/hd/${slug.split('-')[0]}.webp`
}

export function formEncode(fields: Record<string, string>): string {
    return Object.entries(fields).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
}

/** d.M.yyyy, as used by the chapter list. */
export function parseDate(value: string): Date | undefined {
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value.trim())
    if (!m) return undefined
    const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])))
    return Number.isNaN(d.getTime()) ? undefined : d
}

/** Reads the JSON object assigned to `window.<name> = {...};` inside a script, tolerating trailing code. */
export function extractAssignedJson<T>(script: string, name: string): T {
    const marker = `window.${name} =`
    const at = script.indexOf(marker)
    if (at < 0) throw new Error(`BatCave page data (${name}) not found`)
    const start = script.indexOf('{', at + marker.length)
    if (start < 0) throw new Error(`BatCave page data (${name}) is malformed`)
    let depth = 0, inString = false, escaped = false
    for (let i = start; i < script.length; i++) {
        const c = script[i]!
        if (inString) {
            if (escaped) escaped = false
            else if (c === '\\') escaped = true
            else if (c === '"') inString = false
        } else if (c === '"') inString = true
        else if (c === '{') depth++
        else if (c === '}' && --depth === 0) return JSON.parse(script.slice(start, i + 1)) as T
    }
    throw new Error(`BatCave page data (${name}) is incomplete`)
}

/** The site's protection page redirects to /_c/ and sets a "__guard_trust" cookie once a browser passes it. */
export function looksLikeGuardPage(html: string): boolean {
    return /__guard_trust|\/_c\//.test(html) && !/id=["']dle-content["']|window\.__DATA__/.test(html)
}

/** "/reader/<newsId>/<chapterId><xhash>" -> ids for the reader API. */
export function parseChapterId(chapterId: string): { newsId: string; chapter: string } {
    const rest = chapterId.slice(chapterId.indexOf('reader/') + 'reader/'.length)
    const slash = rest.indexOf('/')
    if (slash < 0) throw new Error('Invalid BatCave chapter id')
    const raw = rest.slice(slash + 1)
    return { newsId: rest.slice(0, slash), chapter: /^\d+/.exec(raw)?.[0] ?? raw }
}

/** A card's own preview image (correct for that comic, but small). Lazy-load attributes win over a placeholder src. */
export function cardImageUrl(img: { attr: (name: string) => string | undefined }): string | undefined {
    for (const attr of ['data-src', 'data-original', 'src']) {
        const v = img.attr(attr)?.trim()
        if (!v || /^(data|javascript):/i.test(v)) continue
        if (v.startsWith('//')) return `https:${v}`
        return /^https?:\/\//i.test(v) ? v : `${BASE_URL}${v.startsWith('/') ? '' : '/'}${v}`
    }
    return undefined
}

/**
 * Hand-picked covers for comics where the site's own poster is just a "BatCave" placeholder.
 * Add a line here (title pattern + full image URL) to fix another one.
 */
export const COVER_OVERRIDES: ReadonlyArray<{ title: RegExp; url: string }> = [
    // Uncharted (DC, 2011-2012): issue #1 cover from DC's own site.
    { title: /^uncharted(?:\s*\((?:2011|2012)\))?$/i, url: 'https://static.dc.com/dc/files/default_images/20747_900x1350.jpg' },
]

export function coverOverride(title: string): string | undefined {
    const t = title.trim()
    return COVER_OVERRIDES.find(o => o.title.test(t))?.url
}
