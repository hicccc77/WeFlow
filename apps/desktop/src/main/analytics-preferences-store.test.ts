import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { AnalyticsPreferencesStore } from './analytics-preferences-store.ts'

const fileName = (accountId: string) => `${createHash('sha256').update(accountId).digest('hex')}.json`
async function withRoot(run: (root: string) => Promise<void>) {
  const parent = await mkdtemp(join(tmpdir(), 'alpha-analytics-prefs-'))
  try { await run(join(parent, 'analytics-preferences')) } finally { await rm(parent, { recursive: true, force: true }) }
}

test('missing preferences read as revision 0; writes are revision-checked and account scoped', () => withRoot(async root => {
  const store = new AnalyticsPreferencesStore(root)
  assert.deepEqual(await store.get('wxid_me'), { accountId: 'wxid_me', revision: 0, excludedConversationIds: [] })
  const saved = await store.setExcluded('wxid_me', 0, [' wxid_a ', 'wxid_a', 'wxid_b'])
  assert.deepEqual(saved, { accountId: 'wxid_me', revision: 1, excludedConversationIds: ['wxid_a', 'wxid_b'] })
  assert.deepEqual(await new AnalyticsPreferencesStore(root).get('wxid_me'), saved)
  await assert.rejects(store.setExcluded('wxid_me', 0, []), /ANALYTICS_PREFERENCES_CONFLICT/)
  assert.deepEqual(await store.get('wxid_other'), { accountId: 'wxid_other', revision: 0, excludedConversationIds: [] })
  assert.equal((await store.setExcluded('wxid_me', 1, [])).revision, 2)
  // The file holds the account hash, not the id, and no temporary leftovers.
  assert.deepEqual(await readdir(root), [fileName('wxid_me')])
  const stored = await readFile(join(root, fileName('wxid_me')), 'utf8')
  assert.equal(stored.includes('wxid_me'), false)
  // A file copied under another account's name does not leak across accounts.
  await writeFile(join(root, fileName('wxid_other')), stored)
  assert.equal((await store.get('wxid_other')).revision, 0)
}))

test('concurrent writers quoting one revision cannot both succeed', () => withRoot(async root => {
  const store = new AnalyticsPreferencesStore(root)
  const results = await Promise.allSettled([store.setExcluded('a', 0, ['x']), store.setExcluded('a', 0, ['y'])])
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected'])
  assert.match(String((results[1] as PromiseRejectedResult).reason), /CONFLICT/)
  assert.deepEqual((await store.get('a')).excludedConversationIds, ['x'])
}))

test('corrupt files read as empty, are not rewritten by reads, and need an explicit revision-0 write', () => withRoot(async root => {
  const store = new AnalyticsPreferencesStore(root)
  await store.setExcluded('a', 0, ['x'])
  const path = join(root, fileName('a'))
  for (const content of ['{broken', JSON.stringify({ schema: 'other', revision: 3, excludedConversationIds: [] }),
    JSON.stringify({ schema: 'alpha.analytics-preferences.v1', account: createHash('sha256').update('a').digest('hex'), revision: 3, excludedConversationIds: [''] })]) {
    await writeFile(path, content)
    assert.deepEqual(await store.get('a'), { accountId: 'a', revision: 0, excludedConversationIds: [] })
    assert.equal(await readFile(path, 'utf8'), content)
    await assert.rejects(store.setExcluded('a', 1, ['y']), /CONFLICT/)
    assert.equal(await readFile(path, 'utf8'), content)
  }
  assert.equal((await store.setExcluded('a', 0, ['y'])).revision, 1)
  assert.deepEqual((await store.get('a')).excludedConversationIds, ['y'])
}))

test('a failed replace reports a stable code and leaves no temporary file', () => withRoot(async root => {
  const store = new AnalyticsPreferencesStore(root)
  await mkdir(join(root, fileName('a')), { recursive: true })
  await assert.rejects(store.setExcluded('a', 0, ['x']), /ANALYTICS_PREFERENCES_WRITE_FAILED/)
  assert.deepEqual(await readdir(root), [fileName('a')])
  await rm(join(root, fileName('a')), { recursive: true })
  await store.setExcluded('a', 0, ['x'])
  assert.deepEqual(await readdir(root), [fileName('a')])
}))

test('invalid accounts, revisions and id lists are rejected without touching disk', () => withRoot(async root => {
  const store = new AnalyticsPreferencesStore(root)
  for (const account of ['', ' a', 'a\0', 'x'.repeat(257), 7]) {
    await assert.rejects(store.get(account), /ANALYTICS_PREFERENCES_INVALID/)
    await assert.rejects(store.setExcluded(account, 0, []), /ANALYTICS_PREFERENCES_INVALID/)
  }
  for (const revision of [-1, 1.5, '0', undefined]) await assert.rejects(store.setExcluded('a', revision, []), /ANALYTICS_PREFERENCES_INVALID/)
  for (const ids of [undefined, null, 'x', [''], ['a\nb'], ['x'.repeat(257)], [1], Array.from({ length: 5001 }, (_, i) => `w${i}`)]) {
    await assert.rejects(store.setExcluded('a', 0, ids), /ANALYTICS_PREFERENCES_INVALID/)
  }
  assert.equal((await store.setExcluded('a', 0, Array.from({ length: 5000 }, (_, i) => `w${i}`))).excludedConversationIds.length, 5000)
  assert.throws(() => new AnalyticsPreferencesStore('relative/path'), /ANALYTICS_PREFERENCES_PATH_INVALID/)
}))
