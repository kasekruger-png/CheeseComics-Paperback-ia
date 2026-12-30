// ReadComicOnline tests use local HTML fixtures written from the 2026 site markup (as documented in NOTICE);
// they do NOT contact readcomicsonline.ru.
const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { ReadComicOnline, ReadComicOnlineInfo } = require('../tmp/ReadComicOnline/ReadComicOnline')
const { sitePath, parseDate, parseChapterNumber, looksLikeChallenge, PUBLISHERS } = require('../tmp/ReadComicOnline/parser')

const rco = new ReadComicOnline(cheerio)
const calls = []
const list = `<div><div class="card"><div><img src="https://cdn.readcomicsonline.ru/cover/batman.jpg"></div><div><a class="line-clamp-2" href="/comic/batman-2016">Batman (2016)</a></div></div></div>
<a href="/comic-list?page=2">2</a>`
const search = `<a class="group" href="https://readcomicsonline.ru/comic/flash-2023"><img src="/cover/flash.jpg"><p>Flash (2023)</p></a><a href="?page=2">next</a>`
const detail = `<h1>Batman (2016)</h1><img src="https://cdn.readcomicsonline.ru/cover/batman.jpg"><span>Ongoing</span>
<p class="leading-relaxed">The Dark Knight.</p><a href="/comic-list/category/superhero">Superhero</a><a href="/comic-list/category/superhero">Superhero</a>
<a href="/comic/batman-2016/issue-2"><span class="text-brand-400">#2</span><span class="font-medium">The Rules</span><span class="text-xs text-slate-500">15 Feb 2026</span></a>
<a href="/comic/batman-2016/issue-1"><span class="text-brand-400">#1</span><span class="font-medium">Origins</span><span class="text-xs text-slate-500">1 Jan 2026</span></a>`
const chapter = `<img src="https://cdn.readcomicsonline.ru/chapters/1/1.jpg"><img src="https://cdn.readcomicsonline.ru/chapters/1/2.jpg"><img src="https://cdn.readcomicsonline.ru/chapters/1/2.jpg"><img src="/logo.png">`
let status = 200, override
rco.requestManager.schedule = async ({ url }) => {
    calls.push(url)
    if (override !== undefined) return { status, data: override }
    let data = ''
    if (url.includes('/advanced-search')) data = search
    else if (url.includes('/comic-list')) data = list
    else if (url.endsWith('/issue-1')) data = chapter
    else if (url.includes('/comic/batman-2016')) data = detail
    return { status, data }
}

;(async () => {
    assert.ok(ReadComicOnlineInfo.intents & 16)
    assert.equal(PUBLISHERS.length, 82)
    assert.equal(sitePath('https://www.readcomicsonline.ru/comic/a?x=1'), '/comic/a?x=1')
    assert.equal(parseDate('5 Mar 2026').getUTCMonth(), 2)
    assert.equal(parseChapterNumber('#12.5'), 12.5)
    assert.ok(looksLikeChallenge('<title>Just a moment...</title>'))

    const r = await rco.getSearchResults({ title: 'Flash', includedTags: [], parameters: {} }, {})
    assert.equal(r.results[0].mangaId, '/comic/flash-2023')
    assert.equal(r.results[0].title, 'Flash (2023)')
    assert.deepEqual(r.metadata, { page: 2 })
    assert.ok(calls.at(-1).endsWith('/advanced-search?name=Flash&page=1'))

    await rco.getSearchResults({ title: '', includedTags: [{ id: 'status.1', label: 'Ongoing' }, { id: 'publisher.DC Comics', label: 'DC Comics' }], parameters: {} }, {})
    assert.ok(calls.at(-1).endsWith('/advanced-search?name=&page=1&status_id=1&category=33'), calls.at(-1))
    const b = await rco.getSearchResults({ title: '', includedTags: [{ id: 'publisher.Marvel Comics', label: 'Marvel' }], parameters: {} }, { page: 1 })
    assert.ok(calls.at(-1).endsWith('/comic-list?sort=az&page=1&category=marvel-comics'), calls.at(-1))
    assert.equal(b.results[0].image, 'https://cdn.readcomicsonline.ru/cover/batman.jpg')
    assert.deepEqual(b.metadata, { page: 2 })

    const tags = await rco.getSearchTags()
    assert.deepEqual(tags.map(t => t.id), ['type', 'status', 'publisher'])

    const d = await rco.getMangaDetails('/comic/batman-2016')
    assert.equal(d.mangaInfo.titles[0], 'Batman (2016)')
    assert.equal(d.mangaInfo.status, 'Ongoing')
    assert.equal(d.mangaInfo.desc, 'The Dark Knight.')
    assert.equal(d.mangaInfo.tags[0].tags.length, 1)

    const ch = await rco.getChapters('/comic/batman-2016')
    assert.equal(ch.length, 2)
    assert.equal(ch[0].chapNum, 2)
    assert.equal(ch[0].name, 'The Rules')
    assert.ok(ch[0].sortingIndex > ch[1].sortingIndex)
    assert.equal(ch[1].time.getUTCDate(), 1)

    const p = await rco.getChapterDetails('/comic/batman-2016', '/comic/batman-2016/issue-1')
    assert.deepEqual(p.pages, ['https://cdn.readcomicsonline.ru/chapters/1/1.jpg', 'https://cdn.readcomicsonline.ru/chapters/1/2.jpg'])

    const sections = []
    await rco.getHomePageSections(s => sections.push(s))
    assert.ok(sections.some(s => s.id === 'popular' && s.items.length === 1))
    assert.ok(calls.some(u => u.includes('sort=views')) && calls.some(u => u.includes('sort=latest')))
    assert.ok(sections.some(s => s.id === 'marvel' && s.items.length === 1))
    assert.ok(sections.some(s => s.id === 'dc' && s.items.length === 1))
    assert.ok(calls.some(u => u.endsWith('/comic-list/category/marvel-comics?page=1')))
    assert.ok(calls.some(u => u.endsWith('/comic-list/category/dc-comics?page=1')))
    await rco.getViewMoreItems('dc', { page: 3 })
    assert.ok(calls.at(-1).endsWith('/comic-list/category/dc-comics?page=3'), calls.at(-1))

    override = '<html><title>Just a moment...</title></html>'
    await assert.rejects(rco.getMangaDetails('/comic/batman-2016'), /Cloudflare/)
    override = undefined; status = 403
    await assert.rejects(rco.getMangaDetails('/comic/batman-2016'), /Cloudflare/)
    console.log('ReadComicOnline offline tests passed')
})().catch(e => { console.error(e); process.exit(1) })
