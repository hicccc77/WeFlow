import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { matchAgentSecret } from './agent-security-service.ts'
import type { Socket } from 'node:net'

export class DesktopEngineBridge {
  private server: Server | null = null
  private starting: Promise<{ address: string; token: string }> | undefined
  private sockets = new Set<Socket>()
  private token = randomBytes(32).toString('hex')
  private address = ''
  private dispatch: (body: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>
  private allowed: () => Promise<void>
  private configuration?: (accountId: string, capability: string) => { bundle_id: string }
  private assistance?: {
    voice(accountId: string): Promise<unknown>
    pdf(title: string, markdown: string, signal: AbortSignal): Promise<Uint8Array>
    document?(input: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>>
  }
  constructor(dispatch: (body: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>, allowed: () => Promise<void>, configuration?: (accountId: string, capability: string) => { bundle_id: string }, assistance?: DesktopEngineBridge['assistance']) { this.dispatch = dispatch; this.allowed = allowed; this.configuration = configuration; this.assistance = assistance }
  start(): Promise<{ address: string; token: string }> {
    this.starting ??= this.listen().finally(() => { this.starting = undefined })
    return this.starting
  }
  private async listen(): Promise<{ address: string; token: string }> {
    if (this.server) return { address: this.address, token: this.token }
    const server = createServer(async (req, res) => {
      const abort = new AbortController()
      // The renderer dropping a frame mid-write surfaces EPIPE/ECONNRESET on the
      // response socket; handle it so an expected disconnect cannot crash the
      // main process as an uncaught exception.
      res.on('error', () => res.destroyed || res.destroy())
      req.on('error', () => undefined)
      res.once('close', () => { if (!res.writableFinished) abort.abort() })
      req.once('aborted', () => abort.abort())
      const fail = (status: number) => { if (!res.destroyed && !res.writableEnded) { res.writeHead(status); res.end() } }
      const supplied = Buffer.from(req.headers.authorization ?? '')
      const expected = Buffer.from(`Bearer ${this.token}`)
      const configuration = req.url === '/agent-configuration' && Boolean(this.configuration)
      const readiness = req.url === '/engine-ready'
      const assistance = Boolean(this.assistance) && (['/agent-voice-configuration', '/agent-pdf'].includes(req.url ?? '') || req.url === '/agent-document' && Boolean(this.assistance?.document))
      if (req.method !== 'POST' || (!readiness && !configuration && !assistance && req.url !== '/engine-frame') || req.headers.origin
        || req.headers['content-type'] !== 'application/x-protobuf'
        || await matchAgentSecret(supplied.toString(), [expected.toString()]) !== 0) return fail(403)
      try {
        await this.allowed()
        let size = 0
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          size += chunk.length
          if (size > 16 * 1024 * 1024) return fail(413)
          chunks.push(Buffer.from(chunk))
        }
        await this.allowed()
        if (abort.signal.aborted) return
        if(readiness){if(size)return fail(400);res.writeHead(204,{'cache-control':'no-store'});res.end();return}
        if (assistance) {
          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400)
          if (req.url === '/agent-document') {
            if (!['schema', 'read', 'create', 'edit'].includes(input.action) || !['docx', 'xlsx', 'pptx', 'pdf'].includes(input.format)) return fail(400)
            let output: Record<string, unknown>
            try { output = await this.assistance!.document!(input, abort.signal) }
            catch (error) { output = { status: 'error', code: error instanceof Error && /^DOCUMENT_[A-Z_]{1,80}$/.test(error.message) ? error.message : 'DOCUMENT_OPERATION_FAILED' } }
            await this.allowed()
            if (abort.signal.aborted) return
            const body = JSON.stringify(output)
            if (Buffer.byteLength(body) > 16 * 1024 * 1024) return fail(502)
            res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body); return
          }
          if (req.url === '/agent-voice-configuration') {
            if (Object.keys(input).join(',') !== 'account_id' || typeof input.account_id !== 'string' || !input.account_id || input.account_id.length > 256) return fail(400)
            const options = await this.assistance!.voice(input.account_id)
            await this.allowed()
            if (abort.signal.aborted) return
            res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
            res.end(JSON.stringify({ options })); return
          }
          if (Object.keys(input).sort().join(',') !== 'markdown,title' || typeof input.title !== 'string' || typeof input.markdown !== 'string' || input.title.length > 200 || Buffer.byteLength(input.markdown) > 256 * 1024) return fail(400)
          const pdf = await this.assistance!.pdf(input.title, input.markdown, abort.signal)
          await this.allowed()
          if (abort.signal.aborted) return
          if (pdf.length > 20 * 1024 * 1024) return fail(502)
          res.writeHead(200, { 'content-type': 'application/pdf', 'cache-control': 'no-store' })
          res.end(pdf); return
        }
        if (configuration) {
          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!input || Object.keys(input).some(key => !['account_id', 'capability'].includes(key)) || typeof input.account_id !== 'string' || !input.account_id || input.account_id.length > 256 || !['send-text', 'official-export'].includes(input.capability)) return fail(400)
          const output = this.configuration!(input.account_id, input.capability)
          await this.allowed()
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(output)); return
        }
        const body = await this.dispatch(Buffer.concat(chunks), abort.signal)
        await this.allowed()
        if (abort.signal.aborted) return
        if (body.length > 16 * 1024 * 1024) return fail(502)
        res.writeHead(200, { 'content-type': 'application/x-protobuf', 'cache-control': 'no-store' })
        res.end(body)
      } catch { fail(423) }
    })
    server.requestTimeout = 30_000
    server.headersTimeout = 10_000
    server.on('connection', socket => { this.sockets.add(socket); socket.once('close', () => this.sockets.delete(socket)) })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve() }) })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('ENGINE_BRIDGE_ADDRESS_INVALID')
    this.server = server
    this.address = `http://127.0.0.1:${address.port}/engine-frame`
    return { address: this.address, token: this.token }
  }
  async stop(): Promise<void> {
    await this.starting?.catch(() => undefined)
    const server = this.server; this.server = null
    this.token = randomBytes(32).toString('hex')
    for (const socket of this.sockets) socket.destroy()
    if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

