import { mkdir, open, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import type { ReportCaptureRect, ReportImageFile } from '../shared/aggregate-analysis.ts'

// 年度报告 / 双人报告 image export. Like WeFlow (main.ts:5408-5455) the
// renderer captures pages of its own window and Main writes them as PNGs into
// a fresh folder, adding _2, _3 on collision. Unlike WeFlow, Main asks for the
// parent folder itself, validates every name and byte, never overwrites, and
// reports stable codes without paths.

export const MAX_CAPTURE_SIDE = 8192
export const MAX_REPORT_IMAGES = 64
export const MAX_REPORT_IMAGE_BYTES = 32 * 1024 * 1024
/** Bounds one save call; a full report is a dozen pages of a few MiB each. */
export const MAX_REPORT_EXPORT_BYTES = 512 * 1024 * 1024
const MAX_NAME_CHARS = 80
const MAX_UNIQUE_SUFFIX = 999
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const CONTROL = /[\x00-\x1f\x7f-\x9f]/gu
const RESERVED = /[<>:"/\\|?*]/gu
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu

const fail = (code: string): never => { throw new Error(code) }
const requestInvalid = (): never => fail('REPORT_EXPORT_REQUEST_INVALID')

/**
 * One path segment: control characters dropped, separators and Windows-reserved
 * characters replaced, at most 80 characters, no leading dot, no trailing dot or
 * space and no device name. Empty results are rejected, never defaulted.
 */
export function reportPathSegment(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096) return requestInvalid()
  const cleaned = value.normalize('NFC').replace(CONTROL, '').replace(RESERVED, '_').trim()
  const name = Array.from(cleaned).slice(0, MAX_NAME_CHARS).join('').replace(/[. ]+$/u, '').replace(/^\./u, '_')
  if (!name) return requestInvalid()
  return DEVICE.test(name) ? `_${name}` : name
}

export const reportFolderName = (value: unknown): string => reportPathSegment(value)

const isPng = (data: Uint8Array): boolean => PNG_SIGNATURE.every((byte, index) => data[index] === byte)

/** 1..64 distinct `*.png` names (case-insensitive after sanitising), each a PNG of at most 32 MiB. */
export function reportImageFiles(value: unknown): ReportImageFile[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_REPORT_IMAGES) return requestInvalid()
  const names = new Set<string>()
  let total = 0
  return value.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return requestInvalid()
    const { name, data } = raw as Record<string, unknown>
    if (typeof name !== 'string' || !/\.png$/iu.test(name)) return requestInvalid()
    const file = `${reportPathSegment(name.slice(0, -4))}.png`
    if (names.has(file.toLowerCase())) return requestInvalid()
    names.add(file.toLowerCase())
    if (!(data instanceof Uint8Array) || data.byteLength < PNG_SIGNATURE.length || data.byteLength > MAX_REPORT_IMAGE_BYTES || !isPng(data)) return requestInvalid()
    total += data.byteLength
    if (total > MAX_REPORT_EXPORT_BYTES) return requestInvalid()
    return { name: file, data }
  })
}

/**
 * How far a rectangle may reach past the content area and still be cut back to it. The renderer
 * rounds fractional CSS pixels and the content size is whole DIPs, so under fractional display
 * scaling (125 %, 150 %) a slice flush with the window's bottom or right edge lands a pixel past it.
 */
const CAPTURE_EDGE_SLACK = 2

/**
 * Converts renderer CSS-pixel capture coordinates into Electron DIP coordinates
 * when webContents zoom differs from 1; invalid shapes pass through unchanged
 * so `reportCaptureRect` still rejects them with `REPORT_CAPTURE_RECT_INVALID`.
 */
export function scaleCaptureRect(value: unknown, zoomFactor: number): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  if (!Number.isFinite(zoomFactor) || zoomFactor <= 0 || zoomFactor === 1) return value
  const { x, y, width, height } = value as Record<string, unknown>
  if (![x, y, width, height].every(item => typeof item === 'number' && Number.isSafeInteger(item))) return value
  if ((x as number) < 0 || (y as number) < 0 || (width as number) < 1 || (height as number) < 1) return value
  return {
    x: Math.round((x as number) * zoomFactor),
    y: Math.round((y as number) * zoomFactor),
    width: Math.max(1, Math.round((width as number) * zoomFactor)),
    height: Math.max(1, Math.round((height as number) * zoomFactor))
  }
}

/** Integer CSS-pixel rectangle inside the calling window's content area, each side 1..8192. */
export function reportCaptureRect(value: unknown, content: { width: number; height: number }): ReportCaptureRect {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('REPORT_CAPTURE_RECT_INVALID')
  const { x, y, width, height } = value as Record<string, unknown>
  const integer = (item: unknown, min: number, max: number): number =>
    typeof item === 'number' && Number.isSafeInteger(item) && item >= min && item <= max ? item : fail('REPORT_CAPTURE_RECT_INVALID')
  const rect = { x: integer(x, 0, MAX_CAPTURE_SIDE), y: integer(y, 0, MAX_CAPTURE_SIDE), width: integer(width, 1, MAX_CAPTURE_SIDE), height: integer(height, 1, MAX_CAPTURE_SIDE) }
  const right = Math.floor(content.width), bottom = Math.floor(content.height)
  if (rect.x + rect.width > right + CAPTURE_EDGE_SLACK || rect.y + rect.height > bottom + CAPTURE_EDGE_SLACK) fail('REPORT_CAPTURE_RECT_INVALID')
  const clipped = { ...rect, width: Math.min(rect.width, right - rect.x), height: Math.min(rect.height, bottom - rect.y) }
  if (clipped.width < 1 || clipped.height < 1) fail('REPORT_CAPTURE_RECT_INVALID')
  return clipped
}

export type ReportCapturePorts = {
  /** Content size of the sender window in CSS pixels; undefined when the window is gone. */
  contentSize(): { width: number; height: number } | undefined
  capture(rect: ReportCaptureRect): Promise<{ isEmpty(): boolean; toPNG(): Uint8Array }>
}

/** PNG bytes of one on-screen region of the calling window. */
export async function captureReportRegion(rect: unknown, ports: ReportCapturePorts): Promise<Uint8Array> {
  const size = ports.contentSize()
  if (!size) return fail('REPORT_CAPTURE_FAILED')
  const region = reportCaptureRect(rect, size)
  let png: Uint8Array
  try {
    const image = await ports.capture(region)
    if (image.isEmpty()) throw new Error('empty')
    png = image.toPNG()
  } catch { return fail('REPORT_CAPTURE_FAILED') }
  if (png.byteLength < PNG_SIGNATURE.length || !isPng(png)) return fail('REPORT_CAPTURE_FAILED')
  if (png.byteLength > MAX_REPORT_IMAGE_BYTES) return fail('REPORT_CAPTURE_TOO_LARGE')
  // A copy owns its buffer, so IPC never serialises a pooled Buffer's neighbours.
  return new Uint8Array(png)
}

export type ReportSavePorts = {
  /** The user's parent folder; undefined when the dialog was cancelled. */
  choose(): Promise<string | undefined>
  /** Throws when the caller is no longer allowed to write (window gone, shutdown). */
  check(): void
  /** Test seam; defaults to an exclusive create that never replaces a file and cleans up after itself. */
  writeFile?(path: string, data: Uint8Array): Promise<void>
}

/** Exclusive create; a partly written file is removed before the failure propagates. */
async function writeExclusive(path: string, data: Uint8Array): Promise<void> {
  const file = await open(path, 'wx', 0o600)
  let failure: unknown
  try { await file.writeFile(data); await file.sync() } catch (reason) { failure = reason }
  try { await file.close() } catch (reason) { failure ??= reason }
  if (failure !== undefined) {
    await unlink(path).catch(() => undefined)
    throw failure
  }
}

/** `<parent>/<name>`, else `<name>_2`, `<name>_3`…; mkdir without recursion so an existing folder is never reused. */
async function uniqueDirectory(parent: string, name: string): Promise<string> {
  for (let index = 1; index <= MAX_UNIQUE_SUFFIX; index += 1) {
    const candidate = join(parent, index === 1 ? name : `${name}_${index}`)
    try {
      await mkdir(candidate)
      return candidate
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException)?.code !== 'EEXIST') fail('REPORT_EXPORT_WRITE_FAILED')
    }
  }
  return fail('REPORT_EXPORT_WRITE_FAILED')
}

/**
 * Validates everything before the dialog, then writes each PNG into a new
 * folder inside the chosen parent. A failed write removes only the files and
 * folder this call created.
 */
export async function saveReportImages(folderName: unknown, files: unknown, ports: ReportSavePorts): Promise<{ saved: boolean; directory?: string }> {
  const name = reportFolderName(folderName)
  const images = reportImageFiles(files)
  let parent: string | undefined
  try { parent = await ports.choose() } catch { return fail('REPORT_EXPORT_DIALOG_FAILED') }
  if (parent === undefined) return { saved: false }
  if (typeof parent !== 'string' || !isAbsolute(parent) || /[\x00-\x1f]/u.test(parent)) return fail('REPORT_EXPORT_DESTINATION_INVALID')
  ports.check()
  const directory = await uniqueDirectory(parent, name)
  const write = ports.writeFile ?? writeExclusive
  const written: string[] = []
  try {
    for (const image of images) {
      const path = join(directory, image.name)
      await write(path, image.data)
      written.push(path)
    }
  } catch {
    for (const path of written.reverse()) await unlink(path).catch(() => undefined)
    await rmdir(directory).catch(() => undefined)
    return fail('REPORT_EXPORT_WRITE_FAILED')
  }
  return { saved: true, directory }
}

export type ReportImageSavePorts = {
  /** The user's file from a Save As dialog (the OS asks before replacing); undefined when cancelled. */
  choose(defaultName: string): Promise<string | undefined>
  check(): void
  /** Test seam; defaults to a plain write the user already confirmed in the dialog. */
  writeFile?(path: string, data: Uint8Array): Promise<void>
}

/**
 * 聊天海报: one PNG to a path the user picks. The name and bytes are validated
 * like a report page before the dialog; a missing .png extension is added.
 */
export async function saveReportImage(file: unknown, ports: ReportImageSavePorts): Promise<{ saved: boolean; fileName?: string }> {
  const [image] = reportImageFiles([file])
  let target: string | undefined
  try { target = await ports.choose(image!.name) } catch { return fail('REPORT_EXPORT_DIALOG_FAILED') }
  if (target === undefined) return { saved: false }
  if (typeof target !== 'string' || !isAbsolute(target) || /[\x00-\x1f]/u.test(target)) return fail('REPORT_EXPORT_DESTINATION_INVALID')
  const path = /\.png$/iu.test(target) ? target : `${target}.png`
  ports.check()
  try { await (ports.writeFile ?? writeFile)(path, image!.data) } catch { return fail('REPORT_EXPORT_WRITE_FAILED') }
  return { saved: true, fileName: basename(path) }
}

/** A 我的足迹 table export: one UTF-8 CSV or JSON file. */
export const MAX_REPORT_TEXT_BYTES = 32 * 1024 * 1024
const TEXT_FORMATS = { csv: { label: 'CSV 表格', extension: 'csv' }, json: { label: 'JSON 数据', extension: 'json' } } as const
export type ReportTextFormat = keyof typeof TEXT_FORMATS

/** `{ name: '<stem>.csv' | '<stem>.json', data }`: a sanitised name and valid UTF-8 of at most 32 MiB. */
export function reportTextFile(value: unknown): { name: string; data: Uint8Array; format: ReportTextFormat } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return requestInvalid()
  const { name, data } = value as Record<string, unknown>
  const match = typeof name === 'string' ? /^(.*)\.(csv|json)$/iu.exec(name) : null
  if (!match || !(data instanceof Uint8Array) || data.byteLength < 1 || data.byteLength > MAX_REPORT_TEXT_BYTES) return requestInvalid()
  try { new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { return requestInvalid() }
  const format = match[2]!.toLowerCase() as ReportTextFormat
  return { name: `${reportPathSegment(match[1])}.${format}`, data, format }
}

/** The dialog filter for a text export. */
export const reportTextFilter = (format: ReportTextFormat) => ({ name: TEXT_FORMATS[format].label, extensions: [TEXT_FORMATS[format].extension] })

/** One CSV/JSON file to a path the user picks; the extension is added when missing. */
export async function saveReportText(file: unknown, ports: ReportImageSavePorts): Promise<{ saved: boolean; fileName?: string }> {
  const text = reportTextFile(file)
  let target: string | undefined
  try { target = await ports.choose(text.name) } catch { return fail('REPORT_EXPORT_DIALOG_FAILED') }
  if (target === undefined) return { saved: false }
  if (typeof target !== 'string' || !isAbsolute(target) || /[\x00-\x1f]/u.test(target)) return fail('REPORT_EXPORT_DESTINATION_INVALID')
  const extension = `.${text.format}`
  const path = target.toLowerCase().endsWith(extension) ? target : `${target}${extension}`
  ports.check()
  try { await (ports.writeFile ?? writeFile)(path, text.data) } catch { return fail('REPORT_EXPORT_WRITE_FAILED') }
  return { saved: true, fileName: basename(path) }
}
