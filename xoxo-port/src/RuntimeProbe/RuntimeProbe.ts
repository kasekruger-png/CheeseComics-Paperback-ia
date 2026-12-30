// CBZ proof-of-concept & HTTPS control source (Paperback 0.9+, SDK @paperback/types 1.0.0-alpha.95).
import {
    Chapter, ChapterDetails, ChapterProviding, ContentRating,
    DiscoverSectionProviding, DiscoverSectionItem, MangaProviding, Metadata,
    PagedResults, SearchQuery, SearchResultItem, SearchResultsProviding,
    ExtensionInfo, SourceIntents, SourceBadge, SourceDeveloper, Tag, TagSection,
} from '@paperback/types'
import type { CheerioAPI } from 'cheerio'
import { buildStoredZip, base64ToBytes, detectArchiveFormat, extractComicPages, listZipEntries } from './shared/archive'
import { responseToBytes, sanitizeUrlForLog, validateHttpDownload } from './shared/download-handler'
import { BLUE_PNG_B64, GREEN_PNG_B64, RED_PNG_B64 } from './testPages'

export const HTTPS_CONTROL_PAGES: readonly string[] = [
    'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/main/probe-port/assets/red.png',
    'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/main/probe-port/assets/green.png',
    'https://raw.githubusercontent.com/kasekruger-png/CheeseComics-Paperback-ia/main/probe-port/assets/blue.png',
]

// ExtensionInfo replaces SourceInfo
export const RuntimeProbeInfo: ExtensionInfo = {
    version: '1.2.0',
    name: 'CBZ Proof of Concept',
    icon: 'icon.png',
    developers: [{ name: 'Cheese10' }],
    description: 'Phase 3 PoC: HTTPS control test (red/green/blue) + pure-JS CBZ unpacker & validator for Paperback 0.9+. Search a direct authorized .cbz URL to test remote CBZ extraction.',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia',
    language: 'en',
    badges: [{ label: 'Diagnostics', textColor: '#FFFFFF', backgroundColor: '#808080' }],
    capabilities: [
        SourceIntents.CHAPTER_PROVIDING,
        SourceIntents.DISCOVER_SECTION_PROVIDING,
        SourceIntents.SEARCH_RESULT_PROVIDING,
    ],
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

export class RuntimeProbe implements SearchResultsProviding, MangaProviding, ChapterProviding, DiscoverSectionProviding {
    constructor(private cheerio: CheerioAPI) {}

    private async fetch(url: string): Promise<string> {
        const response = await Application.scheduleRequest({
            url,
            method: 'GET',
        })
        const [resp, data] = response
        if (resp.status !== 200) throw new Error(`HTTP ${resp.status} for ${url}`)
        return Application.arrayBufferToUTF8String(data)
    }

    getMangaShareUrl(mangaId: string): string {
        return mangaId.startsWith('http') ? mangaId : 'https://github.com/kasekruger-png/CheeseComics-Paperback-ia'
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const remote = mangaId.startsWith('http')
        return {
            mangaId,
            mangaInfo: {
                thumbnailUrl: '',
                synopsis: 'Test A: HTTPS Control (red, green, blue). Test B: Built-in CBZ extraction & Paperback 0.9+ delivery check. Test D: Runtime diagnostics.',
                primaryTitle: remote ? sanitizeUrlForLog(mangaId).split('/').pop() || 'Remote CBZ' : 'Built-in 3-Page Test CBZ',
                secondaryTitles: [],
                contentRating: ContentRating.EVERYONE,
                status: 'Ongoing',
                artist: 'Cheese10',
                author: 'Cheese10',
                tagGroups: [],
            },
        }
    }

    // ChapterProviding: getChapters takes SourceManga
    async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
        const list: Chapter[] = [
            {
                chapterId: 'A-https-control',
                sourceManga,
                langCode: 'en',
                chapNum: 1,
                title: 'A. HTTPS Control Test (1: Red, 2: Green, 3: Blue)',
                sortingIndex: 3,
            },
            {
                chapterId: 'B-cbz-extract',
                sourceManga,
                langCode: 'en',
                chapNum: 2,
                title: 'B. Built-in 3-Page CBZ Extraction Check',
                sortingIndex: 2,
            },
            {
                chapterId: 'D-diag',
                sourceManga,
                langCode: 'en',
                chapNum: 4,
                title: 'D. Runtime & Binary Download Diagnostics',
                sortingIndex: 0,
            },
        ]
        if (sourceManga.mangaId.startsWith('http')) {
            list.push({
                chapterId: 'C-remote:' + sourceManga.mangaId,
                sourceManga,
                langCode: 'en',
                chapNum: 3,
                title: 'C. Download & Validate Remote CBZ URL',
                sortingIndex: 1,
            })
        }
        return list
    }

    // ChapterProviding: getChapterDetails takes Chapter
    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const mangaId = chapter.sourceManga.mangaId
        if (chapter.chapterId === 'A-https-control') {
            return { id: chapter.chapterId, mangaId, type: 'images', pages: [...HTTPS_CONTROL_PAGES] }
        }

        if (chapter.chapterId === 'B-cbz-extract') {
            const pages = extractComicPages(makeTestCbz())
            const summary = pages.map(p => `${p.name} (${p.mimeType}, ${p.bytes.length}B)`).join(', ')
            throw new Error(
                `CBZ_EXTRACTED_OK: ${pages.length} pages validated [${summary}]. ` +
                'Paperback 0.9 limitation: ChapterDetails.pages only accepts http(s):// URLs (data: URLs fail with Kingfisher invalidURLResponse, ' +
                '@paperback/types 1.0.0-alpha has no local image/cache API, and App.createRawData returns null on iOS). ' +
                'An external HTTPS image-serving endpoint is required to display extracted CBZ pages in the built-in reader.',
            )
        }

        if (chapter.chapterId.startsWith('C-remote:')) {
            const url = chapter.chapterId.slice('C-remote:'.length)
            const response = await Application.scheduleRequest({ url, method: 'GET' })
            const [resp, data] = response
            const { bytes, info } = validateHttpDownload({ status: resp.status, headers: resp.headers, rawData: data }, url)
            const pages = extractComicPages(bytes)
            const summary = pages.slice(0, 5).map(p => `${p.name} (${p.mimeType}, ${p.bytes.length}B)`).join(', ')
            throw new Error(
                `REMOTE_CBZ_EXTRACTED_OK (${info}): ${pages.length} pages validated [${summary}${pages.length > 5 ? ', ...' : ''}]. ` +
                'Paperback 0.9 requires HTTPS page URLs; local binary page injection is unsupported in SDK 1.0.0-alpha.',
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
                const response = await Application.scheduleRequest({ url, method: 'GET' })
                const [resp, data] = response
                const conv = responseToBytes({ status: resp.status, headers: resp.headers, rawData: data })
                const b0 = conv.bytes ? conv.bytes[0] : -1
                lines.push(`fetch ${sanitizeUrlForLog(url).split('/').pop()} status=${resp.status} ${conv.info} firstByte=${b0}`)
            } catch (e: any) {
                lines.push(`fetchERR ${sanitizeUrlForLog(url).split('/').pop()}: ${String(e?.message ?? e)}`)
            }
        }
        throw new Error('PROBE_RESULTS\n' + lines.join('\n'))
    }

    // DiscoverSectionProviding
    async getDiscoverSections(): Promise<any[]> {
        return [{ id: 'poc', title: 'CBZ Proof of Concept', type: 'singleRowNormal' }]
    }

    async getDiscoverSectionItems(section: any, _metadata?: Metadata): Promise<PagedResults<DiscoverSectionItem>> {
        if (section.id !== 'poc') throw new Error(`Unknown section: ${section.id}`)
        return {
            items: [{ mangaId: 'builtin', title: 'Built-in 3-Page Test CBZ', imageUrl: '' }],
            metadata: undefined,
        }
    }

    // SearchResultsProviding
    async getSearchResults(query: SearchQuery<Metadata>, _metadata: Metadata | undefined, _sortingOption: any): Promise<PagedResults<SearchResultItem>> {
        const q = (query.title ?? '').trim()
        const mangaId = q.startsWith('http') ? q : 'builtin'
        const title = q.startsWith('http') ? sanitizeUrlForLog(q).split('/').pop() || 'Remote CBZ' : 'Built-in 3-Page Test CBZ'
        return {
            items: [{ mangaId, title, imageUrl: '' }],
            metadata: undefined,
        }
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