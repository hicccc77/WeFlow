import { contextBridge, ipcRenderer } from 'electron'
import { DIAGNOSTIC_IPC_CHANNELS, type DiagnosticFeedbackBridge } from '../shared/diagnostic-export'

// This standalone session preload runs independently of the application bridge.
// Main still owns source paths, dialogs and trusted-frame validation.
if (typeof process !== 'object' || process.isMainFrame !== false) {
  contextBridge.exposeInMainWorld('weflowLiteDiagnostics', Object.freeze({
    exportRecentDiagnostics: anchor => ipcRenderer.invoke(DIAGNOSTIC_IPC_CHANNELS.exportRecentDiagnostics, anchor),
    reportRendererFailure:notice=>ipcRenderer.send('weflow-lite:log:renderer-failure',notice)
  } satisfies DiagnosticFeedbackBridge))
}
