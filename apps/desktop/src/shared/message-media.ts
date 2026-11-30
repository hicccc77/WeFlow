import type { WeFlowLiteMessage } from './bridge'

/**
 * `preferLive` bypasses Engine caches; only explicit user rechecks should set it. `liveVideo` asks
 * for a 实况照片's motion clip (a `video` ref with rendition `live`), only when the user opens one.
 */
export type WeFlowLiteMessageMediaOptions = { recordOffset?: number; preferLive?: boolean; liveVideo?: boolean }

/** Index preparation and background decodes/downloads are expected progress, not failed Electron IPC calls. */
export type WeFlowLiteMessageMediaResult =
  | { status: 'ready'; message: WeFlowLiteMessage }
  | { status: 'index_pending'; retryAfterMs: number }
  | { status: 'pending'; retryAfterMs: number }
