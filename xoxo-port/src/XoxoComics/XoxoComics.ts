// Ported to Paperback 0.8 from Keiyoushi's Mihon extension (Apache-2.0); see NOTICE.
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults, PartialSourceManga, SearchField,
    SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    BASE_URL, ComicCard, ComicChapter, LATEST_PATH, POPULAR_PATH, SEARCH_PATH, STATUS_FILTERS,
    imageUrl, parseDate, sitePath, slugFromHref,
} from './parser'

export const XoxoComicsInfo: SourceInfo = {
    version: '1.0.2',
    name: 'XOXO Comics',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Comic listings, series details, issues and pages from xoxocomic.com',
    // The site hosts a broad range of comics, including titles identified by the site as intended for mature readers.
    contentRating: ContentRating.MATURE,
    websiteBaseURL: BASE_URL,
    sourceTags: [{ text: 'Comics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

const LIST_SELECTOR = 'div.items div.item'
const LATEST_SELECTOR = 'li.row'
const CHAPTER_SELECTOR = 'div.list-chapter li.row:not(.heading)'
const PAGE_SELECTOR = 'div.page-chapter > img, li.blocks-gallery-item img'

export class XoxoComics implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({ requestsPerSecond: 2, requestTimeout: 30000 })

    private async fetch(url: string): Promise<string> {
        const response = await this.requestManager.schedule(App.createRequest({
            url,
            method: 'GET',
            headers: {
                // Match the normal document-request context used by the Mihon source.
                // This is standard request metadata, not a Cloudflare challenge bypass.
                Referer: `${BASE_URL}/`,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
        }), 1)
        if (response.status === 403 || response.status === 401) {
            throw new Error('XOXO Comics denied access to this page')
        }
        if (response.status !== 200) {
            throw new Error(`XOXO Comics returned HTTP ${response.status}`)
        }
        return response.data ?? ''
    }

    private absolute(path: string): string {
        if (/^https?:\/\//i.test(path)) return path
        return `${BASE_URL}${path.startsWith('/') ? '' : '/'}${path}`
    }

    private parseCards(html: string, latest = false): ComicCard[] {
        const $ = this.cheerio.load(html)
        const cards: ComicCard[] = []
        $(latest ? LATEST_SELECTOR : LIST_SELECTOR).each((_, element) => {
            const card = $(element)
            const link = card.find('h3 a').first()
            const title = link.text().trim()
            const href = link.attr('href')
            if (!title || !href) return

            const image = card.find(latest ? 'img' : 'div.image a img').first()
            const cover = imageUrl(
                image.attr('data-original') || image.attr('data-src') || image.attr('src') || undefined,
            )
            cards.push({ id: sitePath(href), title, image: cover })
        })
        return cards
    }

    private pagedResults(cards: ComicCard[], html: string, page: number): PagedResults {
        const results: PartialSourceManga[] = cards.map(card => App.createPartialSourceManga({
            mangaId: card.id,
            title: card.title,
            image: card.image ?? `${BASE_URL}/favicon.ico`,
        }))
        const $ = this.cheerio.load(html)
        const hasNext = $('a.next-page, a[rel="next"]').length > 0
        return App.createPagedResults({ results, metadata: hasNext ? { page: page + 1 } : undefined })
    }

    getMangaShareUrl(mangaId: string): string {
        return this.absolute(sitePath(mangaId))
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const path = sitePath(mangaId)
        const $ = this.cheerio.load(await this.fetch(this.absolute(path)))
        const title = $('h1.title-detail').first().text().trim() || $('h1').first().text().trim() || 'Untitled Comic'
        const info = $('article#item-detail').first()
        const textFor = (selector: string): string => info.find(selector).first().text().trim()
        const author = textFor('li.author p.col-xs-8')
        const status = textFor('li.status p.col-xs-8') || 'Unknown'
        const genres = info.find('li.kind p.col-xs-8 a').toArray()
            .map(element => $(element).text().trim()).filter(Boolean)
        const coverElement = info.find('div.col-image img').first()
        const cover = imageUrl(coverElement.attr('data-original') || coverElement.attr('data-src') || coverElement.attr('src') || undefined)
        const alternate = $('h2.other-name').first().text().trim()
        const summary = info.find('div.detail-content div.shortened').first().text().trim()
            || info.find('div.detail-content p').map((_, element) => $(element).text().trim()).get().filter(Boolean).join('\n\n')
        const released = textFor('li.release p.col-xs-8')
        const description = [
            alternate ? `Alternate name: ${alternate}` : '',
            author ? `Author: ${author}` : '',
            released ? `Released: ${released}` : '',
            status ? `Status: ${status}` : '',
            summary,
        ].filter(Boolean).join('\n\n')

        const tags: TagSection[] = genres.length ? [App.createTagSection({
            id: 'genres',
            label: 'Genres',
            tags: genres.map((label, index) => App.createTag({ id: `genre-detail.${index}`, label })),
        })] : []

        return App.createSourceManga({
            id: path,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image: cover ?? `${BASE_URL}/favicon.ico`,
                author,
                artist: author,
                desc: description,
                status,
                tags,
            }),
        })
    }

    private async parseChapterPages(mangaPath: string): Promise<ComicChapter[]> {
        const chapters: ComicChapter[] = []
        let url = this.absolute(mangaPath)
        const visited = new Set<string>()
        while (url && !visited.has(url)) {
            visited.add(url)
            const html = await this.fetch(url)
            const $ = this.cheerio.load(html)
            $(CHAPTER_SELECTOR).each((_, element) => {
                const row = $(element)
                const link = row.find('a').first()
                const name = link.text().trim()
                const href = link.attr('href')
                if (!name || !href) return
                const date = parseDate(row.find('div.col-xs-3').text())
                const id = sitePath(href)
                if (!chapters.some(chapter => chapter.id === id)) chapters.push({ id, name, time: date })
            })
            const next = $('ul.pagination a[rel="next"]').first().attr('href')
            url = next ? this.absolute(sitePath(next)) : ''
        }
        return chapters
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const chapters = await this.parseChapterPages(sitePath(mangaId))
        return chapters.map((chapter, index) => App.createChapter({
            id: chapter.id,
            name: chapter.name,
            chapNum: index + 1,
            sortingIndex: index,
            time: chapter.time,
        }))
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const mangaPath = sitePath(mangaId)
        const path = sitePath(chapterId)
        const mangaBase = mangaPath.endsWith('/') ? mangaPath.slice(0, -1) : mangaPath
        const chapterBase = path.endsWith('/') ? path.slice(0, -1) : path
        if (!chapterBase.startsWith(`${mangaBase}/`)) {
            throw new Error('This issue does not belong to the selected comic')
        }
        const html = await this.fetch(this.absolute(`${chapterBase}/all`))
        const $ = this.cheerio.load(html)
        const pages = $(PAGE_SELECTOR).toArray().map(element => {
            const image = $(element)
            return imageUrl(image.attr('data-original') || image.attr('data-src') || image.attr('src') || undefined)
        }).filter((value): value is string => Boolean(value))
        const uniquePages = [...new Set(pages)]
        if (!uniquePages.length) throw new Error('No readable pages were found for this issue')
        return App.createChapterDetails({ id: chapterId, mangaId, pages: uniquePages })
    }

    async getHomePageSections(sectionCallback: (section: HomeSection) => void): Promise<void> {
        // Use the site's dedicated popular/latest listing pages instead of its blocked homepage.
        const sections = [
            { id: 'popular', title: 'Popular Comics', path: POPULAR_PATH, latest: false },
            { id: 'latest', title: 'Latest Updates', path: LATEST_PATH, latest: true },
        ]

        for (const section of sections) {
            try {
                const html = await this.fetch(this.absolute(`/${section.path}?page=1`))
                const items = this.parseCards(html, section.latest).map(card =>
                    App.createPartialSourceManga({
                        mangaId: card.id,
                        title: card.title,
                        image: card.image ?? `${BASE_URL}/favicon.ico`,
                    }),
                )
                sectionCallback(App.createHomeSection({
                    id: section.id,
                    title: section.title,
                    containsMoreItems: true,
                    type: HomeSectionType.singleRowNormal,
                    items,
                }))
            } catch {
                // Keep Discover usable if one of the site's listing endpoints is temporarily unavailable.
            }
        }
    }

    async getViewMoreItems(homepageSectionId: string, metadata: any): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const sections: Record<string, { path: string; latest: boolean }> = {
            popular: { path: POPULAR_PATH, latest: false },
            latest: { path: LATEST_PATH, latest: true },
        }
        const section = sections[homepageSectionId]
        if (!section) throw new Error(`Unknown XOXO Comics homepage section: ${homepageSectionId}`)

        const html = await this.fetch(this.absolute(`/${section.path}?page=${page}`))
        return this.pagedResults(this.parseCards(html, section.latest), html, page)
    }

    async getSearchTags(): Promise<TagSection[]> {
        // The site's /comic-list filter page can deny automated requests (HTTP 403).
        // Keep the source usable without making repository startup depend on that page.
        return [
            App.createTagSection({
                id: 'status',
                label: 'Status',
                tags: STATUS_FILTERS.map(([label, value]) => App.createTag({ id: `status.${value}`, label })),
            }),
        ]
    }

    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search comics' })]
    }

    private async searchPage(request: SearchRequest, page: number): Promise<PagedResults> {
        const query = (request.title ?? '').trim()
        const tags = request.includedTags ?? []
        let url: string

        // The original Mihon source notes that keyword search and Genre/Status filters do not combine.
        if (query || tags.length === 0) {
            url = `${this.absolute(SEARCH_PATH)}?keyword=${encodeURIComponent(query)}&page=${page}`
        } else {
            const genre = tags.find(tag => tag.id.startsWith('genre.'))?.id.slice('genre.'.length)
            const status = tags.find(tag => tag.id.startsWith('status.'))?.id.slice('status.'.length)
            const filterPath = genre ? `/${encodeURIComponent(genre)}` : '/'
            const params = [status && status !== 'all' ? `status=${encodeURIComponent(status)}` : '', `page=${page}`, 'sort=0'].filter(Boolean).join('&')
            url = `${this.absolute(filterPath)}?${params}`
        }

        const html = await this.fetch(url)
        return this.pagedResults(this.parseCards(html), html, page)
    }

    async getSearchResults(request: SearchRequest, metadata: any): Promise<PagedResults> {
        return this.searchPage(request, metadata?.page ?? 1)
    }


}
