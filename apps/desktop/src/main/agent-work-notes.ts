import { createHash } from 'node:crypto'
import type { AgentWorkNote, AgentWorkNotesPage } from '../shared/agent-work-notes.ts'

function object(value: unknown): Record<string, any> | undefined {
  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { return undefined } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : undefined
}
const number = (value: unknown): number | undefined => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined
const label = (value: unknown): string | undefined => typeof value === 'string' && value.length <= 512 ? value : undefined
function unavailable(): never { throw Error('AGENT_CHAT_WORK_NOTES_UNAVAILABLE') }
const narrative = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined
type Notes = Omit<AgentWorkNotesPage, 'nextCursor'>
export type CommittedNoteBody = (noteId: string, version: number, revision: number) => string

/** Project the Engine's identified structured body; JSON-looking narrative stays narrative. */
function propositionText(body: string): string {
  const content = object(body)
  if (!content || !Array.isArray(content.observations) || !Array.isArray(content.interpretations) || !Array.isArray(content.open_questions)) unavailable()
  const stance: Record<string, string> = { asserts: '陈述', considers_possible: '可能', asks: '提问', quotes_someone_else: '转述', unclear_or_mixed: '表达尚不明确' }
  const lines = (values: unknown): string[] => {
    if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) unavailable()
    return values
  }
  const text = (value: unknown): string => typeof value === 'string' ? value : unavailable()
  return [
    ...content.observations.map((row: any) => {
      const reading = object(row.model_reading)
      if (!reading || !stance[reading.source_stance]) unavailable()
      return [`来源原句（${text(row.id)} · ${stance[reading.source_stance]}）`, text(row.quote), ...lines(reading.qualifier_quotes).map(value => `限定原句：${value}`)].join('\n')
    }),
    ...content.interpretations.map((row: any) => [`当前理解（${text(row.id)}）`, text(row.text), ...(lines(row.basis).length ? [`依据：${lines(row.basis).join('、')}`] : []), ...lines(row.assumptions).map(value => `未决前提：${value}`)].join('\n')),
    ...content.open_questions.map((row: any) => ['待核对', text(row.text), `可能改变：${text(row.changes_what)}`, ...(lines(row.affects).length ? [`涉及：${lines(row.affects).join('、')}`] : [])].join('\n')),
  ].join('\n\n')
}

/** A receipt binds either the exact narrative input or an immutable, checksum-verified structured body. */
export function retainedWorkNotes(toolName: string, input: unknown, output: unknown, committedBody?: CommittedNoteBody): Notes {
  const args = object(input), result = object(output)
  if (!result || result.error || result.success === false || result.status === 'failed') unavailable()
  if (toolName === 'alpha.agent.update_notes') {
    const receipt = object(result.receipt), changed = receipt?.changed
    if (result.saved !== true || !args || !Array.isArray(args.changes) || !Array.isArray(changed) || changed.length !== args.changes.length || !changed.length) unavailable()
    const seen = new Set<string>()
    const notes = args.changes.map((value: unknown): AgentWorkNote => {
      const change = object(value)
      if (!change || !label(change.note_id)) unavailable()
      if (seen.has(change.note_id)) unavailable()
      seen.add(change.note_id)
      const matches = changed.filter((item: any) => item?.note_id === change.note_id)
      const committed = matches.length === 1 ? matches[0] : undefined
      if (!committed || number(change.expected_version) === undefined || number(committed.version) === undefined || committed.version !== change.expected_version + 1) unavailable()
      const structured = typeof change.body !== 'string' && object(change.content)
      const revision = number(receipt?.revision)
      const body = typeof change.body === 'string' ? change.body : structured && committedBody && revision !== undefined ? committedBody(change.note_id, committed.version, revision) : unavailable()
      if (committed.body_sha256 !== createHash('sha256').update(body, 'utf8').digest('hex') || committed.size_bytes !== Buffer.byteLength(body)) unavailable()
      return { id: change.note_id, body: structured ? propositionText(body) : body, offset: 0, version: committed.version, kind: label(change.kind), state: label(change.state), reason: narrative(change.revision_reason) }
    })
    return { toolName, status: 'saved', revision: number(receipt?.revision), total: notes.length, notes }
  }
  if (toolName === 'alpha.agent.read_note') {
    const metadata = object(result.reference?.metadata)
    if (result.body_checksum_verified !== true || typeof result.text !== 'string' || !metadata || !label(metadata.note_id)) unavailable()
    const partial = Number(result.offset_bytes) > 0 || result.next_offset != null
    return { toolName, status: 'read', total: 1, partial,
      notes: [{ id: metadata.note_id, version: number(metadata.version), kind: label(metadata.kind), state: label(metadata.state), reason: narrative(metadata.revision_reason), body: !partial && metadata.body_schema_id === 'alpha.agent.note.propositions.v1' ? propositionText(result.text) : result.text, offset: 0 }] }
  }
  if (toolName === 'alpha.agent.list_notes') {
    const page = object(result.page)
    if (!page || !Array.isArray(page.items)) unavailable()
    const notes = page.items.map((item: any): AgentWorkNote => {
      const metadata = object(item?.reference?.metadata)
      if (!metadata || !label(metadata.note_id)) unavailable()
      return { id: metadata.note_id, version: number(metadata.version), kind: label(metadata.kind), state: label(metadata.state), reason: narrative(metadata.revision_reason), body: '', offset: 0 }
    })
    return { toolName, status: 'listed', revision: number(page.revision), total: notes.length, partial: Boolean(page.next_after), notes }
  }
  if (toolName === 'alpha.agent.save_working_state') {
    if (result.saved !== true || !args || typeof args.memo !== 'string') unavailable()
    const notes: AgentWorkNote[] = [{ id: '工作笔记', body: args.memo, offset: 0 }]
    if (Array.isArray(args.investigation?.checks)) for (const check of args.investigation.checks) {
      if (!object(check)) continue
      const body = [check.question, check.assessment, check.next_action].filter((value): value is string => typeof value === 'string' && Boolean(value)).join('\n\n')
      if (body) notes.push({ id: label(check.id) || `核对事项 ${notes.length}`, state: label(check.status), body, offset: 0 })
    }
    return { toolName, status: 'saved', total: notes.length, notes }
  }
  return unavailable()
}

/** Page without silently cutting the original body or splitting a surrogate pair. */
export function pageWorkNotes(value: Notes, cursor = '0:0'): AgentWorkNotesPage {
  if (!/^(0|[1-9]\d{0,6}):(0|[1-9]\d{0,8})$/.test(cursor)) unavailable()
  let [index, offset] = cursor.split(':').map(Number) as [number, number]
  if (index > value.notes.length || index === value.notes.length && offset || value.notes[index] && offset > value.notes[index]!.body.length) unavailable()
  const notes: AgentWorkNote[] = []
  let remaining = 32_768
  while (index < value.notes.length && remaining > 0 && notes.length < 100) {
    const note = value.notes[index]!
    let end = Math.min(note.body.length, offset + remaining)
    if (end < note.body.length && /[\uD800-\uDBFF]/.test(note.body.charAt(end - 1))) end--
    if (end === offset && offset < note.body.length) break
    notes.push({ ...note, body: note.body.slice(offset, end), offset })
    remaining -= end - offset
    if (end < note.body.length) { offset = end; break }
    index++; offset = 0
  }
  return { ...value, notes, ...(index < value.notes.length ? { nextCursor: `${index}:${offset}` } : {}) }
}
