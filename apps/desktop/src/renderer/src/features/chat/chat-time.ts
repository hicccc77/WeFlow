const validDate = (value: string): Date | undefined => {
  const timestamp = Number(value)
  if (!Number.isFinite(timestamp) || timestamp <= 0) return undefined
  const date = new Date(timestamp)
  return Number.isFinite(date.getTime()) ? date : undefined
}

const pad = (value: number) => String(value).padStart(2, '0')
const sameDay = (left: Date, right: Date) => left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate()

/** Clock time of a message; the day is shown by the separators. */
export function messageClock(value: string): string {
  const date = validDate(value)
  return date ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : '--:--'
}

/**
 * Conversation list time, WeChat style: today's clock time, 昨天, the month and
 * day within this year, otherwise the full date. Local time zone.
 */
export function conversationTime(value: string, now: Date = new Date()): string {
  const date = validDate(value)
  if (!date) return ''
  if (sameDay(date, now)) return messageClock(value)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(date, yesterday)) return '昨天'
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}/${date.getDate()}`
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

/** Full local date and time for details panels. */
export function fullDateTime(value: string): string {
  const date = validDate(value)
  return date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}` : ''
}
