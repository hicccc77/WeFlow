import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { IntegrationService } from './integration-service.ts'
import { closed, fail, IntegrationError } from './integration-policy.ts'

export class IntegrationHttpServer {
  private server?: Server
  private origin = ''
  private rates = new Map<string, { since: number; count: number; inFlight: number }>()
  private total = 0
  private authenticating = 0
  private service: IntegrationService
  constructor(service: IntegrationService) { this.service = service }
  get baseUrl(): string | undefined { return this.server ? this.origin : undefined }
  async listen(port: number): Promise<void> {
    if (this.server) fail('SERVICE_ALREADY_RUNNING', 409)
    const server = createServer((request, response) => { void this.handle(request, response) })
    server.requestTimeout = 15_000; server.headersTimeout = 10_000; server.keepAliveTimeout = 5000
    server.maxConnections = 32; server.maxHeadersCount = 32
    server.on('clientError', (_error, socket) => socket.destroy())
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve() })
    }).catch(() => fail('PORT_UNAVAILABLE', 503))
    server.on('error', () => { this.service.setActive(false) })
    const address = server.address()
    if (!address || typeof address === 'string') fail('LISTENER_INVALID', 503)
    this.origin = `http://127.0.0.1:${address.port}`; this.server = server; this.service.setActive(true)
  }
  async close(): Promise<void> {
    this.service.setActive(false)
    const server = this.server; this.server = undefined; this.rates.clear()
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await this.service.shutdown()
  }
  private async body(request: IncomingMessage): Promise<unknown> {
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') fail('JSON_REQUIRED', 415)
    const chunks: Buffer[] = []; let length = 0
    for await (const chunk of request) {
      length += chunk.length
      if (length > 64 * 1024) fail('REQUEST_TOO_LARGE', 413)
      chunks.push(Buffer.from(chunk))
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail('INVALID_JSON') }
  }
  private json(response: ServerResponse, status: number, value?: unknown) {
    if (response.destroyed || response.writableEnded) return
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    response.end(value === undefined ? undefined : JSON.stringify(value))
  }
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let rate: { since: number; count: number; inFlight: number } | undefined
    response.on('error', () => response.destroy())
    request.on('error', () => undefined)
    try {
      const address = new URL(this.origin)
      if (request.headers.origin !== undefined || ![`127.0.0.1:${address.port}`, `localhost:${address.port}`].includes(request.headers.host ?? '')
        || !['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')) fail('LOCAL_CLIENT_REQUIRED', 403)
      if (!request.url?.startsWith('/') || request.url.startsWith('//') || request.url.includes('?') || request.url.includes('#')) fail('INVALID_ROUTE')
      const authorization = request.headers.authorization ?? ''
      if (!authorization.startsWith('Bearer ')) fail('UNAUTHORIZED', 401)
      // Bound the native authentication queue too, before an application is known.
      if (this.total + this.authenticating >= 8) fail('RATE_LIMITED', 429)
      this.authenticating++
      let id: string
      try { id = await this.service.authenticate(authorization.slice(7)) }
      finally { this.authenticating-- }
      const now = Date.now()
      let bucket = this.rates.get(id)
      if (!bucket) { bucket = { since: now, count: 0, inFlight: 0 }; this.rates.set(id, bucket) }
      if (now - bucket.since >= 60_000) { bucket.since = now; bucket.count = 0 }
      if (++bucket.count > 120 || bucket.inFlight >= 2 || this.total >= 8) fail('RATE_LIMITED', 429)
      rate = bucket; rate.inFlight++; this.total++
      const path = request.url
      let value: unknown
      const status = 200
      if (request.method === 'GET' && path === '/v1/capabilities') value = { version: '1', capabilities: (await this.service.catalog(id)).filter(item => item.operation !== 'exports.start') }
      else if (request.method === 'POST' && path === '/v1/query') {
        const input = closed(await this.body(request), ['operation', 'input'])
        value = await this.service.query(id, input.operation, input.input)
      } else fail('NOT_FOUND', 404)
      ;(await this.service.admission(id))()
      this.json(response, status, value)
    } catch (error) {
      if (response.headersSent) response.destroy()
      else {
        const known = error instanceof IntegrationError
        if (known && error.status === 401) response.setHeader('www-authenticate', 'Bearer realm="WeFlow-Lite integrations"')
        if (known && error.status === 429) response.setHeader('retry-after', '5')
        this.json(response, known ? error.status : 503, { error: { code: known ? error.message : 'BACKEND_UNAVAILABLE' } })
      }
    } finally { if (rate) { rate.inFlight--; this.total-- } }
  }
}
