// Generates the 192x192 GlobalComix icon.png as raw bytes on stdout.
// Run: node make-icon.js > icon.png
// Original artwork (plain shapes, no site assets); stored as code because this
// repo is pushed to through a text-only API.
'use strict'
const zlib = require('node:zlib')

const W = 192, H = 192
const BG = [232, 67, 45]     // brand-ish red
const FG = [255, 255, 255]   // white letters
const px = Buffer.alloc(W * H * 4)
for (let i = 0; i < W * H; i++) {
    px[i * 4] = BG[0]; px[i * 4 + 1] = BG[1]; px[i * 4 + 2] = BG[2]; px[i * 4 + 3] = 255
}

// Draw a filled rectangle of color c. 5px "pixel" blocks, letter grid 5 wide x 7 tall.
function rect(x0, y0, w, h, c) {
    for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
            const o = (y * W + x) * 4
            px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255
        }
    }
}
const S = 5 // block size
// Letter bitmaps (5x7)
const G = ['01110','10001','10000','10111','10001','10001','01110']
const C = ['01110','10001','10001','10001','10001','10001','01110']
function drawLetter(rows, x0, y0) {
    rows.forEach((row, ry) => {
        for (let rx = 0; rx < row.length; rx++) {
            if (row[rx] === '1') rect(x0 + rx * S, y0 + ry * S, S, S, FG)
        }
    })
}
// Centered: letters are 25px wide, 35px tall; gap 10px; total 60px wide.
drawLetter(G, 46, 78)
drawLetter(C, 116, 78)

// PNG encoding
const crcTable = []
for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
}
function crc32(buf) {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4)
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0 // 8-bit RGBA
const raw = Buffer.alloc(H * (1 + W * 4))
for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0 // filter: none
    px.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4)
}
const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
])
process.stdout.write(png)
