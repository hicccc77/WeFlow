import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import { collectDiagnosticBundle } from './diagnostic-export-service.ts'

test('Frida first cause, errno, exit and hook state survive the real diagnostic export worker', async () => {
  const root = await mkdtemp(join(process.env.ALPHA_TEST_GENERATED_DIR ?? tmpdir(), 'frida-export-'))
  try {
    const now = Date.now()
    const records = [
      ['FRIDA_ATTACH_PERMISSION_DENIED', 'frida_attach', 13],
      ['FRIDA_REASON_PERMISSION_DENIED', 'frida_attach', 0],
      ['FRIDA_ATTACH_PERMISSION_DENIED', 'frida_python_exit', 1],
      ['FRIDA_ATTACH_PERMISSION_DENIED', 'frida_hook_state', 0],
      ['FRIDA_PYTHON_SIGNALED', 'frida_python_signal', 9],
      ['FRIDA_TIMEOUT_CANDIDATES_REJECTED', 'frida_candidates_rejected', 3],
    ].map(([code, step, nativeStatus], index) => ({
      schema: 'alpha.diagnostic.v1', at: new Date(now - 1000 + index).toISOString(),
      module: 'keys', component: 'key_worker', operation: 'operation', outcome: 'failed', stage: 'scan',
      code: diagnosticNumber(String(code)), stepId: diagnosticNumber(String(step)), nativeStatus,
      operationId: diagnosticNumber('frida_capture_failure'), siteId: diagnosticNumber('frida_capture_fixture'),
      session: '22222222-2222-4222-8222-222222222222', catalogId: diagnosticNumber('frida_catalog_fixture'),
      rawException: 'fictional-private-exception', stderr: 'fictional-secret-candidate',
    }))
    await writeFile(join(root, 'alpha-diagnostics.jsonl'), records.map(row => JSON.stringify(row)).join('\n') + '\n')
    const result = await collectDiagnosticBundle(fileURLToPath(new URL('./diagnostic-export-worker.ts', import.meta.url)),
      root, { occurredAt: now - 1000, code: diagnosticNumber('FRIDA_ATTACH_PERMISSION_DENIED') }, true)
    const bundle = JSON.parse(result.text)
    for (const record of records) {
      assert.ok(bundle.events.some((event: Record<string, unknown>) => event.code === record.code && event.stepId === record.stepId && event.nativeStatus === record.nativeStatus))
    }
    assert.doesNotMatch(result.text, /fictional-private-exception|fictional-secret-candidate|rawException|stderr/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})
