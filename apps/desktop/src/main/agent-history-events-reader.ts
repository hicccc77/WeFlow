import { DatabaseSync } from 'node:sqlite'
import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { constants, zstdDecompressSync } from 'node:zlib'
import { emptyRunTally, parseRun, parseRunEvents, replyStats, tallyRunEvents, WorkNotesReplay } from './agent-chat-wire.ts'
import { pageWorkNotes } from './agent-work-notes.ts'
import type { AgentRunEvent } from '../shared/agent-chat.ts'

const DISPLAY_EVENTS = new Set(['agent.provider.text_delta', 'agent.provider.reasoning_delta', 'agent.provider.tool_call', 'agent.provider.local_tool_started', 'agent.provider.local_tool', 'agent.tool.task', 'agent.tool.completed', 'agent.provider.retry', 'agent.provider.compaction', 'agent.configuration.required', 'agent.configuration.ready'])
const ARCHIVED_EVENTS = new Set(['agent.provider.text_delta', 'agent.provider.reasoning_delta', 'relationship.review.provider_progress'])
const STATS_EVENTS = new Set(['agent.host_started', 'agent.provider.context_usage', 'agent.provider.text_delta', 'agent.provider.reasoning_delta', 'agent.provider.tool_call', 'agent.provider.local_tool_started', 'agent.provider.local_tool', 'agent.provider.usage', 'agent.provider.retry', 'agent.provider.compaction', 'agent.tool.completed'])
// A long Run can contain many internal draft checkpoints that are never sent
// to the renderer. Bound the snapshot scan separately from display events.
const MAX_STORED_EVENTS = 1_000_000
function fail(): never { throw Error('AGENT_CHAT_TRACE_INCOMPLETE') }

/** Read a consistent SQLite snapshot without migrations, recovery, writes, models or credentials. */
export function readStoredAgentEvents(input: { userData: string; ownerId: string; runId: string; frontier: string }): AgentRunEvent[] {
  const events: AgentRunEvent[] = []
  visitStoredAgentEvents(input, row => {
    if (!DISPLAY_EVENTS.has(row.event_type)) return
    const frame = JSON.stringify({ event_seq: row.event_seq, event_type: row.event_type, payload: row.payload, created_at: new Date(row.created_at_unix_ms).toISOString() })
    events.push(...parseRunEvents(`data: ${frame}\n\n`, String(row.event_seq - 1), false, input.runId).events)
  }, DISPLAY_EVENTS)
  return events
}

type StoreBinding = { userData: string; ownerId: string; runId: string }
function openStore(input: StoreBinding): DatabaseSync {
  const { userData, ownerId, runId } = input
  if (!isAbsolute(userData) || ownerId !== 'local' && !/^[a-f0-9]{32}$/.test(ownerId) || !/^[a-f0-9-]{36}$/.test(runId)) fail()
  const root = realpathSync(userData), segments = ownerId === 'local' ? ['persona-gateway', 'persona-runs.sqlite3'] : ['agent-session-runs', ownerId, 'persona-runs.sqlite3']
  let path = root
  for (const segment of segments) {
    path = join(path, segment)
    if (lstatSync(path).isSymbolicLink()) fail()
  }
  if (!lstatSync(path).isFile() || relative(root, realpathSync(path)) !== join(...segments)) fail()
  return new DatabaseSync(path, { readOnly: true, allowExtension: false, timeout: 1000 })
}

export function readStoredAgentRun(input: StoreBinding): import('../shared/agent-chat.ts').AgentChatRun {
  const db = openStore(input)
  try {
    const row = db.prepare('SELECT run_id,kind,state,latest_event_seq,created_at_unix_ms,updated_at_unix_ms,finished_at_unix_ms,error_json FROM runs WHERE run_id=?').get(input.runId)
    if (!row) fail()
    if (!Number.isSafeInteger(row.created_at_unix_ms) || !Number.isSafeInteger(row.updated_at_unix_ms) || row.finished_at_unix_ms !== null && !Number.isSafeInteger(row.finished_at_unix_ms)) fail()
    return parseRun({ run_id: row.run_id, kind: row.kind, state: row.state, latest_event_seq: row.latest_event_seq,
      created_at: new Date(Number(row.created_at_unix_ms)).toISOString(), updated_at: new Date(Number(row.updated_at_unix_ms)).toISOString(),
      finished_at: row.finished_at_unix_ms === null ? null : new Date(Number(row.finished_at_unix_ms)).toISOString(),
      error: typeof row.error_json === 'string' ? JSON.parse(row.error_json) : null }, input.runId)
  } finally { db.close() }
}

/** Recover counters from the original owner's complete event snapshot, including old executors. */
export function readStoredAgentStats(input: StoreBinding & { eventSequence: string; model?: string; contextWindow?: number }): import('../shared/agent-chat.ts').AgentReplyStats {
  const run = readStoredAgentRun(input)
  if (!['completed', 'completed_with_errors', 'failed', 'canceled'].includes(run.state) || run.eventSequence !== input.eventSequence) throw Error('AGENT_CHAT_STATS_INCOMPLETE')
  const tally = emptyRunTally()
  visitStoredAgentEvents({ ...input, frontier: run.eventSequence }, row => {
    const frame = JSON.stringify({ event_seq: row.event_seq, event_type: row.event_type, payload: row.payload, created_at: new Date(row.created_at_unix_ms).toISOString() })
    tallyRunEvents(tally, `data: ${frame}\n\n`)
  }, STATS_EVENTS)
  return replyStats(tally, run, input.model, input.contextWindow)
}

/** App-owned immutable note versions, bound to the selected call and successful receipt. */
export function readStoredAgentWorkNotes(input: StoreBinding & { eventSequence: string; cursor?: string }): import('../shared/agent-work-notes.ts').AgentWorkNotesPage {
  function unavailable(): never { throw Error('AGENT_CHAT_WORK_NOTES_UNAVAILABLE') }
  if (!/^[1-9]\d{0,15}$/.test(input.eventSequence) || input.cursor !== undefined && !/^(0|[1-9]\d{0,6}):(0|[1-9]\d{0,8})$/.test(input.cursor)) unavailable()
  const db = openStore(input)
  let bytes = 0
  try {
    db.exec('PRAGMA query_only=ON; BEGIN')
    const run = db.prepare('SELECT kind,latest_event_seq FROM runs WHERE run_id=?').get(input.runId)
    if (run?.kind !== 'agent' || !Number.isSafeInteger(run.latest_event_seq) || Number(run.latest_event_seq) < Number(input.eventSequence)) unavailable()
    const replay = new WorkNotesReplay(input.eventSequence, (id, version, revision) => {
      // A later head or another run's note cannot replace this exact committed version.
      const row = db.prepare(`SELECT v.body FROM agent_note_versions v
        JOIN agent_task_runs r ON r.task_id=v.task_id
        JOIN agent_notebook_batches b ON b.task_id=v.task_id AND b.revision=v.notebook_revision
        WHERE r.run_id=? AND b.origin_run_id=? AND v.note_id=? AND v.version=? AND v.notebook_revision=? AND length(v.body)<=8388608`).get(input.runId, input.runId, id, version, revision)
      if (!(row?.body instanceof Uint8Array)) unavailable()
      bytes += row.body.byteLength
      if (bytes > 32 * 1024 * 1024) unavailable()
      return new TextDecoder('utf-8', { fatal: true }).decode(row.body)
    })
    const rows = db.prepare(`SELECT event_seq,event_type,payload_json FROM run_events WHERE run_id=? AND event_seq>=? AND event_seq<=?
      AND event_type IN ('agent.provider.tool_call','agent.tool.completed') ORDER BY event_seq LIMIT 4096`).iterate(input.runId, Number(input.eventSequence), Number(run.latest_event_seq))
    for (const row of rows) {
      if (typeof row.payload_json !== 'string') unavailable()
      bytes += Buffer.byteLength(row.payload_json)
      if (bytes > 32 * 1024 * 1024) unavailable()
      replay.accept(`data: ${JSON.stringify({ event_seq: row.event_seq, event_type: row.event_type, payload: JSON.parse(row.payload_json) })}\n\n`)
      if (replay.result) return pageWorkNotes(replay.result, input.cursor)
    }
    return unavailable()
  } finally { db.close() }
}

/** A complete, ordered snapshot, including archived events; callers cannot choose another DB. */
export function visitStoredAgentEvents(input: { userData: string; ownerId: string; runId: string; frontier: string }, visit: (row: Record<string, any>) => void, include?: ReadonlySet<string>): void {
  const { runId, frontier } = input
  if (!/^(0|[1-9]\d{0,15})$/.test(frontier)) fail()
  const db = openStore(input)
  let cursor = 0, bytes = 0
  const accept = (row: Record<string, any>) => {
    if (row.run_id !== runId || !Number.isSafeInteger(row.event_seq) || row.event_seq !== cursor + 1 || cursor >= MAX_STORED_EVENTS) fail()
    cursor = row.event_seq
    if (include && !include.has(row.event_type)) return
    const payload = row.payload ?? JSON.parse(row.payload_json)
    bytes += Buffer.byteLength(row.payload_json ?? JSON.stringify(payload))
    if (bytes > 256 * 1024 * 1024) fail()
    visit({ ...row, payload })
  }
  try {
    db.exec('PRAGMA query_only=ON; BEGIN')
    const run = db.prepare('SELECT kind,latest_event_seq FROM runs WHERE run_id=?').get(runId)
    if (!run || run.kind !== 'agent' || typeof run.latest_event_seq !== 'number' || !Number.isSafeInteger(run.latest_event_seq) || run.latest_event_seq < Number(frontier) || run.latest_event_seq > MAX_STORED_EVENTS) fail()
    const archived = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='run_event_archives'").get()
    const raw = 'SELECT event_seq AS ordering,0 AS archived,run_id,event_seq,event_type,payload_json,created_at_unix_ms,NULL AS first_event_seq,NULL AS last_event_seq,NULL AS event_count,NULL AS raw_bytes,NULL AS sha256,NULL AS payload_zstd FROM run_events WHERE run_id=?'
    const sql = archived ? `${raw} UNION ALL SELECT first_event_seq AS ordering,1 AS archived,run_id,first_event_seq,NULL,NULL,NULL,first_event_seq,last_event_seq,event_count,raw_bytes,sha256,payload_zstd FROM run_event_archives WHERE run_id=? ORDER BY ordering` : `${raw} ORDER BY ordering`
    const rows = db.prepare(sql).iterate(...(archived ? [runId, runId] : [runId]))
    for (const row of rows) {
      if (!row.archived) { accept(row); continue }
      const first = Number(row.first_event_seq), last = Number(row.last_event_seq), count = Number(row.event_count), size = Number(row.raw_bytes)
      const compressed = row.payload_zstd, hash = row.sha256
      if (!Number.isSafeInteger(first) || first !== cursor + 1 || count < 1 || count > 128 || last - first + 1 !== count || size < 1 || size > 65536 || !(compressed instanceof Uint8Array) || !compressed.length || compressed.length > 65536 || !(hash instanceof Uint8Array) || hash.length !== 32) fail()
      const raw = zstdDecompressSync(compressed, { maxOutputLength: size, params: { [constants.ZSTD_d_windowLogMax]: 20 } })
      if (raw.length !== size || !createHash('sha256').update(raw).digest().equals(hash)) fail()
      const block = JSON.parse(raw.toString('utf8'))
      if (!Array.isArray(block) || block.length !== count) fail()
      for (const event of block) {
        if (!ARCHIVED_EVENTS.has(event.event_type)) fail()
        accept(event)
      }
      if (cursor !== last) fail()
    }
    if (cursor !== run.latest_event_seq) fail()
  } finally { db.close() }
}
