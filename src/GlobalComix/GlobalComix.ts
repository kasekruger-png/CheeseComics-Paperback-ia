// Ported to Paperback 0.9 from Keiyoushi's Mihon extension src/all/globalcomix (Apache-2.0); see NOTICE.
import {
    BasicRateLimiter,
    ContentRating,
    DiscoverSectionType,
    type Chapter,
    type ChapterDetails,
    type ChapterProviding,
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
import { HeaderInterceptor, fetchJson } from '../shared/http'
import {
    CLIENT_ID,
    WEB_URL,
    chapterDisplayName,
    chapterSortingIndexes,
    comicUrl,
    imageUrl,
    parseApiDate,
    readV2Url,
    releasesUrl,
    searchUrl,
    titleToSlug,
    urlHost,
    type ComicResult,
    type PageObject,
    type PaginationState,
    type ReleaseResult,
} from './parser'

interface PaginatedComics {
    payload: {
        results: ComicResult[]
        pagination: PaginationState
    } | null
}
interface SingleComic {
    payload: { results: ComicResult } | null
}
interface PaginatedReleases {
    payload: { results: ReleaseResult[] } | null
}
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

const SECTIONS: Record<string, { title: string; sort?: string }> = {
    popular: { title: 'Popular' },
    latest: { title: 'Latest', sort: 'recent' },
}

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class GlobalComix
    implements Extension, SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding
{
    private readonly rateLimiter = new BasicRateLimiter('globalcomix-limiter', {
        numberOfRequests: 3,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('globalcomix-headers', (url, headers) => {
        const host = urlHost(url)
        if (host === 'api.globalcomix.com') {
            headers['x-gc-client'] = CLIENT_ID
            headers['x-gc-identmode'] = 'cookie'
            headers['Referer'] = `${WEB_URL}/`
        } else if (host === 'globalcomix.com' || host === 'www.globalcomix.com') {
            headers['Referer'] = `${WEB_URL}/`
        }
    })

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor()
        this.headers.registerInterceptor()
    }

    private fetchApi<T>(url: string): Promise<T> {
        return fetchJson<T>({
            sourceName: 'GlobalComix',
            url,
            headers: {
                'x-gc-client': CLIENT_ID,
                'x-gc-identmode': 'cookie',
                Referer: `${WEB_URL}/`,
            },
        })
    }

    private toResult(comic: ComicResult): SearchResultItem {
        return {
            mangaId: String(comic.id),
            title: comic.name,
            imageUrl: imageUrl(comic.image_url) ?? '',
        }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const dto = await this.fetchApi<SingleComic>(comicUrl(mangaId))
        const comic = dto.payload?.results
        if (!comic) throw new Error(`GlobalComix returned no comic for id ${mangaId}`)
        const artist = comic.artist?.roman_name ?? comic.artist?.name
        return {
            mangaId: String(comic.id),
            mangaInfo: {
                primaryTitle: comic.name,
                secondaryTitles: [],
                thumbnailUrl: imageUrl(comic.image_url) ?? '',
                contentRating: ContentRating.MATURE,
                author: artist || undefined,
                artist: artist || undefined,
                status:
                    comic.status_name === 'Ongoing' || comic.status_name === 'Preview'
                        ? 'Ongoing'
                        : comic.status_name === 'Finished'
                          ? 'Completed'
                          : comic.status_name === 'On hold'
                            ? 'Hiatus'
                            : comic.status_name === 'Cancelled'
                              ? 'Cancelled'
                              : 'Unknown',
                synopsis: comic.description ?? '',
                shareUrl: `${WEB_URL}/c/${mangaId}`,
                tagGroups: comic.category_name
                    ? [
                          {
                              id: 'genre',
                              title: 'Genre',
                              tags: [{ id: `genre.${titleToSlug(comic.category_name)}`, title: comic.category_name }],
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const dto = await this.fetchApi<PaginatedReleases>(releasesUrl(sourceManga.mangaId))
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
                title: chapterDisplayName(release),
                chapNum: Number(release.chapter) || 0,
                sortingIndex: sorting.get(release.key) ?? 0,
                publishDate: parseApiDate(release.published_time),
            })
        }
        return chapters
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const dto = await this.fetchApi<SingleChapter>(readV2Url(chapter.chapterId))
        const pages = dto.payload?.results.page_objects
        if (!pages?.length) {
            throw new Error(
                'No readable pages were found. If this is a 🔒 chapter, it needs a GlobalComix account and is not readable in this source.',
            )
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

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return Object.entries(SECTIONS).map(([id, cfg]) => ({
            id,
            title: cfg.title,
            type: DiscoverSectionType.simpleCarousel,
        }))
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        const cfg = SECTIONS[section.id]
        if (!cfg) throw new Error(`Unknown GlobalComix section: ${section.id}`)
        const page = getPage(metadata)
        const dto = await this.fetchApi<PaginatedComics>(searchUrl(page, cfg.sort))
        const payload = dto.payload
        const hasNext = payload ? payload.pagination.page < payload.pagination.total_pages : false
        return {
            items: (payload?.results ?? []).map((c) => {
                const item = this.toResult(c)
                return {
                    type: 'simpleCarouselItem',
                    mangaId: item.mangaId,
                    title: item.title,
                    imageUrl: item.imageUrl,
                }
            }),
            metadata: hasNext ? { page: page + 1 } : undefined,
        }
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
    ): Promise<PagedResults<SearchResultItem>> {
        const page = getPage(metadata)
        const text = (query.title ?? '').trim() || undefined
        const dto = await this.fetchApi<PaginatedComics>(searchUrl(page, 'relevance', text))
        const payload = dto.payload
        const hasNext = payload ? payload.pagination.page < payload.pagination.total_pages : false
        return {
            items: (payload?.results ?? []).map((c) => this.toResult(c)),
            metadata: hasNext ? { page: page + 1 } : undefined,
        }
    }
}
