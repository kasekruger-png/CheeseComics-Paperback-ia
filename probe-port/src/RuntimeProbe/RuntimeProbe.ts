// CBZ proof-of-concept & HTTPS control source (Paperback 0.8.11 app, SDK @paperback/types 0.8.7).
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults,
    SearchField, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { buildStoredZip, base64ToBytes, detectArchiveFormat, extractComicPages, listZipEntries } from './shared/archive'
import { responseToBytes, sanitizeUrlForLog, validateHttpDownload } from './shared/download-handler'
import { BLUE_PNG_B64, GREEN_PNG_B64, RED_PNG_B64 } from './testPages'

export const HTTPS_CONTROL_PAGES: readonly string[] = [
    'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/fix/cbz-image-delivery/probe-port/assets/red.png',
    'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/fix/cbz-image-delivery/probe-port/assets/green.png',
    'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/fix/cbz-image-delivery/probe-port/assets/blue.png',
]

export const RuntimeProbeInfo: SourceInfo = {
    version: '1.2.0',
    name: 'CBZ Proof of Concept',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Phase 3 PoC: HTTPS control test (red/green/blue) + pure-JS CBZ unpacker & validator for Paperback 0.8.11. Search a direct authorized .cbz URL to test remote CBZ extraction.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia',
    sourceTags: [{ text: 'Diagnostics', type: BadgeColor.GREY }],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
}

function makeTestCbz(): Uint8Array {
    return buildStoredZip([
        { name: 'ComicInfo.xml', data: base64ToBytes('PHg+PGNvbGljZXI8L3g+') }, // must be ignored
        { name: '__MACOSX/._3.png', data: base64ToBytes(RED_PNG_B64) },          // must be ignored
        { name: 'pages/10.png', data: base64ToBytes(BLUE_PNG_B64) },              // 3rd page
        { name: 'pages/1.png', data: base64ToBytes(RED_PNG_B64) },                // 1st page
        { name: 'pages/2.png', data: base64ToBytes(GREEN_PNG_B64) },              // 2nd page
    ])
}

export class RuntimeProbe implements SearchResultsProviding, MangaProviding, ChapterProviding, HomePageSectionsProviding {
    constructor(private cheerio: CheerioAPI) {}

    readonly requestManager = App.createRequestManager({
        requestsPerSecond: 2,
        requestTimeout: 120000,
        interceptor: {
            interceptRequest: async request => request,
            interceptResponse: async response => response,
        },
    })

    getMangaShareUrl(mangaId: string): string {
        return mangaId.startsWith('http') ? mangaId : 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia'
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const remote = mangaId.startsWith('http')
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [remote ? sanitizeUrlForLog(mangaId).split('/').pop() || 'Remote CBZ' : 'Built-in 3-Page Test CBZ'],
                image: '', author: 'Cheese10', artist: 'Cheese10', status: 'Ongoing',
                desc: 'Test A: HTTPS Control (red, green, blue). Test B: Built-in CBZ extraction & Paperback 0.8.11 delivery check. Test D: Runtime diagnostics.',
                tags: [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const list: Chapter[] = [
            App.createChapter({ id: 'A-https-control', name: 'A. HTTPS Control Test (1: Red, 2: Green, 3: Blue)', chapNum: 1, sortingIndex: 3 }),
            App.createChapter({ id: 'B-cbz-extract', name: 'B. Built-in 3-Page CBZ Extraction Check', chapNum: 2, sortingIndex: 2 }),
            App.createChapter({ id: 'D-diag', name: 'D. Runtime & Binary Download Diagnostics', chapNum: 4, sortingIndex: 0 }),
        ]
        if (mangaId.startsWith('http')) {
            list.push(App.createChapter({ id: 'C-remote:' + mangaId, name: 'C. Download & Validate Remote CBZ URL', chapNum: 3, sortingIndex: 1 }))
        }
        return list
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        if (chapterId === 'A-https-control') {
            return App.createChapterDetails({
                id: chapterId,
                mangaId,
                pages: [...HTTPS_CONTROL_PAGES],
            })
        }

        if (chapterId === 'B-cbz-extract') {
            const pages = extractComicPages(makeTestCbz())
            const summary = pages.map(p => `${p.name} (${p.mimeType}, ${p.bytes.length}B)`).join(', ')
            throw new Error(
                `CBZ_EXTRACTED_OK: ${pages.length} pages validated [${summary}]. ` +
                'Paperback 0.8.11 limitation: ChapterDetails.pages only accepts http(s):// URLs (data: URLs fail with Kingfisher invalidURLResponse, ' +
                '@paperback/types 0.8.7 has no local image/cache API, and App.createRawData returns null on 0.8 iOS). ' +
                'An external HTTPS image-serving endpoint is required to display extracted CBZ pages in the built-in reader.',
            )
        }

        if (chapterId.startsWith('C-remote:')) {
            const url = chapterId.slice('C-remote:'.length)
            const resp = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
            const { bytes, info } = validateHttpDownload(resp, url)
            const pages = extractComicPages(bytes)
            const summary = pages.slice(0, 5).map(p => `${p.name} (${p.mimeType}, ${p.bytes.length}B)`).join(', ')
            throw new Error(
                `REMOTE_CBZ_EXTRACTED_OK (${info}): ${pages.length} pages validated [${summary}${pages.length > 5 ? ', ...' : ''}]. ` +
                'Paperback 0.8.11 requires HTTPS page URLs; local binary page injection is unsupported in SDK 0.8.7.',
            )
        }

        // D-diag: report environment + binary download behavior + internal CBZ unpack verification.
        const lines: string[] = []
        lines.push(`WebAssembly=${typeof (globalThis as any).WebAssembly}`)
        lines.push(`createByteArray=${typeof (App as any).createByteArray}`)
        lines.push(`createRawData=${typeof (App as any).createRawData}`)
        lines.push(`btoa=${typeof (globalThis as any).btoa}`)
        const selfCbz = makeTestCbz()
        try {
            const extracted = extractComicPages(selfCbz)
            lines.push(`selfCbzOK format=${detectArchiveFormat(selfCbz)} entries=${listZipEntries(selfCbz).length} pages=${extracted.length} order=${extracted.map(p => p.name).join(',')}`)
        } catch (e: any) {
            lines.push(`selfCbzERR=${String(e?.message ?? e)}`)
        }

        const targets = [HTTPS_CONTROL_PAGES[0]]
        for (const url of targets) {
            try {
                const resp = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
                const conv = responseToBytes(resp)
                const b0 = conv.bytes ? conv.bytes[0] : -1
                lines.push(`fetch ${sanitizeUrlForLog(url).split('/').pop()} status=${resp.status} ${conv.info} firstByte=${b0}`)
            } catch (e: any) {
                lines.push(`fetchERR ${sanitizeUrlForLog(url).split('/').pop()}: ${String(e?.message ?? e)}`)
            }
        }
        throw new Error('PROBE_RESULTS\n' + lines.join('\n'))
    }

    async getHomePageSections(cb: (section: HomeSection) => void): Promise<void> {
        const s = App.createHomeSection({
            id: 'poc', title: 'CBZ Proof of Concept', containsMoreItems: false, type: HomeSectionType.singleRowNormal,
            items: [App.createPartialSourceManga({ mangaId: 'builtin', title: 'Built-in 3-Page Test CBZ', image: '' })],
        })
        cb(s)
    }

    async getViewMoreItems(sectionId: string, metadata: { page?: number } | undefined): Promise<PagedResults> {
        return App.createPagedResults({ results: [App.createPartialSourceManga({ mangaId: 'builtin', title: 'Built-in 3-Page Test CBZ', image: '' })], metadata: undefined })
    }

    async getSearchTags(): Promise<TagSection[]> { return [] }
    async getSearchFields(): Promise<SearchField[]> {
        return [App.createSearchField({ id: 'title', name: 'Direct CBZ URL (optional)', placeholder: 'Paste https://…/file.cbz to test remote CBZ' })]
    }
    async getSearchResults(request: SearchRequest, metadata: { page?: number } | undefined): Promise<PagedResults> {
        const q = (request.title ?? '').trim()
        const mangaId = q.startsWith('http') ? q : 'builtin'
        const title = q.startsWith('http') ? sanitizeUrlForLog(q).split('/').pop() || 'Remote CBZ' : 'Built-in 3-Page Test CBZ'
        return App.createPagedResults({
            results: [App.createPartialSourceManga({ mangaId, title, image: '' })],
            metadata: undefined,
        })
    }
}

