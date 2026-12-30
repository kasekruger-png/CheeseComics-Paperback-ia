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
import * as cheerio from 'cheerio'
import { HeaderInterceptor, fetchJson, fetchText } from '../shared/http'
import {
    WEB_URL,
    browseUrl,
    detailUrl,
    extractNextJsonArray,
    imageUrl,
    issueSortingIndexes,
    issueUrl,
    parseIsoDate,
    searchUrl,
    slugFromHref,
    urlHost,
    type BrowseComic,
    type BrowseResponse,
    type IssueItem,
    type PageItem,
} from './parser'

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

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class RCOComics
    implements Extension, SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding
{
    private readonly rateLimiter = new BasicRateLimiter('rco-lol-limiter', {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('rco-lol-headers', (url, headers) => {
        const host = urlHost(url)
        if (
            host === 'readcomicsonline.lol' ||
            host === 'www.readcomicsonline.lol' ||
            host === 'cdn.readcomicsonline.lol'
        ) {
            headers['Referer'] = `${WEB_URL}/`
        }
    })

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor()
        this.headers.registerInterceptor()
    }

    private fetchApi<T>(url: string): Promise<T> {
        return fetchJson<T>({ sourceName: 'RCO Comics', url, referer: `${WEB_URL}/` })
    }

    private fetchHtml(url: string): Promise<string> {
        return fetchText({ sourceName: 'RCO Comics', url, referer: `${WEB_URL}/` })
    }

    private toResult(c: BrowseComic): SearchResultItem {
        return {
            mangaId: c.slug,
            title: c.title || 'Untitled',
            imageUrl: imageUrl(c.cover) ?? '',
        }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const html = await this.fetchHtml(detailUrl(mangaId))
        const $ = cheerio.load(html)
        let series: LdSeries | undefined
        $('script[type="application/ld+json"]').each((_, el) => {
            if (series) return
            try {
                const parsed = JSON.parse($(el).text()) as LdSeries
                if (parsed && parsed['@type'] === 'ComicSeries') series = parsed
            } catch {
                // Skip malformed JSON-LD script blocks.
            }
        })
        if (!series || !series.name) throw new Error(`RCO Comics returned no comic details for ${mangaId}`)

        const personName = (p: LdSeries['author']) =>
            Array.isArray(p) ? p.map((x) => x?.name).filter(Boolean).join(', ') : (p?.name ?? '')
        const author = personName(series.author)
        const artist = personName(series.creator) || author
        const genres = Array.isArray(series.genre)
            ? series.genre
            : typeof series.genre === 'string'
              ? [series.genre]
              : []

        return {
            mangaId,
            mangaInfo: {
                primaryTitle: series.name,
                secondaryTitles: [],
                thumbnailUrl: imageUrl(series.image) ?? '',
                contentRating: ContentRating.MATURE,
                author: author || undefined,
                artist: artist || undefined,
                status: 'Unknown',
                synopsis: series.description ?? '',
                shareUrl: detailUrl(mangaId),
                tagGroups: genres.length
                    ? [
                          {
                              id: 'genre',
                              title: 'Genres',
                              tags: genres.map((g) => ({
                                  id: `genre.${g.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                                  title: g,
                              })),
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const html = await this.fetchHtml(detailUrl(sourceManga.mangaId))
        const items = (extractNextJsonArray(html, '"issues":', 'slug') ?? []) as IssueItem[]
        const valid = items.filter((x) => x && typeof x.slug === 'string' && x.slug.trim())
        if (!valid.length) throw new Error('RCO Comics returned no issues')
        const sorting = issueSortingIndexes(valid)
        const seen = new Set<string>()
        const chapters: Chapter[] = []
        for (const it of valid) {
            if (seen.has(it.slug)) continue
            seen.add(it.slug)
            chapters.push({
                chapterId: it.slug,
                sourceManga,
                langCode: 'en',
                title: (it.title ?? '').trim() || `Issue ${it.slug}`,
                chapNum: Number(it.slug) || 0,
                sortingIndex: sorting.get(it.slug) ?? 0,
                publishDate: parseIsoDate(it.releaseDate),
            })
        }
        return chapters
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const html = await this.fetchHtml(issueUrl(chapter.sourceManga.mangaId, chapter.chapterId))
        const rawPages = (extractNextJsonArray(html, '"pages":', 'url') ?? []) as PageItem[]
        const items = rawPages
            .filter((p) => p && imageUrl(p.url))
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
        if (section.id !== 'popular' && section.id !== 'latest') {
            throw new Error(`Unknown RCO Comics section: ${section.id}`)
        }
        const page = getPage(metadata)
        const dto = await this.fetchApi<BrowseResponse>(browseUrl(page, section.id === 'latest'))
        return {
            items: (dto.comics ?? []).map((c) => {
                const item = this.toResult(c)
                return {
                    type: 'simpleCarouselItem',
                    mangaId: item.mangaId,
                    title: item.title,
                    imageUrl: item.imageUrl,
                }
            }),
            metadata: dto.hasMore ? { page: page + 1 } : undefined,
        }
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        _metadata?: Metadata,
    ): Promise<PagedResults<SearchResultItem>> {
        const text = (query.title ?? '').trim()
        if (!text) return { items: [] }
        const html = await this.fetchHtml(searchUrl(text))
        const $ = cheerio.load(html)
        const seen = new Set<string>()
        const items: SearchResultItem[] = []
        $('a[href^="/comic/"]').each((_, el) => {
            const href = $(el).attr('href') ?? ''
            const img = $(el).find('img').first()
            const alt = img.attr('alt') ?? ''
            if (!alt.endsWith(' comic cover')) return
            const slug = slugFromHref(href)
            if (!slug || seen.has(slug)) return
            seen.add(slug)
            items.push({
                mangaId: slug,
                title: alt.slice(0, -' comic cover'.length) || $(el).text().trim() || slug,
                imageUrl: imageUrl(img.attr('src')) ?? '',
            })
        })
        return { items }
    }
}
