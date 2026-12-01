const REVOKED = 'MESSAGE_MUTATION_DISPATCH_REVOKED'
const MAX_READ_ATTEMPTS = 3

export type PendingMetadataReply<T> = { status: 'ok'; pending: T } | { status: 'revoked' }

/** A revoked observation is neither an empty store nor a failed mutation. */
export async function pendingMetadataReply<T>(read: () => Promise<T>): Promise<PendingMetadataReply<T>> {
  try { return { status: 'ok', pending: await read() } }
  catch (error) {
    // Keep all access checks inside read. Never return metadata read under an old epoch.
    if (error instanceof Error && error.message === REVOKED) return { status: 'revoked' }
    throw error
  }
}

/** Retry only these read-only IPC calls, with a fresh invocation and fresh Main authorization. */
export async function readPendingMetadata<T>(
  invoke: () => Promise<PendingMetadataReply<T>>,
  pause: (milliseconds: number) => Promise<void> = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
): Promise<T> {
  for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
    const reply = await invoke()
    if (reply?.status === 'ok' && Object.hasOwn(reply, 'pending') && reply.pending !== undefined) return reply.pending
    if (reply?.status !== 'revoked') throw new Error('PENDING_METADATA_RESPONSE_INVALID')
    if (attempt + 1 < MAX_READ_ATTEMPTS) await pause(50)
  }
  // Do not turn repeated revocation into null: that would release a durable pending fence.
  throw new Error(REVOKED)
}
