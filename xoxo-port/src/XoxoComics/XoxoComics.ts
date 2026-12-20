// Ported to Paperback 0.8 from Keiyoushi's Mihon extension (Apache-2.0); see NOTICE.
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults, PartialSourceManga,
    Request, SearchField, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    BASE_URL, ComicCard, ComicChapter, LATEST_PATH, POPULAR_PATH, SEARCH_PATH, STATUS_FILTERS,
    absoluteUrl, chapterNumber, imageUrl, parseDate, sitePath,
} from './parser'

export const XoxoComicsInfo: SourceInfo = {
    version: '2.0.0',
    name: 'XOXO Comics',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Comics from xoxocomic.com. If it shows errors, open the source and complete the Cloudflare check.',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: BASE_URL,
    sourceTags: [{ text: 'Comics', type: BadgeColor.GREY }],
    // The site sits behind Cloudflare, which is what the original Mihon extension handles automatically.
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS | SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
}

const CARD = 'div.items div.item'
const LATEST_CARD = 'li.row'
const CHAPTER_ROW = 'div.list-chapter li.row:not(.heading)'
const PAGE_IMG = 'div.page-chapter > img, li.blocks-gallery-item img'
const lazy = (el: { attr: (n: string) => string | undefined }): string | undefined =>
    imageUrl(el.attr('data-original') || el.attr('data-src') || el.attr('src'))

export class XoxoComics implements SearchResultsProviding, MangaProviding, ChapterProviding,
    HomePageSectionsProviding, CloudflareBypassRequestProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        requestsPerSecond: 2,
        requestTimeout: 30000,
        interceptor: {
            // Only a Referer: the app's own User-Agent must stay untouched so Cloudflare's cookie keeps matching.
            interceptRequest: async (request: Request) => {
                request.headers = { ...(request.headers ?? {}), Referer: `${BASE_URL}/` }
                return request
            },
            interceptResponse: async response => response,
        },
    })

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return App.createRequest({ url: `${BASE_URL}/`, method: 'GET' })
    }

    private async fetch(url: string): Promise<string> {
        const response = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
        if (response.status === 403 || response.status === 503) {
            throw new Error('XOXO Comics is asking for a Cloudflare check. Open this source in Paperback and complete it.')
        }
        if (response.status !== 200) throw new Error(`XOXO Comics returned HTTP ${response.status}`)
        return response.data ?? ''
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

    private paged(cards: ComicCard[], html: string, page: number): PagedResults {
        const hasNext = this.cheerio.load(html)('a.next-page, a[rel="next"]').length > 0
        return App.createPagedResults({
            results: cards.map(c => App.createPartialSourceManga({ mangaId: c.id, title: c.title, image: c.image ?? '' })),
            metadata: hasNext ? { page: page + 1 } : undefined,
        })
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
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title, ...(alt ? [alt] : [])],
                image: lazy(info.find('div.col-image img').first()) ?? '',
                author, artist: author, status, desc: summary,
                tags: genres.length ? [App.createTagSection({
                    id: 'genres', label: 'Genres',
                    tags: genres.map(label => App.createTag({ id: `genre-detail.${label}`, label })),
                })] : [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const found: ComicChapter[] = []
        const seen = new Set<string>()
        let url: string | undefined = absoluteUrl(mangaId)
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
        return found.map((c, i) => App.createChapter({
            id: c.id, name: c.name,
            chapNum: chapterNumber(c.name) ?? found.length - i,
            sortingIndex: found.length - i,
            time: c.time,
        }))
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const base = sitePath(chapterId).replace(/\/$/, '')
        const html = await this.fetch(absoluteUrl(`${base}/all`))
        const $ = this.cheerio.load(html)
        const pages = [...new Set($(PAGE_IMG).toArray().map(e => lazy($(e))).filter((u): u is string => !!u))]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    private static readonly SECTIONS: Record<string, { title: string; path: string; latest: boolean }> = {
        popular: { title: 'Popular Comics', path: POPULAR_PATH, latest: false },
        latest: { title: 'Latest Updates', path: LATEST_PATH, latest: true },
    }

    async getHomePageSections(callback: (section: HomeSection) => void): Promise<void> {
        for (const [id, s] of Object.entries(XoxoComics.SECTIONS)) {
            callback(App.createHomeSection({ id, title: s.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }))
        }
        await Promise.all(Object.entries(XoxoComics.SECTIONS).map(async ([id, s]) => {
            const html = await this.fetch(`${BASE_URL}${s.path}?page=1`)
            const items: PartialSourceManga[] = this.cards(html, s.latest).map(c =>
                App.createPartialSourceManga({ mangaId: c.id, title: c.title, image: c.image ?? '' }))
            callback(App.createHomeSection({ id, title: s.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items }))
        }))
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const s = XoxoComics.SECTIONS[sectionId]
        if (!s) throw new Error(`Unknown XOXO Comics section: ${sectionId}`)
        const page = metadata?.page ?? 1
        const html = await this.fetch(`${BASE_URL}${s.path}?page=${page}`)
        return this.paged(this.cards(html, s.latest), html, page)
    }

    async getSearchTags(): Promise<TagSection[]> {
        const sections: TagSection[] = [App.createTagSection({
            id: 'status', label: 'Status',
            tags: STATUS_FILTERS.map(([label, value]) => App.createTag({ id: `status.${value}`, label })),
        })]
        try {
            const $ = this.cheerio.load(await this.fetch(`${BASE_URL}/comic-list`))
            const genres = $('.genres h2:contains(Genres) + ul.nav li a').toArray().flatMap(e => {
                const href = $(e).attr('href'); const label = $(e).text().trim()
                const slug = href ? sitePath(href).split('?')[0]!.replace(/\/$/, '').split('/').pop() : ''
                return slug && label ? [App.createTag({ id: `genre.${slug}`, label })] : []
            })
            if (genres.length) sections.unshift(App.createTagSection({ id: 'genre', label: 'Genre', tags: genres }))
        } catch { /* filters are optional; keep the source usable without them */ }
        return sections
    }

    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search comics' })]
    }

    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const query = (request.title ?? '').trim()
        const tags = request.includedTags ?? []
        let url: string
        // Like the Mihon source: keyword search can't be combined with the genre/status filters.
        if (query || !tags.length) {
            url = `${BASE_URL}${SEARCH_PATH}?keyword=${encodeURIComponent(query)}&page=${page}`
        } else {
            const genre = tags.find(t => t.id.startsWith('genre.'))?.id.slice(6)
            const status = tags.find(t => t.id.startsWith('status.'))?.id.slice(7)
            const q = [status && status !== 'all' ? `status=${status}` : '', `page=${page}`, 'sort=0'].filter(Boolean).join('&')
            url = `${BASE_URL}/${genre ? encodeURIComponent(genre) : ''}?${q}`
        }
        const html = await this.fetch(url)
        return this.paged(this.cards(html), html, page)
    }
}
