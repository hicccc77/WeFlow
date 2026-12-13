import { ErrorLogExport } from '../../../../components/ErrorLogExport'
import { MotionParagraph, Presence } from '../../../../components/ui/motion'
import { useState } from 'react'
import { FileOutput, FolderOpen, UserRound } from 'lucide-react'
import { CHAT_EXPORT_FORMATS } from '../../../../chat-export'
import { workspaceWorkflowError } from '../../../../workspace-export-ux'
import { Select } from '../../../../components/ui/select/Select'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { REPORT_NAME_OPTIONS, updateReportNamePreference, useReportNamePreference, type ReportNamePreference } from '../../../annual/annual-preferences'
import { updateExportPreferences, useExportPreferences } from '../../export-preferences'

const FORMAT_OPTIONS = CHAT_EXPORT_FORMATS.map(item => ({ value: item.id, label: `${item.name}（.${item.extension}）` }))
const fmt = (value: number) => value.toLocaleString('zh-CN')

/**
 * Compact overview + defaults strip: live account message/media totals on the left,
 * one-click export directory pill and default format selector on the right.
 */
export function ExportTopBar({ totalSessions, totalMessages, mediaTotal }: {
  totalSessions?: number; totalMessages?: number | null; mediaTotal?: number | null
}) {
  const preferences = useExportPreferences()
  const namePreference = useReportNamePreference()
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const choose = async () => {
    if (choosing) return
    setChoosing(true); setError('')
    try {
      const directory = await window.weflowLite.conversations.chooseExportDirectory()
      if (directory) updateExportPreferences({ directory })
    } catch (reason) { setError(workspaceWorkflowError(reason, 'export')) }
    finally { setChoosing(false) }
  }
  return <section className="export-topbar" aria-label="导出概览与默认设置">
    <div className="export-overview-metrics" aria-label="账号会话统计概览">
      {totalSessions !== undefined && <span className="export-metric"><strong>{fmt(totalSessions)}</strong><small>个会话</small></span>}
      {totalMessages !== null && totalMessages !== undefined && <>
        <i className="export-metric-sep" aria-hidden="true" />
        <span className="export-metric"><strong>{fmt(totalMessages)}</strong><small>条消息</small></span>
      </>}
      {mediaTotal !== null && mediaTotal !== undefined && <>
        <i className="export-metric-sep" aria-hidden="true" />
        <span className="export-metric"><strong>{fmt(mediaTotal)}</strong><small>项附件</small></span>
      </>}
    </div>
    <div className="export-defaults-cluster">
      <button type="button" className="export-dir-pill" disabled={choosing} onClick={() => void choose()}
        title={preferences.directory ? `保存位置：${preferences.directory}（点击更改）` : '点击选择保存文件夹'}>
        <FolderOpen size={14} aria-hidden="true" />
        <span className="export-dir-prefix">保存至</span>
        <TruncatedText className={preferences.directory ? 'export-topbar-path' : 'export-topbar-path is-empty'}
          text={preferences.directory || '选择保存位置…'} />
        <span className="export-dir-action">{choosing ? '选择中…' : '更改'}</span>
      </button>
      <div className="export-topbar-item is-name-preference">
        <span className="export-topbar-label"><UserRound size={14} aria-hidden="true" />好友名称</span>
        <Select<ReportNamePreference> size="sm" label="好友名称显示方式" value={namePreference} options={REPORT_NAME_OPTIONS} minMenuWidth={132} onChange={updateReportNamePreference} />
      </div>
      <div className="export-topbar-item is-format">
        <span className="export-topbar-label"><FileOutput size={14} aria-hidden="true" />默认格式</span>
        <Select<string> size="sm" label="默认导出格式" value={preferences.format} options={FORMAT_OPTIONS} minMenuWidth={220} onChange={format => updateExportPreferences({ format })} />
      </div>
    </div>
    <Presence>{error && <MotionParagraph className="export-topbar-error" role="alert">{error} <ErrorLogExport /></MotionParagraph>}</Presence>
  </section>
}
