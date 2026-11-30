import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'

const read = async (path: string) => (await readFile(new URL(path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const CHANNELS = {
  startAggregateAnalysis: 'weflow-lite:analysis:aggregate-start',
  watchAggregateAnalysis: 'weflow-lite:analysis:aggregate-watch',
  cancelAggregateAnalysis: 'weflow-lite:analysis:aggregate-cancel',
  loadSavedAggregate: 'weflow-lite:analysis:aggregate-saved',
  getAnalyticsPreferences: 'weflow-lite:analysis:preferences-get',
  captureReportRegion: 'weflow-lite:analysis:report-capture',
  saveReportImages: 'weflow-lite:analysis:report-save',
}

test('frozen preload exposes aggregate and preference calls on the bridge channels', async () => {
  const shared = await read('../shared/bridge.ts')
  const channelSource = shared.match(/export const IPC_CHANNELS = (\{[\s\S]*?\n\})/)?.[1]
  assert.ok(channelSource)
  const IPC_CHANNELS = Object.fromEntries([...channelSource.matchAll(/^\s*(\w+):\s*'([^']+)'/gm)].map(match => [match[1], match[2]]))
  for (const [name, channel] of Object.entries(CHANNELS)) assert.equal(IPC_CHANNELS[name], channel)
  const js = stripTypeScriptTypes(await read('../preload/index.ts'), { mode: 'strip' }).replace(/import\s*\{[\s\S]*?\}\s*from\s*['"][^'"]+['"];?/g, '')
  let exposed: any
  const calls: unknown[][] = []
  runInNewContext(js, {
    IPC_CHANNELS,
    contextBridge: { exposeInMainWorld: (_name: string, value: unknown) => { exposed = value } },
    ipcRenderer: { invoke: async (...args: unknown[]) => { calls.push(args); return null } }
  })
  const { aggregate, preferences, reportExport } = exposed.analysis
  assert.equal(Object.isFrozen(aggregate) && Object.isFrozen(preferences) && Object.isFrozen(reportExport), true)
  const request = { scope: 'private', excludedConversationIds: ['wxid_a'] }
  await aggregate.start('acct', request)
  await aggregate.watch('aggregate-1')
  await aggregate.cancel('aggregate-1')
  await aggregate.saved('acct', request)
  await preferences.get('acct')
  const rect = { x: 0, y: 0, width: 10, height: 10 }
  const files = [{ name: 'P00.png', data: new Uint8Array([0x89]) }]
  await reportExport.capture(rect)
  await reportExport.save('2024年度报告', files)
  assert.deepEqual(calls, [
    [CHANNELS.startAggregateAnalysis, 'acct', request], [CHANNELS.watchAggregateAnalysis, 'aggregate-1'],
    [CHANNELS.cancelAggregateAnalysis, 'aggregate-1'], [CHANNELS.loadSavedAggregate, 'acct', request], [CHANNELS.getAnalyticsPreferences, 'acct'],
    [CHANNELS.captureReportRegion, rect, undefined],
    [CHANNELS.saveReportImages, '2024年度报告', files]
  ])
})

test('analysis IPC handlers accept only the main renderer; Engine work also honours the protection latch', async () => {
  const main = await read('./index.ts')
  const handler = (name: string) => {
    const start = main.indexOf(`ipcMain.handle(IPC_CHANNELS.${name},`)
    assert.ok(start > 0, name)
    return main.slice(start, main.indexOf('\n  })', start))
  }
  for (const name of ['startAggregateAnalysis', 'watchAggregateAnalysis', 'loadSavedAggregate', 'getAnalyticsPreferences']) {
    assert.match(handler(name), /if \(!isTrustedMainRendererEvent\(event\)\) throw new Error\('ANALYSIS_SENDER_INVALID'\)\n\s+if \(blocksBusinessOperations\(\)\) throw new Error\(JOINT_PROTECTION_ERROR\)/, name)
  }
  // Each run is filed under its question, and a completed one is kept for the next visit.
  assert.match(handler('startAggregateAnalysis'), /const started = await engine\.startAggregateAnalysis\(accountId, request\)\n\s+aggregateRuns\.started\(started\.analysisId, accountId, request\)/)
  assert.match(handler('watchAggregateAnalysis'), /void aggregateRuns\.settled\(snapshot, reportJson\)\n\s+return snapshot/)
  assert.match(handler('loadSavedAggregate'), /return analyticsReports\.load\(accountId, request\)/)
  assert.match(handler('removeAccount'), /aggregateRuns\.forgetAccount\(accountId\)\n\s+await analyticsReports\.removeAccount\(accountId\)/, 'a removed account takes its saved reports along')
  // Cancelling skips business admission and still passes the shared IPC checks.
  assert.match(handler('cancelAggregateAnalysis'), /isTrustedMainRendererEvent\(event\)/)
  assert.doesNotMatch(handler('cancelAggregateAnalysis'), /blocksBusinessOperations/)
  // Report image export reads only the caller's own window, or a record window it draws, and writes a user-chosen folder.
  for (const name of ['captureReportRegion', 'saveReportImages']) {
    assert.match(handler(name), /^ipcMain\.handle\(IPC_CHANNELS\.\w+, async \(event[^)]*\) => \{\n\s+if \(!isTrustedMainRendererEvent\(event\)\) throw new Error\('REPORT_EXPORT_SENDER_INVALID'\)/, name)
  }
  assert.match(handler('captureReportRegion'), /const window = reportWindow\(event, target\)\n\s+if \(!window\) throw new Error\('REPORT_EXPORT_SENDER_INVALID'\)/)
  assert.match(handler('captureReportRegion'), /capture: region => window\.webContents\.capturePage\(region\)/)
  // A named window is reached only as the title bar reaches it: the owner's main frame, its own record window.
  assert.match(main, /const window = target === undefined \|\| target === null \? BrowserWindow\.fromWebContents\(event\.sender\) : windowChrome\.resolve\(event\.sender, event\.senderFrame, target\)/)
  const save = handler('saveReportImages')
  assert.match(save, /dialog\.showOpenDialog\(parent, \{[^}]*properties: \['openDirectory', 'createDirectory'\] \}\)/)
  assert.match(save, /check: \(\) => \{ if \(shutdownStarted \|\| !isTrustedMainRendererEvent\(event\)\)/)
})
