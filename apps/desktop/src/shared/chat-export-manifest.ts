/** Bounded, presentation-only projection of an acknowledged export manifest. */
export type ChatExportAttachmentResult = {
  fileName: string
  status: 'saved' | 'failed' | 'unknown'
  statusLabel: string
  reason: string
  /** A failure's error code and, when the data owner named one, its reason code (`export.media_identity_missing · md5_invalid`). */
  diagnostic?: string
  messageIndex?: number
  count: number
}
export type ChatExportManifest = {
  /** Every item while there are at most 500; beyond that the failed and unconfirmed ones first. */
  items: ChatExportAttachmentResult[]
  saved: number
  failed: number
  unknown: number
  /** Items the counts include but `items` does not list. */
  omitted?: number
}
