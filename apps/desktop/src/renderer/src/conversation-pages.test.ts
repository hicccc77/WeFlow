import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ConversationPageRecovery, conversationSourceChanged, mergeConversationPages, conversationPageContinuation, replaceFirstConversationPage } from './conversation-pages.ts'

test('a changed live source restarts an old cursor once and never loops on persistent I/O or admission failure', () => {
  const recovery = new ConversationPageRecovery(), changed = Error('NATIVE_QUERY_SOURCE_UNAVAILABLE')
  assert.equal(conversationSourceChanged(changed), true)
  assert.equal(recovery.restart('a', changed, ''), false)
  assert.equal(recovery.restart('a', Error('APP_LOCK_LOCKED'), 'old'), false)
  assert.equal(recovery.restart('a', changed, 'old'), true)
  assert.equal(recovery.restart('a', changed, 'another-old'), false)
  recovery.reset()
  assert.equal(recovery.restart('a', changed, 'old'), true)
  assert.equal(recovery.restart('b', changed, 'old'), true)
})

test('merge preserves ordering and updates duplicate IDs without duplicate rows', () => {
  assert.deepEqual(mergeConversationPages([
    { items: [{ id: 'a', name: '旧名' }, { id: 'b', name: '乙' }], nextCursor: 'next' },
    { items: [{ id: 'a', name: '新名' }, { id: 'c', name: '丙' }], nextCursor: '' }
  ]), [{ id: 'a', name: '新名' }, { id: 'b', name: '乙' }, { id: 'c', name: '丙' }])
})

test('empty initial and terminal pages do not invent more pages', () => {
  assert.deepEqual(mergeConversationPages([]), [])
  assert.deepEqual(conversationPageContinuation([], []), {})
  assert.deepEqual(conversationPageContinuation([{ nextCursor: '' }], ['']), {})
})

test('opaque continuation is preserved without assuming offset or base64', () => {
  assert.deepEqual(conversationPageContinuation([{ nextCursor: 'opaque-token' }], ['']), { nextCursor: 'opaque-token' })
})

test('immediate repeated cursor and multi-page cycle stop dispatch', () => {
  assert.match(conversationPageContinuation([{ nextCursor: 'a' }, { nextCursor: 'a' }], ['', 'a']).error!, /游标重复/)
  assert.match(conversationPageContinuation([{ nextCursor: 'a' }, { nextCursor: 'b' }, { nextCursor: 'a' }], ['', 'a', 'b']).error!, /游标重复/)
})

test('per-account callers merge only supplied pages and do not share state', () => {
  const first = mergeConversationPages([{ items: [{ id: 'a' }], nextCursor: '' }])
  const second = mergeConversationPages([{ items: [{ id: 'b' }], nextCursor: '' }])
  assert.deepEqual(first, [{ id: 'a' }]); assert.deepEqual(second, [{ id: 'b' }])
})

test('changing cursors cannot hide empty or duplicate-only pages that make no progress', () => {
  assert.match(conversationPageContinuation([{ items: [], nextCursor: 'next' }], ['']).error!, /没有返回新会话/)
  assert.match(conversationPageContinuation([
    { items: [{ id: 'a' }], nextCursor: 'p2' }, { items: [{ id: 'a' }], nextCursor: 'p3' }
  ], ['', 'p2']).error!, /没有返回新会话/)
  assert.deepEqual(conversationPageContinuation([
    { items: [{ id: 'a' }], nextCursor: 'p2' }, { items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'p3' }
  ], ['', 'p2']), { nextCursor: 'p3' })
  assert.deepEqual(conversationPageContinuation([{ items: [], nextCursor: '' }], ['']), {})
})

test('live first-page refresh keeps loaded history and fresh payloads win duplicates', () => {
  const pages = replaceFirstConversationPage([
    { items: [{ id: 'a', preview: 'old a' }, { id: 'b', preview: 'old b' }], nextCursor: 'page-2' },
    { items: [{ id: 'c', preview: 'old c' }, { id: 'd', preview: 'old d' }], nextCursor: 'page-3' }
  ], { items: [{ id: 'new', preview: 'new chat' }, { id: 'c', preview: 'fresh c' }], nextCursor: 'new-page-2' })
  assert.deepEqual(mergeConversationPages(pages), [
    { id: 'new', preview: 'new chat' }, { id: 'c', preview: 'fresh c' },
    { id: 'a', preview: 'old a' }, { id: 'b', preview: 'old b' }, { id: 'd', preview: 'old d' }
  ])
  assert.equal(pages[0].nextCursor, 'page-2')
  assert.deepEqual(conversationPageContinuation(pages, ['', 'page-2']), { nextCursor: 'page-3' })
})

test('moving every item from the last loaded page to the head does not stall pagination', () => {
  const pages = replaceFirstConversationPage([
    { items: [{ id: 'a' }], nextCursor: 'page-2' },
    { items: [{ id: 'b' }], nextCursor: 'page-3' }
  ], { items: [{ id: 'b' }], nextCursor: 'new-page-2' })
  assert.equal(pages[1].items.length, 0)
  assert.deepEqual(conversationPageContinuation(pages, ['', 'page-2']), { nextCursor: 'page-3' })
  assert.match(conversationPageContinuation([...pages, { items: [], nextCursor: 'page-4' }], ['', 'page-2', 'page-3']).error!, /没有返回新会话/, 'newly fetched empty pages still fail the original guard')
  const invalid = replaceFirstConversationPage([
    { items: [{ id: 'a' }], nextCursor: 'page-2' }, { items: [], nextCursor: 'page-3' }
  ], { items: [{ id: 'new' }], nextCursor: 'fresh' })
  assert.match(conversationPageContinuation(invalid, ['', 'page-2']).error!, /没有返回新会话/, 'unrelated head updates cannot authorize an originally empty page')
})

test('refresh of a single loaded page adopts the current cursor without dropping older entries', () => {
  const pages = replaceFirstConversationPage([{ items: [{ id: 'old' }], nextCursor: 'old-cursor' }], { items: [{ id: 'new' }], nextCursor: 'new-cursor' })
  assert.deepEqual(pages, [{ items: [{ id: 'new' }, { id: 'old' }], nextCursor: 'new-cursor' }])
})
