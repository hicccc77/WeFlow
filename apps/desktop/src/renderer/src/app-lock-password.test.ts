import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applicationLockAttemptsHint,
  formatApplicationLockWait,
  newApplicationLockPasswordProblem
} from './app-lock-password.ts'

describe('application lock password form rules', () => {
  it('mirrors the private policy before anything is sent', () => {
    assert.equal(newApplicationLockPasswordProblem('', ''), '请输入新密码')
    assert.equal(newApplicationLockPasswordProblem('short', 'short'), '密码至少需要 8 个字符')
    assert.match(newApplicationLockPasswordProblem('aaaaaaaa', 'aaaaaaaa'), /过于简单/)
    assert.match(newApplicationLockPasswordProblem('12345678', '12345678'), /过于简单/)
    assert.match(newApplicationLockPasswordProblem('87654321', '87654321'), /过于简单/)
    assert.match(newApplicationLockPasswordProblem(' leading1', ' leading1'), /空格/)
    assert.match(newApplicationLockPasswordProblem('tab\tinside', 'tab\tinside'), /控制字符/)
    assert.equal(newApplicationLockPasswordProblem('x'.repeat(129), 'x'.repeat(129)), '密码不能超过 128 个字符')
    assert.equal(newApplicationLockPasswordProblem('tr0ub4dor&3', 'tr0ub4dor&4'), '两次输入的密码不一致')
    assert.equal(newApplicationLockPasswordProblem('tr0ub4dor&3', 'tr0ub4dor&3'), '')
    // Length counts characters, not UTF-16 units; NFC makes both entries equal.
    assert.equal(newApplicationLockPasswordProblem('密码密码 abcd', '密码密码 abcd'), '')
    assert.equal(newApplicationLockPasswordProblem('café-latte', 'café-latte'), '')
  })

  it('formats the wait and warns before the backoff starts', () => {
    assert.equal(formatApplicationLockWait(25_000), '0:25')
    assert.equal(formatApplicationLockWait(24_001), '0:25')
    assert.equal(formatApplicationLockWait(900_000), '15:00')
    assert.equal(formatApplicationLockWait(-5), '0:00')
    assert.equal(applicationLockAttemptsHint(0), '')
    assert.equal(applicationLockAttemptsHint(2), '')
    assert.equal(applicationLockAttemptsHint(3), '再输错 2 次后需要等待一段时间才能重试。')
    assert.equal(applicationLockAttemptsHint(4), '再输错 1 次后需要等待一段时间才能重试。')
    assert.equal(applicationLockAttemptsHint(6), '再输错会继续延长等待时间。')
  })
})
