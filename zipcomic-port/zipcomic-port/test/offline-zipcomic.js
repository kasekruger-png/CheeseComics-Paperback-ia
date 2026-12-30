// ZipComic tests use local HTML fixtures written from the Mihon source's selectors; they do NOT contact zipcomic.com.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { ZipComic, ZipComicInfo } = require('../tmp/ZipComic/ZipComic')
const { sitePath, parseRelativeDate, chapterNumber, GENRES } = require('../tmp/ZipComic/parser')

const zip = new ZipComic(cheerio)
const calls = []
const list = `<div class="block-content"><div class="row push-50-t"><img src="/img/batman.jpg"><h3><a href="https://www.zipcomic.com/batman-2016">Batman (2016)</a></h3></div>
<div class="row push-50-t"><h3>no link</h3></div></div><ul class="pagination"><li>1</li><li class="active"><a>2</a></li><li><a href="?p=3">3</a></li></ul>`
const detail = `<div class="block-content"><div class="col-md-3"><img src="/img/b.jpg"></div>
<div class="col-md-9"><h1>Batman (2016)</h1>
<div><strong>Other names:</strong> <span>Batman Rebirth</span></div>
<div><strong>Status:</strong> <span>Ongoing</span></div>
<div><strong>Author:</strong> <a>Tom King</a>, <a>Scott Snyder</a></div>
<div><strong>Artis:</strong> <a>David Finch</a></div>
<div><strong>Genre:</strong> <a>Superhero</a> <a>Action</a></div>
<div class="push-10-t">The Dark Knight returns.</div></div>
<table><tr><td><a href="/batman-2016-issue-1">Batman Issue #1</a></td><td>2 years ago</td></tr>
<tr><td><a href="/batman-2016-issue-2">Batman Issue #2</a></td><td>an hour ago</td></tr></table></div>`
const chapter = `<div id="images"><img src="https://img.zipcomic.com/1.jpg"><img src="https://img.zipcomic.com/2.jpg"><img src="https://img.zipcomic.com/2.jpg"></div>`
let status = 200
zip.requestManager.schedule = async ({ url }) => {
    calls.push(url)
    let data = list
    if (url.includes('issue-')) data = chapter
    else if (url.endsWith('/batman-2016')) data = detail
    return { status, data }
}

;(async () => {
    assert.ok(ZipComicInfo.intents & 16)
    assert.equal(GENRES.length, 50)
    assert.equal(sitePath('https://zipcomic.com/a/b?x=1'), '/a/b?x=1')
    const now = new Date('2026-12-20T00:00:00Z')
    assert.equal(parseRelativeDate('an hour ago', now).toISOString(), '2026-12-19T23:00:00.000Z')
    assert.equal(parseRelativeDate('2 years ago', now).getTime(), now.getTime() - 2 * 365 * 86400000)
    assert.equal(parseRelativeDate('yesterday', now), undefined)
    assert.equal(chapterNumber('Batman Issue #12.5'), 12.5)

    const r = await zip.getSearchResults({ title: 'Batman', includedTags: [], parameters: {} }, {})
    assert.equal(r.results.length, 1)
    assert.equal(r.results[0].mangaId, '/batman-2016')
    assert.deepEqual(r.metadata, { page: 2 })
    assert.ok(calls.at(-1).endsWith('/search?kwd=Batman&p=1'))
    await zip.getSearchResults({ title: '', includedTags: [{ id: 'status.ongoing', label: 'x' }, { id: 'genre.horror', label: 'y' }], parameters: {} }, { page: 3 })
    assert.ok(calls.at(-1).endsWith('/search?status=ongoing&genre=horror&p=3'), calls.at(-1))
    await zip.getSearchResults({ title: '', includedTags: [], parameters: {} }, {})
    assert.ok(calls.at(-1).endsWith('/status/ongoing?p=1'))

    const d = await zip.getMangaDetails('/batman-2016')
    assert.deepEqual(d.mangaInfo.titles, ['Batman (2016)', 'Batman Rebirth'])
    assert.equal(d.mangaInfo.author, 'Tom King, Scott Snyder')
    assert.equal(d.mangaInfo.artist, 'David Finch')
    assert.equal(d.mangaInfo.status, 'Ongoing')
    assert.equal(d.mangaInfo.desc, 'The Dark Knight returns.')
    assert.equal(d.mangaInfo.tags[0].tags.length, 2)

    const ch = await zip.getChapters('/batman-2016')
    assert.equal(ch.length, 2)
    assert.equal(ch[1].chapNum, 2)
    assert.ok(ch[1].sortingIndex > ch[0].sortingIndex, 'newer issue must have higher sortingIndex')
    assert.ok(ch[1].time > ch[0].time)

    const p = await zip.getChapterDetails('/batman-2016', '/batman-2016-issue-1')
    assert.deepEqual(p.pages, ['https://img.zipcomic.com/1.jpg', 'https://img.zipcomic.com/2.jpg'])

    const sections = []
    await zip.getHomePageSections(s => sections.push(s))
    assert.ok(sections.some(s => s.id === 'ongoing' && s.items.length === 1))
    const more = await zip.getViewMoreItems('completed', { page: 2 })
    assert.ok(calls.at(-1).endsWith('/status/completed?p=2'))
    assert.deepEqual(more.metadata, { page: 3 })

    status = 403
    await assert.rejects(zip.getMangaDetails('/batman-2016'), /site check/)
    console.log('ZipComic offline tests passed')
})().catch(e => { console.error(e); process.exit(1) })
