export const LITE_RUNTIME_FILE_MISSING = 'LITE_RUNTIME_FILE_MISSING'
export const LITE_RUNTIME_FILE_ACCESS_BLOCKED = 'LITE_RUNTIME_FILE_ACCESS_BLOCKED'

export function isNativeReference(value: unknown): value is string {
  return typeof value === 'string' && /^9\d{39}$/.test(value)
}

export function isLiteRuntimeFileFailure(code: unknown): code is typeof LITE_RUNTIME_FILE_MISSING | typeof LITE_RUNTIME_FILE_ACCESS_BLOCKED {
  return code === LITE_RUNTIME_FILE_MISSING || code === LITE_RUNTIME_FILE_ACCESS_BLOCKED
}
