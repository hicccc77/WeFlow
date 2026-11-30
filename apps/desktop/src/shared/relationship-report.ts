const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const count = (v: unknown): number | null => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null
const string = (v: unknown): string => typeof v === 'string' ? v : ''
const field = (o: Record<string, unknown>, snake: string, camel: string) => o[snake] ?? o[camel]
const records = (v: unknown) => Array.isArray(v) ? v.map(object) : []
const terms = (v: unknown) => records(v).filter(v => string(v.term)).map(v => ({ term: string(v.term), count: count(v.count) }))
const KINDS: Record<string, string> = { long_chat: '长聊', late_night: '深夜聊天', overnight: '跨夜聊天', reconnection: '沉寂后重联', first_voice: '首条语音', photo_diary: '照片日记', new_year: '跨年时段', conflict_candidate: '争执候选', conflict_repair: '争执与和好候选' }
function time(v: unknown): string {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN
  if (!Number.isSafeInteger(n) || n <= 0 || n > 8.64e15) return '时间未知'
  return new Date(n).toISOString().replace('T', ' ').replace('.000Z', ' UTC').replace('Z', ' UTC')
}

export function normalizeRelationshipReport(raw: unknown) {
  const v = object(raw), journey = object(v.journey), initiative = object(v.initiative), response = object(v.response), media = object(v.media)
  const hours = field(v, 'active_hours', 'activeHours')
  const monthly = object(field(v, 'monthly_counts', 'monthlyCounts'))
  const opener = field(v, 'first_opener', 'firstOpener')
  const starters = object(field(v, 'session_starters', 'sessionStarters'))
  return {
    algorithmVersion: string(field(v, 'algorithm_version', 'algorithmVersion')) || '未知版本',
    scannedMessages: count(field(v, 'scanned_messages', 'scannedMessages')),
    truncated: typeof journey.truncated === 'boolean' ? journey.truncated : null,
    firstOpener: opener === 'mine' ? '我' : opener === 'peer' ? '对方' : '未知',
    activeDays: count(field(v, 'active_days', 'activeDays')),
    longestDailyStreak: count(field(v, 'longest_daily_streak', 'longestDailyStreak')),
    totalWords: count(field(v, 'total_words', 'totalWords')),
    initiative: { mine: count(initiative.mine), peer: count(initiative.peer), unknown: count(initiative.unknown) },
    sessionStarters: { mine: count(starters.mine), peer: count(starters.peer), unknown: count(starters.unknown) },
    response: {
      mineAverageMs: count(field(response, 'mine_average_ms', 'mineAverageMs')),
      peerAverageMs: count(field(response, 'peer_average_ms', 'peerAverageMs')),
      fastestMs: count(field(response, 'fastest_ms', 'fastestMs')),
      mineCount: count(field(response, 'mine_count', 'mineCount')),
      peerCount: count(field(response, 'peer_count', 'peerCount'))
    },
    media: [['image', '图片'], ['voice', '语音'], ['video', '视频'], ['emoji', '表情'], ['file', '文件'], ['location', '位置']].map(([key, label]) => ({ label, count: count(media[key]) })),
    activeHours: Array.from({ length: 24 }, (_, hour) => ({ hour, count: count(Array.isArray(hours) ? hours[hour] : undefined) })),
    sideActivity: [['mine', '我'], ['peer', '对方'], ['unknown', '未归属']].map(([side, label]) => {
      const values = field(v, `${side}_active_hours`, `${side}ActiveHours`)
      const sideMedia = object(field(v, `${side}_media`, `${side}Media`))
      return { label,
        hours: Array.from({ length: 24 }, (_, hour) => ({ hour, count: count(Array.isArray(values) ? values[hour] : undefined) })),
        media: [['image', '图片'], ['voice', '语音'], ['video', '视频'], ['emoji', '表情'], ['file', '文件'], ['location', '位置']].map(([key, label]) => ({ label, count: count(sideMedia[key]) }))
      }
    }),
    monthlyCounts: Object.keys(monthly).filter(month => /^\d{4}-(0[1-9]|1[0-2])$/.test(month)).sort().map(month => ({ month, count: count(monthly[month]) })),
    topTerms: terms(field(v, 'top_terms', 'topTerms')),
    sharedTerms: terms(field(v, 'shared_terms', 'sharedTerms')),
    mineExclusiveTerms: terms(field(v, 'mine_exclusive_terms', 'mineExclusiveTerms')),
    peerExclusiveTerms: terms(field(v, 'peer_exclusive_terms', 'peerExclusiveTerms')),
    moments: records(journey.moments).map((m, i) => ({
      id: string(m.id) || `event-${i}`, kind: KINDS[string(m.kind)] || string(m.kind) || '未分类事件',
      occurredAt: time(field(m, 'occurred_at_unix_ms', 'occurredAtUnixMs')),
      endedAt: field(m, 'ended_at_unix_ms', 'endedAtUnixMs') == null ? '' : time(field(m, 'ended_at_unix_ms', 'endedAtUnixMs')),
      messageIds: (Array.isArray(m.message_ids ?? m.messageIds) ? (m.message_ids ?? m.messageIds) as unknown[] : []).filter((id): id is string => typeof id === 'string'),
      evidence: string(m.evidence) || '未提供证据描述'
    }))
  }
}
export function relationshipCount(value: number | null): string { return value === null ? '未知' : String(value) }
export function relationshipDuration(value: number | null): string {
  if (value === null) return '未知'
  if (value < 1000) return `${value} 毫秒`
  if (value < 60_000) return `${Math.round(value / 1000)} 秒`
  return `${(value / 60_000).toFixed(1)} 分钟`
}
