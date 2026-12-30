// Pure helpers for ReadComicOnline (readcomicsonline.ru). Paperback-specific APIs live in ReadComicOnline.ts.
export const BASE_URL = 'https://readcomicsonline.ru'

export const STATUS_OPTIONS: ReadonlyArray<readonly [label: string, id: string]> = [['Ongoing', '1'], ['Completed', '2']]
export const TYPE_OPTIONS: ReadonlyArray<readonly [label: string, id: string]> = [
    ['DC Comics', '1'], ['Marvel Comics', '2'], ['Other Comics', '3'],
]

export const PUBLISHERS: ReadonlyArray<readonly [name: string, id: string, slug: string]> = [
    ['215 Ink', '75', '215-ink'],
    ['451', '58', '451'],
    ['AAM-Markosia', '70', 'aam-markosia'],
    ['Ablaze', '94', 'ablaze'],
    ['Abstract Studio', '76', 'abstract-studio'],
    ['Action Lab', '53', 'action-lab'],
    ['Aftershock Comics', '51', 'aftershock-comics'],
    ['Ahoy Comics', '90', 'Ahoy'],
    ['Albatross', '77', 'albatross'],
    ['Alien Books', '111', 'alien-books'],
    ['Alterna Comics', '84', 'alterna'],
    ['American Gothic Press', '73', 'american-gothic'],
    ['American Mythology', '54', 'american-mythology'],
    ['Amryl Entertainment', '89', 'amryl'],
    ['Antartic Press', '52', 'antartic-press'],
    ['Archie', '40', 'archie'],
    ['ARH Comix', '78', 'arh-comix'],
    ['Aspen', '72', 'aspen'],
    ['Avatar Press', '67', 'avatar-press'],
    ['AWA Studios', '101', 'upshot'],
    ['Bad Idea', '113', 'bad-idea'],
    ['Benitez', '86', 'benitez'],
    ['Black Mask', '59', 'black-mask'],
    ['Black Panel Press', '105', 'black-press'],
    ['Bongo', '63', 'bongo'],
    ['Boom Studios', '35', 'boom-studios'],
    ['Boundless', '66', 'boundless'],
    ['BroadSword Comics', '69', 'broadsword-comics'],
    ['Bubble', '65', 'bubble'],
    ['Chapterhouse Comics', '60', 'chapterhouse-comics'],
    ['Coffin Comics', '92', 'coffin-comics'],
    ['Comics Experience', '83', 'ce'],
    ['Darby Pop', '42', 'darby-pop'],
    ['Dark Horse', '38', 'dark-horse'],
    ['DC Comics', '33', 'dc-comics'],
    ['Devils Due', '50', 'devils-due'],
    ['DSTLRY', '109', 'DSTLRY'],
    ['Dynamite', '36', 'dynamite'],
    ['Europe Comics', '95', 'europe-comics'],
    ['Fantagraphics', '71', 'fantagraphics'],
    ['First Second', '108', 'firstsecond'],
    ['Graphic India', '41', 'graphic-india'],
    ['Heavy Metal', '62', 'heavy-metal'],
    ['Hermes Press', '57', 'hermes-press'],
    ['Humanoids', '96', 'humanoids'],
    ['Icon Comics', '44', 'icon-comics'],
    ['IDW', '39', 'idw'],
    ['Ignition Press', '112', 'ignitionpress'],
    ['Image Comics', '47', 'image-comics'],
    ['Inverse', '103', 'inverse'],
    ['Joe Books', '81', 'joe-books'],
    ['Legendary Comics', '79', 'legendary-comics'],
    ['Lion Forge', '85', 'lion-force'],
    ['MAD', '82', 'mad'],
    ['Mad Cave', '91', 'mad-cave'],
    ['Magnetic Press', '93', 'magneticpress'],
    ['Marvel Comics', '34', 'marvel-comics'],
    ['Monkeybrain', '80', 'monkeybrain'],
    ['One Shots & TPBs', '17', 'one-shot'],
    ['Oni Press', '43', 'oni-press'],
    ['Rebellion', '37', 'rebellion'],
    ['Red 5', '61', 'red-5'],
    ['SAF Comics', '99', 'saf'],
    ['Scholastic', '100', 'scholastic'],
    ['Scout Comics', '106', 'scout'],
    ['Soleil', '98', 'soleil'],
    ['Source Point Press', '107', 'source-point'],
    ['Space Goat Productions', '68', 'space-goat'],
    ['Storm King', '87', 'storm-king'],
    ['Stranger Comics', '102', 'strangercomics'],
    ['Sucker', '88', 'sucker'],
    ['TKO', '97', 'tko'],
    ['Top Cow', '56', 'top-cow'],
    ['Top Shelf', '64', 'top-shelf'],
    ['Udon', '46', 'udon'],
    ['United Plankton', '45', 'united-plankton'],
    ['Valiant', '48', 'valiant'],
    ['Vault', '74', 'vault'],
    ['Vertigo', '49', 'vertigo'],
    ['Virus', '104', 'virus'],
    ['Yen Press', '110', 'yenpress'],
    ['Zenescope', '55', 'zenescope'],
]

/** Turns a site link into a root-relative path. Accepts readcomicsonline.ru and www. */
export function sitePath(value: string): string {
    const v = value.trim()
    if (!v || /^(javascript|data):/i.test(v)) throw new Error('ReadComicOnline returned an invalid link')
    if (v.startsWith('/') && !v.startsWith('//')) return v
    const m = /^(?:https?:)?\/\/([^/?#]+)([^#]*)/i.exec(v)
    if (!m) return `/${v}`
    if (m[1]!.toLowerCase().replace(/^www\./, '') !== 'readcomicsonline.ru') throw new Error('ReadComicOnline returned a link outside its website')
    return m[2] || '/'
}

export function absoluteUrl(path: string): string {
    return /^https?:\/\//i.test(path) ? path : `${BASE_URL}${sitePath(path)}`
}

/** Image links may live on the site's CDN host, so any http(s) host is accepted here. */
export function imageUrl(value: string | undefined): string | undefined {
    const v = value?.trim()
    if (!v || /^(data|javascript):/i.test(v)) return undefined
    if (v.startsWith('//')) return `https:${v}`
    if (/^https?:\/\//i.test(v)) return v
    return `${BASE_URL}${v.startsWith('/') ? '' : '/'}${v}`
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** "d MMM yyyy", as in "5 Mar 2026". */
export function parseDate(value: string): Date | undefined {
    const m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(value.trim())
    if (!m) return undefined
    const month = MONTHS.indexOf(m[2]!.toLowerCase())
    if (month < 0) return undefined
    return new Date(Date.UTC(Number(m[3]), month, Number(m[1])))
}

/** "#12" or "#12.5" -> number. */
export function parseChapterNumber(value: string): number | undefined {
    const n = Number(value.replace(/^#/, '').trim())
    return value.trim() && Number.isFinite(n) ? n : undefined
}

export function findPublisher(tagId: string): readonly [string, string, string] | undefined {
    const name = tagId.replace(/^publisher\./, '')
    return PUBLISHERS.find(p => p[0] === name)
}

/** A Cloudflare interstitial instead of the real page. */
export function looksLikeChallenge(html: string): boolean {
    return /<title>\s*Just a moment|challenge-error-text|cf-chl-|Enable JavaScript and cookies to continue/i.test(html)
}
