// Ported to Paperback 0.9 from Keiyoushi's Mihon extension (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, CloudflareBypassRequest, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    BASE_URL, ComicCard, ComicChapter, LATEST_PATH, POPULAR_PATH, SEARCH_PATH, STATUS_FILTERS,
    absoluteUrl, chapterNumber, imageUrl, parseDate, sitePath,
} from './parser'

// ExtensionInfo replaces SourceInfo
export const XoxoComicsInfo: ExtensionInfo = {
    version: '2.0.0',
    name: 'XOXO Comics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Comics from xoxocomic.com. If it shows errors, open the source and complete the Cloudflare check.',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: BASE_URL,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#808080' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
        SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    ],
}

const CARD = 'div.items div.item'
const LATEST_CARD = 'li.row'
const CHAPTER_ROW = 'div.list-chapter li.row:not(.heading)'
const PAGE_IMG = 'div.page-chapter > img, li.blocks-gallery-item img'
const lazy = (el: { attr: (n: string) => string | undefined }): string | undefined =>
    imageUrl(el.attr('data-original') || el.attr('data-src') || el.attr('src'))

export class XoxoComics implements SearchResultsProviding, MangaProviding, ChapterProviding,
    DiscoverSectionProviding, CloudflareBypassRequestProviding {
    constructor(private cheerio: CheerioAPI) {}

    // Use Application.scheduleRequest for network requests
    private async fetch(url: string): Promise<string> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
            headers: { ...(await this.getDefaultHeaders()), Referer: `${BASE_URL}/` },
        })
        const [resp, data] = response
        if (resp.status === 403 || resp.status === 503) {
            throw new Error('XOXO Comics is asking for a Cloudflare check. Open this source in Paperback and complete it.')
        }
        if (resp.status !== 200) throw new Error(`XOXO Comics returned HTTP ${resp.status}`)
        return Application.arrayBufferToUTF8String(data)
    }

    private async getDefaultHeaders(): Promise<Record<string, string>> {
        return { 'User-Agent': await Application.getDefaultUserAgent() }
    }

    private cards(html: string, latest = false): ComicCard[] {
        const $ = this.cheerio.load(html)
        const out: ComicCard[] = []
        $(latest ? LATEST_CARD : CARD).each((_, el) => {
            const card = $(el)
            const link = card.find('h3 a').first()
            const title = link.text().trim()
            const href = link.attr('href')
            if (!title || !href) return
            out.push({ id: sitePath(href), title, image: lazy(card.find(latest ? 'img' : 'div.image a img').first()) })
        })
        return out
    }

    private paged(cards: ComicCard[], html: string, page: number): PagedResults<SearchResultItem> {
        const $ = this.cheerio.load(html)
        const hasNext = $('a.next-page, a[rel="next"]').length > 0
        return {
            items: cards.map(c => ({
                mangaId: c.id,
                title: c.title,
                imageUrl: c.image ?? '',
            })),
            metadata: hasNext ? { page: page + 1 } : undefined,
        }
    }

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const info = $('article#item-detail').first()
        const field = (sel: string): string => info.find(sel).first().text().trim()
        const title = $('h1.title-detail').first().text().trim() || 'Untitled Comic'
        const author = field('li.author p.col-xs-8')
        const status = field('li.status p.col-xs-8') || 'Unknown'
        const genres = info.find('li.kind p.col-xs-8 a').toArray().map(e => $(e).text().trim()).filter(Boolean)
        const alt = $('h2.other-name').first().text().trim()
        const summary = info.find('div.detail-content div.shortened').first().text().trim()
            || info.find('div.detail-content p').toArray().map(e => $(e).text().trim()).filter(Boolean).join('\n\n')
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: lazy(info.find('div.col-image img').first()) ?? '',
                synopsis: summary,
                primaryTitle: title,
                secondaryTitles: alt ? [alt] : [],
                contentRating: ContentRating.MATURE,
                status,
                artist: author,
                author,
                tagGroups: genres.length ? [{
                    id: 'genres',
                    title: 'Genres',
                    tags: genres.map(label => ({ id: `genre-detail.${label}`, title: label })),
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const found: ComicChapter[] = []
        const seen = new Set<string>()
        let url: string | undefined = absoluteUrl(sourceManga.mangaId)
        while (url && !seen.has(url)) {
            seen.add(url)
            const $ = this.cheerio.load(await this.fetch(url))
            $(CHAPTER_ROW).each((_, el) => {
                const row = $(el)
                const link = row.find('a').first()
                const name = link.text().trim()
                const href = link.attr('href')
                if (!name || !href) return
                const id = sitePath(href)
                if (!found.some(c => c.id === id)) found.push({ id, name, time: parseDate(row.find('div.col-xs-3').text()) })
            })
            const next = $('ul.pagination a[rel="next"]').first().attr('href')
            url = next ? absoluteUrl(next) : undefined
        }
        // The site lists newest first; Paperback wants higher sortingIndex = newer.
        return found.map((c, i) => ({
            chapterId: c.id,
            sourceManga,
            langCode: 'en',
            chapNum: chapterNumber(c.name) ?? found.length - i,
            title: c.name,
            sortingIndex: found.length - i,
            publishDate: c.time,
        }))
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const base = sitePath(chapter.chapterId).replace(/\/$/, '')
        const html = await this.fetch(absoluteUrl(`${base}/all`))
        const $ = this.cheerio.load(html)
        const pages = [...new Set($(PAGE_IMG).toArray().map(e => lazy($(e))).filter((u): u is string => !!u))]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    private static readonly SECTIONS: Record<string, { title: string; path: string; latest: boolean }> = {
        popular: { title: 'Popular Comics', path: POPULAR_PATH, latest: false },
        latest: { title: 'Latest Updates', path: LATEST_PATH, latest: true },
    }

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return Object.entries(XoxoComics.SECTIONS).map(([id, s]) => ({ id, title: s.title, type: 'singleRowNormal' }))
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const s = XoxoComics.SECTIONS[section.id]
        if (!s) throw new Error(`Unknown XOXO Comics section: ${section.id}`)
        const page = metadata?.page ?? 1
        const html = await this.fetch(`${BASE_URL}${s.path}?page=${page}`)
        const cards = this.cards(html, s.latest)
        return {
            items: cards.map(c => ({ mangaId: c.id, title: c.title, imageUrl: c.image ?? '' })),
            metadata: this.cheerio.load(html)('a.next-page, a[rel="next"]').length > 0 ? { page: page + 1 } : undefined,
        }
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page = metadata?.page ?? 1
        const q = (query.title ?? '').trim()
        const tags = query.metadata?.includedTags ?? []
        let url: string
        if (q || !tags.length) {
            url = `${BASE_URL}${SEARCH_PATH}?keyword=${encodeURIComponent(q)}&page=${page}`
        } else {
            const genre = tags.find((t: any) => t.id.startsWith('genre.'))?.id.slice(6)
            const status = tags.find((t: any) => t.id.startsWith('status.'))?.id.slice(7)
            const queryParams = [status && status !== 'all' ? `status=${status}` : '', `page=${page}`, 'sort=0'].filter(Boolean).join('&')
            url = `${BASE_URL}/${genre ? encodeURIComponent(genre) : ''}?${queryParams}`
        }
        const html = await this.fetch(url)
        return this.paged(this.cards(html), html, page)
    }

    async getSortingOptions(_query: SearchQuery<Metadata>): Promise<any[]> {
        return []
    }

    async getSearchTags(): Promise<TagSection[]> {
        const sections: TagSection[] = [{
            id: 'status', title: 'Status',
            tags: STATUS_FILTERS.map(([label, value]) => ({ id: `status.${value}`, title: label })),
        }]
        try {
            const $ = this.cheerio.load(await this.fetch(`${BASE_URL}/comic-list`))
            const genres = $('.genres h2:contains(Genres) + ul.nav li a').toArray().flatMap(e => {
                const href = $(e).attr('href')
                const label = $(e).text().trim()
                const slug = href ? sitePath(href).split('?')[0]!.replace(/\/$/, '').split('/').pop() : ''
                return slug && label ? [{ id: `genre.${slug}`, title: label }] : []
            })
            if (genres.length) sections.unshift({ id: 'genre', title: 'Genre', tags: genres })
        } catch { /* filters are optional; keep the source usable without them */ }
        return sections
    }

    async getAdvancedSearchForm(_query: SearchQuery<Metadata>): Promise<any> {
        return undefined
    }

    // CloudflareBypassRequestProviding
    async getCloudflareBypassRequestAsync(): Promise<CloudflareBypassRequest> {
        return {
            url: `${BASE_URL}/`,
            method: 'GET',
            headers: {
                'User-Agent': await Application.getDefaultUserAgent(),
            },
        }
    }

    async cloudflareBypassCompleted(): Promise<void> {
        // Called when cloudflare bypass is completed
    }
}