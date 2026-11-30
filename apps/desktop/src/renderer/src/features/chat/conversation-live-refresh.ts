import type { WeFlowLiteConversation, WeFlowLiteMessage } from '../../../../shared/bridge'

/** Session changes are the fast signal; missing rows require an authoritative read. */
export function activeConversationChanged(id: string, previous: readonly WeFlowLiteConversation[], head: readonly WeFlowLiteConversation[]): boolean {
  if (!id) return false
  const before = previous.find(row => row.id === id), after = head.find(row => row.id === id)
  if (!before || !after) return true
  return before.lastActivityUnixMs !== after.lastActivityUnixMs || before.sortTimestamp !== after.sortTimestamp
    || before.preview !== after.preview || before.unreadCount !== after.unreadCount
}

/** A failed list refresh must not suppress message reading; neither failure is consumed. */
export async function refreshVisibleChat(refreshHead: () => Promise<boolean>, refreshMessages: (options: { probe: boolean }) => Promise<unknown>, reconcile: boolean) {
  if (reconcile) {
    // Both reads are authoritative here. A slow directory continuation must
    // not hold the visible message window behind it (or the reverse).
    const results = await Promise.allSettled([
      Promise.resolve().then(refreshHead),
      Promise.resolve().then(() => refreshMessages({ probe: false }))
    ])
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    return
  }
  let changed = true, failed = false, failure: unknown
  try { changed = await refreshHead() } catch (error) { failed = true; failure = error }
  try { await refreshMessages({ probe: !reconcile && !changed }) } catch (error) { if (!failed) { failed = true; failure = error } }
  if (failed) throw failure
}

/** Same-second identical messages still have distinct native row identities.
 * Read tokens rotate per request and are deliberately excluded from this check. */
export function newestMessageChanged(previous: readonly WeFlowLiteMessage[], next: readonly WeFlowLiteMessage[]): boolean {
  const stable = (message: WeFlowLiteMessage | undefined) => message && JSON.stringify([
    message.id, message.sourceId, message.serverId, message.sentAtUnixMs, message.senderId, message.direction,
    message.kind, message.text, message.voiceTranscript, message.display,
    message.refs.map(({ kind, id, uri, mimeType, rendition }) => [kind, id, uri, mimeType, rendition])
  ])
  return stable(previous[0]) !== stable(next[0])
}
