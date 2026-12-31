import {
    CloudflareError,
    PaperbackInterceptor,
    type Request,
    type Response,
} from '@paperback/types'

export class HeaderInterceptor extends PaperbackInterceptor {
    constructor(
        id: string,
        private readonly applyHeaders: (url: string, headers: Record<string, string>) => void,
    ) {
        super(id)
    }

    override async interceptRequest(request: Request): Promise<Request> {
        const headers: Record<string, string> = { ...(request.headers ?? {}) }
        this.applyHeaders(request.url, headers)
        request.headers = headers
        return request
    }

    override async interceptResponse(
        _request: Request,
        _response: Response,
        data: ArrayBuffer,
    ): Promise<ArrayBuffer> {
        return data
    }
}

export interface FetchOptions {
    sourceName: string
    url: string
    method?: string
    headers?: Record<string, string>
    body?: ArrayBuffer | object | string
    referer?: string
    cloudflareUrl?: string
    isChallenge?: (status: number, body: string, response: Response) => boolean
}

export async function fetchText(options: FetchOptions): Promise<string> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.referer && !headers['Referer']) {
        headers['Referer'] = options.referer
    }
    const [response, data] = await Application.scheduleRequest({
        url: options.url,
        method: options.method ?? 'GET',
        headers,
        body: options.body,
    })
    const body = Application.arrayBufferToUTF8String(data)

    if (options.cloudflareUrl) {
        const challenged = options.isChallenge
            ? options.isChallenge(response.status, body, response)
            : response.status === 403 || response.status === 503
        if (challenged) {
            throw new CloudflareError(
                { url: options.cloudflareUrl, method: 'GET' },
                `${options.sourceName} is asking for a site check. Open this source in Paperback and complete it.`,
            )
        }
    }

    if (response.status === 401 || response.status === 403) {
        throw new Error(`${options.sourceName} denied access (HTTP ${response.status})`)
    }
    if (response.status !== 200) {
        throw new Error(`${options.sourceName} returned HTTP ${response.status}`)
    }
    return body
}

export async function fetchJson<T>(options: FetchOptions): Promise<T> {
    const text = await fetchText(options)
    return JSON.parse(text) as T
}
