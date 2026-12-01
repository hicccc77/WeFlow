import { diagnosticCode, diagnosticEvent, DIAGNOSTIC_SCHEMA, type DiagnosticEvent } from './diagnostic-event.ts'
import type { DiagnosticExportAnchor } from '../shared/diagnostic-export.ts'

export type DiagnosticRecord = DiagnosticEvent & { schema: typeof DIAGNOSTIC_SCHEMA; at: string; session?: string; version?: string; platform?: string; arch?: string }
const minute=60_000
export function exportAnchor(input:unknown,now:number):DiagnosticExportAnchor {
  const parse=(input:unknown)=>{
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('APP_LOG_EXPORT_INVALID')
  const value=input as Record<string,unknown>
  if(typeof value.occurredAt!=='number'||!Number.isFinite(value.occurredAt)||value.occurredAt<0||value.occurredAt>now+30_000)throw Error('APP_LOG_EXPORT_INVALID')
  const code=value.code===undefined?undefined:diagnosticCode(value.code)
  return {occurredAt:value.occurredAt,...(code?{code}:{})}
  }
  const primary=parse(input),related=(input as Record<string,unknown>).related
  if(related===undefined)return primary
  if(!Array.isArray(related)||related.length>63)throw Error('APP_LOG_EXPORT_INVALID')
  return {...primary,...(related.length?{related:related.map(parse)}:{})}
}
/** Re-sanitize at export; even a modified log file cannot inject free text. */
export function exportRecord(input:unknown,now:number):DiagnosticRecord|null {
  if(!input||typeof input!=='object'||Array.isArray(input))return null
  const raw=input as Record<string,unknown>
  if(raw.schema!==DIAGNOSTIC_SCHEMA||typeof raw.at!=='string')return null
  const at=Date.parse(raw.at),event=diagnosticEvent(raw)
  if(!event||!Number.isFinite(at)||at<now-24*60*minute||at>now+30_000)return null
  const result:DiagnosticRecord={schema:DIAGNOSTIC_SCHEMA,at:new Date(at).toISOString(),...event}
  if(typeof raw.session==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(raw.session))result.session=raw.session
  if(typeof raw.version==='string'&&/^(?:\d+\.\d+\.\d+|unknown)$/.test(raw.version))result.version=raw.version
  if(['win32','darwin','linux'].includes(String(raw.platform)))result.platform=String(raw.platform)
  if(['x64','arm64','ia32','arm'].includes(String(raw.arch)))result.arch=String(raw.arch)
  return result
}
/** Every recorded operation in the 20 minutes preceding each selected fault. */
export function selectDiagnosticContext(input: readonly DiagnosticRecord[], anchor: DiagnosticExportAnchor, now: number,
  limits: {events?: number; bytes?: number; incidents?: number} = {}) {
  const visible=[anchor,...(anchor.related??[])].map(item=>({...item,code:item.code?diagnosticCode(item.code):undefined}))
  const windows=visible.map(item=>({start:item.occurredAt-20*minute,end:Math.min(now,item.occurredAt+60_000)}))
  const records=input.filter(row=>windows.some(window=>Date.parse(row.at)>=window.start&&Date.parse(row.at)<=window.end)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))
  const maxEvents=Math.max(1,Math.min(500_000,limits.events??250_000)),maxBytes=Math.max(1024,Math.min(128*1024*1024,limits.bytes??96*1024*1024))
  const maxIncidents=Math.max(1,Math.min(4096,limits.incidents??2048))
  const failed=(row:DiagnosticRecord)=>row.outcome==='failed'||row.outcome==='timeout'
  const matches=visible.map(item=>{
    let selected=-1,distance=Infinity
    records.forEach((row,index)=>{const delta=Math.abs(Date.parse(row.at)-item.occurredAt);if(failed(row)&&delta<=60_000&&delta<distance&&(!item.code||row.code===item.code)){selected=index;distance=delta}})
    return selected
  })
  const groupKey=(row:DiagnosticRecord)=>[row.session,row.module,row.operation,row.operationId,row.code,row.siteId,row.processId,row.stage].join(':')
  const groups=new Map<string,{module:string;operation:string;code:string;rows:number[]}>()
  const faultOrder=[...new Set([...matches.filter(index=>index>=0),...records.map((_,index)=>index).filter(index=>failed(records[index]))])]
  let omittedIncidents=0
  for(const index of faultOrder){
    const row=records[index],key=groupKey(row),group=groups.get(key)
    if(group)group.rows.push(index)
    else if(groups.size<maxIncidents)groups.set(key,{module:row.module,operation:row.operation,code:row.code??diagnosticCode('DIAGNOSTIC_UNCLASSIFIED_ERROR'),rows:[index]})
    else omittedIncidents++
  }
  const selected=new Set<number>();let bytes=0
  const add=(index:number)=>{
    if(selected.has(index))return
    const size=Buffer.byteLength(JSON.stringify(records[index]))+2
    if(selected.size>=maxEvents||bytes+size>maxBytes)return
    selected.add(index);bytes+=size
  }
  // Preserve the clicked error and one failure from each group if limits apply.
  for(const index of matches)if(index>=0)add(index)
  for(const group of groups.values())add(group.rows[0])
  for(let index=records.length-1;index>=0;index--)add(index)
  const order=[...selected].sort((a,b)=>a-b),events=order.map(index=>records[index]),mapping=new Map(order.map((value,index)=>[value,index]))
  const times=events.map(row=>Date.parse(row.at))
  const bound=(time:number,inclusive:boolean)=>{let low=0,high=times.length;while(low<high){const mid=(low+high)>>>1;if(times[mid]<time||inclusive&&times[mid]===time)low=mid+1;else high=mid}return low}
  const incidents=[...groups.values()].map((group,index)=>{
    group.rows.sort((a,b)=>a-b)
    const first=records[group.rows[0]],last=records[group.rows.at(-1)!],retained=group.rows.filter(row=>selected.has(row)),omittedOccurrences=group.rows.length-retained.length
    const locations=[...new Map(group.rows.map(row=>{const item=records[row],value={stage:item.stage,step:item.step,component:item.component,siteId:item.siteId,operationId:item.operationId};return [JSON.stringify(value),value]})).values()]
    const requestRefs=group.rows.slice(-16).map(row=>{const item=records[row];return {requestId:item.requestId,parentId:item.parentId,actionId:item.actionId,processId:item.processId,spanId:item.spanId}})
    return {id:`I${index+1}`,module:group.module,operation:group.operation,code:group.code,locations,requestRefs,
      firstAt:first.at,lastAt:last.at,occurrences:group.rows.length,origin:'log',occurrenceUnit:'log_record' as const,
      eventIndices:retained.map(row=>mapping.get(row)!),contextRange:{first:0,last:events.length-1},
      contextBefore:bound(Date.parse(first.at),false),contextAfter:events.length-bound(Date.parse(last.at),true),
      retainedOccurrences:retained.length,omittedOccurrences,omittedContextEvents:records.length-events.length-omittedOccurrences,omittedEvents:records.length-events.length}
  })
  const availableFrom=records.length?Date.parse(records[0].at):undefined
  const historyUnavailable=windows.some(window=>availableFrom===undefined||availableFrom>window.start)
  const incompleteReasons=[...(historyUnavailable?['history_window_unavailable']:[]),...(omittedIncidents?['incident_limit']:[]),...(events.length<records.length?['window_events_omitted']:[]),...(matches.some(index=>index<0)?['visible_error_not_recorded']:[])]
  return {anchorMatched:matches[0]>=0,incidents,events,omittedIncidents,incompleteReasons,incomplete:incompleteReasons.length>0,
    window:{beforeMinutes:20,afterSeconds:60,from:new Date(Math.min(...windows.map(w=>w.start))).toISOString(),to:new Date(Math.max(...windows.map(w=>w.end))).toISOString(),windows:windows.map(w=>({from:new Date(w.start).toISOString(),to:new Date(w.end).toISOString()})),availableFrom:availableFrom===undefined?undefined:new Date(availableFrom).toISOString(),availableEvents:records.length,omittedEvents:records.length-events.length},
    interfaceObservation:matches[0]<0?{at:new Date(anchor.occurredAt).toISOString(),code:visible[0].code??diagnosticCode('DIAGNOSTIC_UNCLASSIFIED_ERROR')}:undefined}
}
