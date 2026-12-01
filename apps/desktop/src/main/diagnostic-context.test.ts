import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportRecord, exportAnchor, selectDiagnosticContext, type DiagnosticRecord } from './diagnostic-context.ts'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'
const now=Date.parse('2026-11-12T04:00:00.000Z')
const row=(seconds:number,fields:Record<string,unknown>={}):DiagnosticRecord=>exportRecord({schema:'alpha.diagnostic.v1',at:new Date(now+seconds*1000).toISOString(),module:'engine',operation:'request',outcome:'completed',...fields},now)!
test('the complete anchored 20-minute window survives without operation sampling',()=>{
 const input=Array.from({length:1201},(_,index)=>row(-1200+index,{operation:'database_step',spanId:index,processId:7}))
 input.unshift(row(-1201,{operation:'database_open'}));input.push(row(0,{outcome:'failed',code:'KEY_PROVIDER_AUTH_FAILED'}))
 const result=selectDiagnosticContext(input,{occurredAt:now,code:'KEY_PROVIDER_AUTH_FAILED'},now)
 assert.equal(result.events.length,1202);assert.equal(result.window.beforeMinutes,20);assert.equal(result.window.omittedEvents,0)
 assert.equal(result.anchorMatched,true);assert.equal(result.incidents[0].code,diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'))
 assert.ok(result.events.every(item=>Date.parse(item.at)>=now-20*60_000));assert.equal(result.incomplete,false)
})
test('an older selected error uses its own time and related errors get separate windows',()=>{
 const input=[row(-7201),row(-7200,{outcome:'failed',code:'KEY_SCAN_NO_MATCH'}),row(-2),row(-1,{outcome:'failed',code:'KEY_PROVIDER_AUTH_FAILED'})]
 const primary=selectDiagnosticContext(input,{occurredAt:now-7200_000,code:'KEY_SCAN_NO_MATCH'},now)
 assert.equal(primary.events.length,2)
 const union=selectDiagnosticContext(input,exportAnchor({occurredAt:now-1000,code:'KEY_PROVIDER_AUTH_FAILED',related:[{occurredAt:now-7200_000,code:'KEY_SCAN_NO_MATCH'}]},now),now)
 assert.equal(union.events.length,4);assert.equal(union.incidents.length,2)
})
test('numeric authentication events retain stages and local correlation without private values',()=>{
 const event=row(-1,{module:'validation',operation:'authorize_operation',outcome:'failed',code:'ED25519_SIGNATURE_INVALID',requestId:4,processId:5,path:'fictional-private',sql:'SELECT private',payload:'private'})
 assert.equal(event.code,diagnosticNumber('ED25519_SIGNATURE_INVALID'));assert.equal(event.requestId,4);assert.equal(event.operation,'operation')
 assert.doesNotMatch(JSON.stringify(event),/ED25519|authorize_operation|fictional|SELECT|payload/)
 assert.equal(exportAnchor({occurredAt:now,code:'KEY_SCAN_NO_MATCH'},now).code,diagnosticNumber('KEY_SCAN_NO_MATCH'))
})
test('limits preserve the selected error and report exact omissions',()=>{
 const input=[row(-30,{outcome:'failed',code:'KEY_SCAN_NO_MATCH'}),row(-1,{outcome:'failed',code:'KEY_PROVIDER_AUTH_FAILED'})]
 const result=selectDiagnosticContext(input,{occurredAt:now-1000,code:'KEY_PROVIDER_AUTH_FAILED'},now,{events:1,incidents:1})
 assert.equal(result.events[0].code,diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'));assert.equal(result.incidents[0].code,diagnosticNumber('KEY_PROVIDER_AUTH_FAILED'))
 assert.equal(result.window.omittedEvents,1);assert.ok(result.incomplete);assert.equal(result.omittedIncidents,1)
})
test('an unrecorded interface error exports all available operations and marks the missing fault',()=>{
 const result=selectDiagnosticContext([row(-1000),row(-10)],{occurredAt:now},now)
 assert.equal(result.events.length,2);assert.equal(result.incidents.length,0);assert.ok(result.incompleteReasons.includes('visible_error_not_recorded'))
 assert.throws(()=>exportAnchor({occurredAt:-1},now),/INVALID/)
})
