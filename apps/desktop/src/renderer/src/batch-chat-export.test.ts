import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBatchChatExport } from './batch-chat-export.ts'

const items = ['a', 'b', 'c'].map((id) => ({ id, name: id, destinationPath: `E:\\out\\${id}.xlsx` }))
const receipt = (id: string) => ({ destinationPath: id, format: 'xlsx', itemCount: 5 })

test('serial exports continue after an ordinary item failure and publish receipts', async () => {
  let active = 0; let maxActive = 0
  const calls: string[] = []
  const rows = await runBatchChatExport(items, { stop: false }, async (item) => {
    active++; maxActive = Math.max(maxActive, active); calls.push(item.id)
    await Promise.resolve(); active--
    if (item.id === 'b') throw new Error('ACCOUNT_NOT_READY')
    return receipt(item.id)
  }, () => {})
  assert.equal(maxActive, 1)
  assert.deepEqual(calls, ['a', 'b', 'c'])
  assert.deepEqual(rows.map((row) => row.state), ['completed', 'failed', 'completed'])
  assert.equal(rows[2].receipt?.itemCount, 5)
})

test('stop during awaited item preserves its completion and skips remaining queue', async () => {
  const control = { stop: false }
  const calls: string[] = []
  const rows = await runBatchChatExport(items, control, async (item) => {
    calls.push(item.id); control.stop = true
    return receipt(item.id)
  }, () => {})
  assert.deepEqual(calls, ['a'])
  assert.deepEqual(rows.map((row) => row.state), ['completed', 'stopped', 'stopped'])
})

test('timeout stops dispatch because the first backend export may still run', async () => {
  const calls: string[] = []
  const rows = await runBatchChatExport(items, { stop: false }, async (item) => {
    calls.push(item.id); throw new Error('ENGINE_REQUEST_TIMEOUT')
  }, () => {})
  assert.deepEqual(calls, ['a'])
  assert.deepEqual(rows.map((row) => row.state), ['failed', 'stopped', 'stopped'])
})

test('pre-stopped queue never executes; notifications are row copies', async () => {
  const snapshots: string[][] = []
  const rows = await runBatchChatExport(items, { stop: true }, async () => { throw new Error('unexpected execution') }, (rows) => {
    snapshots.push(rows.map((row) => row.state))
  })
  assert.deepEqual(snapshots[0], ['pending', 'pending', 'pending'])
  assert.ok(rows.every((row) => row.state === 'stopped'))
})

test('lost engine connection leaves the current result unconfirmed and stops subsequent exports', async () => {
  const calls: string[] = []
  const rows = await runBatchChatExport(items, { stop: false }, async item => {
    calls.push(item.id); throw new Error('ENGINE_DISCONNECTED')
  }, () => {})
  assert.deepEqual(calls, ['a'])
  assert.deepEqual(rows.map(row => row.state), ['failed', 'stopped', 'stopped'])
})
