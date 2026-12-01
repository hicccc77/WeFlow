import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { accountContactUsername, avatarIdentityKey, chatAvatarQueryKey, classifyAvatarSource, localAvatarDataUri, needsAvatarContact, readAvatarSource, retryAvatarOnMount, selectAvatarSource, senderContactQueryKey } from './chat-avatar.ts'
import { avatarUrl } from '../../main/avatar-reader.ts'

const raster = 'data:image/png;base64,iVBORw0KGgo='
const unsupported = [undefined, null, '', 'opaque-contact-avatar', 'avatar:123', 'C:\\avatars\\a.png', '/avatars/a.png', 'file:///C:/private.png',
  'blob:https://wx.qlogo.cn/123', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,not base64!', 'data:text/html;base64,AAAA',
  'https://127.0.0.1/a', 'https://wx.qlogo.cn.evil.test/a', 'https://qlogo.cn@evil.test/a', 'https://user:password@wx.qlogo.cn/a',
  'https://wx.qlogo.cn:123/a', 'https://wx.qlogo.cn/' + 'x'.repeat(2048), 'data:image/png;base64,' + 'a'.repeat(350_000)]

test('offline avatar display accepts only bounded raster data', () => {
  const value = 'data:image/png;base64,iVBORw0KGgo='
  assert.equal(localAvatarDataUri(value), value)
  for (const input of ['data:image/svg+xml;base64,PHN2Zz4=', 'file:///private', 'data:text/html;base64,AAAA', 'data:image/png;base64,' + 'a'.repeat(350_000)]) assert.equal(localAvatarDataUri(input), undefined)
})

test('account folder names resolve to the contact username that owns the avatar', () => {
  assert.equal(accountContactUsername('wxid_fixtureaccount_02b8'), 'wxid_fixtureaccount')
  assert.equal(accountContactUsername('wxid_plain'), 'wxid_plain')
  assert.equal(accountContactUsername(' custom_id_a1b2 '), 'custom_id')
  assert.equal(accountContactUsername('customid'), 'customid')
  assert.equal(accountContactUsername(''), '')
})

test('renderer source classification exactly preserves Main CDN policy and keeps bounded raster data local', () => {
  assert.deepEqual(classifyAvatarSource(raster), { kind: 'data', value: raster })
  for (const value of unsupported) {
    assert.equal(classifyAvatarSource(value), undefined)
    assert.throws(() => avatarUrl(value), /AVATAR_URL_INVALID/)
  }
  for (const value of ['http://wx.qlogo.cn/mmhead/a/132', 'https://thirdwx.qlogo.cn/a', 'https://mmbiz.qpic.cn/a', 'HTTPS://WX.QLOGO.CN/a']) {
    assert.deepEqual(classifyAvatarSource(value), { kind: 'remote', value: avatarUrl(value) })
  }
})

test('unsupported and local data sources never invoke avatar IPC, including repeated unsupported reads', async () => {
  const calls: string[] = []
  const remote = async (url: string) => { calls.push(url); return raster }
  for (const value of unsupported) {
    assert.equal(await readAvatarSource(value, remote), '')
    assert.equal(await readAvatarSource(value, remote), '')
  }
  assert.equal(await readAvatarSource(raster, remote), raster)
  assert.deepEqual(calls, [])
  assert.equal(await readAvatarSource('HTTPS://WX.QLOGO.CN/avatar', remote), raster)
  assert.deepEqual(calls, ['https://wx.qlogo.cn/avatar'])
  await assert.rejects(readAvatarSource('https://wx.qlogo.cn/avatar', async () => 'file:///private.png'), /AVATAR_CONTENT_INVALID/)
})

test('invalid contact references do not shadow a valid supplied avatar and unsupported supplied references request contact fallback', () => {
  const uri = 'https://wx.qlogo.cn/supplied'
  for (const profile of unsupported) assert.equal(selectAvatarSource(uri, profile)?.value, uri)
  assert.equal(selectAvatarSource(raster, 'opaque')?.value, raster)
  assert.equal(selectAvatarSource('opaque', uri)?.value, uri)
  assert.equal(selectAvatarSource('opaque', undefined), undefined)
  assert.equal(needsAvatarContact('opaque'), true)
  assert.equal(needsAvatarContact(uri), false)
  assert.equal(needsAvatarContact(raster), false)
  assert.equal(needsAvatarContact(uri, [uri]), true)
  assert.equal(needsAvatarContact(raster, [raster]), true, 'a decode failure permits a contact lookup')
})

test('candidate failures fall through once, never poison a different candidate and do not repeat unsupported IPC', async () => {
  const uri = 'https://wx.qlogo.cn/supplied'
  const profile = 'https://wx.qlogo.cn/contact'
  const replacement = 'https://wx.qlogo.cn/replacement'
  const failed: string[] = []
  const calls: string[] = []
  const remote = async (url: string) => { calls.push(url); if (url === profile) throw new Error('AVATAR_FETCH_FAILED'); return raster }
  const first = selectAvatarSource(uri, profile, failed)!
  await assert.rejects(readAvatarSource(first.value, remote), /AVATAR_FETCH_FAILED/)
  failed.push(first.value)
  const fallback = selectAvatarSource(uri, profile, failed)!
  assert.equal(fallback.value, uri)
  assert.equal(await readAvatarSource(fallback.value, remote), raster)
  failed.push(fallback.value) // The browser could reject these bytes during decoding.
  assert.equal(selectAvatarSource(uri, profile, failed), undefined)
  assert.equal(await readAvatarSource(selectAvatarSource(uri, profile, failed)?.value, remote), '')
  assert.equal(await readAvatarSource(selectAvatarSource(uri, profile, failed)?.value, remote), '')
  assert.deepEqual(calls, [profile, uri])
  const next = selectAvatarSource(replacement, 'invalid-profile', failed)!
  assert.equal(await readAvatarSource(next.value, remote), raster, 'another source can display even when its returned bytes match a previous failure')
  assert.deepEqual(calls, [profile, uri, replacement])
})

test('account, contact and supplied avatar changes reset local failures and keep visible-only remote loading', () => {
  const initial = avatarIdentityKey('account-a', 'alice', 'https://wx.qlogo.cn/a')
  assert.equal(initial, avatarIdentityKey('account-a', 'alice', 'https://wx.qlogo.cn/a'))
  assert.notEqual(initial, avatarIdentityKey('account-b', 'alice', 'https://wx.qlogo.cn/a'))
  assert.notEqual(initial, avatarIdentityKey('account-a', 'bob', 'https://wx.qlogo.cn/a'))
  assert.notEqual(initial, avatarIdentityKey('account-a', 'alice', 'https://wx.qlogo.cn/b'))
  const source = readFileSync(new URL('./components/workspace/ChatAvatar.tsx', import.meta.url), 'utf8')
  assert.notEqual(initial, avatarIdentityKey('account-a', 'alice', 'https://wx.qlogo.cn/a', 1))
  assert.match(source, /<AvatarImage key=\{avatarIdentityKey\(props.accountId, props.username, props.uri, accountEpoch\)\}/)
  assert.match(source, /useState<string\[\]>\(\[\]\)/, 'failure state belongs to the keyed avatar instance')
  assert.match(source, /enabled: visible && Boolean\(remote\)/)
  assert.match(source, /enabled: contactEnabled && visible && Boolean\(accountId && username\) && needsAvatarContact\(uri, failedSources\)/)
  assert.match(source, /chatAvatarQueryKey\(accountScope, accountEpoch, remote\)/, 'remote reads are shared by URL within each account epoch')
  assert.match(source, /senderContactQueryKey\(accountId, accountEpoch, username, profileKey\)/, 'account presentation uses its data-source identity; ordinary avatars keep shared contact reads')
  assert.match(source, /ownerDocument\.defaultView\?\.IntersectionObserver/)
  assert.match(source, /new Observer/)
  assert.match(source, /if \(imageSource\) fail\(imageSource\)/, 'decode failures belong to the rendered source, including a cached placeholder')
  assert.match(source, /<img key=\{imageSource\}/, 'late errors from a replaced image do not attach to its successor')
  assert.doesNotMatch(source, /avatarRef \|\| uri|failedSrc|setRemoteFailed/)
})

test('shared avatar keys preserve account epochs and failed mounts have a bounded cooldown', () => {
  assert.deepEqual(senderContactQueryKey('account-a', 2, 'alice'), ['sender-contact', 'account-a', 2, 'alice'])
  assert.notDeepEqual(senderContactQueryKey('account-a', 2, 'alice', 'source-a'), senderContactQueryKey('account-a', 2, 'alice', 'source-b'))
  assert.deepEqual(chatAvatarQueryKey('account-a', 2, 'https://wx.qlogo.cn/a'), ['chat-avatar', 'account-a', 2, 'https://wx.qlogo.cn/a'])
  assert.notDeepEqual(chatAvatarQueryKey('account-a', 2, 'https://wx.qlogo.cn/a'), chatAvatarQueryKey('account-b', 2, 'https://wx.qlogo.cn/a'))
  assert.notDeepEqual(chatAvatarQueryKey('account-a', 2, 'https://wx.qlogo.cn/a'), chatAvatarQueryKey('account-a', 3, 'https://wx.qlogo.cn/a'))
  assert.equal(retryAvatarOnMount(undefined, 1_000), true)
  assert.equal(retryAvatarOnMount(1_000, 30_999), false)
  assert.equal(retryAvatarOnMount(1_000, 31_000), true)
})
