import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { IPC_CHANNELS } from '../shared/bridge.ts'
import { AppLog, reportIpcFailures } from './app-log.ts'
import { ConversationPresentationTiming, WARM_CONVERSATION_LIST_TIMING_OPERATION } from './conversation-presentation-timing.ts'
import { DIAGNOSTIC_SCHEMA, diagnosticLine, type DiagnosticEvent } from './diagnostic-event.ts'

const scope = () => ({ frame: {}, engineGeneration: 3, accountEpoch: 7 })

test('warm evidence pairs the authorized page and each click on Main’s clock without payloads', () => {
  let uptime = 100
  const events: DiagnosticEvent[] = []
  const timing = new ConversationPresentationTiming(() => uptime, event => events.push(event))
  const current = scope()
  const page = timing.begin(current)
  assert.equal(timing.beginWarm(current, page, 1), false)
  assert.equal(timing.issue(page, current, current, 2), page)
  assert.equal(timing.beginWarm(current, page, 1), true)
  assert.equal(timing.observe({ ...current, accountEpoch: 8 }, page, 1, 0), undefined)
  uptime = 123
  assert.ok(timing.observe(current, page, 1, 0))
  assert.equal(timing.observe(current, page, 1, 0), undefined)
  uptime = 145
  assert.equal(timing.beginWarm(current, page, 2), true)
  uptime = 170
  assert.ok(timing.observe(current, page, 2, 1))
  assert.deepEqual(events.map(event => [event.outcome, event.stage, event.parentId, event.requestId, event.monotonicMs]),
    [['started', 'request', page, 1, 100], ['completed', 'render', page, 1, 123],
      ['started', 'request', page, 2, 145], ['completed', 'render', page, 2, 170]])
  assert.ok(events.every(event => event.operation === WARM_CONVERSATION_LIST_TIMING_OPERATION))
  assert.doesNotMatch(JSON.stringify(events), /durationMs|accountEpoch|engineGeneration|displayName|preview/)
  assert.equal(diagnosticLine('engine', JSON.stringify({ schema: DIAGNOSTIC_SCHEMA, ...events[1] })), null)
})

test('only the latest nonempty reply in the current frame and generations supports presentation evidence', () => {
  const timing = new ConversationPresentationTiming(() => 12_500)
  const current = scope()
  const first = timing.begin(current)
  assert.equal(timing.observe(current, first, undefined, undefined), undefined, 'dispatch or a failed read gives no evidence')
  assert.equal(timing.issue(first, current, current, 0), undefined, 'an empty reply is not success')
  const previous = timing.begin(current)
  const latest = timing.begin(current)
  assert.equal(timing.issue(previous, current, current, 8), undefined, 'a superseded response is stale')
  assert.equal(timing.issue(latest, current, { ...current, accountEpoch: 8 }, 8), undefined)
  assert.equal(timing.issue(latest, current, { ...current, engineGeneration: 4 }, 8), undefined)
  assert.equal(timing.issue(latest, current, current, 8), latest)
  assert.equal(timing.observe(scope(), latest, undefined, undefined), undefined, 'another window cannot acknowledge')
  assert.equal(timing.observe({ ...current, accountEpoch: 8 }, latest, undefined, undefined), undefined)
  assert.equal(timing.observe({ ...current, engineGeneration: 4 }, latest, undefined, undefined), undefined)
  assert.deepEqual(timing.observe(current, latest, undefined, undefined), [{
    module: 'desktop', operation: 'export_conversations_presented', outcome: 'completed', stage: 'startup', durationMs: 12_500
  }])
  assert.deepEqual(timing.observe(current, latest, undefined, undefined), [])
  timing.clear()
  assert.equal(timing.observe(current, latest, 1, 50), undefined, 'closing the window retires its ticket')
  assert.equal(timing.issue(latest, current, current, 8), undefined, 'a read cannot restore a retired ticket')
})

test('the first and repeated tab results remain distinct through AppLog and logging opt-out retires their evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'weflow-presentation-test-'))
  try {
    const timing = new ConversationPresentationTiming(() => 2000)
    const log = new AppLog(join(directory, 'logs'), join(directory, 'settings.json'), { onDisabled: () => timing.clear() })
    await log.load()
    const current = scope()
    const ticket = timing.begin(current)
    assert.equal(timing.issue(ticket, current, current, 17), ticket)
    assert.equal(timing.observe(current, ticket, 1, 7.25), undefined, 'a paint cannot introduce a click')
    assert.equal(timing.beginWarm(current, ticket, 1), true)
    assert.equal(timing.observe(current, ticket, 1, -5), undefined)
    assert.equal(timing.observe(current, ticket, 1, 2001), undefined)
    assert.equal(timing.observe(current, ticket, 1, { secret: 'FICTIONAL_PRIVATE' }), undefined)
    for (const event of timing.observe(current, ticket, 1, 7.25) ?? []) log.record(event)
    assert.equal(timing.observe(current, ticket, 1, 10), undefined, 'replaying the same click cannot add timing')
    assert.equal(timing.beginWarm(current, ticket, 1), false)
    assert.equal(timing.beginWarm(current, ticket, 2), true)
    for (const event of timing.observe(current, ticket, 2, 8.5) ?? []) log.record(event)
    assert.equal(timing.beginWarm(current, ticket, 3), true)
    await log.setEnabled(false)
    assert.equal(timing.observe(current, ticket, 3, 9), undefined)
    await log.setEnabled(true)
    assert.equal(timing.observe(current, ticket, 4, 9), undefined, 're-enabling does not restore previous observations')
    const afterConsent = timing.begin(current)
    assert.equal(timing.issue(afterConsent, current, current, 17), afterConsent)
    assert.equal(timing.observe(current, afterConsent, 3, 9), undefined, 'an old pending click cannot use a fresh ticket')
    await log.flush()
    const input = await readFile(log.file, 'utf8')
    const events = input.trim().split('\n').map(line => JSON.parse(line)).filter(row => row.operation === 'export_conversations_presented')
    assert.deepEqual(events.map(row => [row.stage, row.durationMs]), [['startup', 2000], ['render', 7.25], ['render', 8.5]])
    assert.doesNotMatch(JSON.stringify(events), /FICTIONAL_PRIVATE|accountEpoch|engineGeneration|ticket|rows/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('refresh or Engine replacement cannot transfer a pending warm click to a new ticket', () => {
  const timing = new ConversationPresentationTiming(() => 20_000)
  const current = scope()
  const before = timing.begin(current)
  assert.equal(timing.issue(before, current, current, 2), before)
  assert.equal(timing.beginWarm(current, before, 1), true)
  const refreshed = timing.begin(current)
  assert.equal(timing.issue(refreshed, current, current, 2), refreshed)
  assert.equal(timing.observe(current, refreshed, 1, 5), undefined)
  assert.equal(timing.beginWarm(current, refreshed, 1), false, 'an earlier button action cannot be re-registered')
  assert.equal(timing.beginWarm(current, refreshed, 2), true)
  const replacement = { ...current, engineGeneration: current.engineGeneration + 1 }
  assert.equal(timing.observe(replacement, refreshed, 2, 5), undefined)
  const rebooted = timing.begin(replacement)
  assert.equal(timing.issue(rebooted, replacement, replacement, 2), rebooted)
  assert.equal(timing.observe(replacement, rebooted, 2, 5), undefined)
  assert.equal(timing.beginWarm(replacement, rebooted, 3), true)
  assert.deepEqual(timing.observe(replacement, rebooted, 3, 3)?.map(row => [row.stage, row.durationMs]), [['startup', 20_000], ['render', 3]])
})

test('rejected presentation observations have no generic started or completed IPC records', async () => {
  const callbacks = new Map<string, () => unknown>()
  const ipc = { handle: (channel: string, listener: () => unknown) => { callbacks.set(channel, listener) } }
  const recorded: string[] = []
  const observations = new Set<string>([IPC_CHANNELS.beginConversationPresentation, IPC_CHANNELS.reportConversationPresentation])
  reportIpcFailures(ipc as never, channel => recorded.push(`error:${channel}`), channel => recorded.push(`completed:${channel}`),
    channel => recorded.push(`started:${channel}`), observations)
  for (const channel of observations) {
    ipc.handle(channel, () => false)
    assert.equal(await callbacks.get(channel)!(), false)
  }
  assert.deepEqual(recorded, [])
  ipc.handle(IPC_CHANNELS.listConversationPage, () => true)
  assert.equal(await callbacks.get(IPC_CHANNELS.listConversationPage)!(), true)
  assert.deepEqual(recorded, [`started:${IPC_CHANNELS.listConversationPage}`, `completed:${IPC_CHANNELS.listConversationPage}`])
})

test('the production measurement observes the existing conversation IPC and trusted visible Main window', async () => {
  const entry = await readFile(new URL('./index.ts', import.meta.url), 'utf8')
  assert.match(entry, /ipcMain\.handle\(IPC_CHANNELS\.listConversationPage[\s\S]+?const page = await engine\.listConversationPage\(accountId, options\)[\s\S]+?conversationPresentation\.issue\(attempt, before, after, page\.items\.length\)/)
  assert.match(entry, /cursor === undefined \|\| cursor === '' \? conversationPresentationScope\(event\)/)
  assert.match(entry, /ipcMain\.handle\(IPC_CHANNELS\.reportConversationPresentation[\s\S]+?mainWindowRevealed[\s\S]+?conversationPresentation\.observe/)
  assert.match(entry, /new Set\(\[IPC_CHANNELS\.beginConversationPresentation, IPC_CHANNELS\.reportConversationPresentation\]\)/)
  assert.match(entry, /function conversationPresentationScope[\s\S]+?!appLog\.enabled[\s\S]+?accountChanging[\s\S]+?isTrustedMainRendererEvent\(event\)[\s\S]+?!backend\.connected[\s\S]+?engineGeneration: backend\.generation, accountEpoch/)
  assert.match(entry, /window\.on\('closed', \(\) => \{\s+accountEpoch\+\+\s+conversationPresentation\.clear\(\)/)
})
