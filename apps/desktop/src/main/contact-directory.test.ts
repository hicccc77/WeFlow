import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTACT_CATEGORIES, contactDirectoryOptions } from '../shared/contact-directory.ts'
import { contactDirectoryFromWire } from './contact-directory-wire.ts'

test('directory selections are explicit, canonical and bounded', () => {
  const base = { query: ' Alice ', categories: ['group', 'friend', 'friend'], limit: 50, offset: 0 }
  assert.deepEqual(contactDirectoryOptions(base), { ...base, query: 'Alice', categories: ['friend', 'group'] })
  assert.deepEqual(contactDirectoryOptions({ ...base, categories: [] }).categories, [])
  for (const patch of [{ categories: ['other'] }, { categories: 'friend' }, { limit: 0 }, { offset: -1 }, { query: '坏'.repeat(400) }, { query: 'a\0b' }]) {
    assert.throws(() => contactDirectoryOptions({ ...base, ...patch }))
  }
})

test('an old or malformed component cannot masquerade as an empty directory', () => {
  assert.throws(() => contactDirectoryFromWire(undefined), /COMPONENT_UPGRADE_REQUIRED/)
  assert.throws(() => contactDirectoryFromWire({ items: [], counts: [], total: 0, hasMore: false }), /RESPONSE_INVALID/)
  const counts = CONTACT_CATEGORIES.map(item => ({ category: item.id, count: item.id === 'friend' ? 3 : 0 }))
  const page = contactDirectoryFromWire({ items: [], counts, total: 0, hasMore: false })
  assert.equal(page.counts.friend, 3)
  assert.equal(page.total, 0)
  assert.throws(() => contactDirectoryFromWire({ items: [], counts: [...counts, counts[0]], total: 0, hasMore: false }))
})

test('contact category and full precision flags survive the bridge', () => {
  const contact = { username: 'friend', displayName: 'Alice', alias: '', remark: '', nickname: '', avatarRef: '', remoteAvatarRef: '', localType: 1, flags: 9007199254740993n, sourceTable: 'contact', fields: [] }
  const page = contactDirectoryFromWire({ items: [{ contact, category: 'friend', officialAccountKind: '' }], counts: CONTACT_CATEGORIES.map(item => ({ category: item.id, count: item.id === 'friend' ? 1 : 0 })), total: 1, hasMore: false })
  assert.equal(page.items[0].flags, '9007199254740993')
  assert.equal(page.items[0].category, 'friend')
})
