const HEADER_BYTES = 4

export const DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024

export class FrameProtocolError extends Error {
  readonly code: 'FRAME_TOO_LARGE' | 'TRUNCATED_FRAME'

  constructor(code: 'FRAME_TOO_LARGE' | 'TRUNCATED_FRAME') {
    super(code)
    this.name = 'FrameProtocolError'
    this.code = code
  }
}

export function encodeLengthDelimitedFrame(payload: Uint8Array): Buffer {
  if (payload.byteLength > 0xffff_ffff) {
    throw new FrameProtocolError('FRAME_TOO_LARGE')
  }
  const frame = Buffer.allocUnsafe(HEADER_BYTES + payload.byteLength)
  frame.writeUInt32BE(payload.byteLength, 0)
  frame.set(payload, HEADER_BYTES)
  return frame
}

/** Incrementally decodes an unsigned big-endian u32 length prefix followed by payload bytes. */
export class LengthDelimitedFrameDecoder {
  private buffer = Buffer.alloc(0)
  private readonly maxFrameBytes: number

  constructor(maxFrameBytes = DEFAULT_MAX_FRAME_BYTES) {
    if (!Number.isSafeInteger(maxFrameBytes) || maxFrameBytes < 0 || maxFrameBytes > 0xffff_ffff) {
      throw new RangeError('maxFrameBytes must be an unsigned u32')
    }
    this.maxFrameBytes = maxFrameBytes
  }

  push(chunk: Uint8Array): Uint8Array[] {
    if (chunk.byteLength === 0) return []
    this.buffer = Buffer.concat([this.buffer, chunk])
    const frames: Uint8Array[] = []

    while (this.buffer.byteLength >= HEADER_BYTES) {
      const payloadLength = this.buffer.readUInt32BE(0)
      if (payloadLength > this.maxFrameBytes) {
        this.buffer = Buffer.alloc(0)
        throw new FrameProtocolError('FRAME_TOO_LARGE')
      }
      const frameLength = HEADER_BYTES + payloadLength
      if (this.buffer.byteLength < frameLength) break
      frames.push(this.buffer.subarray(HEADER_BYTES, frameLength))
      this.buffer = this.buffer.subarray(frameLength)
    }

    return frames
  }

  finish(): void {
    if (this.buffer.byteLength === 0) return
    this.buffer = Buffer.alloc(0)
    throw new FrameProtocolError('TRUNCATED_FRAME')
  }
}
