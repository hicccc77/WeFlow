export type ExceptionDiagnostic = { exceptionName?: string; sourceFile?: string; sourceLine?: number; sourceColumn?: number }
const names = new Set(['Error','TypeError','RangeError','ReferenceError','SyntaxError','URIError','EvalError','AggregateError'])
const files = new Set(['main/index.js','main/diagnostic-export-worker.js','preload/index.js','preload/preload.js','renderer/index.js'])

/** Only public application bundle locations; never paths, messages or stacks. */
export function exceptionDiagnostic(error: unknown): ExceptionDiagnostic {
  try {
    if (!error || typeof error !== 'object') return {}
    const value = error as { name?: unknown; stack?: unknown }
    const result: ExceptionDiagnostic = typeof value.name === 'string' && names.has(value.name) ? { exceptionName: value.name } : {}
    if (typeof value.stack !== 'string') return result
    for (const line of value.stack.slice(0, 8192).split('\n').slice(1, 17)) {
      const match = /(?:^|\/)out\/(?:(main|preload)\/(index|preload|diagnostic-export-worker)\.js|renderer\/assets\/index(?:-[A-Za-z0-9_-]{1,40})?\.js):(\d{1,9}):(\d{1,9})(?:\)|\s|$)/.exec(line.replaceAll('\\','/'))
      if (match) {
        const sourceFile=match[1]?`${match[1]}/${match[2]}.js`:'renderer/index.js'
        if(files.has(sourceFile)) return { ...result, sourceFile, sourceLine: Number(match[3]), sourceColumn: Number(match[4]) }
      }
    }
    return result
  } catch { return {} }
}

export function publicExceptionFields(value: Record<string, unknown>): ExceptionDiagnostic {
  const result: ExceptionDiagnostic = {}
  if (typeof value.exceptionName === 'string' && names.has(value.exceptionName)) result.exceptionName = value.exceptionName
  if (typeof value.sourceFile === 'string' && files.has(value.sourceFile)
    && typeof value.sourceLine === 'number' && Number.isInteger(value.sourceLine) && value.sourceLine > 0 && value.sourceLine < 1e9
    && typeof value.sourceColumn === 'number' && Number.isInteger(value.sourceColumn) && value.sourceColumn > 0 && value.sourceColumn < 1e9) {
    result.sourceFile = value.sourceFile; result.sourceLine = value.sourceLine; result.sourceColumn = value.sourceColumn
  }
  return result
}
