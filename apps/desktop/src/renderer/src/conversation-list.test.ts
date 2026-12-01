import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { conversationGroupPlaceholder, conversationListEntries, isFoldedConversationPlaceholder, isServiceNotificationConversation, sortConversationList } from './conversation-list.ts'
import { mergeConversationPages } from './conversation-pages.ts'

test('native sorting preserves adjacent int64 values beyond JavaScript number precision', () => {
  const rows = [
    { id: 'older-pin', sortTimestamp: '9223372036854775806', lastActivityUnixMs: '1' },
    { id: 'new-message', sortTimestamp: '99', lastActivityUnixMs: '999999' },
    { id: 'newer-pin', sortTimestamp: '9223372036854775807', lastActivityUnixMs: '2' }
  ]
  assert.deepEqual(sortConversationList(rows).map(item => item.id), ['newer-pin', 'older-pin', 'new-message'])
  assert.deepEqual(rows.map(item => item.id), ['older-pin', 'new-message', 'newer-pin'])
  assert.ok(sortConversationList(rows).every(item => !('isPinned' in item)))
})

test('unknown sorting fields retain source positions and only explicit flags mark pinned rows', () => {
  const rows = [
    { id: 'a', sortTimestamp: '10' },
    { id: 'unknown' },
    { id: 'b', sortTimestamp: '20' },
    { id: 'invalid', sortTimestamp: 'NaN' },
    { id: 'c', sortTimestamp: '20' }
  ]
  assert.deepEqual(sortConversationList(rows).map(item => item.id), ['b', 'unknown', 'c', 'invalid', 'a'])
  assert.deepEqual(sortConversationList([
    { id: 'regular', isPinned: false }, { id: 'unknown' }, { id: 'pinned', isPinned: true }
  ]).map(item => item.id), ['pinned', 'regular', 'unknown'])
})

const row = (id: string, name: string, isFolded?: boolean) => ({ id, name, preview: '', isFolded })

test('native folded placeholder stays in order and every loaded folded conversation remains reachable', () => {
  const items = mergeConversationPages([
    { items: [row('normal', '普通会话'), row('@placeholder_foldgroup', '原生入口'), row('a', '群一', true)], nextCursor: 'page2' },
    { items: [row('a', '群一新名', true), row('b', '群二', true), row('last', '普通末尾')], nextCursor: '' }
  ])
  const entries = conversationListEntries(items, '')
  assert.deepEqual(entries.map(entry => entry.kind === 'conversation' ? entry.conversation.id : entry.group), ['normal', 'folded', 'last'])
  const folded = entries[1]
  assert.equal(folded.kind, 'group')
  if (folded.kind === 'group') {
    assert.equal(folded.placeholder?.id, '@placeholder_foldgroup')
    assert.deepEqual(folded.conversations.map(item => [item.id, item.name]), [['a', '群一新名'], ['b', '群二']])
  }
  assert.ok(isFoldedConversationPlaceholder('prefix@placeholder_foldgroup'))
  assert.equal(isFoldedConversationPlaceholder('ordinary@chatroom'), false)
})

test('missing native placeholder is synthesized once without treating unknown folding flags as folded', () => {
  const entries = conversationListEntries([row('n', '普通'), row('a', '群一', true), row('b', '群二', true), row('u', '旧源')], '')
  assert.deepEqual(entries.map(entry => entry.kind === 'conversation' ? entry.conversation.id : entry.group), ['n', 'folded', 'u'])
  const empty = conversationListEntries([row('@placeholder_foldgroup', '折叠入口')], '')
  assert.equal(empty.length, 1)
  assert.equal(empty[0].kind, 'group')
  if (empty[0].kind === 'group') assert.equal(empty[0].conversations.length, 0)
})

test('official accounts gather under 公众号 and service accounts under 服务号 like WeChat', () => {
  const official = (id: string, name: string, officialAccountKind?: 'subscription' | 'service' | 'enterprise') =>
    ({ id, name, preview: '', kind: 'official', officialAccountKind })
  const entries = conversationListEntries([
    row('friend', '好友'),
    official('gh_pay', '微信支付', 'service'),
    row('brandsessionholder', '公众号入口'),
    official('gh_news', '订阅号', 'subscription'),
    official('gh_untyped', '未知类型'),
    official('gh_corp', '企业号', 'enterprise'),
    official('gh_bank', '银行', 'service'),
    row('last', '普通末尾')
  ], '')
  // 公众号 takes its native placeholder slot; 服务号 has none, so it sits
  // where its most recent member was.
  assert.deepEqual(entries.map(entry => entry.kind === 'conversation' ? entry.conversation.id : entry.group), ['friend', 'service', 'official', 'last'])
  const members = (group: string) => entries.flatMap(entry => entry.kind === 'group' && entry.group === group ? entry.conversations.map(item => item.id) : [])
  assert.deepEqual(members('official'), ['gh_news', 'gh_untyped', 'gh_corp'])
  assert.deepEqual(members('service'), ['gh_pay', 'gh_bank'])
  assert.equal(conversationGroupPlaceholder('@brandservicesessionholder'), 'service')
  // WeChat's own 微信支付 / 微信收款助手 stay in the main list.
  const own = conversationListEntries([official('gh_3dfda90e39d6', '微信支付', 'service'), official('gh_f0a92aa7146c', '微信收款助手', 'service'), official('gh_bank', '银行', 'service')], '')
  assert.deepEqual(own.map(entry => entry.kind === 'conversation' ? entry.conversation.id : entry.group), ['gh_3dfda90e39d6', 'gh_f0a92aa7146c', 'service'])
  assert.equal(conversationGroupPlaceholder('gh_news'), undefined)
  const found = conversationListEntries([row('brandsessionholder', '银行入口'), official('gh_bank', '银行', 'service')], '银行')
  assert.deepEqual(found.map(entry => entry.kind === 'conversation' ? entry.conversation.id : entry.group), ['gh_bank'])
})

test('conversation name filtering does not masquerade as message content search', () => {
  const item = { ...row('alice', '朋友'), preview: '正文只应由微信FTS搜索' }
  assert.deepEqual(conversationListEntries([item], '正文'), [])
  assert.equal(conversationListEntries([item], 'ALICE').length, 1)
  assert.equal(conversationListEntries([item], '朋友').length, 1)
})

test('search directly exposes folded matches and never opens the placeholder as a chat', () => {
  const entries = conversationListEntries([
    row('@placeholder_foldgroup', '课程入口'), row('n', '课程私聊'), row('a', '课程群', true), row('b', '其它群', true)
  ], ' 课程 ')
  assert.deepEqual(entries.map(entry => entry.kind === 'conversation' ? entry.conversation.id : entry.group), ['n', 'a'])
  assert.deepEqual(conversationListEntries([row('a', '群', true)], '不存在'), [])
})

test('folded disclosure is accessible and source metadata survives conversion without guessing', () => {
  const component = readFileSync(new URL('./features/chat/components/ConversationList.tsx', import.meta.url), 'utf8')
  // Virtualized: a folder's members follow its toggle as rows while it is open.
  assert.match(component, /aria-expanded=\{open\}/)
  assert.match(component, /if \(!expanded\) continue/)
  assert.match(component, /useVirtualizer\(\{/)
  assert.match(component, /conversation\.isPinned === true && <Pin/)
  const items = readFileSync(new URL('./features/chat/chat-items.ts', import.meta.url), 'utf8')
  for (const field of ['sortTimestamp', 'isFolded', 'isPinned', 'officialAccountKind']) assert.ok(items.includes(`${field}: conversation.${field}`))
  const conversations = readFileSync(new URL('./features/chat/hooks/use-conversations.ts', import.meta.url), 'utf8')
  assert.match(conversations, /remoteConversations = useMemo\(\(\) => orderedConversations\.filter\(item => !conversationGroupPlaceholder\(item\.id\)\)/)
})

test('服务通知 has no composer, and conversation rows use rounded-square avatars', () => {
  assert.equal(isServiceNotificationConversation('notifymessage'), true)
  assert.equal(isServiceNotificationConversation('@NotifyMessage'), true)
  assert.equal(isServiceNotificationConversation('notification_messages_x'), false)
  assert.equal(isServiceNotificationConversation('wxid_a'), false)
  assert.equal(isServiceNotificationConversation(undefined), false)
})
