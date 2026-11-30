import { randomUUID } from 'node:crypto'
import { lstat, open, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { exportAnchor } from './diagnostic-context.ts'
import type { DiagnosticExportAnchor, DiagnosticExportResult } from '../shared/diagnostic-export.ts'

export type DiagnosticBundle={text:string;incidents:number;events:number;incomplete:boolean}
export type DiagnosticLogQuality={unconfirmedEvents:number;droppedEvents:number;writeFailures:readonly unknown[]}
export function collectDiagnosticBundle(workerPath:string,directory:string,anchor:DiagnosticExportAnchor,enabled:boolean,quality?:DiagnosticLogQuality,state?:unknown):Promise<DiagnosticBundle>{
  return new Promise((resolve,reject)=>{
    const worker=new Worker(workerPath,{workerData:{directory,anchor,enabled,quality,state}})
    let settled=false
    const finish=(error?:Error,value?:DiagnosticBundle)=>{if(settled)return;settled=true;clearTimeout(timer);void worker.terminate();if(error)reject(error);else resolve(value!)}
    const timer=setTimeout(()=>finish(Error('APP_LOG_EXPORT_TIMEOUT')),60_000).unref()
    worker.once('message',value=>{
      if(!value||typeof value.text!=='string'||Buffer.byteLength(value.text)>192*1024*1024||!Number.isSafeInteger(value.incidents)||!Number.isSafeInteger(value.events))finish(Error('APP_LOG_EXPORT_READ_FAILED'))
      else finish(undefined,value)
    })
    worker.once('error',()=>finish(Error('APP_LOG_EXPORT_READ_FAILED')))
    worker.once('exit',()=>{if(!settled)finish(Error('APP_LOG_EXPORT_READ_FAILED'))})
  })
}
export async function writeDiagnosticBundle(path:string,text:string,allowed:()=>boolean):Promise<void>{
  if(!isAbsolute(path))throw Error('APP_LOG_EXPORT_WRITE_FAILED')
  const target=await lstat(path).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error})
  if(target&&(!target.isFile()||target.isSymbolicLink()||target.nlink!==1))throw Error('APP_LOG_EXPORT_WRITE_FAILED')
  const temporary=join(dirname(path),`.weflow-lite-log-${randomUUID()}.tmp`)
  let handle:Awaited<ReturnType<typeof open>>|undefined
  try{
    if(!allowed())throw Error('APP_LOG_EXPORT_CALLER_INVALID')
    handle=await open(temporary,'wx',0o600);await handle.writeFile(text,'utf8');await handle.sync();await handle.close();handle=undefined
    if(!allowed())throw Error('APP_LOG_EXPORT_CALLER_INVALID')
    await rename(temporary,path)
  }finally{await handle?.close().catch(()=>undefined);await rm(temporary,{force:true}).catch(()=>undefined)}
}
type ExportDependencies={
    now?:()=>number;flush:()=>Promise<void>;collect:(anchor:DiagnosticExportAnchor)=>Promise<DiagnosticBundle>;
    choose:(fileName:string)=>Promise<string|null>;save?:(path:string,text:string,allowed:()=>boolean)=>Promise<void>;reveal:(path:string)=>void
}
export class DiagnosticExportService {
  private busy=false
  private readonly dependencies:ExportDependencies
  constructor(dependencies:ExportDependencies){this.dependencies=dependencies}
  async run(input:unknown,allowed:()=>boolean,choose=this.dependencies.choose):Promise<DiagnosticExportResult>{
    if(!allowed())throw Error('APP_LOG_EXPORT_CALLER_INVALID')
    if(this.busy)throw Error('APP_LOG_EXPORT_BUSY')
    const now=(this.dependencies.now??Date.now)(),anchor=exportAnchor(input,now)
    this.busy=true
    try{
      await this.dependencies.flush()
      const bundle=await this.dependencies.collect(anchor)
      if(!allowed())throw Error('APP_LOG_EXPORT_CALLER_INVALID')
      const name=`WeFlow-Lite-问题日志-${new Date(now).toISOString().replace(/[:.]/g,'-')}.json`
      const path=await choose(name)
      if(path===null)return {status:'cancelled'}
      if(!allowed())throw Error('APP_LOG_EXPORT_CALLER_INVALID')
      await (this.dependencies.save??writeDiagnosticBundle)(path,bundle.text,allowed)
      try{this.dependencies.reveal(path)}catch{/* File was saved; reveal failure must not invite another export. */}
      return {status:'saved',fileName:basename(path),incidents:bundle.incidents,events:bundle.events,incomplete:bundle.incomplete}
    }finally{this.busy=false}
  }
}
