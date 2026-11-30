import { CONTACT_CATEGORIES, isContactCategory, type ContactCategory } from './contact-directory.ts'

/** Spreadsheet (Excel), plain CSV, JSON, vCard for phones and address books, and a self-contained HTML page. */
export const CONTACT_EXPORT_FORMATS = ['xlsx', 'csv', 'json', 'vcf', 'html'] as const
export type ContactExportFormat = typeof CONTACT_EXPORT_FORMATS[number]

export type ContactExportOptions = {
  /** At least one category; the same classification as the 通讯录 list. */
  categories: ContactCategory[]
  /** Same keyword semantics as the directory search; '' exports every contact of the categories. */
  query: string
  format: ContactExportFormat
  /** Adds the decoded profile: gender, region, signature, add scene/time, labels, description. */
  includeProfile: boolean
  /** Writes the locally cached avatars into a folder next to the export; never downloads. */
  includeAvatars: boolean
  /** Absolute target file path returned by chooseContactExportPath. */
  destinationPath: string
}

export type ContactExportResult = {
  destinationPath: string
  format: ContactExportFormat
  itemCount: number
  /** Avatars written; 0 when includeAvatars was false. */
  avatarCount: number
  /** Folder holding the avatars; '' when none were written. */
  avatarDirectory: string
}

export function isContactExportFormat(value: unknown): value is ContactExportFormat {
  return CONTACT_EXPORT_FORMATS.some(format => format === value)
}

export function contactExportOptions(value: unknown): ContactExportOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('CONTACT_EXPORT_REQUEST_INVALID')
  const input = value as Record<string, unknown>
  if (!Array.isArray(input.categories) || input.categories.length < 1 || input.categories.length > CONTACT_CATEGORIES.length
    || !input.categories.every(isContactCategory)
    || typeof input.query !== 'string' || new TextEncoder().encode(input.query).length > 1024 || input.query.includes('\0')
    || !isContactExportFormat(input.format)
    || typeof input.includeProfile !== 'boolean' || typeof input.includeAvatars !== 'boolean'
    || typeof input.destinationPath !== 'string' || !input.destinationPath.trim() || input.destinationPath.includes('\0')
    || input.destinationPath.length > 4096) throw new Error('CONTACT_EXPORT_REQUEST_INVALID')
  const selected = input.categories as ContactCategory[]
  return {
    categories: CONTACT_CATEGORIES.filter(item => selected.includes(item.id)).map(item => item.id),
    query: input.query.trim(),
    format: input.format,
    includeProfile: input.includeProfile,
    includeAvatars: input.includeAvatars,
    destinationPath: input.destinationPath
  }
}
