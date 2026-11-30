import { createHash, randomUUID } from 'node:crypto'
import type { AgentChatAttachment } from '../shared/agent-chat.ts'

type Store = { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
type Upload = { name: string; mediaType: string; bytes: Uint8Array }
type Entry = { scope: string; thread: string; request: string; files: Array<AgentChatAttachment & { hash: string; chunks: number }> }
const CHUNK = 2 * 1024 * 1024
const MAX_FILE = 20 * 1024 * 1024
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const fail = (): never => { throw Error('AGENT_CHAT_ATTACHMENT_UNAVAILABLE') }
const project = ({id,name,mediaType,sizeBytes}:AgentChatAttachment):AgentChatAttachment => ({id,name,mediaType,sizeBytes})
const key = (id:string,n:number) => `agent-upload.${id.replaceAll('-','')}.${n}`
/** The existing Main encrypted state protects each bounded chunk. No original path is stored or accepted. */
export class AgentAttachmentStore {
  private entries: Entry[] = []
  private loading?: Promise<void>
  private operation: Promise<unknown> = Promise.resolve()
  private readonly transient = new Map<string,Uint8Array>()
  private readonly index: Store
  private readonly blob: (name:string)=>Store
  constructor(index:Store,blob:(name:string)=>Store) {this.index=index;this.blob=blob}
  private load(): Promise<void> {
    if (!this.loading) {
      const reading = this.loadIndex()
      this.loading = reading
      void reading.catch(() => { if (this.loading === reading) this.loading = undefined })
    }
    return this.loading
  }
  private async loadIndex() {
    const raw=await this.index.load() as {version?:unknown;entries?:Entry[]}|null
    if(raw?.version===1 && Array.isArray(raw.entries)) {
      if(raw.entries.length>2048 || !raw.entries.every(e=>typeof e.scope==='string'&&typeof e.thread==='string'&&typeof e.request==='string'&&Array.isArray(e.files)&&e.files.length<=4&&e.files.every(f=>/^[a-f0-9-]{36}$/.test(f.id)&&typeof f.name==='string'&&f.name.length<=255&&typeof f.mediaType==='string'&&f.sizeBytes>0&&f.sizeBytes<=MAX_FILE&&Number.isInteger(f.chunks)&&f.chunks>=1&&f.chunks<=10&&/^[a-f0-9]{64}$/.test(f.hash))))fail()
      this.entries=raw.entries
    }
  }
  private serial<T>(fn:()=>Promise<T>):Promise<T> {const p=this.operation.catch(()=>undefined).then(async()=>{await this.load();return fn()});this.operation=p;return p}
  put(scope:string,thread:string,request:string,uploads:Upload[],persistent:boolean):Promise<AgentChatAttachment[]> {
    return this.serial(async()=>{
      const known=this.entries.find(e=>e.scope===scope&&e.thread===thread&&e.request===request)
      if(known)return known.files.map(project)
      if(!uploads.length)return []
      if(this.entries.length>=2048 || uploads.length>4)throw Error('AGENT_CHAT_ATTACHMENT_CAPACITY')
      if(!persistent && [...this.transient.values()].reduce((n,b)=>n+b.length,0)+uploads.reduce((n,u)=>n+u.bytes.length,0)>256*1024*1024)throw Error('AGENT_CHAT_ATTACHMENT_CAPACITY')
      const files:Entry['files']=[]
      try {
        for(const u of uploads) {
          if(!u.bytes.length || u.bytes.length>MAX_FILE || !u.name || u.name.length>255 || /[\x00-\x1f/\\]/.test(u.name))fail()
          const id=randomUUID(),chunks=Math.ceil(u.bytes.length/CHUNK)
          files.push({id,name:u.name,mediaType:u.mediaType,sizeBytes:u.bytes.length,hash:hash(u.bytes),chunks})
          if(persistent)for(let n=0;n<chunks;n++)await this.blob(key(id,n)).save({data:Buffer.from(u.bytes.subarray(n*CHUNK,(n+1)*CHUNK)).toString('base64')})
          else this.transient.set(id,Uint8Array.from(u.bytes))
        }
        const next=[...this.entries,{scope,thread,request,files}]
        if(persistent)await this.index.save({version:1,entries:next.filter(e=>!this.transient.has(e.files[0]?.id))})
        this.entries=next
        return files.map(project)
      } catch(error) {
        for(const f of files){this.transient.delete(f.id);if(persistent)for(let n=0;n<f.chunks;n++)await this.blob(key(f.id,n)).save(null).catch(()=>undefined)}
        throw error
      }
    })
  }
  async list(scope:string,thread:string,request:string):Promise<AgentChatAttachment[]> {
    await this.operation.catch(()=>undefined);await this.load()
    return this.entries.find(e=>e.scope===scope&&e.thread===thread&&e.request===request)?.files.map(project)??[]
  }
  async read(scope:string|string[],id:string):Promise<{meta:AgentChatAttachment;bytes:Uint8Array}> {
    await this.operation.catch(()=>undefined);await this.load()
    const scopes=new Set(Array.isArray(scope)?scope:[scope])
    const matches=this.entries.filter(e=>scopes.has(e.scope)).flatMap(e=>e.files).filter(f=>f.id===id)
    if(matches.length!==1)return fail()
    const f=matches[0]
    if(!f)return fail()
    let bytes=this.transient.get(id)
    if(!bytes){const parts:Buffer[]=[];for(let n=0;n<f.chunks;n++){
      const raw=await this.blob(key(id,n)).load() as {data?:unknown}|null
      if(typeof raw?.data!=='string'||raw.data.length>Math.ceil(CHUNK/3)*4)return fail()
      parts.push(Buffer.from(raw.data,'base64'))
    }bytes=Buffer.concat(parts)}
    if(bytes.length!==f.sizeBytes||hash(bytes)!==f.hash)return fail()
    return {meta:project(f),bytes:Uint8Array.from(bytes)}
  }
  remove(scope:string,thread:string,request?:string):Promise<void> {
    return this.serial(async()=>{
      const removed=this.entries.filter(e=>e.scope===scope&&e.thread===thread&&(!request||e.request===request))
      const next=this.entries.filter(e=>!removed.includes(e))
      await this.index.save({version:1,entries:next.filter(e=>!this.transient.has(e.files[0]?.id))})
      this.entries=next
      for(const e of removed)for(const f of e.files){const transient=this.transient.delete(f.id);if(!transient)for(let n=0;n<f.chunks;n++)await this.blob(key(f.id,n)).save(null)}
    })
  }
}
