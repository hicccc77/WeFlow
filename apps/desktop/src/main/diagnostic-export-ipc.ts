import type { IpcMain,IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/bridge.ts'
import { collectDiagnosticBundle,DiagnosticExportService,type DiagnosticLogQuality } from './diagnostic-export-service.ts'

export function diagnosticSaveOptions(fileName:string){return {title:'导出错误前20分钟日志',defaultPath:fileName,filters:[{name:'WeFlow-Lite 问题日志',extensions:['json']}]}}
export function registerDiagnosticExportIpc(options:{
  ipc:Pick<IpcMain,'handle'|'removeHandler'>;log:{directory:string;enabled:boolean;flush:()=>Promise<void>;writeQuality?:DiagnosticLogQuality};workerPath:string;
  allowed:(event:IpcMainInvokeEvent)=>boolean;choose:(event:IpcMainInvokeEvent,fileName:string)=>Promise<string|null>;
  reveal:(path:string)=>void
  snapshot?:()=>unknown
}):()=>void {
  const service=new DiagnosticExportService({flush:()=>options.log.flush(),collect:anchor=>{
    let state:unknown
    try{state=options.snapshot?.()}catch{/* Export remains available when state cannot be read. */}
    return collectDiagnosticBundle(options.workerPath,options.log.directory,anchor,options.log.enabled,options.log.writeQuality,state)
  },choose:async()=>null,reveal:options.reveal})
  options.ipc.handle(IPC_CHANNELS.exportRecentDiagnostics,(event,input:unknown)=>service.run(input,()=>options.allowed(event),name=>options.choose(event,name)))
  return()=>options.ipc.removeHandler(IPC_CHANNELS.exportRecentDiagnostics)
}
