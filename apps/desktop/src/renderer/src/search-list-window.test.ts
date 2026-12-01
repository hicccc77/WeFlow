import assert from 'node:assert/strict'
import test from 'node:test'
import { Virtualizer } from '@tanstack/react-virtual'
import { searchListKeyTarget, searchListOptions } from './search-list-window.ts'

test('ten thousand loaded results render only a viewport and preserve identity after scrolling', () => {
  const rows = Array.from({ length: 10_000 }, (_, index) => ({ id: `result-${index}` }))
  const options = searchListOptions(rows, () => null, row => row.id)
  const virtualizer = new Virtualizer({
    ...options, initialOffset: 56_000,
    observeElementRect: () => undefined,
    observeElementOffset: () => undefined,
    scrollToFn: () => {}
  })
  const visible = virtualizer.getVirtualItems()
  assert.ok(visible.length > 0 && visible.length <= 13)
  assert.ok(visible.some(row => row.index === 500))
  for (const row of visible) assert.equal(row.key, rows[row.index].id)
  assert.equal(virtualizer.getTotalSize(), 1_120_000)
})

test('an empty result set needs no row rendering or profile reads', () => {
  const options = searchListOptions<string>([], () => null, id => id)
  const virtualizer = new Virtualizer({ ...options, observeElementRect: () => undefined, observeElementOffset: () => undefined, scrollToFn: () => {} })
  assert.deepEqual(virtualizer.getVirtualItems(), [])
  assert.equal(virtualizer.getTotalSize(), 0)
})

test('keyboard navigation crosses the mounted viewport and stops only at loaded result boundaries', () => {
  assert.equal(searchListKeyTarget('Tab', 508, 10_000), 509)
  assert.equal(searchListKeyTarget('Tab', 497, 10_000, true), 496)
  assert.equal(searchListKeyTarget('End', 508, 10_000), 9_999)
  assert.equal(searchListKeyTarget('Home', 497, 10_000), 0)
  assert.equal(searchListKeyTarget('ArrowDown', 508, 10_000), 509)
  assert.equal(searchListKeyTarget('ArrowUp', 497, 10_000), 496)
  assert.equal(searchListKeyTarget('Tab', 9_999, 10_000), undefined)
  assert.equal(searchListKeyTarget('Tab', 0, 10_000, true), undefined)
  assert.equal(searchListKeyTarget('ArrowDown', 0, 0), undefined)
  assert.equal(searchListKeyTarget('Enter', 0, 10_000), undefined)
})
