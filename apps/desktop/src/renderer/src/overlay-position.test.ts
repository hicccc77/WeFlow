import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clamp, clippedBy, outsideViewport, placeFloating, placeMenu, type Rect } from './components/ui/overlay/position.ts'

const rect = (left: number, top: number, width: number, height: number): Rect =>
  ({ left, top, width, height, right: left + width, bottom: top + height })
const viewport = { width: 1000, height: 800 }

test('clamp keeps a value inside its bounds', () => {
  assert.equal(clamp(5, 0, 10), 5)
  assert.equal(clamp(-3, 0, 10), 0)
  assert.equal(clamp(12, 0, 10), 10)
})

test('placeMenu: the width never drops below the trigger or the floor, and never exceeds the viewport', () => {
  const trigger = rect(100, 100, 120, 32)
  assert.equal(placeMenu(trigger, { width: 90, height: 200 }, viewport, { placement: 'bottom-start' }).width, 160, 'minWidth floor')
  assert.equal(placeMenu(rect(100, 100, 220, 32), { width: 90, height: 200 }, viewport, { placement: 'bottom-start' }).width, 220, 'trigger width')
  assert.equal(placeMenu(trigger, { width: 300, height: 200 }, viewport, { placement: 'bottom-start' }).width, 300, 'natural width')
  assert.equal(placeMenu(trigger, { width: 5000, height: 200 }, viewport, { placement: 'bottom-start' }).width, 1000 - 24, 'viewport minus margins')
  assert.equal(placeMenu(trigger, { width: 90, height: 200 }, viewport, { placement: 'bottom-start', minWidth: 100 }).width, 120)
})

test('placeMenu: start/end alignment, then clamped inside the side margins', () => {
  const trigger = rect(400, 100, 120, 32)
  const start = placeMenu(trigger, { width: 200, height: 100 }, viewport, { placement: 'bottom-start' })
  assert.equal(start.left, 400)
  const end = placeMenu(trigger, { width: 200, height: 100 }, viewport, { placement: 'bottom-end' })
  assert.equal(end.left, 520 - 200, 'right edges line up')
  assert.equal(placeMenu(rect(900, 100, 90, 32), { width: 200, height: 100 }, viewport, { placement: 'bottom-start' }).left, 1000 - 12 - 200)
  assert.equal(placeMenu(rect(4, 100, 60, 32), { width: 200, height: 100 }, viewport, { placement: 'bottom-end' }).left, 12)
})

test('placeMenu: opens below by default and flips above only when that is clearly better', () => {
  const below = placeMenu(rect(100, 100, 120, 32), { width: 200, height: 240 }, viewport, { placement: 'bottom-start' })
  assert.equal(below.side, 'bottom')
  assert.equal(below.top, 132 + 6)
  // Near the bottom with a tall menu: more room above.
  const above = placeMenu(rect(100, 700, 120, 32), { width: 200, height: 240 }, viewport, { placement: 'bottom-start' })
  assert.equal(above.side, 'top')
  assert.equal(above.top, 700 - 6 - 240)
  // The menu fits below: stays below even though there is more room above.
  const fits = placeMenu(rect(100, 600, 120, 32), { width: 200, height: 100 }, viewport, { placement: 'bottom-start' })
  assert.equal(fits.side, 'bottom')
  // Does not fit either way, but below has more room: stays below.
  const tall = placeMenu(rect(100, 300, 120, 32), { width: 200, height: 2000 }, { width: 1000, height: 700 }, { placement: 'bottom-start' })
  assert.equal(tall.side, 'bottom')
})

test('placeMenu: the height is clamped between the floor and the cap, and a top menu sits right above the trigger', () => {
  assert.equal(placeMenu(rect(100, 100, 120, 32), { width: 200, height: 900 }, viewport, { placement: 'bottom-start' }).maxHeight, 320, 'cap')
  const cramped = placeMenu(rect(100, 740, 120, 32), { width: 200, height: 60 }, viewport, { placement: 'bottom-start' })
  assert.equal(cramped.side, 'top', 'even a short menu flips when it does not fit below and above has more room')
  const squeezed = placeMenu(rect(100, 40, 120, 700), { width: 200, height: 300 }, viewport, { placement: 'bottom-start' })
  assert.equal(squeezed.maxHeight, 120, 'never below the floor')
  const top = placeMenu(rect(100, 700, 120, 32), { width: 200, height: 900 }, viewport, { placement: 'bottom-start', maxHeight: 400 })
  assert.equal(top.side, 'top')
  assert.equal(top.maxHeight, 400)
  assert.equal(top.top, 700 - 6 - 400, 'top uses the clamped height, not the natural one')
})

test('placeMenu: originX points at the trigger centre and stays within the menu', () => {
  assert.equal(placeMenu(rect(100, 100, 120, 32), { width: 200, height: 100 }, viewport, { placement: 'bottom-start' }).originX, 60)
  const end = placeMenu(rect(400, 100, 120, 32), { width: 300, height: 100 }, viewport, { placement: 'bottom-end' })
  assert.equal(end.originX, 460 - end.left)
  assert.equal(placeMenu(rect(-200, 100, 40, 32), { width: 200, height: 100 }, viewport, { placement: 'bottom-start' }).originX, 0)
})

test('placeFloating: the preferred side when it fits, centred on the anchor', () => {
  const anchor = rect(480, 400, 40, 20)
  const top = placeFloating(anchor, { width: 200, height: 60 }, viewport, { placement: 'top' })
  assert.deepEqual(top, { side: 'top', left: 400, top: 400 - 8 - 60, arrow: 100 })
  const right = placeFloating(anchor, { width: 200, height: 60 }, viewport, { placement: 'right' })
  assert.deepEqual(right, { side: 'right', left: 520 + 8, top: 410 - 30, arrow: 30 })
})

test('placeFloating: flips to the opposite side when the preferred one has no room', () => {
  assert.equal(placeFloating(rect(480, 20, 40, 20), { width: 200, height: 60 }, viewport, { placement: 'top' }).side, 'bottom')
  assert.equal(placeFloating(rect(480, 760, 40, 20), { width: 200, height: 60 }, viewport, { placement: 'bottom' }).side, 'top')
  const left = placeFloating(rect(900, 400, 40, 20), { width: 200, height: 60 }, viewport, { placement: 'right' })
  assert.equal(left.side, 'left')
  assert.equal(left.left, 900 - 8 - 200)
})

test('placeFloating: with no room on either side, the side with more room wins and stays on screen', () => {
  const small = { width: 1000, height: 200 }
  const lower = placeFloating(rect(480, 60, 40, 20), { width: 200, height: 150 }, small, { placement: 'top' })
  assert.equal(lower.side, 'bottom', 'more room below')
  assert.equal(lower.top, 200 - 8 - 150, 'pulled up to stay inside the margin')
  const upper = placeFloating(rect(480, 120, 40, 20), { width: 200, height: 150 }, small, { placement: 'bottom' })
  assert.equal(upper.side, 'top', 'more room above')
  assert.equal(upper.top, 8)
})

test('placeFloating: the cross axis clamps into the margins and the arrow stays off the corners', () => {
  const nearLeft = placeFloating(rect(2, 400, 10, 20), { width: 200, height: 60 }, viewport, { placement: 'top' })
  assert.equal(nearLeft.left, 8)
  assert.equal(nearLeft.arrow, 12, 'arrow padding')
  const nearRight = placeFloating(rect(990, 400, 8, 20), { width: 200, height: 60 }, viewport, { placement: 'top' })
  assert.equal(nearRight.left, 1000 - 8 - 200)
  assert.equal(nearRight.arrow, 200 - 12)
  const centred = placeFloating(rect(100, 400, 40, 20), { width: 200, height: 60 }, viewport, { placement: 'top' })
  assert.equal(centred.left, 20)
  assert.equal(centred.arrow, 100)
  const side = placeFloating(rect(400, 2, 40, 10), { width: 120, height: 80 }, viewport, { placement: 'right' })
  assert.equal(side.top, 8)
  assert.equal(side.arrow, 12)
})

test('placeFloating: a boundary (below a sticky bar, inside a scroller) decides the side first', () => {
  // A scroller from y = 120, with a 56 px sticky bar on top: the anchor sits just below the bar.
  const boundary = rect(0, 176, 1000, 624)
  const anchor = rect(480, 200, 40, 20)
  const free = placeFloating(anchor, { width: 200, height: 60 }, viewport, { placement: 'top' })
  assert.equal(free.side, 'top', 'without a boundary it covers whatever is above')
  const kept = placeFloating(anchor, { width: 200, height: 60 }, viewport, { placement: 'top', boundary })
  assert.deepEqual(kept, { side: 'bottom', left: 400, top: 220 + 8, arrow: 100 }, 'it flips below rather than over the sticky bar')
  assert.equal(placeFloating(rect(480, 400, 40, 20), { width: 200, height: 60 }, viewport, { placement: 'top', boundary }).side, 'top', 'room above inside: unchanged')
  const strip = rect(0, 380, 1000, 40)
  assert.equal(placeFloating(rect(480, 390, 40, 20), { width: 200, height: 60 }, viewport, { placement: 'top', boundary: strip }).side, 'top',
    'when neither side fits inside a thin scroller, the viewport rule decides')
})

test('clippedBy is true only when no part of the anchor is inside the clip', () => {
  const clip = rect(0, 176, 1000, 624)
  assert.equal(clippedBy(rect(10, 180, 20, 20), clip), false)
  assert.equal(clippedBy(rect(10, 160, 20, 20), clip), false, 'partly under the bar still counts as seen')
  assert.equal(clippedBy(rect(10, 156, 20, 20), clip), true, 'fully under the bar')
  assert.equal(clippedBy(rect(10, -200, 20, 20), clip), true)
  assert.equal(clippedBy(rect(1000, 300, 20, 20), clip), true, 'scrolled out sideways')
})

test('outsideViewport is true only when no part of the trigger is visible', () => {
  assert.equal(outsideViewport(rect(10, 10, 20, 20), viewport), false)
  assert.equal(outsideViewport(rect(10, -19, 20, 20), viewport), false)
  assert.equal(outsideViewport(rect(10, -20, 20, 20), viewport), true)
  assert.equal(outsideViewport(rect(10, 800, 20, 20), viewport), true)
})
