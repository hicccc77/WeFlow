import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountProfileKey, readAccountProfileCache, writeAccountProfileCache, ACCOUNT_PROFILE_CACHE_KEY } from './account-profile-cache.ts'

const image = 'data:image/png;base64,iVBORw0KGgo='
const source = { id: 'fixture-account-a', subjectId: 'fixture-a', sourceProfile: 'fixture', dataSourcePath: 'fixture/source-a' }

test('account presentation survives a new cache instance without serializing registry or key material', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
  const profiles = new Map([[accountProfileKey(source), { nickname: '虚构账号甲', avatarUri: image }]])
  writeAccountProfileCache(storage, profiles)
  assert.deepEqual(readAccountProfileCache(storage), profiles)
  assert.equal(values.size, 1)
  assert.ok(values.has(ACCOUNT_PROFILE_CACHE_KEY))
})

test('profile identity survives connection changes but isolates a replaced or re-registered source', () => {
  const key = accountProfileKey(source)
  assert.equal(accountProfileKey({ ...source, ...{ selected: false, handleGeneration: 'next' } }), key)
  for (const change of [{ id: 'other' }, { subjectId: 'other' }, { sourceProfile: 'other' }, { dataSourcePath: 'other' }]) {
    assert.notEqual(accountProfileKey({ ...source, ...change }), key)
  }
})

test('damaged storage and unavailable storage cannot prevent account rendering', () => {
  for (const raw of ['{', '{}', 'null', '[null, [1, {}], ["key", null]]']) {
    assert.equal(readAccountProfileCache({ getItem: () => raw }).size, 0)
  }
  assert.equal(readAccountProfileCache({ getItem() { throw Error('unavailable') } }).size, 0)
  const profiles = new Map([['fixture', { nickname: '虚构账号甲', avatarUri: image }]])
  assert.doesNotThrow(() => writeAccountProfileCache({ setItem() { throw Error('quota') } }, profiles))
  assert.equal(profiles.get('fixture')?.avatarUri, image)
})

test('restored presentation accepts local raster bytes only and preserves intentional whitespace nicknames', () => {
  for (const avatarUri of ['https://wx.qlogo.cn/fixture', 'file:///private', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,' + 'a'.repeat(350_000)]) {
    const restored = readAccountProfileCache({ getItem: () => JSON.stringify([['fixture', { nickname: '  ', avatarUri, secret: 'discard' }]]) })
    assert.deepEqual(restored.get('fixture'), { nickname: '  ', avatarUri: undefined })
  }
})
