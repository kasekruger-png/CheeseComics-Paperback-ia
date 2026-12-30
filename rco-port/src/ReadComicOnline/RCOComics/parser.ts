// Pure helpers for RCO Comics (readcomicsonline.lol). Avoids URL / URLSearchParams globals.

export const WEB_URL = 'https://readcomicsonline.lol'

export function urlHost(url: string): string {
    const m = /^https?:\/\/([^/?#]+)/i.exec(url.trim())
    return m ? m[1].toLowerCase().replace(/:\d+$/, '') : ''
}

export function browseUrl(page: number, latest: boolean, limit = 20): string {
    const p = Math.max(1, Math.floor(page) || 1)
    const offset = (p - 1) * limit
    const tab = latest ? '&tab=latest' : ''
    return `${WEB_URL}/api/comics/browse?offset=${offset}&limit=${limit}${tab}`
}

export function searchUrl(query: string): string {
    return `${WEB_URL}/search?q=${encodeURIComponent(query)}`
}

export function detailUrl(slug: string): string {
    return `${WEB_URL}/comic/${encodeURIComponent(slug)}`
}

export function issueUrl(slug: string, issueSlug: string): string {
    return `${WEB_URL}/comic/${encodeURIComponent(slug)}/${encodeURIComponent(issueSlug)}`
}

export function slugFromHref(href: string): string | undefined {
    const m = /^\/comic\/([^/?#]+)/.exec(href)
    return m ? decodeURIComponent(m[1]) : undefined
}

export function imageUrl(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined
    const v = value.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    return /^https?:\/\//i.test(v) ? v : undefined
}

export function parseIsoDate(value: string | undefined): Date | undefined {
    if (!value) return undefined
    const d = new Date(value.trim())
    return Number.isNaN(d.getTime()) ? undefined : d
}

/** Pulls a balanced JSON array starting immediately after keyToken from Next.js flight script text. */
export function extractNextJsonArray(html: string, keyToken: string, itemKey?: string): any[] | null {
    const scripts: string[] = []
    const re = /<script[^>]*>([\s\S]*?)<\/script>/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(html)) !== null) {
        const body = m[1]
        if (body.includes('self.__next_f') || body.includes(keyToken)) scripts.push(body)
    }
    const joined = scripts.join('\n').replace(/\\"/g, '"').replace(/\\\//g, '/').replace(/\\n/g, ' ')

    let from = 0
    for (;;) {
        const idx = joined.indexOf(keyToken, from)
        if (idx < 0) return null
        from = idx + keyToken.length
        // Only continue if '[' follows immediately after whitespace — never skip over a scalar value to another array.
        let p = idx + keyToken.length
        while (p < joined.length && /\s/.test(joined[p])) p++
        if (joined[p] !== '[') continue
        const start = p

        let depth = 0
        let inStr = false
        let esc = false
        for (let i = start; i < joined.length; i++) {
            const ch = joined[i]
            if (inStr) {
                if (esc) esc = false
                else if (ch === '\\') esc = true
                else if (ch === '"') inStr = false
                continue
            }
            if (ch === '"') inStr = true
            else if (ch === '[') depth++
            else if (ch === ']') {
                depth--
                if (depth === 0) {
                    try {
                        const parsed = JSON.parse(joined.slice(start, i + 1))
                        if (Array.isArray(parsed)) {
                            if (!itemKey || parsed.length === 0 || (parsed[0] && typeof parsed[0] === 'object' && itemKey in parsed[0])) return parsed
                        }
                    } catch { /* keep searching next occurrence */ }
                    break
                }
            }
        }
    }
}

export interface BrowseComic {
    slug: string
    title: string
    cover?: string
    status?: string
    genres?: string
    publisher?: string
    issueCount?: number
}

export interface BrowseResponse {
    comics?: BrowseComic[]
    hasMore?: boolean
}

export interface IssueItem {
    title?: string
    slug: string
    releaseDate?: string
}

export interface PageItem {
    url: string
    pageNumber?: number
}

/** Issue slugs may be non-numeric (Annual2026); use list position with newer-first fallback plus numeric slug when clean. */
export function issueSortingIndexes(items: IssueItem[]): Map<string, number> {
    const allClean = items.length > 0 && items.every(x => x.slug.trim() !== '' && !Number.isNaN(Number(x.slug)))
    const out = new Map<string, number>()
    items.forEach((it, i) => {
        out.set(it.slug, allClean ? Math.round(Number(it.slug) * 100) : (items.length - i))
    })
    return out
}
