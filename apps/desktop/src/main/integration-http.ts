import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { IntegrationService } from './integration-service.ts'
import { closed, fail, IntegrationError, record, text } from './integration-policy.ts'

const VERSIONS = ['2025-11-25', '2025-06-18']
type McpSession = { app: string; version: string; initialized: boolean; expires: number }
const taskSchema = { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'], additionalProperties: false }
export class IntegrationHttpServer {
  private server?: Server
  private origin = ''
  private sessions = new Map<string, McpSession>()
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
    const server = this.server; this.server = undefined; this.sessions.clear(); this.rates.clear()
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
      if (path === '/mcp') { await this.mcp(id, request, response); return }
      let value: unknown
      let status = 200
      if (request.method === 'GET' && path === '/v1/capabilities') value = { version: '1', capabilities: await this.service.catalog(id) }
      else if (request.method === 'POST' && path === '/v1/query') {
        const input = closed(await this.body(request), ['operation', 'input'])
        value = await this.service.query(id, input.operation, input.input)
      } else if (request.method === 'POST' && path === '/v1/tasks') {
        value = await this.service.submit(id, await this.body(request)); status = 202
      } else {
        const match = path.match(/^\/v1\/tasks\/([a-f0-9-]{36})(?:\/(result|cancel|files\/([a-f0-9]{64})))?$/)
        if (!match) fail('NOT_FOUND', 404)
        if (request.method === 'GET' && match[3]) { await this.download(id, match[1], match[3], response); return }
        if (request.method === 'GET' && (!match[2] || match[2] === 'result')) value = await this.service.task(id, match[1], match[2] === 'result')
        else if (request.method === 'POST' && match[2] === 'cancel') { await this.service.cancel(match[1], id); value = { cancellationRequested: true } }
        else if (request.method === 'DELETE' && !match[2]) { await this.service.deleteTask(match[1], id); value = { deleted: true } }
        else fail('METHOD_NOT_ALLOWED', 405)
      }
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
  private async download(id: string, task: string, artifactId: string, response: ServerResponse) {
    const { file, artifact, check } = await this.service.file(id, task, artifactId)
    try {
      check()
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': artifact.size,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(artifact.name)).replace(/'/g, '%27')}`,
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      const buffer = Buffer.alloc(1024 * 1024); let offset = 0
      while (offset < artifact.size && !response.destroyed) {
        // Re-enter native admission for each bounded delivery, including cached exports.
        ;(await this.service.admission(id))()
        check()
        const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, artifact.size - offset), offset)
        if (!bytesRead) fail('EXPORT_CHANGED', 409)
        check(); offset += bytesRead
        // Own each chunk until Node's write callback releases it.
        await new Promise<void>((resolve, reject) => {
          const closed = () => finish(new Error('DOWNLOAD_CLOSED'))
          const timer = setTimeout(() => { response.destroy(); finish(new Error('DOWNLOAD_TIMEOUT')) }, 15_000)
          const finish = (error?: Error | null) => {
            clearTimeout(timer); response.removeListener('close', closed)
            if (error) reject(error); else resolve()
          }
          response.once('close', closed)
          response.write(Buffer.from(buffer.subarray(0, bytesRead)), finish)
        })
      }
      check(); response.end()
    } finally { await file.close() }
  }
  private async mcp(id: string, request: IncomingMessage, response: ServerResponse) {
    if (request.method !== 'POST') { response.setHeader('allow', 'POST'); fail('METHOD_NOT_ALLOWED', 405) }
    if (!request.headers.accept?.includes('application/json') || !request.headers.accept.includes('text/event-stream')) fail('MCP_ACCEPT_REQUIRED', 406)
    const input = record(await this.body(request))
    if (input.jsonrpc !== '2.0' || typeof input.method !== 'string' || (input.id !== undefined && typeof input.id !== 'string' && typeof input.id !== 'number') || (typeof input.id === 'number' && !Number.isSafeInteger(input.id))) {
      this.json(response, 200, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }); return
    }
    const reply = (result: unknown) => this.json(response, 200, { jsonrpc: '2.0', id: input.id, result })
    const error = (code: number, message: string) => this.json(response, 200, { jsonrpc: '2.0', id: input.id ?? null, error: { code, message } })
    for (const [key, session] of this.sessions) if (session.expires <= Date.now()) this.sessions.delete(key)
    if (input.method === 'initialize') {
      if (input.id === undefined) { error(-32600, 'Initialize requires an id'); return }
      const params = record(input.params)
      if (typeof params.protocolVersion !== 'string' || !params.clientInfo || !params.capabilities) { error(-32602, 'Invalid initialization'); return }
      if (this.sessions.size >= 128 || [...this.sessions.values()].filter(item => item.app === id).length >= 8) fail('MCP_SESSION_LIMIT', 429)
      ;(await this.service.admission(id))()
      const version = VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0], sessionId = randomUUID()
      this.sessions.set(sessionId, { app: id, version, initialized: false, expires: Date.now() + 30 * 60_000 })
      response.setHeader('mcp-session-id', sessionId)
      reply({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'weflow-lite-integration', version: '1.0.0' },
        instructions: 'All data is restricted to this application grant. Exports and query_start return persistent task receipts. Poll task_get; fetch task_result when completed. Downloads require the same Bearer token.' }); return
    }
    const sessionId = request.headers['mcp-session-id'], session = typeof sessionId === 'string' ? this.sessions.get(sessionId) : undefined
    if (!session || session.app !== id) fail('MCP_SESSION_NOT_FOUND', 404)
    if (request.headers['mcp-protocol-version'] !== session.version) fail('MCP_VERSION_INVALID')
    session.expires = Date.now() + 30 * 60_000
    if (input.method === 'notifications/initialized' && input.id === undefined) { session.initialized = true; this.json(response, 202); return }
    if (input.method === 'ping' && input.id !== undefined) { reply({}); return }
    if (!session.initialized) { error(-32000, 'Initialize the session first'); return }
    if (input.id === undefined) { this.json(response, 202); return }
    try {
      if (input.method === 'tools/list') {
        const capabilities = (await this.service.catalog(id)).filter(item => item.available)
        ;(await this.service.admission(id))()
        const tools = capabilities.filter(item => item.operation !== 'exports.start').map(item => ({
          name: item.operation.replaceAll('.', '_'), description: item.title, inputSchema: item.inputSchema,
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
        }))
        const background = { type: 'object', properties: { operation: { type: 'string', enum: capabilities.map(item => item.operation) }, input: { type: 'object' }, idempotencyKey: { type: 'string', minLength: 1, maxLength: 128 } }, required: ['operation', 'input', 'idempotencyKey'], additionalProperties: false }
        reply({ tools: [...tools, { name: 'query_start', description: 'Start a background read or export. Reuse the idempotencyKey for retries.', inputSchema: background },
          ...['task_get', 'task_result', 'task_cancel'].map(name => ({ name, description: name === 'task_cancel' ? 'Request cancellation of your task.' : 'Read your persistent task or its completed result.', inputSchema: taskSchema })),
          { name: 'task_delete', description: 'Delete your task with its result, exported files and idempotency record. An unfinished task is canceled first; retry on TASK_STILL_STOPPING. Use this when query_start returns TASK_HISTORY_FULL.', inputSchema: taskSchema, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } }] }); return
      }
      if (input.method !== 'tools/call') { error(-32601, 'Method not found'); return }
      const params = closed(input.params, ['name', 'arguments', '_meta']), name = text(params.name, 64), args = params.arguments ?? {}
      let result: unknown
      if (name === 'query_start') result = await this.service.submit(id, args)
      else if (['task_get', 'task_result', 'task_cancel', 'task_delete'].includes(name)) {
        const task = text(closed(args, ['taskId']).taskId, 36)
        if (name === 'task_cancel') { await this.service.cancel(task, id); result = { cancellationRequested: true } }
        else if (name === 'task_delete') { await this.service.deleteTask(task, id); result = { deleted: true } }
        else result = await this.service.task(id, task, name === 'task_result')
      } else result = await this.service.query(id, name.replaceAll('_', '.'), args)
      ;(await this.service.admission(id))()
      reply({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false })
    } catch (cause) {
      const code = cause instanceof IntegrationError ? cause.message : 'BACKEND_UNAVAILABLE'
      reply({ content: [{ type: 'text', text: code }], isError: true })
    }
  }
}
