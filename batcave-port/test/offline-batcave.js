// BatCave tests use local HTML fixtures written from the Mihon source's selectors; they do NOT contact batcave.biz.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { BatCave, BatCaveInfo } = require('../tmp/BatCave/BatCave')
const { coverOverride, cardImageUrl, extractAssignedJson, parseChapterId, parseDate, posterUrl, sitePath, looksLikeGuardPage } = require('../tmp/BatCave/parser')

const bat = new BatCave(cheerio)
const calls = []
const listPage = `<div id="dle-content"><div class="readed"><div class="readed__img"><img data-src="/uploads/posts/thumb/1234-small.jpg" src="data:image/gif;base64,AAAA"></div><div class="readed__title"><a href="https://batcave.biz/1234-batman-2016.html">Batman (2016)</a></div></div><div class="readed"><div class="readed__title"><a href="/777-uncharted-2011.html">Uncharted</a></div></div><div class="readed"><div class="readed__title"><a href="/888-flash-2023.html">Flash (2023)</a></div></div></div>
<div class="pagination__pages"><span>1</span><a href="/page/2/">2</a></div>`
const home = `<div id="content-load"><div class="latest grid-item"><div class="latest__title"><a href="/555-flash-2023.html">Flash #5<span>new</span></a></div></div></div><li class="pagination"><a href="/page/2/">next</a></li>`
const detail = `<header class="page__header"><h1>Batman (2016)</h1></header>
<div class="page__poster"><img src="/uploads/posts/hd/1234.webp"></div>
<ul class="page__list"><li><div>Publisher</div><a>DC Comics</a></li><li><div>Year of Issue</div><a>2016</a></li>
<li><div>Writer</div><a>Tom King</a></li><li><div>Artist</div><a>David Finch</a></li><li><div>Release type</div>Ongoing</li></ul>
<div class="page__tags"><a>Superhero</a></div><div class="page__text">A bat.</div>
<script>window.__DATA__ = {"news_id":1234,"chapters":[{"id":9,"posi":2,"title":"Issue #2","date":"15.2.2026"},{"id":8,"posi":1,"title":"Issue #1","date":"1.1.2026"}],"xhash":"/hash{x}"}; var other = 1;</script>`
const filters = `<script>window.__XFILTER__ = {"filter_items":{"p":{"values":[{"id":1,"value":"DC"}]},"g":{"values":[{"id":7,"value":"Action"}]}}};</script>`
let status = 200
let override
bat.requestManager.schedule = async req => {
    calls.push(req)
    if (override !== undefined) return { status, data: override }
    let data = ''
    if (req.url.includes('reader/getChapterData')) data = JSON.stringify({ data: { images: ['/img/1.jpg', ' https://cdn.example/2.jpg '] } })
    else if (req.url.endsWith('/comix/') && req.method === 'GET') data = filters
    else if (req.url.includes('/comix/') || req.url.includes('/ComicList/') || req.url.includes('/search/')) data = listPage
    else if (req.url.includes('1234-batman')) data = detail
    else data = home
    return { status, data }
}

;(async () => {
    assert.ok(BatCaveInfo.intents & 16)
    assert.equal(posterUrl('/1234-batman-2016.html'), 'https://batcave.biz/uploads/posts/hd/1234.webp')
    assert.equal(sitePath('https://www.batcave.biz/a/b'), '/a/b')
    assert.equal(parseDate('15.2.2026').getUTCMonth(), 1)
    assert.deepEqual(extractAssignedJson('window.__X = 1; window.A = {"a":"}{"}; z()', 'A'), { a: '}{' })
    assert.deepEqual(parseChapterId('/reader/1234/9/hash'), { newsId: '1234', chapter: '9' })
    assert.ok(looksLikeGuardPage('<script>location="/_c/abc"</script>'))
    assert.ok(!looksLikeGuardPage('<div id="dle-content"></div>'))

    const s = await bat.getSearchResults({ title: 'Batman', includedTags: [], parameters: {} }, {})
    assert.equal(s.results[0].mangaId, '/1234-batman-2016.html')
    assert.equal(s.results[0].title, 'Batman (2016)')
    assert.equal(s.results[0].image, 'https://batcave.biz/uploads/posts/thumb/1234-small.jpg', 'card image wins over placeholder src')
    assert.equal(s.results[1].image, 'https://static.dc.com/dc/files/default_images/20747_900x1350.jpg', 'Uncharted uses the override cover')
    assert.equal(coverOverride('Uncharted (2011)'), 'https://static.dc.com/dc/files/default_images/20747_900x1350.jpg')
    assert.equal(coverOverride('Uncharted: Fortune Hunter'), undefined)
    assert.equal(coverOverride('Batman (2016)'), undefined)
    assert.equal(s.results[2].image, 'https://batcave.biz/uploads/posts/hd/888.webp', 'no card image -> constructed poster fallback')
    assert.equal(cardImageUrl({ attr: n => ({ src: 'data:image/gif;base64,AA' })[n] }), undefined)
    assert.deepEqual(s.metadata, { page: 2 })
    assert.ok(calls.at(-1).url.endsWith('/search/Batman/'))

    const tags = await bat.getSearchTags()
    assert.deepEqual(tags.map(t => t.id), ['genre', 'publisher'])
    const f = await bat.getSearchResults({ title: '', includedTags: [{ id: 'genre.7', label: 'Action' }, { id: 'publisher.1', label: 'DC' }], parameters: { yearFrom: '2010' } }, { page: 2 })
    const last = calls.at(-1)
    assert.equal(last.method, 'POST')
    assert.ok(last.url.endsWith('/ComicList/y[from]=2010/p=1/g=7/page/2/'), last.url)
    assert.ok(last.data.includes('set_new_sort=dle_sort_xfilter'))
    await bat.getSearchResults({ title: '', includedTags: [], parameters: {} }, {})
    assert.ok(/\/ComicList\/y\[from\]=1926\/y\[to\]=\d{4}\/$/.test(calls.at(-1).url))
    await assert.rejects(bat.getSearchResults({ title: '', includedTags: [], parameters: { yearFrom: '1800' } }, {}), /Year must be/)

    const d = await bat.getMangaDetails('/1234-batman-2016.html')
    assert.equal(d.mangaInfo.titles[0], 'Batman (2016)')
    assert.equal(d.mangaInfo.image, 'https://batcave.biz/uploads/posts/hd/1234.webp')
    assert.equal(d.mangaInfo.author, 'Tom King')
    assert.equal(d.mangaInfo.artist, 'David Finch')
    assert.equal(d.mangaInfo.status, 'Ongoing')
    assert.ok(d.mangaInfo.desc.startsWith('DC Comics — 2016'))

    const ch = await bat.getChapters('/1234-batman-2016.html')
    assert.equal(ch[0].id, '/reader/1234/9/hash{x}')
    assert.equal(ch[0].chapNum, 2)
    assert.ok(ch[0].time instanceof Date)

    const pages = await bat.getChapterDetails('/1234-batman-2016.html', '/reader/1234/9/hash{x}')
    assert.deepEqual(pages.pages, ['https://batcave.biz/img/1.jpg', 'https://cdn.example/2.jpg'])
    const apiCall = calls.at(-1)
    assert.deepEqual(JSON.parse(apiCall.data), { news_id: '1234', chapter_id: '9' })

    const sections = []
    await bat.getHomePageSections(x => sections.push(x))
    assert.ok(sections.some(x => x.id === 'popular' && x.items.length === 3))
    assert.ok(sections.some(x => x.id === 'latest' && x.items.length && x.items[0].title === 'Flash #5'))
    const more = await bat.getViewMoreItems('latest', { page: 2 })
    assert.deepEqual(more.metadata, { page: 3 })

    override = '<script>location.href="/_c/xyz"</script>'
    await assert.rejects(bat.getMangaDetails('/1234-batman-2016.html'), /site check/)
    override = undefined; status = 403
    await assert.rejects(bat.getMangaDetails('/1234-batman-2016.html'), /site check/)
    console.log('BatCave offline tests passed')
})().catch(e => { console.error(e); process.exit(1) })
