import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diagnosticCode, diagnosticEvent, diagnosticLine, diagnosticFailure, diagnosticResult } from './diagnostic-event.ts'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import { exportRecord } from './diagnostic-context.ts'

test('macOS capture phases retain distinct registered IDs through collection and export',()=>{
  const codes=['FRIDA_FAILED','FRIDA_PYTHON_RESOLVE_FAILED','FRIDA_PYTHON_IMPORT_FAILED','FRIDA_ATTACH_FAILED','FRIDA_SCRIPT_LOAD_FAILED','FRIDA_PYTHON_EXITED']
  const ids=codes.map(code=>{
    const id=diagnosticNumber(code)
    assert.equal(diagnosticCode(code),id,code)
    const event=diagnosticEvent({module:'keys',operation:'acquisition_phase',outcome:'failed',code})!
    assert.equal(event.code,id,code)
    assert.equal(exportRecord({...event,schema:'alpha.diagnostic.v1',at:new Date().toISOString()},Date.now())?.code,id,code)
    return id
  })
  assert.equal(new Set(ids).size,codes.length)
})

test('unallowlisted operations are concealed with an opaque numeric operationId', () => {
  const now = Date.now(), input = { schema: 'alpha.diagnostic.v1', at: new Date(now).toISOString(), module: 'validation', operation: 'custom_internal_op', operationId: diagnosticNumber('custom_internal_op'), siteId: '123456789012346', outcome: 'failed', code: '123456789012346',
    raw: 'FICTIONAL_SECRET', parameters: { secret: 'FICTIONAL_PARAM' }, environment: process.env }
  const sanitized = diagnosticEvent(input)!
  assert.equal(sanitized.operation, 'operation')
  assert.equal(sanitized.operationId, diagnosticNumber('custom_internal_op'))
  assert.doesNotMatch(JSON.stringify(exportRecord(input, now)), /FICTIONAL|parameters|environment|custom_internal_op/)
})

test('database, authentication and signature failures have distinct stable opaque IDs',()=>{
  assert.equal(diagnosticCode('KEY_SCAN_NO_MATCH'),diagnosticNumber('KEY_SCAN_NO_MATCH'))
  assert.equal(diagnosticCode('KEY_PROVIDER_AUTH_FAILED'),diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'))
  assert.equal(diagnosticCode('ED25519_SIGNATURE_INVALID'),diagnosticNumber('ED25519_SIGNATURE_INVALID'))
  const event=diagnosticEvent({module:'keys',operation:'authorize_operation',outcome:'failed',code:'ED25519_SIGNATURE_INVALID',requestId:19,processId:20,siteId:'123456789012345'})!
  assert.equal(event.code,diagnosticNumber('ED25519_SIGNATURE_INVALID'));assert.equal(event.requestId,19);assert.equal(event.siteId,'123456789012345')
  assert.equal(event.operation,'operation');assert.equal(event.operationId,diagnosticNumber('authorize_operation'))
  assert.doesNotMatch(JSON.stringify(event),/ED25519|authorize_operation|VALIDATION_FAILED/)
})
test('numeric IDs survive collection and re-export without being hashed again',()=>{
  const input={module:'keys',operation:'operation',operationId:'123456789012345',outcome:'failed',code:diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'),component:'key_worker',nativeStatus:-1073741819,spanId:42,processId:22}
  assert.deepEqual(diagnosticEvent(diagnosticEvent(input)),diagnosticEvent(input))
  assert.equal(diagnosticEvent(input)?.nativeStatus,-1073741819)
})

test('locator pin details retain file role and OS status through collection and re-export',()=>{
  for(const role of ['locator_message_file','locator_account_file']) {
    const input={schema:'alpha.diagnostic.v1',module:'data',operation:'cdn_media_transfer',outcome:'failed',
      catalogId:'123456789012345',code:diagnosticNumber('NATIVE_CDN_MEDIA_LOCATOR_PIN_DIRECTORY_OPEN_FAILED'),
      component:'data_host',stage:'scan',stepId:diagnosticNumber(role),nativeStatus:13,
      path:'/fictional-private/database.db',reason:'private OS exception text'}
    const event=diagnosticLine('engine',JSON.stringify(input))!
    assert.equal(event.code,input.code);assert.equal(event.stepId,input.stepId);assert.equal(event.nativeStatus,13)
    assert.deepEqual(diagnosticEvent(event),event)
    assert.doesNotMatch(JSON.stringify(event),/fictional-private|exception text|locator_account|locator_message|PIN_DIRECTORY/)
  }
})
test('closed metadata excludes request values, addresses, paths, SQL and raw exceptions',()=>{
  const event=diagnosticEvent({module:'data',operation:'database_step',outcome:'completed',spanId:7,rows:1,path:'C:/fictional-private',sql:'SELECT fictional_private',parameters:['secret'],stack:'private stack',account:'fictional-account'})!
  assert.equal(event.spanId,7);assert.doesNotMatch(JSON.stringify(event),/fictional|secret|SELECT|stack|parameters/)
  assert.equal(diagnosticEvent({module:'injected',operation:'request',outcome:'failed'}),null)
})
test('legacy worker stop events retain component identity and do not invent a crash',()=>{
  assert.equal(diagnosticLine('gateway','ERROR AGENT_PROVIDER_TIMEOUT private text')?.code,diagnosticNumber('AGENT_PROVIDER_TIMEOUT'))
  assert.equal(diagnosticLine('engine','INFO alpha-key-worker stopped')?.component,'key_worker')
  assert.equal(diagnosticLine('engine','INFO alpha-key-worker stopped')?.outcome,'stopped')
  const event=diagnosticLine('engine','WARN KEY_PROVIDER_AUTH_FAILED C:/fictional source key=private')!
  assert.equal(event.code,diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'));assert.doesNotMatch(JSON.stringify(event),/private|fictional|AUTH/)
})
test('wrapped failures retain inner numeric causes and terminal jobs remain failures',()=>{
  assert.equal(diagnosticFailure(new Error('wrapped KEY_PROVIDER_AUTH_FAILED')),diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'))
  assert.equal(diagnosticFailure({cause:{code:'ED25519_SIGNATURE_INVALID'}}),diagnosticNumber('ED25519_SIGNATURE_INVALID'))
  assert.equal(diagnosticResult({status:{state:'failed',errorCode:'KEY_SCAN_NO_MATCH'}}).code,diagnosticNumber('KEY_SCAN_NO_MATCH'))
  assert.equal(diagnosticResult({state:'completed',failed:2}).outcome,'failed')
})

test('only registered closed engine error lines remain distinct after diagnostic sanitization', () => {
  const registered = 'DATABASE_BACKUP_SQLITE_5_REJECTED'
  const expected = diagnosticNumber(registered)
  assert.equal(diagnosticCode(registered), expected)
  assert.equal(diagnosticFailure(new Error(`wrapped ${registered}`)), expected)
  assert.equal(diagnosticLine('engine', `Error: ${registered}\r`)?.code, expected)
  for (const code of ['UNREGISTERED_CUSTOM_CODE', 'DATABASE_BACKUP_SQLITE_5_REJECTED_MORE', 'OTHER_POLICY_-103']) {
    assert.equal(diagnosticCode(code), diagnosticNumber('DIAGNOSTIC_UNCLASSIFIED_ERROR'))
    assert.notEqual(diagnosticFailure(`wrapped ${code}`), expected)
  }
  assert.notEqual(diagnosticLine('engine', 'Error: UNREGISTERED_CUSTOM_CODE C:/fictional-private')?.code, expected)
})

test('Go map ordering and private numeric stages survive collection',()=>{
 const input=JSON.stringify({catalogId:'123456789012345',code:diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'),component:'wxproto_host',operation:'operation',operationId:'123456789012346',outcome:'failed',siteId:'123456789012347',schema:'alpha.diagnostic.v1',module:'media'})
 const event=diagnosticLine('engine',input)!
 assert.equal(event.code,diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'));assert.equal(event.siteId,'123456789012347');assert.equal(event.catalogId,'123456789012345')
 const stage=diagnosticEvent({module:'engine',operation:'request',outcome:'failed',code:'WXPROTO_TRANSPORT_TIMEOUT',transportPhase:'server_identity',transportReason:'record_auth_failed'})!
 assert.equal(stage.transportPhaseId,diagnosticNumber('server_identity'));assert.equal(stage.transportReasonId,diagnosticNumber('record_auth_failed'))
 assert.doesNotMatch(JSON.stringify(stage),/server_identity|record_auth_failed/)
})

test('numeric encoding agrees with the cross-language fictional golden vectors',()=>{
 assert.equal(diagnosticNumber('DIAGNOSTIC_FIXTURE_ALPHA'),'478969231519355')
 assert.equal(diagnosticNumber('DIAGNOSTIC_FIXTURE_BETA'),'288809062514423')
})
