import { IPC_CHANNELS } from '../shared/bridge.ts'
import { DIAGNOSTIC_OPERATIONS } from '../shared/diagnostic-operations.ts'
import { publicExceptionFields } from '../shared/exception-diagnostic.ts'
import { diagnosticState } from '../shared/diagnostic-state.ts'
import { CONVERSATION_EXPORT_TIMING_OPERATION } from './conversation-export-timing.ts'
import { CHAT_EXPORT_HTML_TIMING_OPERATION, CHAT_EXPORT_JOB_TIMING_OPERATION } from './chat-export-job-timing.ts'
import { WARM_CONVERSATION_LIST_TIMING_OPERATION } from './conversation-presentation-timing.ts'
import { DATA_HOST_STARTUP_TIMINGS, MAIN_STARTUP_TIMINGS, MAX_STARTUP_TIMING_MS, NATIVE_STARTUP_TIMINGS, nativeStartupDetail, projectStartupDetail, startupDetailOperation } from './startup-diagnostics.ts'
import { diagnosticCode, feedbackErrorCode, registeredDiagnosticCode, diagnosticNumber } from '../shared/diagnostic-code.ts'
export { diagnosticCode } from '../shared/diagnostic-code.ts'

export const DIAGNOSTIC_SCHEMA = 'alpha.diagnostic.v1'
const startupTimingOrigins = new Map<string, 'engine' | 'data'>([
  ...NATIVE_STARTUP_TIMINGS.map(operation => [operation, 'engine'] as const),
  ...DATA_HOST_STARTUP_TIMINGS.map(operation => [operation, 'data'] as const)
])
const operations = new Set<string>([...Object.values(IPC_CHANNELS), ...DIAGNOSTIC_OPERATIONS,
  ...MAIN_STARTUP_TIMINGS, ...startupTimingOrigins.keys(),
  'runtime_state', 'contact_alias_diagnostic', 'database_backup', 'moment_media_download', 'export_conversations_presented', CONVERSATION_EXPORT_TIMING_OPERATION,
  CHAT_EXPORT_JOB_TIMING_OPERATION, CHAT_EXPORT_HTML_TIMING_OPERATION,
  WARM_CONVERSATION_LIST_TIMING_OPERATION,
  'operation', 'database_open', 'database_close', 'database_prepare', 'database_step', 'database_exec', 'database_reset', 'database_finalize', 'database_bind', 'database_transaction', 'process_spawn', 'process_exit', 'pipe_read', 'pipe_write', 'acquisition_phase', 'lifecycle', 'request', 'providerRequest', 'stream', 'storage', 'validation', 'logging', 'image-key', 'render', 'interface_failure','cdn_media_open','cdn_media_range','cdn_media_close'])
const genericFailureCodes = new Set(['DIAGNOSTIC_UNCLASSIFIED_ERROR','INTERNAL_ERROR','VALIDATION_FAILED'].map(diagnosticNumber))
const modules = new Set(['desktop', 'engine', 'data', 'gateway', 'agent', 'media', 'keys', 'updates', 'tasks', 'system', 'validation'])
const outcomes = new Set(['started', 'completed', 'failed', 'timeout', 'cancelled', 'stopped', 'summary', 'dropped'])
const stages = new Set(['request', 'queue', 'dispatch', 'read', 'write', 'scan', 'download', 'decode', 'publish', 'render', 'response', 'startup', 'shutdown', 'cache', 'authentication', 'prepare', 'execute', 'commit', 'rollback', 'release'])
const steps = new Set(['content_decode','content_length','message_content_match','server_content_match','image_content_match','image_format','image_readability','image_identity','video_format','cache_publish','range_receive','range_append','content_commit','source_plan','source_scan','connection_open','connection_reuse','connection_miss','connection_release','protocol_request','protocol_fields','protocol_status','protocol_sequence','protocol_size','protocol_filetype','protocol_range','protocol_content'])
const concealedOperationIds = new Set([
  '584587759475871', '596810147697304', '812062397403109', '984944871685642', '693749183931838',
  '973866144192379', '190492544582155', '202371772117182', '369345352284411', '570498333585956',
  '391198645321288', '553432968107092', '253535523764732', '851090174285570'
])
const isConcealedOperation = (operation: string) => !operations.has(operation) || concealedOperationIds.has(diagnosticNumber(operation))
const numeric = ['durationMs', 'durationUs', 'queueMs', 'maxQueueMs', 'encodeMs', 'timeoutMs', 'requestId', 'parentId', 'processId', 'calls', 'maxMs', 'bytes', 'rows', 'attempt', 'dropped', 'exitCode', 'httpStatus', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'dbOpens', 'cacheHits', 'cacheMisses','pendingRequests','blockingRequestId','blockingMs','actionId','connectionId','resourceId','relatedProcessId','childProcessId','spanId','parentSpanId','sequence','monotonicMs','nativeStatus','expectedBytes','actualBytes','itemsFound','itemsCompleted','itemsFailed','itemsUnavailable','itemsAlreadyLocal','bytesDone','bytesTotal','sourceKind','sourceChanged','recordKind','candidateRows','aliasState','aliasColumnMask','aliasTypeMask','expectedMatches','fieldsSkipped','fieldIndex','fieldType','fieldKind','databaseIndex','tableIndex','rowIndex','sqliteExtendedStatus'] as const
export type DiagnosticEvent = { module: string; operation: string; outcome: string; code?: string; stage?: string; category?: string; [key: string]: unknown }

export function diagnosticFailure(error: unknown): string {
  return feedbackErrorCode(error) ?? diagnosticNumber('DIAGNOSTIC_UNCLASSIFIED_ERROR')
}

/** Closed fields: never forward an error object, stack, request or response. */
export function diagnosticEvent(input: unknown): DiagnosticEvent | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const value = input as Record<string, unknown>
  if (typeof value.operation === 'string' && startupDetailOperation(value.operation)) return projectStartupDetail(value)
  if (typeof value.operation !== 'string' || (!operations.has(value.operation) && !(typeof value.operationId === 'string' && /^[1-9]\d{14}$/.test(value.operationId)))) return null
  if (/app-log|AppLog|^weflow-lite:log:/.test(value.operation)) return null
  let code = value.code === undefined || value.code === '' ? undefined : diagnosticCode(value.code)
  if (typeof value.module !== 'string' || typeof value.outcome !== 'string' || !modules.has(value.module) || !outcomes.has(value.outcome)) return null
  const concealed = isConcealedOperation(value.operation)
  const result: DiagnosticEvent = { module: value.module, operation: concealed ? 'operation' : value.operation, outcome: value.outcome }
  if (value.state !== undefined) { const state = diagnosticState(value.state); if (state) result.state = state }
  if (concealed) result.operationId = diagnosticNumber(value.operation)
  for (const field of ['siteId','operationId','stepId','catalogId','transportPhaseId','transportReasonId','blockingOperationId']) if (typeof value[field] === 'string' && /^[1-9]\d{14}$/.test(value[field])) result[field] = value[field]
  Object.assign(result, publicExceptionFields(value))
  if(typeof value.activityId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value.activityId))result.activityId=value.activityId
  if(typeof value.taskState==='string'&&['queued','scanning','downloading','running','completed','failed','canceled','cancelled'].includes(value.taskState))result.taskState=value.taskState
  if(code&&genericFailureCodes.has(code)) {
    code = typeof result.siteId==='string'?result.siteId:diagnosticNumber(`failure:${value.module}:${result.operationId??result.operation}`)
  }
  if (code) result.code = code
  if(typeof value.mediaKind==='string'&&['original_image','video','file','live_clip'].includes(value.mediaKind))result.mediaKind=value.mediaKind
  if(typeof value.code==='string'&&/^AVATAR_HTTP_STATUS_[1-5]\d{2}$/.test(value.code)){result.httpStatus=Number(value.code.slice(-3));result.category='network'}
  if(typeof value.code==='string'){const server=/^CDN_SERVER_REJECTED_([NP])(\d{1,12})$/.exec(value.code);if(server)result.nativeStatus=Number(server[2])*(server[1]==='N'?-1:1)}
  if (typeof value.code === 'string') { const backup = /^DATABASE_BACKUP_SQLITE_(\d{1,10})_(?:REJECTED|COMMITTED)$/.exec(value.code); if (backup && Number(backup[1]) <= 2147483647) result.nativeStatus = Number(backup[1]) }
  if (typeof value.stage === 'string' && stages.has(value.stage)) result.stage = value.stage
  if (typeof value.step === 'string' && steps.has(value.step)) result.step = value.step
  if (typeof value.transportPhase === 'string' && ['configuration','connect','client_hello','server_hello','server_identity','server_finish','client_finish','ready'].includes(value.transportPhase)) result.transportPhaseId = diagnosticNumber(value.transportPhase)
  if (typeof value.transportReason === 'string' && ['configuration_invalid','io_failed','response_invalid','cancelled','timeout','remote_abort','record_auth_failed','record_invalid','eof','identity_invalid','finish_invalid'].includes(value.transportReason)) result.transportReasonId = diagnosticNumber(value.transportReason)
  if (typeof value.processSignal === 'string' && ['SIGHUP','SIGINT','SIGQUIT','SIGABRT','SIGKILL','SIGSEGV','SIGTERM','SIGILL','SIGBUS','SIGFPE','SIGTRAP'].includes(value.processSignal)) result.processSignal = value.processSignal
  if (typeof value.wechatVersion === 'string' && value.wechatVersion.length <= 64 && /^\d{1,10}(?:\.\d{1,10}){1,5}$/.test(value.wechatVersion)) result.wechatVersion = value.wechatVersion
  if (typeof value.routeReason === 'string' && ['directory_unavailable','file_denied','file_unavailable','metadata_too_large','xml_invalid','host_not_allowed','duplicate_mapping'].includes(value.routeReason)) result.routeReason = value.routeReason
  if (typeof value.startupPhase === 'string' && ['spawn','write','wait','exit'].includes(value.startupPhase)) result.startupPhase = value.startupPhase
  if (typeof value.startupReason === 'string' && ['deadline','unexpected_exit','not_found','permission_denied','executable_invalid','pipe_closed','io_failed'].includes(value.startupReason)) result.startupReason = value.startupReason
  if (typeof value.component === 'string' && ['desktop','renderer','engine','data_host','key_worker','security_host','xkey_native','wxproto_host','transcription_worker','native_reader','data_adapter','database_backend','native_guard','media_host','gateway','agent'].includes(value.component)) result.component=value.component
  if(typeof value.surface==='string'&&['onboarding','lock','update','workspace','error','chat','moments','contacts','favorites','export','analytics','annual','agent','settings','general','media','image-viewer'].includes(value.surface))result.surface=value.surface
  if (typeof value.blockingOperation === 'string' && operations.has(value.blockingOperation)) {if(isConcealedOperation(value.blockingOperation))result.blockingOperationId=diagnosticNumber(value.blockingOperation);else result.blockingOperation=value.blockingOperation}
  if (typeof value.priority === 'string' && ['interactive','foreground','normal','background','bypass','status'].includes(value.priority)) result.priority=value.priority
  if (typeof value.category === 'string' && ['io', 'network', 'timeout', 'validation', 'state', 'configuration', 'internal', 'capacity', 'protocol', 'cancelled'].includes(value.category)) result.category = value.category
  for (const key of numeric) {
    const item = value[key]
    if (typeof item === 'number' && Number.isFinite(item) && item >= (key === 'exitCode' || key === 'nativeStatus' ? -2147483648 : 0) && item <= Number.MAX_SAFE_INTEGER) {
      const bounded = key === 'durationMs' && startupTimingOrigins.has(value.operation)
        ? Math.min(item, MAX_STARTUP_TIMING_MS) : item
      result[key] = Math.round(bounded * 1000) / 1000
    }
  }
  return result
}

/** Legacy child stderr is untrusted text. Extract codes, never retain text. */
export function diagnosticLine(source: string, raw: string): DiagnosticEvent | null {
  const line = raw.slice(0, 8192).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
  const marker = line.indexOf('{')
  if (marker >= 0) {
    try {
      const value = JSON.parse(line.slice(marker))
      if (value?.schema === DIAGNOSTIC_SCHEMA) {
        if (typeof value.operation === 'string' && startupDetailOperation(value.operation)) {
          return source === 'engine' && marker === 0 && JSON.stringify(value) === line.replace(/\r$/, '')
            ? nativeStartupDetail(value, 'data') : null
        }
        if (MAIN_STARTUP_TIMINGS.some(operation => operation === value.operation)) return null
        const expectedModule = startupTimingOrigins.get(value.operation)
        if (expectedModule && (source !== 'engine' || value.module !== expectedModule || value.stage !== 'startup')) return null
        // Only the Main export handler can make these observations.
        return value.operation === CONVERSATION_EXPORT_TIMING_OPERATION || value.operation === CHAT_EXPORT_JOB_TIMING_OPERATION ||
          value.operation === CHAT_EXPORT_HTML_TIMING_OPERATION ||
          value.operation === WARM_CONVERSATION_LIST_TIMING_OPERATION
          ? null : diagnosticEvent(value)
      }
    } catch { /* Legacy text may also contain braces. */ }
  }
  const engineLine = source === 'engine' ? /(?:^|\n)Error: (?:account state rejected: )?([A-Z][A-Z0-9_]{2,95}(?:-[0-9]{1,4})?)[ \t]*\r?(?:\n|$)/.exec(line)?.[1] : undefined
  const engineFailure = engineLine ? registeredDiagnosticCode(engineLine) : undefined
  if (engineFailure) return diagnosticEvent({ module: 'data', operation: 'request', outcome: 'failed',
    code: engineFailure })
  const cdnStage=/\bCDN_PROTOCOL_INVALID stage=([a-z_]+)(?:\s|$)/.exec(line)?.[1]
  if(cdnStage){
    const selected:Record<string,string>={request_filetype:'protocol_request',request_fileid:'protocol_request',request_range:'protocol_request',request_session:'protocol_request',response_body_size:'protocol_size',response_fields:'protocol_fields',response_retcode:'protocol_status',response_http_status:'protocol_status',response_sequence:'protocol_sequence',response_total_size:'protocol_size',response_filetype:'protocol_filetype',response_range_start:'protocol_range',response_range_end:'protocol_range',response_range_bounds:'protocol_range',response_data_length:'protocol_content',response_digest:'protocol_content'}
    return diagnosticEvent({module:'media',operation:'cdn_media_range',outcome:'failed',stage:'download',code:'CDN_PROTOCOL_INVALID',...(selected[cdnStage]?{step:selected[cdnStage]}:{})})
  }
  const channel = /\bweflow-lite:[a-z0-9:-]+/.exec(line)?.[0]
  const operation = channel && operations.has(channel) ? channel : 'request'
  const module = source === 'ipc' || source === 'main' ? 'desktop' : modules.has(source) ? source : 'system'
  const token = line.match(/\b(?:[A-Z][A-Z0-9_]{2,95}|(?:component|engine|persona_gateway|http_api|agent|job)\.[a-z_]{1,70})\b/g)?.find(value => !['ERROR','WARN','WARNING','INFO','DEBUG','TRACE','FATAL','OK'].includes(value) && registeredDiagnosticCode(value) !== undefined && (value.includes('_') || /^(?:E[A-Z0-9]{2,}|(?:component|engine|persona_gateway|http_api|agent|job)\.)/.test(value)))
  const component = /alpha-key-worker/.test(line) ? 'key_worker' : /alpha-security-host/.test(line) ? 'security_host' : undefined
  if (token && /fail|error|exception|warn|reject|denied|no_match|unavailable|mismatch|invalid|missing|timeout|closed|busy|not_found|required/i.test(line)) return diagnosticEvent({ module, operation, outcome: 'failed', code: token, component })
  if (/\b(?:starting|started|ready)\b/i.test(line)) return diagnosticEvent({ module, operation: 'lifecycle', outcome: 'started', component })
  if (/\b(?:stopped|exited|gone)\b/i.test(line)) return diagnosticEvent({ module, operation: 'lifecycle', outcome: 'stopped', component })
  if (/\b(?:error|failed|exception|WARN|ERROR)\b/i.test(line)) return diagnosticEvent({ module, operation, outcome: 'failed', code: 'DIAGNOSTIC_UNRECOGNIZED_STDERR', component })
  return null
}

/** A job may return a failed status through a successful transport reply. */
export function diagnosticResult(value: unknown, depth=0): { outcome: string; code?: string; activityId?:string; [key:string]:unknown } {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 2) return { outcome: 'completed' }
  const item=value as Record<string,unknown>
  const state=typeof item.state==='string'?item.state:typeof item.status==='string'?item.status:''
  const error=item.error && typeof item.error==='object' ? (item.error as Record<string,unknown>).code : undefined
  const code=item.errorCode ?? item.error_code ?? error
  const activityId=typeof item.jobId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(item.jobId)?item.jobId:undefined
  const counts:Record<string,number>={}
  for(const [source,target]of Object.entries({found:'itemsFound',completed:'itemsCompleted',failed:'itemsFailed',unavailable:'itemsUnavailable',alreadyLocal:'itemsAlreadyLocal',bytesDone:'bytesDone',bytesTotal:'bytesTotal'})){
    const value=item[source],number=typeof value==='bigint'&&value>=0n&&value<=BigInt(Number.MAX_SAFE_INTEGER)?Number(value):value
    if(typeof number==='number'&&Number.isSafeInteger(number)&&number>=0)counts[target]=number
  }
  if (typeof code === 'string') { const backup = /^DATABASE_BACKUP_SQLITE_(\d{1,10})_(?:REJECTED|COMMITTED)$/.exec(code); if (backup && Number(backup[1]) <= 2147483647) counts.nativeStatus = Number(backup[1]) }
  const activity={...(activityId?{activityId,...(['queued','scanning','downloading','running','completed','failed','canceled','cancelled'].includes(state)?{taskState:state}:{})}:{}),...counts}
  if(typeof code==='string' && code) return { outcome:'failed',code:diagnosticCode(code),...activity }
  if(state==='completed'&&((counts.itemsFailed??0)>0||(counts.itemsUnavailable??0)>0)){
    const first=Array.isArray(item.failures)?item.failures.find(f=>f&&typeof f==='object'&&typeof f.errorCode==='string'):undefined
    const issue=Array.isArray(item.issueCounts)?item.issueCounts.find(f=>f&&typeof f==='object'&&typeof f.errorCode==='string'):undefined
    return {outcome:'failed',code:first?diagnosticCode(first.errorCode):issue?diagnosticCode(issue.errorCode):diagnosticCode((counts.itemsFailed??0)>0?'CDN_MEDIA_ITEMS_FAILED':'NATIVE_CDN_MEDIA_NOT_AVAILABLE'),...activity}
  }
  if(['failed','completed_with_errors','partial_failure'].includes(state))return {outcome:'failed',code:diagnosticCode('DIAGNOSTIC_TASK_FAILED_WITHOUT_CAUSE'),...activity}
  if(['cancelled','canceled'].includes(state))return {outcome:'cancelled',...activity}
  for(const key of ['status','result','response','job']) if(item[key] && typeof item[key]==='object') {
    const nested=diagnosticResult(item[key],depth+1)
    if(nested.outcome!=='completed'||Object.keys(nested).length>1)return {...activity,...nested}
  }
  return {outcome:'completed',...activity}
}
