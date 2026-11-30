const ID = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const HISTORICAL = new RegExp(`^/api/v1/agent/(?:tasks|objectives|actions|workspaces)$|^/api/v1/agent/(?:tasks/${ID}(?:/(?:artifacts|analysis|associations|budget|delegations))?|objectives/${ID}|artifacts/${ID}|actions/${ID})$`)
/** Stored caller-owned records only; workspace file reads and every mutation stay on the live gateway. */
export function isAgentHistoryRead(path: string): boolean {
  return HISTORICAL.test(path.split('?', 1)[0])
}
