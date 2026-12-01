import assert from 'node:assert/strict'
import test from 'node:test'
import { removeAccountWithConfirmation } from './account-removal.ts'

test('declining unfinished removal never dispatches force or revalidates as success', async () => {
  const calls: boolean[] = []
  const result = await removeAccountWithConfirmation(async force => {
    calls.push(force); return { removed: false, selectedAccountId: 'fictional', confirmationRequired: true, pendingOperations: 3 }
  }, async count => { assert.equal(count, 3); return false }, async () => { throw Error('unexpected') })
  assert.equal(result.removed, false)
  assert.deepEqual(calls, [false])
})
test('confirmed removal revalidates before its single force dispatch', async () => {
  const events: string[] = []
  const result = await removeAccountWithConfirmation(async force => {
    events.push(`remove:${force}`)
    return force ? { removed: true, selectedAccountId: '', recoveryRetained: true }
      : { removed: false, selectedAccountId: '', confirmationRequired: true }
  }, async () => { events.push('confirm'); return true }, async () => { events.push('revalidate') })
  assert.equal(result.recoveryRetained, true)
  assert.deepEqual(events, ['remove:false', 'confirm', 'revalidate', 'remove:true'])
})
test('a changed caller cannot reuse the earlier confirmation', async () => {
  let calls = 0
  await assert.rejects(removeAccountWithConfirmation(async () => {
    calls++; return { removed: false, selectedAccountId: '', confirmationRequired: true }
  }, async () => true, async () => { throw Error('caller changed') }), /caller changed/)
  assert.equal(calls, 1)
})
test('ordinary removal needs no extra dialog and force errors are not retried', async () => {
  assert.equal((await removeAccountWithConfirmation(async () => ({ removed: true, selectedAccountId: '' }),
    async () => { throw Error('unexpected dialog') }, async () => {})).removed, true)
  let calls = 0
  await assert.rejects(removeAccountWithConfirmation(async force => {
    calls++; if (force) throw Error('interrupted cleanup')
    return { removed: false, selectedAccountId: '', confirmationRequired: true }
  }, async () => true, async () => {}), /interrupted cleanup/)
  assert.equal(calls, 2)
})

test('an incomplete response is never reported as a successful removal', async () => {
  await assert.rejects(removeAccountWithConfirmation(async () => ({ removed: false, selectedAccountId: '' }),
    async () => true, async () => {}), /ACCOUNT_REMOVE_RECOVERY_REQUIRED/)
})
