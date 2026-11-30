import assert from 'node:assert/strict'
import {test} from 'node:test'
import {DiagnosticFeedbackStore,feedbackExportAnchor,feedbackOpensAutomatically} from './diagnostic-feedback-store.ts'
import {feedbackErrorCode} from '../../shared/diagnostic-code.ts'
import {diagnosticNumber} from '../../shared/diagnostic-number.ts'
test('many errors share one document center; cleanup removes it only after the last error',()=>{
  const store=new DiagnosticFeedbackStore<object>(),page={},other={},initial=store.getSnapshot()
  assert.equal(store.getSnapshot(),initial)
  const a=store.register(page,{occurredAt:1,code:'ENGINE_REQUEST_TIMEOUT'}),b=store.register(page,{occurredAt:2,code:'NATIVE_CDN_MEDIA_FAILED'})
  assert.equal(store.getSnapshot().length,1);assert.equal(store.getSnapshot()[0].issues.length,2)
  const c=store.register(other,{occurredAt:3});assert.equal(store.getSnapshot().length,2)
  a();a();assert.equal(store.getSnapshot()[0].issues.length,1)
  b();assert.equal(store.getSnapshot().length,1);assert.equal(store.getSnapshot()[0].owner,other)
  c();assert.equal(store.getSnapshot().length,0)
})
test('feedback state retains only canonical codes and aggregates bounded anchors',()=>{
  const store=new DiagnosticFeedbackStore<object>(),page={}
  store.register(page,{occurredAt:1000,code:'ENGINE_REQUEST_TIMEOUT',private:'not retained'} as never)
  assert.doesNotMatch(JSON.stringify(store.getSnapshot()),/not retained/)
  assert.equal(feedbackErrorCode("Error invoking remote method 'weflow-lite:moments:list': Error: ENGINE_REQUEST_TIMEOUT"),diagnosticNumber('ENGINE_REQUEST_TIMEOUT'))
  assert.equal(feedbackErrorCode('ED25519_SIGNATURE_INVALID'),diagnosticNumber('ED25519_SIGNATURE_INVALID'))
  assert.equal(feedbackErrorCode('读取未完成'),undefined)
  assert.equal(feedbackErrorCode('APP_LOG_EXPORT_BUSY'),diagnosticNumber('APP_LOG_EXPORT_BUSY'))
})

test('dismissal hides the current report until a new error and leaves other documents visible',()=>{
  const store=new DiagnosticFeedbackStore<object>(),page={},other={}
  const first=store.register(page,{occurredAt:1,code:'ENGINE_REQUEST_TIMEOUT'})
  const second=store.register(page,{occurredAt:2,code:'NATIVE_CDN_MEDIA_FAILED'})
  const elsewhere=store.register(other,{occurredAt:3})
  store.dismiss(page);store.dismiss(page)
  assert.deepEqual(store.getSnapshot().map(group=>group.owner),[other])
  first()
  assert.deepEqual(store.getSnapshot().map(group=>group.owner),[other])
  const fresh=store.register(page,{occurredAt:4,code:'ENGINE_REQUEST_TIMEOUT'})
  assert.equal(store.getSnapshot().find(group=>group.owner===page)?.issues.length,2)
  second();fresh();elsewhere()
  assert.equal(store.getSnapshot().length,0)
})
test('a single export carries separate visible fault anchors without raw messages',()=>{
  const input=[{occurredAt:10,code:'ENGINE_REQUEST_TIMEOUT'},{occurredAt:11,code:'ENGINE_REQUEST_TIMEOUT'},{occurredAt:20,code:'NATIVE_CDN_MEDIA_FAILED'}]
  const result=feedbackExportAnchor(input,100)
  assert.equal(result.code,'NATIVE_CDN_MEDIA_FAILED');assert.equal(result.related?.length,1)
})
test('temporary preview expiry keeps a local export action without an automatic floating report',()=>{
  for(const code of ['MESSAGE_MEDIA_TOKEN_EXPIRED','MESSAGE_SOURCE_EXPIRED','MESSAGE_HISTORY_REFRESH_SUPERSEDED','MESSAGE_HISTORY_GAP_BUDGET_EXCEEDED']) {
    assert.equal(feedbackOpensAutomatically(new Error(`Electron wrapper: ${code}`)),false)
    assert.equal(feedbackOpensAutomatically(diagnosticNumber(code)),false)
    assert.ok(feedbackErrorCode(new Error(code)), 'the real incident still has a diagnostic code')
  }
  for(const error of [new Error('unknown'),new Error('IMAGE_CACHE_NOT_AUTHORIZED'),new Error('APP_LOCK_LOCKED'),new Error('ENGINE_REQUEST_TIMEOUT')])
    assert.equal(feedbackOpensAutomatically(error),true)
  for(const notice of [undefined,'请先选择一个对象','输入内容不完整'])assert.equal(feedbackOpensAutomatically(notice),false)
})
