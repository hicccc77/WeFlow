/**
 * Settings › 存储空间: what WeFlow-Lite keeps under its own data folder, by kind, and which kinds
 * can be cleared there. Sizes only; no path, file name or content ever crosses IPC.
 */
export const STORAGE_CLEARABLE_CATEGORIES = [
  'media-cache', 'api-media', 'web-cache', 'update-downloads', 'legacy-search', 'logs', 'voice-runtime', 'voice-models'
] as const
export type StorageClearableCategory = typeof STORAGE_CLEARABLE_CATEGORIES[number]
/** Measured but managed by their owners: component payloads and private runtimes, and everything else. */
export type StorageManagedCategory = 'components' | 'app-data'
export type StorageCategory = StorageClearableCategory | StorageManagedCategory

/** One part of a category the user can remove on its own, e.g. a downloaded voice model. */
export type StorageUsageItem = { id: string; bytes: number }
export type StorageCategoryUsage = {
  id: StorageCategory
  bytes: number
  files: number
  clearable: boolean
  items?: StorageUsageItem[]
}
export type StorageUsage = {
  measuredAtUnixMs: number
  totalBytes: number
  categories: StorageCategoryUsage[]
  /** Some entries could not be read (locked or vanished during the walk). */
  incomplete: boolean
}
export type StorageClearRequest = { category: StorageClearableCategory; item?: string }
export type StorageClearResult = {
  category: StorageClearableCategory
  item?: string
  freedBytes: number
  /** Read back after clearing. */
  remainingBytes: number
  /** Files kept because they were in use or could not be removed. */
  keptFiles: number
}

export type StorageBridge = {
  mediaCachePreference?(): Promise<{ limitGiB: number }>
  setMediaCachePreference?(value: { limitGiB: number }): Promise<{ limitGiB: number }>
  cacheDirectory?(): Promise<CacheDirectoryStatus>
  chooseCacheDirectory?(): Promise<CacheDirectoryStatus | null>
  cancelCacheDirectoryChange?(): Promise<CacheDirectoryStatus>
  /** Walks the data folder once; a newer call or `cancelUsage` ends a running walk. */
  usage(): Promise<StorageUsage>
  cancelUsage(): Promise<void>
  clear(request: StorageClearRequest): Promise<StorageClearResult>
}

export type CacheDirectoryStatus = { directory: string; pendingDirectory: string; retainedDirectories?: string[]; restartRequired: boolean; migrationFailed?: boolean }

export function isStorageClearableCategory(value: unknown): value is StorageClearableCategory {
  return typeof value === 'string' && (STORAGE_CLEARABLE_CATEGORIES as readonly string[]).includes(value)
}
