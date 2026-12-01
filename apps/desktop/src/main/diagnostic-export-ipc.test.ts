import assert from 'node:assert/strict'
import {test} from 'node:test'
import {registerDiagnosticExportIpc,diagnosticSaveOptions} from './diagnostic-export-ipc.ts'
import {IPC_CHANNELS} from '../shared/bridge.ts'
test('diagnostic export rejects untrusted frames', async () => {
  const handlers = new Map<string, (...args: any[]) => any>()
  const dispose = registerDiagnosticExportIpc({
    ipc: { handle: (channel: string, handler: any) => handlers.set(channel, handler), removeHandler: (channel: string) => handlers.delete(channel) } as never,
    log: { directory: 'unused', enabled: true, flush: async () => {} }, workerPath: 'unused',
    allowed: () => false, choose: async () => { throw Error('must not choose') }, reveal: () => {}
  })
  await assert.rejects(handlers.get(IPC_CHANNELS.exportRecentDiagnostics)!({}, {}), /CALLER/)
  dispose()
  assert.equal(handlers.size, 0)
})
test('the export target is chosen with a save dialog rather than forced to a directory',()=>{
  const options=diagnosticSaveOptions('WeFlow-Lite-log.json')
  assert.equal(options.title,'导出错误前20分钟日志');assert.equal(options.defaultPath,'WeFlow-Lite-log.json')
  assert.deepEqual(options.filters[0].extensions,['json'])
})
