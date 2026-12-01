import type { WeFlowLiteBridge } from '../../shared/bridge'
import { databaseKeyProgressText } from './database-key-copy.ts'

export type DatabaseKeyProgressBridge = Pick<WeFlowLiteBridge['accounts'], 'watchDatabaseKeyAcquisition'>

/**
 * Polls the engine for the account's acquisition steps and reports each new
 * one as user text. Returns a stop function that ends polling immediately.
 * A failed poll is retried on the next tick; it never fails the acquisition.
 * The progress endpoint bypasses the Engine's execution lane on every platform.
 */
export function startDatabaseKeyProgressPoll(
  accountId: string,
  bridge: DatabaseKeyProgressBridge,
  platform: string | undefined,
  onText: (text: string) => void,
  intervalMs = 1000
): () => void {
  if (typeof bridge.watchDatabaseKeyAcquisition !== 'function') return () => {}
  let cursor = 0
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = async (): Promise<void> => {
    if (stopped) return
    try {
      const watched = await bridge.watchDatabaseKeyAcquisition(accountId, cursor)
      if (stopped) return
      if (!watched.active) {
        // No attempt is running, so the events in the window belong to an earlier
        // attempt. Move past them without showing them, so a retry never starts
        // with the previous attempt's last step.
        cursor = Math.max(cursor, watched.lastEventSeq)
      } else {
        for (const event of watched.events) {
          if (event.eventSeq <= cursor) continue
          cursor = Math.max(cursor, event.eventSeq)
          // Terminal events are reported by the acquisition's own result.
          if (!event.terminal && event.messageKey) onText(databaseKeyProgressText(event.messageKey, platform))
        }
      }
    } catch {
      // Transient: the next tick retries from the same cursor.
    }
    if (!stopped) timer = setTimeout(() => { void tick() }, intervalMs)
  }
  void tick()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
