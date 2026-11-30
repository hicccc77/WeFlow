import { useMemo, useSyncExternalStore } from 'react'
import { runBatchChatExport, type BatchChatControl, type BatchChatResult } from '../../batch-chat-export.ts'
import { exportOutcomeUnknown, workspaceWorkflowError } from '../../workspace-export-ux.ts'
import type { ChatExportBridge, ChatExportJobItem, ChatExportJobRequest, ChatExportJobSnapshot, ChatExportJobState, ChatExportMediaKind, ChatExportMediaKindProgress } from '../../../../shared/chat-export-v2.ts'
import { exportContentLabel, exportJobError, exportTaskFilePath, exportTaskFolder, type ExportContentChoice, type ExportRowProgress } from './export-center-model.ts'
import { clearExportEta } from './export-eta.ts'

/**
 * 导出任务 (WeFlow's task center): every export started from the dialog, kept outside
 * any page so closing the dialog or leaving the export center never drops one. The
 * current engine runs one conversation per request, so tasks queue and run one by one;
 * the v2 engine runs each task as an Engine job and reports it here.
 */

export type ExportTaskSpec = ExportContentChoice & {
  accountId: string
  /** `accountId:epoch` the task started in; another scope stops the rest of it. */
  scope: string
  conversations: readonly { id: string; name: string }[]
  format: string
  directory: string
  range: { startTimeUnixMs?: string; endTimeUnixMs?: string }
  rangeLabel: string
  /** Larger selections run as sequential Engine jobs within the advertised bound. */
  maxConversationsPerJob?: number
  /** Pre-scanned conversation stats to display 0ms totals before the first Engine poll. */
  initialStats?: Readonly<Record<string, { messagesTotal?: number; mediaKinds?: ChatExportMediaKindProgress[] }>>
  /** The v2 engine's export options (folder layout, names, Excel columns, avatars, 从微信补齐). */
  options?: Pick<ChatExportJobRequest, 'outputLayout' | 'conflictPolicy' | 'displayNamePreference' | 'xlsxColumns' | 'avatars'>
}

export type ExportTaskRow = BatchChatResult & ExportRowProgress & {
  /** Incremental: nothing changed, the earlier document was kept. */
  unchanged?: boolean
}

export type ExportTask = {
  id: string
  accountId: string
  scope: string
  createdAt: number
  finishedAt?: number
  /** The conversation's name, or 「N 个会话」. */
  title: string
  format: string
  /** Empty for a job found again after a reload. */
  rangeLabel: string
  content: string
  /** The folder the task writes into; the v2 engine reports its own. */
  folder: string
  state: 'queued' | 'running' | 'stopping' | 'done'
  rows: ExportTaskRow[]
  /** `current`: one request per conversation, queued here; `v2`: an Engine job. */
  engine: 'current' | 'v2'
  /** The v2 engine's job, its final state and the code it stopped with. */
  jobId?: string
  /** Every accepted batch, so restoring jobs never duplicates an earlier batch. */
  jobIds?: readonly string[]
  batch?: { index: number; total: number }
  outcome?: ChatExportJobState
  errorCode?: string
  /** The user checked the files of results that stayed unknown. */
  unknownAcknowledged: boolean
  error?: string
}

const MAX_FINISHED_TASKS = 30
let tasks: readonly ExportTask[] = []
const listeners = new Set<() => void>()
const specs = new Map<string, ExportTaskSpec>()
const controls = new Map<string, BatchChatControl>()
const watchers = new Map<string, () => void>()
const batches = new Map<string, { spec: ExportTaskSpec; bridge: ChatExportBridge; limit: number; offset: number; hadErrors: boolean }>()
/** Folders this session already wrote to; a task started in the same second gets a suffix. */
const folders = new Set<string>()

function publish(next: readonly ExportTask[]) {
  const finished = next.filter(task => task.state === 'done' && !exportTaskBlocking(task))
  const dropped = new Set(finished.slice(MAX_FINISHED_TASKS).map(task => task.id))
  tasks = dropped.size ? next.filter(task => !dropped.has(task.id)) : next
  for (const listener of listeners) listener()
}
const patch = (id: string, update: (task: ExportTask) => ExportTask) => publish(tasks.map(task => task.id === id ? update(task) : task))
const engine = (): ChatExportBridge | undefined => typeof window === 'undefined' ? undefined : window.weflowLite?.chatExport

/** A result left unknown by a transport failure: the Engine may still be writing it. */
export function exportTaskBlocking(task: Pick<ExportTask, 'rows' | 'unknownAcknowledged'>): boolean {
  return !task.unknownAcknowledged && task.rows.some(row => row.state === 'failed' && exportOutcomeUnknown(row.error))
}

/** New tasks of the current engine wait while any result is still unknown, as the batch queue always did. */
export function exportTasksBlocked(list: readonly ExportTask[]): boolean {
  return list.some(exportTaskBlocking)
}

export function exportTaskRunning(task: Pick<ExportTask, 'state'>): boolean {
  return task.state === 'running' || task.state === 'stopping'
}

/** Adds a task and starts it, or queues it behind the running one. Throws a readable message on a bad spec. */
export function enqueueExportTask(spec: ExportTaskSpec, now = new Date()): ExportTask {
  if (!spec.accountId || !spec.conversations.length) throw new Error('请选择至少一个会话。')
  const v2 = Boolean(spec.engine && engine())
  const total = spec.conversations.length
  // The v2 engine names its own folder; the current one writes where the task says.
  const folder = v2 ? '' : exportTaskFolder(spec.directory, spec.conversations, now, folders)
  const selectedKinds = spec.engine?.media
  const rows: ExportTaskRow[] = spec.conversations.map((item, index) => {
    const pre = spec.initialStats?.[item.id]
    return {
      id: item.id, name: item.name, state: 'pending', destinationPath: v2 ? '' : exportTaskFilePath(folder, item, spec.format, index, total),
      ...(pre?.messagesTotal === undefined ? {} : { messagesDone: 0, messagesTotal: pre.messagesTotal }),
      ...(pre?.mediaKinds ? { mediaKinds: pre.mediaKinds } : {}),
      ...(selectedKinds ? { selectedMediaKinds: selectedKinds } : {})
    }
  })
  if (folder) folders.add(folder)
  const task: ExportTask = {
    id: crypto.randomUUID(), accountId: spec.accountId, scope: spec.scope, createdAt: now.getTime(),
    title: total === 1 ? spec.conversations[0].name : `${total} 个会话`, format: spec.format, rangeLabel: spec.rangeLabel,
    content: exportContentLabel(v2 ? spec : { includeMedia: spec.includeMedia }), folder, state: 'queued', rows,
    engine: v2 ? 'v2' : 'current', unknownAcknowledged: false
  }
  specs.set(task.id, spec)
  const limit = spec.maxConversationsPerJob
  if (v2 && limit !== undefined) {
    if (!Number.isSafeInteger(limit) || limit < 1) { specs.delete(task.id); throw new Error('导出选项无效，请重新打开导出窗口。') }
    if (total > limit) {
      task.batch = { index: 1, total: Math.ceil(total / limit) }
      batches.set(task.id, { spec, bridge: engine()!, limit, offset: 0, hadErrors: false })
    }
  }
  publish([task, ...tasks])
  if (v2) void startEngineTask(task.id, batches.has(task.id) ? { ...spec, conversations: spec.conversations.slice(0, limit) } : spec, engine()!)
  else pump()
  return task
}

/** The oldest queued task of the current engine runs once nothing else of it runs and no result is unknown. */
function pump() {
  if (tasks.some(task => task.engine === 'current' && exportTaskRunning(task)) || exportTasksBlocked(tasks)) return
  const next = [...tasks].reverse().find(task => task.engine === 'current' && task.state === 'queued' && specs.has(task.id))
  if (next) void runTask(next.id)
}

async function runTask(id: string) {
  const spec = specs.get(id)
  const task = tasks.find(item => item.id === id)
  if (!spec || !task) return
  const control: BatchChatControl = { stop: false }
  controls.set(id, control)
  patch(id, current => ({ ...current, state: 'running' }))
  try {
    await runBatchChatExport(task.rows.map(({ id: rowId, name, destinationPath }) => ({ id: rowId, name, destinationPath })), control,
      item => window.weflowLite.conversations.export(spec.accountId, item.id, spec.format, item.destinationPath, spec.includeMedia, spec.range),
      rows => patch(id, current => ({ ...current, rows })))
  } catch (error) {
    patch(id, current => ({ ...current, error: workspaceWorkflowError(error, 'export') }))
  } finally {
    controls.delete(id)
    specs.delete(id)
    clearExportEta(id)
    patch(id, current => ({ ...current, state: 'done', finishedAt: Date.now() }))
    pump()
  }
}

async function startEngineTask(id: string, spec: ExportTaskSpec, bridge: ChatExportBridge) {
  patch(id, current => ({ ...current, state: 'running' }))
  try {
    const { jobId } = await bridge.start({
      accountId: spec.accountId, conversationIds: spec.conversations.map(item => item.id), format: spec.format,
      outputDirectory: spec.directory, range: spec.range, voiceTranscripts: spec.engine!.voiceTranscripts,
      media: [...spec.engine!.media], ...(spec.engine!.messageTypes ? { messageTypes: [...spec.engine!.messageTypes] } : {}),
      ...spec.options, ...(spec.options?.xlsxColumns ? { xlsxColumns: [...spec.options.xlsxColumns] } : {})
    })
    specs.delete(id)
    if (!tasks.some(task => task.id === id)) { void bridge.cancel(jobId).catch(() => undefined); return }
    patch(id, current => ({ ...current, jobId, jobIds: [...(current.jobIds ?? []), jobId] }))
    // Stopped while the job was being created: cancel it now that it has an id.
    if (tasks.find(task => task.id === id)?.state === 'stopping') void bridge.cancel(jobId).catch(() => undefined)
    watchEngineJob(id, jobId, bridge)
  } catch (error) {
    specs.delete(id)
    batches.delete(id)
    clearExportEta(id)
    patch(id, current => ({
      ...current, state: 'done', finishedAt: Date.now(), rows: current.rows.map(row => row.state === 'pending' || row.state === 'running' ? { ...row, state: 'stopped' as const } : row),
      error: exportOutcomeUnknown(error) ? '尚未确认导出任务是否已开始。请稍后重新打开导出中心查看任务列表，确认前不要重复导出。'
        : exportJobError(error instanceof Error ? error.message : String(error))
    }))
  }
}

/** A 朋友圈 or 其他资料 export: always an Engine job, listed with the chat exports. */
export const WATCH_SILENCE_MS = 5_000

function watchEngineJob(id: string, jobId: string, bridge: ChatExportBridge) {
  watchers.get(id)?.()
  let heard = false
  const unwatch = bridge.watch(jobId, snapshot => { heard = true; applyEngineSnapshot(id, snapshot) })
  // A bridge can deliver its first (even terminal) snapshot during registration.
  const watching = tasks.find(task => task.id === id)
  if (!watching || watching.state === 'done' || watching.jobId !== jobId) { unwatch(); return }
  const silence = setTimeout(() => {
    const task = tasks.find(item => item.id === id)
    if (heard || !task || task.state === 'done' || task.jobId !== jobId) return
    void bridge.list(task.accountId).then(list => {
      if (heard || tasks.find(item => item.id === id)?.jobId !== jobId) return
      const snapshot = list.find(item => item.jobId === jobId)
      if (snapshot) applyEngineSnapshot(id, snapshot)
      else applyEngineSnapshot(id, { ...lostJob(task), errorCode: 'CHAT_EXPORT_JOB_NOT_FOUND' })
    }, () => undefined)
  }, WATCH_SILENCE_MS)
  watchers.set(id, () => { clearTimeout(silence); unwatch() })
}

/** The last known state of a job the Engine no longer has: unfinished conversations did not finish. */
function lostJob(task: ExportTask): ChatExportJobSnapshot {
  return {
    jobId: task.jobId ?? '', accountId: task.accountId, state: 'failed', format: task.format, directory: task.folder,
    createdAtUnixMs: String(task.createdAt), updatedAtUnixMs: String(Date.now()),
    items: task.rows.map(row => ({
      conversationId: row.id, name: row.name, state: row.state === 'completed' ? 'completed' : 'canceled', messagesDone: row.messagesDone ?? row.receipt?.itemCount ?? 0,
      messagesTotal: row.messagesTotal, mediaSaved: row.receipt?.mediaIncluded ?? 0, mediaFailed: row.receipt?.mediaFailed ?? 0,
      ...(row.receipt ? { path: row.receipt.destinationPath, mediaManifestPath: row.receipt.mediaManifestPath } : {})
    }))
  }
}

const TERMINAL_JOB_STATES = new Set<ChatExportJobSnapshot['state']>(['canceled', 'completed', 'completed_with_errors', 'failed'])

/** One Engine job item as a task row; a completed item carries the same receipt the current engine returns. */
export function engineTaskRow(
  item: ChatExportJobItem,
  format: string,
  previous?: ExportTaskRow
): ExportTaskRow {
  const prevByKind = previous?.mediaKinds ? new Map(previous.mediaKinds.map(entry => [entry.kind, entry])) : null
  const mediaKinds = item.mediaKinds?.length
    ? item.mediaKinds.map(entry => {
      const prevExpected = prevByKind?.get(entry.kind)?.expected
      const expected = entry.expected ?? (item.state === 'completed' ? entry.saved + entry.failed : prevExpected)
      return {
        ...entry,
        ...(expected === undefined ? {} : { expected })
      }
    })
    : previous?.mediaKinds
  const messagesTotal = item.messagesTotal ?? (item.state === 'completed' ? item.messagesDone : previous?.messagesTotal)
  return {
    id: item.conversationId, name: item.name, destinationPath: item.path ?? '', phase: item.phase,
    state: item.state === 'canceled' ? 'stopped' : item.state, messagesDone: item.messagesDone,
    ...(messagesTotal === undefined ? {} : { messagesTotal }),
    ...(previous?.selectedMediaKinds ? { selectedMediaKinds: previous.selectedMediaKinds } : {}),
    ...(mediaKinds ? { mediaKinds } : {}),
    ...(item.state === 'running' ? {
      mediaSaved: item.mediaSaved, mediaFailed: item.mediaFailed,
      ...(item.mediaFound === undefined ? {} : { mediaFound: item.mediaFound, mediaSettled: item.mediaSettled ?? 0 }),
      ...(item.mediaIndexing ? { mediaIndexing: true } : {})
    } : {}),
    ...(item.unchanged ? { unchanged: true } : {}),
    ...(item.state === 'completed' && item.path ? { receipt: {
      destinationPath: item.path, format, itemCount: item.messagesDone, mediaManifestPath: item.mediaManifestPath, mediaIncluded: item.mediaSaved, mediaFailed: item.mediaFailed
    } } : {}),
    ...(item.errorCode ? { error: item.errorCode } : {})
  }
}

function applyEngineSnapshot(id: string, snapshot: ChatExportJobSnapshot) {
  const task = tasks.find(item => item.id === id)
  if (!task || task.jobId !== snapshot.jobId || task.state === 'done') return
  const terminal = TERMINAL_JOB_STATES.has(snapshot.state)
  const batch = batches.get(id)
  const success = snapshot.state === 'completed' || snapshot.state === 'completed_with_errors'
  const hasRemaining = Boolean(batch && batch.offset + batch.limit < batch.spec.conversations.length)
  const more = terminal && success && task.state !== 'stopping' && hasRemaining
  let outcome = snapshot.state
  if (batch && success) {
    if (task.state === 'stopping' && hasRemaining) outcome = 'canceled'
    else if (batch.hadErrors && outcome === 'completed') outcome = 'completed_with_errors'
  }
  const previousById = new Map(task.rows.map(row => [row.id, row]))
  const received = new Map(snapshot.items.map(item => [item.conversationId, engineTaskRow(item, snapshot.format, previousById.get(item.conversationId))]))
  if (terminal) { watchers.get(id)?.(); watchers.delete(id) }
  patch(id, current => ({
    ...current, folder: snapshot.directory || current.folder,
    rows: batch ? current.rows.map(row => {
      const next = received.get(row.id) ?? row
      return terminal && !more && (next.state === 'pending' || next.state === 'running') ? { ...next, state: 'stopped' as const } : next
    }) : current.rows.length === received.size
      ? current.rows.map(row => received.get(row.id) ?? row)
      : [...received.values()],
    state: more ? 'running' : terminal ? 'done' : snapshot.state === 'canceling' || current.state === 'stopping' ? 'stopping' : 'running',
    finishedAt: terminal && !more ? Number(snapshot.finishedAtUnixMs) || Date.now() : undefined,
    outcome: terminal && !more ? outcome : undefined,
    errorCode: snapshot.errorCode || undefined
  }))
  if (more && batch) {
    batch.offset += batch.limit
    batch.hadErrors ||= snapshot.state === 'completed_with_errors'
    patch(id, current => ({ ...current, jobId: undefined, batch: { index: current.batch!.index + 1, total: current.batch!.total } }))
    // Recheck after publishing: a subscriber may have stopped this selection.
    if (tasks.find(item => item.id === id)?.state === 'stopping') {
      batches.delete(id)
      clearExportEta(id)
      patch(id, current => ({ ...current, state: 'done', outcome: 'canceled', finishedAt: Date.now(), rows: current.rows.map(row => row.state === 'pending' ? { ...row, state: 'stopped' as const } : row) }))
    } else void startEngineTask(id, { ...batch.spec, conversations: batch.spec.conversations.slice(batch.offset, batch.offset + batch.limit) }, batch.bridge)
  } else if (terminal) {
    batches.delete(id)
    clearExportEta(id)
  }
}

/** After a reload, the Engine's running and recent jobs come back into the list. */
export async function restoreEngineTasks(accountId: string, scope: string): Promise<void> {
  const bridge = engine()
  if (!bridge || !accountId) return
  let snapshots: ChatExportJobSnapshot[]
  try { snapshots = await bridge.list(accountId) } catch { return }
  for (const snapshot of snapshots) {
    if (snapshot.accountId !== accountId || tasks.some(task => task.jobId === snapshot.jobId || task.jobIds?.includes(snapshot.jobId))) continue
    if (snapshot.kind && snapshot.kind !== 'chat') continue
    const title = snapshot.items.length === 1 ? snapshot.items[0].name : `${snapshot.items.length} 个会话`
    const task: ExportTask = {
      id: crypto.randomUUID(), accountId, scope, createdAt: Number(snapshot.createdAtUnixMs) || Date.now(),
      title, format: snapshot.format, rangeLabel: '', content: '', folder: snapshot.directory, state: 'running', rows: [], engine: 'v2',
      jobId: snapshot.jobId, unknownAcknowledged: false
    }
    publish([...tasks, task].sort((a, b) => b.createdAt - a.createdAt))
    applyEngineSnapshot(task.id, snapshot)
    if (!TERMINAL_JOB_STATES.has(snapshot.state)) watchEngineJob(task.id, snapshot.jobId, bridge)
  }
}

/** A queued task ends at once; a running one stops after the conversation being written (current engine) or is cancelled (v2). */
export function stopExportTask(id: string): void {
  const task = tasks.find(item => item.id === id)
  if (!task || task.state === 'done' || task.state === 'stopping') return
  if (task.state === 'queued') {
    specs.delete(id)
    clearExportEta(id)
    patch(id, current => ({ ...current, state: 'done', finishedAt: Date.now(), rows: current.rows.map(row => row.state === 'pending' ? { ...row, state: 'stopped' as const } : row) }))
    pump()
    return
  }
  patch(id, current => ({ ...current, state: 'stopping' }))
  const control = controls.get(id)
  if (control) control.stop = true
  if (task.jobId) void engine()?.cancel(task.jobId).catch(() => undefined)
}

/** Another account, account epoch, a lock or leaving the workspace stops every task of another scope. */
export function stopExportTasksOutside(scope: string | null): void {
  for (const task of tasks) if (task.scope !== scope) stopExportTask(task.id)
}

/** After the user checked the files of an unknown result, new tasks may run again. */
export function acknowledgeExportTask(id: string): void {
  patch(id, current => ({ ...current, unknownAcknowledged: true }))
  pump()
}

export function removeExportTask(id: string): void {
  const task = tasks.find(item => item.id === id)
  if (!task || task.state !== 'done' || exportTaskBlocking(task)) return
  clearExportEta(id)
  publish(tasks.filter(item => item.id !== id))
}

/** Clears the account's finished tasks; a result still waiting for a check stays. */
export function clearFinishedExportTasks(accountId: string): void {
  const remaining = tasks.filter(task => task.accountId !== accountId || task.state !== 'done' || exportTaskBlocking(task))
  const keep = new Set(remaining.map(task => task.id))
  for (const task of tasks) {
    if (!keep.has(task.id)) clearExportEta(task.id)
  }
  publish(remaining)
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => tasks

/** This account's tasks, newest first. */
export function exportTasksOf(accountId: string, list: readonly ExportTask[] = tasks): readonly ExportTask[] {
  return list.filter(task => task.accountId === accountId)
}

export function useExportTasks(accountId: string): readonly ExportTask[] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot)
  return useMemo(() => exportTasksOf(accountId, all), [all, accountId])
}

export function useExportTask(id: string | null): ExportTask | undefined {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot)
  return id ? all.find(task => task.id === id) : undefined
}
