/**
 * 其他资料: the typed categories classified by the data owner (alpha-wcdb
 * general-records-v1) over general.db, the chats' call messages and sns.db's
 * moment notices. The renderer never sees table rows, XML or buffers; empty
 * strings and zeroes mean "not recorded".
 */
export const GENERAL_RECORD_CATEGORIES = ['payments', 'friend_requests', 'revokes', 'calls', 'moment_interactions', 'searches'] as const
export type GeneralRecordCategory = typeof GENERAL_RECORD_CATEGORIES[number]

/** A username with the remark/nickname and small avatar contact.db keeps for it. */
export type GeneralPerson = { username: string; name: string; avatar: string }

export type TransferState = 'pending' | 'received' | 'returned' | 'expired' | 'unknown'
/** `missed`: opened but not received (e.g. another member's 专属红包). */
export type RedPacketState = 'received' | 'finished' | 'expired' | 'missed' | 'sent' | 'unopened'

type GeneralRecordBase = {
  /** Unique within its category. */
  id: string
  /** Record time in Unix milliseconds; 0 when not recorded. */
  atUnixMs: number
}

export type PaymentRecord = GeneralRecordBase & {
  category: 'payments'
  kind: 'transfer' | 'red_packet'
  conversation: GeneralPerson
  /** Transfers only. */
  payer: GeneralPerson | null
  receiver: GeneralPerson | null
  /** Red packets only. */
  sender: GeneralPerson | null
  /** `out` the account paid or sent, `in` it was paid or sent to, `other` a group transfer between others. */
  direction: 'in' | 'out' | 'other'
  state: TransferState | RedPacketState
  /** "¥22.00" as WeChat showed it; red packets keep no amount locally. */
  amount: string
  /** Transfer memo or red packet greeting. */
  note: string
  expiresAtUnixMs: number
  /** When a transfer was received or returned. */
  settledAtUnixMs: number
  /** 延时到账. */
  delayed: boolean
  transferId: string
  transactionId: string
  redPacketType: '' | 'normal' | 'lucky' | 'exclusive'
  /** 0 when not recorded. */
  redPacketCount: number
  sendId: string
  /** The chat message still exists (source of amount, memo and greeting). */
  messageFound: boolean
}

export type FriendRequestState = 'accepted' | 'pending' | 'outgoing' | 'expired' | 'unknown'

export type FriendRequestRecord = GeneralRecordBase & {
  category: 'friend_requests'
  person: GeneralPerson
  nickname: string
  direction: 'in' | 'out'
  state: FriendRequestState
  greeting: string
  scene: number
  /** e.g. 通过扫一扫添加; '' when the scene is not recorded. */
  sceneLabel: string
  remark: string
  /** Label names joined by "、". */
  labels: string
}

export type RevokeRecord = GeneralRecordBase & {
  category: 'revokes'
  /** `revoked` happened; `batch` is WeChat's index of own messages that can still be recalled together. */
  kind: 'revoked' | 'batch'
  conversation: GeneralPerson
  /** text, image, voice, …; '' when the message is gone. */
  messageKind: string
  messageText: string
  messageSentAtUnixMs: number
  /** The notice text WeChat stored with a revoke. */
  revokeContent: string
  batchId: string
  messageFound: boolean
}

export type SearchRecord = GeneralRecordBase & {
  category: 'searches'
  source: 'chat' | 'web' | 'brand'
  keyword: string
  /** The chat opened from a 聊天搜索 result. */
  conversation: GeneralPerson | null
}

/** From WeChat's own words; `answered_elsewhere` was picked up on another device. */
export type CallState = 'connected' | 'cancelled' | 'rejected' | 'no_answer' | 'busy' | 'answered_elsewhere' | 'unknown'

export type CallRecord = GeneralRecordBase & {
  category: 'calls'
  /** '' when the message does not say. */
  media: '' | 'voice' | 'video'
  /** `out` the account called; '' when neither the sender nor WeChat's words say. */
  direction: '' | 'in' | 'out'
  state: CallState
  /** WeChat's own words, e.g. 通话时长 01:05 or 对方已拒绝. */
  statusText: string
  /** Connected calls; 0 when not recorded. */
  durationSeconds: number
  /** 通话中断: connected, then dropped. */
  interrupted: boolean
  conversation: GeneralPerson
  /** Who placed a call in a group. */
  caller: GeneralPerson | null
}

export type MomentInteractionKind = 'like' | 'comment' | 'mention' | 'other'

/** The post a notice is about; `found` is false when this device no longer caches it. */
export type MomentInteractionPost = {
  /** The post's moment id (unsigned decimal), as the moments list reports it. */
  id: string
  atUnixMs: number
  found: boolean
  /** Whose post: the account's own or someone else's; '' when not cached. */
  owner: '' | 'self' | 'other'
  author: GeneralPerson | null
  text: string
  /** finder/finder_live: a shared 视频号/视频号直播, with the channel nickname in linkTitle. */
  kind: '' | 'text' | 'image' | 'video' | 'link' | 'finder' | 'finder_live'
  mediaCount: number
  linkTitle: string
}

export type MomentInteractionRecord = GeneralRecordBase & {
  category: 'moment_interactions'
  /** `mention`: the poster's own post mentions the account. */
  kind: MomentInteractionKind
  /** A comment answering one of the account's comments. */
  reply: boolean
  person: GeneralPerson
  /** The nickname WeChat stored with the notice. */
  nickname: string
  text: string
  /** A sticker or picture comment, whose text is often empty. */
  commentMedia: '' | 'sticker' | 'image'
  /** The comment was deleted; WeChat kept its text. */
  deleted: boolean
  post: MomentInteractionPost
}

export type GeneralRecord = PaymentRecord | FriendRequestRecord | RevokeRecord | CallRecord | MomentInteractionRecord | SearchRecord

export type GeneralRecordOf<C extends GeneralRecordCategory> = Extract<GeneralRecord, { category: C }>

export type GeneralRecordList<C extends GeneralRecordCategory = GeneralRecordCategory> = {
  category: C
  /** Newest first. */
  records: GeneralRecordOf<C>[]
  /** More records exist than one read returns. */
  truncated: boolean
}

export function isGeneralRecordCategory(value: unknown): value is GeneralRecordCategory {
  return typeof value === 'string' && (GENERAL_RECORD_CATEGORIES as readonly string[]).includes(value)
}
