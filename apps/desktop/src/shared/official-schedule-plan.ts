export const OFFICIAL_PLAN_FORMATS = ['json', 'markdown', 'chatlab-json', 'chatlab-jsonl', 'html', 'txt', 'xlsx'] as const
export type OfficialSchedulePlan = {
  scheduleId: string; accountId: string; officialAccountId: string; materialBundleId: string
  scope: 1 | 2; selected: Array<{ sourceArticleId: string; canonicalUrl: string }>; formats: string[]
  downloadAssets: boolean; includeMedia: boolean; maxPages: number; intervalSeconds: number
  nextRunUnixMs: string; enabled: boolean; createdAtUnixMs: string; updatedAtUnixMs: string
}
export type OfficialPlanList = { accountId: string; includeDisabled?: boolean; limit?: number }
export type OfficialPlanListResult = { plans: OfficialSchedulePlan[]; truncated: boolean }
export type OfficialPlanId = { accountId: string; scheduleId: string }
export type OfficialPlanCas = OfficialPlanId & { expectedUpdatedAtUnixMs: string }
export type OfficialPlanSave = { plan: OfficialSchedulePlan; mode: 1 | 2; expectedUpdatedAtUnixMs: string }
export type OfficialPlanDeleteResult = OfficialPlanId & { deleted: boolean }
export type OfficialPlanRunResult = { plan: OfficialSchedulePlan; outcome: 'requested' | 'already_pending' | 'already_due' | 'disabled' }

const INVALID = 'OFFICIAL_SCHEDULE_PLAN_INVALID'
const encoder = new TextEncoder()
export function officialPlanObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !keys.includes(key))) throw new Error(INVALID)
  return value as Record<string, unknown>
}
export function officialPlanUuid(value: unknown): string {
  if (typeof value !== 'string' || value === '00000000-0000-0000-0000-000000000000'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value)) throw new Error(INVALID)
  return value
}
export function officialPlanTimestamp(value: unknown, positive = false): string {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,18})$/u.test(value)
    || BigInt(value) > 9_223_372_036_854_775_807n || (positive && value === '0')) throw new Error(INVALID)
  return value
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || encoder.encode(value).length > maximum
    || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new Error(INVALID)
  return value
}
function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error(INVALID)
  return value
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Error(INVALID)
  return value
}
// Keep exact configured strings/order. No URL normalization, defaults or hidden spec reconstruction.
export function validateOfficialSchedulePlan(value: unknown): OfficialSchedulePlan {
  const input = officialPlanObject(value, ['scheduleId', 'accountId', 'officialAccountId', 'materialBundleId', 'scope', 'selected',
    'formats', 'downloadAssets', 'includeMedia', 'maxPages', 'intervalSeconds', 'nextRunUnixMs', 'enabled', 'createdAtUnixMs', 'updatedAtUnixMs'])
  const officialAccountId = text(input.officialAccountId, 256)
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(officialAccountId) || officialAccountId.startsWith('//')) throw new Error(INVALID)
  if (typeof input.materialBundleId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(input.materialBundleId)) throw new Error(INVALID)
  if (input.scope !== 1 && input.scope !== 2) throw new Error(INVALID)
  if (!Array.isArray(input.selected) || input.selected.length > 1000
    || (input.scope === 1 ? input.selected.length !== 0 : input.selected.length < 1)) throw new Error(INVALID)
  const selected = input.selected.map((value) => {
    const item = officialPlanObject(value, ['sourceArticleId', 'canonicalUrl'])
    const sourceArticleId = text(item.sourceArticleId, 256)
    const canonicalUrl = text(item.canonicalUrl, 4096)
    let parsed: URL
    try { parsed = new URL(canonicalUrl) } catch { throw new Error(INVALID) }
    if (!/^https?:\/\//u.test(canonicalUrl) || !['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname
      || parsed.username || parsed.password) throw new Error(INVALID)
    return { sourceArticleId, canonicalUrl }
  })
  if (!Array.isArray(input.formats) || input.formats.length < 1 || input.formats.length > 7
    || new Set(input.formats).size !== input.formats.length
    || input.formats.some((format) => typeof format !== 'string' || !(OFFICIAL_PLAN_FORMATS as readonly string[]).includes(format))) throw new Error(INVALID)
  const plan: OfficialSchedulePlan = {
    scheduleId: officialPlanUuid(input.scheduleId), accountId: officialPlanUuid(input.accountId),
    officialAccountId, materialBundleId: input.materialBundleId, scope: input.scope, selected, formats: [...input.formats],
    downloadAssets: flag(input.downloadAssets), includeMedia: flag(input.includeMedia), maxPages: integer(input.maxPages, 1, 200),
    intervalSeconds: integer(input.intervalSeconds, 60, 2_678_400), nextRunUnixMs: officialPlanTimestamp(input.nextRunUnixMs),
    enabled: flag(input.enabled), createdAtUnixMs: officialPlanTimestamp(input.createdAtUnixMs), updatedAtUnixMs: officialPlanTimestamp(input.updatedAtUnixMs),
  }
  if (BigInt(plan.updatedAtUnixMs) < BigInt(plan.createdAtUnixMs) || officialPlanBytes(plan) > 65_536) throw new Error(INVALID)
  return plan
}
export function officialPlanBytes(plan: OfficialSchedulePlan): number {
  // Match persisted snake-case JSON, keeping int64 decimal bytes exact (no Number rounding).
  const json = JSON.stringify({ schedule_id: plan.scheduleId, account_id: plan.accountId,
    official_account_id: plan.officialAccountId, material_bundle_id: plan.materialBundleId,
    scope: plan.scope === 1 ? 'all' : 'selected', selected: plan.selected.map((item) => ({ source_article_id: item.sourceArticleId, canonical_url: item.canonicalUrl })),
    formats: plan.formats, download_assets: plan.downloadAssets, include_media: plan.includeMedia,
    max_pages: plan.maxPages, interval_seconds: plan.intervalSeconds, next_run_unix_ms: plan.nextRunUnixMs,
    enabled: plan.enabled, created_at_unix_ms: plan.createdAtUnixMs, updated_at_unix_ms: plan.updatedAtUnixMs })
    .replace(/"(next_run_unix_ms|created_at_unix_ms|updated_at_unix_ms)":"([0-9]+)"/gu, '"$1":$2')
  return encoder.encode(json).length
}
