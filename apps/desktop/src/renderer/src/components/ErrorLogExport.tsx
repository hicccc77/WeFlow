import { useLayoutEffect,useRef,useState } from 'react'
import { feedbackErrorCode } from '../../../shared/diagnostic-code.ts'
import { exceptionDiagnostic } from '../../../shared/exception-diagnostic.ts'
import { diagnosticFeedbackStore,feedbackOpensAutomatically } from '../diagnostic-feedback-store'
import {reportRendererFailure} from '../runtime-diagnostics'

/** Compatibility marker for existing error views. All actions live in one center. */
export function ErrorLogExport({error}:{error?:unknown}){
  const [requested,setRequested]=useState(false)
  const [detectedCode,setDetectedCode]=useState<string>()
  const automatic=feedbackOpensAutomatically(error??detectedCode)
  const observed=useRef<{owner:Document;code?:string}|undefined>(undefined)
  const marker=useRef<HTMLSpanElement>(null),registration=useRef<{owner:Document;code?:string;dispose:()=>void}|undefined>(undefined)
  useLayoutEffect(()=>{
    const node=marker.current;if(!node)return
    const region=node.closest('[role="alert"],.st-notice,.favorite-slot-notice,.viewer-toast,.viewer-status')
    const code=feedbackErrorCode(error)??feedbackErrorCode(region?.textContent)
    if(detectedCode!==code)setDetectedCode(code)
    const owner=node.ownerDocument
    if(observed.current?.owner!==owner||observed.current.code!==code){
      reportRendererFailure({kind:'feature',code,surface:node.closest('[data-page]')?.getAttribute('data-page')??undefined,...exceptionDiagnostic(error)})
      observed.current={owner,code}
    }
    if(!feedbackOpensAutomatically(error??code)&&!requested){registration.current?.dispose();registration.current=undefined;return}
    if(registration.current?.owner===owner&&registration.current.code===code)return
    registration.current?.dispose()
    registration.current={owner,code,dispose:diagnosticFeedbackStore.register(owner,{occurredAt:Date.now(),...(code?{code}:{})})}
  })
  useLayoutEffect(()=>()=>{registration.current?.dispose();registration.current=undefined},[])
  return <span ref={marker} hidden={automatic||requested} data-diagnostic-issue="true">
    {!automatic&&!requested&&<button type="button" onClick={()=>setRequested(true)}>导出日志</button>}
  </span>
}
