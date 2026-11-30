/** AI Studio web transport, independently authenticated from Antigravity and Gemini API keys.
 * Protocol mapping adapted from Mag1cFall/AIStudio2API at cd3d4ab3c2f9788918d0d8891c4a13c9cf1f7129 (MIT).
 * See resources/licenses/AIStudio2API.txt. Never store page responses or credentials in diagnostics.
 */
import type { AgentModelOption } from './agent-settings.ts'
import type { AgentReasoningEffort } from './agent-chat.ts'
import { aiStudioGenerationFailure } from './agent-aistudio-errors.ts'

export const AISTUDIO_KIND = 'google-aistudio' as const
export const AISTUDIO_ORIGIN = 'https://aistudio.google.com'
export const AISTUDIO_SCOPE = 'alpha.aistudio.web.v1'
export const AISTUDIO_RPC = 'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/'
export function aiStudioTierHeader(tier: number | undefined): string | undefined {
  if (tier === undefined) return undefined
  if (![0, 1, 2, 3].includes(tier)) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
  // Free omits this header; TIER0 identifies Google AI Plus, not free usage.
  return [undefined, 'TIER1', 'TIER2', 'TIER0'][tier]
}
export interface AiStudioRuntimeCredential { schema: 'alpha.aistudio.runtime.v1'; endpoint: string; token: string; providerId: string; authorizationId: string }
export interface AiStudioModel extends AgentModelOption { wire: { output: number; temperature?: number; topP?: number; topK?: number; thinkingBudget: boolean; thinkingDefault?: number; thinkingBudgetDefault?: number; continuedOutput?:boolean; tier?: number } }
export const studioObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const array = (v: unknown): any[] => { if (!Array.isArray(v)) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID'); return v }
const fields = (length: number) => Array<unknown>(length).fill(null)
const levelNames: Record<number, AgentReasoningEffort> = { 1: 'low', 2: 'medium', 3: 'high', 4: 'minimal', 5: 'xhigh' }
const levelCodes: Record<string, number> = { MINIMAL: 4, LOW: 1, MEDIUM: 2, HIGH: 3, XHIGH: 6 }

export function parseAiStudioRuntimeCredential(value: string): AiStudioRuntimeCredential {
  try {
    const v = JSON.parse(value), url = new URL(v.endpoint)
    if (Object.keys(v).sort().join() !== 'authorizationId,endpoint,providerId,schema,token' || v.schema !== 'alpha.aistudio.runtime.v1'
      || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/studio' || url.username || url.password || url.search || url.hash
      || !/^[a-f0-9]{64}$/.test(v.token) || ![v.providerId, v.authorizationId].every(s => typeof s === 'string' && /^[0-9a-f-]{36}$/.test(s))) throw Error()
    return v
  } catch { throw Error('AGENT_AISTUDIO_CREDENTIAL_INVALID') }
}

/** JSPB permits sparse array slots. Normalize holes without changing quoted strings. */
export function parseStudioJson(text: string): any {
  let result = '', quoted = false, escaped = false, previous = ''
  for (const c of text) {
    if (!quoted && ((c === ',' && (previous === '[' || previous === ',')) || (c === ']' && previous === ','))) result += 'null'
    result += c
    if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false }
    else if (c === '"') quoted = true
    if (!/\s/.test(c)) previous = c
  }
  try { return JSON.parse(result) } catch { throw Error('AGENT_AISTUDIO_RESPONSE_INVALID') }
}

/** Use the signed-in page's catalog and benefit tier, never a fabricated Gemini 4 allow-list. */
export function aiStudioModels(value: unknown, tier: number | undefined): AiStudioModel[] {
  const rows = array(array(value)[0]), result: AiStudioModel[] = []
  for (const row of rows.slice(0, 5000)) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue
    const id = row[0].replace(/^models\//, ''), codes = Array.isArray(row[64]) ? row[64] : [], modes = Array.isArray(row[82]) ? row[82] : []
    // WeFlow-Lite's agent uses text chat and local function execution; other website generators stay outside this adapter.
    if (!/^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(id) || !codes.includes(1) || row[78] != null
      || modes.length && !modes.some((m: unknown) => m === 3 && (tier === 1 || tier === 2) || m === 4 && tier === 2)) continue
    if (![row[5], row[6]].every(v => Number.isSafeInteger(v) && v >= 256 && v <= 10_000_000)) continue
    const thinking = codes.includes(52), budget = codes.includes(35), rawLevels = Array.isArray(row[71]?.[6]) ? row[71][6] : []
    const reasoningLevels = thinking ? ['minimal', 'low', 'medium', 'high', 'xhigh'].filter(l => rawLevels.some((code: number) => levelNames[code] === l)) as AgentReasoningEffort[] : []
    result.push({ id, ...(typeof row[3] === 'string' ? { name: row[3].slice(0, 200) } : {}),
      capabilities: { contextWindow: row[5], maxOutputTokens: row[6], imageInput: true, reasoningLevels },
      wire: { output: row[6], ...(typeof row[8] === 'number' ? { temperature: row[8] } : {}), ...(typeof row[9] === 'number' ? { topP: row[9] } : {}),
        ...(typeof row[10] === 'number' ? { topK: row[10] } : {}), thinkingBudget: budget, thinkingDefault: row[71]?.[5], thinkingBudgetDefault: row[71]?.[0], continuedOutput:codes.includes(91), tier } })
  }
  return result
}

/** Execute an already selected, bounded request when optional page catalogs fail.
 * This is never model discovery or an entitlement claim: Google authorizes the
 * actual native request. No account tier or additional thinking levels are invented.
 */
export function aiStudioSelectedModel(id: string, request: Record<string, any>): AiStudioModel {
  const g = request.generationConfig ?? {}, output = g.maxOutputTokens
  if (!/^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(id) || !Number.isSafeInteger(output) || output < 256 || output > 10_000_000) throw Error('AGENT_AISTUDIO_MODEL_UNAVAILABLE')
  const requested = typeof g.thinkingConfig?.thinkingLevel === 'string' ? g.thinkingConfig.thinkingLevel.toUpperCase() : undefined
  if (requested && !Object.hasOwn(levelCodes, requested)) throw Error('AGENT_AISTUDIO_REASONING_UNSUPPORTED')
  return { id, capabilities: { maxOutputTokens: output, reasoningLevels: requested ? [requested.toLowerCase() as AgentReasoningEffort] : [] },
    wire: { output, thinkingBudget: typeof g.thinkingConfig?.thinkingBudget === 'number', continuedOutput: /^gemini-4(?:[-.]|$)/.test(id) } }
}

function wireValue(value: any, depth = 0): unknown[] {
  if (depth > 40) throw Error('AGENT_AISTUDIO_SCHEMA_UNSUPPORTED')
  if (value === null) return [0]
  if (typeof value === 'number' && Number.isFinite(value)) return [null, value]
  if (typeof value === 'string') return [null, null, value]
  if (typeof value === 'boolean') return [null, null, null, value]
  if (Array.isArray(value)) return [null, null, null, null, null, [value.map(v => wireValue(v, depth + 1))]]
  if (studioObject(value)) return [null, null, null, null, wireStruct(value, depth + 1)]
  throw Error('AGENT_AISTUDIO_SCHEMA_UNSUPPORTED')
}
function wireStruct(value: any, depth = 0): unknown[] {
  if (!studioObject(value)) throw Error('AGENT_AISTUDIO_SCHEMA_UNSUPPORTED')
  return Object.keys(value).length ? [Object.keys(value).sort().map(key => [key, wireValue(value[key], depth + 1)])] : []
}
function readValue(v: any, depth = 0): any {
  if (depth > 40 || !Array.isArray(v)) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
  const index = v.findIndex(item => item !== null)
  if (v.slice(0, 6).filter(item => item !== null).length !== 1) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
  if (index === 0 && v[0] === 0) return null
  if (index === 1 && typeof v[1] === 'number' && Number.isFinite(v[1])) return v[1]
  if (index === 2 && typeof v[2] === 'string') return v[2]
  if (index === 3 && [true, false, 0, 1].includes(v[3])) return Boolean(v[3])
  if (index === 4) return readStruct(v[4], depth + 1)
  if (index === 5) return array(v[5]?.[0] ?? []).map(item => readValue(item, depth + 1))
  throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
}
function readStruct(v: any, depth = 0): Record<string, any> { return Object.fromEntries(array(v?.[0] ?? []).map(pair => [String(pair[0]), readValue(pair[1], depth + 1)])) }

const schemaFields: Record<string, number> = { type: 0, format: 1, description: 2, nullable: 3, enum: 4, items: 5, properties: 6, required: 7,
  minProperties: 8, maxProperties: 9, minimum: 10, maximum: 11, minLength: 12, maxLength: 13, pattern: 14, oneOf: 16, anyOf: 17, allOf: 18,
  not: 19, maxItems: 20, minItems: 21, propertyOrdering: 22 }
function studioSchema(value: any, root: any = value, refs: string[] = [], depth = 0, inherited: Record<string, any> = {}): unknown[] {
  if (!studioObject(value) || depth > 40) throw Error('AGENT_AISTUDIO_SCHEMA_UNSUPPORTED')
  if (value.$ref) {
    if (typeof value.$ref !== 'string' || !value.$ref.startsWith('#/') || refs.includes(value.$ref)) throw Error('AGENT_AISTUDIO_SCHEMA_UNSUPPORTED')
    let target = root
    for (const key of value.$ref.slice(2).split('/')) target = studioObject(target) && Object.hasOwn(target, key.replace(/~1/g, '/').replace(/~0/g, '~')) ? target[key.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined
    return studioSchema(target, root, [...refs, value.$ref], depth + 1, inherited)
  }
  // JSON Schema permits branches which inherit their object shape. Google's
  // protobuf Schema requires an explicit type and locally declared required
  // properties on every branch. This is only the transport carrier: the full
  // original contract stays in the declaration and WeFlow-Lite validates tool args.
  const properties = { ...(value.properties ?? {}) }
  for (const name of value.required ?? []) if (!Object.hasOwn(properties, name)) properties[name] = inherited[name] ?? root.properties?.[name] ?? { type: 'string' }
  const union = ['anyOf', 'oneOf', 'allOf'].flatMap(key => Array.isArray(value[key]) ? value[key] : [])
  const inferred = value.properties || value.required ? 'object' : value.items ? 'array'
    : union.find(branch => studioObject(branch) && (branch.type || branch.properties || branch.items))
  const inferredType = typeof inferred === 'string' ? inferred : inferred?.type ?? (inferred?.properties ? 'object' : inferred?.items ? 'array' : 'string')
  value = { ...value, type: value.type ?? inferredType, ...(Object.keys(properties).length ? { properties } : {}),
    ...(typeof value.const === 'string' ? { enum: [value.const] } : {}) }
  const result: unknown[] = []
  for (const [key, field] of Object.entries(schemaFields)) if (value[key] !== undefined) {
    let item = value[key]
    if (key === 'type') {
      if (Array.isArray(item)) { if (item.includes('null')) result[3] = true; item = item.filter(v => v !== 'null')[0] }
      item = ['TYPE_UNSPECIFIED', 'STRING', 'NUMBER', 'INTEGER', 'BOOLEAN', 'ARRAY', 'OBJECT'].indexOf(String(item).toUpperCase())
      if (item < 0) throw Error('AGENT_AISTUDIO_SCHEMA_UNSUPPORTED')
    } else if (key === 'properties') item = Object.keys(item).sort().map(name => [name, studioSchema(item[name], root, refs, depth + 1)])
    else if (key === 'items' || key === 'not') item = studioSchema(item, root, refs, depth + 1)
    else if (['oneOf', 'anyOf', 'allOf'].includes(key)) item = array(item).map(v => studioSchema(v, root, refs, depth + 1, { ...inherited, ...properties }))
    result[field] = item
  }
  return result
}

function studioPart(part: any): unknown[] {
  if (!studioObject(part)) throw Error('AGENT_AISTUDIO_REQUEST_INVALID')
  const result: unknown[] = []
  if (typeof part.text === 'string') { result[1] = part.text; if (part.thought) result[12] = 1 }
  else if (studioObject(part.inlineData)) result[2] = [part.inlineData.mimeType, part.inlineData.data]
  else if (studioObject(part.fileData)) result[6] = [part.fileData.mimeType, part.fileData.fileUri]
  else if (studioObject(part.functionCall)) result[10] = [part.functionCall.name, wireStruct(part.functionCall.args ?? {}), part.functionCall.id ?? null]
  else if (studioObject(part.functionResponse)) result[11] = [part.functionResponse.name, wireStruct(part.functionResponse.response ?? {}), part.functionResponse.id ?? null]
  else if (!part.thoughtSignature) throw Error('AGENT_AISTUDIO_REQUEST_UNSUPPORTED')
  if (typeof part.thoughtSignature === 'string') result[14] = part.thoughtSignature
  return result
}

/** Google's proof binding is the space-joined contents payload, excluding the system instruction. */
export function aiStudioBinding(request: Record<string, any>): string {
  return array(request.contents).flatMap(c => array(c.parts).map(part => typeof part.text === 'string' ? part.text : part.inlineData?.data ?? '')).join(' ')
}

/** The frozen Gemini envelope is translated only at the credential owner; no context or tools are replaced. */
export function encodeAiStudioRequest(model: AiStudioModel, request: Record<string, any>): unknown[] {
  const contents = array(request.contents).map(c => [array(c.parts).map(studioPart), c.role === 'model' ? 'model' : 'user'])
  const g = request.generationConfig ?? {}, config = fields(14)
  config[1] = g.stopSequences ?? null; config[3] = Math.min(g.maxOutputTokens ?? model.wire.output, model.wire.output,model.wire.continuedOutput?32768:Infinity)
  config[4] = g.temperature ?? model.wire.temperature ?? null; config[5] = g.topP ?? model.wire.topP ?? null; config[6] = g.topK ?? model.wire.topK ?? null
  config[7] = g.responseMimeType ?? null
  if (g.responseJsonSchema ?? g.responseSchema) config[8] = studioSchema(g.responseJsonSchema ?? g.responseSchema)
  config[13] = 1
  if(model.wire.continuedOutput)config[45]=1
  const thinking = g.thinkingConfig ?? {}, levels = model.capabilities?.reasoningLevels ?? []
  if (g.thinkingConfig || levels.length || model.wire.thinkingBudget) {
    const factory = levelNames[model.wire.thinkingDefault ?? 2]
    const defaultLevel = factory && levels.includes(factory) ? factory : levels[0]
    const level = thinking.thinkingLevel ? levelCodes[String(thinking.thinkingLevel).toUpperCase()] : defaultLevel ? levelCodes[defaultLevel.toUpperCase()] : undefined
    if (thinking.thinkingLevel && (!level || !model.capabilities?.reasoningLevels?.some(v => levelCodes[v.toUpperCase()] === level))) throw Error('AGENT_AISTUDIO_REASONING_UNSUPPORTED')
    config[16] = [thinking.includeThoughts === false ? 0 : 1, model.wire.thinkingBudget ? thinking.thinkingBudget ?? model.wire.thinkingBudgetDefault ?? null : null, null, level ?? null]
  }
  const wire = fields(11); wire[0] = 'models/' + model.id; wire[1] = contents; wire[3] = config; wire[10] = model.wire.continuedOutput?null:1
  if (request.systemInstruction) wire[5] = [array(request.systemInstruction.parts).map(studioPart), 'user']
  if (request.tools?.length) wire[6] = array(request.tools).map(tool => {
    if (!Array.isArray(tool.functionDeclarations)) throw Error('AGENT_AISTUDIO_REQUEST_UNSUPPORTED')
    return [null, tool.functionDeclarations.map((f: any) => {
      const schema = f.parametersJsonSchema ?? f.parameters ?? { type: 'object', properties: {} }
      return [f.name, (f.description ?? '') + '\nArguments must follow this JSON Schema: ' + JSON.stringify(schema), studioSchema(schema)]
    })]
  })
  return wire
}

/** Convert one repeated GenerateContent frame to the Gemini event shape consumed by WeFlow-Lite's existing tool loop. */
export function decodeAiStudioFrame(value: unknown): Record<string, any> | null {
  const frame = array(value)
  if (frame[0] == null) { if (frame[1] != null) throw Error('AGENT_AISTUDIO_INPUT_BLOCKED'); return null }
  const candidate = array(frame[0])[0]
  if (!Array.isArray(candidate)) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
  const content = candidate[0], parts = content ? array(content[0]).map(p => {
    const result: Record<string, any> = {}
    if (typeof p[1] === 'string') result.text = p[1]
    if (p[2]) result.inlineData = { mimeType: p[2][0], data: p[2][1] }
    if (p[10]) result.functionCall = { name: p[10][0], args: readStruct(p[10][1]), ...(p[10][2] ? { id: p[10][2] } : {}) }
    if (p[12]) result.thought = true
    if (typeof p[14] === 'string') result.thoughtSignature = p[14]
    return result
  }) : []
  const finish = candidate[1], usage = frame[2]
  if (finish != null && finish !== 1 && finish !== 2) throw Error(finish === 18 ? 'AGENT_AISTUDIO_SIGNATURE_REQUIRED' : finish === 3 ? 'AGENT_AISTUDIO_INPUT_BLOCKED' : 'AGENT_AISTUDIO_FINISH_REJECTED')
  return { candidates: [{ index: 0, content: { role: 'model', parts }, ...(finish != null ? { finishReason: ({ 1: 'STOP', 2: 'MAX_TOKENS', 3: 'SAFETY' } as Record<number, string>)[finish] ?? 'OTHER' } : {}) }],
    ...(usage ? { usageMetadata: { promptTokenCount: usage[0] ?? 0, candidatesTokenCount: usage[1] ?? 0, totalTokenCount: usage[2] ?? 0,
      cachedContentTokenCount: usage[3] ?? 0, thoughtsTokenCount: usage[9] ?? 0 } } : {}) }
}

/** Bounded incremental framing for the outer [repeated_frames, status] JSPB envelope. */
export class AiStudioFrameStream {
  private frame = ''; private trailer = ''; private depth = 0; private quoted = false; private escaped = false; private inFrame = false; private repeatedStarted = false; private repeatedEnded = false; private started = false
  push(chunk: string): unknown[] {
    const result: unknown[] = []
    for (const c of chunk) {
      if (this.repeatedEnded) this.trailer += c
      if (this.inFrame) this.frame += c
      if (this.frame.length > 8 * 1024 * 1024 || this.trailer.length > 64 * 1024) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
      if (this.quoted) { if (this.escaped) this.escaped = false; else if (c === '\\') this.escaped = true; else if (c === '"') this.quoted = false; continue }
      if (this.depth === 0 && !/\s/.test(c) && (this.started || c !== '[')) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
      if (c === '"') this.quoted = true
      else if (c === '[' || c === '{') {
        if (!this.started) this.started = true
        else if (this.depth === 1 && !this.repeatedStarted) { if (c !== '[') throw Error('AGENT_AISTUDIO_RESPONSE_INVALID'); this.repeatedStarted = true }
        else if (this.depth === 2 && !this.repeatedEnded) { if (c !== '[') throw Error('AGENT_AISTUDIO_RESPONSE_INVALID'); this.inFrame = true; this.frame = c }
        this.depth++
      }
      else if (c === ']' || c === '}') {
        this.depth--
        if (this.depth === 2 && this.inFrame) { result.push(parseStudioJson(this.frame)); this.inFrame = false; this.frame = '' }
        if (this.depth === 1 && this.repeatedStarted && !this.repeatedEnded) this.repeatedEnded = true
      }
      if (this.frame.length > 8 * 1024 * 1024 || this.trailer.length > 64 * 1024 || this.depth < 0) throw Error('AGENT_AISTUDIO_RESPONSE_INVALID')
    }
    return result
  }
  finish(): void {
    if (!this.repeatedEnded || this.depth !== 0 || this.quoted) throw Error('AGENT_AISTUDIO_STREAM_INTERRUPTED')
    // A nonzero trailing google.rpc.Status must not be mistaken for successful generation.
    const status = parseStudioJson('[null' + this.trailer)[1]
    if (status == null || Array.isArray(status) && (status[0] == null || status[0] === 0)) return
    if (Array.isArray(status) && typeof status[0] === 'number') throw aiStudioGenerationFailure(status[0], status, 'rpc')
    throw Error('AGENT_AISTUDIO_UPSTREAM_FAILED')
  }
}

/** One logical answer may span native 32768-token windows. Keep intermediate
 * finishes and opaque continuation tokens inside the credential owner. */
export class AiStudioContinuationStream {
  private stream=new AiStudioFrameStream()
  private started=false
  private separator=''
  private finishCode:number|undefined
  private token:string|undefined
  private usage:any[]|undefined
  private completeUsage=true
  private previous={visible:0,thoughts:0,tools:0}
  private window:number
  private readonly total:number
  constructor(total:number){
    if(!Number.isSafeInteger(total)||total<1||total>10_000_000)throw Error('AGENT_AISTUDIO_REQUEST_INVALID')
    this.total=total
    this.window=Math.min(total,32768)
  }
  private emit(frame:unknown):string[]{
    const raw=(this.started?'':'[[')+this.separator+JSON.stringify(frame)
    this.started=true;this.separator=','
    const chunks:string[]=[];for(let i=0;i<raw.length;i+=65536)chunks.push(raw.slice(i,i+65536))
    return chunks
  }
  push(text:string):string[]{
    const chunks:string[]=[]
    for(const frame of this.stream.push(text) as any[][]){
      const candidate=frame[0]?.[0]
      if(Array.isArray(candidate)){
        if(candidate[1]!=null){this.finishCode=candidate[1];candidate[1]=null}
        if(candidate[8]!=null){if(typeof candidate[8]!=='string'||candidate[8].length>1024*1024)throw Error('AGENT_AISTUDIO_RESPONSE_INVALID');this.token=candidate[8];candidate[8]=null}
      }
      if(frame[2]!=null){if(!Array.isArray(frame[2]))throw Error('AGENT_AISTUDIO_RESPONSE_INVALID');this.usage=frame[2];frame[2]=null}
      chunks.push(...this.emit(frame))
    }
    return chunks
  }
  end():{next?:{token:string;maxOutputTokens:number};chunks:string[]}{
    this.stream.finish()
    if(this.finishCode==null || this.finishCode===22&&!this.token)throw Error('AGENT_AISTUDIO_STREAM_INTERRUPTED')
    const count=(index:number)=>{const value=this.usage?.[index]??0;if(!Number.isSafeInteger(value)||value<0||value>1_000_000_000_000)throw Error('AGENT_AISTUDIO_RESPONSE_INVALID');return value}
    if((this.finishCode===22||this.finishCode===2&&this.token) && this.window<this.total){
      if(!this.usage)this.completeUsage=false
      this.previous.visible+=count(1);this.previous.thoughts+=count(9);this.previous.tools+=count(7)
      const token=this.token!;this.window=Math.min(this.total,this.window+32768)
      this.stream=new AiStudioFrameStream();this.finishCode=undefined;this.token=undefined;this.usage=undefined
      return{next:{token,maxOutputTokens:this.window},chunks:[]}
    }
    let usage:any[]|null=null
    if(this.usage && this.completeUsage){
      usage=[...this.usage];usage[1]=count(1)+this.previous.visible;usage[9]=count(9)+this.previous.thoughts;usage[7]=count(7)+this.previous.tools
      usage[2]=count(2)+this.previous.visible+this.previous.thoughts+this.previous.tools
    }
    const chunks=this.emit([[[[[],'model'],this.finishCode===22?2:this.finishCode]],null,usage])
    chunks.push('],[0]]');return{chunks}
  }
}
