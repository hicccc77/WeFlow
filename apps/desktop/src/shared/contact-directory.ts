import type { WeFlowLiteContact } from './bridge'

export const CONTACT_CATEGORIES = [
  { id: 'friend', label: '好友' },
  { id: 'group', label: '群聊' },
  { id: 'enterprise_friend', label: '企微好友' },
  { id: 'enterprise_group', label: '企微群' },
  { id: 'official', label: '公众号' },
  { id: 'service', label: '服务号' },
  { id: 'former_friend', label: '曾经的好友' },
  { id: 'blocked', label: '黑名单' }
] as const
export type ContactCategory = typeof CONTACT_CATEGORIES[number]['id']
export type ClassifiedContact = WeFlowLiteContact & { category: ContactCategory; officialAccountKind: string }
export type ContactDirectoryOptions = { query: string; categories: ContactCategory[]; limit: number; offset: number }
export type ContactDirectoryPage = {
  items: ClassifiedContact[]
  counts: Record<ContactCategory, number>
  total: number
  hasMore: boolean
}
export function isContactCategory(value: unknown): value is ContactCategory {
  return CONTACT_CATEGORIES.some(item => item.id === value)
}
export function contactCategoryLabel(category: string | undefined): string {
  return CONTACT_CATEGORIES.find(item => item.id === category)?.label ?? '未分类'
}
export function contactDirectoryOptions(value: unknown): ContactDirectoryOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('CONTACT_DIRECTORY_FILTER_INVALID')
  const input = value as Record<string, unknown>
  if (typeof input.query !== 'string' || new TextEncoder().encode(input.query).length > 1024 || input.query.includes('\0')
    || !Array.isArray(input.categories) || input.categories.length > CONTACT_CATEGORIES.length || !input.categories.every(isContactCategory)
    || !Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 1000
    || !Number.isInteger(input.offset) || (input.offset as number) < 0 || (input.offset as number) > 2_000_000_000) throw new Error('CONTACT_DIRECTORY_FILTER_INVALID')
  const selected = input.categories as ContactCategory[]
  return { query: input.query.trim(), categories: CONTACT_CATEGORIES.filter(item => selected.includes(item.id)).map(item => item.id), limit: input.limit as number, offset: input.offset as number }
}
