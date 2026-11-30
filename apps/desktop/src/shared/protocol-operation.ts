/** Closed semantic contract. The private component owns provider encoding. */
export const PROTOCOL_ACTIONS = ['message.history','message.forward','message.at', 'message.link', 'message.quote', 'message.revoke',
  'message.contact', 'message.location', 'message.music', 'message.mini_program',
  'media.image', 'media.emoji', 'media.video', 'media.voice', 'media.file',
  'moments.like', 'moments.unlike', 'moments.comment', 'moments.delete_comment',
  'red_packet.prepare', 'red_packet.open', 'transfer.query', 'transfer.accept', 'transfer.refund'] as const
export type ProtocolAction = typeof PROTOCOL_ACTIONS[number]
export type ProtocolHistoryRecord={kind:string;content:string;sender:string;senderName?:string;senderAvatarUrl?:string;createdAt:number;localId:string;serverId?:string}
export type ProtocolOperation = {
  action: ProtocolAction
  text?: string; mentions?: string[]; title?: string; description?: string; url?: string
  displayName?: string; mimeType?: string; objectRef?: string; sizeBytes?: number; rawSha256?: string
  messageId?: string; clientMessageId?: string; createdAt?: number; sender?: string; senderDisplayName?: string
  quotedText?: string; quotedType?: number; momentId?: string; commentId?: number
  nativeUrl?: string; transactionId?: string; invalidTime?: string; preparationId?: string; confirmed?: boolean
  durationMs?: number; width?: number; height?: number
  quotedKind?: string
  thumbUrl?: string; sourceUsername?: string; sourceName?: string
  sourceContent?: string; sourceKind?: string
  records?:ProtocolHistoryRecord[]
  contact?: { username: string; nickname: string; alias?: string; avatarUrl?: string; signature?: string; province?: string; city?: string; country?: string }
  location?: { latitude: string; longitude: string; label?: string; name?: string; scale?: number }
  music?: { title: string; artist?: string; url: string; dataUrl?: string; lowDataUrl?: string; thumbUrl?: string }
  miniProgram?: { appId: string; appUsername: string; title: string; description?: string; pagePath: string; thumbUrl: string; version?: number }
}
export type ProtocolMediaSelection = { objectRef: string; displayName: string; mimeType: string; sizeBytes: number; rawSha256: string; previewDataUrl?: string }
export type ProtocolImageInput = { bytes: ArrayBuffer; displayName: string; mimeType: string }
export type ProtocolMediaKind = 'image' | 'emoji' | 'video' | 'voice' | 'file'
const textFields = ['text', 'title', 'description', 'url', 'displayName', 'mimeType', 'objectRef', 'rawSha256',
  'messageId', 'clientMessageId', 'sender', 'senderDisplayName', 'quotedText', 'momentId', 'nativeUrl', 'transactionId', 'invalidTime', 'preparationId', 'quotedKind', 'thumbUrl', 'sourceUsername', 'sourceName','sourceContent','sourceKind'] as const
const numberFields = ['sizeBytes', 'createdAt', 'quotedType', 'commentId', 'durationMs', 'width', 'height'] as const
export function parseProtocolOperation(input: unknown): ProtocolOperation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('MESSAGE_OPERATION_INVALID')
  const value = input as Record<string, unknown>
  const allowed = new Set<string>(['action', 'mentions', 'confirmed', 'contact', 'location', 'music', 'miniProgram', 'records', ...textFields, ...numberFields])
  if (Object.keys(value).some(key => !allowed.has(key)) || !PROTOCOL_ACTIONS.includes(value.action as ProtocolAction)) throw new Error('MESSAGE_OPERATION_INVALID')
  for (const key of textFields) if (value[key] !== undefined && (typeof value[key] !== 'string' || (value[key] as string).includes('\0') || (value[key] as string).length > 65536)) throw new Error('MESSAGE_OPERATION_INVALID')
  for (const key of numberFields) if (value[key] !== undefined && (!Number.isSafeInteger(value[key]) || Number(value[key]) < 0 || Number(value[key]) > (key === 'sizeBytes' ? 64 * 1024 * 1024 : 0xffffffff))) throw new Error('MESSAGE_OPERATION_INVALID')
  if (value.mentions !== undefined && (!Array.isArray(value.mentions) || value.mentions.length > 100 || value.mentions.some(id => typeof id !== 'string' || !id || id.length > 512))) throw new Error('MESSAGE_OPERATION_INVALID')
  if (value.confirmed !== undefined && typeof value.confirmed !== 'boolean') throw new Error('MESSAGE_OPERATION_INVALID')
  if(value.records!==undefined){
    if(!Array.isArray(value.records)||value.records.length<1||value.records.length>100)throw new Error('MESSAGE_HISTORY_INVALID')
    for(const record of value.records){
      if(!record||typeof record!=='object'||Array.isArray(record)||Object.keys(record).some(k=>!['kind','content','sender','senderName','senderAvatarUrl','createdAt','localId','serverId'].includes(k)))throw new Error('MESSAGE_HISTORY_INVALID')
      for(const key of ['kind','content','sender','senderName','senderAvatarUrl','localId','serverId'])if(record[key]!==undefined&&(typeof record[key]!=='string'||record[key].includes('\0')||record[key].length>65536))throw new Error('MESSAGE_HISTORY_INVALID')
      if(!['text','image','video','file','link','app','chat-record'].includes(record.kind)||typeof record.content!=='string'||!record.content||typeof record.sender!=='string'||!record.sender||!Number.isSafeInteger(record.createdAt)||record.createdAt<=0||record.createdAt>0xffffffff||!String(record.localId).match(/^[1-9]\d{0,19}$/u))throw new Error('MESSAGE_HISTORY_INVALID')
    }
  }
  const nested = {
    contact: ['username', 'nickname', 'alias', 'avatarUrl', 'signature', 'province', 'city', 'country'],
    location: ['latitude', 'longitude', 'label', 'name', 'scale'],
    music: ['title', 'artist', 'url', 'dataUrl', 'lowDataUrl', 'thumbUrl'],
    miniProgram: ['appId', 'appUsername', 'title', 'description', 'pagePath', 'thumbUrl', 'version'],
  }
  for (const [name, fields] of Object.entries(nested)) {
    if (value[name] === undefined) continue
    const card = value[name]
    if (!card || typeof card !== 'object' || Array.isArray(card)) throw new Error('MESSAGE_CARD_INVALID')
    for (const [key, item] of Object.entries(card)) {
      if (!fields.includes(key) || (key === 'scale' || key === 'version'
        ? !Number.isSafeInteger(item) || Number(item) < 0 || Number(item) > 2147483647
        : typeof item !== 'string' || item.length > 8192 || item.includes('\0'))) throw new Error('MESSAGE_CARD_INVALID')
    }
  }
  if (['red_packet.open', 'transfer.accept', 'transfer.refund'].includes(String(value.action)) && value.confirmed !== true) throw new Error('MESSAGE_PAYMENT_CONFIRMATION_REQUIRED')
  return { ...value } as ProtocolOperation
}
export function protocolOperationCanonical(value: ProtocolOperation): string {
  const compact = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(compact)
    if (!value || typeof value !== 'object') return value
    const fields: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined || item === '' || item === false || item === 0 || (Array.isArray(item) && !item.length)) continue
      fields[key.replace(/[A-Z]/gu, c => `_${c.toLowerCase()}`)] = compact(item)
    }
    return Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  }
  return JSON.stringify(compact(value))
}
