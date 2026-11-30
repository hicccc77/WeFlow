import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readBatchedChatExportStats } from './chat-export-stats-batch.ts'
import { chatExportStatsRequest } from './chat-export-v2-wire.ts'

const request = () => chatExportStatsRequest('fictional-account', Array.from({ length: 100 }, (_, i) => `fictional-${i}`), { refresh: true })
const reply = (ids: string[]) => ({ items: ids.map(conversationId => ({ conversationId, total: 0n, counts: [], firstMessageUnixMs: 0n, lastMessageUnixMs: 0n })), failedConversationIds: [] as string[] })

test('a complete 100-id batch uses one scan request and two scope checks, preserving identities and failures', async () => {
  const source = request(), seen: string[] = []
  let running = 0, calls = 0, scopes = 0
  const result = await readBatchedChatExportStats(source, { scope: async () => { scopes++; return 'generation-1' }, read: async batch => {
    calls++; assert.equal(running++, 0); assert.equal(batch.conversationIds.length, 100); assert.equal(batch.refresh, true)
    source.conversationIds[17] = 'late-mutation'
    await Promise.resolve(); seen.push(...batch.conversationIds); running--
    const result = reply(batch.conversationIds.filter(id => id !== 'fictional-7'))
    if (batch.conversationIds.includes('fictional-7')) result.failedConversationIds.push('fictional-7')
    return result
  } })
  assert.deepEqual(seen, request().conversationIds)
  assert.deepEqual(result.items.map(item => item.conversationId), seen.filter(id => id !== 'fictional-7'))
  assert.deepEqual(result.failed, ['fictional-7'])
  assert.equal(calls, 1)
  assert.equal(scopes, 2)
})

test('a changed account or denied batch stops further native reads and returns no partial success', async () => {
  for (const failure of ['scope', 'native', 'shape']) {
    let calls = 0, generation = 'old'
    await assert.rejects(readBatchedChatExportStats(request(), { scope: async () => generation, read: async batch => {
      calls++
      if (calls === 1) {
        if (failure === 'native') throw Error('APP_LOCK_LOCKED')
        if (failure === 'shape') return reply(['foreign-identity'])
        generation = 'new'
      }
      return reply(batch.conversationIds)
    } }), failure === 'scope' ? /SCOPE_CHANGED/ : failure === 'native' ? /APP_LOCK_LOCKED/ : /RESPONSE_INVALID/)
    assert.equal(calls, 1)
  }
})

test('one overall budget prevents dispatch of another count batch after expiry', async () => {
  let now = 0, calls = 0
  await assert.rejects(readBatchedChatExportStats(request(), { now: () => now, scope: async () => 'same', read: async batch => {
    calls++; now = 60_001; return reply(batch.conversationIds)
  } }), /CHAT_EXPORT_STATS_TIMEOUT/)
  assert.equal(calls, 1)
})
