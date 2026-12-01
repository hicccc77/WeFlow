import assert from 'node:assert/strict'
import test from 'node:test'
import { clearAllExportEtas, formatExportEta, updateExportEta } from './features/export/export-eta.ts'

test('export ETA suppresses noisy warmup before sampling window settles', () => {
  clearAllExportEtas()
  const t0 = 1_000_000
  assert.deepEqual(updateExportEta('t1', 'running', 0, false, t0, t0 + 500), { kind: 'estimating' })
  assert.deepEqual(updateExportEta('t1', 'running', 0.01, true, t0, t0 + 1_500), { kind: 'estimating' })
  assert.deepEqual(updateExportEta('t1', 'running', 0.05, true, t0, t0 + 3_500), { kind: 'estimating' }, 'under 4s active stays estimating')
  // Once sample span reaches 2.5s and active elapsed >= 4s with progress delta >= 2%, ETA unlocks.
  const ready = updateExportEta('t1', 'running', 0.06, true, t0, t0 + 5_500)
  assert.equal(ready.kind, 'remaining')
})

test('export ETA ignores initial zero-progress file indexing without startup spike', () => {
  clearAllExportEtas()
  const t0 = 3_000_000
  // 6 seconds at p=0 during local file indexing
  for (let s = 1; s <= 6; s++) {
    assert.deepEqual(updateExportEta('t-idx', 'running', 0, true, t0, t0 + s * 1000), { kind: 'estimating' })
  }
  // Streaming begins at t0+7s at ~0.0085/s (~118s full pace)
  let firstRemaining: number | null = null
  for (let s = 7; s <= 15; s++) {
    const p = 0.006 + (s - 7) * 0.0085
    const res = updateExportEta('t-idx', 'running', p, true, t0, t0 + s * 1000)
    if (res.kind === 'remaining') {
      firstRemaining = res.seconds
      break
    }
  }
  assert.ok(firstRemaining !== null, 'ETA must unlock cleanly after active warmup')
  assert.ok(firstRemaining >= 75 && firstRemaining <= 150, `unexpected startup ETA ${firstRemaining}s`)
})

test('export ETA damps startup bursts and temporary stalls without wild swings', () => {
  clearAllExportEtas()
  const t0 = 2_000_000
  // Fast initial burst (4% in 4.5s), then settles into ~0.008/s (~110s pace).
  updateExportEta('t2', 'running', 0.005, true, t0, t0 + 500)
  updateExportEta('t2', 'running', 0.02, true, t0, t0 + 2_000)
  const first = updateExportEta('t2', 'running', 0.04, true, t0, t0 + 4_500)
  assert.equal(first.kind, 'remaining')

  let prev = first.seconds
  // Next 15s steady progress
  for (let s = 5; s <= 20; s++) {
    const p = 0.04 + (s - 4.5) * 0.008
    const res = updateExportEta('t2', 'running', p, true, t0, t0 + s * 1000)
    assert.equal(res.kind, 'remaining')
    const delta = Math.abs(res.seconds - prev)
    assert.ok(delta <= 30, `step ${s}s jumped too sharply (${prev.toFixed(1)} -> ${res.seconds.toFixed(1)})`)
    prev = res.seconds
  }

  // 5-second temporary stall (a large video/file): upward ETA jump must remain strongly damped.
  const preStall = prev
  for (let s = 21; s <= 25; s++) {
    const res = updateExportEta('t2', 'running', 0.164, true, t0, t0 + s * 1000)
    assert.equal(res.kind, 'remaining')
    assert.ok(res.seconds - preStall < 18, `stall at ${s}s spiked ETA (${preStall.toFixed(1)} -> ${res.seconds.toFixed(1)})`)
  }

  // Reaches finishing state near completion and cleans up on done.
  assert.deepEqual(updateExportEta('t2', 'running', 0.996, true, t0, t0 + 100_000), { kind: 'finishing' })
  assert.deepEqual(updateExportEta('t2', 'done', 1, true, t0, t0 + 101_000), { kind: 'hidden' })
})

test('formatExportEta quantizes all durations into clean Chinese labels', () => {
  assert.equal(formatExportEta(3.2), '即将完成')
  assert.equal(formatExportEta(12.4), '约 12 秒')
  assert.equal(formatExportEta(43), '约 45 秒')
  assert.equal(formatExportEta(58), '约 1 分钟')
  assert.equal(formatExportEta(97), '约 1 分 40 秒')
  assert.equal(formatExportEta(122), '约 2 分钟')
  assert.equal(formatExportEta(725), '约 12 分钟')
  assert.equal(formatExportEta(3600), '约 1 小时')
  assert.equal(formatExportEta(4980), '约 1 小时 23 分钟')
})
