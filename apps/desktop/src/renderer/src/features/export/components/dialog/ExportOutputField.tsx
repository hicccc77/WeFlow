import { MotionBlock, Presence } from '../../../../components/ui/motion'
import { useId } from 'react'
import { FolderOpen } from 'lucide-react'
import { CHAT_EXPORT_CONFLICT_POLICIES, CHAT_EXPORT_OUTPUT_LAYOUTS } from '../../../../../../shared/chat-export-v2'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { EXPORT_CONFLICT_HINTS, EXPORT_CONFLICT_LABELS, EXPORT_LAYOUT_HINTS, EXPORT_LAYOUT_LABELS } from '../../export-options-model'
import type { ExportDraft } from '../../hooks/use-export-draft'

/**
 * 保存位置: the remembered folder and, when the Engine can, how exports land in it —
 * a new folder each time, or one fixed folder per conversation with WeFlow's 同名文件处理.
 */
export function ExportOutputField({ draft }: { draft: ExportDraft }) {
  const layoutName = useId(), conflictName = useId()
  const layouts = draft.offered.has('output-layout')
  const fixed = layouts && draft.options.outputLayout === 'fixed'
  return <fieldset className="export-dialog-field">
    <legend>保存位置</legend>
    <div className="export-dialog-location">
      <TruncatedText className={draft.directory ? 'export-dialog-path' : 'export-dialog-path is-empty'} text={draft.directory || '尚未选择保存位置'} />
      <button type="button" disabled={draft.choosing} onClick={() => void draft.chooseDirectory()}>
        <FolderOpen size={16} aria-hidden="true" />{draft.choosing ? '正在选择…' : draft.directory ? '更改' : '选择文件夹'}
      </button>
    </div>
    {layouts && <div className="export-dialog-segments" role="radiogroup" aria-label="写入方式">
      {CHAT_EXPORT_OUTPUT_LAYOUTS.map(layout => <label key={layout} className={draft.options.outputLayout === layout ? 'is-selected' : undefined}>
        <input type="radio" name={layoutName} checked={draft.options.outputLayout === layout} onChange={() => draft.updateOptions({ outputLayout: layout })} />{EXPORT_LAYOUT_LABELS[layout]}
      </label>)}
    </div>}
    <Presence>{fixed && draft.offered.has('conflict-policy') && <MotionBlock className="export-dialog-subfield">
      <span className="export-dialog-sublabel" id={`${conflictName}-label`}>同名文件</span>
      <div className="export-dialog-segments" role="radiogroup" aria-labelledby={`${conflictName}-label`}>
        {CHAT_EXPORT_CONFLICT_POLICIES.map(policy => <label key={policy} className={draft.options.conflictPolicy === policy ? 'is-selected' : undefined}>
          <input type="radio" name={conflictName} checked={draft.options.conflictPolicy === policy} onChange={() => draft.updateOptions({ conflictPolicy: policy })} />{EXPORT_CONFLICT_LABELS[policy]}
        </label>)}
      </div>
      <p className="export-dialog-hint">{EXPORT_CONFLICT_HINTS[draft.options.conflictPolicy]}</p>
    </MotionBlock>}</Presence>
    <p className="export-dialog-hint">{EXPORT_LAYOUT_HINTS[fixed ? 'fixed' : 'job-folder']}导出内容含私人聊天记录，请妥善保存。</p>
  </fieldset>
}
