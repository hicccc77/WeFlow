import type { AgentToolApprovalUpdate } from '../shared/agent-settings.ts'

/**
 * Puts the tool-approval rule on a running Gateway (PUT /api/v1/agent/tool-policy). Used when
 * the user changes it; every send applies it again before creating a run.
 */
export async function putAgentToolPolicy(connection: { baseUrl: string; bearerToken: string }, policy: AgentToolApprovalUpdate,
  fetchImpl: typeof fetch = fetch): Promise<void> {
  const base = new URL(connection.baseUrl)
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1') throw new Error('AGENT_SETTINGS_GATEWAY_INVALID')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5_000)
  try {
    const response = await fetchImpl(new URL('/api/v1/agent/tool-policy', base).href, {
      method: 'PUT', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal,
      headers: { authorization: `Bearer ${connection.bearerToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ mode: policy.toolApproval, approved_tools: policy.approvedTools })
    })
    await response.body?.cancel().catch(() => undefined)
    // 404: a Gateway without a desktop Agent has no rule to update.
    if (response.status !== 200 && response.status !== 404) throw new Error('AGENT_SETTINGS_TOOL_POLICY_FAILED')
  } finally { clearTimeout(timer) }
}
