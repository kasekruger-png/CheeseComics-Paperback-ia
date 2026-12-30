// Ported from keiyoushi/extensions-source (Apache-2.0); see NOTICE. No Paperback APIs here.
export const BASE_URL = 'https://archive.org'
export const PAGE_SIZE = 50
export const MAX_RESULTS = 10000

export const COLLECTIONS: [string, string][] = [
    ['Comic Books and Graphic Novels', 'comics'],
    ['The Manga Library', 'manga_library'],
    ['Manga: Unsorted Collection', 'manga_unsorted'],
    ['Dojinshi', 'manga_dojinshi'],
    ['Manga: Artbooks and Art Collections', 'manga_artbooks'],
    ['Anime and Manga Magazines', 'animemangamagazines'],
    ['Webcomic Universe', 'webcomicuniverse'],
    ['SmackJeeves Web Comics', 'smackjeeves-web-comics'],
    ['All collections', 'all'],
]
export const BLOCKED_COLLECTIONS = ['adultcomics', 'adultmanga']

export const SORTS: [string, string][] = [
    ['Weekly views', 'week'], ['All-time views', 'downloads'], ['Date archived', 'addeddate'],
    ['Date published', 'date'], ['Title', 'titleSorter'], ['Creator', 'creatorSorter'], ['Rating', 'avg_rating'],
]

export interface ArchiveFile {
    name: string; source?: string; format?: string; original?: string
    title?: string; mtime?: string; private?: string | boolean
}
export interface Item {
    server?: string; dir?: string; files?: ArchiveFile[]
    metadata?: Record<string, any>
    reviews?: { stars?: string }[]
}
export type ChapterKind = 'book' | 'archive' | 'images'
export interface Entry { id: string; path: string; name: string; group: string; time: number }

export const list = (value: unknown): string[] =>
    value == null ? [] : (Array.isArray(value) ? value : [value]).map(String)

export const thumbnail = (id: string): string => `${BASE_URL}/services/img/${encodeURIComponent(id)}`
export const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

/** Throws unless the item is openly readable. Never relax this. */
export function assertReadable(item: Item): void {
    const meta = item.metadata
    if (!meta) throw new Error('This item is no longer on the Internet Archive')
    if (String(meta['access-restricted-item']) === 'true') {
        throw new Error('This item is lending-only on the Internet Archive')
    }
    if (list(meta.collection).some(c => BLOCKED_COLLECTIONS.includes(c))) {
        throw new Error('This item is in a collection this source does not include')
    }
}

export function naturalKey(name: string): string {
    return name.toLowerCase().replace(/\d+/g, n => '0'.repeat(Math.max(0, 20 - n.length)) + n)
}
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const usable = (f: ArchiveFile): boolean => String(f.private) !== 'true'
const isImage = (f: ArchiveFile): boolean =>
    f.source === 'original' && ['JPEG', 'PNG', 'Animated GIF'].includes(f.format ?? '')
const folder = (name: string): string => name.slice(0, Math.max(0, name.lastIndexOf('/')))
const last = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const millis = (f: ArchiveFile): number => (Number(f.mtime) || 0) * 1000

/** Oldest-first reading order (the original lists the same entries reversed). */
export function chapterEntries(item: Item): Entry[] {
    assertReadable(item)
    const files = (item.files ?? []).filter(usable)
    const byName = new Map(files.map(f => [f.name, f] as [string, ArchiveFile]))
    const books = files.filter(f => (f.format ?? '').startsWith('Single Page Processed'))
    const derived = new Set(books.map(f => f.original))
    const entry = (kind: ChapterKind, path: string, name: string, time: number): Entry => ({
        id: `${kind}:${encodeURIComponent(path)}`, path, name, time, group: last(folder(path)),
    })

    const out = books.map(f => {
        const prefix = f.name.includes('_') ? f.name.slice(0, f.name.lastIndexOf('_')) : f.name
        const original = f.original ? byName.get(f.original) : undefined
        return entry('book', prefix, original?.title ?? last(prefix), millis(original ?? f))
    })
    for (const f of files) {
        if (f.source === 'original' && ['Comic Book ZIP', 'Comic Book RAR', 'ZIP'].includes(f.format ?? '') && !derived.has(f.name)) {
            out.push(entry('archive', f.name, f.title ?? last(f.name).replace(/\.[^.]*$/, ''), millis(f)))
        }
    }
    const folders = new Map<string, number>()
    for (const f of files.filter(isImage)) {
        folders.set(folder(f.name), Math.max(folders.get(folder(f.name)) ?? 0, millis(f)))
    }
    folders.forEach((time, dir) => out.push(entry('images', dir, last(dir) || 'Images', time)))

    return out.sort((a, b) => compare(naturalKey(a.path), naturalKey(b.path)))
}

export function parseChapterId(id: string): { kind: ChapterKind; path: string } {
    const match = /^(book|archive|images):(.*)$/.exec(id)
    if (!match) throw new Error(`Unknown chapter id: ${id}`)
    return { kind: match[1] as ChapterKind, path: decodeURIComponent(match[2]!) }
}

export function imagePages(item: Item, dir: string): string[] {
    return (item.files ?? [])
        .filter(f => usable(f) && isImage(f) && folder(f.name) === dir)
        .sort((a, b) => compare(naturalKey(a.name), naturalKey(b.name)))
        .map(f => `https://${item.server}/${encodePath(`${item.dir}/${f.name}`.replace(/^\/+/, ''))}`)
}

// Keep field input from breaking out of its parentheses and cancelling the access filter
const clean = (value: string): string => value.replace(/[()"\\]/g, ' ').trim()

export interface Query { text?: string; collections?: string[]; sort?: string; fields?: Record<string, string> }

export function searchUrl(query: Query, page: number): string {
    const terms: string[] = []
    const text = clean(query.text ?? '')
    if (text) terms.push(`(${text})`)
    const picked = query.collections?.length ? query.collections : ['comics']
    if (!picked.includes('all')) terms.push(`collection:(${picked.map(clean).join(' OR ')})`)
    for (const [field, raw] of Object.entries(query.fields ?? {})) {
        const value = clean(raw)
        if (value) terms.push(`${field}:(${value})`)
    }
    terms.push('mediatype:(texts OR image)', 'NOT access-restricted-item:true')
    terms.push(`NOT collection:(${BLOCKED_COLLECTIONS.join(' OR ')})`)
    const params: [string, string][] = [
        ['q', terms.join(' AND ')], ['fl[]', 'identifier'], ['fl[]', 'title'],
        ['sort[]', query.sort ?? 'week desc'], ['rows', String(PAGE_SIZE)], ['page', String(page)], ['output', 'json'],
    ]
    return `${BASE_URL}/advancedsearch.php?` +
        params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
}
