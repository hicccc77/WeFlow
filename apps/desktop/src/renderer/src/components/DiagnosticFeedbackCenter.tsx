import { useLayoutEffect,useRef,useState,useSyncExternalStore,type PointerEvent,type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown,ChevronUp,CircleAlert,FileDown,GripVertical,LoaderCircle,X } from 'lucide-react'
import { feedbackErrorCode } from '../../../shared/diagnostic-code.ts'
import type { DiagnosticExportResult } from '../../../shared/diagnostic-export'
import { diagnosticFeedbackStore,feedbackExportAnchor,type FeedbackGroup } from '../diagnostic-feedback-store'
import {clampFeedbackPosition,type FeedbackPosition} from '../diagnostic-feedback-position'
import { Tooltip } from './ui/tooltip/Tooltip'
import './diagnostic-feedback-center.css'

export function DiagnosticFeedbackCenter(){
  const groups=useSyncExternalStore(diagnosticFeedbackStore.subscribe,diagnosticFeedbackStore.getSnapshot)
  return <>{groups.map(group=>group.owner.body&&!group.owner.defaultView?.closed?createPortal(<FeedbackPanel group={group}/>,group.owner.body,String(group.key)):null)}</>
}
function FeedbackPanel({group}:{group:FeedbackGroup<Document>}){
  const [collapsed,setCollapsed]=useState(false),[busy,setBusy]=useState(false)
  const [receipt,setReceipt]=useState<{revision:number;result:DiagnosticExportResult}|null>(null),[failure,setFailure]=useState<{code?:string}|null>(null)
  const inFlight=useRef(false),latest=useRef(group);latest.current=group
  const panel=useRef<HTMLElement>(null),drag=useRef<{pointer:number;x:number;y:number;left:number;top:number}|null>(null)
  const [position,setPosition]=useState<FeedbackPosition|null>(null),[dragging,setDragging]=useState(false)
  const clamp=(next:FeedbackPosition)=>{
    const node=panel.current,view=group.owner.defaultView;if(!node||!view)return next
    return clampFeedbackPosition(next,node.getBoundingClientRect(),{width:view.innerWidth,height:view.innerHeight})
  }
  useLayoutEffect(()=>{
    const view=group.owner.defaultView,node=panel.current;if(!view||!node)return
    const resize=()=>setPosition(previous=>{if(!previous)return previous;const next=clampFeedbackPosition(previous,node.getBoundingClientRect(),{width:view.innerWidth,height:view.innerHeight});return next.x===previous.x&&next.y===previous.y?previous:next})
    view.addEventListener('resize',resize)
    const observer=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(resize);observer?.observe(node)
    return ()=>{view.removeEventListener('resize',resize);observer?.disconnect()}
  },[group.owner])
  const startDrag=(event:PointerEvent<HTMLButtonElement>)=>{
    if(event.button!==0||event.isPrimary===false||!panel.current)return
    const rect=panel.current.getBoundingClientRect();drag.current={pointer:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top}
    setPosition(clamp({x:rect.left,y:rect.top}));setDragging(true);event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const moveDrag=(event:PointerEvent<HTMLButtonElement>)=>{
    const origin=drag.current;if(!origin||event.pointerId!==origin.pointer)return
    setPosition(clamp({x:origin.left+event.clientX-origin.x,y:origin.top+event.clientY-origin.y}))
  }
  const endDrag=(event:PointerEvent<HTMLButtonElement>)=>{
    if(event.pointerId!==drag.current?.pointer)return
    drag.current=null;setDragging(false)
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const moveWithKeys=(event:KeyboardEvent<HTMLButtonElement>)=>{
    if(event.key==='Home'){event.preventDefault();setPosition(null);return}
    const delta=({ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]} as Record<string,readonly[number,number]>)[event.key]
    if(!delta||!panel.current)return;event.preventDefault()
    const rect=panel.current.getBoundingClientRect(),step=event.shiftKey?40:12
    setPosition(clamp({x:rect.left+delta[0]*step,y:rect.top+delta[1]*step}))
  }
  const codes=[...new Set(group.issues.flatMap(issue=>issue.code?[issue.code]:[]))]
  const run=async()=>{
    if(inFlight.current)return;inFlight.current=true;setBusy(true);setFailure(null);setReceipt(null)
    const snapshot=latest.current
    try{
      const exportLogs=window.weflowLiteDiagnostics?.exportRecentDiagnostics??window.weflowLite?.system?.exportRecentDiagnostics
      if(!exportLogs)throw Error('APP_DIAGNOSTIC_BRIDGE_UNAVAILABLE')
      const result=await exportLogs(feedbackExportAnchor(snapshot.issues))
      setReceipt({revision:snapshot.revision,result})
    }catch(error){setFailure({code:feedbackErrorCode(error)})}finally{inFlight.current=false;setBusy(false)}
  }
  return <aside ref={panel} className="diagnostic-feedback-region" aria-label="日志与反馈" data-diagnostic-feedback-center="true" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();diagnosticFeedbackStore.dismiss(group.owner)}}} style={position?{left:position.x,top:position.y,right:'auto',bottom:'auto'}:undefined}>
    <header className="diagnostic-feedback-heading"><h2><Tooltip content="拖动调整位置，也可用方向键移动，Home 复位"><button type="button" className={`diagnostic-feedback-drag${dragging?' is-dragging':''}`} aria-label="拖动日志与反馈" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={()=>{drag.current=null;setDragging(false)}} onKeyDown={moveWithKeys}><CircleAlert size={18} aria-hidden="true"/><span>日志与反馈</span><GripVertical size={15} aria-hidden="true"/></button></Tooltip></h2>
      <button type="button" className="diagnostic-feedback-toggle" onClick={()=>setCollapsed(value=>!value)} aria-label={collapsed?'展开日志与反馈':'收起日志与反馈'} aria-expanded={!collapsed}>{collapsed?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</button>
      <Tooltip content="关闭错误报告"><button type="button" className="diagnostic-feedback-close" aria-label="关闭错误报告" onClick={()=>diagnosticFeedbackStore.dismiss(group.owner)}><X size={16} aria-hidden="true"/></button></Tooltip>
    </header>
    {!collapsed&&<div className="diagnostic-feedback-body">
      {codes.length>0?<div className="diagnostic-feedback-codes"><span>错误码</span>{codes.map(code=><code key={code}>{code}</code>)}</div>:<p className="diagnostic-feedback-muted">此问题未提供错误码。</p>}
      <div className="diagnostic-feedback-actions">
        <button type="button" className="diagnostic-feedback-export" disabled={busy} onClick={()=>{void run()}}>{busy?<LoaderCircle size={15} className="spin" aria-hidden="true"/>:<FileDown size={15} aria-hidden="true"/>}{busy?'正在整理日志…':'导出错误前20分钟日志'}</button>
      </div>
      {receipt?.result.status==='saved'&&<p className="diagnostic-feedback-status" role="status">{receipt.revision!==group.revision?'先前日志已保存；问题状态已变化，可重新导出。':receipt.result.incomplete?'日志已保存，部分上下文未记录或已不可用。':'日志已保存。'}</p>}
      {receipt?.result.status==='cancelled'&&<p className="diagnostic-feedback-status" role="status">已取消导出，未生成文件。</p>}
      {failure&&<p className="diagnostic-feedback-status is-error" role="status">日志未能导出，请选择其他位置重试。{failure.code&&<code>错误码：{failure.code}</code>}</p>}
    </div>}
  </aside>
}
