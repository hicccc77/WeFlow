/** Alpha account custody around AIStudio2API's pinned native Camoufox runtime. */
import type { Session } from 'electron'
import { randomBytes } from 'node:crypto'
import { callAgentSecurity } from './agent-security-service.ts'
import { AISTUDIO_KIND, AISTUDIO_SCOPE, AISTUDIO_ORIGIN, AISTUDIO_RPC, AiStudioContinuationStream, AiStudioFrameStream, aiStudioModels, aiStudioSelectedModel, encodeAiStudioRequest, aiStudioBinding, parseStudioJson, type AiStudioModel } from '../shared/agent-aistudio-protocol.ts'
import type { ChatGptAccountRecord } from './agent-chatgpt-auth.ts'
import { AiStudioNative } from './agent-aistudio-native.ts'
import { aiStudioGenerationFailure } from '../shared/agent-aistudio-errors.ts'
import { GEMINI_WEB_KIND, GEMINI_WEB_ORIGIN, GEMINI_WEB_SCOPE } from '../shared/agent-gemini-web-protocol.ts'
import { GeminiWebTransport } from './agent-gemini-web-transport.ts'
import type { AiStudioRuntimeImages, AiStudioRuntimeRoots } from './agent-aistudio-runtime-build.ts'

interface Store { load():Promise<unknown|null>;save(value:unknown):Promise<void> }
interface BrowserState { cookies:any[];origins:any[] }
interface SavedSession { email:string;subject:string;cookies:Electron.Cookie[];state?:BrowserState;fingerprint?:Record<string,unknown>;pendingState?:BrowserState;pendingFingerprint?:Record<string,unknown> }
export interface AiStudioLoginResult { state:'pending'|'complete';record?:ChatGptAccountRecord;models?:import('../shared/agent-settings.ts').AgentModelOption[];modelsError?:string }
interface Login { controller:AbortController;record?:ChatGptAccountRecord;models?:import('../shared/agent-settings.ts').AgentModelOption[];modelsError?:string;error?:string;work:Promise<void> }
const code=(error:unknown)=>error instanceof Error&&/^AGENT_[A-Z0-9_]{1,100}$/.test(error.message)?error.message:'AGENT_AISTUDIO_NATIVE_FAILED'
const domain=(value:unknown)=>typeof value==='string'&&/^(?:\.?google\.com|\.?aistudio\.google\.com|\.?gemini\.google\.com|\.?accounts\.google\.com|\.?accounts\.youtube\.com)$/.test(value)
function state(value:any):BrowserState {
  if(!value||!Array.isArray(value.cookies)||!Array.isArray(value.origins)||value.cookies.length>512||value.origins.length>64||JSON.stringify(value).length>12*1024*1024)throw Error('AGENT_AISTUDIO_STORE_INVALID')
  return {cookies:value.cookies.filter((c:any)=>domain(c.domain)).map((c:any)=>{
    if(typeof c.name!=='string'||typeof c.value!=='string'||c.value.length>16384||typeof c.path!=='string')throw Error('AGENT_AISTUDIO_STORE_INVALID')
    return {...c}
  }),origins:value.origins.filter((o:any)=>{try{const u=new URL(o.origin);return u.protocol==='https:'&&domain(u.hostname)&&Array.isArray(o.localStorage)}catch{return false}})}
}
function legacyState(entry:SavedSession):BrowserState {
  return entry.state??{cookies:entry.cookies.map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path||'/',expires:c.expirationDate??-1,httpOnly:c.httpOnly,secure:c.secure,sameSite:c.sameSite?c.sameSite[0]!.toUpperCase()+c.sameSite.slice(1):'Lax'})),origins:[]}
}

export class AiStudioBrowser {
  private readonly saved=new Map<string,SavedSession>()
  private readonly jobs=new Map<string,Login>()
  private readonly catalogs=new Map<string,AiStudioModel[]>()
  private readonly warming=new Map<string,Promise<any>>()
  private readonly warmControllers=new Map<string,AbortController>()
  private native?:Pick<AiStudioNative,'call'|'events'|'control'|'close'>
  private images?:AiStudioRuntimeImages
  private readyPromise?:Promise<void>
  private writes:Promise<unknown>=Promise.resolve()
  private pendingWrite?:{state:unknown;result:Promise<void>}
  private pendingLoginId:string|null=null
  private pendingFailure:string|null=null
  private closed=false
  private active=0
  private readonly activeSessions=new Map<string,number>()
  private readonly cookieCheckpoints=new Map<string,Promise<void>>()
  private generationStage?:string
  private generationStartedAt?:number
  private generationSentAt?:number
  private generationTimings?:Array<{stage:string;at:number}>
  private startupTimings:Array<{stage:string;at:number}>=[]
  private probe?:Session
  private readonly web?:GeminiWebTransport
  private readonly webSessions=new WeakMap<SavedSession,string>()
  private readonly kind:typeof AISTUDIO_KIND|typeof GEMINI_WEB_KIND
  constructor(private readonly store:Store,private readonly configure:(session:Session)=>Promise<void>,private readonly guard:()=>Promise<void>,private readonly roots?:AiStudioRuntimeRoots,
    private readonly composition?:{runtime(images:AiStudioRuntimeImages):Pick<AiStudioNative,'call'|'events'|'control'|'close'>;environment():Promise<{proxy:string;locale:string;timezone:string}>},private readonly publishRuntimeReference?:(images:AiStudioRuntimeImages)=>Promise<void>,surface:'aistudio'|'gemini-web'='aistudio',private readonly loginSeed?:()=>Promise<{state:BrowserState;fingerprint?:Record<string,unknown>}|undefined>){this.kind=surface==='gemini-web'?GEMINI_WEB_KIND:AISTUDIO_KIND;if(surface==='gemini-web')this.web=new GeminiWebTransport(configure)}
  /** Private backend composition only; never exposed over IPC. Ambiguous
   * accounts require the normal Google chooser rather than selecting one. */
  async sharedGoogleLogin(){await this.ready();await this.guard();const entries=[...this.saved.values()].filter(row=>row.subject&&row.state?.cookies.some(cookie=>cookie.name==='__Secure-1PSID'&&cookie.value));if(entries.length!==1)return;const entry=entries[0]!;return{state:structuredClone(entry.state!),fingerprint:structuredClone(entry.fingerprint)}}
  private ready():Promise<void>{return this.readyPromise??=(async()=>{
    const raw:any=await this.store.load();if(raw===null)return
    if(![1,2].includes(raw?.version)||!raw.sessions||typeof raw.sessions!=='object'||Array.isArray(raw.sessions)||Object.keys(raw.sessions).length>64)throw Error('AGENT_AISTUDIO_STORE_INVALID')
    for(const [id,row]of Object.entries(raw.sessions)as[string,any][]){
      if(!/^[a-f0-9]{64}$/.test(id)||typeof row.email!=='string'||typeof row.subject!=='string'||!Array.isArray(row.cookies)||row.cookies.length>512||row.cookies.some((c:any)=>!domain(c?.domain)||typeof c.value!=='string'||c.value.length>16384))throw Error('AGENT_AISTUDIO_STORE_INVALID')
      if(row.state)row.state=state(row.state);if(row.pendingState)row.pendingState=state(row.pendingState)
      this.saved.set(id,row)
    }
    if(raw.version===2&&raw.pendingLoginId!==null){if(typeof raw.pendingLoginId!=='string'||!this.saved.has(raw.pendingLoginId))throw Error('AGENT_AISTUDIO_STORE_INVALID');this.pendingLoginId=raw.pendingLoginId}
    if(raw.pendingFailure!=null){if(typeof raw.pendingFailure!=='string'||!/^AGENT_[A-Z0-9_]{1,100}$/.test(raw.pendingFailure))throw Error('AGENT_AISTUDIO_STORE_INVALID');this.pendingFailure=raw.pendingFailure}
    if(raw.nativeRuntime){this.validateImages(raw.nativeRuntime);this.images=raw.nativeRuntime;await this.publishRuntimeReference?.(raw.nativeRuntime)}
  })()}
  private validateImages(value:any):asserts value is AiStudioRuntimeImages {
    if(!value||Object.keys(value).sort().join()!=='browserImageId,nativeImageId'||![value.nativeImageId,value.browserImageId].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))throw Error('AGENT_AISTUDIO_RUNTIME_INDEX_INVALID')
  }
  async configureRuntime(value:unknown):Promise<void>{
    await this.ready();await this.guard();this.validateImages(value)
    if(this.closed)throw Error('AGENT_AISTUDIO_NATIVE_CLOSED')
    if(this.images?.nativeImageId===value.nativeImageId&&this.images.browserImageId===value.browserImageId)return
    if(this.active||this.jobs.size||this.warming.size)throw Error('AGENT_AISTUDIO_BUSY')
    await this.native?.close();this.native=undefined;this.images=structuredClone(value);await this.publishRuntimeReference?.(this.images);await this.persist()
  }
  private runtime():Pick<AiStudioNative,'call'|'events'|'control'|'close'> {
    if(!this.roots||!this.images)throw Error('AGENT_AISTUDIO_RUNTIME_UNAVAILABLE')
    return this.native??=this.composition?.runtime(this.images)??new AiStudioNative(this.roots,this.images)
  }
  private persist():Promise<void>{
    const snapshot=structuredClone({version:2,sessions:Object.fromEntries(this.saved),pendingLoginId:this.pendingLoginId,pendingFailure:this.pendingFailure,...(this.images?{nativeRuntime:this.images}:{})})
    if(this.pendingWrite){this.pendingWrite.state=snapshot;return this.pendingWrite.result}
    const pending={state:snapshot as unknown,result:Promise.resolve()}
    const write=this.writes.catch(()=>undefined).then(()=>{if(this.pendingWrite===pending)this.pendingWrite=undefined;return this.store.save(pending.state)})
    pending.result=write;this.pendingWrite=pending;this.writes=write;return write
  }
  private async environment(){
    if(this.composition)return this.composition.environment()
    this.probe??=(await import('electron')).session.fromPartition('alpha-aistudio-native-network-probe',{cache:false})
    await this.configure(this.probe)
    const route=await this.probe.resolveProxy(this.web?GEMINI_WEB_ORIGIN:AISTUDIO_RPC),first=route.split(';')[0]?.trim()??'DIRECT'
    let proxy=''
    if(first!=='DIRECT'){
      const match=first.match(/^(PROXY|HTTPS|SOCKS5?|SOCKS4)\s+([^\s]+)$/)
      if(!match)throw Error('AGENT_AISTUDIO_PROXY_UNSUPPORTED')
      proxy=(match[1]==='PROXY'?'http':match[1]==='HTTPS'?'https':match[1]==='SOCKS4'?'socks4':'socks5')+'://'+match[2]
    }
    const intl=Intl.DateTimeFormat().resolvedOptions()
    return{proxy,locale:intl.locale,timezone:intl.timeZone}
  }
  async beginLogin(record?:ChatGptAccountRecord):Promise<string>{
    await this.ready();await this.guard()
    if(this.closed||this.jobs.size)throw Error('AGENT_AISTUDIO_SIGNIN_BUSY')
    const id=record?.studioSessionId??this.pendingLoginId??randomBytes(32).toString('hex')
    const previous=this.saved.get(id)
    const priorFailure=this.pendingFailure
    if(record&&(record.provider!==this.kind||!previous||previous.subject!==record.subject))throw Error('AGENT_AISTUDIO_ACCOUNT_MISMATCH')
    if(this.pendingLoginId&&this.pendingLoginId!==id)throw Error('AGENT_AISTUDIO_SIGNIN_BUSY')
    if(!previous){if(this.saved.size>=64)throw Error('AGENT_AISTUDIO_STORE_LIMIT');const seed=await this.loginSeed?.();this.saved.set(id,{email:'',subject:'',cookies:[],...(seed?{pendingState:seed.state,pendingFingerprint:seed.fingerprint}:{})})}
    this.pendingLoginId=id;this.pendingFailure=null;await this.persist()
    const controller=new AbortController(),job:Login={controller,work:Promise.resolve()};this.jobs.set(id,job)
    job.work=(async()=>{
      const saved=this.saved.get(id)!,environment=await this.environment()
      const resumeVerified=this.web&&!record&&saved.subject&&saved.state&&!priorFailure?.includes('SIGNIN_REQUIRED')
      const result=resumeVerified?{email:saved.email,state:saved.state,fingerprint:saved.fingerprint}:await this.runtime().call(this.web?'login-gemini':'login',{session:id,state:saved.pendingState??legacyState(saved),fingerprint:saved.pendingFingerprint??saved.fingerprint,...environment},controller.signal,{
        checkpoint:value=>{
          try {const entry=this.saved.get(id);if(!entry||controller.signal.aborted)return
            if(value.state)entry.pendingState=state(value.state);if(value.fingerprint)entry.pendingFingerprint=value.fingerprint
            void this.persist().catch(()=>controller.abort())
          }catch{controller.abort()}
        }
      })
      await this.guard()
      if(controller.signal.aborted||this.closed)throw Error('AGENT_AISTUDIO_SIGNIN_CANCELLED')
      const { email, subject } = await callAgentSecurity<{ email: string; subject: string }>({
        op: 'studio-identity', email: typeof result?.email === 'string' ? result.email : '', gemini: Boolean(this.web),
        previous: previous?.subject
      }).catch(() => { throw Error(previous?.subject ? 'AGENT_AISTUDIO_ACCOUNT_MISMATCH' : 'AGENT_AISTUDIO_RESPONSE_INVALID') })
      const entry=this.saved.get(id)!,verifiedState=state(result.state)
      if(this.web){
        // The persistent account ID survives re-login. The network partition
        // must not: it still holds the previous cookie jar and cached selector.
        // Validate the new jar in isolation before making it the saved session.
        const key=randomBytes(32).toString('hex')
        let committed=false
        try{
          const models=await this.web.open(key,verifiedState,controller.signal)
          const cookies=await this.web.cookies(key)
          await this.guard()
          if(controller.signal.aborted||this.closed||this.saved.get(id)!==entry)throw Error('AGENT_GEMINI_WEB_SIGNIN_CANCELLED')
          const next:SavedSession={email,subject,cookies:[],state:cookies?state(cookies):verifiedState,fingerprint:result.fingerprint}
          this.webSessions.set(next,key);this.saved.set(id,next)
          try{await this.persist()}catch(error){if(this.saved.get(id)===next)this.saved.set(id,entry);throw error}
          committed=true;job.models=models
          await this.web.drop(this.webSessions.get(entry)??id).catch(()=>undefined)
        }finally{if(!committed)await this.web.drop(key).catch(()=>undefined)}
      }else{
        entry.email=email;entry.subject=subject;entry.state=verifiedState;entry.fingerprint=result.fingerprint;delete entry.pendingState;delete entry.pendingFingerprint;await this.persist()
      }
      job.record={provider:this.kind,studioSessionId:id,clientId:this.web?'alpha-gemini-web-v1':'alpha-aistudio-web-v1',subject,email,idToken:'',accessToken:randomBytes(32).toString('hex'),refreshToken:null,expiresAt:Number.MAX_SAFE_INTEGER,earliestRefreshAt:null,scopes:[this.web?GEMINI_WEB_SCOPE:AISTUDIO_SCOPE]}
      // The native login browser has already closed. Discovery runs hidden.
      if(!this.web)try {job.models=await this.models(job.record,controller.signal)}catch(error){job.models=[];job.modelsError=code(error);this.pendingFailure=job.modelsError;await this.persist()}
    })().catch(error=>{job.error=code(error);this.pendingFailure=job.error;return this.persist()})
    return id
  }
  async pollLogin(id:string):Promise<AiStudioLoginResult>{
    await this.guard();const job=this.jobs.get(id);if(!job)throw Error('AGENT_AISTUDIO_SIGNIN_CANCELLED')
    if(job.error)throw Error(job.error)
    return job.record&&job.models?{state:'complete',record:structuredClone(job.record),models:structuredClone(job.models),...(job.modelsError?{modelsError:job.modelsError}:{})}:{state:'pending'}
  }
  async adopt(id:string):Promise<void>{
    const job=this.jobs.get(id)
    if(job){if(!job.record)throw Error('AGENT_AISTUDIO_SIGNIN_CANCELLED');this.jobs.delete(id)}
    if(this.pendingLoginId===id){this.pendingLoginId=null;this.pendingFailure=null;await this.persist()}
  }
  async cancelLogin(id:string):Promise<void>{
    const job=this.jobs.get(id);if(!job)return;this.jobs.delete(id);job.controller.abort();await job.work.catch(()=>undefined)
  }
  async state(){await this.ready();await this.guard();return{pending:this.pendingLoginId!==null,failure:this.pendingFailure,startupTimings:this.startupTimings.map(row=>({...row})),...(this.generationStage?{generationStage:this.generationStage}:{}),...(this.generationStartedAt?{generationStartedAt:this.generationStartedAt,generationAttempts:1,preparedProofUsed:false}:{}),...(this.generationSentAt?{generationSentAt:this.generationSentAt}:{}),...(this.generationTimings?{generationTimings:this.generationTimings.map(row=>({...row}))}:{})}}
  private async open(record:ChatGptAccountRecord,model='',signal=AbortSignal.timeout(120000),refresh=false):Promise<AiStudioModel[]|import('../shared/agent-gemini-web-protocol.ts').GeminiWebModel[]> {
    await this.ready();await this.guard()
    const id=record.studioSessionId,entry=id?this.saved.get(id):undefined
    if(this.closed||record.provider!==this.kind||!record.accessToken||!id||!entry||entry.subject!==record.subject)throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
    if(this.web){
      await this.warming.get(id)
      const key=this.webSessions.get(entry)??id
      const models=await this.web.open(key,legacyState(entry),signal,refresh)
      await this.checkpointWebCookies(id,entry,key)
      return models
    }
    let work=this.warming.get(id)
    if(!work){const controller=new AbortController();this.warmControllers.set(id,controller);work=(async()=>{
      const startup=[{stage:'opening',at:Date.now()}]
      const catalog=await this.runtime().call(refresh?'catalog':'open',{session:id,state:legacyState(entry),fingerprint:entry.fingerprint,model,...await this.environment()},AbortSignal.any([controller.signal,AbortSignal.timeout(120000)]),{
        stage:value=>{
          if(startup.length<16)startup.push({stage:value,at:Date.now()})
          // A warm reopen or catalog refresh does not start the native
          // runtime and must not overwrite its last cold-start milestones.
          if(startup[0]!.at>=(this.startupTimings[0]?.at??0))this.startupTimings=startup
        },
        checkpoint:value=>{if(value.fingerprint&&this.saved.get(id)===entry){entry.fingerprint=value.fingerprint;void this.persist().catch(()=>undefined)}}
      })
      if(startup.length>1)startup.push({stage:'catalog_ready',at:Date.now()})
      const tier=Array.isArray(catalog?.tier)?catalog.tier[0]??0:undefined
      const models=aiStudioModels(catalog.models,tier);this.catalogs.set(id,models);return models
    })().finally(()=>{this.warming.delete(id);this.warmControllers.delete(id)});this.warming.set(id,work)}
    if(signal.aborted)throw Error('AGENT_AISTUDIO_CANCELLED')
    // A caller may cancel promptly without canceling another caller's shared
    // account initialization. Sign-out and owner shutdown cancel the owner work.
    return new Promise((done,fail)=>{
      const abort=()=>fail(Error('AGENT_AISTUDIO_CANCELLED'))
      signal.addEventListener('abort',abort,{once:true})
      work.then(done,fail).finally(()=>signal.removeEventListener('abort',abort))
      if(signal.aborted)abort()
    })
  }
  models(record:ChatGptAccountRecord,signal?:AbortSignal):Promise<import('../shared/agent-settings.ts').AgentModelOption[]>{return this.open(record,'',signal,!this.activeSessions.has(record.studioSessionId??'')).then(models=>models.map(option=>({id:option.id,name:option.name,capabilities:option.capabilities,...('aliases'in option?{aliases:option.aliases}:{}),...('unavailable'in option?{unavailable:option.unavailable}:{})})))}
  async warm(record:ChatGptAccountRecord){await this.open(record)}
  prepare(record:ChatGptAccountRecord,_model:string,_prompt:string){
    void this.warm(record).catch(()=>undefined)
  }
  arm(record:ChatGptAccountRecord,model:string,prompt:string){this.prepare(record,model,prompt)}
  async *generate(record:ChatGptAccountRecord,modelId:string,body:Record<string,any>,signal:AbortSignal):AsyncGenerator<string>{
    const timings: Array<{ stage: string; at: number }> = []
    this.generationTimings = timings
    this.generationStartedAt = Date.now()
    this.generationSentAt = undefined
    const mark = (stage: string) => {
      if (this.generationTimings !== timings) return
      const at = Date.now()
      this.generationStage = stage
      if (stage === 'request_sent' || stage === 'request_started') this.generationSentAt ??= at
      if (timings.length < 32) timings.push({ stage, at })
    }
    mark('opening')
    if(this.web){
      await this.ready();await this.guard()
      const id=record.studioSessionId,entry=id?this.saved.get(id):undefined
      if(this.closed||record.provider!==this.kind||!record.accessToken||!id||!entry||entry.subject!==record.subject)throw Error('AGENT_GEMINI_WEB_SIGNIN_REQUIRED')
      const key=this.webSessions.get(entry)??id
      this.active++
      try{
        yield* this.web.generate(key,legacyState(entry),modelId,body,signal,mark)
        mark('complete')
        await this.checkpointWebCookies(id,entry,key)
      }
      finally{this.active--}
      return
    }
    const id=record.studioSessionId??''
    let firstId:string|undefined
    let firstByte = false
    this.active++
    this.activeSessions.set(id,(this.activeSessions.get(id)??0)+1)
    try {
      await this.open(record,modelId,signal)
      mark('runtime_opened')
      await this.guard()
      mark('admission_checked')
      const model=this.catalogs.get(id)?.find(row=>row.id===modelId)??aiStudioSelectedModel(modelId,body)
      let encoded=encodeAiStudioRequest(model,body),continuing=false
      const continuation=model.wire.continuedOutput?new AiStudioContinuationStream(Math.min(body.generationConfig?.maxOutputTokens??model.wire.output,model.wire.output)):undefined
      const responses=body.contents?.at(-1)?.parts?.filter((p:any)=>p.functionResponse).map((p:any)=>p.functionResponse.response)??[]
      for(;;){
        const wire=JSON.stringify(encoded),prefix=JSON.stringify(encoded.slice(0,4)).slice(0,-1)+',',decoder=new TextDecoder()
        const observed=continuation?undefined:new AiStudioFrameStream();let status=0,errorBody='',done=false
        const events=this.runtime().events(continuing?'continue':'generate',{session:id,model:modelId,body:Buffer.from(wire).toString('base64'),target:firstId,
          proofStart:Buffer.byteLength(prefix),proofEnd:Buffer.byteLength(prefix)+4,digest:await callAgentSecurity<string>({ op: 'digest', data: Buffer.from(aiStudioBinding(body)).toString('base64url') }),
          result:responses.length?JSON.stringify(responses.length===1?responses[0]:responses):''},signal,{stage:mark})
        let checked=Date.now()
        for await(const event of events){
          if(!firstId)firstId=event.id
          if(Date.now()-checked>5000){await this.guard();checked=Date.now()}
          if(event.event==='headers'){status=event.result.status;mark('headers')}
          if(event.event==='chunk'){
            const bytes = Buffer.from(event.result,'base64')
            if (!firstByte && bytes.byteLength) { firstByte = true; mark('first_byte') }
            const text=decoder.decode(bytes,{stream:true})
            if(status>=400){errorBody=(errorBody+text).slice(0,65536);continue}
            observed?.push(text)
            const chunks=continuation?continuation.push(text):[text]
            // A partial native frame is still live network activity. Forward
            // its heartbeat immediately instead of hiding it until JSON closes.
            if(!chunks.length)yield ''
            else for(const chunk of chunks)yield chunk
          }
          if(event.event==='done')done=true
        }
        if (status >= 400) {
          let detail: unknown = errorBody
          try { detail = parseStudioJson(errorBody) } catch { /* A non-JSON HTTP response still has a status. */ }
          throw aiStudioGenerationFailure(status, detail, 'http')
        }
        if(!done||!status)throw Error('AGENT_AISTUDIO_STREAM_INTERRUPTED')
        observed?.finish()
        if(continuation){const segment=continuation.end();if(segment.next){encoded=structuredClone(encoded);(encoded[3]as unknown[])[3]=segment.next.maxOutputTokens;encoded[16]=segment.next.token;continuing=true;continue}for(const chunk of segment.chunks)yield chunk}
        break
      }
      mark('complete')
    } finally {
      this.active--
      const remaining=(this.activeSessions.get(id)??1)-1
      if(remaining)this.activeSessions.set(id,remaining);else this.activeSessions.delete(id)
      if(firstId){this.native?.control('release',firstId);this.checkpointCookies(id)}
    }
  }
  private async checkpointWebCookies(id:string,entry:SavedSession,key:string):Promise<void>{
    const saved=await this.web?.cookies(key).catch(()=>undefined)
    if(saved&&this.saved.get(id)===entry&&!this.closed){
      const next=state(saved)
      if(JSON.stringify(next)!==JSON.stringify(entry.state)){entry.state=next;await this.persist()}
    }
  }
  private checkpointCookies(id:string):void {
    const entry=this.saved.get(id)
    if(!entry||this.closed||this.cookieCheckpoints.has(id))return
    const work=(async()=>{
      try {
        const cookies=await this.runtime().call('cookies',{session:id},AbortSignal.timeout(5000))
        if(this.closed||this.saved.get(id)!==entry)return
        if(Array.isArray(cookies)&&cookies.some(c=>['SAPISID','__Secure-1PAPISID','__Secure-3PAPISID'].includes(c.name))){entry.state=state({cookies,origins:entry.state?.origins??[]});await this.persist()}
      }catch{/* A passive failure never overwrites the authenticated checkpoint. */}
    })().finally(()=>{if(this.cookieCheckpoints.get(id)===work)this.cookieCheckpoints.delete(id)})
    this.cookieCheckpoints.set(id,work)
  }
  async drop(id:string){await this.ready();await this.cancelLogin(id);this.warmControllers.get(id)?.abort();await this.warming.get(id)?.catch(()=>undefined);const entry=this.saved.get(id);await this.web?.drop(entry?this.webSessions.get(entry)??id:id);this.saved.delete(id);this.catalogs.delete(id);if(this.pendingLoginId===id){this.pendingLoginId=null;this.pendingFailure=null};await this.persist();if(this.native)await this.native.call('close',{session:id},AbortSignal.timeout(15000)).catch(()=>undefined)}
  async close(){if(this.closed)return;this.closed=true;for(const job of this.jobs.values())job.controller.abort();for(const controller of this.warmControllers.values())controller.abort();await this.native?.close();await this.web?.close();await Promise.all([...this.jobs.values()].map(job=>job.work.catch(()=>undefined)));await Promise.all([...this.warming.values()].map(work=>work.catch(()=>undefined)));await Promise.all(this.cookieCheckpoints.values());this.jobs.clear();await this.writes.catch(()=>undefined)}
}
