import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  MAX_REPORT_IMAGE_BYTES, captureReportRegion, reportCaptureRect, reportImageFiles, reportPathSegment, saveReportImage, saveReportImages, scaleCaptureRect, type ReportSavePorts
} from './report-export.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const png = (tail = 0) => Uint8Array.from([...PNG, tail])

async function withTemp(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'alpha-report-export-'))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}
const ports = (parent: string | undefined, extra: Partial<ReportSavePorts> = {}): ReportSavePorts => ({ choose: async () => parent, check: () => undefined, ...extra })

test('path segments drop control characters, replace separators and reserved characters, and stay non-empty', () => {
  assert.equal(reportPathSegment('2024年度报告_分页面'), '2024年度报告_分页面')
  assert.equal(reportPathSegment('../a/b\\c:d*e?f"g<h>i|j'), '_._a_b_c_d_e_f_g_h_i_j')
  assert.equal(reportPathSegment('a\u0000b\u001fc\u007fd\u0085e'), 'abcde')
  assert.equal(reportPathSegment('  name. . '), 'name')
  assert.equal(reportPathSegment('.hidden'), '_hidden')
  assert.equal(reportPathSegment('CON'), '_CON')
  assert.equal(reportPathSegment('lpt1.report'), '_lpt1.report')
  assert.equal(reportPathSegment('好'.repeat(100)), '好'.repeat(80))
  assert.equal(reportPathSegment('😀'.repeat(81)), '😀'.repeat(80))
  for (const value of ['', '   ', '...', '\u0000', 7, null, 'x'.repeat(4097)]) assert.throws(() => reportPathSegment(value), /REPORT_EXPORT_REQUEST_INVALID/, String(value).slice(0, 20))
})

test('image lists need 1..64 distinct .png names with PNG bytes of at most 32 MiB', () => {
  assert.deepEqual(reportImageFiles([{ name: 'P00_THE_ARCHIVE.png', data: PNG }, { name: 'a/b.PNG', data: png(1) }]).map(file => file.name), ['P00_THE_ARCHIVE.png', 'a_b.png'])
  assert.equal(reportImageFiles(Array.from({ length: 64 }, (_, i) => ({ name: `P${i}.png`, data: PNG }))).length, 64)
  const big = new Uint8Array(MAX_REPORT_IMAGE_BYTES + 1); big.set(PNG)
  for (const files of [
    undefined, [], {}, Array.from({ length: 65 }, (_, i) => ({ name: `P${i}.png`, data: PNG })),
    [{ name: 'a.jpg', data: PNG }], [{ name: '.png', data: PNG }], [{ name: 'a.png', data: [...PNG] }], [{ name: 'a.png', data: 'iVBOR' }],
    [{ name: 'a.png', data: PNG.slice(0, 7) }], [{ name: 'a.png', data: Uint8Array.from([0xff, ...PNG.slice(1)]) }], [{ name: 'a.png', data: big }],
    [{ name: 'a.png', data: PNG }, { name: 'A.PNG', data: PNG }], [{ name: 'a/b.png', data: PNG }, { name: 'a_b.png', data: PNG }], [null], [{ data: PNG }]
  ]) assert.throws(() => reportImageFiles(files), /REPORT_EXPORT_REQUEST_INVALID/)
})

test('capture rectangles are integer, on screen and at most 8192 px a side', () => {
  const content = { width: 1280, height: 9000 }
  assert.deepEqual(reportCaptureRect({ x: 0, y: 0, width: 1280, height: 8192 }, content), { x: 0, y: 0, width: 1280, height: 8192 })
  assert.deepEqual(reportCaptureRect({ x: 10, y: 20, width: 30, height: 40, extra: 1 }, content), { x: 10, y: 20, width: 30, height: 40 })
  // A slice flush with the window edge that rounding pushed a pixel or two past it is cut back.
  assert.deepEqual(reportCaptureRect({ x: 1, y: 0, width: 1280, height: 10 }, content), { x: 1, y: 0, width: 1279, height: 10 })
  assert.deepEqual(reportCaptureRect({ x: 0, y: 100, width: 1280, height: 803 }, { width: 1280, height: 901 }), { x: 0, y: 100, width: 1280, height: 801 })
  assert.deepEqual(reportCaptureRect({ x: 0, y: 99, width: 1280, height: 802 }, { width: 1280.6, height: 900.4 }), { x: 0, y: 99, width: 1280, height: 801 })
  for (const rect of [
    undefined, null, [], { x: 0, y: 0, width: 0, height: 10 }, { x: -1, y: 0, width: 10, height: 10 }, { x: 0.5, y: 0, width: 10, height: 10 },
    { x: 0, y: 0, width: Number.NaN, height: 10 }, { x: 0, y: 0, width: Infinity, height: 10 }, { x: 0, y: 0, width: '10', height: 10 },
    { x: 0, y: 0, width: 10, height: 8193 }, { x: 3, y: 0, width: 1280, height: 10 }, { x: 0, y: 8000, width: 10, height: 1003 }, { x: 0, y: 0, width: 10 },
    { x: 1280, y: 0, width: 1, height: 10 }, { x: 0, y: 9000, width: 10, height: 1 }
  ]) assert.throws(() => reportCaptureRect(rect, content), /REPORT_CAPTURE_RECT_INVALID/, JSON.stringify(rect))
  assert.deepEqual(reportCaptureRect(scaleCaptureRect({ x: 0, y: 40, width: 1554, height: 960 }, 0.9), { width: 1399, height: 900 }), { x: 0, y: 36, width: 1399, height: 864 })
  assert.deepEqual(reportCaptureRect(scaleCaptureRect({ x: 0, y: 40, width: 1119, height: 680 }, 1.25), { width: 1399, height: 900 }), { x: 0, y: 50, width: 1399, height: 850 })
  assert.deepEqual(scaleCaptureRect({ x: -1, y: 0, width: 10, height: 10 }, 0.9), { x: -1, y: 0, width: 10, height: 10 })
})

test('capture returns a private copy of the PNG and maps failures to stable codes', async () => {
  const buffer = Buffer.from(png(9))
  let captured: unknown
  const bytes = await captureReportRegion({ x: 0, y: 0, width: 10, height: 10 }, {
    contentSize: () => ({ width: 100, height: 100 }),
    capture: async rect => { captured = rect; return { isEmpty: () => false, toPNG: () => buffer } }
  })
  assert.deepEqual(captured, { x: 0, y: 0, width: 10, height: 10 })
  assert.deepEqual([...bytes], [...buffer])
  assert.notEqual(bytes.buffer, buffer.buffer)
  const ok = { isEmpty: () => false, toPNG: () => png() }
  await assert.rejects(captureReportRegion({ x: 0, y: 0, width: 10, height: 10 }, { contentSize: () => undefined, capture: async () => ok }), /REPORT_CAPTURE_FAILED/)
  await assert.rejects(captureReportRegion({ x: 95, y: 0, width: 10, height: 10 }, { contentSize: () => ({ width: 100, height: 100 }), capture: async () => ok }), /REPORT_CAPTURE_RECT_INVALID/)
  for (const capture of [
    async () => { throw new Error('C:\\Users\\secret') }, async () => ({ isEmpty: () => true, toPNG: () => png() }), async () => ({ isEmpty: () => false, toPNG: () => new Uint8Array([1, 2]) })
  ]) await assert.rejects(captureReportRegion({ x: 0, y: 0, width: 1, height: 1 }, { contentSize: () => ({ width: 10, height: 10 }), capture }), /^Error: REPORT_CAPTURE_FAILED$/)
  const huge = new Uint8Array(MAX_REPORT_IMAGE_BYTES + 1); huge.set(PNG)
  await assert.rejects(captureReportRegion({ x: 0, y: 0, width: 1, height: 1 }, { contentSize: () => ({ width: 10, height: 10 }), capture: async () => ({ isEmpty: () => false, toPNG: () => huge }) }), /REPORT_CAPTURE_TOO_LARGE/)
})

test('save writes the PNGs into a new folder and adds _2, _3 instead of reusing one', () => withTemp(async root => {
  const files = [{ name: 'P00_A.png', data: png(1) }, { name: 'P01_B.png', data: png(2) }]
  const first = await saveReportImages('2024年度报告_分页面', files, ports(root))
  assert.deepEqual(first, { saved: true, directory: join(root, '2024年度报告_分页面') })
  assert.deepEqual((await readdir(first.directory!)).sort(), ['P00_A.png', 'P01_B.png'])
  assert.deepEqual([...await readFile(join(first.directory!, 'P01_B.png'))], [...png(2)])
  await writeFile(join(root, '2024年度报告_分页面_2'), 'not a folder')
  const second = await saveReportImages('2024年度报告_分页面', files, ports(root))
  assert.equal(second.directory, join(root, '2024年度报告_分页面_3'))
  assert.deepEqual((await readdir(first.directory!)).sort(), ['P00_A.png', 'P01_B.png'])
}))

test('save validates before the dialog, honours cancel and re-checks the caller after it', () => withTemp(async root => {
  let asked = 0
  const counting = ports(root, { choose: async () => { asked += 1; return root } })
  await assert.rejects(saveReportImages('', [{ name: 'a.png', data: PNG }], counting), /REPORT_EXPORT_REQUEST_INVALID/)
  await assert.rejects(saveReportImages('报告', [{ name: 'a.png', data: new Uint8Array(8) }], counting), /REPORT_EXPORT_REQUEST_INVALID/)
  assert.equal(asked, 0)
  assert.deepEqual(await saveReportImages('报告', [{ name: 'a.png', data: PNG }], ports(undefined)), { saved: false })
  await assert.rejects(saveReportImages('报告', [{ name: 'a.png', data: PNG }], ports(root, { choose: async () => { throw new Error(root) } })), /^Error: REPORT_EXPORT_DIALOG_FAILED$/)
  await assert.rejects(saveReportImages('报告', [{ name: 'a.png', data: PNG }], ports('relative/dir')), /REPORT_EXPORT_DESTINATION_INVALID/)
  await assert.rejects(saveReportImages('报告', [{ name: 'a.png', data: PNG }], ports(root, { check: () => { throw new Error('REPORT_EXPORT_SENDER_INVALID') } })), /REPORT_EXPORT_SENDER_INVALID/)
  assert.deepEqual(await readdir(root), [])
}))

test('a failed write removes only what this save created and never leaks a path', () => withTemp(async root => {
  const files = [{ name: 'P00.png', data: PNG }, { name: 'P01.png', data: PNG }]
  let writes = 0
  const failing = ports(root, {
    writeFile: async (path, data) => {
      writes += 1
      if (writes === 2) throw Object.assign(new Error(`ENOSPC: ${path}`), { code: 'ENOSPC' })
      await writeFile(path, data, { flag: 'wx' })
    }
  })
  await assert.rejects(saveReportImages('报告', files, failing), /^Error: REPORT_EXPORT_WRITE_FAILED$/)
  assert.deepEqual(await readdir(root), [])
  // The parent is a file: mkdir fails without a path in the code.
  const parentFile = join(root, 'file')
  await writeFile(parentFile, 'x')
  await assert.rejects(saveReportImages('报告', files, ports(parentFile)), /^Error: REPORT_EXPORT_WRITE_FAILED$/)
}))

test('a single poster PNG is validated before the dialog and saved where the user picked', () => withTemp(async root => {
  let offered = ''
  const choose = (target: string | undefined) => ({ choose: async (name: string) => { offered = name; return target }, check: () => undefined })
  await assert.rejects(saveReportImage({ name: '海报.png', data: new Uint8Array(8) }, choose(join(root, 'x.png'))), /REPORT_EXPORT_REQUEST_INVALID/)
  assert.equal(offered, '')
  assert.deepEqual(await saveReportImage({ name: '聊天海报:项目群.png', data: PNG }, choose(undefined)), { saved: false })
  assert.equal(offered, '聊天海报_项目群.png')
  await assert.rejects(saveReportImage({ name: 'a.png', data: PNG }, choose('relative.png')), /REPORT_EXPORT_DESTINATION_INVALID/)
  // A missing extension is added; the bytes land as given.
  assert.deepEqual(await saveReportImage({ name: 'a.png', data: PNG }, choose(join(root, 'poster'))), { saved: true, fileName: 'poster.png' })
  assert.deepEqual(new Uint8Array(await readFile(join(root, 'poster.png'))), PNG)
  await assert.rejects(saveReportImage({ name: 'a.png', data: PNG }, { ...choose(join(root, 'b.png')), check: () => { throw new Error('REPORT_EXPORT_SENDER_INVALID') } }), /REPORT_EXPORT_SENDER_INVALID/)
  assert.deepEqual((await readdir(root)).sort(), ['poster.png'])
}))
