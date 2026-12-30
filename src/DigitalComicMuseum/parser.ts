// Pure helpers for Digital Comic Museum (digitalcomicmuseum.com). Paperback APIs live in DigitalComicMuseum.ts.
export const BASE_URL = 'https://digitalcomicmuseum.com'

/** Turns a site link into a root-relative path, keeping the query string ("/index.php?ACT=category&id=5"). */
export function sitePath(value: string): string {
    const v = value.trim()
    if (!v || /^(javascript|data):/i.test(v)) throw new Error('Digital Comic Museum returned an invalid link')
    if (v.startsWith('/') && !v.startsWith('//')) return v
    const m = /^(?:https?:)?\/\/([^/?#]+)([^#]*)/i.exec(v)
    if (!m) return `/${v}`
    if (m[1]!.toLowerCase().replace(/^www\./, '') !== 'digitalcomicmuseum.com') throw new Error('Digital Comic Museum returned a link outside its website')
    return m[2] || '/'
}

export function absoluteUrl(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${BASE_URL}${sitePath(path)}`
}

/** Image links stay absolute; relative ones resolve against the site root. */
export function imageUrl(value: string | undefined): string | undefined {
    const v = value?.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    if (v.startsWith('//')) return `https:${v}`
    if (/^https?:\/\//i.test(v)) return v
    return `${BASE_URL}${v.startsWith('/') ? '' : '/'}${v}`
}

/** The site's stats pages page through results with start=<n>00 (so page 1 is "000", page 2 is "100"). */
export function statsUrl(act: 'latest' | 'topdl', page: number): string {
    return `${BASE_URL}/stats.php?ACT=${act}&start=${page - 1}00&limit=100`
}

/** multipart/form-data body with a single text field. */
export function multipartField(name: string, value: string, boundary: string): string {
    const safe = name.replace(/["\r\n]/g, '')
    return `--${boundary}\r\nContent-Disposition: form-data; name="${safe}"\r\n\r\n${value}\r\n--${boundary}--\r\n`
}
