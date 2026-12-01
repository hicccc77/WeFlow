/**
 * Number emphasis in report leads: every count with its unit ("1,234 条", "8.1%", "3 分")
 * is set apart so the sentence can be skimmed. Dates, clock times and 「quoted」 phrases
 * stay plain, so a phrase like 「3天」 is never emphasised.
 */

export type LeadSegment = { text: string; number: boolean }

/** A number with its unit. `个月`, `个赞` and `个字` come before `个` so the noun stays with its measure word. */
const NUMBER = /\d[\d,]*(?:\.\d+)?\s?(?:%|条|天|次|位|个月|个赞|个字|个|段|张|字|秒|分钟|分|小时)/g
const QUOTE = /「[^」]*」/g

function push(segments: LeadSegment[], text: string, number: boolean) {
  if (!text) return
  const last = segments.at(-1)
  if (last && !last.number && !number) last.text += text
  else segments.push({ text, number })
}

function splitPlain(segments: LeadSegment[], text: string) {
  let from = 0
  for (const match of text.matchAll(NUMBER)) {
    push(segments, text.slice(from, match.index), false)
    push(segments, match[0], true)
    from = match.index + match[0].length
  }
  push(segments, text.slice(from), false)
}

/** The lead split into plain runs and emphasised numbers, in order; joining the texts gives the input. */
export function splitLeadNumbers(text: string): LeadSegment[] {
  const segments: LeadSegment[] = []
  let from = 0
  for (const match of text.matchAll(QUOTE)) {
    splitPlain(segments, text.slice(from, match.index))
    push(segments, match[0], false)
    from = match.index + match[0].length
  }
  splitPlain(segments, text.slice(from))
  return segments
}
