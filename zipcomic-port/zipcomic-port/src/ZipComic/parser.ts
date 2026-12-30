// Pure helpers for ZipComic (www.zipcomic.com). Paperback-specific APIs live in ZipComic.ts.
export const BASE_URL = 'https://www.zipcomic.com'

export const STATUS_OPTIONS: ReadonlyArray<readonly [label: string, value: string]> = [['Ongoing', 'ongoing'], ['Completed', 'completed']]

export const GENRES: ReadonlyArray<readonly [label: string, value: string]> = [
    ['Action', 'action'], ['Adventure', 'adventure'], ['Anthology', 'anthology'], ['Anthropomorphic', 'anthropomorphic'],
    ['Biography', 'biography'], ['Children', 'children'], ['Comedy', 'comedy'], ['Crime', 'crime'], ['Drama', 'drama'],
    ['Family', 'family'], ['Fantasy', 'fantasy'], ['Fighting', 'fighting'], ['Graphic Novels', 'graphic-novels'],
    ['Historical', 'historical'], ['Horror', 'horror'], ['Leading Ladies', 'leading-ladies'], ['LGBTQ', 'lgbtq'],
    ['Literature', 'literature'], ['Manga', 'manga'], ['Martial Arts', 'martial-arts'], ['Mature', 'mature'],
    ['Military', 'military'], ['Mini-Series', 'mini-series'], ['Movies & TV', 'movies-tv'], ['Music', 'music'],
    ['Mystery', 'mystery'], ['Mythology', 'mythology'], ['Personal', 'personal'], ['Political', 'political'],
    ['Post-Apocalyptic', 'post-apocalyptic'], ['Psychological', 'psychological'], ['Pulp', 'pulp'],
    ['Religious', 'religious'], ['Robots', 'robots'], ['Romance', 'romance'], ['School Life', 'school-life'],
    ['Sci-Fi', 'sci-fi'], ['Slice of Life', 'slice-of-life'], ['Sport', 'sport'], ['Spy', 'spy'],
    ['Superhero', 'superhero'], ['Supernatural', 'supernatural'], ['Suspense', 'suspense'], ['Teen', 'teen'],
    ['Thriller', 'thriller'], ['Vampires', 'vampires'], ['Video Games', 'video-games'], ['War', 'war'],
    ['Western', 'western'], ['Zombies', 'zombies'],
]

/** Turns a site link into a root-relative path. Accepts zipcomic.com and www.zipcomic.com. */
export function sitePath(value: string): string {
    const v = value.trim()
    if (!v || /^(javascript|data):/i.test(v)) throw new Error('ZipComic returned an invalid link')
    if (v.startsWith('/') && !v.startsWith('//')) return v
    const m = /^(?:https?:)?\/\/([^/?#]+)([^#]*)/i.exec(v)
    if (!m) return `/${v}`
    if (m[1]!.toLowerCase().replace(/^www\./, '') !== 'zipcomic.com') throw new Error('ZipComic returned a link outside its website')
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

const UNIT_DAYS: Record<string, number> = { second: 1 / 86400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 }

/** The site only says "2 years ago" or "an hour ago". */
export function parseRelativeDate(text: string | undefined, now: Date = new Date()): Date | undefined {
    const m = /^(\d+|an?)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i.exec((text ?? '').trim())
    if (!m) return undefined
    const amount = /^\d+$/.test(m[1]!) ? Number(m[1]) : 1
    return new Date(now.getTime() - amount * UNIT_DAYS[m[2]!.toLowerCase()]! * 86400000)
}

/** "Batman Issue #12.5" -> 12.5 */
export function chapterNumber(name: string): number | undefined {
    const m = /(?:#|issue|chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i.exec(name) ?? /(\d+(?:\.\d+)?)\s*$/.exec(name)
    return m ? Number(m[1]) : undefined
}
