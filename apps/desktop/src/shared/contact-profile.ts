/**
 * Typed profile of one contact or group, decoded by the data owner
 * (alpha-wcdb). The renderer never parses `extra_buffer` or flag bits itself;
 * empty strings and zeroes mean "not recorded".
 */
export type ContactProfileGroupRef = { username: string; displayName: string; avatarRef: string }

/** One friend request with this person; `outgoing` when the account owner sent it. */
export type ContactFriendVerification = {
  /** Unix milliseconds as a decimal string; '' when not recorded. */
  sentAtUnixMs: string
  outgoing: boolean
  /** Greeting text as decoded by the data owner; '' when none was kept. */
  content: string
}

export type ContactProfile = {
  username: string
  /** 0 unknown, 1 male, 2 female. */
  gender: 0 | 1 | 2
  signature: string
  /** Localized "国家 省 市" when the data owner knows the codes, otherwise the raw values. */
  region: string
  /** WeChat add-scene code; 0 when not recorded. */
  addScene: number
  /** e.g. 通过群聊添加; '' when the scene is unknown. */
  addSceneLabel: string
  /** Unix milliseconds as a decimal string; '' when not recorded. */
  addedAtUnixMs: string
  description: string
  labels: string[]
  /** OpenIM / 企业微信 corporation name, without the leading @. */
  enterpriseName: string
  bigAvatarRef: string
  commonGroups: ContactProfileGroupRef[]
  commonGroupCount: number
  commonGroupsTruncated: boolean
  /** Groups only. */
  memberCount: number
  ownerUsername: string
  announcement: string
  /** People only: the newest requests first, at most CONTACT_PROFILE_FRIEND_VERIFICATION_LIMIT. */
  friendVerifications: ContactFriendVerification[]
  /** Every recorded request, including any beyond friendVerifications. */
  friendVerificationCount: number
}

export const CONTACT_PROFILE_COMMON_GROUP_LIMIT = 20
/** The data owner's fixed page of newest friend requests. */
export const CONTACT_PROFILE_FRIEND_VERIFICATION_LIMIT = 20

export function contactProfileUsername(value: unknown): string {
  if (typeof value !== 'string') throw new Error('CONTACT_PROFILE_REQUEST_INVALID')
  const username = value.trim()
  if (!username || new TextEncoder().encode(username).length > 256 || username.includes('\0')) throw new Error('CONTACT_PROFILE_REQUEST_INVALID')
  return username
}
