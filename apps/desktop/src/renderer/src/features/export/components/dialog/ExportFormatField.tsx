import { useId, type ReactNode } from 'react'
import { Bot, Braces, ChartColumn, Database, FileSpreadsheet, FileText, Globe, NotebookPen, Rows3 } from 'lucide-react'
import { CHAT_EXPORT_OFFERED_FORMATS } from '../../../../../../shared/chat-export-formats'
import type { ExportDraft } from '../../hooks/use-export-draft'
import { ExportChoice } from './ExportChoice'

const ICON = 16
const FORMAT_ICONS: Record<string, ReactNode> = {
  xlsx: <FileSpreadsheet size={ICON} />, html: <Globe size={ICON} />, markdown: <NotebookPen size={ICON} />, txt: <FileText size={ICON} />,
  json: <Braces size={ICON} />, 'chatlab-json': <ChartColumn size={ICON} />, 'chatlab-jsonl': <Rows3 size={ICON} />,
  sql: <Database size={ICON} />, weclone: <Bot size={ICON} />
}

/** The offered Engine formats as icon cards; the chosen one's description sits below. */
export function ExportFormatField({ draft }: { draft: ExportDraft }) {
  // Radios group by name document-wide.
  const name = useId()
  return <fieldset className="export-dialog-field">
    <legend>导出格式</legend>
    <div className="export-choice-grid is-formats">
      {CHAT_EXPORT_OFFERED_FORMATS.map(format => <ExportChoice key={format.id} type="radio" name={name} checked={draft.format === format.id}
        onChange={() => draft.setFormat(format.id)} icon={FORMAT_ICONS[format.id] ?? <FileText size={ICON} />} title={format.name} detail={`.${format.extension}`} />)}
    </div>
    <p className="export-dialog-hint">{draft.formatInfo.description}</p>
  </fieldset>
}
