import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {diagnosticActionId,runDiagnosticAction} from './diagnostic-action.ts'
import { AppLog, reportIpcFailures } from './app-log.ts'
async function fixture(run: (log: AppLog, root: string) => Promise<void>, maxBytes?: number) {
  const root = await mkdtemp(join(process.env.ALPHA_TEST_GENERATED_DIR ?? tmpdir(), 'functional-log-'))
  try { await run(new AppLog(join(root, 'logs'), join(root, 'settings/app-log-v1.json'), { banner: 'WeFlow-Lite 1.2.1 fixture', maxBytes }), root) }
  finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) }
}
const read = async (log: AppLog) => (await readFile(log.file, 'utf8')).trim().split('\n').map(line => JSON.parse(line))

test('disabled logging suppresses diagnostic entries while keeping file sanitization intact',async()=>fixture(async log=>{
  await log.load();await log.setEnabled(false)
  log.record({module:'desktop',operation:'request',outcome:'failed',code:'INTERNAL_ERROR',raw:'FICTIONAL_SECRET'})
  await log.flush()
  const entries=await read(log)
  assert.equal(entries.filter(entry=>entry.operation==='request').length,0)
  assert.doesNotMatch(JSON.stringify(entries),/FICTIONAL_SECRET/)
}))

test('a Native event flood yields to foreground callbacks and flush retains every event in order',async()=>fixture(async log=>{
  await log.load();await log.flush()
  const pipe=log.pipe('engine'),seen:number[]=[]
  log.setStateHooks({observe:event=>{if(event.module==='data'&&typeof event.sequence==='number')seen.push(event.sequence)},snapshot:()=>({})})
  const lines=Array.from({length:3000},(_,sequence)=>JSON.stringify({schema:'alpha.diagnostic.v1',module:'data',operation:'database_step',outcome:'completed',sequence})).join('\n')+'\n'
  pipe(Buffer.from(lines))
  await new Promise<void>(resolve=>setImmediate(resolve))
  assert.ok(seen.length<3000,'child diagnostics monopolized the foreground turn')
  await log.flush()
  assert.deepEqual(seen,Array.from({length:3000},(_,index)=>index))
  assert.equal((await read(log)).filter(event=>event.module==='data').length,3000)
  assert.equal(log.writeQuality.droppedEvents,0)
}))
test('a failure restores precise fast-operation breadcrumbs and native functional locations',async()=>fixture(async log=>{
  await log.load()
  log.record({module:'engine',operation:'getCdnMediaFetch',outcome:'completed',durationMs:2,requestId:51,queueMs:1,blockingOperation:'listConversations',blockingRequestId:40})
  log.record({module:'data',operation:'cdn_media_transfer',outcome:'completed',durationMs:1,requestId:21,parentId:51,step:'range_append'})
  log.record({module:'data',operation:'cdn_media_transfer',outcome:'failed',requestId:21,parentId:51,step:'content_length',code:'NATIVE_CDN_MEDIA_INTEGRITY_FAILED'})
  await log.flush();const entries=await read(log)
  assert.ok(entries.some(e=>e.requestId===51&&e.blockingRequestId===40))
  assert.ok(entries.some(e=>e.requestId===21&&e.parentId===51&&e.step==='range_append'))
  assert.ok(entries.some(e=>e.step==='content_length'&&e.outcome==='failed'))
}))
test('new settings record by default; an explicit off choice persists', async () => fixture(async (log, root) => {
  assert.equal(await log.load(), true)
  await log.flush()
  assert.equal((await read(log))[0].operation, 'lifecycle')
  await log.setEnabled(false)
  assert.equal(await new AppLog(log.directory, join(root, 'settings/app-log-v1.json')).load(), false)
  const before = (await readFile(log.file)).length
  log.record({ module: 'data', operation: 'request', outcome: 'failed', code: 'NATIVE_QUERY_INTERNAL' })
  await log.flush(); assert.equal((await readFile(log.file)).length, before)
}))
test('invalid settings fail closed without overwriting them', async () => fixture(async (log, root) => {
  await mkdir(join(root, 'settings')); await writeFile(join(root, 'settings/app-log-v1.json'), '{"schema":"foreign","enabled":true}')
  assert.equal(await log.load(), false)
  await writeFile(join(root, 'settings/app-log-v1.json'), 'broken'); assert.equal(await log.load(), false)
}))
test('every fast operation is retained with slow calls and failures', async () => fixture(async log => {
  await log.load()
  for (let i=0;i<100;i++) log.record({ module: 'engine', operation: 'listMoments', outcome: 'completed', durationMs: 2 })
  log.record({ module: 'data', operation: 'list_moments', outcome: 'completed', durationMs: 300, requestId: 9, parentId: 3, dbOpens: 1 })
  log.record({ module: 'engine', operation: 'listMoments', outcome: 'failed', durationMs: 5000, queueMs: 100, code: 'ENGINE_REQUEST_TIMEOUT' })
  await log.flush(); const entries = await read(log)
  assert.equal(entries.filter(item => item.operation === 'listMoments' && item.outcome === 'completed').length, 100)
  assert.equal(entries.find(item => item.code === diagnosticNumber('ENGINE_REQUEST_TIMEOUT')).queueMs, 100)
  assert.equal(entries.find(item => item.requestId === 9).dbOpens, 1)
}))
test('chunked and hostile output cannot retain private material or verification details', async () => fixture(async log => {
  await log.load(); const pipe = log.pipe('engine')
  pipe('WARN error=NATIVE_CDN_'); pipe(Buffer.from('MEDIA_SCAN_FAILED private=C:/fixture/implementation.cpp account=fictional\n'))
  pipe('ERROR license Ed25519 algorithm failed key=fixture-private\n')
  pipe('x'.repeat(20000)); pipe('secret-tail\n')
  await log.flush(); const text = await readFile(log.file,'utf8')
  assert.ok(text.includes(diagnosticNumber('NATIVE_CDN_MEDIA_SCAN_FAILED'))); assert.doesNotMatch(text,/NATIVE_CDN_MEDIA_SCAN_FAILED|VALIDATION_FAILED/)
  assert.doesNotMatch(text,/Ed25519|algorithm|fixture-private|implementation|fictional|secret-tail/)
}))
test('floods have bounded queued records and explicitly report drops', async () => fixture(async (original,root) => {
  const log=new AppLog(original.directory,join(root,'settings/app-log-v1.json'),{maxPending:32})
  await log.load()
  for (let i=0;i<1000;i++) log.record({ module: 'data', operation: 'request', outcome: 'failed', code: 'NATIVE_QUERY_INTERNAL', requestId: i })
  await log.flush(); const entries = await read(log)
  assert.ok(entries.length <= 34)
  assert.ok(entries.some(item => item.outcome === 'dropped' && item.dropped > 0))
}))
test('multiple rotations replace old backups on Windows and clear only the new diagnostics', async () => fixture(async (log,root) => {
  await log.load(); await log.flush()
  await writeFile(join(root,'logs/alpha.log'),'historical evidence')
  for(let i=0;i<40;i++){ log.record({ module:'data',operation:'request',outcome:'failed',code:'NATIVE_QUERY_INTERNAL',requestId:i }); await log.flush() }
  assert.ok((await read(log)).length > 0)
  assert.ok((await readFile(log.file+'.1')).length > 0)
  assert.ok((await readFile(log.file+'.7')).length > 0)
  await log.clear(); assert.equal((await log.status()).bytes,0)
  assert.equal(await readFile(join(root,'logs/alpha.log'),'utf8'),'historical evidence')
},1000))
test('IPC observation never consumes errors or turns completed work into a failure', async () => {
  const handlers=new Map<string, (...args: unknown[]) => unknown>(), seen: unknown[]=[]
  const ipc={handle:(channel:string, listener:(...args:unknown[])=>unknown)=>{handlers.set(channel,listener)}}
  reportIpcFailures(ipc as never, (channel,error,ms)=>{seen.push([channel,error,ms]);throw Error('logger failed')},()=>{throw Error('logger failed')})
  const original=Error('NATIVE_QUERY_INTERNAL')
  ipc.handle('weflow-lite:test',()=>{throw original}); ipc.handle('weflow-lite:ok',()=>42)
  await assert.rejects(async()=>handlers.get('weflow-lite:test')!({}),error=>error===original)
  assert.equal(await handlers.get('weflow-lite:ok')!({}),42); assert.equal(seen.length,1)
})

test('worker files share the setting through filesystem events and are included in clear',async()=>fixture(async(log,root)=>{
  await log.load()
  const worker=new AppLog(log.directory,join(root,'settings/app-log-v1.json'),{worker:true})
  await worker.load();const stop=worker.watchSetting()
  try{
    await log.setEnabled(false)
    for(let i=0;i<100&&worker.enabled;i++)await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(worker.enabled,false)
    await log.setEnabled(true)
    for(let i=0;i<100&&!worker.enabled;i++)await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(worker.enabled,true)
    worker.record({module:'agent',operation:'providerRequest',outcome:'failed',code:'AGENT_PROVIDER_TIMEOUT'})
    await worker.flush();assert.ok((await read(worker)).some(row=>row.code===diagnosticNumber('AGENT_PROVIDER_TIMEOUT')))
    assert.ok((await log.status()).bytes>0)
    await log.clear();assert.equal((await log.status()).bytes,0)
  }finally{stop();await worker.flush()}
}))

test('unavailable log storage never changes functional execution',async()=>fixture(async(log,root)=>{
  await writeFile(join(root,'logs'),'not a directory')
  assert.equal(await log.load(),true)
  log.record({module:'data',operation:'request',outcome:'failed',code:'NATIVE_QUERY_INTERNAL'})
  await assert.doesNotReject(log.flush())
  assert.ok(log.writeQuality.unconfirmedEvents>=2)
  assert.ok(log.writeQuality.writeFailures.some(event=>['EEXIST','ENOTDIR'].map(diagnosticNumber).includes(event.code)))
  assert.doesNotMatch(JSON.stringify(log.writeQuality),/not a directory|functional-log-/)
}))

test('child streams do not inherit the old action that created them',async()=>fixture(async log=>{
  await log.load();let action:number|undefined
  runDiagnosticAction(()=>{
    action=diagnosticActionId()
    log.record({module:'engine',operation:'list_moments',outcome:'started',requestId:9})
    log.pipe('engine')(JSON.stringify({schema:'alpha.diagnostic.v1',module:'data',operation:'cdn_media_transfer',outcome:'failed',code:'NATIVE_CDN_MEDIA_INTEGRITY_FAILED',step:'content_length',requestId:21,parentId:9})+'\n')
    log.record({module:'desktop',operation:'list_moments',outcome:'failed',code:'ENGINE_REQUEST_TIMEOUT'})
  })
  await log.flush();const entries=await read(log)
  assert.equal(entries.find(e=>e.requestId===21).actionId,undefined)
  assert.equal(entries.find(e=>e.module==='desktop'&&e.outcome==='failed').actionId,action)
  assert.equal(entries.find(e=>e.requestId===9).actionId,action)
}))

test('long in-flight starts survive the recent window and clear removes their breadcrumbs',async()=>fixture(async(original,root)=>{
  let clock=Date.now()
  const log=new AppLog(original.directory,join(root,'settings/app-log-v1.json'),{now:()=>new Date(clock)})
  await log.load();const started=new Date(clock).toISOString()
  log.record({module:'engine',operation:'list_moments',outcome:'started',requestId:9})
  clock+=120_000
  log.record({module:'engine',operation:'list_moments',outcome:'failed',requestId:9,durationMs:120_000,code:'ENGINE_REQUEST_TIMEOUT'})
  await log.flush();assert.ok((await read(log)).some(e=>e.requestId===9&&e.outcome==='started'&&e.at===started))
  log.record({module:'engine',operation:'list_moments',outcome:'started',requestId:10})
  await log.clear()
  log.record({module:'engine',operation:'list_moments',outcome:'failed',requestId:11,code:'ENGINE_REQUEST_TIMEOUT'})
  await log.flush();assert.ok((await read(log)).every(e=>e.requestId!==10))
}))

test('software versions and route failure reasons survive child streams and disk export', async () => fixture(async log => {
  await log.load()
  const stream = log.pipe('engine')
  for (const row of [
    { operation: 'resolve_wechat_capture_target', outcome: 'completed', wechatVersion: '4.1.15.56' },
    { operation: 'request', outcome: 'failed', code: 'WXPROTO_MESSAGE_ROUTES_UNAVAILABLE', routeReason: 'host_not_allowed' }
  ]) stream(JSON.stringify({ schema: 'alpha.diagnostic.v1', module: 'data', ...row }) + '\n')
  await log.flush()
  const entries = await read(log)
  assert.ok(entries.some(row => row.wechatVersion === '4.1.15.56'))
  assert.ok(entries.some(row => row.routeReason === 'host_not_allowed'))
  assert.ok(entries.every(row => row.rawError === undefined))
}))

test('fatal records reach disk synchronously before any asynchronous flush',async()=>fixture(async(log,root)=>{
 await log.load();await log.flush()
 log.recordFatal({module:'desktop',operation:'lifecycle',outcome:'failed',code:'KEY_PROVIDER_AUTH_FAILED',stage:'response',path:'fictional-private'})
 const {readdir}=await import('node:fs/promises')
 const file=(await readdir(log.directory)).find(name=>name.startsWith('weflow-lite-diagnostics-crash-'))!
 const entry=JSON.parse(await readFile(join(log.directory,file),'utf8'))
 assert.equal(entry.code,diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'));assert.ok(entry.processId>0);assert.match(entry.catalogId,/^[1-9]\d{14}$/)
 assert.doesNotMatch(JSON.stringify(entry),/fictional-private|AUTH/)
 await log.clear();assert.equal((await log.status()).bytes,0)
}))
