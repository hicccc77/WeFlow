import React from 'react'
import { createRoot } from 'react-dom/client'
import { CdnFillProgress } from '../../../src/renderer/src/features/chat/components/CdnFillProgress'
import type { WeFlowLiteCdnMediaFetchStatus } from '../../../src/shared/cdn-media-fetch'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/features/chat/styles/cdn-fill.css'

const { ipcRenderer } = window.require('electron')
const theme = new URLSearchParams(location.search).get('case')!
document.documentElement.dataset.theme = theme.includes('dark') ? 'dark' : 'light'
document.body.style.cssText = 'margin:0;padding:24px;background:var(--background);color:var(--foreground)'
const errors: string[] = []
window.addEventListener('error', event => errors.push(event.message))
window.addEventListener('unhandledrejection', event => errors.push(String(event.reason)))
const root = createRoot(document.getElementById('root')!)
const tick = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
const base: WeFlowLiteCdnMediaFetchStatus = { jobId: 'fictional-job', state: 'downloading', found: 13, completed: 5, alreadyLocal: 24, unavailable: 0, failed: 0, bytesDone: 1048576, bytesTotal: 2097152, errorCode: '', failures: [] }
const checks: string[] = []
let sequence = 0
const assert = (value: unknown, label: string) => { if (!value) throw Error(label); checks.push(label) }
async function show(status: WeFlowLiteCdnMediaFetchStatus, running = false, error?: string) {
  root.render(<CdnFillProgress key={++sequence} status={status} running={running} error={error} />)
  await tick()
  assert(!document.querySelector('.cdn-fill-details'), 'details lazy until opened')
  assert(!document.querySelector('[aria-valuenow]'), 'no percentage for a growing scan')
}
async function main() {
  await show({ ...base, state: 'scanning' }, true)
  assert(document.body.textContent?.includes('正在查找缺失媒体'), 'scan stage')
  await show(base, true)
  assert(document.body.textContent?.includes('正在下载媒体'), 'download stage')
  await ipcRenderer.invoke('cdn:snapshot', 'downloading')
  const partial = { ...base, state: 'completed' as const, failed: 3, unavailable: 2, failures: [0, 1, 2].map(index => ({ mutationLocator: `fictional-${index}`, kind: 'original_image' as const, errorCode: 'NATIVE_CDN_MEDIA_INTEGRITY_FAILED' })) }
  await show(partial)
  assert(document.body.textContent?.includes('还有 5 项未补齐'), 'partial result is explicit')
  assert(!document.body.textContent?.includes('本机已经完整'), 'skipped count does not crowd main summary')
  assert(!document.body.textContent?.includes('NATIVE_'), 'raw code hidden initially')
  ;(document.querySelector('.cdn-fill-detail-toggle') as HTMLButtonElement).click()
  await tick()
  assert(document.querySelectorAll('.cdn-fill-details li').length === 1, 'same error grouped once')
  assert(document.body.textContent?.includes('清晰图片 · 3 项'), 'group count')
  assert(getComputedStyle(document.querySelector('.cdn-fill-details')!).userSelect === 'text', 'details selectable')
  const selection = getSelection()!, range = document.createRange()
  range.selectNodeContents(document.querySelector('code')!); selection.removeAllRanges(); selection.addRange(range)
  assert(selection.toString() === 'NATIVE_CDN_MEDIA_INTEGRITY_FAILED', 'error code can be selected')
  selection.removeAllRanges()
  assert(document.documentElement.scrollWidth <= innerWidth, 'no horizontal overflow')
  await ipcRenderer.invoke('cdn:snapshot', 'partial-details')
  await show({ ...base, state: 'completed' })
  assert(document.body.textContent?.includes('补齐完成'), 'success result')
  await show({ ...base, state: 'canceled' })
  assert(document.body.textContent?.includes('已停止补齐'), 'stopped result')
  await show({ ...base, state: 'failed', errorCode: 'CDN_ROUTE_EXPIRED' })
  assert(document.body.textContent?.includes('下载线路已过期'), 'actual route expiry named')
  await show(base, false, 'CDN_NETWORK_FAILED')
  assert(document.body.textContent?.includes('补齐中断'), 'transport failure overrides stale running status')
  assert(errors.length === 0, 'no renderer errors')
  ipcRenderer.send('cdn:result', { ok: true, checks, errors })
}
main().catch(error => ipcRenderer.send('cdn:result', { ok: false, error: String(error.stack || error), checks, errors }))
