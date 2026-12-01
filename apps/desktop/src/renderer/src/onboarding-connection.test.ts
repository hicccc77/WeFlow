import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WeFlowLiteAccount, DatabaseKeyAcquisition } from '../../shared/bridge'
import { connectOnboardingAccount, type OnboardingAccountsBridge, type OnboardingConnectionRequest } from './onboarding-connection.ts'

const TEST_KEY = 'a'.repeat(64)

it('a pending removal never acquires, imports or selects even after explicit connection', async () => {
  for (const mode of ['auto', 'manual'] as const) {
    const { bridge, calls } = fixture({ discover: async () => [{ ...account('pending'), removalPending: true }] })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'fictional-source', mode, databaseKeyHex: TEST_KEY }, bridge), /ACCOUNT_REMOVAL_IN_PROGRESS/)
    assert.deepEqual(calls, [])
  }
})

function account(id: string, open = false): WeFlowLiteAccount {
  return {
    id, sourceProfile: 'wechat', subjectId: `wxid_${id}`, displayName: id, schemaProfile: 'v1',
    state: open ? 'ready' : 'discovered', handleGeneration: '1', lastErrorCode: '', selected: open,
    handleState: open ? 'open' : 'waiting_for_key', activeHandleGeneration: open ? '1' : '',
    handleErrorCode: '', capabilities: [], detected: true, usable: open, enabled: open, verified: false, ready: open
  }
}

function fixture(overrides: Partial<OnboardingAccountsBridge> = {}) {
  const calls: string[] = []
  const bridge: OnboardingAccountsBridge = {
    discover: async path => { calls.push(`discover:${path}`); return [account('new')] },
    list: async () => { calls.push('list'); return [] },
    importDatabaseKey: async (id, key) => { calls.push(`import:${id}`); assert.equal(key, TEST_KEY); return account(id) },
    acquireDatabaseKey: async (id, pid, mode, timeout) => {
      calls.push(`acquire:${id}`)
      assert.deepEqual([pid, mode, timeout], [0, 'auto', 120])
      return { account: account(id), evidence: { provider: 'fixture', locatorKind: 'fixture', targetFingerprintHex: '', databaseProbeSucceeded: true } }
    },
    select: async id => { calls.push(`select:${id}`); return account(id, true) },
    ...overrides
  }
  return { bridge, calls }
}

describe('explicit onboarding account connection', () => {
  it('discovers and registers a chosen directory before auto acquisition with an empty registry', async () => {
    const f = fixture()
    const result = await connectOnboardingAccount({ sourceLocationId: '  C:/fixture/new  ', mode: 'auto' }, f.bridge)
    assert.equal(result.id, 'new')
    assert.equal(result.handleState, 'open')
    assert.deepEqual(f.calls, ['discover:C:/fixture/new', 'acquire:new', 'select:new'])
  })

  it('imports the manual key before opening the exact discovered account', async () => {
    const f = fixture()
    await connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'manual', databaseKeyHex: ` ${TEST_KEY} ` }, f.bridge)
    assert.deepEqual(f.calls, ['discover:C:/fixture/new', 'import:new', 'select:new'])
  })

  it('rejects ambiguous parent-directory discovery rather than choosing its selected or first account', async () => {
    const f = fixture({ discover: async () => [account('old', true), account('new')] })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_SELECTION_REQUIRED/)
    assert.deepEqual(f.calls, [])
  })

  it('accepts an explicit candidate from a multi-account discovery', async () => {
    const f = fixture({ discover: async () => [account('old', true), account('new')] })
    assert.equal((await connectOnboardingAccount({ sourceLocationId: 'C:/fixture', accountId: 'new', mode: 'auto' }, f.bridge)).id, 'new')
    assert.deepEqual(f.calls, ['acquire:new', 'select:new'])
  })

  it('never uses a stale selected account ID after changing the directory', async () => {
    const f = fixture()
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', accountId: 'old', mode: 'auto' }, f.bridge), /ONBOARDING_SOURCE_ACCOUNT_MISMATCH/)
    assert.deepEqual(f.calls, ['discover:C:/fixture/new'])
  })

  it('path changes without a carried ID acquire only the newly discovered account', async () => {
    const f = fixture({ list: async () => [account('old', true)] })
    await connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge)
    assert.deepEqual(f.calls, ['discover:C:/fixture/new', 'acquire:new', 'select:new'])
  })

  it('requires an explicit registered account when no path is supplied', async () => {
    const f = fixture({ list: async () => [account('old', true)] })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: ' ', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_SELECTION_REQUIRED/)
    assert.deepEqual(f.calls, [])
  })

  it('reselects an explicitly chosen open account without reacquiring a key', async () => {
    const f = fixture({ list: async () => [account('other', true), account('chosen', true)] })
    assert.equal((await connectOnboardingAccount({ sourceLocationId: '', accountId: 'chosen', mode: 'auto' }, f.bridge)).id, 'chosen')
    assert.deepEqual(f.calls, ['select:chosen'])
  })

  it('opens a closed account with an existing usable key binding without a new acquisition', async () => {
    const phases: string[] = []
    const f = fixture({ discover: async () => [{ ...account('saved'), usable: true, state: 'ready', handleState: 'inactive' }] })
    const result = await connectOnboardingAccount({ sourceLocationId: 'C:/fixture/saved', mode: 'auto', onPhase: phase => phases.push(phase) }, f.bridge)
    assert.equal(result.id, 'saved')
    assert.deepEqual(f.calls, ['select:saved'])
    assert.deepEqual(phases, ['discovering', 'opening'])
  })

  it('reports a saved-key open failure without silently starting another acquisition', async () => {
    const f = fixture({
      discover: async () => [{ ...account('saved'), usable: true }],
      select: async () => { throw new Error('ACCOUNT_NATIVE_OPEN_KEY_REJECTED') }
    })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/saved', mode: 'auto' }, f.bridge), /ACCOUNT_NATIVE_OPEN_KEY_REJECTED/)
    assert.deepEqual(f.calls, [])
  })

  it('acquires again only when the caller explicitly requests replacing the saved key', async () => {
    const f = fixture({ discover: async () => [{ ...account('saved'), usable: true }] })
    await connectOnboardingAccount({ sourceLocationId: 'C:/fixture/saved', mode: 'auto', forceAcquire: true }, f.bridge)
    assert.deepEqual(f.calls, ['acquire:saved', 'select:saved'])
  })

  it('freezes the explicit acquisition decision before discovery yields', async () => {
    const request: OnboardingConnectionRequest = { sourceLocationId: 'C:/fixture/saved', mode: 'auto', forceAcquire: false }
    const f = fixture({ discover: async () => { request.forceAcquire = true; return [{ ...account('saved'), usable: true }] } })
    await connectOnboardingAccount(request, f.bridge)
    assert.deepEqual(f.calls, ['select:saved'])
  })

  it('does not fall back to a different registered account when an explicit ID is absent', async () => {
    const f = fixture({ list: async () => [account('old', true)] })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: '', accountId: 'missing', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_NOT_FOUND/)
    assert.deepEqual(f.calls, [])
  })

  it('reports empty discovery instead of reusing an open registry account', async () => {
    const f = fixture({ discover: async () => [], list: async () => [account('old', true)] })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/empty', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_NOT_FOUND/)
    assert.deepEqual(f.calls, [])
  })

  it('does not fall back to registry selection when current-source discovery fails', async () => {
    const failure = new Error('FIXTURE_SOURCE_UNREADABLE')
    const f = fixture({ discover: async () => { throw failure }, list: async () => [account('old', true)] })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge), error => error === failure)
    assert.deepEqual(f.calls, [])
  })

  it('validates a manual key before any bridge operation', async () => {
    const f = fixture()
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'manual', databaseKeyHex: 'short' }, f.bridge), /DATABASE_KEY_HEX_INVALID/)
    assert.deepEqual(f.calls, [])
  })

  it('propagates acquisition and import failures without selecting or returning an old account', async () => {
    for (const mode of ['auto', 'manual'] as const) {
      const failure = new Error('FIXTURE_KEY_OPERATION_FAILED')
      const f = fixture({ acquireDatabaseKey: async () => { throw failure }, importDatabaseKey: async () => { throw failure } })
      await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode, databaseKeyHex: TEST_KEY }, f.bridge), error => error === failure)
      assert.deepEqual(f.calls, ['discover:C:/fixture/new'])
    }
  })

  it('rejects key-operation responses bound to another account', async () => {
    for (const mode of ['auto', 'manual'] as const) {
      const f = fixture({
        acquireDatabaseKey: async () => ({ account: account('old'), evidence: { databaseProbeSucceeded: true } } as DatabaseKeyAcquisition),
        importDatabaseKey: async () => account('old')
      })
      await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode, databaseKeyHex: TEST_KEY }, f.bridge), /ONBOARDING_ACCOUNT_RESPONSE_MISMATCH/)
      assert.deepEqual(f.calls, ['discover:C:/fixture/new'])
    }
  })

  it('requires actual database-key verification before selection', async () => {
    const f = fixture({ acquireDatabaseKey: async id => ({ account: account(id), evidence: { databaseProbeSucceeded: false } } as DatabaseKeyAcquisition) })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge), /ONBOARDING_DATABASE_KEY_NOT_VERIFIED/)
    assert.deepEqual(f.calls, ['discover:C:/fixture/new'])
  })

  it('only returns the requested account with an open handle', async () => {
    for (const result of [account('old', true), account('new')]) {
      const f = fixture({ select: async () => result })
      await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_RESPONSE_MISMATCH|ONBOARDING_ACCOUNT_NOT_OPEN/)
    }
  })

  it('propagates an open failure instead of returning the acquired account', async () => {
    const failure = new Error('FIXTURE_ACCOUNT_OPEN_FAILED')
    const f = fixture({ select: async () => { throw failure } })
    await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge), error => error === failure)
    assert.deepEqual(f.calls, ['discover:C:/fixture/new', 'acquire:new'])
  })

  it('requires the same selected-ready-open state as the workspace', async () => {
    for (const result of [
      { ...account('new', true), selected: false },
      { ...account('new', true), state: 'degraded' as const },
      { ...account('new', true), state: 'disabled' as const },
      { ...account('new', true), selected: false, ready: true, verified: true }
    ]) {
      const f = fixture({ select: async () => result })
      await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_SELECTION_UNCONFIRMED/)
      assert.deepEqual(f.calls, ['discover:C:/fixture/new', 'acquire:new'])
    }
  })

  it('freezes the submitted path, ID, mode and key before discovery awaits', async () => {
    const request: OnboardingConnectionRequest = { sourceLocationId: 'C:/fixture/new', accountId: 'new', mode: 'manual', databaseKeyHex: TEST_KEY }
    const f = fixture({ discover: async path => {
      assert.equal(path, 'C:/fixture/new')
      request.sourceLocationId = 'C:/fixture/other'; request.accountId = 'old'; request.mode = 'auto'; request.databaseKeyHex = 'b'.repeat(64)
      return [account('new')]
    } })
    await connectOnboardingAccount(request, f.bridge)
    assert.deepEqual(f.calls, ['import:new', 'select:new'])
  })

  it('rejects malformed or duplicate discovery identities', async () => {
    for (const result of [[account('')], [account('new'), account('new')]]) {
      const f = fixture({ discover: async () => result })
      await assert.rejects(connectOnboardingAccount({ sourceLocationId: 'C:/fixture/new', mode: 'auto' }, f.bridge), /ONBOARDING_ACCOUNT_RESPONSE_INVALID/)
      assert.deepEqual(f.calls, [])
    }
  })
})
