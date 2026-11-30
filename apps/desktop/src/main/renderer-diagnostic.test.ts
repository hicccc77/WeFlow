import {diagnosticNumber} from '../shared/diagnostic-number.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {registerRendererDiagnostics} from './renderer-diagnostic.ts'
test('renderer notifications require the trusted frame, ignore all content and are bounded',()=>{
  let listener:(...args:unknown[])=>void=()=>{},clock=0
  const rows:unknown[]=[]
  const trusted={},untrusted={}
  const ipc={on:(_channel:string,handler:typeof listener)=>{listener=handler},removeListener:()=>{listener=()=>{}}}
  const stop=registerRendererDiagnostics(ipc as never,event=>event===trusted,event=>{rows.push(event)},()=>clock)
  const hostile=new Proxy({},{get:()=>{throw Error('error payload must never be read')}})
  listener(untrusted,hostile);assert.equal(rows.length,0)
  listener(trusted,hostile)
  for(let i=0;i<1000;i++)listener(trusted,hostile)
  assert.deepEqual(rows,[{module:'desktop',operation:'render',outcome:'failed',stage:'render',code:'INTERNAL_ERROR'}])
  clock=1001;listener(trusted,hostile);assert.equal(rows.length,2)
  stop();listener(trusted);assert.equal(rows.length,2)
})
test('distinct functional failures in the same second keep their page and closed code',()=>{
  let listener:(...args:unknown[])=>void=()=>{}
  const rows:Record<string,unknown>[]=[],trusted={}
  const ipc={on:(_channel:string,handler:typeof listener)=>{listener=handler},removeListener:()=>{}}
  registerRendererDiagnostics(ipc as never,event=>event===trusted,event=>rows.push(event),()=>0)
  listener(trusted,{kind:'feature',code:'NATIVE_CDN_MEDIA_INTEGRITY_FAILED',surface:'chat',payload:'fictional-private'})
  listener(trusted,{kind:'feature',code:'ENGINE_REQUEST_TIMEOUT',surface:'moments'})
  listener(trusted,{kind:'feature',code:'ED25519_SIGNATURE_INVALID',surface:'chat',algorithm:'private'})
  assert.equal(rows.length,3);assert.equal(rows[0].operation,'interface_failure');assert.equal(rows[0].surface,'chat')
  assert.deepEqual(rows[2],{module:'desktop',operation:'interface_failure',outcome:'failed',code:diagnosticNumber('ED25519_SIGNATURE_INVALID'),stage:'response',surface:'chat'})
  assert.doesNotMatch(JSON.stringify(rows),/fictional|algorithm|ED25519/)
})

test('unknown failures at different public source locations are not deduplicated together',()=>{
  let listener:(...args:unknown[])=>void=()=>{}
  const rows:Record<string,unknown>[]=[],trusted={}
  const ipc={on:(_channel:string,handler:typeof listener)=>{listener=handler},removeListener:()=>{}}
  registerRendererDiagnostics(ipc as never,event=>event===trusted,event=>rows.push(event),()=>0)
  for(const sourceLine of [31,32,31]) listener(trusted,{code:'INTERNAL_ERROR',sourceFile:'renderer/index.js',sourceLine,sourceColumn:1})
  assert.deepEqual(rows.map(row=>row.sourceLine),[31,32])
})
