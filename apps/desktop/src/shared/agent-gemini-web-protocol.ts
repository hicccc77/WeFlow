/** Gemini web protocol adapted from steipete/oracle 0a064e7b604df933f84e64f0b5a69f1b178dee78 (MIT).
 * WeFlow-Lite adds bounded incremental framing and keeps account material outside the model host.
 * See resources/licenses/Oracle.txt and contracts/agent-gemini-web-v1.md.
 */
import type { AgentModelOption } from './agent-settings.ts'
import type { AgentReasoningEffort } from './agent-chat.ts'
export const GEMINI_WEB_KIND = 'google-gemini-web' as const
export const GEMINI_WEB_ORIGIN = 'https://gemini.google.com'
export const GEMINI_WEB_SCOPE = 'alpha.gemini.web.v1'
export const GEMINI_WEB_STREAM = GEMINI_WEB_ORIGIN + '/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate'
export const GEMINI_WEB_DEFAULT = 'gemini-web-default'
export function parseGeminiWebCredential(value: string) {
  try {
    const v = JSON.parse(value), u = new URL(v.endpoint)
    if (Object.keys(v).sort().join() !== 'authorizationId,endpoint,providerId,schema,token' || v.schema !== 'alpha.gemini-web.runtime.v1'
      || u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port || u.pathname !== '/gemini-web' || u.username || u.password || u.search || u.hash
      || !/^[a-f0-9]{64}$/.test(v.token) || ![v.providerId,v.authorizationId].every(id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id))) throw Error()
    return v as {schema:string;endpoint:string;token:string;providerId:string;authorizationId:string}
  } catch { throw Error('AGENT_GEMINI_WEB_CREDENTIAL_INVALID') }
}
export interface GeminiWebModel extends AgentModelOption { header?: string; modelCode?: number; thinkingCode?: number; thinkingCodes?: Partial<Record<AgentReasoningEffort,number>> }
export class GeminiWebAccountError extends Error {
  constructor(status: unknown) {
    super(status === 1016 ? 'AGENT_GEMINI_WEB_SIGNIN_REQUIRED'
      : status === 1060 ? 'AGENT_GEMINI_WEB_UPSTREAM_ACCESS_RESTRICTED'
      : status === 1014 ? 'AGENT_GEMINI_WEB_ACCESS_TEMPORARILY_UNAVAILABLE'
      : status === 1033 ? 'AGENT_GEMINI_WEB_SESSION_UNTRUSTED'
      : 'AGENT_GEMINI_WEB_ACCOUNT_UNAVAILABLE')
  }
}
export function geminiWebStreamError(status: number): Error {
  switch (status) {
    case 1014: case 1016: case 1033: case 1060: return new GeminiWebAccountError(status)
    case 1037: return Error('AGENT_PROVIDER_QUOTA_EXHAUSTED')
    case 1052: return Error('AGENT_GEMINI_WEB_MODEL_UNAVAILABLE')
    default: return Error('AGENT_GEMINI_WEB_RESPONSE_REJECTED')
  }
}
// Previous Oracle names are retained only as aliases for verified model numbers.
// They are never used as a model catalog or to infer account availability.
const KNOWN = [
  ['gemini-3.1-flash-lite','Gemini Flash Lite','1d44b34bcaa1c04d',6,1],
  ['gemini-3.5-flash','Gemini Flash','56fdd199312815e2',1,1],
  ['gemini-3.1-pro','Gemini Pro','e6fa609c3fa255c0',3,1],
  ['gemini-3-pro-deep-think','Gemini Deep Think','e051ce1aa80aa576',5,2],
] as const
export function geminiWebBootstrap(html: string, clientId: string): { token: string; build?: string; session?: string; models: GeminiWebModel[] } {
  const field=(key:string)=>{const match=html.match(new RegExp('"'+key+'"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")'));if(!match)return;try{return JSON.parse(match[1]!)}catch{return}}
  const token=field('SNlM0e')??field('thykhd')
  if(typeof token!=='string'||!token||token.length>16384)throw Error('AGENT_GEMINI_WEB_SIGNIN_REQUIRED')
  const capabilities={imageInput:true,reasoningLevels:[]}
  const models:GeminiWebModel[]=[{id:GEMINI_WEB_DEFAULT,name:'Gemini 网页默认模型',capabilities}]
  // New website builds may publish complete selector records. Consume their
  // actual header slots, rather than guessing a generation or account tier.
  const bootstrap=html.match(/WIZ_global_data\s*=\s*(\{[^]*?\});/)
  if(bootstrap)try{
    let visited=0
    const walk=(value:any,label?:string,depth=0)=>{
      if(++visited>20000||depth>12||value==null)return
      if(typeof value==='string'&&value.length<256000&&(value.startsWith('[')||value.startsWith('{'))){try{walk(JSON.parse(value),label,depth+1)}catch{};return}
      if(typeof value!=='object')return
      const name=typeof value.display_name==='string'?value.display_name:typeof value.displayName==='string'?value.displayName:typeof value.name==='string'?value.name:label
      if(value.is_available===false||value.isAvailable===false||value.available===false)return
      if(Array.isArray(value)&&value[0]===1&&typeof value[4]==='string'&&/^[a-f0-9]{16}$/.test(value[4])&&value.length>=16&&Number.isSafeInteger(value[11])&&Number.isSafeInteger(value[14])&&Number.isSafeInteger(value[15])){
        const known=models.find(model=>model.header&&JSON.parse(model.header)[4]===value[4])
        const header=value.slice();header[16]=clientId
        const actual={id:known?.id??'gemini-web-'+value[4],name:name?.slice(0,120)||known?.name||'Gemini 网页模型 '+value[4],capabilities,header:JSON.stringify(header),modelCode:value[14],thinkingCode:value[15]}
        if(known)Object.assign(known,actual);else models.push(actual)
        return
      }
      for(const child of Object.values(value).slice(0,256))walk(child,name,depth+1)
    }
    walk(JSON.parse(bootstrap[1]!))
  }catch{/* Unknown bootstrap fields do not invalidate the verified default route. */}
  return {token,build:field('cfb2h'),session:field('FdrFJe'),models}
}
/** Model hashes occur in fallback/experiment lists too. Only the account status
 * RPC and its current selector policy describe the website's actual choices.
 * Field positions and level codes are verified against Google's response. */
export function geminiWebCatalog(raw:string,clientId:string):GeminiWebModel[]{
  if(raw.length>2*1024*1024)throw Error('AGENT_GEMINI_WEB_RESPONSE_LIMIT')
  let body:any
  for(const line of raw.split('\n')){
    if(!line.trimStart().startsWith('['))continue
    let frames:any;try{frames=JSON.parse(line)}catch{continue}
    if(!Array.isArray(frames))continue
    for(const frame of frames)if(frame?.[0]==='wrb.fr'&&frame[1]==='otAQ7b'&&typeof frame[2]==='string'){
      try{body=JSON.parse(frame[2])}catch{}
    }
  }
  if(!Array.isArray(body))throw Error('AGENT_GEMINI_WEB_CATALOG_INVALID')
  if(body[14]!=null&&body[14]!==1000)throw new GeminiWebAccountError(body[14])
  if(!Array.isArray(body[15])||body[15].length>64)throw Error('AGENT_GEMINI_WEB_CATALOG_INVALID')
  const rows=body[15].filter((row:any)=>Array.isArray(row)&&typeof row[0]==='string'&&/^[a-f0-9]{16}$/.test(row[0])&&Number.isSafeInteger(row[17]))
  const tier=Array.isArray(body[16])?body[16]:[],features=Array.isArray(body[17])?body[17]:[]
  const capacity=features.includes(115)?4:tier.includes(16)||features.includes(106)?3:tier.includes(8)||features.includes(19)?2:1
  const policy=body[24],selectors=typeof policy?.[0]==='string'&&Array.isArray(policy[1])?policy[1]:undefined
  if(selectors&&selectors.length>64)throw Error('AGENT_GEMINI_WEB_CATALOG_INVALID')
  const models:GeminiWebModel[]=[{id:GEMINI_WEB_DEFAULT,name:'Gemini 网页默认模型',capabilities:{imageInput:true,reasoningLevels:[]}}]
  const label=(value:unknown)=>typeof value==='string'&&value.trim().length<=120?value.trim():''
  const add=(row:any,descriptor?:any[],controls?:any[],locked=false)=>{
    const code=descriptor?.[1]??row[17],name=label(descriptor?.[5])||label(row[12])||label(row[2])||label(row[1])
    if(!Number.isSafeInteger(code)||code<1||code>10000||!name)return
    const slug=name.toLowerCase().replace(/^gemini\s*/,'').replace(/[^a-z0-9.]+/g,'-').replace(/^-|-$/g,'')
    const id=slug?'gemini-'+slug:'gemini-web-'+row[0]
    const thinkingCodes:GeminiWebModel['thinkingCodes']={}
    if(Array.isArray(controls))for(const control of controls.slice(0,16)){
      if(!Array.isArray(control)||control[3]===true)continue
      const level=({1:'low',4:'medium',2:'high'} as const)[control[0] as 1|4|2]
      if(level)thinkingCodes[level]=control[0]
    }
    const thinkingCode=thinkingCodes.low??Object.values(thinkingCodes)[0]??1
    const header=JSON.stringify([1,null,null,null,row[0],null,null,1,[4,5,6,8],null,null,capacity,null,null,code,thinkingCode,clientId])
    const aliases=KNOWN.filter(known=>known[3]===code).map(known=>known[0]).filter(old=>old!==id)
    if(!models.some(model=>model.id===id))models.push({id,name:'Gemini '+name,header,modelCode:code,thinkingCode,thinkingCodes,
      ...(aliases.length?{aliases}:{}),...(locked?{unavailable:true}:{}),
      capabilities:{imageInput:true,reasoningLevels:(['low','medium','high'] as const).filter(level=>thinkingCodes[level]!==undefined)}})
  }
  if(selectors){
    for(const selector of selectors){const descriptor=selector?.[0];if(!Array.isArray(descriptor))continue
      const row=rows.find((row:any)=>row[17]===descriptor[1]);if(row)add(row,descriptor,selector[1],descriptor[2]===true)
    }
    // The legacy table also lists upgrades (for example Carbon) which are not
    // selectable in this account's policy. Keep their lock visible.
    for(const row of rows)if(!selectors.some((s:any)=>label(s?.[0]?.[5])===label(row[12])))add(row,undefined,undefined,true)
  }else for(const row of rows)add(row)
  if(models.length===1)throw Error('AGENT_GEMINI_WEB_CATALOG_INVALID')
  return models
}
export function selectGeminiWebThinking(model:GeminiWebModel,level:unknown):GeminiWebModel{
  const effort=typeof level==='string'?level.toLowerCase():''
  if(!effort||effort==='none'||!model.thinkingCodes||!Object.keys(model.thinkingCodes).length)return model
  const thinkingCode=model.thinkingCodes[effort as AgentReasoningEffort]
  if(thinkingCode===undefined)throw Error('AGENT_GEMINI_WEB_THINKING_UNSUPPORTED')
  const header=model.header?JSON.parse(model.header):undefined
  if(header)header[15]=thinkingCode
  return{...model,thinkingCode,...(header?{header:JSON.stringify(header)}:{})}
}
/** Reconcile only a successful authenticated catalog; failed reads never clear
 * saved choices. Renames follow a verified route alias, not a guessed name. */
export function reconcileGeminiWebModels(models:readonly string[],model:string,offered:readonly AgentModelOption[]){
  const canonical=(id:string)=>offered.find(row=>!row.unavailable&&(row.id===id||row.aliases?.includes(id)))?.id
  const next=[...new Set(models.map(canonical).filter((id):id is string=>!!id))]
  return{models:next,model:canonical(model)??next[0]??''}
}
export function geminiWebRequest(prompt:string,model:GeminiWebModel,id:string,files:Array<{id:string;name:string;mimeType:string}>=[]):string {
  const request:unknown[]=Array(81).fill(null)
  request[0]=[prompt,0,null,files.length?files.map(file=>[[file.id,1,null,file.mimeType],file.name]):null,null,null,0]
  request[1]=['en'];request[2]=['','','',null,null,null,null,null,null,'']
  request[6]=[1];request[7]=1;request[10]=1;request[11]=0;request[17]=[[0]];request[18]=0;request[27]=1;request[30]=[4];request[41]=[1]
  request[53]=0;request[59]=id;request[61]=[];request[68]=1;request[79]=model.modelCode??null;request[80]=model.thinkingCode??null
  return JSON.stringify([null,JSON.stringify(request)])
}
const nested=(v:any,path:number[])=>path.reduce((row,index)=>Array.isArray(row)?row[index]:undefined,v)
export interface GeminiWebSnapshot { text:string; thoughts:string; complete:boolean; errorCode?:number }
/** Google uses an anti-XSSI prefix, byte lengths, and JSON frame arrays. JSON
 * scanning avoids treating a UTF-16 string length as the wire's UTF-8 byte length. */
export class GeminiWebFrames {
  private pending='';private text='';private thoughts='';private completion?:1|2
  private cursor=0;private depth=0;private quoted=false;private escape=false
  private firstFrameStart?:number
  private firstFrameEnd=0
  private firstFrameEmitted=false
  push(chunk:string):GeminiWebSnapshot[] {
    this.pending+=chunk;if(this.pending.length>8*1024*1024)throw Error('AGENT_GEMINI_WEB_RESPONSE_LIMIT')
    const out:GeminiWebSnapshot[]=[]
    for(;;){
      if(!this.cursor){
        const start=this.pending.indexOf('[');if(start<0){if(this.pending.length>4096)throw Error('AGENT_GEMINI_WEB_PROTOCOL_CHANGED');break}
        this.pending=this.pending.slice(start)
      }
      let end=-1
      for(;this.cursor<this.pending.length;this.cursor++){
        const c=this.pending[this.cursor]
        if(this.depth===1&&this.firstFrameStart===undefined&&c!==' '&&c!=='\r'&&c!=='\n'&&c!=='\t'){
          this.firstFrameStart=c==='['?this.cursor:-1
        }
        if(this.quoted){if(this.escape)this.escape=false;else if(c==='\\')this.escape=true;else if(c==='"')this.quoted=false}
        else if(c==='"')this.quoted=true
        else if(c==='['||c==='{')this.depth++
        else if(c===']'||c==='}'){
          if(--this.depth===0){end=this.cursor+1;break}
          if(c===']'&&this.depth===1&&(this.firstFrameStart??-1)>0&&!this.firstFrameEnd)this.firstFrameEnd=this.cursor+1
        }
      }
      if(end<0){
        // An envelope can group data with later control frames. A complete
        // candidate can be displayed while the outer envelope is still open.
        if(this.firstFrameEnd&&!this.firstFrameEmitted){
          this.firstFrameEmitted=true
          this.accept(this.parse(this.pending.slice(this.firstFrameStart!,this.firstFrameEnd)),out)
        }
        break
      }
      const frames=this.parse(this.pending.slice(0,end)) as unknown[]
      this.pending=this.pending.slice(end);this.cursor=0
      for(let i=this.firstFrameEmitted?1:0;i<frames.length;i++)this.accept(frames[i],out)
      this.firstFrameEmitted=false;this.firstFrameStart=undefined;this.firstFrameEnd=0
    }
    return out
  }
  private parse(raw:string):unknown{
    try{return JSON.parse(raw)}catch{throw Error('AGENT_GEMINI_WEB_PROTOCOL_CHANGED')}
  }
  private accept(frame:unknown,out:GeminiWebSnapshot[]):void{
    if(!Array.isArray(frame))return
    const code=nested(frame,[5,2,0,1,0]);if(typeof code==='number'&&code>0){out.push({text:this.text,thoughts:this.thoughts,complete:false,errorCode:code});return}
    if(typeof frame[2]!=='string')return
    let body:any;try{body=JSON.parse(frame[2])}catch{return}
    // An HTTP 200 candidate with the explicit failure bit is not output.
    if(body?.[31]===true||body?.[31]===1)throw Error('AGENT_GEMINI_WEB_RESPONSE_REJECTED')
    const candidate=nested(body,[4,0]);if(!Array.isArray(candidate))return
    const raw=nested(candidate,[1,0]);const text=typeof raw==='string'&&/^http:\/\/googleusercontent\.com\/card_content\//.test(raw)?nested(candidate,[22,0]):raw
    const thoughts=nested(candidate,[37,0,0])
    if(typeof text==='string')this.text=text
    if(typeof thoughts==='string')this.thoughts=thoughts
    // Only status 2 completes a candidate upstream marked as unfinished.
    const status=nested(candidate,[8,0])
    if(status===1||status===2)this.completion=status
    out.push({text:this.text,thoughts:this.thoughts,complete:this.completion===2})
  }
  finish(){if(this.cursor||this.completion===1||this.pending.trim()&&!/^\d*$/.test(this.pending.trim()))throw Error('AGENT_GEMINI_WEB_STREAM_INTERRUPTED');if(!this.text&&!this.thoughts)throw Error('AGENT_GEMINI_WEB_EMPTY_RESPONSE')}
}
