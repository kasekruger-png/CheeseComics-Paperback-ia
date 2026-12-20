// XOXO Comics tests use local HTML fixtures and do NOT contact xoxocomic.com.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { XoxoComics } = require('../tmp/XoxoComics/XoxoComics')
const xoxo = new XoxoComics(cheerio)
const xoxoCalls = []
const cards = `
<div class="items"><div class="item"><div class="image"><a href="/comic/demo-series"><img data-original="/covers/demo.jpg"></a></div><h3><a href="/comic/demo-series">Demo Series</a></h3></div></div>
<a class="next-page" href="?page=2">Next</a>`
const xoxoDetails = `
<h1 class="title-detail">Demo Series</h1>
<article id="item-detail">
 <li class="author"><p class="col-xs-8">A. Writer</p></li>
 <li class="status"><p class="col-xs-8">Ongoing</p></li>
 <li class="kind"><p class="col-xs-8"><a href="/genre/action">Action</a><a href="/genre/superhero">Superhero</a></p></li>
 <div class="col-image"><img data-original="/covers/demo-detail.jpg"></div>
 <div class="detail-content"><div class="shortened"><p>A sample description.</p></div></div>
</article>
<div class="list-chapter"><li class="row"><a href="/comic/demo-series/issue-2">Issue #2</a><div class="col-xs-3">02/15/2026</div></li></div>`
xoxo.requestManager.schedule = async ({ url }) => {
    xoxoCalls.push(url)
    let data = '<html></html>'
    if (url.includes('/comic-list')) data = '<div class="genres"><h2>Genres</h2><ul class="nav"><li><a href="/genre/action">Action</a><a href="/genre/superhero">Superhero</a></li></ul></div>'
    else if (url.includes('/comic-update')) data = '<li class="row"><h3><a href="/comic/latest-series">Latest Series</a></h3><img data-original="/covers/latest.jpg"></li>'
    else if (url.includes('/hot-comic')) data = cards
    else if (url.includes('/search-comic')) data = cards
    else if (url.includes('/comic/demo-series/issue-2/all')) data = '<div class="page-chapter"><img data-original="https://cdn.example/page-1.jpg"><img data-src="https://cdn.example/page-2.jpg"></div>'
    else if (url.includes('/comic/demo-series')) data = xoxoDetails
    else if (url.includes('/comic/latest-series')) data = '<div class="list-chapter"></div>'
    return { status: 200, data }
}

;(async () => {
    const results = await xoxo.getSearchResults({ title: 'Spider-Man', includedTags: [], parameters: {} }, {})
    assert.equal(results.results[0].mangaId, '/comic/demo-series')
    assert.deepEqual(results.metadata, { page: 2 })
    assert.ok(xoxoCalls.at(-1).includes('/search-comic?keyword=Spider-Man&page=1'))

    const details = await xoxo.getMangaDetails('/comic/demo-series')
    assert.equal(details.mangaInfo.titles[0], 'Demo Series')
    assert.equal(details.mangaInfo.author, 'A. Writer')
    assert.equal(details.mangaInfo.tags[0].tags.length, 2)

    const chapters = await xoxo.getChapters('/comic/demo-series')
    assert.equal(chapters[0].name, 'Issue #2')
    assert.equal(chapters[0].id, '/comic/demo-series/issue-2')
    assert.ok(chapters[0].time instanceof Date)

    const issue = await xoxo.getChapterDetails('/comic/demo-series', '/comic/demo-series/issue-2')
    assert.deepEqual(issue.pages, ['https://cdn.example/page-1.jpg', 'https://cdn.example/page-2.jpg'])
    await assert.rejects(
        xoxo.getChapterDetails('/comic/demo-series', '/comic/another-series/issue-2'),
        /does not belong/,
    )

    const sections = []
    await xoxo.getHomePageSections(section => sections.push({ id: section.id, title: section.title }))
    assert.deepEqual(sections.map(s => s.id), ['popular', 'popular', 'latest', 'latest'])

    const tags = await xoxo.getSearchTags()
    assert.equal(tags.length, 1)
    assert.equal(tags[0].id, 'status')
    assert.equal(tags[0].tags.length, 3)
    assert.ok(!xoxoCalls.some(url => url.includes('/comic-list')))
    console.log('All XOXO Comics offline tests passed')
})().catch(error => { console.error(error); process.exit(1) })
