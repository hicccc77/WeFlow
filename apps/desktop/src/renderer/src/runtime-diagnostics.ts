import type {RendererFailureNotice} from '../../shared/diagnostic-export'
import {feedbackErrorCode} from '../../shared/diagnostic-code.ts'
import {exceptionDiagnostic} from '../../shared/exception-diagnostic.ts'
import {isMessageRefreshCancellation} from './message-refresh-cancellation.ts'
/** Only closed codes and controlled page names cross IPC, never Error/Event data. */
export function reportRendererFailure(notice:RendererFailureNotice={}):void {
  if (isMessageRefreshCancellation(notice.code)) return
  const surface=notice.surface??document.querySelector('.app-page:not([hidden])')?.getAttribute('data-page')??document.querySelector('[data-surface]')?.getAttribute('data-surface')??undefined
  try{const report=window.weflowLiteDiagnostics?.reportRendererFailure??window.weflowLite?.system?.reportRendererFailure;report?.({...notice,surface})}catch{/* diagnostics cannot break the recovery screen */}
}
export function installRuntimeDiagnostics(target:Pick<Window,'addEventListener'|'removeEventListener'>=window,
  report:(notice:RendererFailureNotice)=>void=reportRendererFailure):()=>void {
  const handler=(event:Event)=>{
    try {
      const value=event as ErrorEvent & PromiseRejectionEvent
      const error=value.error??value.reason
      if (isMessageRefreshCancellation(error)) { event.preventDefault(); return }
      const code=feedbackErrorCode(error)??feedbackErrorCode(value.message)
      report({kind:'render',...(code?{code}:{}),...exceptionDiagnostic(error)})
    } catch { /* An exception reporter cannot create another unhandled failure. */ }
  }
  target.addEventListener('error',handler)
  target.addEventListener('unhandledrejection',handler)
  return()=>{target.removeEventListener('error',handler);target.removeEventListener('unhandledrejection',handler)}
}
