import { isCancelledError } from '@tanstack/react-query'
import { feedbackErrorCode } from '../../shared/diagnostic-code.ts'
import { diagnosticNumber } from '../../shared/diagnostic-number.ts'

/** The owning Query cancels before unwinding; other readers use this AbortError. */
export function messageRefreshCancelled(): Error {
  const error = new Error('MESSAGE_HISTORY_REFRESH_SUPERSEDED')
  error.name = 'AbortError'
  return error
}

export function isMessageRefreshCancellation(error: unknown): boolean {
  return isCancelledError(error) || feedbackErrorCode(error) === diagnosticNumber('MESSAGE_HISTORY_REFRESH_SUPERSEDED')
}

export function assertMessageRefreshCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) throw messageRefreshCancelled()
}
