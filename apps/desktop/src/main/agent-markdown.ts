/**
 * The small Markdown subset model replies use: headings, paragraphs, lists, quotes, fenced
 * code, tables and rules, with bold, italic, inline code and links inside. It builds data,
 * never HTML, so nothing in a reply can inject markup.
 */
export type Inline = { kind: 'text' | 'strong' | 'em' | 'code' | 'del'; text: string } | { kind: 'link'; text: string; href: string }
export type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'rule' }

const LIST = /^\s{0,3}(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    if (!line.trim()) { index++; continue }
    const fence = /^\s*(```|~~~)\s*([\w+-]*)/.exec(line)
    if (fence) {
      const body: string[] = []
      index++
      while (index < lines.length && !lines[index]!.trim().startsWith(fence[1]!)) body.push(lines[index++]!)
      index++
      blocks.push({ kind: 'code', lang: fence[2] ?? '', text: body.join('\n') })
      continue
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) { blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]! }); index++; continue }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ kind: 'rule' }); index++; continue }
    if (line.includes('|') && index + 1 < lines.length && TABLE_SEPARATOR.test(lines[index + 1]!)) {
      const header = cells(line)
      const rows: string[][] = []
      index += 2
      while (index < lines.length && lines[index]!.includes('|') && lines[index]!.trim()) rows.push(cells(lines[index++]!))
      blocks.push({ kind: 'table', header, rows })
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      const body: string[] = []
      while (index < lines.length && /^\s{0,3}>/.test(lines[index]!)) body.push(lines[index++]!.replace(/^\s{0,3}>\s?/, ''))
      blocks.push({ kind: 'quote', text: body.join('\n') })
      continue
    }
    const item = LIST.exec(line)
    if (item) {
      const ordered = Boolean(item[2])
      const items: string[] = []
      while (index < lines.length) {
        const current = LIST.exec(lines[index]!)
        if (current && Boolean(current[2]) === ordered) { items.push(current[3]!); index++; continue }
        // Indented continuation lines belong to the previous item.
        if (lines[index]!.trim() && /^\s{2,}/.test(lines[index]!) && items.length) { items[items.length - 1] += `\n${lines[index]!.trim()}`; index++; continue }
        break
      }
      blocks.push({ kind: 'list', ordered, start: ordered ? Number(item[2]) : 1, items })
      continue
    }
    const body: string[] = []
    while (index < lines.length && lines[index]!.trim() && !LIST.exec(lines[index]!) && !/^\s*(```|~~~|#{1,6}\s|>)/.test(lines[index]!)) body.push(lines[index++]!)
    if (!body.length) body.push(lines[index++]!)
    blocks.push({ kind: 'paragraph', text: body.join('\n') })
  }
  return blocks
}

const INLINE = /(`+)([\s\S]*?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\s][^*]*?)\*|_([^_\s][^_]*?)_|\[([^\]]+)\]\(([^)\s]+)\)/g

export function parseInline(text: string): Inline[] {
  const parts: Inline[] = []
  let cursor = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index! > cursor) parts.push({ kind: 'text', text: text.slice(cursor, match.index) })
    if (match[1]) parts.push({ kind: 'code', text: match[2]!.trim() })
    else if (match[3] ?? match[4]) parts.push({ kind: 'strong', text: (match[3] ?? match[4])! })
    else if (match[5]) parts.push({ kind: 'del', text: match[5] })
    else if (match[6] ?? match[7]) parts.push({ kind: 'em', text: (match[6] ?? match[7])! })
    else parts.push({ kind: 'link', text: match[8]!, href: match[9]! })
    cursor = match.index! + match[0].length
  }
  if (cursor < text.length) parts.push({ kind: 'text', text: text.slice(cursor) })
  return parts
}
