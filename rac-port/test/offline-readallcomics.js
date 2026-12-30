// ReadAllComics tests use local HTML fixtures written from the Mihon source's selectors; they do NOT contact readallcomics.com.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { ReadAllComics, ReadAllComicsInfo } = require('../tmp/ReadAllComics/ReadAllComics')
const { sitePath, chapterNumber, yearDate, looksLikeChallenge } = require('../tmp/ReadAllComics/parser')

const rac = new ReadAllComics(cheerio)
const calls = []
const list = `<ul class="list-story categories"><li><a class="cat-title" href="https://readallcomics.com/category/uncharted/">Uncharted</a><img class="book-cover" src="/covers/uncharted.jpg"></li>
<li><a class="cat-title" href="/category/uncharted/">Uncharted</a></li><li><span>no link</span></li></ul>
<div class="pagination"><span class="page-numbers current">1</span><a class="page-numbers" href="/?paged=2">2</a></div><a class="next" href="x">Next</a>`
const detail = `<div class="description-archive"><h1>Uncharted</h1><p><img src="https://img.example/u.jpg"></p>
<div class="b"><p><strong>Adventure</strong> <strong>Joshua Williamson</strong></p></div><div id="hidden-description">Nathan Drake returns.</div></div>
<ul class="list-story"><li><a href="https://readallcomics.com/uncharted-3-2011/">Uncharted #3 (2011)</a></li><li><a href="/uncharted-2-2011/">Uncharted #2 (2011)</a></li><li><a href="/uncharted-1-2011/">Uncharted 001 (2011)</a></li></ul>`
const chapter = `<div id="logo"><img src="/logo.png"></div><div><img src="https://cdn.example/1.jpg"><img src="https://cdn.example/2.jpg"><img src="https://cdn.example/2.jpg"><img src="data:image/gif;base64,AAA"></div>`
let status = 200, override
rac.requestManager.schedule = async ({ url }) => {
    calls.push(url)
    if (override !== undefined) return { status, data: override }
    let data = list
    if (url.includes('uncharted-1-2011')) data = chapter
    else if (url.includes('/category/uncharted/')) data = detail
    return { status, data }
}

;(async () => {
    assert.ok(ReadAllComicsInfo.intents & 16)
    assert.equal(sitePath('https://www.readallcomics.com/a/'), '/a/')
    assert.equal(chapterNumber('Uncharted #3 (2011)'), 3)
    assert.equal(chapterNumber('Uncharted 001 (2011)'), 1)
    assert.equal(chapterNumber('Annual (2011)'), undefined)
    assert.equal(yearDate('Uncharted #3 (2011)').getUTCFullYear(), 2011)
    assert.ok(looksLikeChallenge('<title>Just a moment...</title>'))

    const s = await rac.getSearchResults({ title: 'Uncharted', includedTags: [], parameters: {} }, {})
    assert.equal(s.results.length, 1, 'duplicates and link-less rows are dropped')
    assert.equal(s.results[0].mangaId, '/category/uncharted/')
    assert.equal(s.results[0].image, 'https://readallcomics.com/covers/uncharted.jpg')
    assert.deepEqual(s.metadata, { page: 2 })
    assert.ok(calls.at(-1).endsWith('/?story=Uncharted&s=&type=comic'), calls.at(-1))
    await rac.getSearchResults({ title: 'Uncharted', includedTags: [], parameters: {} }, { page: 3 })
    assert.ok(calls.at(-1).endsWith('/?story=Uncharted&s=&type=comic&paged=3'))

    const pop = await rac.getSearchResults({ title: '', includedTags: [], parameters: {} }, { page: 2 })
    assert.ok(calls.at(-1).endsWith('/?paged=2'))
    assert.deepEqual(pop.metadata, { page: 3 })

    const d = await rac.getMangaDetails('/category/uncharted/')
    assert.equal(d.mangaInfo.titles[0], 'Uncharted')
    assert.equal(d.mangaInfo.author, 'Joshua Williamson')
    assert.equal(d.mangaInfo.desc, 'Nathan Drake returns.')
    assert.equal(d.mangaInfo.tags[0].tags[0].label, 'Adventure')

    const ch = await rac.getChapters('/category/uncharted/')
    assert.equal(ch.length, 3)
    assert.deepEqual(ch.map(c => c.chapNum), [3, 2, 1])
    assert.ok(ch[0].sortingIndex > ch[2].sortingIndex)
    assert.equal(ch[0].time.getUTCFullYear(), 2011)

    const p = await rac.getChapterDetails('/category/uncharted/', '/uncharted-1-2011/')
    assert.deepEqual(p.pages, ['https://cdn.example/1.jpg', 'https://cdn.example/2.jpg'])

    const sections = []
    await rac.getHomePageSections(x => sections.push(x))
    assert.ok(sections.some(x => x.id === 'popular' && x.items.length === 1))

    override = '<html><title>Just a moment...</title></html>'
    await assert.rejects(rac.getMangaDetails('/category/uncharted/'), /site check/)
    override = undefined; status = 403
    await assert.rejects(rac.getMangaDetails('/category/uncharted/'), /site check/)
    console.log('ReadAllComics offline tests passed')
})().catch(e => { console.error(e); process.exit(1) })
