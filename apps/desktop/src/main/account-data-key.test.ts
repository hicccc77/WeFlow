import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountDataKeyRequest, accountDataKeyResponse } from '../shared/account-data-key.ts'
import { readSettingsAccountDataKey } from './account-data-key.ts'

const request = { accountId: '11111111-1111-4111-8111-111111111111', accountGeneration: '42', keyKind: 'database' as const }
const reply = { ...request, encoding: 'hex' as const, value: 'a'.repeat(64) }
const account = { id: request.accountId, selected: true, handleGeneration: '42' }
test('settings key requests reject internal secret types, arbitrary references and unsafe generations', () => {
  assert.deepEqual(accountDataKeyRequest(request), request)
  for (const input of [{ ...request, keyKind: 'proof' }, { ...request, secretRef: 'root' }, { ...request, accountGeneration: '01' }, { ...request, accountGeneration: '18446744073709551616' }]) assert.throws(() => accountDataKeyRequest(input), /REQUEST_INVALID/)
  assert.throws(() => accountDataKeyResponse({ ...reply, keyKind: 'image_aes' }, request), /RESPONSE_INVALID/)
  assert.throws(() => accountDataKeyResponse({ ...reply, accountGeneration: '43' }, request), /RESPONSE_INVALID/)
})
test('image AES keys arrive as their 16 characters, with hex only for non-printable keys', () => {
  const aes = { ...request, keyKind: 'image_aes' as const }
  assert.equal(accountDataKeyResponse({ ...aes, encoding: 'text', value: '0123456789abcdef' }, aes).value, '0123456789abcdef')
  assert.equal(accountDataKeyResponse({ ...aes, encoding: 'hex', value: '0a'.repeat(16) }, aes).encoding, 'hex')
  for (const bad of [{ encoding: 'text', value: '0123456789abcde' }, { encoding: 'text', value: '0123456789abcde ' }, { encoding: 'hex', value: '0123456789abcdef' }, { encoding: 'text', value: '0a'.repeat(16) }]) {
    assert.throws(() => accountDataKeyResponse({ ...aes, ...bad }, aes), /RESPONSE_INVALID/)
  }
  assert.throws(() => accountDataKeyResponse({ ...reply, encoding: 'text' }, request), /RESPONSE_INVALID/)
})
test('settings reads recheck caller, lock and account before returning key bytes', async () => {
  let checks = 0
  const result = await readSettingsAccountDataKey({ getApplicationLockStatus: async () => ({ enabled: false, locked: false }), listAccounts: async () => [account], readAccountDataKey: async () => reply }, request, () => { checks++ })
  assert.equal(result.value.length, 64)
  assert.equal(checks, 6)
})
test('switching accounts or locking while a read runs does not return a late key', async () => {
  let selected = true
  await assert.rejects(readSettingsAccountDataKey({ getApplicationLockStatus: async () => ({ enabled: false, locked: false }), listAccounts: async () => [{ ...account, selected }], readAccountDataKey: async () => { selected = false; return { ...reply } } }, request, () => {}), /ACCOUNT_CHANGED/)
  let locked = false
  await assert.rejects(readSettingsAccountDataKey({ getApplicationLockStatus: async () => ({ enabled: true, locked }), listAccounts: async () => [account], readAccountDataKey: async () => { locked = true; return { ...reply } } }, request, () => {}), /APPLICATION_LOCKED/)
})
test('failed key reads never expose private paths, key prefixes or arbitrary exception text', async () => {
  await assert.rejects(readSettingsAccountDataKey({ getApplicationLockStatus: async () => ({ enabled: false, locked: false }), listAccounts: async () => [account], readAccountDataKey: async () => { throw new Error('private/path/secret '+reply.value) } }, request, () => {}), error => error instanceof Error && error.message === 'ACCOUNT_DATA_KEY_READ_FAILED')
})
