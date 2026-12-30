// Ported to Paperback 0.9 from CheeseComics-Paperback-ia (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    WEB_URL, BrowseComic, BrowseResponse, IssueItem, PageItem,
    detailUrl, extractNextJsonArray, imageUrl, issueSortingIndexes, issueUrl,
    parseIsoDate, searchUrl, slugFromHref, browseUrl, urlHost,
} from './parser'

// ExtensionInfo replaces SourceInfo
export const RCOComicsInfo: ExtensionInfo = {
    version: '1.0.0',
    name: 'RCO Comics',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Western superhero and comic issues from readcomicsonline.lol (DC, Marvel, Image and more).',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: WEB_URL,
    language: 'en',
    badges: [{ label: 'Comics', textColor: '#FFFFFF', backgroundColor: '#808080' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
}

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

export class RCOComics implements SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding {
    constructor(private cheerio: CheerioAPI) {}

    private async fetchJson<T>(url: string): Promise<T> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
            headers: this.buildHeaders(url),
        })
        const [resp, data] = response
        if (resp.status !== 200) throw new Error(`RCO Comics returned HTTP ${resp.status} for ${url}`)
        return JSON.parse(Application.arrayBufferToUTF8String(data)) as T
    }

    private async fetchHtml(url: string): Promise<string> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
            headers: this.buildHeaders(url),
        })
        const [resp, data] = response
        if (resp.status !== 200) throw new Error(`RCO Comics returned HTTP ${resp.status} for ${url}`)
        return Application.arrayBufferToUTF8String(data)
    }

    private buildHeaders(url: string): Record<string, string> {
        const host = urlHost(url)
        const headers: Record<string, string> = {}
        if (host === 'readcomicsonline.lol' || host === 'www.readcomicsonline.lol') {
            headers['Referer'] = `${WEB_URL}/`
        } else if (host === 'cdn.readcomicsonline.lol') {
            headers['Referer'] = `${WEB_URL}/`
        }
        return headers
    }

    private toPartial(c: BrowseComic): SearchResultItem {
        return {
            mangaId: c.slug,
            title: c.title || 'Untitled',
            imageUrl: imageUrl(c.cover) ?? '',
        }
    }

    getMangaShareUrl(mangaId: string): string {
        return detailUrl(mangaId)
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const html = await this.fetchHtml(detailUrl(mangaId))
        const $ = this.cheerio.load(html)
        let series: LdSeries | undefined
        $('script[type="application/ld+json"]').each((_, el) => {
            if (series) return
            try {
                const parsed = JSON.parse($(el).text()) as LdSeries
                if (parsed && parsed['@type'] === 'ComicSeries') series = parsed
            } catch { /* skip malformed script */ }
        })
        if (!series || !series.name) throw new Error(`RCO Comics returned no comic details for ${mangaId}`)

        const personName = (p: LdSeries['author']) => Array.isArray(p) ? p.map(x => x?.name).filter(Boolean).join(', ') : (p?.name ?? '')
        const author = personName(series.author)
        const artist = personName(series.creator) || author
        const genres = Array.isArray(series.genre) ? series.genre : (typeof series.genre === 'string' ? [series.genre] : [])
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: imageUrl(series.image) ?? '',
                synopsis: series.description ?? '',
                primaryTitle: series.name,
                secondaryTitles: [],
                contentRating: ContentRating.MATURE,
                status: 'Unknown',
                artist,
                author,
                tagGroups: genres.length ? [{
                    id: 'genre',
                    title: 'Genres',
                    tags: genres.map(g => ({ id: `genre.${g.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: g })),
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const html = await this.fetchHtml(detailUrl(sourceManga.mangaId))
        const items = (extractNextJsonArray(html, '"issues":', 'slug') ?? []) as IssueItem[]
        const valid = items.filter(x => x && typeof x.slug === 'string' && x.slug.trim())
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
                chapNum: Number(it.slug) || 0,
                title: (it.title ?? '').trim() || `Issue ${it.slug}`,
                sortingIndex: sorting.get(it.slug) ?? 0,
                publishDate: parseIsoDate(it.releaseDate),
            })
        }
        return chapters
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const html = await this.fetchHtml(issueUrl(chapter.sourceManga.mangaId, chapter.chapterId))
        const rawPages = (extractNextJsonArray(html, '"pages":', 'url') ?? []) as PageItem[]
        const items = rawPages.filter(p => p && imageUrl(p.url))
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

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return [
            { id: 'popular', title: 'Popular', type: 'singleRowNormal' },
            { id: 'latest', title: 'Latest Updates', type: 'singleRowNormal' },
        ]
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const page = metadata?.page ?? 1
        const dto = await this.fetchJson<BrowseResponse>(browseUrl(page, section.id === 'latest'))
        return {
            items: (dto.comics ?? []).map(c => this.toPartial(c)),
            metadata: dto.hasMore ? { page: page + 1 } : undefined,
        }
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const q = (query.title ?? '').trim()
        if (!q) return { items: [], metadata: undefined }
        const html = await this.fetchHtml(searchUrl(q))
        const $ = this.cheerio.load(html)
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