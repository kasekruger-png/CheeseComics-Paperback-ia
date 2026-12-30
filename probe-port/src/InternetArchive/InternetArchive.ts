// Ported from keiyoushi/extensions-source (Apache-2.0); see NOTICE.
import {
    Chapter, ChapterDetails, ChapterProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import {
    BASE_URL, COLLECTIONS, Item, MAX_RESULTS, PAGE_SIZE, Query, SORTS, assertReadable, chapterEntries,
    imagePages, list, parseChapterId, searchUrl, thumbnail,
} from './parser'

// ExtensionInfo replaces SourceInfo
export const InternetArchiveInfo: ExtensionInfo = {
    version: '1.0.0',
    name: 'Internet Archive',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }], // author moved to developers array
    description: 'Openly readable comics and manga from archive.org',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: BASE_URL,
    language: 'en',
    badges: [{ label: 'Multi', textColor: '#FFFFFF', backgroundColor: '#808080' }], // sourceTags -> badges
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ], // intents -> capabilities array
}

const SECTIONS = [
    { id: 'popular', title: 'Popular this week', sort: 'week desc' },
    { id: 'latest', title: 'Recently archived', sort: 'addeddate desc' },
]

// RequestManager via Application namespace (polyfilled at runtime)
function createRequestManager(options: { requestsPerSecond: number; requestTimeout: number }) {
    const registry = Application.SelectorRegistry
    return Application.Selector<typeof registry, 'scheduleRequest'>(registry, 'scheduleRequest')
}

export class InternetArchive implements SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding {
    constructor(private cheerio: CheerioAPI) {}

    // Use polyfill's MockRequestManager equivalent at runtime; in extension context Application.scheduleRequest works
    private async fetch(url: string): Promise<string> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
            headers: { 'User-Agent': await Application.getDefaultUserAgent() },
        })
        // scheduleRequest returns [Response, ArrayBuffer]
        const [resp, data] = response
        if (resp.status === 401 || resp.status === 403) throw new Error('The Internet Archive does not allow access to this file')
        if (resp.status !== 200) throw new Error(`Internet Archive returned HTTP ${resp.status}`)
        return Application.arrayBufferToUTF8String(data)
    }

    private cache = new Map<string, { at: number; item: Item }>()

    private async item(id: string): Promise<Item> {
        const hit = this.cache.get(id)
        if (hit && Date.now() - hit.at < 600000) return hit.item
        const item = JSON.parse(await this.fetch(`${BASE_URL}/metadata/${encodeURIComponent(id)}`)) as Item
        if (this.cache.size >= 20) this.cache.clear()
        this.cache.set(id, { at: Date.now(), item })
        return item
    }

    getMangaShareUrl(mangaId: string): string {
        return `${BASE_URL}/details/${encodeURIComponent(mangaId)}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const item = await this.item(mangaId)
        const meta = item.metadata
        if (!meta) throw new Error('This item is no longer on the Internet Archive')
        const html = (value: unknown) =>
            this.cheerio.load(list(value).join('<br>').replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '$&\n')).root().text().trim()
        const stars = (item.reviews ?? []).map(r => Number(r.stars)).filter(n => n > 0)
        const line = (label: string, value: unknown) => (list(value).length ? `${label}: ${list(value).join(', ')}` : '')
        const desc = [
            stars.length ? `Rating: ${(stars.reduce((a, b) => a + b, 0) / stars.length).toFixed(1)}/5 (stars.length)` : '',
            [...list(meta.date), ...list(meta.language)].join(' · '),
            html(meta.description),
            line('Publisher', meta.publisher),
            line('Contributor', meta.contributor),
            meta.notes ? `Notes: ${html(meta.notes)}` : '',
            line('License', meta.licenseurl),
        ].filter(Boolean).join('\n\n')
        const subjects = [...new Set(list(meta.subject).flatMap(s => s.split(';')).map(s => s.trim()).filter(Boolean))]
        const creator = list(meta.creator).join(', ')

        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: thumbnail(mangaId),
                synopsis: desc,
                primaryTitle: list(meta.title)[0] ?? mangaId,
                secondaryTitles: list(meta.title).slice(1),
                contentRating: ContentRating.MATURE,
                status: 'Unknown',
                artist: creator,
                author: creator,
                tagGroups: subjects.length ? [{
                    id: 'subjects',
                    title: 'Subjects',
                    tags: subjects.map((label, i) => ({ id: `subject.${i}`, title: label })),
                }] : [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga, returns Chapter[]
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const chapters = chapterEntries(await this.item(sourceManga.mangaId)).map((e, i) => ({
            chapterId: e.id,
            sourceManga,
            langCode: 'en',
            chapNum: i + 1,
            title: e.name,
            group: e.group,
            sortingIndex: i,
            publishDate: e.time ? new Date(e.time) : undefined,
        })).reverse()
        return chapters
    }

    // ChapterProviding: getChapterDetails takes Chapter, returns ChapterDetails
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const mangaId = chapter.sourceManga.mangaId
        const item = await this.item(mangaId)
        assertReadable(item)
        const { kind, path } = parseChapterId(chapter.chapterId)
        if (!item.server || !item.dir) throw new Error('This item is no longer on the Internet Archive')
        if (!chapterEntries(item).some(e => e.id === chapter.chapterId)) throw new Error('This file is not available')
        let pages: string[]

        if (kind === 'book') {
            const params = { id: mangaId, itemPath: item.dir, server: item.server, format: 'json', subPrefix: path }
            const query = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
            const reader = JSON.parse(await this.fetch(`https://${item.server}/BookReader/BookReaderJSIA.php?${query}`))
            pages = (reader.data.brOptions.data as { uri: string }[][]).flat().map(p => p.uri)
        } else if (kind === 'archive') {
            const url = `https://${item.server}/view_archive.php?archive=${encodeURIComponent(`${item.dir}/${path}`)}`
            const $ = this.cheerio.load(await this.fetch(url))
            pages = $('table.archext tr > td:first-child > a[href]').toArray()
                .map(a => $(a).text())
                .filter(name => /\.(jpe?g|png|gif|webp)$/i.test(name) && !name.includes('__MACOSX/'))
                .map(name => `${url}&file=${encodeURIComponent(name)}`)
        } else {
            pages = imagePages(item, path)
        }
        if (!pages.length) throw new Error('No readable pages found')
        return { id: chapter.chapterId, mangaId, type: 'images', pages }
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const page: number = metadata?.page ?? 1
        const text = (query.title ?? '').trim()

        // Stands in for the original's URL handling: paste an archive.org link into search
        const link = /^https?:\/\/(?:www\.)?archive\.org\/(?:details|download|stream)\/([^/?#\s]+)/i.exec(text)
        if (link) {
            const id = decodeURIComponent(link[1]!)
            const item = await this.item(id)
            if (item.metadata?.mediatype === 'collection') {
                assertReadable({ metadata: { collection: id } })
                return this.search({ collections: [id] }, page)
            }
            assertReadable(item)
            return {
                items: [{
                    mangaId: id,
                    title: list(item.metadata?.title)[0] ?? id,
                    imageUrl: thumbnail(id),
                }],
                metadata: undefined,
            }
        }

        const tags = query.metadata?.includedTags ?? []
        const collections = tags.filter((t: any) => t.id.startsWith('collection.')).map((t: any) => t.id.slice(11))
        const sort = tags.find((t: any) => t.id.startsWith('sort.'))?.id.split('.')
        const fields: Record<string, string> = {}
        for (const name of ['creator', 'subject', 'language']) {
            const value = list(query.metadata?.parameters?.[name] as any).join(' ')
            if (value) fields[name] = value
        }
        const subject = tags.find((t: any) => t.id.startsWith('subject.'))
        if (subject) fields.subject = subject.label
        return this.search({
            text,
            collections: subject && !collections.length ? ['all'] : collections,
            sort: sort ? `${sort[1]} ${sort[2]}` : undefined,
            fields,
        }, page)
    }

    async getSortingOptions(_query: SearchQuery<Metadata>): Promise<any[]> {
        return []
    }

    private async search(query: Query, page: number): Promise<PagedResults<SearchResultItem>> {
        const { response } = JSON.parse(await this.fetch(searchUrl(query, page)))
        const items: SearchResultItem[] = []
        for (const doc of response.docs as { identifier: string; title?: unknown }[]) {
            const title = list(doc.title)[0]
            if (title) items.push({ mangaId: doc.identifier, title, imageUrl: thumbnail(doc.identifier) })
        }
        const more = page * PAGE_SIZE < Math.min(response.numFound, MAX_RESULTS)
        return { items, metadata: more ? { page: page + 1 } : undefined }
    }

    async getSearchTags(): Promise<TagSection[]> {
        return [
            {
                id: 'collection',
                title: 'Collection (default: Comics)',
                tags: COLLECTIONS.map(([label, id]) => ({ id: `collection.${id}`, title: label })),
            },
            {
                id: 'sort',
                title: 'Sort (pick one)',
                tags: SORTS.flatMap(([label, id]) => ['desc', 'asc'].map(dir =>
                    ({ id: `sort.${id}.${dir}`, title: `${label} ${dir === 'desc' ? '↓' : '↑'}` }))),
            },
        ]
    }

    async getAdvancedSearchForm(_query: SearchQuery<Metadata>): Promise<any> {
        return undefined
    }

    // DiscoverSectionProviding (replaces HomePageSectionsProviding)
    async getDiscoverSections(): Promise<any[]> {
        return SECTIONS.map(s => ({ id: s.id, title: s.title, type: 'singleRowNormal' }))
    }

    async getDiscoverSectionItems(section: any, metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        const s = SECTIONS.find(x => x.id === section.id)
        if (!s) throw new Error(`Unknown section: ${section.id}`)
        const results = await this.search({ sort: s.sort }, metadata?.page ?? 1)
        return { items: results.items, metadata: results.metadata }
    }
}