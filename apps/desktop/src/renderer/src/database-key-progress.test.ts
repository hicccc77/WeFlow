import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { DatabaseKeyAcquisitionEvent, DatabaseKeyAcquisitionWatch } from '../../shared/bridge'
import { databaseKeyProgressText } from './database-key-copy.ts'
import { startDatabaseKeyProgressPoll } from './database-key-progress.ts'

function event(eventSeq: number, messageKey: string, terminal = false): DatabaseKeyAcquisitionEvent {
  return { eventSeq, phase: 2, completedSteps: 1, totalSteps: 4, messageKey, terminal, errorCode: '' }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('database key progress text', () => {
  it('maps each stable step to user text and never shows the raw key', () => {
    assert.match(databaseKeyProgressText('key.progress.waiting_for_login', 'darwin'), /在电脑版微信中登录该账号/)
    assert.match(databaseKeyProgressText('key.progress.admin_authorization', 'darwin'), /Mac 登录密码/)
    assert.equal(databaseKeyProgressText('key.progress.verifying', 'win32'), '正在验证密钥…')
    for (const key of ['key.progress.discovering', 'key.progress.scanning', 'key.progress.sealing', 'key.progress.completed', 'key.unknown']) {
      assert.doesNotMatch(databaseKeyProgressText(key, 'darwin'), /key\./)
    }
  })
})

describe('database key progress polling', () => {
  it('reports each new step once, skips earlier attempts and terminal events, and retries from the same cursor', async () => {
    const reported: string[] = []
    // Every call's cursor is recorded outside the mock, so a failed assertion
    // cannot be swallowed by the poll's try/catch.
    const cursors: number[] = []
    const responses: Array<DatabaseKeyAcquisitionWatch | Error> = [
      new Error('ENGINE_REQUEST_QUEUE_TIMEOUT'),
      // A finished earlier attempt: its steps must not be reported.
      { active: false, lastEventSeq: 1, events: [event(1, 'key.progress.admin_authorization')] },
      // The new attempt: its steps are reported once each.
      { active: true, lastEventSeq: 3, events: [event(2, 'key.progress.admin_authorization'), event(3, 'key.progress.waiting_for_login')] },
      { active: false, lastEventSeq: 4, events: [event(4, 'key.progress.completed', true)] },
    ]
    const bridge = {
      watchDatabaseKeyAcquisition: async (_accountId: string, afterEventSeq?: number): Promise<DatabaseKeyAcquisitionWatch> => {
        cursors.push(afterEventSeq ?? 0)
        const next = responses[Math.min(cursors.length - 1, responses.length - 1)]
        if (next instanceof Error) throw next
        return next
      },
    }
    const stop = startDatabaseKeyProgressPoll('account-a', bridge, 'darwin', text => reported.push(text), 5)
    await wait(60)
    stop()
    assert.deepEqual(cursors.slice(0, 4), [0, 0, 1, 3])
    assert.equal(reported.length, 2)
    assert.match(reported[0], /Mac 登录密码/)
    assert.match(reported[1], /等待微信登录/)
  })

  it('stops immediately and makes no further calls after stop()', async () => {
    let calls = 0
    const bridge = {
      watchDatabaseKeyAcquisition: async (): Promise<DatabaseKeyAcquisitionWatch> => {
        calls++
        return { active: true, lastEventSeq: 0, events: [] }
      },
    }
    const stop = startDatabaseKeyProgressPoll('account-b', bridge, 'win32', () => {}, 5)
    stop()
    const before = calls
    await wait(30)
    assert.ok(calls <= before + 1, 'at most the call already in flight may complete')
  })

  it('reports real acquisition phases on Windows instead of leaving a static spinner', async () => {
    let calls = 0
    const reported: string[] = []
    const bridge = {
      watchDatabaseKeyAcquisition: async (): Promise<DatabaseKeyAcquisitionWatch> => {
        calls++
        return { active: true, lastEventSeq: 1, events: [event(1, 'key.progress.scanning')] }
      },
    }
    const stop = startDatabaseKeyProgressPoll('account-c', bridge, 'win32', text => reported.push(text), 5)
    await wait(30)
    stop()
    assert.ok(calls > 0, 'Windows watches the bypass progress endpoint')
    assert.deepEqual(reported, ['正在扫描微信内存并验证密钥…'])
  })
})
