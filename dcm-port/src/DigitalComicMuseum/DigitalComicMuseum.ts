// Ported to Paperback 0.8 from Keiyoushi's Digital Comic Museum Mihon extension (Apache-2.0); see NOTICE.
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating, HomePageSectionsProviding, HomeSection,
    HomeSectionType, MangaProviding, PagedResults, PartialSourceManga, Request, SearchField, SearchRequest,
    SearchResultsProviding, SourceInfo, SourceIntents, SourceManga,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { BASE_URL, absoluteUrl, imageUrl, multipartField, sitePath, statsUrl } from './parser'

export const DigitalComicMuseumInfo: SourceInfo = {
    version: '1.0.0',
    name: 'Digital Comic Museum',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Free public-domain comics (Golden Age and more) from digitalcomicmuseum.com.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: BASE_URL,
    sourceTags: [{ text: 'Public Domain', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

const SECTIONS: Record<string, { title: string; act: 'latest' | 'topdl' }> = {
    popular: { title: 'Top Downloads', act: 'topdl' },
    latest: { title: 'Latest Uploads', act: 'latest' },
}
const BOUNDARY = '----PaperbackDCMBoundary7MA4YWxkTrZu0gW'

export class DigitalComicMuseum implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        requestsPerSecond: 4,
        requestTimeout: 30000,
        interceptor: {
            interceptRequest: async (request: Request) => {
                request.headers = { ...(request.headers ?? {}), Referer: `${BASE_URL}/` }
                return request
            },
            interceptResponse: async response => response,
        },
    })

    private async send(request: Request): Promise<string> {
        const response = await this.requestManager.schedule(request, 1)
        if (response.status !== 200) throw new Error(`Digital Comic Museum returned HTTP ${response.status}`)
        return response.data ?? ''
    }

    private get(url: string): Promise<string> {
        return this.send(App.createRequest({ url, method: 'GET' }))
    }

    private stats(html: string, page: number): PagedResults {
        const $ = this.cheerio.load(html)
        const results: PartialSourceManga[] = []
        $('tbody > .mainrow').each((_, el) => {
            const row = $(el)
            const link = row.find('a').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            results.push(App.createPartialSourceManga({
                mangaId: sitePath(href), title, image: imageUrl(row.find('img').first().attr('src')) ?? '',
            }))
        })
        return App.createPagedResults({ results, metadata: $('img[alt=Next]').length > 0 ? { page: page + 1 } : undefined })
    }

    // ----- details & chapter -----

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(mangaId)))
        const blocks = $('.tableborder').toArray().map(el => $(el))
        const first = blocks[0]
        if (!first) throw new Error('Could not read this comic page')
        const title = first.find('#catname').first().text().trim()
        const description = blocks.find(b => b.find('#catname').first().text().trim() === 'Description')?.find('table').first().text().trim() ?? ''
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title || 'Untitled Comic'],
                image: imageUrl(first.find('table img').first().attr('src')) ?? '',
                status: 'Completed',
                desc: description,
            }),
        })
    }

    /** Each comic page is one downloadable issue, so it has exactly one chapter. */
    async getChapters(mangaId: string): Promise<Chapter[]> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(mangaId)))
        const first = $('.tableborder').first()
        const href = first.find('.tablefooter a').first().attr('href')
        if (!href) throw new Error('No readable issue was found on this page')
        const name = first.find('#catname').first().text().trim() || 'Issue'
        return [App.createChapter({ id: sitePath(href), name, chapNum: 1, sortingIndex: 0 })]
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(chapterId)))
        const pageLinks = $('.reader-page-list a.reader-page-link').toArray().map(a => $(a).attr('href')).filter((h): h is string => !!h)
        if (!pageLinks.length) throw new Error('No readable pages were found for this issue')
        // The reader lists page screens; each one holds the actual image.
        const pages = await Promise.all(pageLinks.map(async link => {
            const page = this.cheerio.load(await this.get(absoluteUrl(link)))
            const src = imageUrl(page('img.reader-page-image').first().attr('src'))
            if (!src) throw new Error('A page image could not be found')
            return src
        }))
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    // ----- discover & search -----

    async getHomePageSections(callback: (section: HomeSection) => void): Promise<void> {
        for (const [id, s] of Object.entries(SECTIONS)) {
            callback(App.createHomeSection({ id, title: s.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }))
        }
        await Promise.all(Object.entries(SECTIONS).map(async ([id, s]) => {
            const paged = this.stats(await this.get(statsUrl(s.act, 1)), 1)
            callback(App.createHomeSection({ id, title: s.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: paged.results }))
        }))
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const s = SECTIONS[sectionId]
        if (!s) throw new Error(`Unknown Digital Comic Museum section: ${sectionId}`)
        const page = metadata?.page ?? 1
        return this.stats(await this.get(statsUrl(s.act, page)), page)
    }

    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search comics' })]
    }

    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const query = (request.title ?? '').trim()
        // The search page returns everything at once, so only the first page exists. No text means Top Downloads.
        if ((metadata?.page ?? 1) > 1) return App.createPagedResults({ results: [] })
        if (!query) return this.stats(await this.get(statsUrl('topdl', 1)), 1)
        const html = await this.send(App.createRequest({
            url: `${BASE_URL}/index.php?ACT=dosearch`,
            method: 'POST',
            headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
            data: multipartField('terms', query, BOUNDARY),
        }))
        const $ = this.cheerio.load(html)
        const seen = new Set<string>()
        const results: PartialSourceManga[] = []
        $('#search-results tbody > tr').each((_, tr) => {
            const link = $(tr).find('td > a').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            if (seen.has(id)) return
            seen.add(id)
            results.push(App.createPartialSourceManga({ mangaId: id, title, image: '' }))
        })
        return App.createPagedResults({ results })
    }
}
