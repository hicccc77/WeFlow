import { exceptionDiagnostic } from './exception-diagnostic.ts'
import { DIAGNOSTIC_CODES } from './diagnostic-codes.ts'
import { diagnosticNumber } from './diagnostic-number.ts'
import { LITE_RUNTIME_FILE_ACCESS_BLOCKED, LITE_RUNTIME_FILE_MISSING } from '../../../../contracts/security/lite-startup.ts'
export { diagnosticNumber } from './diagnostic-number.ts'

const codes = new Set<string>([...DIAGNOSTIC_CODES, '269845598108899'])
const runtimePreparationCodes = new Set([
  'LITE_RUNTIME_COMPONENT_REJECTED', LITE_RUNTIME_FILE_ACCESS_BLOCKED, LITE_RUNTIME_FILE_MISSING
])
const runtimePreparationPhaseIds = new Set([
  '250943470376877', '308130051710238', '521409677632544', '816231049186831',
  '562815062141943', '581860487755646', '587441758920848', '741656735495272',
  '640225329622575'
])

export function runtimePreparationDiagnosticCode(value: unknown): string | undefined {
  return typeof value === 'string' && runtimePreparationCodes.has(value) ? value : undefined
}

export function runtimePreparationPhaseCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^LITE_RUNTIME_PREPARE_[A-Z_]{3,32}$/.test(value) &&
    runtimePreparationPhaseIds.has(diagnosticNumber(value)) ? value : undefined
}

export function registeredDiagnosticCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (/^[1-9]\d{14}$/.test(value)) return value
  if (runtimePreparationDiagnosticCode(value) || runtimePreparationPhaseCode(value)) return diagnosticNumber(value)
  const backup = /^DATABASE_BACKUP_SQLITE_(\d{1,10})_(?:REJECTED|COMMITTED)$/.exec(value)
  if (backup && Number(backup[1]) <= 2147483647) return diagnosticNumber(value)
  if (/^(?:CDN_SERVER_REJECTED_[NP]\d{1,12}|AVATAR_HTTP_STATUS_[1-5]\d{2})$/.test(value)) return diagnosticNumber(value)
  if (!/^(?:[A-Z][A-Z0-9_]{2,95}(?:-[0-9]{1,4})?|(?:component|engine|persona_gateway|http_api|agent|job|wcdb|key|image_key)\.[a-z_.]{1,90})$/.test(value)) return undefined
  const identifier = diagnosticNumber(value)
  return codes.has(identifier) ? identifier : undefined
}
export function diagnosticCode(value: unknown): string {
  return registeredDiagnosticCode(value) ?? diagnosticNumber('DIAGNOSTIC_UNCLASSIFIED_ERROR')
}
/** Extract only registered literal symbols; free text never becomes an ID. */
export function feedbackErrorCode(error: unknown, depth = 0): string | undefined {
  if (depth > 3) return undefined
  try {
    const object = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown; cause?: unknown } : undefined
    const direct = registeredDiagnosticCode(object?.code ?? error)
    if (direct) return direct
    const text = (typeof error === 'string' ? error : typeof object?.message === 'string' ? object.message : '').slice(0, 8192)
    for (const token of text.match(/\b[A-Z][A-Z0-9_]{2,95}(?:-[0-9]{1,4})?\b(?![A-Za-z0-9_.-])|\b(?:component|engine|persona_gateway|http_api|agent|job|wcdb|key|image_key)\.[a-z_.]{1,90}\b|\b[1-9]\d{14}\b/g) ?? []) {
      if (['ERROR','WARN','WARNING','INFO','DEBUG','TRACE','FATAL','OK'].includes(token)) continue
      const code = registeredDiagnosticCode(token)
      if (code) return code
    }
    const cause=feedbackErrorCode(object?.cause, depth + 1)
    if(cause)return cause
    const position=exceptionDiagnostic(error)
    if(position.sourceFile&&position.sourceLine)return diagnosticNumber(`exception:${position.sourceFile}:${position.sourceLine}:${position.sourceColumn}:${position.exceptionName??'Error'}`)
    return undefined
  } catch { return undefined }
}
