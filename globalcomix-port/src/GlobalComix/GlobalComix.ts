// Ported to Paperback 0.9 from Keiyoushi's Mihon extension src/all/globalcomix (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    CLIENT_ID, ComicResult, PageObject, PaginationState, ReleaseResult, WEB_URL,
    chapterDisplayName, chapterSortingIndexes, comicUrl, imageUrl, parseApiDate,
    readV2Url, releasesUrl, searchUrl, titleToSlug, urlHost,
} from './parser'

// ExtensionInfo replaces SourceInfo
export const GlobalComixInfo: ExtensionInfo = {
    version: '1.0.2',
    name: 'GlobalComix',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Comics from globalcomix.com via its public API. Gold/locked chapters are listed with a lock marker but cannot be read without an account.',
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

export class GlobalComix implements SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding {
    constructor(private cheerio: CheerioAPI) {}

    private async fetchJson<T>(url: string): Promise<T> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
            headers: this.buildHeaders(url),
        })
        const [resp, data] = response
        if (resp.status !== 200) throw new Error(`GlobalComix returned HTTP ${resp.status} for ${url}`)
        return JSON.parse(Application.arrayBufferToUTF8String(data)) as T
    }

    private buildHeaders(url: string): Record<string, string> {
        const host = urlHost(url)
        const headers: Record<string, string> = {}
        if (host === 'api.globalcomix.com') {
            headers['x-gc-client'] = CLIENT_ID
            headers['x-gc-identmode'] = 'cookie'
            headers['Referer'] = `${WEB_URL}/`
        } else if (host === 'globalcomix.com' || host === 'www.globalcomix.com') {
            headers['Referer'] = `${WEB_URL}/`
        }
        return headers
    }

    private toPartial(comic: ComicResult): SearchResultItem {
        return {
            mangaId: String(comic.id),
            title: comic.name,
            imageUrl: imageUrl(comic.image_url) ?? '',
        }
    }

    getMangaShareUrl(mangaId: string): string {
        return `${WEB_URL}/c/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const dto = await this.fetchJson<SingleComic>(comicUrl(mangaId))
        const comic = dto.payload?.results
        if (!comic) throw new Error(`GlobalComix returned no comic for id ${mangaId}`)
        return {
            mangaId: String(comic.id),
            mangaInfo: {
                thumbnailUrl: imageUrl(comic.image_url) ?? '',
                synopsis: comic.description ?? '',
                primaryTitle: comic.name,
                secondaryTitles: [],
                contentRating: ContentRating.MATURE,
                status: comic.status_name === 'Ongoing' || comic.status_name === 'Preview' ? 'Ongoing'
                    : comic.status_name === 'Finished' ? 'Completed'
                        : comic.status_name === 'On hold' ? 'Hiatus'
                            : comic.status_name === 'Cancelled' ? 'Cancelled' : 'Unknown',
                artist: comic.artist?.roman_name ?? comic.artist?.name ?? '',
                author: comic.artist?.roman_name ?? comic.artist?.name ?? '',
                tagGroups: comic.category_name ? [{
                    id: 'genre',
                    title: 'Genre',
                    tags: [{ id: `genre.${titleToSlug(comic.category_name)}`, title: comic.category_name }],
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const dto = await this.fetchJson<PaginatedReleases>(releasesUrl(sourceManga.mangaId))
        const releases = dto.payload?.results ?? []
        if (!releases.length) throw new Error('GlobalComix returned no chapters')
        const sorting = chapterSortingIndexes(releases)
        const seen = new Set<string>()
        const chapters: Chapter[] = []
        for (const release of releases) {
            if (seen.has(release.key)) continue
            seen.add(release.key)
            chapters.push({
                chapterId: release.key,
                sourceManga,
                langCode: 'en',
                chapNum: Number(release.chapter) || 0,
                title: chapterDisplayName(release),
                sortingIndex: sorting.get(release.key) ?? 0,
                publishDate: parseApiDate(release.published_time),
            })
        }
        return chapters
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const dto = await this.fetchJson<SingleChapter>(readV2Url(chapter.chapterId))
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
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages: urls }
    }

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return Object.entries(SECTIONS).map(([id, cfg]) => ({ id, title: cfg.title, type: 'singleRowNormal' }))
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const sectionConfig = SECTIONS[section.id as keyof typeof SECTIONS]
        if (!sectionConfig) throw new Error(`Unknown GlobalComix section: ${section.id}`)
        const page = metadata?.page ?? 1
        const dto = await this.fetchJson<PaginatedComics>(searchUrl(page, sectionConfig.sort))
        const payload = dto.payload
        const hasNext = payload ? payload.pagination.page < payload.pagination.total_pages : false
        return {
            items: (payload?.results ?? []).map(c => this.toPartial(c)),
            metadata: hasNext ? { page: page + 1 } : undefined,
        }
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page = metadata?.page ?? 1
        const q = (query.title ?? '').trim() || undefined
        const dto = await this.fetchJson<PaginatedComics>(searchUrl(page, 'relevance', q))
        const payload = dto.payload
        const hasNext = payload ? payload.pagination.page < payload.pagination.total_pages : false
        return {
            items: (payload?.results ?? []).map(c => this.toPartial(c)),
            metadata: hasNext ? { page: page + 1 } : undefined,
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