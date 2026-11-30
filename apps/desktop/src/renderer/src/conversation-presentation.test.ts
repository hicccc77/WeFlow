import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { observeConversationListPaint, startConversationListActivation } from './features/export/hooks/conversation-presentation.ts'
import { createNavigationStore } from './app/navigation.ts'

test('the visible nonempty table uses two paint frames and drops hidden, missing and canceled results', () => {
  const frames = new Map<number, () => void>()
  let next = 0
  const frame = () => { for (const [id, task] of [...frames]) { frames.delete(id); task() } }
  const view = Object.assign(new EventTarget(), {
    requestAnimationFrame: (task: () => void) => { frames.set(++next, task); return next },
    cancelAnimationFrame: (id: number) => frames.delete(id), innerWidth: 800, innerHeight: 600
  })
  let row = false
  let offscreen = false
  let hiddenAncestor = false
  let cssHidden = false
  let intercepted = false
  let disabled = false
  const rect = (left: number) => ({ top: 10, bottom: 30, left, right: left + 200 })
  const button = { getBoundingClientRect: () => rect(offscreen ? 900 : 1), closest: () => null,
    checkVisibility: () => !cssHidden, contains: (value: unknown) => value === button }
  const document = Object.assign(new EventTarget(), { defaultView: view, visibilityState: 'hidden',
    elementFromPoint: () => intercepted ? {} : button })
  const root = {
    ownerDocument: document, isConnected: true, closest: () => hiddenAncestor ? {} : null,
    getBoundingClientRect: () => rect(0),
    querySelectorAll: () => row && !disabled ? [button] : []
  }
  let samples = 0
  const cancel = observeConversationListPaint(root as unknown as HTMLElement, () => { samples++ })
  frame(); frame()
  assert.equal(samples, 0)
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  frame(); frame()
  assert.equal(samples, 0, 'an empty grid has no usable result')
  row = true
  hiddenAncestor = true
  view.dispatchEvent(new Event('focus'))
  frame(); frame()
  assert.equal(samples, 0, 'a kept-alive hidden tab cannot report')
  hiddenAncestor = false
  offscreen = true
  view.dispatchEvent(new Event('focus'))
  frame(); frame()
  assert.equal(samples, 0, 'an offscreen virtual row cannot report')
  offscreen = false
  for (const conceal of [(value: boolean) => { cssHidden = value }, (value: boolean) => { intercepted = value },
    (value: boolean) => { disabled = value }]) {
    conceal(true)
    view.dispatchEvent(new Event('focus'))
    frame(); frame()
    assert.equal(samples, 0, 'invisible, intercepted or disabled controls are not actionable')
    conceal(false)
  }
  view.dispatchEvent(new Event('focus'))
  frame()
  assert.equal(samples, 0, 'dispatch and the first frame are not results')
  frame()
  assert.equal(samples, 1)
  view.dispatchEvent(new Event('focus'))
  frame()
  cancel()
  frame()
  assert.equal(samples, 1, 'unmount or account switch cancels outstanding paint confirmation')
})

test('clicks to enter the existing export route or Sessions tab require a fresh authorized activation', async () => {
  const starts: number[] = []
  const begin = async (ticket: number) => { starts.push(ticket); return true }
  assert.equal(startConversationListActivation(undefined, begin), undefined)
  const first = startConversationListActivation(99, begin)!
  const repeated = startConversationListActivation(99, begin)!
  assert.ok(repeated.action > first.action && repeated.startedAt >= first.startedAt)
  assert.deepEqual(starts, [99, 99])
  assert.equal(await first.registered, true)
  const navigation = createNavigationStore('annual')
  navigation.navigate('export', { exportConversationActivation: first })
  assert.equal(navigation.getSnapshot().exportConversationActivation, first)
  navigation.navigate('annual')
  navigation.navigate('export')
  assert.equal(navigation.getSnapshot().exportConversationActivation, undefined, 'returning without a new click cannot reuse the old start')
  navigation.navigate('integration')
  navigation.navigate('export', { exportConversationActivation: repeated })
  assert.equal(navigation.getSnapshot().exportConversationActivation, repeated)
  navigation.setExportConversationActivation(repeated)
  assert.equal(navigation.getSnapshot().exportConversationActivation, repeated)
  navigation.setExportConversationActivation(undefined)
  assert.equal(navigation.getSnapshot().exportConversationActivation, undefined, 'leaving the sessions tab retires its start')
  const center = readFileSync(new URL('./features/export/components/ExportCenter.tsx', import.meta.url), 'utf8')
  const sidebar = readFileSync(new URL('./app/Sidebar.tsx', import.meta.url), 'utf8')
  const table = readFileSync(new URL('./features/export/components/sessions/SessionTable.tsx', import.meta.url), 'utf8')
  const hook = readFileSync(new URL('./features/chat/hooks/use-conversations.ts', import.meta.url), 'utf8')
  assert.match(center, /if \(next === tab\) return/)
  assert.match(center, /onChange=\{chooseTab\}/)
  assert.match(sidebar, /page !== 'export' && next === 'export'[\s\S]+?startConversationListActivation[\s\S]+?navigate\(next, \{ exportConversationActivation: activation \}\)/)
  assert.match(table, /presentationRows\?\.has\(row\.id\)/)
  assert.match(table, /activation\?\.ticket === ticket \? activation : undefined/)
  assert.match(table, /if \(disposed\) return false\s+return report\(ticket, registered \? warmActivation\?\.action : undefined, registered \? duration : undefined\)/)
  assert.match(hook, /conversationPresentationPage = !conversationContinuation\.error && conversationQuery\.isSuccess && !conversationQuery\.isRefetching/)
})
