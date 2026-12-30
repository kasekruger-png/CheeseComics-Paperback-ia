// Ported to Paperback 0.9 from Keiyoushi's Mihon extension (Apache-2.0); see NOTICE.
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
import { FilterSearchForm, readSelections, type FilterOption } from '../shared/searchForm'
import {
    BASE_URL,
    LATEST_PATH,
    POPULAR_PATH,
    SEARCH_PATH,
    STATUS_FILTERS,
    absoluteUrl,
    chapterNumber,
    imageUrl,
    parseDate,
    sitePath,
    type ComicCard,
    type ComicChapter,
} from './parser'

const CARD = 'div.items div.item'
const LATEST_CARD = 'li.row'
const CHAPTER_ROW = 'div.list-chapter li.row:not(.heading)'
const PAGE_IMG = 'div.page-chapter > img, li.blocks-gallery-item img'

const lazy = (el: { attr: (n: string) => string | undefined }): string | undefined =>
    imageUrl(el.attr('data-original') || el.attr('data-src') || el.attr('src'))

const SECTIONS: Record<string, { title: string; path: string; latest: boolean }> = {
    popular: { title: 'Popular Comics', path: POPULAR_PATH, latest: false },
    latest: { title: 'Latest Updates', path: LATEST_PATH, latest: true },
}

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class XoxoComics
    implements
        Extension,
        SearchResultsProviding,
        MangaProviding,
        ChapterProviding,
        DiscoverSectionProviding,
        CloudflareBypassRequestProviding
{
    private readonly rateLimiter = new BasicRateLimiter('xoxo-limiter', {
        numberOfRequests: 2,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('xoxo-headers', (_url, headers) => {
        // Only add Referer: keep User-Agent untouched so Cloudflare's cookie keeps matching.
        if (!headers['Referer']) headers['Referer'] = `${BASE_URL}/`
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
            sourceName: 'XOXO Comics',
            url,
            referer: `${BASE_URL}/`,
            cloudflareUrl: `${BASE_URL}/`,
        })
    }

    private cards(html: string, latest = false): ComicCard[] {
        const $ = cheerio.load(html)
        const out: ComicCard[] = []
        $(latest ? LATEST_CARD : CARD).each((_, el) => {
            const card = $(el)
            const link = card.find('h3 a').first()
            const title = link.text().trim()
            const href = link.attr('href')
            if (!title || !href) return
            out.push({ id: sitePath(href), title, image: lazy(card.find(latest ? 'img' : 'div.image a img').first()) })
        })
        return out
    }

    private paged(cards: ComicCard[], html: string, page: number): PagedResults<SearchResultItem> {
        const hasNext = cheerio.load(html)('a.next-page, a[rel="next"]').length > 0
        return {
            items: cards.map((c) => ({ mangaId: c.id, title: c.title, imageUrl: c.image ?? '' })),
            metadata: hasNext ? { page: page + 1 } : undefined,
        }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const info = $('article#item-detail').first()
        const field = (sel: string): string => info.find(sel).first().text().trim()
        const title = $('h1.title-detail').first().text().trim() || 'Untitled Comic'
        const author = field('li.author p.col-xs-8')
        const status = field('li.status p.col-xs-8') || 'Unknown'
        const genres = info
            .find('li.kind p.col-xs-8 a')
            .toArray()
            .map((e) => $(e).text().trim())
            .filter(Boolean)
        const alt = $('h2.other-name').first().text().trim()
        const summary =
            info.find('div.detail-content div.shortened').first().text().trim() ||
            info
                .find('div.detail-content p')
                .toArray()
                .map((e) => $(e).text().trim())
                .filter(Boolean)
                .join('\n\n')

        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title,
                secondaryTitles: alt ? [alt] : [],
                thumbnailUrl: lazy(info.find('div.col-image img').first()) ?? '',
                contentRating: ContentRating.MATURE,
                author: author || undefined,
                artist: author || undefined,
                status,
                synopsis: summary,
                shareUrl: absoluteUrl(mangaId),
                tagGroups: genres.length
                    ? [
                          {
                              id: 'genres',
                              title: 'Genres',
                              tags: genres.map((label) => ({ id: `genre-detail.${label}`, title: label })),
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const found: ComicChapter[] = []
        const seen = new Set<string>()
        let url: string | undefined = absoluteUrl(sourceManga.mangaId)
        while (url && !seen.has(url)) {
            seen.add(url)
            const $ = cheerio.load(await this.fetch(url))
            $(CHAPTER_ROW).each((_, el) => {
                const row = $(el)
                const link = row.find('a').first()
                const name = link.text().trim()
                const href = link.attr('href')
                if (!name || !href) return
                const id = sitePath(href)
                if (!found.some((c) => c.id === id)) {
                    found.push({ id, name, time: parseDate(row.find('div.col-xs-3').text()) })
                }
            })
            const next = $('ul.pagination a[rel="next"]').first().attr('href')
            url = next ? absoluteUrl(next) : undefined
        }
        return found.map((c, i) => ({
            chapterId: c.id,
            sourceManga,
            langCode: 'en',
            title: c.name,
            chapNum: chapterNumber(c.name) ?? found.length - i,
            sortingIndex: found.length - i,
            publishDate: c.time,
        }))
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const base = sitePath(chapter.chapterId).replace(/\/$/, '')
        const html = await this.fetch(absoluteUrl(`${base}/all`))
        const $ = cheerio.load(html)
        const pages = [...new Set($(PAGE_IMG).toArray().map((e) => lazy($(e))).filter((u): u is string => !!u))]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return Object.entries(SECTIONS).map(([id, s]) => ({
            id,
            title: s.title,
            type: DiscoverSectionType.simpleCarousel,
        }))
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        const s = SECTIONS[section.id]
        if (!s) throw new Error(`Unknown XOXO Comics section: ${section.id}`)
        const page = getPage(metadata)
        const html = await this.fetch(`${BASE_URL}${s.path}?page=${page}`)
        const res = this.paged(this.cards(html, s.latest), html, page)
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

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<FilterSearchForm> {
        const genres: FilterOption[] = []
        try {
            const $ = cheerio.load(await this.fetch(`${BASE_URL}/comic-list`))
            $('.genres h2:contains(Genres) + ul.nav li a').each((_, e) => {
                const href = $(e).attr('href')
                const label = $(e).text().trim()
                const slug = href ? sitePath(href).split('?')[0]!.replace(/\/$/, '').split('/').pop() : ''
                if (slug && label) genres.push({ id: slug, title: label })
            })
        } catch {
            // Filters are optional; keep the source usable without them.
        }
        return new FilterSearchForm(
            [
                ...(genres.length ? [{ kind: 'select' as const, id: 'genre', title: 'Genre', options: genres, maxItemCount: 1 }] : []),
                {
                    kind: 'select',
                    id: 'status',
                    title: 'Status',
                    maxItemCount: 1,
                    options: STATUS_FILTERS.map(([label, value]) => ({ id: value, title: label })),
                },
            ],
            query.metadata,
        )
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
    ): Promise<PagedResults<SearchResultItem>> {
        const page = getPage(metadata)
        const text = (query.title ?? '').trim()
        const genre = readSelections(query, 'genre')[0]
        const status = readSelections(query, 'status')[0]
        let url: string
        if (text || (!genre && !status)) {
            url = `${BASE_URL}${SEARCH_PATH}?keyword=${encodeURIComponent(text)}&page=${page}`
        } else {
            const q = [status && status !== 'all' ? `status=${status}` : '', `page=${page}`, 'sort=0']
                .filter(Boolean)
                .join('&')
            url = `${BASE_URL}/${genre ? encodeURIComponent(genre) : ''}?${q}`
        }
        const html = await this.fetch(url)
        return this.paged(this.cards(html), html, page)
    }
}
