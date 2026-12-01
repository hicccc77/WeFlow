import type { RendererBridge } from '../../preload/index'
import type { DiagnosticFeedbackBridge } from '../../shared/diagnostic-export'

declare global {
  interface Window {
    weflowLiteDiagnostics?: DiagnosticFeedbackBridge
    weflowLite: RendererBridge
  }
}

export {}
