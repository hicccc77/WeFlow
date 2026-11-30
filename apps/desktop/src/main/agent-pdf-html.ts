import { parseInline, parseMarkdown } from './agent-markdown.ts'

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
function inline(value: string): string {
  return parseInline(value).map(part => {
    const text = escape(part.text)
    // Source anchors belong to the application. PDFs retain the readable quote.
    if (part.kind === 'link') return /^https?:\/\//i.test(part.href) ? `<a href="${escape(part.href)}">${text}</a>` : text
    return part.kind === 'text' ? text : `<${part.kind}>${text}</${part.kind}>`
  }).join('')
}

/** Model content is parsed as data; no raw HTML, remote images or executable markup. */
export function agentPdfHtml(title: string, markdown: string): string {
  if (typeof title !== 'string' || typeof markdown !== 'string' || !title.trim() || title.length > 200 || !markdown.trim() || Buffer.byteLength(markdown) > 256 * 1024) throw Error('AGENT_PDF_INPUT_INVALID')
  const body = parseMarkdown(markdown).map(block => {
    switch (block.kind) {
      case 'heading': return `<h${block.level}>${inline(block.text)}</h${block.level}>`
      case 'paragraph': return `<p>${inline(block.text)}</p>`
      case 'quote': return `<blockquote>${inline(block.text)}</blockquote>`
      case 'code': return `<pre><code>${escape(block.text)}</code></pre>`
      case 'rule': return '<hr>'
      case 'list': { const tag = block.ordered ? 'ol' : 'ul'; return `<${tag} start="${block.start}">${block.items.map(item => `<li>${inline(item)}</li>`).join('')}</${tag}>` }
      case 'table': return `<table><thead><tr>${block.header.map(cell => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${block.rows.map(row => `<tr>${row.map(cell => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    }
  }).join('\n')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src 'none'"><title>${escape(title)}</title><style>
    @page{size:A4;margin:18mm}body{font:11pt/1.7 "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;color:#202329;overflow-wrap:anywhere}h1{font-size:23pt}h2{font-size:17pt}h3{font-size:13pt}h1,h2,h3,h4{break-after:avoid;margin:1.1em 0 .5em}p,li,blockquote{orphans:3;widows:3}p{white-space:pre-wrap}table{border-collapse:collapse;width:100%;font-size:10pt;margin:16px 0;table-layout:fixed}th,td{border:1px solid #dfe3e8;padding:7px 9px;text-align:left;vertical-align:top}th{background:#f1f4f5}thead{display:table-header-group}tr{break-inside:avoid}blockquote{border-left:3px solid #93b9ac;margin-left:0;padding-left:14px;color:#52615b}pre{white-space:pre-wrap;background:#f4f5f6;padding:12px}a{color:#24745e;text-decoration:none}hr{border:0;border-top:1px solid #ddd;margin:22px 0}
  </style></head><body><h1>${escape(title)}</h1>${body}</body></html>`
}
