// Ported to Paperback 0.9 from Keiyoushi's Digital Comic Museum Mihon extension (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { BASE_URL, absoluteUrl, imageUrl, multipartField, sitePath, statsUrl } from './parser'

// ExtensionInfo replaces SourceInfo
export const DigitalComicMuseumInfo: ExtensionInfo = {
    version: '1.0.0',
    name: 'Digital Comic Museum',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Free public-domain comics (Golden Age and more) from digitalcomicmuseum.com.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: BASE_URL,
    language: 'en',
    badges: [{ label: 'Public Domain', textColor: '#FFFFFF', backgroundColor: '#808080' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
}

const SECTIONS: Record<string, { title: string; act: 'latest' | 'topdl' }> = {
    popular: { title: 'Top Downloads', act: 'topdl' },
    latest: { title: 'Latest Uploads', act: 'latest' },
}
const BOUNDARY = '----PaperbackDCMBoundary7MA4YWxkTrZu0gW'

export class DigitalComicMuseum implements SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding {
    constructor(private cheerio: CheerioAPI) {}

    private async send(request: any): Promise<string> {
        const response = await Application.scheduleRequest({
            url: request.url,
            method: request.method,
            headers: request.headers,
            data: request.data,
        })
        const [resp, data] = response
        if (resp.status !== 200) throw new Error(`Digital Comic Museum returned HTTP ${resp.status}`)
        return Application.arrayBufferToUTF8String(data)
    }

    private get(url: string): Promise<string> {
        return this.send({ url, method: 'GET', headers: { 'Referer': `${BASE_URL}/` } })
    }

    private stats(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = this.cheerio.load(html)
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

    // ----- details & chapter -----

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(mangaId)))
        const blocks = $('.tableborder').toArray().map(el => $(el))
        const first = blocks[0]
        if (!first) throw new Error('Could not read this comic page')
        const title = first.find('#catname').first().text().trim()
        const description = blocks.find(b => b.find('#catname').first().text().trim() === 'Description')?.find('table').first().text().trim() ?? ''
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: imageUrl(first.find('table img').first().attr('src')) ?? '',
                synopsis: description,
                primaryTitle: title || 'Untitled Comic',
                secondaryTitles: [],
                contentRating: ContentRating.EVERYONE,
                status: 'Completed',
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(sourceManga.mangaId)))
        const first = $('.tableborder').first()
        const href = first.find('.tablefooter a').first().attr('href')
        if (!href) throw new Error('No readable issue was found on this page')
        const name = first.find('#catname').first().text().trim() || 'Issue'
        return [{
            chapterId: sitePath(href),
            sourceManga,
            langCode: 'en',
            chapNum: 1,
            title: name,
            sortingIndex: 0,
        }]
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = this.cheerio.load(await this.get(absoluteUrl(chapter.chapterId)))
        const pageLinks = $('.reader-page-list a.reader-page-link').toArray().map(a => $(a).attr('href')).filter((h): h is string => !!h)
        if (!pageLinks.length) throw new Error('No readable pages were found for this issue')
        const pages = await Promise.all(pageLinks.map(async link => {
            const page = this.cheerio.load(await this.get(absoluteUrl(link)))
            const src = imageUrl(page('img.reader-page-image').first().attr('src'))
            if (!src) throw new Error('A page image could not be found')
            return src
        }))
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return Object.entries(SECTIONS).map(([id, s]) => ({ id, title: s.title, type: 'singleRowNormal' }))
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const s = SECTIONS[section.id]
        if (!s) throw new Error(`Unknown Digital Comic Museum section: ${section.id}`)
        const page = metadata?.page ?? 1
        return this.stats(await this.get(statsUrl(s.act, page)), page)
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const q = (query.title ?? '').trim()
        if ((metadata?.page ?? 1) > 1) return { items: [], metadata: undefined }
        if (!q) return this.stats(await this.get(statsUrl('topdl', 1)), 1)
        const html = await this.send({
            url: `${BASE_URL}/index.php?ACT=dosearch`,
            method: 'POST',
            headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
            data: multipartField('terms', q, BOUNDARY),
        })
        const $ = this.cheerio.load(html)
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
        return { items, metadata: undefined }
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