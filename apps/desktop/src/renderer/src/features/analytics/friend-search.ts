import type { ContactCategory, ContactDirectoryOptions, ContactDirectoryPage } from '../../../../shared/contact-directory.ts'
import { MAX_ANALYTICS_CONVERSATIONS } from '../../../../shared/aggregate-analysis.ts'

/**
 * Friend search shared by the 双人报告 picker and 排除好友: the local name / wxid
 * match plus one keyword search in the data runtime contact directory, which also
 * matches 微信号 (alias), remark, nickname and pinyin. Directory hits only add
 * rows that are already in the ranking; the ranking order never changes.
 */

export const FRIEND_SEARCH_DEBOUNCE_MS = 250
/** Blocked contacts can still have private chats in the ranking, so they stay searchable by 微信号 too. */
export const FRIEND_DIRECTORY_CATEGORIES: readonly ContactCategory[] = ['friend', 'former_friend', 'blocked']
/** The directory bridge accepts at most 1000 contacts per call. */
export const FRIEND_DIRECTORY_PAGE_SIZE = 1000
/** Bound the directory walk independently of each 1000-contact page. */
export const FRIEND_DIRECTORY_MAX_PAGES = Math.ceil(MAX_ANALYTICS_CONVERSATIONS / FRIEND_DIRECTORY_PAGE_SIZE)
const MAX_DIRECTORY_QUERY_BYTES = 1024

/** Every directory contact that matched one query, with its alias ('' when it has none). */
export type DirectoryMatches = {
  aliases: ReadonlyMap<string, string>
  /** More matches existed than the pages read; the UI must say so rather than drop them silently. */
  truncated: boolean
}

export type FriendSearchStatus = 'idle' | 'searching' | 'ready' | 'unavailable' | 'truncated'

/** Trimmed search text; '' means no search. */
export const friendSearchNeedle = (value: string) => value.trim()

/** The text sent to the directory, or '' when the bridge would reject it (over 1024 bytes or a NUL): no 微信号 is that long. */
export function directoryQueryText(needle: string): string {
  const text = needle.trim()
  if (!text || text.includes('\0') || new TextEncoder().encode(text).byteLength > MAX_DIRECTORY_QUERY_BYTES) return ''
  return text
}

export function friendDirectoryOptions(query: string, offset: number): ContactDirectoryOptions {
  return { query, categories: [...FRIEND_DIRECTORY_CATEGORIES], limit: FRIEND_DIRECTORY_PAGE_SIZE, offset }
}

/**
 * Reads the directory's matches page by page (offset advances by the items
 * returned, 1000 for a full page) while it reports more, up to `maxPages`.
 * Stopping early, or a page that claims more but returns nothing, marks the
 * result truncated.
 */
export async function collectDirectoryMatches(
  fetchPage: (offset: number) => Promise<ContactDirectoryPage>,
  { maxPages = FRIEND_DIRECTORY_MAX_PAGES, signal }: { maxPages?: number; signal?: AbortSignal } = {}
): Promise<DirectoryMatches> {
  const aliases = new Map<string, string>()
  let offset = 0
  for (let page = 0; page < maxPages; page++) {
    signal?.throwIfAborted()
    const result = await fetchPage(offset)
    for (const item of result.items) {
      if (item.username && !aliases.has(item.username)) aliases.set(item.username, item.alias?.trim() ?? '')
    }
    if (!result.hasMore) return { aliases, truncated: false }
    if (!result.items.length) return { aliases, truncated: true }
    offset += result.items.length
  }
  return { aliases, truncated: true }
}

/** The existing local match: display name or wxid, case-insensitive. */
export function localFriendMatch(needle: string, name: string, id: string): boolean {
  const text = needle.toLowerCase()
  return name.toLowerCase().includes(text) || id.toLowerCase().includes(text)
}

/**
 * The union of local matches and directory matches, intersected with `rows`
 * and kept in their order (ranks are those of the full list).
 */
export function mergeFriendMatches<T>(
  rows: readonly T[],
  needle: string,
  identity: (row: T) => { id: string; name: string },
  directory?: Pick<DirectoryMatches, 'aliases'>
): T[] {
  const text = friendSearchNeedle(needle)
  if (!text) return [...rows]
  return rows.filter(row => {
    const { id, name } = identity(row)
    return localFriendMatch(text, name, id) || Boolean(directory?.aliases.has(id))
  })
}

/**
 * Directory matches apply only to the text they were read for, so a result of
 * an older keystroke never widens the current one.
 */
export function currentDirectoryMatches(needle: string, settledNeedle: string, result: DirectoryMatches | undefined): DirectoryMatches | undefined {
  return needle && needle === settledNeedle && directoryQueryText(needle) ? result : undefined
}

export function friendSearchStatus({ needle, settledNeedle, supported, failed, result }: {
  needle: string
  settledNeedle: string
  supported: boolean
  /** The directory read for `settledNeedle` failed. */
  failed: boolean
  result: DirectoryMatches | undefined
}): FriendSearchStatus {
  if (!needle) return 'idle'
  if (!directoryQueryText(needle)) return 'ready'
  if (!supported) return 'unavailable'
  if (needle !== settledNeedle) return 'searching'
  if (failed) return 'unavailable'
  if (!result) return 'searching'
  return result.truncated ? 'truncated' : 'ready'
}

/** Inline hint for a search state; idle and ready need none. */
export function friendSearchHint(status: FriendSearchStatus): string {
  if (status === 'searching') return '正在按微信号查找…'
  if (status === 'unavailable') return '微信号搜索暂不可用，当前只按名称和 wxid 匹配。'
  if (status === 'truncated') return `按微信号匹配到的联系人超过 ${(FRIEND_DIRECTORY_PAGE_SIZE * FRIEND_DIRECTORY_MAX_PAGES).toLocaleString('en-US')} 个，只核对了前面这些；请输入更完整的关键词。`
  return ''
}

export const NO_WECHAT_ID = '未设置微信号'

/** 微信号 as WeFlow derives it: the alias, else a username that is not a generated wxid_ one. */
export function wechatIdOf(username: string, alias?: string): string {
  const value = alias?.trim()
  if (value) return value
  return username && !username.startsWith('wxid_') ? username : ''
}

/**
 * Picker row subtitle. `alias` is undefined while no contact record is known
 * (loading, failed or not in the address book): then only a non-wxid username
 * is shown. 未设置微信号 (WeFlow's copy) appears only for a contact that was
 * read and really has neither.
 */
export function wechatIdLabel(username: string, alias: string | undefined): string {
  return wechatIdOf(username, alias) || (alias === undefined ? '' : NO_WECHAT_ID)
}
