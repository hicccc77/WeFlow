import { allowedAvatarUrl } from './avatar-url-policy.ts'

/** Read-only display metadata; it never grants file or network access. */
export type WeFlowLiteEmbeddedMessage = {
  id: string; conversationId: string; kind: string; text: string;
  sentAtUnixMs: string; direction: number; sourceType?: string;
  mediaResolveToken?: string; refs: Array<{ kind: string; id: string; uri: string; mimeType: string }>;
  display?: WeFlowLiteMessageDisplay; truncated?: boolean;
}

export type WeFlowLiteMessageDisplay = {
  payment?: { nativeUrl: string; transactionId: string; invalidTime: string };
  kind: string; title?: string; description?: string; sourceName?: string;
  fileName?: string; fileSize?: string; fileExtension?: string; durationMs?: number;
  status?: string; amount?: string; appName?: string; displayUrl?: string; linkUrl?: string;
  /** 小程序 icon on the public WeChat image CDN; read through Main's avatar reader. */
  appIconUrl?: string;
  quote?: { sender: string; senderId?: string; kind: string; text: string; serverId?: string; message?: WeFlowLiteEmbeddedMessage };
  location?: { latitude: number; longitude: number; label: string };
  /**
   * `username` is empty for a stranger ticket; the ticket itself only finds the person in the
   * address book (never shown). `official` marks a 公众号名片.
   */
  contact?: { username: string; nickname: string; alias: string; avatarUrl?: string; region?: string; signature?: string; ticket?: string; official?: boolean };
  items?: Array<{ sender: string; senderId?: string; avatarUri?: string; sourceTime?: string; kind: string; text: string; message?: WeFlowLiteEmbeddedMessage }>;
  cover?: WeFlowLiteEmbeddedMessage;
  /** Actual source count; at most 20 rows are projected per page. */
  record?: { offset: number; total: number; nextOffset?: number; depthLimited?: boolean };
  /** 服务通知 template body; jump targets never cross this boundary. */
  template?: { lines: Array<{ key: string; value: string }>; text?: string; action?: string; miniProgram?: boolean };
  /** 群接龙: `total` counts every entry; at most 100 are listed. */
  solitaire?: { header: string; intro: string[]; entries: Array<{ index: string; text: string }>; total: number };
  /** 实况照片: a picture with a motion clip; the clip itself is resolved only when the user opens it. */
  livePhoto?: { durationMs: number };
}

const plain = (value: unknown, max = 2048): value is string => typeof value === 'string' && value.length <= max
  && !value.includes('\0')
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** A contact card's stranger ticket: the key of the address book's encrypt_username. */
export function contactTicket(value: string): boolean {
  return value.length <= 480 && /^v3_[\x21-\x7e]+@stranger$/.test(value)
}

export function messageDisplayFromWire(bytes?: Uint8Array, conversationId?: string): WeFlowLiteMessageDisplay | undefined {
  if (!bytes?.length) return undefined
  if (bytes.length > 64 * 1024) throw new Error('MESSAGE_DISPLAY_INVALID')
  let value: unknown
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { throw new Error('MESSAGE_DISPLAY_INVALID') }
  return projectDisplay(value, 0, conversationId, { remaining: 40 })
}

function projectDisplay(value: unknown, depth: number, conversationId: string | undefined, budget: { remaining: number }): WeFlowLiteMessageDisplay {
  if (!object(value) || !plain(value.kind, 64)) throw new Error('MESSAGE_DISPLAY_INVALID')
  const output: WeFlowLiteMessageDisplay = { kind: value.kind }
  if (value.payment !== undefined) {
    const p = value.payment
    if (!object(p) || !plain(p.nativeUrl, 8192) || !plain(p.transactionId, 512) || !plain(p.invalidTime, 20)
      || (p.nativeUrl && !p.nativeUrl.startsWith('wxpay://')) || (p.invalidTime && !/^\d+$/u.test(p.invalidTime))) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.payment = { nativeUrl: p.nativeUrl, transactionId: p.transactionId, invalidTime: p.invalidTime }
  }
  for (const key of ['title', 'description', 'sourceName', 'fileName', 'fileSize', 'fileExtension', 'status', 'amount', 'appName'] as const) {
    if (value[key] === undefined) continue
    if (!plain(value[key])) throw new Error('MESSAGE_DISPLAY_INVALID')
    output[key] = value[key]
  }
  if (output.fileSize !== undefined && !/^\d{1,20}$/.test(output.fileSize)) throw new Error('MESSAGE_DISPLAY_INVALID')
  if (value.durationMs !== undefined) {
    if (typeof value.durationMs !== 'number' || !Number.isInteger(value.durationMs) || value.durationMs < 0 || value.durationMs > 86400000) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.durationMs = value.durationMs
  }
  if (value.displayUrl !== undefined) {
    if (typeof value.displayUrl !== 'string') throw new Error('MESSAGE_DISPLAY_INVALID')
    let url: URL
    try { url = new URL(value.displayUrl) } catch { throw new Error('MESSAGE_DISPLAY_INVALID') }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.displayUrl = value.displayUrl
  }
  if (value.linkUrl !== undefined) {
    if (typeof value.linkUrl !== 'string' || value.linkUrl.length > 4096 || /[\u0000-\u0020\u007f]/.test(value.linkUrl)) throw new Error('MESSAGE_DISPLAY_INVALID')
    let url: URL
    try { url = new URL(value.linkUrl) } catch { throw new Error('MESSAGE_DISPLAY_INVALID') }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('MESSAGE_DISPLAY_INVALID')
    for (const key of url.searchParams.keys()) if (/^(aes_?key|cdn_?url|encrypt_?url)$/i.test(key)) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.linkUrl = value.linkUrl
  }
  if (value.appIconUrl !== undefined) {
    const icon = allowedAvatarUrl(value.appIconUrl)
    if (!icon) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.appIconUrl = icon
  }
  if (value.quote !== undefined) {
    const q = value.quote
    if (!object(q) || !plain(q.sender) || !plain(q.kind, 64) || !plain(q.text)
      || (q.senderId !== undefined && (!plain(q.senderId, 256) || !q.senderId.trim() || /[\x00-\x1f\x7f]/.test(q.senderId)))
      || (q.serverId !== undefined && (typeof q.serverId !== 'string' || !/^\d{1,20}$/.test(q.serverId)))) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.quote = { sender: q.sender, kind: q.kind, text: q.text,
      ...(q.senderId ? { senderId: (q.senderId as string).trim() } : {}), ...(q.serverId ? { serverId: q.serverId as string } : {}) }
    const message = embedded(q.message, depth + 1, conversationId, budget)
    if (message) output.quote.message = message
  }
  if (value.location !== undefined) {
    const l = value.location
    if (!object(l) || typeof l.latitude !== 'number' || !Number.isFinite(l.latitude) || Math.abs(l.latitude) > 90
      || typeof l.longitude !== 'number' || !Number.isFinite(l.longitude) || Math.abs(l.longitude) > 180 || !plain(l.label)) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.location = { latitude: l.latitude, longitude: l.longitude, label: l.label }
  }
  if (value.contact !== undefined) {
    const c = value.contact
    if (!object(c) || !plain(c.username) || !plain(c.nickname) || !plain(c.alias)
      || (c.region !== undefined && !plain(c.region, 128)) || (c.signature !== undefined && !plain(c.signature, 1024))
      || (c.official !== undefined && typeof c.official !== 'boolean')) throw new Error('MESSAGE_DISPLAY_INVALID')
    // A stranger ticket is no account name, whichever engine sent it.
    const username = /^v3_|@stranger$/.test(c.username) ? '' : c.username
    const avatarUrl = allowedAvatarUrl(c.avatarUrl)
    const ticket = typeof c.ticket === 'string' && contactTicket(c.ticket) ? c.ticket : undefined
    output.contact = { username, nickname: c.nickname, alias: c.alias, ...(avatarUrl ? { avatarUrl } : {}),
      ...(c.region ? { region: c.region as string } : {}), ...(c.signature ? { signature: c.signature as string } : {}),
      ...(ticket ? { ticket } : {}), ...(c.official ? { official: true } : {}) }
  }
  if (value.livePhoto !== undefined) {
    const live = value.livePhoto
    if (!object(live) || typeof live.durationMs !== 'number' || !Number.isInteger(live.durationMs) || live.durationMs < 0 || live.durationMs > 86400000) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.livePhoto = { durationMs: live.durationMs }
  }
  if (value.solitaire !== undefined) {
    const s = value.solitaire
    const intro: unknown = object(s) ? s.intro ?? [] : undefined
    const entries: unknown = object(s) ? s.entries ?? [] : undefined
    if (!object(s) || !plain(s.header, 1024) || !Array.isArray(intro) || intro.length > 12 || !Array.isArray(entries) || entries.length > 100
      || typeof s.total !== 'number' || !Number.isInteger(s.total) || s.total < entries.length || s.total > 1000000) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.solitaire = { header: s.header, total: s.total,
      intro: intro.map(line => { if (!plain(line, 1024)) throw new Error('MESSAGE_DISPLAY_INVALID'); return line }),
      entries: entries.map(entry => {
        if (!object(entry) || typeof entry.index !== 'string' || !/^\d{1,4}$/.test(entry.index) || !plain(entry.text, 1024)) throw new Error('MESSAGE_DISPLAY_INVALID')
        return { index: entry.index, text: entry.text }
      }) }
  }
  if (value.items !== undefined) {
    if (!Array.isArray(value.items) || value.items.length > 20) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.items = value.items.map(item => {
      if (!object(item) || !plain(item.sender) || !plain(item.kind, 64) || !plain(item.text)) throw new Error('MESSAGE_DISPLAY_INVALID')
      const message = embedded(item.message, depth + 1, conversationId, budget)
      const senderId = plain(item.senderId, 256) && !/[\x00-\x1f\x7f]/.test(item.senderId) ? item.senderId.trim() : undefined
      const avatarUri = allowedAvatarUrl(item.avatarUri)
      const sourceTime = plain(item.sourceTime, 64) ? item.sourceTime.trim() : undefined
      return { sender: item.sender, kind: item.kind, text: item.text, ...(message ? { message } : {}),
        ...(senderId ? { senderId } : {}), ...(avatarUri ? { avatarUri } : {}), ...(sourceTime ? { sourceTime } : {}) }
    })
  }
  const cover = embedded(value.cover, depth + 1, conversationId, budget)
  if (cover) output.cover = cover
  if (value.record !== undefined) {
    const record = value.record
    const count = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 1000000
    if (!object(record) || !count(record.offset) || !count(record.total) || record.offset > record.total
      || (record.nextOffset !== undefined && (!count(record.nextOffset) || record.nextOffset <= record.offset || record.nextOffset > record.total))
      || (record.depthLimited !== undefined && typeof record.depthLimited !== 'boolean')) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.record = { offset: record.offset, total: record.total,
      ...(record.nextOffset !== undefined ? { nextOffset: record.nextOffset as number } : {}),
      ...(record.depthLimited ? { depthLimited: true } : {}) }
  }
  if (value.template !== undefined) {
    const t = value.template
    const lines: unknown = object(t) ? t.lines ?? [] : undefined
    if (!object(t) || !Array.isArray(lines) || lines.length > 12
      || (t.text !== undefined && !plain(t.text)) || (t.action !== undefined && !plain(t.action, 64))
      || (t.miniProgram !== undefined && typeof t.miniProgram !== 'boolean')) throw new Error('MESSAGE_DISPLAY_INVALID')
    output.template = { lines: lines.map(line => {
      if (!object(line) || !plain(line.key, 128) || !plain(line.value)) throw new Error('MESSAGE_DISPLAY_INVALID')
      return { key: line.key, value: line.value }
    }), ...(t.text ? { text: t.text as string } : {}), ...(t.action ? { action: t.action as string } : {}),
    ...(t.miniProgram ? { miniProgram: true } : {}) }
  }
  return output
}

function embedded(value: unknown, depth: number, conversationId: string | undefined, budget: { remaining: number }): WeFlowLiteEmbeddedMessage | undefined {
  if (value === undefined || depth > 2 || budget.remaining <= 0) return undefined
  if (!object(value) || typeof value.id !== 'string' || !/^embed1_[0-9a-f]{64}$/.test(value.id)
    || !plain(value.conversationId, 1024) || (conversationId !== undefined && value.conversationId !== conversationId)
    || !plain(value.kind, 64) || !plain(value.text, 8192)
    || typeof value.sentAtUnixMs !== 'string' || !/^\d{1,19}$/.test(value.sentAtUnixMs)
    || typeof value.direction !== 'number' || !Number.isInteger(value.direction) || value.direction < 0 || value.direction > 3
    || !Array.isArray(value.refs) || value.refs.length !== 0
    || (value.sourceType !== undefined && (typeof value.sourceType !== 'string' || !/^\d{1,20}$/.test(value.sourceType)))
    || (value.mediaResolveToken !== undefined && (typeof value.mediaResolveToken !== 'string' || !/^media1_[0-9a-f]{32}$/.test(value.mediaResolveToken)))
    || (value.truncated !== undefined && typeof value.truncated !== 'boolean')) return undefined
  budget.remaining--
  const result: WeFlowLiteEmbeddedMessage = { id: value.id, conversationId: value.conversationId, kind: value.kind, text: value.text,
    sentAtUnixMs: value.sentAtUnixMs, direction: value.direction, refs: [],
    ...(value.sourceType !== undefined ? { sourceType: value.sourceType as string } : {}),
    ...(value.mediaResolveToken !== undefined ? { mediaResolveToken: value.mediaResolveToken as string } : {}),
    ...(value.truncated ? { truncated: true } : {}) }
  if (value.display !== undefined) {
    try { result.display = projectDisplay(value.display, depth, value.conversationId, budget) } catch { /* Keep the scoped child even if optional metadata is unsupported. */ }
  }
  return result
}
