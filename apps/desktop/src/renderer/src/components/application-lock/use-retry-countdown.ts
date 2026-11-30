import { useEffect, useState } from 'react'

/**
 * Milliseconds left of a server-reported wait, ticking once a second. A new
 * `retryAfterMs` (fresh status) restarts the count from that value.
 */
export function useRetryCountdown(retryAfterMs: number): number {
  const [deadline, setDeadline] = useState(() => Date.now() + Math.max(0, retryAfterMs))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const start = Date.now()
    setDeadline(start + Math.max(0, retryAfterMs))
    setNow(start)
  }, [retryAfterMs])
  const remaining = Math.max(0, deadline - now)
  const active = remaining > 0
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [active])
  return remaining
}
