// Offline tests for RCO Comics (readcomicsonline.lol). No network access.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { RCOComics } = require('../tmp/RCOComics/RCOComics')
const parser = require('../tmp/RCOComics/parser')

const C1 = { slug: 'absolute-batman', title: 'Absolute Batman', cover: 'https://cdn.readcomicsonline.lol/covers/abs.webp' }
const C2 = { slug: 'superman-2023', title: 'Superman (2023)', cover: 'https://cdn.readcomicsonline.lol/covers/sup.webp' }

const searchHtml = `<html><body>
<a href="/comic/absolute-batman"><img src="https://cdn.readcomicsonline.lol/covers/abs.webp" alt="Absolute Batman comic cover"></a>
<a href="/comic/absolute-batman"><img src="https://cdn.readcomicsonline.lol/covers/abs.webp" alt="Absolute Batman comic cover"></a>
<a href="/comic/superman-2023"><img src="https://cdn.readcomicsonline.lol/covers/sup.webp" alt="Superman (2023) comic cover"></a>
</body></html>`

const ld = { '@context': 'https://schema.org', '@type': 'ComicSeries', name: 'Absolute Batman', image: 'https://cdn.readcomicsonline.lol/covers/abs.webp', description: 'Test desc', author: { name: 'Scott Snyder' }, creator: { name: 'Nick Dragotta' }, publisher: { name: 'DC Comics' }, genre: ['Action', 'Superhero'] }
const issues = [{ slug: '1.1', title: 'Annual', releaseDate: '2026-02-11' }, { slug: '2', title: 'Issue 2', releaseDate: '2026-03-01' }]

function wrapFlight(obj, key) {
    const inner = JSON.stringify('{"' + key + '":' + JSON.stringify(obj) + '}')
    return `<html><body><script>self.__next_f.push([1,"${inner.slice(1, -1)}"])</script></body></html>`
}
function makeDetailHtml() {
    const base = wrapFlight(issues, 'issues')
    return base.replace('<head>', '') .replace('</body>', `<script type="application/ld+json">${JSON.stringify(ld)}</script></body>`)
}

async function main() {
    const savedURL = globalThis.URL, savedUSP = globalThis.URLSearchParams
    globalThis.URL = undefined; globalThis.URLSearchParams = undefined
    try {
        assert.equal(parser.urlHost('https://readcomicsonline.lol:443/comic/x'), 'readcomicsonline.lol')
        assert.equal(parser.slugFromHref('/comic/Absolute-Batman'), 'Absolute-Batman')
        assert.equal(parser.slugFromHref('/publisher/dc'), undefined)
        const arr = parser.extractNextJsonArray(makeDetailHtml(), '"issues":')
        assert.ok(arr && arr.length === 2)
        assert.equal(arr[1].slug, '2')

        const src = new RCOComics(cheerio)
        src.requestManager.schedule = async ({ url }) => {
            if (url.startsWith('https://readcomicsonline.lol/api/comics/browse')) {
                return { status: 200, data: JSON.stringify({ comics: [C1, C2], hasMore: !url.includes('offset=20') }) }
            }
            if (url.includes('/search?q=batman')) return { status: 200, data: searchHtml }
            if (url.includes('/comic/absolute-batman/2')) {
                return { status: 200, data: wrapFlight([{ url: 'https://cdn.readcomicsonline.lol/pages/2.webp', pageNumber: 2 }, { url: 'https://cdn.readcomicsonline.lol/pages/1.webp', pageNumber: 1 }, { url: 'bad', pageNumber: 3 }], 'pages') }
            }
            if (url.endsWith('/comic/absolute-batman')) return { status: 200, data: makeDetailHtml() }
            return { status: 404, data: '' }
        }

        const cb = []
        await src.getHomePageSections(s => cb.push(JSON.parse(JSON.stringify(s))))
        assert.equal(cb.length, 4)
        assert.equal(cb[2].items[0].mangaId, 'absolute-batman')

        const found = await src.getSearchResults({ title: 'batman' }, undefined)
        assert.equal(found.results.length, 2)
        assert.equal(found.results[0].mangaId, 'absolute-batman')
        assert.equal(found.results[0].title, 'Absolute Batman')

        const det = await src.getMangaDetails('absolute-batman')
        assert.equal(det.mangaInfo.titles[0], 'Absolute Batman')
        assert.equal(det.mangaInfo.author, 'Scott Snyder')
        assert.equal(det.mangaInfo.artist, 'Nick Dragotta')
        assert.equal(det.mangaInfo.tags[0].tags[1].label, 'Superhero')

        const chs = await src.getChapters('absolute-batman')
        assert.equal(chs.length, 2)
        assert.ok(chs.some(c => c.chapNum === 2))

        const pages = await src.getChapterDetails('absolute-batman', '2')
        assert.deepEqual(pages.pages, ['https://cdn.readcomicsonline.lol/pages/1.webp', 'https://cdn.readcomicsonline.lol/pages/2.webp'])

        console.log('offline-rco: all tests passed')
    } finally {
        globalThis.URL = savedURL; globalThis.URLSearchParams = savedUSP
    }
}
main().catch(e => { console.error(e); process.exit(1) })
