import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile, realpath, rm, link, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatExportReceipts } from './chat-export-files.ts'
import { MAX_LISTED_ITEMS, MAX_MANIFEST_BYTES, MAX_WHOLE_MANIFEST_BYTES, projectExportManifest, projectExportManifestLines, readExportManifest } from './chat-export-manifest.ts'

const manifest = (items: unknown[]) => JSON.stringify({ version: 1, status: 'complete', included_items: 9999, items })
const oldItem = { status: 'included', relative_path: `media/${'a'.repeat(64)}.txt`, media_kind: 'file' }

test('published media batches keep content filenames while staging and traversal paths stay untrusted', () => {
  const name=`${'b'.repeat(64)}.wav`
  const item={status:'included',media_kind:'voice'}
  for(const path of [`media/voice/${name}`,`media/voice/batch-${'c'.repeat(32)}/${name}`]) {
    assert.equal(projectExportManifest(manifest([{...item,relative_path:path}])).items[0].fileName,name)
  }
  for(const path of [`media/voice/.alpha-unpublished-${'c'.repeat(32)}/${name}`,`media/voice/batch-../${name}`,`media/voice/../${name}`]) {
    assert.notEqual(projectExportManifest(manifest([{...item,relative_path:path}])).items[0].fileName,name)
  }
})
async function fixture(run: (file: string, receipts: ChatExportReceipts) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'alpha-manifest-')))
  const file = join(root, 'media-manifest.json')
  try { await writeFile(file, manifest([oldItem])); await run(file, new ChatExportReceipts()) }
  finally { await rm(root, { recursive: true, force: true }) }
}

test('only successful manifest receipts grant reads; dialog approval and document receipts do not', async () => {
  await fixture(async (file, receipts) => {
    let checks = 0
    const ports = { hasReceipt: (p: unknown): p is string => receipts.hasManifest(1, p), checkAccess: async () => { checks++ } }
    receipts.approveFile(1, file); receipts.record(1, file)
    await assert.rejects(readExportManifest(file, ports), /RECEIPT_REQUIRED/)
    receipts.recordManifest(2, file)
    await assert.rejects(readExportManifest(file, ports), /RECEIPT_REQUIRED/)
    receipts.recordManifest(1, file)
    assert.equal((await readExportManifest(file, ports)).saved, 1)
    assert.equal(checks, 4)
    receipts.clear(1)
    await assert.rejects(readExportManifest(file, ports), /RECEIPT_REQUIRED/)
  })
})
test('application lock is checked before read and again before returning exported filenames', async () => {
  await fixture(async (file, receipts) => {
    receipts.recordManifest(1, file)
    const hasReceipt = (p: unknown): p is string => receipts.hasManifest(1, p)
    await assert.rejects(readExportManifest(file, { hasReceipt, checkAccess: async () => { throw new Error('APP_LOCK_LOCKED') } }), /APP_LOCK_LOCKED/)
    let checks = 0
    await assert.rejects(readExportManifest(file, { hasReceipt, checkAccess: async () => { if (++checks === 2) throw new Error('APP_LOCK_LOCKED') } }), /APP_LOCK_LOCKED/)
  })
})
test('projection supports old fields, empty files, overflow and unknown statuses without trusting totals', () => {
  const result = projectExportManifest(manifest([
    { ...oldItem, size_bytes: 0, original_filename: '空文件.txt', message_index_1based: 4, data_base64: 'private', source_ref: 'private' },
    { status: 'not_found', media_kind: 'voice', error_code: 'C:/private-path' },
    { status: 'item_limit', message_id: '*', omitted_items: 5 },
    { status: 'expansion_limit', error_code: 'export.embedded_depth_limit' },
    { status: '__proto__', media_kind: '__proto__', error_code: '__proto__', original_filename: 'C:/secret' }
  ]))
  assert.deepEqual([result.saved, result.failed, result.unknown], [1, 6, 2])
  assert.equal(result.items[0].fileName, '空文件.txt')
  assert.equal(result.items[0].messageIndex, 4)
  assert.match(result.items[1].reason, /本机未找到/)
  assert.match(result.items[3].reason, /8 层/)
  assert.equal(result.items[4].status, 'unknown')
  assert.equal(typeof result.items[4].reason, 'string')
  assert.doesNotMatch(JSON.stringify(result), /private|secret|__proto__|data_base64|source_ref/)
  assert.match(projectExportManifest(manifest([oldItem])).items[0].fileName, /^a{64}\.txt$/)
})
test('a failure carries its error and reason codes as a diagnostic, never other text', () => {
  const result = projectExportManifest(manifest([
    { status: 'identity_missing', media_kind: 'file', error_code: 'export.media_identity_missing', error_detail: 'md5_invalid', original_filename: '报告.pdf' },
    { status: 'resolve_failed', media_kind: 'file', error_code: 'export.media_resolve_failed', error_detail: 'C:/Users/x/secret.pdf' },
    { status: 'not_found', media_kind: 'image', error_code: 'NATIVE_IMAGE_MEDIA_NOT_FOUND' },
    { status: 'not_found', media_kind: 'voice', error_code: 'C:/private-path', error_detail: 'md5_invalid' },
    { ...oldItem, error_code: 'export.media_not_found' }
  ]))
  assert.equal(result.items[0].fileName, '报告.pdf')
  assert.deepEqual(result.items.map(item => item.diagnostic), [
    'export.media_identity_missing · md5_invalid', 'export.media_resolve_failed', 'NATIVE_IMAGE_MEDIA_NOT_FOUND', undefined, undefined])
  assert.doesNotMatch(JSON.stringify(result), /secret|private/)
})
test('malformed JSON and multiple overflow rows are rejected', () => {
  for (const raw of ['{', 'null', '[]', '{"version":2,"items":[]}', manifest([null]), manifest([{ status: {} }])]) {
    assert.throws(() => projectExportManifest(raw), /MANIFEST_INVALID/)
  }
  assert.throws(() => projectExportManifest(manifest(Array(2).fill({ status: 'item_limit', message_id: '*' }))), /TOO_MANY_ITEMS/)
  assert.equal(projectExportManifest(manifest([...Array(512).fill(oldItem), { status: 'item_limit', message_id: '*', omitted_items: 3 }])).failed, 3)
})
const v2Saved = (index: number) => ({ message_id: String(index), message_index_1based: index, media_kind: 'image', status: 'included', relative_path: `media/image/${index.toString(16).padStart(64, '0')}.jpg` })
const v2Failed = (index: number) => ({ message_id: String(index), message_index_1based: index, media_kind: 'video', status: 'not_found', error_code: 'export.media_not_found' })
test('long manifests count every item and list the failed ones first', () => {
  const items = Array.from({ length: 600 }, (_, index) => index % 12 === 5 ? v2Failed(index + 1) : v2Saved(index + 1))
  const result = projectExportManifest(manifest(items))
  assert.deepEqual([result.saved, result.failed, result.unknown], [550, 50, 0])
  assert.equal(result.items.length, MAX_LISTED_ITEMS)
  assert.equal(result.omitted, 100)
  assert.ok(result.items.slice(0, 50).every(item => item.status === 'failed'))
  assert.equal(result.items[50].fileName, `${(1).toString(16).padStart(64, '0')}.jpg`)
  // Short manifests keep their order and have nothing omitted.
  const short = projectExportManifest(manifest([v2Saved(1), v2Failed(2), { ...v2Saved(3), media_kind: 'voice', relative_path: `media/voice/${'b'.repeat(64)}.silk`, note: 'voice_original_format' }]))
  assert.deepEqual(short.items.map(item => item.status), ['saved', 'failed', 'saved'])
  assert.equal(short.omitted, undefined)
  assert.match(short.items[2].reason, /SILK/)
})
/** The export center's layout: header, one item per line, closing lines. */
const lines = (items: unknown[]) => `{\n  "version": 1,\n  "status": "partial",\n  "items": [${items.map((item, index) => `${index ? ',' : ''}\n    ${JSON.stringify(item)}`).join('')}\n  ]\n}\n`
const source = (text: string, step: number) => {
  const bytes = Buffer.from(text)
  return {
    // A few bytes per read: lines and characters cross chunk edges.
    read: async (buffer: Buffer, offset: number, length: number, position: number) => {
      const count = Math.max(0, Math.min(step, length, bytes.length - position))
      bytes.copy(buffer, offset, position, position + count)
      return { bytesRead: count, buffer }
    }
  }
}
test('line-by-line manifests read across chunk edges and reject other shapes', async () => {
  const text = lines([v2Saved(1), { ...v2Failed(2), original_filename: '报告 最终版.pdf', media_kind: 'file' }, v2Saved(3)])
  const { manifest: result, length } = await projectExportManifestLines(source(text, 7) as never, Buffer.byteLength(text))
  assert.equal(length, Buffer.byteLength(text))
  assert.deepEqual([result.saved, result.failed], [2, 1])
  assert.equal(result.items[1].fileName, '报告 最终版.pdf')
  for (const broken of [text.replace('\n  ]\n}\n', '\n'), text.replace('"version": 1', '"version": 2'), text.replace(',\n    {"message_id":"2"', ',\n    {"message_id":2,'), `${text}x\n`]) {
    await assert.rejects(projectExportManifestLines(source(broken, 4096) as never, Buffer.byteLength(broken)), /MANIFEST_INVALID/)
  }
})
test('manifests above the whole-file size are streamed', async () => {
  await fixture(async (file, receipts) => {
    receipts.recordManifest(1, file)
    const count = Math.ceil(MAX_WHOLE_MANIFEST_BYTES / 150) + 10
    await writeFile(file, lines(Array.from({ length: count }, (_, index) => index === count - 1 ? v2Failed(index + 1) : v2Saved(index + 1))))
    const result = await readExportManifest(file, { hasReceipt: (p: unknown): p is string => receipts.hasManifest(1, p), checkAccess: async () => {} })
    assert.deepEqual([result.saved, result.failed], [count - 1, 1])
    assert.equal(result.items[0].status, 'failed')
    assert.equal(result.omitted, count - MAX_LISTED_ITEMS)
  })
})
test('file size cap and malformed file data fail with bounded codes', async () => {
  await fixture(async (file, receipts) => {
    receipts.recordManifest(1, file)
    const ports = { hasReceipt: (p: unknown): p is string => receipts.hasManifest(1, p), checkAccess: async () => {} }
    await truncate(file, MAX_MANIFEST_BYTES + 1)
    await assert.rejects(readExportManifest(file, ports), /EXPORT_MANIFEST_TOO_LARGE/)
    await writeFile(file, '{broken')
    await assert.rejects(readExportManifest(file, ports), /EXPORT_MANIFEST_INVALID/)
    await rm(file)
    await assert.rejects(readExportManifest(file, ports), error => error instanceof Error && error.message === 'EXPORT_MANIFEST_READ_FAILED')
  })
})
test('hard-linked files and receipts cleared during access checks cannot leak manifest data', async () => {
  await fixture(async (file, receipts) => {
    receipts.recordManifest(1, file)
    const other = join(file, '..', 'linked.json')
    await link(file, other)
    const hasReceipt = (p: unknown): p is string => receipts.hasManifest(1, p)
    await assert.rejects(readExportManifest(file, { hasReceipt, checkAccess: async () => {} }), /UNSAFE_FILE/)
    await rm(other)
    let calls = 0
    await assert.rejects(readExportManifest(file, { hasReceipt, checkAccess: async () => { if (++calls === 2) receipts.clear(1) } }), /RECEIPT_REQUIRED/)
  })
})
