import type { WeFlowLiteMessage } from '../../../src/shared/bridge'

export const mediaToken = (value: number) => `media1_${value.toString(16).padStart(32, '0')}`
export const fixtureSticker = (fresh: boolean): WeFlowLiteMessage => ({ id: `embed1_${'a'.repeat(64)}`, conversationId: 'fixture-chat',
  sourceId: '', sentAtUnixMs: '1000', direction: 1, kind: 'sticker', text: '[表情]', refs: [], mediaResolveToken: mediaToken(fresh ? 12 : 11) })
export function fixtureRecord(fresh = false, offset = 0): WeFlowLiteMessage {
  return { id: 'fixture-record', serverId: '1', conversationId: 'fixture-chat', sourceId: 'fixture', sentAtUnixMs: '1000',
    direction: 1, kind: 'chat-record', text: '[聊天记录]', refs: [], mediaResolveToken: mediaToken(fresh ? 2 : 1),
    display: { kind: 'chat-record', title: '虚构记录首次打开回归', record: { offset, total: 45, ...(offset < 40 ? { nextOffset: offset + 20 } : {}) },
      items: Array.from({ length: Math.min(20, 45 - offset) }, (_, index) => ({ sender: '虚构用户', kind: index + offset === 0 ? 'sticker' : 'text',
        text: `虚构内容 ${index + offset + 1}`, ...(index + offset === 0 ? { message: fixtureSticker(fresh) } : {}) })) } }
}
