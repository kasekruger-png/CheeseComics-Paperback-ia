// Ported to Paperback 0.9 from Keiyoushi's ReadAllComics Mihon extension (Apache-2.0); see NOTICE.
import {
    BasicRateLimiter,
    ContentRating,
    DiscoverSectionType,
    type Chapter,
    type ChapterDetails,
    type ChapterProviding,
    type CloudflareBypassRequestProviding,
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
import { HeaderInterceptor, fetchText } from '../shared/http'
import { BASE_URL, absoluteUrl, chapterNumber, imageUrl, looksLikeChallenge, sitePath, yearDate } from './parser'

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class ReadAllComics
    implements
        Extension,
        SearchResultsProviding,
        MangaProviding,
        ChapterProviding,
        DiscoverSectionProviding,
        CloudflareBypassRequestProviding
{
    private readonly rateLimiter = new BasicRateLimiter('rac-limiter', {
        numberOfRequests: 3,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('rac-headers', (url, headers) => {
        if (url.startsWith(BASE_URL) && !headers['Referer']) {
            headers['Referer'] = `${BASE_URL}/`
        }
    })

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor()
        this.headers.registerInterceptor()
    }

    async cloudflareBypassCompleted(): Promise<void> {
        // Cookies are managed by the Paperback runtime cookie store.
    }

    private async fetch(url: string): Promise<string> {
        return fetchText({
            sourceName: 'ReadAllComics',
            url,
            referer: `${BASE_URL}/`,
            cloudflareUrl: `${BASE_URL}/`,
            isChallenge: (status, body) => status === 403 || status === 503 || looksLikeChallenge(body),
        })
    }

    private cards(html: string, page: number, nextSelector: string): PagedResults<SearchResultItem> {
        const $ = cheerio.load(html)
        const seen = new Set<string>()
        const items: SearchResultItem[] = $('ul.list-story.categories li')
            .toArray()
            .flatMap((el) => {
                const li = $(el)
                const link = li.find('a.cat-title').first()
                const href = link.attr('href')
                const title = link.text().trim()
                if (!href || !title) return []
                const id = sitePath(href)
                if (seen.has(id)) return []
                seen.add(id)
                return [
                    {
                        mangaId: id,
                        title,
                        imageUrl: imageUrl(li.find('img.book-cover').first().attr('src')) ?? '',
                    },
                ]
            })
        return { items, metadata: $(nextSelector).length > 0 ? { page: page + 1 } : undefined }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const archive = $('.description-archive').first()
        const title = archive.find('h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const strongs = archive
            .find('.b > p strong')
            .toArray()
            .map((s) => $(s).text().trim())
            .filter(Boolean)
        const genre = strongs[0]
        const author = strongs.length ? strongs[strongs.length - 1]! : ''
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title,
                secondaryTitles: [],
                thumbnailUrl: imageUrl(archive.find('p img').first().attr('src')) ?? '',
                contentRating: ContentRating.EVERYONE,
                author: author || undefined,
                artist: author || undefined,
                status: 'Unknown',
                synopsis: archive.find('#hidden-description').first().text().trim(),
                shareUrl: absoluteUrl(mangaId),
                tagGroups: genre
                    ? [
                          {
                              id: 'genres',
                              title: 'Genres',
                              tags: [{ id: `genre-detail.${genre}`, title: genre }],
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(sourceManga.mangaId)))
        const seen = new Set<string>()
        const rows = $('.list-story a')
            .toArray()
            .flatMap((a) => {
                const link = $(a)
                const href = link.attr('href')
                const name = link.text().trim()
                if (!href || !name) return []
                const id = sitePath(href)
                if (seen.has(id)) return []
                seen.add(id)
                return [{ id, name, num: chapterNumber(name), time: yearDate(name) }]
            })
        const allNumbered = rows.length > 0 && rows.every((r) => r.num !== undefined)
        return rows.map((r, i) => {
            const order = allNumbered ? r.num! : rows.length - i
            return {
                chapterId: r.id,
                sourceManga,
                langCode: 'en',
                title: r.name,
                chapNum: r.num ?? order,
                sortingIndex: order,
                publishDate: r.time,
            }
        })
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(chapter.chapterId)))
        const pages = [
            ...new Set(
                $('body img')
                    .toArray()
                    .filter((e) => $(e).closest('div#logo').length === 0)
                    .map((e) => imageUrl($(e).attr('src')))
                    .filter((u): u is string => !!u),
            ),
        ]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return [{ id: 'popular', title: 'Popular Comics', type: DiscoverSectionType.simpleCarousel }]
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        if (section.id !== 'popular') throw new Error(`Unknown ReadAllComics section: ${section.id}`)
        const page = getPage(metadata)
        const url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/?paged=${page}`
        const res = this.cards(await this.fetch(url), page, '.pagination .page-numbers.current + .page-numbers')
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

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
    ): Promise<PagedResults<SearchResultItem>> {
        const page = getPage(metadata)
        const text = (query.title ?? '').trim()
        if (!text) {
            const url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/?paged=${page}`
            return this.cards(await this.fetch(url), page, '.pagination .page-numbers.current + .page-numbers')
        }
        const url = `${BASE_URL}/?story=${encodeURIComponent(text)}&s=&type=comic${page > 1 ? `&paged=${page}` : ''}`
        return this.cards(await this.fetch(url), page, 'a.next')
    }
}
