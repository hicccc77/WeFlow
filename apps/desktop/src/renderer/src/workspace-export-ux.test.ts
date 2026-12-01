import assert from 'node:assert/strict'
import test from 'node:test'
import { exportOutcomeUnknown, workspaceWorkflowError, friendlyDuration, localScheduleTime, scheduleTimeFromLocal } from './workspace-export-ux.ts'

test('submitted exports distinguish uncertain transport outcomes from definite validation failures', () => {
  for (const message of ['ENGINE_TIMEOUT', 'ENGINE_EXITED', 'ENGINE_DISCONNECTED', 'ECONNRESET', 'IPC_CLOSED']) {
    assert.equal(exportOutcomeUnknown(new Error(message)), true)
    assert.match(workspaceWorkflowError(message, 'export'), /可能仍在写入/)
  }
  for (const message of ['EXPORT_RANGE_INVALID', 'ACCOUNT_NOT_READY', 'file already_exists']) assert.equal(exportOutcomeUnknown(message), false)
  assert.match(workspaceWorkflowError('ENGINE_TIMEOUT', 'query'), /重新查询/)
  assert.match(workspaceWorkflowError('ENGINE_TIMEOUT', 'plan'), /不要重复提交/)
})

test('workflow feedback gives user actions and keeps technical identifiers out of the main message', () => {
  assert.match(workspaceWorkflowError('ACCOUNT_NOT_READY'), /账号设置/)
  assert.match(workspaceWorkflowError('APP_LOCK_REQUIRED'), /解锁/)
  assert.match(workspaceWorkflowError('OFFICIAL_SCHEDULE_CONFLICT', 'plan'), /刷新/)
  assert.equal(workspaceWorkflowError('请选择输出文件夹。', 'export'), '请选择输出文件夹。')
  assert.doesNotMatch(workspaceWorkflowError('NATIVE_UNKNOWN_ERROR'), /NATIVE/)
  assert.match(workspaceWorkflowError('OFFICIAL_EXPORT_REVEAL_EVENT_LIMIT', 'export'), /不表示没有生成文件/)
})

test('schedule dates round trip in local time without exposing milliseconds to users', () => {
  const value = '1800000000000'
  assert.equal(scheduleTimeFromLocal(localScheduleTime(value)), value)
  assert.equal(localScheduleTime('not-a-date'), '')
  assert.equal(scheduleTimeFromLocal(''), '')
  assert.equal(friendlyDuration(0), '全部历史')
  assert.equal(friendlyDuration(3600), '1 小时')
  assert.equal(friendlyDuration(86400), '1 天')
})
