// Temporary diagnostic source for Paperback 0.8.x (SDK @paperback/types 0.8.7).
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults,
    SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, PagedResults as PR,
    SearchField, SourceStateManager, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { TEST_DATA_PNG } from './probeData'

export const RuntimeProbeInfo: SourceInfo = {
    version: '1.0.0',
    name: 'Runtime Probe (test)',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Temporary diagnostic: checks whether Paperback can display unpacked bytes without a server. Not a real comic source.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia',
    sourceTags: [{ text: 'Diagnostics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

const PNG_URL = 'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/main/xoxo-port/src/XoxoComics/icon.png'
const item = () => App.createPartialSourceManga({ mangaId: 'probe', title: 'Runtime Capability Probe', image: '' })

export class RuntimeProbe implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({ requestsPerSecond: 3, requestTimeout: 30000 })

    getMangaShareUrl(mangaId: string): string { return this.websiteUrl() }
    private websiteUrl(): string { return 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia' }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: ['Runtime Capability Probe'], image: '', author: 'Cheese10', artist: 'Cheese10',
                status: 'Ongoing', desc: 'Open a chapter below and paste the results back to your chat.', tags: [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        return [
            App.createChapter({ id: 'diag', name: '1. TAP THIS FIRST (returns test results as an error message)', chapNum: 1, sortingIndex: 2 }),
            App.createChapter({ id: 'render-test', name: '2. Tap second: renders a red square if data: URLs work', chapNum: 2, sortingIndex: 1 }),
        ]
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        if (chapterId === 'render-test') {
            return App.createChapterDetails({ id: chapterId, mangaId, pages: [TEST_DATA_PNG] })
        }

        const lines: string[] = []
        const wasmType = (typeof (globalThis as any).WebAssembly)
        lines.push(`WebAssembly=${wasmType}`)
        lines.push(`createByteArrayFn=${typeof (App as any).createByteArray}`)
        lines.push(`createRawDataFn=${typeof (App as any).createRawData}`)

        for (const param of [undefined, 'raw', 'rawData', 'base64']) {
            try {
                const req = App.createRequest({ url: PNG_URL, method: 'GET', ...(param ? { param } : {}) })
                const resp = await this.requestManager.schedule(req, 1)
                const raw: any = (resp as any).rawData
                let byteArrInfo = 'n/a'
                if (raw) {
                    try {
                        const ba: any = (App as any).createByteArray(raw)
                        byteArrInfo = `byteArrayLen=${ba?.length}`
                    } catch (e: any) { byteArrInfo = `byteArrayErr=${String(e?.message ?? e)}` }
                }
                const strHead = (resp.data ?? '').slice(0, 12).replace(/[^\x20-\x7e]/g, '?')
                lines.push(`param=${param ?? 'none'} status=${resp.status} rawData=${raw ? `len=${raw.length} str=${(raw.toString?.() ?? '').length}` : 'none'} ${byteArrInfo} dataType=${typeof resp.data} dataLen=${resp.data?.length ?? -1} head=${strHead}`)
            } catch (e: any) {
                lines.push(`param=${param ?? 'none'} ERR=${String(e?.message ?? e)}`)
            }
        }

        throw new Error('PROBE_RESULTS\n' + lines.join('\n'))
    }

    async getHomePageSections(cb: (section: HomeSection) => void): Promise<void> {
        const s = App.createHomeSection({ id: 'diag', title: 'Diagnostics', containsMoreItems: false, type: HomeSectionType.singleRowNormal, items: [item()] })
        cb(s)
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        return App.createPagedResults({ results: [item()], metadata: undefined })
    }

    async getSearchTags(): Promise<TagSection[]> { return [] }
    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Title', placeholder: 'Probe' })]
    }
    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        return App.createPagedResults({ results: [item()], metadata: undefined })
    }
}
