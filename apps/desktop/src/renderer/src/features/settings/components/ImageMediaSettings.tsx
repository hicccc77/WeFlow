import { MotionForm, Presence } from '../../../components/ui/motion'
import { type StatusTone } from '../../../components/ui/status-chip'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { isSecurityCheckError } from '../../../diagnostics'
import { ImageMediaSettingsController, imageMediaPresentation, imageMediaQueryKeys, safeImageMediaCode, type ImageMediaSettingsState } from '../../../image-media-settings'
import { parseImageKeyInput } from '../../../workspace-settings'
import { StatusChip } from '../../../components/ui/status-chip'
import { ActionButton } from '../ui/ActionButton'
import { SettingsDisclosure } from '../ui/SettingsDisclosure'
import { SettingsGroup, SettingsRow } from '../ui/SettingsGroup'

const EMPTY: ImageMediaSettingsState = { accountId: '', status: null, operation: null, errorCode: '' }
const IMAGE_TONES: Record<ReturnType<typeof imageMediaPresentation>['tone'], StatusTone> = { ready: 'success', pending: 'warning', error: 'danger', neutral: 'neutral' }

/** 图片密钥 of one account: automatic acquisition, a manual fallback and a sample check. Setup reuses it. */
export function ImageMediaSettings({ accountId, onStateChange, embedded = false }: { accountId: string; onStateChange?(state: ImageMediaSettingsState): void; embedded?: boolean }) {
  const client = useQueryClient()
  const [result, setResult] = useState<ImageMediaSettingsState>(EMPTY)
  const [manualOpen, setManualOpen] = useState(false)
  const [automaticAttempted, setAutomaticAttempted] = useState(false)
  const [xorKey, setXorKey] = useState('')
  const [aesKeyHex, setAesKeyHex] = useState('')
  const previousOperation = useRef<ImageMediaSettingsState['operation']>(null)
  const onStateChangeRef = useRef(onStateChange)
  onStateChangeRef.current = onStateChange
  const controller = useMemo(() => new ImageMediaSettingsController(window.weflowLite.media, state => {
    if (previousOperation.current === 'manual' && state.operation === null && !state.errorCode && state.status?.enabled && !state.status.errorCode) {
      setXorKey(''); setAesKeyHex('')
    }
    previousOperation.current = state.operation
    setResult(state)
    onStateChangeRef.current?.(state)
  }, (scope, cleared) => {
    // Reset successful empty results and previous failures as well as stale bytes.
    for (const queryKey of imageMediaQueryKeys(scope)) {
      if (cleared) void client.resetQueries({ queryKey }).catch(() => undefined)
      else void client.invalidateQueries({ queryKey, refetchType: 'active' }).catch(() => undefined)
    }
  }), [client])
  useEffect(() => {
    setAutomaticAttempted(false)
    setManualOpen(false); setXorKey(''); setAesKeyHex('')
    controller.selectAccount(accountId)
    void controller.run('status')
    return () => controller.dispose()
  }, [accountId, controller])
  const state = result.accountId === accountId ? result : { ...EMPTY, accountId }
  const busy = state.operation !== null
  const presentation = imageMediaPresentation(state)
  const status = state.status
  const diagnosticCode = state.errorCode || (status?.errorCode ? safeImageMediaCode(status.errorCode) : '')
  const parsed = parseImageKeyInput(xorKey, aesKeyHex)
  const submit = () => {
    const input = parseImageKeyInput(xorKey, aesKeyHex)
    if (!input || busy || !accountId) return
    void controller.run('manual', input)
  }
  const ready = presentation.tone === 'ready'
  // The user-triggered process scan after 自动获取 misses. Offer it where a
  // scanner exists and the key is not already verified-usable.
  const showMemory = status?.memoryScanSupported === true && !(status.verified && status.enabled && status.usable)
    && (!embedded || automaticAttempted || presentation.tone === 'error' || status.automaticSupported === false)
  const showSummary = !embedded || busy || Boolean(status?.enabled) || presentation.tone === 'error'
  const showDescription = showSummary || status?.automaticSupported === false || showMemory && state.operation !== 'memory'
  return <SettingsGroup title={embedded ? undefined : '图片密钥'} label="图片密钥" busy={busy} className="media-setting-section"

    actions={!embedded && !ready && <StatusChip tone={IMAGE_TONES[presentation.tone]}>{presentation.label}</StatusChip>}>
    <SettingsRow title={embedded ? null : '聊天图片解密'} stacked={embedded}
      description={ready ? embedded ? <span role="status">图片样本验证成功</span> : undefined : showDescription ? <>
        {showSummary && <span role={presentation.tone === 'error' ? 'alert' : 'status'} aria-live="polite">{presentation.summary}</span>}
        {status?.automaticSupported === false && <> 当前环境不支持自动获取，可以手动输入。</>}
        {showMemory && state.operation !== 'memory' && <> 内存扫描时，请在微信中打开几张图片。</>}
      </> : undefined}
      control={<>
        <ActionButton variant={ready ? 'secondary' : 'primary'} busy={state.operation === 'auto'} disabled={!accountId || busy || status?.automaticSupported === false}
          onClick={() => { setAutomaticAttempted(true); setAesKeyHex(''); setXorKey(''); void controller.run('auto') }}>{state.operation === 'auto' ? '获取中…' : '自动获取'}</ActionButton>
        {showMemory && <ActionButton busy={state.operation === 'memory'} disabled={!accountId || busy}
          onClick={() => { setAesKeyHex(''); setXorKey(''); void controller.run('memory') }}>{state.operation === 'memory' ? '扫描中…' : '内存扫描'}</ActionButton>}
        {(!embedded || status?.enabled || presentation.tone === 'error') && <ActionButton variant={embedded ? 'ghost' : 'secondary'} busy={state.operation === 'verify'} disabled={!accountId || busy} onClick={() => { void controller.run('verify') }}>{state.operation === 'verify' ? '检测中…' : '重新检测'}</ActionButton>}
        <ActionButton variant="ghost" aria-expanded={manualOpen} disabled={!accountId || busy} onClick={() => { setManualOpen(value => !value); setAesKeyHex(''); setXorKey('') }}>手动输入</ActionButton>
      </>}>
      <Presence>{manualOpen && result.accountId === accountId && <MotionForm className="st-form" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); submit() }}>
        <div className="st-fields">
          <label className="st-field"><span className="st-field-label">XOR 密钥</span>
            <input className="st-input" data-mono="true" type="password" placeholder="例如 0x5C" value={xorKey}
              onChange={event => setXorKey(event.target.value)} disabled={busy} autoComplete="new-password" spellCheck={false} />
            <p className="st-field-hint">十六进制，写 0x5C 或 5C 都可以。</p>
          </label>
          <label className="st-field is-wide"><span className="st-field-label">AES 密钥</span>
            <input className="st-input" data-mono="true" type="password" placeholder="16 个字符" value={aesKeyHex}
              onChange={event => setAesKeyHex(event.target.value)} disabled={busy} autoComplete="new-password" spellCheck={false}
              aria-invalid={(xorKey || aesKeyHex) && !parsed ? true : undefined} />
            {(xorKey || aesKeyHex) && !parsed
              ? <p className="st-field-error" role="status">格式还不完整或不正确。XOR 是 1–2 位十六进制，AES 是 16 个字符。</p>
              : <p className="st-field-hint">只在自动获取失败时填写。保存后点“重新检测”验证；失败时可以直接修改。</p>}
          </label>
        </div>
        <div className="st-form-actions">
          <ActionButton type="submit" variant="primary" busy={state.operation === 'manual'} disabled={busy || !accountId || !parsed}>{state.operation === 'manual' ? '保存中…' : '保存设置'}</ActionButton>
          <ActionButton variant="ghost" disabled={busy} onClick={() => { setManualOpen(false); setAesKeyHex(''); setXorKey('') }}>取消</ActionButton>
        </div>
      </MotionForm>}</Presence>
    </SettingsRow>
    <div className="st-card-section"><SettingsDisclosure label="检测详情">{() => <>
      <dl className="st-kv">
        <dt>密钥</dt><dd>{status ? status.enabled ? '已保存' : '未设置' : '尚未读取'}</dd>
        <dt>图片样本</dt><dd>{status?.verified ? '验证成功' : '尚未验证'}</dd>
        {diagnosticCode && !isSecurityCheckError(diagnosticCode) && <><dt>状态代码</dt><dd className="st-mono">{diagnosticCode}</dd></>}
      </dl>
      {status?.enabled && <div><ActionButton size="sm" variant="danger" disabled={busy || !accountId}
        onClick={() => { setXorKey(''); setAesKeyHex(''); void controller.run('clear') }}>清除图片设置</ActionButton></div>}
    </>}</SettingsDisclosure></div>
  </SettingsGroup>
}
