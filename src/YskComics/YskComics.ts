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
    WEB_URL,
    bestComicsUrl,
    chapterImagesUrl,
    chapterSortingIndexes,
    chaptersUrl,
    comicUrl,
    imageUrl,
    latestComicsUrl,
    searchUrl,
    urlHost,
    writerName,
    type PaginatedBlock,
    type YskChapterItem,
    type YskComic,
} from './parser'

type BestResponse = { data?: YskComic[] | null } | null
type LatestResponse = { data?: PaginatedBlock<YskComic> | null } | null
type DetailResponse = { data?: YskComic | null } | null
type ChaptersResponse = { data?: PaginatedBlock<YskChapterItem> | null } | null
type ImagesResponse = { data?: unknown[] | null } | null

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class YskComics
    implements Extension, SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding
{
    private readonly rateLimiter = new BasicRateLimiter('ysk-limiter', {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('ysk-headers', (url, headers) => {
        const host = urlHost(url)
        if (host === 'api.ysk-comics.com') {
            headers['X-Localization'] = 'en'
            headers['Accept'] = 'application/json'
            headers['Referer'] = `${WEB_URL}/`
        } else if (host === 'www.ysk-comics.com' || host === 'ysk-comics.com' || host === 'cdn.ysk-comics.com') {
            headers['Referer'] = `${WEB_URL}/`
        }
    })

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor()
        this.headers.registerInterceptor()
    }

    private fetchApi<T>(url: string): Promise<T> {
        return fetchJson<T>({
            sourceName: 'YSK Comics',
            url,
            headers: {
                'X-Localization': 'en',
                Accept: 'application/json',
                Referer: `${WEB_URL}/`,
            },
        })
    }

    private toResult(comic: YskComic): SearchResultItem {
        return {
            mangaId: comic.slug,
            title: comic.full_name || 'Untitled',
            imageUrl: imageUrl(comic.image) ?? '',
        }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const dto = await this.fetchApi<DetailResponse>(comicUrl(mangaId))
        const comic = dto?.data
        if (!comic || !comic.slug) throw new Error(`YSK Comics returned no comic for ${mangaId}`)
        const statusRaw = (comic.status ?? '').toLowerCase()
        const status =
            statusRaw === 'ongoing'
                ? 'Ongoing'
                : statusRaw === 'completed' || statusRaw === 'finished'
                  ? 'Completed'
                  : statusRaw === 'hiatus' || statusRaw === 'on hold'
                    ? 'Hiatus'
                    : statusRaw === 'cancelled'
                      ? 'Cancelled'
                      : 'Unknown'
        const writer = writerName(comic.writer)
        const artist = (comic.artists ?? []).map((a) => a?.name).filter(Boolean).join(', ') || writer
        const tags = (comic.genres ?? []).map((g) => g?.name).filter((n): n is string => !!n)
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: comic.full_name || 'Untitled',
                secondaryTitles: [],
                thumbnailUrl: imageUrl(comic.image) ?? '',
                contentRating: ContentRating.MATURE,
                author: writer || undefined,
                artist: artist || undefined,
                status,
                synopsis: comic.description ?? '',
                shareUrl: `${WEB_URL}/en/comic/${mangaId}`,
                tagGroups: tags.length
                    ? [
                          {
                              id: 'genre',
                              title: 'Genres',
                              tags: tags.map((t) => ({
                                  id: `genre.${t.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                                  title: t,
                              })),
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const first = await this.fetchApi<ChaptersResponse>(chaptersUrl(sourceManga.mangaId, 1))
        const items: YskChapterItem[] = [...(first?.data?.data_messages ?? [])]
        const totalPages = first?.data?.meta?.total_pages ?? 1
        for (let page = 2; page <= totalPages; page++) {
            const next = await this.fetchApi<ChaptersResponse>(chaptersUrl(sourceManga.mangaId, page))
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
                title: item.name || `Chapter ${item.rank ?? ''}`.trim(),
                chapNum: Number(item.rank) || 0,
                sortingIndex: sorting.get(item.slug) ?? 0,
            })
        }
        return chapters
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const dto = await this.fetchApi<ImagesResponse>(chapterImagesUrl(chapter.chapterId))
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

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return [
            { id: 'popular', title: 'Popular', type: DiscoverSectionType.simpleCarousel },
            { id: 'latest', title: 'Latest Updates', type: DiscoverSectionType.simpleCarousel },
        ]
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        if (section.id === 'popular') {
            const dto = await this.fetchApi<BestResponse>(bestComicsUrl())
            return {
                items: (dto?.data ?? []).map((c) => {
                    const item = this.toResult(c)
                    return {
                        type: 'simpleCarouselItem',
                        mangaId: item.mangaId,
                        title: item.title,
                        imageUrl: item.imageUrl,
                    }
                }),
            }
        }
        if (section.id === 'latest') {
            const page = getPage(metadata)
            const dto = await this.fetchApi<LatestResponse>(latestComicsUrl(page))
            const block = dto?.data
            const totalPages = block?.meta?.total_pages ?? page
            const current = block?.meta?.current_page ?? page
            return {
                items: (block?.data_messages ?? []).map((c) => {
                    const item = this.toResult(c)
                    return {
                        type: 'simpleCarouselItem',
                        mangaId: item.mangaId,
                        title: item.title,
                        imageUrl: item.imageUrl,
                    }
                }),
                metadata: current < totalPages ? { page: current + 1 } : undefined,
            }
        }
        throw new Error(`Unknown YSK Comics section: ${section.id}`)
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
    ): Promise<PagedResults<SearchResultItem>> {
        const page = getPage(metadata)
        const text = (query.title ?? '').trim() || undefined
        const dto = await this.fetchApi<LatestResponse>(searchUrl(page, text))
        const block = dto?.data
        const totalPages = block?.meta?.total_pages ?? page
        const current = block?.meta?.current_page ?? page
        return {
            items: (block?.data_messages ?? []).map((c) => this.toResult(c)),
            metadata: current < totalPages ? { page: current + 1 } : undefined,
        }
    }
}
