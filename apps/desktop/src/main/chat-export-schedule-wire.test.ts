import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHAT_EXPORT_FORMATS } from '../shared/chat-export-formats.ts'
import { validateChatExportSchedulePlan } from '../shared/chat-export-schedule.ts'
import { parseChatScheduleList, parseChatScheduleId, parseChatScheduleCas, parseChatScheduleSave, mapChatSchedulePlan, mapChatScheduleList, mapChatScheduleRun, mapChatScheduleDelete } from './chat-export-schedule-wire.ts'

const accountId = '11111111-1111-4111-8111-111111111111'
const scheduleId = '22222222-2222-4222-8222-222222222222'
const otherId = '33333333-3333-4333-8333-333333333333'
const plan = () => ({ accountId, scheduleId, conversationId: 'room@chatroom', formats: CHAT_EXPORT_FORMATS.map((item) => item.id), includeMedia: true, intervalSeconds: 60, lookbackSeconds: 31622400, nextRunUnixMs: '9223372036854775807', enabled: true, createdAtUnixMs: '0', updatedAtUnixMs: '100',
  conversationIds: ['room@chatroom'], options: null, stopAtUnixMs: null, maxRuns: 0, successCount: 0, lastSuccessUnixMs: null })
const options = () => ({ outputDirectory: 'C:/Exports', outputLayout: 'fixed' as const, conflictPolicy: 'incremental' as const, displayNamePreference: 'remark' as const,
  xlsxColumns: ['index', 'content'] as ('index' | 'content')[], avatars: true, messageTypes: [], mediaKinds: ['image'] as 'image'[], voiceTranscripts: false, rangeMode: 'lookback' as const })
const centerPlan = () => ({ ...plan(), formats: ['xlsx'], conversationIds: ['room@chatroom', 'wxid_alice'], options: options(), stopAtUnixMs: '9000000000000', maxRuns: 3 })
const wire = () => parseChatScheduleSave({ plan: plan(), mode: 'create', expectedUpdatedAtUnixMs: '0' }).plan!
const cas = () => parseChatScheduleCas({ accountId, scheduleId, expectedUpdatedAtUnixMs: '100' })

test('full ten-format plan maps losslessly with BigInt timestamps and explicit create/replace modes', () => {
  const input = plan()
  const create = parseChatScheduleSave({ plan: input, mode: 'create', expectedUpdatedAtUnixMs: '0' })
  assert.equal(create.mode, 1); assert.equal(create.plan!.nextRunUnixMs, 9223372036854775807n)
  assert.equal(create.plan!.lookbackSeconds, 31622400n)
  assert.deepEqual(mapChatSchedulePlan(create.plan, accountId, scheduleId), input)
  assert.notEqual(create.plan!.formats, input.formats)
  assert.equal(parseChatScheduleSave({ plan: input, mode: 'replace', expectedUpdatedAtUnixMs: '100' }).mode, 2)
  for (const [mode, expectedUpdatedAtUnixMs] of [['create', '1'], ['replace', '0'], ['replace', '01'], ['replace', '9223372036854775808'], ['unknown', '1']]) assert.throws(() => parseChatScheduleSave({ plan: input, mode, expectedUpdatedAtUnixMs }))
})

test('plan rejects unknown fields invalid UUIDs duplicate formats and out-of-range settings', () => {
  for (const patch of [{ extra: true }, { accountId: 'bad' }, { scheduleId: '00000000-0000-0000-0000-000000000000' }, { formats: ['json', 'json'] }, { formats: [...plan().formats, 'json'] }, { formats: ['pdf'] }, { intervalSeconds: 59 }, { intervalSeconds: 2678401 }, { lookbackSeconds: -1 }, { lookbackSeconds: 31622401 }, { enabled: 'true' }, { nextRunUnixMs: '-1' }, { conversationId: 'x\0y' }]) assert.throws(() => validateChatExportSchedulePlan({ ...plan(), ...patch }))
  assert.equal(validateChatExportSchedulePlan({ ...plan(), intervalSeconds: 2678400, lookbackSeconds: 0 }).intervalSeconds, 2678400)
})

test('list id and CAS requests reject extra fields and use canonical positive CAS strings', () => {
  assert.deepEqual(parseChatScheduleList({ accountId, includeDisabled: false, limit: 100 }), { accountId, includeDisabled: false, limit: 100 })
  assert.deepEqual(parseChatScheduleId({ accountId, scheduleId }), { accountId, scheduleId })
  assert.equal(cas().expectedUpdatedAtUnixMs, 100n)
  for (const raw of [{ accountId, includeDisabled: false, limit: 101 }, { accountId, includeDisabled: 'false', limit: 1 }, { accountId, includeDisabled: false, limit: 1, cursor: '' }]) assert.throws(() => parseChatScheduleList(raw))
  assert.throws(() => parseChatScheduleId({ accountId, scheduleId, extra: 1 }))
  for (const expectedUpdatedAtUnixMs of ['0', '-1', '01', 100, '9223372036854775808']) assert.throws(() => parseChatScheduleCas({ accountId, scheduleId, expectedUpdatedAtUnixMs }))
})

test('response maps bind account and schedule and reject missing malformed or extra fields', () => {
  for (const value of [undefined, { ...wire(), accountId: otherId }, { ...wire(), intervalSeconds: 60 }, { ...wire(), intervalSeconds: 9223372036854775807n }, { ...wire(), nextRunUnixMs: -1n }, { ...wire(), leakedField: true }]) assert.throws(() => mapChatSchedulePlan(value, accountId, scheduleId), /RESPONSE_INVALID/)
  assert.throws(() => mapChatSchedulePlan(wire(), accountId, otherId), /RESPONSE_INVALID/)
  const request = parseChatScheduleList({ accountId, includeDisabled: false, limit: 1 })
  assert.deepEqual(mapChatScheduleList({ plans: [wire()], truncated: true }, request), { plans: [plan()], truncated: true })
  for (const value of [{ plans: [wire(), wire()], truncated: false }, { plans: [{ ...wire(), enabled: false }], truncated: false }, { plans: [], truncated: 'false' }]) assert.throws(() => mapChatScheduleList(value, request), /RESPONSE_INVALID/)
  assert.throws(() => mapChatScheduleList({ plans: [wire(), wire()], truncated: false }, { ...request, limit: 2 }), /RESPONSE_INVALID/)
})

test('run and delete receipts are accepted only for the requested owned identity', () => {
  for (const outcome of ['requested', 'already_pending', 'already_due', 'disabled']) assert.equal(mapChatScheduleRun({ plan: wire(), outcome }, cas()).outcome, outcome)
  assert.throws(() => mapChatScheduleRun({ plan: wire(), outcome: 'delivered' }, cas()), /RESPONSE_INVALID/)
  assert.throws(() => mapChatScheduleRun({ plan: { ...wire(), accountId: otherId }, outcome: 'requested' }, cas()), /RESPONSE_INVALID/)
  assert.deepEqual(mapChatScheduleDelete({ accountId, scheduleId, deleted: true }, cas()), { accountId, scheduleId, deleted: true })
  for (const value of [{ accountId: otherId, scheduleId, deleted: true }, { accountId, scheduleId: otherId, deleted: true }, { accountId, scheduleId, deleted: false }, { accountId, scheduleId, deleted: true, extra: '' }]) assert.throws(() => mapChatScheduleDelete(value, cas()), /RESPONSE_INVALID/)
})

test('export-center plans carry conversations, options and stop conditions; run history is never sent', () => {
  const input = centerPlan()
  const save = parseChatScheduleSave({ plan: { ...input, successCount: 9, lastSuccessUnixMs: '5' }, mode: 'create', expectedUpdatedAtUnixMs: '0' })
  assert.deepEqual(save.plan!.conversationIds, ['room@chatroom', 'wxid_alice'])
  assert.equal(save.plan!.options!.conflictPolicy, 'incremental')
  assert.equal(save.plan!.stopAtUnixMs, 9000000000000n)
  assert.deepEqual([save.plan!.successCount, save.plan!.lastSuccessUnixMs], [0, undefined])
  const reply = { ...save.plan!, successCount: 2, lastSuccessUnixMs: 1234n }
  assert.deepEqual(mapChatSchedulePlan(reply, accountId, scheduleId), { ...input, successCount: 2, lastSuccessUnixMs: '1234' })
  // A plan from an Engine before the list reads as its one conversation without options.
  const { conversationIds: _ids, options: _options, stopAtUnixMs: _stop, maxRuns: _runs, successCount: _count, lastSuccessUnixMs: _last, ...classic } = wire()
  const older = mapChatSchedulePlan({ ...classic, conversationIds: [] }, accountId, scheduleId)
  assert.deepEqual([older.conversationIds, older.options, older.maxRuns], [['room@chatroom'], null, 0])
  for (const patch of [
    { conversationIds: ['wxid_alice', 'room@chatroom'] }, { conversationIds: ['room@chatroom', 'room@chatroom'] }, { formats: ['xlsx', 'json'] },
    { options: { ...options(), rangeMode: 'since-last-success' } }, { options: { ...options(), outputLayout: 'job-folder' } },
    { options: { ...options(), xlsxColumns: ['avatar'] } }, { options: { ...options(), extra: 1 } }, { maxRuns: 100001 }, { stopAtUnixMs: '0' },
    { options: null, conversationIds: ['room@chatroom', 'wxid_alice'] }
  ]) assert.throws(() => validateChatExportSchedulePlan({ ...centerPlan(), ...patch }), JSON.stringify(patch))
  assert.equal(validateChatExportSchedulePlan({ ...centerPlan(), options: { ...options(), outputLayout: 'job-folder', conflictPolicy: '', rangeMode: 'since-last-success' } }).options!.rangeMode, 'since-last-success')
})
