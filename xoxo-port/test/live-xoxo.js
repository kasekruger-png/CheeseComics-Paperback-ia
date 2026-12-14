// Live smoke test for the XOXO Comics source. Does not download or store comic images.
const cheerio = require('cheerio')
const base = 'https://xoxocomic.com'
const paths = [
  { name: 'homepage', path: '/' },
  { name: 'popular', path: '/hot-comic' },
  { name: 'latest', path: '/comic-update?page=1' },
  { name: 'search', path: '/search-comic?keyword=Batman&page=1' },
  { name: 'genres', path: '/comic-list' },
]
async function get(path) {
  const response = await fetch(new URL(path, base), {
    redirect: 'follow',
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; PaperbackSourceHealthCheck/1.0)',
      'accept': 'text/html,application/xhtml+xml',
      'accept-language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(20000),
  })
  return { status: response.status, url: response.url, html: await response.text() }
}
;(async () => {
  const pages = {}
  for (const item of paths) {
    try {
      const result = await get(item.path)
      const $ = cheerio.load(result.html)
      const count = item.name === 'latest'
        ? $('li.row h3 a').length
        : item.name === 'genres'
          ? $('.genres h2:contains("Genres") + ul.nav li a').length
          : $('div.items div.item h3 a').length
      pages[item.name] = { status: result.status, url: result.url, count, title: $('title').text().trim() }
      console.log(JSON.stringify({ name: item.name, ...pages[item.name] }))
    } catch (error) {
      pages[item.name] = { error: String(error) }
      console.log(JSON.stringify({ name: item.name, error: String(error) }))
    }
  }
  const errors = []
  for (const item of paths) {
    const result = pages[item.name]
    if (!result || result.status !== 200) errors.push(item.name + ': HTTP ' + (result?.status ?? 'no response'))
    if (item.name !== 'genres' && !result?.count) errors.push(item.name + ': no comic cards matched expected selectors')
    if (item.name === 'genres' && !result?.count) errors.push('genres: no genre links matched expected selector')
  }
  try {
    const listPage = await get('/comic-update?page=1')
    const list$ = cheerio.load(listPage.html)
    const href = list$('li.row h3 a').first().attr('href')
    if (!href) {
      errors.push('latest: cannot locate a series link for details/chapters test')
    } else {
      const detailPath = new URL(href, base).pathname
      const detail = await get(detailPath)
      const detail$ = cheerio.load(detail.html)
      const title = detail$('h1.title-detail').first().text().trim()
      const chapters = detail$('div.list-chapter li.row:not(.heading) a').map((_, el) => detail$(el).attr('href')).get().filter(Boolean)
      console.log(JSON.stringify({ name: 'detail', status: detail.status, path: detailPath, title, chapters: chapters.length }))
      if (detail.status !== 200) errors.push('detail: HTTP ' + detail.status)
      if (!title) errors.push('detail: h1.title-detail selector returned no title')
      if (!chapters.length) errors.push('detail: chapter selector returned no chapters')
      if (chapters.length) {
        const chapterPath = new URL(chapters[0], base).pathname.replace(/\/$/, '') + '/all'
        const chapter = await get(chapterPath)
        const chapter$ = cheerio.load(chapter.html)
        const images = chapter$('div.page-chapter > img, li.blocks-gallery-item img').length
        console.log(JSON.stringify({ name: 'chapter', status: chapter.status, path: chapterPath, images }))
        if (chapter.status !== 200) errors.push('chapter: HTTP ' + chapter.status)
        if (!images) errors.push('chapter: no page image elements matched expected selector')
      }
    }
  } catch (error) {
    errors.push('detail/chapter probe: ' + String(error))
  }
  if (errors.length) {
    console.error('XOXO live smoke test failed:', errors.join('; '))
    process.exitCode = 1
  } else {
    console.log('XOXO live smoke test passed')
  }
})().catch(error => {
  console.error(error)
  process.exitCode = 1
})
