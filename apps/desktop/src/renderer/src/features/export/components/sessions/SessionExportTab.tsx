import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, RefreshCw, Search } from 'lucide-react'
import {
  DEFAULT_EXPORT_SORT, deselectVisibleConversations, EXPORT_KIND_FILTERS, exportKindCounts, filterExportConversations, nextExportSort,
  selectVisibleConversations, toggleExportSelection, visibleSelectionState, type ExportKindFilter, type ExportSessionRow
} from '../../export-center-model'
import { openExportDialog } from '../../export-dialog-store'
import { useExportConversations, useSortedExportRows } from '../../hooks/use-export-conversations'
import { useExportStats } from '../../hooks/use-export-stats'
import type { ConversationListActivation } from '../../hooks/conversation-presentation'
import { ExportTopBar } from './ExportTopBar'
import { SessionTable } from './SessionTable'

/** A resolved "在导出中心打开" request, applied once to the selection. */
export type ExportPreselection = { nonce: number; ids: readonly string[] }

/**
 * 会话导出: unified overview & defaults strip, crisp filter/search/batch toolbar, and full-width virtual table.
 */
export function SessionExportTab({ accountId, preselection, presentationVisible, activation }: {
  accountId: string; preselection: ExportPreselection | null; presentationVisible: boolean; activation?: ConversationListActivation
}) {
  const source = useExportConversations()
  const [kind, setKind] = useState<ExportKindFilter>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(DEFAULT_EXPORT_SORT)
  const [selected, setSelected] = useState<string[]>([])
  const [visibleIds, setVisibleIds] = useState<string[]>([])
  const allIds = useMemo(() => source.conversations.map(item => item.id), [source.conversations])
  const stats = useExportStats(accountId, visibleIds, allIds, source.accountEpoch)
  const counted = stats.supported ? stats.stats : null
  const summary = useMemo(() => {
    if (!counted || !counted.size) return null
    let totalMessages = 0
    let mediaTotal = 0
    for (const entry of counted.values()) {
      totalMessages += entry.total
      mediaTotal += (entry.counts.image ?? 0) + (entry.counts.voice ?? 0) + (entry.counts.video ?? 0) + (entry.counts.emoji ?? 0) + (entry.counts.file ?? 0)
    }
    return { totalMessages, mediaTotal }
  }, [counted, stats.version])
  const filtered = useMemo(() => filterExportConversations(source.conversations, kind, query), [source.conversations, kind, query])
  const rows = useSortedExportRows(filtered, sort, stats.stats, stats.version)
  const counts = useMemo(() => exportKindCounts(source.conversations), [source.conversations])
  const chosen = useMemo(() => new Set(selected), [selected])
  const selectionAnchor = useRef<string | null>(null)
  useEffect(() => {
    setSelected([])
    selectionAnchor.current = null
  }, [accountId, source.accountEpoch])
  useEffect(() => { selectionAnchor.current = null }, [kind, query, sort])
  const applied = useRef(0)
  useEffect(() => {
    if (!preselection || applied.current === preselection.nonce) return
    applied.current = preselection.nonce
    selectionAnchor.current = null
    setSelected([...preselection.ids]); setKind('all'); setQuery('')
  }, [preselection])
  const byId = useMemo(() => new Map(source.conversations.map(item => [item.id, item])), [source.conversations])
  const exportRows = (items: readonly ExportSessionRow[]) => openExportDialog({ accountId, conversations: items.map(({ id, name, kind, avatarUri }) => ({ id, name, kind, avatarUri })) })
  const selectedRows = selected.map(id => byId.get(id)).filter((item): item is ExportSessionRow => Boolean(item))
  const toggleAll = () => {
    selectionAnchor.current = null
    setSelected(current => visibleSelectionState(current, rows) === 'all'
      ? deselectVisibleConversations(current, rows) : selectVisibleConversations(current, rows))
  }
  const toggle = (id: string, shiftKey: boolean) => {
    const anchorId = selectionAnchor.current
    selectionAnchor.current = id
    setSelected(current => toggleExportSelection(current, id, shiftKey ? { anchorId, rows } : undefined))
  }
  const onVisibleChange = useCallback((ids: string[]) => setVisibleIds(ids), [])
  const countedTotal = counted ? allIds.filter(id => counted.has(id)).length : 0
  return <div className="export-sessions">
    <ExportTopBar totalSessions={source.conversations.length} totalMessages={summary?.totalMessages ?? null} mediaTotal={summary?.mediaTotal ?? null} />
    <div className="export-sessions-toolbar">
      <div className="export-filter" role="group" aria-label="按会话类型筛选">
        {EXPORT_KIND_FILTERS.map(filter => <button key={filter.id} type="button" aria-pressed={kind === filter.id} onClick={() => setKind(filter.id)}>
          {filter.label}<span>{counts[filter.id].toLocaleString('zh-CN')}</span>
        </button>)}
      </div>
      <label className="export-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" aria-label="搜索会话" placeholder="搜索会话名称…" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      {stats.supported && <button type="button" className="export-ghost-btn" disabled={stats.loading} onClick={stats.refresh}><RefreshCw size={14} aria-hidden="true" />刷新统计</button>}
      <span className="export-sessions-spacer" />
      {selectedRows.length > 0 && <>
        <span className="export-sessions-selected is-active" role="status">已选 {selectedRows.length} 个会话</span>
        <button type="button" className="export-ghost-btn" onClick={() => { selectionAnchor.current = null; setSelected([]) }}>清空</button>
      </>}
      <button type="button" className="export-primary" disabled={!selectedRows.length} onClick={() => exportRows(selectedRows)}>
        <Download size={15} aria-hidden="true" />{selectedRows.length ? `批量导出 (${selectedRows.length})` : '批量导出'}
      </button>
    </div>
    <SessionTable accountId={accountId} rows={rows} selected={chosen} stats={counted} statsLoading={stats.loading} sort={sort}
      presentationPage={presentationVisible ? source.presentationPage : undefined} activation={activation}
      onSort={key => setSort(current => nextExportSort(current, key))} onToggle={toggle}
      onToggleAll={toggleAll} onExport={row => exportRows([row])} onVisibleChange={onVisibleChange} />
    <p className="export-sessions-status" role="status">
      {source.loading ? '正在读取会话…'
        : source.error ? <>{source.error} <button type="button" disabled={source.retrying} onClick={source.retry}>重新读取</button></>
        : !rows.length ? (source.conversations.length ? '没有符合筛选条件的会话。' : '当前账号还没有会话。')
        : `显示 ${rows.length.toLocaleString('zh-CN')} 个会话${source.loadingMore ? '，其余会话仍在读取' : ''}`}
      {rows.length > 0 && ' · 按住 Shift 可连续多选'}
      {counted && !source.loading && <>
        {stats.loading ? ` · 正在统计消息 ${countedTotal.toLocaleString('zh-CN')} / ${allIds.length.toLocaleString('zh-CN')}` : ''}
        {stats.failedCount ? ` · ${stats.failedCount.toLocaleString('zh-CN')} 个会话统计失败，可刷新重试。` : ''}
        {stats.error ? ` · ${stats.error}` : ''}
      </>}
    </p>
  </div>
}
