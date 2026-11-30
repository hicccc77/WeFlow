import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { autoDatabaseKeyCopy, databaseKeyAcquisitionSeconds, isMacDatabaseKeyFlow, MAC_DATABASE_KEY_WAIT_SECONDS } from './database-key-copy.ts'

describe('database key copy by platform', () => {
  it('keeps the Windows flow reading the already logged-in WeChat', () => {
    const copy = autoDatabaseKeyCopy('win32')
    assert.equal(copy.steps, undefined)
    assert.match(copy.hint, /保持电脑版微信登录/)
    assert.match(copy.busy, /保持微信登录/)
    assert.equal(isMacDatabaseKeyFlow('win32'), false)
  })

  it('tells macOS users to start logged out, authorize, then log in', () => {
    const copy = autoDatabaseKeyCopy('darwin')
    assert.ok(copy.steps && copy.steps.length === 4)
    assert.match(copy.steps[0], /未登录|退出登录/)
    assert.match(copy.steps[1], /点击“连接微信”/)
    assert.match(copy.steps[1], /Mac 登录密码/)
    assert.match(copy.steps[2], /在微信中登录该账号/)
    assert.match(copy.busy, /系统授权/)
    assert.doesNotMatch(copy.hint, /保持电脑版微信登录/)
  })

  it('gives macOS the WeFlow-X 300 second budget and leaves other platforms unchanged', () => {
    assert.equal(databaseKeyAcquisitionSeconds('darwin', 120), MAC_DATABASE_KEY_WAIT_SECONDS)
    assert.equal(MAC_DATABASE_KEY_WAIT_SECONDS, 300)
    assert.equal(databaseKeyAcquisitionSeconds('win32', 120), 120)
    assert.equal(databaseKeyAcquisitionSeconds(undefined, 180), 180)
  })
})
