import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { revealChatExportDirectory } from './chat-export-reveal.ts'

const run = '11111111-1111-4111-8111-111111111111'
async function fixture(work: (root: string) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'alpha-export-reveal-test-')))
  try { await work(root) } finally { await rm(root, { recursive: true, force: true }) }
}

test('requests only the bound run directory after checking access before and after metadata reads', async () => fixture(async (root) => {
  await mkdir(join(root, run)); const calls: string[] = []
  const result = await revealChatExportDirectory(root, run, { check: async () => { calls.push('check') }, reveal: (path) => { calls.push(path) } })
  assert.deepEqual(result, { requested: true }); assert.deepEqual(calls, ['check', 'check', 'check', join(root, run)])
}))

test('invalid UUIDs and relative or malformed roots never reach the system callback', async () => fixture(async (root) => {
  let called = false
  const ports = { check: async () => {}, reveal: () => { called = true } }
  for (const id of ['', '../other', '00000000-0000-0000-0000-000000000000', run.toUpperCase().replace('1111', 'ABCD')]) await assert.rejects(revealChatExportDirectory(root, id, ports), /CHAT_EXPORT_REVEAL_REQUEST_INVALID/)
  await assert.rejects(revealChatExportDirectory('relative', run, ports), /CHAT_EXPORT_REVEAL_ROOT_INVALID/)
  await assert.rejects(revealChatExportDirectory(root + '\0', run, ports), /CHAT_EXPORT_REVEAL_ROOT_INVALID/)
  assert.equal(called, false)
}))

test('missing directories and a run path containing a file are rejected without leaking paths', async () => fixture(async (root) => {
  const ports = { check: async () => {}, reveal: () => { assert.fail('unexpected reveal') } }
  await assert.rejects(revealChatExportDirectory(root, run, ports), { message: 'CHAT_EXPORT_REVEAL_DIRECTORY_UNAVAILABLE' })
  await writeFile(join(root, run), 'fixture')
  await assert.rejects(revealChatExportDirectory(root, run, ports), { message: 'CHAT_EXPORT_REVEAL_DIRECTORY_INVALID' })
}))

test('root or run symlink and Windows junction directories are rejected', async () => fixture(async (root) => {
  const actual = join(root, 'actual'); await mkdir(actual)
  const redirected = join(root, 'redirected'); await symlink(actual, redirected, process.platform === 'win32' ? 'junction' : 'dir')
  const ports = { check: async () => {}, reveal: () => { assert.fail('unexpected reveal') } }
  await assert.rejects(revealChatExportDirectory(redirected, run, ports), /DIRECTORY_INVALID/)
  await symlink(actual, join(root, run), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(revealChatExportDirectory(root, run, ports), /DIRECTORY_INVALID/)
  await rm(join(root, run)); await rm(redirected)
}))

test('access revocation and directory replacement before reveal keep the callback uncalled', async () => fixture(async (root) => {
  await mkdir(join(root, run)); let checks = 0
  await assert.rejects(revealChatExportDirectory(root, run, { check: async () => { if (++checks === 2) throw new Error(root) }, reveal: () => { assert.fail('unexpected reveal') } }), { message: 'CHAT_EXPORT_REVEAL_NOT_ALLOWED' })
  checks = 0
  await assert.rejects(revealChatExportDirectory(root, run, { check: async () => { if (++checks === 3) throw new Error(root) }, reveal: () => { assert.fail('unexpected reveal') } }), { message: 'CHAT_EXPORT_REVEAL_NOT_ALLOWED' })
  checks = 0
  await assert.rejects(revealChatExportDirectory(root, run, { check: async () => {
    if (++checks === 2) { await rename(join(root, run), join(root, 'retained-original')); await mkdir(join(root, run)) }
  }, reveal: () => { assert.fail('unexpected reveal') } }), { message: 'CHAT_EXPORT_REVEAL_DIRECTORY_CHANGED' })
}))

test('system callback failures return only a stable code', async () => fixture(async (root) => {
  await mkdir(join(root, run))
  await assert.rejects(revealChatExportDirectory(root, run, { check: async () => {}, reveal: () => { throw new Error(root) } }), { message: 'CHAT_EXPORT_REVEAL_REQUEST_FAILED' })
}))

test('directory replacement during the final async access check is rejected', async () => fixture(async (root) => {
  await mkdir(join(root, run)); let checks = 0
  await assert.rejects(revealChatExportDirectory(root, run, { check: async () => {
    if (++checks === 3) { await rename(join(root, run), join(root, 'previous')); await mkdir(join(root, run)) }
  }, reveal: () => { assert.fail('must not reveal a replaced directory') } }), /DIRECTORY_CHANGED/)
}))
