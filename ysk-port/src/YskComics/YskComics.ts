import {
    Chapter, ChapterDetails, ChapterProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    API_URL, WEB_URL, PaginatedBlock, YskChapterItem, YskComic,
    bestComicsUrl, chapterImagesUrl, chapterSortingIndexes, chaptersUrl, comicUrl, imageUrl,
    latestComicsUrl, parseApiDate, searchUrl, urlHost, writerName,
} from './parser'

// ExtensionInfo replaces SourceInfo
export const YskComicsInfo: ExtensionInfo = {
    version: '1.0.0',
    name: 'YSK Comics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Read comics online from ysk-comics.com (English).',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: WEB_URL,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#808080' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
}

type BestResponse = { data?: YskComic[] | null } | null
type LatestResponse = { data?: PaginatedBlock<YskComic> | null } | null
type DetailResponse = { data?: YskComic | null } | null
type ChaptersResponse = { data?: PaginatedBlock<YskChapterItem> | null } | null
type ImagesResponse = { data?: unknown[] | null } | null

const SECTION_IDS = ['popular', 'latest'] as const
type SectionId = typeof SECTION_IDS[number]

export class YskComics implements SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding {
    constructor(private cheerio: CheerioAPI) {}

    private async fetchJson<T>(url: string): Promise<T> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
            headers: this.buildHeaders(url),
        })
        const [resp, data] = response
        if (resp.status !== 200) throw new Error(`YSK Comics returned HTTP ${resp.status} for ${url}`)
        return JSON.parse(Application.arrayBufferToUTF8String(data)) as T
    }

    private buildHeaders(url: string): Record<string, string> {
        const host = urlHost(url)
        const headers: Record<string, string> = { 'User-Agent': '' } // Will be filled by scheduleRequest
        if (host === 'api.ysk-comics.com') {
            headers['X-Localization'] = 'en'
            headers['Accept'] = 'application/json'
            headers['Referer'] = `${WEB_URL}/`
        } else if (host === 'www.ysk-comics.com' || host === 'ysk-comics.com' || host === 'cdn.ysk-comics.com') {
            headers['Referer'] = `${WEB_URL}/`
        }
        return headers
    }

    private toPartial(comic: YskComic): SearchResultItem {
        return {
            mangaId: comic.slug,
            title: comic.full_name || 'Untitled',
            imageUrl: imageUrl(comic.image) ?? '',
        }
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
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: imageUrl(comic.image) ?? '',
                synopsis: comic.description ?? '',
                primaryTitle: comic.full_name || 'Untitled',
                secondaryTitles: [],
                contentRating: ContentRating.MATURE,
                status,
                artist,
                author: writer,
                tagGroups: tags.length ? [{
                    id: 'genre',
                    title: 'Genres',
                    tags: tags.map(t => ({ id: `genre.${t.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: t })),
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const first = await this.fetchJson<ChaptersResponse>(chaptersUrl(sourceManga.mangaId, 1))
        const items: YskChapterItem[] = [...(first?.data?.data_messages ?? [])]
        const totalPages = first?.data?.meta?.total_pages ?? 1
        // YSK returns 12 chapters per page regardless of per_page; fetch the rest sequentially.
        for (let page = 2; page <= totalPages; page++) {
            const next = await this.fetchJson<ChaptersResponse>(chaptersUrl(sourceManga.mangaId, page))
            items.push(...(next?.data?.data_messages ?? []))
        }
        if (!items.length) throw new Error('YSK Comics returned no chapters')

        const sorting = chapterSortingIndexes(items)
        const seen = new Set<string>()
        const chapters: Chapter[] = []
        for (const item of items) {
            if (!item.slug || seen.has(item.slug)) continue
            seen.add(item.slug)
            chapters.push({
                chapterId: item.slug,
                sourceManga,
                langCode: 'en',
                chapNum: Number(item.rank) || 0,
                title: item.name || `Chapter ${item.rank ?? ''}`.trim(),
                sortingIndex: sorting.get(item.slug) ?? 0,
            })
        }
        return chapters
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const dto = await this.fetchJson<ImagesResponse>(chapterImagesUrl(chapter.chapterId))
        const seen = new Set<string>()
        const urls: string[] = []
        for (const entry of dto?.data ?? []) {
            const url = imageUrl(entry)
            if (!url || seen.has(url)) continue
            seen.add(url)
            urls.push(url)
        }
        if (!urls.length) throw new Error('YSK Comics returned no readable page images')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages: urls }
    }

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return [
            { id: 'popular', title: 'Popular', type: 'singleRowNormal' },
            { id: 'latest', title: 'Latest Updates', type: 'singleRowNormal' },
        ]
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const sid = section.id as SectionId
        if (!SECTION_IDS.includes(sid)) throw new Error(`Unknown YSK Comics section: ${section.id}`)
        if (sid === 'popular') {
            const dto = await this.fetchJson<BestResponse>(bestComicsUrl())
            return { items: (dto?.data ?? []).map(c => this.toPartial(c)), metadata: undefined }
        }
        const page = metadata?.page ?? 1
        const dto = await this.fetchJson<LatestResponse>(latestComicsUrl(page))
        const block = dto?.data
        const totalPages = block?.meta?.total_pages ?? page
        const current = block?.meta?.current_page ?? page
        return {
            items: (block?.data_messages ?? []).map(c => this.toPartial(c)),
            metadata: current < totalPages ? { page: current + 1 } : undefined,
        }
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page = metadata?.page ?? 1
        const q = (query.title ?? '').trim() || undefined
        const dto = await this.fetchJson<LatestResponse>(searchUrl(page, q))
        const block = dto?.data
        const totalPages = block?.meta?.total_pages ?? page
        const current = block?.meta?.current_page ?? page
        return {
            items: (block?.data_messages ?? []).map(c => this.toPartial(c)),
            metadata: current < totalPages ? { page: current + 1 } : undefined,
        }
    }

    async getSortingOptions(_query: SearchQuery<Metadata>): Promise<any[]> {
        return []
    }

    async getSearchTags(): Promise<TagSection[]> {
        return []
    }

    async getAdvancedSearchForm(_query: SearchQuery<Metadata>): Promise<any> {
        return undefined
    }
}