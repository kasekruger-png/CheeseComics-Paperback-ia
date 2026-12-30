// Reusable ZIP/CBZ inspection and extraction. Supports stored (0) and deflate (8) entries.
import { inflateRaw } from './inflate'
import { isHiddenOrMetadata, naturalCompare } from './page-order'
import { mimeForImageName, validateImageBytes } from './image-validation'

export const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024 // 200 MB
export const MAX_ARCHIVE_ENTRIES = 2000
export const MAX_PAGE_BYTES = 50 * 1024 * 1024 // 50 MB per page

export interface ArchivePage {
    name: string
    mimeType: string
    bytes: Uint8Array
}

export function detectArchiveFormat(bytes: Uint8Array): 'zip' | 'rar' | 'pdf' | 'unknown' {
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5 || bytes[2] === 7) && bytes[3] === (bytes[2] === 3 ? 4 : bytes[2] === 5 ? 6 : 8)) return 'zip'
    if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) return 'rar'
    if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf'
    return 'unknown'
}

function u16(b: Uint8Array, o: number): number { return (b[o] | (b[o + 1] << 8)) & 0xffff }
function u32(b: Uint8Array, o: number): number { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 }

function asciiName(bytes: Uint8Array, start: number, len: number): string {
    let out = ''
    for (let i = 0; i < len; i++) out += String.fromCharCode(bytes[start + i])
    return out
}

export interface ZipEntryMeta { name: string; method: number; compSize: number; uncompSize: number; localOffset: number }

export function listZipEntries(bytes: Uint8Array): ZipEntryMeta[] {
    if (!bytes || bytes.length === 0) throw new Error('Archive is empty (0 bytes)')
    if (bytes.length > MAX_ARCHIVE_BYTES) throw new Error(`Archive exceeds maximum supported size (${bytes.length} bytes)`)
    if (detectArchiveFormat(bytes) !== 'zip') throw new Error('Not a ZIP/CBZ file (bad signature)')
    const maxScan = Math.max(0, bytes.length - 65557)
    let eocd = -1
    for (let i = bytes.length - 22; i >= maxScan; i--) {
        if (u32(bytes, i) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) throw new Error('ZIP end-of-central-directory not found (truncated download?)')
    const total = u16(bytes, eocd + 10)
    if (total > MAX_ARCHIVE_ENTRIES) throw new Error(`Archive has too many entries (${total} > ${MAX_ARCHIVE_ENTRIES})`)
    let p = u32(bytes, eocd + 16)
    const entries: ZipEntryMeta[] = []
    for (let i = 0; i < total; i++) {
        if (p < 0 || p + 46 > bytes.length) throw new Error('Corrupt ZIP central directory offset')
        if (u32(bytes, p) !== 0x02014b50) throw new Error('Corrupt ZIP central directory header')
        const method = u16(bytes, p + 10)
        const compSize = u32(bytes, p + 20)
        const uncompSize = u32(bytes, p + 24)
        const nLen = u16(bytes, p + 28)
        const eLen = u16(bytes, p + 30)
        const cLen = u16(bytes, p + 32)
        const localOffset = u32(bytes, p + 42)
        if (p + 46 + nLen > bytes.length) throw new Error('Truncated ZIP central directory entry')
        const name = asciiName(bytes, p + 46, nLen)
        entries.push({ name, method, compSize, uncompSize, localOffset })
        p += 46 + nLen + eLen + cLen
    }
    return entries
}

function extractEntry(bytes: Uint8Array, entry: ZipEntryMeta): Uint8Array {
    if (entry.localOffset < 0 || entry.localOffset + 30 > bytes.length) throw new Error('Corrupt ZIP local header offset')
    if (u32(bytes, entry.localOffset) !== 0x04034b50) throw new Error('Corrupt ZIP local header')
    if (entry.uncompSize > MAX_PAGE_BYTES) throw new Error(`Archive entry exceeds max page size (${entry.uncompSize} bytes)`)
    const nLen = u16(bytes, entry.localOffset + 26)
    const eLen = u16(bytes, entry.localOffset + 28)
    const dataStart = entry.localOffset + 30 + nLen + eLen
    if (dataStart + entry.compSize > bytes.length) throw new Error('Truncated archive entry data')
    const raw = bytes.subarray(dataStart, dataStart + entry.compSize)
    if (raw.length !== entry.compSize) throw new Error('Truncated archive entry data')
    if (entry.method === 0) return raw
    if (entry.method === 8) return inflateRaw(raw, entry.uncompSize)
    throw new Error(`Unsupported ZIP compression method ${entry.method}`)
}

/** Extracts image pages, skipping ComicInfo.xml, hidden files and __MACOSX, sorted naturally, and validates image headers. */
export function extractComicPages(bytes: Uint8Array): ArchivePage[] {
    if (!bytes || bytes.length === 0) throw new Error('Archive is empty (0 bytes)')
    const format = detectArchiveFormat(bytes)
    if (format !== 'zip') throw new Error(`Unsupported comic format '${format}' — this proof of concept handles CBZ/ZIP only`)
    const entries = listZipEntries(bytes).filter(e =>
        !e.name.endsWith('/') && !isHiddenOrMetadata(e.name) && mimeForImageName(e.name) !== undefined
    )
    if (!entries.length) throw new Error('Archive contained no supported page images (.jpg/.jpeg/.png/.webp/.gif)')
    entries.sort((a, b) => naturalCompare(a.name, b.name))
    const pages: ArchivePage[] = []
    for (const e of entries) {
        const expectedMime = mimeForImageName(e.name)!
        const b = extractEntry(bytes, e)
        if (b.length === 0) continue
        const check = validateImageBytes(b, expectedMime)
        if (!check.valid) {
            throw new Error(`Invalid image data for '${e.name}': ${check.reason}`)
        }
        pages.push({ name: e.name, mimeType: check.detectedMime ?? expectedMime, bytes: b })
    }
    if (!pages.length) throw new Error('Archive page images were empty or missing')
    return pages
}

const CRC_TABLE: number[] = (() => {
    const t: number[] = []
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        t[n] = c >>> 0
    }
    return t
})()

export function crc32(data: Uint8Array): number {
    let c = 0xffffffff
    for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
}

/** Builds a valid stored (method 0) ZIP/CBZ in memory — used to create a self-contained authorized test CBZ. */
export function buildStoredZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
    const parts: Uint8Array[] = []
    const centralParts: Uint8Array[] = []
    let offset = 0
    for (const f of files) {
        const nameBytes = new Uint8Array(f.name.length)
        for (let i = 0; i < f.name.length; i++) nameBytes[i] = f.name.charCodeAt(i) & 0x7f
        const crc = crc32(f.data)

        const lh = new Uint8Array(30)
        const ls16 = (o: number, v: number) => { lh[o] = v & 255; lh[o + 1] = (v >>> 8) & 255 }
        const ls32 = (o: number, v: number) => { lh[o] = v & 255; lh[o + 1] = (v >>> 8) & 255; lh[o + 2] = (v >>> 16) & 255; lh[o + 3] = (v >>> 24) & 255 }
        ls32(0, 0x04034b50); ls16(4, 20); ls16(6, 0); ls16(8, 0); ls16(10, 0); ls16(12, 0)
        ls32(14, crc); ls32(18, f.data.length); ls32(22, f.data.length); ls16(26, nameBytes.length); ls16(28, 0)
        const local = new Uint8Array(30 + nameBytes.length + f.data.length)
        local.set(lh, 0); local.set(nameBytes, 30); local.set(f.data, 30 + nameBytes.length)

        const ch = new Uint8Array(46)
        const cs16 = (o: number, v: number) => { ch[o] = v & 255; ch[o + 1] = (v >>> 8) & 255 }
        const cs32 = (o: number, v: number) => { ch[o] = v & 255; ch[o + 1] = (v >>> 8) & 255; ch[o + 2] = (v >>> 16) & 255; ch[o + 3] = (v >>> 24) & 255 }
        cs32(0, 0x02014b50); cs16(4, 20); cs16(6, 20); cs16(8, 0); cs16(10, 0); cs16(12, 0); cs16(14, 0)
        cs32(16, crc); cs32(20, f.data.length); cs32(24, f.data.length)
        cs16(28, nameBytes.length); cs16(30, 0); cs16(32, 0); cs16(34, 0); cs16(36, 0); cs32(38, 0); cs32(42, offset)
        const centralEntry = new Uint8Array(46 + nameBytes.length)
        centralEntry.set(ch, 0); centralEntry.set(nameBytes, 46)

        parts.push(local)
        centralParts.push(centralEntry)
        offset += local.length
    }
    const cdSize = centralParts.reduce((sum, c) => sum + c.length, 0)
    const out = new Uint8Array(offset + cdSize + 22)
    let pos = 0
    for (const c of parts) { out.set(c, pos); pos += c.length }
    for (const c of centralParts) { out.set(c, pos); pos += c.length }
    const e = out.subarray(pos, pos + 22)
    e[0] = 0x50; e[1] = 0x4b; e[2] = 0x05; e[3] = 0x06
    e[8] = files.length & 255; e[10] = files.length & 255
    e[12] = cdSize & 255; e[13] = (cdSize >>> 8) & 255; e[14] = (cdSize >>> 16) & 255; e[15] = (cdSize >>> 24) & 255
    e[16] = offset & 255; e[17] = (offset >>> 8) & 255; e[18] = (offset >>> 16) & 255; e[19] = (offset >>> 24) & 255
    return out
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
export function bytesToBase64(bytes: Uint8Array): string {
    let out = ''
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
        out += B64_CHARS[b0 >> 2] + B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)] + (i + 1 < bytes.length ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=') + (i + 2 < bytes.length ? B64_CHARS[b2 & 63] : '=')
    }
    return out
}

export function base64ToBytes(b64: string): Uint8Array {
    const clean = b64.replace(/[^A-Za-z0-9+/]/g, '')
    const out = new Uint8Array(Math.floor(clean.length * 3 / 4))
    let o = 0
    for (let i = 0; i + 1 < clean.length && o < out.length; i += 4) {
        const c2 = clean[i + 2] ? B64_CHARS.indexOf(clean[i + 2]) : 0
        const c3 = clean[i + 3] ? B64_CHARS.indexOf(clean[i + 3]) : 0
        const n = (B64_CHARS.indexOf(clean[i]) << 18) | (B64_CHARS.indexOf(clean[i + 1]) << 12) | (c2 << 6) | c3
        out[o++] = (n >>> 16) & 255
        if (clean[i + 2] && o < out.length) out[o++] = (n >>> 8) & 255
        if (clean[i + 3] && o < out.length) out[o++] = n & 255
    }
    return out
}
