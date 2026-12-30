// Ported to Paperback 0.8 from Keiyoushi's ZipComic Mihon extension (Apache-2.0); see NOTICE.
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults, Request, SearchField,
    SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { Cheerio, CheerioAPI } from 'cheerio'
import type { Element } from 'domhandler'
import {
    BASE_URL, GENRES, STATUS_OPTIONS, absoluteUrl, chapterNumber, imageUrl, parseRelativeDate, sitePath,
} from './parser'

export const ZipComicInfo: SourceInfo = {
    version: '1.0.0',
    name: 'ZipComic',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'US comics from zipcomic.com. If it shows errors, open the source and complete the site check.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: BASE_URL,
    sourceTags: [{ text: 'Comics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS | SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
}

// The site has no ranking: "Popular" in the Mihon source is the ongoing list, ordered by last update.
const SECTIONS: Record<string, { title: string; path: string }> = {
    ongoing: { title: 'Ongoing Series', path: '/status/ongoing' },
    completed: { title: 'Completed Series', path: '/status/completed' },
}

export class ZipComic implements SearchResultsProviding, MangaProviding, ChapterProviding,
    HomePageSectionsProviding, CloudflareBypassRequestProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        requestsPerSecond: 3,
        requestTimeout: 30000,
        interceptor: {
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
            throw new Error('ZipComic is asking for a site check. Open this source in Paperback and complete it.')
        }
        if (response.status !== 200) throw new Error(`ZipComic returned HTTP ${response.status}`)
        return response.data ?? ''
    }

    private list(html: string, page: number): PagedResults {
        const $ = this.cheerio.load(html)
        const seen = new Set<string>()
        const results = $('.block-content .row.push-50-t').toArray().flatMap(el => {
            const row = $(el)
            const link = row.find('h3 > a').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return []
            const id = sitePath(href)
            if (seen.has(id)) return []
            seen.add(id)
            return [App.createPartialSourceManga({ mangaId: id, title, image: imageUrl(row.find('img').first().attr('src')) ?? '' })]
        })
        const hasNext = $('ul.pagination li.active + li a').length > 0 // short pagers have no "Next", only numbers
        return App.createPagedResults({ results, metadata: hasNext ? { page: page + 1 } : undefined })
    }

    // ----- details & chapters -----

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    /** The <strong>Label:</strong> element inside the info block. */
    private label($: CheerioAPI, scope: Cheerio<Element>, label: string): Cheerio<Element> {
        return scope.find('strong').filter((_, el) => $(el).contents().toArray()
            .some(n => n.type === 'text' && ((n as unknown as { data: string }).data ?? '').includes(label)))
    }

    private links($: CheerioAPI, scope: Cheerio<Element>, label: string): string[] {
        return this.label($, scope, label).first().parent().find('a').toArray().map(a => $(a).text().trim()).filter(Boolean)
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const info = $('.block-content .col-md-9').filter((_, el) => $(el).children('h1').length > 0).first()
        const title = info.children('h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const status = this.label($, info, 'Status:').first().next().text().trim().toLowerCase()
        const authors = this.links($, info, 'Author:').join(', ')
        const artists = this.links($, info, 'Artis:').join(', ')
        const alt = this.label($, info, 'Other names:').first().next().text().trim()
        const summary = info.children('div.push-10-t').filter((_, el) => $(el).find('strong').length === 0).first().text().trim()
        const genres = this.links($, info, 'Genre:')
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title, ...(alt ? [alt] : [])],
                image: imageUrl($('.block-content .col-md-3 > img').first().attr('src')) ?? '',
                author: authors, artist: artists,
                status: status === 'ongoing' ? 'Ongoing' : status === 'completed' ? 'Completed' : 'Unknown',
                desc: summary,
                tags: genres.length ? [App.createTagSection({
                    id: 'genres', label: 'Genres', tags: genres.map(label => App.createTag({ id: `genre-detail.${label}`, label })),
                })] : [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const now = new Date()
        const rows = $('.block-content table tr').toArray().flatMap(tr => {
            const row = $(tr)
            const link = row.find('td > a').first()
            const href = link.attr('href')
            const name = link.text().trim()
            return href && name ? [{ id: sitePath(href), name, time: parseRelativeDate(row.find('td:last-child').text(), now) }] : []
        })
        // The table lists the oldest issue first, so position order already matches Paperback's "higher = newer".
        const seen = new Set<string>()
        return rows.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true))).map((r, i) => App.createChapter({
            id: r.id, name: r.name, chapNum: chapterNumber(r.name) ?? i + 1, sortingIndex: i, time: r.time,
        }))
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(chapterId)))
        const pages = [...new Set($('#images img').toArray().map(e => imageUrl($(e).attr('src'))).filter((u): u is string => !!u))]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    // ----- discover -----

    async getHomePageSections(callback: (section: HomeSection) => void): Promise<void> {
        for (const [id, s] of Object.entries(SECTIONS)) {
            callback(App.createHomeSection({ id, title: s.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }))
        }
        await Promise.all(Object.entries(SECTIONS).map(async ([id, s]) => {
            const paged = this.list(await this.fetch(`${BASE_URL}${s.path}?p=1`), 1)
            callback(App.createHomeSection({ id, title: s.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: paged.results }))
        }))
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const s = SECTIONS[sectionId]
        if (!s) throw new Error(`Unknown ZipComic section: ${sectionId}`)
        const page = metadata?.page ?? 1
        return this.list(await this.fetch(`${BASE_URL}${s.path}?p=${page}`), page)
    }

    // ----- search -----

    async getSearchTags(): Promise<TagSection[]> {
        return [
            App.createTagSection({ id: 'status', label: 'Status', tags: STATUS_OPTIONS.map(([label, v]) => App.createTag({ id: `status.${v}`, label })) }),
            App.createTagSection({ id: 'genre', label: 'Genre', tags: GENRES.map(([label, v]) => App.createTag({ id: `genre.${v}`, label })) }),
        ]
    }

    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search comics' })]
    }

    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const query = (request.title ?? '').trim()
        const tags = request.includedTags ?? []
        const pick = (prefix: string): string | undefined => tags.find(t => t.id.startsWith(`${prefix}.`))?.id.slice(prefix.length + 1)
        const status = pick('status'), genre = pick('genre')
        // A search with no keyword and no filter shows the ongoing list, like the Mihon source.
        if (!query && !status && !genre) return this.list(await this.fetch(`${BASE_URL}${SECTIONS.ongoing!.path}?p=${page}`), page)
        const params = [query ? `kwd=${encodeURIComponent(query)}` : '', status ? `status=${encodeURIComponent(status)}` : '',
            genre ? `genre=${encodeURIComponent(genre)}` : '', `p=${page}`].filter(Boolean).join('&')
        return this.list(await this.fetch(`${BASE_URL}/search?${params}`), page)
    }
}
