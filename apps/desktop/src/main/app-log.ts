import { DIAGNOSTIC_CATALOG_ID } from '../shared/diagnostic-codes.ts'
import { randomUUID } from 'node:crypto'
import { appendFile, lstat, mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { watch, mkdirSync, openSync, writeSync, fsyncSync, closeSync, type FSWatcher } from 'node:fs'
import type { IpcMain } from 'electron'
import type { AppLogStatus } from '../shared/bridge'
import { DIAGNOSTIC_SCHEMA, diagnosticCode, diagnosticEvent, diagnosticFailure, diagnosticLine, type DiagnosticEvent } from './diagnostic-event.ts'
import { diagnosticActionId,runDiagnosticAction,withoutDiagnosticAction } from './diagnostic-action.ts'
import { diagnosticState } from '../shared/diagnostic-state.ts'
const SETTINGS_SCHEMA = 'weflow-lite.app-log-settings.v1'
const PREVIOUS_LITE_SCHEMA = 'alpha.app-log-settings.v1'
const MAX_LOG_BYTES = 32 * 1024 * 1024
const MAX_PENDING = 65536
const MAX_PIPE_BYTES = 32 * 1024 * 1024
export function sanitizeLogLine(line: string): string { const event = diagnosticLine('system', line); return event ? JSON.stringify(event) : '' }
export const describeFailure = diagnosticFailure
/** Metadata only. Reporting cannot change a handler result or original error. */
export function reportIpcFailures(ipc: Pick<IpcMain, 'handle'>, report: (channel: string, error: unknown, durationMs: number) => void,
  completed?: (channel: string, durationMs: number, result: unknown) => void,
  beginning?: (channel:string)=>void, excluded?: ReadonlySet<string>): void {
  const handle = ipc.handle.bind(ipc)
  ipc.handle = (channel, listener) => {
    if (excluded?.has(channel)) return handle(channel, listener)
    return handle(channel, (event, ...args) => runDiagnosticAction(async () => {
      const started = performance.now()
      try{beginning?.(channel)}catch{/* best effort */}
      try {
        const result = await listener(event, ...args)
        try { completed?.(channel, performance.now() - started, result) } catch { /* best effort */ }
        return result
      } catch (error) {
        try { report(channel, error, performance.now() - started) } catch { /* preserve original */ }
        throw error
      }
    }))
  }
}
/** Local, bounded functional diagnostics. No upload or telemetry dependency. */
export class AppLog {
  readonly directory: string
  readonly file: string
  private readonly settingsPath: string
  private readonly now: () => Date
  private readonly maxBytes: number
  private readonly maxPending:number
  private readonly maxFiles:number
  private readonly onDisabled?: () => void
  private readonly session = randomUUID()
  private readonly version: string
  private stateHooks?: { observe(event: DiagnosticEvent): void; snapshot(): unknown }
  setStateHooks(hooks: { observe(event: DiagnosticEvent): void; snapshot(): unknown }): void { this.stateHooks = hooks }
  private observeState(event: DiagnosticEvent): DiagnosticEvent {
    try { this.stateHooks?.observe(event) } catch { /* State observation never changes an operation. */ }
    const isTimingDetail = typeof event.startupOffsetUs === 'number'
    if (this.active && !isTimingDetail && !event.state && (event.outcome === 'failed' || event.outcome === 'timeout')) {
      try { const state = diagnosticState(this.stateHooks?.snapshot()); if (state) event.state = state } catch { /* Keep the original failure. */ }
    }
    return event
  }
  private active = false
  private bytes: number | null = null
  private queue: Promise<void> = Promise.resolve()
  private buffer: string[] = []
  private outstanding = 0
  private dropped = 0
  private droppedTotal=0
  private unconfirmedWrites=0
  private writeFaults=new Map<string,{at:string;calls:number}>()
  private drainTimer: ReturnType<typeof setTimeout> | undefined
  private bufferedBytes = 0
  private pipeWork: Array<() => boolean> = []
  private pipeScheduled = false
  private pipeBytes = 0
  private summaryTimer: ReturnType<typeof setTimeout> | undefined
  private readonly summaries = new Map<string, DiagnosticEvent>()
  private recent:Array<{event:DiagnosticEvent;at:string;time:number}>=[]
  private inFlight=new Map<string,{event:DiagnosticEvent;at:string;time:number}>()
  private captured=new WeakSet<object>()
  private traceKey(event:DiagnosticEvent):string{return `${event.module}:${event.operation}:${event.requestId??0}:${event.actionId??0}`}
  private captureRecent():void {
    const cutoff=this.now().getTime()-30_000
    const recent=[...new Set([...this.inFlight.values(),...this.recent.filter(item=>item.time>=cutoff).slice(-256)])]
    this.recent=[]
    for(const item of recent)if(!this.captured.has(item)){this.append(item.event,item.at);this.captured.add(item)}
  }
  constructor(directory: string, settingsPath: string, options: { banner?: string; now?: () => Date; maxBytes?: number; maxFiles?:number; maxPending?:number; worker?: boolean; onDisabled?: () => void } = {}) {
    if (!isAbsolute(directory) || !isAbsolute(settingsPath)) throw new Error('APP_LOG_PATH_INVALID')
    this.directory = directory
    // Keep historical raw logs as evidence, outside this new log format.
    this.file = join(directory, options.worker ? `weflow-lite-diagnostics-worker-${process.pid}.jsonl` : 'weflow-lite-diagnostics.jsonl')
    this.settingsPath = settingsPath
    this.now = options.now ?? (() => new Date())
    this.onDisabled = options.onDisabled
    this.maxBytes = options.maxBytes ?? (options.worker ? 1024 * 1024 : MAX_LOG_BYTES)
    this.maxPending=Math.max(1,Math.min(MAX_PENDING,options.maxPending??MAX_PENDING))
    this.maxFiles=Number.isSafeInteger(options.maxFiles)&&options.maxFiles!>=2&&options.maxFiles!<=32?options.maxFiles!:(options.worker?4:16)
    this.version = /\bAlpha (\d+\.\d+\.\d+)\b/.exec(options.banner ?? '')?.[1] ?? 'unknown'
  }
  get enabled(): boolean { return this.active }
  private setActive(enabled: boolean): void {
    this.active = enabled
    if (!enabled) this.onDisabled?.()
  }
  get sessionId(): string { return this.session }
  get writeQuality(){return {unconfirmedEvents:this.unconfirmedWrites,droppedEvents:this.droppedTotal,
    writeFailures:[...this.writeFaults].map(([code,fault])=>({schema:DIAGNOSTIC_SCHEMA,at:fault.at,version:this.version,module:'system',operation:'logging',outcome:'failed',stage:'write',code,calls:fault.calls}))}}
  async load(): Promise<boolean> {
    this.setActive(await this.readSetting())
    if (this.active) {
      await mkdir(dirname(this.settingsPath),{recursive:true,mode:0o700}).catch(()=>undefined)
      const files = await this.files()
      for (const file of files.sort((a,b)=>b.modified-a.modified).slice(48)) if(file.path !== this.file) await rm(file.path,{force:true}).catch(()=>undefined)
      this.record({ module: 'desktop', operation: 'lifecycle', outcome: 'started' })
    }
    return this.active
  }
  watchSetting(): () => void {
    let pending=false,disposed=false,watcher:FSWatcher|undefined,retry:ReturnType<typeof setTimeout>|undefined,refreshTimer:ReturnType<typeof setTimeout>|undefined
    const refresh=()=>{
      if(disposed)return
      if(refreshTimer)clearTimeout(refreshTimer)
      refreshTimer=setTimeout(()=>{
        refreshTimer=undefined
        if(disposed)return
        if(pending){refresh();return}
        pending=true
        void this.readSetting().then(async enabled=>{if(!disposed&&enabled!==this.active){await this.flush();if(!disposed){this.setActive(enabled);if(!enabled){this.recent=[];this.inFlight.clear()}}}}).finally(()=>{pending=false})
      },25).unref()
    }
    const attach=()=>{
      if(disposed)return
      try {watcher=watch(dirname(this.settingsPath),{persistent:false},(_event,name)=>{if(!name||String(name)===basename(this.settingsPath))refresh()});watcher.once('error',()=>{watcher?.close();watcher=undefined;refresh();retry=setTimeout(attach,2000).unref()})}
      catch {refresh();retry=setTimeout(attach,2000).unref()}
    }
    attach()
    return ()=>{disposed=true;watcher?.close();if(retry)clearTimeout(retry);if(refreshTimer)clearTimeout(refreshTimer)}
  }
  private async files(): Promise<{path:string;bytes:number;modified:number}[]> {
    const names=(await readdir(this.directory).catch(()=>[])).filter(name=>/^(?:weflow-lite|alpha)-diagnostics(?:-worker-\d+|-crash-\d+-[a-f0-9-]{36})?\.jsonl(?:\.(?:[1-9]|[12]\d|3[01]))?$/.test(name))
    const files=await Promise.all(names.map(async name=>{const path=join(this.directory,name),value=await lstat(path).catch(()=>null);return value?.isFile()&&!value.isSymbolicLink()?{path,bytes:value.size,modified:value.mtimeMs}:null}))
    return files.filter((value):value is {path:string;bytes:number;modified:number}=>value!==null)
  }
  async setEnabled(enabled: boolean): Promise<void> {
    if (typeof enabled !== 'boolean') throw new Error('APP_LOG_SETTING_INVALID')
    await this.writeSetting(enabled)
    if (enabled === this.active) return
    if (!enabled) await this.flush()
    if(!enabled)this.recent=[]
    if(!enabled)this.inFlight.clear()
    this.setActive(enabled)
    if (enabled) this.record({ module: 'desktop', operation: 'logging', outcome: 'started' })
  }
  record(input: unknown): void {
    const event = diagnosticEvent(input)
    if (!event) return
    this.acceptEvent(event)
  }
  private acceptEvent(event: DiagnosticEvent): void {
    this.observeState(event)
    if (!this.active) return
    const actionId = diagnosticActionId()
    if (actionId && event.actionId === undefined) event.actionId = actionId
    // Keep every operation in order. Summaries cannot reconstruct a crash.
    this.append(event)
  }
  /** A fatal Main exception must reach disk before Electron rethrows it. */
  recordFatal(input: unknown): void {
    const event = diagnosticEvent(input)
    if (!event) return
    this.observeState(event)
    if (!this.active) return
    let fd: number | undefined
    try {
      mkdirSync(this.directory, {recursive:true,mode:0o700})
      const path=join(this.directory,`weflow-lite-diagnostics-crash-${process.pid}-${randomUUID()}.jsonl`)
      fd=openSync(path,'wx',0o600)
      writeSync(fd,this.line({...event,processId:process.pid}))
      fsyncSync(fd)
    } catch { /* Preserve the original fatal exception. */ }
    finally { if(fd!==undefined)try{closeSync(fd)}catch{/* best effort */} }
  }
  write(source: string, message: string): void {
    // Child streams outlive the IPC that spawned them. Never inherit that old
    // action id; their explicit request/parent/process ids define correlation.
    withoutDiagnosticAction(()=>{for (const line of message.split('\n')) { if (!line) continue; const event = diagnosticLine(source, line); if (event) this.acceptEvent(event) }})
  }
  pipe(source: string): (chunk: Buffer | string) => void {
    let pending = '', decoder = new StringDecoder('utf8'), overflow = false
    let droppedTail:{overflow:boolean}|null=null
    return chunk => {
      const text = Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk)
      const bytes=Buffer.byteLength(text)
      if(this.pipeBytes+bytes>MAX_PIPE_BYTES){
        const lost=(text.match(/\n/g)??[]).length
        this.dropped+=lost;this.droppedTotal+=lost
        if(droppedTail)droppedTail.overflow=!text.endsWith('\n')
        else {
          const tail=droppedTail={overflow:!text.endsWith('\n')}
          this.pipeWork.push(()=>{pending='';overflow=tail.overflow;if(droppedTail===tail)droppedTail=null;return true})
          this.schedulePipeWork()
        }
        return
      }
      droppedTail=null
      this.pipeBytes+=bytes
      const parts=text.split(/(?<=\n)/);let index=0
      this.pipeWork.push(()=>{
        const part=parts[index++]
        if (!overflow) pending += part
        if (pending.length > 8192) { pending = ''; overflow = true }
        if (part.endsWith('\n')) { if (!overflow) this.write(source, pending); pending = ''; overflow = false }
        if(index<parts.length)return false
        this.pipeBytes-=bytes;return true
      })
      this.schedulePipeWork()
    }
  }
  private schedulePipeWork():void {
    if(this.pipeScheduled)return
    this.pipeScheduled=true
    setImmediate(()=>{
      this.pipeScheduled=false
      // A background Native scan can emit thousands of SQL events in one
      // turn. Drain its pipe promptly, then give replies and foreground pipes
      // a turn between bounded parsing slices. Keep every accepted event.
      const deadline=performance.now()+2
      while(this.pipeWork.length&&performance.now()<deadline){
        if(this.pipeWork[0]())this.pipeWork.shift()
      }
      if(this.pipeWork.length)this.schedulePipeWork()
    })
  }
  private async flushPipeWork():Promise<void> {
    if(!this.pipeWork.length)return
    await new Promise<void>(resolve=>{this.pipeWork.push(()=>{resolve();return true});this.schedulePipeWork()})
  }
  private flushSummaries(): void {
    if (this.summaryTimer) clearTimeout(this.summaryTimer)
    this.summaryTimer = undefined
    for (const event of this.summaries.values()) this.append(event)
    this.summaries.clear()
  }
  private line(event: DiagnosticEvent,at=this.now().toISOString()): string {
    return JSON.stringify({ schema: DIAGNOSTIC_SCHEMA, catalogId: DIAGNOSTIC_CATALOG_ID, at, session: this.session, version: this.version, platform: process.platform, arch: process.arch, ...event }) + '\n'
  }
  private append(event: DiagnosticEvent,at?:string): void {
    if (this.outstanding >= this.maxPending) { this.dropped++;this.droppedTotal++; return }
    const line = this.line(event,at)
    this.buffer.push(line); this.bufferedBytes += Buffer.byteLength(line); this.outstanding++
    // Coalesce records across pipe callbacks and event-loop turns. A microtask
    // per callback caused an open/write/close cycle for almost every chunk.
    if (this.bufferedBytes >= 64 * 1024) this.drain()
    else if (!this.drainTimer) this.drainTimer = setTimeout(() => this.drain(),25).unref()
  }
  private drain(): void {
    if (this.drainTimer) clearTimeout(this.drainTimer)
    this.drainTimer = undefined; this.bufferedBytes = 0
    const lines = this.buffer.splice(0), accepted = lines.length
    if (!accepted) return
    if (this.dropped) { lines.push(this.line({ module: 'system', operation: 'logging', outcome: 'dropped', dropped: this.dropped })); this.dropped = 0 }
    let confirmed=0
    this.queue = this.queue.then(async () => {
      if (this.bytes === null) { await mkdir(this.directory, { recursive: true, mode: 0o700 }); this.bytes = (await stat(this.file).catch(() => null))?.size ?? 0 }
      let batch = '',batchRecords=0,batchBytes=0
      const commit = async () => { if (batch) { await appendFile(this.file, batch, { encoding: 'utf8', mode: 0o600 }); this.bytes! += batchBytes;confirmed+=batchRecords;batchRecords=0;batchBytes=0; batch = '' } }
      for (const line of lines) {
        const lineBytes=Buffer.byteLength(line)
        if (this.bytes + batchBytes > 0 && this.bytes + batchBytes + lineBytes > this.maxBytes) {
          await commit();await rm(`${this.file}.${this.maxFiles-1}`,{force:true})
          for(let index=this.maxFiles-2;index>=1;index--){
            try{await rename(`${this.file}.${index}`,`${this.file}.${index+1}`)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
          }
          await rename(this.file,`${this.file}.1`);this.bytes=0
        }
        batch += line;batchRecords++;batchBytes+=lineBytes
      }
      await commit()
    }).catch(error => {
      this.bytes=null
      this.unconfirmedWrites=Math.min(Number.MAX_SAFE_INTEGER,this.unconfirmedWrites+lines.length-confirmed)
      let code=diagnosticCode((error as NodeJS.ErrnoException)?.code)
      const previous=this.writeFaults.get(code)
      this.writeFaults.set(code,{at:this.now().toISOString(),calls:(previous?.calls??0)+1})
    }).finally(() => { this.outstanding -= accepted })
  }
  async clear(): Promise<void> {
    await this.flush()
    this.recent=[];this.inFlight.clear()
    const operation = this.queue.then(async () => { for(const file of await this.files())await rm(file.path,{force:true}); this.bytes = null })
    this.queue = operation.catch(() => undefined); await operation
    this.unconfirmedWrites=0;this.droppedTotal=0;this.writeFaults.clear()
  }
  async status(): Promise<AppLogStatus> {
    await this.flush()
    return { enabled: this.active, directory: this.directory, bytes: (await this.files()).reduce((sum,file)=>sum+file.bytes,0) }
  }
  async flush(): Promise<void> {
    await this.flushPipeWork()
    this.flushSummaries(); this.drain(); await this.queue
    if(this.dropped){const dropped=this.dropped;this.dropped=0;this.append({module:'system',operation:'logging',outcome:'dropped',dropped});this.drain();await this.queue}
  }
  private async readSetting(): Promise<boolean> {
    try {
      const metadata = await lstat(this.settingsPath)
      if (metadata.isSymbolicLink() || !metadata.isFile() || metadata.size < 2 || metadata.size > 4096) return false
      const value = JSON.parse(await readFile(this.settingsPath, 'utf8')) as Record<string, unknown>
      return (value?.schema === SETTINGS_SCHEMA || value?.schema === PREVIOUS_LITE_SCHEMA) && value.enabled === true
    } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
  }
  private async writeSetting(enabled: boolean): Promise<void> {
    await mkdir(dirname(this.settingsPath), { recursive: true, mode: 0o700 })
    const temporary = `${this.settingsPath}.${process.pid}.${randomUUID()}.tmp`
    let file: Awaited<ReturnType<typeof open>> | null = null
    try {
      file = await open(temporary, 'wx', 0o600)
      await file.writeFile(`${JSON.stringify({ schema: SETTINGS_SCHEMA, enabled })}\n`, { encoding: 'utf8' })
      await file.sync(); await file.close(); file = null
      for(let attempt=0;;attempt++){
        try{await rename(temporary,this.settingsPath);break}
        catch(error){if(attempt>=4||!['EPERM','EBUSY','EACCES'].includes((error as NodeJS.ErrnoException).code??''))throw error;await new Promise(resolve=>setTimeout(resolve,25*(attempt+1)))}
      }
    } finally { await file?.close().catch(() => undefined); await rm(temporary, { force: true }).catch(() => undefined) }
  }
}
