import type { AgentQuotaBucket } from '../shared/agent-quota.ts'
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const label = (v: unknown) => typeof v === 'string' && v.length <= 200 && !/[\x00-\x1f\x7f]/.test(v) ? v : undefined
function bucket(v: unknown, fallback: string): AgentQuotaBucket | undefined {
  if (!object(v)) return
  const fraction = v.remainingFraction
  const remainingFraction = typeof fraction === 'number' && Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? fraction : undefined
  const date = typeof v.resetTime === 'string' ? Date.parse(v.resetTime) : NaN
  const resetAt = Number.isFinite(date) && date > 0 ? date : undefined
  if (remainingFraction === undefined && resetAt === undefined) return
  return { label: label(v.displayName) ?? fallback, ...(label(v.window) ? { window: label(v.window) } : {}),
    ...(remainingFraction !== undefined ? { remainingFraction } : {}), ...(resetAt !== undefined ? { resetAt } : {}) }
}
/** Do not forward upstream metadata, project identifiers, account names or raw errors. */
export function googleQuotaBuckets(summary: unknown, models: unknown): AgentQuotaBucket[] {
  const result: AgentQuotaBucket[] = []
  if (object(summary) && Array.isArray(summary.groups)) for (const group of summary.groups.slice(0, 32)) {
    if (!object(group) || !Array.isArray(group.buckets)) continue
    for (const item of group.buckets.slice(0, 32)) {
      const parsed = bucket(item, label(group.displayName) ?? 'Antigravity')
      if (parsed) result.push({ ...parsed, ...(label(group.displayName) ? { group: label(group.displayName) } : {}) })
    }
  }
  if (object(models) && object(models.models)) for (const [id, row] of Object.entries(models.models).slice(0, 1000)) {
    if (!/^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(id) || id.endsWith('-disabled') || !object(row) || row.disabled === true) continue
    const parsed = bucket(row.quotaInfo, id)
    if (parsed) result.push({ ...parsed, model: id })
  }
  return result.slice(0, 160)
}
