import { lstat, open, realpath, type FileHandle } from 'node:fs/promises'
import { isAbsolute, parse, relative, resolve, sep } from 'node:path'
import type { ChatExportManifest, ChatExportAttachmentResult } from '../shared/chat-export-manifest.ts'

/** Manifests up to this size are parsed whole (every manifest of the single-conversation export). */
export const MAX_WHOLE_MANIFEST_BYTES = 4 * 1024 * 1024
/** Export-center manifests have no attachment cap; larger ones are read one item line at a time. */
export const MAX_MANIFEST_BYTES = 256 * 1024 * 1024
const MAX_HEADER_BYTES = 64 * 1024
const MAX_ITEM_LINE_BYTES = 256 * 1024
/** Rows a projection lists; its counts always cover every item. */
export const MAX_LISTED_ITEMS = 500
const reasons: Record<string, string> = {
  not_found: '本机未找到原附件。请先在微信中打开或下载，再重新导出。',
  missing_key: '缺少图片密钥。请在设置中配置图片密钥后重新导出。',
  unsupported: '当前版本不支持保存这种附件。',
  file_limit: '附件超过本次允许的单个文件大小。',
  total_limit: '本次导出的附件总大小已达到上限。可缩小消息范围后重新导出。',
  item_limit: '附件数量超过本次导出上限。可缩小消息范围后重新导出。',
  scan_limit: '在本次查找范围内未能确定附件位置。请在微信中打开附件后重试。',
  unavailable: '附件读取组件暂不可用，请更新组件后重新导出。',
  resolve_failed: '未能确定附件位置，请重试；仍失败时检查连接组件。',
  read_failed: '读取附件失败，请确认文件仍在本机后重试。',
  write_failed: '保存附件失败，请检查目标文件夹的权限和剩余空间。',
  invalid_payload: '附件内容校验未通过，未保存该附件。',
  ambiguous: '找到多个无法确定归属的附件，未保存以免导出错误文件。',
  source_invalid: '附件位置不符合读取要求，未保存该附件。',
  integrity_failed: '附件内容校验未通过，未保存该附件。',
  expansion_limit: '部分合并转发内容未能展开，尚不能确认附件完整性。',
  identity_missing: '原消息缺少可靠的附件定位信息，未保存以免关联错误文件。'
}
const specificReasons: Record<string, string> = {
  'export.media_source_ambiguous': reasons.ambiguous,
  'export.media_source_invalid': reasons.source_invalid,
  'export.media_integrity_failed': reasons.integrity_failed,
  'export.media_semantics_unavailable': '未能识别这条消息的附件，附件完整性尚未确认。',
  'export.media_nested_unsupported': '合并转发内的附件尚未保存，请展开原消息分别导出。',
  'export.embedded_depth_limit': '合并转发嵌套超过 8 层，更深层的附件未处理。',
  'export.embedded_item_limit': '合并转发附件超过本次 512 项上限，后续内容未处理。',
  'export.embedded_node_limit': '合并转发超过本次 4096 条嵌套消息上限，后续内容未处理。',
  'export.embedded_source_limit': '合并转发内容超过本次解析大小上限，部分内容未处理。',
  'export.embedded_record_invalid': '未能解析合并转发内容，尚不能确认其中的附件。',
  'export.embedded_voice_identity_missing': '转发语音缺少原消息编号，无法可靠定位原语音。',
  'export.embedded_media_identity_missing': '转发附件缺少内容摘要，无法可靠定位原文件。',
  'export.embedded_media_type_unsupported': '当前版本不支持保存这种转发附件。',
  'export.embedded_media_unavailable': '合并转发读取组件暂不可用，请更新组件后重新导出。',
  'export.canceled': '导出已停止，未保存该附件。',
  'export.media_worker_unavailable': '附件处理暂不可用，未保存该附件。请重新导出。',
  'export.media_resolve_timeout': '定位附件超时，未保存该附件。可稍后重新导出。',
  'export.media_scan_failed': '查找附件位置失败，未保存该附件。请重试。',
  // 朋友圈导出: files come from WeChat's moments servers.
  'export.moment_media_source_missing': '这条朋友圈没有记录可下载的地址，未保存该文件。',
  'export.moment_media_source_invalid': '朋友圈媒体地址不是微信的媒体服务器，未下载。',
  'export.moment_media_download_failed': '下载失败。链接可能已失效（如动态已删除），或网络不通；可稍后重新导出。',
  'export.moment_media_too_large': '文件超过本次允许的大小，未保存。',
  'export.moment_media_key_missing': '缺少这张朋友圈图片或视频的解密信息，未保存。',
  'export.moment_media_decode_failed': '下载到的内容无法还原为图片或视频，未保存。'
}
/** Saved, with something the user should know. */
const notes: Record<string, string> = {
  voice_original_format: '语音未能转换为 WAV，已保存微信原始格式（SILK）。'
}
const kinds: Record<string, string> = { image: '图片', emoji: '表情', voice: '语音', audio: '音频', video: '视频', file: '文件', record: '合并转发附件', live_photo: '实况图' }
function known(values: Record<string, string>, key: unknown): string | undefined {
  return typeof key === 'string' && Object.hasOwn(values, key) ? values[key] : undefined
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EXPORT_MANIFEST_INVALID')
  return value as Record<string, unknown>
}
function positive(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) > 0 }
/** Error and reason codes only: anything else (a path, a name) is not shown. */
function diagnostic(item: Record<string, unknown>): string | undefined {
  const code = typeof item.error_code === 'string' && /^(?:export\.[a-z0-9_]{1,64}|NATIVE_[A-Z0-9_]{1,64})$/.test(item.error_code) ? item.error_code : ''
  const detail = typeof item.error_detail === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(item.error_detail) ? item.error_detail : ''
  return code ? detail ? `${code} · ${detail}` : code : undefined
}
function displayName(item: Record<string, unknown>, index: number): string {
  const original = item.original_filename
  if (typeof original === 'string' && original.length <= 512 && original !== '.' && original !== '..'
    && !/[\x00-\x1f\x7f/\\:]/.test(original) && original.trim()) return original
  const resource = item.relative_path
  if (typeof resource === 'string' && /^media\/(?:(?:image|voice|video|emoji|file)\/(?:batch-[a-f0-9]{32}\/)?)?[a-f0-9]{64}\.[a-zA-Z0-9]{1,16}$/.test(resource)) return resource.slice(resource.lastIndexOf('/') + 1)
  return `${known(kinds, item.media_kind) ?? '附件'} ${index + 1}（未提供文件名）`
}
/**
 * Counts every item; lists them all in manifest order up to MAX_LISTED_ITEMS,
 * beyond that the failed and unconfirmed ones first and `omitted` for the rest.
 */
class ManifestProjection {
  private readonly ordered: ChatExportAttachmentResult[] = []
  private readonly problems: ChatExportAttachmentResult[] = []
  private readonly saved: ChatExportAttachmentResult[] = []
  private readonly totals = { saved: 0, failed: 0, unknown: 0 }
  private entries = 0
  private overflowRows = 0

  add(value: unknown): void {
    const index = this.entries++
    const item = object(value)
    if (typeof item.status !== 'string' || item.status.length > 64) throw new Error('EXPORT_MANIFEST_INVALID')
    const overflow = item.status === 'item_limit' && item.message_id === '*'
    if (overflow && ++this.overflowRows > 1) throw new Error('EXPORT_MANIFEST_TOO_MANY_ITEMS')
    const count = overflow && positive(item.omitted_items) ? item.omitted_items : 1
    const status = item.status === 'included' ? 'saved' : item.status === 'expansion_limit' || overflow && !positive(item.omitted_items) ? 'unknown' : known(reasons, item.status) ? 'failed' : 'unknown'
    const result: ChatExportAttachmentResult = {
      fileName: overflow ? positive(item.omitted_items) ? `另有 ${count} 项附件未处理` : '还有附件未处理（数量未提供）' : displayName(item, index),
      status,
      statusLabel: status === 'saved' ? '已保存' : status === 'failed' ? '未保存' : '结果待确认',
      reason: status === 'saved' ? known(notes, item.note) ?? '' : known(specificReasons, item.error_code) ?? known(reasons, item.status) ?? '当前版本未能识别清单中的结果，不能确认此附件已保存。',
      ...(status !== 'saved' && !overflow && diagnostic(item) ? { diagnostic: diagnostic(item) } : {}),
      ...(positive(item.message_index_1based) ? { messageIndex: item.message_index_1based } : {}),
      count
    }
    this.totals[status] += count
    if (this.ordered.length < MAX_LISTED_ITEMS) this.ordered.push(result)
    const kept = status === 'saved' ? this.saved : this.problems
    if (kept.length < MAX_LISTED_ITEMS) kept.push(result)
  }

  finish(): ChatExportManifest {
    if (this.entries <= MAX_LISTED_ITEMS) return { items: this.ordered, ...this.totals }
    const items = [...this.problems, ...this.saved].slice(0, MAX_LISTED_ITEMS)
    return { items, ...this.totals, omitted: this.entries - items.length }
  }
}

export function projectExportManifest(raw: string): ChatExportManifest {
  let root: Record<string, unknown>
  try { root = object(JSON.parse(raw)) } catch { throw new Error('EXPORT_MANIFEST_INVALID') }
  if (root.version !== 1 || !Array.isArray(root.items)) throw new Error('EXPORT_MANIFEST_INVALID')
  const projection = new ManifestProjection()
  for (const value of root.items) projection.add(value)
  return projection.finish()
}

/**
 * The export center's layout: a header ending in `"items": [`, one item
 * object per line (a trailing comma between them), then `]` and `}`. Reads
 * `size` bytes in bounded chunks; any other shape is invalid.
 */
export async function projectExportManifestLines(file: Pick<FileHandle, 'read'>, size: number): Promise<{ manifest: ChatExportManifest; length: number }> {
  const projection = new ManifestProjection()
  let header = '', items = false, closed = false, ended = false
  const line = (raw: string) => {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (!items) {
      header += `${text}\n`
      if (header.length > MAX_HEADER_BYTES) throw new Error('EXPORT_MANIFEST_INVALID')
      if (!/"items"\s*:\s*\[\s*$/.test(text)) return
      let root: Record<string, unknown>
      try { root = object(JSON.parse(`${header}]}`)) } catch { throw new Error('EXPORT_MANIFEST_INVALID') }
      if (root.version !== 1) throw new Error('EXPORT_MANIFEST_INVALID')
      items = true
      return
    }
    const body = text.trim()
    if (ended) { if (body) throw new Error('EXPORT_MANIFEST_INVALID'); return }
    if (closed) { if (body === '}') ended = true; else if (body) throw new Error('EXPORT_MANIFEST_INVALID'); return }
    if (body === ']') { closed = true; return }
    if (!body) return
    let value: unknown
    try { value = JSON.parse(body.endsWith(',') ? body.slice(0, -1) : body) } catch { throw new Error('EXPORT_MANIFEST_INVALID') }
    projection.add(value)
  }
  const chunk = Buffer.alloc(1024 * 1024)
  let pending: Buffer[] = [], pendingLength = 0, length = 0
  while (length < size) {
    const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, size - length), length)
    if (!bytesRead) break
    length += bytesRead
    let start = 0
    for (let end = chunk.indexOf(0x0a, start); end !== -1 && end < bytesRead; end = chunk.indexOf(0x0a, start)) {
      const piece = chunk.subarray(start, end)
      if (pendingLength + piece.length > MAX_ITEM_LINE_BYTES) throw new Error('EXPORT_MANIFEST_INVALID')
      line(Buffer.concat([...pending, piece]).toString('utf8'))
      pending = []; pendingLength = 0
      start = end + 1
    }
    if (start < bytesRead) {
      const rest = Buffer.from(chunk.subarray(start, bytesRead))
      pendingLength += rest.length
      if (pendingLength > MAX_ITEM_LINE_BYTES) throw new Error('EXPORT_MANIFEST_INVALID')
      pending.push(rest)
    }
  }
  if (pendingLength) line(Buffer.concat(pending).toString('utf8'))
  if (!ended) throw new Error('EXPORT_MANIFEST_INVALID')
  return { manifest: projection.finish(), length }
}

/** Recheck access after I/O; a chosen target alone never grants manifest reads. */
export async function readExportManifest(path: unknown, ports: { hasReceipt(path: unknown): path is string; checkAccess(): Promise<void> }): Promise<ChatExportManifest> {
  try {
    await ports.checkAccess()
    if (!ports.hasReceipt(path) || !isAbsolute(path) || path.includes('\0')) throw new Error('EXPORT_MANIFEST_RECEIPT_REQUIRED')
    const target = resolve(path), root = parse(target).root
    let current = root
    for (const part of relative(root, target).split(sep)) {
      current = resolve(current, part)
      const metadata = await lstat(current)
      if (metadata.isSymbolicLink()) throw new Error('EXPORT_MANIFEST_UNSAFE_FILE')
    }
    const canonical = await realpath(target)
    if ((process.platform === 'win32' ? canonical.toLowerCase() !== target.toLowerCase() : canonical !== target)) throw new Error('EXPORT_MANIFEST_UNSAFE_FILE')
    const file = await open(target, 'r')
    let result: ChatExportManifest
    try {
      const before = await file.stat()
      if (!before.isFile() || before.nlink !== 1) throw new Error('EXPORT_MANIFEST_UNSAFE_FILE')
      if (before.size > MAX_MANIFEST_BYTES) throw new Error('EXPORT_MANIFEST_TOO_LARGE')
      let length = 0
      if (before.size <= MAX_WHOLE_MANIFEST_BYTES) {
        const buffer = Buffer.alloc(MAX_WHOLE_MANIFEST_BYTES + 1)
        while (length < buffer.length) {
          const read = await file.read(buffer, length, buffer.length - length, length)
          if (!read.bytesRead) break
          length += read.bytesRead
        }
        if (length !== before.size) throw new Error('EXPORT_MANIFEST_CHANGED')
        result = projectExportManifest(buffer.subarray(0, length).toString('utf8'))
      } else {
        const streamed = await projectExportManifestLines(file, before.size)
        length = streamed.length
        result = streamed.manifest
      }
      const after = await file.stat(), pathAfter = await lstat(target)
      if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || pathAfter.isSymbolicLink() || pathAfter.ino !== before.ino || pathAfter.dev !== before.dev) throw new Error('EXPORT_MANIFEST_CHANGED')
      if (await realpath(target) !== canonical) throw new Error('EXPORT_MANIFEST_CHANGED')
    } finally { await file.close() }
    await ports.checkAccess()
    if (!ports.hasReceipt(path)) throw new Error('EXPORT_MANIFEST_RECEIPT_REQUIRED')
    return result
  } catch (reason) {
    const code = reason instanceof Error ? reason.message : ''
    if (/^EXPORT_MANIFEST_[A-Z_]+$/.test(code) || code === 'APP_LOCK_LOCKED') throw new Error(code)
    throw new Error('EXPORT_MANIFEST_READ_FAILED')
  }
}
