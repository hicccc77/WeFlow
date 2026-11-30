import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NavigationProvider } from '../../../src/renderer/src/app/use-navigation'
import { ExportDialog } from '../../../src/renderer/src/features/export/components/dialog/ExportDialog'
import { exportTasksOf, stopExportTasksOutside } from '../../../src/renderer/src/features/export/export-tasks'
import { CHAT_EXPORT_MESSAGE_TYPES, CHAT_EXPORT_MEDIA_KINDS, type ChatExportCapabilities, type ChatExportJobRequest } from '../../../src/shared/chat-export-v2'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/features/export/export.css'

const { ipcRenderer } = (window as any).require('electron')
const scenario = new URLSearchParams(location.search).get('case')!
document.documentElement.dataset.theme = scenario.endsWith('dark') ? 'dark' : 'light'
const check = (value: unknown, message: string) => { if (!value) throw Error(message) }
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function until(predicate: () => unknown) { for (let i = 0; i < 250; i++) { if (predicate()) return; await pause(20) } throw Error('condition timed out') }
let resolveCapability: (value: ChatExportCapabilities | null) => void, rejectCapability: (error: Error) => void
let capabilityCalls = 0, legacyCalls = 0
const started: ChatExportJobRequest[] = []
const capabilities: ChatExportCapabilities = { messageTypes: [...CHAT_EXPORT_MESSAGE_TYPES], mediaKinds: [...CHAT_EXPORT_MEDIA_KINDS], voiceTranscripts: true, maxConversations: 500, options: [], xlsxColumns: [] }
const total = scenario === 'legacy' ? 1 : 2737
Object.defineProperty(window, 'alpha', { value: {
  chatExport: {
    capabilities: () => { capabilityCalls++; return new Promise((resolve, reject) => { resolveCapability = resolve; rejectCapability = reject }) },
    start: async (request: ChatExportJobRequest) => { started.push(request); return { jobId: 'fixture-job-1' } },
    watch: () => () => {}, cancel: async () => {}, list: async () => []
  },
  data: { contacts: async () => [] },
  conversations: {
    exportStats: async (_account: string, ids: string[]) => ({ items: ids.map(id => ({ conversationId: id, total: 3, counts: { text: 1, image: 1, voice: 1 }, firstMessageUnixMs: '1', lastMessageUnixMs: '2' })), failed: [] }),
    export: async (_account: string, _id: string, format: string, destinationPath: string) => { legacyCalls++; return { format, destinationPath, itemCount: 3 } }
  }
} })
localStorage.setItem('alpha.export.preferences.v1', JSON.stringify({ directory: 'E:\\Synthetic-Export', format: 'sql' }))
const root = createRoot(document.getElementById('root')!)
root.render(<QueryClientProvider client={new QueryClient()}><NavigationProvider><ExportDialog request={{ nonce: 1, accountId: 'synthetic', conversations: Array.from({ length: total }, (_, i) => ({ id: `fictional-${i}`, name: `虚构会话 ${i}`, kind: 'direct' })) }} onClose={() => {}} /></NavigationProvider></QueryClientProvider>)
const submit = () => document.querySelector<HTMLButtonElement>('button[type=submit]')!
async function main() {
  await until(() => capabilityCalls && submit())
  check(submit().disabled, 'submission must wait for capabilities')
  submit().click()
  // A scripted submit or Enter must also be guarded by the draft, not just the button.
  document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await pause(100)
  check(!legacyCalls && !started.length, 'early submission must never start the old exporter')
  if (scenario === 'capability-retry') {
    rejectCapability!(Error('ENGINE_REQUEST_TIMEOUT'))
    await until(() => document.body.textContent?.includes('导出选项读取失败'))
    check(submit().disabled, 'capability errors must not become legacy success')
    Array.from(document.querySelectorAll('button')).find(button => button.textContent === '重试')!.click()
    await until(() => capabilityCalls === 2)
  }
  resolveCapability!(scenario === 'legacy' ? null : capabilities)
  await until(() => !submit().disabled)
  await pause(500) // Reproduce waiting for all options and statistics, rather than racing them.
  check(!submit().disabled, 'the full selection remains exportable after options arrive')
  if (scenario !== 'legacy') {
    check(document.body.textContent?.includes('将分为 6 批'), 'all selected conversations are explained as six batches')
    for (const name of ['图片', '语音']) {
      const label = Array.from(document.querySelectorAll('label.export-choice')).find(label => label.querySelector('strong')?.textContent === name)!
      label.querySelector<HTMLInputElement>('input')!.click()
    }
    await pause(50)
  }
  await ipcRenderer.invoke('fixture-screenshot')
  const rect = submit().getBoundingClientRect(), clickedAt = performance.now()
  await ipcRenderer.invoke('fixture-click', { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) })
  await until(() => legacyCalls || started.length)
  const clickMs = Math.round(performance.now() - clickedAt)
  await until(() => document.body.textContent?.includes('导出任务：') || document.querySelector('.export-task'))
  if (scenario === 'legacy') check(legacyCalls === 1 && !started.length, 'confirmed legacy compatibility is preserved')
  else {
    check(!legacyCalls && started.length === 1 && started[0].conversationIds.length === 500, 'only the first bounded job starts')
    check(JSON.stringify(started[0].media) === JSON.stringify(['image', 'voice']), 'chosen attachments reach the job')
    check(exportTasksOf('synthetic')[0].rows.length === total, 'all conversations remain in the aggregate task')
    check(document.body.textContent?.includes('第 1 / 6 批'), 'progress shows the current batch')
  }
  root.unmount(); stopExportTasksOutside(null)
  ipcRenderer.send('fixture-result', { ok: true, scenario, total, capabilityCalls, legacyCalls, jobsStarted: started.length, clickMs, media: started[0]?.media })
}
main().catch(error => ipcRenderer.send('fixture-result', { ok: false, scenario, error: String(error), stack: error.stack }))
