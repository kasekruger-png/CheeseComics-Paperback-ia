// Ported to Paperback 0.8 from Keiyoushi's Mihon extension src/all/globalcomix (Apache-2.0); see NOTICE.
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults,
    Request, SearchField, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    CLIENT_ID, ComicResult, PageObject, PaginationState, ReleaseResult, WEB_URL,
    chapterDisplayName, chapterSortingIndexes, comicUrl, imageUrl, parseApiDate,
    readV2Url, releasesUrl, searchUrl, titleToSlug,
} from './parser'

export const GlobalComixInfo: SourceInfo = {
    version: '1.0.0',
    name: 'GlobalComix',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Comics from globalcomix.com via its public API. Gold/locked chapters are listed with a lock marker but cannot be read without an account.',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: WEB_URL,
    sourceTags: [{ text: 'Comics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

interface PaginatedComics {
    payload: {
        results: ComicResult[]
        pagination: PaginationState
    } | null
}

interface SingleComic { payload: { results: ComicResult } | null }
interface PaginatedReleases { payload: { results: ReleaseResult[] } | null }
interface SingleChapter {
    payload: {
        results: {
            title: string
            chapter: string
            key: string
            page_objects: PageObject[] | null
        }
    } | null
}

const SECTIONS = {
    popular: { title: 'Popular', sort: undefined as string | undefined },
    latest: { title: 'Latest', sort: 'recent' },
}

export class GlobalComix implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        // Same rate as the reference extension's rateLimit(3).
        requestsPerSecond: 3,
        requestTimeout: 30000,
        interceptor: {
            interceptRequest: async (request: Request) => {
                // The API requires these headers (x-gc-identmode: cookie = anonymous session).
                // Only add a Referer for the site's own hosts; never touch the User-Agent.
                const url = new URL(request.url)
                const headers: Record<string, string> = { ...(request.headers ?? {}) }
                if (url.host === 'api.globalcomix.com') {
                    headers['x-gc-client'] = CLIENT_ID
                    headers['x-gc-identmode'] = 'cookie'
                    headers['Referer'] = `${WEB_URL}/`
                } else if (url.host === 'globalcomix.com' || url.host === 'www.globalcomix.com') {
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
        if (response.status !== 200) throw new Error(`GlobalComix returned HTTP ${response.status} for ${url}`)
        return JSON.parse(response.data ?? '') as T
    }

    private toPartial(comic: ComicResult) {
        return App.createPartialSourceManga({
            mangaId: String(comic.id),
            title: comic.name,
            image: imageUrl(comic.image_url) ?? '',
        })
    }

    getMangaShareUrl(mangaId: string): string {
        // UNVERIFIED: the numeric comic id is not a web slug; the app only gives us the id here.
        return `${WEB_URL}/c/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const dto = await this.fetchJson<SingleComic>(comicUrl(mangaId))
        const comic = dto.payload?.results
        if (!comic) throw new Error(`GlobalComix returned no comic for id ${mangaId}`)
        return App.createSourceManga({
            id: String(comic.id),
            mangaInfo: App.createMangaInfo({
                titles: [comic.name],
                image: imageUrl(comic.image_url) ?? '',
                author: comic.artist?.roman_name ?? comic.artist?.name ?? '',
                artist: comic.artist?.roman_name ?? comic.artist?.name ?? '',
                // Same status mapping as the reference extension.
                status: comic.status_name === 'Ongoing' || comic.status_name === 'Preview' ? 'Ongoing'
                    : comic.status_name === 'Finished' ? 'Completed'
                        : comic.status_name === 'On hold' ? 'Hiatus'
                            : comic.status_name === 'Cancelled' ? 'Cancelled' : 'Unknown',
                desc: comic.description ?? '',
                tags: comic.category_name ? [App.createTagSection({
                    id: 'genre',
                    label: 'Genre',
                    tags: [App.createTag({ id: `genre.${titleToSlug(comic.category_name)}`, label: comic.category_name })],
                })] : [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const dto = await this.fetchJson<PaginatedReleases>(releasesUrl(mangaId))
        const releases = dto.payload?.results ?? []
        if (!releases.length) throw new Error('GlobalComix returned no chapters')
        const sorting = chapterSortingIndexes(releases)
        const seen = new Set<string>()
        const chapters: Chapter[] = []
        for (const release of releases) {
            if (seen.has(release.key)) continue
            seen.add(release.key)
            chapters.push(App.createChapter({
                id: release.key,
                name: chapterDisplayName(release),
                chapNum: Number(release.chapter) || 0,
                sortingIndex: sorting.get(release.key) ?? 0,
                time: parseApiDate(release.published_time),
            }))
        }
        return chapters
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const dto = await this.fetchJson<SingleChapter>(readV2Url(chapterId))
        const pages = dto.payload?.results.page_objects
        if (!pages?.length) {
            throw new Error('No readable pages were found. If this is a 🔒 chapter, it needs a GlobalComix account and is not readable in this source.')
        }
        const seen = new Set<string>()
        const urls: string[] = []
        for (const page of pages) {
            const url = imageUrl(page.desktop_image_url)
            if (!url || seen.has(url)) continue
            seen.add(url)
            urls.push(url)
        }
        if (!urls.length) throw new Error('No readable pages were found')
        return App.createChapterDetails({ id: chapterId, mangaId, pages: urls })
    }

    async getHomePageSections(cb: (section: HomeSection) => void): Promise<void> {
        const sections = Object.entries(SECTIONS).map(([id, cfg]) =>
            App.createHomeSection({ id, title: cfg.title, containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }))
        for (const section of sections) cb(section)

        await Promise.all(sections.map(async section => {
            const dto = await this.fetchJson<PaginatedComics>(searchUrl(1, SECTIONS[section.id as keyof typeof SECTIONS].sort))
            section.items = (dto.payload?.results ?? []).map(c => this.toPartial(c))
            cb(section)
        }))
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const section = SECTIONS[sectionId as keyof typeof SECTIONS]
        if (!section) throw new Error(`Unknown GlobalComix section: ${sectionId}`)
        const page = metadata?.page ?? 1
        const dto = await this.fetchJson<PaginatedComics>(searchUrl(page, section.sort))
        const payload = dto.payload
        const hasNext = payload ? payload.pagination.page < payload.pagination.total_pages : false
        return App.createPagedResults({
            results: (payload?.results ?? []).map(c => this.toPartial(c)),
            metadata: hasNext ? { page: page + 1 } : undefined,
        })
    }

    async getSearchTags(): Promise<TagSection[]> {
        // The reference extension has no filters: the API search only takes q/sort/p/lang.
        return []
    }

    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search GlobalComix' })]
    }

    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const query = (request.title ?? '').trim() || undefined
        // Same as the reference: keyword search uses sort=relevance.
        const dto = await this.fetchJson<PaginatedComics>(searchUrl(page, 'relevance', query))
        const payload = dto.payload
        const hasNext = payload ? payload.pagination.page < payload.pagination.total_pages : false
        return App.createPagedResults({
            results: (payload?.results ?? []).map(c => this.toPartial(c)),
            metadata: hasNext ? { page: page + 1 } : undefined,
        })
    }
}
