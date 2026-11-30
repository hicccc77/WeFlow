import { isNativeReference, isLiteRuntimeFileFailure } from '../../../../contracts/security/lite-startup.ts'
import { diagnosticNumber } from './diagnostic-number.ts'

const runtimeRejectIds = new Set(['288633065331482', '176328143360449', '269845598108899'])

export function authorizationSupportChannel(channel: string): boolean {
  return ['weflow-lite:log:status', 'weflow-lite:log:set-enabled', 'weflow-lite:log:reveal',
    'weflow-lite:log:export-recent', 'weflow-lite:log:renderer-failure'].includes(channel)
}

export function authorizationExceptionCode(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return isNativeReference(message) || isLiteRuntimeFileFailure(message) || runtimeRejectIds.has(diagnosticNumber(message))
    ? message : undefined
}
