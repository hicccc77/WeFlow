import { useEffect, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowRight } from 'lucide-react'
import { formatCount } from '../../../components/charts/chart-scale'
import { TruncatedText } from '../../../components/ui/tooltip/TruncatedText'
import { ChatAvatar } from '../../../components/workspace/ChatAvatar'
import { NO_WECHAT_ID, wechatIdLabel, type DirectoryMatches } from '../../analytics/friend-search'
import { useFriendAlias } from '../../analytics/hooks/use-friend-search'
import { useSearchListNavigation } from '../../chat/hooks/use-search-list-navigation'
import { usePerson } from '../hooks/use-person'
import type { PickerRow } from './friend-picker'
import './friend-picker.css'

/** A row with its hairline; the virtualizer places every row at this height. */
const ROW_HEIGHT = 58

/**
 * WeFlow's ranked friend rows under a column header: rank, avatar, name and 微信号, the
 * total with 我发 / TA发, and an arrow; a row opens that friend's report. The ranking can
 * hold every eligible private chat, so rows are virtualized; arrow keys, Home/End
 * and Tab still walk the whole list.
 */
export function FriendRankList({ accountId, accountEpoch, rows, directory, periodLabel, scope, emptyLabel, onPick }: {
  accountId: string
  accountEpoch: number
  rows: readonly PickerRow[]
  /** Directory matches of the current search; they also carry each match's 微信号. */
  directory?: DirectoryMatches
  /** "2025 年" / "全部时间", for the count column's header. */
  periodLabel: string
  /** Changes with the search and the period; the list returns to its top. */
  scope: string
  emptyLabel: string | null
  onPick(conversationId: string, name: string): void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: index => rows[index].conversationId,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 0, height: 480 }
  })
  const navigate = useSearchListNavigation(scroller, virtualizer, rows.length, scope)
  useEffect(() => { virtualizer.scrollToOffset(0) }, [scope, virtualizer])
  const idle = !virtualizer.isScrolling
  return <div className="annual-picker-table">
    <div className="annual-picker-head" aria-hidden="true">
      <span>名次</span>
      <span>好友</span>
      <span className="annual-picker-head-count">{periodLabel}消息数</span>
    </div>
    <div ref={scroller} className="annual-picker-scroll" onKeyDown={navigate}>
      {rows.length ? <ol className="annual-picker-list" aria-label="好友排行" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(item => {
          const row = rows[item.index]
          return <li key={item.key} aria-setsize={rows.length} aria-posinset={item.index + 1} style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}>
            <FriendRankRow accountId={accountId} accountEpoch={accountEpoch} row={row} index={item.index}
              directoryAlias={directory?.aliases.get(row.conversationId)} idle={idle} onPick={onPick} />
          </li>
        })}
      </ol> : emptyLabel && <p className="annual-picker-empty">{emptyLabel}</p>}
    </div>
  </div>
}

function FriendRankRow({ accountId, accountEpoch, row, index, directoryAlias, idle, onPick }: {
  accountId: string
  accountEpoch: number
  row: PickerRow
  index: number
  directoryAlias: string | undefined
  idle: boolean
  onPick(conversationId: string, name: string): void
}) {
  const alias = useFriendAlias({ accountId, accountEpoch, username: row.conversationId, directoryAlias, idle })
  const person = usePerson(accountId, row.conversationId, row.name, idle)
  const wechatId = wechatIdLabel(row.conversationId, alias)
  const spoken = wechatId === NO_WECHAT_ID ? `，${wechatId}` : wechatId ? `，微信号 ${wechatId}` : ''
  return <button type="button" className="annual-picker-row" data-index={index} onClick={() => onPick(row.conversationId, row.name)}
    aria-label={`第 ${row.rank} 名 ${person.name}${spoken}：${formatCount(row.messages)} 条消息，我发 ${formatCount(row.sent)}，TA发 ${formatCount(row.received)}。生成双人报告`}>
    <span className="annual-picker-rank" data-top={row.rank <= 3 ? 'true' : undefined} aria-hidden="true">{row.rank}</span>
    <ChatAvatar className="annual-picker-avatar" accountId={accountId} username={row.conversationId} uri={row.avatarUri || person.avatarUri} name={person.name} />
    <span className="annual-picker-copy"><TruncatedText as="strong" text={person.name} />{wechatId && <small>{wechatId}</small>}</span>
    <span className="annual-picker-count"><strong>{formatCount(row.messages)} 条</strong><small>我发 {formatCount(row.sent)} · TA发 {formatCount(row.received)}</small></span>
    <ArrowRight className="annual-picker-arrow" size={14} aria-hidden="true" />
  </button>
}
