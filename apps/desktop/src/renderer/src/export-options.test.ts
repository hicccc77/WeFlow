import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatExportCapabilities } from '../../shared/chat-export-v2.ts'
import { validateChatExportSchedulePlan } from '../../shared/chat-export-schedule.ts'
import { DEFAULT_EXPORT_PREFERENCES } from './features/export/export-preferences.ts'
import {
  DEFAULT_EXPORT_OPTION_CHOICES, exportColumnMode, exportOptionRequest, exportOptionSummary, toggleExportColumn
} from './features/export/export-options-model.ts'
import {
  convertClassicPlan, joinInterval, intervalLabel, newExportCenterPlan, nextWholeHour, pickedConversations, rangeChoice, scheduleFinished, scheduleOptionChoices,
  scheduleOptionsPatch, schedulePlanProblems, schedulePlanSummary, splitInterval, stopChoice, withConversations, withOptions, withRange, withStop
} from './features/export/components/schedules/schedule-plan-model.ts'

const capabilities = (options: ChatExportCapabilities['options']): ChatExportCapabilities => ({
  messageTypes: [], mediaKinds: ['image'], voiceTranscripts: true, maxConversations: 500, options,
  xlsxColumns: ['index', 'time', 'sender', 'sender_id', 'sender_nickname', 'sender_remark', 'group_nickname', 'type', 'content', 'attachment']
})
const all = capabilities(['output-layout', 'conflict-policy', 'display-name', 'xlsx-columns', 'avatars'])

test('export options reach the request only when the Engine offers them and differ from the defaults', () => {
  assert.deepEqual(exportOptionRequest(DEFAULT_EXPORT_OPTION_CHOICES, 'xlsx', all), {})
  const choices = { outputLayout: 'fixed' as const, conflictPolicy: 'incremental' as const, displayNamePreference: 'remark' as const, xlsxColumns: ['index' as const, 'content' as const], avatars: true }
  assert.deepEqual(exportOptionRequest(choices, 'xlsx', all),
    { outputLayout: 'fixed', conflictPolicy: 'incremental', displayNamePreference: 'remark', xlsxColumns: ['index', 'content'], avatars: true })
  // Columns only for Excel; nothing from an Engine that lists no options.
  assert.equal(exportOptionRequest(choices, 'html', all).xlsxColumns, undefined)
  assert.deepEqual(exportOptionRequest(choices, 'xlsx', capabilities([])), {})
  assert.deepEqual(exportOptionRequest(choices, 'xlsx', null), {})
  // A conflict policy without the fixed layout is never sent.
  assert.deepEqual(exportOptionRequest({ ...choices, outputLayout: 'job-folder' }, 'json', capabilities(['conflict-policy'])), {})
  assert.equal(exportOptionSummary(choices, 'xlsx', all), '备注优先 · 2 列 · 含头像')
  assert.equal(exportOptionSummary(DEFAULT_EXPORT_OPTION_CHOICES, 'xlsx', all), '')
})

test('excel column modes and toggles keep the Engine order', () => {
  assert.equal(exportColumnMode(null), 'default')
  assert.equal(exportColumnMode(['index', 'time', 'sender', 'type', 'content']), 'compact')
  assert.equal(exportColumnMode(['content']), 'custom')
  const order = all.xlsxColumns
  assert.deepEqual(toggleExportColumn(null, 'attachment', order), ['index', 'time', 'sender', 'sender_id', 'type', 'content'])
  assert.deepEqual(toggleExportColumn(['content', 'index'], 'group_nickname', order), ['index', 'group_nickname', 'content'])
})

const preferences = { ...DEFAULT_EXPORT_PREFERENCES, directory: 'D:\\Exports', format: 'html', mediaKinds: ['image' as const], displayNamePreference: 'group-nickname' as const, avatars: true }
const account = '11111111-1111-4111-8111-111111111111'

test('a new plan starts from the export defaults as a fixed incremental folder of all history', () => {
  const now = Date.UTC(2026, 9, 15, 8, 20)
  const plan = newExportCenterPlan(account, ['room@chatroom'], preferences, now)
  assert.equal(plan.nextRunUnixMs, String(Date.UTC(2026, 9, 15, 9, 0)))
  assert.equal(nextWholeHour(Date.UTC(2026, 9, 15, 9, 0)), String(Date.UTC(2026, 9, 15, 10, 0)))
  assert.deepEqual([plan.formats, plan.includeMedia, plan.lookbackSeconds, plan.intervalSeconds], [['html'], true, 0, 86400])
  assert.deepEqual([plan.options!.outputLayout, plan.options!.conflictPolicy, plan.options!.rangeMode], ['fixed', 'incremental', 'lookback'])
  assert.deepEqual([plan.options!.displayNamePreference, plan.options!.avatars, plan.options!.outputDirectory], ['group-nickname', true, 'D:\\Exports'])
  assert.equal(validateChatExportSchedulePlan(plan).options!.rangeMode, 'lookback')
  assert.deepEqual(schedulePlanProblems(plan), [])
  assert.equal(schedulePlanSummary(plan), '每 1 天 · 全部历史 · 固定文件夹 · 增量跳过')
})

test('editing a plan keeps its rules: first conversation, since-last-success folders, stop conditions and intervals', () => {
  let plan = newExportCenterPlan(account, ['a'], preferences, 0)
  plan = withConversations(plan, ['b', 'c'])
  assert.deepEqual([plan.conversationId, plan.conversationIds], ['b', ['b', 'c']])
  plan = withRange(plan, 'recent')
  assert.deepEqual([rangeChoice(plan), plan.lookbackSeconds], ['recent', 7 * 86400])
  plan = withRange(plan, 'since-last-success')
  assert.deepEqual([rangeChoice(plan), plan.lookbackSeconds, plan.options!.outputLayout, plan.options!.conflictPolicy], ['since-last-success', 0, 'job-folder', ''])
  assert.equal(validateChatExportSchedulePlan(plan).options!.rangeMode, 'since-last-success')
  plan = withRange(plan, 'all')
  plan = withOptions(plan, { outputLayout: 'fixed' })
  assert.equal(plan.options!.conflictPolicy, 'incremental')
  plan = withOptions(plan, { mediaKinds: [] })
  assert.equal(plan.includeMedia, false)
  plan = withStop(plan, 'runs', 0)
  assert.deepEqual([stopChoice(plan), plan.maxRuns, plan.stopAtUnixMs], ['runs', 10, null])
  plan = withStop(plan, 'until', 0)
  assert.equal(stopChoice(plan), 'until')
  assert.equal(plan.maxRuns, 0)
  assert.deepEqual(schedulePlanProblems({ ...plan, stopAtUnixMs: plan.nextRunUnixMs }), ['终止时间要晚于首次执行时间。'])
  assert.deepEqual(schedulePlanProblems({ ...withConversations(plan, []), options: { ...plan.options!, outputDirectory: '' } }), ['请至少选择一个会话。', '请选择保存位置。'])
  assert.deepEqual(splitInterval(90000), { days: 1, hours: 1 })
  assert.equal(joinInterval(0, 0), 3600)
  assert.equal(joinInterval(40, 5), 2678400)
  assert.equal(intervalLabel(90000), '1 天 1 小时')
  assert.deepEqual(scheduleOptionsPatch({ xlsxColumns: null, avatars: false }), { xlsxColumns: [], avatars: false })
  assert.equal(scheduleOptionChoices({ ...plan.options!, xlsxColumns: [] }).xlsxColumns, null)
})

test('a classic plan converts with its conversation, first format and media switch; a finished plan says so', () => {
  const classic = validateChatExportSchedulePlan({
    accountId: account, scheduleId: '22222222-2222-4222-8222-222222222222', conversationId: 'room@chatroom', formats: ['xlsx', 'json'],
    includeMedia: true, intervalSeconds: 3600, lookbackSeconds: 86400, nextRunUnixMs: '10', enabled: true, createdAtUnixMs: '1', updatedAtUnixMs: '2'
  })
  assert.deepEqual([classic.conversationIds, classic.options], [['room@chatroom'], null])
  const converted = convertClassicPlan(classic, { ...preferences, mediaKinds: [] })
  assert.deepEqual([converted.formats, converted.conversationIds, converted.lookbackSeconds], [['xlsx'], ['room@chatroom'], 86400])
  assert.deepEqual(converted.options!.mediaKinds, ['image', 'voice', 'video', 'emoji', 'file'])
  assert.equal(validateChatExportSchedulePlan(converted).options!.outputLayout, 'fixed')
  assert.equal(scheduleFinished({ ...converted, maxRuns: 2, successCount: 2 }, 0), true)
  assert.equal(scheduleFinished({ ...converted, stopAtUnixMs: '100' }, 99), false)
})

test('the conversation dialog keeps the plan order, appends new picks in list order and keeps unloaded ids', () => {
  const listed = ['a', 'b', 'c', 'd']
  assert.deepEqual(pickedConversations(['c', 'far@chatroom', 'a'], new Set(['a', 'c', 'd', 'b', 'far@chatroom']), listed), ['c', 'far@chatroom', 'a', 'b', 'd'])
  assert.deepEqual(pickedConversations(['c', 'a'], new Set(['a']), listed), ['a'])
  assert.deepEqual(pickedConversations([], new Set(), listed), [])
})
