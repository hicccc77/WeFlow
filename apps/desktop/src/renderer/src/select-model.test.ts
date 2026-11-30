import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRovingIndex } from './components/ui/roving.ts'
import {
  firstEnabled, lastEnabled, normalizeLabel, openIndex, selectKeyAction, stepEnabled, typeAhead, TYPEAHEAD_RESET_MS,
  type SelectKeyEvent, type SelectOption
} from './components/ui/select/select-model.ts'

const years: SelectOption<number>[] = [
  { value: 0, label: '全部时间', dividerAfter: true },
  { value: 2026, label: '2026 年' },
  { value: 2025, label: '2025 年', disabled: true },
  { value: 2024, label: '2024 年' },
  { value: 2023, label: '2023 年' },
  { value: 2022, label: '2022 年', disabled: true }
]
const many: SelectOption<number>[] = Array.from({ length: 20 }, (_, index) => ({ value: index, label: `第 ${index} 项`, disabled: index === 9 }))
const key = (k: string, extra: Partial<SelectKeyEvent> = {}): SelectKeyEvent =>
  ({ key: k, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 0, ...extra })

test('first/last enabled skip disabled options and report none', () => {
  assert.equal(firstEnabled(years), 0)
  assert.equal(lastEnabled(years), 4)
  assert.equal(firstEnabled([{ value: 'a', label: 'a', disabled: true }]), null)
  assert.equal(lastEnabled([]), null)
})

test('stepEnabled skips disabled options and stops at the ends without wrapping', () => {
  assert.equal(stepEnabled(years, 1, 1), 3, 'skips 2025')
  assert.equal(stepEnabled(years, 3, -1), 1, 'skips 2025 upwards')
  assert.equal(stepEnabled(years, 4, 1), 4, 'last enabled stays put')
  assert.equal(stepEnabled(years, 0, -1), 0, 'first stays put')
  assert.equal(stepEnabled(years, -1, 1), 0, 'from nothing, down lands on the first')
  assert.equal(stepEnabled(years, years.length, -1), 4, 'from nothing, up lands on the last enabled')
})

test('PageDown / PageUp move eight enabled options, clamped', () => {
  assert.equal(stepEnabled(many, 0, 8), 8)
  assert.equal(stepEnabled(many, 5, 8), 14, 'the disabled 9 does not count')
  assert.equal(stepEnabled(many, 15, 8), 19, 'clamped to the last')
  assert.equal(stepEnabled(many, 14, -8), 5)
  assert.equal(stepEnabled(many, 3, -8), 0, 'clamped to the first')
})

test('the open target prefers the selected option and falls back to the first/last enabled', () => {
  assert.equal(openIndex(years, 3, 'selected-or-first'), 3)
  assert.equal(openIndex(years, -1, 'selected-or-first'), 0)
  assert.equal(openIndex(years, -1, 'selected-or-last'), 4)
  assert.equal(openIndex(years, 2, 'selected-or-first'), 0, 'a disabled selection is not activated')
  assert.equal(openIndex(years, 3, 'first'), 0)
  assert.equal(openIndex(years, 3, 'last'), 4)
})

test('type-ahead matches normalized labels, including full-width digits', () => {
  assert.equal(normalizeLabel(' 2023 年 '), '2023年')
  assert.equal(normalizeLabel('２０２３　年'), '2023年')
  assert.equal(typeAhead(years, '2023', 0), 4)
  assert.equal(typeAhead(years, '２０２３', 0), 4)
  assert.equal(typeAhead(years, '2023 ', 4), 4, 'a trailing space keeps the match')
  assert.equal(typeAhead(years, '全部', 3), 0, 'wraps around')
  assert.equal(typeAhead(years, '1999', 0), null)
  assert.equal(typeAhead(years, '', 0), null)
  assert.equal(typeAhead(years, '2025', 0), null, 'disabled options never match')
})

test('type-ahead starts after the active option, and a repeated character cycles', () => {
  assert.equal(typeAhead(years, '2', -1), 1)
  assert.equal(typeAhead(years, '2', 1), 3, 'skips the disabled 2025')
  assert.equal(typeAhead(years, '22', 3), 4, 'no option starts with "22": cycles on "2"')
  assert.equal(typeAhead(years, '222', 4), 1, 'cycling wraps')
  assert.equal(typeAhead(years, '20', 3), 3, 'a longer buffer keeps the current match')
  assert.equal(typeAhead(years, '202', 3), 3)
  const letters: SelectOption<string>[] = [{ value: 'a', label: 'Apple' }, { value: 'b', label: 'avocado' }, { value: 'c', label: 'Banana' }]
  assert.equal(typeAhead(letters, 'a', 0), 1, 'case-insensitive, after the active one')
  assert.equal(typeAhead(letters, 'aa', 1), 0)
  assert.ok(TYPEAHEAD_RESET_MS === 500)
})

test('closed trigger keys open the menu with the right target', () => {
  for (const k of ['Enter', ' ', 'ArrowDown']) assert.deepEqual(selectKeyAction(key(k), false, false), { type: 'open', target: 'selected-or-first' })
  assert.deepEqual(selectKeyAction(key('ArrowDown', { altKey: true }), false, false), { type: 'open', target: 'selected-or-first' })
  assert.deepEqual(selectKeyAction(key('ArrowUp'), false, false), { type: 'open', target: 'selected-or-last' })
  assert.deepEqual(selectKeyAction(key('Home'), false, false), { type: 'open', target: 'first' })
  assert.deepEqual(selectKeyAction(key('End'), false, false), { type: 'open', target: 'last' })
  assert.deepEqual(selectKeyAction(key('2'), false, false), { type: 'open-type', char: '2' })
  assert.deepEqual(selectKeyAction(key('ArrowLeft'), false, false), { type: 'none' }, 'left to a roving group')
  assert.deepEqual(selectKeyAction(key('ArrowRight'), false, false), { type: 'none' })
  assert.deepEqual(selectKeyAction(key('Escape'), false, false), { type: 'none' }, 'a closed select leaves Escape to the dialog')
  assert.deepEqual(selectKeyAction(key('Tab'), false, false), { type: 'none' })
  assert.deepEqual(selectKeyAction(key('a', { ctrlKey: true }), false, false), { type: 'none' }, 'shortcuts are not type-ahead')
  assert.deepEqual(selectKeyAction(key('a', { metaKey: true }), false, false), { type: 'none' })
})

test('open menu keys move, commit, cancel and tab away', () => {
  assert.deepEqual(selectKeyAction(key('ArrowDown'), true, false), { type: 'move', by: 1 })
  assert.deepEqual(selectKeyAction(key('ArrowUp'), true, false), { type: 'move', by: -1 })
  assert.deepEqual(selectKeyAction(key('PageDown'), true, false), { type: 'move', by: 8 })
  assert.deepEqual(selectKeyAction(key('PageUp'), true, false), { type: 'move', by: -8 })
  assert.deepEqual(selectKeyAction(key('Home'), true, false), { type: 'edge', to: 'first' })
  assert.deepEqual(selectKeyAction(key('End'), true, false), { type: 'edge', to: 'last' })
  assert.deepEqual(selectKeyAction(key('Enter'), true, false), { type: 'commit' })
  assert.deepEqual(selectKeyAction(key('ArrowUp', { altKey: true }), true, false), { type: 'commit' }, 'Alt+ArrowUp commits')
  assert.deepEqual(selectKeyAction(key('Escape'), true, false), { type: 'cancel' })
  assert.deepEqual(selectKeyAction(key('Tab'), true, false), { type: 'tab' })
  assert.deepEqual(selectKeyAction(key('Tab', {}), true, true), { type: 'tab' })
  assert.deepEqual(selectKeyAction(key('x'), true, false), { type: 'type', char: 'x' })
})

test('Space commits unless a type-ahead search is in progress', () => {
  assert.deepEqual(selectKeyAction(key(' '), true, false), { type: 'commit' })
  assert.deepEqual(selectKeyAction(key(' '), true, true), { type: 'type', char: ' ' })
})

test('keys are ignored while an IME composes', () => {
  assert.deepEqual(selectKeyAction(key('Enter', { isComposing: true }), true, false), { type: 'none' })
  assert.deepEqual(selectKeyAction(key('Process', { keyCode: 229 }), false, false), { type: 'none' })
  assert.deepEqual(selectKeyAction(key('a', { keyCode: 229 }), true, true), { type: 'none' })
})

test('roving focus: arrows move one control and clamp, Home/End jump, other keys are not handled', () => {
  assert.equal(nextRovingIndex('ArrowRight', 0, 4), 1)
  assert.equal(nextRovingIndex('ArrowLeft', 2, 4), 1)
  assert.equal(nextRovingIndex('ArrowRight', 3, 4), 3, 'no wrap at the end')
  assert.equal(nextRovingIndex('ArrowLeft', 0, 4), 0, 'no wrap at the start')
  assert.equal(nextRovingIndex('Home', 2, 4), 0)
  assert.equal(nextRovingIndex('End', 1, 4), 3)
  assert.equal(nextRovingIndex('ArrowDown', 1, 4), null, 'left to a Select in the group')
  assert.equal(nextRovingIndex('Enter', 1, 4), null)
  assert.equal(nextRovingIndex('ArrowRight', 9, 4), 3, 'an out-of-range index is clamped first')
  assert.equal(nextRovingIndex('ArrowRight', 0, 0), null, 'empty group')
})
