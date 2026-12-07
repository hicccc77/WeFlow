import { MotionBlock, Presence } from '../../../../components/ui/motion'
import { useId, useState, type ReactNode } from 'react'
import { Check, FileBox, Image, Mic, Smile, Video } from 'lucide-react'
import type { ChatExportCapabilities, ChatExportMediaKind, ChatExportMessageType } from '../../../../../../shared/chat-export-v2'
import { InfoHint } from '../../../../components/ui/tooltip/InfoHint'
import { MediaExportHint } from '../MediaExportHint'
import { EXPORT_MEDIA_KIND_LABELS, EXPORT_MESSAGE_TYPE_LABELS, exportReachableMediaKinds, exportTextOnly } from '../../export-center-model'
import type { ExportDraft } from '../../hooks/use-export-draft'

type TypeCounts = Partial<Record<ChatExportMessageType, number>>
type MessageMode = 'all' | 'text' | 'custom'

const count = (value: number | undefined) => value === undefined ? '' : value.toLocaleString('zh-CN')
const ICON = 15
const MEDIA_ICONS: Record<ChatExportMediaKind, ReactNode> = {
  image: <Image size={ICON} />, voice: <Mic size={ICON} />, video: <Video size={ICON} />, emoji: <Smile size={ICON} />, file: <FileBox size={ICON} />
}

/**
 * 导出内容 with compact segmented message modes and inline attachment toggle chips.
 */
export function ExportContentField({ draft, capabilities, typeCounts, imageKeyMissing = false, onConfigureImageKey }: {
  draft: ExportDraft; capabilities: ChatExportCapabilities | null; typeCounts: TypeCounts | null
  imageKeyMissing?: boolean; onConfigureImageKey?(): void
}) {
  const imageSelected = !capabilities ? draft.includeMedia : draft.mediaKinds.includes('image') && (!draft.messageTypes || draft.messageTypes.includes('image'))
  const imageKeyWarning = imageKeyMissing && imageSelected && <div className="export-image-key-warning" role="status">
    <span>尚未配置图片密钥，微信 4 加密图片将无法导出。</span>
    {onConfigureImageKey && <button type="button" className="export-content-link" onClick={onConfigureImageKey}>配置图片密钥</button>}
  </div>
  if (!capabilities) return <fieldset className="export-dialog-field">
    <legend>附件</legend>
    <label className="export-dialog-check">
      <input type="checkbox" checked={draft.includeMedia} onChange={event => draft.setIncludeMedia(event.target.checked)} />
      <span>同时保存可用的图片、语音等附件</span>
    </label>
    {imageKeyWarning}
    <MediaExportHint enabled={draft.includeMedia} />
  </fieldset>
  return <fieldset className="export-dialog-field">
    <legend>导出内容</legend>
    <div className="export-content">
      <MessageRow draft={draft} capabilities={capabilities} typeCounts={typeCounts} />
      <AttachmentRow draft={draft} capabilities={capabilities} typeCounts={typeCounts} imageKeyWarning={imageKeyWarning} />
    </div>
  </fieldset>
}

function MessageRow({ draft, capabilities, typeCounts }: { draft: ExportDraft; capabilities: ChatExportCapabilities; typeCounts: TypeCounts | null }) {
  const name = useId()
  const types = draft.messageTypes
  // 自定义 stays open while its ticks happen to match 全部 or 仅文本.
  const [customizing, setCustomizing] = useState(() => types !== null && !exportTextOnly(types))
  const mode: MessageMode = customizing ? 'custom' : types === null ? 'all' : exportTextOnly(types) ? 'text' : 'custom'
  const all = capabilities.messageTypes
  const chosen = new Set(types ?? all)
  const total = typeCounts ? all.reduce((sum, type) => sum + (typeCounts[type] ?? 0), 0) : undefined
  const tally = (value: number | undefined) => value === undefined ? undefined : `${count(value)} 条`
  const modes: readonly { id: MessageMode; label: string; detail?: string; pick(): void }[] = [
    { id: 'all', label: '全部消息', detail: tally(total), pick: () => { setCustomizing(false); draft.setMessageTypes(null) } },
    { id: 'text', label: '仅文本', detail: tally(typeCounts ? typeCounts.text ?? 0 : undefined), pick: () => { setCustomizing(false); draft.setMessageTypes(all.filter(type => type === 'text')) } },
    { id: 'custom', label: '按类型自选', pick: () => setCustomizing(true) }
  ]
  const toggle = (type: ChatExportMessageType) => {
    const next = all.filter(item => item === type ? !chosen.has(item) : chosen.has(item))
    draft.setMessageTypes(next.length === all.length ? null : next)
  }
  return <div className="export-content-row">
    <span className="export-content-label" id={`${name}-label`}>消息</span>
    <div className="export-content-body">
      <div className="export-dialog-segments is-modes" role="radiogroup" aria-labelledby={`${name}-label`}>
        {modes.map(item => <label key={item.id} className={mode === item.id ? 'is-selected' : undefined}>
          <input type="radio" name={name} checked={mode === item.id} onChange={item.pick} />
          <span>{item.label}</span>
          {item.detail && <small>{item.detail}</small>}
        </label>)}
      </div>
      <Presence>{mode === 'custom' && <MotionBlock className="export-content-types">
        <div role="group" aria-label="要导出的消息类型">
          {all.map(type => <label key={type}>
            <input type="checkbox" checked={chosen.has(type)} onChange={() => toggle(type)} />
            <span>{EXPORT_MESSAGE_TYPE_LABELS[type]}</span>
            {typeCounts && <small>{count(typeCounts[type] ?? 0)}</small>}
          </label>)}
        </div>
        <button type="button" className="export-content-link" onClick={() => draft.setMessageTypes(types === null ? [] : null)}>
          {types === null ? '全不选' : '全选'}
        </button>
      </MotionBlock>}</Presence>
      {types?.length === 0 && <p className="export-dialog-hint is-warning" role="alert">请至少选择一类消息。</p>}
    </div>
  </div>
}

function AttachmentRow({ draft, capabilities, typeCounts, imageKeyWarning }: {
  draft: ExportDraft; capabilities: ChatExportCapabilities; typeCounts: TypeCounts | null; imageKeyWarning?: ReactNode
}) {
  const name = useId()
  const reachable = exportReachableMediaKinds(capabilities.mediaKinds, draft.messageTypes)
  const kinds = new Set(draft.mediaKinds)
  const voiceIncluded = !draft.messageTypes || draft.messageTypes.includes('voice')
  return <div className="export-content-row">
    <span className="export-content-label" id={`${name}-label`}>
      附件
      <InfoHint label="附件">勾选的类型把原文件存到每个会话的 media 文件夹；不勾选的只在文档里留下消息记录。</InfoHint>
    </span>
    <div className="export-content-body">
      {reachable.length ? <div className="export-media-strip" role="group" aria-labelledby={`${name}-label`}>
        {reachable.map(kind => {
          const active = kinds.has(kind)
          const total = typeCounts ? count(typeCounts[kind] ?? 0) : ''
          return <label key={kind} className={active ? 'export-media-chip is-selected' : 'export-media-chip'}>
            <input type="checkbox" checked={active}
              onChange={() => draft.setMediaKinds(active ? draft.mediaKinds.filter(item => item !== kind) : [...draft.mediaKinds, kind])} />
            <span className="export-media-chip-icon" aria-hidden="true">{MEDIA_ICONS[kind]}</span>
            <span>{EXPORT_MEDIA_KIND_LABELS[kind]}</span>
            {total && <small>{total}</small>}
            <span className="export-media-chip-tick" aria-hidden="true"><Check size={11} strokeWidth={3} /></span>
          </label>
        })}
      </div> : <p className="export-content-empty">所选消息没有附件。</p>}
      {imageKeyWarning}
      {capabilities.voiceTranscripts && voiceIncluded && <div className="export-content-inline">
        <label className="export-dialog-check">
          <input type="checkbox" checked={draft.voiceTranscripts} onChange={event => draft.setVoiceTranscripts(event.target.checked)} />
          <span>语音附带已有转写文字</span>
        </label>
        <InfoHint label="语音转写">只用微信已保存的转写和本机模型已转好的结果，不会新发起识别。</InfoHint>
      </div>}
    </div>
  </div>
}
