import { ErrorLogExport } from './ErrorLogExport'
import { MotionBlock, Presence, MotionParagraph } from './ui/motion'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import type { WeFlowLiteAccount, BackendStatus } from '../../../shared/bridge'
import type { AccountDataSourceDetection } from '../../../shared/account-discovery'
import { detectedAccountChoices, savedAccountChoices } from '../onboarding-accounts'
import { connectOnboardingAccount, onboardingConnectionPhaseText } from '../onboarding-connection'
import { autoDatabaseKeyCopy, databaseKeyAcquisitionSeconds } from '../database-key-copy'
import { startDatabaseKeyProgressPoll } from '../database-key-progress'
import { diagnose, isSecurityCheckError, publicDiagnosticCode } from '../diagnostics'
import { OnboardingAccountIdentity, OnboardingAccountList, accountOption, accountValue } from './OnboardingAccountChoice'
import { OnboardingPrivacyConsent } from './OnboardingPrivacyConsent'
import { ImageMediaSettings } from '../features/settings/components/ImageMediaSettings'
import type { ImageMediaSettingsState } from '../image-media-settings'
import { Select } from './ui/select/Select'
import { confirmAction } from './ui/confirm/confirm-store'
import '../features/settings/settings.css'
import './setup.css'
import { canCompleteOnboarding, loadOnboardingState, verifyOnboardingAccount, saveOnboardingState, type OnboardingProbe } from '../onboarding'

type Props = { status?: BackendStatus; loading?: boolean; onComplete(): void; onCancel?(): void }
type SourcePanel = 'directory' | 'saved' | 'key'

// Connect data first, then offer image setup without making images a gate.
export function OnboardingWizard({ onComplete, onCancel }: Props) {
  const [state, setState] = useState(() => loadOnboardingState())
  const [detection, setDetection] = useState<AccountDataSourceDetection | null>(null)
  const [accounts, setAccounts] = useState<WeFlowLiteAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [sourcePanel, setSourcePanel] = useState<SourcePanel | null>(null)
  const manual = sourcePanel === 'key'
  const [key, setKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [probe, setProbe] = useState<OnboardingProbe | null>(null)
  const [busy, setBusy] = useState('')
  const [busySeconds, setBusySeconds] = useState(0)
  const [error, setError] = useState('')
  const [runtimeReady, setRuntimeReady] = useState(false)
  const [copyNotice, setCopyNotice] = useState('')
  const [removalNotice, setRemovalNotice] = useState('')
  const [imageState, setImageState] = useState<ImageMediaSettingsState | null>(null)
  const busyRef = useRef(false)
  const alive = useRef(true)
  const started = useRef(false)
  const connected = canCompleteOnboarding(probe)
  // Passive initial image-status probing must not gate entering the workspace
  // or changing accounts; only active image-key mutations hold wizard controls.
  const imageBusy = Boolean(imageState?.operation && imageState.operation !== 'status')
  const imageConfigured = imageState?.accountId === probe?.selectedAccount?.id && imageState?.status?.enabled === true

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    const setSetupMode = window.weflowLite.windowChrome?.setSetupMode
    if (!setSetupMode) return
    void setSetupMode(true).catch(() => undefined)
    return () => { void setSetupMode(false).catch(() => undefined) }
  }, [])
  useEffect(() => { saveOnboardingState(state) }, [state])
  const running = Boolean(busy)
  useEffect(() => {
    if (!running) return
    const start = performance.now()
    setBusySeconds(0)
    const timer = setInterval(() => setBusySeconds(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [running])

  async function run(label: string, work: () => Promise<void>) {
    if (busyRef.current || imageBusy) return
    busyRef.current = true
    setBusy(label); setError(''); setCopyNotice('')
    try { await work() }
    catch (reason) { if (alive.current) setError(publicDiagnosticCode(reason instanceof Error ? reason.message : 'ONBOARDING_OPERATION_FAILED')) }
    finally { busyRef.current = false; if (alive.current) setBusy('') }
  }

  function changeSource(path: string, id = '') {
    setState(current => ({ ...current, manualPath: path, dataSourceMode: path ? 'manual-path' : 'realtime-readonly' }))
    setAccountId(id); setKey(''); setShowKey(false); setProbe(null); setImageState(null); setError('')
  }

  async function detect() {
    await run('正在检查连接服务并查找账号…', async () => {
      const runtime = await window.weflowLite.system.retryBackend()
      if (!alive.current) return
      setRuntimeReady(runtime.state === 'ready')
      if (runtime.state !== 'ready') throw new Error(runtime.errorCode || 'ENGINE_NOT_STARTED')
      const [found, saved] = await Promise.all([window.weflowLite.accounts.detectDataSources?.(), window.weflowLite.accounts.list()])
      if (!alive.current) return
      setDetection(found ?? null); setAccounts(saved)
      // Multiple accounts remain an explicit choice. Global config identity
      // and a directory name are not proof of a readable database account.
      if (!state.manualPath && !accountId && found?.candidates.length === 1) changeSource(found.candidates[0].path)
    })
  }
  useEffect(() => {
    if (state.privacyAccepted && !started.current) { started.current = true; void detect() }
  }, [state.privacyAccepted])

  async function chooseDirectory() {
    await run('等待选择目录…', async () => {
      if (!window.weflowLite.accounts.chooseDatabaseDirectory) throw new Error('SOURCE_DIRECTORY_CHOOSER_UNAVAILABLE')
      const selected = await window.weflowLite.accounts.chooseDatabaseDirectory()
      if (!alive.current || !selected || selected.canceled) return
      if (selected.detection) setDetection(selected.detection)
      if (selected.path) { changeSource(selected.path); setSourcePanel(null) }
    })
  }

  async function resumeRemoval(account: WeFlowLiteAccount) {
    const confirmed = await confirmAction({ title: `继续移除“${account.displayName || account.subjectId}”？`,
      message: '上一次移除没有完成。将继续处理 WeFlow-Lite 的账号登记，微信里的聊天数据不会被删除。',
      confirmLabel: '继续移除', tone: 'danger' })
    if (!confirmed || !alive.current) return
    await run('正在处理账号移除…', async () => {
      const result = await window.weflowLite.accounts.remove(account.id)
      const saved = await window.weflowLite.accounts.list()
      if (!alive.current) return
      setAccounts(saved)
      if (result.removed) { setAccountId(''); setProbe(null); setRemovalNotice('账号已移除，可以重新连接。') }
    })
  }

  async function connect(forceAcquire = false) {
    if (!state.privacyAccepted) return
    await run(manual && !forceAcquire ? '正在验证密钥并读取数据…' : keyCopy.busy, async () => {
      setProbe(null)
      setImageState(null)
      const account = await connectOnboardingAccount({
        sourceLocationId: state.manualPath.trim(), accountId: accountId || undefined,
        mode: manual && !forceAcquire ? 'manual' : 'auto', databaseKeyHex: manual && !forceAcquire ? key : undefined,
        forceAcquire, onPhase: phase => { if (alive.current) setBusy(onboardingConnectionPhaseText(phase)) },
        acquireTimeoutSeconds: databaseKeyAcquisitionSeconds(platform, 120),
        acquisitionProgress: id => startDatabaseKeyProgressPoll(id, window.weflowLite.accounts, platform, label => { if (alive.current) setBusy(label) })
      }, window.weflowLite.accounts)
      if (!alive.current) return
      setKey(''); setShowKey(false); setSourcePanel(null)
      setBusy('正在确认当前账号的连接状态…')
      const result = await verifyOnboardingAccount(account.id)
      if (!alive.current) return
      setProbe(result)
      const failed = result.errors['account-open'] ?? result.errors['database-key'] ?? result.errors.accounts ?? result.errors.backend
      if (!result.verification.accountRead || failed) throw new Error(failed || 'ACCOUNT_READ_NOT_VERIFIED')
      if (!canCompleteOnboarding(result)) throw new Error('ONBOARDING_ACCOUNT_SELECTION_UNCONFIRMED')
      setState(current => ({ ...current, lastProbeAtUnixMs: Date.now() }))
    })
  }

  function complete() {
    if (busyRef.current || imageBusy || !connected) return
    saveOnboardingState({ ...state, imageKeyEnabled: imageConfigured, completed: true, step: 'readiness' })
    onComplete()
  }
  const candidates = detection?.candidates ?? []
  const detected = detectedAccountChoices(candidates)
  const saved = savedAccountChoices(accounts, candidates)
  const platform = window.weflowLite.windowChrome?.platform
  const keyCopy = autoDatabaseKeyCopy(platform)
  const controlsBusy = Boolean(busy) || imageBusy
  const selectedDetected = detected.find(item => item.value === state.manualPath)
  const selectedSaved = saved.find(item => item.value === accountId)
  const selectedSource = selectedDetected ?? selectedSaved
  const accountName = probe?.selectedAccount?.displayName || selectedSource?.name || probe?.selectedAccount?.subjectId || ''
  const accountDetail = probe?.selectedAccount?.subjectId !== accountName ? probe?.selectedAccount?.subjectId : undefined
  const connectDisabled = controlsBusy || !runtimeReady || !state.privacyAccepted
    || !state.manualPath.trim() && !accountId || manual && !/^[0-9a-fA-F]{64}$/.test(key)

  function toggleSourcePanel(next: SourcePanel) {
    if (controlsBusy) return
    setSourcePanel(current => current === next ? null : next)
    setKey(''); setShowKey(false)
    if (next === 'key' || manual) { setProbe(null); setImageState(null) }
  }

  function changeAccount() {
    if (controlsBusy) return
    setProbe(null); setImageState(null); setSourcePanel(null); setKey(''); setShowKey(false); setError('')
  }

  const directoryField = <div className="setup-field">
    <label htmlFor="setup-source-path">微信数据目录</label>
    <div className="setup-path"><input id="setup-source-path" value={state.manualPath} onChange={event => { changeSource(event.target.value); setSourcePanel('directory') }} placeholder="包含 db_storage 的账号目录" spellCheck={false} aria-describedby="setup-directory-help" /><button type="button" onClick={() => void chooseDirectory()}>选择目录</button></div>
    <p className="setup-note" id="setup-directory-help">微信 → 设置 → 存储位置，选择含 db_storage 的账号目录。</p>
  </div>
  return <section className="setup-screen" aria-label="WeFlow-Lite 首次设置">
    <div className="setup-window">
      <header className="setup-header"><span>{onCancel ? '添加账号' : '首次设置'}</span></header>
      <div className="setup-content" data-connected={connected}>
        <section className="setup-section setup-primary" aria-labelledby="setup-account-title">
          <div className="setup-section-heading">
            <h1 id="setup-account-title">{connected ? '微信账号' : '连接微信'}</h1>
            {!connected && <p>{manual ? '选择账号目录，输入数据库密钥。' : keyCopy.intro}</p>}
          </div>
          <div className="setup-section-content">
            {connected ? <div className="setup-connected-account">
              <OnboardingAccountIdentity name={accountName} detail={accountDetail} avatar={selectedSource?.avatar} />
              <button className="setup-text-button setup-change-account" type="button" disabled={controlsBusy} onClick={changeAccount}>更换账号</button>
            </div> : <>
              <Presence>{!state.privacyAccepted && <MotionBlock className="setup-privacy">
                <OnboardingPrivacyConsent disabled={controlsBusy} checked={state.privacyAccepted}
                  onChange={privacyAccepted => setState(current => ({ ...current, privacyAccepted }))} />
              </MotionBlock>}</Presence>
              {keyCopy.steps && !manual && <ol className="setup-note setup-platform-steps" aria-label="macOS 连接步骤">{keyCopy.steps.map(text => <li key={text}>{text}</li>)}</ol>}
              {!runtimeReady && state.privacyAccepted && !busy && !error && <p role="status">连接服务尚未就绪。</p>}
              {runtimeReady && <fieldset className="setup-form" disabled={!state.privacyAccepted || controlsBusy}>
                <div className="setup-field">
                  <div className="setup-source-heading"><span>检测到的账号</span><button type="button" className="setup-text-button" onClick={() => void detect()}>重新检测</button></div>
                  {detected.length > 0 ? <OnboardingAccountList choices={detected}
                    value={selectedDetected?.value ?? null}
                    onChange={path => { changeSource(path); setSourcePanel(null) }} />
                    : <p className="setup-note">未检测到账号，请选择数据目录。</p>}
                </div>
                {!selectedSource && directoryField}
                <div className="setup-source-options" aria-label="其他连接方式">
                  {selectedSource && <button type="button" className="setup-option-toggle" aria-expanded={sourcePanel === 'directory'} aria-controls={sourcePanel === 'directory' ? 'setup-source-panel' : undefined} onClick={() => toggleSourcePanel('directory')}>其他目录<ChevronDown size={13} aria-hidden="true" /></button>}
                  {saved.length > 0 && <button type="button" className="setup-option-toggle" aria-expanded={sourcePanel === 'saved'} aria-controls={sourcePanel === 'saved' ? 'setup-source-panel' : undefined} onClick={() => toggleSourcePanel('saved')}>已添加账号<ChevronDown size={13} aria-hidden="true" /></button>}
                  <button type="button" className="setup-option-toggle" aria-expanded={manual} aria-controls={manual ? 'setup-source-panel' : undefined} onClick={() => toggleSourcePanel('key')}>输入密钥<ChevronDown size={13} aria-hidden="true" /></button>
                </div>
                <Presence>{(sourcePanel === 'saved' || manual || sourcePanel === 'directory' && selectedSource) && <MotionBlock className="setup-source-panel" id="setup-source-panel">
                  {sourcePanel === 'directory' && selectedSource && directoryField}
                  {sourcePanel === 'saved' && <div className="setup-field"><span>已添加的账号</span><Select<string> fullWidth label="已添加的账号" value={accountId}
                    options={[{ value: '', label: '使用检测到的账号', dividerAfter: true }, ...saved.map(accountOption)]} renderValue={accountValue(saved)}
                    onChange={id => changeSource('', id)} /></div>}
                  {manual && <div className="setup-field"><label htmlFor="setup-database-key">数据库密钥</label>
                    <div className="setup-path"><input id="setup-database-key" type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder="64 位十六进制密钥" value={key} onChange={event => setKey(event.target.value)} aria-describedby="database-key-help" aria-invalid={Boolean(key) && !/^[0-9a-fA-F]{64}$/.test(key)} /><button type="button" aria-pressed={showKey} onClick={() => setShowKey(current => !current)}>{showKey ? '隐藏' : '显示'}</button></div>
                    <p id="database-key-help" className="setup-note" role="status">{key && !/^[0-9a-fA-F]{64}$/.test(key) ? '需要完整的 64 个十六进制字符，不含空格或 0x 前缀。' : '自动获取失败时，可在此输入已有密钥。'}</p>
                  </div>}
                </MotionBlock>}</Presence>
              </fieldset>}
            </>}
            <Presence>{busy && <MotionParagraph className="setup-progress" role="status"><LoaderCircle size={16} className="spin" /><span>{busy}</span>{busySeconds >= 3 && <span className="setup-elapsed">{busySeconds} 秒</span>}</MotionParagraph>}</Presence>
            {error && <><SetupError code={error} />{!isSecurityCheckError(error) && <><div className="setup-source-actions"><button className="setup-button" type="button" disabled={controlsBusy} onClick={() => void detect()}>{runtimeReady ? '重新检测连接' : '重试启动连接服务'}</button><button className="setup-button" type="button" onClick={() => {
              void navigator.clipboard.writeText(publicDiagnosticCode(error)).then(() => setCopyNotice('错误码已复制。'), () => setCopyNotice('复制失败，请展开错误详情手动复制。'))
            }}>复制错误码</button></div>{copyNotice && <p role="status">{copyNotice}</p>}</>}</>}
            {error && /^(?:ACCOUNT_KEY_REQUIRED|ACCOUNT_DATABASE_KEY_REQUIRED|ACCOUNT_NATIVE_OPEN_KEY_REJECTED|NATIVE_WCDB_OPEN_KEY_REJECTED)$/.test(error) && <div className="setup-source-actions"><button className="setup-button" type="button" disabled={controlsBusy} onClick={() => void connect(true)}>重新获取数据库密钥</button></div>}
            {removalNotice && <p className="setup-note" role="status">{removalNotice}</p>}
            {accounts.filter(account => account.removalPending).map(account => <div key={account.id} className="setup-source-panel">
                <p className="setup-note" role="status">“{account.displayName || account.subjectId}”的上一次移除尚未完成。可以继续移除，或选择其他账号连接。</p>
                <button className="setup-button" type="button" disabled={controlsBusy} onClick={() => void resumeRemoval(account)}>继续移除</button>
            </div>)}
            <footer className="setup-footer">
              <button className="setup-button primary" data-setup-action="primary" type="button" disabled={connected ? controlsBusy : connectDisabled} onClick={() => { if (connected) complete(); else void connect() }}>{busy ? '连接中…' : connected ? '进入 WeFlow-Lite' : manual ? '验证并连接' : '连接微信'}</button>
              {onCancel && <button className="setup-button quiet" type="button" disabled={controlsBusy} onClick={() => onCancel?.()}>返回应用</button>}
            </footer>
          </div>
        </section>
        <aside className="setup-preferences" aria-label="图片密钥">
          <div className="setup-preferences-body" inert={!connected} aria-hidden={!connected}>
            <section className="setup-section" aria-labelledby="setup-image-title">
              <div className="setup-section-heading"><h2 id="setup-image-title">图片密钥</h2><span className="setup-optional">可暂时跳过</span></div>
              <div className="setup-section-content">
                {connected ? <fieldset className="setup-embedded setup-image-settings settings-content" disabled={Boolean(busy)}>
                  <ImageMediaSettings embedded key={probe?.selectedAccount?.id} accountId={probe?.selectedAccount?.id ?? ''} onStateChange={setImageState} />
                </fieldset> : <div className="setup-preferences-preview"><div className="setup-preview-actions"><span>自动获取</span><span>手动输入</span></div><div className="setup-preview-line" /></div>}
              </div>
            </section>
          </div>
          <div className="setup-preferences-veil" aria-hidden="true" />
        </aside>
      </div>
    </div>
  </section>
}

function SetupError({ code: input }: { code: string }) {
  const code = publicDiagnosticCode(input)
  if (isSecurityCheckError(code)) {
    return <div className="setup-error" role="alert"><strong>环境异常</strong><ErrorLogExport error={code} /></div>
  }
  const local: Record<string, string> = {
    ONBOARDING_ACCOUNT_SELECTION_REQUIRED: '这个目录包含多个账号，请选择具体的账号目录后重试。',
    ONBOARDING_SOURCE_ACCOUNT_MISMATCH: '账号与目录不匹配，请重新选择当前账号的目录。',
    ONBOARDING_ACCOUNT_NOT_FOUND: '没有找到该账号，请重新选择数据目录。',
    ONBOARDING_ACCOUNT_NOT_OPEN: '账号尚未打开，请重试连接。',
    ONBOARDING_ACCOUNT_SELECTION_UNCONFIRMED: '当前账号选择尚未确认，请重新连接所选账号。',
    ONBOARDING_DATABASE_KEY_NOT_VERIFIED: '密钥尚未通过验证，请重试或手动输入。',
    ONBOARDING_ACCOUNT_RESPONSE_MISMATCH: '连接结果与所选账号不一致，请重新选择目录。',
    ONBOARDING_ACCOUNT_RESPONSE_INVALID: '连接结果格式异常，请检查本机组件。',
    LITE_ENGINE_REBUILD_REQUIRED: '当前运行包包含旧版引擎。请从 Lite 仓库运行 npm run dev:new 重建后再连接。',
    ACCOUNT_READ_NOT_VERIFIED: '数据库已打开，但读取尚未完成。请重试连接。'
  }
  const diagnosis = diagnose(code)
  return <div className="setup-error" role="alert"><strong>{local[code] || diagnosis.title}</strong><p>{local[code] ? '在上方调整选择，再点击连接。' : diagnosis.action}</p><details><summary>错误详情</summary><code>{code}</code></details> <ErrorLogExport /></div>
}
