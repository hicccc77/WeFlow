import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  activeTooltip, CHART_DWELL_MS, CHART_LEAVE_MS, TOOLTIP_CLOSE_DELAY_MS, TOOLTIP_OPEN_DELAY_MS, TOOLTIP_SKIP_WINDOW_MS,
  tooltipShown, tooltipStep, type TipContext, type TipEvent, type TipPhase
} from './components/ui/tooltip/tooltip-timing.ts'
import { describeTooltipContent, isTooltipContent } from './components/ui/tooltip/tooltip-content.ts'

const cold: TipContext = { now: 10_000, lastClosedAt: Number.NEGATIVE_INFINITY, delay: TOOLTIP_OPEN_DELAY_MS }
/** Runs events through the machine, carrying the press-block flag like the component does. */
function run(events: TipEvent[], from: TipPhase = 'closed', ctx: TipContext = cold) {
  let phase = from, blocked = ctx.blocked ?? false, timerMs: number | null = null
  for (const event of events) ({ phase, blocked, timerMs } = tooltipStep(phase, event, { ...ctx, blocked }))
  return { phase, blocked, timerMs }
}

test('timing constants', () => {
  assert.equal(TOOLTIP_OPEN_DELAY_MS, 350)
  assert.equal(TOOLTIP_CLOSE_DELAY_MS, 100)
  assert.equal(TOOLTIP_SKIP_WINDOW_MS, 400)
  assert.equal(CHART_DWELL_MS, 300)
  assert.equal(CHART_LEAVE_MS, 80)
})

test('hover waits 350 ms, then opens on the timer; leaving before that cancels', () => {
  assert.deepEqual(tooltipStep('closed', 'trigger-enter', cold), { phase: 'pending', timerMs: 350, blocked: false })
  assert.equal(tooltipStep('pending', 'timer', cold).phase, 'open')
  assert.deepEqual(tooltipStep('pending', 'trigger-leave', cold), { phase: 'closed', timerMs: null, blocked: false })
  assert.equal(tooltipStep('closed', 'trigger-enter', { ...cold, delay: 800 }).timerMs, 800, 'custom delay')
})

test('a tooltip that closed less than 400 ms ago hands off warm (no delay)', () => {
  assert.equal(tooltipStep('closed', 'trigger-enter', { ...cold, lastClosedAt: cold.now - 399 }).timerMs, 0)
  assert.equal(tooltipStep('closed', 'trigger-enter', { ...cold, lastClosedAt: cold.now - 400 }).timerMs, 350)
})

test('leaving waits 100 ms; re-entering the trigger or the surface (hover bridge) keeps it open', () => {
  assert.deepEqual(tooltipStep('open', 'trigger-leave', cold), { phase: 'leaving', timerMs: 100, blocked: false })
  assert.deepEqual(tooltipStep('open', 'surface-leave', cold), { phase: 'leaving', timerMs: 100, blocked: false })
  assert.equal(tooltipStep('leaving', 'surface-enter', cold).phase, 'open')
  assert.equal(tooltipStep('leaving', 'trigger-enter', cold).phase, 'open')
  assert.equal(tooltipStep('leaving', 'timer', cold).phase, 'closed')
  assert.equal(run(['trigger-enter', 'timer', 'trigger-leave', 'surface-enter', 'surface-leave', 'timer']).phase, 'closed')
  const leaving = tooltipStep('leaving', 'trigger-leave', cold)
  assert.deepEqual(leaving, { phase: 'leaving', timerMs: null, blocked: false }, 'same phase, timer left running')
})

test('keyboard focus opens at once from any phase; blur closes', () => {
  for (const phase of ['closed', 'pending', 'leaving'] as const) assert.deepEqual(tooltipStep(phase, 'focus-visible', cold), { phase: 'open', timerMs: null, blocked: false })
  assert.equal(tooltipStep('open', 'blur', cold).phase, 'closed')
  assert.equal(tooltipStep('pinned', 'focus-visible', cold).phase, 'pinned')
})

test('a press closes and blocks reopening until the pointer leaves the trigger', () => {
  const pressed = tooltipStep('open', 'press', cold)
  assert.deepEqual(pressed, { phase: 'closed', timerMs: null, blocked: true })
  assert.equal(tooltipStep('closed', 'trigger-enter', { ...cold, blocked: true }).phase, 'closed')
  assert.equal(run(['press', 'trigger-enter']).phase, 'closed')
  assert.deepEqual(run(['press', 'trigger-leave', 'trigger-enter']), { phase: 'pending', blocked: false, timerMs: 350 })
  assert.equal(tooltipStep('pending', 'press', cold).phase, 'closed')
  assert.equal(tooltipStep('open', 'scroll', cold).phase, 'closed', 'scrolling an ancestor closes')
})

test('Escape closes an open, pending or leaving tooltip and does nothing when closed', () => {
  for (const phase of ['open', 'pending', 'leaving', 'pinned'] as const) assert.equal(tooltipStep(phase, 'escape', cold).phase, 'closed')
  assert.deepEqual(tooltipStep('closed', 'escape', cold), { phase: 'closed', timerMs: null, blocked: false })
})

test('a click pins (InfoHint); a pinned tooltip ignores leaving and closes on Escape, outside press, blur or a second click', () => {
  assert.equal(tooltipStep('closed', 'click-pin', cold).phase, 'pinned')
  assert.equal(tooltipStep('pending', 'click-pin', cold).phase, 'pinned')
  assert.equal(tooltipStep('open', 'click-pin', cold).phase, 'pinned')
  for (const event of ['trigger-leave', 'surface-leave', 'scroll', 'press', 'timer'] as const) {
    assert.equal(tooltipStep('pinned', event, cold).phase, 'pinned', event)
  }
  for (const event of ['escape', 'outside-press', 'blur', 'click-pin'] as const) {
    assert.equal(tooltipStep('pinned', event, cold).phase, 'closed', event)
  }
  assert.equal(tooltipStep('open', 'outside-press', cold).phase, 'open', 'only a pinned tooltip listens for outside presses')
})

test('suppression (export) closes and ignores every event until it ends', () => {
  for (const phase of ['open', 'pending', 'leaving', 'pinned'] as const) assert.equal(tooltipStep(phase, 'suppress', cold).phase, 'closed')
  for (const event of ['trigger-enter', 'focus-visible', 'click-pin', 'timer'] as const) {
    assert.deepEqual(tooltipStep('closed', event, { ...cold, suppressed: true }), { phase: 'closed', timerMs: null, blocked: false }, event)
  }
  assert.equal(tooltipStep('closed', 'focus-visible', cold).phase, 'open', 'events count again once suppression ends')
})

test('tooltipShown covers the visible phases', () => {
  assert.deepEqual((['closed', 'pending', 'open', 'leaving', 'pinned'] as const).map(tooltipShown), [false, false, true, true, true])
})

test('only one tooltip shows at a time; opening one closes the previous and stamps lastClosedAt', () => {
  activeTooltip.reset()
  const closed: string[] = []
  const a = { close: () => closed.push('a') }, b = { close: () => closed.push('b') }
  activeTooltip.claim(a, 100)
  assert.equal(activeTooltip.current, a)
  assert.equal(activeTooltip.warmth(b, 150), 150, 'while A shows, B is warm')
  activeTooltip.claim(b, 200)
  assert.deepEqual(closed, ['a'])
  assert.equal(activeTooltip.current, b)
  assert.equal(activeTooltip.lastClosedAt, 200)
  activeTooltip.claim(b, 250)
  assert.deepEqual(closed, ['a'], 'reclaiming does not close itself')
  activeTooltip.release(a, 260)
  assert.equal(activeTooltip.current, b, 'a stale release does not free the slot')
  activeTooltip.release(b, 300)
  assert.equal(activeTooltip.current, null)
  assert.equal(activeTooltip.lastClosedAt, 300)
  assert.equal(activeTooltip.warmth(a, 500), 300)
  assert.equal(tooltipStep('closed', 'trigger-enter', { ...cold, now: 500, lastClosedAt: activeTooltip.warmth(a, 500) }).timerMs, 0)
  activeTooltip.reset()
})

test('a pinned or keyboard-chosen tooltip does not make the next one skip its delay', () => {
  activeTooltip.reset()
  const closed: string[] = []
  let pinned = true
  const pin = { close: () => closed.push('pin'), sticky: () => pinned }
  const other = { close: () => closed.push('other') }
  activeTooltip.claim(pin, 100)
  assert.equal(activeTooltip.warmth(other, 5000), Number.NEGATIVE_INFINITY, 'a pin is not a warm hand-off')
  const step = tooltipStep('closed', 'trigger-enter', { ...cold, now: 5000, lastClosedAt: activeTooltip.warmth(other, 5000) })
  assert.deepEqual(step, { phase: 'pending', timerMs: TOOLTIP_OPEN_DELAY_MS, blocked: false }, 'hovering another trigger waits the usual 350 ms')
  assert.deepEqual(closed, [], 'passing over another trigger leaves the pin alone')
  pinned = false
  assert.equal(activeTooltip.warmth(other, 5100), 5100, 'once it is a plain hover tooltip again, the next one is warm')
  pinned = true
  activeTooltip.claim(other, 5400)
  assert.deepEqual(closed, ['pin'], 'one at a time still holds once the other tooltip opens')
  activeTooltip.reset()
})

test('structured content is recognised and described in one sentence', () => {
  assert.equal(isTooltipContent({ title: '2025年3月2日 周日' }), true)
  assert.equal(isTooltipContent({ text: '说明' }), true)
  assert.equal(isTooltipContent('说明'), false)
  assert.equal(isTooltipContent(null), false)
  assert.equal(isTooltipContent([]), false)
  assert.equal(isTooltipContent({ $$typeof: Symbol.for('react.transitional.element'), props: {} }), false)
  assert.equal(describeTooltipContent({ title: '周三 21:00–22:00', rows: [{ label: '消息', value: '312 条' }, { label: '占全部', value: '1.2%' }] }),
    '周三 21:00–22:00：消息 312 条，占全部 1.2%')
  assert.equal(describeTooltipContent({ title: '怎么算的', text: '按天统计。' }), '怎么算的。按天统计。')
  assert.equal(describeTooltipContent({ text: '按天统计。' }), '按天统计。')
})

test('overlay CSS hides floating layers during export and keeps tokens only', () => {
  const overlay = readFileSync(new URL('./components/ui/overlay/overlay.css', import.meta.url), 'utf8')
  assert.match(overlay, /:root\[data-report-exporting='true'\] :is\(\.ui-select-menu, \.ui-tooltip\) \{ display: none !important; \}/)
  const tooltip = readFileSync(new URL('./components/ui/tooltip/tooltip.css', import.meta.url), 'utf8')
  assert.match(tooltip, /\.ui-tooltip \{[^}]*background: var\(--tooltip-surface\)/, 'tooltips are opaque')
  const select = readFileSync(new URL('./components/ui/select/select.css', import.meta.url), 'utf8')
  assert.match(select, /\.ui-select-menu \{[^}]*background: var\(--glass-surface\)/, 'menus are glass')
  assert.match(select, /\.ui-select:is\([^)]*\[data-variant='quiet'\][^)]*\):focus-visible \{ outline: 2px solid var\(--ring\)/, 'a quiet trigger shows a real focus ring')
  assert.match(tooltip, /\.ui-tooltip\[data-detached='true'\] \{ visibility: hidden; \}/, 'a chart tooltip never clings to the window edge')
})
