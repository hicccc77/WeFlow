/** Only a bounded machine code and retry delay leave account custody. */
export class AiStudioUpstreamError extends Error {
  readonly retryAfterMs?: number
  constructor(code: string, retryAfterMs?: number) { super(code); this.retryAfterMs = retryAfterMs }
}

const dailyQuota = String.raw`(?:daily(?:\s+(?:model|usage)){0,2}\s+(?:quota|limit)s?|(?:requests|tokens)[_\s.-]+per[_\s.-]+day)`
const quotaReached = String.raw`(?:exceeded|reached|exhausted|used up)`
const dailyQuotaReached = new RegExp(`${dailyQuota}[^.!?\"]{0,64}${quotaReached}|${quotaReached}[^.!?\"]{0,64}${dailyQuota}|(?:requests|tokens)perday`)

export function aiStudioUpstreamError(status: number, value: unknown): AiStudioUpstreamError {
  const text = (JSON.stringify(value) ?? '').slice(0, 65536).toLowerCase()
  if (status === 429) {
    // RESOURCE_EXHAUSTED alone also means RPM/concurrency. It does not prove
    // that a subscription or daily allocation has run out.
    const accountLimit = /\binsufficient[_\s-]?(?:quota|balance)\b|\bbilling[_\s-](?:disabled|required|not[_\s-]enabled)\b|\bout of credits?\b|额度已用/.test(text)
    const dailyLimit = dailyQuotaReached.test(text) || /每日(?:用量|额度|限额)已/.test(text)
    let retryAfterMs: number | undefined
    const visit = (row: unknown, depth: number) => {
      if (!row || typeof row !== 'object' || depth > 6) return
      const data = row as Record<string, unknown>
      const delay = data.retryDelay ?? data.retry_delay
      let seconds = typeof delay === 'string' && /^\d+(?:\.\d+)?s$/.test(delay) ? Number(delay.slice(0, -1)) : NaN
      if (delay && typeof delay === 'object') {
        const duration = delay as Record<string, unknown>
        if (duration.seconds !== undefined || duration.nanos !== undefined) {
          const whole = Number(duration.seconds ?? 0), nanos = Number(duration.nanos ?? 0)
          if (Number.isSafeInteger(whole) && whole >= 0 && Number.isSafeInteger(nanos) && nanos >= 0 && nanos < 1e9) seconds = whole + nanos / 1e9
        }
      }
      if (Number.isFinite(seconds) && seconds >= 0) retryAfterMs = Math.min(86400000, Math.ceil(seconds * 1000))
      for (const child of Object.values(data).slice(0, 64)) visit(child, depth + 1)
    }
    visit(value, 0)
    const rateLimited = retryAfterMs !== undefined || /rate[_\s-]limit|(?:requests|tokens)[_\s-]*per[_\s-]*(?:minute|second)|(?:requests|tokens)perminute/.test(text)
    if (dailyLimit) return new AiStudioUpstreamError('AGENT_AISTUDIO_DAILY_MODEL_LIMIT')
    return new AiStudioUpstreamError(accountLimit ? 'AGENT_PROVIDER_QUOTA_EXHAUSTED' : rateLimited ? 'AGENT_PROVIDER_RATE_LIMITED' : 'AGENT_AISTUDIO_RESOURCE_EXHAUSTED', retryAfterMs)
  }
  const code = status === 401 || /unauthenticated|authentication credentials/.test(text) ? 'AGENT_AISTUDIO_SIGNIN_REQUIRED'
    : /user location is not supported|region not supported/.test(text) ? 'AGENT_AISTUDIO_REGION_UNSUPPORTED'
    : /waa|proof.*(?:invalid|rejected|failed)/.test(text) ? 'AGENT_AISTUDIO_PROOF_REJECTED'
    : status === 400 ? 'AGENT_AISTUDIO_REQUEST_INVALID' : status === 403 ? 'AGENT_AISTUDIO_REQUEST_REJECTED' : 'AGENT_AISTUDIO_UPSTREAM_FAILED'
  return new AiStudioUpstreamError(code)
}

/** Preserve whether the generation failed at the HTTP layer or in the response trailer. */
export function aiStudioGenerationFailure(status: number, value: unknown, layer: 'http' | 'rpc'): AiStudioUpstreamError {
  const http = layer === 'rpc' ? ({ 3: 400, 7: 403, 8: 429, 16: 401 } as Partial<Record<number, number>>)[status] : status
  if (http !== undefined) {
    const failure = aiStudioUpstreamError(http, value)
    if (failure.message !== 'AGENT_AISTUDIO_UPSTREAM_FAILED') return failure
  }
  const knownStatus = Number.isInteger(status) && (layer === 'http' ? status >= 400 && status <= 599 : status >= 1 && status <= 16)
  return new AiStudioUpstreamError(knownStatus ? `AGENT_AISTUDIO_UPSTREAM_${layer.toUpperCase()}_${status}` : 'AGENT_AISTUDIO_UPSTREAM_FAILED')
}
