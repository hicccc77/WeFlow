import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  attemptStateTone, batchProgress, batchRevealTarget, batchRowStatus, DEFAULT_EXPORT_SORT, deselectVisibleConversations, EXPORT_KIND_FILTERS,
  exportContentLabel, exportDirectoryValid, exportJobError, exportKindCounts, exportReachableMediaKinds, exportStatValue, exportRangePresetStart, exportRowActivity, exportRowFraction, exportStamp, exportTaskOverview, exportTaskPercent, exportTaskFilePath,
  exportTaskFolder, exportTaskStatus, filterExportConversations, formatExportDuration, nextExportSort, officialExportRecords, officialExportRevealable, officialExportTone,
  resolveExportRequest, runStateTone, scheduleRunOutcomeNotice, scheduleStatus, scopeTypeCounts, selectVisibleConversations, sortExportRows,
  toggleExportSelection, visibleSelectionState, type ExportConversation, type ExportSessionRow
} from './features/export/export-center-model.ts'
import { DEFAULT_EXPORT_PREFERENCES, parseExportPreferences } from './features/export/export-preferences.ts'
import { CHAT_EXPORT_FORMATS, CHAT_EXPORT_OFFERED_FORMATS, CHAT_EXPORT_RETIRED_FORMATS } from '../../shared/chat-export-formats.ts'
import { nextStatsBatch, statsBatchRecoverable, statsUnsupported } from './features/export/hooks/use-export-stats.ts'
import type { ChatExportStats } from '../../shared/chat-export-v2.ts'
import { CHAT_EXPORT_RUN_STATES } from '../../shared/chat-export-schedule.ts'
import { CHAT_EXPORT_ATTEMPT_STATES } from '../../shared/chat-export-attempt.ts'
import type { MaterialOfficialExportStatus } from '../../shared/bridge.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const items: ExportConversation[] = [
  { id: 'wxid_a', name: 'Alice', kind: 'direct' },
  { id: '123@chatroom', name: '项目群', kind: 'group' },
  { id: 'gh_news', name: '新闻公众号', kind: 'official' },
  { id: 'wxid_b', name: 'Bob 项目', kind: 'direct' }
]

test('conversation filter combines kind and case-insensitive name or id search', () => {
  assert.deepEqual(EXPORT_KIND_FILTERS.map(item => item.label), ['全部', '私聊', '群聊', '公众号'])
  assert.deepEqual(filterExportConversations(items, 'all', '').map(item => item.id), items.map(item => item.id))
  assert.deepEqual(filterExportConversations(items, 'direct', '').map(item => item.id), ['wxid_a', 'wxid_b'])
  assert.deepEqual(filterExportConversations(items, 'all', ' 项目 ').map(item => item.id), ['123@chatroom', 'wxid_b'])
  assert.deepEqual(filterExportConversations(items, 'group', '项目').map(item => item.id), ['123@chatroom'])
  assert.deepEqual(filterExportConversations(items, 'all', 'GH_').map(item => item.id), ['gh_news'])
  assert.deepEqual(exportKindCounts(items), { all: 4, direct: 2, group: 1, official: 1 })
})

test('selection keeps pick order, select-all only adds the visible rows and clearing the filter keeps hidden picks', () => {
  let selected = toggleExportSelection([], 'wxid_b')
  selected = toggleExportSelection(selected, 'gh_news')
  assert.deepEqual(selected, ['wxid_b', 'gh_news'])
  assert.deepEqual(toggleExportSelection(selected, 'wxid_b'), ['gh_news'])
  const direct = filterExportConversations(items, 'direct', '')
  assert.equal(visibleSelectionState(selected, direct), 'some')
  selected = selectVisibleConversations(selected, direct)
  assert.deepEqual(selected, ['wxid_b', 'gh_news', 'wxid_a'])
  assert.equal(visibleSelectionState(selected, direct), 'all')
  assert.deepEqual(deselectVisibleConversations(selected, direct), ['gh_news'])
  assert.equal(visibleSelectionState(selected, []), 'none')
  assert.deepEqual(selectVisibleConversations(['x'], [{ id: '' }, { id: 'x' }]), ['x'])
})

test('Shift selection checks or unchecks an inclusive range in the current filtered order', () => {
  const rows = filterExportConversations(items, 'direct', '').reverse()
  const range = { anchorId: 'wxid_b', rows }
  assert.deepEqual(toggleExportSelection(['gh_news', 'wxid_b'], 'wxid_a', range), ['gh_news', 'wxid_b', 'wxid_a'])
  assert.deepEqual(toggleExportSelection(['wxid_a'], 'wxid_b', { anchorId: 'wxid_a', rows }), ['wxid_a', 'wxid_b'], 'reverse ranges include both ends')
  assert.deepEqual(toggleExportSelection(['gh_news', 'wxid_b', 'wxid_a'], 'wxid_a', range), ['gh_news'], 'unchecking preserves hidden picks')
  assert.deepEqual(toggleExportSelection(['wxid_a'], 'wxid_a', { anchorId: 'wxid_a', rows }), [], 'the same endpoint toggles once')
})

test('Shift without a current anchor toggles one row; ranges include unmounted virtual rows', () => {
  for (const anchorId of [null, 'not-in-current-filter']) {
    assert.deepEqual(toggleExportSelection(['gh_news'], 'wxid_a', { anchorId, rows: items }), ['gh_news', 'wxid_a'])
  }
  const rows = Array.from({ length: 2400 }, (_, index) => ({ id: `fictional-${index}` }))
  const selected = ['hidden', rows[10].id]
  const result = toggleExportSelection(selected, rows[2399].id, { anchorId: rows[10].id, rows })
  assert.deepEqual(result, ['hidden', ...rows.slice(10).map(row => row.id)])
  assert.deepEqual(selected, ['hidden', rows[10].id], 'the previous selection remains immutable')
})

test('the table sorts by name, time or counts; rows without a value follow and ties keep the list order', () => {
  const rows: ExportSessionRow[] = [
    { id: 'a', name: '乙', kind: 'direct', lastActivityUnixMs: '300' },
    { id: 'b', name: '甲', kind: 'group', lastActivityUnixMs: '0' },
    { id: 'c', name: 'Alice', kind: 'direct', lastActivityUnixMs: '900' },
    { id: 'd', name: 'Bob', kind: 'direct', lastActivityUnixMs: '300' }
  ]
  const stat = (id: string, total: number, image = 0): ChatExportStats => ({ conversationId: id, total, counts: { text: total - image, image }, firstMessageUnixMs: '1', lastMessageUnixMs: '2' })
  const stats = new Map([['a', stat('a', 10, 4)], ['c', stat('c', 50)], ['d', stat('d', 10, 1)]])
  assert.deepEqual(DEFAULT_EXPORT_SORT, { key: 'recent', descending: true })
  assert.deepEqual(sortExportRows(rows, DEFAULT_EXPORT_SORT, stats).map(row => row.id), ['c', 'a', 'd', 'b'], 'no time sorts last; a tie keeps order')
  assert.deepEqual(sortExportRows(rows, { key: 'recent', descending: false }, stats).map(row => row.id), ['a', 'd', 'c', 'b'])
  assert.deepEqual(sortExportRows(rows, { key: 'total', descending: true }, stats).map(row => row.id), ['c', 'a', 'd', 'b'], 'uncounted rows follow')
  assert.deepEqual(sortExportRows(rows, { key: 'image', descending: true }, stats).map(row => row.id), ['a', 'd', 'c', 'b'])
  assert.deepEqual(sortExportRows(rows, { key: 'name', descending: false }, stats).map(row => row.id), ['b', 'a', 'c', 'd'], 'Chinese collation: Han by pinyin, then Latin')
  assert.deepEqual(nextExportSort(DEFAULT_EXPORT_SORT, 'recent'), { key: 'recent', descending: false })
  assert.deepEqual(nextExportSort(DEFAULT_EXPORT_SORT, 'name'), { key: 'name', descending: false })
  assert.deepEqual(nextExportSort(DEFAULT_EXPORT_SORT, 'video'), { key: 'video', descending: true })
  assert.deepEqual(scopeTypeCounts([stats.get('a'), undefined, stats.get('d')]), { text: 15, image: 5 })
})

test('stats batches take the rows on screen first and never repeat a counted or refused id', () => {
  const known = new Map([['b', 1]])
  assert.deepEqual(nextStatsBatch(['c', 'b'], ['a', 'b', 'c', 'd', 'e'], known, new Set(['d']), 3), ['c', 'a', 'e'])
  assert.deepEqual(nextStatsBatch([], ['a', 'a', ''], new Map(), new Set()), ['a'])
  assert.equal(statsUnsupported(new Error('ENGINE_METHOD_UNSUPPORTED')), true)
  assert.equal(statsUnsupported(new Error('UNKNOWN_REQUEST')), true)
  assert.equal(statsUnsupported(new Error('ENGINE_REQUEST_MISSING')), true, 'an older Engine decodes the new request as a missing one')
  assert.equal(statsUnsupported(new Error('APP_LOCK_LOCKED')), false)
  assert.equal(statsUnsupported(new Error('NATIVE_QUERY_SCHEMA_UNSUPPORTED')), false)
  assert.equal(statsBatchRecoverable(new Error("Error invoking remote method: Error: NATIVE_QUERY_BUDGET_EXCEEDED")), true)
  assert.equal(statsBatchRecoverable(new Error('APP_LOCK_LOCKED')), false)
  assert.equal(statsBatchRecoverable(new Error('CHAT_EXPORT_STATS_SCOPE_CHANGED')), false)
  assert.equal(statsBatchRecoverable(new Error('NATIVE_DEADLINE')), true)
  // The Engine lists only categories above zero; a conversation without a message table answers total 0 and '0' times.
  const empty: ChatExportStats = { conversationId: 'x', total: 0, counts: {}, firstMessageUnixMs: '0', lastMessageUnixMs: '0' }
  assert.equal(exportStatValue(empty, 'total'), 0)
  assert.equal(exportStatValue(empty, 'image'), 0)
  assert.equal(exportStatValue(undefined, 'image'), undefined, 'not counted yet')
})

test('time presets start at local midnight and stay open to now', () => {
  const now = new Date(2026, 9, 5, 15, 30, 12)
  assert.equal(exportRangePresetStart('all', now), '')
  assert.equal(exportRangePresetStart('custom', now), '')
  assert.equal(exportRangePresetStart('7d', now), '2026-09-29T00:00:00')
  assert.equal(exportRangePresetStart('30d', now), '2026-09-06T00:00:00')
  assert.equal(exportRangePresetStart('365d', now), '2025-10-06T00:00:00')
  assert.equal(exportStamp(now), '20261005-153012')
})

test('every task writes into its own new folder, so nothing is replaced', () => {
  const now = new Date(2026, 9, 5, 15, 30, 12)
  const one = [{ id: 'wxid_a', name: 'A/li:ce' }]
  const two = [{ id: 'wxid_a', name: 'Alice' }, { id: 'wxid_b', name: 'Alice' }]
  assert.equal(exportTaskFolder('E:\\导出\\', one, now), 'E:\\导出\\A_li_ce-20261005-153012')
  assert.equal(exportTaskFolder('/home/u/out', two, now), '/home/u/out/Alpha导出-20261005-153012')
  assert.equal(exportTaskFolder('E:\\导出', two, now, new Set(['E:\\导出\\Alpha导出-20261005-153012'])), 'E:\\导出\\Alpha导出-20261005-153012-2', 'a task in the same second gets a suffix')
  assert.throws(() => exportTaskFolder('relative\\out', one, now), /保存位置/)
  assert.throws(() => exportTaskFolder('E:\\a\\..\\b', one, now), /保存位置/)
  for (const bad of ['', 'C:', 'out', 'E:\\a\x01']) assert.equal(exportDirectoryValid(bad), false, bad)
  for (const good of ['C:\\', 'E:/导出', '\\\\server\\share', '/tmp']) assert.equal(exportDirectoryValid(good), true, good)
  const folder = 'E:\\导出\\Alpha导出-20261005-153012'
  assert.equal(exportTaskFilePath('E:\\导出\\Alice-20261005-153012', one[0], 'html', 0, 1), 'E:\\导出\\Alice-20261005-153012\\A_li_ce.html')
  assert.deepEqual(two.map((item, index) => exportTaskFilePath(folder, item, 'xlsx', index, 2)), [`${folder}\\0001-Alice.xlsx`, `${folder}\\0002-Alice.xlsx`], 'same names are numbered')
  assert.throws(() => exportTaskFilePath(folder, one[0], 'pdf', 0, 1), /格式/)
})

test('summaries name the content each engine will write', () => {
  assert.equal(exportContentLabel({ includeMedia: false }), '仅消息')
  assert.equal(exportContentLabel({ includeMedia: true }), '消息与附件')
  assert.equal(exportContentLabel({ includeMedia: false, engine: { media: [], voiceTranscripts: false } }), '全部消息 · 不含附件')
  assert.equal(exportContentLabel({ includeMedia: false, engine: { messageTypes: ['text', 'image'], media: ['image', 'voice'], voiceTranscripts: true } }), '2 类消息 · 附件：图片、语音 · 附带语音转写')
  assert.equal(exportContentLabel({ includeMedia: false, engine: { messageTypes: ['text'], media: [], voiceTranscripts: false } }), '仅文本消息 · 不含附件')
})

test('attachment kinds follow the chosen messages, and forwarded chat records can carry any kind', () => {
  const kinds = ['image', 'voice', 'video', 'emoji', 'file'] as const
  assert.deepEqual(exportReachableMediaKinds(kinds, null), [...kinds])
  assert.deepEqual(exportReachableMediaKinds(kinds, ['text']), [])
  assert.deepEqual(exportReachableMediaKinds(kinds, ['text', 'video', 'image']), ['image', 'video'])
  assert.deepEqual(exportReachableMediaKinds(kinds, ['text', 'chat-record']), [...kinds])
})

test('a task shows one status; an unknown result outranks the others until checked', () => {
  const row = (state: 'pending' | 'running' | 'completed' | 'failed' | 'stopped', error?: string) => ({ state, error })
  const task = (state: 'queued' | 'running' | 'stopping' | 'done', rows: ReturnType<typeof row>[], unknownAcknowledged = false) => ({ state, rows, unknownAcknowledged })
  assert.deepEqual(exportTaskStatus(task('queued', [row('pending')])), { label: '排队中', tone: 'neutral' })
  assert.deepEqual(exportTaskStatus(task('queued', [row('pending')]), true), { label: '等待核对后开始', tone: 'warning' })
  assert.deepEqual(exportTaskStatus(task('running', [row('completed'), row('running'), row('pending')])), { label: '正在导出 2 / 3', tone: 'info' })
  assert.deepEqual(exportTaskStatus(task('stopping', [row('running')])), { label: '正在停止', tone: 'warning' })
  assert.deepEqual(exportTaskStatus(task('done', [row('completed'), row('completed')])), { label: '已完成', tone: 'success' })
  assert.deepEqual(exportTaskStatus(task('done', [row('completed'), row('stopped')])), { label: '部分完成', tone: 'warning' })
  assert.deepEqual(exportTaskStatus(task('done', [row('failed', 'ENGINE_TIMEOUT'), row('stopped')])), { label: '结果待核对', tone: 'warning' })
  assert.deepEqual(exportTaskStatus(task('done', [row('failed', 'ENGINE_TIMEOUT')], true)), { label: '已核对', tone: 'warning' })
  assert.deepEqual(exportTaskStatus(task('done', [row('failed', 'EXPORT_RANGE_INVALID')])), { label: '失败', tone: 'danger' })
  assert.deepEqual(exportTaskStatus(task('done', [row('stopped')])), { label: '已停止', tone: 'neutral' })
  const saved = { state: 'completed' as const, receipt: { destinationPath: 'a', format: 'xlsx', itemCount: 1, mediaFailed: 0 } }
  assert.deepEqual(exportTaskStatus({ ...task('done', []), rows: [saved], outcome: 'completed_with_errors' }), { label: '已完成，部分附件未保存', tone: 'warning' },
    'every conversation written, some attachments not saved')
  assert.deepEqual(exportTaskStatus({ ...task('done', []), rows: [{ ...saved, receipt: { ...saved.receipt, mediaFailed: 2 } }] }), { label: '已完成，部分附件未保存', tone: 'warning' })
  assert.deepEqual(exportTaskStatus({ ...task('done', [row('completed'), row('stopped')]), outcome: 'canceled' }), { label: '已取消', tone: 'neutral' })
  assert.deepEqual(exportTaskStatus({ ...task('done', [row('completed'), row('stopped')]), outcome: 'failed' }), { label: '部分完成', tone: 'warning' })
  assert.equal(exportRowActivity({ phase: 'reading', messagesDone: 1200, messagesTotal: 5000 }), '正在读取消息 · 已写入 1,200 / 5,000 条')
  // An older data component: only what was written, counted between batches.
  assert.equal(exportRowActivity({ phase: 'media', messagesDone: 5000 }), '正在保存附件 · 已写入 5,000 条')
  assert.equal(exportRowActivity({ phase: 'media', messagesDone: 200, messagesTotal: 600, mediaSaved: 30, mediaFailed: 2 }), '正在保存附件，已处理 32 个 · 已写入 200 / 600 条')
  // A newer one counts the batch in progress too.
  const live = { phase: 'media' as const, messagesDone: 1000, messagesTotal: 5000, mediaSaved: 300, mediaFailed: 28, mediaFound: 388, mediaSettled: 340 }
  assert.equal(exportRowActivity(live), '正在保存附件 340 / 388 个 · 已写入 1,000 / 5,000 条')
  assert.equal(exportRowActivity({ ...live, mediaIndexing: true }), '正在扫描本机文件以定位附件 · 已写入 1,000 / 5,000 条')
  assert.equal(exportRowActivity({ ...live, phase: 'writing', mediaFound: 340 }), '正在写入文档 · 已写入 1,000 / 5,000 条 · 附件已处理 340 个')
  assert.equal(exportRowActivity({}), '')
  // The bar combines written messages and whole-conversation expected attachments; never full while running.
  assert.equal(exportRowFraction({ ...live, state: 'completed' }), undefined)
  assert.equal(exportRowFraction({ state: 'running', phase: 'reading' }), undefined)
  assert.equal(exportRowFraction({ ...live, state: 'running', phase: 'reading' }), 0.2)
  assert.equal(exportRowFraction({ ...live, state: 'running' }), (1000 + 200 * 12 / 60) / 5000)
  assert.equal(exportRowFraction({ state: 'running', phase: 'writing', messagesDone: 10, messagesTotal: 10 }), 0.99)
  const expectedLive = {
    state: 'running' as const, phase: 'media' as const, messagesDone: 1000, messagesTotal: 5000,
    mediaSaved: 300, mediaFailed: 28, mediaSettled: 500,
    mediaKinds: [
      { kind: 'image' as const, expected: 600, found: 388, saved: 300, failed: 28 },
      { kind: 'voice' as const, expected: 400, found: 0, saved: 0, failed: 0 }
    ]
  }
  // Work-unit weighting (20 per attachment): (1000 + 20*500) / (5000 + 20*1000) = 0.44
  assert.ok(Math.abs((exportRowFraction(expectedLive) ?? 0) - 0.44) < 1e-9)
  assert.ok(Math.abs((exportRowFraction({
    state: 'running', phase: 'reading', messagesDone: 0, messagesTotal: 5000,
    mediaSettled: 250, mediaKinds: [{ kind: 'image', expected: 1000, found: 250, saved: 250, failed: 0 }]
  }) ?? 0) - 0.2) < 1e-9)
  const overview = exportTaskOverview([expectedLive])
  assert.equal(overview.messagesDone, 1000)
  assert.equal(overview.messagesTotal, 5000)
  assert.equal(overview.mediaSettled, 500)
  assert.equal(overview.mediaTotal, 1000)
  assert.equal(overview.kinds.find(k => k.kind === 'image')?.total, 600)
  assert.equal(overview.kinds.find(k => k.kind === 'voice')?.total, 400)
  assert.equal(formatExportDuration(125_000), '02:05')
  assert.equal(formatExportDuration(3_665_000), '1:01:05')
  const rows = [{ state: 'completed' as const }, { ...live, state: 'running' as const, phase: 'reading' as const }, { state: 'pending' as const }, { state: 'failed' as const, error: 'X' }]
  assert.equal(exportTaskPercent(rows), Math.round((2 + 0.2) / 4 * 100))
  assert.equal(exportTaskPercent([]), 0)
})

test('codes of the v2 engine read as words, the rest as the shared export wording', () => {
  assert.match(exportJobError('APP_LOCK_LOCKED'), /应用已锁定，导出已停止/)
  assert.match(exportJobError('ACCOUNT_SWITCHED'), /已切换账号/)
  assert.match(exportJobError('ACCOUNT_REMOVED'), /账号已移除/)
  assert.match(exportJobError("Error invoking remote method 'weflow-lite:chat-export:start': Error: CHAT_EXPORT_BUSY"), /已有 4 个导出在进行/)
  assert.match(exportJobError('CHAT_EXPORT_JOB_NOT_FOUND'), /任务已中断/)
  assert.match(exportJobError('NATIVE_OPERATION_UNSUPPORTED_UPGRADE_REQUIRED'), /需要更新/)
  assert.match(exportJobError('CHAT_EXPORT_UNSUPPORTED'), /不支持这种导出/)
  assert.match(exportJobError('CHAT_EXPORT_WRITE_FAILED'), /磁盘空间/)
  assert.match(exportJobError("Error invoking remote method 'weflow-lite:conversations:export-reveal': Error: EXPORT_DIRECTORY_OPEN_FAILED"), /无法打开导出文件夹/, 'opening a folder is not an export failure')
  assert.match(exportJobError('EXPORT_RECEIPT_REQUIRED'), /位置记录已失效/)
  assert.match(exportJobError('ACCOUNT_HANDLE_NOT_OPEN'), /当前账号尚未连接/, 'unlisted codes keep the shared wording')
})

test('remembered export defaults fall back field by field', () => {
  assert.deepEqual(parseExportPreferences(null), DEFAULT_EXPORT_PREFERENCES)
  assert.deepEqual(parseExportPreferences('{not json'), DEFAULT_EXPORT_PREFERENCES)
  assert.deepEqual(parseExportPreferences(JSON.stringify({ directory: ' E:\\导出 ', format: 'html', includeMedia: true, mediaKinds: ['voice', 'bogus', 'image'], voiceTranscripts: true })),
    { ...DEFAULT_EXPORT_PREFERENCES, directory: 'E:\\导出', format: 'html', includeMedia: true, mediaKinds: ['image', 'voice'], voiceTranscripts: true })
  assert.deepEqual(parseExportPreferences(JSON.stringify({ outputLayout: 'fixed', conflictPolicy: 'incremental', displayNamePreference: 'remark', xlsxColumns: ['content', 'bogus', 'index'], avatars: true })),
    { ...DEFAULT_EXPORT_PREFERENCES, outputLayout: 'fixed', conflictPolicy: 'incremental', displayNamePreference: 'remark', xlsxColumns: ['index', 'content'], avatars: true })
  assert.deepEqual(parseExportPreferences(JSON.stringify({ outputLayout: 'flat', conflictPolicy: 'skip', displayNamePreference: 'id', xlsxColumns: ['bogus'], avatars: 1 })), DEFAULT_EXPORT_PREFERENCES)
  assert.deepEqual(parseExportPreferences(JSON.stringify({ directory: 'relative', format: 'pdf', includeMedia: 'yes' })), DEFAULT_EXPORT_PREFERENCES)
  assert.equal(parseExportPreferences(JSON.stringify({ format: 'arkme-json' })).format, DEFAULT_EXPORT_PREFERENCES.format, 'a retired format is no longer a default')
})

test('retired formats stay known for saved schedules but are no longer offered', () => {
  assert.ok(CHAT_EXPORT_FORMATS.some(format => format.id === 'arkme-json'))
  assert.ok(!CHAT_EXPORT_OFFERED_FORMATS.some(format => format.id === 'arkme-json'))
  assert.equal(CHAT_EXPORT_OFFERED_FORMATS.length, CHAT_EXPORT_FORMATS.length - CHAT_EXPORT_RETIRED_FORMATS.size)
})

test('an export-center request waits for a confirmed account, is dropped for another account and applies once', () => {
  const request = { accountId: 'acc-1', conversationIds: ['c1', 'c1', '', 'c2'], nonce: 7 }
  assert.deepEqual(resolveExportRequest(null, 'acc-1', true), { kind: 'wait' })
  assert.deepEqual(resolveExportRequest(request, 'acc-1', false), { kind: 'wait' }, 'switching accounts: wait')
  assert.deepEqual(resolveExportRequest(request, '', true), { kind: 'wait' })
  assert.deepEqual(resolveExportRequest(request, 'acc-2', true), { kind: 'discard', nonce: 7 }, 'stale account request never preselects')
  assert.deepEqual(resolveExportRequest(request, 'acc-1', true), { kind: 'apply', nonce: 7, accountId: 'acc-1', ids: ['c1', 'c2'] })
  assert.deepEqual(resolveExportRequest({ ...request, conversationIds: [] }, 'acc-1', true), { kind: 'discard', nonce: 7 })
})

test('the export page consumes each request by nonce and preselects its rows once', () => {
  const center = read('./features/export/components/ExportCenter.tsx')
  assert.match(center, /resolveExportRequest\(exportRequest, activeAccountId, hasRemoteAccount\)/)
  assert.match(center, /if \(resolution\.kind === 'wait'\) return/)
  assert.match(center, /consumeExportRequest\(resolution\.nonce\)/)
  const sessions = read('./features/export/components/sessions/SessionExportTab.tsx')
  assert.match(sessions, /if \(!preselection \|\| applied\.current === preselection\.nonce\) return/)
  assert.match(sessions, /setSelected\(\[\.\.\.preselection\.ids\]\); setKind\('all'\); setQuery\(''\)/)
})

test('status chips map every run and attempt state to a tone, and uncertain batch items are not failures', () => {
  for (const state of Object.keys(CHAT_EXPORT_RUN_STATES) as (keyof typeof CHAT_EXPORT_RUN_STATES)[]) assert.ok(runStateTone(state))
  assert.equal(runStateTone('completed'), 'success')
  assert.equal(runStateTone('failed'), 'danger')
  assert.equal(runStateTone('completed_with_errors'), 'warning')
  assert.equal(runStateTone('waiting_input'), 'warning')
  assert.equal(runStateTone('running'), 'info')
  for (const state of Object.keys(CHAT_EXPORT_ATTEMPT_STATES) as (keyof typeof CHAT_EXPORT_ATTEMPT_STATES)[]) assert.ok(attemptStateTone(state))
  assert.equal(attemptStateTone('failed'), 'danger')
  assert.deepEqual(batchRowStatus({ state: 'failed', error: 'ENGINE_TIMEOUT' }), { label: '结果待核对', tone: 'warning' })
  assert.deepEqual(batchRowStatus({ state: 'failed', error: 'EXPORT_RANGE_INVALID' }), { label: '失败', tone: 'danger' })
  assert.deepEqual(batchRowStatus({ state: 'stopped' }), { label: '未执行（队列已停止）', tone: 'neutral' })
  assert.deepEqual(scheduleStatus({ enabled: false }), { label: '暂停', tone: 'neutral' })
  assert.match(scheduleRunOutcomeNotice('disabled'), /暂停/)
  assert.doesNotMatch(scheduleRunOutcomeNotice('requested'), /完成/)
})

test('batch progress counts uncertain results separately and reveals a finished receipt', () => {
  const rows = [
    { state: 'completed' as const, receipt: { destinationPath: 'E:\\out\\0001-a.xlsx', format: 'xlsx', itemCount: 3 } },
    { state: 'failed' as const, error: 'ENGINE_DISCONNECTED' },
    { state: 'failed' as const, error: 'EXPORT_MESSAGE_LIMIT_EXCEEDED' },
    { state: 'stopped' as const },
    { state: 'pending' as const }
  ]
  assert.deepEqual(batchProgress(rows), { total: 5, completed: 1, failed: 1, unknown: 1, stopped: 1, settled: 4, percent: 80 })
  assert.equal(batchRevealTarget(rows), 'E:\\out\\0001-a.xlsx')
  assert.equal(batchRevealTarget([{ state: 'failed' }]), '')
  assert.deepEqual(batchProgress([]).percent, 0)
})

test('official export records stay on the account, newest revision first, and only rendered ones reveal', () => {
  const base = { accountId: 'acc-1', materialBundleId: 'b', spec: { accountId: 'acc-1', officialAccountId: 'gh_x', scope: 1, selected: [], formats: ['html'], downloadAssets: false, destinationId: '', maxPages: 1, includeMedia: false },
    phase: 'completed', pages: 1, totalItems: 1, completedItems: 1, totalBytes: '1', reasonCode: '' } as const
  const status = (operationId: string, revision: string, updatedAtUnixMs: string, extra: Partial<MaterialOfficialExportStatus> = {}) =>
    ({ ...base, spec: { ...base.spec, selected: [], formats: [...base.spec.formats] }, operationId, revision, updatedAtUnixMs, ...extra }) as MaterialOfficialExportStatus
  const list = [status('op-1', '1', '100'), status('op-1', '2', '300'), status('op-2', '1', '200'), status('op-3', '1', '900', { accountId: 'acc-2' })]
  assert.deepEqual(officialExportRecords(list, 'acc-1').map(item => [item.operationId, item.revision]), [['op-1', '2'], ['op-2', '1']])
  assert.equal(officialExportRevealable(status('op', '1', '1')), false)
  assert.equal(officialExportRevealable(status('op', '1', '1', { job: { jobId: 'j', kind: 1, state: 10, phase: 0, latestEventSeq: '1', createdAtUnixMs: '1', updatedAtUnixMs: '1', finishedAtUnixMs: '1' } as MaterialOfficialExportStatus['job'] })), true)
  assert.equal(officialExportTone({ phase: 'failed', reasonCode: '' }), 'danger')
  assert.equal(officialExportTone({ phase: 'completed', reasonCode: 'cleanup_unconfirmed' }), 'warning')
  assert.equal(officialExportTone({ phase: 'rendering', reasonCode: '', job: { state: 10 } as MaterialOfficialExportStatus['job'] }), 'success')
  assert.equal(officialExportTone({ phase: 'fetching', reasonCode: '' }), 'info')
})

test('the export center stays mounted while hidden, resets per account epoch and keeps the table across tabs', () => {
  const page = read('./features/export/ExportPage.tsx')
  // The shell's frame hides it; the page does not hide itself on `active` (see AppShell).
  assert.match(page, /<section className="export-page" aria-label="导出中心">/)
  assert.match(page, /<ExportCenter key=\{`\$\{activeAccountId\}:\$\{accountEpoch\}`\} \/>/)
  const center = read('./features/export/components/ExportCenter.tsx')
  assert.match(center, /const accountId = hasRemoteAccount \? activeAccountId : ''/)
  assert.match(center, /hidden=\{tab !== 'sessions'\}><SessionExportTab/)
  assert.match(center, /<ExportTaskDrawer accountId=\{accountId\} open=\{tasksOpen\}/)
  assert.match(center, /if \(!taskCenterRequested\) return\s+setTasksOpen\(true\)\s+consumeExportTaskCenterRequest\(\)/, '在导出中心查看 opens the task list')
  const css = read('./features/export/export.css')
  assert.match(css, /\.export-page\[hidden\], \.export-tab-panel\[hidden\] \{ display: none; \}/)
  assert.match(css, /prefers-reduced-motion/)
})

test('export runs outside any page: one dialog host in the shell, tasks stop with their account', () => {
  assert.match(read('./app/AppShell.tsx'), /<ExportDialogHost \/>/)
  const host = read('./features/export/components/dialog/ExportDialogHost.tsx')
  assert.match(host, /stopExportTasksOutside\(accountId \? `\$\{accountId\}:\$\{accountEpoch\}` : null\)/, 'another account or epoch stops the rest of other tasks')
  assert.match(host, /useEffect\(\(\) => \(\) => stopExportTasksOutside\(null\), \[\]\)/, 'a lock or setup stops them all')
  assert.match(host, /if \(request && request\.accountId !== accountId\) closeExportDialog\(request\.nonce\)/)
  const dialog = read('./features/export/components/dialog/ExportDialog.tsx')
  assert.match(dialog, /<PortalWindow title=\{task \? '导出已开始' : '导出聊天记录'\} [^>]*className="export-dialog" onClose=\{onClose\}>/, 'a window of its own')
  assert.match(dialog, /if \(accountEpoch !== openedEpoch\) onClose\(\)/)
  assert.match(dialog, /if \(draft\.taskId && !task\) draft\.resetTask\(\)/, 'removing a finished task clears taskId so start works again')
  assert.match(dialog, /再次导出/, 'finished task can return straight to setup for another export')
  assert.match(dialog, /\{task \? <>[\s\S]*<ExportTaskCard task=\{task\}/, 'starting shows the task, closing never stops it')
  assert.match(dialog, /disabled=\{!draft\.ready\}><Download size=\{16\} aria-hidden="true" \/>开始导出/)
  const draft = read('./features/export/hooks/use-export-draft.ts')
  assert.doesNotMatch(draft, /startingRef/, 'never permanently lock start across task resets')
  assert.match(draft, /resetTask/)
  const content = read('./features/export/components/dialog/ExportContentField.tsx')
  assert.match(content, /if \(!capabilities\) return <fieldset/, 'message types and attachment kinds show only with the v2 engine')
  assert.match(content, /capabilities\.voiceTranscripts && voiceIncluded && </, 'transcripts only when the engine has them and voice messages are exported')
  assert.match(content, /exportReachableMediaKinds\(capabilities\.mediaKinds, draft\.messageTypes\)/, 'attachment kinds follow the chosen messages')
  const table = read('./features/export/components/sessions/SessionTable.tsx')
  assert.match(table, /\{stats && EXPORT_STAT_COLUMNS\.map/, 'count columns show only when the engine counts')
  assert.match(table, /useVirtualizer\(/)
  const sidebar = read('./app/navigation.ts')
  assert.match(sidebar, /createNavigationStore\(initial: PageId = 'export'\)/)
  const shell = read('./app/AppShell.tsx')
  assert.match(shell, /<ExportDialogHost \/>/)
})

test('export center components stay small and name their controls', () => {
  const files = ['ExportPage.tsx', 'components/ExportCenter.tsx', 'components/ChatExportSchedules.tsx', 'components/sessions/SessionExportTab.tsx',
    'components/sessions/SessionTable.tsx', 'components/sessions/ExportTopBar.tsx', 'components/dialog/ExportDialog.tsx', 'components/dialog/ExportScopePanel.tsx',
    'components/dialog/ExportContentField.tsx', 'components/tasks/ExportTaskCard.tsx', 'components/tasks/ExportTaskDrawer.tsx',
    'components/records/ExportRecordsTab.tsx', 'components/records/ChatExportHistory.tsx', 'components/records/ChatExportAttempts.tsx',
    'components/schedules/ScheduleEditor.tsx']
  for (const file of files) assert.ok(read(`./features/export/${file}`).split('\n').length <= 250, file)
  const sessions = read('./features/export/components/sessions/SessionExportTab.tsx')
  assert.match(sessions, /aria-label="搜索会话"/)
  assert.match(sessions, /aria-pressed=\{kind === filter\.id\}/)
  const records = read('./features/export/components/records/ExportRecordsTab.tsx')
  assert.match(records, /label="导出记录类型"/)
  assert.match(records, /view === 'runs' && <ChatExportHistory/)
  assert.match(records, /view === 'attempts' && <ChatExportAttempts/)
  assert.match(read('./features/export/components/dialog/ExportFormatField.tsx'), /CHAT_EXPORT_OFFERED_FORMATS\.map/)
  assert.match(read('./features/export/components/schedules/ScheduleEditor.tsx'), /!CHAT_EXPORT_RETIRED_FORMATS\.has\(format\.id\) \|\| draft\.formats\.includes\(format\.id\)/, 'a saved schedule can still drop a retired format')
})
