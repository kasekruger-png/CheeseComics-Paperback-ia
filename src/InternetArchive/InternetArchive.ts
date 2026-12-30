// Ported from keiyoushi/extensions-source (Apache-2.0); see NOTICE.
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
import { fetchText } from '../shared/http'
import { FilterSearchForm, readInput, readSelections } from '../shared/searchForm'
import {
    BASE_URL,
    COLLECTIONS,
    MAX_RESULTS,
    PAGE_SIZE,
    SORTS,
    assertReadable,
    chapterEntries,
    imagePages,
    list,
    parseChapterId,
    searchUrl,
    thumbnail,
    type Item,
    type Query,
} from './parser'

const SECTIONS: { id: string; title: string; sort: string }[] = [
    { id: 'popular', title: 'Popular this week', sort: 'week desc' },
    { id: 'latest', title: 'Recently archived', sort: 'addeddate desc' },
]

function getPage(metadata?: Metadata): number {
    const page = (metadata as { page?: number } | undefined)?.page
    return typeof page === 'number' && page >= 1 ? page : 1
}

export class InternetArchive
    implements Extension, SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding
{
    private readonly rateLimiter = new BasicRateLimiter('internet-archive-limiter', {
        numberOfRequests: 3,
        bufferInterval: 1,
        ignoreImages: true,
    })

    private readonly cache = new Map<string, { at: number; item: Item }>()

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor()
    }

    private async fetch(url: string): Promise<string> {
        return fetchText({ sourceName: 'Internet Archive', url })
    }

    private async item(id: string): Promise<Item> {
        const hit = this.cache.get(id)
        if (hit && Date.now() - hit.at < 600000) return hit.item
        const item = JSON.parse(await this.fetch(`${BASE_URL}/metadata/${encodeURIComponent(id)}`)) as Item
        if (this.cache.size >= 20) this.cache.clear()
        this.cache.set(id, { at: Date.now(), item })
        return item
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const item = await this.item(mangaId)
        const meta = item.metadata
        if (!meta) throw new Error('This item is no longer on the Internet Archive')

        const html = (value: unknown) =>
            cheerio.load(list(value).join('<br>').replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '$&\n')).root().text().trim()
        const stars = (item.reviews ?? []).map((r) => Number(r.stars)).filter((n) => n > 0)
        const line = (label: string, value: unknown) =>
            list(value).length ? `${label}: ${list(value).join(', ')}` : ''
        const desc = [
            stars.length ? `Rating: ${(stars.reduce((a, b) => a + b, 0) / stars.length).toFixed(1)}/5 (${stars.length})` : '',
            [...list(meta.date), ...list(meta.language)].join(' · '),
            html(meta.description),
            line('Publisher', meta.publisher),
            line('Contributor', meta.contributor),
            meta.notes ? `Notes: ${html(meta.notes)}` : '',
            line('License', meta.licenseurl),
        ]
            .filter(Boolean)
            .join('\n\n')
        const subjects = [...new Set(list(meta.subject).flatMap((s) => s.split(';')).map((s) => s.trim()).filter(Boolean))]
        const creator = list(meta.creator).join(', ')

        return {
            mangaId,
            mangaInfo: {
                primaryTitle: list(meta.title)[0] ?? mangaId,
                secondaryTitles: [],
                thumbnailUrl: thumbnail(mangaId),
                contentRating: ContentRating.MATURE,
                author: creator || undefined,
                artist: creator || undefined,
                synopsis: desc,
                status: 'Unknown',
                shareUrl: `${BASE_URL}/details/${encodeURIComponent(mangaId)}`,
                tagGroups: subjects.length
                    ? [
                          {
                              id: 'subjects',
                              title: 'Subjects',
                              tags: subjects.map((label, i) => ({ id: `subject.${i}`, title: label })),
                          },
                      ]
                    : [],
            },
        }
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        return chapterEntries(await this.item(sourceManga.mangaId))
            .map((e, i) => ({
                chapterId: e.id,
                sourceManga,
                langCode: 'en',
                title: e.name,
                version: e.group,
                chapNum: i + 1,
                sortingIndex: i,
                publishDate: e.time ? new Date(e.time) : undefined,
            }))
            .reverse()
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const mangaId = chapter.sourceManga.mangaId
        const chapterId = chapter.chapterId
        const item = await this.item(mangaId)
        assertReadable(item)
        const { kind, path } = parseChapterId(chapterId)
        if (!item.server || !item.dir) throw new Error('This item is no longer on the Internet Archive')
        if (!chapterEntries(item).some((e) => e.id === chapterId)) throw new Error('This file is not available')

        let pages: string[]
        if (kind === 'book') {
            const params = { id: mangaId, itemPath: item.dir, server: item.server, format: 'json', subPrefix: path }
            const query = Object.entries(params)
                .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
                .join('&')
            const reader = JSON.parse(await this.fetch(`https://${item.server}/BookReader/BookReaderJSIA.php?${query}`))
            pages = (reader.data.brOptions.data as { uri: string }[][]).flat().map((p) => p.uri)
        } else if (kind === 'archive') {
            const url = `https://${item.server}/view_archive.php?archive=${encodeURIComponent(`${item.dir}/${path}`)}`
            const $ = cheerio.load(await this.fetch(url))
            pages = $('table.archext tr > td:first-child > a[href]')
                .toArray()
                .map((a) => $(a).text())
                .filter((name) => /\.(jpe?g|png|gif|webp)$/i.test(name) && !name.includes('__MACOSX/'))
                .map((name) => `${url}&file=${encodeURIComponent(name)}`)
        } else {
            pages = imagePages(item, path)
        }
        if (!pages.length) throw new Error('No readable pages found')
        return { id: chapterId, mangaId, type: 'images', pages }
    }

    private async search(query: Query, page: number): Promise<PagedResults<SearchResultItem>> {
        const { response } = JSON.parse(await this.fetch(searchUrl(query, page)))
        const items: SearchResultItem[] = []
        for (const doc of response.docs as { identifier: string; title?: unknown }[]) {
            const title = list(doc.title)[0]
            if (title) {
                items.push({ mangaId: doc.identifier, title, imageUrl: thumbnail(doc.identifier) })
            }
        }
        const more = page * PAGE_SIZE < Math.min(response.numFound, MAX_RESULTS)
        return { items, metadata: more ? { page: page + 1 } : undefined }
    }

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<FilterSearchForm> {
        return new FilterSearchForm(
            [
                {
                    kind: 'select',
                    id: 'collection',
                    title: 'Collection (default: Comics)',
                    options: COLLECTIONS.map(([label, id]) => ({ id, title: label })),
                },
                {
                    kind: 'select',
                    id: 'sort',
                    title: 'Sort',
                    maxItemCount: 1,
                    options: SORTS.flatMap(([label, id]) =>
                        ['desc', 'asc'].map((dir) => ({
                            id: `${id} ${dir}`,
                            title: `${label} ${dir === 'desc' ? '↓' : '↑'}`,
                        })),
                    ),
                },
                { kind: 'input', id: 'creator', title: 'Creator' },
                { kind: 'input', id: 'subject', title: 'Subject' },
                { kind: 'input', id: 'language', title: 'Language' },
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
                items: [
                    {
                        mangaId: id,
                        title: list(item.metadata?.title)[0] ?? id,
                        imageUrl: thumbnail(id),
                    },
                ],
            }
        }

        const collections = readSelections(query, 'collection')
        const sort = readSelections(query, 'sort')[0]
        const fields: Record<string, string> = {}
        for (const name of ['creator', 'subject', 'language']) {
            const value = readInput(query, name)
            if (value) fields[name] = value
        }
        return this.search({ text, collections, sort, fields }, page)
    }

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return SECTIONS.map(({ id, title }) => ({
            id,
            title,
            type: DiscoverSectionType.simpleCarousel,
        }))
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        const found = SECTIONS.find((s) => s.id === section.id)
        if (!found) throw new Error(`Unknown section: ${section.id}`)
        const res = await this.search({ sort: found.sort }, getPage(metadata))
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
}
