import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtemp,writeFile,readFile,readdir,link,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readDiagnosticLogs} from './diagnostic-log-reader.ts'
import {collectDiagnosticBundle,DiagnosticExportService,writeDiagnosticBundle} from './diagnostic-export-service.ts'
const now=Date.now(),session='22222222-2222-4222-8222-222222222222'
const event=(extra:Record<string,unknown>={})=>JSON.stringify({schema:'alpha.diagnostic.v1',at:new Date(now-2000).toISOString(),session,module:'data',operation:'list_moments',outcome:'failed',code:'NATIVE_QUERY_SCHEMA_UNSUPPORTED',...extra})+'\n'
async function fixture(run:(root:string)=>Promise<void>){const root=await mkdtemp(join(process.env.ALPHA_TEST_GENERATED_DIR??tmpdir(),'log-export-'));try{await run(root)}finally{await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50})}}

test('collect only the new log family, including rotations/Agent files, never old raw or linked files',()=>fixture(async root=>{
  await writeFile(join(root,'alpha.log'),'private raw implementation text')
  await writeFile(join(root,'alpha-diagnostics.jsonl'),event({payload:'private-body'})+'{"partial":')
  await writeFile(join(root,'alpha-diagnostics.jsonl.1'),event({operation:'storage',outcome:'summary',dbOpens:2}))
  await writeFile(join(root,'alpha-diagnostics.jsonl.7'),event({operation:'cdn_media_transfer',code:'NATIVE_CDN_MEDIA_INTEGRITY_FAILED',step:'image_content_match'}))
  await writeFile(join(root,'alpha-diagnostics.jsonl.8'),event({code:'APP_LOG_EXPORT_INVALID'}))
  await writeFile(join(root,'alpha-diagnostics-agent-42.jsonl'),event({module:'agent',operation:'providerRequest'}))
  await writeFile(join(root,'private.jsonl'),event({code:'ED25519_SIGNATURE_INVALID'}));await link(join(root,'private.jsonl'),join(root,'alpha-diagnostics-agent-50.jsonl'))
  const result=await readDiagnosticLogs(root,now)
  assert.equal(result.records.length,5);assert.equal(result.coverage.unreadableFiles,1)
  assert.ok(result.records.some(row=>row.step==='image_content_match'))
  assert.equal(result.records.some(row=>row.code===diagnosticNumber('APP_LOG_EXPORT_INVALID')),true)
  assert.doesNotMatch(JSON.stringify(result),/private-body|implementation|ED25519/)
}))
test('oversized logs read their recent tail, report truncation and discard broken lines',()=>fixture(async root=>{
  await writeFile(join(root,'alpha-diagnostics.jsonl'),'x'.repeat(32*1024*1024+10)+'\n'+event()+'not-json\n')
  const result=await readDiagnosticLogs(root,now)
  assert.equal(result.records.length,1);assert.equal(result.coverage.truncatedFiles,1);assert.equal(result.coverage.invalidLines,1)
}))

test('unavailable source logs still export write-failure evidence and honest unknown counts',()=>fixture(async root=>{
  const blocked=join(root,'blocked');await writeFile(blocked,'not a directory')
  const result=await collectDiagnosticBundle(fileURLToPath(new URL('./diagnostic-export-worker.ts',import.meta.url)),blocked,{occurredAt:now-2000,code:'ENGINE_REQUEST_TIMEOUT'},true,{
    unconfirmedEvents:3,droppedEvents:2,writeFailures:[JSON.parse(event({module:'system',operation:'logging',code:'ENOSPC',stage:'write',payload:'private implementation detail'}))]
  })
  const bundle=JSON.parse(result.text)
  assert.equal(bundle.incomplete,true);assert.equal(bundle.coverage.unconfirmedEvents,3);assert.equal(bundle.coverage.droppedEvents,2)
  for(const reason of ['unreadable_log_file','log_write_unconfirmed','recording_drops'])assert.ok(bundle.incompleteReasons.includes(reason))
  assert.ok(bundle.events.some((row:{operation:string;stage?:string;code?:string})=>row.operation==='logging'&&row.stage==='write'&&row.code===diagnosticNumber('ENOSPC')))
  assert.doesNotMatch(result.text,/private implementation detail|blocked/)
}))

test('a worker drop report marks incomplete coverage without inventing a unique lost-event total',()=>fixture(async root=>{
  await writeFile(join(root,'alpha-diagnostics-agent-42.jsonl'),event({module:'system',operation:'logging',outcome:'dropped',code:'',dropped:7}))
  const result=await collectDiagnosticBundle(fileURLToPath(new URL('./diagnostic-export-worker.ts',import.meta.url)),root,{occurredAt:now-2000},true)
  const bundle=JSON.parse(result.text)
  assert.equal(bundle.coverage.droppedEvents,0);assert.equal(bundle.coverage.dropReportRecords,1)
  assert.ok(bundle.incompleteReasons.includes('recording_drops'));assert.equal(bundle.incomplete,true)
}))
test('actual worker creates a sanitized contextual bundle and reports recording disabled',()=>fixture(async root=>{
  await writeFile(join(root,'alpha-diagnostics.jsonl'),event({outcome:'started',code:''})+event())
  const result=await collectDiagnosticBundle(fileURLToPath(new URL('./diagnostic-export-worker.ts',import.meta.url)),root,{occurredAt:now-2000},false)
  const bundle=JSON.parse(result.text)
  assert.equal(bundle.schema,'alpha.diagnostic-export.v2');assert.equal(bundle.loggingEnabled,false)
  assert.ok(result.incomplete);assert.equal(bundle.incidents.length,1);assert.equal(bundle.events.length,2)
  assert.doesNotMatch(result.text,new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')))
}))
test('cancel, caller changes, concurrent clicks and disk failure never produce false success',async()=>{
  let chooseResult:string|null=null,saves=0,reveals=0,allowed=true,release:(()=>void)|undefined
  const service=new DiagnosticExportService({now:()=>now,flush:async()=>{},collect:async()=>({text:'{}',incidents:1,events:2,incomplete:false}),
    choose:async()=>chooseResult,save:async()=>{saves++},reveal:()=>{reveals++}})
  assert.deepEqual(await service.run({occurredAt:now},()=>allowed),{status:'cancelled'});assert.equal(saves,0)
  const slow=new DiagnosticExportService({flush:async()=>new Promise<void>(done=>{release=done}),collect:async()=>({text:'{}',incidents:0,events:0,incomplete:true}),choose:async()=>null,reveal:()=>{}})
  const pending=slow.run({occurredAt:now},()=>true)
  await assert.rejects(slow.run({occurredAt:now},()=>true),/BUSY/);release!();await pending
  chooseResult=resolve('fictional-export.json');allowed=false
  await assert.rejects(service.run({occurredAt:now},()=>allowed),/CALLER/)
  const revoked=new DiagnosticExportService({flush:async()=>{},collect:async()=>({text:'{}',incidents:0,events:0,incomplete:true}),choose:async()=>{allowed=false;return chooseResult},save:async()=>{saves++},reveal:()=>{reveals++}})
  allowed=true;await assert.rejects(revoked.run({occurredAt:now},()=>allowed),/CALLER/)
  assert.equal(saves,0);assert.equal(reveals,0)
})
test('atomic output preserves the original on revocation and replaces only a chosen regular file',()=>fixture(async root=>{
  const path=join(root,'chosen.json');await writeFile(path,'original')
  let checks=0
  await assert.rejects(writeDiagnosticBundle(path,'replacement',()=>++checks===1),/CALLER/)
  assert.equal(await readFile(path,'utf8'),'original');assert.deepEqual(await readdir(root),['chosen.json'])
  await writeDiagnosticBundle(path,'{"schema":"fixture"}',()=>true)
  assert.equal(await readFile(path,'utf8'),'{"schema":"fixture"}')
}))
test('save failure never reveals a file; a reveal failure still preserves a successful save receipt',async()=>{
  let revealed=0,fail=true
  const service=new DiagnosticExportService({flush:async()=>{},collect:async()=>({text:'{}',incidents:2,events:5,incomplete:true}),choose:async()=>resolve('fictional.json'),
    save:async()=>{if(fail)throw Error('disk full')},reveal:()=>{revealed++;throw Error('folder unavailable')}})
  await assert.rejects(service.run({occurredAt:now},()=>true),/disk full/);assert.equal(revealed,0)
  fail=false
  assert.deepEqual(await service.run({occurredAt:now},()=>true),{status:'saved',fileName:'fictional.json',incidents:2,events:5,incomplete:true})
  assert.equal(revealed,1)
})
