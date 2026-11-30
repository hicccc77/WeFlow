import assert from 'node:assert/strict'
import {test} from 'node:test'
import {resolve} from 'node:path'
import {installDiagnosticPreload} from './diagnostic-preload.ts'
import {IPC_CHANNELS} from '../shared/bridge.ts'
import {DIAGNOSTIC_IPC_CHANNELS} from '../shared/diagnostic-export.ts'
test('recovery preload is registered once per session and matches the guarded IPC channels',()=>{
  const scripts:Array<{id:string;type:'frame';filePath:string}>=[]
  const target={getPreloadScripts:()=>scripts,registerPreloadScript:(script:{id:string;type:'frame';filePath:string})=>{scripts.push(script);return script.id},unregisterPreloadScript:(id:string)=>{const i=scripts.findIndex(s=>s.id===id);if(i>=0)scripts.splice(i,1)}}
  const first=resolve('diagnostic.js'),second=resolve('updated/diagnostic.js')
  installDiagnosticPreload(target as never,first);installDiagnosticPreload(target as never,first)
  assert.equal(scripts.length,1);assert.equal(scripts[0].type,'frame')
  installDiagnosticPreload(target as never,second);assert.equal(scripts.length,1);assert.equal(scripts[0].filePath,second)
  assert.equal(IPC_CHANNELS.exportRecentDiagnostics,DIAGNOSTIC_IPC_CHANNELS.exportRecentDiagnostics)
})
