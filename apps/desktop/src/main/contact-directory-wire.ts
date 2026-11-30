import type { ContactDirectoryPage as WirePage } from '@weflow-lite/protocol/alpha/native/v1/native'
import { CONTACT_CATEGORIES, isContactCategory, type ContactDirectoryPage } from '../shared/contact-directory.ts'

export function contactDirectoryFromWire(page: WirePage | undefined): ContactDirectoryPage {
  if (!page) throw new Error('CONTACT_DIRECTORY_COMPONENT_UPGRADE_REQUIRED')
  const counts = Object.fromEntries(CONTACT_CATEGORIES.map(item => [item.id, 0])) as ContactDirectoryPage['counts']
  const seen = new Set<string>()
  for (const item of page.counts) {
    if (!isContactCategory(item.category) || seen.has(item.category) || !Number.isSafeInteger(item.count) || item.count < 0) throw new Error('CONTACT_DIRECTORY_RESPONSE_INVALID')
    seen.add(item.category)
    counts[item.category] = item.count
  }
  if (seen.size !== CONTACT_CATEGORIES.length || !Number.isSafeInteger(page.total) || page.total < 0) throw new Error('CONTACT_DIRECTORY_RESPONSE_INVALID')
  const items = page.items.map(({ contact, category, officialAccountKind }) => {
    if (!contact || !contact.username || !isContactCategory(category)) throw new Error('CONTACT_DIRECTORY_RESPONSE_INVALID')
    return { ...contact, flags: contact.flags.toString(), category, officialAccountKind }
  })
  if (items.length > page.total) throw new Error('CONTACT_DIRECTORY_RESPONSE_INVALID')
  return { items, counts, total: page.total, hasMore: page.hasMore }
}
