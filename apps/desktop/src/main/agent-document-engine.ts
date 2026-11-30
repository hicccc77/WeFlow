/** In-memory, typed Office/PDF processing. The Gateway owns paths, grants,
 * approvals and publication; this engine never accepts filesystem paths. */
import type { DocumentType } from 'office-open/schemas'
import { PDFDict, PDFDocument, PDFName, StandardFonts, degrees, rgb } from 'pdf-lib'

type ObjectValue = Record<string, any>
export const DOCUMENT_MAX_BYTES = 8 * 1024 * 1024
const office = ['docx', 'xlsx', 'pptx'] as const
const record = (v: unknown): v is ObjectValue => Boolean(v && typeof v === 'object' && !Array.isArray(v))
function invalid(code = 'DOCUMENT_INPUT_INVALID'): never { throw Error(code) }
const formats = [...office, 'pdf']
function bounded(value: unknown, depth = 0, budget = { nodes: 0 }) {
  if (depth > 45 || ++budget.nodes > 100_000) invalid('DOCUMENT_STRUCTURE_TOO_LARGE')
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) invalid()
    bounded(child, depth + 1, budget)
  }
}
function source(input: ObjectValue): Uint8Array {
  if (typeof input.source_base64 !== 'string' || input.source_base64.length > Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4) invalid()
  const bytes = Buffer.from(input.source_base64, 'base64')
  if (!bytes.length || bytes.length > DOCUMENT_MAX_BYTES || bytes.toString('base64') !== input.source_base64) invalid()
  return new Uint8Array(bytes)
}
function pointer(value: unknown, at: string): unknown {
  if (!at) return value
  if (!at.startsWith('/') || at.length > 2048) invalid('DOCUMENT_POINTER_INVALID')
  for (const segment of at.slice(1).split('/')) {
    const key = segment.replace(/~1/g, '/').replace(/~0/g, '~')
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) invalid('DOCUMENT_POINTER_NOT_FOUND')
    value = (value as ObjectValue)[key]
  }
  return value
}
function patchNode(document: ObjectValue, at: ObjectValue): unknown {
  let value: any = document[at.field]
  for (const step of at.route ?? []) {
    if (typeof step.property === 'string') value = value?.[step.property]
    else if (typeof step.collection === 'string') value = value?.[step.collection]
    else if (Number.isInteger(step.index)) value = value?.[step.index]
    else {
      const identity = ['id', 'name', 'reference', 'address'].find(key => Object.hasOwn(step, key))
      if (!identity || !Array.isArray(value)) return
      const matches = value.filter(item => record(item) && item[identity] === step[identity])
      if (matches.length !== 1) return
      value = matches[0]
    }
  }
  return value
}
async function workbookCommands(bytes: Uint8Array, commands: ObjectValue[]) {
  const [{ parseWorkbook }, { applyPatchCommands }] = await Promise.all([import('@office-open/xlsx'), import('@office-open/core')])
  const model = await parseWorkbook(bytes), result: any[] = []
  for (const command of commands) {
    if (!record(command.at)) invalid()
    let at = command.at, properties: string[] = []
    if (command.type === 'update' && record(command.set)) properties = Object.keys(command.set)
    else if (command.type === 'replace' && at.route?.at(-1)?.property) {
      properties = [at.route.at(-1).property]; at = { ...at, route: at.route.slice(0, -1) }
    }
    const node = patchNode(model, at)
    // Lexical fields exist solely to preserve an unchanged source. An explicit
    // canonical edit must supersede them, without touching unrelated cells.
    const keys = [...(properties.includes('value') ? ['valueRaw', 'inlineValueRaw', 'typeRaw', 'sharedIndex', 'cachedValueTypeRaw'] : []), ...(properties.includes('style') ? ['styleRaw'] : [])]
    const cleanup = record(node) ? keys.filter(key => Object.hasOwn(node, key)).map(key => ({ type: 'update' as const, at, unset: [key] })) : []
    applyPatchCommands(model, [...cleanup, command] as any)
    result.push(...cleanup, command)
  }
  return result
}
const childAt = (at: string, key: string | number) => `${at}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`
/** Explicit references, rather than cut-off JSON, keep every omitted subtree queryable. */
function preview(value: unknown, at: string, depth: number, budget = { nodes: 0 }): unknown {
  if (value instanceof Uint8Array) return { at, kind: 'binary', size_bytes: value.length }
  if (typeof value === 'string' && value.length > 2000) return { at, kind: 'string', length: value.length, preview: value.slice(0, 2000) }
  if (!value || typeof value !== 'object') return value
  if (depth <= 0 || ++budget.nodes > 300) return { at, kind: Array.isArray(value) ? 'array' : 'object', length: Object.keys(value).length }
  if (Array.isArray(value)) return value.length > 30 ? { at, kind: 'array', length: value.length, preview: value.slice(0, 10).map((v, i) => preview(v, childAt(at, i), depth - 1, budget)) }
    : value.map((v, i) => preview(v, childAt(at, i), depth - 1, budget))
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, preview(v, childAt(at, k), depth - 1, budget)]))
}
function selected(value: unknown, input: ObjectValue) {
  const at = input.at ?? '', offset = input.offset ?? 0, limit = input.limit ?? 20, depth = input.depth ?? 4
  if (typeof at !== 'string' || !Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(depth) || depth < 0 || depth > 8) invalid()
  const node = pointer(value, at)
  if (Array.isArray(node)) return { at, total: node.length, offset, next_offset: offset + limit < node.length ? offset + limit : null,
    items: node.slice(offset, offset + limit).map((v, i) => ({ at: childAt(at, offset + i), value: preview(v, childAt(at, offset + i), depth) })) }
  if (typeof node === 'string') return { at, total: node.length, offset, text: node.slice(offset, offset + 16_000), next_offset: offset + 16_000 < node.length ? offset + 16_000 : null }
  return { at, value: preview(node, at, depth) }
}

export async function documentSchema(input: ObjectValue): Promise<unknown> {
  if (!formats.includes(input.format)) invalid('DOCUMENT_FORMAT_UNSUPPORTED')
  if (input.format === 'pdf') return { format: 'pdf', units: 'points; origin bottom-left; RGB 0..1',
    create: { pages: [{ width: 595.28, height: 841.89, operations: [{ type: 'text', text: 'Example', x: 48, y: 780, size: 20, font: 'Helvetica', color: [0.1, 0.2, 0.3] }] }] },
    edit: 'operations: text/rectangle/line/image (page is zero-based), rotate(page,angle), crop(page,x,y,width,height), remove_page(page), set_field(name,value). Text fonts are PDF StandardFonts; unsupported glyphs fail explicitly. For CJK flowing text use create_pdf. Existing PDF text is not reflowed or erased by overlay.',
    fields: { text: 'text,x,y,size,font,color,rotate,maxWidth,lineHeight', rectangle: 'x,y,width,height,color,borderColor,borderWidth,opacity', line: 'x,y,x2,y2,thickness,color', image: 'data_base64,mime(image/png|image/jpeg),x,y,width,height' },
    read: 'Pages contain dimensions, rotation, styled text runs with font names, transformation matrices, positions and form fields; no OCR. Use at=/pages/N and pointer pagination.' }
  const { SCHEMA_ENTRIES, SCHEMA_ROOTS, getSkeletonSchema, sliceDocumentSchema, renderSliceTypeText } = await import('office-open/schemas')
  const format = input.format as DocumentType, definitions = input.definitions ?? []
  if (!Array.isArray(definitions) || definitions.length > 8 || definitions.some(v => typeof v !== 'string' || v.length > 128)) invalid()
  if (definitions.length) {
    const slice = sliceDocumentSchema(format, definitions)
    const text = renderSliceTypeText(format, definitions, slice).replaceAll('office-open-schema-lookup', 'alpha.workspace.document_schema')
    if (text.length > 80_000) invalid('DOCUMENT_SCHEMA_TOO_LARGE_QUERY_SMALLER_TYPES')
    return { format, definitions, type_text: text }
  }
  const query = typeof input.search === 'string' ? input.search.slice(0, 128).toLowerCase() : ''
  const entries = SCHEMA_ENTRIES[format].filter(v => !query || `${v.name} ${v.summary}`.toLowerCase().includes(query))
  return { format, engine: '@office-open/0.15.1', root: SCHEMA_ROOTS[format], skeleton: getSkeletonSchema(format), entries: entries.slice(0, 80), total: entries.length,
    patch: { commands: ['insert(at,position,value[])', 'replace(at,value)', 'update(at,set,unset)', 'remove(at)', 'move(at,to)'],
      at: { field: 'root property', route: [{ index: 0 }, { collection: 'children' }, { index: 0 }], text: { literal: 'literal text; optional for replace/remove', all: false } },
      note: 'Use exact native JSON fields returned by read_document. update deep-merges objects; arrays replace the whole array. Query definitions by name before creating styles, tables, page layouts, charts or shapes.' } }
}

async function readPdf(bytes: Uint8Array, input: ObjectValue): Promise<unknown> {
  const sourcePdf = await PDFDocument.load(bytes.slice(), { updateMetadata: false })
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: false, disableFontFace: true, useWorkerFetch: false, stopAtErrors: true })
  try {
    const doc = await task.promise
    if (doc.numPages > 500) invalid('DOCUMENT_TOO_MANY_PAGES')
    const pageMatch = /^\/pages\/(\d+)(?:\/|$)/.exec(input.at ?? '')
    const offset = pageMatch ? Number(pageMatch[1]) : (input.page_offset ?? 0), limit = pageMatch ? 1 : (input.page_limit ?? 2)
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= doc.numPages || !Number.isInteger(limit) || limit < 1 || limit > 10) invalid()
    const pages: unknown[] = Array(doc.numPages).fill(null)
    for (let i = offset; i < Math.min(doc.numPages, offset + limit); i++) {
      const page = await doc.getPage(i + 1), text = await page.getTextContent()
      if (text.items.length > 30_000) invalid('DOCUMENT_PAGE_TOO_COMPLEX')
      const resourceFonts = sourcePdf.getPage(i).node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict)
      const embeddedFonts = resourceFonts ? resourceFonts.entries().flatMap(([key, reference]) => {
        const font = sourcePdf.context.lookup(reference)
        return font instanceof PDFDict ? [{ resource: key.decodeText(), base_font: font.get(PDFName.of('BaseFont'))?.toString(), subtype: font.get(PDFName.of('Subtype'))?.toString() }] : []
      }) : []
      pages[i] = { number: i + 1, width: page.view[2] - page.view[0], height: page.view[3] - page.view[1], rotation: page.rotate, fonts: text.styles, font_resources: embeddedFonts, runs: text.items }
    }
    return selected({ pages, page_count: doc.numPages, loaded_pages: { from: offset, to: Math.min(doc.numPages, offset + limit), next_offset: offset + limit < doc.numPages ? offset + limit : null }, fields: await doc.getFieldObjects(), metadata: await doc.getMetadata().then(v => v.info) }, input)
  } finally { await task.destroy() }
}
const numeric = (v: unknown, min = -100_000, max = 100_000): number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : invalid()
function color(v: unknown) {
  if (!Array.isArray(v) || v.length !== 3) invalid()
  return rgb(numeric(v[0], 0, 1), numeric(v[1], 0, 1), numeric(v[2], 0, 1))
}
async function pdfOutput(input: ObjectValue, bytes?: Uint8Array): Promise<Uint8Array> {
  const doc = bytes ? await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false }) : await PDFDocument.create()
  const document = input.document
  if (!bytes) {
    if (!record(document) || !Array.isArray(document.pages) || !document.pages.length || document.pages.length > 100) invalid()
    for (const p of document.pages) doc.addPage([numeric(p.width ?? 595.28, 1, 20_000), numeric(p.height ?? 841.89, 1, 20_000)])
  }
  const operations = bytes ? input.commands : document.pages.flatMap((p: ObjectValue, index: number) => (p.operations ?? []).map((v: ObjectValue) => ({ ...v, page: index })))
  if (!Array.isArray(operations) || operations.length > 500) invalid()
  const fonts = new Map<string, Awaited<ReturnType<typeof doc.embedFont>>>()
  for (const op of operations) {
    if (!record(op)) invalid()
    if (op.type === 'set_field') {
      const field = doc.getForm().getField(String(op.name))
      if ('setText' in field && typeof op.value === 'string') (field as any).setText(op.value)
      else if ('check' in field && typeof op.value === 'boolean') op.value ? (field as any).check() : (field as any).uncheck()
      else invalid('DOCUMENT_PDF_FIELD_UNSUPPORTED')
      continue
    }
    if (!Number.isInteger(op.page) || op.page < 0 || op.page >= doc.getPageCount()) invalid()
    const page = doc.getPage(op.page)
    if (op.type === 'remove_page') { if (doc.getPageCount() <= 1) invalid(); doc.removePage(op.page); continue }
    if (op.type === 'rotate') { const angle = numeric(op.angle); if (angle % 90) invalid(); page.setRotation(degrees(angle)); continue }
    if (op.type === 'crop') { page.setCropBox(numeric(op.x), numeric(op.y), numeric(op.width, 1), numeric(op.height, 1)); continue }
    if (op.type === 'text') {
      if (typeof op.text !== 'string' || op.text.length > 16_000) invalid()
      const name = op.font ?? StandardFonts.Helvetica
      if (!Object.values(StandardFonts).includes(name)) invalid('DOCUMENT_PDF_FONT_UNSUPPORTED')
      if (!fonts.has(name)) fonts.set(name, await doc.embedFont(name))
      page.drawText(op.text, { x: numeric(op.x), y: numeric(op.y), size: numeric(op.size ?? 12, 1, 1000), font: fonts.get(name),
        color: color(op.color ?? [0, 0, 0]), rotate: degrees(numeric(op.rotate ?? 0)), ...(op.maxWidth === undefined ? {} : { maxWidth: numeric(op.maxWidth, 1) }), ...(op.lineHeight === undefined ? {} : { lineHeight: numeric(op.lineHeight, 1) }) })
    } else if (op.type === 'rectangle') page.drawRectangle({ x: numeric(op.x), y: numeric(op.y), width: numeric(op.width, 0), height: numeric(op.height, 0), color: color(op.color ?? [1, 1, 1]), opacity: numeric(op.opacity ?? 1, 0, 1), borderWidth: numeric(op.borderWidth ?? 0, 0), ...(op.borderColor ? { borderColor: color(op.borderColor) } : {}) })
    else if (op.type === 'line') page.drawLine({ start: { x: numeric(op.x), y: numeric(op.y) }, end: { x: numeric(op.x2), y: numeric(op.y2) }, thickness: numeric(op.thickness ?? 1, 0), color: color(op.color ?? [0, 0, 0]) })
    else if (op.type === 'image') {
      if (typeof op.data_base64 !== 'string' || op.data_base64.length > 2 * 1024 * 1024) invalid()
      const data = Buffer.from(op.data_base64, 'base64')
      const image = op.mime === 'image/png' ? await doc.embedPng(data) : op.mime === 'image/jpeg' ? await doc.embedJpg(data) : invalid()
      page.drawImage(image, { x: numeric(op.x), y: numeric(op.y), width: numeric(op.width, 1), height: numeric(op.height, 1) })
    } else invalid('DOCUMENT_COMMAND_UNSUPPORTED')
  }
  return doc.save()
}

export async function processAgentDocument(value: unknown): Promise<ObjectValue> {
  if (!record(value) || !['schema', 'read', 'create', 'edit'].includes(value.action) || !formats.includes(value.format)) invalid()
  bounded(value)
  if (value.action === 'schema') return { status: 'ok', schema: await documentSchema(value) }
  const format = value.format as DocumentType | 'pdf', bytes = value.action !== 'create' ? source(value) : undefined
  // These packages expose ESM imports only. Preserve native imports in the
  // packaged CJS worker instead of letting a bundler rewrite them to require().
  const engines = format === 'pdf' ? undefined : await Promise.all([import('@office-open/docx'), import('@office-open/xlsx'), import('@office-open/pptx')])
  if (value.action === 'read') {
    const parsed = format === 'pdf' ? await readPdf(bytes!, value) : selected(await ({ docx: engines![0].parseDocument, xlsx: engines![1].parseWorkbook, pptx: engines![2].parsePresentation }[format])(bytes!), value)
    return { status: 'read', format, engine: format === 'pdf' ? 'pdfjs' : '@office-open/0.15.1', document: parsed, ...(format === 'xlsx' ? { calculation: 'source_cached_values_not_recalculated' } : {}) }
  }
  let output: Uint8Array
  if (format === 'pdf') output = await pdfOutput(value, bytes)
  else if (value.action === 'create') {
    const { validateDocumentInput } = await import('office-open/schemas')
    const document = validateDocumentInput(format, value.document)
    output = format === 'docx' ? await engines![0].generateDocument(document as any) : format === 'xlsx' ? await engines![1].generateWorkbook(document as any) : await engines![2].generatePresentation(document as any)
  } else {
    if (!Array.isArray(value.commands) || !value.commands.length || value.commands.length > 128) invalid()
    // Parsed spreadsheets retain lexical/cache fields for exact round trips.
    // They must not override an explicitly edited canonical cell value.
    const commands = format !== 'xlsx' ? value.commands : await workbookCommands(bytes!, value.commands)
    const request = { data: bytes!, commands, outputType: 'uint8array' as const }
    output = format === 'docx' ? await engines![0].patchDocument(request) : format === 'xlsx' ? await engines![1].patchWorkbook(request) : await engines![2].patchPresentation(request)
  }
  if (!output.length || output.length > DOCUMENT_MAX_BYTES) invalid('DOCUMENT_OUTPUT_TOO_LARGE')
  return { status: 'rendered', format, data_base64: Buffer.from(output).toString('base64'), size_bytes: output.length, ...(format === 'xlsx' ? { calculation: 'formulas_not_recalculated' } : {}) }
}
