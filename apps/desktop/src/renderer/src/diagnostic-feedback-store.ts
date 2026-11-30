import type { DiagnosticIncidentAnchor,DiagnosticExportAnchor } from '../../shared/diagnostic-export.ts'
import { feedbackErrorCode } from '../../shared/diagnostic-code.ts'
import { isMessageRefreshCancellation } from './message-refresh-cancellation.ts'
export type FeedbackGroup<Owner>={owner:Owner;key:number;revision:number;issues:ReadonlyArray<DiagnosticIncidentAnchor>}
/** One snapshot per document. No UI text, accounts or content are retained. */
export class DiagnosticFeedbackStore<Owner extends object>{
  private sequence=0
  private groups=new Map<Owner,{key:number;revision:number;dismissed:boolean;issues:Map<number,DiagnosticIncidentAnchor>}>()
  private listeners=new Set<()=>void>()
  private snapshot:ReadonlyArray<FeedbackGroup<Owner>>=[]
  readonly getSnapshot=()=>this.snapshot
  readonly subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener)}}
  register(owner:Owner,anchor:DiagnosticIncidentAnchor):()=>void {
    let group=this.groups.get(owner)
    if(!group){group={key:++this.sequence,revision:0,dismissed:false,issues:new Map()};this.groups.set(owner,group)}
    const code=feedbackErrorCode(anchor.code),safe={occurredAt:anchor.occurredAt,...(code?{code}:{})}
    const id=++this.sequence;group.issues.set(id,safe);group.revision++;group.dismissed=false;this.emit()
    let active=true
    return()=>{if(!active)return;active=false;const current=this.groups.get(owner);if(!current?.issues.delete(id))return
      if(current.issues.size){current.revision++;}else this.groups.delete(owner);this.emit()}
  }
  dismiss(owner:Owner):void {const group=this.groups.get(owner);if(!group||group.dismissed)return;group.dismissed=true;this.emit()}
  private emit(){this.snapshot=[...this.groups].filter(([,group])=>!group.dismissed).map(([owner,group])=>({owner,key:group.key,revision:group.revision,issues:[...group.issues.values()]}));for(const listener of this.listeners)listener()}
}
export const diagnosticFeedbackStore=new DiagnosticFeedbackStore<Document>()
const localRecoveryCodes = new Set(['MESSAGE_MEDIA_TOKEN_EXPIRED', 'MESSAGE_SOURCE_EXPIRED', 'MESSAGE_HISTORY_GAP_BUDGET_EXCEEDED'].map(code=>feedbackErrorCode(code)))
/** Recoverable reading states have local actions without a floating report. */
export function feedbackOpensAutomatically(error: unknown): boolean {
  if (isMessageRefreshCancellation(error)) return false
  const code = feedbackErrorCode(error)
  return code ? !localRecoveryCodes.has(code) : error instanceof Error
}
export function feedbackExportAnchor(issues:ReadonlyArray<DiagnosticIncidentAnchor>,now=Date.now()):DiagnosticExportAnchor {
  const unique=new Map<string,DiagnosticIncidentAnchor>()
  for(const issue of issues){const time=Math.max(0,Math.min(now,issue.occurredAt));const value={occurredAt:time,...(issue.code?{code:issue.code}:{})};unique.set(`${issue.code??''}:${Math.floor(time/60000)}`,value)}
  const values=[...unique.values()].sort((a,b)=>b.occurredAt-a.occurredAt).slice(0,64)
  const [primary,...related]=values
  return {...(primary??{occurredAt:now}),...(related.length?{related}:{})}
}
