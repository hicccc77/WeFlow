/** Private, bounded stdio transport to the pinned upstream browser adapter. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, realpath, lstat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { openAgentSessionImage } from './agent-session-image.ts'
import { aiStudioBrowserFile, type AiStudioRuntimeImages, type AiStudioRuntimeRoots } from './agent-aistudio-runtime-build.ts'
import { captureAgentSessionEnvironment } from './agent-session-environment.ts'

interface NativeEvent { id:string; event:string; result?:any; error?:string }
interface Pending { events:NativeEvent[]; wake?:()=>void; ended:boolean }
export interface AiStudioNativeObserver { checkpoint?(value:any):void; stage?(value:string):void }
export class AiStudioNative {
  private child?:ChildProcessWithoutNullStreams
  private directory?:string
  private temporaryParent?:string
  private starting?:Promise<void>
  private stopping?:Promise<void>
  private buffer=''
  private cleaning:Promise<void>=Promise.resolve()
  private readonly operations=new Map<string,Pending>()
  private readonly observers=new Map<string,AiStudioNativeObserver>()
  constructor(private readonly roots:AiStudioRuntimeRoots, readonly images:AiStudioRuntimeImages){}
  private async verifyLoginBrowser(){
    const browser=await openAgentSessionImage('browser',this.images.browserImageId)
    if(!browser.manifest.files.some(row=>row.path===aiStudioBrowserFile()))throw Error('AGENT_AISTUDIO_RUNTIME_FILE_INVALID')
  }
  private async start():Promise<void> {
    if(this.stopping)throw Error('AGENT_AISTUDIO_NATIVE_CLOSED')
    if(this.starting)return this.starting
    if(this.child)return
    return this.starting=(async()=>{
      await this.cleaning
      const native=await openAgentSessionImage('native',this.images.nativeImageId)
      const name=process.platform==='win32'?'alpha-aistudio.exe':'alpha-aistudio'
      const allowed=new Set([name,'LICENSE.upstream','LICENSE.spidermonkey.html','THIRD_PARTY_NOTICES.txt'])
      if(!native.manifest.files.some(row=>row.path===name)||native.manifest.files.some(row=>!allowed.has(row.path)))throw Error('AGENT_AISTUDIO_RUNTIME_FILE_INVALID')
      const parent=await realpath(tmpdir());this.temporaryParent=parent
      const directory=await mkdtemp(join(parent,'alpha-studio-native-'));this.directory=directory
      if(this.stopping)throw Error('AGENT_AISTUDIO_NATIVE_CLOSED')
      const child=spawn(join(native.directory,name),[],{cwd:directory,windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...captureAgentSessionEnvironment(process.env),
        ALPHA_STUDIO_BROWSER:join(this.roots.browser,this.images.browserImageId,...aiStudioBrowserFile().split('/')),ALPHA_STUDIO_WORK:directory,TMP:directory,TEMP:directory,TMPDIR:directory}})
      this.child=child
      this.buffer=''
      child.stdin.on('error',()=>{if(this.child===child)this.fail('AGENT_AISTUDIO_NATIVE_DISCONNECTED')})
      child.stdout.setEncoding('utf8');child.stdout.on('data',value=>{if(this.child===child)this.read(value)})
      // Upstream logging is disabled in the adapter. Never retain stderr,
      // account content or a raw Google error body in the application log.
      child.stderr.resume()
      const disconnect = (code:string) => {
        // Failure and close can be separate events. Only the current process
        // can discard its partial line or fail the current request streams.
        if(this.child!==child)return
        this.child=undefined
        this.buffer=''
        this.fail(code)
      }
      child.once('error',()=>disconnect('AGENT_AISTUDIO_NATIVE_START_FAILED'))
      child.once('close',()=>{
        disconnect('AGENT_AISTUDIO_NATIVE_DISCONNECTED')
        if(this.directory===directory)this.directory=undefined
        this.cleaning=this.cleaning.then(()=>this.removeDirectory(directory))
        void this.cleaning.catch(()=>undefined)
      })
      await new Promise<void>((done,fail)=>{child.once('spawn',done);child.once('error',fail)})
    })().finally(()=>{this.starting=undefined})
  }
  private fail(code:string) {
    for(const [id,pending] of this.operations)if(!pending.ended){pending.ended=true;pending.events.push({id,event:'done',error:code});pending.wake?.()}
  }
  private read(value:string) {
    this.buffer+=value
    if(this.buffer.length>24*1024*1024){this.fail('AGENT_AISTUDIO_NATIVE_PROTOCOL_INVALID');this.child?.stdin.end();return}
    for(;;){const end=this.buffer.indexOf('\n');if(end<0)return;const line=this.buffer.slice(0,end);this.buffer=this.buffer.slice(end+1)
      let event:NativeEvent
      try {event=JSON.parse(line);if(!event||typeof event.id!=='string'||!['done','chunk','headers','checkpoint','stage'].includes(event.event))throw Error()}
      catch {this.fail('AGENT_AISTUDIO_NATIVE_PROTOCOL_INVALID');this.child?.stdin.end();return}
      const pending=this.operations.get(event.id);if(!pending||pending.ended)continue
      const observer=this.observers.get(event.id)
      if(event.event==='checkpoint'){observer?.checkpoint?.(event.result);continue}
      if(event.event==='stage'){if(typeof event.result==='string')observer?.stage?.(event.result);continue}
      if(pending.events.length>=24){this.fail('AGENT_AISTUDIO_NATIVE_PROTOCOL_INVALID');this.child?.stdin.end();return}
      pending.events.push(event);if(event.event==='done')pending.ended=true;pending.wake?.()
    }
  }
  private send(value:Record<string,unknown>) {
    if(!this.child?.stdin.writable)throw Error('AGENT_AISTUDIO_NATIVE_DISCONNECTED')
    const encoded=JSON.stringify(value)
    if(encoded.length>24*1024*1024)throw Error('AGENT_AISTUDIO_REQUEST_INVALID')
    if(this.child.stdin.writableLength+Buffer.byteLength(encoded)>32*1024*1024)throw Error('AGENT_AISTUDIO_BUSY')
    this.child.stdin.write(encoded+'\n')
  }
  control(method:'cancel'|'ack'|'release',target:string){try{if(this.child?.stdin.writable)this.send({id:randomBytes(16).toString('hex'),method,target})}catch{/* The request's disconnect event retains the first failure. */}}
  async *events(method:string,value:Record<string,unknown>,signal:AbortSignal,observer?:AiStudioNativeObserver):AsyncGenerator<NativeEvent> {
    if(signal.aborted)throw Error('AGENT_AISTUDIO_CANCELLED')
    // Google login executes Camoufox. Validate every browser byte
    // immediately before that operation, without putting browser hashing on
    // the standalone model VM's cold startup path.
    if(['login','login-gemini'].includes(method))await this.verifyLoginBrowser()
    await this.start();if(signal.aborted)throw Error('AGENT_AISTUDIO_CANCELLED')
    const child=this.child
    if(!child)throw Error('AGENT_AISTUDIO_NATIVE_DISCONNECTED')
    const id=randomBytes(16).toString('hex'),pending:Pending={events:[],ended:false}
    this.operations.set(id,pending);if(observer)this.observers.set(id,observer)
    const control=(method:'cancel'|'ack')=>{if(this.child===child)this.control(method,id)}
    const abort=()=>{control('cancel');pending.ended=true;pending.events.push({id,event:'done',error:'AGENT_AISTUDIO_CANCELLED'});pending.wake?.()}
    signal.addEventListener('abort',abort,{once:true})
    try {
      this.send({...value,id,method});if(signal.aborted)abort()
      for(;;){
        if(signal.aborted)throw Error('AGENT_AISTUDIO_CANCELLED')
        if(!pending.events.length){if(pending.ended)throw Error('AGENT_AISTUDIO_NATIVE_DISCONNECTED');await new Promise<void>(wake=>{pending.wake=wake});pending.wake=undefined}
        const event=pending.events.shift();if(!event)continue
        if(event.error)throw Error(/^AGENT_[A-Z0-9_]{1,100}$/.test(event.error)?event.error:'AGENT_AISTUDIO_NATIVE_FAILED')
        yield event
        if(event.event==='chunk')control('ack')
        if(event.event==='done')return
      }
    } finally {signal.removeEventListener('abort',abort);if(!pending.ended)control('cancel');this.operations.delete(id);this.observers.delete(id)}
  }
  async call(method:string,value:Record<string,unknown>,signal:AbortSignal,observer?:AiStudioNativeObserver):Promise<any> {
    let result:any
    for await(const event of this.events(method,value,signal,observer))if(event.event==='done')result=event.result
    return result
  }
  private async removeDirectory(path:string){
    let physical:string
    try{physical=await realpath(path)}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error}
    const info=await lstat(path)
    if(info.isSymbolicLink()||!this.temporaryParent||dirname(physical).toLowerCase()!==this.temporaryParent.toLowerCase()||!physical.toLowerCase().startsWith(join(this.temporaryParent,'alpha-studio-native-').toLowerCase()))throw Error('AGENT_AISTUDIO_RUNTIME_CLEANUP_INVALID')
    await rm(physical,{recursive:true,force:true,maxRetries:8,retryDelay:100})
  }
  close():Promise<void> {return this.stopping??=(async()=>{
    await this.starting?.catch(()=>undefined)
    const child=this.child
    if(child){child.stdin.end();await new Promise<void>(done=>{const timer=setTimeout(()=>child.kill(),10000);child.once('close',()=>{clearTimeout(timer);done()})})}
    this.fail('AGENT_AISTUDIO_NATIVE_CLOSED')
    await this.cleaning
    if(this.directory){await this.removeDirectory(this.directory);this.directory=undefined}
  })()}
}
