import type { WeFlowLiteAggregateReport } from '../../../../../shared/aggregate-analysis.ts'
import { mergeFriendMatches, type DirectoryMatches } from '../../analytics/friend-search.ts'

/** One friend in the 双人报告 picker, ranked by messages in the chosen period (WeFlow's list). */
export type PickerRow = {
  rank: number
  conversationId: string
  name: string
  avatarUri?: string
  messages: number
  sent: number
  received: number
}

type Loaded = { id: string; name: string; avatarUri?: string }

/** The whole private ranking (every chat with messages) with names from the loaded chat list, else the report's. */
export function pickerRows(ranking: WeFlowLiteAggregateReport['topConversations'], loaded: ReadonlyMap<string, Loaded>): PickerRow[] {
  return ranking.filter(item => item.messages > 0).map((item, index) => {
    const conversation = loaded.get(item.conversationId)
    return {
      rank: index + 1,
      conversationId: item.conversationId,
      name: conversation?.name || item.displayName || item.conversationId,
      avatarUri: conversation?.avatarUri,
      messages: item.messages,
      sent: item.sent,
      received: item.received
    }
  })
}

/**
 * Name or wxid, case-insensitive, plus the directory's matches (微信号, remark,
 * nickname) for the same text; rows keep their rank in the full list.
 */
export function filterPickerRows(rows: readonly PickerRow[], query: string, directory?: Pick<DirectoryMatches, 'aliases'>): PickerRow[] {
  return mergeFriendMatches(rows, query, row => ({ id: row.conversationId, name: row.name }), directory)
}
