// XOXO Comics tests use local HTML fixtures and do NOT contact xoxocomic.com.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { XoxoComics, XoxoComicsInfo } = require('../tmp/XoxoComics/XoxoComics')
const { sitePath, chapterNumber, parseDate } = require('../tmp/XoxoComics/parser')

const xoxo = new XoxoComics(cheerio)
const calls = []
const cards = `<div class="items"><div class="item"><div class="image"><a href="/comic/demo-series"><img data-original="/covers/demo.jpg"></a></div><h3><a href="/comic/demo-series">Demo Series</a></h3></div></div><a class="next-page" href="?page=2">Next</a>`
const details = `<h1 class="title-detail">Demo Series</h1><article id="item-detail">
<li class="author"><p class="col-xs-8">A. Writer</p></li><li class="status"><p class="col-xs-8">Ongoing</p></li>
<li class="kind"><p class="col-xs-8"><a href="/genre/action">Action</a></p></li>
<div class="col-image"><img data-original="/covers/d.jpg"></div>
<div class="detail-content"><div class="shortened"><p>A sample description.</p></div></div></article>
<div class="list-chapter"><li class="row"><a href="https://www.xoxocomic.com/comic/demo-series/issue-2">Demo Issue #2</a><div class="col-xs-3">02/15/2026</div></li>
<li class="row"><a href="/comic/demo-series/issue-1">Demo Issue #1</a><div class="col-xs-3">01/10/2026</div></li></div>`
let status = 200
xoxo.requestManager.schedule = async ({ url }) => {
    calls.push(url)
    let data = '<html></html>'
    if (url.includes('/comic-list')) data = '<div class="genres"><h2>Genres</h2><ul class="nav"><li><a href="/genre/action">Action</a></li></ul></div>'
    else if (url.includes('/comic-update')) data = '<li class="row"><h3><a href="/comic/latest-series">Latest</a></h3><img data-original="/covers/l.jpg"></li>'
    else if (url.includes('/hot-comic') || url.includes('/search-comic')) data = cards
    else if (url.endsWith('/issue-2/all')) data = '<div class="page-chapter"><img data-original="https://cdn.example/1.jpg"><img data-src="https://cdn.example/2.jpg"><img data-src="https://cdn.example/2.jpg"></div>'
    else if (url.includes('/comic/demo-series')) data = details
    return { status, data }
}

;(async () => {
    assert.ok(XoxoComicsInfo.intents & 16, 'Cloudflare bypass intent must be set')
    const req = await xoxo.getCloudflareBypassRequestAsync()
    assert.equal(req.url, 'https://xoxocomic.com/')

    assert.equal(sitePath('https://www.xoxocomic.com/comic/a?x=1'), '/comic/a?x=1')
    assert.equal(chapterNumber('Demo Issue #12.5'), 12.5)
    assert.equal(parseDate('02/15/2026').getUTCMonth(), 1)

    const res = await xoxo.getSearchResults({ title: 'Spider-Man', includedTags: [], parameters: {} }, {})
    assert.equal(res.results[0].mangaId, '/comic/demo-series')
    assert.deepEqual(res.metadata, { page: 2 })
    assert.ok(calls.at(-1).endsWith('/search-comic?keyword=Spider-Man&page=1'))

    const d = await xoxo.getMangaDetails('/comic/demo-series')
    assert.equal(d.mangaInfo.titles[0], 'Demo Series')
    assert.equal(d.mangaInfo.author, 'A. Writer')

    const ch = await xoxo.getChapters('/comic/demo-series')
    assert.equal(ch.length, 2)
    assert.equal(ch[0].id, '/comic/demo-series/issue-2')
    assert.ok(ch[0].sortingIndex > ch[1].sortingIndex, 'newest chapter must have the highest sortingIndex')
    assert.equal(ch[0].chapNum, 2)

    const pages = await xoxo.getChapterDetails('/comic/demo-series', '/comic/demo-series/issue-2')
    assert.deepEqual(pages.pages, ['https://cdn.example/1.jpg', 'https://cdn.example/2.jpg'])

    const tags = await xoxo.getSearchTags()
    assert.deepEqual(tags.map(t => t.id), ['genre', 'status'])

    const sections = []
    await xoxo.getHomePageSections(s => sections.push(s))
    assert.ok(sections.some(s => s.id === 'latest' && s.items.length === 1))

    status = 403
    await assert.rejects(xoxo.getMangaDetails('/comic/demo-series'), /Cloudflare/)
    console.log('XOXO Comics offline tests passed')
})().catch(e => { console.error(e); process.exit(1) })
