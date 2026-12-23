import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults,
    PartialSourceManga, Request, SearchField, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    WEB_URL, BrowseComic, BrowseResponse, IssueItem, PageItem,
    detailUrl, extractNextJsonArray, imageUrl, issueSortingIndexes, issueUrl,
    parseIsoDate, searchUrl, slugFromHref, browseUrl, urlHost,
} from './parser'

export const RCOComicsInfo: SourceInfo = {
    version: '1.0.0',
    name: 'RCO Comics',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Western superhero and comic issues from readcomicsonline.lol (DC, Marvel, Image and more).',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: WEB_URL,
    sourceTags: [{ text: 'Comics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

interface LdSeries {
    '@type'?: string
    name?: string
    image?: string
    description?: string
    author?: { name?: string } | Array<{ name?: string }>
    creator?: { name?: string } | Array<{ name?: string }>
    publisher?: { name?: string }
    genre?: string[] | string
}

export class RCOComics implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        requestsPerSecond: 4,
        requestTimeout: 30000,
        interceptor: {
            interceptRequest: async (request: Request) => {
                const host = urlHost(request.url)
                const headers: Record<string, string> = { ...(request.headers ?? {}) }
                if (host === 'readcomicsonline.lol' || host === 'www.readcomicsonline.lol') {
                    headers['Referer'] = `${WEB_URL}/`
                } else if (host === 'cdn.readcomicsonline.lol') {
                    headers['Referer'] = `${WEB_URL}/`
                }
                request.headers = headers
                return request
            },
            interceptResponse: async response => response,
        },
    })

    private async fetchJson<T>(url: string): Promise<T> {
        const response = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
        if (response.status !== 200) throw new Error(`RCO Comics returned HTTP ${response.status} for ${url}`)
        return JSON.parse(response.data ?? '') as T
    }

    private async fetchHtml(url: string): Promise<string> {
        const response = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
        if (response.status !== 200) throw new Error(`RCO Comics returned HTTP ${response.status} for ${url}`)
        return response.data ?? ''
    }

    private toPartial(c: BrowseComic) {
        return App.createPartialSourceManga({
            mangaId: c.slug,
            title: c.title || 'Untitled',
            image: imageUrl(c.cover) ?? '',
        })
    }

    getMangaShareUrl(mangaId: string): string {
        return detailUrl(mangaId)
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const html = await this.fetchHtml(detailUrl(mangaId))
        const $ = this.cheerio.load(html)
        let series: LdSeries | undefined
        $('script[type="application/ld+json"]').each((_, el) => {
            if (series) return
            try {
                const parsed = JSON.parse($(el).text()) as LdSeries
                if (parsed && parsed['@type'] === 'ComicSeries') series = parsed
            } catch { /* skip malformed script */ }
        })
        if (!series || !series.name) throw new Error(`RCO Comics returned no comic details for ${mangaId}`)

        const personName = (p: LdSeries['author']) => Array.isArray(p) ? p.map(x => x?.name).filter(Boolean).join(', ') : (p?.name ?? '')
        const author = personName(series.author)
        const artist = personName(series.creator) || author
        const genres = Array.isArray(series.genre) ? series.genre : (typeof series.genre === 'string' ? [series.genre] : [])
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [series.name],
                image: imageUrl(series.image) ?? '',
                author,
                artist,
                status: 'Unknown',
                desc: series.description ?? '',
                tags: genres.length ? [App.createTagSection({
                    id: 'genre',
                    label: 'Genres',
                    tags: genres.map(g => App.createTag({ id: `genre.${g.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, label: g })),
                })] : [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const html = await this.fetchHtml(detailUrl(mangaId))
        const items = (extractNextJsonArray(html, '"issues":', 'slug') ?? []) as IssueItem[]
        const valid = items.filter(x => x && typeof x.slug === 'string' && x.slug.trim())
        if (!valid.length) throw new Error('RCO Comics returned no issues')
        const sorting = issueSortingIndexes(valid)
        const seen = new Set<string>()
        const chapters: Chapter[] = []
        for (const it of valid) {
            if (seen.has(it.slug)) continue
            seen.add(it.slug)
            chapters.push(App.createChapter({
                id: it.slug,
                name: (it.title ?? '').trim() || `Issue ${it.slug}`,
                chapNum: Number(it.slug) || 0,
                sortingIndex: sorting.get(it.slug) ?? 0,
                time: parseIsoDate(it.releaseDate),
            }))
        }
        return chapters
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const html = await this.fetchHtml(issueUrl(mangaId, chapterId))
        const rawPages = (extractNextJsonArray(html, '"pages":', 'url') ?? []) as PageItem[]
        const items = rawPages.filter(p => p && imageUrl(p.url))
            .slice()
            .sort((a, b) => (a.pageNumber ?? 0) - (b.pageNumber ?? 0))
        const seen = new Set<string>()
        const urls: string[] = []
        for (const p of items) {
            const u = p.url.trim()
            if (seen.has(u)) continue
            seen.add(u)
            urls.push(u)
        }
        if (!urls.length) throw new Error('RCO Comics returned no page images for this issue')
        return App.createChapterDetails({ id: chapterId, mangaId, pages: urls })
    }

    async getHomePageSections(cb: (section: HomeSection) => void): Promise<void> {
        const sections = [
            App.createHomeSection({ id: 'popular', title: 'Popular', containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }),
            App.createHomeSection({ id: 'latest', title: 'Latest Updates', containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }),
        ]
        for (const s of sections) cb(s)
        await Promise.all([
            this.fetchJson<BrowseResponse>(browseUrl(1, false)).then(dto => {
                sections[0].items = (dto.comics ?? []).map(c => this.toPartial(c))
                cb(sections[0])
            }),
            this.fetchJson<BrowseResponse>(browseUrl(1, true)).then(dto => {
                sections[1].items = (dto.comics ?? []).map(c => this.toPartial(c))
                cb(sections[1])
            }),
        ])
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        if (sectionId !== 'popular' && sectionId !== 'latest') throw new Error(`Unknown RCO Comics section: ${sectionId}`)
        const page = metadata?.page ?? 1
        const dto = await this.fetchJson<BrowseResponse>(browseUrl(page, sectionId === 'latest'))
        return App.createPagedResults({
            results: (dto.comics ?? []).map(c => this.toPartial(c)),
            metadata: dto.hasMore ? { page: page + 1 } : undefined,
        })
    }

    async getSearchTags(): Promise<TagSection[]> { return [] }
    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search comics' })]
    }

    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const query = (request.title ?? '').trim()
        if (!query) return App.createPagedResults({ results: [], metadata: undefined })
        const html = await this.fetchHtml(searchUrl(query))
        const $ = this.cheerio.load(html)
        const seen = new Set<string>()
        const results: PartialSourceManga[] = []
        $('a[href^="/comic/"]').each((_, el) => {
            const href = $(el).attr('href') ?? ''
            const img = $(el).find('img').first()
            const alt = img.attr('alt') ?? ''
            if (!alt.endsWith(' comic cover')) return
            const slug = slugFromHref(href)
            if (!slug || seen.has(slug)) return
            seen.add(slug)
            results.push(App.createPartialSourceManga({
                mangaId: slug,
                title: alt.slice(0, -' comic cover'.length) || $(el).text().trim() || slug,
                image: imageUrl(img.attr('src')) ?? '',
            }))
        })
        return App.createPagedResults({ results, metadata: undefined })
    }
}
