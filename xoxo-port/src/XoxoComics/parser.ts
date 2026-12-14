// Site parsing helpers for XOXO Comics. Paperback-specific APIs live in XoxoComics.ts.
export const BASE_URL = 'https://xoxocomic.com'
export const POPULAR_PATH = 'hot-comic'
export const LATEST_PATH = 'comic-update'
export const SEARCH_PATH = 'search-comic'

export const STATUS_FILTERS: [string, string][] = [
    ['All', 'all'],
    ['Ongoing', '1'],
    ['Completed', '2'],
]

export interface ComicCard {
    id: string
    title: string
    image?: string
}

export interface ComicChapter {
    id: string
    name: string
    time?: Date
}

export function sitePath(value: string): string {
    const url = new URL(value, BASE_URL)
    if (url.hostname !== new URL(BASE_URL).hostname) {
        throw new Error('XOXO Comics returned a link outside its website')
    }
    return `${url.pathname}${url.search}${url.hash}`
}

export function imageUrl(value: string | undefined): string | undefined {
    if (!value) return undefined
    const trimmed = value.trim()
    if (!trimmed || trimmed.startsWith('data:')) return undefined
    try {
        const url = new URL(trimmed, BASE_URL)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
        return url.toString()
    } catch {
        return undefined
    }
}

export function parseDate(value: string): Date | undefined {
    const text = value.trim()
    if (!text) return undefined
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
    if (match) {
        const date = new Date(Number(match[3]), Number(match[1]) - 1, Number(match[2]))
        return Number.isNaN(date.getTime()) ? undefined : date
    }
    const date = new Date(text)
    return Number.isNaN(date.getTime()) ? undefined : date
}

export function slugFromHref(href: string): string {
    const path = sitePath(href).split('?')[0] ?? ''
    const normalized = path.endsWith('/') ? path.slice(0, -1) : path
    const parts = normalized.split('/')
    return decodeURIComponent(parts[parts.length - 1] ?? '')
}
