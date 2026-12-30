// Ported to Paperback 0.9. Selectors follow the 2026 rewrite of the site's frontend (see NOTICE).
import {
    Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, CloudflareBypassRequest, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata, PagedResults,
    SearchQuery, SearchResultsProviding, SearchResultItem, ExtensionInfo, SourceIntents, SourceManga, TagSection, Tag,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    BASE_URL, PUBLISHERS, STATUS_OPTIONS, TYPE_OPTIONS, absoluteUrl, findPublisher, imageUrl,
    looksLikeChallenge, parseChapterNumber, parseDate, sitePath,
} from './parser'

export const ReadComicOnlineInfo: ExtensionInfo = {
    version: '1.1.0',
    name: 'ReadComicOnline',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Marvel, DC and indie comics from readcomicsonline.ru. Needs the Cloudflare check: open the source and complete it if pages fail to load.',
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

// The page number is appended as `page=N`, with `?` or `&` depending on whether the path has a query.
const SECTIONS: Record<string, { title: string; path: string }> = {
    popular: { title: 'Popular Comics', path: '/comic-list?sort=views' },
    latest: { title: 'Latest Updates', path: '/comic-list?sort=latest' },
    marvel: { title: 'Marvel Comics', path: '/comic-list/category/marvel-comics' },
    dc: { title: 'DC Comics', path: '/comic-list/category/dc-comics' },
}

const sectionUrl = (path: string, page: number): string => `${BASE_URL}${path}${path.includes('?') ? '&' : '?'}page=${page}`

export class ReadComicOnline implements SearchResultsProviding, MangaProviding, ChapterProviding,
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
            throw new Error('ReadComicOnline is asking for a Cloudflare check. Open this source in Paperback and complete it.')
        }
        if (resp.status !== 200) throw new Error(`ReadComicOnline returned HTTP ${resp.status}`)
        return body
    }

    // ----- list parsing -----

    private hasNext($: CheerioAPI, page: number): boolean {
        return $(`a[href*="page=${page + 1}"]`).length > 0
    }

    /** /comic-list cards: a title link (a.line-clamp-2) whose grandparent holds the cover. */
    private listCards(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = this.cheerio.load(html)
        const seen = new Set<string>()
        const results: SearchResultItem[] = []
        $('a.line-clamp-2').each((_, el) => {
            const link = $(el)
            const href = link.attr('href')
            const title = link.text().trim()
            if (!href || !title) return
            const id = sitePath(href)
            if (seen.has(id)) return
            seen.add(id)
            const image = imageUrl(link.parent().parent().find('img').first().attr('src')) ?? ''
            results.push({ mangaId: id, title, imageUrl: image })
        })
        return { items: results, metadata: this.hasNext($, page) ? { page: page + 1 } : undefined }
    }

    /** /advanced-search cards: <a class="group" href=".../comic/slug"> wrapping the cover and a <p> title. */
    private searchCards(html: string, page: number): PagedResults<SearchResultItem> {
        const $ = this.cheerio.load(html)
        const seen = new Set<string>()
        const results: SearchResultItem[] = []
        $('a.group[href*="/comic/"]').each((_, el) => {
            const card = $(el)
            const href = card.attr('href')
            if (!href) return
            const id = sitePath(href)
            const title = card.find('p').first().text().trim()
            if (!title || seen.has(id)) return
            seen.add(id)
            results.push({ mangaId: id, title, imageUrl: imageUrl(card.find('img').first().attr('src')) ?? '' })
        })
        return { items: results, metadata: this.hasNext($, page) ? { page: page + 1 } : undefined }
    }

    // ----- details & chapters -----

    getMangaShareUrl(mangaId: string): string { return absoluteUrl(mangaId) }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(mangaId)))
        const title = $('h1').first().text().trim()
        if (!title) throw new Error('Could not read this comic page')
        const spans = $('span').toArray().map(s => $(s).text().trim())
        const status = spans.includes('Ongoing') ? 'Ongoing' : spans.includes('Completed') ? 'Completed' : 'Unknown'
        const genres = [...new Set($('a[href*="/comic-list/category/"]').toArray().map(a => $(a).text().trim()).filter(Boolean))]
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: imageUrl($('img[src*="/cover/"]').first().attr('src')) ?? '',
                synopsis: $('p.leading-relaxed').first().text().trim(),
                primaryTitle: title,
                secondaryTitles: [],
                contentRating: ContentRating.EVERYONE,
                status,
                artist: '',
                author: '',
                tagGroups: genres.length ? [{
                    id: 'genres',
                    title: 'Categories',
                    tags: genres.map(label => ({ id: `category-detail.${label}`, title: label })),
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(sourceManga.mangaId)))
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
                id, num,
                name: title || (num !== undefined ? `Issue #${num}` : 'Issue'),
                time: parseDate(link.find('span.text-xs.text-slate-500').first().text()),
            })
        })
        // The page order isn't relied on: numbered issues sort by number, the rest keep their relative position.
        const known = rows.map(r => r.num).filter((n): n is number => n !== undefined)
        const fallbackBase = known.length ? Math.max(...known) : rows.length
        return rows.map((r, i) => {
            const n = r.num ?? fallbackBase + (rows.length - i)
            return {
                chapterId: r.id,
                sourceManga,
                langCode: 'en',
                chapNum: n,
                title: r.name,
                sortingIndex: n,
                publishDate: r.time,
            }
        })
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = this.cheerio.load(await this.fetch(absoluteUrl(chapter.chapterId)))
        const pages = [...new Set($('img[src*="/chapters/"]').toArray().map(e => imageUrl($(e).attr('src'))).filter((u): u is string => !!u))]
        if (!pages.length) throw new Error('No readable pages were found for this issue')
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, type: 'images', pages }
    }

    // ----- discover -----

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return Object.entries(SECTIONS).map(([id, s]) => ({ id, title: s.title, type: 'singleRowNormal' }))
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const s = SECTIONS[section.id]
        if (!s) throw new Error(`Unknown ReadComicOnline section: ${section.id}`)
        const page = metadata?.page ?? 1
        const paged = this.listCards(await this.fetch(sectionUrl(s.path, page)), page)
        return {
            items: paged.items.map(item => ({
                ...item,
                type: 'simpleCarouselItem' as const,
            })),
            metadata: paged.metadata,
        }
    }

    // ----- search & filters -----

    async getSearchTags(): Promise<TagSection[]> {
        const section = (id: string, title: string, options: ReadonlyArray<readonly [string, string, ...string[]]>, key: 0 | 1): TagSection =>
            ({ id, title, tags: options.map(o => ({ id: `${id}.${o[key]}`, title: o[0] })) })
        return [
            section('type', 'Type', TYPE_OPTIONS, 1),
            section('status', 'Status', STATUS_OPTIONS, 1),
            section('publisher', 'Publisher', PUBLISHERS, 0),
        ]
    }

    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page = metadata?.page ?? 1
        const text = (query.title ?? '').trim()
        const tags = query.metadata?.includedTags ?? []
        const pick = (prefix: string): string | undefined => tags.find((t: any) => t.id.startsWith(`${prefix}.`))?.id.slice(prefix.length + 1)
        const status = pick('status'), type = pick('type')
        const publisher = tags.map((t: any) => t.id).filter(id => id.startsWith('publisher.')).map(findPublisher).find(Boolean)

        // The site's two listing pages don't overlap: /advanced-search takes name/status/type/publisher id,
        // while /comic-list only takes a publisher slug. Searching by text or status/type uses the former.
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

    async getSortingOptions(_query: SearchQuery<Metadata>): Promise<any[]> {
        return []
    }

    async getAdvancedSearchForm(_query: SearchQuery<Metadata>): Promise<any> {
        return undefined
    }
}