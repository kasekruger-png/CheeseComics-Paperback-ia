// Converts a Paperback Response into raw bytes without inventing APIs.
export function responseToBytes(resp: { data?: string; rawData?: any }): { bytes: Uint8Array | null; info: string } {
    const raw: any = (resp as any).rawData
    if (raw) {
        try {
            if (typeof (App as any).createByteArray === 'function') {
                const ba: Uint8Array = (App as any).createByteArray(raw)
                if (ba && ba.length > 0) return { bytes: new Uint8Array(ba), info: `via createByteArray(${ba.length})` }
            }
        } catch (e: any) {
            // fall through to manual copy
        }
        const len = Number(raw.length) || 0
        if (len > 0) {
            const u = new Uint8Array(len)
            for (let i = 0; i < len; i++) u[i] = Number(raw[i]) & 255
            return { bytes: u, info: `via rawData manual copy(${len})` }
        }
    }
    const d = resp.data
    if (typeof d === 'string' && d.length > 0) {
        let maxCode = 0
        for (let i = 0; i < Math.min(d.length, 4096); i++) maxCode = Math.max(maxCode, d.charCodeAt(i))
        if (maxCode <= 255) {
            const u = new Uint8Array(d.length)
            for (let i = 0; i < d.length; i++) u[i] = d.charCodeAt(i) & 255
            return { bytes: u, info: `via string charCodes(${u.length}, latin1-safe)` }
        }
        return { bytes: null, info: `string UTF-8 mangled (charCode up to ${maxCode}) — rawData unavailable` }
    }
    return { bytes: null, info: 'no rawData and empty data' }
}
