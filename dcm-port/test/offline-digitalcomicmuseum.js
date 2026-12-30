// Digital Comic Museum tests use local HTML fixtures written from the Mihon source's selectors; they do NOT contact the site.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { DigitalComicMuseum, DigitalComicMuseumInfo } = require('../tmp/DigitalComicMuseum/DigitalComicMuseum')
const { statsUrl, multipartField, sitePath } = require('../tmp/DigitalComicMuseum/parser')

const dcm = new DigitalComicMuseum(cheerio)
const calls = []
const stats = `<table><tbody><tr class="mainrow"><td><img src="/thumbs/a.jpg"></td><td><a href="/index.php?ACT=category&id=77">Captain Action #1</a></td></tr>
<tr class="mainrow"><td><a href="https://digitalcomicmuseum.com/index.php?ACT=category&id=78">Planet Comics #2</a></td></tr></tbody></table><img alt="Next" src="n.gif">`
const search = `<div id="search-results"><table><tbody><tr><td><a href="/index.php?ACT=category&id=77">Captain Action #1</a></td></tr><tr><td><a href="/index.php?ACT=category&id=77">Captain Action #1</a></td></tr></tbody></table></div>`
const detail = `<div class="tableborder"><div id="catname">Captain Action #1</div><table><tr><td><img src="/covers/77.jpg"></td></tr></table><div class="tablefooter"><a href="/reader.php?id=77">Read</a><a href="/download.php?id=77">Download</a></div></div>
<div class="tableborder"><div id="catname">Description</div><table><tr><td>A golden age hero.</td></tr></table></div>`
const reader = `<div class="reader-page-list"><a class="reader-page-link" href="/reader.php?id=77&page=1">1</a><a class="reader-page-link" href="/reader.php?id=77&page=2">2</a></div>`
let status = 200
dcm.requestManager.schedule = async req => {
    calls.push(req)
    const { url } = req
    let data = stats
    if (url.includes('page=1')) data = '<img class="reader-page-image" src="/img/p1.jpg">'
    else if (url.includes('page=2')) data = '<img class="reader-page-image" src="https://cdn.example/p2.jpg">'
    else if (url.includes('reader.php')) data = reader
    else if (url.includes('dosearch')) data = search
    else if (url.includes('ACT=category')) data = detail
    return { status, data }
}

;(async () => {
    assert.ok(!(DigitalComicMuseumInfo.intents & 16), 'no Cloudflare intent for this plain site')
    assert.equal(statsUrl('latest', 1), 'https://digitalcomicmuseum.com/stats.php?ACT=latest&start=000&limit=100')
    assert.equal(statsUrl('topdl', 3), 'https://digitalcomicmuseum.com/stats.php?ACT=topdl&start=200&limit=100')
    assert.equal(sitePath('https://www.digitalcomicmuseum.com/index.php?ACT=category&id=5'), '/index.php?ACT=category&id=5')
    assert.ok(multipartField('terms', 'a b', 'B').includes('name="terms"\r\n\r\na b\r\n--B--'))

    const s = await dcm.getSearchResults({ title: 'Captain', includedTags: [], parameters: {} }, {})
    assert.equal(s.results.length, 1)
    assert.equal(s.results[0].mangaId, '/index.php?ACT=category&id=77')
    const post = calls.at(-1)
    assert.equal(post.method, 'POST')
    assert.ok(post.headers['content-type'].startsWith('multipart/form-data; boundary='))
    assert.ok(post.data.includes('Captain'))
    assert.equal((await dcm.getSearchResults({ title: 'Captain', includedTags: [], parameters: {} }, { page: 2 })).results.length, 0)

    const top = await dcm.getSearchResults({ title: '', includedTags: [], parameters: {} }, {})
    assert.equal(top.results.length, 2)
    assert.equal(top.results[0].image, 'https://digitalcomicmuseum.com/thumbs/a.jpg')
    assert.deepEqual(top.metadata, { page: 2 })

    const d = await dcm.getMangaDetails('/index.php?ACT=category&id=77')
    assert.equal(d.mangaInfo.titles[0], 'Captain Action #1')
    assert.equal(d.mangaInfo.desc, 'A golden age hero.')
    assert.equal(d.mangaInfo.image, 'https://digitalcomicmuseum.com/covers/77.jpg')

    const ch = await dcm.getChapters('/index.php?ACT=category&id=77')
    assert.equal(ch.length, 1)
    assert.equal(ch[0].id, '/reader.php?id=77')

    const p = await dcm.getChapterDetails('x', '/reader.php?id=77')
    assert.deepEqual(p.pages, ['https://digitalcomicmuseum.com/img/p1.jpg', 'https://cdn.example/p2.jpg'])

    const sections = []
    await dcm.getHomePageSections(x => sections.push(x))
    assert.ok(sections.some(x => x.id === 'latest' && x.items.length === 2))
    status = 500
    await assert.rejects(dcm.getMangaDetails('/index.php?ACT=category&id=77'), /HTTP 500/)
    console.log('Digital Comic Museum offline tests passed')
})().catch(e => { console.error(e); process.exit(1) })
