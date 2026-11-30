import { createHash } from 'node:crypto'
import type { AgentChatBinding } from './agent-settings.ts'

export function agentScopeKey(profileId: string, scope: AgentChatBinding['scope']): string {
  return createHash('sha256').update(JSON.stringify({ profileId, scope })).digest('hex')
}
export function agentHistoryScopes(binding: AgentChatBinding): AgentChatBinding['scope'][] {
  if (binding.scope.kind === 'global') return [binding.scope]
  return [...new Set([binding.scope.value, ...(binding.historyAccountIds ?? [])])].map(value => ({ kind: 'account', value }))
}
export function agentHistoryRanges(binding: AgentChatBinding): string[] {
  if (!binding.historyAccountIds) return [binding.scopeKey]
  return [...new Set([binding.scopeKey, ...agentHistoryScopes(binding).map(scope => agentScopeKey(binding.profileId, scope))])]
}
export function ownsAgentHistoryRange(binding: AgentChatBinding, range: string): boolean {
  return agentHistoryRanges(binding).includes(range)
}
