// Ported to Paperback 0.9. Selectors follow the 2026 rewrite of the site's frontend (see NOTICE).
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
import { FilterSearchForm, readSelections } from '../shared/searchForm'
import {
    BASE_URL,
    PUBLISHERS,
    STATUS_OPTIONS,
    TYPE_OPTIONS,
    absoluteUrl,
    findPublisher,
    imageUrl,
    looksLikeChallenge,
    parseChapterNumber,
    parseDate,
    sitePath,
} from './parser'

const SECTIONS: Record<string, { title: string; path: string }> = {
    popular: { title: 'Popular Comics', path: '/comic-list?sort=views' },
    latest: { title: 'Latest Updates', path: '/comic-list?sort=latest' },
    marvel: { title: 'Marvel Comics', path: '/comic-list/category/marvel-comics' },
    dc: { title: 'DC Comics', path: '/comic-list/category/dc-comics' },
}

const sectionUrl = (path: string, page: number): string =>
    `${BASE_URL}${path}${path.includes('?') ? '&' : '?'}page=${page}`

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class ReadComicOnline
    implements
        Extension,
        SearchResultsProviding,
        MangaProviding,
        ChapterProviding,
        DiscoverSectionProviding,
        CloudflareBypassRequestProviding
{
    private readonly rateLimiter = new BasicRateLimiter('rco-ru-limiter', {
        numberOfRequests: 3,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('rco-ru-headers', (url, headers) => {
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
            sourceName: 'ReadComicOnline',
            url,
            referer: `${BASE_URL}/`,
            cloudflareUrl: `${BASE_URL}/`,
            isChallenge: (status, body) => status === 403 || status === 503 || looksLikeChallenge(body),
        })
    }

    private hasNext($: cheerio.CheerioAPI, page: number): boolean {
        return $(`a[href*="page=${page + 1}"]`).length > 0
    }

    private listCards(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = cheerio.load(html)
        const seen = new Set<string>()
        const items: SearchResultItem[] = []
        $('a.line-clamp-2').each((_, el) => {
            const link = $(el)
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            if (seen.has(id)) return
            seen.add(id)
            const image = imageUrl(link.parent().parent().find('img').first().attr('src')) ?? ''
            items.push({ mangaId: id, title, imageUrl: image })
        })
        return { items, metadata: this.hasNext($, page) ? { page: page + 1 } : undefined }
    }

    private searchCards(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = cheerio.load(html)
        const seen = new Set<string>()
        const items: SearchResultItem[] = []
        $('a.group[href*="/comic/"]').each((_, el) => {
            const card = $(el)
            const href = card.attr('href')
            if (!href) return
            const id = sitePath(href)
            const title = card.find('p').first().text().trim()
            if (!title || seen.has(id)) return
            seen.add(id)
            items.push({
                mangaId: id,
                title,
                imageUrl: imageUrl(card.find('img').first().attr('src')) ?? '',
            })
        })
        return { items, metadata: this.hasNext($, page) ? { page: page + 1 } : undefined }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const title = $('h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const spans = $('span')
            .toArray()
            .map((s) => $(s).text().trim())
        const status = spans.includes('Ongoing') ? 'Ongoing' : spans.includes('Completed') ? 'Completed' : 'Unknown'
        const genres = [
            ...new Set(
                $('a[href*="/comic-list/category/"]')
                    .toArray()
                    .map((a) => $(a).text().trim())
                    .filter(Boolean),
            ),
        ]
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title,
                secondaryTitles: [],
                thumbnailUrl: imageUrl($('img[src*="/cover/"]').first().attr('src')) ?? '',
                contentRating: ContentRating.EVERYONE,
                status,
                synopsis: $('p.leading-relaxed').first().text().trim(),
                shareUrl: absoluteUrl(mangaId),
                tagGroups: genres.length
                    ? [
                          {
                              id: 'genres',
                              title: 'Categories',
                              tags: genres.map((label) => ({ id: `category-detail.${label}`, title: label })),
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(sourceManga.mangaId)))
        const rows: { id: string; name: string; num?: number; time?: Date }[] = []
        const seen = new Set<string>()
        $('a:has(span.text-brand-400)').each((_, el) => {
            const link = $(el)
            const href = link.attr('href')
            if (!href) return
            const id = sitePath(href)
            if (seen.has(id)) return
            seen.add(id)
            const num = parseChapterNumber(link.find('span.text-brand-400').first().text())
            const title = link.find('span.font-medium').first().text().trim()
            rows.push({
                id,
                num,
                name: title || (num !== undefined ? `Issue #${num}` : 'Issue'),
                time: parseDate(link.find('span.text-xs.text-slate-500').first().text()),
            })
        })
        const known = rows.map((r) => r.num).filter((n): n is number => n !== undefined)
        const fallbackBase = known.length ? Math.max(...known) : rows.length
        return rows.map((r, i) => {
            const n = r.num ?? fallbackBase + (rows.length - i)
            return {
                chapterId: r.id,
                sourceManga,
                langCode: 'en',
                title: r.name,
                chapNum: n,
                sortingIndex: n,
                publishDate: r.time,
            }
        })
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(chapter.chapterId)))
        const pages = [
            ...new Set(
                $('img[src*="/chapters/"]')
                    .toArray()
                    .map((e) => imageUrl($(e).attr('src')))
                    .filter((u): u is string => !!u),
            ),
        ]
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
        if (!s) throw new Error(`Unknown ReadComicOnline section: ${section.id}`)
        const page = getPage(metadata)
        const res = this.listCards(await this.fetch(sectionUrl(s.path, page)), page)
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
        return new FilterSearchForm(
            [
                {
                    kind: 'select',
                    id: 'type',
                    title: 'Type',
                    maxItemCount: 1,
                    options: TYPE_OPTIONS.map(([label, val]) => ({ id: val, title: label })),
                },
                {
                    kind: 'select',
                    id: 'status',
                    title: 'Status',
                    maxItemCount: 1,
                    options: STATUS_OPTIONS.map(([label, val]) => ({ id: val, title: label })),
                },
                {
                    kind: 'select',
                    id: 'publisher',
                    title: 'Publisher',
                    maxItemCount: 1,
                    options: PUBLISHERS.map(([label]) => ({ id: `publisher.${label}`, title: label })),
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
        const status = readSelections(query, 'status')[0]
        const type = readSelections(query, 'type')[0]
        const publisherKey = readSelections(query, 'publisher')[0]
        const publisher = publisherKey ? findPublisher(publisherKey) : undefined

        if (text || status || type) {
            let url = `${BASE_URL}/advanced-search?name=${encodeURIComponent(text)}&page=${page}`
            if (status) url += `&status_id=${encodeURIComponent(status)}`
            if (type) url += `&type_id=${encodeURIComponent(type)}`
            if (publisher) url += `&category=${publisher[1]}`
            return this.searchCards(await this.fetch(url), page)
        }
        let url = `${BASE_URL}/comic-list?sort=az&page=${page}`
        if (publisher) url += `&category=${encodeURIComponent(publisher[2])}`
        return this.listCards(await this.fetch(url), page)
    }
}
