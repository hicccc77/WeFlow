import { createHash } from 'node:crypto'

export const AGENT_FILES_MAX_BYTES = 256 * 1024

/** Explicitly attached text, never interpreted as a filesystem path. */
export function prepareAgentFiles(value: unknown): Array<{ name: string; text: string; sha256: string; bytes: Uint8Array }> {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 4) throw new Error('AGENT_CHAT_FILE_INVALID')
  let total = 0
  return value.map(item => {
    if (!item || typeof item !== 'object' || Object.keys(item).some(key => !['name', 'bytes'].includes(key))
      || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 255 || /[\x00-\x1f/\\]/.test(item.name)
      || !(item.bytes instanceof Uint8Array) || !item.bytes.byteLength) throw new Error('AGENT_CHAT_FILE_INVALID')
    total += item.bytes.byteLength
    if (total > AGENT_FILES_MAX_BYTES) throw new Error('AGENT_CHAT_FILES_TOO_LARGE')
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(item.bytes) } catch { throw new Error('AGENT_CHAT_FILE_UNSUPPORTED') }
    if (text.includes('\0')) throw new Error('AGENT_CHAT_FILE_UNSUPPORTED')
    return { name: item.name, text, bytes: Uint8Array.from(item.bytes), sha256: createHash('sha256').update(item.bytes).digest('hex') }
  })
}
