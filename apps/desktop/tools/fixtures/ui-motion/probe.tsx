import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { UNSAFE_PortalProvider } from 'react-aria'
import { AgentRecordsMenu } from '../../../src/renderer/src/features/agent/page/AgentRecordsMenu'
import { AgentModelSelector } from '../../../src/renderer/src/features/agent/page/AgentPromptToolbar'
import { AgentPrerequisiteDialog } from '../../../src/renderer/src/features/agent/components/AgentPrerequisiteDialog'
import type { WeFlowLiteVoiceModelReadiness } from '../../../src/shared/bridge'
import type { AgentConversationRecord } from '../../../src/renderer/src/features/agent/page/agent-types'
import { SettingsDisclosure } from '../../../src/renderer/src/features/settings/ui/SettingsDisclosure'
import { Disclosure } from '../../../src/renderer/src/features/chat/components/mutation/Disclosure'
import { RecordRow } from '../../../src/renderer/src/features/records/components/RecordRow'
import { Drawer } from '../../../src/renderer/src/components/ui/drawer'
import { ConfirmHost } from '../../../src/renderer/src/components/ui/confirm/ConfirmHost'
import { confirmAction } from '../../../src/renderer/src/components/ui/confirm/confirm-store'
import { MotionBlock, MotionLi, Presence, UiMotionScope } from '../../../src/renderer/src/components/ui/motion'
import { installUiMotion } from '../../../src/renderer/src/components/ui/motion-runtime'
import { PopoverLayer } from '../../../src/renderer/src/components/ui/overlay/PopoverLayer'
import { useAppendMotion, useAutoHeight } from '../../../src/renderer/src/components/ui/use-content-motion'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/features/agent/agent.css'
import '../../../src/renderer/src/features/settings/ui/settings-ui.css'
import '../../../src/renderer/src/features/chat/styles/mutation.css'
import '../../../src/renderer/src/features/records/records.css'
import '../../../src/renderer/src/features/moments/moments-panel.css'
import '../../../src/renderer/src/features/moments/moments.css'
import '../../../src/renderer/src/features/moments/moment-card.css'
import '../../../src/renderer/src/features/contacts/contact-profile.css'
import '../../../src/renderer/src/features/export/export.css'
import '../../../src/renderer/src/features/premium/premium.css'
import '../../../src/renderer/src/features/annual/annual.css'
import '../../../src/renderer/src/features/settings/components/theme-settings.css'
import '../../../src/renderer/src/components/voice-model-selector.css'
import '../../../src/renderer/src/components/ui/motion.css'
import './review.css'

const { ipcRenderer } = (window as unknown as { require(name: string): { ipcRenderer: { invoke(channel: string, name: string): Promise<void>; send(channel: string, result: unknown): void } } }).require('electron')
const scenario = new URLSearchParams(location.search).get('case') ?? 'light'
const modelMenu = scenario.startsWith('model-menu-')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const dark = scenario.includes('dark')
document.documentElement.dataset.theme = dark ? 'dark' : 'light'
const overlays = document.createElement('div'); overlays.className = 'agent-overlay-root'; overlays.dataset.mode = dark ? 'dark' : 'light'; document.body.append(overlays)
const dispose = installUiMotion(document)
let lazyReads = 0, clickCount = 0
let voiceConfigurations = 0
const inspections: { modelId: string; resolve(value: WeFlowLiteVoiceModelReadiness): void }[] = []
;(window as unknown as { weflowLite: unknown }).weflowLite = {
  agentChat: { session: async () => ({ contextId: 'motion-review' }), configureVoice: async () => { voiceConfigurations++ } },
  voice: { inspectModel: (modelId: string) => new Promise<WeFlowLiteVoiceModelReadiness>(resolve => inspections.push({ modelId, resolve })) },
}
const errors: string[] = [], checks: string[] = []
window.addEventListener('error', event => errors.push(event.error?.stack ?? event.message))
window.addEventListener('unhandledrejection', event => errors.push(String(event.reason?.stack ?? event.reason)))
let controls: { add(): void; scope(): void; toggleDrawer(): void; toggleRecord(): void; removeItem(): void; togglePopup(): void; toggleAnchored(): void; appendMessage(): void; prependMessage(): void; expandText(): void; openPreparation(): void; closePreparation(): void } | undefined
function Fixture() {
  const [records, setRecords] = useState<AgentConversationRecord[]>([
    { id: 'synthetic-a', title: '示例对话甲', updatedAt: 1800000000000 },
    { id: 'synthetic-b', title: '示例对话乙', updatedAt: 1799999000000 },
  ])
  const [history, setHistory] = useState(true), [scope, setScope] = useState('synthetic-account-a')
  const [drawer, setDrawer] = useState(false), [record, setRecord] = useState(false), [items, setItems] = useState([1, 2, 3]), [popup, setPopup] = useState(false)
  const [anchored, setAnchored] = useState(false), [messages, setMessages] = useState(['synthetic-message-a']), [expandedText, setExpandedText] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null), messageList = useRef<HTMLDivElement>(null), text = useRef<HTMLDivElement>(null)
  useAppendMotion(messageList, messages, scope, true)
  useAutoHeight(text, expandedText)
  controls = {
    add: () => setRecords(value => [{ id: 'synthetic-c', title: '新增示例对话', updatedAt: 1800001000000 }, ...value]),
    scope: () => setScope(value => value === 'synthetic-account-a' ? 'synthetic-account-b' : 'synthetic-account-a'),
    toggleDrawer: () => setDrawer(value => !value), toggleRecord: () => setRecord(value => !value),
    removeItem: () => setItems(value => value.filter(item => item !== 2)), togglePopup: () => setPopup(value => !value),
    toggleAnchored: () => setAnchored(value => !value), appendMessage: () => setMessages(value => [...value, `synthetic-message-${value.length}`]),
    prependMessage: () => setMessages(value => ['synthetic-message-old', ...value]), expandText: () => setExpandedText(value => !value),
    openPreparation: () => setPreparing(true), closePreparation: () => setPreparing(false),
  }
  return <UNSAFE_PortalProvider getContainer={() => overlays}><UiMotionScope value={scope}>
    <main className="review">
      <header><h1>WeFlow-Lite · 圆角与动画</h1><p>虚构资料 · {scenario}</p></header>
      <section className="review-controls agent-page" data-mode={dark ? 'dark' : 'light'}>
        <AgentRecordsMenu isOpen={history} onOpenChange={setHistory} records={records} loading={false} loaded selectedId="synthetic-a" onRetry={() => {}}
          onOpenRecord={() => setHistory(false)} onDeleteRecord={item => setRecords(value => value.filter(row => row.id !== item.id))}
          onRenameRecord={(item, title) => setRecords(value => value.map(row => row.id === item.id ? { ...row, title } : row))}
          onTogglePin={item => setRecords(value => [...value.map(row => row.id === item.id ? { ...row, pinned: !row.pinned } : row)].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))))} />
      </section>
      <div className="review-grid">
        <section className="review-card"><h2>设置与详情</h2>
          <SettingsDisclosure label="展开技术详情">{() => { lazyReads++; return <p>仅展开后创建此内容。</p> }}</SettingsDisclosure>
          <Disclosure summary="消息操作详情"><p>展开内容保留原有布局。</p><button onClick={() => { clickCount++ }}>示例操作</button></Disclosure>
          <ul className="records-list"><RecordRow leading="示" heading="示例记录" details={<p>展开后的字段与操作。</p>} open={record} onToggle={controls.toggleRecord} /></ul>
          <button id="press" className="st-btn" onClick={() => { clickCount++ }}>点击反馈</button>
          <button className="st-btn" onClick={controls.toggleDrawer}>打开工具栏</button>
        </section>
        <section className="review-card"><h2>列表与状态</h2><ul className="st-list"><Presence>{items.map(item => <MotionLi key={item}>虚构列表项 {item}<button onClick={() => setItems(value => value.filter(row => row !== item))}>移除</button></MotionLi>)}</Presence></ul>
          <button className="st-btn" onClick={controls.togglePopup}>切换筛选</button>
          <Presence>{popup && <MotionBlock id="popup" className="export-dialog-more-body"><button>示例筛选项</button><p>内容展开与收起</p></MotionBlock>}</Presence>
          <div className="st-notice">保存与运行状态</div>
          <button className="st-btn" ref={anchor} id="popover-anchor" onClick={controls.toggleAnchored}>锚定浮层</button>
          <Presence>{anchored && <PopoverLayer open anchor={anchor} label="虚构筛选" className="review-popover" onDismiss={controls.toggleAnchored}><button>选择示例</button></PopoverLayer>}</Presence>
          <div className="message-canvas" ref={messageList}>{messages.map(id => <div data-message-id={id} key={id}>虚构消息</div>)}<button id="chat-press">消息内操作</button></div>
          <div ref={text} id="auto-height" style={{ height: expandedText ? 96 : 32, background: 'var(--muted)', marginTop: 8 }}>可展开内容</div>
        </section>
        <section className="review-card"><h2>朋友圈与媒体</h2><button className="moments-friend-row is-selected">选中的示例好友</button><div className="moment-media-tile">媒体预览</div><div className="moment-interactions">示例互动区域</div></section>
        <section className="review-card"><h2>通讯录与资料</h2><button className="contact-group-tile">共同群聊示例</button><div className="contact-announcement">群公告说明</div><div className="records-banner">资料读取提示</div></section>
        <section className="review-card"><h2>导出与高级功能</h2><div className="export-table">会话选择外框</div><div className="pm-run">运行结果</div><div className="pm-step">当前步骤</div></section>
        <section className="review-card"><h2>外观、模型与报告</h2><button className="theme-option">主题选项</button><button className="voice-model-option">语音模型</button><div className="voice-runtime">模型运行环境</div><div className="annual-report-option">报告入口</div></section>
      </div>
      <Drawer title="示例工具栏" open={drawer} onClose={controls.toggleDrawer}><input placeholder="保留未保存输入" /><p>关闭后立即停止接收交互。</p></Drawer>
    </main><ConfirmHost />
    <Presence>{preparing && <AgentPrerequisiteDialog capability="voice-transcription" accountId="synthetic-account" contextId="motion-review" onCancel={controls.closePreparation} onClose={controls.closePreparation} />}</Presence>
  </UiMotionScope></UNSAFE_PortalProvider>
}
const modelChoices: { profile: string; model: string }[] = []
let modelManagement = 0
function ModelMenuFixture() {
  const [model, setModel] = useState('gpt-6.1-sol')
  const models = ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.1-terra', 'gpt-6-sol']
  return <UNSAFE_PortalProvider getContainer={() => overlays}>
    <main className="agent-page" data-mode={dark ? 'dark' : 'light'} style={{ display: 'flex', flexDirection: 'column', height: '100vh', padding: 24, alignItems: 'flex-end', justifyContent: scenario.includes('narrow') ? 'flex-start' : 'flex-end' }}>
      <AgentModelSelector activeId="synthetic-profile" loading={false} providers={[{ id: 'synthetic-provider', displayName: '示例供应商', models }]}
        profiles={[{ id: 'synthetic-profile', name: '示例配置', provider: 'synthetic-provider', model, models }]}
        onSelect={(profile, next) => { modelChoices.push({ profile, model: next }); setModel(next) }} onAdd={() => { modelManagement++ }} />
    </main>
  </UNSAFE_PortalProvider>
}
createRoot(document.getElementById('root')!).render(modelMenu ? <ModelMenuFixture /> : <Fixture />)
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
function assert(value: unknown, label: string) { if (!value) throw Error(label); checks.push(label) }
function element<T extends HTMLElement = HTMLElement>(selector: string) { const node = document.querySelector<T>(selector); if (!node) throw Error(`Missing ${selector}`); return node }
function button(prefix: string) { const node = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label]')].find(node => node.getAttribute('aria-label')?.startsWith(prefix)); if (!node) throw Error(`Missing button ${prefix}`); return node }
async function run() {
  await wait(600)
  assert(Boolean(controls), 'fixture-ready')
  assert(lazyReads === 0, 'closed-disclosure-does-not-read')
  assert(getComputedStyle(element('.agent-records-popover')).borderTopLeftRadius === '12px', 'history-radius-12')
  assert(getComputedStyle(element('.agent-records-row')).borderTopLeftRadius === '8px', 'history-row-radius-8')
  for (const selector of ['.moments-friend-row', '.moment-media-tile', '.contact-group-tile', '.st-notice']) assert(getComputedStyle(element(selector)).borderTopLeftRadius === '8px', `radius-8:${selector}`)
  for (const selector of ['.export-table', '.pm-run', '.voice-runtime', '.annual-report-option']) assert(getComputedStyle(element(selector)).borderTopLeftRadius === '12px', `radius-12:${selector}`)
  button('删除 示例对话甲').click(); await wait(65)
  assert(Boolean(document.querySelector('.agent-records-confirm')), 'history-confirm-visible')
  const confirmHeight = element('.agent-records-row .ui-reveal').getBoundingClientRect().height
  assert(confirmHeight > 0, 'history-confirm-expands')
  await wait(220)
  const titleBox = element('.agent-records-title').getBoundingClientRect(), confirmBox = element('.agent-records-confirm-content').getBoundingClientRect()
  if (confirmBox.top < titleBox.bottom) throw Error(`History overlap: ${JSON.stringify([...document.querySelectorAll<HTMLElement>('.agent-records-row:first-child, .agent-records-main, .agent-records-open, .agent-records-title, .agent-records-row > .ui-reveal, .agent-records-confirm, .agent-records-confirm-content')].map(node => { const css = getComputedStyle(node); return { class: node.className, box: node.getBoundingClientRect().toJSON(), display: css.display, position: css.position, flex: css.flex, transform: css.transform, style: node.getAttribute('style') } }))}`)
  checks.push('history-confirm-does-not-overlap-title')
  await ipcRenderer.invoke('motion:snapshot', 'history-confirm')
  element<HTMLButtonElement>('.agent-records-confirm button').click(); await wait(35)
  if (!reduced) assert(element('.agent-records-row .ui-reveal').inert, 'closing-confirm-inert')
  await wait(260); assert(!document.querySelector('.agent-records-confirm'), 'history-confirm-unmounted')
  button('重命名 示例对话甲').click(); await wait(220)
  assert(document.activeElement === element('.agent-records-edit input'), 'history-edit-focus')
  element<HTMLInputElement>('.agent-records-edit input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(220)
  controls!.add(); await wait(50)
  const added = [...document.querySelectorAll<HTMLElement>('.agent-records-row')].find(node => node.textContent?.includes('新增示例对话'))!
  assert(Boolean(added), 'history-item-added')
  if (!reduced) assert(Number(getComputedStyle(added).opacity) < 1, 'history-add-intermediate-frame')
  await wait(260); button('置顶 示例对话乙').click(); await wait(260)
  assert(element('.agent-records-row').textContent?.includes('示例对话乙'), 'history-pin-reorders')
  button('删除 新增示例对话').click(); await wait(220)
  const deleting = [...document.querySelectorAll<HTMLElement>('.agent-records-row')].find(node => node.textContent?.includes('新增示例对话'))!
  deleting.querySelectorAll<HTMLButtonElement>('.agent-records-confirm button')[1].click(); await wait(35)
  if (!reduced) assert(deleting.inert, 'history-delete-inert-during-exit')
  await wait(280); assert(!deleting.isConnected, 'history-delete-completes')
  button('对话记录').click(); await wait(260)
  element<HTMLButtonElement>('.st-disclosure > button').click(); await wait(80)
  assert(lazyReads === 1, 'disclosure-created-once-on-open')
  element<HTMLButtonElement>('.st-disclosure > button').click(); await wait(30)
  if (!reduced) assert(element('.st-disclosure .ui-reveal').inert, 'disclosure-inert-during-exit')
  await wait(260); assert(!document.querySelector('.st-disclosure-body'), 'disclosure-exit-completes')
  for (let i = 0; i < 4; i++) { element<HTMLButtonElement>('.st-disclosure > button').click(); await wait(25) }
  await wait(280); assert(!document.querySelector('.st-disclosure-body'), 'rapid-disclosure-toggle-settles')
  controls!.toggleRecord(); await wait(90); assert(element('.record-row-details').getBoundingClientRect().height > 0, 'record-details-reveal')
  controls!.toggleRecord(); await wait(260); assert(!document.querySelector('.record-row-details'), 'record-details-exit')
  controls!.toggleDrawer(); await wait(260); const drawer = element('.ui-drawer')
  assert(!drawer.inert && getComputedStyle(drawer).display !== 'none', 'drawer-opens')
  controls!.toggleDrawer(); await wait(25); assert(drawer.inert && drawer.hidden, 'drawer-closing-blocks-input')
  if (!reduced) assert(getComputedStyle(drawer).display !== 'none', 'drawer-retained-during-css-exit')
  await wait(280); assert(getComputedStyle(drawer).display === 'none', 'drawer-exit-completes')
  const press = element<HTMLButtonElement>('#press')
  press.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); await wait(70)
  if (!reduced) assert(Number(getComputedStyle(press).scale) < 1, 'press-has-visible-intermediate-frame')
  press.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); press.click(); await wait(220)
  assert(clickCount === 1, 'press-does-not-repeat-action')
  assert(getComputedStyle(press).scale === 'none' || Number(getComputedStyle(press).scale) === 1, 'press-restores-scale')
  const chatPress = element<HTMLButtonElement>('#chat-press')
  chatPress.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(65)
  if (!reduced) assert(Number(getComputedStyle(chatPress).scale) < 1, 'chat-buttons-have-keyboard-feedback')
  chatPress.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })); await wait(200)
  controls!.appendMessage(); await wait(50)
  if (!reduced) assert(Number(getComputedStyle(element('[data-message-id="synthetic-message-1"]')).opacity) < 1, 'only-appended-message-animates')
  await wait(220); controls!.prependMessage(); await wait(40)
  assert(element('[data-message-id="synthetic-message-old"]').getAnimations().length === 0, 'prepended-history-does-not-replay')
  controls!.expandText(); await wait(65)
  if (!reduced) assert(element('#auto-height').getBoundingClientRect().height < 96, 'text-height-has-intermediate-frame')
  await wait(240); assert(element('#auto-height').getBoundingClientRect().height === 96, 'text-height-settles')
  controls!.toggleAnchored(); await wait(220); assert(Boolean(document.querySelector('.review-popover')), 'anchored-popover-opens')
  controls!.toggleAnchored(); await wait(25)
  if (!reduced) assert(element('.review-popover').inert, 'parent-removed-popover-still-exits-inert')
  await wait(280); assert(!document.querySelector('.review-popover'), 'parent-removed-popover-exit-completes')
  const confirmation = confirmAction({ title: '虚构确认', message: '只验证动画，不执行操作。', tone: 'danger' })
  await wait(220); assert(document.activeElement === element('.ui-confirm footer button'), 'danger-confirm-focuses-cancel')
  element<HTMLButtonElement>('.ui-confirm footer button').click()
  assert(await confirmation === false, 'confirm-settles-before-exit')
  await wait(35); if (!reduced) assert(element('.ui-confirm').inert, 'dialog-exit-inert')
  await wait(280); assert(!document.querySelector('.ui-confirm'), 'dialog-exit-unmounts')
  controls!.openPreparation(); await wait(100)
  assert(inspections.length === 1, 'preparation-inspects-only-selected-model')
  const readiness = (modelId: string, ready: boolean): WeFlowLiteVoiceModelReadiness => ({ modelId, backend: 'faster-whisper', pathSource: 'none', directoryConfigured: ready, filesReady: ready, runtimeReady: ready, verified: false, missingFiles: [], cuda: { platform: 'test', deviceCount: 1, searchPathsPrepared: true, librariesFound: [], verified: false } })
  inspections[0].resolve(readiness(inspections[0].modelId, false)); await wait(120)
  assert(document.querySelectorAll('.agent-prerequisite-field .ui-select').length === 3, 'preparation-uses-three-shared-selects')
  const device = [...document.querySelectorAll<HTMLButtonElement>('.agent-prerequisite-field .ui-select')].find(node => document.getElementById(node.getAttribute('aria-labelledby') ?? '')?.textContent?.includes('运行设备'))!
  assert(Boolean(device), 'preparation-device-has-label')
  device.click(); await wait(100)
  const cuda = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent?.trim() === 'CUDA')!
  assert(Boolean(cuda) && Boolean(cuda.closest('dialog')), 'preparation-select-stays-in-native-dialog')
  cuda.click(); await wait(90)
  assert(inspections.length === 2, 'preparation-device-change-inspects-once')
  controls!.closePreparation(); await wait(25)
  inspections[1].resolve(readiness(inspections[1].modelId, true)); await wait(260)
  assert(voiceConfigurations === 0, 'late-preparation-result-cannot-configure-after-close')
  assert(!document.querySelector('.agent-prerequisite-dialog'), 'preparation-dialog-exit-completes')
  controls!.togglePopup(); await wait(240); controls!.togglePopup(); await wait(25); controls!.scope(); await wait(40)
  assert(!document.querySelector('#popup'), 'scope-change-drops-exiting-content-immediately')
  controls!.removeItem(); await wait(260)
  assert(document.querySelectorAll('.st-list > li').length === 2, 'keyed-list-delete-completes')
  assert(document.documentElement.scrollWidth <= innerWidth, 'no-horizontal-overflow')
  if (reduced) assert(!document.getAnimations().some(animation => animation.playState === 'running'), 'reduced-motion-no-running-animation')
  await ipcRenderer.invoke('motion:snapshot', 'surfaces')
  assert(errors.length === 0, 'no-renderer-errors')
  dispose()
  ipcRenderer.send('motion:result', { ok: true, checks, reduced, errors, lazyReads, confirmHeight })
}
async function runModelMenu() {
  const until = async (test: () => boolean, label: string) => {
    for (let i = 0; i < 200; i++) { if (test()) return; await wait(10) }
    throw Error(label)
  }
  const popup = () => document.querySelector<HTMLElement>('.agent-model-selector-popover')
  const animation = (name: string) => popup()?.getAnimations().find(item => item instanceof CSSAnimation && item.animationName === name)
  const open = async () => {
    element<HTMLButtonElement>('.agent-model-selector-trigger').click()
    await until(() => Boolean(popup()), 'model-popover-opens')
  }
  await until(() => Boolean(document.querySelector('.agent-model-selector-trigger')), 'model-trigger-mounts')
  await open()
  if (!reduced) {
    await until(() => Boolean(animation('agent-model-menu-in')), 'model-enter-animation-attached')
    const entering = animation('agent-model-menu-in')!
    entering.pause(); entering.currentTime = 90
    const css = getComputedStyle(popup()!)
    assert(Number(css.opacity) > 0 && Number(css.opacity) < 1 && css.transform !== 'none', 'model-enter-has-visible-intermediate-frame')
    entering.play()
  }
  await until(() => !popup()?.hasAttribute('data-entering'), 'model-entry-finishes')
  await wait(30)
  const surface = popup()!, css = getComputedStyle(surface), rect = surface.getBoundingClientRect()
  assert([css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius].every(value => value === '12px'), 'model-outer-four-corners-12px')
  assert(css.overflow === 'hidden', 'model-outer-clips-search-and-footer')
  assert(getComputedStyle(element('.agent-model-selector-dialog')).borderTopLeftRadius === '12px', 'model-dialog-inherits-outer-radius')
  assert(rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight, 'model-popover-fits-viewport')
  assert(surface.dataset.placement?.startsWith(scenario.includes('narrow') ? 'bottom' : 'top'), 'model-placement-flips-to-available-space')
  assert(document.querySelectorAll('.agent-model-search-option[role="option"]').length === 4, 'model-four-choices-present')
  assert(document.activeElement === element('.agent-model-search-field input'), 'model-search-autofocus-preserved')
  await ipcRenderer.invoke('motion:snapshot', 'model-menu')
  const input = element<HTMLInputElement>('.agent-model-search-field input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'astra')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await until(() => document.querySelectorAll('.agent-model-search-option[role="option"]').length === 1, 'model-search-filters')
  assert(modelChoices.length === 0 && document.activeElement === input, 'model-search-does-not-select-or-lose-focus')
  if (!reduced) assert(element('.agent-model-search-list').getAnimations().length > 0, 'model-search-result-transition-present')
  await wait(220)
  element<HTMLButtonElement>('.agent-model-search-option[role="option"]').click()
  assert(modelChoices.length === 1 && modelChoices[0].model === 'gpt-6-astra', 'model-choice-dispatched-once')
  if (!reduced) {
    await until(() => Boolean(animation('agent-model-menu-out')), 'model-exit-animation-attached')
    const exiting = animation('agent-model-menu-out')!
    exiting.pause(); exiting.currentTime = 80
    const exitingStyle = getComputedStyle(popup()!)
    assert(Number(exitingStyle.opacity) > 0 && Number(exitingStyle.opacity) < 1, 'model-exit-has-visible-intermediate-frame')
    assert(exitingStyle.pointerEvents === 'none', 'model-exiting-pointer-input-disabled')
    exiting.play()
  }
  await until(() => !popup(), 'model-exit-unmounts')
  assert(element('.agent-model-selector-trigger').textContent?.includes('Astra'), 'model-trigger-shows-new-choice')
  await open(); await wait(240)
  assert(element<HTMLInputElement>('.agent-model-search-field input').value === '', 'model-search-cleared-on-reopen')
  element<HTMLInputElement>('.agent-model-search-field input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await until(() => !popup(), 'model-escape-dismisses')
  checks.push('model-escape-dismisses')
  await open(); await wait(240)
  element<HTMLInputElement>('.agent-model-search-field input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await wait(25)
  element<HTMLButtonElement>('.agent-model-selector-trigger').click()
  await until(() => Boolean(popup() && !popup()?.hasAttribute('data-exiting')), 'model-reopens-during-exit')
  await wait(250)
  assert(document.querySelectorAll('.agent-model-selector-popover').length === 1, 'model-rapid-reopen-has-one-layer')
  element<HTMLButtonElement>('.agent-model-config-footer button').click()
  await until(() => !popup(), 'model-management-dismisses')
  assert(modelManagement === 1 && modelChoices.length === 1, 'model-management-callback-once')
  assert(document.documentElement.scrollWidth <= innerWidth, 'model-no-horizontal-overflow')
  if (reduced) {
    // CSS transitions capped at .01ms settle at the next rendered frame after focus returns.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const running = document.getAnimations().filter(item => item.playState === 'running')
    if (running.length) throw Error(`model-reduced-motion-running: ${JSON.stringify(running.map(item => ({ name: item instanceof CSSAnimation ? item.animationName : item instanceof CSSTransition ? item.transitionProperty : 'waapi', timing: item.effect?.getTiming() })))}`)
    assert(running.length === 0, 'model-reduced-motion-stops-animation')
  }
  assert(errors.length === 0, 'model-no-renderer-errors')
  dispose()
  ipcRenderer.send('motion:result', { ok: true, scenario, checks, errors, reduced, modelChoices, modelManagement, rect: rect.toJSON() })
}
;(modelMenu ? runModelMenu() : run()).catch(error => ipcRenderer.send('motion:result', { ok: false, checks, errors, error: String(error.stack ?? error) }))
