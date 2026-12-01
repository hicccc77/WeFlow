import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGGREGATE_CATEGORY_IDS } from '../shared/aggregate-analysis.ts'
import { aggregateRequestKey } from './aggregate-analysis-wire.ts'
import { AggregateRunArchive, AnalyticsReportStore, MAX_SAVED_REPORTS } from './analytics-report-store.ts'
import { MAX_REPORT_BYTES } from './aggregate-wire-fields.ts'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const dir = { sent: 1, received: 2, unknown: 0 }
const v1 = (overrides: Record<string, unknown> = {}) => ({
  algorithm_version: 'alpha-aggregate-v1', scope: 'private_chats', utc_offset_minutes: 480, from_unix_ms: null, to_unix_ms: null,
  conversations_analyzed: 3, conversations_with_messages: 2, conversations_failed: 0, conversations_excluded: 1, truncated: false,
  total_messages: 3, sent_messages: 1, received_messages: 2, unknown_direction_messages: 0, system_messages: 4,
  first_message_unix_ms: 1_700_000_000_000, last_message_unix_ms: 1_710_000_000_000, active_days: 1,
  longest_streak_days: 1, longest_streak_start: '2024-01-02', longest_streak_end: '2024-01-02',
  busiest_day: { date: '2024-01-02', messages: 3 },
  categories: AGGREGATE_CATEGORY_IDS.map(category => ({ category, messages: 0, sent: 0, received: 0 })),
  hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, sent: 0, received: 0, unknown: 0 })),
  weekday_hour_counts: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
  monthly: [{ month: '2024-01', ...dir }], daily: [{ date: '2024-01-02', ...dir }],
  top_conversations: [{ conversation_id: 'wxid_a', display_name: '张三', messages: 3, sent: 1, received: 2, active_days: 1,
    first_message_unix_ms: 1_700_000_000_000, last_message_unix_ms: null }],
  top_senders: [], distinct_senders: 0, ...overrides
})
const PRIVATE = { scope: 'private', excludedConversationIds: ['wxid_b', 'wxid_a'], utcOffsetMinutes: 480 } as const
const AT = 1_759_600_000_000

async function withRoot(run: (root: string) => Promise<void>) {
  const parent = await mkdtemp(join(tmpdir(), 'alpha-analytics-reports-'))
  try { await run(join(parent, 'analytics-reports')) } finally { await rm(parent, { recursive: true, force: true }) }
}
const keyOf = (accountId: string, request: unknown) => aggregateRequestKey(accountId, request).key

test('a saved report comes back for exactly its account and question, re-checked by the wire parser', () => withRoot(async root => {
  const store = new AnalyticsReportStore(root)
  assert.equal(await store.load('wxid_me', PRIVATE), null)
  assert.equal(await store.save('wxid_me', keyOf('wxid_me', PRIVATE), encode(v1()), AT), true)
  const saved = await new AnalyticsReportStore(root).load('wxid_me', PRIVATE)
  assert.equal(saved?.analyzedAtUnixMs, AT)
  assert.equal(saved?.report?.totalMessages, 3)
  assert.equal(saved?.report?.topConversations[0]?.displayName, '张三')
  // Exclusion order and duplicates do not change the question; anything else does.
  assert.ok(await store.load('wxid_me', { ...PRIVATE, excludedConversationIds: ['wxid_a', ' wxid_b', 'wxid_a'] }))
  for (const other of [{ ...PRIVATE, excludedConversationIds: ['wxid_a'] }, { ...PRIVATE, utcOffsetMinutes: 0 }, { ...PRIVATE, fromUnixMs: 0 },
    { scope: 'annual', excludedConversationIds: ['wxid_a', 'wxid_b'], utcOffsetMinutes: 480 }]) {
    assert.equal(await store.load('wxid_me', other), null, JSON.stringify(other))
  }
  assert.equal(await store.load('wxid_other', PRIVATE), null)
  // Paths hold hashes only, never the account or conversation ids.
  const [account] = await readdir(root)
  assert.equal(account, sha256('wxid_me'))
  const [file] = await readdir(join(root, account))
  assert.equal(file, `${sha256(keyOf('wxid_me', PRIVATE))}.json`)
  // A file copied under another question's name is not shown for it, and is dropped.
  const group = { scope: 'group', conversationId: 'room@chatroom', utcOffsetMinutes: 480 }
  const groupFile = join(root, account, `${sha256(keyOf('wxid_me', group))}.json`)
  await writeFile(groupFile, await readFile(join(root, account, file)))
  assert.equal(await store.load('wxid_me', group), null)
  assert.deepEqual(await readdir(join(root, account)), [file])
  // Invalid requests fail like Start would.
  await assert.rejects(store.load('wxid_me', { scope: 'private', conversationId: 'x' }), /ANALYSIS_OPTIONS_INVALID/)
  await assert.rejects(store.load('', PRIVATE), /ANALYSIS_REQUEST_INVALID/)
}))

test('pre-direction-fix cached reports are recomputed even when their old payload is valid', () => withRoot(async root => {
  const store = new AnalyticsReportStore(root)
  const key = keyOf('fictional-account', PRIVATE)
  assert.equal(await store.save('fictional-account', key, encode(v1()), AT), true)
  const path = join(root, sha256('fictional-account'), `${sha256(key)}.json`)
  const saved = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(saved.schema, 'weflow-lite.analytics-report.v2')
  await writeFile(path, JSON.stringify({ ...saved, schema: 'alpha.analytics-report.v2' }))
  assert.ok(await store.load('fictional-account', PRIVATE), 'previous Lite reports remain readable')
  await writeFile(path, JSON.stringify({ ...saved, schema: 'alpha.analytics-report.v1' }))
  assert.equal(await store.load('fictional-account', PRIVATE), null)
  assert.deepEqual(await readdir(join(root, sha256('fictional-account'))), [])
}))

test('damaged, foreign-scope or outdated files read as nothing saved and are removed', () => withRoot(async root => {
  const store = new AnalyticsReportStore(root)
  const key = keyOf('a', PRIVATE)
  const path = join(root, sha256('a'), `${sha256(key)}.json`)
  const header = { schema: 'weflow-lite.analytics-report.v2', account: sha256('a'), key: sha256(key), analyzedAtUnixMs: AT }
  for (const content of ['{broken', JSON.stringify({ ...header, schema: 'other', report: v1() }), JSON.stringify({ ...header, analyzedAtUnixMs: 0, report: v1() }),
    JSON.stringify({ ...header, report: v1({ algorithm_version: 'alpha-aggregate-v0' }) }), JSON.stringify({ ...header, report: v1({ total_messages: -1 }) }),
    JSON.stringify({ ...header, report: v1({ scope: 'group_chat' }) })]) {
    assert.equal(await store.save('a', key, encode(v1()), AT), true)
    await writeFile(path, content)
    assert.equal(await store.load('a', PRIVATE), null, content.slice(0, 80))
    await assert.rejects(readFile(path), /ENOENT/)
  }
  // Nothing is saved for an empty, oversized or undated report.
  assert.equal(await store.save('a', key, new Uint8Array(), AT), false)
  assert.equal(await store.save('a', key, new Uint8Array(MAX_REPORT_BYTES + 1), AT), false)
  assert.equal(await store.save('a', key, encode(v1()), 0), false)
}))

test('a newer run replaces the answer; each account keeps its most recently shown reports', () => withRoot(async root => {
  const store = new AnalyticsReportStore(root)
  await store.save('a', keyOf('a', PRIVATE), encode(v1()), AT)
  await store.save('a', keyOf('a', PRIVATE), encode(v1({ total_messages: 9, received_messages: 8 })), AT + 1)
  const replaced = await store.load('a', PRIVATE)
  assert.deepEqual([replaced?.report?.totalMessages, replaced?.analyzedAtUnixMs], [9, AT + 1])
  const directory = join(root, sha256('a'))
  const group = (index: number) => ({ scope: 'group', conversationId: `room-${index}@chatroom`, utcOffsetMinutes: 480 })
  const groupReport = encode(v1({ scope: 'group_chat' }))
  for (let index = 0; index < MAX_SAVED_REPORTS - 1; index++) await store.save('a', keyOf('a', group(index)), groupReport, AT)
  assert.equal((await readdir(directory)).length, MAX_SAVED_REPORTS)
  // Age every file, then show the private report again: it moves to the back of the line.
  const old = new Date(AT - 60_000)
  for (const name of await readdir(directory)) await utimes(join(directory, name), old, old)
  await utimes(join(directory, `${sha256(keyOf('a', group(0)))}.json`), new Date(AT - 120_000), new Date(AT - 120_000))
  assert.ok(await store.load('a', PRIVATE))
  await store.save('a', keyOf('a', group(MAX_SAVED_REPORTS)), groupReport, AT)
  const names = await readdir(directory)
  assert.equal(names.length, MAX_SAVED_REPORTS)
  assert.ok(names.includes(`${sha256(keyOf('a', PRIVATE))}.json`), 'the report just shown stays')
  assert.ok(!names.includes(`${sha256(keyOf('a', group(0)))}.json`), 'the least recently used goes')
  assert.ok(names.includes(`${sha256(keyOf('a', group(MAX_SAVED_REPORTS)))}.json`), 'the newest is always kept')
  assert.ok(names.every(name => /^[0-9a-f]{64}\.json$/.test(name)), 'no temporary files are left')
  // Removing the account takes its reports along and leaves the others.
  await store.save('b', keyOf('b', PRIVATE), encode(v1()), AT)
  await store.removeAccount('a')
  assert.deepEqual(await readdir(root), [sha256('b')])
  assert.ok(await store.load('b', PRIVATE))
}))

test('a run is saved once, when it completes, under the question it was started with', async () => {
  const saves: unknown[][] = []
  const archive = new AggregateRunArchive({ save: async (...args) => { saves.push(args); return true } }, () => AT)
  const json = encode(v1())
  archive.started('run-1', ' wxid_me ', PRIVATE)
  assert.equal(await archive.settled({ analysisId: 'run-1', state: 'running' }, null), false)
  assert.equal(await archive.settled({ analysisId: 'run-1', state: 'completed' }, json), true)
  assert.deepEqual(saves, [['wxid_me', keyOf('wxid_me', PRIVATE), json, AT]])
  assert.equal(await archive.settled({ analysisId: 'run-1', state: 'completed' }, json), false, 'a repeated completion is not saved again')
  archive.started('run-2', 'wxid_me', PRIVATE)
  assert.equal(await archive.settled({ analysisId: 'run-2', state: 'canceled' }, null), false)
  assert.equal(await archive.settled({ analysisId: 'run-2', state: 'completed' }, json), false, 'a settled run is forgotten')
  assert.equal(await archive.settled({ analysisId: 'unknown', state: 'completed' }, json), false, 'runs from elsewhere are not saved')
  archive.started('run-3', 'wxid_me', PRIVATE)
  archive.forgetAccount('wxid_me')
  assert.equal(await archive.settled({ analysisId: 'run-3', state: 'completed' }, json), false, 'a removed account saves nothing afterwards')
  assert.equal(saves.length, 1)
  for (let index = 0; index < 40; index++) archive.started(`many-${index}`, 'wxid_me', PRIVATE)
  assert.equal(await archive.settled({ analysisId: 'many-0', state: 'completed' }, json), false, 'only the most recent runs stay tracked')
  assert.equal(await archive.settled({ analysisId: 'many-39', state: 'completed' }, json), true)
})
