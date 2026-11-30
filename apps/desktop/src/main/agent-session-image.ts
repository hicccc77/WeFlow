import { callAgentSecurity } from './agent-security-service.ts'

export interface AgentSessionImage {
  directory: string
  manifest: { files: { path: string }[] }
}

export function openAgentSessionImage(kind: 'native' | 'browser', id: string): Promise<AgentSessionImage> {
  return callAgentSecurity({ op: 'verify-image', kind, id })
}
