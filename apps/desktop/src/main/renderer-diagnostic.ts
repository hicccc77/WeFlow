import type { IpcMain, IpcMainEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/bridge.ts'
import {diagnosticEvent,type DiagnosticEvent} from './diagnostic-event.ts'

/** Caller-checked, closed diagnostic metadata, bounded per distinct failure. */
export function registerRendererDiagnostics(ipc:Pick<IpcMain,'on'|'removeListener'>,trusted:(event:IpcMainEvent)=>boolean,
  record:(event:DiagnosticEvent)=>void,now=()=>performance.now()):()=>void {
  const recent=new Map<string,number>()
  const listener=(event:IpcMainEvent,notice?:unknown)=>{
    if(!trusted(event))return
    let row:DiagnosticEvent={module:'desktop',operation:'render',outcome:'failed',stage:'render',code:'INTERNAL_ERROR'}
    try{if(notice&&typeof notice==='object'&&!Array.isArray(notice)){
      const value=notice as Record<string,unknown>
      row=diagnosticEvent({...row,...(value.kind==='feature'?{operation:'interface_failure',stage:'response'}:{}),code:typeof value.code==='string'?value.code:'INTERNAL_ERROR',surface:value.surface,
        exceptionName:value.exceptionName,sourceFile:value.sourceFile,sourceLine:value.sourceLine,sourceColumn:value.sourceColumn})??row
    }}catch{/* hostile arguments cannot break reporting */}
    const at=now(),key=`${row.operation}:${row.surface??''}:${row.code}:${row.sourceFile??''}:${row.sourceLine??''}:${row.sourceColumn??''}`
    if(at-(recent.get(key)??-Infinity)<1000)return
    if(recent.size>=256)recent.delete(recent.keys().next().value!)
    recent.set(key,at)
    try{record(row)}catch{/* best effort */}
  }
  ipc.on(IPC_CHANNELS.reportRendererFailure,listener)
  return()=>{ipc.removeListener(IPC_CHANNELS.reportRendererFailure,listener)}
}
