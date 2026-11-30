import { ListPlus, X } from 'lucide-react'
import type { ChatExportStats } from '../../../../../../shared/chat-export-v2'
import { ChatAvatar } from '../../../../components/workspace/ChatAvatar'
import { IconButton } from '../../../../components/ui/icon-button'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { EXPORT_KIND_LABELS } from '../../export-center-model'
import type { ExportDraft } from '../../hooks/use-export-draft'

const count = (value: number) => value.toLocaleString('zh-CN')
/** A long batch lists its first conversations; the table holds the whole selection. */
const SHOWN = 100

/** WCD's 会话范围: the conversations this export covers, removable while there are several. */
export function ExportScopePanel({ accountId, draft, stats, onPickMore }: {
  accountId: string; draft: ExportDraft; stats: ReadonlyMap<string, ChatExportStats> | null; onPickMore(): void
}) {
  const known = draft.scope.map(item => stats?.get(item.id)).filter((item): item is ChatExportStats => Boolean(item))
  const total = known.reduce((sum, item) => sum + item.total, 0)
  return <section className="export-dialog-scope" aria-label="导出范围">
    <header className="export-dialog-scope-head">
      <div className="export-dialog-scope-title">
        <h3>导出范围</h3>
        <span className="export-scope-badge">{draft.scope.length}</span>
      </div>
      {known.length === draft.scope.length && known.length > 0 && <span className="export-scope-total">共 {count(total)} 条消息</span>}
    </header>
    <ul>
      {draft.scope.slice(0, SHOWN).map(item => {
        const itemStats = stats?.get(item.id)
        return <li key={item.id}>
          <ChatAvatar className="export-dialog-avatar" accountId={accountId} username={item.id} uri={item.avatarUri} name={item.name} />
          <div>
            <TruncatedText as="strong" text={item.name} />
            <small>{EXPORT_KIND_LABELS[item.kind]}{itemStats ? ` · ${count(itemStats.total)} 条消息` : ''}</small>
          </div>
          {draft.scope.length > 1 && <IconButton size="sm" label={`移出 ${item.name}`} icon={<X size={16} />} onClick={() => draft.remove(item.id)} />}
        </li>
      })}
    </ul>
    {draft.scope.length > SHOWN && <p className="export-dialog-hint">以及另外 {count(draft.scope.length - SHOWN)} 个会话</p>}
    <button type="button" className="export-dialog-more" onClick={onPickMore}><ListPlus size={16} aria-hidden="true" />在导出中心选择更多会话</button>
  </section>
}
