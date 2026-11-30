import { createHash } from 'node:crypto'

// MCP endpoint/credential/config changes invalidate old queued Agent contexts.
export function effectiveRuntimeRevision(providerRevision: string, externalRevision?: string): string {
  return externalRevision ? createHash('sha256').update(JSON.stringify([providerRevision, externalRevision])).digest('hex') : providerRevision
}
