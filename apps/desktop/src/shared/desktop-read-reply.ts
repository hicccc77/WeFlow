/** Optional avatar failures and explicit cancellation are IPC results, so Electron
 * does not print an unhandled-handler stack. Preload preserves caller rejection. */
export type AvatarReadReply = { status: 'ok'; data: string } | { status: 'unavailable'; errorCode: string }
export async function avatarReadReply(read: () => Promise<string>): Promise<AvatarReadReply> {
  try { return { status: 'ok', data: await read() } }
  catch (error) {
    if (error instanceof Error && /^AVATAR_(?:CONTENT_INVALID|NETWORK_FAILED|TIMEOUT|QUEUE_FULL|REDIRECT_INVALID|HTTP_STATUS_[1-5]\d{2})$/.test(error.message)) {
      return { status: 'unavailable', errorCode: error.message }
    }
    throw error
  }
}
export function readAvatarReply(reply: AvatarReadReply): string {
  if (reply.status === 'unavailable') throw new Error(reply.errorCode)
  return reply.data
}

export type MessagePageReadReply<T> = { status: 'ok'; page: T } | { status: 'cancelled' }
export async function messagePageReadReply<T>(read: () => Promise<T>, signal: AbortSignal): Promise<MessagePageReadReply<T>> {
  try {
    const page = await read()
    return signal.aborted ? { status: 'cancelled' } : { status: 'ok', page }
  } catch (error) {
    // Only this read's explicit cancellation is expected. A transport/security
    // failure must still propagate, including when it races with cancellation.
    if (signal.aborted && error instanceof Error && error.message === 'ENGINE_REQUEST_ABORTED') return { status: 'cancelled' }
    throw error
  }
}
export function readMessagePageReply<T>(reply: MessagePageReadReply<T>): T {
  if (reply.status === 'cancelled') throw Object.assign(new Error('ENGINE_REQUEST_ABORTED'), { name: 'AbortError' })
  return reply.page
}
