/** Read a key from this renderer's own isolated storage. */
export function readProfilePreference(storage: Pick<Storage, 'getItem'>, key: `weflow-lite.${string}`): string | null {
  return storage.getItem(key)
}
