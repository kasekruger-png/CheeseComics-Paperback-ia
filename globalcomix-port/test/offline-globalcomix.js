// Offline tests for GlobalComix. Fixtures mirror the JSON shapes of the Keiyoushi
// reference extension's DTOs (src/all/globalcomix/dto). No network access.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { GlobalComix } = require('../tmp/GlobalComix/GlobalComix')
const parser = require('../tmp/GlobalComix/parser')

const COMIC_1 = {
    id: 12345,
    name: 'Space Adventures',
    description: 'A test comic.',
    status_name: 'Ongoing',
    category_name: 'Action',
    image_url: 'https://cdn.globalcomix.com/covers/12345.jpg',
    artist: { name: 'jane-doe', roman_name: 'Jane Doe' },
}
const COMIC_2 = {
    id: 67890,
    name: 'Mystery Tales',
    description: null,
    status_name: 'Finished',
    category_name: 'Horror',
    image_url: 'https://cdn.globalcomix.com/covers/67890.jpg',
    artist: { name: 'john-roe', roman_name: null },
}

const RELEASE_1 = { id: 11, title: 'The Beginning', chapter: '1', key: 'aaa-111', premium_only: 0, published_time: '2026-01-02 03:04:05' }
const RELEASE_2 = { id: 12, title: 'The Twist', chapter: '2', key: 'bbb-222', premium_only: 0, published_time: '2026-02-03 04:05:06' }
const RELEASE_DUP = { id: 12, title: 'The Twist', chapter: '2', key: 'bbb-222', premium_only: 0, published_time: '2026-02-03 04:05:06' }
const RELEASE_LOCKED = { id: 13, title: 'Gold Only', chapter: '3', key: 'ccc-333', premium_only: 1, published_time: 'not-a-date' }

const PAGES = {
    payload: {
        results: {
            title: 'The Twist', chapter: '2', key: 'bbb-222',
            page_objects: [
                { is_page_paid: false, desktop_image_url: 'https://cdn.globalcomix.com/pages/1.jpg', mobile_image_url: 'https://cdn.globalcomix.com/pages/1s.jpg' },
                { is_page_paid: false, desktop_image_url: 'https://cdn.globalcomix.com/pages/2.jpg', mobile_image_url: 'https://cdn.globalcomix.com/pages/2s.jpg' },
                { is_page_paid: false, desktop_image_url: 'https://cdn.globalcomix.com/pages/2.jpg', mobile_image_url: 'https://cdn.globalcomix.com/pages/2s.jpg' },
                { is_page_paid: false, desktop_image_url: 'data:image/gif;base64,AAAA', mobile_image_url: 'data:image/gif;base64,AAAA' },
            ],
        },
    },
}

const PAGINATION_P1 = { page: 1, per_page: 2, total_pages: 2, total_results: 3 }
const PAGINATION_P2 = { page: 2, per_page: 2, total_pages: 2, total_results: 3 }

function fixtureFor(url) {
    const u = new URL(url)
    assert.equal(u.host, 'api.globalcomix.com')
    if (u.pathname === '/v1/comics') {
        const page = u.searchParams.get('p')
        const sort = u.searchParams.get('sort')
        const q = u.searchParams.get('q')
        assert.deepEqual(u.searchParams.getAll('lang_id[]'), ['en'])
        assert.ok(!sort || ['recent', 'relevance'].includes(sort))
        if (q === 'space') return { status: 200, data: JSON.stringify({ payload: { results: [COMIC_1], pagination: PAGINATION_P2 } }) }
        return page === '2'
            ? { status: 200, data: JSON.stringify({ payload: { results: [COMIC_2], pagination: PAGINATION_P2 } }) }
            : { status: 200, data: JSON.stringify({ payload: { results: [COMIC_1, COMIC_2], pagination: PAGINATION_P1 } }) }
    }
    if (u.pathname === '/v1/comics/12345') return { status: 200, data: JSON.stringify({ payload: { results: COMIC_1 } }) }
    if (u.pathname === '/v1/comics/12345/releases') {
        assert.equal(u.searchParams.get('lang_id'), 'en')
        assert.equal(u.searchParams.get('all'), 'true')
        return { status: 200, data: JSON.stringify({ payload: { results: [RELEASE_2, RELEASE_DUP, RELEASE_1, RELEASE_LOCKED] } }) }
    }
    if (u.pathname === '/v1/readV2/bbb-222') return { status: 200, data: JSON.stringify(PAGES) }
    if (u.pathname === '/v1/readV2/locked') return { status: 200, data: JSON.stringify({ payload: { results: { page_objects: null } } }) }
    if (u.pathname === '/v1/comics/99999') return { status: 200, data: JSON.stringify({ payload: null }) }
    return { status: 404, data: '' }
}

function makeSource() {
    const src = new GlobalComix(cheerio)
    src.requestManager.schedule = async ({ url }) => fixtureFor(url)
    return src
}

async function main() {
    // --- Paperback JavaScriptCore lacks URL and URLSearchParams globals ---
    {
        const savedURL = globalThis.URL
        const savedUSP = globalThis.URLSearchParams
        globalThis.URL = undefined
        globalThis.URLSearchParams = undefined
        try {
            const built = parser.searchUrl(1, 'relevance', 'space & stars')
            assert.ok(built.includes('lang_id%5B%5D=en'))
            assert.ok(built.includes('q=space%20%26%20stars'))
            assert.equal(parser.urlHost('https://api.globalcomix.com:443/v1/x'), 'api.globalcomix.com')
            const gc = new GlobalComix(cheerio)
            const intercepted = await gc.requestManager.interceptor.interceptRequest({ url: built, method: 'GET', headers: {} })
            assert.equal(intercepted.headers['x-gc-client'], parser.CLIENT_ID)
            assert.equal(intercepted.headers.Referer, parser.WEB_URL + '/')
        } finally {
            globalThis.URL = savedURL
            globalThis.URLSearchParams = savedUSP
        }
    }
    // --- parser helpers ---
    assert.equal(parser.titleToSlug('Space Adventures!'), 'space-adventures')
    assert.equal(parser.titleToSlug('  Weird  --Title '), 'weird-title')
    assert.deepEqual(parser.parseApiDate('2026-01-02 03:04:05'), new Date(Date.UTC(2026, 0, 2, 3, 4, 5)))
    assert.equal(parser.parseApiDate('garbage'), undefined)
    assert.equal(parser.imageUrl('https://cdn.other.com/x.jpg'), 'https://cdn.other.com/x.jpg')
    assert.equal(parser.imageUrl('data:image/gif;base64,AAAA'), undefined)
    assert.equal(parser.imageUrl('javascript:alert(1)'), undefined)
    assert.equal(parser.chapterDisplayName(RELEASE_1), 'Ch.1 - The Beginning')
    assert.equal(parser.chapterDisplayName(RELEASE_LOCKED), '🔒 Ch.3 - Gold Only')
    assert.equal(parser.chapterDisplayName({ ...RELEASE_1, title: ' ', chapter: ' ' }), 'Untitled chapter')

    const withNumbers = parser.chapterSortingIndexes([RELEASE_1, RELEASE_2])
    assert.ok(withNumbers.get('bbb-222') > withNumbers.get('aaa-111'))
    const fallback = parser.chapterSortingIndexes([RELEASE_1, { ...RELEASE_2, chapter: '' }])
    assert.ok(fallback.get('aaa-111') > fallback.get('bbb-222'))

    // --- interceptor headers ---
    const src = makeSource()
    const apiReq = await src.requestManager.interceptor.interceptRequest({ url: 'https://api.globalcomix.com/v1/comics' })
    assert.equal(apiReq.headers['x-gc-client'], parser.CLIENT_ID)
    assert.equal(apiReq.headers['x-gc-identmode'], 'cookie')
    assert.equal(apiReq.headers['Referer'], 'https://globalcomix.com/')
    assert.ok(!('User-Agent' in apiReq.headers), 'must not set a custom User-Agent')
    const webReq = await src.requestManager.interceptor.interceptRequest({ url: 'https://globalcomix.com/c/x' })
    assert.equal(webReq.headers['Referer'], 'https://globalcomix.com/')
    assert.equal(webReq.headers['x-gc-client'], undefined)

    // --- home sections: placeholders first, then filled ---
    const callbacks = []
    await src.getHomePageSections(s => callbacks.push(JSON.parse(JSON.stringify(s))))
    assert.equal(callbacks.length, 4)
    const [p0, l0, p1, l1] = callbacks
    assert.deepEqual([p0.id, l0.id], ['popular', 'latest'])
    assert.deepEqual([p0.items, l0.items], [[], []])
    assert.equal(p1.items.length, 2)
    assert.equal(l1.items.length, 2)
    assert.equal(p1.items[0].mangaId, '12345')
    assert.equal(p1.items[0].title, 'Space Adventures')

    // --- view more pagination ---
    const more = await src.getViewMoreItems('popular', undefined)
    assert.equal(more.results.length, 2)
    assert.deepEqual(more.metadata, { page: 2 })
    const last = await src.getViewMoreItems('latest', { page: 2 })
    assert.equal(last.results.length, 1)
    assert.equal(last.metadata, undefined)
    await assert.rejects(() => src.getViewMoreItems('bogus', undefined), /Unknown GlobalComix section/)

    // --- search ---
    const found = await src.getSearchResults({ title: 'space' }, undefined)
    assert.equal(found.results.length, 1)
    assert.equal(found.results[0].mangaId, '12345')
    assert.equal(found.metadata, undefined)
    const all = await src.getSearchResults({}, { page: 2 })
    assert.equal(all.results.length, 1)
    assert.equal(all.metadata, undefined)
    const mid = await src.getSearchResults({}, { page: 1 })
    assert.deepEqual(mid.metadata, { page: 2 })

    // --- details ---
    const details = await src.getMangaDetails('12345')
    assert.equal(details.id, '12345')
    assert.equal(details.mangaInfo.titles[0], 'Space Adventures')
    assert.equal(details.mangaInfo.author, 'Jane Doe')
    assert.equal(details.mangaInfo.status, 'Ongoing')
    assert.equal(details.mangaInfo.tags[0].tags[0].label, 'Action')
    assert.equal(details.mangaInfo.image, 'https://cdn.globalcomix.com/covers/12345.jpg')
    await assert.rejects(() => src.getMangaDetails('99999'), /no comic/)

    // --- chapters: dedupe, newest highest sortingIndex, locked kept with marker ---
    const chapters = await src.getChapters('12345')
    assert.equal(chapters.length, 3)
    const byId = Object.fromEntries(chapters.map(c => [c.id, c]))
    assert.ok(byId['bbb-222'].sortingIndex > byId['aaa-111'].sortingIndex, 'newest chapter must have highest sortingIndex')
    assert.ok(byId['ccc-333'].sortingIndex > byId['bbb-222'].sortingIndex)
    assert.equal(byId['bbb-222'].name, 'Ch.2 - The Twist')
    assert.equal(byId['ccc-333'].name, '🔒 Ch.3 - Gold Only')
    assert.deepEqual(byId['bbb-222'].time, new Date(Date.UTC(2026, 1, 3, 4, 5, 6)))
    assert.equal(byId['ccc-333'].time, undefined, 'no invented dates')

    // --- pages: dedupe + drop data: placeholders ---
    const cd = await src.getChapterDetails('12345', 'bbb-222')
    assert.deepEqual(cd.pages, ['https://cdn.globalcomix.com/pages/1.jpg', 'https://cdn.globalcomix.com/pages/2.jpg'])
    await assert.rejects(() => src.getChapterDetails('12345', 'locked'), /No readable pages/)

    // --- HTTP errors ---
    src.requestManager.schedule = async () => ({ status: 500, data: '' })
    await assert.rejects(() => src.getSearchResults({}, undefined), /HTTP 500/)

    console.log('offline-globalcomix: all tests passed')
}

main().catch(err => { console.error(err); process.exit(1) })
