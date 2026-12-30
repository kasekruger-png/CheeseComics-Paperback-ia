// Ported to Paperback 0.9 from Keiyoushi's ZipComic Mihon extension (Apache-2.0); see NOTICE.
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
    GENRES,
    STATUS_OPTIONS,
    absoluteUrl,
    chapterNumber,
    imageUrl,
    parseRelativeDate,
    sitePath,
} from './parser'

const SECTIONS: Record<string, { title: string; path: string }> = {
    ongoing: { title: 'Ongoing Series', path: '/status/ongoing' },
    completed: { title: 'Completed Series', path: '/status/completed' },
}

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class ZipComic
    implements
        Extension,
        SearchResultsProviding,
        MangaProviding,
        ChapterProviding,
        DiscoverSectionProviding,
        CloudflareBypassRequestProviding
{
    private readonly rateLimiter = new BasicRateLimiter('zipcomic-limiter', {
        numberOfRequests: 3,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('zipcomic-headers', (_url, headers) => {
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
            sourceName: 'ZipComic',
            url,
            referer: `${BASE_URL}/`,
            cloudflareUrl: `${BASE_URL}/`,
        })
    }

    private list(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = cheerio.load(html)
        const seen = new Set<string>()
        const items: SearchResultItem[] = []
        $('.block-content .row.push-50-t').each((_, el) => {
            const row = $(el)
            const link = row.find('h3 > a').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            if (seen.has(id)) return
            seen.add(id)
            items.push({
                mangaId: id,
                title,
                imageUrl: imageUrl(row.find('img').first().attr('src')) ?? '',
            })
        })
        const hasNext = $('ul.pagination li.active + li a').length > 0
        return { items, metadata: hasNext ? { page: page + 1 } : undefined }
    }

    private label($: cheerio.CheerioAPI, scope: ReturnType<cheerio.CheerioAPI>, labelText: string) {
        return scope.find('strong').filter((_, el) =>
            $(el)
                .contents()
                .toArray()
                .some((n) => n.type === 'text' && ((n as unknown as { data: string }).data ?? '').includes(labelText)),
        )
    }

    private links($: cheerio.CheerioAPI, scope: ReturnType<cheerio.CheerioAPI>, labelText: string): string[] {
        return this.label($, scope, labelText)
            .first()
            .parent()
            .find('a')
            .toArray()
            .map((a) => $(a).text().trim())
            .filter(Boolean)
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const info = $('.block-content .col-md-9')
            .filter((_, el) => $(el).children('h1').length > 0)
            .first()
        const title = info.children('h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const status = this.label($, info, 'Status:').first().next().text().trim().toLowerCase()
        const authors = this.links($, info, 'Author:').join(', ')
        const artists = this.links($, info, 'Artis:').join(', ')
        const alt = this.label($, info, 'Other names:').first().next().text().trim()
        const summary = info
            .children('div.push-10-t')
            .filter((_, el) => $(el).find('strong').length === 0)
            .first()
            .text()
            .trim()
        const genres = this.links($, info, 'Genre:')
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title,
                secondaryTitles: alt ? [alt] : [],
                thumbnailUrl: imageUrl($('.block-content .col-md-3 > img').first().attr('src')) ?? '',
                contentRating: ContentRating.EVERYONE,
                author: authors || undefined,
                artist: artists || undefined,
                status: status === 'ongoing' ? 'Ongoing' : status === 'completed' ? 'Completed' : 'Unknown',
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
        const $ = cheerio.load(await this.fetch(absoluteUrl(sourceManga.mangaId)))
        const now = new Date()
        const rows = $('.block-content table tr')
            .toArray()
            .flatMap((tr) => {
                const row = $(tr)
                const link = row.find('td > a').first()
                const href = link.attr('href')
                const name = link.text().trim()
                return href && name
                    ? [{ id: sitePath(href), name, time: parseRelativeDate(row.find('td:last-child').text(), now) }]
                    : []
            })
        const seen = new Set<string>()
        return rows
            .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
            .map((r, i) => ({
                chapterId: r.id,
                sourceManga,
                langCode: 'en',
                title: r.name,
                chapNum: chapterNumber(r.name) ?? i + 1,
                sortingIndex: i,
                publishDate: r.time,
            }))
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = cheerio.load(await this.fetch(absoluteUrl(chapter.chapterId)))
        const pages = [
            ...new Set(
                $('#images img')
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
        if (!s) throw new Error(`Unknown ZipComic section: ${section.id}`)
        const page = getPage(metadata)
        const res = this.list(await this.fetch(`${BASE_URL}${s.path}?p=${page}`), page)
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
                    id: 'status',
                    title: 'Status',
                    maxItemCount: 1,
                    options: STATUS_OPTIONS.map(([label, v]) => ({ id: v, title: label })),
                },
                {
                    kind: 'select',
                    id: 'genre',
                    title: 'Genre',
                    maxItemCount: 1,
                    options: GENRES.map(([label, v]) => ({ id: v, title: label })),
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
        const genre = readSelections(query, 'genre')[0]
        if (!text && !status && !genre) {
            return this.list(await this.fetch(`${BASE_URL}${SECTIONS.ongoing!.path}?p=${page}`), page)
        }
        const params = [
            text ? `kwd=${encodeURIComponent(text)}` : '',
            status ? `status=${encodeURIComponent(status)}` : '',
            genre ? `genre=${encodeURIComponent(genre)}` : '',
            `p=${page}`,
        ]
            .filter(Boolean)
            .join('&')
        return this.list(await this.fetch(`${BASE_URL}/search?${params}`), page)
    }
}
