// Ported to Paperback 0.9 from Keiyoushi's BatCave Mihon extension (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    BASE_URL, ChapterData, ChaptersPayload, FilterValue, absoluteUrl, cardImageUrl, coverOverride, extractAssignedJson, formEncode,
    looksLikeGuardPage, parseChapterId, parseDate, posterUrl, sitePath,
} from './parser'

// ExtensionInfo replaces SourceInfo
export const BatCaveInfo: ExtensionInfo = {
    version: '1.0.2',
    name: 'BatCave',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'US comics from batcave.biz. If it shows errors, open the source and complete the site check.',
    contentRating: ContentRating.EVERYONE,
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

const FORM = { 'content-type': 'application/x-www-form-urlencoded' }
const POPULAR_FORM = formEncode({
    dlenewssortby: 'rating', dledirection: 'desc', set_new_sort: 'dle_sort_cat_1', set_direction_sort: 'dle_direction_cat_1',
})
const FILTER_FORM = formEncode({
    dlenewssortby: 'rating', dledirection: 'desc', set_new_sort: 'dle_sort_xfilter', set_direction_sort: 'dle_direction_xfilter',
})
const pageSeg = (page: number): string => (page > 1 ? `page/${page}/` : '')

export class BatCave implements SearchResultsProviding, MangaProviding, ChapterProviding,
    DiscoverSectionProviding, CloudflareBypassRequestProviding {
    constructor(private cheerio: CheerioAPI) {}

    private async send(request: any): Promise<string> {
        const response = await Application.scheduleRequest({
            url: request.url,
            method: request.method,
            headers: request.headers,
            data: request.data,
        })
        const [resp, data] = response
        if (resp.status === 403 || resp.status === 503) {
            throw new Error('BatCave is asking for a site check. Open this source in Paperback and complete it.')
        }
        if (resp.status !== 200) throw new Error(`BatCave returned HTTP ${resp.status}`)
        const strData = Application.arrayBufferToUTF8String(data)
        if (looksLikeGuardPage(strData)) {
            throw new Error('BatCave is asking for a site check. Open this source in Paperback and complete it.')
        }
        return strData
    }

    private get(url: string): Promise<string> {
        return this.send({ url, method: 'GET', headers: { 'Referer': `${BASE_URL}/` } })
    }

    private post(url: string, body: string): Promise<string> {
        return this.send({ url, method: 'POST', headers: { ...FORM, 'Referer': `${BASE_URL}/` }, data: body })
    }

    // ----- list parsing -----

    private searchCards(html: string): { results: SearchResultItem[]; hasNext: boolean } {
        const $ = this.cheerio.load(html)
        const results: SearchResultItem[] = []
        $('#dle-content > .readed').each((_, el) => {
            const link = $(el).find('.readed__title > a').first()
            const href = link.attr('href')
            const title = link.clone().children().remove().end().text().trim() || link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            const image = coverOverride(title) ?? cardImageUrl({ attr: n => $(el).find('img').first().attr(n) }) ?? posterUrl(id)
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
        const $ = this.cheerio.load(html)
        const results: SearchResultItem[] = []
        $('#content-load > .latest.grid-item').each((_, el) => {
            const link = $(el).find('.latest__title > a').first()
            const href = link.attr('href')
            const title = link.clone().children().remove().end().text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            const image = coverOverride(title) ?? cardImageUrl({ attr: n => $(el).find('img').first().attr(n) }) ?? posterUrl(id)
            results.push({ mangaId: id, title, imageUrl: image })
        })
        return { results, hasNext: $('li.pagination a[href]').length > 0 }
    }

    // ----- details & chapters -----

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    private listItem($: CheerioAPI, label: string): string | undefined {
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
        const $ = this.cheerio.load(await this.get(absoluteUrl(mangaId)))
        const title = $('header.page__header h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const publisher = this.listItem($, 'Publisher')
        const year = this.listItem($, 'Year')
        const text = $('div.page__text').first().text().trim()
        const desc = [[publisher, year].filter(Boolean).join(' — '), text].filter(Boolean).join('\n\n')
        const writer = this.listItem($, 'Writer') ?? ''
        const artist = this.listItem($, 'Artist') ?? ''
        const release = $('.page__list > li').toArray()
            .map(li => $(li))
            .find(li => li.children('div').first().text().includes('Release type'))
        const releaseText = release ? release.clone().children().remove().end().text().trim() : ''
        const status = releaseText === 'Ongoing' || releaseText === 'Completed' ? releaseText : 'Unknown'
        const genres = [...$('div.page__tags a').toArray().map(a => $(a).text().trim()).filter(Boolean), 'Comic']
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: coverOverride(title) ?? cardImageUrl({ attr: n => $('div.page__poster img').first().attr(n) }) ?? posterUrl(mangaId),
                synopsis: desc,
                primaryTitle: title,
                secondaryTitles: [],
                contentRating: ContentRating.EVERYONE,
                status,
                artist,
                author: writer,
                tagGroups: [{
                    id: 'genres',
                    title: 'Genres',
                    tags: genres.map(label => ({ id: `genre-detail.${label}`, title: label })),
                }],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(sourceManga.mangaId)))
        const script = $('script').toArray().map(s => $(s).html() ?? '').find(s => s.includes('window.__DATA__'))
        if (!script) throw new Error('Chapter data not found on this page')
        const data = extractAssignedJson<ChaptersPayload>(script, '__DATA__')
        const xhash = data.xhash ?? ''
        return (data.chapters ?? []).map((c: ChapterData) => ({
            chapterId: `/reader/${data.news_id}/${c.id}${xhash}`,
            sourceManga,
            langCode: 'en',
            chapNum: c.posi,
            title: c.title,
            sortingIndex: c.posi,
            publishDate: parseDate(c.date),
        }))
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const { newsId, chapter: chapterNum } = parseChapterId(chapter.chapterId)
        const body = JSON.stringify({ news_id: newsId, chapter_id: chapterNum })
        const raw = await this.send({
            url: `${BASE_URL}/engine/ajax/controller.php?mod=api&action=reader/getChapterData`,
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
            data: body,
        })
        const images = (JSON.parse(raw) as { data?: { images?: string[] } }).data?.images ?? []
        const pages = images.map(i => i.trim()).filter(Boolean).map(i => (i.startsWith('http') ? i : `${BASE_URL}${i}`))
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return [
            { id: 'popular', title: 'Popular Comics', type: 'singleRowNormal' },
            { id: 'latest', title: 'Latest Updates', type: 'singleRowNormal' },
        ]
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const page = metadata?.page ?? 1
        if (section.id === 'popular') {
            return this.paged(await this.post(`${BASE_URL}/comix/${pageSeg(page)}`, POPULAR_FORM), page)
        }
        if (section.id === 'latest') {
            const html = await this.get(`${BASE_URL}/${pageSeg(page)}`)
            const { results, hasNext } = this.latestCards(html)
            return { items: results, metadata: hasNext ? { page: page + 1 } : undefined }
        }
        throw new Error(`Unknown BatCave section: ${section.id}`)
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page = metadata?.page ?? 1
        const q = (query.title ?? '').trim()
        if (q) {
            return this.paged(await this.get(`${BASE_URL}/search/${encodeURIComponent(q)}/${page > 1 ? `page/${page}/` : ''}`), page)
        }
        const tags = query.metadata?.includedTags ?? []
        const ids = (prefix: string): string => tags.filter((t: any) => t.id.startsWith(`${prefix}.`)).map((t: any) => t.id.slice(prefix.length + 1)).join(',')
        const thisYear = new Date().getFullYear()
        const year = (key: string): string | undefined => {
            const raw = String(query.metadata?.parameters?.[key] ?? '').trim()
            if (!raw) return undefined
            const n = Number(raw)
            if (!Number.isInteger(n) || n < 1929 || n > thisYear) throw new Error(`Year must be between 1929 and ${thisYear}`)
            return String(n)
        }
        const from = year('yearFrom'), to = year('yearTo')
        const parts = [
            from ? `y[from]=${from}/` : '', to ? `y[to]=${to}/` : '',
            ids('publisher') ? `p=${ids('publisher')}/` : '', ids('genre') ? `g=${ids('genre')}/` : '',
        ].join('')
        const path = parts || `y[from]=1926/y[to]=${thisYear}/`
        return this.paged(await this.post(`${BASE_URL}/ComicList/${path}${pageSeg(page)}`, FILTER_FORM), page)
    }

    async getSortingOptions(_query: SearchQuery<Metadata>): Promise<any[]> {
        return []
    }

    async getSearchTags(): Promise<TagSection[]> {
        try {
            const $ = this.cheerio.load(await this.get(`${BASE_URL}/comix/`))
            const script = $('script').toArray().map(s => $(s).html() ?? '').find(s => s.includes('window.__XFILTER__'))
            if (!script) return []
            const items = extractAssignedJson<{ filter_items?: { p?: { values?: FilterValue[] }; g?: { values?: FilterValue[] } } }>(script, '__XFILTER__').filter_items
            const section = (id: string, label: string, values: FilterValue[] | undefined): TagSection[] =>
                values?.length ? [{ id, title: label, tags: values.map(v => ({ id: `${id}.${v.id}`, title: v.value })) }] : []
            return [...section('genre', 'Genre', items?.g?.values), ...section('publisher', 'Publisher', items?.p?.values)]
        } catch {
            return [] // filters are optional; keep the source usable without them
        }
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
        // This is called when the bypass is successful.
        // We can use it to refresh any state if needed.
    }
}