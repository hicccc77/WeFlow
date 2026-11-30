/** Account quota facts only. Missing values are unknown, never zero or unlimited. */
export interface AgentQuotaBucket {
  label: string
  group?: string
  model?: string
  window?: string
  remainingFraction?: number
  resetAt?: number
}
export interface AgentQuotaSnapshot {
  providerId: string
  source: 'antigravity' | 'aistudio' | 'gemini-web' | 'gemini-api' | 'provider'
  status: 'available' | 'unavailable' | 'error'
  checkedAt: number
  buckets: AgentQuotaBucket[]
}
