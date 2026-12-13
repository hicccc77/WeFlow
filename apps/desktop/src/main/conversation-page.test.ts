import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conversationPageRequest, conversationPageResponse } from './conversation-page.ts'

const item = { id: 'c', accountId: 'a', kind: 1, displayName: '好友', avatarUri: '', preview: '', lastActivityUnixMs: 9007199254740993n }
test('opaque conversation cursors round trip and timestamps stay lossless', () => {
  const request = conversationPageRequest(' a ', { cursor: 'ZAAAAA==', pageSize: 100 })
  assert.deepEqual([...request.page.cursor], [100, 0, 0, 0])
  assert.equal(request.accountId, 'a')
  assert.deepEqual(conversationPageResponse({ items: [item], nextCursor: new Uint8Array() }, 'a', request.page.cursor, 100), {
    nextCursor: '', items: [{ ...item, lastActivityUnixMs: '9007199254740993' }]
  })
})
test('invalid scopes, aliases and unbounded options fail before Engine dispatch', () => {
  for (const options of [null, [], { cursor: 'ZAAAAA' }, { cursor: '!!!!' }, { pageSize: 1001 }, { pageSize: 0 }, { pageSize: 1.5 }, { cursor: null }, { extra: true }]) {
    assert.throws(() => conversationPageRequest('a', options))
  }
  assert.throws(() => conversationPageRequest(''))
  assert.throws(() => conversationPageRequest('a\0'))
})
test('session ordering stays lossless and unknown state differs from false', () => {
  const projected = conversationPageResponse({ items: [
    { ...item, sortTimestamp: 9223372036854775807n, isFolded: true, isPinned: false, unreadCount: 6, isMuted: true },
    { ...item, id: 'unknown' }
  ], nextCursor: new Uint8Array() }, 'a', new Uint8Array(), 100)
  assert.equal(projected.items[0].sortTimestamp, '9223372036854775807')
  assert.equal(projected.items[0].lastActivityUnixMs, '9007199254740993')
  assert.equal(projected.items[0].isFolded, true)
  assert.equal(projected.items[0].isPinned, false)
  assert.equal(Object.hasOwn(projected.items[1], 'sortTimestamp'), false)
  assert.equal(Object.hasOwn(projected.items[1], 'isFolded'), false)
  assert.equal(Object.hasOwn(projected.items[1], 'isPinned'), false)
  assert.equal(projected.items[0].unreadCount, 6)
  assert.equal(projected.items[0].isMuted, true)
  assert.equal(Object.hasOwn(projected.items[1], 'unreadCount'), false)
  assert.equal(Object.hasOwn(projected.items[1], 'isMuted'), false)
  const official = conversationPageResponse({ items: [
    { ...item, id: 'gh_service', kind: 3, officialAccountKind: 2 },
    { ...item, id: 'gh_untyped', kind: 3, officialAccountKind: 0 },
    { ...item, id: 'gh_future', kind: 3, officialAccountKind: 9 }
  ], nextCursor: new Uint8Array() }, 'a', new Uint8Array(), 100)
  assert.equal(official.items[0].officialAccountKind, 'service')
  assert.equal(Object.hasOwn(official.items[1], 'officialAccountKind'), false)
  assert.equal(Object.hasOwn(official.items[2], 'officialAccountKind'), false)
  const named = conversationPageResponse({ items: [
    { ...item, id: 'wxid_friend', displayName: '备注甲', remark: '备注甲', nickname: '原昵称甲' },
    { ...item, id: 'wxid_bare', displayName: 'wxid_bare', remark: '', nickname: '' }
  ], nextCursor: new Uint8Array() }, 'a', new Uint8Array(), 100)
  assert.equal(named.items[0].remark, '备注甲')
  assert.equal(named.items[0].nickname, '原昵称甲')
  assert.equal(Object.hasOwn(named.items[1], 'remark'), false)
  assert.equal(Object.hasOwn(named.items[1], 'nickname'), false)
})
test('foreign accounts, stalled cursors, oversize and missing pages are errors, not empty success', () => {
  assert.throws(() => conversationPageResponse(undefined, 'a', new Uint8Array(), 100), /MISSING/)
  assert.throws(() => conversationPageResponse({ items: [item], nextCursor: new Uint8Array() }, 'other', new Uint8Array(), 100), /INVALID/)
  assert.throws(() => conversationPageResponse({ items: [item], nextCursor: new Uint8Array() }, 'a', new Uint8Array(), 0), /INVALID/)
  assert.throws(() => conversationPageResponse({ items: [], nextCursor: new Uint8Array([1]) }, 'a', new Uint8Array([1]), 100), /STALLED/)
})
