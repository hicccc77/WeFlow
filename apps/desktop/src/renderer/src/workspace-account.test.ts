import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { accountSettingsAccount, createWorkspaceAccountSelection, workspaceAccountId } from './workspace-account.ts'
import type { WeFlowLiteAccount } from '../../shared/bridge'

const accounts = [
  { id: 'old-a', selected: false, state: 'ready' as const, handleState: 'inactive' as const },
  { id: 'connected-b', selected: true, state: 'ready' as const, handleState: 'open' as const }
]
test('entering the workspace keeps the newly connected B instead of the first ready A', () => {
  assert.equal(workspaceAccountId(accounts, ''), 'connected-b')
  assert.equal(workspaceAccountId(accounts, 'gone'), 'connected-b')
})
test('fresh Engine selection replaces a stale page ID and never guesses another ready account', () => {
  assert.equal(workspaceAccountId(accounts, 'old-a'), 'connected-b')
  assert.equal(workspaceAccountId([], 'old-a'), '')
  assert.equal(workspaceAccountId(accounts.map(a => ({ ...a, selected: false })), ''), '')
  assert.equal(workspaceAccountId(accounts.map(a => ({ ...a, selected: true })), ''), '')
  assert.equal(workspaceAccountId(accounts.map(a => ({ ...a, handleState: 'waiting_for_key' as const })), ''), '')
  assert.equal(workspaceAccountId([...accounts, accounts[1]], ''), '')
})

function fixture(id: string, overrides: Partial<WeFlowLiteAccount> = {}): WeFlowLiteAccount {
  return {
    id, selected: true, state: 'ready', handleState: 'open', displayName: id, subjectId: id,
    sourceProfile: 'fixture', schemaProfile: 'fixture', handleGeneration: '1', activeHandleGeneration: '1',
    lastErrorCode: '', handleErrorCode: '', capabilities: [], detected: true, usable: true, enabled: true,
    verified: true, ready: true, ...overrides
  }
}

test('settings can repair the failed selection while data queries stay blocked', () => {
  const failed = fixture('failed', { handleState: 'error', ready: false, verified: false, handleErrorCode: 'ACCOUNT_NATIVE_OPEN_FAILED' })
  const other = fixture('other', { selected: false })
  assert.equal(accountSettingsAccount([other, failed], ''), failed)
  assert.equal(workspaceAccountId([other, failed], ''), '')
  assert.equal(accountSettingsAccount([failed], 'stale'), failed)
  assert.equal(accountSettingsAccount([], ''), undefined)
  assert.equal(accountSettingsAccount([other], ''), undefined)
  assert.equal(accountSettingsAccount([failed, { ...other, selected: true }], ''), undefined)
})

test('selection waits for the confirmed account and prevents overlapping clicks', async () => {
  let complete!: (value: WeFlowLiteAccount) => void
  let selects = 0
  const selection = createWorkspaceAccountSelection({
    select: async () => { selects++; return new Promise<WeFlowLiteAccount>(resolve => { complete = resolve }) },
    list: async () => { throw new Error('READBACK_NOT_NEEDED') }
  })
  const first = selection.select('b')
  assert.equal(selection.pending, true)
  assert.deepEqual(await selection.select('c'), { kind: 'busy' })
  complete(fixture('b'))
  assert.deepEqual(await first, { kind: 'selected', account: fixture('b') })
  assert.equal(selection.pending, false)
  assert.equal(selects, 1)
})

test('lost selection response reads back a completed switch without replaying the write', async () => {
  const calls: string[] = []
  const selected = fixture('b')
  const selection = createWorkspaceAccountSelection({
    select: async id => { calls.push(`select:${id}`); throw new Error('private transport detail') },
    list: async () => { calls.push('list'); return [fixture('a', { selected: false, handleState: 'inactive' }), selected] }
  })
  const result = await selection.select('b')
  assert.equal(result.kind, 'reconciled')
  if (result.kind === 'reconciled') { assert.equal(result.account.id, 'b'); assert.equal(result.cause, 'ACCOUNT_SELECTION_FAILED') }
  assert.deepEqual(calls, ['select:b', 'list'])
  assert.doesNotMatch(JSON.stringify(result), /private transport detail/)
})

test('failed switch adopts only the previous account confirmed by a fresh read', async () => {
  const calls: string[] = []
  const selection = createWorkspaceAccountSelection({
    select: async id => { calls.push(id); throw new Error('ACCOUNT_KEY_MISSING') },
    list: async () => [fixture('a'), fixture('b', { selected: false, handleState: 'waiting_for_key' })]
  })
  const result = await selection.select('b')
  assert.equal(result.kind, 'reconciled')
  if (result.kind === 'reconciled') assert.equal(result.account.id, 'a')
  assert.deepEqual(calls, ['b'], 'neither a retry of b nor a rollback select of a is sent')
})

test('invalid success snapshots require a readback and ambiguous or closed lists stay unconfirmed', async () => {
  for (const returned of [fixture('wrong'), fixture('b', { selected: false }), fixture('b', { handleState: 'inactive' }), fixture('b', { state: 'locked' })]) {
    let reads = 0
    const selection = createWorkspaceAccountSelection({ select: async () => returned, list: async () => { reads++; return [] } })
    assert.equal((await selection.select('b')).kind, 'unconfirmed')
    assert.equal(reads, 1)
  }
  for (const list of [[], [fixture('a'), fixture('b')], [fixture('a', { selected: false })], [fixture('a', { handleState: 'waiting_for_key' })]]) {
    const selection = createWorkspaceAccountSelection({ select: async () => { throw new Error('timeout') }, list: async () => list })
    assert.equal((await selection.select('b')).kind, 'unconfirmed')
  }
})

test('explicit refresh reads state without sending a selection', async () => {
  let writes = 0
  const selection = createWorkspaceAccountSelection({ select: async () => { writes++; return fixture('b') }, list: async () => [fixture('b')] })
  assert.deepEqual(await selection.refresh(), { kind: 'reconciled', account: fixture('b'), accounts: [fixture('b')], cause: null })
  assert.equal(writes, 0)
})

test('a failed readback keeps uncertainty until a later explicit read succeeds', async () => {
  let writes = 0
  let reads = 0
  const selection = createWorkspaceAccountSelection({
    select: async () => { writes++; throw new Error('selection timed out') },
    list: async () => { if (++reads === 1) throw new Error('read timed out'); return [fixture('b')] }
  })
  assert.deepEqual(await selection.select('b'), { kind: 'unconfirmed', cause: 'ACCOUNT_SELECTION_FAILED' })
  assert.equal(reads, 1)
  assert.equal(selection.pending, false)
  assert.equal((await selection.refresh()).kind, 'reconciled')
  assert.equal(writes, 1)
  assert.equal(reads, 2)
})

test('pending remains set during readback and discarded completions never become a selected outcome', async () => {
  let complete!: (value: WeFlowLiteAccount[]) => void
  const selection = createWorkspaceAccountSelection({ select: async () => { throw new Error('timeout') }, list: () => new Promise(resolve => { complete = resolve }) })
  const first = selection.select('b')
  await Promise.resolve()
  assert.equal(selection.pending, true)
  assert.deepEqual(await selection.refresh(), { kind: 'busy' })
  selection.discard()
  complete([fixture('b')])
  assert.deepEqual(await first, { kind: 'discarded' })
})

test('workspace commits selection only after confirmation, not on the next animation frame', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const source = read('./app/use-account-selection.ts')
  const selectStart = source.indexOf('const selectAccount =')
  const switching = source.slice(selectStart, source.indexOf('\n  return {', selectStart))
  assert.ok(switching.indexOf('await pending') < switching.indexOf('setActiveAccountId(confirmed.id)'))
  assert.match(switching, /accountSwitchInProgress\.current = true/)
  assert.match(switching, /cancelQueries\(\{ queryKey: \['accounts'\], exact: true \}\)/)
  // Every switch entry point (sidebar menu, notices) goes through this one hook.
  const shell = ['./app/AccountMenu.tsx', './app/AccountNotices.tsx', './app/workspace-context.tsx'].map(read).join('\n')
  assert.doesNotMatch(source + shell, /requestAnimationFrame|select\?\.\(account\.id\)\.catch/)
  assert.doesNotMatch(shell, /accounts\.select\(/)
  assert.match(shell, /selectAccount\(account\)/)
  assert.match(source, /accountSelectionUnconfirmed/)
})
test('completion evicts the old account cache before mounting the workspace', () => {
  const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')
  assert.match(app, /removeQueries\(\{ queryKey: \['accounts'\], exact: true \}\)\s+setOnboardingComplete\(true\)/)
})
