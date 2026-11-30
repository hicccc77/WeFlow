export type DiagnosticIncidentAnchor = { occurredAt: number; code?: string }
export type DiagnosticExportAnchor = DiagnosticIncidentAnchor & { related?: DiagnosticIncidentAnchor[] }
export type DiagnosticExportResult = { status: 'cancelled' } | {
  status: 'saved'; fileName: string; incidents: number; events: number; incomplete: boolean
}
export const DIAGNOSTIC_EXPORT_ERROR_CODES = ['APP_LOG_EXPORT_INVALID','APP_LOG_EXPORT_READ_FAILED','APP_LOG_EXPORT_WRITE_FAILED','APP_LOG_EXPORT_TIMEOUT','APP_LOG_EXPORT_BUSY','APP_LOG_EXPORT_UNAVAILABLE','APP_LOG_EMAIL_OPEN_FAILED','APP_PRELOAD_FAILED','APP_BRIDGE_UNAVAILABLE','APP_DIAGNOSTIC_BRIDGE_UNAVAILABLE'] as const
export type RendererFailureNotice={code?:string;surface?:string;kind?:'render'|'feature'} & import('./exception-diagnostic').ExceptionDiagnostic
export type DiagnosticFeedbackBridge={exportRecentDiagnostics(anchor:DiagnosticExportAnchor):Promise<DiagnosticExportResult>;reportRendererFailure?(notice?:RendererFailureNotice):void}
export const DIAGNOSTIC_IPC_CHANNELS={exportRecentDiagnostics:'weflow-lite:log:export-recent'} as const
