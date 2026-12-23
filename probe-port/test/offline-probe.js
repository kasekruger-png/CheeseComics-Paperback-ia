const assert = require('node:assert/strict')
require('@paperback/runtime-polyfills')
const cheerio = require('cheerio')
const { RuntimeProbe } = require('../tmp/RuntimeProbe/RuntimeProbe')

async function main() {
    const src = new RuntimeProbe(cheerio)
    src.requestManager.schedule = async () => ({
        status: 200,
        data: 'PNG\x89data',
        rawData: { length: 4, 0: 137, 1: 80, 2: 78, 3: 71, toString() { return 'PNG' } },
    })
    const chs = await src.getChapters('probe')
    assert.equal(chs.length, 2)
    const render = await src.getChapterDetails('probe', 'render-test')
    assert.equal(render.pages.length, 1)
    assert.ok(render.pages[0].startsWith('data:image/png;base64,'))
    await assert.rejects(
        () => src.getChapterDetails('probe', 'diag'),
        (e) => {
            assert.ok(e.message.includes('PROBE_RESULTS'))
            assert.ok(e.message.includes('WebAssembly='))
            assert.ok(e.message.includes('byteArrayLen=4'))
            return true
        }
    )
    console.log('offline-probe: all tests passed')
}
main().catch(e => { console.error(e); process.exit(1) })
