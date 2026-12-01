import test from 'node:test'
import assert from 'node:assert/strict'
import { chatExportAttemptId, chatExportAttemptRetry, chatExportAttemptRecord, chatExportAttemptRecords } from './chat-export-attempt-wire.ts'
const accountId='11111111-1111-4111-8111-111111111111', scheduleId='22222222-2222-4222-8222-222222222222', attemptId='33333333-3333-4333-8333-333333333333'
const row=()=>({ accountId, scheduleId, attemptId, conversationId:'room', occurrenceUnixMs:100n, state:'failed', reasonCode:'account_unavailable', runId:'', preparationCount:1, revision:3n, createdAtUnixMs:100n, updatedAtUnixMs:102n })
test('attempt requests use exact account UUID and positive CAS without extra input',()=>{
  assert.deepEqual(chatExportAttemptId({accountId,attemptId}),{accountId,attemptId})
  assert.equal(chatExportAttemptRetry({accountId,attemptId,expectedRevision:'3'}).expectedRevision,3n)
  for(const bad of [{accountId,attemptId,expectedRevision:3},{accountId,attemptId,expectedRevision:'0'},{accountId,attemptId,expectedRevision:'3',leaseToken:'private'}]) assert.throws(()=>chatExportAttemptRetry(bad))
})
test('attempt projection preserves wide integers and omits internal plan and lease',()=>{
  const record=chatExportAttemptRecord({...row(),revision:9223372036854775807n},accountId,attemptId)
  assert.equal(record.revision,'9223372036854775807'); assert.equal(record.reasonCode,'account_unavailable')
  for(const bad of [{...row(),accountId:scheduleId},{...row(),attemptId:scheduleId},{...row(),scheduleJson:'private'},{...row(),reasonCode:'raw-error-secret'},{...row(),state:'submitted'},{...row(),runId:scheduleId},{...row(),updatedAtUnixMs:99n},{...row(),revision:3}]) assert.throws(()=>chatExportAttemptRecord(bad,accountId,attemptId),/RESPONSE_INVALID/)
})
test('attempt lists bind filter, count and unique identity',()=>{
  const request={accountId,scheduleId,limit:2}
  assert.equal(chatExportAttemptRecords({records:[row()],truncated:false},request).records.length,1)
  for(const bad of [{records:[row(),row()],truncated:false},{records:[{...row(),scheduleId:attemptId}],truncated:false},{records:[],truncated:'false'}]) assert.throws(()=>chatExportAttemptRecords(bad,request),/RESPONSE_INVALID/)
})
test('export-center attempts are marked so their job is looked up with the export tasks',()=>{
  const submitted={...row(),state:'submitted',reasonCode:'',runId:scheduleId}
  assert.equal(chatExportAttemptRecord({...submitted,exportCenter:true},accountId,attemptId).exportCenter,true)
  assert.equal(chatExportAttemptRecord(submitted,accountId,attemptId).exportCenter,false)
  assert.throws(()=>chatExportAttemptRecord({...submitted,exportCenter:'yes'},accountId,attemptId),/RESPONSE_INVALID/)
  assert.equal(chatExportAttemptRecord({...row(),state:'skipped',reasonCode:'no_new_messages'},accountId,attemptId).reasonCode,'no_new_messages')
})
