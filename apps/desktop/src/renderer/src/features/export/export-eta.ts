import type { ExportRowProgress } from './export-center-model.ts'

/** Weight of one attachment relative to one text/structured message for work-unit ETA estimation. */
export const EXPORT_MEDIA_WORK_WEIGHT = 20

const SAMPLE_MIN_GAP_MS = 500
const WINDOW_SPAN_MS = 15_000
const MIN_SAMPLE_SPAN_MS = 2_500
const EMA_TAU_SECONDS = 8.0
const DISPLAY_UPDATE_INTERVAL_MS = 1_000

export type ExportEtaDisplay =
  | { kind: 'hidden' }
  | { kind: 'estimating' }
  | { kind: 'finishing' }
  | { kind: 'remaining'; seconds: number; label: string }

const STARTUP_ACTIVE_FLOOR = 0.005

type EtaSample = { t: number; p: number }

type EtaEntry = {
  samples: EtaSample[]
  activeStartMs?: number
  activeStartP?: number
  smoothedRate?: number
  lastRateAtMs?: number
  displayedSec?: number
  lastDisplayAtMs?: number
}

const trackers = new Map<string, EtaEntry>()

export function clearExportEta(taskId: string): void {
  trackers.delete(taskId)
}

export function clearAllExportEtas(): void {
  trackers.clear()
}

export type RowWorkSummary = {
  workDone: number
  workTotal?: number
  fraction?: number
}

/** Work-unit summary for one row, combining messages and attachments proportionally. */
export function exportRowWork(
  row: ExportRowProgress & { state?: string },
  settledMedia: number,
  expectedMedia?: number
): RowWorkSummary {
  const doneMsgs = Math.max(row.messagesDone ?? 0, 0)
  const doneMedia = Math.max(settledMedia, 0)
  if (row.state === 'completed') {
    const totalMsgs = row.messagesTotal ?? doneMsgs
    const totalMedia = expectedMedia ?? doneMedia
    const work = totalMsgs + EXPORT_MEDIA_WORK_WEIGHT * totalMedia
    return { workDone: work, workTotal: work, fraction: 1 }
  }
  if (row.messagesTotal !== undefined && row.messagesTotal >= 0) {
    const clampedMsgs = Math.min(doneMsgs, row.messagesTotal)
    if (expectedMedia !== undefined) {
      const clampedMedia = Math.min(doneMedia, expectedMedia)
      const workDone = clampedMsgs + EXPORT_MEDIA_WORK_WEIGHT * clampedMedia
      const workTotal = row.messagesTotal + EXPORT_MEDIA_WORK_WEIGHT * expectedMedia
      if (workTotal > 0) {
        return {
          workDone,
          workTotal,
          fraction: Math.min(workDone / workTotal, 0.99)
        }
      }
      return { workDone: 0, workTotal: 0, fraction: row.state === 'running' ? 0.99 : 0 }
    }
    const workDone = clampedMsgs + EXPORT_MEDIA_WORK_WEIGHT * doneMedia
    return { workDone }
  }
  return { workDone: doneMsgs + EXPORT_MEDIA_WORK_WEIGHT * doneMedia }
}

/** Aggregated work fraction across all rows of a task, weighting multi-row tasks when totals are known. */
export function exportTaskWorkProgress(
  rows: readonly {
    state: string
    error?: string
    messagesDone?: number
    messagesTotal?: number
    mediaSaved?: number
    mediaFailed?: number
    mediaFound?: number
    mediaSettled?: number
    mediaKinds?: { expected?: number; found: number; saved: number; failed: number }[]
    workFraction?: number
    workTotal?: number
  }[]
): { fraction: number; known: boolean } {
  if (!rows.length) return { fraction: 0, known: false }
  let allKnown = true
  let totalWeight = 0
  let weightedDone = 0
  for (const row of rows) {
    if (row.state === 'completed' || row.state === 'failed' || row.state === 'stopped') {
      const w = row.workTotal && row.workTotal > 0 ? row.workTotal : 1
      totalWeight += w
      weightedDone += w
    } else if (row.workTotal !== undefined && row.workTotal > 0 && row.workFraction !== undefined) {
      totalWeight += row.workTotal
      weightedDone += row.workTotal * Math.min(Math.max(row.workFraction, 0), 0.99)
    } else {
      allKnown = false
    }
  }
  if (allKnown && totalWeight > 0) {
    return { fraction: Math.min(weightedDone / totalWeight, 1), known: true }
  }
  let knownCount = 0
  let shareSum = 0
  for (const row of rows) {
    if (row.state === 'completed' || row.state === 'failed' || row.state === 'stopped') {
      knownCount += 1
      shareSum += 1
    } else if (row.workFraction !== undefined) {
      knownCount += 1
      shareSum += Math.min(Math.max(row.workFraction, 0), 0.99)
    }
  }
  return {
    fraction: Math.min(shareSum / rows.length, 1),
    known: knownCount > 0 && rows.some(row => row.state === 'running' ? row.workFraction !== undefined : true)
  }
}

/** Formats a remaining duration in seconds into quantized human-friendly Chinese text. */
export function formatExportEta(seconds: number): string {
  const s = Math.max(0, seconds)
  if (s < 5) return '即将完成'
  if (s < 20) return `约 ${Math.round(s)} 秒`
  if (s < 60) {
    const rounded = Math.round(s / 5) * 5
    return rounded >= 60 ? '约 1 分钟' : `约 ${rounded} 秒`
  }
  if (s < 600) {
    const rounded = Math.round(s / 10) * 10
    const mins = Math.floor(rounded / 60)
    const secs = rounded % 60
    return secs === 0 ? `约 ${mins} 分钟` : `约 ${mins} 分 ${secs} 秒`
  }
  if (s < 3600) {
    const mins = Math.round(s / 60)
    return mins >= 60 ? '约 1 小时' : `约 ${mins} 分钟`
  }
  const totalMins = Math.round(s / 60)
  const hours = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  return mins === 0 ? `约 ${hours} 小时` : `约 ${hours} 小时 ${mins} 分钟`
}

/**
 * Updates and returns the smoothed, jitter-damped ETA display for a task.
 * Callers can invoke this on every tick/snapshot; outputs are rate-limited to 1s steps.
 */
export function updateExportEta(
  taskId: string,
  state: 'queued' | 'running' | 'stopping' | 'done',
  fraction: number,
  known: boolean,
  createdAtMs: number,
  nowMs: number
): ExportEtaDisplay {
  if (state === 'done' || state === 'stopping') {
    trackers.delete(taskId)
    return { kind: 'hidden' }
  }
  if (state === 'queued') {
    return { kind: 'hidden' }
  }
  const p = Math.min(Math.max(Number.isFinite(fraction) ? fraction : 0, 0), 1)
  const t = Math.max(nowMs, createdAtMs)
  let entry = trackers.get(taskId)
  if (!entry) {
    entry = { samples: [] }
    trackers.set(taskId, entry)
  }

  if (!known) {
    return { kind: 'estimating' }
  }

  if (p >= 0.995) {
    return { kind: 'finishing' }
  }

  if (entry.activeStartMs === undefined) {
    if (p < STARTUP_ACTIVE_FLOOR) {
      return { kind: 'estimating' }
    }
    entry.activeStartMs = t
    entry.activeStartP = p
    entry.samples = [{ t, p }]
    return { kind: 'estimating' }
  }

  const last = entry.samples.at(-1)
  if (!last || (t - last.t >= SAMPLE_MIN_GAP_MS && p >= last.p)) {
    entry.samples.push({ t, p })
    while (entry.samples.length > 2 && t - entry.samples[1].t > WINDOW_SPAN_MS) {
      entry.samples.shift()
    }
  }

  const activeElapsedMs = t - entry.activeStartMs
  const deltaP = p - (entry.activeStartP ?? 0)
  const oldest = entry.samples[0]
  const sampleSpanMs = oldest ? t - oldest.t : 0
  const warmedUp =
    activeElapsedMs >= 4_000 &&
    sampleSpanMs >= MIN_SAMPLE_SPAN_MS &&
    (deltaP >= 0.02 || (activeElapsedMs >= 8_000 && deltaP >= 0.01))

  if (!warmedUp || !oldest || sampleSpanMs <= 0 || activeElapsedMs <= 0) {
    return { kind: 'estimating' }
  }

  const activeElapsedSec = activeElapsedMs / 1000
  const cumRate = deltaP / activeElapsedSec
  const winRate = Math.max(0, (p - oldest.p) / (sampleSpanMs / 1000))
  const w = activeElapsedSec < 15 ? 0.35 : 0.6
  const rawRate = (1 - w) * cumRate + w * winRate

  if (entry.smoothedRate === undefined || entry.lastRateAtMs === undefined) {
    entry.smoothedRate = rawRate
    entry.lastRateAtMs = t
  } else {
    const dtSec = Math.max((t - entry.lastRateAtMs) / 1000, 0.05)
    const alpha = 1 - Math.exp(-dtSec / EMA_TAU_SECONDS)
    entry.smoothedRate = entry.smoothedRate + alpha * (rawRate - entry.smoothedRate)
    entry.lastRateAtMs = t
  }

  const rate = entry.smoothedRate
  if (!Number.isFinite(rate) || rate <= 1e-6) {
    if (entry.displayedSec !== undefined) {
      return { kind: 'remaining', seconds: entry.displayedSec, label: formatExportEta(entry.displayedSec) }
    }
    return { kind: 'estimating' }
  }

  const rawRemaining = Math.max(0, (1 - p) / rate)
  if (entry.displayedSec === undefined || entry.lastDisplayAtMs === undefined) {
    entry.displayedSec = rawRemaining
    entry.lastDisplayAtMs = t
  } else {
    const displayDt = (t - entry.lastDisplayAtMs) / 1000
    if (displayDt >= DISPLAY_UPDATE_INTERVAL_MS / 1000) {
      const prev = entry.displayedSec
      let next = prev
      if (rawRemaining < prev) {
        const step = Math.max(2 * displayDt, (prev - rawRemaining) * Math.min(0.18 * displayDt, 0.5))
        next = Math.max(rawRemaining, prev - step)
      } else if (rawRemaining > prev) {
        const step = Math.max(1 * displayDt, (rawRemaining - prev) * Math.min(0.08 * displayDt, 0.25))
        next = Math.min(rawRemaining, prev + step)
      }
      entry.displayedSec = Math.max(0, next)
      entry.lastDisplayAtMs = t
    }
  }

  return {
    kind: 'remaining',
    seconds: entry.displayedSec,
    label: formatExportEta(entry.displayedSec)
  }
}
