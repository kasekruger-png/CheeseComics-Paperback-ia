// Pure helpers for ReadAllComics (readallcomics.com). Paperback-specific APIs live in ReadAllComics.ts.
export const BASE_URL = 'https://readallcomics.com'

/** Turns a site link into a root-relative path. Accepts readallcomics.com and www. */
export function sitePath(value: string): string {
    const v = value.trim()
    if (!v || /^(javascript|data):/i.test(v)) throw new Error('ReadAllComics returned an invalid link')
    if (v.startsWith('/') && !v.startsWith('//')) return v
    const m = /^(?:https?:)?\/\/([^/?#]+)([^#]*)/i.exec(v)
    if (!m) return `/${v}`
    if (m[1]!.toLowerCase().replace(/^www\./, '') !== 'readallcomics.com') throw new Error('ReadAllComics returned a link outside its website')
    return m[2] || '/'
}

export function absoluteUrl(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${BASE_URL}${sitePath(path)}`
}

/** Image links may be on any host (the pages sit on image CDNs), but only http(s) is accepted. */
export function imageUrl(value: string | undefined): string | undefined {
    const v = value?.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    if (v.startsWith('//')) return `https:${v}`
    if (/^https?:\/\//i.test(v)) return v
    return `${BASE_URL}${v.startsWith('/') ? '' : '/'}${v}`
}

/** "Uncharted #1 (2011)" -> 1, "Batman 012 (2016)" -> 12, "Annual" -> undefined. */
export function chapterNumber(name: string): number | undefined {
    const n = name.replace(/\(\s*\d{4}\s*\)\s*$/, '').trim()
    const m = /(?:#|issue|chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i.exec(n) ?? /(\d+(?:\.\d+)?)\s*$/.exec(n)
    return m ? Number(m[1]) : undefined
}

/** Chapter titles end in the release year, e.g. "(2011)"; that is the only date the site gives. */
export function yearDate(name: string): Date | undefined {
    const m = /\((\d{4})\)\s*$/.exec(name.trim())
    return m ? new Date(Date.UTC(Number(m[1]), 0, 1)) : undefined
}

/** A Cloudflare interstitial instead of the real page. */
export function looksLikeChallenge(html: string): boolean {
    return /<title>\s*Just a moment|challenge-error-text|cf-chl-|Enable JavaScript and cookies to continue/i.test(html)
}
