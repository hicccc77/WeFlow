import { ErrorLogExport } from '../../../../components/ErrorLogExport'
import { useState, type ReactNode } from 'react'
import { FolderOpen } from 'lucide-react'
import { CHAT_EXPORT_FORMATS, CHAT_EXPORT_RETIRED_FORMATS } from '../../../../../../shared/chat-export-formats'
import { CHAT_EXPORT_CONFLICT_POLICIES, type ChatExportConflictPolicy, type ChatExportMediaKind } from '../../../../../../shared/chat-export-v2'
import { DateTimePicker } from '../../../../components/ui/date/DateTimePicker'
import { Select } from '../../../../components/ui/select/Select'
import { InfoHint } from '../../../../components/ui/tooltip/InfoHint'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { localScheduleTime, scheduleTimeFromLocal, workspaceWorkflowError } from '../../../../workspace-export-ux'
import { Segmented } from '../../../settings/ui/Segmented'
import { SettingsDisclosure } from '../../../settings/ui/SettingsDisclosure'
import { Switch } from '../../../settings/ui/Switch'
import { EXPORT_MEDIA_KIND_LABELS } from '../../export-center-model'
import { EXPORT_CONFLICT_HINTS, EXPORT_CONFLICT_LABELS, exportOptionSummary } from '../../export-options-model'
import { exportPreferences } from '../../export-preferences'
import type { ChatExportSchedulesState } from '../../hooks/use-chat-export-schedules'
import { useChatExportCapabilities } from '../../hooks/use-chat-export-capabilities'
import { ExportMoreOptions } from '../dialog/ExportMoreOptions'
import { ScheduleConversationPicker } from './ScheduleConversationPicker'
import {
  DAY_SECONDS, convertClassicPlan, joinInterval, rangeChoice, scheduleOptionChoices, scheduleOptionsPatch, splitInterval, stopChoice,
  withConversations, withOptions, withRange, withStop, type ScheduleRangeChoice, type ScheduleStopChoice
} from './schedule-plan-model'

const RANGES: readonly { value: ScheduleRangeChoice; label: string }[] = [
  { value: 'all', label: '全部历史' }, { value: 'recent', label: '最近一段时间' }, { value: 'since-last-success', label: '上次成功以来' }
]
const LOOKBACKS = [1, 3, 7, 30, 90, 365].map(days => ({ value: days * DAY_SECONDS, label: `最近 ${days} 天` }))
const STOPS: readonly { value: ScheduleStopChoice; label: string }[] = [
  { value: 'never', label: '一直执行' }, { value: 'until', label: '到指定时间' }, { value: 'runs', label: '成功若干次后' }
]

/**
 * One plan draft (WeFlow's 自动化导出): conversations, the first run and interval, the
 * range, content, where files go with the export options, and when it stops. Run now and
 * delete act on the saved plan, not on the draft.
 */
export function ScheduleEditor({ schedules }: { schedules: ChatExportSchedulesState }) {
  const { draft, existing, change, update, mutate } = schedules
  const capabilities = useChatExportCapabilities()
  const [choosing, setChoosing] = useState(false)
  const [pickError, setPickError] = useState('')
  if (!draft) return null
  const offered = new Set(capabilities?.options ?? [])
  const supported = offered.has('output-layout')
  const options = draft.options
  const chooseDirectory = async () => {
    if (choosing) return
    setChoosing(true); setPickError('')
    try {
      const path = await window.weflowLite.conversations.chooseExportDirectory()
      if (path) change(plan => withOptions(plan, { outputDirectory: path }))
    } catch (reason) { setPickError(workspaceWorkflowError(reason, 'export')) }
    finally { setChoosing(false) }
  }
  const actions = <div className="export-actions">
    <button type="button" className="export-primary" disabled={Boolean(options) && !supported} onClick={() => void mutate('save')}>保存计划</button>
    {existing && <><button type="button" onClick={() => void mutate('run')}>立即执行一次</button><button type="button" className="export-danger" onClick={() => void mutate('delete')}>删除计划</button></>}
  </div>
  const enabled = <Row label="启用">
    <div className="export-schedule-inline">
      <Switch label="启用计划" checked={draft.enabled} onChange={value => update({ enabled: value })} />
      <span className="export-hint">{draft.enabled ? '保存后按时执行' : '保存后暂停'}</span>
    </div>
  </Row>
  return <fieldset className="export-section export-schedule-editor" disabled={schedules.busy || schedules.uncertain}>
    <legend>{existing ? '编辑计划' : '新建计划'}</legend>
    {!options ? <>
      <div className="export-notice" role="status">
        <strong>旧版计划</strong>
        <p>这个计划导出到 WeFlow-Lite 的任务目录，仍按原设置执行。改为导出到自己的文件夹后，可以加入多个会话并使用新的导出选项。</p>
        <button type="button" onClick={() => change(plan => convertClassicPlan(plan, exportPreferences()))}>改为导出到我的文件夹</button>
      </div>
      {enabled}
      {actions}
    </> : <>
      {!supported && <p className="export-hint is-warning" role="status">当前数据组件不支持这些设置，请更新组件后再保存。</p>}
      <Row label="会话">
        <ScheduleConversationPicker accountId={draft.accountId} value={draft.conversationIds} onChange={ids => change(plan => withConversations(plan, ids))} />
      </Row>
      <Row label="执行时间">
        <div className="export-schedule-inline">
          <DateTimePicker label="首次执行时间" value={localScheduleTime(draft.nextRunUnixMs)} disabled={existing}
            onChange={value => update({ nextRunUnixMs: scheduleTimeFromLocal(value) })} />
          <IntervalField seconds={draft.intervalSeconds} onChange={intervalSeconds => update({ intervalSeconds })} />
        </div>
        {existing && <p className="export-hint">修改已保存的计划不会改变它的执行节奏。</p>}
      </Row>
      <Row label="导出范围">
        <div className="export-schedule-inline">
          <Segmented<ScheduleRangeChoice> label="导出范围" value={rangeChoice(draft)} options={RANGES} onChange={choice => change(plan => withRange(plan, choice))} />
          {rangeChoice(draft) === 'recent' && <Select<number> label="时间长度" size="sm" value={draft.lookbackSeconds}
            options={[...(LOOKBACKS.some(item => item.value === draft.lookbackSeconds) ? [] : [{ value: draft.lookbackSeconds, label: `最近 ${Math.round(draft.lookbackSeconds / 3600)} 小时` }]), ...LOOKBACKS]}
            onChange={lookbackSeconds => update({ lookbackSeconds })} />}
          {rangeChoice(draft) === 'since-last-success' && <InfoHint label="上次成功以来">第一次导出全部历史；之后每次只导出上次成功后的新消息，没有新消息的会话不导出，每次写入一个新文件夹。</InfoHint>}
        </div>
      </Row>
      <Row label="格式">
        <Select<string> label="导出格式" size="sm" value={draft.formats[0] ?? null} minMenuWidth={200}
          options={CHAT_EXPORT_FORMATS.filter(format => !CHAT_EXPORT_RETIRED_FORMATS.has(format.id) || draft.formats.includes(format.id))
            .map(format => ({ value: format.id, label: format.name, description: `.${format.extension}` }))}
          onChange={format => update({ formats: [format] })} />
      </Row>
      <Row label="附件">
        <div className="export-chip-options" role="group" aria-label="要保存的附件">
          {(capabilities?.mediaKinds ?? []).map(kind => <MediaChip key={kind} kind={kind} checked={options.mediaKinds.includes(kind)}
            onChange={checked => change(plan => withOptions(plan, { mediaKinds: checked ? [...options.mediaKinds, kind] : options.mediaKinds.filter(item => item !== kind) }))} />)}
          {capabilities?.voiceTranscripts && <label className={options.voiceTranscripts ? 'is-selected' : ''}>
            <input type="checkbox" checked={options.voiceTranscripts} onChange={event => change(plan => withOptions(plan, { voiceTranscripts: event.target.checked }))} />语音附带已有转写
          </label>}
        </div>
      </Row>
      <Row label="保存位置">
        <div className="export-dialog-location">
          <TruncatedText className={options.outputDirectory ? 'export-dialog-path' : 'export-dialog-path is-empty'} text={options.outputDirectory || '尚未选择保存位置'} />
          <button type="button" disabled={choosing} onClick={() => void chooseDirectory()}><FolderOpen size={16} aria-hidden="true" />{choosing ? '正在选择…' : '选择文件夹'}</button>
        </div>
        {pickError && <p className="export-hint is-warning" role="alert">{pickError} <ErrorLogExport /></p>}
        {rangeChoice(draft) === 'since-last-success'
          ? <p className="export-hint">每次执行在这里新建一个带时间的文件夹。</p>
          : <>
            <div className="export-schedule-inline">
              <span className="export-schedule-sublabel">写入方式</span>
              <Segmented label="写入方式" value={options.outputLayout} onChange={outputLayout => change(plan => withOptions(plan, { outputLayout }))}
                options={[{ value: 'fixed', label: '固定文件夹' }, { value: 'job-folder', label: '每次新建文件夹' }]} />
            </div>
            {options.outputLayout === 'fixed' && <>
              <div className="export-schedule-inline">
                <span className="export-schedule-sublabel">同名文件</span>
                <Segmented<ChatExportConflictPolicy> label="同名文件" value={options.conflictPolicy || 'incremental'}
                  options={CHAT_EXPORT_CONFLICT_POLICIES.map(policy => ({ value: policy, label: EXPORT_CONFLICT_LABELS[policy] }))}
                  onChange={conflictPolicy => change(plan => withOptions(plan, { conflictPolicy }))} />
              </div>
              <p className="export-hint">{EXPORT_CONFLICT_HINTS[options.conflictPolicy || 'incremental']}</p>
            </>}
          </>}
      </Row>
      <ExportMoreOptions draft={{
        options: scheduleOptionChoices(options), format: draft.formats[0] ?? '', offered, xlsxColumns: capabilities?.xlsxColumns ?? [],
        optionSummary: exportOptionSummary(scheduleOptionChoices(options), draft.formats[0] ?? '', capabilities),
        updateOptions: patch => change(plan => withOptions(plan, scheduleOptionsPatch(patch)))
      }} />
      <Row label="终止条件">
        <div className="export-schedule-inline">
          <Segmented<ScheduleStopChoice> label="终止条件" value={stopChoice(draft)} options={STOPS} onChange={choice => change(plan => withStop(plan, choice, Date.now()))} />
          {stopChoice(draft) === 'until' && <DateTimePicker label="终止时间" value={localScheduleTime(draft.stopAtUnixMs ?? '')}
            onChange={value => update({ stopAtUnixMs: scheduleTimeFromLocal(value) || null })} />}
          {stopChoice(draft) === 'runs' && <label className="export-schedule-number">
            <input type="number" min={1} max={100000} step={1} value={draft.maxRuns} aria-label="成功次数"
              onChange={event => update({ maxRuns: Math.max(1, Math.min(100000, Math.floor(Number(event.target.value) || 1))) })} />次
          </label>}
        </div>
        {existing && draft.successCount > 0 && <p className="export-hint">已成功 {draft.successCount} 次{draft.lastSuccessUnixMs ? `，最近一次覆盖到 ${new Date(Number(draft.lastSuccessUnixMs)).toLocaleString('zh-CN')}` : ''}。</p>}
      </Row>
      {enabled}
      {actions}
    </>}
    <SettingsDisclosure label="计划编号">{() => <p className="export-path">编号 {draft.scheduleId} · 版本 {draft.updatedAtUnixMs}</p>}</SettingsDisclosure>
  </fieldset>
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="export-schedule-row"><span className="export-schedule-label">{label}</span><div className="export-schedule-value">{children}</div></div>
}

function IntervalField({ seconds, onChange }: { seconds: number; onChange(seconds: number): void }) {
  const { days, hours } = splitInterval(seconds)
  return <span className="export-schedule-interval" role="group" aria-label="执行间隔">
    每
    <label className="export-schedule-number"><input type="number" min={0} max={31} step={1} value={days} aria-label="天"
      onChange={event => onChange(joinInterval(Number(event.target.value) || 0, hours))} />天</label>
    <label className="export-schedule-number"><input type="number" min={0} max={23} step={1} value={hours} aria-label="小时"
      onChange={event => onChange(joinInterval(days, Number(event.target.value) || 0))} />小时</label>
    执行一次
  </span>
}

function MediaChip({ kind, checked, onChange }: { kind: ChatExportMediaKind; checked: boolean; onChange(checked: boolean): void }) {
  return <label className={checked ? 'is-selected' : ''}>
    <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />{EXPORT_MEDIA_KIND_LABELS[kind]}
  </label>
}
