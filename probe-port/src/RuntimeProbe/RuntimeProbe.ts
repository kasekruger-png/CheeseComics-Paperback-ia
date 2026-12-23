// Minimal CBZ proof-of-concept source (Paperback 0.8.11 app, SDK @paperback/types 0.8.7).
import {
    BadgeColor, Chapter, ChapterDetails, ChapterProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults,
    Request, SearchField, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { buildStoredZip, bytesToBase64, base64ToBytes, detectArchiveFormat, extractComicPages, listZipEntries } from './shared/archive'
import { responseToBytes } from './shared/download-handler'
import { BLUE_PNG_B64, GREEN_PNG_B64, RED_PNG_B64 } from './testPages'

export const RuntimeProbeInfo: SourceInfo = {
    version: '1.1.0',
    name: 'CBZ Proof of Concept',
    icon: 'icon.png',
    author: 'Cheese10',
    description: 'Temporary Phase 3 proof of concept: unpacks a test CBZ inside Paperback and returns pages. Search a direct authorized .cbz URL to test a remote file.',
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

    readonly requestManager = App.createRequestManager({ requestsPerSecond: 2, requestTimeout: 120000 })

    getMangaShareUrl(mangaId: string): string { return mangaId.startsWith('http') ? mangaId : 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia' }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const remote = mangaId.startsWith('http')
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [remote ? mangaId.split('/').pop() || 'Remote CBZ' : 'Built-in 3-Page Test CBZ'],
                image: '', author: 'Cheese10', artist: 'Cheese10', status: 'Ongoing',
                desc: 'Chapter A shows runtime download diagnostics. Chapter B unpacks a 3-page CBZ (expect red, green, blue pages).',
                tags: [],
            }),
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const list: Chapter[] = [
            App.createChapter({ id: 'A-diag', name: 'A. TAP FIRST: binary download + CBZ engine diagnostics', chapNum: 1, sortingIndex: 2 }),
            App.createChapter({ id: 'B-pages', name: 'B. Read 3-page CBZ (page 1 red, page 2 green, page 3 blue)', chapNum: 2, sortingIndex: 1 }),
        ]
        if (mangaId.startsWith('http')) {
            list.push(App.createChapter({ id: 'C-remote:' + mangaId, name: 'C. Download & read remote CBZ URL', chapNum: 3, sortingIndex: 0 }))
        }
        return list
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        if (chapterId === 'B-pages') {
            const pages = extractComicPages(makeTestCbz()).map(p => `data:${p.mimeType};base64,${bytesToBase64(p.bytes)}`)
            return App.createChapterDetails({ id: chapterId, mangaId, pages })
        }

        if (chapterId.startsWith('C-remote:')) {
            const url = chapterId.slice('C-remote:'.length)
            const resp = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
            if (resp.status !== 200) throw new Error(`Remote CBZ download failed: HTTP ${resp.status}`)
            const conv = responseToBytes(resp)
            if (!conv.bytes) throw new Error('PROBE_REMOTE_FAIL: ' + conv.info)
            const pages = extractComicPages(conv.bytes).map(p => `data:${p.mimeType};base64,${bytesToBase64(p.bytes)}`)
            return App.createChapterDetails({ id: chapterId, mangaId, pages })
        }

        // A-diag: report environment + binary download behavior + internal CBZ unpack verification.
        const lines: string[] = []
        lines.push(`WebAssembly=${typeof (globalThis as any).WebAssembly}`)
        lines.push(`createByteArray=${typeof (App as any).createByteArray}`)
        lines.push(`btoa=${typeof (globalThis as any).btoa}`)
        const selfCbz = makeTestCbz()
        try {
            const extracted = extractComicPages(selfCbz)
            lines.push(`selfCbzOK format=${detectArchiveFormat(selfCbz)} entries=${listZipEntries(selfCbz).length} pages=${extracted.length} order=${extracted.map(p => p.name).join(',')}`)
        } catch (e: any) {
            lines.push(`selfCbzERR=${String(e?.message ?? e)}`)
        }

        const targets = [
            'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/main/xoxo-port/src/XoxoComics/icon.png',
        ]
        for (const url of targets) {
            try {
                const resp = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
                const conv = responseToBytes(resp)
                const b0 = conv.bytes ? conv.bytes[0] : -1
                lines.push(`fetch ${url.split('/').pop()} status=${resp.status} ${conv.info} firstByte=${b0} fmt=${conv.bytes ? detectArchiveFormat(conv.bytes) : 'n/a'}`)
            } catch (e: any) {
                lines.push(`fetchERR ${url.split('/').pop()}: ${String(e?.message ?? e)}`)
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
        const title = q.startsWith('http') ? q.split('/').pop() || 'Remote CBZ' : 'Built-in 3-Page Test CBZ'
        return App.createPagedResults({
            results: [App.createPartialSourceManga({ mangaId, title, image: '' })],
            metadata: undefined,
        })
    }
}
