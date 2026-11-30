import { useRef, useState } from 'react'
import '../src/renderer/src/styles.css'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { Select } from '../src/renderer/src/components/ui/select/Select'
import { DatePicker } from '../src/renderer/src/components/ui/date/DatePicker'
import { containsEventTarget } from '../src/renderer/src/components/ui/overlay/overlay-host'
import { openRecordWindow } from '../src/renderer/src/features/chat/record-window'
import { AgentProviderDialog } from '../src/renderer/src/features/settings/components/AgentProviderDialog'
import { SettingsDialog } from '../src/renderer/src/features/settings/ui/SettingsDialog'
import { onRovingKeyDown } from '../src/renderer/src/components/ui/use-roving'
import { useSearchListNavigation } from '../src/renderer/src/features/chat/hooks/use-search-list-navigation'
import '../src/renderer/src/features/settings/components/agent-settings.css'
import '../src/renderer/src/features/chat/styles/record-window.css'

function Controls() {
  const [value, setValue] = useState('a')
  const [day, setDay] = useState('2026-10-17')
  const list = useRef<HTMLDivElement>(null)
  const navigate = useSearchListNavigation(list, { scrollToIndex() {}, getVirtualItems: () => [] }, 2, 'fixture')
  return <div style={{ padding: 60 }}>
    <Select label="服务商" value={value} options={Array.from({ length: 30 }, (_, i) => ({ value: String(i), label: `服务商 ${i}` }))} onChange={setValue} />
    <output id="selection">{value}</output>
    <DatePicker label="日期" value={day} onChange={setDay} />
    <output id="day">{day}</output>
    <button id="outside">外部</button>
    <div role="group" onKeyDown={onRovingKeyDown}><button id="first">一</button><button id="second">二</button></div>
    <div ref={list} onKeyDown={navigate}><div id="row0" data-index="0" tabIndex={0}>结果一</div><div id="row1" data-index="1" tabIndex={0}>结果二</div></div>
  </div>
}

const host = openRecordWindow('回归测试', () => {}, { width: 640, height: 520 })
const root = createRoot(document.body.appendChild(document.createElement('div')))
root.render(createPortal(<Controls />, host.container))
Object.assign(window, { weflowLite: {}, fixture: { host, containsEventTarget,
  mountProvider() { host.dispose(); root.render(<AgentProviderDialog provider={null} firstProvider onClose={() => {}} onSaved={() => {}} />) },
  mountShort() { root.render(<SettingsDialog title="短设置" onClose={() => {}}>一行内容</SettingsDialog>) }
} })
