import type { WeFlowLiteEntitlement } from './bridge'

/** Mirrors Engine's capability gate: an unexpired lease with an unexpired, truthy grant. */
export function hasLicenseFeature(entitlement: WeFlowLiteEntitlement | null | undefined, feature: string, now = Date.now()): boolean {
  if (!entitlement) return false
  const leaseUntil = Number(entitlement.validUntilUnixMs)
  if (!Number.isFinite(leaseUntil) || leaseUntil <= now) return false
  const grant = entitlement.grants.find(candidate => candidate.featureCode === feature)
  if (!grant) return false
  const grantUntil = Number(grant.validUntilUnixMs)
  if (grant.validUntilUnixMs !== '0' && (!Number.isFinite(grantUntil) || grantUntil <= now)) return false
  const value: unknown = grant.value
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return value.length > 0
  if (typeof value === 'number') return value > 0
  if (typeof value === 'bigint') return value > 0n
  return false
}
