import test from 'node:test'
import assert from 'node:assert/strict'
import { JOINT_PROTECTION_ERROR, ProtectionLatch, isProtectionFailure } from './joint-protection.ts'

test('a native reference latches once and remains an opaque string', () => {
  const reference = '9' + '0'.repeat(39)
  const stops: string[] = []
  const latch = new ProtectionLatch(code => stops.push(code))
  assert.ok(isProtectionFailure(reference))
  assert.equal(isProtectionFailure('LITE_RUNTIME_COMPONENT_REJECTED'), true)
  assert.equal(isProtectionFailure(reference.slice(1)), false)
  latch.trip(reference)
  latch.trip(JOINT_PROTECTION_ERROR)
  assert.deepEqual(stops, [reference])
  assert.throws(() => latch.require(), { message: reference })
})

test('ordinary I/O, input and network errors do not become native denials', () => {
  for (const code of ['CDN_SERVER_REJECTED', 'CDN_NETWORK_FAILED', 'SQLITE_BUSY']) {
    assert.equal(isProtectionFailure(code), false)
  }
})
