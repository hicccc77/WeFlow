import { WECHAT_EMOJIS } from './emoji-map.ts'

export type MessageTextSegment = { kind: 'text'; text: string; offset: number } | { kind: 'emoji'; text: string; src: string; offset: number }
const keys = Object.keys(WECHAT_EMOJIS).sort((a, b) => b.length - a.length)
const pattern = keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')

/** wcd-compatible alias segmentation; unknown text and newlines remain literal React text. */
export function messageTextSegments(text: string): MessageTextSegment[] {
  const output: MessageTextSegment[] = []
  let offset = 0
  for (const match of text.matchAll(new RegExp(pattern, 'gu'))) {
    if (match.index > offset) output.push({ kind: 'text', text: text.slice(offset, match.index), offset })
    output.push({ kind: 'emoji', text: match[0], src: WECHAT_EMOJIS[match[0]], offset: match.index })
    offset = match.index + match[0].length
  }
  if (offset < text.length) output.push({ kind: 'text', text: text.slice(offset), offset })
  return output
}
