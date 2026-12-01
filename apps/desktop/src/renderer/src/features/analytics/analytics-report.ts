import type { WeFlowLiteAggregateReport } from '../../../../shared/aggregate-analysis.ts'
import { directionDetail, directionTotal, monthLabel } from './aggregate-report.ts'

/**
 * 每月 bars: axis labels 'YYYY-MM' → 'YY/M' thinned to about 12, the tooltip pill
 * 'YYYY年M月', and each month's direction rows.
 */
export function monthBars(monthly: WeFlowLiteAggregateReport['monthly']) {
  const total = monthly.reduce((sum, item) => sum + directionTotal(item), 0)
  return {
    bars: monthly.map(item => ({
      label: `${item.month.slice(2, 4)}/${Number(item.month.slice(5, 7))}`, value: directionTotal(item),
      title: monthLabel(item.month), detail: directionDetail(item, total)
    })),
    labelEvery: Math.max(1, Math.ceil(monthly.length / 12))
  }
}

/** Local UTC offset in minutes east of UTC, as Engine expects (480 for China). */
export function localUtcOffsetMinutes(date = new Date()): number {
  return -date.getTimezoneOffset()
}

export type AnalyticsRequestResolution = { kind: 'wait' } | { kind: 'discard'; nonce: number } | { kind: 'apply'; nonce: number; conversationId: string }

/** A "在群聊分析中查看" request applies only to the account that made it, once it is ready. */
export function resolveAnalyticsRequest(request: { accountId: string; conversationId: string; nonce: number } | null, activeAccountId: string, accountReady: boolean): AnalyticsRequestResolution {
  if (!request || !accountReady || !activeAccountId) return { kind: 'wait' }
  if (request.accountId !== activeAccountId || !request.conversationId) return { kind: 'discard', nonce: request.nonce }
  return { kind: 'apply', nonce: request.nonce, conversationId: request.conversationId }
}

export type AnalyticsCandidate ={ id: string; name: string; kind: 'direct' | 'group' | 'official'; preview?: string }
export type AnalyticsKindFilter = 'direct' | 'group' | 'all'

/** These conversations have no other person whose replies or relationship can be compared. */
export function analyticsUnavailableReason(conversation: { id: string; kind?: AnalyticsCandidate['kind'] }): string | null {
  if (conversation.id === 'filehelper') return '文件传输助手用于给自己传文件，不参与聊天分析。'
  if (conversation.id === 'weixin') return '微信团队用于发送系统通知，不参与聊天分析。'
  if (conversation.kind === 'official') return '公众号不参与聊天分析。'
  return null
}

/** Eligible private and group chats matching the search (name or id, case-insensitive). */
export function filterAnalyticsConversations<T extends AnalyticsCandidate>(items: readonly T[], kind: AnalyticsKindFilter, query: string): T[] {
  const needle = query.trim().toLowerCase()
  return items.filter(item => !analyticsUnavailableReason(item)
    && (kind === 'all' || item.kind === kind)
    && (!needle || item.name.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle)))
}
