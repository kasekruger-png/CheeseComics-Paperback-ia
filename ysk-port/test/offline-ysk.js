// Offline tests for YSK Comics. No network access.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { YskComics, YskComicsInfo } = require('../tmp/YskComics/YskComics')
const parser = require('../tmp/YskComics/parser')

const C1 = { id: 1, slug: 'alpha-2025', full_name: 'Alpha 2025', image: 'https://cdn.ysk-comics.com/alpha.webp' }
const C2 = { id: 2, slug: 'beta-2025', full_name: 'Beta 2025', image: 'https://cdn.ysk-comics.com/beta.webp' }

function block(list, page, totalPages) {
    return { status: true, data: { data_messages: list, meta: { current_page: page, total_pages: totalPages } } }
}

function fixtureFor(url) {
    const u = new (require('node:url').URL)(url)
    const p = u.pathname
    if (p === '/api/v1/home/best-comics') return { status: 200, data: JSON.stringify({ status: true, data: [C1, C2] }) }
    if (p === '/api/v1/home/latest-comics') {
        const page = Number(u.searchParams.get('page'))
        return { status: 200, data: JSON.stringify(block([C1, C2], page, 3)) }
    }
    if (p === '/api/v1/filter/comics') {
        assert.equal(u.searchParams.get('comic_name'), 'alpha')
        return { status: 200, data: JSON.stringify(block([C1], 1, 2)) }
    }
    if (p === '/api/v1/comics/alpha-2025') {
        return { status: 200, data: JSON.stringify({ status: true, data: { ...C1, status: 'ongoing', description: 'Desc', writer: { name: 'Writer A' }, artists: [{ name: 'Artist B' }], genres: [{ name: 'Action' }] } }) }
    }
    if (p === '/api/v1/comics/alpha-2025/chapters') {
        const page = Number(u.searchParams.get('page') || '1')
        if (page === 1) return { status: 200, data: JSON.stringify(block([{ id: 1, name: 'Ch 1', slug: 'alpha-2025-1', rank: '1' }], 1, 2)) }
        if (page === 2) return { status: 200, data: JSON.stringify(block([{ id: 2, name: 'Ch 2', slug: 'alpha-2025-2', rank: '2' }], 2, 2)) }
        return { status: 200, data: JSON.stringify(block([], page, 2)) }
    }
    if (p === '/api/v1/chapters/alpha-2025-2/images') {
        return { status: 200, data: JSON.stringify({ status: true, data: ['https://cdn.ysk-comics.com/1.jpg', 'https://cdn.ysk-comics.com/2.jpg', 'https://cdn.ysk-comics.com/1.jpg', 'data:image/gif;base64,AA'] }) }
    }
    if (p === '/api/v1/comics/missing') return { status: 200, data: JSON.stringify({ status: false, data: null }) }
    return { status: 404, data: '{}' }
}

async function main() {
    // Runs without URL / URLSearchParams globals, as in Paperback's JSCore.
    const savedURL = globalThis.URL
    const savedUSP = globalThis.URLSearchParams
    globalThis.URL = undefined
    globalThis.URLSearchParams = undefined
    try {
        assert.equal(parser.comicUrl('bat man'), 'https://api.ysk-comics.com/api/v1/comics/bat%20man')
        assert.equal(parser.searchUrl(1, 'bat & cat'), 'https://api.ysk-comics.com/api/v1/filter/comics?page=1&comic_name=bat%20%26%20cat')
        assert.equal(parser.chaptersUrl('alpha-2025', 1), 'https://api.ysk-comics.com/api/v1/comics/alpha-2025/chapters')
        assert.equal(parser.chaptersUrl('alpha-2025', 2), 'https://api.ysk-comics.com/api/v1/comics/alpha-2025/chapters?page=2')
        assert.equal(parser.urlHost('https://api.ysk-comics.com:443/api/v1/x'), 'api.ysk-comics.com')

        const src = new YskComics(cheerio)
        src.requestManager.schedule = async ({ url }) => fixtureFor(url)

        const req = await src.requestManager.interceptor.interceptRequest({ url: parser.comicUrl('alpha-2025'), method: 'GET', headers: {} })
        assert.equal(req.headers['X-Localization'], 'en')
        assert.equal(req.headers.Referer, parser.WEB_URL + '/')

        const callbacks = []
        await src.getHomePageSections(s => callbacks.push(JSON.parse(JSON.stringify(s))))
        assert.equal(callbacks.length, 4)
        assert.deepEqual([callbacks[0].items.length, callbacks[1].items.length], [0, 0])
        assert.equal(callbacks[2].items[0].mangaId, 'alpha-2025')
        assert.equal(callbacks[3].items[1].mangaId, 'beta-2025')

        const vm = await src.getViewMoreItems('latest', { page: 1 })
        assert.deepEqual(vm.metadata, { page: 2 })
        assert.equal((await src.getViewMoreItems('bogus', undefined).catch(e => e)).message.includes('Unknown YSK Comics section'), true)

        const found = await src.getSearchResults({ title: 'alpha' }, undefined)
        assert.equal(found.results.length, 1)
        assert.deepEqual(found.metadata, { page: 2 })

        const details = await src.getMangaDetails('alpha-2025')
        assert.equal(details.mangaInfo.titles[0], 'Alpha 2025')
        assert.equal(details.mangaInfo.author, 'Writer A')
        assert.equal(details.mangaInfo.artist, 'Artist B')
        assert.equal(details.mangaInfo.status, 'Ongoing')
        assert.equal(details.mangaInfo.tags[0].tags[0].label, 'Action')
        await assert.rejects(() => src.getMangaDetails('missing'), /no comic/)

        // Must fetch page 2 as well (page 1 only has rank 1; page 2 has rank 2).
        const chapters = await src.getChapters('alpha-2025')
        assert.equal(chapters.length, 2)
        assert.equal(chapters[0].id, 'alpha-2025-1')
        assert.ok(chapters[1].sortingIndex > chapters[0].sortingIndex)

        const pages = await src.getChapterDetails('alpha-2025', 'alpha-2025-2')
        assert.deepEqual(pages.pages, ['https://cdn.ysk-comics.com/1.jpg', 'https://cdn.ysk-comics.com/2.jpg'])

        src.requestManager.schedule = async () => ({ status: 403, data: '' })
        await assert.rejects(() => src.getSearchResults({}, undefined), /HTTP 403/)

        console.log('offline-ysk: all tests passed')
    } finally {
        globalThis.URL = savedURL
        globalThis.URLSearchParams = savedUSP
    }
}

main().catch(err => { console.error(err); process.exit(1) })
