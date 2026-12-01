import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ApplicationLockStatus } from '../../shared/bridge'
import {
  applicationLockErrorMessage,
  applicationLockFourState,
  applicationLockHelloOffered,
  applicationLockMethodLabel,
  cachedApplicationLockEnabled,
  rememberApplicationLockEnabled,
  shouldShowApplicationLock
} from './app-lock.ts'

const helloLocked: ApplicationLockStatus = {
  detected: true,
  usable: true,
  enabled: true,
  verified: false,
  locked: true,
  availability: 'ready',
  hardwareProtection: 'hardware-backed',
  provider: 'Microsoft Passport KSP',
  errorCode: '',
  helloConfigured: true,
  helloAvailable: true,
  passwordConfigured: false,
  passwordRetryAfterMs: 0,
  passwordFailedAttempts: 0
}

describe('application lock renderer projection', () => {
  it('keeps detection, usability, enablement and verification distinct', () => {
    assert.deepEqual(applicationLockFourState(helloLocked), {
      detected: true,
      usable: true,
      enabled: true,
      verified: false,
      errorCode: undefined,
      summary: '应用已锁定 · Windows Hello'
    })
    assert.equal(shouldShowApplicationLock(helloLocked), true)
  })

  it('names the configured unlock methods', () => {
    assert.equal(applicationLockMethodLabel(helloLocked), 'Windows Hello')
    assert.equal(applicationLockMethodLabel({ ...helloLocked, passwordConfigured: true }), 'Windows Hello，密码备用')
    assert.equal(applicationLockMethodLabel({ ...helloLocked, helloConfigured: false, passwordConfigured: true }), '密码')
    const unlocked = { ...helloLocked, helloConfigured: false, passwordConfigured: true, locked: false, verified: true }
    assert.equal(applicationLockFourState(unlocked).summary, '已解锁 · 密码')
    assert.equal(shouldShowApplicationLock(unlocked), false)
  })

  it('offers a password lock on platforms without Windows Hello', () => {
    const linux: ApplicationLockStatus = {
      ...helloLocked,
      detected: false,
      enabled: false,
      locked: false,
      availability: 'unsupported-platform',
      hardwareProtection: 'unknown',
      helloConfigured: false,
      helloAvailable: false
    }
    assert.equal(applicationLockFourState(linux).summary, '尚未启用，可使用密码')
    assert.equal(applicationLockHelloOffered(linux), false)
    assert.equal(applicationLockHelloOffered({ ...linux, availability: 'provider-unavailable' }), true)
    assert.equal(applicationLockFourState({ ...linux, availability: 'not-provisioned', helloAvailable: true }).summary, '尚未启用，可使用 Windows Hello 或密码')
  })

  it('maps stable error codes, including wrapped IPC errors, to fixed copy', () => {
    assert.equal(applicationLockErrorMessage(new Error('APP_LOCK_USER_CANCELED')), '已取消 Windows Hello 验证')
    assert.equal(
      applicationLockErrorMessage(new Error("Error invoking remote method 'weflow-lite:security:application-unlock': APP_LOCK_USER_CANCELED")),
      '已取消 Windows Hello 验证'
    )
    assert.equal(applicationLockErrorMessage(new Error("Error invoking remote method 'x': Error: APP_LOCKED")), '请先解锁 WeFlow-Lite')
    assert.equal(applicationLockErrorMessage(new Error('APP_LOCK_PASSWORD_INCORRECT')), '密码不正确')
    assert.equal(applicationLockErrorMessage(new Error('APP_LOCK_PASSWORD_THROTTLED')), '尝试次数过多，请稍后再试')
    assert.match(applicationLockErrorMessage(new Error('APP_LOCK_LAST_METHOD')), /至少要保留一种解锁方式/)
    assert.match(applicationLockErrorMessage(new Error('APP_LOCK_RESET_KEYS_FAILED')), /应用锁保持不变/)
  })

  it('caches the last known enabled flag so opt-in users fail closed', () => {
    const store = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value)
    }
    try {
      assert.equal(cachedApplicationLockEnabled(), false)
      rememberApplicationLockEnabled(true)
      assert.equal(cachedApplicationLockEnabled(), true)
      rememberApplicationLockEnabled(false)
      assert.equal(cachedApplicationLockEnabled(), false)
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage
    }
  })
})
