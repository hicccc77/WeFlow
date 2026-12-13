import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useVirtualReorderMotion } from '../../../components/ui/use-content-motion'
import { measureElement, useVirtualizer } from '@tanstack/react-virtual'
import { BellOff, ChevronDown, Pin } from 'lucide-react'
import type { ConversationGroup, ConversationListEntry, ConversationListMetadata } from '../../../conversation-list'
import { isServiceNotificationConversation } from '../../../conversation-list'
import { ChatAvatar } from '../../../components/workspace/ChatAvatar'
import { SpecialConversationAvatar } from './SpecialConversationAvatar'
import '../styles/conversation-list.css'

export type ConversationListItem = ConversationListMetadata & {
  accountId: string
  name: string
  initials: string
  avatarUri: string
  preview: string
  time: string
  lastActivityUnixMs: string
  unread?: number
  muted?: boolean
  kind: 'direct' | 'group' | 'official'
  remark?: string
  nickname?: string
}

type FolderEntry = Extract<ConversationListEntry<ConversationListItem>, { kind: 'group' }>
type ListRow =
  | { kind: 'conversation'; key: string; conversation: ConversationListItem; nested: boolean }
  | { kind: 'folder'; key: string; entry: FolderEntry; open: boolean }
  | { kind: 'folder-empty'; key: string; group: ConversationGroup }

/** Rows as laid out: each folder entry, followed by its members while it is open. */
function listRows(entries: readonly ConversationListEntry<ConversationListItem>[], open: ReadonlySet<ConversationGroup>): ListRow[] {
  const rows: ListRow[] = []
  for (const entry of entries) {
    if (entry.kind === 'conversation') { rows.push({ kind: 'conversation', key: entry.conversation.id, conversation: entry.conversation, nested: false }); continue }
    const expanded = open.has(entry.group)
    rows.push({ kind: 'folder', key: `group-${entry.group}`, entry, open: expanded })
    if (!expanded) continue
    if (!entry.conversations.length) rows.push({ kind: 'folder-empty', key: `group-${entry.group}-empty`, group: entry.group })
    for (const conversation of entry.conversations) rows.push({ kind: 'conversation', key: `${entry.group}:${conversation.id}`, conversation, nested: true })
  }
  return rows
}

const ROW_HEIGHT = 64

/** Where a pinned row sits in its run of pinned rows, so a run reads as one block like WeChat's. */
type PinnedEdge = 'single' | 'first' | 'middle' | 'last'

function isPinnedRow(row: ListRow | undefined) {
  return row?.kind === 'conversation' && !row.nested && row.conversation.isPinned === true
}

function pinnedEdge(rows: readonly ListRow[], index: number): PinnedEdge | undefined {
  if (!isPinnedRow(rows[index])) return undefined
  const before = isPinnedRow(rows[index - 1]), after = isPinnedRow(rows[index + 1])
  return before ? (after ? 'middle' : 'last') : (after ? 'first' : 'single')
}

/**
 * The account's whole session list, virtualized: only rows near the viewport are in the DOM.
 * A full list is thousands of rows with an avatar each; fully mounted, it made every page
 * switch, sidebar toggle and re-render of the chat page slow.
 */
export function ConversationList({ entries, accountId, selectedId, searching, scrollRef, onSelect }: {
  entries: ConversationListEntry<ConversationListItem>[]
  accountId: string
  selectedId?: string
  searching: boolean
  /** The list's scrolling element. */
  scrollRef: RefObject<HTMLDivElement | null>
  onSelect(id: string): void
}) {
  const [open, setOpen] = useState<ReadonlySet<ConversationGroup>>(() => new Set())
  // Selecting a chat inside a folder opens that folder.
  const selectedGroup = useMemo(() => {
    if (!selectedId) return undefined
    const entry = entries.find(item => item.kind === 'group' && item.conversations.some(conversation => conversation.id === selectedId))
    return entry?.kind === 'group' ? entry.group : undefined
  }, [entries, selectedId])
  useEffect(() => {
    if (selectedGroup) setOpen(current => current.has(selectedGroup) ? current : new Set([...current, selectedGroup]))
  }, [selectedId, selectedGroup])
  const rows = useMemo(() => listRows(entries, open), [entries, open])
  const canvas = useRef<HTMLDivElement>(null)
  const order = useMemo(() => rows.map(row => row.key), [rows])
  useVirtualReorderMotion(canvas, scrollRef, order, accountId)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: index => rows[index].key,
    estimateSize: () => ROW_HEIGHT,
    measureElement: (element, entry, instance) => {
      const height = measureElement(element, entry, instance)
      if (height > 0) return height
      // Kept-alive pages become display:none before `active` updates. Hidden
      // zero-height rows must not shrink the cache and shift the scroll on return.
      const index = instance.indexFromElement(element)
      return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? ROW_HEIGHT
    },
    overscan: 8,
    initialRect: { width: 0, height: 720 }
  })
  const toggle = (group: ConversationGroup) => setOpen(current => {
    const next = new Set(current)
    if (!next.delete(group)) next.add(group)
    return next
  })
  return <div ref={canvas} className="conversation-canvas" style={{ height: virtualizer.getTotalSize() }}>
    {virtualizer.getVirtualItems().map(item => {
      const row = rows[item.index]
      return <div key={item.key} data-index={item.index} data-ui-row-key={row.key} ref={virtualizer.measureElement}
        className={`conversation-slot${row.kind === 'conversation' && row.nested ? ' nested' : ''}`} style={{ transform: `translateY(${item.start}px)` }}>
        {row.kind === 'conversation'
          ? <ConversationRow conversation={row.conversation} accountId={accountId} selected={row.conversation.id === selectedId} pinnedEdge={pinnedEdge(rows, item.index)} searching={searching} onSelect={onSelect} />
          : row.kind === 'folder' ? <FolderRow entry={row.entry} open={row.open} onToggle={toggle} />
            : <p className="conversation-folder-empty">{GROUPS[row.group].empty}</p>}
      </div>
    })}
  </div>
}

const ConversationRow = memo(function ConversationRow({ conversation, accountId, selected, pinnedEdge, searching, onSelect }: {
  conversation: ConversationListItem
  accountId: string
  selected: boolean
  pinnedEdge?: PinnedEdge
  searching: boolean
  onSelect(id: string): void
}) {
  return <button
    type="button"
    aria-current={selected ? 'true' : undefined}
    aria-label={`${conversation.name}${conversation.isPinned === true ? '，已置顶' : ''}${conversation.unread ? `，${conversation.unread} 条未读` : ''}`}
    className={`conversation-item ${conversation.isPinned === true ? 'pinned' : ''} ${selected ? 'selected' : ''}`}
    data-pinned-edge={pinnedEdge}
    onClick={() => onSelect(conversation.id)}
  >
    <span className="conversation-avatar-frame">
      {isServiceNotificationConversation(conversation.id)
        ? <SpecialConversationAvatar kind="notification" name={conversation.name} />
        : <ChatAvatar className={`conversation-avatar ${conversation.kind}`} accountId={accountId} username={conversation.id} uri={conversation.avatarUri} name={conversation.name} />}
      {/* WeChat: a count on the avatar, or a bare dot for do-not-disturb chats. */}
      {!!conversation.unread && (conversation.muted
        ? <i className="unread-dot muted" aria-hidden="true" />
        : <i className="unread-dot">{unreadLabel(conversation.unread)}</i>)}
    </span>
    <span className="conversation-copy">
      <span className="conversation-title"><strong>{conversation.name}</strong><time>{conversation.time}</time></span>
      <span className="conversation-subline">
        <span className="conversation-preview">{conversation.muted && conversation.unread ? `[${unreadLabel(conversation.unread)}条] ` : ''}{conversation.preview}</span>
        <span className="conversation-badges">
          {conversation.isPinned === true && <Pin size={12} aria-label="已置顶" />}
          {conversation.muted && <BellOff size={12} aria-label="消息免打扰" />}
          {searching && conversation.isFolded === true && <small>折叠</small>}
        </span>
      </span>
    </span>
  </button>
})

function unreadLabel(count: number) {
  return count > 99 ? '99+' : String(count)
}

const GROUPS: Record<ConversationGroup, { title: string; empty: string }> = {
  folded: { title: '折叠的群聊', empty: '暂未加载折叠群聊。继续向下滚动读取会话；也可在上方搜索群名称。' },
  official: { title: '公众号', empty: '暂未加载公众号会话。继续向下滚动读取会话；也可在上方搜索公众号名称。' },
  service: { title: '服务号', empty: '暂未加载服务号会话。继续向下滚动读取会话；也可在上方搜索服务号名称。' }
}

/** WeChat's own folder entry (折叠的群聊 / 公众号 / 服务号); its members follow it as rows while open. */
function FolderRow({ entry, open, onToggle }: { entry: FolderEntry; open: boolean; onToggle(group: ConversationGroup): void }) {
  const { title } = GROUPS[entry.group]
  // WeChat previews the group with its most recent member.
  const latest = entry.conversations[0]
  const preview = entry.placeholder?.preview || (latest ? `${latest.name}${latest.preview ? `：${latest.preview}` : ''}` : '')
  return <button type="button" className={`conversation-item folded-conversation-toggle${open ? ' is-open' : ''}`} aria-expanded={open} onClick={() => onToggle(entry.group)}>
    <SpecialConversationAvatar kind={entry.group} name={title} />
    <span className="conversation-copy">
      <span className="conversation-title"><strong>{title}</strong><time>{latest?.time ?? ''}</time></span>
      <span className="conversation-subline">
        <span className="conversation-preview">{preview || (open ? '收起' : '展开')}</span>
        <ChevronDown size={16} className={open ? 'expanded' : ''} aria-hidden="true" />
      </span>
    </span>
  </button>
}
