import { useMemo, useState } from 'react'
import { MotionLi, Presence } from '../../../../components/ui/motion'
import { ListPlus, X } from 'lucide-react'
import { ChatAvatar } from '../../../../components/workspace/ChatAvatar'
import { SearchField } from '../../../../components/workspace/SearchField'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { CHAT_SCHEDULE_MAX_CONVERSATIONS } from '../../../../../../shared/chat-export-schedule'
import { ActionButton } from '../../../settings/ui/ActionButton'
import { Checkbox } from '../../../settings/ui/Checkbox'
import { ConversationIdentity } from '../../../settings/ui/ConversationIdentity'
import { Segmented } from '../../../settings/ui/Segmented'
import { SettingsDialog } from '../../../settings/ui/SettingsDialog'
import { EXPORT_KIND_FILTERS, EXPORT_KIND_LABELS, exportKindCounts, filterExportConversations, type ExportKindFilter, type ExportSessionRow } from '../../export-center-model'
import { useExportConversations } from '../../hooks/use-export-conversations'
import { pickedConversations } from './schedule-plan-model'

const MAX = CHAT_SCHEDULE_MAX_CONVERSATIONS
/** Rows drawn at once in the dialog; the search narrows the rest. */
const SHOWN = 300

/** The plan's conversations (avatar, name, type), each removable; 选择会话 opens a searchable dialog. */
export function ScheduleConversationPicker({ accountId, value, onChange }: { accountId: string; value: readonly string[]; onChange(ids: string[]): void }) {
  const source = useExportConversations()
  const [open, setOpen] = useState(false)
  const byId = useMemo(() => new Map(source.conversations.map(item => [item.id, item])), [source.conversations])
  return <div className="export-schedule-conversations">
    <div className="export-schedule-conversations-bar">
      <span className="export-hint">{value.length ? `已选 ${value.length} 个会话` : '还没有选择会话'}</span>
      <button type="button" onClick={() => setOpen(true)}><ListPlus size={14} aria-hidden="true" />{value.length ? '调整会话' : '选择会话'}</button>
      {value.length > 1 && <button type="button" className="export-quiet" onClick={() => onChange([])}>清空</button>}
    </div>
    <ul className="export-schedule-chips" aria-label="已选会话"><Presence>{value.map(id => {
      const row = byId.get(id)
      const name = row?.name || id
      return <MotionLi key={id}>
        <ChatAvatar className="export-schedule-chip-avatar" accountId={accountId} username={id} uri={row?.avatarUri} name={name} />
        <TruncatedText className="export-schedule-chip-name" text={name} />
        <button type="button" className="export-schedule-chip-remove" aria-label={`移除 ${name}`} onClick={() => onChange(value.filter(item => item !== id))}><X size={12} aria-hidden="true" /></button>
      </MotionLi>
    })}</Presence></ul>
    {open && <ConversationDialog accountId={accountId} rows={source.conversations} value={value} loading={source.loading} loadingMore={source.loadingMore}
      onClose={() => setOpen(false)} onConfirm={ids => { setOpen(false); onChange(ids) }} />}
  </div>
}

function ConversationDialog({ accountId, rows, value, loading, loadingMore, onClose, onConfirm }: {
  accountId: string; rows: readonly ExportSessionRow[]; value: readonly string[]; loading: boolean; loadingMore: boolean
  onClose(): void; onConfirm(ids: string[]): void
}) {
  const [kind, setKind] = useState<ExportKindFilter>('all')
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(value))
  const counts = useMemo(() => exportKindCounts(rows), [rows])
  const visible = useMemo(() => filterExportConversations(rows, kind, search), [rows, kind, search])
  const shown = visible.slice(0, SHOWN)
  const chosenVisible = visible.filter(row => chosen.has(row.id)).length
  const full = chosen.size >= MAX
  const toggle = (id: string, checked: boolean) => setChosen(previous => {
    const next = new Set(previous)
    if (checked && next.size < MAX) next.add(id); else if (!checked) next.delete(id)
    return next
  })
  // 全选 covers the filtered list, up to the plan's limit; picks hidden by a filter stay.
  const toggleVisible = (checked: boolean) => setChosen(previous => {
    const next = new Set(previous)
    for (const row of visible) {
      if (!checked) next.delete(row.id)
      else if (next.size < MAX) next.add(row.id)
    }
    return next
  })
  const confirm = () => onConfirm(pickedConversations(value, chosen, rows.map(row => row.id)))
  return <SettingsDialog title="选择会话" wide description={`每次执行导出所选会话，最多 ${MAX} 个。`} onClose={onClose}
    footer={<>
      <span className="export-schedule-picker-count" role="status">已选 {chosen.size} 个{full ? '（已达上限）' : ''}</span>
      <ActionButton variant="ghost" onClick={onClose}>取消</ActionButton>
      <ActionButton variant="primary" disabled={!chosen.size} onClick={confirm}>确定</ActionButton>
    </>}>
    <div className="export-schedule-picker">
      <div className="export-schedule-picker-tools">
        <Segmented<ExportKindFilter> label="按会话类型筛选" value={kind} onChange={setKind}
          options={EXPORT_KIND_FILTERS.map(filter => ({ value: filter.id, label: <>{filter.label}<small>{counts[filter.id].toLocaleString('zh-CN')}</small></> }))} />
        <SearchField className="st-search" label="搜索会话" placeholder="搜索会话名称或账号" value={search} onChange={setSearch} />
      </div>
      <label className="export-schedule-picker-all">
        <Checkbox checked={visible.length > 0 && chosenVisible === visible.length} mixed={chosenVisible > 0} disabled={!visible.length} onChange={toggleVisible} />
        全选当前结果<span className="export-hint">{visible.length.toLocaleString('zh-CN')} 个{loadingMore ? '，其余会话仍在读取' : ''}</span>
      </label>
      {shown.length ? <ul className="st-list st-scroll-list" aria-label="可选会话">{shown.map(row => {
        const checked = chosen.has(row.id)
        return <li key={row.id} data-selected={checked ? 'true' : undefined}>
          <label className="st-list-label">
            <Checkbox checked={checked} disabled={!checked && full} onChange={next => toggle(row.id, next)} />
            <ConversationIdentity accountId={accountId} conversation={{ id: row.id, displayName: row.name, avatarUri: row.avatarUri ?? '' }} detail={EXPORT_KIND_LABELS[row.kind]} />
          </label>
        </li>
      })}</ul> : <p className="st-list-empty">{loading ? '正在读取会话…' : search || kind !== 'all' ? '没有符合条件的会话。' : '当前账号还没有会话。'}</p>}
      {visible.length > SHOWN && <p className="export-hint">还有 {(visible.length - SHOWN).toLocaleString('zh-CN')} 个会话没有列出，输入名称缩小范围。</p>}
    </div>
  </SettingsDialog>
}
