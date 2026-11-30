import { MotionBlock, Presence } from '../../../../components/ui/motion'
import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  CHAT_EXPORT_NAME_PREFERENCES, CHAT_EXPORT_XLSX_COMPACT_COLUMNS, CHAT_EXPORT_XLSX_DEFAULT_COLUMNS,
  type ChatExportNamePreference, type ChatExportOption, type ChatExportXlsxColumn
} from '../../../../../../shared/chat-export-v2'
import { Select } from '../../../../components/ui/select/Select'
import { InfoHint } from '../../../../components/ui/tooltip/InfoHint'
import {
  EXPORT_NAME_PREFERENCE_HINTS, EXPORT_NAME_PREFERENCE_LABELS, EXPORT_XLSX_COLUMN_LABELS, exportColumnMode, toggleExportColumn,
  type ExportColumnMode, type ExportOptionChoices
} from '../../export-options-model'

/** What the rows edit: the choices, the Engine's offered options and columns, and the format. */
export type ExportOptionsEditor = {
  options: ExportOptionChoices
  updateOptions(patch: Partial<ExportOptionChoices>): void
  format: string
  offered: ReadonlySet<ChatExportOption>
  xlsxColumns: readonly ChatExportXlsxColumn[]
  optionSummary: string
}

const COLUMN_MODES: readonly { id: ExportColumnMode; label: string }[] = [
  { id: 'default', label: '默认列' }, { id: 'compact', label: '精简列' }, { id: 'custom', label: '自定义' }
]

/**
 * 更多选项, folded: names (WeFlow's 显示名优先级), avatars and, for Excel, the columns.
 * The body only mounts while open; collapsed, it names what differs from the defaults.
 */
export function ExportMoreOptions({ draft }: { draft: ExportOptionsEditor }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const names = draft.offered.has('display-name'), avatars = draft.offered.has('avatars')
  const columns = draft.format === 'xlsx' && draft.offered.has('xlsx-columns') && draft.xlsxColumns.length > 0
  if (!names && !avatars && !columns) return null
  return <section className="export-dialog-more">
    <button type="button" className="export-dialog-more-toggle" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => setOpen(value => !value)}>
      <ChevronRight size={14} aria-hidden="true" />更多选项
      {!open && draft.optionSummary && <small>{draft.optionSummary}</small>}
    </button>
    <Presence>{open && <MotionBlock id={bodyId} className="export-dialog-more-body">
      {names && <NameRow draft={draft} />}
      {columns && <ColumnRow draft={draft} />}
      {avatars && <div className="export-dialog-more-row">
        <span className="export-dialog-sublabel">头像</span>
        <div className="export-content-inline">
          <label className="export-dialog-check">
            <input type="checkbox" checked={draft.options.avatars} onChange={event => draft.updateOptions({ avatars: event.target.checked })} />
            <span>导出会话和发送者的头像</span>
          </label>
          <InfoHint label="头像">只保存本机已有的头像，放在每个会话文件夹的 avatars 里；网页格式会显示头像，JSON 等格式记录头像文件的位置。</InfoHint>
        </div>
      </div>}
    </MotionBlock>}</Presence>
  </section>
}

function NameRow({ draft }: { draft: ExportOptionsEditor }) {
  return <div className="export-dialog-more-row">
    <span className="export-dialog-sublabel" aria-hidden="true">显示名称</span>
    <Select<ChatExportNamePreference> label="显示名称" value={draft.options.displayNamePreference} size="sm" minMenuWidth={220}
      options={CHAT_EXPORT_NAME_PREFERENCES.map(value => ({ value, label: EXPORT_NAME_PREFERENCE_LABELS[value], description: EXPORT_NAME_PREFERENCE_HINTS[value] }))}
      onChange={displayNamePreference => draft.updateOptions({ displayNamePreference })} />
  </div>
}

function ColumnRow({ draft }: { draft: ExportOptionsEditor }) {
  const name = useId()
  const chosen = draft.options.xlsxColumns
  // 自定义 stays open while its ticks happen to match a preset.
  const [customizing, setCustomizing] = useState(() => exportColumnMode(chosen) === 'custom')
  const mode: ExportColumnMode = customizing ? 'custom' : exportColumnMode(chosen)
  const selected = new Set<string>(chosen ?? CHAT_EXPORT_XLSX_DEFAULT_COLUMNS)
  const pick = (next: ExportColumnMode) => {
    setCustomizing(next === 'custom')
    if (next === 'default') draft.updateOptions({ xlsxColumns: null })
    if (next === 'compact') draft.updateOptions({ xlsxColumns: [...CHAT_EXPORT_XLSX_COMPACT_COLUMNS] })
  }
  return <div className="export-dialog-more-row">
    <span className="export-dialog-sublabel" id={`${name}-label`}>Excel 列</span>
    <div className="export-dialog-more-stack">
      <div className="export-dialog-segments" role="radiogroup" aria-labelledby={`${name}-label`}>
        {COLUMN_MODES.map(item => <label key={item.id} className={mode === item.id ? 'is-selected' : undefined}>
          <input type="radio" name={name} checked={mode === item.id} onChange={() => pick(item.id)} />{item.label}
        </label>)}
      </div>
      <Presence>{mode === 'custom' && <MotionBlock className="export-content-types">
        <div role="group" aria-label="要导出的列">
          {draft.xlsxColumns.map(column => <label key={column}>
            {/* The last ticked column stays: a sheet needs one. */}
            <input type="checkbox" checked={selected.has(column)} disabled={selected.has(column) && selected.size === 1}
              onChange={() => draft.updateOptions({ xlsxColumns: toggleExportColumn(chosen, column, draft.xlsxColumns) })} />
            <span>{EXPORT_XLSX_COLUMN_LABELS[column]}</span>
          </label>)}
        </div>
      </MotionBlock>}</Presence>
    </div>
  </div>
}
