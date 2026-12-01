import { accountDirectoryUsername } from '../../shared/account-discovery.ts'
export { CONTACT_EXACT_PREFIX, classifyAvatarSource, localAvatarDataUri, needsAvatarContact, readAvatarSource, selectAvatarSource, type AvatarSource } from '../../shared/avatar-source.ts'
/** A contact card's stranger ticket, matched against the address book's encrypt_username. */
export const CONTACT_TICKET_PREFIX = '__alpha_contact_ticket:'

/** A contact resolved for a search result is also the contact used by its avatar. */
export function senderContactQueryKey(accountId: string | undefined, accountEpoch: number, username: string | undefined, profileKey?: string) {
  const key = ['sender-contact', accountId, accountEpoch, username] as const
  return profileKey ? [...key, profileKey] as const : key
}

/** Same public image within one account epoch shares both bytes and failures. */
export function chatAvatarQueryKey(accountId: string | undefined, accountEpoch: number, url: string | undefined) {
  return ['chat-avatar', accountId, accountEpoch, url] as const
}

export function retryAvatarOnMount(errorUpdatedAt: number | undefined, now = Date.now()): boolean {
  return !errorUpdatedAt || now - errorUpdatedAt >= 30_000
}

/** Remount local failure/visibility state whenever its account, contact or supplied avatar changes. */
export function avatarIdentityKey(accountId?: string, username?: string, uri?: string, accountEpoch = 0): string {
  return JSON.stringify([accountId ?? '', username ?? '', uri ?? '', accountEpoch])
}

/** The contact table keys the account by the bare username, not by its folder name. */
export function accountContactUsername(subjectId: string): string {
  return accountDirectoryUsername(subjectId)
}
