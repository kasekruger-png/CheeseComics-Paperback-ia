import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults,
    Request, SearchField, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    API_URL, WEB_URL, PaginatedBlock, YskChapterItem, YskComic,
    bestComicsUrl, chapterImagesUrl, chapterSortingIndexes, chaptersUrl, comicUrl, imageUrl,
    latestComicsUrl, parseApiDate, searchUrl, urlHost, writerName,
} from './parser'

export const YskComicsInfo: SourceInfo = {
    version: '1.0.0',
    name: 'YSK Comics',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Read comics online from ysk-comics.com (English).',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: WEB_URL,
    sourceTags: [{ text: 'Comics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

type BestResponse = { data?: YskComic[] | null } | null
type LatestResponse = { data?: PaginatedBlock<YskComic> | null } | null
type DetailResponse = { data?: YskComic | null } | null
type ChaptersResponse = { data?: PaginatedBlock<YskChapterItem> | null } | null
type ImagesResponse = { data?: unknown[] | null } | null

const SECTION_IDS = ['popular', 'latest'] as const
type SectionId = typeof SECTION_IDS[number]

export class YskComics implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        requestsPerSecond: 4,
        requestTimeout: 30000,
        interceptor: {
            interceptRequest: async (request: Request) => {
                const host = urlHost(request.url)
                const headers: Record<string, string> = { ...(request.headers ?? {}) }
                if (host === 'api.ysk-comics.com') {
                    headers['X-Localization'] = 'en'
                    headers['Accept'] = 'application/json'
                    headers['Referer'] = `${WEB_URL}/`
                } else if (host === 'www.ysk-comics.com' || host === 'ysk-comics.com' || host === 'cdn.ysk-comics.com') {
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
        if (response.status !== 200) throw new Error(`YSK Comics returned HTTP ${response.status} for ${url}`)
        return JSON.parse(response.data ?? '') as T
    }

    private toPartial(comic: YskComic) {
        return App.createPartialSourceManga({
            mangaId: comic.slug,
            title: comic.full_name || 'Untitled',
            image: imageUrl(comic.image) ?? '',
        })
    }

    getMangaShareUrl(mangaId: string): string {
        return `${WEB_URL}/en/comic/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const dto = await this.fetchJson<DetailResponse>(comicUrl(mangaId))
        const comic = dto?.data
        if (!comic || !comic.slug) throw new Error(`YSK Comics returned no comic for ${mangaId}`)
        const statusRaw = (comic.status ?? '').toLowerCase()
        const status = statusRaw === 'ongoing' ? 'Ongoing'
            : statusRaw === 'completed' || statusRaw === 'finished' ? 'Completed'
                : statusRaw === 'hiatus' || statusRaw === 'on hold' ? 'Hiatus'
                    : statusRaw === 'cancelled' ? 'Cancelled' : 'Unknown'
        const writer = writerName(comic.writer)
        const artist = (comic.artists ?? []).map(a => a?.name).filter(Boolean).join(', ') || writer
        const tags = (comic.genres ?? []).map(g => g?.name).filter((n): n is string => !!n)
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [comic.full_name || 'Untitled'],
                image: imageUrl(comic.image) ?? '',
                author: writer,
                artist,
                status,
                desc: comic.description ?? '',
                tags: tags.length ? [App.createTagSection({
                    id: 'genre',
                    label: 'Genres',
                    tags: tags.map(t => App.createTag({ id: `genre.${t.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, label: t })),
                })] : [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const first = await this.fetchJson<ChaptersResponse>(chaptersUrl(mangaId, 1))
        const items: YskChapterItem[] = [...(first?.data?.data_messages ?? [])]
        const totalPages = first?.data?.meta?.total_pages ?? 1
        // YSK returns 12 chapters per page regardless of per_page; fetch the rest sequentially.
        for (let page = 2; page <= totalPages; page++) {
            const next = await this.fetchJson<ChaptersResponse>(chaptersUrl(mangaId, page))
            items.push(...(next?.data?.data_messages ?? []))
        }
        if (!items.length) throw new Error('YSK Comics returned no chapters')

        const sorting = chapterSortingIndexes(items)
        const seen = new Set<string>()
        const chapters: Chapter[] = []
        for (const item of items) {
            if (!item.slug || seen.has(item.slug)) continue
            seen.add(item.slug)
            chapters.push(App.createChapter({
                id: item.slug,
                name: item.name || `Chapter ${item.rank ?? ''}`.trim(),
                chapNum: Number(item.rank) || 0,
                sortingIndex: sorting.get(item.slug) ?? 0,
            }))
        }
        return chapters
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const dto = await this.fetchJson<ImagesResponse>(chapterImagesUrl(chapterId))
        const seen = new Set<string>()
        const urls: string[] = []
        for (const entry of dto?.data ?? []) {
            const url = imageUrl(entry)
            if (!url || seen.has(url)) continue
            seen.add(url)
            urls.push(url)
        }
        if (!urls.length) throw new Error('YSK Comics returned no readable page images')
        return App.createChapterDetails({ id: chapterId, mangaId, pages: urls })
    }

    async getHomePageSections(cb: (section: HomeSection) => void): Promise<void> {
        const sections: HomeSection[] = [
            App.createHomeSection({ id: 'popular', title: 'Popular', containsMoreItems: false, type: HomeSectionType.singleRowNormal, items: [] }),
            App.createHomeSection({ id: 'latest', title: 'Latest Updates', containsMoreItems: true, type: HomeSectionType.singleRowNormal, items: [] }),
        ]
        for (const section of sections) cb(section)

        await Promise.all([
            this.fetchJson<BestResponse>(bestComicsUrl()).then(dto => {
                sections[0].items = (dto?.data ?? []).map(c => this.toPartial(c))
                cb(sections[0])
            }),
            this.fetchJson<LatestResponse>(latestComicsUrl(1)).then(dto => {
                sections[1].items = (dto?.data?.data_messages ?? []).map(c => this.toPartial(c))
                cb(sections[1])
            }),
        ])
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const sid = sectionId as SectionId
        if (!SECTION_IDS.includes(sid)) throw new Error(`Unknown YSK Comics section: ${sectionId}`)
        if (sid === 'popular') {
            const dto = await this.fetchJson<BestResponse>(bestComicsUrl())
            return App.createPagedResults({ results: (dto?.data ?? []).map(c => this.toPartial(c)), metadata: undefined })
        }
        const page = metadata?.page ?? 1
        const dto = await this.fetchJson<LatestResponse>(latestComicsUrl(page))
        const block = dto?.data
        const totalPages = block?.meta?.total_pages ?? page
        const current = block?.meta?.current_page ?? page
        return App.createPagedResults({
            results: (block?.data_messages ?? []).map(c => this.toPartial(c)),
            metadata: current < totalPages ? { page: current + 1 } : undefined,
        })
    }

    async getSearchTags(): Promise<TagSection[]> {
        return []
    }

    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Search YSK Comics' })]
    }

    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const query = (request.title ?? '').trim() || undefined
        const dto = await this.fetchJson<LatestResponse>(searchUrl(page, query))
        const block = dto?.data
        const totalPages = block?.meta?.total_pages ?? page
        const current = block?.meta?.current_page ?? page
        return App.createPagedResults({
            results: (block?.data_messages ?? []).map(c => this.toPartial(c)),
            metadata: current < totalPages ? { page: current + 1 } : undefined,
        })
    }
}
