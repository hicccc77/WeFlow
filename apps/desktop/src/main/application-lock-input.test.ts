import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { applicationLockPasswordBytes, parseApplicationLockChange } from './application-lock-input.ts'

describe('application lock password input', () => {
  it('encodes NFC UTF-8 and treats a missing password as empty', () => {
    assert.deepEqual([...applicationLockPasswordBytes(undefined)], [])
    assert.deepEqual([...applicationLockPasswordBytes('')], [])
    // "é" typed as e + combining acute equals the precomposed form.
    assert.deepEqual(applicationLockPasswordBytes('cafe\u0301 1234'), applicationLockPasswordBytes('caf\u00e9 1234'))
    assert.equal(new TextDecoder().decode(applicationLockPasswordBytes('密码 abc123')), '密码 abc123')
  })

  it('rejects non-string and oversized input before it reaches the Engine', () => {
    assert.throws(() => applicationLockPasswordBytes(42), /APP_LOCK_PASSWORD_INVALID_CHARACTERS/)
    assert.throws(() => applicationLockPasswordBytes('x'.repeat(257)), /APP_LOCK_PASSWORD_INVALID_CHARACTERS/)
  })

  it('accepts only the credential-change actions', () => {
    const change = parseApplicationLockChange({ action: 'change_password', password: 'old-secret1', newPassword: 'new-secret2' })
    assert.equal(change.action, 'change_password')
    assert.equal(new TextDecoder().decode(change.password), 'old-secret1')
    assert.equal(new TextDecoder().decode(change.newPassword), 'new-secret2')
    for (const action of ['reset', 'unlock', 'unlock_password', 'lock', 'status', '']) {
      assert.throws(() => parseApplicationLockChange({ action }), /APP_LOCK_REQUEST_INVALID/)
    }
    assert.throws(() => parseApplicationLockChange(null), /APP_LOCK_REQUEST_INVALID/)
    assert.throws(() => parseApplicationLockChange({ action: 'disable', newPassword: 'y'.repeat(300) }), /APP_LOCK_PASSWORD_TOO_LONG/)
  })
})
