import type { Session } from 'electron'
import { isAbsolute } from 'node:path'
const ID = 'weflow-lite-diagnostic-frame-v1'
export function installDiagnosticPreload(target: Pick<Session, 'getPreloadScripts' | 'registerPreloadScript' | 'unregisterPreloadScript'>, filePath: string): void {
  if (!isAbsolute(filePath)) throw Error('APP_DIAGNOSTIC_BRIDGE_UNAVAILABLE')
  const existing = target.getPreloadScripts().find(script => script.id === ID)
  if (existing?.type === 'frame' && existing.filePath === filePath) return
  if (existing) target.unregisterPreloadScript(ID)
  target.registerPreloadScript({ id: ID, type: 'frame', filePath })
}
