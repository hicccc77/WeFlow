import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  encodeLengthDelimitedFrame,
  FrameProtocolError,
  LengthDelimitedFrameDecoder
} from './length-delimited-framing.ts'

describe('length-delimited framing', () => {
  it('round-trips multiple frames split across arbitrary chunks', () => {
    const wire = Buffer.concat([
      encodeLengthDelimitedFrame(Uint8Array.from([1, 2, 3])),
      encodeLengthDelimitedFrame(Uint8Array.from([4, 5]))
    ])
    const decoder = new LengthDelimitedFrameDecoder()

    assert.deepEqual(decoder.push(wire.subarray(0, 2)), [])
    assert.deepEqual(decoder.push(wire.subarray(2, 8)).map((frame) => Buffer.from(frame)), [Buffer.from([1, 2, 3])])
    assert.deepEqual(decoder.push(wire.subarray(8)).map((frame) => Buffer.from(frame)), [Buffer.from([4, 5])])
    assert.doesNotThrow(() => decoder.finish())
  })

  it('rejects a declared payload larger than the configured limit', () => {
    const decoder = new LengthDelimitedFrameDecoder(4)
    const header = Buffer.alloc(4)
    header.writeUInt32BE(5)

    assert.throws(() => decoder.push(header), (error) => {
      return error instanceof FrameProtocolError && error.code === 'FRAME_TOO_LARGE'
    })
  })

  it('reports an incomplete frame at EOF', () => {
    const decoder = new LengthDelimitedFrameDecoder()
    decoder.push(encodeLengthDelimitedFrame(Uint8Array.from([9, 8])).subarray(0, 5))

    assert.throws(() => decoder.finish(), (error) => {
      return error instanceof FrameProtocolError && error.code === 'TRUNCATED_FRAME'
    })
  })
})
