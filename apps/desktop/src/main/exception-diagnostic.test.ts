import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exceptionDiagnostic, publicExceptionFields } from '../shared/exception-diagnostic.ts'

test('unknown exceptions retain a public bundle location without private paths or messages', () => {
  const error = new TypeError('private fixture account and content')
  error.stack = 'TypeError: private fixture account and content\n at view (file:///C:/private-fixture/resources/app.asar/out/renderer/assets/index-Ab12.js:31:47)'
  const result = exceptionDiagnostic(error)
  assert.deepEqual(result, { exceptionName: 'TypeError', sourceFile: 'renderer/index.js', sourceLine: 31, sourceColumn: 47 })
  assert.deepEqual(publicExceptionFields(result), result)
  assert.doesNotMatch(JSON.stringify(result), /private|account|content|file:|view/)
  for (const sourceFile of ['C:/private/index.js', '../index.js', 'private-account.js'])
    assert.deepEqual(publicExceptionFields({ sourceFile, sourceLine: 31, sourceColumn: 47 }), {})
  assert.deepEqual(exceptionDiagnostic({ name: 'private fixture', stack: 'private' }), {})
  assert.deepEqual(exceptionDiagnostic({name:'Error',stack:'Error: fixture\n at C:/private/index-Ab12.js:1:2'}),{exceptionName:'Error'})
  assert.deepEqual(exceptionDiagnostic(new Proxy({}, { get() { throw Error('fixture') } })), {})
})
