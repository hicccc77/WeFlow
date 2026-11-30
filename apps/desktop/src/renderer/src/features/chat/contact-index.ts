import { queryOptions } from '@tanstack/react-query'
import { CONTACT_CATEGORIES, type ClassifiedContact, type ContactDirectoryPage } from '../../../../shared/contact-directory.ts'

/**
 * The account's whole classified address book as username → the few fields a sender
 * card shows. Built once per account session from the directory's unfiltered
 * snapshot (the data host classifies the contact table once for it, where a
 * per-username search classifies it again for every new name), then every card is
 * a map lookup. Raw native fields are dropped page by page.
 */
export type IndexedContact = Pick<ClassifiedContact, 'username' | 'category' | 'alias' | 'remark' | 'nickname' | 'avatarRef'>
export type ContactIndex = ReadonlyMap<string, IndexedContact>

export const CONTACT_INDEX_PAGE = 1000
/** 100 000 contacts, the data host's own source limit. */
export const CONTACT_INDEX_MAX_PAGES = 100

const ALL_CATEGORIES = CONTACT_CATEGORIES.map(item => item.id)

export function slimContact(item: ClassifiedContact): IndexedContact {
  return { username: item.username, category: item.category, alias: item.alias, remark: item.remark, nickname: item.nickname, avatarRef: item.avatarRef }
}

/** Pages through the unfiltered directory; stops on the last page, an empty page or the page bound. */
export async function buildContactIndex(readPage: (offset: number) => Promise<ContactDirectoryPage>, signal?: AbortSignal): Promise<ContactIndex> {
  const index = new Map<string, IndexedContact>()
  let offset = 0
  for (let page = 0; page < CONTACT_INDEX_MAX_PAGES; page++) {
    if (signal?.aborted) throw new Error('CONTACT_INDEX_CANCELED')
    const result = await readPage(offset)
    for (const item of result.items) if (!index.has(item.username)) index.set(item.username, slimContact(item))
    offset += result.items.length
    if (!result.hasMore || !result.items.length) break
  }
  return index
}

export function contactIndexQueryOptions(accountId: string, accountEpoch: number) {
  return queryOptions({
    networkMode: 'always',
    queryKey: ['contact-index', accountId, accountEpoch] as const,
    queryFn: ({ signal }) => buildContactIndex(offset => window.weflowLite.data.contactDirectory(accountId, {
      query: '', categories: [...ALL_CATEGORIES], limit: CONTACT_INDEX_PAGE, offset
    }), signal),
    enabled: Boolean(accountId),
    retry: false,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false
  })
}
