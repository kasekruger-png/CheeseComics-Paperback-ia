// Ported to Paperback 0.9 from Keiyoushi's Digital Comic Museum Mihon extension (Apache-2.0); see NOTICE.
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
import { HeaderInterceptor, fetchText } from '../shared/http'
import { BASE_URL, absoluteUrl, imageUrl, multipartField, sitePath, statsUrl } from './parser'

const SECTIONS: Record<string, { title: string; act: 'latest' | 'topdl' }> = {
    popular: { title: 'Top Downloads', act: 'topdl' },
    latest: { title: 'Latest Uploads', act: 'latest' },
}
const BOUNDARY = '----PaperbackDCMBoundary7MA4YWxkTrZu0gW'

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class DigitalComicMuseum
    implements Extension, SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding
{
    private readonly rateLimiter = new BasicRateLimiter('dcm-limiter', {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly headers = new HeaderInterceptor('dcm-headers', (_url, headers) => {
        if (!headers['Referer']) headers['Referer'] = `${BASE_URL}/`
    })

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor()
        this.headers.registerInterceptor()
    }

    private get(url: string): Promise<string> {
        return fetchText({ sourceName: 'Digital Comic Museum', url, referer: `${BASE_URL}/` })
    }

    private stats(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = cheerio.load(html)
        const items: SearchResultItem[] = []
        $('tbody > .mainrow').each((_, el) => {
            const row = $(el)
            const link = row.find('a').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            items.push({
                mangaId: sitePath(href),
                title,
                imageUrl: imageUrl(row.find('img').first().attr('src')) ?? '',
            })
        })
        return { items, metadata: $('img[alt=Next]').length > 0 ? { page: page + 1 } : undefined }
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = cheerio.load(await this.get(absoluteUrl(mangaId)))
        const blocks = $('.tableborder')
            .toArray()
            .map((el) => $(el))
        const first = blocks[0]
        if (!first) throw new Error('Could not read this comic page')
        const title = first.find('#catname').first().text().trim()
        const description =
            blocks
                .find((b) => b.find('#catname').first().text().trim() === 'Description')
                ?.find('table')
                .first()
                .text()
                .trim() ?? ''
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title || 'Untitled Comic',
                secondaryTitles: [],
                thumbnailUrl: imageUrl(first.find('table img').first().attr('src')) ?? '',
                contentRating: ContentRating.EVERYONE,
                status: 'Completed',
                synopsis: description,
                shareUrl: absoluteUrl(mangaId),
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const $ = cheerio.load(await this.get(absoluteUrl(sourceManga.mangaId)))
        const first = $('.tableborder').first()
        const href = first.find('.tablefooter a').first().attr('href')
        if (!href) throw new Error('No readable issue was found on this page')
        const name = first.find('#catname').first().text().trim() || 'Issue'
        return [
            {
                chapterId: sitePath(href),
                sourceManga,
                langCode: 'en',
                title: name,
                chapNum: 1,
                sortingIndex: 0,
            },
        ]
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = cheerio.load(await this.get(absoluteUrl(chapter.chapterId)))
        const pageLinks = $('.reader-page-list a.reader-page-link')
            .toArray()
            .map((a) => $(a).attr('href'))
            .filter((h): h is string => !!h)
        if (!pageLinks.length) throw new Error('No readable pages were found for this issue')
        const pages = await Promise.all(
            pageLinks.map(async (link) => {
                const page = cheerio.load(await this.get(absoluteUrl(link)))
                const src = imageUrl(page('img.reader-page-image').first().attr('src'))
                if (!src) throw new Error('A page image could not be found')
                return src
            }),
        )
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
        if (!s) throw new Error(`Unknown Digital Comic Museum section: ${section.id}`)
        const page = getPage(metadata)
        const res = this.stats(await this.get(statsUrl(s.act, page)), page)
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
        const text = (query.title ?? '').trim()
        if (getPage(metadata) > 1) return { items: [] }
        if (!text) return this.stats(await this.get(statsUrl('topdl', 1)), 1)
        const html = await fetchText({
            sourceName: 'Digital Comic Museum',
            url: `${BASE_URL}/index.php?ACT=dosearch`,
            method: 'POST',
            referer: `${BASE_URL}/`,
            headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
            body: multipartField('terms', text, BOUNDARY),
        })
        const $ = cheerio.load(html)
        const seen = new Set<string>()
        const items: SearchResultItem[] = []
        $('#search-results tbody > tr').each((_, tr) => {
            const link = $(tr).find('td > a').first()
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            if (seen.has(id)) return
            seen.add(id)
            items.push({ mangaId: id, title, imageUrl: '' })
        })
        return { items }
    }
}
