import { createRoot } from 'react-dom/client'
import { useExportStats } from '../../../src/renderer/src/features/export/hooks/use-export-stats'
const { ipcRenderer } = (window as any).require('electron')
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const check = (ok: unknown, why: string) => { if (!ok) throw Error(why) }
async function until(test: () => boolean) { for (let i = 0; i < 300; ++i) { if (test()) return; await pause(10) } throw Error('statistics fixture timed out') }
const ids = Array.from({ length: 485 }, (_, i) => `fictional-${i}`)
const first = ['fictional-300', 'fictional-2']
const second = ['fictional-400']
const calls: { account: string; ids: string[]; refresh: boolean; seed: number }[] = []
const views = new Map<string, ReturnType<typeof useExportStats>>()
let seed = 1, active = 0, maximumActive = 0, delay = 10
let failNext = ''
Object.defineProperty(window, 'alpha', { value: { conversations: {
  exportStats: async (account: string, ids: string[], options?: { refresh: boolean }) => {
    const snapshot = seed
    calls.push({ account, ids: [...ids], refresh: options?.refresh === true, seed: snapshot })
    maximumActive = Math.max(maximumActive, ++active)
    await pause(delay)
    active--
    if (failNext) { const code=failNext;failNext='';throw Error(code) }
    return { items: ids.map(conversationId => ({ conversationId, total: snapshot * 100 + 3,
      counts: { text: snapshot * 100 + 3 }, firstMessageUnixMs: '1', lastMessageUnixMs: '2' })), failed: [] }
  }
} } })
function View({ name, account, epoch, scope = ids, priority = first }: {
  name: string; account: string; epoch: number; scope?: string[]; priority?: string[]
}) {
  const value = useExportStats(account, priority, scope, epoch)
  views.set(name, value)
  return <div data-view={name} data-scope={`${account}:${epoch}`}>{value.stats.size}:{String(value.loading)}</div>
}
const root = createRoot(document.getElementById('root')!)
const render = (account: string, epoch: number) => root.render(<>
  <View name="primary" account={account} epoch={epoch} />
  <View name="secondary" account={account} epoch={epoch} scope={second} priority={second} />
</>)
async function complete() { await until(() => views.get('primary')?.stats.size === ids.length && !views.get('primary')?.loading) }
async function main() {
  render('synthetic-a', 1)
  await complete()
  check(calls[0].ids.length === 16 && calls[0].ids[0] === first[0], 'first visible rows must arrive in a 16-id batch')
  check(calls.some(call => call.ids.length === 100) && calls.every(call => call.ids.length <= 100), 'later batches must use the bounded native capacity')
  const asked = calls.flatMap(call => call.ids)
  check(asked.length === ids.length && new Set(asked).size === ids.length, 'two mounted views must not duplicate requests')
  check(maximumActive === 1 && views.get('secondary')!.stats.has(second[0]), 'views must share one in-flight batch and its results')
  const initialRequests = calls.length
  seed = 2; delay = 60
  views.get('primary')!.refresh()
  await until(() => active === 1)
  views.get('secondary')!.refresh()
  // Reconnecting the same account must not adopt a late prior-source result.
  render('synthetic-a', 2)
  await until(() => views.get('primary')!.stats.size === 0)
  seed = 3
  await complete()
  check([...views.get('primary')!.stats.values()].every(row => row.total === 303), 'a late old-epoch result contaminated the new connection')
  const epochRequests = calls.length - initialRequests
  seed = 4
  render('synthetic-b', 3)
  await until(() => document.querySelector('[data-view=primary]')?.getAttribute('data-scope') === 'synthetic-b:3')
  await complete()
  check([...views.get('primary')!.stats.values()].every(row => row.total === 403), 'account switch reused another account statistics')
  check(maximumActive === 1, 'refresh and scope changes started overlapping native batches')
  seed=5;delay=10;failNext='NATIVE_QUERY_BUDGET_EXCEEDED'
  const beforeFailure=calls.length
  render('synthetic-c',4)
  await until(()=>views.get('primary')?.failedCount===16 && views.get('primary')?.stats.size===ids.length-16 && !views.get('primary')?.loading)
  check(!views.get('primary')!.error,'one failed batch stopped the account')
  check(calls.length-beforeFailure===6,'later batches were lost or a failed batch was replayed')
  views.get('primary')!.refresh();await complete()
  check(views.get('primary')!.failedCount===0,'refresh retained failed ids')
  failNext='APP_LOCK_LOCKED'
  const beforeDenied=calls.length
  render('synthetic-d',5)
  await until(()=>Boolean(views.get('primary')?.error) && !views.get('primary')?.loading)
  await pause(50)
  check(calls.length-beforeDenied===1,'two mounted views kept issuing denied reads')
  seed=6;render('synthetic-e',6);await complete()
  check(!views.get('primary')!.error,'an old account error poisoned the new account')
  root.unmount()
  ipcRenderer.send('fixture-result', { ok: true, scenarios: ['bounded-priority', 'shared-inflight', 'refresh', 'late-epoch', 'account-switch','continue-after-batch-failure','denial-stops-shared-scope','error-account-isolation'],
    conversations: ids.length, initialRequests, epochRequests, maximumActive })
}
main().catch(error => ipcRenderer.send('fixture-result', { ok: false, error: String(error), stack: error.stack }))
