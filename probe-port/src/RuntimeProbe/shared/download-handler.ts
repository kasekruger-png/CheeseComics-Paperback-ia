// Converts a Paperback Response into raw bytes without inventing APIs.
export function sanitizeUrlForLog(url: string): string {
    const q = url.indexOf('?')
    const h = url.indexOf('#')
    const cut = q === -1 ? h : h === -1 ? q : Math.min(q, h)
    return cut === -1 ? url : `${url.slice(0, cut)}?...`
}

export function responseToBytes(resp: { data?: string; rawData?: any }): { bytes: Uint8Array | null; info: string } {
    const raw: any = (resp as any).rawData
    if (raw) {
        try {
            if (typeof (App as any).createByteArray === 'function') {
                const ba: Uint8Array = (App as any).createByteArray(raw)
                if (ba && ba.length > 0) return { bytes: ba, info: `via createByteArray(${ba.length})` }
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

export function validateHttpDownload(
    resp: { status: number; headers?: Record<string, any>; data?: string; rawData?: any },
    url: string,
): { bytes: Uint8Array; info: string } {
    const safeUrl = sanitizeUrlForLog(url)
    if (resp.status === 401 || resp.status === 403 || resp.status === 410) {
        throw new Error(`HTTP ${resp.status} (URL expired or unauthorized) for ${safeUrl}`)
    }
    if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`HTTP ${resp.status} downloading ${safeUrl}`)
    }
    const conv = responseToBytes(resp)
    if (!conv.bytes || conv.bytes.length === 0) {
        throw new Error(`Empty or interrupted download for ${safeUrl} (${conv.info})`)
    }
    const headers = resp.headers ?? {}
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'content-length') {
            const expected = Number(headers[key])
            if (Number.isFinite(expected) && expected > 0 && conv.bytes.length < expected) {
                throw new Error(`Interrupted download for ${safeUrl}: received ${conv.bytes.length} of ${expected} bytes`)
            }
        }
    }
    return { bytes: conv.bytes, info: conv.info }
}

