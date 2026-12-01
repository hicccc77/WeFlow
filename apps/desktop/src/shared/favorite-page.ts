import type { WeFlowLiteFavorite } from './bridge'

/** One page of the 收藏 feed, newest first. `type` -1 means every type. */
export type FavoritePageOptions = {
  type: number
  /** Matched by the data owner against title, description and content; '' for none. */
  query: string
  limit: number
  offset: number
  /** Ask for per-type counts, the total and the tag list; only the first page needs them. */
  includeTypeCounts: boolean
  /** A favorite tag's local id; '' for every tag. */
  tagId: string
}

export type FavoriteTypeCount = { type: number; count: number }

/** A user-defined favorite tag (fav_tag_db_item), in WeChat's own order. */
export type FavoriteTag = { id: string; name: string; count: number }

export type FavoritePage = {
  items: WeFlowLiteFavorite[]
  /** Counts match the query across every type; null when not requested. */
  typeCounts: FavoriteTypeCount[] | null
  /** Favorites matching the query across every type; null when not requested. */
  total: number | null
  /** Every tag of the account; null when not requested. */
  tags: FavoriteTag[] | null
  hasMore: boolean
}

/**
 * What a media token names: a picture (`full` or its `thumbnail`), a playable
 * `video` or `voice`, or a `file` attachment.
 */
export type FavoriteMediaRole = 'full' | 'thumbnail' | 'video' | 'voice' | 'file'

/**
 * A locally resolvable object of one content item. `itemIndex` indexes the
 * item's `detail.content_items`. Tokens are opaque, account-bound and short-lived.
 * A ready picture is read with media.readImage / showImageViewer, a video or
 * voice with media.readPlayback, and a file with media.saveAttachment.
 */
export type FavoriteMediaSlot = { itemIndex: number; role: FavoriteMediaRole; token: string }

/**
 * `missing` means the picture is not in the local favorite store or caches.
 * `expired` means the token is no longer live (its lifetime ended, or the
 * account was switched or reopened); listing the page again mints new tokens.
 */
export type FavoriteMediaResult =
  | { status: 'ready'; opaqueId: string; mimeType: string; fileName?: string }
  | { status: 'pending'; retryAfterMs: number }
  | { status: 'missing' }
  | { status: 'expired' }

/**
 * Every media slot of one listed favorite whose page carried only some of
 * them (`WeFlowLiteFavorite.mediaTruncated`: a chat record, or more media than a
 * page mints for one favorite). `expired` means the favorite must be listed
 * again first; listing its page remembers it anew.
 */
export type FavoriteMediaSlotsResult = { status: 'ready'; slots: FavoriteMediaSlot[] } | { status: 'expired' }

export const FAVORITE_PAGE_MAX_LIMIT = 200
export const FAVORITE_QUERY_MAX_BYTES = 512

export function favoritePageOptions(value: unknown): FavoritePageOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('FAVORITE_PAGE_REQUEST_INVALID')
  const input = value as Record<string, unknown>
  if (!Number.isInteger(input.type) || (input.type as number) < -1 || (input.type as number) > 256
    || typeof input.query !== 'string' || new TextEncoder().encode(input.query).length > FAVORITE_QUERY_MAX_BYTES || input.query.includes('\0')
    || !Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > FAVORITE_PAGE_MAX_LIMIT
    || !Number.isInteger(input.offset) || (input.offset as number) < 0 || (input.offset as number) > 2_000_000_000
    || typeof input.includeTypeCounts !== 'boolean'
    || typeof input.tagId !== 'string' || !/^(?:|[0-9]{1,19})$/.test(input.tagId)) throw new Error('FAVORITE_PAGE_REQUEST_INVALID')
  return {
    type: input.type as number,
    query: input.query.trim(),
    limit: input.limit as number,
    offset: input.offset as number,
    includeTypeCounts: input.includeTypeCounts,
    tagId: input.tagId
  }
}
