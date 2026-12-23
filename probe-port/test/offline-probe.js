const assert = require('node:assert/strict')
const zlib = require('node:zlib')
const fs = require('node:fs')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { RuntimeProbe } = require('../tmp/RuntimeProbe/RuntimeProbe')
const { inflateRaw } = require('../tmp/RuntimeProbe/shared/inflate')
const { extractComicPages, buildStoredZip, bytesToBase64, base64ToBytes, detectArchiveFormat, crc32 } = require('../tmp/RuntimeProbe/shared/archive')
const { RED_PNG_B64, GREEN_PNG_B64, BLUE_PNG_B64 } = require('../tmp/RuntimeProbe/testPages')

function buildZipDeflated(files, compress) {
    const parts = [], central = []
    let offset = 0
    for (const f of files) {
        const name = Buffer.from(f.name, 'ascii')
        const extraLocal = Buffer.from([0x99, 0x88])
        const raw = compress ? zlib.deflateRawSync(f.data, { level: compress === true ? 6 : 1 }) : f.data
        const method = compress ? 8 : 0
        const crc = crc32(f.data)
        const lh = Buffer.alloc(30)
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(method, 8)
        lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(raw.length, 18); lh.writeUInt32LE(f.data.length, 22)
        lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(extraLocal.length, 28)
        parts.push(Buffer.concat([lh, name, extraLocal, raw]))

        const ch = Buffer.alloc(46)
        ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10)
        ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(raw.length, 20); ch.writeUInt32LE(f.data.length, 24)
        ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42)
        central.push(Buffer.concat([ch, name]))
        offset += lh.length + name.length + extraLocal.length + raw.length
    }
    const cd = Buffer.concat(central)
    const e = Buffer.alloc(22)
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10)
    e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16)
    return new Uint8Array(Buffer.concat([...parts, cd, e]))
}

async function main() {
    const rand = Buffer.from(require('node:crypto').randomBytes(180000))
    const mixed = Buffer.concat([Buffer.from('abc123'.repeat(4000)), rand.subarray(0, 50000)])
    for (const data of [Buffer.from('short'), Buffer.from('A'.repeat(50000)), mixed, rand]) {
        for (const level of [0, 1, 6, 9]) {
            const comp = zlib.deflateRawSync(data, { level })
            const out = inflateRaw(new Uint8Array(comp), data.length)
            assert.equal(Buffer.compare(Buffer.from(out), data), 0, `inflate mismatch level=${level} len=${data.length}`)
        }
    }

    const pngBytes = base64ToBytes(RED_PNG_B64)
    assert.equal(bytesToBase64(pngBytes), RED_PNG_B64)

    for (const comp of [false, true, 1]) {
        const zip = buildZipDeflated([
            { name: 'ComicInfo.xml', data: Buffer.from('<xml/>') },
            { name: '__MACOSX/._2.png', data: Buffer.from('junk') },
            { name: 'p/10.png', data: Buffer.from(BLUE_PNG_B64, 'base64') },
            { name: 'p/1.png', data: Buffer.from(RED_PNG_B64, 'base64') },
            { name: 'p/2.png', data: Buffer.from(GREEN_PNG_B64, 'base64') },
        ], comp)
        assert.equal(detectArchiveFormat(zip), 'zip')
        const pages = extractComicPages(zip)
        assert.deepEqual(pages.map(p => p.name), ['p/1.png', 'p/2.png', 'p/10.png'])
        assert.equal(bytesToBase64(pages[2].bytes), BLUE_PNG_B64)
        assert.equal(bytesToBase64(pages[0].bytes), RED_PNG_B64)
    }

    if (process.env.PY_ZIP) {
        const zb = new Uint8Array(fs.readFileSync(process.env.PY_ZIP))
        const pages = extractComicPages(zb)
        assert.deepEqual(pages.map(p => p.name), ['001.png', '002.png', '010.png'])
        assert.equal(bytesToBase64(pages[1].bytes), GREEN_PNG_B64)
    }

    const src = new RuntimeProbe(cheerio)
    const cbz = buildStoredZip([{ name: '2.png', data: base64ToBytes(GREEN_PNG_B64) }, { name: '1.png', data: base64ToBytes(RED_PNG_B64) }])
    src.requestManager.schedule = async () => {
        const raw = { length: cbz.length, toString() { return '' } }
        for (let i = 0; i < cbz.length; i++) raw[i] = cbz[i]
        return { status: 200, data: '', rawData: raw }
    }
    const chs = await src.getChapters('https://example.test/test.cbz')
    assert.equal(chs.length, 3)

    await assert.rejects(() => src.getChapterDetails('builtin', 'A-diag'), e => e.message.includes('selfCbzOK') && e.message.includes('pages=3'))
    const builtPages = await src.getChapterDetails('builtin', 'B-pages')
    assert.equal(builtPages.pages.length, 3)
    assert.equal(builtPages.pages[0].replace(/^data:image\/png;base64,/, ''), RED_PNG_B64)
    assert.equal(builtPages.pages[1].replace(/^data:image\/png;base64,/, ''), GREEN_PNG_B64)
    assert.equal(builtPages.pages[2].replace(/^data:image\/png;base64,/, ''), BLUE_PNG_B64)

    const remotePages = await src.getChapterDetails('https://example.test/test.cbz', 'C-remote:https://example.test/test.cbz')
    assert.equal(remotePages.pages.length, 2)
    assert.equal(remotePages.pages[0].replace(/^data:image\/png;base64,/, ''), RED_PNG_B64)

    console.log('offline-probe: all CBZ/DEFLATE tests passed')
}
main().catch(e => { console.error(e); process.exit(1) })
