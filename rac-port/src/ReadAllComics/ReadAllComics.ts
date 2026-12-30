// Ported to Paperback 0.9 from Keiyoushi's ReadAllComics Mihon extension (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, CloudflareBypassRequest, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, PagedResults, Metadata,
    SearchQuery, SearchResultsProviding, SearchResultItem, ExtensionInfo, SourceIntents, SourceManga,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { BASE_URL, absoluteUrl, chapterNumber, imageUrl, looksLikeChallenge, sitePath, yearDate } from './parser'

export const ReadAllComicsInfo: ExtensionInfo = {
    version: '1.0.0',
    name: 'ReadAllComics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Marvel, DC and indie comics from readallcomics.com. If it shows errors, open the source and complete the site check.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: BASE_URL,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#808080' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.MANGA_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
        SourceIntents.CLOUDFLARE_BYPASS_PROVIDING,
    ],
}

export class ReadAllComics implements SearchResultsProviding, MangaProviding, ChapterProviding,
    DiscoverSectionProviding, CloudflareBypassRequestProviding {
    constructor(private cheerio: CheerioAPI) {}

    async getCloudflareBypassRequestAsync(): Promise<CloudflareBypassRequest> {
        return {
            url: `${BASE_URL}/`,
            method: 'GET',
            headers: {
                'User-Agent': await Application.getDefaultUserAgent(),
            },
        }
    }

    async cloudflareBypassCompleted(): Promise<void> {
        // Called when cloudflare bypass is completed
    }

    private async fetch(url: string): Promise<string> {
        const response = await Application.scheduleRequest({ url, method: 'GET', headers: { Referer: `${BASE_URL}/` } })
        const [resp, data] = response
        const body = Application.arrayBufferToUTF8String(data)
        if (resp.status === 403 || resp.status === 503 || looksLikeChallenge(body)) {
            throw new Error('ReadAllComics is asking for a site check. Open this source in Paperback and complete it.')
        }
        if (resp.status !== 200) throw new Error(`ReadAllComics returned HTTP ${resp.status}`)
        return body
    }

    private cards(html: string, page: number, nextSelector: string): PagedResults<SearchResultItem> {
        const $ = this.cheerio.load(html)
        const seen = new Set<string>()
        const results = $('ul.list-story.categories li').toArray().flatMap(el => {
            const li = $(el)
            const link = li.find('a.cat-title').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return []
            const id = sitePath(href)
            if (seen.has(id)) return []
            seen.add(id)
            return [{ mangaId: id, title, imageUrl: imageUrl(li.find('img.book-cover').first().attr('src')) ?? '' }]
        })
        return { items: results, metadata: $(nextSelector).length > 0 ? { page: page + 1 } : undefined }
    }

    // ----- details & chapters -----

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const archive = $('.description-archive').first()
        const title = archive.find('h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const strongs = archive.find('.b > p strong').toArray().map(s => $(s).text().trim()).filter(Boolean)
        const genre = strongs[0]
        const author = strongs.length ? strongs[strongs.length - 1]! : ''
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: imageUrl(archive.find('p img').first().attr('src')) ?? '',
                synopsis: archive.find('#hidden-description').first().text().trim(),
                primaryTitle: title,
                secondaryTitles: [],
                contentRating: ContentRating.EVERYONE,
                status: 'Unknown',
                artist: author,
                author,
                tagGroups: genre ? [{
                    id: 'genres',
                    title: 'Genres',
                    tags: [{ id: `genre-detail.${genre}`, title: genre }],
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(sourceManga.mangaId)))
        const seen = new Set<string>()
        const rows = $('.list-story a').toArray().flatMap(a => {
            const link = $(a)
            const href = link.attr('href')
            const name = link.text().trim()
            if (!href || !name) return []
            const id = sitePath(href)
            if (seen.has(id)) return []
            seen.add(id)
            return [{ id, name, num: chapterNumber(name), time: yearDate(name) }]
        })
        // Issue numbers decide the order when every title has one; otherwise the page is assumed newest-first.
        const allNumbered = rows.length > 0 && rows.every(r => r.num !== undefined)
        return rows.map((r, i) => {
            const order = allNumbered ? r.num! : rows.length - i
            return {
                chapterId: r.id,
                sourceManga,
                langCode: 'en',
                chapNum: r.num ?? order,
                title: r.name,
                sortingIndex: order,
                publishDate: r.time,
            }
        })
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(chapter.chapterId)))
        const pages = [...new Set($('body img').toArray()
            .filter(e => $(e).closest('div#logo').length === 0)
            .map(e => imageUrl($(e).attr('src')))
            .filter((u): u is string => !!u))]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    // ----- discover & search -----

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return [{ id: 'popular', title: 'Popular Comics', type: 'singleRowNormal' }]
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        if (section.id !== 'popular') throw new Error(`Unknown ReadAllComics section: ${section.id}`)
        const page = metadata?.page ?? 1
        const url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/?paged=${page}`
        const paged = this.cards(await this.fetch(url), page, '.pagination .page-numbers.current + .page-numbers')
        return {
            items: paged.items.map(item => ({
                ...item,
                type: 'simpleCarouselItem' as const,
            })),
            metadata: paged.metadata,
        }
    }

    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page = metadata?.page ?? 1
        const text = (query.title ?? '').trim()
        if (!text) {
            const url = page === 1 ? `${BASE_URL}/` : `${BASE_URL}/?paged=${page}`
            return this.cards(await this.fetch(url), page, '.pagination .page-numbers.current + .page-numbers')
        }
        const url = `${BASE_URL}/?story=${encodeURIComponent(text)}&s=&type=comic${page > 1 ? `&paged=${page}` : ''}`
        return this.cards(await this.fetch(url), page, 'a.next')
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