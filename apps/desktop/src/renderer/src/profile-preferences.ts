/** Read an older Lite key from this renderer's own isolated storage when needed. */
export function readProfilePreference(storage: Pick<Storage, 'getItem'>, key: `weflow-lite.${string}`): string | null {
  return storage.getItem(key) ?? storage.getItem('alpha.' + key.slice('weflow-lite.'.length))
}
