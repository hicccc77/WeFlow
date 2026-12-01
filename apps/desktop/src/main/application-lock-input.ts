import type { ApplicationLockChangeAction } from '../shared/bridge'

/** Upper bound in UTF-16 units; the native runtime enforces the real policy (8..128 characters). */
const MAX_PASSWORD_UNITS = 256

const CHANGE_ACTIONS: ReadonlySet<ApplicationLockChangeAction> = new Set<ApplicationLockChangeAction>([
  'enable_password',
  'add_password',
  'change_password',
  'remove_password',
  'add_hello',
  'remove_hello',
  'disable'
])

/**
 * Renderer password input -> UTF-8 bytes for one Engine frame. NFC keeps the
 * same password stable across input methods. The returned buffer is zeroed
 * by the Engine client after the call; the JS string itself cannot be wiped,
 * so it is never stored, logged or put into any setting.
 */
export function applicationLockPasswordBytes(value: unknown, code = 'APP_LOCK_PASSWORD_INVALID_CHARACTERS'): Uint8Array {
  if (value === undefined || value === null || value === '') return new Uint8Array()
  if (typeof value !== 'string' || value.length > MAX_PASSWORD_UNITS) throw new Error(code)
  return new TextEncoder().encode(value.normalize('NFC'))
}

export type ParsedApplicationLockChange = {
  action: ApplicationLockChangeAction
  password: Uint8Array
  newPassword: Uint8Array
}

export function parseApplicationLockChange(value: unknown): ParsedApplicationLockChange {
  if (!value || typeof value !== 'object') throw new Error('APP_LOCK_REQUEST_INVALID')
  const { action, password, newPassword } = value as Record<string, unknown>
  if (typeof action !== 'string' || !CHANGE_ACTIONS.has(action as ApplicationLockChangeAction)) {
    throw new Error('APP_LOCK_REQUEST_INVALID')
  }
  const current = applicationLockPasswordBytes(password)
  try {
    return { action: action as ApplicationLockChangeAction, password: current, newPassword: applicationLockPasswordBytes(newPassword, 'APP_LOCK_PASSWORD_TOO_LONG') }
  } catch (error) {
    current.fill(0)
    throw error
  }
}
