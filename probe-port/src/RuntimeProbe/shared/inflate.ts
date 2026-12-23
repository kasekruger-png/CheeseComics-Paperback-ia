// Pure TypeScript RFC 1951 (raw DEFLATE) decompressor. No dependencies, no WASM.

class BitReader {
    private pos = 0
    private buf = 0
    private bits = 0
    constructor(private data: Uint8Array) {}
    read(n: number): number {
        while (this.bits < n) {
            if (this.pos >= this.data.length) throw new Error('Unexpected end of compressed data')
            this.buf = (this.buf | (this.data[this.pos++] << this.bits)) >>> 0
            this.bits += 8
        }
        const mask = n === 32 ? 0xffffffff : ((1 << n) - 1)
        const v = (this.buf >>> 0) & mask
        this.buf = this.buf >>> n
        this.bits -= n
        return v >>> 0
    }
    alignByte(): void {
        const drop = this.bits % 8
        this.buf = this.buf >>> drop
        this.bits -= drop
    }
}

interface HuffNode { count: number[]; symbol: number[] }

function buildHuffman(lengths: number[]): HuffNode {
    const maxBits = 15
    const count = new Array(maxBits + 1).fill(0)
    for (const l of lengths) if (l > 0) count[l]++
    const offs = new Array(maxBits + 1).fill(0)
    for (let i = 1; i < maxBits; i++) offs[i + 1] = offs[i] + count[i]
    const total = offs[15] + count[15]
    const symbol = new Array(Math.max(total, 1)).fill(0)
    lengths.forEach((l, sym) => { if (l > 0) symbol[offs[l]++] = sym })
    return { count, symbol }
}

function decodeSymbol(br: BitReader, h: HuffNode): number {
    let code = 0
    let first = 0
    let index = 0
    for (let len = 1; len <= 15; len++) {
        code |= br.read(1)
        const cnt = h.count[len]
        if (code - cnt < first) return h.symbol[index + (code - first)]
        index += cnt
        first = (first + cnt) << 1
        code <<= 1
    }
    throw new Error('Invalid Huffman code')
}

const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258]
const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0]
const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577]
const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13]
const CLEN_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]

export function inflateRaw(data: Uint8Array, expectedSize: number): Uint8Array {
    let out = new Uint8Array(Math.max(expectedSize, 1024))
    let outLen = 0
    const ensure = (extra: number) => {
        if (outLen + extra <= out.length) return
        let nextCap = Math.max(1024, out.length) * 2
        while (nextCap < outLen + extra) nextCap *= 2
        const next = new Uint8Array(nextCap)
        next.set(out.subarray(0, outLen))
        out = next
    }
    const push = (b: number) => { ensure(1); out[outLen++] = b }
    const writeMatch = (dist: number, len: number) => {
        if (dist < 1 || dist > outLen) throw new Error('Invalid back-reference distance')
        ensure(len)
        for (let i = 0; i < len; i++) { out[outLen] = out[outLen - dist]; outLen++ }
    }

    const br = new BitReader(data)
    let bfinal = 0
    while (bfinal !== 1) {
        bfinal = br.read(1)
        const btype = br.read(2)
        if (btype === 0) {
            br.alignByte()
            const len = br.read(16)
            const nlen = br.read(16)
            if (((len ^ 0xffff) & 0xffff) !== (nlen & 0xffff)) throw new Error('Stored block length check failed')
            for (let i = 0; i < len; i++) push(br.read(8))
        } else if (btype === 1 || btype === 2) {
            let lit: HuffNode, dist: HuffNode
            if (btype === 1) {
                const ll = new Array(288)
                for (let i = 0; i < 288; i++) ll[i] = i <= 143 ? 8 : i <= 255 ? 9 : i <= 279 ? 7 : 8
                lit = buildHuffman(ll)
                dist = buildHuffman(new Array(32).fill(5))
            } else {
                const hlit = br.read(5) + 257
                const hdist = br.read(5) + 1
                const hclen = br.read(4) + 4
                const cl = new Array(19).fill(0)
                for (let i = 0; i < hclen; i++) cl[CLEN_ORDER[i]] = br.read(3)
                const ch = buildHuffman(cl)
                const lengths: number[] = []
                while (lengths.length < hlit + hdist) {
                    const sym = decodeSymbol(br, ch)
                    if (sym < 16) lengths.push(sym)
                    else if (sym === 16) {
                        const prev = lengths[lengths.length - 1]
                        if (prev === undefined) throw new Error('Invalid repeat before any length')
                        const n = br.read(2) + 3
                        for (let i = 0; i < n; i++) lengths.push(prev)
                    } else if (sym === 17) {
                        const n = br.read(3) + 3
                        for (let i = 0; i < n; i++) lengths.push(0)
                    } else if (sym === 18) {
                        const n = br.read(7) + 11
                        for (let i = 0; i < n; i++) lengths.push(0)
                    } else throw new Error('Invalid code-length symbol')
                }
                lit = buildHuffman(lengths.slice(0, hlit))
                dist = buildHuffman(lengths.slice(hlit, hlit + hdist))
            }
            for (;;) {
                const sym = decodeSymbol(br, lit)
                if (sym < 256) push(sym)
                else if (sym === 256) break
                else {
                    const idx = sym - 257
                    if (idx >= LEN_BASE.length) throw new Error('Invalid length symbol')
                    const length = LEN_BASE[idx] + br.read(LEN_EXTRA[idx])
                    const dsym = decodeSymbol(br, dist)
                    if (dsym >= DIST_BASE.length) throw new Error('Invalid distance symbol')
                    const distVal = DIST_BASE[dsym] + br.read(DIST_EXTRA[dsym])
                    writeMatch(distVal, length)
                }
            }
        } else {
            throw new Error('Invalid DEFLATE block type 3')
        }
    }
    return out.slice(0, outLen)
}
