// Ported to Paperback 0.9 from Keiyoushi's BatCave Mihon extension (Apache-2.0); see NOTICE.
import {
    BasicRateLimiter,
    CloudflareError,
    ContentRating,
    CookieStorageInterceptor,
    DiscoverSectionType,
    type Chapter,
    type ChapterDetails,
    type ChapterProviding,
    type CloudflareBypassRequestProviding,
    type Cookie,
    type Request,
    type Response,
    type DiscoverSection,
    type DiscoverSectionItem,
    type DiscoverSectionProviding,
    type Extension,
    type MangaProviding,
    type Metadata,
    type PagedResults,
    type SearchQuery,
    type SearchResultItem,
    type SearchResultsProviding,
    type SourceManga,
} from '@paperback/types'
import * as cheerio from 'cheerio'
import { PaperbackInterceptor } from '@paperback/types'
import { fetchText } from '../shared/http'
import { FilterSearchForm, readInput, readSelections, type FilterDef } from '../shared/searchForm'
import {
    BASE_URL,
    absoluteUrl,
    cardImageUrl,
    coverOverride,
    extractAssignedJson,
    formEncode,
    looksLikeGuardPage,
    parseChapterId,
    parseDate,
    posterUrl,
    sitePath,
    type ChapterData,
    type ChaptersPayload,
    type FilterValue,
} from './parser'

const FORM = { 'content-type': 'application/x-www-form-urlencoded' }
const POPULAR_FORM = formEncode({
    dlenewssortby: 'rating',
    dledirection: 'desc',
    set_new_sort: 'dle_sort_cat_1',
    set_direction_sort: 'dle_direction_cat_1',
})
const FILTER_FORM = formEncode({
    dlenewssortby: 'rating',
    dledirection: 'desc',
    set_new_sort: 'dle_sort_xfilter',
    set_direction_sort: 'dle_direction_xfilter',
})
const pageSeg = (page: number): string => (page > 1 ? `page/${page}/` : '')

class BatCaveRequestInterceptor extends PaperbackInterceptor {
    override async interceptRequest(request: Request): Promise<Request> {
        request.headers = {
            ...(request.headers ?? {}),
            referer: `${BASE_URL}/`,
            origin: BASE_URL,
            'user-agent': await Application.getDefaultUserAgent(),
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.5',
            'sec-fetch-dest': 'document',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-site': 'none',
            'sec-fetch-user': '?1',
        }
        return request
    }

    override async interceptResponse(
        request: Request,
        response: Response,
        data: ArrayBuffer,
    ): Promise<ArrayBuffer> {
        const finalPath = (response.url || request.url)
            .replace(/^https?:\\/\\/[^/]+/, '')
            .replace(/^\\/+/, '')
        const body = data.byteLength <= 64 * 1024
            ? Application.arrayBufferToUTF8String(data)
            : ''
        const isDleProofOfWork = body.includes('"POST", "/_v"') ||
            (body.includes('pow_nonce') && body.includes('pow_hash'))
        const isChallenge =
            response.headers?.['cf-mitigated'] === 'challenge' ||
            finalPath.split('/')[0] === '_c' ||
            isDleProofOfWork ||
            looksLikeGuardPage(body)

        if (isChallenge) {
            throw new CloudflareError({
                url: request.url,
                method: request.method ?? 'GET',
                headers: {
                    'user-agent': await Application.getDefaultUserAgent(),
                },
            })
        }
        return data
    }
}

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class BatCave
    implements
        Extension,
        SearchResultsProviding,
        MangaProviding,
        ChapterProviding,
        DiscoverSectionProviding,
        CloudflareBypassRequestProviding
{
    private readonly rateLimiter = new BasicRateLimiter('batcave-limiter', {
        numberOfRequests: 2,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly requestInterceptor = new BatCaveRequestInterceptor('batcave-headers')
    private readonly cookieStorageInterceptor = new CookieStorageInterceptor({
        storage: 'stateManager',
    })

    async initialise(): Promise<void> {
        this.requestInterceptor.registerInterceptor()
        this.cookieStorageInterceptor.registerInterceptor()
        this.rateLimiter.registerInterceptor()
    }

    async cloudflareBypassCompleted(
        _request: Request,
        cookies: Cookie[],
        _localStorage: Record<string, string>,
    ): Promise<void> {
        // Match the working Paperback 0.9 Batcave implementation: replace
        // the persisted cookie set with the cookies returned by the challenge.
        for (const cookie of this.cookieStorageInterceptor.cookies) {
            this.cookieStorageInterceptor.deleteCookie(cookie)
        }
        for (const cookie of cookies) {
            if (cookie.expires && cookie.expires.getTime() <= Date.now()) continue
            this.cookieStorageInterceptor.setCookie(cookie)
        }
    }

    private async send(
        url: string,
        method = 'GET',
        headers?: Record<string, string>,
        body?: string,
    ): Promise<string> {
        return fetchText({
            sourceName: 'BatCave',
            url,
            method,
            headers,
            body,
            referer: `${BASE_URL}/`,
            cloudflareUrl: url,
            isChallenge: (status, text, response) => {
                const finalPath = (response.url || url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/+/, '')
                const isRedirectedChallenge = finalPath.split('/')[0] === '_c'
                const isDleProofOfWork = text.length <= 64 * 1024 &&
                    (text.includes('"POST", "/_v"') ||
                        (text.includes('pow_nonce') && text.includes('pow_hash')))
                return status === 403 || status === 503 ||
                    response.headers?.['cf-mitigated'] === 'challenge' ||
                    isRedirectedChallenge || isDleProofOfWork || looksLikeGuardPage(text)
            },
        })
    }

    private get(url: string): Promise<string> {
        return this.send(url, 'GET')
    }

    private post(url: string, body: string): Promise<string> {
        return this.send(url, 'POST', FORM, body)
    }

    private searchCards(html: string): { results: SearchResultItem[]; hasNext: boolean } {
        const $ = cheerio.load(html)
        const results: SearchResultItem[] = []
        $('#dle-content > .readed').each((_, el) => {
            const link = $(el).find('.readed__title > a').first()
            const href = link.attr('href')
            const title = link.clone().children().remove().end().text().trim() || link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            const image =
                coverOverride(title) ??
                cardImageUrl({ attr: (n) => $(el).find('img').first().attr(n) }) ??
                posterUrl(id)
            results.push({ mangaId: id, title, imageUrl: image })
        })
        const last = $('div.pagination__pages').children().last()
        return { results, hasNext: last.length > 0 && last.get(0)?.tagName === 'a' }
    }

    private paged(html: string, page: number): PagedResults<SearchResultItem> {
        const { results, hasNext } = this.searchCards(html)
        return { items: results, metadata: hasNext ? { page: page + 1 } : undefined }
    }

    private latestCards(html: string): { results: SearchResultItem[]; hasNext: boolean } {
        const $ = cheerio.load(html)
        const results: SearchResultItem[] = []
        $('#content-load > .latest.grid-item').each((_, el) => {
            const link = $(el).find('.latest__title > a').first()
            const href = link.attr('href')
            const title = link.clone().children().remove().end().text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            const image =
                coverOverride(title) ??
                cardImageUrl({ attr: (n) => $(el).find('img').first().attr(n) }) ??
                posterUrl(id)
            results.push({ mangaId: id, title, imageUrl: image })
        })
        return { results, hasNext: $('li.pagination a[href]').length > 0 }
    }

    private listItem($: cheerio.CheerioAPI, label: string): string | undefined {
        for (const li of $('.page__list > li').toArray()) {
            const row = $(li)
            if (row.children('div').first().text().includes(label)) {
                const text = row.children('a').first().text().trim()
                return text || undefined
            }
        }
        return undefined
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = cheerio.load(await this.get(absoluteUrl(mangaId)))
        const title = $('header.page__header h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const publisher = this.listItem($, 'Publisher')
        const year = this.listItem($, 'Year')
        const text = $('div.page__text').first().text().trim()
        const desc = [[publisher, year].filter(Boolean).join(' — '), text].filter(Boolean).join('\n\n')
        const writer = this.listItem($, 'Writer') ?? ''
        const artist = this.listItem($, 'Artist') ?? ''
        const release = $('.page__list > li')
            .toArray()
            .map((li) => $(li))
            .find((li) => li.children('div').first().text().includes('Release type'))
        const releaseText = release ? release.clone().children().remove().end().text().trim() : ''
        const status = releaseText === 'Ongoing' || releaseText === 'Completed' ? releaseText : 'Unknown'
        const genres = [
            ...$('div.page__tags a')
                .toArray()
                .map((a) => $(a).text().trim())
                .filter(Boolean),
            'Comic',
        ]
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title,
                secondaryTitles: [],
                thumbnailUrl:
                    coverOverride(title) ??
                    cardImageUrl({ attr: (n) => $('div.page__poster img').first().attr(n) }) ??
                    posterUrl(mangaId),
                contentRating: ContentRating.EVERYONE,
                author: writer || undefined,
                artist: artist || undefined,
                status,
                synopsis: desc,
                shareUrl: absoluteUrl(mangaId),
                tagGroups: [
                    {
                        id: 'genres',
                        title: 'Genres',
                        tags: genres.map((label) => ({ id: `genre-detail.${label}`, title: label })),
                    },
                ],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const $ = cheerio.load(await this.get(absoluteUrl(sourceManga.mangaId)))
        const script = $('script')
            .toArray()
            .map((s) => $(s).html() ?? '')
            .find((s) => s.includes('window.__DATA__'))
        if (!script) throw new Error('Chapter data not found on this page')
        const data = extractAssignedJson<ChaptersPayload>(script, '__DATA__')
        const xhash = data.xhash ?? ''
        return (data.chapters ?? []).map((c: ChapterData) => ({
            chapterId: `/reader/${data.news_id}/${c.id}${xhash}`,
            sourceManga,
            langCode: 'en',
            title: c.title,
            chapNum: c.posi,
            sortingIndex: c.posi,
            publishDate: parseDate(c.date),
        }))
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const { newsId, chapter: chapterNum } = parseChapterId(chapter.chapterId)
        const body = JSON.stringify({ news_id: newsId, chapter_id: chapterNum })
        const raw = await this.send(
            `${BASE_URL}/engine/ajax/controller.php?mod=api&action=reader/getChapterData`,
            'POST',
            { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
            body,
        )
        const images = (JSON.parse(raw) as { data?: { images?: string[] } }).data?.images ?? []
        const pages = images
            .map((i) => i.trim())
            .filter(Boolean)
            .map((i) => (i.startsWith('http') ? i : `${BASE_URL}${i}`))
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return [
            { id: 'popular', title: 'Popular Comics', type: DiscoverSectionType.simpleCarousel },
            { id: 'latest', title: 'Latest Updates', type: DiscoverSectionType.simpleCarousel },
        ]
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        const page = getPage(metadata)
        if (section.id === 'popular') {
            const res = this.paged(await this.post(`${BASE_URL}/comix/${pageSeg(page)}`, POPULAR_FORM), page)
            return {
                items: res.items.map((item) => ({
                    type: 'simpleCarouselItem',
                    mangaId: item.mangaId,
                    title: item.title,
                    imageUrl: item.imageUrl,
                })),
                metadata: res.metadata,
            }
        }
        if (section.id === 'latest') {
            const html = await this.get(`${BASE_URL}/${pageSeg(page)}`)
            const { results, hasNext } = this.latestCards(html)
            return {
                items: results.map((item) => ({
                    type: 'simpleCarouselItem',
                    mangaId: item.mangaId,
                    title: item.title,
                    imageUrl: item.imageUrl,
                })),
                metadata: hasNext ? { page: page + 1 } : undefined,
            }
        }
        throw new Error(`Unknown BatCave section: ${section.id}`)
    }

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<FilterSearchForm> {
        const defs: FilterDef[] = [
            { kind: 'input', id: 'yearFrom', title: 'Year from (1929+)' },
            { kind: 'input', id: 'yearTo', title: `Year to (${new Date().getFullYear()})` },
        ]
        try {
            const $ = cheerio.load(await this.get(`${BASE_URL}/comix/`))
            const script = $('script')
                .toArray()
                .map((s) => $(s).html() ?? '')
                .find((s) => s.includes('window.__XFILTER__'))
            if (script) {
                const items = extractAssignedJson<{
                    filter_items?: { p?: { values?: FilterValue[] }; g?: { values?: FilterValue[] } }
                }>(script, '__XFILTER__').filter_items
                if (items?.g?.values?.length) {
                    defs.push({
                        kind: 'select',
                        id: 'genre',
                        title: 'Genre',
                        options: items.g.values.map((v) => ({ id: String(v.id), title: v.value })),
                    })
                }
                if (items?.p?.values?.length) {
                    defs.push({
                        kind: 'select',
                        id: 'publisher',
                        title: 'Publisher',
                        options: items.p.values.map((v) => ({ id: String(v.id), title: v.value })),
                    })
                }
            }
        } catch {
            // Filters are optional; keep the source usable without them.
        }
        return new FilterSearchForm(defs, query.metadata)
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
    ): Promise<PagedResults<SearchResultItem>> {
        const page = getPage(metadata)
        const text = (query.title ?? '').trim()
        if (text) {
            return this.paged(await this.get(`${BASE_URL}/search/${encodeURIComponent(text)}/${pageSeg(page)}`), page)
        }
        const genres = readSelections(query, 'genre').join(',')
        const publishers = readSelections(query, 'publisher').join(',')
        const thisYear = new Date().getFullYear()
        const year = (key: string): string | undefined => {
            const raw = readInput(query, key)
            if (!raw) return undefined
            const n = Number(raw)
            if (!Number.isInteger(n) || n < 1929 || n > thisYear) {
                throw new Error(`Year must be between 1929 and ${thisYear}`)
            }
            return String(n)
        }
        const from = year('yearFrom')
        const to = year('yearTo')
        const parts = [
            from ? `y[from]=${from}/` : '',
            to ? `y[to]=${to}/` : '',
            publishers ? `p=${publishers}/` : '',
            genres ? `g=${genres}/` : '',
        ].join('')
        const path = parts || `y[from]=1926/y[to]=${thisYear}/`
        return this.paged(await this.post(`${BASE_URL}/ComicList/${path}${pageSeg(page)}`, FILTER_FORM), page)
    }
}
