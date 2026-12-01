import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installRuntimeDiagnostics } from './runtime-diagnostics.ts'
import {diagnosticNumber} from '../../shared/diagnostic-number.ts'
import {messageRefreshCancelled} from './message-refresh-cancellation.ts'

test('global runtime failures retain known codes and never forward the exception', () => {
  const target = new EventTarget(), rows: unknown[] = []
  const stop = installRuntimeDiagnostics(target as never, notice => rows.push(notice))
  target.dispatchEvent(Object.assign(new Event('error'), { error: new Error('ENGINE_REQUEST_TIMEOUT') }))
  target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('Electron wrapper: WXPROTO_TRANSPORT_TIMEOUT') }))
  target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('private fixture path and text') }))
  assert.deepEqual(rows, [{ kind: 'render', code: diagnosticNumber('ENGINE_REQUEST_TIMEOUT'), exceptionName: 'Error' },
    { kind: 'render', code: diagnosticNumber('WXPROTO_TRANSPORT_TIMEOUT'), exceptionName: 'Error' }, { kind: 'render', exceptionName: 'Error' }])
  assert.doesNotMatch(JSON.stringify(rows), /fixture|wrapper|path/)
  stop()
  target.dispatchEvent(new Event('error'))
  assert.equal(rows.length, 3)
})

test('superseded reads are cancellations while genuine runtime errors still report', () => {
  const target = new EventTarget(), rows: unknown[] = []
  const stop = installRuntimeDiagnostics(target as never, notice => rows.push(notice))
  for (const reason of [messageRefreshCancelled(), new Error('MESSAGE_HISTORY_REFRESH_SUPERSEDED'), diagnosticNumber('MESSAGE_HISTORY_REFRESH_SUPERSEDED')]) {
    const event = Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason })
    target.dispatchEvent(event)
    assert.equal(event.defaultPrevented, true)
  }
  assert.equal(rows.length, 0)
  target.dispatchEvent(Object.assign(new Event('error'), { error: new Error('ENGINE_REQUEST_TIMEOUT') }))
  assert.equal(rows.length, 1)
  stop()
})
