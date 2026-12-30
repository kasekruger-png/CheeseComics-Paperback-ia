// Generates the 192x192 YSK Comics icon.png as PNG bytes on stdout: node make-icon.js > icon.png
'use strict'
const zlib = require('node:zlib')
const W = 192, H = 192
const BG = [36, 78, 168]
const FG = [255, 255, 255]
const px = Buffer.alloc(W * H * 4)
for (let i = 0; i < W * H; i++) { px[i*4]=BG[0]; px[i*4+1]=BG[1]; px[i*4+2]=BG[2]; px[i*4+3]=255 }
function rect(x0, y0, w, h, c) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        const o = (y * W + x) * 4
        px[o] = c[0]; px[o+1] = c[1]; px[o+2] = c[2]; px[o+3] = 255
    }
}
const S = 5
const Y = ['10001','10001','01010','00100','00100','00100','00100']
const SLT = ['01111','10000','10000','01110','00001','00001','11110']
function drawLetter(rows, x0, y0) {
    rows.forEach((row, ry) => {
        for (let rx = 0; rx < row.length; rx++) if (row[rx] === '1') rect(x0 + rx * S, y0 + ry * S, S, S, FG)
    })
}
drawLetter(Y, 46, 78)
drawLetter(SLT, 116, 78)
const crcTable = []
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0 }
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4)
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
const raw = Buffer.alloc(H * (1 + W * 4))
for (let y = 0; y < H; y++) { raw[y * (1 + W * 4)] = 0; px.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4) }
process.stdout.write(Buffer.concat([
    Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
]))
