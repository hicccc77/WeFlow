import { randomUUID } from 'node:crypto'
import { mkdir, open } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { IMAGE_VIEWER_FETCH_KINDS, MOMENT_VIEWER_MAX_ITEMS, type WeFlowLiteImageViewerAction, type WeFlowLiteImageViewerActionRequest, type WeFlowLiteImageViewerFetchKind } from '../shared/image-viewer.ts'

const SESSION = /^[A-Za-z0-9_-]{1,64}$/
const ACTIONS: readonly WeFlowLiteImageViewerAction[] = ['save', 'copy', 'open', 'locate', 'previous', 'next', 'fetch']
/** As the cache reader: WeChat HD photos reach 16 MiB; nothing legitimate passes 64 MiB. */
export const VIEWER_ACTION_MAX_BYTES = 64 * 1024 * 1024
const fail = (code: string): never => { throw new Error(`IMAGE_VIEWER_${code}`) }

/** Shape check only; Main still resolves the picture from the session it shows (ImageViewerController.actionTarget). */
export function imageViewerActionRequest(value: unknown): WeFlowLiteImageViewerActionRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('ACTION_INVALID')
  const { session, action, index, point, fetch } = value as Record<string, unknown>
  if (typeof session !== 'string' || !SESSION.test(session) || !ACTIONS.includes(action as WeFlowLiteImageViewerAction)) return fail('ACTION_INVALID')
  if (index !== undefined && (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= MOMENT_VIEWER_MAX_ITEMS)) return fail('ACTION_INVALID')
  // 复制 copies the picture under a point of the viewer page; other actions take none.
  const coordinate = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100_000
  let checked: { x: number; y: number } | undefined
  if (action === 'copy') {
    const { x, y } = (point && typeof point === 'object' && !Array.isArray(point) ? point : {}) as Record<string, unknown>
    if (!coordinate(x) || !coordinate(y)) return fail('ACTION_INVALID')
    checked = { x: Math.round(x as number), y: Math.round(y as number) }
  } else if (point !== undefined) return fail('ACTION_INVALID')
  // 从微信下载 names what to fetch; no other action takes it.
  if (action === 'fetch' ? !IMAGE_VIEWER_FETCH_KINDS.includes(fetch as WeFlowLiteImageViewerFetchKind) || index !== undefined : fetch !== undefined) return fail('ACTION_INVALID')
  return { session, action: action as WeFlowLiteImageViewerAction, ...(index !== undefined ? { index } : {}), ...(checked ? { point: checked } : {}), ...(action === 'fetch' ? { fetch: fetch as WeFlowLiteImageViewerFetchKind } : {}) }
}

export type ViewerImageFormat = { extension: 'jpg' | 'png' | 'gif' | 'webp' | 'bmp'; name: string; accepted: string[] }
const FORMATS: Record<ViewerImageFormat['extension'], ViewerImageFormat> = {
  jpg: { extension: 'jpg', name: 'JPEG 图片', accepted: ['.jpg', '.jpeg'] },
  png: { extension: 'png', name: 'PNG 图片', accepted: ['.png'] },
  gif: { extension: 'gif', name: 'GIF 动图', accepted: ['.gif'] },
  webp: { extension: 'webp', name: 'WebP 图片', accepted: ['.webp'] },
  bmp: { extension: 'bmp', name: 'BMP 图片', accepted: ['.bmp'] }
}

/** The picture's real format, read from its bytes; anything else is neither saved nor opened. */
export function sniffViewerImage(bytes: Uint8Array): ViewerImageFormat | undefined {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end))
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return FORMATS.jpg
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return FORMATS.png
  if (bytes.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return FORMATS.gif
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return FORMATS.webp
  if (bytes.length >= 2 && ascii(0, 2) === 'BM') return FORMATS.bmp
  return undefined
}

/** WeChat's own naming, 微信图片_20261005143012.jpg; a 朋友圈 picture adds its place in the post. */
export function viewerFileName(kind: 'chat' | 'moment', extension: string, now: Date, index?: number): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return kind === 'moment' ? `朋友圈图片_${stamp}_${(index ?? 0) + 1}.${extension}` : `微信图片_${stamp}.${extension}`
}

export function viewerImageBytes(bytes: Uint8Array): { bytes: Uint8Array; format: ViewerImageFormat } {
  if (!bytes.length || bytes.length > VIEWER_ACTION_MAX_BYTES) return fail('CONTENT_INVALID')
  const format = sniffViewerImage(bytes)
  return format ? { bytes, format } : fail('FORMAT_INVALID')
}

export type ViewerSavePorts = {
  /** Lock, account and the viewer still showing this picture; throws when the save must stop. */
  check(): Promise<void>
  choose(defaultName: string, format: ViewerImageFormat): Promise<string | undefined>
}

/** 保存: only a user-chosen new file is written, never an overwrite; admission is checked again around the write. */
export async function saveViewerImage(bytes: Uint8Array, defaultName: string, ports: ViewerSavePorts): Promise<{ saved: boolean; fileName?: string }> {
  const { format } = viewerImageBytes(bytes)
  let destination: string | undefined
  try { destination = await ports.choose(defaultName, format) } catch { fail('SAVE_DIALOG_FAILED') }
  if (destination === undefined) return { saved: false }
  if (typeof destination !== 'string' || !isAbsolute(destination) || /[\x00-\x1f]/.test(destination) || !format.accepted.includes(extname(destination).toLowerCase())) fail('SAVE_DESTINATION_INVALID')
  await ports.check()
  const file = await open(destination as string, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => fail(error.code === 'EEXIST' ? 'SAVE_EXISTS' : 'SAVE_WRITE_FAILED'))
  try {
    await ports.check()
    await file.writeFile(bytes)
    await file.sync()
  } catch (reason) {
    throw reason instanceof Error && reason.message.startsWith('IMAGE_VIEWER_') ? reason : new Error('IMAGE_VIEWER_SAVE_WRITE_FAILED')
  } finally { await file.close().catch(() => undefined) }
  return { saved: true, fileName: basename(destination as string) }
}

/** 使用系统默认方式打开: a private copy in `directory`, which Alpha empties when it quits and when it starts. */
export async function writeViewerOpenCopy(bytes: Uint8Array, directory: string): Promise<string> {
  const { format } = viewerImageBytes(bytes)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, `${randomUUID()}.${format.extension}`)
  const file = await open(path, 'wx', 0o600)
  try { await file.writeFile(bytes) } finally { await file.close() }
  return path
}

/** Codes the viewer may see; anything else reads as a generic failure of that action. */
export function viewerActionFailure(action: WeFlowLiteImageViewerAction, reason: unknown): string {
  const code = reason instanceof Error ? reason.message : ''
  return /^(IMAGE_VIEWER_[A-Z_]+|IMAGE_CACHE_[A-Z_]+|APP_LOCK_LOCKED|UPDATE_OPERATION_GATE)$/.test(code) ? code : `IMAGE_VIEWER_${action.toUpperCase()}_FAILED`
}
