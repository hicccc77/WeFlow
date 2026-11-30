/** The opt-in development driver uses the normal durable read-only backend.
 * Transport credentials stay in Main. This is not a provider or a data adapter. */
import {createHash} from 'node:crypto'
import type {AgentChatCatalog} from '../shared/agent-chat.ts'
import type {AgentChatBinding} from './agent-settings.ts'

type RecordValue=Record<string,unknown>
type Owned={contextId:string;account:string;tool:string;fingerprint:string;queryId?:string}
type Dependencies={
  bound(contextId:string):Promise<AgentChatBinding>
  catalog(contextId:string):Promise<AgentChatCatalog>
  request(path:string,options:{method?:string;body?:unknown;binding:AgentChatBinding}):Promise<{status:number;value:unknown}>
}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v)
const object=(v:unknown):v is RecordValue=>Boolean(v&&typeof v==='object'&&!Array.isArray(v))
function fail(code:string):never{throw Error('AGENT_DEVELOPMENT_READ_'+code)}
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v
const fingerprint=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex')
const states=new Set(['queued','running','paused','cancel_requested','canceled','completed','completed_with_errors','failed'])

export class AgentDevelopmentReads {
  private readonly requests=new Map<string,Owned>()
  private readonly queries=new Map<string,Owned>()
  constructor(private readonly deps:Dependencies){}
  async invoke(input:unknown):Promise<unknown>{
    if(!object(input)||typeof input.contextId!=='string'||input.operation!=='submit'&&input.operation!=='get')fail('INPUT_INVALID')
    const contextId=input.contextId,binding=await this.deps.bound(contextId)
    if(!binding.ready||binding.mode!=='agent'||!binding.selectedAccountId)fail('ACCOUNT_UNAVAILABLE')
    const account=binding.selectedAccountId
    if(input.operation==='get'){
      if(Object.keys(input).sort().join()!=='contextId,operation,queryId'||!uuid(input.queryId))fail('INPUT_INVALID')
      const owned=this.queries.get(input.queryId)
      if(!owned||owned.contextId!==contextId||owned.account!==account)fail('NOT_OWNED')
      const response=await this.deps.request(`/api/v1/tool-queries/${input.queryId}`,{binding})
      await this.sameBinding(binding)
      return this.receipt(response,owned,input.queryId)
    }
    if(Object.keys(input).sort().join()!=='arguments,contextId,idempotencyKey,operation,tool'||!uuid(input.idempotencyKey)
      ||typeof input.tool!=='string'||!object(input.arguments))fail('INPUT_INVALID')
    const args=structuredClone(input.arguments)
    if(args.account!==undefined&&args.account_id!==undefined)fail('ACCOUNT_MISMATCH')
    if((args.account??args.account_id??account)!==account)fail('ACCOUNT_MISMATCH')
    delete args.account_id;args.account=account
    const catalog=await this.deps.catalog(contextId),descriptor=catalog.tools.find(t=>t.name===input.tool)
    if(!descriptor||descriptor.sideEffect!=='none'||descriptor.approvalPolicy!=='never'||!descriptor.requiredScopes.includes('account.read'))fail('READ_ONLY_REQUIRED')
    await this.sameBinding(binding)
    const key=`${contextId}:${input.idempotencyKey}`,digest=fingerprint({tool:input.tool,arguments:args}),previous=this.requests.get(key)
    if(previous&&previous.fingerprint!==digest)fail('IDEMPOTENCY_CONFLICT')
    const owned:Owned=previous??{contextId,account,tool:input.tool,fingerprint:digest}
    // Keep the intent across uncertain transport. The backend's persisted key
    // recovers its original Run after controller restarts; no automatic retry.
    this.requests.set(key,owned)
    const response=await this.deps.request('/api/v1/tool-queries',{method:'POST',binding,body:{tool:input.tool,arguments:args,idempotency_key:`agent-development-read:${input.idempotencyKey}`}})
    await this.sameBinding(binding)
    const value=this.receipt(response,owned,owned.queryId)
    owned.queryId=String(value.run_id);this.queries.set(owned.queryId,owned)
    return value
  }
  private async sameBinding(before:AgentChatBinding):Promise<void>{
    const now=await this.deps.bound(before.contextId)
    if(!now.ready||now.mode!=='agent'||now.selectedAccountId!==before.selectedAccountId||now.runtimeRevision!==before.runtimeRevision)fail('CONTEXT_CHANGED')
  }
  private receipt(response:{status:number;value:unknown},owned:Owned,expected?:string):RecordValue{
    if(![200,202].includes(response.status))fail('HTTP_'+response.status)
    const value=response.value
    if(!object(value)||!uuid(value.run_id)||expected!==undefined&&value.run_id!==expected||value.tool!==owned.tool
      ||typeof value.state!=='string'||!states.has(value.state))fail('RECEIPT_INVALID')
    return value
  }
}
